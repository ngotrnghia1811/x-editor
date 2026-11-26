import { MIN_MAIN_WIDTH } from "../sidebar/sidebar-width"

// Unit 28B: the view modes, with no DOM, so
// `tests/view-mode-logic.test.ts` runs the rules under plain Node.
// - Editor: the editor only, as before.
// - Source: one editable Markdown source fills the column.
// - Side by side: the source on the left, the editor on the right. Both
//   are editable.
// - Unit 37A (Q-A 25.3), Web: the document as a web page (`web-view/`). It
//   is read only. The editor stays in the page, hidden, so the sync goes on.

export const VIEW_MODES = ["editor", "source", "side", "web"] as const
export type ViewMode = (typeof VIEW_MODES)[number]

export const VIEW_MODE_LABELS: Readonly<Record<ViewMode, string>> = {
  editor: "Editor",
  source: "Source",
  side: "Side by side",
  web: "Web",
}

// The glyph of each part of the switch. WHY glyphs and not the words: the
// toolbar must stay one row in a window 1200 pixels wide (the Electron
// default), and the words take about 280 pixels, while the room left at the
// end of the row is about 80 pixels (`view-mode.css`, three parts of 18 pixels
// and one of 22 pixels, measured by `scripts/verify-web-view-browser.mjs`).
// Each part keeps its word as its accessible name and in its tooltip.
export const VIEW_MODE_GLYPHS: Readonly<Record<ViewMode, string>> = {
  editor: "\u00B6",
  source: "M\u2193",
  side: "\u25EB",
  web: "\u2039\u203A",
}

// The mode is one value for each machine and each browser, for all the
// documents, the same as the line numbers and the left margin.
export const VIEW_MODE_STORAGE_KEY = "x-editor.view-mode"

// The key of the read-only source pane of round 22, which the modes
// replace. A machine with the pane open starts in Side by side once, the
// mode closest to what it showed.
export const OLD_SOURCE_PANE_STORAGE_KEY = "x-editor.source-pane"

export function isViewMode(value: unknown): value is ViewMode {
  return typeof value === "string" && (VIEW_MODES as readonly string[]).includes(value)
}

// The stored mode, or Editor for no value or an unknown value.
export function parseStoredViewMode(raw: string | null, oldPane: string | null = null): ViewMode {
  if (isViewMode(raw)) return raw
  if (raw === null && oldPane === "1") return "side"
  return "editor"
}

// The key cycles Editor, Source, Side by side, Web, then Editor again.
export function nextViewMode(mode: ViewMode): ViewMode {
  return VIEW_MODES[(VIEW_MODES.indexOf(mode) + 1) % VIEW_MODES.length] as ViewMode
}

export function showsSource(mode: ViewMode): boolean {
  return mode === "source" || mode === "side"
}

export function showsEditor(mode: ViewMode): boolean {
  return mode === "editor" || mode === "side"
}

// The editor column keeps the minimum width that the sidebar resize
// promises (`sidebar/sidebar-width.ts`). The source needs this much beside
// it, about 40 characters of Markdown.
export const MIN_SOURCE_COLUMN_WIDTH = 320

export type SideBySideLayout = "columns" | "stacked"

// Side by side in a main column of `mainWidth` pixels. Two columns when both
// fit at their minimum widths. Below that, for example on an iPad in
// portrait with the sidebar open, the source sits above the editor, and
// both stay editable.
export function sideBySideLayout(mainWidth: number): SideBySideLayout {
  return mainWidth >= MIN_MAIN_WIDTH + MIN_SOURCE_COLUMN_WIDTH ? "columns" : "stacked"
}
