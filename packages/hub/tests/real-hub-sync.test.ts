import "fake-indexeddb/auto"
import { randomUUID } from "node:crypto"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { createSyncClient, type SyncClient } from "@x-editor/sync"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { startHub, type Hub } from "../src/server"
import { waitFor, waitForState, wsPolyfill } from "./test-helpers"

// Part 3, test 2: convergence through a REAL hub process. This starts the
// actual `startHub` server this repository ships, bound to an ephemeral
// loopback port, and connects two real `WebsocketProvider` clients
// (through `@x-editor/sync`, the same factory the editor uses) over real
// TCP sockets. Nothing here mocks the network or the protocol.
describe("convergence through a real hub", () => {
  let dataDir: string
  let hub: Hub
  let clientA: SyncClient | undefined
  let clientB: SyncClient | undefined

  beforeEach(async () => {
    dataDir = await mkdtemp(path.join(tmpdir(), "x-editor-hub-test-"))
    hub = await startHub({ host: "127.0.0.1", port: 0, dataDir })
  })

  afterEach(async () => {
    await clientA?.destroy()
    await clientB?.destroy()
    clientA = undefined
    clientB = undefined
    await hub.close()
    await rm(dataDir, { recursive: true, force: true })
  })

  it("delivers text typed in one client to another within a timeout", async () => {
    const room = randomUUID()
    const url = `ws://127.0.0.1:${hub.port}`

    const a = createSyncClient({ room, initialHubUrl: url, webSocketPolyfill: wsPolyfill })
    const b = createSyncClient({ room, initialHubUrl: url, webSocketPolyfill: wsPolyfill })
    clientA = a
    clientB = b

    await waitForState(a.connectionState, "synced")
    await waitForState(b.connectionState, "synced")

    a.doc.getText("body").insert(0, "hello from client A")

    await waitFor(() => b.doc.getText("body").toString() === "hello from client A")

    expect(b.doc.getText("body").toString()).toBe("hello from client A")
  })

  // Beyond the six required tests: the same real hub also carries
  // awareness traffic, the channel live cursors (section 2.3) depend on.
  // This is listed under "Additions beyond the brief" in the Phase 3
  // report, because Part 3 of the brief does not name it directly.
  it("carries awareness state, the live-cursor channel, between two clients", async () => {
    const room = randomUUID()
    const url = `ws://127.0.0.1:${hub.port}`

    const a = createSyncClient({ room, initialHubUrl: url, webSocketPolyfill: wsPolyfill })
    const b = createSyncClient({ room, initialHubUrl: url, webSocketPolyfill: wsPolyfill })
    clientA = a
    clientB = b

    await waitForState(a.connectionState, "synced")
    await waitForState(b.connectionState, "synced")

    await waitFor(() => b.awareness.getStates().size >= 2)

    const names = Array.from(b.awareness.getStates().values()).map(
      (state) => (state as { user?: { name?: string } }).user?.name
    )
    expect(names).toContain(a.localUser.name)
  })
})
