import { describe, expect, it } from "vitest"
import * as Y from "yjs"
import {
  classifyHubDeleteAnswer,
  createHubDeleteQueue,
  HUB_DELETE_KEY_PREFIX,
  seenSnapshotOf,
  seenStateVectorOf,
  summaryOfQueuedDelete,
  type HubDeleteQueueOptions,
  type QueuedHubDelete,
  type QueueStorage,
} from "../src/workspace/hub-delete-queue"
import type { HubDeleteAnswer, RoomDeleteMetadata } from "../src/workspace/hub-http"

// Unit 25A: the persisted queue of hub deletes. A fake `localStorage` and a
// fake hub answer, so every rule runs under plain Node.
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

const META: RoomDeleteMetadata = { title: "Notes", titleIsExplicit: true, createdAt: 10, updatedAt: 20, pinned: true }

function stateWithText(text: string): Uint8Array {
  const doc = new Y.Doc()
  doc.getText("body").insert(0, text)
  return Y.encodeStateAsUpdate(doc)
}

function setup(answers: HubDeleteAnswer[], overrides: Partial<HubDeleteQueueOptions> = {}, storage = createStorage()) {
  const sent: QueuedHubDelete[] = []
  const kept: QueuedHubDelete[] = []
  let online = true
  const inIndex = new Set<string>()
  const queue = createHubDeleteQueue({
    storage,
    send: async (entry) => {
      sent.push(entry)
      return answers.length > 0 ? (answers.shift() ?? null) : { status: 204 }
    },
    hasDocument: (room) => inIndex.has(room),
    canSend: () => online,
    onKept: (entry) => kept.push(entry),
    now: () => 1000,
    ...overrides,
  })
  return { queue, storage, sent, kept, inIndex, setOnline: (value: boolean) => (online = value) }
}

describe("classifyHubDeleteAnswer", () => {
  it("maps each hub answer to what the queue does", () => {
    expect(classifyHubDeleteAnswer({ status: 204 })).toBe("done")
    expect(classifyHubDeleteAnswer({ status: 409 })).toBe("kept")
    for (const status of [403, 408, 412, 429, 500, 503]) expect(classifyHubDeleteAnswer({ status })).toBe("retry")
    expect(classifyHubDeleteAnswer(null)).toBe("retry")
    for (const status of [400, 404, 413]) expect(classifyHubDeleteAnswer({ status })).toBe("drop")
  })
})

describe("seenStateVectorOf", () => {
  it("gives the base64 state vector of a state, and null for no state or an empty state", () => {
    const state = stateWithText("abc")
    const text = seenStateVectorOf(state)
    expect(text).not.toBeNull()
    const bytes = Uint8Array.from(atob(text ?? ""), (character) => character.charCodeAt(0))
    expect(Y.decodeStateVector(bytes)).toEqual(Y.decodeStateVector(Y.encodeStateVectorFromUpdate(state)))
    expect(seenStateVectorOf(null)).toBeNull()
    expect(seenStateVectorOf(new Uint8Array())).toBeNull()
    expect(seenStateVectorOf(Y.encodeStateAsUpdate(new Y.Doc()))).toBeNull()
  })
})

