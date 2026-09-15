import { randomUUID } from "node:crypto"
import * as Y from "yjs"
import { describe, expect, it } from "vitest"
import { DriveRoomStore } from "../../src/drive/drive-room-store"
import { InMemoryDriveApi } from "../../src/drive/in-memory-drive-api"

// Part 5, test 6: a delete failure during compaction must never lose data.
// The new snapshot is already durable once its upload succeeds (Part 3.3:
// "Never delete a chunk before the replacement snapshot exists"), so a
// delete failure afterward is safe to ignore.
describe("compaction survives a delete failure", () => {
  it("keeps the snapshot and a correct restore when every delete fails", async () => {
    const api = new InMemoryDriveApi()
    const room = randomUUID()
    const deviceId = randomUUID()
    const store = new DriveRoomStore(api, { room, deviceId })

    const doc = new Y.Doc()
    let baseline: Uint8Array | undefined
    for (const word of ["alpha ", "beta ", "gamma"]) {
      doc.getText("body").insert(doc.getText("body").length, word)
      const delta = Y.encodeStateAsUpdate(doc, baseline)
      baseline = Y.encodeStateVector(doc)
      await store.writeChunk(delta)
    }
    const expectedText = "alpha beta gamma"

    api.failAllCalls("deleteFile", () => new Error("simulated disk failure"))

    const result = await store.compact()
    expect(result.ranCompaction).toBe(true)
    expect(result.undeletedCount).toBeGreaterThan(0)

    const snapshots = await api.listFiles({ appProperties: { xeRoom: room, xeType: "snapshot" } })
    expect(snapshots).toHaveLength(1)

    const restored = new Y.Doc()
    await store.restoreInto(restored)
    expect(restored.getText("body").toString()).toBe(expectedText)
  })
})
