import "fake-indexeddb/auto"
import { randomUUID } from "node:crypto"
import { existsSync } from "node:fs"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { createSyncClient, type SyncClient } from "@x-editor/sync"
import WS from "ws"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { readAllowedOrigins } from "../src/hub-config"
import { isAllowedOrigin } from "../src/origin-policy"
import { roomFilePath } from "../src/persistence"
import { startHub, type Hub } from "../src/server"
import { waitFor, waitForState, wsPolyfill } from "./test-helpers"

// Audit Major 1 (round 18): the hub serves its own editor and non-browser
// clients, and refuses every other browser origin.
describe("isAllowedOrigin, pure", () => {
  it("allows a request with no Origin header, because only a non-browser client omits it", () => {
    expect(isAllowedOrigin(undefined, [])).toBe(true)
  })

  it("allows the packaged desktop app's file:// origin", () => {
    expect(isAllowedOrigin("file://", [])).toBe(true)
  })

  it("refuses the opaque origin null by default, and allows it only when the operator lists it", () => {
    expect(isAllowedOrigin("null", [])).toBe(false)
    expect(isAllowedOrigin("null", ["null"])).toBe(true)
  })

  it("allows an http loopback origin on any port", () => {
    expect(isAllowedOrigin("http://localhost:5173", [])).toBe(true)
    expect(isAllowedOrigin("http://localhost:4173", [])).toBe(true)
    expect(isAllowedOrigin("http://localhost", [])).toBe(true)
    expect(isAllowedOrigin("http://127.0.0.1:5173", [])).toBe(true)
    expect(isAllowedOrigin("http://[::1]:5173", [])).toBe(true)
  })

  it("allows an origin listed in X_EDITOR_ALLOWED_ORIGINS, as an exact match only", () => {
    const extra = ["http://192.0.2.20:5173"]
    expect(isAllowedOrigin("http://192.0.2.20:5173", extra)).toBe(true)
    expect(isAllowedOrigin("http://192.0.2.20:5174", extra)).toBe(false)
    expect(isAllowedOrigin("http://192.0.2.20", extra)).toBe(false)
  })

  it("refuses an unrelated origin and every look-alike of a loopback origin", () => {
    expect(isAllowedOrigin("http://evil.example", [])).toBe(false)
    expect(isAllowedOrigin("https://localhost.evil.example", [])).toBe(false)
    expect(isAllowedOrigin("http://localhost.evil.example:5173", [])).toBe(false)
    expect(isAllowedOrigin("http://127.0.0.1.evil.example", [])).toBe(false)
    expect(isAllowedOrigin("https://localhost:5173", [])).toBe(false)
    expect(isAllowedOrigin("http://localhost:5173/", [])).toBe(false)
    expect(isAllowedOrigin("http://user@localhost:5173", [])).toBe(false)
    expect(isAllowedOrigin("", [])).toBe(false)
    expect(isAllowedOrigin("not a url", [])).toBe(false)
  })
})

describe("readAllowedOrigins", () => {
  it("splits on commas, trims each entry, and drops empty entries", () => {
    expect(readAllowedOrigins({ X_EDITOR_ALLOWED_ORIGINS: " http://a.test:1 ,, http://b.test:2 , " })).toEqual([
      "http://a.test:1",
      "http://b.test:2",
    ])
  })

  it("returns an empty list when the variable is unset", () => {
    expect(readAllowedOrigins({})).toEqual([])
  })
})

// Opens one raw WebSocket and reports whether the upgrade completed. A
// refused upgrade reaches the client as an `error` event that names the
// HTTP status, so this helper returns that message for the assertion.
function tryWebSocket(url: string, origin: string | undefined): Promise<{ opened: boolean; error: string | null }> {
  return new Promise((resolve, reject) => {
    const socket = origin === undefined ? new WS(url) : new WS(url, { origin })
    const timer = setTimeout(() => reject(new Error("Timed out waiting for the socket to open or fail")), 5000)
    socket.on("open", () => {
      clearTimeout(timer)
      socket.close()
      resolve({ opened: true, error: null })
    })
    socket.on("error", (error: Error) => {
      clearTimeout(timer)
      resolve({ opened: false, error: error.message })
    })
  })
}

