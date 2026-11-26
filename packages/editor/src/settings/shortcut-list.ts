import {
  APPLY_LAST_COLOR_SHORTCUT,
  CYCLE_SPLIT_LAYOUT_SHORTCUT,
  CYCLE_VIEW_MODE_SHORTCUT,
  EXPORT_MARKDOWN_SHORTCUT,
  FOLD_TOGGLE_SHORTCUT,
  NEST_BLOCK_SHORTCUT,
  IMPORT_MARKDOWN_SHORTCUT,
  OPEN_COMMAND_PALETTE_SHORTCUT,
  OPEN_FIND_REPLACE_SHORTCUT,
  OPEN_SETTINGS_SHORTCUT,
  OPEN_TODAY_NOTE_SHORTCUT,
  PASTE_PLAIN_TEXT_SHORTCUT,
  QUICK_OPEN_SHORTCUT,
  SIZE_LARGER_SHORTCUT,
  SIZE_SMALLER_SHORTCUT,
  TOGGLE_BLOCK_SHORTCUT,
  TOGGLE_FOCUS_MODE_SHORTCUT,
  UNNEST_BLOCK_SHORTCUT,
} from "../editor/shortcuts"
import type { ToolbarItem } from "../toolbar/toolbar-items"

// Unit 26A: the rows of the read-only "Keyboard shortcuts" section of
// Settings. The rows come from the same values that the key bindings use:
// - Each toolbar button with a shortcut gives one row, with the label and
//   the key of `toolbar/toolbar-items.ts`. The toolbar shows the same key
//   in its tooltip.
// - The keys that a window listener binds, not the toolbar, are in
//   `WINDOW_SHORTCUT_ROWS` below. Each one reads its constant from
//   `editor/shortcuts.ts`, the file that the listeners read.
// `tests/shortcut-list.test.ts` fails when a constant of
// `editor/shortcuts.ts` or a toolbar shortcut has no row.
//
// Only type imports of the toolbar, so the test can pass plain items.

export interface ShortcutRow {
  // What the key does, for example "Bold".
  label: string
  // The raw "Mod-b" form. The section formats it for this machine.
  shortcut: string
}

// The keys that `main.ts`, `workspace/document-session.ts`,
// `find-replace/find-replace-panel.ts`,
// `file-transfer/file-transfer-controls.ts`, and `focus-mode/focus-mode.ts`
// bind with a window listener.
export const WINDOW_SHORTCUT_ROWS: readonly ShortcutRow[] = [
  { label: "Search commands, documents, and text", shortcut: QUICK_OPEN_SHORTCUT },
  { label: "Search commands only", shortcut: OPEN_COMMAND_PALETTE_SHORTCUT },
  { label: "Open settings", shortcut: OPEN_SETTINGS_SHORTCUT },
  { label: "Open today's note", shortcut: OPEN_TODAY_NOTE_SHORTCUT },
  { label: "Find and replace", shortcut: OPEN_FIND_REPLACE_SHORTCUT },
  { label: "Export Markdown", shortcut: EXPORT_MARKDOWN_SHORTCUT },
  { label: "Import Markdown", shortcut: IMPORT_MARKDOWN_SHORTCUT },
  { label: "Paste as plain text", shortcut: PASTE_PLAIN_TEXT_SHORTCUT },
  { label: "Enter or leave focus mode", shortcut: TOGGLE_FOCUS_MODE_SHORTCUT },
  { label: "Next view mode (Editor, Source, Side by side)", shortcut: CYCLE_VIEW_MODE_SHORTCUT },
  { label: "Next split layout (Single, 1x2, 2x1, 2x2)", shortcut: CYCLE_SPLIT_LAYOUT_SHORTCUT },
  // Unit 28C: a key of a ProseMirror keymap, not of a window listener. It
  // has no toolbar button, so its row lives here.
  { label: "Fold or unfold the block at the cursor", shortcut: FOLD_TOGGLE_SHORTCUT },
  // Unit 30B: keys of ProseMirror keymaps with no toolbar button.
  { label: "Open or close the toggle, fold or unfold, or tick the task at the cursor", shortcut: TOGGLE_BLOCK_SHORTCUT },
  { label: "Move the block into the toggle or the list item above", shortcut: NEST_BLOCK_SHORTCUT },
  { label: "Move the block out one level", shortcut: UNNEST_BLOCK_SHORTCUT },
  // Unit 33A (user choice "Settings row for Enter", 2026-10-16): Enter in a
  // toggle title goes into the toggle (Unit 32A, `toggle/toggle-commands.ts`).
  // WHY the literal "Enter": `editor/shortcuts.ts` has no constant for the
  // plain Enter, because the toggle keymap binds it as a literal too
  // (`toggle/toggle-plugin.ts`, `ToggleEnter`, priority 60). Every other
  // block keeps its own Enter. The words "toggle" and "Enter" are both in
  // the row, so the search of Settings finds it by either word.
  { label: "Enter in a toggle title: go into the toggle", shortcut: "Enter" },
  // Unit 30D: a key of a ProseMirror keymap. The colour button of the
  // toolbar opens a menu and has no key of its own.
  { label: "Apply the last color again", shortcut: APPLY_LAST_COLOR_SHORTCUT },
  // Unit 37B: keys of a ProseMirror keymap. The size box of the toolbar opens
  // a menu and has no key of its own.
  { label: "Make the text one size larger", shortcut: SIZE_LARGER_SHORTCUT },
  { label: "Make the text one size smaller", shortcut: SIZE_SMALLER_SHORTCUT },
]

// The window keys first, then the toolbar keys in toolbar order. A key
// shows once: the first row with that key wins.
export function shortcutRows(toolbarItems: readonly ToolbarItem[]): ShortcutRow[] {
  const rows: ShortcutRow[] = []
  const seen = new Set<string>()
  const add = (row: ShortcutRow): void => {
    if (seen.has(row.shortcut)) return
    seen.add(row.shortcut)
    rows.push(row)
  }
  WINDOW_SHORTCUT_ROWS.forEach(add)
  for (const item of toolbarItems) {
    if (item.kind === "button" && item.shortcut) add({ label: item.label, shortcut: item.shortcut })
  }
  return rows
}
