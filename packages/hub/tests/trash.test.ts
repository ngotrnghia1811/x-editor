import "fake-indexeddb/auto"
import { randomUUID } from "node:crypto"
import { existsSync } from "node:fs"
import { mkdir, mkdtemp, readdir, readFile, rm, utimes, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { createSyncClient } from "@x-editor/sync"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import * as Y from "yjs"
import { roomFilePath } from "../src/persistence"
import { startHub, type Hub, type HubOptions } from "../src/server"
import { purgeTrash, trashDir, TRASH_RETENTION_MS, writeTrashItem, EMPTY_TRASH_METADATA, parseTrashMetadata, TRASH_COLOR_TAGS } from "../src/trash"
import { waitFor, waitForState, wsPolyfill } from "./test-helpers"

// Unit 24B, S2: a room delete moves the room into the hub trash. The trash
// lists its items, restores an item as a NEW room, and purges an item 30
// days after its delete. Every test runs a real hub on an ephemeral port,
// with Drive off, and moves a fake clock instead of waiting.
const DAY_MS = 24 * 60 * 60 * 1000
const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))
const START_TIME = Date.UTC(2026, 8, 1, 12, 0, 0)

interface TrashListBody {
  retentionDays: number
  items: Array<{ id: string; title: string | null; deletedAt: number; purgeAt: number }>
}

interface RestoreBody {
  room: string
  title: string | null
  titleIsExplicit: boolean
  createdAt: number | null
  updatedAt: number | null
  pinned: boolean
  deletedAt: number
  formerRoom?: string
  formerIds?: string[]
  groupId?: string | null
  template?: boolean
  dailyDate?: string | null
  colorTag?: string | null
  state: string
}

