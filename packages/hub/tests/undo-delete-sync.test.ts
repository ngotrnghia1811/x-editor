import "fake-indexeddb/auto"
import { randomUUID } from "node:crypto"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { createSyncClient, waitForConnectionState } from "@x-editor/sync"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import * as Y from "yjs"
import { startHub, type Hub } from "../src/server"
import { waitFor, waitForState, wsPolyfill } from "./test-helpers"

// Round 22, delete with undo, through a real hub on an ephemeral port:
// - The delete reads the state of a document that this machine never
//   opened, so the state comes from the hub.
// - The undo writes the saved state into a new room through
//   `initialUpdate`, waits for "synced", and destroys the client at once.
//   Another machine must still read the restored text from the hub.
describe("delete with undo through a real hub", () => {
  let dataDir: string
  let hub: Hub

  beforeEach(async () => {
    dataDir = await mkdtemp(path.join(tmpdir(), "x-editor-undo-delete-test-"))
    hub = await startHub({ host: "127.0.0.1", port: 0, dataDir })
  })

  afterEach(async () => {
    await hub.close()
    await rm(dataDir, { recursive: true, force: true })
  })

  it("reads the state of a room from the hub, then restores it into a new room that another client reads", async () => {
    const url = `ws://127.0.0.1:${hub.port}`
    const deletedRoom = randomUUID()

    // Another machine wrote the document. This machine has no local copy.
    const writer = createSyncClient({ room: deletedRoom, initialHubUrl: url, storage: null, webSocketPolyfill: wsPolyfill })
    await waitForState(writer.connectionState, "synced")
    writer.doc.getText("body").insert(0, "text of the deleted document")
    // A second client proves that the hub holds the text before the writer leaves.
    const witness = createSyncClient({ room: deletedRoom, initialHubUrl: url, storage: null, webSocketPolyfill: wsPolyfill })
    await waitFor(() => witness.doc.getText("body").toString() === "text of the deleted document")
    await witness.destroy()
    await writer.destroy()

    // The capture: the same steps as `captureRoomState` in the editor.
    const capture = createSyncClient({ room: deletedRoom, initialHubUrl: url, storage: null, webSocketPolyfill: wsPolyfill })
    await capture.whenIndexedDbSynced
    expect(await waitForConnectionState(capture.connectionState, "synced", 5000)).toBe(true)
    const saved = Y.encodeStateAsUpdate(capture.doc)
    await capture.destroy()

    // The undo: a new room, seeded, destroyed at once after "synced".
    const restoredRoom = randomUUID()
    const seed = createSyncClient({ room: restoredRoom, initialHubUrl: url, storage: null, webSocketPolyfill: wsPolyfill, initialUpdate: saved })
    await seed.whenIndexedDbSynced
    expect(await waitForConnectionState(seed.connectionState, "synced", 5000)).toBe(true)
    await seed.destroy()

    // Another machine opens the restored document.
    const other = createSyncClient({ room: restoredRoom, initialHubUrl: url, storage: null, webSocketPolyfill: wsPolyfill })
    await waitForState(other.connectionState, "synced")
    await waitFor(() => other.doc.getText("body").toString() === "text of the deleted document")
    expect(other.doc.getText("body").toString()).toBe("text of the deleted document")
    await other.destroy()
  })
})
