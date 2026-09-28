import "fake-indexeddb/auto"
import { randomUUID } from "node:crypto"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { createSyncClient } from "@x-editor/sync"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { startHub, type Hub } from "../src/server"
import { readRoomFromHub, waitForState, wsPolyfill } from "./test-helpers"

const TEXT = "text that must survive a restart"

// Part 3, test 3: a hub restart must not lose a room's text. `hub.close()`
// flushes every room's pending debounced write before it resolves
// (`../src/server.ts`), so this test does not need to wait out the
// persistence debounce window with an arbitrary timer.
//
// v1.0 fix of this test. It failed in about 5 of 12 runs with
// `expected '' to be 'text that must survive a restart'`. Measured cause:
// the old test waited for a second `createSyncClient` (the witness) to get
// the text, and took that as proof that the hub had it. But the witness got
// the text from the writer through the `BroadcastChannel` of `y-websocket`,
// in the same process, before the update reached the hub. The hub then
// closed with an empty room and wrote no file. The old reader was a
// `createSyncClient` too, so it read the text from the shared IndexedDB copy
// of the writer, and the test passed only when that read finished before
// the "synced" state. So the old test did not test the hub. The hub itself
// lost nothing: it never had the text.
//
// Both reads now go straight to the hub (`readRoomFromHub`), with no
// IndexedDB and no BroadcastChannel.
describe("hub restart", () => {
  let dataDir: string
  let hub: Hub

  beforeEach(async () => {
    dataDir = await mkdtemp(path.join(tmpdir(), "x-editor-hub-restart-"))
    hub = await startHub({ host: "127.0.0.1", port: 0, dataDir })
  })

  afterEach(async () => {
    await hub.close()
    await rm(dataDir, { recursive: true, force: true })
  })

  it("keeps a room's text after the hub stops and starts again", async () => {
    const room = randomUUID()
    const firstUrl = `ws://127.0.0.1:${hub.port}`

    const writer = createSyncClient({ room, initialHubUrl: firstUrl, webSocketPolyfill: wsPolyfill })
    await waitForState(writer.connectionState, "synced")
    writer.doc.getText("body").insert(0, TEXT)

    // The real condition: the hub holds the text. Each read opens a new
    // socket, so it gets the state of the hub at that moment.
    let onHub = ""
    for (let attempt = 0; attempt < 100 && onHub !== TEXT; attempt += 1) {
      onHub = (await readRoomFromHub(firstUrl, room)).getText("body").toString()
    }
    expect(onHub).toBe(TEXT)

    await writer.destroy()
    await hub.close()

    hub = await startHub({ host: "127.0.0.1", port: 0, dataDir })

    const afterRestart = await readRoomFromHub(`ws://127.0.0.1:${hub.port}`, room)
    expect(afterRestart.getText("body").toString()).toBe(TEXT)
  })
})
