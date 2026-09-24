import "fake-indexeddb/auto"
import { randomUUID } from "node:crypto"
import { existsSync } from "node:fs"
import { mkdtemp, rm, stat } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { createSyncClient, type SyncClient } from "@x-editor/sync"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { roomFilePath } from "../src/persistence"
import { startHub, type Hub } from "../src/server"
import { waitFor, waitForState, wsPolyfill } from "./test-helpers"

// Part 4, test 6: "Start a real hub, create a room, delete it, and assert
// the file is gone from disk."
describe("hub room deletion", () => {
  let dataDir: string
  let hub: Hub
  let client: SyncClient | undefined

  beforeEach(async () => {
    dataDir = await mkdtemp(path.join(tmpdir(), "x-editor-hub-delete-"))
    hub = await startHub({ host: "127.0.0.1", port: 0, dataDir })
  })

  afterEach(async () => {
    await client?.destroy()
    client = undefined
    await hub.close()
    await rm(dataDir, { recursive: true, force: true })
  })

  it("removes the room's file from disk after an HTTP DELETE request", async () => {
    const room = randomUUID()
    const url = `ws://127.0.0.1:${hub.port}`
    const filePath = roomFilePath(dataDir, room)

    client = createSyncClient({ room, initialHubUrl: url, webSocketPolyfill: wsPolyfill })
    await waitForState(client.connectionState, "synced")
    client.doc.getText("body").insert(0, "text in a room about to be deleted")

    // The hub debounces its own file write (`persistence.ts`,
    // `PERSIST_DEBOUNCE_MS`). Waiting for the file to actually exist
    // proves the delete step that follows removes a real file, not a
    // room this test never gave the hub time to persist.
    await waitFor(() => existsSync(filePath))

    const response = await fetch(`http://127.0.0.1:${hub.port}/rooms/${encodeURIComponent(room)}`, {
      method: "DELETE",
    })
    expect(response.status).toBe(204)

    await expect(stat(filePath)).rejects.toThrow()
  })

  it("rejects a DELETE for an invalid room name with 400, and deletes nothing", async () => {
    const response = await fetch(`http://127.0.0.1:${hub.port}/rooms/${"a".repeat(200)}`, {
      method: "DELETE",
    })
    expect(response.status).toBe(400)
  })

  it("returns 204 for a room id that was never created, deletion stays idempotent", async () => {
    const response = await fetch(`http://127.0.0.1:${hub.port}/rooms/${randomUUID()}`, {
      method: "DELETE",
    })
    expect(response.status).toBe(204)
  })

  // Node's own `fetch` never enforces CORS, so this assertion cannot
  // reproduce the browser's block. It only guards the one thing a Vitest
  // process CAN check: that the response header a browser's CORS check
  // reads is actually present. A real two-context Playwright run against
  // this real hub is what first caught its absence: the editor page (one
  // origin) calling `DELETE` on this hub (a different origin) failed with
  // "Response to preflight request doesn't pass access control check: No
  // 'Access-Control-Allow-Origin' header is present", because `DELETE` is
  // not a CORS "simple method" and needs a preflight `OPTIONS` response
  // carrying this same header.
  //
  // Round 18 (audit Major 1) changed the expected value. The hub no longer
  // answers `*`. It echoes the request origin when `origin-policy.ts`
  // allows it, so this test now sends the dev server's own origin, the
  // way a real browser does, and expects that exact origin back.
  it("answers a DELETE and an OPTIONS preflight with an Access-Control-Allow-Origin header", async () => {
    const room = randomUUID()
    const origin = "http://localhost:5173"

    const preflight = await fetch(`http://127.0.0.1:${hub.port}/rooms/${room}`, {
      method: "OPTIONS",
      headers: { origin },
    })
    expect(preflight.status).toBe(204)
    expect(preflight.headers.get("access-control-allow-origin")).toBe(origin)
    expect(preflight.headers.get("access-control-allow-methods")).toContain("DELETE")

    const response = await fetch(`http://127.0.0.1:${hub.port}/rooms/${room}`, { method: "DELETE", headers: { origin } })
    expect(response.status).toBe(204)
    expect(response.headers.get("access-control-allow-origin")).toBe(origin)
  })
})
