import { type ViewMode, isViewMode } from "../view-mode/view-mode-logic"

// Unit 38C: the split view, with no DOM, so `tests/split-logic.test.ts` runs
// every rule under plain Node.
// - A layout holds 1 to 4 panes: Single, 1x2 (two columns), 2x1 (two rows),
//   and 2x2.
// - Each pane holds one document and one view mode (Q-A 32.2).
// - One pane is the active pane. The sidebar, the toolbar, the palette, the
//   export, and the status line act on it.

export const SPLIT_LAYOUTS = ["single", "1x2", "2x1", "2x2"] as const
export type SplitLayout = (typeof SPLIT_LAYOUTS)[number]

export const SPLIT_LAYOUT_LABELS: Readonly<Record<SplitLayout, string>> = {
  single: "Single pane",
  "1x2": "Two panes side by side (1x2)",
  "2x1": "Two panes top and bottom (2x1)",
  "2x2": "Four panes (2x2)",
}

// One small glyph for each layout, for the button on the toolbar. WHY the
// square fills: the vertical fill reads as columns (1x2), the horizontal fill
// as rows (2x1), the cross fill as a grid (2x2). The glyphs differ from the
// view mode glyphs next to this button (`view-mode-logic.ts`).
export const SPLIT_LAYOUT_GLYPHS: Readonly<Record<SplitLayout, string>> = {
  single: "\u25A1",
  "1x2": "\u25A5",
  "2x1": "\u25A4",
  "2x2": "\u25A6",
}

// The layout, the sizes, and the document and mode of each pane are one value
// for each device, the same as the view mode and the toolbar order.
export const SPLIT_STORAGE_KEY = "x-editor.split-layout"

// Q-A 32.3 c): a window under this width, and an iPad in portrait (834 px or
// 820 px), fold the grid.
export const NARROW_WIDTH_PX = 900

// Q-A 32.3 b): each pane keeps at least this share of the grid.
export const MIN_PANE_FRACTION = 0.2

export const DEFAULT_FRACTION = 0.5

// The step of one arrow key press on a gutter.
export const GUTTER_KEY_STEP = 0.05

export function isSplitLayout(value: unknown): value is SplitLayout {
  return typeof value === "string" && (SPLIT_LAYOUTS as readonly string[]).includes(value)
}

export function paneCount(layout: SplitLayout): number {
  if (layout === "single") return 1
  if (layout === "2x2") return 4
  return 2
}

export interface SavedPane {
  // The room of the document, or null for an empty pane.
  room: string | null
  mode: ViewMode
}

export interface SplitState {
  layout: SplitLayout
  // The share of the first column (1x2 and 2x2), from 0.2 to 0.8.
  col: number
  // The share of the first row (2x1 and 2x2), from 0.2 to 0.8.
  row: number
  // Exactly `paneCount(layout)` entries.
  panes: SavedPane[]
  active: number
}

// A fraction between the minimum and its mirror, so each of two tracks keeps
// at least 20 percent. A value that is not a number gives the half.
export function clampFraction(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return DEFAULT_FRACTION
  return Math.min(1 - MIN_PANE_FRACTION, Math.max(MIN_PANE_FRACTION, value))
}

// The new fraction of the first track after a pointer drag of `deltaPx`
// pixels in a grid `totalPx` pixels long.
export function dragFraction(startFraction: number, deltaPx: number, totalPx: number): number {
  if (!(totalPx > 0)) return clampFraction(startFraction)
  return clampFraction(startFraction + deltaPx / totalPx)
}

// The new fraction after an arrow key. `direction` is -1 or 1.
export function stepFraction(fraction: number, direction: -1 | 1): number {
  return clampFraction(Math.round((fraction + direction * GUTTER_KEY_STEP) * 1000) / 1000)
}

export function emptyPane(mode: ViewMode): SavedPane {
  return { room: null, mode }
}

