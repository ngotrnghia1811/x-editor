import { existsSync } from "node:fs"
import { mkdtemp, rm, writeFile } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import {
  boundsToSave,
  canSetWindowPosition,
  DEFAULT_WINDOW_SIZE,
  findHostWorkArea,
  loadWindowBounds,
  parseSavedWindowBounds,
  resolveInitialWindowBounds,
  saveWindowBounds,
  windowBoundsFilePath,
} from "../src/main/window-bounds"

const LAPTOP = { x: 0, y: 25, width: 1512, height: 919 }
const MONITOR_RIGHT = { x: 1512, y: 0, width: 2560, height: 1415 }

describe("window bounds rules (Unit 24A, D1)", () => {
  it("opens a first launch at the default size, centered", () => {
    expect(resolveInitialWindowBounds({ saved: null, workAreas: [LAPTOP], positionSettable: true })).toEqual(DEFAULT_WINDOW_SIZE)
  })

  it("restores a saved size and position that is on a screen", () => {
    const saved = { x: 1700, y: 100, width: 1000, height: 700 }
    expect(resolveInitialWindowBounds({ saved, workAreas: [LAPTOP, MONITOR_RIGHT], positionSettable: true })).toEqual(saved)
  })

  it("centers a window whose saved position is off every screen, and keeps its size", () => {
    // The monitor on the right is gone.
    const saved = { x: 1700, y: 100, width: 1000, height: 700 }
    expect(resolveInitialWindowBounds({ saved, workAreas: [LAPTOP], positionSettable: true })).toEqual({ width: 1000, height: 700 })
    expect(resolveInitialWindowBounds({ saved: { x: -5000, y: -5000, width: 900, height: 600 }, workAreas: [LAPTOP], positionSettable: true })).toEqual({
      width: 900,
      height: 600,
    })
  })

  it("keeps a window that is only partly past a screen edge", () => {
    const saved = { x: 1300, y: 200, width: 800, height: 600 }
    expect(resolveInitialWindowBounds({ saved, workAreas: [LAPTOP], positionSettable: true })).toEqual({ ...saved, width: 800, height: 600 })
  })

  it("centers a window with only a thin strip on a screen", () => {
    const saved = { x: 1480, y: 200, width: 800, height: 600 }
    expect(findHostWorkArea(saved, [LAPTOP])).toBeNull()
    expect(resolveInitialWindowBounds({ saved, workAreas: [LAPTOP], positionSettable: true })).toEqual({ width: 800, height: 600 })
  })

  it("restores only the size where the position cannot be set (Wayland)", () => {
    const saved = { x: 100, y: 100, width: 1000, height: 700 }
    expect(resolveInitialWindowBounds({ saved, workAreas: [LAPTOP], positionSettable: false })).toEqual({ width: 1000, height: 700 })
  })

  it("shrinks a saved size that is larger than the screen", () => {
    const saved = { width: 2400, height: 1400 }
    expect(resolveInitialWindowBounds({ saved, workAreas: [LAPTOP], positionSettable: true })).toEqual({ width: 1512, height: 919 })
    expect(resolveInitialWindowBounds({ saved: { ...saved, x: 1600, y: 10 }, workAreas: [LAPTOP, MONITOR_RIGHT], positionSettable: true })).toEqual({
      x: 1600,
      y: 10,
      width: 2400,
      height: 1400,
    })
  })

  it("saves the normal bounds, without the position where it cannot be set", () => {
    expect(boundsToSave({ x: 10.4, y: 20.6, width: 1000.2, height: 700.7 }, true)).toEqual({ x: 10, y: 21, width: 1000, height: 701 })
    expect(boundsToSave({ x: 10, y: 20, width: 1000, height: 700 }, false)).toEqual({ width: 1000, height: 700 })
  })

  it("parses only a sane size, and a position only when both values are numbers", () => {
    expect(parseSavedWindowBounds({ width: 1000, height: 700, x: 5, y: 6 })).toEqual({ width: 1000, height: 700, x: 5, y: 6 })
    expect(parseSavedWindowBounds({ width: 1000, height: 700, x: 5 })).toEqual({ width: 1000, height: 700 })
    expect(parseSavedWindowBounds({ width: 10, height: 700 })).toBeNull()
    expect(parseSavedWindowBounds({ width: "1000", height: 700 })).toBeNull()
    expect(parseSavedWindowBounds({ width: Number.NaN, height: 700 })).toBeNull()
    expect(parseSavedWindowBounds(null)).toBeNull()
    expect(parseSavedWindowBounds([1000, 700])).toBeNull()
  })

  it("knows where a window can set its own position", () => {
    expect(canSetWindowPosition({ platform: "darwin", ozonePlatformSwitch: "", env: {} })).toBe(true)
    expect(canSetWindowPosition({ platform: "win32", ozonePlatformSwitch: "", env: { WAYLAND_DISPLAY: "wayland-0" } })).toBe(true)
    expect(canSetWindowPosition({ platform: "linux", ozonePlatformSwitch: "", env: { DISPLAY: ":0" } })).toBe(true)
    expect(canSetWindowPosition({ platform: "linux", ozonePlatformSwitch: "", env: { WAYLAND_DISPLAY: "wayland-0", DISPLAY: ":0" } })).toBe(false)
    expect(canSetWindowPosition({ platform: "linux", ozonePlatformSwitch: "", env: { XDG_SESSION_TYPE: "wayland" } })).toBe(false)
    expect(canSetWindowPosition({ platform: "linux", ozonePlatformSwitch: "x11", env: { WAYLAND_DISPLAY: "wayland-0" } })).toBe(true)
    expect(canSetWindowPosition({ platform: "linux", ozonePlatformSwitch: "", env: { WAYLAND_DISPLAY: "wayland-0", ELECTRON_OZONE_PLATFORM_HINT: "x11" } })).toBe(true)
    expect(canSetWindowPosition({ platform: "linux", ozonePlatformSwitch: "wayland", env: { DISPLAY: ":0" } })).toBe(false)
  })
})

describe("window bounds file", () => {
  let tempDir: string

  beforeEach(async () => {
    tempDir = await mkdtemp(path.join(os.tmpdir(), "x-editor-window-bounds-test-"))
  })

  afterEach(async () => {
    await rm(tempDir, { recursive: true, force: true })
  })

  it("gives null when no file exists yet", () => {
    expect(loadWindowBounds(tempDir)).toBeNull()
  })

  it("round-trips saved bounds and leaves no temporary file", () => {
    saveWindowBounds(tempDir, { width: 1000, height: 700, x: 40, y: 50 })
    expect(loadWindowBounds(tempDir)).toEqual({ width: 1000, height: 700, x: 40, y: 50 })
    expect(existsSync(`${windowBoundsFilePath(tempDir)}.tmp`)).toBe(false)
  })

  it("gives null for a corrupt file instead of throwing", async () => {
    await writeFile(windowBoundsFilePath(tempDir), "{ not json", "utf-8")
    expect(loadWindowBounds(tempDir)).toBeNull()
  })

  it("creates a missing user data folder on save", () => {
    const nested = path.join(tempDir, "a", "b")
    saveWindowBounds(nested, { width: 900, height: 600 })
    expect(loadWindowBounds(nested)).toEqual({ width: 900, height: 600 })
  })
})