describe("the hub applies the origin policy to real requests", () => {
  let dataDir: string
  let hub: Hub
  let client: SyncClient | undefined

  beforeEach(async () => {
    dataDir = await mkdtemp(path.join(tmpdir(), "x-editor-hub-origin-"))
    // `allowedOrigins: []` keeps this test independent of any
    // `X_EDITOR_ALLOWED_ORIGINS` value in the shell that runs it.
    hub = await startHub({ host: "127.0.0.1", port: 0, dataDir, allowedOrigins: [] })
  })

  afterEach(async () => {
    await client?.destroy()
    client = undefined
    await hub.close()
    await rm(dataDir, { recursive: true, force: true })
  })

  it("refuses a WebSocket upgrade from http://evil.example with HTTP 403", async () => {
    const result = await tryWebSocket(`ws://127.0.0.1:${hub.port}/${randomUUID()}`, "http://evil.example")
    expect(result.opened).toBe(false)
    expect(result.error).toBe("Unexpected server response: 403")
  })

  it("accepts a WebSocket upgrade with no Origin header", async () => {
    const result = await tryWebSocket(`ws://127.0.0.1:${hub.port}/${randomUUID()}`, undefined)
    expect(result).toEqual({ opened: true, error: null })
  })

  it("accepts a WebSocket upgrade from http://localhost:5173", async () => {
    const result = await tryWebSocket(`ws://127.0.0.1:${hub.port}/${randomUUID()}`, "http://localhost:5173")
    expect(result).toEqual({ opened: true, error: null })
  })

  it("accepts a WebSocket upgrade from an origin listed in X_EDITOR_ALLOWED_ORIGINS", async () => {
    const listedHub = await startHub({
      host: "127.0.0.1",
      port: 0,
      dataDir,
      allowedOrigins: ["http://192.0.2.20:5173"],
    })
    try {
      const result = await tryWebSocket(`ws://127.0.0.1:${listedHub.port}/${randomUUID()}`, "http://192.0.2.20:5173")
      expect(result).toEqual({ opened: true, error: null })
    } finally {
      await listedHub.close()
    }
  })

  it("refuses DELETE and OPTIONS from http://evil.example with 403, and keeps the room file on disk", async () => {
    const room = randomUUID()
    const filePath = roomFilePath(dataDir, room)
    client = createSyncClient({ room, initialHubUrl: `ws://127.0.0.1:${hub.port}`, webSocketPolyfill: wsPolyfill })
    await waitForState(client.connectionState, "synced")
    client.doc.getText("body").insert(0, "text that an unrelated page must not delete")
    await waitFor(() => existsSync(filePath))

    const url = `http://127.0.0.1:${hub.port}/rooms/${encodeURIComponent(room)}`
    const preflight = await fetch(url, { method: "OPTIONS", headers: { origin: "http://evil.example" } })
    expect(preflight.status).toBe(403)
    expect(preflight.headers.get("access-control-allow-origin")).toBeNull()

    const response = await fetch(url, { method: "DELETE", headers: { origin: "http://evil.example" } })
    expect(response.status).toBe(403)
    expect(response.headers.get("access-control-allow-origin")).toBeNull()
    expect(response.headers.get("vary")).toBe("origin")
    expect(existsSync(filePath)).toBe(true)
  })

  it("answers DELETE from http://localhost:5173 with 204, echoes the origin, and removes the room file", async () => {
    const room = randomUUID()
    const filePath = roomFilePath(dataDir, room)
    client = createSyncClient({ room, initialHubUrl: `ws://127.0.0.1:${hub.port}`, webSocketPolyfill: wsPolyfill })
    await waitForState(client.connectionState, "synced")
    client.doc.getText("body").insert(0, "text the editor itself deletes")
    await waitFor(() => existsSync(filePath))

    const response = await fetch(`http://127.0.0.1:${hub.port}/rooms/${encodeURIComponent(room)}`, {
      method: "DELETE",
      headers: { origin: "http://localhost:5173" },
    })
    expect(response.status).toBe(204)
    expect(response.headers.get("access-control-allow-origin")).toBe("http://localhost:5173")
    expect(response.headers.get("vary")).toBe("origin")
    expect(existsSync(filePath)).toBe(false)
  })
})
