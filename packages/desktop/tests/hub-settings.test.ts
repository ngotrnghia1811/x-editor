import { mkdtemp, rm } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { DEFAULT_HUB_SETTINGS, loadHubSettings, saveHubSettings } from "../src/main/hub-settings"

// Section 2.1 of the brief (round 16): "The setting persists across
// restarts. Store it in Electron's userData directory as JSON. Default
// is OFF."
describe("hub settings persistence", () => {
  let tempDir: string

  beforeEach(async () => {
    tempDir = await mkdtemp(path.join(os.tmpdir(), "x-editor-hub-settings-test-"))
  })

  afterEach(async () => {
    await rm(tempDir, { recursive: true, force: true })
  })

  it("defaults to actAsHub false when no file exists yet", () => {
    expect(loadHubSettings(tempDir)).toEqual(DEFAULT_HUB_SETTINGS)
    expect(loadHubSettings(tempDir).actAsHub).toBe(false)
  })

  it("round-trips a saved true value", () => {
    saveHubSettings(tempDir, { actAsHub: true })
    expect(loadHubSettings(tempDir)).toEqual({ actAsHub: true })
  })

  it("round-trips a saved false value after a previous true value", () => {
    saveHubSettings(tempDir, { actAsHub: true })
    saveHubSettings(tempDir, { actAsHub: false })
    expect(loadHubSettings(tempDir)).toEqual({ actAsHub: false })
  })

  it("falls back to the default for malformed JSON, with no throw", async () => {
    const { writeFile, mkdir } = await import("node:fs/promises")
    await mkdir(tempDir, { recursive: true })
    await writeFile(path.join(tempDir, "hub-settings.json"), "{not valid json", "utf-8")
    expect(() => loadHubSettings(tempDir)).not.toThrow()
    expect(loadHubSettings(tempDir)).toEqual(DEFAULT_HUB_SETTINGS)
  })

  it("falls back to the default when the file holds a different shape, with no throw", async () => {
    const { writeFile, mkdir } = await import("node:fs/promises")
    await mkdir(tempDir, { recursive: true })
    await writeFile(path.join(tempDir, "hub-settings.json"), JSON.stringify({ somethingElse: 1 }), "utf-8")
    expect(loadHubSettings(tempDir)).toEqual(DEFAULT_HUB_SETTINGS)
  })

  it("creates the userData directory itself if it does not exist yet", async () => {
    const nestedDir = path.join(tempDir, "not-created-yet")
    saveHubSettings(nestedDir, { actAsHub: true })
    expect(loadHubSettings(nestedDir)).toEqual({ actAsHub: true })
  })
})
