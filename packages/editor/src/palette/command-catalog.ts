import {
  APPLY_LAST_COLOR_SHORTCUT,
  CYCLE_SPLIT_LAYOUT_SHORTCUT,
  CYCLE_VIEW_MODE_SHORTCUT,
  EXPORT_MARKDOWN_SHORTCUT,
  FOLD_TOGGLE_SHORTCUT,
  IMPORT_MARKDOWN_SHORTCUT,
  NEST_BLOCK_SHORTCUT,
  OPEN_FIND_REPLACE_SHORTCUT,
  OPEN_TODAY_NOTE_SHORTCUT,
  OPEN_SETTINGS_SHORTCUT,
  PASTE_PLAIN_TEXT_SHORTCUT,
  SIZE_LARGER_SHORTCUT,
  SIZE_SMALLER_SHORTCUT,
  TOGGLE_BLOCK_SHORTCUT,
  TOGGLE_FOCUS_MODE_SHORTCUT,
  UNNEST_BLOCK_SHORTCUT,
} from "../editor/shortcuts"
import type { PaletteItem } from "./palette-commands"

// Unit 27A: the one list of every palette command that is not a toolbar
// command. The toolbar commands come from `toolbar/toolbar-items.ts`
// (`commandsFromToolbarItems`). Each id has its label and its key here,
// so the label and the key live in one place, and
// `tests/palette-coverage.test.ts` checks the list without a browser:
// - every feature of `feature-registry.ts` names a command of this list
//   or of the toolbar,
// - every `*_SHORTCUT` constant of `editor/shortcuts.ts` belongs to a
//   command.
// `main.ts` and `workspace/document-session.ts` must give a handler for
// each id of their part. A missing handler fails `pnpm typecheck`.
//
// Only type imports of the palette, so the test runs under plain Node.

export interface CommandSpec {
  readonly label: string
  // The raw "Mod-b" form. The palette shows it on the row.
  readonly shortcut?: string
}

// The commands of `main.ts`, which work with any document open.
export const APP_COMMANDS = {
  "app:new-document": { label: "New document" },
  "app:open-files": { label: "Open the Files table" },
  "app:upload-files": { label: "Upload files to File storage" },
  "app:open-trash": { label: "Open the Trash" },
  "app:version-history": { label: "Show version history" },
  "app:toggle-sidebar": { label: "Collapse or expand the sidebar" },
  "app:toggle-outline": { label: "Collapse or expand the outline" },
  "app:toggle-focus-mode": { label: "Enter or leave focus mode", shortcut: TOGGLE_FOCUS_MODE_SHORTCUT },
  "app:left-margin-normal": { label: "Left margin: Normal" },
  "app:left-margin-minimal": { label: "Left margin: Minimal" },
  "app:toggle-pin": { label: "Pin or unpin this document" },
  "app:rename-document": { label: "Rename this document" },
  "app:delete-document": { label: "Delete this document" },
  // Unit 27C, W3: the focus goes to the first row of the "Linked from"
  // panel below the document.
  "app:show-linked": { label: "Show linked documents" },
  // Unit 27D, W2: the daily note, the templates, and the custom groups.
  "app:open-today": { label: "Open today's note", shortcut: OPEN_TODAY_NOTE_SHORTCUT },
  "app:new-from-template": { label: "New from template" },
  // The label of now is "Mark as template" or "Unmark as template".
  "app:toggle-template": { label: "Mark or unmark as template" },
  "app:new-group": { label: "New group" },
  // Opens the picker of the places for the open document.
  "app:move-to-group": { label: "Move to group..." },
  "app:move-out-of-group": { label: "Move out of group" },
  "app:collapse-groups": { label: "Collapse all groups" },
  "app:expand-groups": { label: "Expand all groups" },
  // Unit 28A, O3: the tags. "Show tags" opens the palette with "#" typed,
  // which lists the tags. "Show documents with a tag" lists the documents
  // with the tag at the cursor, or the tags when the cursor is on no tag.
  "app:show-tags": { label: "Show tags" },
  "app:show-tag-documents": { label: "Show documents with a tag" },
  // Unit 28B: the three view modes, and the key that moves to the next one.
  // The command of the mode that shows now stays out of the list.
  "app:view-editor": { label: "View: Editor" },
  "app:view-source": { label: "View: Source" },
  "app:view-side-by-side": { label: "View: Side by side" },
  // Unit 37A: the fourth mode shows the post as a web page (read only).
  "app:view-web": { label: "View: Web" },
  "app:view-next": { label: "View: Next mode", shortcut: CYCLE_VIEW_MODE_SHORTCUT },
  // Unit 38C: the split view. Each pane holds its own document and its own
  // view mode. The command of the layout that shows now stays out of the
  // list. "Next pane" moves the focus in a split layout only.
  "app:split-single": { label: "View: Single pane" },
  "app:split-1x2": { label: "View: Two panes side by side (1x2)" },
  "app:split-2x1": { label: "View: Two panes top and bottom (2x1)" },
  "app:split-2x2": { label: "View: Four panes (2x2)" },
  "app:split-next": { label: "View: Next split layout", shortcut: CYCLE_SPLIT_LAYOUT_SHORTCUT },
  "app:pane-next": { label: "View: Go to the next pane" },
  // Unit 28C: the Page setup of this machine (and its indent guides) back to
  // the defaults, the same as "Reset all" in Settings.
  "app:reset-page-setup": { label: "Reset page setup" },
  // The label of now is "Show indent guides" or "Hide indent guides".
  "app:toggle-indent-guides": { label: "Show or hide indent guides" },
  // Unit 28D, D4: the desktop app saves a PDF file. A browser and the iPad
  // web app open the print sheet. No key: Cmd+P (Ctrl+P) opens the palette.
  "app:export-pdf": { label: "Export as PDF" },
  // Unit 37A: the desktop app saves <name>.html with a <name> files folder.
  // A browser and the iPad web app download one self-contained page.
  "app:export-html": { label: "Export HTML" },
  // Unit 28D, D2: the desktop app only. The label of now is "Turn spellcheck
  // off" or "Turn spellcheck on".
  "app:toggle-spellcheck": { label: "Turn spellcheck on or off" },
  // Unit 35A (Q-A 16.4): all images of this machine show or hide. The label
  // of now is "Show images: On" or "Show images: Off".
  "app:toggle-images": { label: "Show images on or off" },
  // Unit 38E (Q-A 34.2): counts the escaped math of all documents, then repairs it.
  "app:repair-math": { label: "Repair escaped math" },
  // Unit 38F (Q-A 34.3): the icon of a document. "Choose" opens the small
  // picker. "Remove" shows only while the document has an icon of its own.
  "app:choose-icon": { label: "Choose an icon for this document" },
  "app:remove-icon": { label: "Remove the icon of this document" },
  // Unit 38F (Q-A 34.4 c): the open document opens again in the next pane.
  "app:open-in-split": { label: "Open this document in split view" },
  // Unit 38F (Q-A 34.5): makes the document "x-editor format guide" from the
  // file `docs/x-editor-format-guide.md`, or opens the one that exists.
  "app:open-format-guide": { label: "Open the format guide" },
} as const satisfies Record<string, CommandSpec>

