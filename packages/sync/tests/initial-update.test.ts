import "fake-indexeddb/auto"
import { afterEach, describe, expect, it, vi } from "vitest"
import * as Y from "yjs"
import { createConnectionStateStore, waitForConnectionState } from "../src/connection-state"
import { createSyncClient } from "../src/create-sync-client"

// Round 22, delete with undo: the undo puts the saved Yjs state of a deleted
// document into a new room through `initialUpdate`.
describe("createSyncClient initialUpdate", () => {
  it("writes the update into the local copy before whenIndexedDbSynced resolves", async () => {
    const source = new Y.Doc()
    source.getText("body").insert(0, "restored body")
    source.getMap("meta").set("theme", "serif-large")
    const update = Y.encodeStateAsUpdate(source)

    const room = `initial-update-${Date.now()}`
    const seeded = createSyncClient({ room, initialHubUrl: null, storage: null, initialUpdate: update })
    await seeded.whenIndexedDbSynced
    expect(seeded.doc.getText("body").toString()).toBe("restored body")
    await seeded.destroy()

    // A later client of the same room reads the state from IndexedDB only.
    const reader = createSyncClient({ room, initialHubUrl: null, storage: null })
    await reader.whenIndexedDbSynced
    expect(reader.doc.getText("body").toString()).toBe("restored body")
    expect(reader.doc.getMap("meta").get("theme")).toBe("serif-large")
    await reader.destroy()
  })

  it("keeps a room without initialUpdate empty", async () => {
    const client = createSyncClient({ room: `no-initial-${Date.now()}`, initialHubUrl: null, storage: null })
    await client.whenIndexedDbSynced
    expect(client.doc.getText("body").toString()).toBe("")
    await client.destroy()
  })
})

describe("waitForConnectionState", () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it("resolves true at once when the store is already in the state", async () => {
    await expect(waitForConnectionState(createConnectionStateStore("synced"), "synced", 10)).resolves.toBe(true)
  })

  it("resolves true when the store reaches the state before the timeout", async () => {
    const store = createConnectionStateStore("connecting")
    const result = waitForConnectionState(store, "synced", 1000)
    store.setState("connected")
    store.setState("synced")
    await expect(result).resolves.toBe(true)
  })

  it("resolves false after the timeout", async () => {
    vi.useFakeTimers()
    const store = createConnectionStateStore("connecting")
    const result = waitForConnectionState(store, "synced", 2000)
    vi.advanceTimersByTime(2000)
    await expect(result).resolves.toBe(false)
    // A later change does nothing, because the listener is gone.
    store.setState("synced")
  })
})
