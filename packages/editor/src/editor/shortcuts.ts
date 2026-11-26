// Round 18 audit minor fix: each of these shortcuts was written twice, once
// in the keymap that binds it and once in `toolbar/toolbar-items.ts`,
// which shows it in the button's tooltip and accessible label. Two copies
// can drift apart, and then the tooltip names a key that does nothing. The
// keymaps and the toolbar now read the same constant.
//
// Only the shortcuts this package binds are here. Milkdown's own presets
// bind the other toolbar shortcuts, for example `Mod-b`, so
// `toolbar-items.ts` still spells those out.

// `markdown/task-list.ts`. `Mod-Alt-9` extends the pattern already used by
// ordered list (`Mod-Alt-7`) and bullet list (`Mod-Alt-8`).
export const TOGGLE_TASK_LIST_SHORTCUT = "Mod-Alt-9"

// `markdown/highlight-mark.ts`. `Mod-Alt-h` follows the `Mod-Alt-<letter>`
// family Milkdown already uses for strikethrough (`Mod-Alt-x`) and code
// block (`Mod-Alt-c`).
export const TOGGLE_HIGHLIGHT_SHORTCUT = "Mod-Alt-h"

// Unit 30D, `markdown/color-marks.ts`: applies the last text or background
// colour of the colour menu again, the key that Notion uses for it. A grep
// of `packages/editor/src`, `packages/desktop/src`, and of the installed
// Milkdown, ProseMirror, y-prosemirror, and CodeMirror packages found no
// binding for it in any spelling ("Mod-Shift-h", "Shift-Mod-h",
// "Ctrl-Shift-h", and the rest). CodeMirror binds `Ctrl-h` and
// `Ctrl-Alt-h`, with no Shift. The menu roles of Electron 44 use no
// Shift+Cmd+H or Ctrl+Shift+H. Safari on macOS and on the iPad opens its
// home page with Shift+Cmd+H, so the command always takes the key in the
// editor. Not verified: Safari on a real iPad.
export const APPLY_LAST_COLOR_SHORTCUT = "Mod-Shift-h"

// Unit 37B, `markdown/size-marks.ts`: the text size one step larger or
// smaller on the list of the size box (`markdown/size-logic.ts`). The user
// asked for these two keys. A grep of `packages/editor/src`,
// `packages/desktop/src`, and of the installed Milkdown, ProseMirror,
// y-prosemirror, and CodeMirror packages found no binding for either key in
// any spelling ("Mod-Shift-.", "Shift-Mod-.", "Mod->", "Ctrl-Shift-.", and
// the rest). The menu roles of Electron 44 (Edit, View, Window, File) use
// Cmd+Plus (Cmd+Shift+=) and Cmd+- for the zoom, and no Shift+Cmd+. or
// Shift+Cmd+, . ProseMirror reads the key of a Shift press by its key code
// when Cmd or Ctrl is down, so the name "Mod-Shift-." matches ">" on a US
// keyboard (`prosemirror-keymap`, the `base[event.keyCode]` fallback).
export const SIZE_LARGER_SHORTCUT = "Mod-Shift-."
export const SIZE_SMALLER_SHORTCUT = "Mod-Shift-,"

// `editor/extra-keymap.ts`. `Mod-k` for link follows the convention most
// editors use. The other three extend the same `Mod-Alt-<letter>` family.
export const TOGGLE_LINK_SHORTCUT = "Mod-k"
export const INSERT_IMAGE_SHORTCUT = "Mod-Alt-m"
export const INSERT_HR_SHORTCUT = "Mod-Alt-r"
export const INSERT_TABLE_SHORTCUT = "Mod-Alt-t"

// `main.ts`, round 19 (I1 and I2): the command palette and quick open, the
// same two keys most code editors use. Unit 27A: both keys open one list of
// commands, documents, and text matches. `Mod-Shift-p` opens it with ">"
// typed, for commands only. A grep of `packages/editor/src` and
// of the installed Milkdown, ProseMirror, and CodeMirror packages found no
// binding for either key. CodeMirror binds `Ctrl-p` on macOS only, which
// is not `Mod-p` there. In a plain browser, `Mod-p` opens the print
// dialog, so the listener in `main.ts` calls `preventDefault()`.
export const OPEN_COMMAND_PALETTE_SHORTCUT = "Mod-Shift-p"
export const QUICK_OPEN_SHORTCUT = "Mod-p"

