import { randomUUID } from "node:crypto"
import { existsSync } from "node:fs"
import { mkdtemp, readFile, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { pullFromHub } from "@x-editor/sync"
import * as encoding from "lib0/encoding"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import WS from "ws"
import * as syncProtocol from "y-protocols/sync"
import * as Y from "yjs"
import { DELETED_ROOMS_FILE_NAME } from "../src/deleted-rooms"
import { roomFilePath } from "../src/persistence"
import { DELETED_ROOM_CLOSE_CODE, hasUnseenChange, startHub, type Hub } from "../src/server"
import { EMPTY_TRASH_METADATA, writeTrashItem } from "../src/trash"
import { wsPolyfill } from "./test-helpers"

// Unit 25A: the hub refuses a room name that it deleted, and a delete that
// an editor queued runs only when the room holds no change that the
// deleting machine did not see. Real hub, ephemeral port, Drive off.
const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))
const readBody = (doc: Y.Doc): string => doc.getText("body").toString()
const toBase64 = (bytes: Uint8Array): string => Buffer.from(bytes).toString("base64")

describe("deleted room guard", () => {
  let dataDir: string
  let hub: Hub | undefined

  const base = (): string => `http://127.0.0.1:${hub?.port}`
  const hubUrl = (): string => `ws://127.0.0.1:${hub?.port}`

  async function start(): Promise<void> {
    hub = await startHub({ host: "127.0.0.1", port: 0, dataDir, allowedOrigins: [], roomUnloadGraceMs: 200 })
  }

  beforeEach(async () => {
    dataDir = await mkdtemp(path.join(tmpdir(), "x-editor-deleted-guard-"))
    await start()
  })

  afterEach(async () => {
    await hub?.close()
    hub = undefined
    await rm(dataDir, { recursive: true, force: true })
  })

  async function push(room: string, update: Uint8Array): Promise<void> {
    const socket = new WS(`${hubUrl()}/${room}`)
    await new Promise<void>((resolve, reject) => {
      socket.once("open", () => resolve())
      socket.once("error", reject)
    })
    const encoder = encoding.createEncoder()
    encoding.writeVarUint(encoder, 0)
    syncProtocol.writeUpdate(encoder, update)
    socket.send(encoding.toUint8Array(encoder))
    await sleep(50)
    await new Promise<void>((resolve) => {
      socket.once("close", () => resolve())
      socket.close()
    })
  }

  // The close code that the hub sends to a new socket for `room`.
  function closeCodeOf(room: string): Promise<number> {
    return new Promise((resolve, reject) => {
      const socket = new WS(`${hubUrl()}/${room}`)
      socket.once("close", (code) => resolve(code))
      socket.once("error", reject)
    })
  }

  async function read(room: string): Promise<string> {
    const doc = new Y.Doc()
    await pullFromHub(hubUrl(), room, doc, 5000, undefined, wsPolyfill)
    return readBody(doc)
  }

  function deleteRoom(room: string, body?: unknown): Promise<Response> {
    return fetch(`${base()}/rooms/${room}`, {
      method: "DELETE",
      ...(body === undefined ? {} : { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
    })
  }

  it("refuses a deleted name with close code 4404, with no room in memory and no file, also after a hub restart", async () => {
    const room = randomUUID()
    const doc = new Y.Doc()
    doc.getText("body").insert(0, "old text")
    await push(room, Y.encodeStateAsUpdate(doc))
    expect((await deleteRoom(room, { title: "Old" })).status).toBe(204)

    expect(await closeCodeOf(room)).toBe(DELETED_ROOM_CLOSE_CODE)
    expect(hub?.loadedRooms()).not.toContain(room)
    expect(existsSync(roomFilePath(dataDir, room))).toBe(false)
    expect(await readFile(path.join(dataDir, DELETED_ROOMS_FILE_NAME), "utf-8")).toContain(`"room":"${room}"`)

    await hub?.close()
    await start()
    expect(await closeCodeOf(room)).toBe(DELETED_ROOM_CLOSE_CODE)
    expect(existsSync(roomFilePath(dataDir, room))).toBe(false)
  })

  it("refuses the old name of a trash item that a hub older than Unit 25A wrote, with no deleted-rooms file", async () => {
    await hub?.close()
    const room = randomUUID()
    const doc = new Y.Doc()
    doc.getText("body").insert(0, "in the trash")
    await writeTrashItem(dataDir, { room, state: Y.encodeStateAsUpdate(doc), deletedAt: Date.now(), metadata: { ...EMPTY_TRASH_METADATA } })
    await start()
    expect(existsSync(path.join(dataDir, DELETED_ROOMS_FILE_NAME))).toBe(false)
    expect(await closeCodeOf(room)).toBe(DELETED_ROOM_CLOSE_CODE)
  })

  it("records a delete of a name that the hub never saw, so a later pull of it gets the refusal and makes no file", async () => {
    const room = randomUUID()
    expect((await deleteRoom(room)).status).toBe(204)
    await expect(read(room)).rejects.toThrow(/code 4404/)
    await sleep(300)
    expect(existsSync(roomFilePath(dataDir, room))).toBe(false)
    expect(hub?.loadedRooms()).not.toContain(room)
  })

  describe("a queued delete with the state vector that the deleting machine saw", () => {
    it("keeps the room and answers 409 when another machine changed it later", async () => {
      const room = randomUUID()
      const machineA = new Y.Doc()
      machineA.getText("body").insert(0, "shared text")
      await push(room, Y.encodeStateAsUpdate(machineA))
      // Machine A deletes while the hub is away, and keeps this vector.
      const seen = Y.encodeStateVector(machineA)

      // Machine B gets the room and edits it later.
      const machineB = new Y.Doc()
      Y.applyUpdate(machineB, Y.encodeStateAsUpdate(machineA))
      const before = Y.encodeStateVector(machineB)
      machineB.getText("body").insert(11, ", edited later")
      await push(room, Y.encodeStateAsUpdate(machineB, before))

      const answer = await deleteRoom(room, { title: "Shared", seenStateVector: toBase64(seen) })
      expect(answer.status).toBe(409)
      expect(((await answer.json()) as { reason: string }).reason).toBe("unseen-change")
      expect(await read(room)).toBe("shared text, edited later")
      const trash = (await (await fetch(`${base()}/trash`)).json()) as { items: unknown[] }
      expect(trash.items).toHaveLength(0)
      // The read above worked, so the hub did not record the name as deleted.
      expect(await readFile(path.join(dataDir, DELETED_ROOMS_FILE_NAME), "utf-8").catch(() => "")).not.toContain(room)
    })

    it("deletes the room when the vector covers every change on the hub, also with local changes that the hub never got", async () => {
      const room = randomUUID()
      const machineA = new Y.Doc()
      machineA.getText("body").insert(0, "text")
      await push(room, Y.encodeStateAsUpdate(machineA))
      // A later local edit that never reached the hub.
      machineA.getText("body").insert(4, " typed offline")
      await sleep(300)
      expect(hub?.loadedRooms()).not.toContain(room)

      const answer = await deleteRoom(room, { title: "Covered", seenStateVector: toBase64(Y.encodeStateVector(machineA)) })
      expect(answer.status).toBe(204)
      expect(existsSync(roomFilePath(dataDir, room))).toBe(false)
      const trash = (await (await fetch(`${base()}/trash`)).json()) as { items: Array<{ title: string }> }
      expect(trash.items.map((item) => item.title)).toEqual(["Covered"])
    })

    it("refuses a vector that is not valid with 400, and a body above 1 MiB with 413, and keeps the room", async () => {
      const room = randomUUID()
      const doc = new Y.Doc()
      doc.getText("body").insert(0, "stays")
      await push(room, Y.encodeStateAsUpdate(doc))
      expect((await deleteRoom(room, { seenStateVector: 42 })).status).toBe(400)
      expect((await deleteRoom(room, { title: "x".repeat(1024 * 1024 + 10) })).status).toBe(413)
      expect(await read(room)).toBe("stays")
    })
  })

  describe("the drop of an old room after an undo (copiedTo)", () => {
    it("answers 412 and keeps the old room until the copy room on the hub holds every item of it", async () => {
      const oldRoom = randomUUID()
      const copyRoom = randomUUID()
      const doc = new Y.Doc()
      doc.getText("body").insert(0, "undone text")
      const state = Y.encodeStateAsUpdate(doc)
      await push(oldRoom, state)

      expect((await deleteRoom(oldRoom, { title: "Undone", copiedTo: copyRoom })).status).toBe(412)
      expect(await read(oldRoom)).toBe("undone text")

      // The undo seeds the copy room, and the copy reaches the hub.
      await push(copyRoom, state)
      expect((await deleteRoom(oldRoom, { title: "Undone", copiedTo: copyRoom })).status).toBe(204)
      expect(existsSync(roomFilePath(dataDir, oldRoom))).toBe(false)
      expect(await closeCodeOf(oldRoom)).toBe(DELETED_ROOM_CLOSE_CODE)
      // No trash item, so a later restore cannot make a second document.
      const trash = (await (await fetch(`${base()}/trash`)).json()) as { items: unknown[] }
      expect(trash.items).toHaveLength(0)
      expect(await read(copyRoom)).toBe("undone text")
    })

    it("refuses a copy room name that is not valid, or the same name, with 400", async () => {
      const room = randomUUID()
      expect((await deleteRoom(room, { copiedTo: "a/b" })).status).toBe(400)
      expect((await deleteRoom(room, { copiedTo: room })).status).toBe(400)
    })
  })

  it("hasUnseenChange compares the items of a state with a state vector", () => {
    const a = new Y.Doc()
    a.getText("body").insert(0, "one")
    const state = Y.encodeStateAsUpdate(a)
    expect(hasUnseenChange(state, Y.decodeStateVector(Y.encodeStateVector(a)))).toBe(false)
    expect(hasUnseenChange(state, new Map())).toBe(true)
    // A removal adds no item, so the rule does not see it.
    const seen = Y.decodeStateVector(Y.encodeStateVector(a))
    a.getText("body").delete(0, 1)
    expect(hasUnseenChange(Y.encodeStateAsUpdate(a), seen)).toBe(false)
  })
})
