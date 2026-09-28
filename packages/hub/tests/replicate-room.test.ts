import "fake-indexeddb/auto"
import { randomUUID } from "node:crypto"
import { existsSync } from "node:fs"
import { mkdtemp, readdir, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { clearLocalRoomData, createSyncClient, replicateRoom, ReplicationAbortedError } from "@x-editor/sync"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import * as encoding from "lib0/encoding"
import WS from "ws"
import * as syncProtocol from "y-protocols/sync"
import * as Y from "yjs"
import { roomFilePath } from "../src/persistence"
import { startHub, type Hub } from "../src/server"
import { waitForState, wsPolyfill } from "./test-helpers"

// Unit 24C, S1: `replicateRoom` pulls the hub state of one room into the
// local IndexedDB copy, with no `WebsocketProvider`. Every test runs a real
// hub on an ephemeral port with Drive off, and `fake-indexeddb`.
const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))
const readBody = (doc: Y.Doc): string => doc.getText("body").toString()
// Longer than the save debounce of the hub (`persistence.ts`,
// `PERSIST_DEBOUNCE_MS`, 1000 ms), so a write that the hub got is on disk.
const AFTER_SAVE_DEBOUNCE_MS = 1500

describe("replicateRoom", () => {
  let dataDir: string
  let hub: Hub
  let hubUrl: string

  beforeEach(async () => {
    dataDir = await mkdtemp(path.join(tmpdir(), "x-editor-replicate-"))
    hub = await startHub({ host: "127.0.0.1", port: 0, dataDir, allowedOrigins: [] })
    hubUrl = `ws://127.0.0.1:${hub.port}`
  })

  afterEach(async () => {
    await hub.close()
    await rm(dataDir, { recursive: true, force: true })
  })

  // Another machine writes to a room. A raw socket sends one Yjs update, so
  // the writer never touches the fake IndexedDB that this machine uses.
  async function pushToHub(room: string, update: Uint8Array): Promise<void> {
    const socket = new WS(`${hubUrl}/${room}`)
    await new Promise<void>((resolve, reject) => {
      socket.once("open", () => resolve())
      socket.once("error", reject)
    })
    const encoder = encoding.createEncoder()
    encoding.writeVarUint(encoder, 0)
    syncProtocol.writeUpdate(encoder, update)
    socket.send(encoding.toUint8Array(encoder))
    await sleep(AFTER_SAVE_DEBOUNCE_MS)
    socket.close()
  }

  async function writeOnHub(room: string, text: string): Promise<Y.Doc> {
    const writer = new Y.Doc()
    writer.getText("body").insert(0, text)
    await pushToHub(room, Y.encodeStateAsUpdate(writer))
    expect(existsSync(roomFilePath(dataDir, room))).toBe(true)
    return writer
  }

  it("brings a room that this machine never opened into the local copy, and a later offline read shows it", async () => {
    const room = randomUUID()
    await writeOnHub(room, "text from another machine")

    const result = await replicateRoom({ room, hubUrl, read: readBody, webSocketPolyfill: wsPolyfill })
    expect(result).toEqual({ pulled: true, pullError: null, availableOffline: true, value: "text from another machine" })

    // No hub now: the local copy alone holds the text, and the pull marker
    // still counts the copy as available.
    const offline = await replicateRoom({ room, hubUrl: null, read: readBody })
    expect(offline).toEqual({ pulled: false, pullError: null, availableOffline: true, value: "text from another machine" })
  })

  it("keeps the local copy current: a second pull brings only the later edit", async () => {
    const room = randomUUID()
    const writer = await writeOnHub(room, "first")
    await replicateRoom({ room, hubUrl, read: readBody, webSocketPolyfill: wsPolyfill })

    const before = Y.encodeStateVector(writer)
    writer.getText("body").insert(5, " and second")
    await pushToHub(room, Y.encodeStateAsUpdate(writer, before))

    const result = await replicateRoom({ room, hubUrl, read: readBody, webSocketPolyfill: wsPolyfill })
    expect(result.value).toBe("first and second")
  })

  it("reads the local copy and reports the reason when the hub does not answer", async () => {
    const room = randomUUID()
    const closedPort = hub.port
    await hub.close()
    const result = await replicateRoom({ room, hubUrl: `ws://127.0.0.1:${closedPort}`, read: readBody, webSocketPolyfill: wsPolyfill, timeoutMs: 2000 })
    expect(result.pulled).toBe(false)
    expect(result.pullError).toMatch(/hub/)
    expect(result.availableOffline).toBe(false)
    expect(result.value).toBe("")
    hub = await startHub({ host: "127.0.0.1", port: 0, dataDir, allowedOrigins: [] })
  })

  // The hazard that decides the design of Unit 24C: `WebsocketProvider`
  // answers the sync step 1 of the hub with the updates of the local copy.
  // Before Unit 25A, after a delete on the hub, that answer wrote the
  // deleted text into a new room of the same name, and the hub saved it
  // again. Unit 25A: the hub refuses a deleted room name, so the provider
  // gets a close code that stops its reconnects, and no room file comes back.
  it("a provider with a local copy cannot bring a deleted room back: the hub refuses the name once, and the provider stops", async () => {
    const room = randomUUID()
    await writeOnHub(room, "deleted text")
    await replicateRoom({ room, hubUrl, read: readBody, webSocketPolyfill: wsPolyfill })
    const deleted = await fetch(`http://127.0.0.1:${hub.port}/rooms/${room}`, { method: "DELETE" })
    expect(deleted.status).toBe(204)
    expect(existsSync(roomFilePath(dataDir, room))).toBe(false)

    const refusals: string[] = []
    const spy = vi.spyOn(console, "log").mockImplementation((line: unknown) => {
      if (String(line).includes(`refused a connection to deleted room "${room}"`)) refusals.push(String(line))
    })
    try {
      const provider = createSyncClient({ room, initialHubUrl: hubUrl, webSocketPolyfill: wsPolyfill, storage: null, maxBackoffTimeMs: 200 })
      await waitForState(provider.connectionState, "error")
      // A provider that reconnects comes back within its backoff of at most
      // 200 ms. After 1.5 s, the hub still saw one attempt only.
      await sleep(1500)
      expect(provider.connectionState.getState()).toBe("error")
      await provider.destroy()
    } finally {
      spy.mockRestore()
    }
    expect(refusals).toHaveLength(1)
    await sleep(AFTER_SAVE_DEBOUNCE_MS)
    expect(existsSync(roomFilePath(dataDir, room))).toBe(false)
    expect(hub.loadedRooms()).not.toContain(room)
  })

  it("never brings a deleted room back to the hub: the pull ends with the refusal, and the local text stays local", async () => {
    const room = randomUUID()
    await writeOnHub(room, "deleted text")
    await replicateRoom({ room, hubUrl, read: readBody, webSocketPolyfill: wsPolyfill })
    const deleted = await fetch(`http://127.0.0.1:${hub.port}/rooms/${room}`, { method: "DELETE" })
    expect(deleted.status).toBe(204)

    const result = await replicateRoom({ room, hubUrl, read: readBody, webSocketPolyfill: wsPolyfill })
    expect(result.pulled).toBe(false)
    expect(result.pullError).toMatch(/code 4404/)
    expect(result.value).toBe("deleted text")
    await sleep(AFTER_SAVE_DEBOUNCE_MS)
    // No room file, no empty room in hub memory, and the trash holds the
    // one delete.
    expect(existsSync(roomFilePath(dataDir, room))).toBe(false)
    expect(hub.loadedRooms()).not.toContain(room)
    const trashFiles = (await readdir(path.join(dataDir, "trash"))).filter((name) => name.endsWith(".json"))
    expect(trashFiles).toHaveLength(1)
  })

  it("stops when the caller aborts, and leaves the local copy closed so a delete can run", async () => {
    const room = randomUUID()
    await writeOnHub(room, "text")
    const controller = new AbortController()
    controller.abort()
    await expect(replicateRoom({ room, hubUrl, read: readBody, signal: controller.signal, webSocketPolyfill: wsPolyfill })).rejects.toBeInstanceOf(
      ReplicationAbortedError,
    )

    const late = new AbortController()
    const running = replicateRoom({ room, hubUrl, read: readBody, signal: late.signal, webSocketPolyfill: wsPolyfill })
    late.abort()
    await expect(running).rejects.toBeInstanceOf(ReplicationAbortedError)
    // A delete of the local copy waits for every open connection. It ends,
    // so the job closed its connection.
    await clearLocalRoomData(room)
  })
})
