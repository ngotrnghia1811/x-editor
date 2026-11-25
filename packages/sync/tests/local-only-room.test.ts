import "fake-indexeddb/auto"
import * as Y from "yjs"
import { describe, expect, it } from "vitest"
import { createSyncClient } from "../src/create-sync-client"
import { isLocalOnlyRoom, LOCAL_ONLY_ROOM_PREFIX, localOnlyRoomId, localOnlyRoomName } from "../src/local-only-room"
import { clearLocalRoomData, roomDatabaseName } from "../src/local-room-data"
import { pullFromHub, replicateRoom } from "../src/replicate-room"
import type { StorageLike } from "../src/storage"

// Unit 35B: the local-only room of an opened file never reaches the hub. A
// fake WebSocket class counts every socket that a call tries to open, so a
// test fails the moment any path touches the network. Each rule has a control
// with a normal room: the same calls open a socket there. A guard that was
// removed makes the local-only assertions fail.
class CountingSocket {
  static opened: string[] = []
  binaryType = "arraybuffer"
  readyState = 0
  onopen: (() => void) | null = null
  onclose: (() => void) | null = null
  onerror: (() => void) | null = null
  onmessage: (() => void) | null = null
  constructor(url: string) {
    CountingSocket.opened.push(url)
  }
  send(): void {}
  close(): void {}
  addEventListener(): void {}
  removeEventListener(): void {}
}

function resetSockets(): void {
  CountingSocket.opened = []
}

function recordingStorage(): StorageLike & { writes: string[] } {
  const values = new Map<string, string>()
  const writes: string[] = []
  return {
    writes,
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => {
      writes.push(key)
      values.set(key, value)
    },
    removeItem: (key) => {
      values.delete(key)
    },
  }
}

const asPolyfill = CountingSocket as unknown as NonNullable<Parameters<typeof createSyncClient>[0]["webSocketPolyfill"]>

describe("the local-only room names", () => {
  it("name a room from an id and back", () => {
    const room = localOnlyRoomName("abc-123")
    expect(room).toBe(`${LOCAL_ONLY_ROOM_PREFIX}abc-123`)
    expect(isLocalOnlyRoom(room)).toBe(true)
    expect(localOnlyRoomId(room)).toBe("abc-123")
  })

  it("never name a normal room, the index, or an empty id", () => {
    expect(isLocalOnlyRoom("doc-1")).toBe(false)
    expect(isLocalOnlyRoom("__index")).toBe(false)
    expect(isLocalOnlyRoom("__files")).toBe(false)
    expect(localOnlyRoomId("doc-1")).toBeNull()
    expect(localOnlyRoomId(LOCAL_ONLY_ROOM_PREFIX)).toBeNull()
  })

  it("start with the two underscores that the editor reserves", () => {
    expect(LOCAL_ONLY_ROOM_PREFIX.startsWith("__")).toBe(true)
  })
})

