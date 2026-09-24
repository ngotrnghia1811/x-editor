import "fake-indexeddb/auto"
import { describe, expect, it } from "vitest"
import { createSyncClient, type SyncClient } from "../src/create-sync-client"
import { clearLocalRoomData, roomDatabaseName } from "../src/local-room-data"

// Round 18, part 2.5: deleting a document also deletes its local
// IndexedDB copy. Every client here is a real `SyncClient` with a real
// `IndexeddbPersistence` on `fake-indexeddb`, and no hub. `storage: null`
// keeps each client away from `localStorage`.
function openOfflineClient(room: string): SyncClient {
  return createSyncClient({ room, initialHubUrl: null, storage: null })
}

async function databaseNames(): Promise<string[]> {
  const databases = await indexedDB.databases()
  return databases.map((database) => database.name ?? "")
}

describe("roomDatabaseName", () => {
  it("names the database that createSyncClient really opens", async () => {
    const room = `name-check-${Date.now()}`
    const client = openOfflineClient(room)
    await client.whenIndexedDbSynced
    expect(roomDatabaseName(room)).toBe(`x-editor:${room}`)
    expect(await databaseNames()).toContain(roomDatabaseName(room))
    await client.destroy()
  })
})

describe("clearLocalRoomData", () => {
  it("deletes a room's local copy, so a fresh client for that room starts empty", async () => {
    const room = "r1"

    const writer = openOfflineClient(room)
    await writer.whenIndexedDbSynced
    writer.doc.getText("body").insert(0, "text that must not survive the delete")
    await writer.destroy()

    // Control step: the text really reached IndexedDB. Without this, an
    // empty client after the delete proves nothing.
    const reader = openOfflineClient(room)
    await reader.whenIndexedDbSynced
    expect(reader.doc.getText("body").toString()).toBe("text that must not survive the delete")
    await reader.destroy()

    await clearLocalRoomData(room)
    expect(await databaseNames()).not.toContain(roomDatabaseName(room))

    const fresh = openOfflineClient(room)
    await fresh.whenIndexedDbSynced
    expect(fresh.doc.getText("body").toString()).toBe("")
    await fresh.destroy()
  })

  it("refuses to clear the __index room, and leaves its data in place", async () => {
    const index = openOfflineClient("__index")
    await index.whenIndexedDbSynced
    index.doc.getMap("documents").set("doc-1", "entry that must survive")
    await index.destroy()

    await expect(clearLocalRoomData("__index")).rejects.toThrow('"__index" is a reserved room. Its local data is never cleared.')

    const reopened = openOfflineClient("__index")
    await reopened.whenIndexedDbSynced
    expect(reopened.doc.getMap("documents").get("doc-1")).toBe("entry that must survive")
    await reopened.destroy()
  })

  it("refuses every other reserved room name too", async () => {
    await expect(clearLocalRoomData("__future-reserved")).rejects.toThrow(/reserved room/)
  })
})
