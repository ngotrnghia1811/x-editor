import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { createDriveTierRuntime } from "../../src/drive/drive-tier-runtime"
import { saveToken } from "../../src/drive/token-store"
import { startHub } from "../../src/server"

// Unit 23A: the Google client libraries load only when the Drive tier
// starts. Each mock records the first import of its module and then
// returns the real module. No test here sends a request to Google.
const loaded = vi.hoisted(() => [] as string[])
vi.mock("google-auth-library", async (importOriginal) => {
  loaded.push("google-auth-library")
  return importOriginal()
})
vi.mock("@googleapis/drive", async (importOriginal) => {
  loaded.push("@googleapis/drive")
  return importOriginal()
})

describe("lazy load of the Google client libraries", () => {
  let dataDir: string

  beforeEach(async () => {
    dataDir = await mkdtemp(path.join(tmpdir(), "x-editor-drive-lazy-load-"))
  })

  afterEach(async () => {
    await rm(dataDir, { recursive: true, force: true })
  })

  it("starts and stops a hub with Drive off and loads no Google library", async () => {
    const hub = await startHub({ host: "127.0.0.1", port: 0, dataDir, drive: null })
    await hub.close()
    expect(loaded).toEqual([])
  })

  it("loads no Google library when Drive is on but no token is saved", async () => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => {})
    const runtime = await createDriveTierRuntime({ clientId: "test-client", clientSecret: "test-secret" }, dataDir)
    expect(runtime).toBeNull()
    expect(loaded).toEqual([])
    errors.mockRestore()
  })

  it("loads both libraries when the Drive tier starts with a saved token", async () => {
    // A fake token in a temporary folder. The runtime only builds its
    // clients, and a room store makes no request until a read or a write.
    await saveToken(dataDir, { refresh_token: "fake-refresh-token", access_token: "fake-access-token", expiry_date: Date.now() + 3_600_000 })
    const runtime = await createDriveTierRuntime({ clientId: "test-client", clientSecret: "test-secret" }, dataDir)
    expect(runtime).not.toBeNull()
    expect(runtime?.deviceId).toMatch(/\S/)
    expect(runtime?.makeRoomStore("lazy-load-room")).toBeDefined()
    expect([...loaded].sort()).toEqual(["@googleapis/drive", "google-auth-library"])
  })
})
