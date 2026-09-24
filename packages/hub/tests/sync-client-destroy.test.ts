import "fake-indexeddb/auto"
import { randomUUID } from "node:crypto"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { createSyncClient, type SyncClient } from "@x-editor/sync"
import WS from "ws"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { startHub, type Hub } from "../src/server"
import { waitFor, waitForState, wsPolyfill } from "./test-helpers"

// The real `ws` WebSocket class, plus a list of every socket the provider
// opens through it. The test reads each real socket's `readyState` after
// `destroy()`. Nothing about the socket's behaviour changes.
function recordingWebSocket(opened: WS[]): typeof WebSocket {
  class RecordingWebSocket extends WS {
    constructor(address: string, protocols?: string | string[]) {
      super(address, protocols)
      opened.push(this)
    }
  }
  return RecordingWebSocket as unknown as typeof WebSocket
}

// Round 18, part 2.6: `SyncClient.destroy()`
// (`packages/sync/src/create-sync-client.ts`) must remove this client from
// every other peer's awareness, so no remote machine keeps a ghost cursor
// for a document this machine closed. Two real clients, one real hub, and
// real IndexedDB persistence on `fake-indexeddb`.
//
// What this test can and cannot catch, measured on the installed packages
// (y-websocket 3.1.0, y-protocols 1.0.7):
// - The awareness assertion fails when `destroy()` leaves both the
//   provider and the awareness alive. The provider then keeps the socket
//   open and renews the awareness state, which is a ghost cursor.
// - The socket assertion fails when `destroy()` never destroys the
//   provider. The awareness assertion alone passes in that case, because
//   `Awareness.destroy()` sets the local state to null, and a provider
//   that still listens sends that removal.
// - Neither assertion fails when the four destroy calls run in another
//   order, for the same reason, and because the hub removes every
//   awareness state a socket controlled when that socket closes. The
//   round 18 report quotes the experiment behind these statements.
describe("SyncClient.destroy() against a real hub", () => {
  let dataDir: string
  let hub: Hub
  let clientA: SyncClient | undefined
  let clientB: SyncClient | undefined

  beforeEach(async () => {
    dataDir = await mkdtemp(path.join(tmpdir(), "x-editor-sync-destroy-"))
    hub = await startHub({ host: "127.0.0.1", port: 0, dataDir, allowedOrigins: [] })
  })

  afterEach(async () => {
    await clientA?.destroy()
    await clientB?.destroy()
    clientA = undefined
    clientB = undefined
    await hub.close()
    await rm(dataDir, { recursive: true, force: true })
  })

  it("removes the destroyed client from the other peer's awareness, and a second destroy() is safe", async () => {
    const room = randomUUID()
    const url = `ws://127.0.0.1:${hub.port}`
    // `storage: null` keeps both clients away from `localStorage`, so each
    // one gets its own generated user and its own awareness entry.
    const socketsA: WS[] = []
    clientA = createSyncClient({
      room,
      initialHubUrl: url,
      storage: null,
      webSocketPolyfill: recordingWebSocket(socketsA),
    })
    clientB = createSyncClient({ room, initialHubUrl: url, storage: null, webSocketPolyfill: wsPolyfill })
    await waitForState(clientA.connectionState, "synced")
    await waitForState(clientB.connectionState, "synced")

    const idA = clientA.doc.clientID
    const idB = clientB.doc.clientID
    const peerB = clientB
    const peerA = clientA
    await waitFor(() => peerB.awareness.getStates().has(idA) && peerA.awareness.getStates().has(idB))

    await expect(peerA.destroy()).resolves.toBeUndefined()
    await waitFor(() => !peerB.awareness.getStates().has(idA), 2000)
    expect(peerB.awareness.getStates().has(idA)).toBe(false)

    // Every socket client A opened is closing or closed, so no leaked
    // provider keeps a connection to the hub.
    expect(socketsA.length).toBeGreaterThan(0)
    expect(socketsA.map((socket) => socket.readyState).every((state) => state === WS.CLOSING || state === WS.CLOSED)).toBe(
      true
    )

    // `destroy()` has no guard of its own, and every step tolerates a
    // second call: the provider is already `null`, closing a closed
    // IndexedDB connection does nothing, and a destroyed `Awareness` or
    // `Y.Doc` has no listeners left to call.
    await expect(peerA.destroy()).resolves.toBeUndefined()
  })
})