export type AppCommandId = keyof typeof APP_COMMANDS

// The commands that open Settings, each at one section (`section`, the id
// of the section), or at the first section (no `section`).
// `settings/settings-commands.ts` builds them.
export const SETTINGS_COMMANDS = {
  "app:open-settings": { label: "Open settings", shortcut: OPEN_SETTINGS_SHORTCUT },
  "app:settings-hub": { label: "Settings: Hub connection", section: "hub" },
  "app:settings-theme": { label: "Settings: Theme and left margin", section: "theme" },
  // Unit 28C: the name that the user asked for, in the order of the
  // sections in Settings.
  "app:settings-page-setup": { label: "Open page setup", section: "page-setup" },
  // Unit 38A (Q-A 31.4): the order of the toolbar buttons and the floating
  // toolbar.
  "app:settings-toolbar": { label: "Settings: Toolbar", section: "toolbar" },
  "app:settings-offline": { label: "Settings: Offline copy", section: "offline" },
  "app:settings-file-storage": { label: "Settings: File storage", section: "file-storage" },
  // Unit 28D, D2: the desktop app only. A page with no such section leaves
  // the command out (`settings/settings-commands.ts`).
  "app:settings-spelling": { label: "Settings: Spelling", section: "spelling" },
  // Unit 34E: the list of the visual issue reports that the hub holds.
  "app:settings-visual-issues": { label: "Settings: Visual issues", section: "visual-issues" },
  "app:settings-shortcuts": { label: "Settings: Keyboard shortcuts", section: "shortcuts" },
  "app:about": { label: "About x-editor", section: "about" },
} as const satisfies Record<string, CommandSpec & { section?: string }>

export type SettingsCommandId = keyof typeof SETTINGS_COMMANDS

