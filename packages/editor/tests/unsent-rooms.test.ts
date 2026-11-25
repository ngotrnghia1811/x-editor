import { describe, expect, it } from "vitest"
import * as Y from "yjs"
import { createConnectionStateStore, localOnlyRoomName } from "@x-editor/sync"
import type { QueueStorage } from "../src/workspace/hub-delete-queue"
import { waitForSyncedOrClosed } from "../src/workspace/room-state"
import {
  actionAfterSend,
  createUnsentRoomList,
  decideUnsentRoom,
  nudgeUpdatedAt,
  UNSENT_ROOM_GRACE_MS,
  UNSENT_ROOM_KEY_PREFIX,
  type RoomSendOutcome,
  type UnsentRoomListOptions,
} from "../src/workspace/unsent-rooms"
import type { DocumentEntry, DocumentsMap } from "../src/documents/document-index"

// Unit 34H: the list of rooms whose local state did not reach the hub. A fake
// `localStorage` and a fake hub, so every rule runs under plain Node.
function createStorage(): QueueStorage & { data: Map<string, string> } {
  const data = new Map<string, string>()
  return {
    data,
    get length() {
      return data.size
    },
    key: (index) => [...data.keys()][index] ?? null,
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => void data.set(key, value),
    removeItem: (key) => void data.delete(key),
  }
}

function setup(answers: RoomSendOutcome[] = [], overrides: Partial<UnsentRoomListOptions> = {}, storage = createStorage()) {
  const sent: string[] = []
  const nudged: string[] = []
  const inIndex = new Set<string>()
  let online = true
  let time = 100_000
  const list = createUnsentRoomList({
    storage,
    send: async (room) => {
      sent.push(room)
      return answers.length > 0 ? (answers.shift() ?? "synced") : "synced"
    },
    hasDocument: (room) => inIndex.has(room),
    canSend: () => online,
    onSent: (room) => nudged.push(room),
    now: () => time,
    ...overrides,
  })
  return {
    list,
    storage,
    sent,
    nudged,
    inIndex,
    setOnline: (value: boolean) => (online = value),
    advance: (ms: number) => (time += ms),
  }
}

describe("decideUnsentRoom", () => {
  it("sends a room in the index, waits for a new room, and drops a room that left the index", () => {
    const entry = { room: "a", markedAt: 1000, token: "t" }
    expect(decideUnsentRoom(entry, true, 1000)).toBe("send")
    expect(decideUnsentRoom(entry, true, 1000 + 10 * UNSENT_ROOM_GRACE_MS)).toBe("send")
    expect(decideUnsentRoom(entry, false, 1000 + UNSENT_ROOM_GRACE_MS - 1)).toBe("wait")
    expect(decideUnsentRoom(entry, false, 1000 + UNSENT_ROOM_GRACE_MS)).toBe("drop")
  })
})

describe("actionAfterSend", () => {
  it("clears a synced room, drops a refused room, and keeps a room with no answer", () => {
    expect(actionAfterSend("synced")).toBe("clear")
    expect(actionAfterSend("refused")).toBe("drop")
    expect(actionAfterSend("no-answer")).toBe("keep")
  })
})

describe("waitForSyncedOrClosed", () => {
  it("gives synced, refused for a closed connection (a deleted room), and no-answer after the time", async () => {
    const synced = createConnectionStateStore("connecting")
    const syncedWait = waitForSyncedOrClosed(synced, 1000)
    synced.setState("connected")
    synced.setState("synced")
    expect(await syncedWait).toBe("synced")

    const refused = createConnectionStateStore("connecting")
    const refusedWait = waitForSyncedOrClosed(refused, 1000)
    refused.setState("error")
    expect(await refusedWait).toBe("refused")

    expect(await waitForSyncedOrClosed(createConnectionStateStore("error"), 1000)).toBe("refused")
    expect(await waitForSyncedOrClosed(createConnectionStateStore("connecting"), 5)).toBe("no-answer")
  })
})

describe("nudgeUpdatedAt", () => {
  it("adds 1 ms to updatedAt, and leaves a missing entry alone", () => {
    const doc = new Y.Doc()
    const documents: DocumentsMap = doc.getMap<DocumentEntry>("documents")
    const entry: DocumentEntry = new Y.Map<unknown>()
    documents.set("a", entry)
    entry.set("updatedAt", 500)
    nudgeUpdatedAt(documents, "a")
    expect(entry.get("updatedAt")).toBe(501)
    nudgeUpdatedAt(documents, "missing")
    expect(documents.has("missing")).toBe(false)
  })
})