export function defaultSplitState(mode: ViewMode): SplitState {
  return { layout: "single", col: DEFAULT_FRACTION, row: DEFAULT_FRACTION, panes: [emptyPane(mode)], active: 0 }
}

// The pane that is active: a whole number inside the panes, else the first.
export function resolveActive(active: unknown, count: number): number {
  if (typeof active !== "number" || !Number.isInteger(active)) return 0
  return active >= 0 && active < count ? active : 0
}

function parsePane(value: unknown, fallbackMode: ViewMode): SavedPane {
  if (typeof value !== "object" || value === null) return emptyPane(fallbackMode)
  const record = value as Record<string, unknown>
  const room = typeof record["room"] === "string" && record["room"] !== "" ? record["room"] : null
  const mode = isViewMode(record["mode"]) ? record["mode"] : fallbackMode
  return { room, mode }
}

// The state from the stored JSON value. Any wrong part falls back, so a
// damaged value never stops the app: an unknown layout gives Single, a wrong
// size gives the half, a missing pane is empty, a wrong mode is
// `fallbackMode`.
export function parseSplitState(raw: unknown, fallbackMode: ViewMode): SplitState {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return defaultSplitState(fallbackMode)
  const record = raw as Record<string, unknown>
  const layout = isSplitLayout(record["layout"]) ? record["layout"] : "single"
  const count = paneCount(layout)
  const stored = Array.isArray(record["panes"]) ? (record["panes"] as unknown[]) : []
  const panes: SavedPane[] = []
  for (let index = 0; index < count; index += 1) panes.push(parsePane(stored[index], fallbackMode))
  return {
    layout,
    col: clampFraction(record["col"]),
    row: clampFraction(record["row"]),
    panes,
    active: resolveActive(record["active"], count),
  }
}

export function serializeSplitState(state: SplitState): string {
  return JSON.stringify({
    layout: state.layout,
    col: state.col,
    row: state.row,
    panes: state.panes.map((pane) => ({ room: pane.room, mode: pane.mode })),
    active: state.active,
  })
}

export function parseSplitStateText(text: string | null, fallbackMode: ViewMode): SplitState {
  if (text === null) return defaultSplitState(fallbackMode)
  try {
    return parseSplitState(JSON.parse(text) as unknown, fallbackMode)
  } catch {
    return defaultSplitState(fallbackMode)
  }
}

// Q-A 32.3 b): a saved pane that names a deleted or missing document becomes
// an empty pane. `exists` tells if a room still has a document.
export function dropMissingRooms(state: SplitState, exists: (room: string) => boolean): SplitState {
  return {
    ...state,
    panes: state.panes.map((pane) => (pane.room !== null && !exists(pane.room) ? { ...pane, room: null } : pane)),
  }
}

// The layout for a width. Q-A 32.3 c): under `NARROW_WIDTH_PX`, 2x2 and 1x2
// both show as two panes, one above the other (2x1). WHY one rule for both: a
// column of 450 pixels or less cannot hold an editor and its toolbar. The
// saved layout does not change, so the grid comes back on a wide window.
export function displayLayout(layout: SplitLayout, width: number): SplitLayout {
  if (width >= NARROW_WIDTH_PX) return layout
  return layout === "1x2" || layout === "2x2" ? "2x1" : layout
}

export function isNarrow(width: number): boolean {
  return width < NARROW_WIDTH_PX
}

// The panes that show, in screen order. A folded grid shows two of the four
// panes: pane 0, and the active pane when it is not pane 0 or pane 1, else
// pane 1. WHY the active pane always shows: the user must never edit in a
// pane that they cannot see.
export function visiblePanes(layout: SplitLayout, shown: SplitLayout, active: number): number[] {
  const count = paneCount(layout)
  const shownCount = paneCount(shown)
  if (shownCount >= count) return Array.from({ length: count }, (_, index) => index)
  if (shownCount === 1) return [Math.min(active, count - 1)]
  if (active >= shownCount) return [0, active]
  return Array.from({ length: shownCount }, (_, index) => index)
}