describe("createSyncClient for a local-only room", () => {
  it("opens no socket with a hub address in the options", async () => {
    resetSockets()
    const client = createSyncClient({ room: localOnlyRoomName("a1"), initialHubUrl: "ws://127.0.0.1:17017", storage: null, webSocketPolyfill: asPolyfill })
    await client.whenIndexedDbSynced
    expect(CountingSocket.opened).toEqual([])
    expect(client.getHubUrl()).toBeNull()
    expect(client.connectionState.getState()).toBe("offline")
    await client.destroy()
  })

  it("opens no socket with a hub address in the storage", async () => {
    resetSockets()
    const storage = recordingStorage()
    storage.setItem("x-editor.hub-url", "ws://127.0.0.1:17017")
    storage.writes.length = 0
    const client = createSyncClient({ room: localOnlyRoomName("a2"), storage, webSocketPolyfill: asPolyfill })
    await client.whenIndexedDbSynced
    expect(CountingSocket.opened).toEqual([])
    expect(client.getHubUrl()).toBeNull()
    await client.destroy()
  })

  it("ignores setHubUrl and connect, and writes no address to the storage", async () => {
    resetSockets()
    const storage = recordingStorage()
    const client = createSyncClient({ room: localOnlyRoomName("a3"), storage, webSocketPolyfill: asPolyfill })
    await client.whenIndexedDbSynced
    storage.writes.length = 0
    client.setHubUrl("ws://127.0.0.1:17017")
    client.connect()
    expect(CountingSocket.opened).toEqual([])
    expect(client.getHubUrl()).toBeNull()
    expect(storage.writes).toEqual([])
    expect(client.connectionState.getState()).toBe("offline")
    await client.destroy()
  })

  it("keeps the text in the local copy, so a restart still has it", async () => {
    const room = localOnlyRoomName("a4")
    const writer = createSyncClient({ room, storage: null, webSocketPolyfill: asPolyfill })
    await writer.whenIndexedDbSynced
    writer.doc.getText("body").insert(0, "text of an opened file")
    await writer.destroy()
    const reader = createSyncClient({ room, storage: null, webSocketPolyfill: asPolyfill })
    await reader.whenIndexedDbSynced
    expect(reader.doc.getText("body").toString()).toBe("text of an opened file")
    await reader.destroy()
  })

  it("control: a normal room opens a socket for the same calls", async () => {
    resetSockets()
    const client = createSyncClient({ room: "normal-room", initialHubUrl: "ws://127.0.0.1:17017", storage: null, webSocketPolyfill: asPolyfill })
    await client.whenIndexedDbSynced
    expect(CountingSocket.opened.length).toBeGreaterThan(0)
    expect(client.getHubUrl()).toBe("ws://127.0.0.1:17017")
    await client.destroy()
  })
})

describe("replicateRoom and pullFromHub for a local-only room", () => {
  it("replicateRoom reads the local copy and opens no socket", async () => {
    resetSockets()
    const room = localOnlyRoomName("b1")
    const seed = createSyncClient({ room, storage: null })
    await seed.whenIndexedDbSynced
    seed.doc.getText("body").insert(0, "local text")
    await seed.destroy()
    const result = await replicateRoom({ room, hubUrl: "ws://127.0.0.1:17017", read: (doc) => doc.getText("body").toString(), webSocketPolyfill: asPolyfill })
    expect(CountingSocket.opened).toEqual([])
    expect(result.pulled).toBe(false)
    expect(result.value).toBe("local text")
  })

  it("control: replicateRoom of a normal room tries the hub", async () => {
    resetSockets()
    const room = "normal-b2"
    const promise = replicateRoom({ room, hubUrl: "ws://127.0.0.1:17017", read: () => "", webSocketPolyfill: asPolyfill, timeoutMs: 50 })
    await promise
    expect(CountingSocket.opened.length).toBe(1)
  })

  it("pullFromHub refuses a local-only room before it opens a socket", async () => {
    resetSockets()
    const doc = new Y.Doc()
    await expect(pullFromHub("ws://127.0.0.1:17017", localOnlyRoomName("b3"), doc, 50, undefined, asPolyfill as never)).rejects.toThrow(/local-only/)
    expect(CountingSocket.opened).toEqual([])
    doc.destroy()
  })
})

describe("clearLocalRoomData for a local-only room", () => {
  it("deletes the copy of an opened entry", async () => {
    const room = localOnlyRoomName("c1")
    const client = createSyncClient({ room, storage: null })
    await client.whenIndexedDbSynced
    await client.destroy()
    expect((await indexedDB.databases()).map((database) => database.name)).toContain(roomDatabaseName(room))
    await clearLocalRoomData(room)
    expect((await indexedDB.databases()).map((database) => database.name)).not.toContain(roomDatabaseName(room))
  })

  it("still refuses the other reserved rooms", async () => {
    await expect(clearLocalRoomData("__index")).rejects.toThrow(/reserved/)
    await expect(clearLocalRoomData("__files")).rejects.toThrow(/reserved/)
  })
})
