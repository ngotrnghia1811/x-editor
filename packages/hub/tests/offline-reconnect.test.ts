import "fake-indexeddb/auto"
import { randomUUID } from "node:crypto"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { createSyncClient, type SyncClient } from "@x-editor/sync"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { startHub, type Hub } from "../src/server"
import { waitFor, waitForState, wsPolyfill } from "./test-helpers"

// Part 3, test 5: an edit made while fully offline, meaning no hub address
// configured at all (the hard offline-first requirement in section 2.2 of
// the brief), must reach a peer once the client is given a hub address.
describe("offline edit then reconnect", () => {
  let dataDir: string
  let hub: Hub
  let offlineClient: SyncClient | undefined
  let peer: SyncClient | undefined

  beforeEach(async () => {
    dataDir = await mkdtemp(path.join(tmpdir(), "x-editor-hub-offline-"))
    hub = await startHub({ host: "127.0.0.1", port: 0, dataDir })
  })

  afterEach(async () => {
    await offlineClient?.destroy()
    await peer?.destroy()
    offlineClient = undefined
    peer = undefined
    await hub.close()
    await rm(dataDir, { recursive: true, force: true })
  })

  it("delivers an edit made offline once the client connects to the hub", async () => {
    const room = randomUUID()
    const url = `ws://127.0.0.1:${hub.port}`

    const offline = createSyncClient({ room, initialHubUrl: null, webSocketPolyfill: wsPolyfill })
    offlineClient = offline
    expect(offline.connectionState.getState()).toBe("offline")

    offline.doc.getText("body").insert(0, "written while offline")

    const other = createSyncClient({ room, initialHubUrl: url, webSocketPolyfill: wsPolyfill })
    peer = other
    await waitForState(other.connectionState, "synced")

    offline.setHubUrl(url)
    await waitForState(offline.connectionState, "synced")

    await waitFor(() => other.doc.getText("body").toString() === "written while offline")

    expect(other.doc.getText("body").toString()).toBe("written while offline")
  })
})
