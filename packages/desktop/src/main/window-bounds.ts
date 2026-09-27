import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs"
import path from "node:path"

// Unit 24A, D1: the window keeps its size and position between launches.
//
// WHY a JSON file and not `windowStatePersistence`: the installed Electron
// 44 typings have that option (`BaseWindowConstructorOptions`, marked
// "Experimental"), but it gives no control over two rules that the user
// asked for. On Wayland, the app keeps the size only, because Wayland does
// not let an app place its window. A saved position that is off every
// screen falls back to a centered window. This file holds both rules as
// pure functions with unit tests (`tests/window-bounds.test.ts`), and
// `index.ts` keeps the Electron calls at the edge.

export interface Rectangle {
  x: number
  y: number
  width: number
  height: number
}

// What the file holds. `x` and `y` are absent when the position was not
// saved, for example on Wayland.
export interface SavedWindowBounds {
  width: number
  height: number
  x?: number
  y?: number
}

// The options for the `BrowserWindow` constructor. With no `x` and `y`,
// Electron centers the window.
export interface InitialWindowBounds {
  width: number
  height: number
  x?: number
  y?: number
}

export const DEFAULT_WINDOW_SIZE = { width: 1200, height: 800 } as const

// A saved size below this is not a real window, for example a file that a
// hand edit broke. The file is then ignored.
export const MIN_WINDOW_SIZE = { width: 200, height: 150 } as const

// A window counts as on a screen when at least this much of it is inside
// the work area of one display. WHY not the whole window: a window partly
// past a screen edge is a normal choice. This much is enough to grab the
// window and move it back.
export const MIN_VISIBLE_PART = { width: 100, height: 40 } as const

const BOUNDS_FILE_NAME = "window-bounds.json"

export function windowBoundsFilePath(userDataDir: string): string {
  return path.join(userDataDir, BOUNDS_FILE_NAME)
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value)
}

// Reads a parsed JSON value. Returns null for anything that is not a sane
// size. A position is kept only when both `x` and `y` are numbers.
export function parseSavedWindowBounds(value: unknown): SavedWindowBounds | null {
  if (typeof value !== "object" || value === null) return null
  const record = value as Record<string, unknown>
  const width = record["width"]
  const height = record["height"]
  if (!isFiniteNumber(width) || !isFiniteNumber(height)) return null
  if (width < MIN_WINDOW_SIZE.width || height < MIN_WINDOW_SIZE.height) return null
  const bounds: SavedWindowBounds = { width: Math.round(width), height: Math.round(height) }
  const x = record["x"]
  const y = record["y"]
  if (isFiniteNumber(x) && isFiniteNumber(y)) {
    bounds.x = Math.round(x)
    bounds.y = Math.round(y)
  }
  return bounds
}

export interface PositionPlatform {
  platform: string
  // `app.commandLine.getSwitchValue("ozone-platform")`, "" when not set.
  ozonePlatformSwitch: string
  env: Readonly<Record<string, string | undefined>>
}

// `false` when the window runs as a Wayland client, which cannot place its
// own window. On Linux, Electron 44 picks Wayland in a Wayland session
// unless `--ozone-platform=x11` (or `ELECTRON_OZONE_PLATFORM_HINT=x11`)
// asks for X11 through XWayland.
export function canSetWindowPosition({ platform, ozonePlatformSwitch, env }: PositionPlatform): boolean {
  if (platform !== "linux") return true
  const requested = (ozonePlatformSwitch || env["ELECTRON_OZONE_PLATFORM_HINT"] || "").toLowerCase()
  if (requested === "x11") return true
  if (requested === "wayland") return false
  return !(env["WAYLAND_DISPLAY"] || env["XDG_SESSION_TYPE"] === "wayland")
}

function overlap(a: Rectangle, b: Rectangle): { width: number; height: number } {
  return {
    width: Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x),
    height: Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y),
  }
}

// The work area that holds enough of `window`, or null when the window is
// off every screen.
export function findHostWorkArea(window: Rectangle, workAreas: readonly Rectangle[]): Rectangle | null {
  for (const area of workAreas) {
    const part = overlap(window, area)
    if (part.width >= Math.min(MIN_VISIBLE_PART.width, window.width) && part.height >= Math.min(MIN_VISIBLE_PART.height, window.height)) return area
  }
  return null
}

function fitSize(size: { width: number; height: number }, area: Rectangle | undefined): { width: number; height: number } {
  if (!area) return { width: size.width, height: size.height }
  return { width: Math.min(size.width, area.width), height: Math.min(size.height, area.height) }
}

export interface ResolveBoundsInput {
  saved: SavedWindowBounds | null
  // The work area of each display. The first one is the primary display.
  workAreas: readonly Rectangle[]
  positionSettable: boolean
}

// The bounds of the new window:
// - No saved bounds: the default size, centered.
// - A saved position that can be set, on a screen: the saved size and
//   position. The size shrinks to fit that screen.
// - A saved position off every screen, no saved position, or a platform
//   that cannot set it (Wayland): the saved size, centered. The size
//   shrinks to fit the primary screen.
export function resolveInitialWindowBounds({ saved, workAreas, positionSettable }: ResolveBoundsInput): InitialWindowBounds {
  const primary = workAreas[0]
  if (!saved) return fitSize(DEFAULT_WINDOW_SIZE, primary)
  if (positionSettable && saved.x !== undefined && saved.y !== undefined) {
    const host = findHostWorkArea({ x: saved.x, y: saved.y, width: saved.width, height: saved.height }, workAreas)
    if (host) return { ...fitSize(saved, host), x: saved.x, y: saved.y }
  }
  return fitSize(saved, primary)
}

// The bounds to save from `BrowserWindow.getNormalBounds()`. WHY the normal
// bounds: a maximized or full-screen window reports the screen size, and
// the next launch must open at the size the user chose. On Wayland the
// position is not saved, because the app never knows it.
export function boundsToSave(normal: Rectangle, positionSettable: boolean): SavedWindowBounds {
  const size = { width: Math.round(normal.width), height: Math.round(normal.height) }
  return positionSettable ? { ...size, x: Math.round(normal.x), y: Math.round(normal.y) } : size
}

// Never throws. A missing file (first launch), a corrupt file, or a file of
// another shape gives null, and the window opens at the default size.
export function loadWindowBounds(userDataDir: string): SavedWindowBounds | null {
  try {
    return parseSavedWindowBounds(JSON.parse(readFileSync(windowBoundsFilePath(userDataDir), "utf-8")))
  } catch {
    return null
  }
}

// WHY a temporary file and a rename: a crash in the middle of a write then
// leaves the old file whole, never a half-written one.
export function saveWindowBounds(userDataDir: string, bounds: SavedWindowBounds): void {
  mkdirSync(userDataDir, { recursive: true })
  const file = windowBoundsFilePath(userDataDir)
  const temporary = `${file}.tmp`
  writeFileSync(temporary, `${JSON.stringify(bounds, null, 2)}\n`, "utf-8")
  renameSync(temporary, file)
}