export interface ResizeResult {
  panes: SavedPane[]
  active: number
  // The indexes (of the old list) that stay, in order, and that go.
  kept: number[]
  dropped: number[]
}

// A new layout with `count` panes. More panes: empty panes join at the end.
// Fewer panes: the active pane stays, and the lowest others stay, in their
// order. The panes that go are destroyed by the caller, so the rule
// decides which editors close and which stay open.
export function resizePanes(panes: readonly SavedPane[], active: number, count: number, mode: ViewMode): ResizeResult {
  const from = panes.length
  const current = resolveActive(active, from)
  if (count >= from) {
    const grown = [...panes, ...Array.from({ length: count - from }, () => emptyPane(mode))]
    return { panes: grown, active: current, kept: Array.from({ length: from }, (_, index) => index), dropped: [] }
  }
  // The active pane takes one place, the lowest others fill the rest.
  const kept: number[] = [current]
  for (let index = 0; index < from && kept.length < count; index += 1) {
    if (index !== current) kept.push(index)
  }
  kept.sort((a, b) => a - b)
  const dropped = Array.from({ length: from }, (_, index) => index).filter((index) => !kept.includes(index))
  return {
    panes: kept.map((index) => panes[index] as SavedPane),
    active: kept.indexOf(current),
    kept,
    dropped,
  }
}

// The next layout of the cycle: Single, 1x2, 2x1, 2x2, Single.
export function nextLayout(layout: SplitLayout): SplitLayout {
  return SPLIT_LAYOUTS[(SPLIT_LAYOUTS.indexOf(layout) + 1) % SPLIT_LAYOUTS.length] as SplitLayout
}

// The next pane for the key that moves the focus between panes. `shown` are
// the panes on screen, in screen order.
export function nextActivePane(shown: readonly number[], active: number, step: -1 | 1): number {
  if (shown.length === 0) return active
  const at = shown.indexOf(active)
  if (at < 0) return shown[0] as number
  return shown[(at + step + shown.length) % shown.length] as number
}

// Unit 38F (Q-A 34.4 c): the layout and the pane for "Open in split view" of a
// sidebar row. In Single, the layout becomes 1x2 and the file opens in the
// right pane (pane 1). In a split layout, the file opens in the next pane
// after the active one, and the layout stays. `visible` lists the panes that
// show (`visiblePanes`). WHY: in a narrow window a 2x2 grid folds to two
// panes, and the file must open in a pane that the user can see. Without
// `visible`, every pane of the layout counts.
export function openInSplitTarget(layout: SplitLayout, active: number, visible?: readonly number[]): { layout: SplitLayout; pane: number } {
  if (layout === "single") return { layout: "1x2", pane: 1 }
  const count = paneCount(layout)
  const from = active >= 0 && active < count ? active : 0
  const shown = visible !== undefined && visible.length > 0 ? visible : Array.from({ length: count }, (_, index) => index)
  return { layout, pane: nextActivePane(shown, from, 1) }
}

// The CSS grid tracks of one axis for a fraction of the first track. A
// gutter of `gutterPx` pixels lies between them. WHY `minmax(0, Nfr)`: the
// text of a pane must not widen its track.
export function gridTracks(fraction: number, gutterPx: number): string {
  const first = clampFraction(fraction)
  return `minmax(0, ${first.toFixed(4)}fr) ${gutterPx}px minmax(0, ${(1 - first).toFixed(4)}fr)`
}

// The pane that shows a room, if any, among `rooms` (by pane index). Used to
// know if the sidebar row of a room is open in one of the panes.
export function panesOfRoom(rooms: readonly (string | null)[], room: string): number[] {
  const found: number[] = []
  rooms.forEach((value, index) => {
    if (value === room) found.push(index)
  })
  return found
}