// The commands of one document session, beside the toolbar commands.
export const SESSION_COMMANDS = {
  "panel:find-replace": { label: "Find and replace", shortcut: OPEN_FIND_REPLACE_SHORTCUT },
  "panel:export": { label: "Export Markdown", shortcut: EXPORT_MARKDOWN_SHORTCUT },
  "panel:import": { label: "Import Markdown", shortcut: IMPORT_MARKDOWN_SHORTCUT },
  "editor:paste-plain-text": { label: "Paste as plain text", shortcut: PASTE_PLAIN_TEXT_SHORTCUT },
  "session:connect": { label: "Connect to the hub" },
  "session:disconnect": { label: "Disconnect from the hub" },
  // Unit 27C, W3: types "[[" at the cursor, which opens the document picker.
  "links:insert": { label: "Insert link to a document" },
  // Unit 27C: opens the document of the link at the cursor, the same as a
  // Cmd+click (Ctrl+click) on the link (Unit 28A).
  "links:open-at-cursor": { label: "Open the linked document at the cursor" },
  // Unit 28B: the same as the Copy button of the Markdown source, in every
  // view mode. A document link becomes its title only.
  "source:copy": { label: "Copy the document as Markdown" },
  // Unit 28C: the folds of this machine and the toggle block. "Fold or
  // unfold" acts on the innermost block at the cursor that can fold: a
  // toggle, a list item with sub-items, or the heading of the section.
  "fold:toggle-at-cursor": { label: "Fold or unfold the block at the cursor", shortcut: FOLD_TOGGLE_SHORTCUT },
  "fold:fold-all": { label: "Fold all headings" },
  "fold:unfold-all": { label: "Unfold all" },
  "toggle:insert": { label: "Insert toggle block" },
  // Unit 36A (Q-A 24.3): the same as the slash items "2 columns", "3 columns",
  // and "4 columns".
  "columns:insert-2": { label: "Insert 2 columns" },
  "columns:insert-3": { label: "Insert 3 columns" },
  "columns:insert-4": { label: "Insert 4 columns" },
  // Unit 30B: the same as Cmd+Enter (Ctrl+Enter), Tab, and Shift+Tab in
  // the editor.
  "toggle:act-at-cursor": { label: "Open or close the toggle, fold or unfold, or tick the task at the cursor", shortcut: TOGGLE_BLOCK_SHORTCUT },
  "nest:indent": { label: "Move the block into the toggle or the list item above", shortcut: NEST_BLOCK_SHORTCUT },
  "nest:outdent": { label: "Move the block out one level", shortcut: UNNEST_BLOCK_SHORTCUT },
  // Unit 30D: the last text or background colour of the colour menu again.
  "color:apply-last": { label: "Apply the last color again", shortcut: APPLY_LAST_COLOR_SHORTCUT },
  // Unit 37B: one step up or down the size list, the same as the two keys.
  "size:larger": { label: "Make the text one size larger", shortcut: SIZE_LARGER_SHORTCUT },
  "size:smaller": { label: "Make the text one size smaller", shortcut: SIZE_SMALLER_SHORTCUT },
  // Unit 37C: the same as typing $x$ and the slash item "Math". Crepe makes
  // both of them, and these two reach them from the palette.
  "math:inline": { label: "Insert inline math" },
  "math:block": { label: "Insert a math block" },
} as const satisfies Record<string, CommandSpec>

export type SessionCommandId = keyof typeof SESSION_COMMANDS

// The commands with one row for each heading or each file. The row label is
// "<label>: <name>", and the id is "<family>:<key>".
export const COMMAND_FAMILIES = {
  "outline:go": { label: "Go to heading" },
  "files:insert": { label: "Insert file" },
  "files:download": { label: "Download file" },
  "files:remove": { label: "Remove file" },
  // Unit 27D, W2: one row for each custom group. "Move to group" moves the
  // open document. "Rename group" asks for the new name in a second step.
  "groups:move": { label: "Move to group" },
  "groups:rename": { label: "Rename group" },
  "groups:delete": { label: "Delete group" },
  "groups:up": { label: "Move group up" },
  "groups:down": { label: "Move group down" },
  // One row for each template, the same as the list of "New from template".
  "templates:new": { label: "New from template" },
  // Unit 30D: one row for each colour of the colour menu, and Default,
  // which removes the colour of that kind.
  "color:text": { label: "Text color" },
  "color:background": { label: "Background color" },
  // Unit 37B: one row for each size of the size menu, and Default, which
  // removes the size.
  "size:set": { label: "Text size" },
} as const satisfies Record<string, CommandSpec>

export type CommandFamilyId = keyof typeof COMMAND_FAMILIES

// The two keys that open the palette itself. They need no palette row.
export const PALETTE_OWN_SHORTCUT_NAMES = ["OPEN_COMMAND_PALETTE_SHORTCUT", "QUICK_OPEN_SHORTCUT"] as const

// A handler, a handler with a label for the state of now (for example
// "Unpin this document"), or null when the command does not apply now (for
// example Delete with no document open). A null command stays out of the
// list.
export interface CommandWithLabel {
  run: () => void
  label?: string
}
export type CommandHandler = (() => void) | CommandWithLabel | null

// The palette rows of `specs`, in the order of `specs`.
export function buildCommands<Id extends string>(specs: Readonly<Record<Id, CommandSpec>>, handlers: Readonly<Record<Id, CommandHandler>>): PaletteItem[] {
  const items: PaletteItem[] = []
  for (const id of Object.keys(specs) as Id[]) {
    const handler: CommandHandler = handlers[id]
    if (handler === null) continue
    const spec = specs[id]
    const run = typeof handler === "function" ? handler : handler.run
    const label = typeof handler === "function" ? spec.label : (handler.label ?? spec.label)
    items.push({ id, label, ...(spec.shortcut ? { shortcut: spec.shortcut } : {}), run })
  }
  return items
}

// One row of a command family.
export function familyCommand(family: CommandFamilyId, key: string, name: string, run: () => void): PaletteItem {
  return { id: `${family}:${key}`, label: `${COMMAND_FAMILIES[family].label}: ${name}`, run }
}
