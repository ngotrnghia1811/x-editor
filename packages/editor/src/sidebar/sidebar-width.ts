// Round 22, resizable sidebar: the pure rules for the sidebar width. No DOM
// code here, so `tests/sidebar-width.test.ts` runs every rule under plain
// Node. `sidebar-resizer.ts` applies them.

// 15rem at the default 16px root size, the width before this round.
export const DEFAULT_SIDEBAR_WIDTH = 240
export const MIN_SIDEBAR_WIDTH = 180
export const MAX_SIDEBAR_WIDTH = 480
// The editor column keeps at least this much room in a narrow window.
export const MIN_MAIN_WIDTH = 360
// One arrow key press. Shift with an arrow key moves 4 steps.
export const KEY_STEP = 16
export const SIDEBAR_WIDTH_STORAGE_KEY = "x-editor.sidebar-width"

// The largest width for a window of `viewportWidth` pixels. It never goes
// below the minimum, so a very narrow window still gets a usable sidebar.
export function maxSidebarWidth(viewportWidth: number): number {
  return Math.max(MIN_SIDEBAR_WIDTH, Math.min(MAX_SIDEBAR_WIDTH, viewportWidth - MIN_MAIN_WIDTH))
}

export function clampSidebarWidth(width: number, viewportWidth: number): number {
  if (!Number.isFinite(width)) return DEFAULT_SIDEBAR_WIDTH
  return Math.round(Math.min(maxSidebarWidth(viewportWidth), Math.max(MIN_SIDEBAR_WIDTH, width)))
}

// Reads the saved width. A missing, broken, or out-of-range value gives
// the default, clamped to the window.
export function parseStoredWidth(raw: string | null, viewportWidth: number): number {
  if (raw === null) return clampSidebarWidth(DEFAULT_SIDEBAR_WIDTH, viewportWidth)
  const value = Number.parseInt(raw, 10)
  return clampSidebarWidth(Number.isNaN(value) ? DEFAULT_SIDEBAR_WIDTH : value, viewportWidth)
}

// The new width after one key press on the focused separator, or null for
// a key that the separator does not use. The keys follow the WAI-ARIA
// window splitter pattern for a vertical separator.
export function widthAfterKey(key: string, shiftKey: boolean, width: number, viewportWidth: number): number | null {
  const step = shiftKey ? KEY_STEP * 4 : KEY_STEP
  if (key === "ArrowLeft") return clampSidebarWidth(width - step, viewportWidth)
  if (key === "ArrowRight") return clampSidebarWidth(width + step, viewportWidth)
  if (key === "Home") return MIN_SIDEBAR_WIDTH
  if (key === "End") return maxSidebarWidth(viewportWidth)
  return null
}
