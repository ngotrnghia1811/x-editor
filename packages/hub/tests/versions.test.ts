import { randomUUID } from "node:crypto"
import { existsSync } from "node:fs"
import { mkdir, mkdtemp, readdir, rm, utimes, writeFile } from "node:fs/promises"
import { request as httpRequest } from "node:http"
import { request as httpsRequest } from "node:https"
import { tmpdir } from "node:os"
import path from "node:path"
import { gzipSync } from "node:zlib"
import * as encoding from "lib0/encoding"
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest"
import WS from "ws"
import * as syncProtocol from "y-protocols/sync"
import * as Y from "yjs"
// Relative path, not a package name, the same reason as `install-core.test.ts`.
import { createTestTls, type TestTls } from "../../../scripts/lib/test-tls.mjs"
import type { DriveTierRuntime } from "../src/drive/drive-tier-runtime"
import { DriveRoomStore } from "../src/drive/drive-room-store"
import { readVersionGapMs } from "../src/hub-config"
import { roomFilePath } from "../src/persistence"
import { DELETED_ROOM_CLOSE_CODE, startHub, type Hub, type HubOptions } from "../src/server"
import {
  DAY_MS,
  isVersionId,
  isVersionRoom,
  listVersions,
  moveVersions,
  readVersion,
  roomVersionsDir,
  textLength,
  thinVersions,
  VERSION_GAP_MS,
  versionsToThin,
  writeVersion,
  type VersionEntry,
  type VersionReason,
} from "../src/versions"
import { InMemoryDriveApi } from "./drive/in-memory-drive-api"
import { readRoomFromHub, waitFor } from "./test-helpers"

// Unit 27B, S4: the version history of the hub. The pure tier rule runs
// with no disk. The other tests run a real hub on an ephemeral loopback
// port, with Drive off unless a test names `InMemoryDriveApi`, a short save
// gap, a short unload grace, and a fake clock where the test moves time.

const MINUTE_MS = 60 * 1000
const HOUR_MS = 60 * MINUTE_MS
const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))
// A time on a whole day of the clock, so each slot edge is easy to name.
const DAY_START = Date.UTC(2026, 9, 1, 0, 0, 0)

function entry(createdAt: number, reason: VersionReason = "edit", id?: string): VersionEntry {
  return { id: id ?? `${String(createdAt).padStart(13, "0")}-${randomUUID().slice(0, 8)}`, room: "room", createdAt, reason, bytes: 1, chars: 1, hash: "h" }
}

function paragraphsDoc(lines: number): Y.Doc {
  const doc = new Y.Doc()
  const elements: Y.XmlElement[] = []
  for (let index = 0; index < lines; index += 1) {
    const element = new Y.XmlElement("paragraph")
    element.insert(0, [new Y.XmlText(`Line ${index}: the quick brown fox jumps over the lazy dog, and a few more words for a normal line.`)])
    elements.push(element)
  }
  doc.getXmlFragment("prosemirror").insert(0, elements)
  return doc
}

function bodyText(doc: Y.Doc): string {
  return doc
    .getXmlFragment("prosemirror")
    .toArray()
    .map((node) => (node instanceof Y.XmlElement ? node.toArray().map((child) => (child instanceof Y.XmlText ? child.toString() : "")).join("") : ""))
    .join("\n")
}

function stateText(state: Uint8Array): string {
  const doc = new Y.Doc()
  Y.applyUpdate(doc, state)
  const text = bodyText(doc)
  doc.destroy()
  return text
}