describe("createUnsentRoomList", () => {
  it("keeps a mark in storage under one key for each room", () => {
    const { list, storage } = setup()
    const token = list.mark("a")
    expect(token).not.toBeNull()
    const stored = JSON.parse(storage.data.get(`${UNSENT_ROOM_KEY_PREFIX}a`) ?? "{}") as { room?: string; token?: string }
    expect(stored.room).toBe("a")
    expect(stored.token).toBe(token)
    expect(list.entries().map((entry) => entry.room)).toEqual(["a"])
  })

  it("never lists a local-only room", () => {
    const { list, storage } = setup()
    expect(list.mark(localOnlyRoomName("abc"))).toBeNull()
    expect(storage.data.size).toBe(0)
  })

  it("clears a room only with the token of its last mark", () => {
    const { list } = setup()
    const first = list.mark("a") ?? ""
    const second = list.mark("a") ?? ""
    expect(second).not.toBe(first)
    list.clear("a", first)
    expect(list.entries()).toHaveLength(1)
    list.clear("a", second)
    expect(list.entries()).toHaveLength(0)
  })

  it("sends a listed room in the index, clears it, and nudges its index entry", async () => {
    const harness = setup(["synced"])
    harness.inIndex.add("a")
    harness.list.mark("a")
    await harness.list.flush()
    expect(harness.sent).toEqual(["a"])
    expect(harness.nudged).toEqual(["a"])
    expect(harness.list.entries()).toHaveLength(0)
  })

  it("keeps a room when the hub does not answer, and sends it again at the next pass", async () => {
    const harness = setup(["no-answer", "synced"])
    harness.inIndex.add("a")
    harness.list.mark("a")
    await harness.list.flush()
    expect(harness.list.entries()).toHaveLength(1)
    expect(harness.nudged).toEqual([])
    await harness.list.flush()
    expect(harness.sent).toEqual(["a", "a"])
    expect(harness.nudged).toEqual(["a"])
    expect(harness.list.entries()).toHaveLength(0)
  })

  it("drops a room that the hub refuses, for example a deleted room, with no nudge", async () => {
    const harness = setup(["refused"])
    harness.inIndex.add("a")
    harness.list.mark("a")
    await harness.list.flush()
    expect(harness.sent).toEqual(["a"])
    expect(harness.nudged).toEqual([])
    expect(harness.list.entries()).toHaveLength(0)
  })

  it("never sends a room that is not in the index, and drops it after the grace", async () => {
    const harness = setup()
    harness.list.mark("gone")
    await harness.list.flush()
    expect(harness.sent).toEqual([])
    expect(harness.list.entries()).toHaveLength(1)
    harness.advance(UNSENT_ROOM_GRACE_MS)
    await harness.list.flush()
    expect(harness.sent).toEqual([])
    expect(harness.list.entries()).toHaveLength(0)
  })

  it("sends nothing while the index is not synced with the hub", async () => {
    const harness = setup()
    harness.inIndex.add("a")
    harness.list.mark("a")
    harness.setOnline(false)
    await harness.list.flush()
    expect(harness.sent).toEqual([])
    expect(harness.list.entries()).toHaveLength(1)
  })

  it("keeps a room that got a new mark during its send", async () => {
    const storage = createStorage()
    let markAgain: (() => void) | null = null
    const harness = setup(
      [],
      {
        send: async () => {
          markAgain?.()
          return "synced"
        },
      },
      storage,
    )
    harness.inIndex.add("a")
    harness.list.mark("a")
    markAgain = () => void harness.list.mark("a")
    await harness.list.flush()
    expect(harness.list.entries()).toHaveLength(1)
  })

  it("reads the rooms that an earlier page listed, and removes a broken key", async () => {
    const storage = createStorage()
    storage.setItem(`${UNSENT_ROOM_KEY_PREFIX}a`, JSON.stringify({ room: "a", markedAt: 1, token: "t" }))
    storage.setItem(`${UNSENT_ROOM_KEY_PREFIX}broken`, "not json")
    storage.setItem("x-editor.other", "keep")
    const harness = setup([], {}, storage)
    harness.inIndex.add("a")
    await harness.list.flush()
    expect(harness.sent).toEqual(["a"])
    expect([...storage.data.keys()]).toEqual(["x-editor.other"])
  })
})