describe("hub trash", () => {
  let dataDir: string
  let hub: Hub | undefined
  let clock: number

  async function start(extra: Partial<HubOptions> = {}): Promise<Hub> {
    hub = await startHub({ host: "127.0.0.1", port: 0, dataDir, allowedOrigins: [], now: () => clock, ...extra })
    return hub
  }

  function base(): string {
    return `http://127.0.0.1:${hub?.port ?? 0}`
  }

  // Writes `text` into a new room through a real client, and waits until
  // the hub saved the room file.
  async function roomWithText(text: string): Promise<string> {
    const room = randomUUID()
    const client = createSyncClient({ room, initialHubUrl: `ws://127.0.0.1:${hub?.port ?? 0}`, webSocketPolyfill: wsPolyfill })
    await waitForState(client.connectionState, "synced")
    client.doc.getText("body").insert(0, text)
    await waitFor(() => existsSync(roomFilePath(dataDir, room)))
    await client.destroy()
    return room
  }

  function deleteRoom(room: string, body?: unknown): Promise<Response> {
    return fetch(`${base()}/rooms/${encodeURIComponent(room)}`, {
      method: "DELETE",
      ...(body === undefined ? {} : { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
    })
  }

  async function listTrash(): Promise<TrashListBody> {
    const response = await fetch(`${base()}/trash`)
    expect(response.status).toBe(200)
    return (await response.json()) as TrashListBody
  }

  function restore(id: string, headers: Record<string, string> = {}): Promise<Response> {
    return fetch(`${base()}/trash/${encodeURIComponent(id)}/restore`, { method: "POST", headers })
  }

  beforeEach(async () => {
    dataDir = await mkdtemp(path.join(tmpdir(), "x-editor-hub-trash-"))
    clock = START_TIME
  })

  afterEach(async () => {
    await hub?.close()
    hub = undefined
    await rm(dataDir, { recursive: true, force: true })
  })

  it("moves a deleted room into the trash with its title and the delete time", async () => {
    await start()
    const room = await roomWithText("text that goes to the trash")
    const response = await deleteRoom(room, { title: "Trash Title", titleIsExplicit: true, createdAt: 11, updatedAt: 22, pinned: true })
    expect(response.status).toBe(204)
    expect(existsSync(roomFilePath(dataDir, room))).toBe(false)

    const list = await listTrash()
    expect(list.retentionDays).toBe(30)
    expect(list.items).toHaveLength(1)
    expect(list.items[0]).toMatchObject({ title: "Trash Title", deletedAt: START_TIME, purgeAt: START_TIME + 30 * DAY_MS })
    const files = await readdir(trashDir(dataDir))
    expect(files.sort()).toEqual([`${list.items[0]?.id}.json`, `${list.items[0]?.id}.ybin`].sort())
  })

  it("keeps the newest text of a room that is open on the hub at the delete", async () => {
    await start()
    const room = randomUUID()
    const client = createSyncClient({ room, initialHubUrl: `ws://127.0.0.1:${hub?.port ?? 0}`, webSocketPolyfill: wsPolyfill })
    await waitForState(client.connectionState, "synced")
    client.doc.getText("body").insert(0, "typed just before the delete")
    // The hub has the update in memory, but its 1-second file write has
    // not run yet.
    await sleep(150)
    expect((await deleteRoom(room, { title: "Open Room" })).status).toBe(204)
    await client.destroy()

    const [item] = (await listTrash()).items
    const restored = (await (await restore(item?.id ?? "")).json()) as RestoreBody
    const doc = new Y.Doc()
    Y.applyUpdate(doc, new Uint8Array(Buffer.from(restored.state, "base64")))
    expect(doc.getText("body").toString()).toBe("typed just before the delete")
  })

  it("lists the trash newest delete first, and an older editor gives an item with no title", async () => {
    await start()
    const first = await roomWithText("first")
    const second = await roomWithText("second")
    await deleteRoom(first, { title: "First" })
    clock += 5000
    // No body, the way an editor build older than Unit 24B deletes.
    await deleteRoom(second)
    const list = await listTrash()
    expect(list.items.map((item) => item.title)).toEqual([null, "First"])
    expect(list.items.map((item) => item.deletedAt)).toEqual([START_TIME + 5000, START_TIME])
  })

  it("moves a room file that Yjs cannot read into the trash as it is, and still deletes the room", async () => {
    await start()
    const room = randomUUID()
    await mkdir(dataDir, { recursive: true })
    await writeFile(roomFilePath(dataDir, room), new Uint8Array([0]))
    expect((await deleteRoom(room, { title: "Broken" })).status).toBe(204)
    expect(existsSync(roomFilePath(dataDir, room))).toBe(false)
    const [item] = (await listTrash()).items
    expect(item?.title).toBe("Broken")
    const stateFile = path.join(trashDir(dataDir), `${item?.id ?? ""}.ybin`)
    expect(new Uint8Array(await readFile(stateFile))).toEqual(new Uint8Array([0]))
  })

  it("puts nothing in the trash for a room that the hub never saw", async () => {
    await start()
    expect((await deleteRoom(randomUUID(), { title: "Never saved" })).status).toBe(204)
    expect((await listTrash()).items).toHaveLength(0)
  })

  it("restores an item as a new room with the same text, and removes it from the trash", async () => {
    await start()
    const room = await roomWithText("text to restore")
    await deleteRoom(room, { title: "Restore Me", titleIsExplicit: true, createdAt: 100, updatedAt: 200, pinned: false })
    const [item] = (await listTrash()).items

    const response = await restore(item?.id ?? "")
    expect(response.status).toBe(200)
    const body = (await response.json()) as RestoreBody
    expect(body.room).not.toBe(room)
    expect(body).toMatchObject({ title: "Restore Me", titleIsExplicit: true, createdAt: 100, updatedAt: 200, pinned: false, deletedAt: START_TIME })
    // Unit 27C, W3: the answer names the old room, so a link to it still
    // finds the restored document.
    expect(body.formerRoom).toBe(room)
    expect(body.formerIds).toEqual([])
    expect(existsSync(roomFilePath(dataDir, body.room))).toBe(true)
    expect(existsSync(roomFilePath(dataDir, room))).toBe(false)
    expect((await listTrash()).items).toHaveLength(0)
    expect(await readdir(trashDir(dataDir))).toEqual([])

    // A client of the new room gets the text from the hub.
    const reader = createSyncClient({ room: body.room, initialHubUrl: `ws://127.0.0.1:${hub?.port ?? 0}`, webSocketPolyfill: wsPolyfill })
    await waitForState(reader.connectionState, "synced")
    expect(reader.doc.getText("body").toString()).toBe("text to restore")
    await reader.destroy()
  })

  // Unit 27C, W3: a document that a restore moved once already carries its
  // earlier ids. The trash keeps them, and the next restore gives them back
  // with the room that the delete removed.
  it("keeps the former ids of a delete, and a restore answers with them and with the old room", async () => {
    await start()
    const room = await roomWithText("restored twice")
    await deleteRoom(room, { title: "Twice", formerIds: ["first-id", "__index"] })
    const [item] = (await listTrash()).items
    const body = (await (await restore(item?.id ?? "")).json()) as RestoreBody
    expect(body.formerRoom).toBe(room)
    expect(body.formerIds).toEqual(["first-id"])
  })

  // Unit 27D, W2: the group, the template mark, and the daily date go into
  // the trash with the delete, and come back with the restore.
  it("keeps the group, the template mark, and the daily date of a delete, and a restore answers with them", async () => {
    await start()
    const room = await roomWithText("grouped template")
    await deleteRoom(room, { title: "Daily", groupId: "group-1", template: true, dailyDate: "2026-10-05" })
    const [item] = (await listTrash()).items
    const body = (await (await restore(item?.id ?? "")).json()) as RestoreBody
    expect(body).toMatchObject({ groupId: "group-1", template: true, dailyDate: "2026-10-05" })
  })

  // Unit 34D: the color tag goes into the trash item, and a restore answers
  // with it. An unknown color is dropped, not refused.
  it("keeps the color tag of a delete in the trash item, and a restore answers with it", async () => {
    await start()
    const room = await roomWithText("tagged")
    expect((await deleteRoom(room, { title: "Tagged", colorTag: "green" })).status).toBe(204)
    const [item] = (await listTrash()).items
    const stored = JSON.parse(await readFile(path.join(trashDir(dataDir), `${item?.id ?? ""}.json`), "utf-8")) as { colorTag: unknown }
    expect(stored.colorTag).toBe("green")
    const body = (await (await restore(item?.id ?? "")).json()) as RestoreBody
    expect(body.colorTag).toBe("green")
  })

  it("drops an unknown color tag, still deletes the room, and a restore answers with no tag", async () => {
    await start()
    const room = await roomWithText("odd color")
    expect((await deleteRoom(room, { title: "Odd", colorTag: "magenta" })).status).toBe(204)
    expect(existsSync(roomFilePath(dataDir, room))).toBe(false)
    const [item] = (await listTrash()).items
    const body = (await (await restore(item?.id ?? "")).json()) as RestoreBody
    expect(body.colorTag).toBeNull()
  })

  it("answers 404 for a restore of an item that is not in the trash, and 400 for a bad id", async () => {
    await start()
    const missing = await restore(randomUUID())
    expect(missing.status).toBe(404)
    expect(((await missing.json()) as { error: string }).error).toContain("no such item")
    expect((await restore("not-an-id")).status).toBe(400)
    expect((await restore("..%2F..%2Fetc")).status).toBe(400)
  })

  it("answers 404 for a second restore of the same item", async () => {
    await start()
    const room = await roomWithText("restore once")
    await deleteRoom(room, { title: "Once" })
    const [item] = (await listTrash()).items
    expect((await restore(item?.id ?? "")).status).toBe(200)
    expect((await restore(item?.id ?? "")).status).toBe(404)
  })

  it("refuses the trash list and a restore from a web page that is not allowed, and serves an allowed one", async () => {
    await start()
    const room = await roomWithText("private text")
    await deleteRoom(room, { title: "Private" })
    const [item] = (await listTrash()).items
    const evil = { origin: "https://evil.example" }
    expect((await fetch(`${base()}/trash`, { headers: evil })).status).toBe(403)
    expect((await restore(item?.id ?? "", evil)).status).toBe(403)
    expect((await listTrash()).items).toHaveLength(1)

    const allowed = "http://localhost:5173"
    const preflight = await fetch(`${base()}/trash/${item?.id ?? ""}/restore`, { method: "OPTIONS", headers: { origin: allowed } })
    expect(preflight.headers.get("access-control-allow-methods")).toContain("POST")
    const listed = await fetch(`${base()}/trash`, { headers: { origin: allowed } })
    expect(listed.status).toBe(200)
    expect(listed.headers.get("access-control-allow-origin")).toBe(allowed)
    expect((await restore(item?.id ?? "", { origin: allowed })).status).toBe(200)
  })

  it("purges an item 30 days after its delete, at the next hub start", async () => {
    await start()
    const room = await roomWithText("old text")
    await deleteRoom(room, { title: "Old" })
    await hub?.close()

    clock = START_TIME + TRASH_RETENTION_MS - 1
    await start()
    expect((await listTrash()).items).toHaveLength(1)
    await hub?.close()

    clock = START_TIME + TRASH_RETENTION_MS
    await start()
    expect((await listTrash()).items).toHaveLength(0)
    expect(await readdir(trashDir(dataDir))).toEqual([])
  })

  it("purges an item on the timer while the hub runs", async () => {
    await start({ trashPurgeIntervalMs: 20 })
    const keep = await roomWithText("newer text")
    const old = await roomWithText("older text")
    await deleteRoom(old, { title: "Older" })
    clock += 10 * DAY_MS
    await deleteRoom(keep, { title: "Newer" })
    clock = START_TIME + TRASH_RETENTION_MS + 1
    await sleep(100)
    const titles = (await listTrash()).items.map((item) => item.title)
    expect(titles).toEqual(["Newer"])
  })
})

describe("purgeTrash", () => {
  let dataDir: string

  beforeEach(async () => {
    dataDir = await mkdtemp(path.join(tmpdir(), "x-editor-trash-purge-"))
  })

  afterEach(async () => {
    await rm(dataDir, { recursive: true, force: true })
  })

  it("removes a state file with no entry file once its file time is 30 days old", async () => {
    const kept = await writeTrashItem(dataDir, { room: "kept", state: new Uint8Array([1]), deletedAt: START_TIME, metadata: EMPTY_TRASH_METADATA })
    await mkdir(trashDir(dataDir), { recursive: true })
    const orphan = path.join(trashDir(dataDir), `${randomUUID()}.ybin`)
    await writeFile(orphan, new Uint8Array([2]))
    const oldTime = new Date(START_TIME)
    await utimes(orphan, oldTime, oldTime)

    const purged = await purgeTrash(dataDir, START_TIME + TRASH_RETENTION_MS - 1)
    expect(purged).toEqual([])
    expect(existsSync(orphan)).toBe(true)

    await purgeTrash(dataDir, START_TIME + TRASH_RETENTION_MS)
    expect(existsSync(orphan)).toBe(false)
    expect(await readdir(trashDir(dataDir))).toEqual([])
    expect(kept.id).toMatch(/^[0-9a-f-]{36}$/)
  })

  it("reads a delete body with checks, and a wrong field takes its empty value", () => {
    expect(parseTrashMetadata({ title: "  A  ", titleIsExplicit: true, createdAt: 1, updatedAt: 2, pinned: true })).toEqual({
      title: "A",
      titleIsExplicit: true,
      createdAt: 1,
      updatedAt: 2,
      pinned: true,
      formerIds: [],
      groupId: null,
      template: false,
      dailyDate: null,
      colorTag: null,
    })
    expect(parseTrashMetadata({ title: 5, titleIsExplicit: "yes", createdAt: Number.NaN, pinned: 1 })).toEqual(EMPTY_TRASH_METADATA)
    expect(parseTrashMetadata("text")).toEqual(EMPTY_TRASH_METADATA)
    expect(parseTrashMetadata({ title: "x".repeat(5000) }).title).toHaveLength(1000)
  })

  // Unit 27C, W3: the former ids of a document come from the network too.
  it("keeps only former ids that are room names, with no reserved name, no repeat, and at most 20", () => {
    expect(parseTrashMetadata({ formerIds: ["a-1", "a-1", "__index", "x/y", "", 7, "b_2"] }).formerIds).toEqual(["a-1", "b_2"])
    expect(parseTrashMetadata({ formerIds: "a-1" }).formerIds).toEqual([])
    const many = Array.from({ length: 30 }, (_, index) => `id-${index}`)
    expect(parseTrashMetadata({ formerIds: many }).formerIds).toEqual(many.slice(-20))
  })

  // Unit 27D, W2: the group, the template mark, and the daily date come from
  // the network too.
  it("keeps the group id, the template mark, and the daily date only in their own shapes", () => {
    expect(parseTrashMetadata({ groupId: "g-1", template: true, dailyDate: "2026-10-05" })).toMatchObject({ groupId: "g-1", template: true, dailyDate: "2026-10-05" })
    expect(parseTrashMetadata({ groupId: "../x", template: "yes", dailyDate: "Monday" })).toMatchObject({ groupId: null, template: false, dailyDate: null })
    expect(parseTrashMetadata({ groupId: "g".repeat(129), dailyDate: "2026-10-5" })).toMatchObject({ groupId: null, dailyDate: null })
  })

  // Unit 34D: the color tag is one of the 9 colors of Unit 34B, or none.
  it("keeps a color tag only when it is one of the 9 colors", () => {
    for (const color of TRASH_COLOR_TAGS) expect(parseTrashMetadata({ colorTag: color }).colorTag).toBe(color)
    expect(TRASH_COLOR_TAGS).toHaveLength(9)
    for (const odd of ["magenta", "Green", "", 3, null, ["red"]]) expect(parseTrashMetadata({ colorTag: odd }).colorTag).toBeNull()
  })
})
