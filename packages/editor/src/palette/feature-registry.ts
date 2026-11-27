// Unit 27A: the audit of every feature that the user reaches in the page,
// and the palette entry that reaches it. The user asked that `Mod-p`
// reach every feature. `tests/palette-coverage.test.ts` fails when an entry
// names a command that does not exist.
//
// Each entry names one of these:
// - `command`: an id of `command-catalog.ts`, a family of it (for example
//   "files:insert", one row for each file), or a toolbar command
//   ("toolbar:<id>" for a button, "toolbar:<id>:<value>" for a list option).
//   A control inside a dialog or a table names the command that opens that
//   dialog or that table, for example Log in names "Settings: File
//   storage".
// - `documents`: the document rows of the palette, which open a document.
// - `exempt`: no palette entry, with the reason.
//
// To add a feature, add its entry here, and its command to
// `command-catalog.ts` or to the toolbar.

export type FeatureReach = { readonly command: string } | { readonly documents: true } | { readonly exempt: string }

export interface FeatureEntry {
  // Where the user finds the feature in the page, and what it does.
  readonly feature: string
  readonly reach: FeatureReach
}

export const FEATURES: readonly FeatureEntry[] = [
  // The sidebar.
  { feature: "Sidebar header: New document", reach: { command: "app:new-document" } },
  { feature: "Sidebar header: collapse or expand the document list", reach: { command: "app:toggle-sidebar" } },
  { feature: "Sidebar header: Trash", reach: { command: "app:open-trash" } },
  { feature: "Sidebar header: Settings (the gear)", reach: { command: "app:open-settings" } },
  { feature: "Sidebar: the Files row", reach: { command: "app:open-files" } },
  { feature: "Sidebar: a document row opens the document", reach: { documents: true } },
  { feature: "Row menu (right click, the ... button, or a long press): Pin and Unpin", reach: { command: "app:toggle-pin" } },
  { feature: "Row menu: Rename", reach: { command: "app:rename-document" } },
  { feature: "Row menu: Delete, with Undo", reach: { command: "app:delete-document" } },
  // Unit 38F: the icon of a row, the split item, the icon rail, the version
  // text, and the format guide.
  { feature: "Row menu: Choose icon", reach: { command: "app:choose-icon" } },
  { feature: "Row menu: Remove icon", reach: { command: "app:remove-icon" } },
  { feature: "Row menu: Open in split view", reach: { command: "app:open-in-split" } },
  { feature: "Sidebar: the icon rail of the closed sidebar opens a document", reach: { documents: true } },
  { feature: "Status row: the version text next to the connection word", reach: { command: "app:about" } },
  { feature: "Format guide: the document with every Markdown form and its result", reach: { command: "app:open-format-guide" } },
  { feature: "Sidebar: the outline jumps to a heading", reach: { command: "outline:go" } },
  { feature: "Sidebar: collapse or expand the outline", reach: { command: "app:toggle-outline" } },
  {
    feature: "Sidebar: the resize strip",
    reach: { exempt: "A width, not an action. Tab reaches the strip, and ArrowLeft and ArrowRight change the width." },
  },
  // The title above the document.
  { feature: "Title field: rename the open document", reach: { command: "app:rename-document" } },
  // The toolbar. Each button and each list option is a palette command
  // (`commandsFromToolbarItems`). These entries name the ones that are not
  // a formatting command.
  { feature: "Toolbar: Undo", reach: { command: "toolbar:undo" } },
  { feature: "Toolbar: Redo", reach: { command: "toolbar:redo" } },
  { feature: "Toolbar: Paragraph style", reach: { command: "toolbar:heading:1" } },
  { feature: "Toolbar: Link", reach: { command: "toolbar:link" } },
  // Unit 30D: colored text and colored background.
  { feature: "Toolbar: Text and background color (the colour menu)", reach: { command: "toolbar:color" } },
  { feature: "Colour menu: a text colour, or Default", reach: { command: "color:text" } },
  { feature: "Colour menu: a background colour, or Default", reach: { command: "color:background" } },
  { feature: "Editor: Cmd+Shift+H (Ctrl+Shift+H) applies the last colour again", reach: { command: "color:apply-last" } },
  // Unit 37B: point text sizes.
  { feature: "Toolbar: Text size (the size box)", reach: { command: "toolbar:size" } },
  { feature: "Size box: a size from 8 to 72 pt, or Default", reach: { command: "size:set" } },
  { feature: "Editor: Cmd+Shift+. (Ctrl+Shift+.) makes the text one size larger", reach: { command: "size:larger" } },
  { feature: "Editor: Cmd+Shift+, (Ctrl+Shift+,) makes the text one size smaller", reach: { command: "size:smaller" } },
  // Unit 37C: math. The slash item "Math" and the typed forms $x$ and $$ are
  // Crepe's own. The palette reaches the same two results.
  { feature: "Math in a line: type $x^2$, or Insert inline math in the palette", reach: { command: "math:inline" } },
  { feature: "Math block: the slash item Math, or Insert a math block in the palette", reach: { command: "math:block" } },
  { feature: "Math repair: Repair escaped math in the palette counts the escaped math of all documents, then repairs it", reach: { command: "app:repair-math" } },
  { feature: "Toolbar: Image", reach: { command: "toolbar:image" } },
  { feature: "Toolbar: Table", reach: { command: "toolbar:table" } },
  // Unit 38A (Q-A 31.2): the theme list and the theme button are not on the
  // bar. The palette keeps both.
  { feature: "Palette: the document theme list", reach: { command: "toolbar:theme:nord" } },
  { feature: "Palette: Choose theme (the theme picker)", reach: { command: "toolbar:theme-picker" } },
  { feature: "Toolbar: line numbers", reach: { command: "toolbar:line-numbers" } },
  { feature: "Toolbar: Export Markdown", reach: { command: "panel:export" } },
  { feature: "Toolbar: Import Markdown", reach: { command: "panel:import" } },
  // Keys and panels of the document.
  { feature: "Find and replace panel", reach: { command: "panel:find-replace" } },
  { feature: "Paste as plain text", reach: { command: "editor:paste-plain-text" } },
  { feature: "Focus mode, and its Exit button", reach: { command: "app:toggle-focus-mode" } },
  { feature: "Left margin: Normal", reach: { command: "app:left-margin-normal" } },
  { feature: "Left margin: Minimal", reach: { command: "app:left-margin-minimal" } },
  {
    feature: "Block handle: add a block below, and drag a block",
    reach: { exempt: "A pointer action on the block under the pointer. The toolbar commands add each kind of block at the cursor." },
  },
  {
    feature: "Code block: the Copy button",
    reach: { exempt: "Acts on the code block under the pointer. Select the code and copy it, or export the document." },
  },
  {
    feature: "Undo toast: Undo after a delete or a Remove",
    reach: { exempt: "The toast shows for 7 seconds. Tab reaches its button, and the delete command shows the same toast." },
  },
  // The status row and the hub.
  { feature: "Status row: the connection status opens Hub connection", reach: { command: "app:settings-hub" } },
  { feature: "Hub connection: Connect, and Retry now", reach: { command: "session:connect" } },
  { feature: "Hub connection: Disconnect", reach: { command: "session:disconnect" } },
  { feature: "Hub connection: the hub address, the found hubs, Act as hub, and the iPad web app state", reach: { command: "app:settings-hub" } },
  // Settings.
  { feature: "Settings: Theme section", reach: { command: "app:settings-theme" } },
  { feature: "Settings: Offline copy section", reach: { command: "app:settings-offline" } },
  // Unit 38A (Q-A 31.4): the order and the hidden buttons of the toolbar, and
  // the floating toolbar with its own list.
  { feature: "Settings: Toolbar (the order, Show, Reset, and the floating toolbar)", reach: { command: "app:settings-toolbar" } },
  { feature: "Settings: Page setup section (page width, side margins, font size, line spacing, paragraph spacing, letter spacing)", reach: { command: "app:settings-page-setup" } },
  { feature: "Settings: Page setup, Reset all", reach: { command: "app:reset-page-setup" } },
  { feature: "Settings: Page setup, Indent guides On or Off", reach: { command: "app:toggle-indent-guides" } },
  { feature: "Settings: Page setup, Guide step and Guides in nested lists", reach: { command: "app:settings-page-setup" } },
  { feature: "Settings: File storage (Log in, Log out, Clear cache)", reach: { command: "app:settings-file-storage" } },
  { feature: "Settings: Visual issues (the reports, the open count, Mark resolved)", reach: { command: "app:settings-visual-issues" } },
  { feature: "Settings: Keyboard shortcuts section", reach: { command: "app:settings-shortcuts" } },
  { feature: "Settings: About section", reach: { command: "app:about" } },
  { feature: "Desktop app menu: Settings…", reach: { command: "app:open-settings" } },
  // Trash.
  { feature: "Trash dialog: Restore", reach: { command: "app:open-trash" } },
  // Version history (Unit 27B).
  { feature: "History dialog: the versions of the open document, the preview, and Restore", reach: { command: "app:version-history" } },
  // Links between documents (Unit 27C).
  { feature: "Editor: type [[ for the document picker, which inserts a link to a document", reach: { command: "links:insert" } },
  { feature: "Editor: Cmd+click (Ctrl+click) on a link to a document, or its Open button, opens that document", reach: { command: "links:open-at-cursor" } },
  { feature: "Linked from panel below the document: a row opens the linking document at the link", reach: { command: "app:show-linked" } },
  // Daily note, templates, and custom groups (Unit 27D).
  { feature: "Open today's note, with its key", reach: { command: "app:open-today" } },
  { feature: "New from template: the list of the templates", reach: { command: "app:new-from-template" } },
  { feature: "New from template: one row for each template", reach: { command: "templates:new" } },
  { feature: "Row menu: Mark and Unmark as template", reach: { command: "app:toggle-template" } },
  { feature: "Sidebar: the New group button", reach: { command: "app:new-group" } },
  { feature: "Row menu: Move to group, and a drag of a row onto a group", reach: { command: "app:move-to-group" } },
  { feature: "Move the open document into one group", reach: { command: "groups:move" } },
  { feature: "Sidebar: a drag of a row onto Ungrouped", reach: { command: "app:move-out-of-group" } },
  { feature: "Group header: Rename", reach: { command: "groups:rename" } },
  { feature: "Group header: Delete", reach: { command: "groups:delete" } },
  { feature: "Group header: move the group up", reach: { command: "groups:up" } },
  { feature: "Group header: move the group down", reach: { command: "groups:down" } },
  { feature: "Group header: collapse a group", reach: { command: "app:collapse-groups" } },
  { feature: "Group header: expand a group", reach: { command: "app:expand-groups" } },
  // Tags (Unit 28A, O3).
  { feature: "Palette: type # for the list of the tags, with the number of documents of each", reach: { command: "app:show-tags" } },
  { feature: "Editor: type # and a letter for the list of the known tags", reach: { command: "app:show-tags" } },
  { feature: "Editor: Cmd+click (Ctrl+click) on a tag chip, or its Show button, lists the documents with the tag", reach: { command: "app:show-tag-documents" } },
  // View modes (Unit 28B).
  { feature: "Toolbar: the view switch, Editor", reach: { command: "app:view-editor" } },
  { feature: "Toolbar: the view switch, Source", reach: { command: "app:view-source" } },
  { feature: "Toolbar: the view switch, Side by side", reach: { command: "app:view-side-by-side" } },
  { feature: "Toolbar: the view switch, Web (the document as a web page)", reach: { command: "app:view-web" } },
  { feature: "The key for the next view mode", reach: { command: "app:view-next" } },
  // Split view (Unit 38C).
  { feature: "Toolbar: the split view button, Single pane", reach: { command: "app:split-single" } },
  { feature: "Toolbar: the split view button, two panes side by side (1x2)", reach: { command: "app:split-1x2" } },
  { feature: "Toolbar: the split view button, two panes top and bottom (2x1)", reach: { command: "app:split-2x1" } },
  { feature: "Toolbar: the split view button, four panes (2x2)", reach: { command: "app:split-2x2" } },
  { feature: "The key for the next split layout", reach: { command: "app:split-next" } },
  { feature: "Split view: move the focus to the next pane", reach: { command: "app:pane-next" } },
  { feature: "Markdown source: the Copy button", reach: { command: "source:copy" } },
  // Folds and the toggle block (Unit 28C).
  { feature: "Editor: the fold arrow of a heading or of a list item with sub-items, and its key", reach: { command: "fold:toggle-at-cursor" } },
  { feature: "Editor: the arrow of a toggle block opens and closes it", reach: { command: "fold:toggle-at-cursor" } },
  { feature: "Fold every heading of the document", reach: { command: "fold:fold-all" } },
  { feature: "Unfold every block of the document", reach: { command: "fold:unfold-all" } },
  { feature: "Slash menu and block handle: Toggle, and the typed >> rule", reach: { command: "toggle:insert" } },
  // Unit 36A: the column layout. The side drag with the block handle has no
  // command, so only the three insert commands are listed.
  { feature: "Slash menu: 2 columns", reach: { command: "columns:insert-2" } },
  { feature: "Slash menu: 3 columns", reach: { command: "columns:insert-3" } },
  { feature: "Slash menu: 4 columns", reach: { command: "columns:insert-4" } },
  // Cmd+Enter and the nesting keys (Unit 30B).
  { feature: "Editor: Cmd+Enter (Ctrl+Enter) opens or closes a toggle, folds a heading or a list item, or ticks a task", reach: { command: "toggle:act-at-cursor" } },
  { feature: "Editor: Tab moves a block into the toggle or the list item above it", reach: { command: "nest:indent" } },
  { feature: "Editor: Shift+Tab, and Backspace on an empty nested line, move a block out one level", reach: { command: "nest:outdent" } },
  // Open a Markdown file, Export as PDF, and Spelling (Unit 28D).
  {
    feature: "Desktop app: a Markdown file opened from Finder or the file manager becomes a document",
    reach: { command: "panel:import" },
  },
  { feature: "Export as PDF: a PDF file in the desktop app, the print sheet in a browser and on the iPad", reach: { command: "app:export-pdf" } },
  { feature: "Desktop app menu: File, Export as PDF…", reach: { command: "app:export-pdf" } },
  // Unit 37A: the Web view bar button and the palette command.
  { feature: "Web view: the Export HTML button, a page file in the desktop app, a download in a browser", reach: { command: "app:export-html" } },
  { feature: "Desktop app: the red lines of the spellchecker, and Spelling On or Off in Settings", reach: { command: "app:toggle-spellcheck" } },
  { feature: "Settings: Spelling section, with the language of the dictionary on Linux", reach: { command: "app:settings-spelling" } },
  // Images and links to files (Unit 35A).
  { feature: "Images: Show images on or off for this machine, in the View menu of the desktop app and in the palette", reach: { command: "app:toggle-images" } },
  { feature: "Images: drop an image file to add it to the images folder, drag the corner to resize, Hide image on one image", reach: { command: "app:toggle-images" } },
  // Files.
  { feature: "Files table: Upload files", reach: { command: "app:upload-files" } },
  { feature: "Files table: Back to the document", reach: { documents: true } },
  { feature: "Files row: Insert", reach: { command: "files:insert" } },
  { feature: "Files row: Download", reach: { command: "files:download" } },
  { feature: "Files row: Remove, with Undo", reach: { command: "files:remove" } },
  { feature: "Files row: Copy link, Open in browser, and Cancel", reach: { command: "app:open-files" } },
]
