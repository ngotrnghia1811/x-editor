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
// or unfold the block at the cursor". WHY not `Mod-Enter`, the key of Notion
// for a toggle: Milkdown binds it in a table (ExitTable of
// `@milkdown/preset-gfm`), the code block binds it (`exitCode` in
// `@milkdown/components`), ProseMirror binds it (`exitCode` of
// `prosemirror-commands`), and CodeMirror binds it (`insertBlankLine`). A
// grep of `packages/editor/src` and of the installed Milkdown, ProseMirror,
// y-prosemirror, and CodeMirror packages found no binding of this key in
// any spelling ("Mod-Alt-Enter", "Alt-Mod-Enter", "Ctrl-Alt-Enter", and the
// rest). The menu roles of Electron 44 (Edit, View, Window, File) use no
// Cmd+Option+Enter or Ctrl+Alt+Enter, and neither does the Chrome shortcut
// list. Option does not change `event.key` for Enter on macOS, so the key
// works in the keymap there. Not verified: Safari on a real iPad.
export const FOLD_TOGGLE_SHORTCUT = "Mod-Alt-Enter"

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
