import { randomUUID } from "node:crypto"
import * as Y from "yjs"
import { describe, expect, it } from "vitest"
import { DriveRoomStore } from "../../src/drive/drive-room-store"
import { InMemoryDriveApi } from "../../src/drive/in-memory-drive-api"

// Part 5, test 5: 5 chunks fold into 1 snapshot, the chunks disappear, and
// the restored text stays unchanged (Part 3.3 of the brief).
describe("compaction", () => {
  it("folds 5 chunks into 1 snapshot and keeps the text after restore", async () => {
    const api = new InMemoryDriveApi()
    const room = randomUUID()
    const deviceId = randomUUID()
    const store = new DriveRoomStore(api, { room, deviceId })

    const doc = new Y.Doc()
    let baseline: Uint8Array | undefined
    const words = ["one ", "two ", "three ", "four ", "five"]
    for (const word of words) {
      doc.getText("body").insert(doc.getText("body").length, word)
      const delta = Y.encodeStateAsUpdate(doc, baseline)
      baseline = Y.encodeStateVector(doc)
      await store.writeChunk(delta)
    }
    const expectedText = words.join("")

    const chunksBefore = await api.listFiles({ appProperties: { xeRoom: room, xeType: "chunk" } })
    expect(chunksBefore).toHaveLength(5)

    const result = await store.compact()
    expect(result.ranCompaction).toBe(true)

    const snapshots = await api.listFiles({ appProperties: { xeRoom: room, xeType: "snapshot" } })
    expect(snapshots).toHaveLength(1)
    const chunksAfter = await api.listFiles({ appProperties: { xeRoom: room, xeType: "chunk" } })
    expect(chunksAfter).toHaveLength(0)

    const restored = new Y.Doc()
    await store.restoreInto(restored)
    expect(restored.getText("body").toString()).toBe(expectedText)
  })
})
