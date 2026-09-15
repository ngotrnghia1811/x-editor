import { randomUUID } from "node:crypto"
import * as Y from "yjs"
import { describe, expect, it } from "vitest"
import { DriveRoomStore } from "../../src/drive/drive-room-store"
import { InMemoryDriveApi } from "../../src/drive/in-memory-drive-api"

// Part 5, test 4: three chunks written from a real `Y.Doc`, restored into
// a fresh `Y.Doc`, must reproduce the identical text.
describe("restoring a document from Drive chunks", () => {
  it("reproduces the text written across three separate chunks", async () => {
    const api = new InMemoryDriveApi()
    const room = randomUUID()
    const deviceId = randomUUID()
    const store = new DriveRoomStore(api, { room, deviceId })

    const doc = new Y.Doc()
    let baseline: Uint8Array | undefined

    async function writeDelta(): Promise<void> {
      const delta = Y.encodeStateAsUpdate(doc, baseline)
      baseline = Y.encodeStateVector(doc)
      await store.writeChunk(delta)
    }

    doc.getText("body").insert(0, "Hello, ")
    await writeDelta()
    doc.getText("body").insert(doc.getText("body").length, "Drive ")
    await writeDelta()
    doc.getText("body").insert(doc.getText("body").length, "chunks.")
    await writeDelta()

    const chunkFiles = await api.listFiles({ appProperties: { xeRoom: room, xeType: "chunk" } })
    expect(chunkFiles).toHaveLength(3)

    const restored = new Y.Doc()
    await store.restoreInto(restored)

    expect(restored.getText("body").toString()).toBe("Hello, Drive chunks.")
  })
})
