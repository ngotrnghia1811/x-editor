import "fake-indexeddb/auto"
import { randomUUID } from "node:crypto"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { createSyncClient } from "@x-editor/sync"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { startHub, type Hub } from "../src/server"
import { waitFor, waitForState, wsPolyfill } from "./test-helpers"

// Part 3, test 3: a hub restart must not lose a room's text. `hub.close()`
// flushes every room's pending debounced write before it resolves
// (`../src/server.ts`), so this test does not need to wait out the
// persistence debounce window with an arbitrary timer.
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
    const witness = createSyncClient({ room, initialHubUrl: firstUrl, webSocketPolyfill: wsPolyfill })

    await waitForState(writer.connectionState, "synced")
    await waitForState(witness.connectionState, "synced")

    writer.doc.getText("body").insert(0, "text that must survive a restart")

    // The witness client only ever learns this text by way of the hub, so
    // once it has the text, the hub has already applied the update and can
    // persist it. This avoids a timing-based guess about when the write
    // reached the server.
    await waitFor(() => witness.doc.getText("body").toString() === "text that must survive a restart")

    await writer.destroy()
    await witness.destroy()
    await hub.close()

    hub = await startHub({ host: "127.0.0.1", port: 0, dataDir })

    const reader = createSyncClient({
      room,
      initialHubUrl: `ws://127.0.0.1:${hub.port}`,
      webSocketPolyfill: wsPolyfill,
    })

    await waitForState(reader.connectionState, "synced")

    expect(reader.doc.getText("body").toString()).toBe("text that must survive a restart")

    await reader.destroy()
  })
})