describe("createHubDeleteQueue", () => {
  it("holds a delete while its undo is possible, and sends it after the release", async () => {
    const world = setup([])
    world.queue.add("room-a", META, stateWithText("text"))
    await world.queue.flush()
    expect(world.sent).toHaveLength(0)
    world.queue.release("room-a")
    await world.queue.flush()
    expect(world.sent.map((entry) => entry.room)).toEqual(["room-a"])
    expect(world.sent[0]?.body.title).toBe("Notes")
    expect(typeof world.sent[0]?.body.seenStateVector).toBe("string")
    expect(world.queue.entries()).toHaveLength(0)
    expect(world.storage.data.size).toBe(0)
  })

  it("turns a delete into a drop with copiedTo on undo, with no state vector, and keeps it stored across 412 until the hub takes it", async () => {
    const storage = createStorage()
    const world = setup([{ status: 412 }], {}, storage)
    world.queue.add("room-a", META, stateWithText("undone"))
    expect(storage.data.has(`${HUB_DELETE_KEY_PREFIX}room-a`)).toBe(true)
    world.queue.discard("room-a", "room-new")
    await world.queue.flush()
    expect(world.sent[0]?.body).toEqual({ ...META, copiedTo: "room-new" })
    expect(world.queue.entries()).toHaveLength(1)
    // A restart keeps the drop.
    const later = setup([], {}, storage)
    expect(later.queue.entries()[0]?.body.copiedTo).toBe("room-new")
    await later.queue.flush()
    expect(later.sent).toHaveLength(1)
    expect(storage.data.size).toBe(0)
  })

  it("ignores a discard of a room that has no queued delete (no hub address at the delete)", async () => {
    const world = setup([])
    world.queue.discard("room-a", "room-new")
    await world.queue.flush()
    expect(world.sent).toHaveLength(0)
  })

  it("keeps a delete while the hub is away, and sends it when the hub is back", async () => {
    const world = setup([null, { status: 503 }])
    world.queue.add("room-a", META, stateWithText("x"))
    world.queue.release("room-a")
    world.setOnline(false)
    await world.queue.flush()
    expect(world.sent).toHaveLength(0)
    world.setOnline(true)
    await world.queue.flush()
    await world.queue.flush()
    expect(world.queue.entries()).toHaveLength(1)
    await world.queue.flush()
    expect(world.sent).toHaveLength(3)
    expect(world.queue.entries()).toHaveLength(0)
  })

  it("keeps a delete across a restart: a new queue on the same storage sends it, as released", async () => {
    const storage = createStorage()
    const first = setup([], {}, storage)
    first.setOnline(false)
    first.queue.add("room-a", META, stateWithText("saved"))
    // The page closes while the undo toast shows. The next page has no toast.
    const second = setup([], {}, storage)
    expect(second.queue.entries().map((entry) => [entry.room, entry.released])).toEqual([["room-a", true]])
    await second.queue.flush()
    expect(second.sent.map((entry) => entry.room)).toEqual(["room-a"])
    expect(second.sent[0]?.body).toEqual(first.queue.entries()[0]?.body)
    expect(storage.data.size).toBe(0)
  })

  // Unit 27C, W3: the former ids go with the delete to the hub trash, also
  // after a restart, and come back with a kept delete.
  it("keeps the former ids of a delete across a restart, and in the entry of a kept delete", async () => {
    const storage = createStorage()
    const first = setup([], {}, storage)
    first.setOnline(false)
    first.queue.add("room-a", { ...META, formerIds: ["older-id"] }, null)
    const second = setup([{ status: 409 }], {}, storage)
    expect(second.queue.entries()[0]?.body.formerIds).toEqual(["older-id"])
    await second.queue.flush()
    expect(summaryOfQueuedDelete(second.kept[0] as QueuedHubDelete).formerIds).toEqual(["older-id"])
  })

  // Unit 27D, W2: the group, the template mark, and the daily date go with
  // the delete too, and come back with a kept delete.
  it("keeps the group, the template mark, and the daily date of a delete across a restart, and in a kept delete", async () => {
    const storage = createStorage()
    const first = setup([], {}, storage)
    first.setOnline(false)
    first.queue.add("room-a", { ...META, groupId: "g-1", template: true, dailyDate: "2026-10-05" }, null)
    const second = setup([{ status: 409 }], {}, storage)
    expect(second.queue.entries()[0]?.body).toMatchObject({ groupId: "g-1", template: true, dailyDate: "2026-10-05" })
    await second.queue.flush()
    expect(summaryOfQueuedDelete(second.kept[0] as QueuedHubDelete)).toMatchObject({ groupId: "g-1", template: true, dailyDate: "2026-10-05" })
  })

  it("keeps the delete of each tab: two queues on one storage lose no entry", async () => {
    const storage = createStorage()
    const tabA = setup([], {}, storage)
    const tabB = setup([], {}, storage)
    tabA.queue.add("room-a", META, null)
    tabB.queue.add("room-b", META, null)
    const later = setup([], {}, storage)
    expect(later.queue.entries().map((entry) => entry.room).sort()).toEqual(["room-a", "room-b"])
  })

  it("drops a delete on 409 and gives it to onKept with its index fields, so the document comes back", async () => {
    const world = setup([{ status: 409 }])
    world.queue.add("room-a", META, stateWithText("mine"))
    world.queue.release("room-a")
    await world.queue.flush()
    expect(world.kept.map((entry) => entry.room)).toEqual(["room-a"])
    expect(summaryOfQueuedDelete(world.kept[0] as QueuedHubDelete)).toEqual({ id: "room-a", ...META })
    expect(world.queue.entries()).toHaveLength(0)
  })

  it("drops a delete, with no request, when the index holds the document again", async () => {
    const world = setup([])
    world.queue.add("room-a", META, null)
    world.queue.release("room-a")
    world.inIndex.add("room-a")
    await world.queue.flush()
    expect(world.sent).toHaveLength(0)
    expect(world.queue.entries()).toHaveLength(0)
  })

  it("drops a delete that the hub refuses for good (400), with no retry", async () => {
    const world = setup([{ status: 400 }])
    world.queue.add("room-a", META, null)
    world.queue.release("room-a")
    await world.queue.flush()
    await world.queue.flush()
    expect(world.sent).toHaveLength(1)
    expect(world.queue.entries()).toHaveLength(0)
  })

  it("sends no state vector for a document with no local state, so the hub deletes it as before", async () => {
    const world = setup([])
    world.queue.add("room-a", META, null)
    world.queue.release("room-a")
    await world.queue.flush()
    expect(world.sent[0]?.body.seenStateVector).toBeUndefined()
    expect(world.sent[0]?.body.seenSnapshot).toBeUndefined()
  })

  // Unit 34D: the delete body carries the snapshot (vector plus delete set),
  // so the hub also sees a remote change that only removed text.
  it("sends the snapshot of the local state with the vector, and keeps both across a restart", async () => {
    const storage = createStorage()
    const first = setup([], {}, storage)
    first.setOnline(false)
    const doc = new Y.Doc()
    doc.getText("body").insert(0, "one two")
    doc.getText("body").delete(0, 4)
    const state = Y.encodeStateAsUpdate(doc)
    first.queue.add("room-a", META, state)
    const second = setup([], {}, storage)
    await second.queue.flush()
    const body = second.sent[0]?.body
    expect(body?.seenSnapshot).toBe(seenSnapshotOf(state))
    expect(body?.seenStateVector).toBe(seenStateVectorOf(state))
  })

  it("strips the vector and the snapshot from a drop after an undo", async () => {
    const world = setup([])
    world.queue.add("room-a", META, stateWithText("undone"))
    world.queue.discard("room-a", "room-new")
    await world.queue.flush()
    expect(world.sent[0]?.body.seenSnapshot).toBeUndefined()
    expect(world.sent[0]?.body.seenStateVector).toBeUndefined()
  })

  // Unit 34D: the color tag goes with the delete, so a restore from the hub
  // Trash gives it back. A kept delete gives it back to the index too.
  it("keeps the color tag of a delete across a restart, and in a kept delete", async () => {
    const storage = createStorage()
    const first = setup([], {}, storage)
    first.setOnline(false)
    first.queue.add("room-a", { ...META, colorTag: "red" }, null)
    const second = setup([{ status: 409 }], {}, storage)
    expect(second.queue.entries()[0]?.body.colorTag).toBe("red")
    await second.queue.flush()
    expect(second.sent[0]?.body.colorTag).toBe("red")
    expect(summaryOfQueuedDelete(second.kept[0] as QueuedHubDelete).colorTag).toBe("red")
  })

  it("drops an unknown color tag of a stored entry", () => {
    const storage = createStorage()
    storage.setItem(`${HUB_DELETE_KEY_PREFIX}room-a`, JSON.stringify({ room: "room-a", released: true, queuedAt: 1, body: { ...META, colorTag: "teal" } }))
    const world = setup([], {}, storage)
    const [entry] = world.queue.entries()
    expect(entry?.room).toBe("room-a")
    expect(entry?.body.colorTag).toBeUndefined()
  })
})

describe("seenSnapshotOf", () => {
  it("gives the base64 snapshot of a state with its delete set, and null for no state or an empty state", () => {
    const doc = new Y.Doc()
    doc.getText("body").insert(0, "abc")
    doc.getText("body").delete(0, 1)
    const state = Y.encodeStateAsUpdate(doc)
    const text = seenSnapshotOf(state)
    expect(text).not.toBeNull()
    const bytes = Uint8Array.from(atob(text ?? ""), (character) => character.charCodeAt(0))
    expect(Y.equalSnapshots(Y.decodeSnapshot(bytes), Y.snapshot(doc))).toBe(true)
    expect(seenSnapshotOf(null)).toBeNull()
    expect(seenSnapshotOf(new Uint8Array())).toBeNull()
    expect(seenSnapshotOf(Y.encodeStateAsUpdate(new Y.Doc()))).toBeNull()
  })

  it("gives null for a snapshot above the size cap, so the hub keeps the vector rule", () => {
    expect(seenSnapshotOf(stateWithText("long text"), 4)).toBeNull()
  })
})
