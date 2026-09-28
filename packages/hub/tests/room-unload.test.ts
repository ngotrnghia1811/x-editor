import { randomUUID } from "node:crypto"
import { existsSync } from "node:fs"
import { mkdtemp, readdir, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { pullFromHub } from "@x-editor/sync"
import * as encoding from "lib0/encoding"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import WS from "ws"
import * as syncProtocol from "y-protocols/sync"
import * as Y from "yjs"
import type { DriveTierRuntime } from "../src/drive/drive-tier-runtime"
import { DriveRoomStore } from "../src/drive/drive-room-store"
import { roomFilePath } from "../src/persistence"
import { startHub, type Hub, type HubOptions } from "../src/server"
import { InMemoryDriveApi, SimulatedDriveError } from "./drive/in-memory-drive-api"
import { waitFor, wsPolyfill } from "./test-helpers"

// Unit 25A: the hub drops a room from memory when its last client left and
// the grace ended, after it wrote the room to disk (and to Drive, when that
// tier is on). Every test runs a real hub on an ephemeral loopback port,
// with a short grace, and with Drive off unless the test names
// `InMemoryDriveApi`.
const GRACE_MS = 200
const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))
const readBody = (doc: Y.Doc): string => doc.getText("body").toString()

describe("room unload", () => {
  let dataDir: string
  let hub: Hub | undefined
  let hubUrl: string

  async function start(extra: Partial<HubOptions> = {}): Promise<Hub> {
    hub = await startHub({ host: "127.0.0.1", port: 0, dataDir, allowedOrigins: [], roomUnloadGraceMs: GRACE_MS, ...extra })
    hubUrl = `ws://127.0.0.1:${hub.port}`
    return hub
  }

  beforeEach(async () => {
    dataDir = await mkdtemp(path.join(tmpdir(), "x-editor-room-unload-"))
  })

  afterEach(async () => {
    await hub?.close()
    hub = undefined
    await rm(dataDir, { recursive: true, force: true })
  })

  // A raw client: opens the room, sends one update, waits for the hub to
  // take it, and closes, the way a machine sends an edit.
  async function openSocket(room: string): Promise<WS> {
    const socket = new WS(`${hubUrl}/${room}`)
    await new Promise<void>((resolve, reject) => {
      socket.once("open", () => resolve())
      socket.once("error", reject)
    })
    return socket
  }

  function sendUpdate(socket: WS, update: Uint8Array): void {
    const encoder = encoding.createEncoder()
    encoding.writeVarUint(encoder, 0)
    syncProtocol.writeUpdate(encoder, update)
    socket.send(encoding.toUint8Array(encoder))
  }

  async function closeSocket(socket: WS): Promise<void> {
    if (socket.readyState === WS.CLOSED) return
    await new Promise<void>((resolve) => {
      socket.once("close", () => resolve())
      socket.close()
    })
  }

  async function write(room: string, writer: Y.Doc, change: (doc: Y.Doc) => void): Promise<void> {
    const before = Y.encodeStateVector(writer)
    change(writer)
    const socket = await openSocket(room)
    sendUpdate(socket, Y.encodeStateAsUpdate(writer, before))
    // The hub reads the message before the close frame.
    await sleep(50)
    await closeSocket(socket)
  }

  async function read(room: string): Promise<string> {
    const doc = new Y.Doc()
    await pullFromHub(hubUrl, room, doc, 5000, undefined, wsPolyfill)
    return readBody(doc)
  }

  function typeText(text: string) {
    return (doc: Y.Doc): void => {
      const body = doc.getText("body")
      body.insert(body.length, text)
    }
  }

  const loaded = (room: string): boolean => hub?.loadedRooms().includes(room) ?? false

  it("drops a room after its last client left and the grace ended, and a later open loads every change from disk", async () => {
    await start()
    const room = randomUUID()
    const writer = new Y.Doc()
    await write(room, writer, typeText("first line"))
    await write(room, writer, typeText(", second line"))
    expect(loaded(room)).toBe(true)

    await waitFor(() => !loaded(room), 3000)
    expect(existsSync(roomFilePath(dataDir, room))).toBe(true)

    expect(await read(room)).toBe("first line, second line")
    expect(loaded(room)).toBe(true)
    await waitFor(() => !loaded(room), 3000)
  })

  it("keeps a room in memory for a reconnect within the grace, so the hub does not read the file again", async () => {
    await start({ roomUnloadGraceMs: 1500 })
    const room = randomUUID()
    await write(room, new Y.Doc(), typeText("text in memory"))
    await sleep(1100)
    // The room file now holds other text. A hub that read the file again
    // would answer with it.
    const other = new Y.Doc()
    other.getText("body").insert(0, "text of a changed file")
    await writeFile(roomFilePath(dataDir, room), Y.encodeStateAsUpdate(other))

    expect(await read(room)).toBe("text in memory")
    expect(loaded(room)).toBe(true)

    // After the grace, the unload writes nothing, because the room did not
    // change, and the next open reads the file.
    await waitFor(() => !loaded(room), 5000)
    expect(await read(room)).toBe("text of a changed file")
  })

  it("drops all of 240 rooms that one pass pulled, and a pull of a missing room leaves no file", async () => {
    await start()
    const rooms: string[] = []
    for (let index = 0; index < 240; index += 1) {
      const room = `pass-${index}`
      const doc = new Y.Doc()
      doc.getText("body").insert(0, `document ${index}`)
      await writeFile(roomFilePath(dataDir, room), Y.encodeStateAsUpdate(doc))
      rooms.push(room)
    }
    const missing = randomUUID()
    for (const room of [...rooms, missing]) await read(room)
    await waitFor(() => (hub?.loadedRooms().length ?? -1) === 0, 5000)
    expect(existsSync(roomFilePath(dataDir, missing))).toBe(false)
    const files = (await readdir(dataDir)).filter((name) => name.endsWith(".ybin"))
    expect(files).toHaveLength(240)
    expect(await read("pass-239")).toBe("document 239")
  })

  it("closing the hub writes a room that still waits for its unload", async () => {
    await start({ roomUnloadGraceMs: 60_000 })
    const room = randomUUID()
    const socket = await openSocket(room)
    const writer = new Y.Doc()
    writer.getText("body").insert(0, "written before the close")
    sendUpdate(socket, Y.encodeStateAsUpdate(writer))
    await sleep(50)
    await closeSocket(socket)
    await hub?.close()
    hub = undefined
    await start()
    expect(await read(room)).toBe("written before the close")
  })

  describe("races with a slow Drive write", () => {
    // A Drive store whose chunk write waits for `release`, so a test can act
    // while an unload waits in its flush.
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

    it("keeps an update that a client sends while the unload writes the room", async () => {
      const api = new InMemoryDriveApi()
      const drive = gatedDrive(api)
      await start({ driveTierForTests: drive.tier })
      const room = randomUUID()
      const writer = new Y.Doc()
      await write(room, writer, typeText("before the unload"))
      drive.hold()
      const writesBefore = drive.writes()
      // The unload starts and waits in its Drive write.
      await waitFor(() => drive.writes() > writesBefore, 3000)
      expect(loaded(room)).toBe(true)

      // A client comes back and sends an edit while the unload waits.
      const socket = await openSocket(room)
      const before = Y.encodeStateVector(writer)
      writer.getText("body").insert(writer.getText("body").length, " and during it")
      sendUpdate(socket, Y.encodeStateAsUpdate(writer, before))
      await sleep(100)
      drive.release()
      await sleep(200)
      await closeSocket(socket)

      expect(await read(room)).toBe("before the unload and during it")
      await waitFor(() => !loaded(room), 5000)
      // Disk and Drive both hold the edit after the unload.
      const fromDrive = new Y.Doc()
      await new DriveRoomStore(api, { room, deviceId: drive.tier.deviceId }).restoreInto(fromDrive)
      expect(readBody(fromDrive)).toBe("before the unload and during it")
      expect(await read(room)).toBe("before the unload and during it")
    })

    it("runs a delete that arrives during the unload after it, moves the whole room to the trash, and no file comes back", async () => {
      const api = new InMemoryDriveApi()
      const drive = gatedDrive(api)
      await start({ driveTierForTests: drive.tier })
      const room = randomUUID()
      await write(room, new Y.Doc(), typeText("text to delete"))
      drive.hold()
      const writesBefore = drive.writes()
      await waitFor(() => drive.writes() > writesBefore, 3000)

      const deleting = fetch(`http://127.0.0.1:${hub?.port}/rooms/${room}`, { method: "DELETE", headers: { "content-type": "application/json" }, body: JSON.stringify({ title: "Race" }) })
      await sleep(100)
      drive.release()
      expect((await deleting).status).toBe(204)
      await sleep(1500)
      expect(existsSync(roomFilePath(dataDir, room))).toBe(false)
      expect(loaded(room)).toBe(false)

      const list = (await (await fetch(`http://127.0.0.1:${hub?.port}/trash`)).json()) as { items: Array<{ id: string; title: string }> }
      expect(list.items.map((item) => item.title)).toEqual(["Race"])
      const restored = (await (await fetch(`http://127.0.0.1:${hub?.port}/trash/${list.items[0]?.id ?? ""}/restore`, { method: "POST" })).json()) as { room: string }
      expect(await read(restored.room)).toBe("text to delete")
    })
  })

  it("drops a restored room after the grace, and the room opens again with its text", async () => {
    await start()
    const room = randomUUID()
    await write(room, new Y.Doc(), typeText("restore me"))
    const base = `http://127.0.0.1:${hub?.port}`
    expect((await fetch(`${base}/rooms/${room}`, { method: "DELETE" })).status).toBe(204)
    const list = (await (await fetch(`${base}/trash`)).json()) as { items: Array<{ id: string }> }
    const restored = (await (await fetch(`${base}/trash/${list.items[0]?.id ?? ""}/restore`, { method: "POST" })).json()) as { room: string }
    expect(loaded(restored.room)).toBe(true)
    await waitFor(() => !loaded(restored.room), 3000)
    expect(await read(restored.room)).toBe("restore me")
  })

  describe("with the Drive tier on (InMemoryDriveApi)", () => {
    function driveTier(api: InMemoryDriveApi): DriveTierRuntime {
      const deviceId = randomUUID()
      return { deviceId, makeRoomStore: (room: string) => new DriveRoomStore(api, { room, deviceId }) }
    }

    it("opens an unloaded room again with all its content, also when the local file is gone", async () => {
      const api = new InMemoryDriveApi()
      await start({ driveTierForTests: driveTier(api) })
      const room = randomUUID()
      const writer = new Y.Doc()
      await write(room, writer, typeText("on disk"))
      await write(room, writer, typeText(" and on Drive"))
      await waitFor(() => !loaded(room), 3000)
      expect(await api.listFiles({ appProperties: { xeRoom: room } })).not.toHaveLength(0)

      expect(await read(room)).toBe("on disk and on Drive")
      await waitFor(() => !loaded(room), 3000)
      // A pull only reads, so the unload after it writes no new chunk.
      const chunks = (await api.listFiles({ appProperties: { xeRoom: room } })).length
      await read(room)
      await waitFor(() => !loaded(room), 3000)
      expect(await api.listFiles({ appProperties: { xeRoom: room } })).toHaveLength(chunks)

      await rm(roomFilePath(dataDir, room))
      expect(await read(room)).toBe("on disk and on Drive")
      // The unload writes the local file again from the Drive copy.
      await waitFor(() => !loaded(room), 3000)
      expect(existsSync(roomFilePath(dataDir, room))).toBe(true)
    })

    it("keeps a room in memory while its Drive write fails, and drops it with its content on Drive once Drive works again", async () => {
      const api = new InMemoryDriveApi()
      const tier = driveTier(api)
      await start({ driveTierForTests: tier })
      const room = randomUUID()
      // WHY status 400: the Drive client does not retry it, so the unload
      // sees the failure at once.
      api.queueFailure("uploadFile", 1, () => new SimulatedDriveError(400, "simulated Drive failure"))
      await write(room, new Y.Doc(), typeText("kept until Drive has it"))
      // The Drive write of the first unload fails, so the room stays.
      await waitFor(() => api.callCounts.uploadFile >= 1, 3000)
      await sleep(GRACE_MS / 4)
      expect(loaded(room)).toBe(true)

      await waitFor(() => !loaded(room), 10_000)
      expect(api.callCounts.uploadFile).toBeGreaterThanOrEqual(2)
      const fromDrive = new Y.Doc()
      await new DriveRoomStore(api, { room, deviceId: tier.deviceId }).restoreInto(fromDrive)
      expect(readBody(fromDrive)).toBe("kept until Drive has it")
    })
  })
})