describe("version tiers", () => {
  it("keeps the newest version of each 10-minute slot for 1 day", () => {
    const now = DAY_START + 12 * HOUR_MS
    const older = entry(now - 15 * MINUTE_MS)
    const newer = entry(now - 11 * MINUTE_MS)
    const otherSlot = entry(now - 21 * MINUTE_MS)
    expect([...versionsToThin([older, newer, otherSlot], now)]).toEqual([older.id])
  })

  it("keeps two versions of one hour in two 10-minute slots until the newer one is 1 day old, then keeps one", () => {
    const first = entry(DAY_START + 5 * MINUTE_MS)
    const second = entry(DAY_START + 25 * MINUTE_MS)
    expect(versionsToThin([first, second], second.createdAt + DAY_MS - 1).size).toBe(0)
    expect([...versionsToThin([first, second], second.createdAt + DAY_MS)]).toEqual([first.id])
  })

  it("keeps two versions of one day in two hours until the newer one is 7 days old, then keeps one", () => {
    const first = entry(DAY_START + 1 * HOUR_MS)
    const second = entry(DAY_START + 5 * HOUR_MS)
    expect(versionsToThin([first, second], second.createdAt + 7 * DAY_MS - 1).size).toBe(0)
    expect([...versionsToThin([first, second], second.createdAt + 7 * DAY_MS)]).toEqual([first.id])
  })

  it("keeps one version for each day until it is 90 days old, then removes it", () => {
    const version = entry(DAY_START)
    const nextDay = entry(DAY_START + DAY_MS)
    expect(versionsToThin([version, nextDay], version.createdAt + 90 * DAY_MS - 1).size).toBe(0)
    expect([...versionsToThin([version, nextDay], version.createdAt + 90 * DAY_MS)]).toEqual([version.id])
  })

  it("keeps a version from before a restore for 1 day, also when a newer version shares its slot", () => {
    const beforeRestore = entry(DAY_START + 1 * MINUTE_MS, "restore")
    const afterRestore = entry(DAY_START + 3 * MINUTE_MS, "close")
    expect(versionsToThin([beforeRestore, afterRestore], DAY_START + 5 * MINUTE_MS).size).toBe(0)
    expect([...versionsToThin([beforeRestore, afterRestore], DAY_START + DAY_MS + 5 * MINUTE_MS)]).toEqual([beforeRestore.id])
  })

  it("takes a clock that went back as age 0", () => {
    const future = entry(DAY_START + HOUR_MS)
    expect(versionsToThin([future], DAY_START).size).toBe(0)
  })
})

describe("version names and the gap variable", () => {
  it("accepts only the id shape of the hub and the document rooms", () => {
    expect(isVersionId("1790000000000-0a1b2c3d")).toBe(true)
    for (const bad of ["", "..", "1790000000000-0A1B2C3D", "179000000000-0a1b2c3d", "1790000000000-0a1b2c3d.json", "../1790000000000-0a1b2c3d", 5]) {
      expect(isVersionId(bad)).toBe(false)
    }
    expect(isVersionRoom(randomUUID())).toBe(true)
    for (const bad of ["", ".", "..", "a/b", "a\\b", "__index", "__files", "x".repeat(129), null]) {
      expect(isVersionRoom(bad)).toBe(false)
    }
    expect(() => roomVersionsDir("/data", "..")).toThrow()
  })

  it("reads X_EDITOR_VERSION_GAP_MS as a whole number of at least 1, or gives the default", () => {
    expect(readVersionGapMs(VERSION_GAP_MS, {})).toBe(VERSION_GAP_MS)
    expect(readVersionGapMs(VERSION_GAP_MS, { X_EDITOR_VERSION_GAP_MS: "1500" })).toBe(1500)
    for (const bad of ["0", "-5", "1.5", "abc", " "]) expect(readVersionGapMs(VERSION_GAP_MS, { X_EDITOR_VERSION_GAP_MS: bad })).toBe(VERSION_GAP_MS)
  })
})

