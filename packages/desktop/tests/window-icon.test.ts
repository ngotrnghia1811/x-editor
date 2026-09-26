import { existsSync } from "node:fs"
import path from "node:path"
import { describe, expect, it } from "vitest"
import { windowIconPath } from "../src/main/window-icon"

// Unit 23A: the window icon on Linux, and none on the other platforms.
describe("windowIconPath", () => {
  const mainDir = path.join(path.sep, "opt", "x-editor", "resources", "app.asar", "dist", "main")

  it("points at build-resources/icon.png next to dist on Linux", () => {
    expect(windowIconPath("linux", mainDir)).toBe(path.join(path.sep, "opt", "x-editor", "resources", "app.asar", "build-resources", "icon.png"))
  })

  it("returns no icon on macOS and Windows, which use the icon of the app bundle", () => {
    expect(windowIconPath("darwin", mainDir)).toBeNull()
    expect(windowIconPath("win32", mainDir)).toBeNull()
  })

  it("finds the committed icon from the unpacked dist/main folder", () => {
    const unpackedMainDir = path.join(__dirname, "..", "dist", "main")
    const iconPath = windowIconPath("linux", unpackedMainDir)
    expect(iconPath).not.toBeNull()
    expect(existsSync(iconPath ?? "")).toBe(true)
  })
})
