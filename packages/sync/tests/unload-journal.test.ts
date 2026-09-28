import "fake-indexeddb/auto"
import { describe, expect, it } from "vitest"
import * as Y from "yjs"
import { createSyncClient } from "../src/create-sync-client"
import type { StorageLike } from "../src/storage"
import { createWriteTracker, decodeJournal, encodeJournal, unloadJournalKey, type UnloadJournalEnvironment } from "../src/unload-journal"

function memoryStorage(): StorageLike & { values: Map<string, string> } {
  const values = new Map<string, string>()
  return {
    values,
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => void values.set(key, value),
    removeItem: (key) => void values.delete(key),
  }
}

function environment(): UnloadJournalEnvironment & { storage: ReturnType<typeof memoryStorage>; hide(): void } {
  const storage = memoryStorage()
  const events = new EventTarget()
  return {
    storage,
    events: {
      addEventListener: (type, listener) => events.addEventListener(type, listener),
      removeEventListener: (type, listener) => events.removeEventListener(type, listener),
    },
    hide: () => events.dispatchEvent(new Event("pagehide")),
  }
}

async function until(check: () => boolean): Promise<void> {
  const deadline = Date.now() + 5000
  while (!check()) {
    if (Date.now() > deadline) throw new Error("timed out")
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
}

describe("unload journal helpers (Unit 24A fix)", () => {
  it("encodes and decodes an update, and gives null for broken text", () => {
    const update = new Uint8Array([0, 1, 2, 250, 255])
    expect(decodeJournal(encodeJournal(update))).toEqual(update)
    expect(decodeJournal("%%% not base64")).toBeNull()
    expect(decodeJournal(null)).toBeNull()
    expect(decodeJournal("")).toBeNull()
  })

  it("keeps the writes that IndexedDB has not confirmed, and drops the confirmed ones", () => {
    const tracker = createWriteTracker()
    expect(tracker.hasUncommitted()).toBe(false)
    const one = new Uint8Array([1])
    const two = new Uint8Array([2])
    const first = tracker.noteWrite(one)
    const second = tracker.noteWrite(two)
    expect(tracker.uncommitted()).toEqual([one, two])
    tracker.noteCommitted(first)
    expect(tracker.hasUncommitted()).toBe(true)
    expect(tracker.uncommitted()).toEqual([two])
    tracker.noteCommitted(second)
    expect(tracker.hasUncommitted()).toBe(false)
    expect(tracker.uncommitted()).toEqual([])
    tracker.noteCommitted(first)
    expect(tracker.hasUncommitted()).toBe(false)
  })
})

describe("createSyncClient unloadJournal", () => {
  it("saves the unconfirmed change on pagehide while a write is not committed", async () => {
    const env = environment()
    const room = `journal-save-${Date.now()}`
    const client = createSyncClient({ room, initialHubUrl: null, storage: null, unloadJournal: env })
    await client.whenIndexedDbSynced
    client.doc.getMap("documents").set("a", "pinned")
    env.hide()
    const saved = decodeJournal(env.storage.getItem(unloadJournalKey(room)))
    expect(saved).not.toBeNull()
    const copy = new Y.Doc()
    Y.applyUpdate(copy, saved ?? new Uint8Array())
    expect(copy.getMap("documents").get("a")).toBe("pinned")
    await client.destroy()
  })

  // Unit 24B: the journal holds only what IndexedDB has not confirmed, so a
  // large document with a small new change gives a small journal.
  it("saves only the updates after the last commit, not the whole document", async () => {
    const env = environment()
    const room = `journal-small-${Date.now()}`
    const client = createSyncClient({ room, initialHubUrl: null, storage: null, unloadJournal: env })
    await client.whenIndexedDbSynced
    const body = client.doc.getText("body")
    body.insert(0, "committed text ".repeat(2000))
    // A read-only transaction completes after the write commits.
    await new Promise((resolve) => setTimeout(resolve, 100))
    const committed = Y.encodeStateAsUpdate(client.doc)
    body.insert(body.length, "typed at once")
    env.hide()
    const saved = decodeJournal(env.storage.getItem(unloadJournalKey(room)))
    expect(saved).not.toBeNull()
    const whole = Y.encodeStateAsUpdate(client.doc)
    expect(saved?.byteLength ?? 0).toBeLessThan(whole.byteLength / 10)
    await client.destroy()

    // The committed copy plus the journal give the whole text back, the
    // way a start after an aborted write rebuilds the document.
    const copy = new Y.Doc()
    Y.applyUpdate(copy, committed)
    Y.applyUpdate(copy, saved ?? new Uint8Array())
    expect(copy.getText("body").toString()).toBe(`${"committed text ".repeat(2000)}typed at once`)
  })

  it("saves no journal and logs the reason when the change is above the cap", async () => {
    const env = { ...environment(), maxBytes: 64 }
    const room = `journal-cap-${Date.now()}`
    const client = createSyncClient({ room, initialHubUrl: null, storage: null, unloadJournal: env })
    await client.whenIndexedDbSynced
    const errors: string[] = []
    const original = console.error
    console.error = (message: string) => void errors.push(message)
    try {
      client.doc.getText("body").insert(0, "x".repeat(500))
      env.hide()
    } finally {
      console.error = original
    }
    expect(env.storage.getItem(unloadJournalKey(room))).toBeNull()
    expect(errors.some((message) => message.includes("above the journal cap of 64 bytes"))).toBe(true)
    await client.destroy()
  })

  it("saves nothing on pagehide after the writes committed", async () => {
    const env = environment()
    const room = `journal-quiet-${Date.now()}`
    const client = createSyncClient({ room, initialHubUrl: null, storage: null, unloadJournal: env })
    await client.whenIndexedDbSynced
    client.doc.getMap("documents").set("a", "pinned")
    // A read-only transaction completes after the write commits.
    await new Promise((resolve) => setTimeout(resolve, 100))
    env.hide()
    expect(env.storage.getItem(unloadJournalKey(room))).toBeNull()
    await client.destroy()
  })

  it("applies a journal at start, stores it in IndexedDB, and then removes it", async () => {
    const env = environment()
    const room = `journal-apply-${Date.now()}`
    // A journal that an earlier page left, with a change that never reached
    // IndexedDB.
    const lost = new Y.Doc()
    lost.getMap("documents").set("b", "renamed")
    env.storage.setItem(unloadJournalKey(room), encodeJournal(Y.encodeStateAsUpdate(lost)))

    const client = createSyncClient({ room, initialHubUrl: null, storage: null, unloadJournal: env })
    await client.whenIndexedDbSynced
    expect(client.doc.getMap("documents").get("b")).toBe("renamed")
    await until(() => env.storage.getItem(unloadJournalKey(room)) === null)
    await client.destroy()

    // The change now lives in IndexedDB, with no journal left.
    const reader = createSyncClient({ room, initialHubUrl: null, storage: null, unloadJournal: environment() })
    await reader.whenIndexedDbSynced
    expect(reader.doc.getMap("documents").get("b")).toBe("renamed")
    await reader.destroy()
  })

  it("ignores a broken journal and removes it", async () => {
    const env = environment()
    const room = `journal-broken-${Date.now()}`
    env.storage.setItem(unloadJournalKey(room), "%%% not base64")
    const client = createSyncClient({ room, initialHubUrl: null, storage: null, unloadJournal: env })
    await client.whenIndexedDbSynced
    expect(client.doc.getMap("documents").size).toBe(0)
    await until(() => env.storage.getItem(unloadJournalKey(room)) === null)
    await client.destroy()
  })

  it("stops listening for pagehide after destroy", async () => {
    const env = environment()
    const room = `journal-destroy-${Date.now()}`
    const client = createSyncClient({ room, initialHubUrl: null, storage: null, unloadJournal: env })
    await client.whenIndexedDbSynced
    client.doc.getMap("documents").set("a", "x")
    await client.destroy()
    env.hide()
    expect(env.storage.getItem(unloadJournalKey(room))).toBeNull()
  })
})