// Shown as labels only: in the command palette, and on the Export and
// Import buttons. `find-replace/find-replace-panel.ts` and
// `file-transfer/file-transfer-controls.ts` bind these keys with their own
// window listeners.
export const OPEN_FIND_REPLACE_SHORTCUT = "Mod-f"

// Round 22, paste as plain text. `Mod-Shift-v` is the key most editors and
// browsers use for this. A grep of `packages/editor/src` and of the
// installed Milkdown, ProseMirror, and CodeMirror packages found no binding
// for it. `workspace/document-session.ts` binds it with a window listener.
export const PASTE_PLAIN_TEXT_SHORTCUT = "Mod-Shift-v"
export const EXPORT_MARKDOWN_SHORTCUT = "Mod-s"
export const IMPORT_MARKDOWN_SHORTCUT = "Mod-o"

// Round 22, focus mode (`focus-mode/focus-mode.ts`). WHY this key: a grep of
// `packages/editor/src` and of the installed Milkdown, ProseMirror, and
// CodeMirror packages found no binding for it. A key on the letter `f` is
// not free, because the find panel opens on any modifier with `f`. An
// `Alt` key is not safe for a window listener on macOS, because Option
// changes `event.key` there.
export const TOGGLE_FOCUS_MODE_SHORTCUT = "Mod-Shift-Enter"

// Unit 28B, the view modes (`view-mode/view-mode.ts`): the key moves to
// the next mode, Editor, Source, Side by side, then Editor again. `main.ts`
// binds it with a window listener. The key opened the read-only source
// pane of round 22, which the modes replace, so the hand of the user keeps
// it. WHY it is still free: a grep of `packages/editor/src` and of the
// installed Milkdown, ProseMirror, y-prosemirror, and CodeMirror packages
// (`@codemirror/commands`, `search`, `lang-markdown`, `view`, `language`,
// `autocomplete`, `lint`) found no binding for it in any spelling.
// CodeMirror binds `Ctrl-e` (end of line, macOS only), with no Shift, and
// the exact match of `matchesShortcut` keeps the two apart. The menu roles
// of Electron 44 (Edit, View, Window, File) use no Shift+Cmd+E or
// Ctrl+Shift+E, and neither does the Chrome shortcut list. The keys near it
// are taken: `Mod-e` is inline code (Milkdown), `Mod-Shift-m` switches the
// Chrome profile, `Mod-Shift-u` starts Unicode input on Ubuntu (IBus), and
// `Mod-Shift-l` and `Mod-Shift-k` are CodeMirror commands.
export const CYCLE_VIEW_MODE_SHORTCUT = "Mod-Shift-e"

// Unit 26A, the Settings dialog (`settings/settings-dialog.ts`). `Mod-,` is
// the key that macOS apps and most editors use for their settings. A grep
// of `packages/editor/src` and of the installed Milkdown, ProseMirror, and
// CodeMirror packages found no binding for it. `main.ts` binds it with a
// window listener, and the desktop app menu names it on its "Settings…"
// item (`packages/desktop/src/main/app-menu.ts`).
export const OPEN_SETTINGS_SHORTCUT = "Mod-,"

// Round 22 (Unit 22C), line numbers: no shortcut, on purpose. The toggle is
// in the toolbar (`#`) and in the command palette ("Toggle line numbers").
// The keys with a letter that names it are taken: `Mod-Shift-l` selects
// all matches in a code block (CodeMirror), `Mod-Shift-n` opens an
// incognito window (Chrome), `Mod-l` goes to the address bar (Chrome), and
// `Mod-Alt-l` and `Mod-Alt-n` are not safe for a window listener, because
// Option changes `event.key` on macOS. The free `Mod-Shift` letters (s, x)
// name nothing about line numbers, and `Mod-Shift-y` is a macOS service
// shortcut (Stickies).

// Unit 28C, folds (`folding/fold-plugin.ts`, a ProseMirror keymap): folds
// or unfolds the block at the cursor, the same as the palette command "Fold
// or unfold the block at the cursor". WHY not `Mod-Enter` in Unit 28C:
// Milkdown binds it in a table (ExitTable of `@milkdown/preset-gfm`), the
// code block binds it (`exitCode` in `@milkdown/components`), ProseMirror
// binds it (`exitCode` of `prosemirror-commands`), and CodeMirror binds it
// (`insertBlankLine`). Unit 30B adds `Mod-Enter` beside it (below). A
// grep of `packages/editor/src` and of the installed Milkdown, ProseMirror,
// y-prosemirror, and CodeMirror packages found no binding of this key in
// any spelling ("Mod-Alt-Enter", "Alt-Mod-Enter", "Ctrl-Alt-Enter", and the
// rest). The menu roles of Electron 44 (Edit, View, Window, File) use no
// Cmd+Option+Enter or Ctrl+Alt+Enter, and neither does the Chrome shortcut
// list. Option does not change `event.key` for Enter on macOS, so the key
// works in the keymap there. Not verified: Safari on a real iPad.
export const FOLD_TOGGLE_SHORTCUT = "Mod-Alt-Enter"