describe("version files", () => {
  let dataDir: string

  beforeEach(async () => {
    dataDir = await mkdtemp(path.join(tmpdir(), "x-editor-versions-"))
  })

  afterEach(async () => {
    await rm(dataDir, { recursive: true, force: true })
  })

  it("writes a version as a gzip state and a JSON file, and reads the same state back", async () => {
    const doc = paragraphsDoc(3)
    const state = Y.encodeStateAsUpdate(doc)
    const room = randomUUID()
    const written = await writeVersion(dataDir, { room, state, createdAt: DAY_START, reason: "edit" })
    expect(isVersionId(written.id)).toBe(true)
    expect((await readdir(roomVersionsDir(dataDir, room))).sort()).toEqual([`${written.id}.json`, `${written.id}.ybin.gz`])
    const read = await readVersion(dataDir, room, written.id)
    expect(read?.state).toEqual(state)
    expect(read?.entry.chars).toBe(textLength(state))
    expect((await listVersions(dataDir, room)).map((version) => version.id)).toEqual([written.id])
  })

  it("makes the state of a 1,000-line and a 10,000-line document at least 3 times smaller", async () => {
    for (const lines of [1000, 10_000]) {
      const doc = paragraphsDoc(lines)
      // Typed edits leave many small items, the shape of a real document.
      const fragment = doc.getXmlFragment("prosemirror")
      for (let index = 0; index < 2000; index += 1) {
        const text = (fragment.get((index * 7919) % lines) as Y.XmlElement).get(0) as Y.XmlText
        text.insert((index * 31) % text.length, "x")
      }
      const state = Y.encodeStateAsUpdate(doc)
      const written = await writeVersion(dataDir, { room: `size-${lines}`, state, createdAt: DAY_START, reason: "edit" })
      expect(written.bytes * 3).toBeLessThan(state.length)
    }
  })

  it("removes the oldest versions first above the cap, and keeps the newest version of each room", async () => {
    const roomA = randomUUID()
    const roomB = randomUUID()
    const state = Y.encodeStateAsUpdate(paragraphsDoc(50))
    const a1 = await writeVersion(dataDir, { room: roomA, state, createdAt: DAY_START + 1 * MINUTE_MS * 11, reason: "edit" })
    const b1 = await writeVersion(dataDir, { room: roomB, state, createdAt: DAY_START + 2 * MINUTE_MS * 11, reason: "edit" })
    const a2 = await writeVersion(dataDir, { room: roomA, state, createdAt: DAY_START + 3 * MINUTE_MS * 11, reason: "edit" })
    const b2 = await writeVersion(dataDir, { room: roomB, state, createdAt: DAY_START + 4 * MINUTE_MS * 11, reason: "edit" })
    const now = DAY_START + HOUR_MS
    const full = await thinVersions(dataDir, now, { capBytes: Number.MAX_SAFE_INTEGER })
    expect(full.removed).toEqual([])
    const perVersion = full.totalBytes / 4

    // Room for 3 versions: the oldest (a1) goes.
    const three = await thinVersions(dataDir, now, { capBytes: Math.ceil(perVersion * 3) })
    expect(three.removed).toEqual([`${roomA}/${a1.id}`])
    // Room for 1 version: b1 goes, and the newest of each room stays.
    const one = await thinVersions(dataDir, now, { capBytes: Math.ceil(perVersion) })
    expect(one.removed).toEqual([`${roomB}/${b1.id}`])
    expect((await listVersions(dataDir, roomA)).map((version) => version.id)).toEqual([a2.id])
    expect((await listVersions(dataDir, roomB)).map((version) => version.id)).toEqual([b2.id])
  })

  it("removes a state file with no JSON file after 1 day, and an empty room folder", async () => {
    const room = randomUUID()
    const folder = roomVersionsDir(dataDir, room)
    await mkdir(folder, { recursive: true })
    const old = path.join(folder, "1790000000000-00000000.ybin.gz")
    const fresh = path.join(folder, "1790000000001-00000000.ybin.gz")
    await writeFile(old, gzipSync(new Uint8Array([0])))
    await writeFile(fresh, gzipSync(new Uint8Array([0])))
    const now = Date.now()
    await utimes(old, new Date(now - DAY_MS - 1000), new Date(now - DAY_MS - 1000))
    await thinVersions(dataDir, now)
    expect(existsSync(old)).toBe(false)
    expect(existsSync(fresh)).toBe(true)
    // WHY one more second: a file time can hold a fraction of a millisecond
    // after `now`.
    await thinVersions(dataDir, now + DAY_MS + 1000)
    expect(existsSync(folder)).toBe(false)
  })

  it("moves the versions of one room to another room", async () => {
    const from = randomUUID()
    const to = randomUUID()
    const state = Y.encodeStateAsUpdate(paragraphsDoc(2))
    const first = await writeVersion(dataDir, { room: from, state, createdAt: DAY_START, reason: "edit" })
    const second = await writeVersion(dataDir, { room: to, state, createdAt: DAY_START + HOUR_MS, reason: "edit" })
    expect(await moveVersions(dataDir, from, to)).toBe(1)
    expect((await listVersions(dataDir, to)).map((version) => version.id)).toEqual([second.id, first.id])
    expect(existsSync(roomVersionsDir(dataDir, from))).toBe(false)
    expect(await moveVersions(dataDir, from, "..")).toBe(0)
  })
})

interface VersionListBody {
  gapMinutes: number
  items: Array<{ id: string; createdAt: number; reason: VersionReason; bytes: number; chars: number | null }>
}

interface RawAnswer {
  status: number
  headers: Record<string, string | string[] | undefined>
  body: string
}

// A request with the path exactly as written. WHY not `fetch`: `fetch`
// removes "." and ".." segments of a URL before it sends it.
function rawRequest(url: string, options: { method?: string; headers?: Record<string, string>; ca?: string } = {}): Promise<RawAnswer> {
  const target = new URL(url)
  const pathAsWritten = url.slice(target.origin.length)
  const send = target.protocol === "https:" ? httpsRequest : httpRequest
  return new Promise((resolve, reject) => {
    const request = send(
      { host: target.hostname, port: target.port, path: pathAsWritten, method: options.method ?? "GET", headers: options.headers, ...(options.ca ? { ca: options.ca, servername: target.hostname } : {}) },
      (response) => {
        const chunks: Buffer[] = []
        response.on("data", (chunk: Buffer) => chunks.push(chunk))
        response.on("end", () => resolve({ status: response.statusCode ?? 0, headers: response.headers, body: Buffer.concat(chunks).toString("utf-8") }))
        response.on("error", reject)
      },
    )
    request.on("error", reject)
    request.end()
  })
}

