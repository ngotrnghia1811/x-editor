import "fake-indexeddb/auto"
import { describe, expect, it } from "vitest"
import * as Y from "yjs"
import { createSyncClient } from "../src/create-sync-client"
import { roomDatabaseName } from "../src/local-room-data"
import { replicateRoom } from "../src/replicate-room"

// Unit 24C, S1: the local part of `replicateRoom`, with no hub.
// `packages/hub/tests/replicate-room.test.ts` covers the pull against a
// real hub.
const readBody = (doc: Y.Doc): string => doc.getText("body").toString()

async function countRows(room: string): Promise<number> {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(roomDatabaseName(room))
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
  try {
    return await new Promise<number>((resolve, reject) => {
      const request = db.transaction(["updates"], "readonly").objectStore("updates").count()
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => reject(request.error)
    })
  } finally {
    db.close()
  }
}

async function writeLocally(room: string, text: string): Promise<void> {
  const client = createSyncClient({ room, initialHubUrl: null, storage: null })
  await client.whenIndexedDbSynced
  client.doc.getText("body").insert(0, text)
  await client.destroy()
}

describe("replicateRoom with no hub", () => {
  it("reads the local copy, and counts a copy with data as available offline", async () => {
    await writeLocally("local-1", "local text")
    const result = await replicateRoom({ room: "local-1", hubUrl: null, read: readBody })
    expect(result).toEqual({ pulled: false, pullError: null, availableOffline: true, value: "local text" })
  })

  it("does not count an empty copy that no pull ever filled as available offline", async () => {
    const result = await replicateRoom({ room: "never-pulled", hubUrl: null, read: readBody })
    expect(result).toEqual({ pulled: false, pullError: null, availableOffline: false, value: "" })
  })

  it("compacts the rows of a local copy that only replication opens", async () => {
    await writeLocally("compact-1", "compact me")
    // Each open adds one row. With no compaction, 8 jobs leave 9 rows or more.
    for (let pass = 0; pass < 8; pass += 1) {
      await replicateRoom({ room: "compact-1", hubUrl: null, read: readBody, compactAtRows: 4 })
    }
    expect(await countRows("compact-1")).toBeLessThan(4)
    const result = await replicateRoom({ room: "compact-1", hubUrl: null, read: readBody })
    expect(result.value).toBe("compact me")
  })

  it("leaves the rows alone below the compaction size", async () => {
    await writeLocally("small-1", "small")
    const before = await countRows("small-1")
    await replicateRoom({ room: "small-1", hubUrl: null, read: readBody, compactAtRows: 100 })
    expect(await countRows("small-1")).toBe(before + 1)
  })
})