// Unit 30B (user request "Cmd+Enter like Notion", Ctrl+Enter on Ubuntu):
// opens or closes the toggle at the cursor, folds or unfolds a heading or a
// list item with sub-items, and ticks a task (`folding/fold-plugin.ts`,
// `toggleBlockAtCursor`). `Mod-Alt-Enter` above stays as a second key for
// the folds. Every binding of `Mod-Enter` in the installed packages and in
// this package, and how each one keeps working:
// - ExitTable of `@milkdown/preset-gfm` (priority 50) and `exitCode` of
//   `prosemirror-commands` (the base keymap, priority 50). The new command
//   has priority 60 and returns false in a table and in a code block, so
//   these two run there as before.
// - `exitCode` of the code block of `@milkdown/components` and
//   `insertBlankLine` of CodeMirror (the Markdown source): CodeMirror takes
//   the key first while it has the focus, so the ProseMirror keymap never
//   sees it there.
// - `Mod-Shift-Enter` (focus mode) is a window listener with an exact match
//   of the modifiers, so it does not see `Mod-Enter`.
// The menu roles of Electron 44 (Edit, View, Window, File) use no
// Cmd+Enter or Ctrl+Enter. Not verified: Safari on a real iPad.
export const TOGGLE_BLOCK_SHORTCUT = "Mod-Enter"

// Unit 30B (user request "moving forward/backward between folding
// levels"): Tab moves the block at the cursor into the toggle or the list
// item right above it, and Shift+Tab moves it out one level
// (`toggle/nest-commands.ts`). Milkdown binds Tab and Shift-Tab for a list
// item (SinkListItem and LiftListItem, priority 50), for a table (NextCell
// priority 100, PrevCell priority 50), and Tab for four spaces
// (`@milkdown/plugin-indent`, which Crepe loads). The new keys have
// priority 60. They run the list rules themselves for a list item, return
// false in a table and in a code block, and return false while the link
// picker is open, so the keys there act as before. CodeMirror takes Tab
// and Shift-Tab first in a code block (`indentWithTab`). The tag list takes
// Tab first (`tags/tag-plugin.ts`, `handleKeyDown`). Everywhere else the
// keys return true, so the browser keeps the focus in the editor.
export const NEST_BLOCK_SHORTCUT = "Tab"
export const UNNEST_BLOCK_SHORTCUT = "Shift-Tab"

// Unit 27D, W2: "Open today's note" (`main.ts`, a window listener). The
// letter names the daily note. A grep of `packages/editor/src` and of the
// installed Milkdown, ProseMirror, CodeMirror, and y-prosemirror packages
// found no binding for it in any spelling ("Mod-Shift-d", "Shift-Mod-d",
// "Mod-D", "Ctrl-Shift-d", and the rest). CodeMirror binds `Mod-d` (select
// the next match), with no Shift, and the exact match of `matchesShortcut`
// keeps the two apart. The menu roles of Electron 44 (Edit, View, Window,
// File) use no Shift+Cmd+D or Ctrl+Shift+D. Chrome uses the key to bookmark
// all tabs, which does not apply in the desktop app or the iPad web app.
export const OPEN_TODAY_NOTE_SHORTCUT = "Mod-Shift-d"

// Unit 38C, the split view (`split/`, a window listener in `main.ts`): the key
// goes to the next layout, Single, 1x2, 2x1, 2x2, then Single again. WHY
// `Mod-Shift-s`: the letter names the split. A grep of `packages/editor/src`
// and of the installed Milkdown, ProseMirror, CodeMirror, and y-prosemirror
// packages found no binding for it in any spelling ("Mod-Shift-s",
// "Shift-Mod-s", "Ctrl-Shift-s", and the rest). The menu roles of Electron 44
// and the app menu (`packages/desktop/src/main/app-menu.ts`, which sets only
// the Settings accelerator) use no Shift+Cmd+S or Ctrl+Shift+S. The exact match
// of `matchesShortcut` keeps `Mod-s` (Export) apart.
export const CYCLE_SPLIT_LAYOUT_SHORTCUT = "Mod-Shift-s"