describe("hub versions", () => {
  let dataDir: string
  let hub: Hub | undefined
  let clock: number

  async function start(extra: Partial<HubOptions> = {}): Promise<Hub> {
    hub = await startHub({ host: "127.0.0.1", port: 0, dataDir, allowedOrigins: [], roomUnloadGraceMs: 200, versionGapMs: 300, now: () => clock, ...extra })
    return hub
  }

  const base = (): string => `http://127.0.0.1:${hub?.port ?? 0}`
  const loaded = (room: string): boolean => hub?.loadedRooms().includes(room) ?? false

  beforeEach(async () => {
    dataDir = await mkdtemp(path.join(tmpdir(), "x-editor-hub-versions-"))
    clock = DAY_START + 12 * HOUR_MS
  })

  afterEach(async () => {
    await hub?.close()
    hub = undefined
    await rm(dataDir, { recursive: true, force: true })
  })

  async function openSocket(room: string): Promise<WS> {
    const socket = new WS(`ws://127.0.0.1:${hub?.port ?? 0}/${room}`)
    await new Promise<void>((resolve, reject) => {
      socket.once("open", () => resolve())
      socket.once("error", reject)
    })
    return socket
  }

  async function closeSocket(socket: WS): Promise<void> {
    if (socket.readyState === WS.CLOSED) return
    await new Promise<void>((resolve) => {
      socket.once("close", () => resolve())
      socket.close()
    })
  }

  // Adds one paragraph to `writer` and sends the change on `socket`.
  async function typeParagraph(socket: WS, writer: Y.Doc, text: string): Promise<void> {
    const before = Y.encodeStateVector(writer)
    const element = new Y.XmlElement("paragraph")
    element.insert(0, [new Y.XmlText(text)])
    const fragment = writer.getXmlFragment("prosemirror")
    fragment.insert(fragment.length, [element])
    const encoder = encoding.createEncoder()
    encoding.writeVarUint(encoder, 0)
    syncProtocol.writeUpdate(encoder, Y.encodeStateAsUpdate(writer, before))
    socket.send(encoding.toUint8Array(encoder))
    // The hub reads the message before the next step.
    await sleep(50)
  }

  // One edit in a short visit: open, type, close.
  async function visit(room: string, writer: Y.Doc, text: string): Promise<void> {
    const socket = await openSocket(room)
    await typeParagraph(socket, writer, text)
    await closeSocket(socket)
  }

  async function versionsOnDisk(room: string): Promise<VersionEntry[]> {
    return listVersions(dataDir, room)
  }

  async function listOnHub(room: string): Promise<VersionListBody> {
    const response = await fetch(`${base()}/versions/${encodeURIComponent(room)}`)
    expect(response.status).toBe(200)
    return (await response.json()) as VersionListBody
  }

  function closeCodeOf(room: string): Promise<number> {
    return new Promise((resolve, reject) => {
      const socket = new WS(`ws://127.0.0.1:${hub?.port ?? 0}/${room}`)
      socket.once("close", (code) => resolve(code))
      socket.once("error", reject)
    })
  }

  it("saves an edit version one gap after the first change while the client stays, and saves no second version with no new change", async () => {
    await start({ roomUnloadGraceMs: 60_000 })
    const room = randomUUID()
    const writer = new Y.Doc()
    const socket = await openSocket(room)
    await typeParagraph(socket, writer, "first text")
    expect(await versionsOnDisk(room)).toHaveLength(0)
    await waitFor(() => existsSync(roomVersionsDir(dataDir, room)), 3000)
    await sleep(200)
    const first = await versionsOnDisk(room)
    expect(first.map((version) => version.reason)).toEqual(["edit"])
    // Three more gaps with no change: no new version.
    await sleep(1000)
    expect(await versionsOnDisk(room)).toHaveLength(1)

    clock += 11 * MINUTE_MS
    await typeParagraph(socket, writer, "second text")
    await sleep(600)
    const versions = await versionsOnDisk(room)
    expect(versions).toHaveLength(2)
    const newest = await readVersion(dataDir, room, versions[0]?.id ?? "")
    expect(stateText(newest?.state ?? new Uint8Array())).toBe("first text\nsecond text")
    await closeSocket(socket)
  })

  it("saves no version for a room that a client only read, also after a hub restart", async () => {
    const room = randomUUID()
    const doc = paragraphsDoc(3)
    await writeFile(roomFilePath(dataDir, room), Y.encodeStateAsUpdate(doc))
    await start()
    await readRoomFromHub(`ws://127.0.0.1:${hub?.port ?? 0}`, room)
    await waitFor(() => !loaded(room), 3000)
    await sleep(700)
    expect(existsSync(roomVersionsDir(dataDir, room))).toBe(false)

    await hub?.close()
    await start()
    await readRoomFromHub(`ws://127.0.0.1:${hub?.port ?? 0}`, room)
    await waitFor(() => !loaded(room), 3000)
    await hub?.close()
    hub = undefined
    expect(existsSync(roomVersionsDir(dataDir, room))).toBe(false)
  })

  it("saves a close version when a changed room leaves memory before the gap ends, and none at the next unload with no change", async () => {
    await start({ versionGapMs: 60_000 })
    const room = randomUUID()
    await visit(room, new Y.Doc(), "closed text")
    await waitFor(() => !loaded(room), 3000)
    const versions = await versionsOnDisk(room)
    expect(versions.map((version) => version.reason)).toEqual(["close"])
    expect(stateText((await readVersion(dataDir, room, versions[0]?.id ?? ""))?.state ?? new Uint8Array())).toBe("closed text")

    await readRoomFromHub(`ws://127.0.0.1:${hub?.port ?? 0}`, room)
    await waitFor(() => !loaded(room), 3000)
    expect(await versionsOnDisk(room)).toHaveLength(1)
  })

  it("saves a version of a changed room when the hub closes", async () => {
    await start({ versionGapMs: 60_000, roomUnloadGraceMs: 60_000 })
    const room = randomUUID()
    await visit(room, new Y.Doc(), "text at the quit")
    await hub?.close()
    hub = undefined
    expect((await versionsOnDisk(room)).map((version) => version.reason)).toEqual(["close"])
  })

  it("saves no version of the reserved rooms", async () => {
    await start()
    await visit("__index", new Y.Doc(), "index entry")
    await waitFor(() => !loaded("__index"), 3000)
    await sleep(500)
    expect(existsSync(path.join(dataDir, "versions"))).toBe(false)
  })

  it("lists, reads, and saves versions through the routes, and a save does not keep the room in memory", async () => {
    await start({ versionGapMs: 60_000 })
    const room = randomUUID()
    await visit(room, new Y.Doc(), "route text")
    await waitFor(() => !loaded(room), 3000)

    const list = await listOnHub(room)
    expect(list.gapMinutes).toBe(1)
    expect(list.items).toHaveLength(1)
    const [item] = list.items
    expect(item).toMatchObject({ reason: "close", createdAt: clock, chars: "route text".length + 1 })
    expect(Object.keys(item ?? {}).sort()).toEqual(["bytes", "chars", "createdAt", "id", "reason"])

    const read = await fetch(`${base()}/versions/${room}/${item?.id ?? ""}`)
    expect(read.status).toBe(200)
    const body = (await read.json()) as { id: string; state: string }
    expect(body.id).toBe(item?.id)
    expect(stateText(new Uint8Array(Buffer.from(body.state, "base64")))).toBe("route text")

    clock += MINUTE_MS
    const saved = await fetch(`${base()}/versions/${room}`, { method: "POST" })
    expect(saved.status).toBe(200)
    const savedBody = (await saved.json()) as { id: string; reason: string; created: boolean }
    expect(savedBody).toMatchObject({ reason: "restore", created: true })
    expect(loaded(room)).toBe(false)
    // A second save with no change names the same version.
    const again = (await (await fetch(`${base()}/versions/${room}`, { method: "POST" })).json()) as { id: string; created: boolean }
    expect(again).toMatchObject({ id: savedBody.id, created: false })
    expect((await listOnHub(room)).items.map((version) => version.id)).toEqual([savedBody.id, item?.id])

    const missing = await fetch(`${base()}/versions/${room}/1790000000000-00000000`)
    expect(missing.status).toBe(404)
    const empty = (await (await fetch(`${base()}/versions/${randomUUID()}`, { method: "POST" })).json()) as { id: string | null }
    expect(empty.id).toBeNull()
  })

  it("refuses a bad room name, a bad version id, and path traversal", async () => {
    await start()
    const room = randomUUID()
    const cases: Array<[string, number]> = [
      ["/versions/..", 400],
      ["/versions/%2e%2e", 400],
      ["/versions/.", 400],
      ["/versions/__index", 400],
      ["/versions/a%2Fb", 400],
      ["/versions/a%5Cb", 400],
      ["/versions/%E0%A4%A", 400],
      [`/versions/${"x".repeat(129)}`, 400],
      [`/versions/${room}/not-an-id`, 400],
      [`/versions/${room}/%2e%2e`, 400],
      [`/versions/${room}/..%2F..%2Fdeleted-rooms.jsonl`, 400],
      [`/versions/${room}/../../x`, 404],
      ["/versions", 404],
    ]
    for (const [pathName, status] of cases) {
      const answer = await rawRequest(`${base()}${pathName}`)
      expect({ pathName, status: answer.status }).toEqual({ pathName, status })
    }
    expect((await rawRequest(`${base()}/versions/${room}`, { method: "PUT" })).status).toBe(405)
    expect(existsSync(path.join(dataDir, "versions"))).toBe(false)
  })

  it("refuses a not-allowed origin with 403 for every method, and serves an allowed origin", async () => {
    await start()
    const room = randomUUID()
    for (const method of ["GET", "POST", "OPTIONS"]) {
      const answer = await rawRequest(`${base()}/versions/${room}`, { method, headers: { origin: "https://evil.example" } })
      expect({ method, status: answer.status }).toEqual({ method, status: 403 })
    }
    const read = await rawRequest(`${base()}/versions/${room}/1790000000000-00000000`, { headers: { origin: "https://evil.example" } })
    expect(read.status).toBe(403)
    const allowed = await rawRequest(`${base()}/versions/${room}`, { headers: { origin: "http://localhost:5173" } })
    expect(allowed.status).toBe(200)
    expect(allowed.headers["access-control-allow-origin"]).toBe("http://localhost:5173")
  })

  it("keeps the versions of a deleted room on disk, serves none of them, and the deleted-room guard still closes with 4404", async () => {
    await start({ versionGapMs: 60_000 })
    const room = randomUUID()
    await visit(room, new Y.Doc(), "text to delete")
    await waitFor(() => !loaded(room), 3000)
    expect(await versionsOnDisk(room)).toHaveLength(1)
    expect((await fetch(`${base()}/rooms/${room}`, { method: "DELETE" })).status).toBe(204)

    expect((await fetch(`${base()}/versions/${room}`)).status).toBe(404)
    expect((await fetch(`${base()}/versions/${room}`, { method: "POST" })).status).toBe(404)
    expect(await versionsOnDisk(room)).toHaveLength(1)
    expect(await closeCodeOf(room)).toBe(DELETED_ROOM_CLOSE_CODE)
    expect(existsSync(roomFilePath(dataDir, room))).toBe(false)
    expect(loaded(room)).toBe(false)
  })

  it("moves the versions to the new room of a restore from the trash", async () => {
    await start({ versionGapMs: 60_000 })
    const room = randomUUID()
    await visit(room, new Y.Doc(), "restored history")
    await waitFor(() => !loaded(room), 3000)
    const [old] = await versionsOnDisk(room)
    expect((await fetch(`${base()}/rooms/${room}`, { method: "DELETE" })).status).toBe(204)
    const trash = (await (await fetch(`${base()}/trash`)).json()) as { items: Array<{ id: string }> }
    const restored = (await (await fetch(`${base()}/trash/${trash.items[0]?.id ?? ""}/restore`, { method: "POST" })).json()) as { room: string }
    expect((await listOnHub(restored.room)).items.map((version) => version.id)).toContain(old?.id)
    expect(existsSync(roomVersionsDir(dataDir, room))).toBe(false)
    expect(await closeCodeOf(room)).toBe(DELETED_ROOM_CLOSE_CODE)
  })

  it("moves the versions to the copy room of an undo", async () => {
    await start({ versionGapMs: 60_000 })
    const room = randomUUID()
    const writer = new Y.Doc()
    await visit(room, writer, "undo history")
    await waitFor(() => !loaded(room), 3000)
    const [old] = await versionsOnDisk(room)
    const copy = randomUUID()
    const socket = await openSocket(copy)
    const encoder = encoding.createEncoder()
    encoding.writeVarUint(encoder, 0)
    syncProtocol.writeUpdate(encoder, Y.encodeStateAsUpdate(writer))
    socket.send(encoding.toUint8Array(encoder))
    await sleep(100)
    const dropped = await fetch(`${base()}/rooms/${room}`, { method: "DELETE", headers: { "content-type": "application/json" }, body: JSON.stringify({ copiedTo: copy }) })
    expect(dropped.status).toBe(204)
    expect((await listOnHub(copy)).items.map((version) => version.id)).toContain(old?.id)
    await closeSocket(socket)
  })

  it("thins the versions at start and on the timer with the clock of the hub", async () => {
    const room = randomUUID()
    const state = Y.encodeStateAsUpdate(paragraphsDoc(2))
    const ancient = await writeVersion(dataDir, { room, state, createdAt: clock - 91 * DAY_MS, reason: "edit" })
    const hourA = await writeVersion(dataDir, { room, state, createdAt: clock - 2 * DAY_MS, reason: "edit" })
    const hourB = await writeVersion(dataDir, { room, state, createdAt: clock - 2 * DAY_MS + 20 * MINUTE_MS, reason: "edit" })
    const recentA = await writeVersion(dataDir, { room, state, createdAt: clock - 30 * MINUTE_MS, reason: "edit" })
    const recentB = await writeVersion(dataDir, { room, state, createdAt: clock - 50 * MINUTE_MS, reason: "edit" })
    await start({ versionThinIntervalMs: 50 })
    const ids = (await versionsOnDisk(room)).map((version) => version.id)
    expect(ids).not.toContain(ancient.id)
    // hourA and hourB share one hour of the 7-day tier.
    expect(ids.filter((id) => id === hourA.id || id === hourB.id)).toHaveLength(1)
    expect(ids).toEqual(expect.arrayContaining([recentA.id, recentB.id]))

    // 8 days later, recentA and recentB fall in the 90-day tier, and they
    // share one day of the clock. The timer pass removes one of them.
    clock += 8 * DAY_MS
    await sleep(300)
    const later = (await versionsOnDisk(room)).map((version) => version.id)
    expect(later.filter((id) => id === recentA.id || id === recentB.id)).toHaveLength(1)
  })

  it("removes the oldest versions above the cap of the hub", async () => {
    const roomA = randomUUID()
    const roomB = randomUUID()
    const state = Y.encodeStateAsUpdate(paragraphsDoc(50))
    const a1 = await writeVersion(dataDir, { room: roomA, state, createdAt: clock - 50 * MINUTE_MS, reason: "edit" })
    const a2 = await writeVersion(dataDir, { room: roomA, state, createdAt: clock - 30 * MINUTE_MS, reason: "edit" })
    const b1 = await writeVersion(dataDir, { room: roomB, state, createdAt: clock - 20 * MINUTE_MS, reason: "edit" })
    const size = a1.bytes + 200
    await start({ versionCapBytes: size * 2 })
    expect((await versionsOnDisk(roomA)).map((version) => version.id)).toEqual([a2.id])
    expect((await versionsOnDisk(roomB)).map((version) => version.id)).toEqual([b1.id])
  })

  describe("on the TLS listener of the web app", () => {
    let tls: TestTls
    let staticDir: string
    beforeAll(() => {
      tls = createTestTls({ names: ["localhost", "127.0.0.1"] })
    })
    afterAll(() => tls.remove())

    beforeEach(async () => {
      staticDir = await mkdtemp(path.join(tmpdir(), "x-editor-versions-web-"))
      await writeFile(path.join(staticDir, "index.html"), "<!doctype html><html><head><title>x-editor</title></head><body></body></html>")
    })
    afterEach(() => rm(staticDir, { recursive: true, force: true }))

    it("serves the version routes to the web app origin, and refuses another origin", async () => {
      await start({ versionGapMs: 60_000 })
      const room = randomUUID()
      await visit(room, new Y.Doc(), "web app text")
      await waitFor(() => !loaded(room), 3000)
      const first = await hub!.startWebApp({ port: 0, host: "127.0.0.1", key: tls.keyPem, cert: tls.certPem, staticDir, origins: [] })
      const port = first.port
      await hub!.stopWebApp()
      const origin = `https://localhost:${port}`
      await hub!.startWebApp({ port, host: "127.0.0.1", key: tls.keyPem, cert: tls.certPem, staticDir, origins: [origin] })
      const url = `https://localhost:${port}/versions/${room}`
      const allowed = await rawRequest(url, { ca: tls.caPem, headers: { origin } })
      expect(allowed.status).toBe(200)
      expect((JSON.parse(allowed.body) as VersionListBody).items).toHaveLength(1)
      const saved = await rawRequest(url, { method: "POST", ca: tls.caPem, headers: { origin } })
      expect(saved.status).toBe(200)
      const refused = await rawRequest(url, { ca: tls.caPem, headers: { origin: "https://evil.example" } })
      expect(refused.status).toBe(403)
    })
  })

  describe("races with the unload and the delete", () => {
    // A Drive store whose chunk write waits for `release`, so a test can act
    // while an unload waits in its flush (`room-unload.test.ts`).
    function gatedDrive(api: InMemoryDriveApi): { tier: DriveTierRuntime; writes: () => number; hold: () => void; release: () => void } {
      const deviceId = randomUUID()
      let gate: Promise<void> | null = null
      let open: (() => void) | null = null
      let started = 0
      class GatedStore extends DriveRoomStore {
        override async recordUpdate(payload: Uint8Array): Promise<void> {
          started += 1
          if (gate) await gate
          return super.recordUpdate(payload)
        }
      }
      return {
        tier: { deviceId, makeRoomStore: (room: string) => new GatedStore(api, { room, deviceId }) },
        writes: () => started,
        hold: () => {
          gate = new Promise<void>((resolve) => {
            open = resolve
          })
        },
        release: () => {
          gate = null
          open?.()
        },
      }
    }

    it("runs a save that arrives during an unload after it, from the disk, and the room leaves memory", async () => {
      const drive = gatedDrive(new InMemoryDriveApi())
      await start({ driveTierForTests: drive.tier, versionGapMs: 60_000 })
      const room = randomUUID()
      drive.hold()
      const writesBefore = drive.writes()
      await visit(room, new Y.Doc(), "saved during the unload")
      await waitFor(() => drive.writes() > writesBefore, 3000)
      const saving = fetch(`${base()}/versions/${room}`, { method: "POST" })
      await sleep(100)
      drive.release()
      const saved = (await (await saving).json()) as { id: string; reason: string }
      expect(saved.reason).toBe("restore")
      await waitFor(() => !loaded(room), 3000)
      const versions = await versionsOnDisk(room)
      // The unload saved "close", and the save after it saved "restore". The
      // fake clock gives both the same time.
      expect(versions.map((version) => version.reason).sort()).toEqual(["close", "restore"])
      expect(stateText((await readVersion(dataDir, room, saved.id))?.state ?? new Uint8Array())).toBe("saved during the unload")
    })

    it("runs a delete and a save that arrive during an unload in their order: the save after the delete answers 404 and writes nothing", async () => {
      const drive = gatedDrive(new InMemoryDriveApi())
      await start({ driveTierForTests: drive.tier, versionGapMs: 60_000 })
      const room = randomUUID()
      drive.hold()
      const writesBefore = drive.writes()
      await visit(room, new Y.Doc(), "deleted during the unload")
      await waitFor(() => drive.writes() > writesBefore, 3000)
      const deleting = fetch(`${base()}/rooms/${room}`, { method: "DELETE" })
      await sleep(50)
      const saving = fetch(`${base()}/versions/${room}`, { method: "POST" })
      await sleep(50)
      drive.release()
      expect((await deleting).status).toBe(204)
      expect((await saving).status).toBe(404)
      // The unload saved its "close" version before the delete.
      expect((await versionsOnDisk(room)).map((version) => version.reason)).toEqual(["close"])
      expect(existsSync(roomFilePath(dataDir, room))).toBe(false)
      expect(await closeCodeOf(room)).toBe(DELETED_ROOM_CLOSE_CODE)
      expect(loaded(room)).toBe(false)
    })

    it("drops the waiting edit version of a room that a delete removed", async () => {
      await start({ versionGapMs: 300, roomUnloadGraceMs: 60_000 })
      const room = randomUUID()
      const socket = await openSocket(room)
      await typeParagraph(socket, new Y.Doc(), "never a version")
      expect((await fetch(`${base()}/rooms/${room}`, { method: "DELETE" })).status).toBe(204)
      await sleep(800)
      expect(existsSync(roomVersionsDir(dataDir, room))).toBe(false)
      expect(existsSync(roomFilePath(dataDir, room))).toBe(false)
      await closeSocket(socket)
    })

    it("keeps a save and a delete that arrive together apart: the room is deleted and leaves no room file", async () => {
      await start({ versionGapMs: 60_000 })
      const room = randomUUID()
      await visit(room, new Y.Doc(), "together")
      const [saved, deleted] = await Promise.all([fetch(`${base()}/versions/${room}`, { method: "POST" }), fetch(`${base()}/rooms/${room}`, { method: "DELETE" })])
      expect(deleted.status).toBe(204)
      expect([200, 404]).toContain(saved.status)
      await sleep(400)
      expect(existsSync(roomFilePath(dataDir, room))).toBe(false)
      expect(loaded(room)).toBe(false)
      expect(await closeCodeOf(room)).toBe(DELETED_ROOM_CLOSE_CODE)
    })
  })
})
