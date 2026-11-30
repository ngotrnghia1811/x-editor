# Changelog

## Unreleased

Units 33A, 34A, 34B, 34E, 34C-1, 34C-2, 34F, 35A, 35B, 34D, 35C, 34G, 34H, 35D, 35E, 36B, 37A, 37D, 38C, 38F, and 38H, from the choices of the user on 2026-10-16, 2026-11-22, 2026-11-23, 2026-11-24, 2026-11-25, and 2026-11-26.
Unit 34E also follows Q-A 9.9 and 10.4 to 10.7. Unit 34C-1 follows Q-A 4.3, 6.3, 9.2, 9.4, 9.5, and 11.5. Unit 34C-2 follows Q-A 9.3, 9.4, 9.6, 12.5, and 12.6. Unit 35A follows Q-A 4.1, 11.7, 14.2, 14.4 to 14.6, 16.4, and 16.5. Unit 35B follows Q-A 4.1, 14.7, 17.2, and 17.5. Unit 34D follows Q-A 4.7, 9.7, 18.2, and 18.5. Unit 35C follows Q-A 18.6, 19.1, 19.5, and 19.6. Unit 34G follows Q-A 20.2. Unit 34H follows Q-A 21.1 and 22.3. Unit 35D follows Q-A 21.2 and 22.2. Unit 35E follows Q-A 28.4 and 29.2. Unit 36B follows Q-A 24.6. Unit 37A follows Q-A 24.2 and 25.3. Unit 37D follows Q-A 26.3, 26.4, 28.1, and 28.3. Unit 38C follows Q-A 31.1, 32.2, and 32.3. Unit 38F follows Q-A 33.4, 34.3, 34.4, 34.5, and 34.6. Unit 38H follows Q-A 34.5, 35.3, 36.2, and 36.3.
The version stays 1.2.2 until the user asks for a release.

### A link on a picture

- Fix (unit 38I, Q-A 37.2, user choice "Fix it (Unit 38I)"): a link on a picture stays after a reload and a restart, and syncs to every machine and the iPad. The Yjs binding drops a mark on a picture, so the link is now the attribute `href` of the picture. The Web view, **Export HTML**, and print show it too.
- The Markdown text does not change: `[![alt](fig.png "title")](url)`, or `[<img ...>](url)` for a resized or aligned picture. Old files in these forms load with the link.
- Change: a copy of a linked picture keeps its link on paste, also a relative or file address. A script address is dropped.
- Change: **Export Markdown** writes a picture with a link to a document as the picture only, like a text link to a document.
- Change: the format guide shows the form of a document link as inline code. It also has the new line `To link a picture:`. A guide that you did not edit gets the new text.
- Known limits: a picture in a link with text, a second picture, or a title loses the link after a reload. An older build shows no link on the picture.

### The format guide as `To <do X>:` lines, made by the app

- Change (unit 38H, user note "To change Text side: <span style=\"font-size: 8pt\">...</span> To change text color: ...", Q-A 35.3, user choice "One line per task", Q-A 36.2): `docs/x-editor-format-guide.md` is a list of lines `To <do X>: <raw markup>` under six headings (**Text**, **Lists and blocks**, **Columns**, **Pictures and links**, **Math**, **Document**). In **Source** you see the tags. In **Editor** you see the result. A form of many lines, for example a table, a toggle, columns, or a math block, has a short `To <do X>:` line and the live block under it. The columns and the theme have a short fence of the raw text, because **Editor** hides their markers. The list **Rules for agents** is at the end.
- New (user note "write it into the x-edit local storage so I can view it in x-edit", user choice "Also in the sync folder", Q-A 36.2, 36.3): the document **x-editor format guide** makes itself. When the connection to the hub is **synced** and the index has no guide, the app makes it in **Ungrouped**, with no command. The desktop app writes it as `x-editor format guide.md` at the top of the sync folder, and the other Macs and the iPad get it.
- Safety: an offline app seeds nothing, so two Macs make no second copy. The flag `seeded` is in the synced index (the Yjs map `guide`), so a guide that you delete does not come back. Two Macs that seed at the same moment write the same Yjs update, so the text is not doubled. A new bundled text replaces the text of the guide only when you did not edit it, with one Yjs diff after the hub saved a version. A guide that the older command made gets the flag only, and its text stays. An older build ignores the map.
- Change: the command **Open the format guide** opens the guide. After a delete, it makes a new document with a new id and the old id in `formerIds`, so the link of the guide to itself works.
- Test: no new dependency. New unit tests: `guide-seed-logic.test.ts` (21), `guide-state.test.ts` (19), and `format-guide.test.ts` is rewritten (33). `verify-groups-browser` has 9 guide rows (48 rows), and `verify-folder-desktop` has 4 new rows (55 rows). Both scripts have the flag `--guide-only`. A test run (`navigator.webdriver`) seeds nothing unless `localStorage["x-editor.guide-seed"]` is `on`, so the other scripts keep their row counts.
- Known limits: the guide has no task for a link around a picture, because the Yjs binding drops a mark on a node that is not text. A guide that you deleted before this unit has no flag, so the app seeds it once more, and the hub refuses the old room id. A guide that the older command made never gets a new text.

### The path on the status line, a stronger group tint, and a heading on a fold (unit 38J)

Unit 38J follows the note "+ Add full file path on the status bar / + Make the bg color inside the folder more opaque / + enable header at the top of a fold" (Q-A 37.5) and the choices "Left, after the word count" (Q-A 38.2), "About twice as strong" (Q-A 38.3), and "Heading inside summary" (Q-A 38.4).

- New: the status line shows the path of the open file after the word count, for example `705 words, ... 4 min read · /Users/me/Documents/x-editor/Work/Plan.md`. A long path keeps its start and its file name and loses the middle (`...`). The full path shows on hover. A click copies it (`Path copied`). In the desktop app a right click offers **Show in Finder** (**Show in folder** on Ubuntu). The desktop app shows the full path of the file, and an **Opened** row shows the real path of its file. The iPad web app and a browser tab show the path that the sync folder gives the document, for example `BLOGPOST/BlogPost-OComp.md`. Each pane of the split view has its own path. A rename and a move change it.
- New: two trusted IPC channels, `folder:document-path` and `opened:path`. They answer a path for an id that the page already knows, and nothing else.
- Change: the tint of a tagged row or group header is about twice as strong (`--x-color-row-<name>`, boost 2). Four themes use a lower boost, so that the text keeps a contrast of 4.5:1: Nord 1.1, Gruvbox dark 1.1, High contrast dark 1.7, and Master 1.7. The page tint of colored text and toggles does not change.
- New: the title of a toggle block can be a heading of level 1 to 6. The Markdown is `<summary><h2>Title</h2></summary>`. Use `Mod+Alt+1` to `Mod+Alt+6` (`Mod+Alt+0` for a plain title), the **¶** text style button, or the slash items **Toggle heading 1**, **Toggle heading 2**, and **Toggle heading 3**. The Outline lists the title. The Web view, Export HTML, and print show `<details><summary><h2>`. A plain title keeps its bytes, and a `<summary>` with other HTML loads as before. The format guide has the line `To write a toggle with a heading:`.
- Test: no new dependency. Editor tests: `status-path-logic` (17), `status-path-source` (12), and new tests in `toggle-markdown`, `toggle-commands`, `toggle-sync`, `outline-logic`, `web-render`, `caret-map`, `sidebar-tint-css`, and `format-guide`. Desktop tests: `folder-link-document-path` (6) and one test in `opened-service`. New rows: `verify-groups-browser` 18b and 20h, `verify-blocks-browser` 9a2 and 9a3, `verify-web-view-browser` (1), `verify-ipad-browser` (1), `verify-folder-desktop` (1), and `verify-opened-desktop` (1).
- Known limits: the iPad web app and a browser tab do not know the number that the desktop app adds after a name clash. A heading title has no marks. How GitHub and other apps draw `<summary><h2>` is not tested.

### Visual issues from the Web view

- Fix (unit 38G, Q-A 35.1): a visual issue sent from the **Web** view mode is saved. Before, the hub refused it with "The report field "viewMode" is not valid.", because its list of view modes had no "Web". A hub test now keeps the hub list equal to the view mode labels of the editor.

### Flaky check rows

- Test (unit 38D, user choice "Fix them", Q-A 33.3): five check rows that failed once now wait for the state that they need. They are **Colored text**, **Spelling first suggestion**, the step `reopenRoom`, the WebKit tap on **Background color: Green**, and the heading menu. Only scripts changed. `verify-desktop.mjs` has the new flags `--only=` and `--skip-build`. The cause of each row is in `docs/development.md`, "Flaky rows (unit 38D)".

### The ink copy of x-pdf shows by itself (unit 38K)

- New (unit 38K, user choices "Live link, both apps", "Separate ink copy", and "Keep all three", Q-A 19.5, 19.6, 41.4): when `blog-figures/fig (ink).png` exists next to `blog-figures/fig.png`, a document with `![fig](blog-figures/fig.png)` shows the copy in place of the original. It works on the desktop app, the iPad web app, a browser tab, the Web view, and Export HTML. The copy always wins, also when it is older than the original. The picture has no mark.
- New: the text of the document never changes. The file and the export keep the path of the original, so Typora and Obsidian read the original. A path that already names a copy shows as itself. A copy with no original shows too.
- New: the picture redraws by itself. A Mac shows a new copy in about 1 second. The iPad and a browser tab show it in 5 seconds at most. The version in the address uses both files, so a change of either file redraws the picture.
- New: the hub keeps the copy. A Mac adds the sibling `<name> (ink).png` of each `.png` path to the paths that it watches, also for a closed document. The hidden temp file `.x-pdf-<12>.tmp` of x-pdf is never watched, sent, or shown. The name rule follows x-pdf: the original ends in `.png` in any case, and the copy name has a lower case `.png`.
- Change: the cap of picture paths for all files together is 800 (400 before), because a `.png` of a document in a group asks 4 paths. The same number of pictures fits as before.
- Change: Copy image, **Show in Finder**, and **Crop image…** act on the picture that shows, so on the copy.
- Test: no new dependency. New unit tests: editor 65, hub 29, desktop 44 (the sibling rule has one test table in each package). `verify-drop-desktop` has 11 new rows (59 rows), `verify-images-browser` 5 (39 rows), and `verify-ipad-browser` 1 (22 rows). A rename onto the copy name changes the version, which a unit test and a row prove.
- Fix (test only): the 35C rows used `fig (ink).png` as a plain file name. They now use `fig (v2).png`, because a file with the `(ink)` name now shows in place of `fig.png`.
- Known limits: a copy that you delete on a Mac comes back from the hub (the limit of unit 35C, no hub delete route), so the original shows again only on a Mac with no hub connection. Typora, Obsidian, and GitHub show the original. A `.png` that has a copy shows the original for a moment, until the page learns that the copy exists.

### Repair escaped math (unit 38E)

- New (unit 38E, user choice "Repair command", Q-A 34.2, user note "The latex is not rendering in rich md view and html view (they should)", Q-A 33.5): the palette (`Mod+P`) has **Repair escaped math**. An older build saved a formula as escaped text, for example `\$X\$`, and such a document shows the dollar signs and the LaTeX text. The command counts those runs in all documents, open and closed. A dialog says `Found N math runs in M documents.` and lists the documents. A click on **Repair** writes them as real math. **Cancel** changes nothing. A count of zero says `No escaped math found.`
- New: each `$ ... $` run becomes a formula in the line, with only the backslashes of the older build removed. A `$$ ... $$` alone on its line becomes a math block. Every other line stays as it is. A dollar amount such as `costs $5 and $10`, a code span, a code block, and a link text stay as they are.
- New: the repair is one Yjs change for each document. The other Macs and the iPad get it, and the sync folder file holds `$X$` and `$$` lines. The hub saves the old text as a version first. A document with no hub answer, and a deleted document, stay as they are.
- Limit: a `\$x\$` that you wrote on purpose becomes a formula too. A pair across two pieces of text (a `$`, an italic word, a `$`) is not repaired.

### File icons, an icon rail, fold icons, the version text, and the format guide

- New (unit 38F, user choice "Page icon plus your own", Q-A 34.3): every file in the sidebar shows a page icon in the color of its tag. The row menu has **Choose icon** and **Remove icon**. **Choose icon** opens a small picker with 48 common emoji and a field for any other emoji. The emoji syncs to every Mac and the iPad. It is stored in the synced index, never in the `.md` file. Palette commands: **Choose an icon for this document** and **Remove the icon of this document**.
- New (user choice "Keep all four", Q-A 34.4 d): a closed sidebar is a rail of 44 px with one icon for each file, in the order of the list. A hover shows the title. A click opens the file in the active pane. The open file has a mark, and the rail scrolls. It never prints.
- Change (Q-A 34.4 b, user note "remove the fold indicator `>` of folder so there is no empty indent, change the icon from folder to unfolded folder"): a section header has no fold arrow. A folded group shows a closed folder, and an open group shows an open folder. A click on the icon or the name folds. **Templates** shows the folder too. The indent of the rows is 1.25rem, so no space is left empty.
- New (Q-A 34.4 c): the row menu item **Open in split view**. From the Single layout it switches to 1x2 and opens the file in the right pane. In a split layout it opens the file in the next pane after the active one. Palette command: **Open this document in split view**.
- New (Q-A 34.4 a): the status row shows the version of the running build, for example `v1.2.2`, in small grey text right of the **Synced** word. The iPad web app shows the version of the build that it runs, so you see when it is old.
- New (Q-A 34.5, user note "This will be used as guideline for other agent to write a fully formatted x-edit file"): `docs/x-editor-format-guide.md` shows the raw Markdown text and the live result of every form that x-editor reads and writes (25 examples), with a list of rules for agents. The palette command **Open the format guide** makes the document **x-editor format guide** in **Ungrouped**, or opens it again. `AGENTS.md` points at the file. The stored text of the document equals the file byte for byte.
- Safety: an older build ignores the `icon` field and keeps it when it renames or reorders. The Markdown text, the fidelity rules, and the sync folder do not change.
- Tests: no new dependency. New unit tests: `format-guide.test.ts` (31), `icon-field.test.ts` (15), `item-icon-logic.test.ts` (14), `sidebar-rail-css.test.ts` (10), and 9 new in `split-logic`, `connection-status`, `row-menu-logic`, and `sidebar-sections` (79 in all). `verify-groups-browser` has 8 new rows (40 rows), `verify-split-browser` has 4 new rows (38 rows), and the menu row of `verify-ipad-browser` lists the new items (21 rows).
- Known limits: the hub Trash does not carry the icon, so a restore from the Trash gives the page icon back. The guide has the fixed id `x-editor-format-guide`, so two Macs that make it while offline at the same time can end with two copies of the text in one document. The rail exists only while the sidebar is closed. The sidebar has no overlay mode on a narrow screen. The row menu has 8 items, so in a window 420 px high it covers its **...** button.

### Split view: 1 to 4 panes, each with its own document and view mode

- New (unit 38C, user note "Add option to split view (1x2 or 2x2)", Q-A 31.1, user choices "Both" and "Keep all four", Q-A 32.2 and 32.3): the layout button next to the view switch has four layouts. They are **Single**, **Two panes side by side (1x2)**, **Two panes top and bottom (2x1)**, and **Four panes (2x2)**. The palette has a command for each layout, **View: Next split layout**, and **View: Go to the next pane**. The key is Mod+Shift+S.
- New: each pane holds its own document and its own view mode (**Editor**, **Source**, **Side by side**, or **Web**). A new pane is empty and shows **Pick a document**. A click on a pane, or a focus in it, makes it the active pane, with a thin accent line. The sidebar opens a document into the active pane.
- New: the toolbar, the floating toolbar, the palette commands, Export, Find, and the window title act on the active pane. **Export as PDF** and print give the active pane only. The page theme, the outline, the hub connection row, and the sidebar selection follow the active pane.
- New: drag the line between two panes to change the sizes. Each pane keeps at least 20 percent. The arrow keys move a focused line by 5 percent. The layout, the sizes, and the document and mode of each pane stay on each machine. A document that is gone leaves an empty pane.
- New: a window under 900 px, or an iPad in portrait, folds 1x2 and 2x2 to two panes, one above the other. The saved layout stays and comes back on a wide window.
- New: the same document can show in two panes. Both panes use one connection and one live text, so the text never doubles. An edit in one pane shows in the other at once.
- Change: the toolbar has one more entry, **Split view** (id `split-layout`, 24 entries). It sits before the view switch and is not in the floating toolbar. Settings, **Toolbar** can hide and move it.
- Fix: the formatting buttons (**Bold**, **Italic**, the lists, the quote, the code block, the table, the link, and the headings) call their command in the editor of their own pane. Milkdown `$command.run()` acts on the editor that Milkdown created last, so a button of the first pane changed the second pane.
- Safety: every sync guard stays. A room pool gives one sync client for each room. The last pane that leaves a room closes the client. A pane that is not active writes to the sync folder and to an opened file 2 s after its last change, and the active pane keeps the path of today. An empty pane holds no editor.
- Tests: no new dependency. New unit tests: `split-logic.test.ts` (35), `toolbar-pane-routing.test.ts` (13), `room-pool.test.ts` (6), `split-two-panes-sync.test.ts` (6), `pane-gates.test.ts` (6), `split-prefs.test.ts` (5), `yjs-undo-bridge.test.ts` (5), `open-rooms.test.ts` (5), 7 new in `toolbar-layout.test.ts`, and 2 in `switch-queue.test.ts`. New script `verify-split-browser.mjs` with 34 rows in Chromium and in WebKit with the iPad Pro 11 profile. `verify-toolbar-browser.mjs` counts 24 entries.
- Known limits: two panes of one document share one undo history, so an undo in one pane can undo an edit of the other pane. A smaller layout closes the panes that do not fit and forgets their documents. A folded grid does not save its sizes. In 2x2, a drag at the crossing of the two lines moves the row line. The Single layout keeps unique element ids, and the split layouts repeat them on purpose.

### Toolbar: arrange it, a floating toolbar, one text style button, and the Master theme

- Change (unit 38A, user choice "Remove all three", Q-A 31.2, visual issue 20261126T095023Z-656356): the toolbar has no theme list, no theme button (◐), and no note "Page setup: <name>" any more. This replaces the user choice "Keep the note" of 2026-10-08. The palette keeps **Choose theme** and a **Document theme** row for each theme, and Settings, **Theme**, keeps the picker.
- Change (user choice "Shows the current level", Q-A 31.3): the heading list is one small square button, like the other buttons. It shows ¶ in a paragraph and H1 to H6 in a heading. A click opens a menu with **Paragraph** and **Heading 1** to **Heading 6**. The menu works with Enter, Space, the arrow keys, and Escape.
- New (user choice "Both, like x-pdf", Q-A 31.4): Settings, **Toolbar**, lists every button with a grip and a switch. Drag the grip to move a button, or press Alt and an arrow key on it. On an iPad, hold the grip first. A switch hides a button, and its shortcut still works. **Reset** gives back the default. The order and the hidden buttons belong to each device.
- New: a floating toolbar, off by default. It has its own list and order of buttons (**Bold**, **Italic**, **Highlight**, color, size, **Link**, and **Text style** at first). Drag its grip, also with a finger. The place stays after a restart, and the bar stays inside the window when you resize it. **Rotate** makes it vertical, and **Fold** makes it a round dot.
- New (Q-A 31.2 note): the 15th theme, **Master**, a dark theme with a green accent (`#8ef0c3`) from the colors of the oc2 theme "master (custom)". The text contrast is 15.09:1. The danger color is `#f27a7a`, because the oc2 red (`#e84f4f`) falls under 4.5:1 on the hover color. A new Text font, **Lucida Grande**, goes with it.
- Change: **Export Markdown** and **Import Markdown** buttons are direct children of the toolbar, so you can move or hide them. The palette command **Settings: Toolbar** opens the section.
- Tests: no new dependency. New unit tests: `toolbar-layout.test.ts` (20), `toolbar-prefs.test.ts` (13), `floating-prefs.test.ts` (16), and `toolbar-drag-logic.test.ts` (7). New script `verify-toolbar-browser.mjs` with 28 rows in Chromium (also with touch) and in WebKit with the iPad profile. Ten other scripts changed their selectors, because the heading list, the theme list, and the note are gone. `verify-versions-browser` now expects 15 themes.
- Known limits: the view switch stays on the main toolbar and has no floating copy. The floating bar covers the middle of the page at its first place (like x-pdf), so drag it away. The comment at `sidebar.css:376` still names 3 low-contrast themes, and Master is a 4th.

### Sidebar: icons, indent, virtual sections, sort, and drag

- New (unit 38B, user choice "Keep both", Q-A 31.5): a group header shows a folder icon in the color of its first tag. The rows of a section are indented by 2.75rem with a thin guide line, as in x-pdf. The 8 px bar of a pinned or open row stays.
- New (user choice "Virtual sections", Q-A 31.6): **Pinned** (pin icon) and **Ungrouped** (tray icon) fold, take a color tag, and move among the groups with a drag, ↑ and ↓, and the menu (**Move up**, **Move down**, **Color tag**). They have no rename and no delete. **Templates** stays as it is, with the indent.
- New (user choice "Like x-pdf", Q-A 31.7): a **Sort** button above the list with **Name**, **Date changed**, **Date created**, **Custom**, and **Reverse order**. The choice belongs to each machine. **Date changed** stays the default. **Reverse order** is off in **Custom**.
- New: a drag of a row between two rows puts it there, with a line of 4 px, and switches the sort to **Custom** with the message "Sort: Custom". The **Custom** order syncs to every machine and the iPad, one order for each section.
- Change: the drag of rows and headers uses pointer events. A mouse starts it after 6 px, and a finger after a hold of half a second, so the drag works on the iPad. A quick swipe still scrolls the list.
- Safety: a sort, a **Custom** order, and a change of **Pinned** or **Ungrouped** never move, rename, write, or trash a file of the sync folder. **Ungrouped** files stay at the top of the folder. Only a move into another group moves a file, as before.
- Safety: the tag and the place of **Pinned** and **Ungrouped** live in a new map `sections` of the synced index, which older builds do not read. An older build keeps the map and the **Custom** order when it edits the list.
- Tests: no new dependency. New unit tests: `order-key.test.ts` (11), `section-order.test.ts` (15), `list-sort.test.ts` (12), `sidebar-drop.test.ts` (10), 7 in `sidebar-sections.test.ts`, and 4 in `document-index.test.ts`. `verify-groups-browser` has 5 new rows and 2 changed rows (32 rows). `verify-folder-desktop` has 1 new row (52 rows).
- Known limits: the list does not scroll by itself during a drag. An older build shows **Pinned** on top and **Ungrouped** last. A restore from the Trash puts a document after the placed rows of **Custom**.

### Pictures of closed documents

- New (unit 35E, user choice "Send all (Unit 35E)", Q-A 28.4, 29.2): the desktop app reads the picture paths of every `.md` file of the sync folder, open or closed, and sends those pictures to the hub. Another Mac writes them to the same paths, and the iPad and a browser tab load them from the hub. Before, only the pictures of an open document went to the hub. A post that you edit in Finder, in x-pdf, or on the iPad now gets its pictures to the iPad with no open on the Mac.
- New: the app reads `![alt](path)`, `![alt](path "title")`, `![alt](<path with spaces>)`, `<img src="path">`, and a picture inside a link. It skips code spans and code blocks. A document in a group asks the folder path and the path from the top (unit 35D), and the Mac sends the one that has a file.
- New: the app reads a file again only when it changed. It uses the scan of the sync folder of unit 34C-2, so a scan of unchanged files reads nothing. A file over 2 MB or a file that is not UTF-8 text has no pictures. The cap is 400 picture paths for all files together.
- Safety: every guard of units 35C and 35D stays. Only files inside the sync folder, no link out, 20 MB, png, jpg, gif, webp, and svg, a temp file and a rename, and a file that x-editor did not write is never replaced.
- Change: the picture rule has a second copy in the desktop app, because the main process cannot import the editor package. Both copies use the key rule of the hub and carry the same test vectors.
- Docs: the 37D notes cite Q-A 28.1 and 28.3. They cited Q-A 27.1 and 27.3 before, and those records do not exist (batch 27 closed with no answer).
- Tests: no new dependency. New unit tests: `markdown-pictures.test.ts` (58), `folder-pictures.test.ts` (14), 9 in `picture-sync.test.ts`, and 8 in `folder-link-picture.test.ts`. `verify-drop-desktop` has 3 new rows (48 rows). On the code of unit 35D, 2 of them failed. With the folder source off, the same 2 rows fail.
- Known limits: a picture that is written as a reference, `![alt][ref]`, is not read. The Mac sends pictures while x-editor runs and has the hub address. A post that changes while x-editor is closed is read at the next start. A change that another app makes to a post reaches the hub and the iPad at once, but it reaches the text of the post on another Mac later (the offline copy queue revisits a closed document every 10 minutes). That Mac fetches the new picture when its copy of the post has the new line.

### Web view and Export HTML

- New (unit 37A, user choice "Preview as web page", Q-A 25.3): a fourth view mode, ‹› **Web**. It shows the open document as a clean web page in a column of about 720 px. The page is read only and follows your edits and the edits of other machines. The palette has **View: Web**, and `Mod+Shift+E` cycles Editor, Source, Side by side, Web.
- New: the page shows headings, lists, task lists, tables, code blocks, quotes, toggle blocks, columns (side by side, stacked below 600 px), colored text, highlights, and pictures with caption, width, alignment, and link. Pictures use the same paths as the editor, with the root fallback for a post in a group.
- New: **Export HTML** (the palette and a button on the page). The desktop app shows a Save dialog and writes `<title>.html` and a folder `<title> files` with the pictures. A browser and the iPad download one file with the pictures inside it. A picture that is missing keeps its path, and a notice names it. The page has a light and a dark style. The Markdown file does not change.
- Safety: a script, an `on*` attribute, an iframe, and a `javascript:` link in the text show as plain text and never run, in the app and in the exported file.
- Change: the switch has four parts of 18 px (22 px for M↓), so the toolbar stays on one row in a window of 1200 px.
- Change: one new desktop channel, `export:html`, through `handleTrusted` with size limits (8 MiB for the page, 25 MiB for a picture, 100 MiB for all pictures, 200 files). A file that the export did not write is never replaced.
- Fix found by the iPad check: a picture of the Web view asked the page server for the raw path of the document before it had the hub address. The Web view sets no `src` before the address is known.
- Tests: no new dependency. New unit tests in `web-tree.test.ts` (22), `web-render.test.ts` (26), `web-export.test.ts` (27), `host-html-bridge.test.ts` (6), and `html-export.test.ts` of the desktop package (24). `verify-web-view-browser` has 21 rows in Chromium and WebKit with the iPad profile. With the link rule off, 4 unit tests and 2 rows of `verify-web-view-browser` fail.
- Known limits: Web and Source do not show side by side. The desktop Save dialog and the folder of pictures are checked by unit tests of the file rules, and not in a real Electron window. **Export HTML** has no File menu item.

### Images: caption, alt text, full screen, menu, alignment, link, crop

- New (unit 36B, user choice "All of these", Q-A 24.6): a caption under the image. It is the title of the image: `![alt](fig.png "My caption")`. Click under the image to edit it. An empty caption has no title. A title that an old file has shows as a caption.
- Fix: a resized image keeps its caption. The tag is `<img src alt width title>`. Before, the title was lost when you resized an image.
- New: a bar above the image. It has align left, center, and right, **Alt**, **Link**, **Full screen**, **…**, **Original size**, and **Hide image**. **Alt** edits the alt text in a small field.
- New: full screen. A double click or **Full screen** shows the image large over the page. `Esc` or a click closes it. It works on the desktop app, in a browser, and on the iPad.
- New: alignment. An aligned image is saved as `<img src alt width title align>` with `align="left"`, `"center"`, or `"right"`. A second click on the same button goes back to the plain form. An image with no alignment is saved as before.
- New: a link on an image. The text is `[![alt](fig.png)](https://example.com)`, or `[<img ...>](url)` for a resized image. `Cmd+click` (`Ctrl+click` on Ubuntu) opens it with the rules of file links. A plain click selects the image.
- New: the **…** menu. **Copy image** works on the desktop app and in a browser that allows the clipboard. **Show in Finder** (**Show in folder** on Ubuntu), **Replace image…**, and **Crop image…** work on the desktop app only. **Replace image…** keeps the size, caption, alt text, alignment, and link.
- New: **Crop image…**. A box with handles shows over the picture. **Apply** writes a new file next to the old one, `fig (crop).png`, then `fig (crop 2).png`. The image points at it. The old file stays, and no file is replaced. The app does not crop an SVG or a GIF.
- Fix: a pasted `<img>` no longer gets the alt text as a caption.
- Change: an old tag `<img src alt width title>` was HTML text before. It now loads as an image with a caption. A tag with a title and no width or alignment stays HTML. All 21 forms that stay HTML are in the tests of `image-markdown.test.ts`.
- Change: five new desktop channels, `images:read`, `images:copy`, `images:show`, `images:replace`, and `images:crop`, all through `handleTrusted` with size limits (20 MB for a read and a write, 64 MB for the clipboard).
- Safety: the guards of pictures stay. **Show in Finder** and **Crop image…** work on a file inside the sync folder only. The desktop window still allows no `blob:` image, so the editor decodes bytes through a `data:` address (`image-csp-guard.test.ts`).
- Print and Export as PDF: the caption prints under the image and the alignment holds. The bar, the menu, the full screen layer, and the crop box do not print.
- Tests: 95 new unit tests (2582: sync 37, editor 1549, hub 451, desktop 545). `verify-images-browser` has 11 new rows (34 rows), and `verify-drop-desktop` has 8 new rows (45 rows) with 0 of 40 samples that showed the test app. A break test that turns off the caption in the `<img>` tag fails 6 unit tests and 3 rows of `verify-images-browser`.
- Known limits: GitHub, Typora, and Obsidian may not show the alignment of an `<img>` tag. The tests do not check them. An aligned image takes its own line. The bar of a pointed image can cover the caption of the image above it.

### Columns like Notion

- New (unit 36A, user choices "Hidden markers", "Drag and menu", and "Keep all three", Q-A 24.2 to 24.5): a layout of 2 to 4 columns. Each column holds any blocks. A layout inside a column is not possible. A layout inside a toggle block is possible.
- New: make columns by a drag of the block handle to the left or right edge of another block, with a vertical line. Or type `/` and pick **2 columns**, **3 columns**, or **4 columns**. The palette has **Insert 2 columns**, **Insert 3 columns**, and **Insert 4 columns**.
- New: drag the gap between two columns to change the widths. The width is a whole percent from 10 to 90 and syncs to every machine and the iPad. Equal widths save no number.
- New: a column with no block goes away, and Backspace on its only empty line does the same. A layout with one column left turns back into normal blocks.
- New: below 600 px of editor width the columns stack with the left column first. An iPad window of 834 px or more keeps the columns down to 500 px. Print and **Export as PDF** keep the columns side by side.
- File form: hidden HTML comments. `<!-- columns -->` opens the layout and the first column. `<!-- column -->` or `<!-- column 40% -->` starts each next column. `<!-- /columns -->` closes it. `<!-- columns 60% -->` gives the first column a width. A marker that forms no valid layout stays HTML, byte for byte.
- Known limits: other Markdown apps show the blocks one after the other. An older build and an iPad that is not updated show each marker as a line of plain text. A drag with a finger is not tested on a real iPad.
- Tests: 79 new unit tests in the editor package. `verify-columns-browser` has 31 rows in Chromium and WebKit with the iPad profile. `verify-ipad-browser` has 1 new row (21 rows). With rule d (one column left turns back into blocks) off, 6 unit tests and 2 rows of `verify-columns-browser` fail.

### Text sizes like Google Docs

- New (unit 37B, user choice "Point sizes", Q-A 24.2 note, 25.4): a size box in the toolbar, left of **A**. It shows the size of the selected text in points. It stays empty for the default size and for a selection with more than one size.
- New: the menu of the box has **Default** and 8, 9, 10, 11, 12, 14, 18, 24, 30, 36, 48, 60, and 72 pt. A number field takes a whole number from 8 to 72. Another entry shows an error and the menu stays open.
- New: `Mod+Shift+.` makes the text one size larger and `Mod+Shift+,` makes it one size smaller. Default text counts as 12 pt. `Mod+P` has a row for each size and for the two steps. The keys and the rows are off in Source mode.
- File form: `<span style="font-size: 14pt">text</span>`. The size span is the outer span when the text also has a color. A size outside 8 to 72, a size in `px` or another unit, a decimal, and a span with two properties stay HTML, byte for byte. Default text has no span.
- Change: a paste from another app keeps a size in whole points from 8 to 72. A size in `px` is left out.
- Fix: the toolbar read the selection before the change. The size box and the active state of the other buttons showed the previous selection for one step. The toolbar now refreshes after the change.
- Change: `.x-toolbar-button` is 26 px wide at the minimum, down from 28 px, so the toolbar stays on one row at 1200 px.
- Print and **Export as PDF** keep the sizes. GitHub drops the style and shows the plain text.

### Math with LaTeX

- New (unit 37C, user choice "Turn on Crepe LaTeX", Q-A 25.5): type `$x^2$` for a formula in a line. Type `/` and pick **Math**, or type `$$` and a space, for a block. `Mod+P` has **Insert inline math** and **Insert a math block**. KaTeX draws the formulas.
- File form: `$x^2$` and the lines `$$`, the LaTeX text, `$$`. Source mode shows them as text. The formula takes the text color of each of the 14 themes. A print and a PDF show it in dark text.
- Fix: a dollar amount stays text. `costs $5 and $10`, `$HOME and $PATH`, `US$5 to US$10`, and `$20,000 and $30,000` make no formula and save with no backslash. The rules are the rules of Pandoc for a single `$`.
- Change: a fenced block of the language `latex` keeps its fence. Only the exact language `LaTeX` saves as `$$`.
- Change: the slash item **Math** puts the caret in the new block, so the typing goes into it.
- iPad: the KaTeX fonts are in the offline copy (59 font files in the shell cache), and a reload with no hub still shows the formulas.
- Known limits: a `$` before an italic word and a `$` after it are not seen as a pair. A fenced block of the exact language `LaTeX` becomes a math block. GitHub, Typora, and Obsidian are not tested for the formulas.

### A line between columns

- New (unit 37C, Q-A 25.2 note): a thin line in the gap between two columns, in all 14 themes. The line gets stronger when you point at the gap, and the drag handle stays on top. A stacked layout has no line. The file does not change.
- Change (unit 37D, user choice "Make it darker", Q-A 26.4): the line uses the muted text color of the theme, not the pale border color. It is clear in all 14 themes, also in the Web view and in the exported page. A print shows a mid gray line (`#888888`) and not a light gray one.

### Math in the Web view and in Export HTML

- New (unit 37D, user choice "Fix both (Unit 37D)", Q-A 26.3): the Web view draws a formula with KaTeX. `$x^2$` is a formula in a line, and `$$` on its own lines is a block. The dollar rules are the rules of unit 37C, so `costs $5 and $10` and `$HOME` stay text. A fenced block of another language than `LaTeX` stays code.
- New: a bad formula shows the KaTeX error text in red, for example `KaTeX parse error: Unexpected end of input ...`. The rest of the page still shows.
- New: **Export HTML** with a formula writes the KaTeX style and the 20 KaTeX fonts inside the page as `data:` addresses (about 340 KB more), so the page shows the formula when you open it alone, on the desktop, in a browser, and on the iPad. A page with no formula has none of it. The desktop export needs no new file in `<name> files/`.
- Safety: KaTeX runs with `trust: false` and the HTML output only. A `\href{javascript:...}` formula makes no link. The formula part of the tree has its own small list of tags, attributes, and style values, and the document text cannot open it.
- Change: `katex` and `remark-math` are now direct dependencies of the editor package, with the ranges that Crepe uses (`^0.18.0` and `^6.0.0`). The store has the same packages as before.
- New (unit 37D, user choice "Add the label", Q-A 28.3): each formula has `role="math"` and its LaTeX source as `aria-label`, in the Web view and in the exported page. A screen reader reads the source of the formula. A formula that KaTeX cannot read shows its error text and has no label.

### Remote pictures

- New (unit 37D, user choice "Allow https pictures", Q-A 28.1): a picture with an `https://` address shows in the editor, in the Web mode, and in the exported page, in the desktop app, in a browser, and on the iPad. The policy of the window (`packages/desktop/src/main/window-csp.ts`) and the policy of the web app (`packages/hub/src/web-app/web-app-files.ts`) list `https:` for pictures. No other directive changes. A script from a remote address, an inline script, and a request to a remote address stay blocked.
- Privacy: when you open a document, the app fetches its remote pictures. The host of a picture learns your IP address and that you opened the document. You accepted this cost.
- A picture with an `http://` address does not show in the desktop app. A browser or the iPad changes an `http://` picture on an `https` page to `https://` before the policy runs, so it can show there if the host answers over `https`. No request goes out as `http`.
- Change: the policy text moved from `create-window.ts` to the new file `window-csp.ts`, so a unit test can read it. The window sets the same header as before.
- Known limit: the iPad and the browser use the policy of the hub that serves the web app. Restart or install the hub on that machine to give the iPad the new policy.
- Tests: 44 new unit tests in `web-math.test.ts` and 21 in `column-line-style.test.ts` for the math and the column line, then 13 label tests in `web-math.test.ts`, 7 in the new `window-csp.test.ts`, 1 in `web-app-listener.test.ts`, and 1 in `image-csp-guard.test.ts` (2929: sync 37, editor 1864, hub 452, desktop 576). `verify-web-view-browser` has 30 rows (math, label, remote picture, and policy rows in Chromium and WebKit with the iPad profile). The new script `verify-web-export-desktop.mjs` runs **Export HTML** in a real background Electron app and checks the policy of its window (15 rows). On the code of unit 37A, 6 rows of `verify-web-view-browser` and 5 unit tests of `column-line-style.test.ts` fail. With the math rule off, 9 of 44 unit tests, 6 rows of `verify-web-view-browser`, and 4 rows of `verify-web-export-desktop` fail. With the label off, 13 unit tests and 4 rows fail. With `https:` removed from the two policies, 4 unit tests, 7 rows of `verify-web-view-browser`, and 1 row of `verify-web-export-desktop` fail. After each restore, a search of `src`, `dist`, `tests`, and `scripts` finds no break marker.

### Tests of units 37B and 37C

- 76 new unit tests in the editor package: `size-markdown.test.ts` 33, `size-commands.test.ts` 16, and `math-markdown.test.ts` 27.
- New script `verify-text-math-browser.mjs` (35 rows, Chromium and WebKit with the iPad profile). `verify-columns-browser` has 5 new rows (36 rows).
- Break test: with the check of the dollar pair turned off (`inlineMathAllowed` always true), 5 of 27 unit tests of `math-markdown.test.ts` and 8 rows of `verify-text-math-browser` fail (27 passed, 8 failed). After the restore, a search of `src`, `dist`, `tests`, and `scripts` finds no break marker.

### Pictures after a move: the root fallback

- Fix (unit 35D, user choice "Root fallback", Q-A 21.2, 22.2): if a picture is not next to the `.md` file, x-editor also looks from the top of the sync folder. For example, a post in `BLOGPOST/` with `![fig](blog-figures/fig.png)` shows `blog-figures/fig.png` at the top. Before, the three posts in `BLOGPOST/` showed no picture for their 11 paths.
- New: a file next to the document wins over a file at the top. A move to a group, back to the top, or to another group (in the app or in Finder) keeps the pictures. The picture shows again in 5 seconds at most. The Markdown text never changes.
- New: the same rule works on this Mac, on another Mac, and on the iPad web app. The other Mac writes the picture at the same relative path and does not make the folder of the document.
- Change: `pictures:set-references` takes 400 keys (two for each of 200 pictures) and answers the keys that have a file on this Mac.
- Safety: all path guards stay. A path with `..` above the sync folder, an absolute path, and a backslash path still show a placeholder and nothing is read. A `..` above the sync folder never falls back.
- Tests: 46 new unit tests (2487: sync 37, editor 1480, hub 451, desktop 519). `verify-folder-desktop` has 9 new rows (51 rows), `verify-drop-desktop` has 2 new rows (37 rows), `verify-images-browser` has 2 new rows (23 rows), and `verify-ipad-browser` has 1 new row (20 rows). On the code of unit 35C, 5 rows of `verify-folder-desktop` fail. With the fallback off, the same 5 rows fail.
- Known limits: Typora and Obsidian read a path from the folder of the document file only, so they do not show a picture that x-editor finds from the top. A picture that you delete on a Mac still comes back from the hub.

### A document added while the hub is away reaches the other Macs

- Fix (unit 34H, user choice "Fix it (Unit 34H)", Q-A 22.3): the app sends every document text that the hub does not have when the hub comes back. Before, a `.md` file that a Mac added to the sync folder while the hub was away kept its text on that Mac only, and the other Macs wrote an empty file.
- New: the app keeps a list of these documents on each machine. It sends them at start, when the hub connection comes back, and every 5 minutes. A sent document gets a new change time, so the other Macs update its file at once.
- Fix: an edit in a document that you closed while the hub was away now reaches the hub too. Before, it waited until you opened the document again.
- No change: the app never sends a document that you deleted. The hub still refuses a deleted document.
- Tests: 14 new unit tests (2441: sync 37, editor 1443, hub 451, desktop 510). `verify-folder-desktop` has 2 new rows with two apps and one hub (42 rows). In the second row the hub stops and starts again, and Mac A got the text about 13 s later. Both rows failed on the code before the fix and with the resend off.

### A new folder joins the group with its name

- Fix (unit 34G, user choice "Fix it now (Unit 34G)", Q-A 20.2): a new folder in the sync folder whose name equals a group joins that group. The case of the letters does not count. Before, two running apps that saw the same new folder made two groups, renamed one folder to `blog-figures 2` in a loop, and moved files.
- New: a group made from a folder has a fixed id from its name, so two Macs make the same group. A second group with that name merges into it: its documents move, and its color tag goes over when the group has none. No file goes to the trash and no folder is renamed.
- No change: two groups that you name the same in the app still get the folders `Notes` and `Notes 2`.
- Tests: 25 new unit tests (2427: sync 37, editor 1429, hub 451, desktop 510). `verify-folder-desktop` has 3 new rows with two apps and one hub (40 rows). The two-Mac rows failed on the code before the fix and with the join rule off.
- Known limits: two Macs that get the same new `.md` file at the same time make two documents, for example `Fig One.md` and `Fig One 2.md`. A group renamed to the name of a folder group joins that group.

### Pictures from any folder of the sync folder

- New (unit 35C, user choices "Live link, both apps" and "Separate ink copy", Q-A 19.5, 19.6): a document shows a picture of any folder inside the sync folder by its path, for example `![fig](blog-figures/fig.png)`. The path is relative to the folder of the document file. A document in a group folder uses `../blog-figures/fig.png`. The forms `<blog-figures/fig (ink).png>` and `blog-figures/fig%20(ink).png` both work. The path `images/<name>` of unit 35A keeps its meaning. The file of the document and the export keep the path byte for byte.
- New: the picture updates in about 1 second when the file changes on disk, with no reload. The address of the picture carries a version.
- New: the hub keeps a copy of each picture that an open document shows (since unit 35E, of every `.md` file) (`GET`, `PUT`, and the list on `/pictures`, 20 MB at most, a foreign `Origin` gets 403). Another Mac writes the picture to the same path in its own sync folder, and the iPad and a browser tab load it from the hub. A new version shows on the iPad in 5 seconds at most.
- Safety: a path that leaves the sync folder (`..`, an absolute path, or a link that points outside) shows a placeholder and nothing is read. The app never overwrites a file on a Mac that differs from the hub copy and that x-editor did not write. Settings, **Folder**, names such a file with "Differs from the hub copy. x-editor changed neither."
- Tests: 181 new unit tests (2402: sync 37, editor 1415, hub 451, desktop 499). `verify-drop-desktop` has 6 new rows (35 rows), `verify-images-browser` has 2 new rows (21 rows), and `verify-ipad-browser` has 1 new row (19 rows). With the path guard off, 3 rows of `verify-drop-desktop` fail. With the version token off, the live update row fails.
- Known limits: until unit 35E, only the pictures of an open document went to the hub and to the other Macs. A moved document changes how its relative paths resolve (fixed in unit 35D). A picture that you delete on a Mac comes back from the hub. Ubuntu is not tested. The x-pdf side (the file `<name> (ink).png`) is in the x-pdf project.

### Delete, Trash, and the Opened backup

- Fix (unit 34D, user choice "Fix 1 and 2", Q-A 4.7): a delete that waits in the queue no longer removes a document where another machine only removed text after your delete. The delete now carries a Yjs snapshot (`seenSnapshot`) with the delete set. The hub keeps the room and answers 409, and the document comes back to your list with a message. A client before unit 34D sends only the state vector, and the hub keeps the old rule for it. The hub reads a delete body of up to 4 MiB (1 MiB before).
- Fix (unit 34D, user choice "Fix it in 34D", Q-A 9.7): a restore from the Trash keeps the color tag of the document. The delete body, the queue entry, the hub trash item, and the restore answer hold `colorTag`. The hub drops a value that is not one of the 9 colors and still runs the delete.
- New (unit 34D, user choice "Add a backup", Q-A 18.2): before the first save of an **Opened** file, x-editor copies the original bytes once into `<userData>/opened-backup/<entry id>-<file name>`. It never overwrites or deletes a backup. A copy that fails blocks the save, and the row shows "x-editor did not save to the file, because it cannot make a backup copy of the original file." Settings, **Folder** shows the backup folder with **Show in Finder**.
- Tests: 31 new unit tests (2221: sync 37, editor 1347, hub 408, desktop 429). `verify-trash-browser` has 2 new rows (11 rows) and `verify-opened-desktop` has 2 new rows (23 rows). With the text-only removal check switched off, 2 hub tests and the gap 2 row of `verify-trash-browser` fail.
- Known limit: sync gap 3 stays. Offline edits in a document that another machine deleted do not reach the Trash.

### Images and file links

- Fix (unit 35A, user request "dont change my window focus", Q-A 14.2): the install restart on macOS passes the flag `--x-editor-background-start` to the app (`open -g <app> --args --x-editor-background-start`). With the flag, the first window shows with `showInactive`, so the app does not take the focus. Every later start, Dock click, and menu action works as before. The Ubuntu start command is the same as before.
- New (user choice "Folder plus hub"): drop an image file into a document in the desktop app. The app copies it into `~/Documents/x-editor/images/`, a repeat name gets ` 2`, and the text is `![photo](images/photo.png)`. A pasted image file works the same way. The limit is 20 MB for each image, with a clear message.
- New: the hub keeps a copy of each image in `images/` of its data folder, on `GET /images`, `GET /images/<name>`, and `PUT /images/<name>`, on port 17017 and on the TLS port 17018. A foreign origin gets 403, an image over 20 MB gets 413, and a name that holds other bytes gets 409. Another Mac writes the copy into its own `images` folder. The iPad web app and a browser tab load the image from the hub.
- New: the folder `images` is the image folder of the app. The sync folder never turns it into a group. A group titled `images` gets the folder name `images 2`.
- New (user choice "HTML img width"): drag the handle at the bottom-right corner of an image to resize it. A resized image is saved as `<img src="images/photo.png" alt="photo" width="300">`. An image that you never resized stays `![photo](images/photo.png)`. **Original size** goes back. Export Markdown, the sync folder file, and Source mode keep the width.
- Change: the editor has its own `image` node and Crepe `ImageBlock` is off. The old block kept the alt text of an image as a height ratio and lost it. An old document with the Crepe `image-block` node still loads.
- New (user choice "Both, on this Mac only"): **Hide image** in the bar of an image shows one line `photo.png (hidden)`, and a click shows the image again. **Show images** in the new **View** menu and in the command palette hides or shows all images. The choice belongs to each machine, and the text does not change.
- New (user choices "Link to the file where it is" and "Edit the text in place"): a dropped file that is not an image becomes `[report.pdf](/full/path/report.pdf)`. The file is not copied. A hover shows the path. `Cmd+click` (`Ctrl+click` on Ubuntu) opens the file in its default app. A machine with no file at that path says "This file is not on this machine." The app refuses programs and scripts, for example `.app`, `.command`, and `.sh`.
- Change: the **View** menu of the desktop app is now a menu of its own with the item **Show images**, and the same roles as before (reload, zoom, full screen, developer tools).
- Fix (unit 35A): a drop or a paste that cannot add a file shows one message and inserts nothing. This holds with no linked sync folder ("Link a sync folder in Settings before you drop or paste images."), with a file that has no path on disk, with a drop that lists no file, and when the document closes while the app reads the file. The check row of the old paste and drop test expected the messages from before unit 35A, so it now expects these.
- Built in unit 35B (next section): the section **Opened** for files that Finder opens (user choice "Drag keeps the link", Q-A 14.7).
- Known limits: file links hold the path of one machine. The iPad needs the hub to show a new image. **Hide image** hides every use of one image file in one document. A resized image drops its title in the file. Ubuntu is not tested.

### Opened files

- New (unit 35B, user choice "Drag keeps the link", Q-A 14.7, and "35B next, then 34D", Q-A 17.2): a `.md` file that Finder opens (double click, **Open With**, a drag onto the Dock icon, or a start with a path) shows in the new sidebar section **Opened** on this Mac. It is not a synced document. It stays out of the hub, the iPad web app, the other Macs, and the sync folder. The title is the file name and is read only.
- New: your edits save to the original file 2 seconds after you stop typing, when you open another document, and at quit. x-editor writes a temp file next to the original, then renames it. A file with no edit is never rewritten.
- New: x-editor never overwrites an original file that changed outside x-editor and that it has not read. It reads the change and merges it into the open text with the rule of the sync folder (base text, three-way merge, both texts kept for a same-part conflict, your text first). The base texts and the hashes stay in the app data folder (`opened-files.json` and `opened-link-base`), never in the file.
- New: a gone, moved, unreadable, not UTF-8, or too large (over 2 MB) file gets a message on its row, for example "The file is not there any more." x-editor writes nothing and never makes the file again. The text stays in the editor.
- New: the list stays after a restart. The row menu has **Show in Finder** (**Show in folder** on Ubuntu) and **Close**. **Close** never deletes the file. The same file opened again shows its row, with no second row. A file inside the sync folder is refused, because its document is already in the list.
- New: a drag of an **Opened** row into a group, or into **Ungrouped**, makes a synced document with the file name as its title, and the row leaves **Opened**. The document keeps the two-way link. An edit on any machine writes to the original file on the Mac where the file is. An outside edit merges into the document. Other machines never get the path.
- New: the sync package has local-only rooms. A room named `__opened-<id>` opens no hub connection, never reads or stores a hub address, and `replicateRoom` and `pullFromHub` refuse it. This keeps an **Opened** document off the hub.
- Change: the old behavior (an opened file becomes a new document, with a notice and the `localStorage` key `x-editor.opened-files`) is gone. The scripts `verify-desktop` and `verify-folder-desktop` use the new behavior.
- Known limits: the first save of an edited file writes the Export Markdown form of the text, so some marks change in form. A save by rename gives the file a new file number, so a hard link and extended attributes do not carry over (the permission bits stay). A delete of a dragged document ends its link, and **Undo** gives it a new id. Ubuntu, a real Finder double click, and two Macs at once are not tested.

### Sync folder

- New (unit 34C-1, user choices "Two-way, like x-pdf" and "Two steps"): the desktop app writes every document as a `.md` file into `~/Documents/x-editor`. Documents with no group sit at the top. Each custom group is a subfolder. The file name is the title and `.md`, a bad character becomes `-`, and a repeat name gets ` 2`. The file text is the text of **Export Markdown**. Each machine writes every document, also the documents that it did not open.
- New (user choice "Keep all"): the app writes a file 2 seconds after you stop typing, when an edit from another machine arrives, and at quit. It writes a temp file and renames it. A rename, a move to a group, and a group rename change the file or the subfolder. A delete moves the file to the macOS Trash, and a restore writes it again. A group delete moves its files, then its empty subfolder, to the macOS Trash.
- New: the app never overwrites a file that another app changed, and never overwrites a file that it did not write. A hidden list of each machine, `folder-link.json` in the app data folder, holds the path, the inode, the size, the mtime, and a SHA-256 hash of each file (user choice "Hidden list on each machine"). The `.md` files hold no id.
- New: Settings has the section **Folder** in the desktop app. It shows the path, **Change...**, **Show in Finder**, the error of a missing folder, and the skipped files with **Changed by another app**. **Change...** writes every document into the new folder and leaves the old one.
- New: the row menu of a document and of a custom group has **Show in Finder** (**Show in folder** on Ubuntu), before **Delete**. A document selects its file. A group opens its subfolder. The browser and the iPad web app do not show the item.
- Change: ADR Decision 18 and README no longer say "It never writes to the file." An opened file still becomes a new document, and x-editor still does not change the opened file.
- New (unit 34C-2, user choices "Merge into the document", "Keep all", and "Keep all five"): changes in Finder or in another app come back into x-editor in about 1 second. The app also reads the whole folder at the start and every 30 seconds, so changes made while the app is closed come back at the next start.
  - A new `.md` file becomes a document in the group of its subfolder. A new subfolder becomes a group.
  - A rename sets the title to the new file name. A move sets the group. A folder rename renames the group.
  - A deleted file sends its document to the x-editor Trash. A deleted subfolder removes the group and sends its documents to the x-editor Trash.
  - An outside edit merges the changed parts into the document, as Source mode does. A same-part conflict keeps both texts. The last text that the app wrote stays in `folder-link-base` in the app data folder and never syncs.
  - The first link sends nothing to the Trash. A file that 34C-1 skipped as **Changed by another app** merges into its document.
- Change: Settings, **Folder**, now lists the files that the app leaves alone: a `.md` file over 2 MB, a file that is not UTF-8 text, and a change that the app could not take. The note says what comes back from Finder.
- Known limits: a delete in Finder on one machine deletes the document on all machines. Many files that go missing at once all go to the x-editor Trash. Ubuntu is not tested. The iPad web app has no folder.

### Visual issues

- New (unit 34E, user request "also implement the visual issue tool into x-editor based on the oc2 skill"): a round button with the label **Report a visual issue** (40 x 40 px, 16 px from the right and bottom edge) sits in the desktop app, in a browser tab, and in the iPad web app. A click dims the page. You drag over the part of the screen with the issue. The editor shows the picture. You draw with the red pen (**Undo**, **Clear**), write a required comment of 1 to 5000 characters, and click **Send issue**. The toast says `Issue sent. Thank you.` A failed send keeps the drawing and the comment.
- New: the hub stores each report in `visual-issues/<id>/` of its data folder, with `report.json` and `picture.png` (user choice "In the hub data folder"). It writes a hidden temp folder first, then renames it. The routes are `GET /visual-issues[?status=open|resolved]`, `GET /visual-issues/<id>`, `GET /visual-issues/<id>/picture.png`, `POST /visual-issues`, and `POST /visual-issues/<id>/resolve`, on port 17017 and on the TLS port 17018. A not-allowed origin gets 403. A picture over 4 MB gets 413. A bad comment gets 400. A second resolve gets 409. There is no delete route and no reopen route.
- New (user choice "Keep all"): the button is hidden in Focus mode, in print, and in **Export as PDF**. Settings has no switch for it. The status row of x-editor is at the top of the page, so the button sits at the bottom right and never covers the connection status.
- New (user choice "Keep all"): Settings has the section **Visual issues**, with the palette command **Settings: Visual issues**. It shows the count of open reports, then the open reports, then the resolved reports, with the newest first in each group. An open report has an optional note and **Mark resolved**. A resolved report stays on the list with its note. Each report has a small picture that opens at full size.
- New: the desktop app reaches the hub through 4 IPC bridges (`hub:list-visual-issues`, `hub:send-visual-issue`, `hub:resolve-visual-issue`, and `hub:read-visual-issue-picture`), with a size cap that fits a 4 MB picture.
- New: the editor adds one dependency, `html-to-image` 1.11.13 (MIT), in `packages/editor` only. The picture leaves the tool out, uses a blank placeholder for a broken image, draws scrolled boxes at their place, and shrinks to 3/4, 1/2, and 1/3 of its size until it fits 4 MB.
- Known limits: x-editor has no pairing on port 17018, so any device on the same Wi-Fi that reaches the port can send and read reports. Reports need the hub. A real finger on an iPad is not tested. See `docs/visual-issues.md`.

### Sidebar

- New (unit 34B, user choice "Menu plus a ... button"): each document row and each custom group header has a **...** button, and a right click on the row or the header opens the same row menu. On the iPad, a press of half a second on the row opens it. The menu of a document has **Pin**, **Mark as template**, **Rename**, **Move to group**, **Color tag**, and **Delete**. The menu of a group has **Rename**, **Move up**, **Move down**, **Color tag**, and **Delete**. The arrow keys, Enter, and Escape work, and the focus goes back to the **...** button. The second line of row buttons is gone, so each row is one line. The four icons of a group header stay.
- New (unit 34B, user choices "Documents, 9 colors" and "Group tints header and rows"): a document and a custom group can have a color tag from the 9 text colors. A tagged document has a tinted row. A tagged group tints its header and its rows, and the tag of a document wins. The open row keeps its bar. The tags sync to every machine and the iPad. An older build ignores them. Unit 34D makes a restore from the Trash bring back the tag of a document.
- Change (unit 34B, user choice "Documents go to Trash"): a group delete sends every document of the group to the Trash for 30 days. Before, the documents moved to **Ungrouped**. The dialog before the delete names the group and the number of its documents. One message with **Open Trash** follows. A restored document whose group is gone shows in **Ungrouped**.
- Change (unit 34B, user choice "All five, 1.5 times"): the marks of unit 34A are 1.5 times thicker. A pinned row and the open row have a bar of 8 px. The open row has a tint of 33 percent of the accent color. A group shows a ring of 6 px while you drag a document onto it. The line of a group drag is 8 px thick.
- Change (unit 34A, user choice of all five highlights): the marks of the document list are thicker. A pinned row has a bar of 5 px on its left edge (3 px before). The open row has the same bar and a tint of 22 percent of the accent color. A row that is open and pinned has one bar. A folded group that holds the open document has the bar on its header. A group shows a ring of 4 px (2 px before) and a stronger tint while you drag a document onto it. The line of a group drag is 5 px thick (3 px before). The marks use the accent color of each theme and move no layout.

### Sync

- Fix (unit 34A, sync gap 1, user choice "Fix 1 and 2"): a fresh profile of the iPad web app made one extra `Untitled` document when the hub already had documents. The list of the hub came a moment after the first read of the empty local copy. Now the start waits up to 3 seconds for the index of the hub when the list is empty, a hub address is set, and the connection is on its way. Then it reads the list again, and makes a new document only when the list is still empty. The desktop app on a new machine has no hub address, so it does not wait, and its first `Untitled` document stays by design.

### Editor

- Fix (user choice "option 1"): Shift+Enter in a toggle title does nothing. Before, it added two spaces to the title and showed the error `No node at given position` in the browser console. Now the title keeps its text, the document and the undo history do not change, and the console shows no error. This holds with the cursor at any place in the title, with a selection in the title, in an empty title, in an open and a closed toggle, and in a nested toggle. The cause: Milkdown binds Shift+Enter to a hard break, a title takes plain text only, so the hard break split the title and then threw the error. Shift+Enter in a paragraph, a heading, a list item, a code block, and a toggle body keeps its hard break.

### Settings

- New (user choice "Settings row for Enter"): **Keyboard shortcuts** has the row `Enter in a toggle title: go into the toggle`, with the key `Enter` on macOS and on Ubuntu. The search of Settings finds it with the words `toggle` and `enter`.

### Tooling

- `verify-blocks-browser` has 3 new rows (36 rows): Shift+Enter in a closed, an open, an empty, and a nested toggle title, with no change of the Markdown, one undo step, and no console error, and the hard break that Shift+Enter still makes in a paragraph, a heading, a list item, and a toggle body. `verify-settings-browser` has 3 new rows (44 rows): the new shortcut row, and its search in Chromium and in WebKit with the iPad Pro 11 profile.
- Unit 34B: `verify-groups-browser` has 6 new rows (26 rows): a right click on a row, the **...** button with the keyboard, the close of the menu on a scroll, the group menu, the color tag, and a restore of a document from a deleted group into **Ungrouped**. Its group delete row now expects the Trash. The rows of the highlights read the new widths. `verify-ipad-browser` has 1 new row (17 rows) for the long press: a short touch and a move do not open the menu, and a hold of half a second does. With the long press switched off, that row fails. `verify-trash-browser` (9 rows) and `capture-docs-screenshots` (62 rows, 22 images made again) use the row menu. `verify-desktop` (162 rows, 1 new row) uses the row menu, and `selectWordInEditor` gives one failed row and no FATAL. The first full run failed in the row "Delete while the hub is away" with 59 passed and 1 failed. The second run, with the scroll fix, gave 162 passed and 0 failed.
- `verify-groups-browser` has 3 new rows (20 rows) that read the computed style of the sidebar highlights in the default theme, Solarized dark, and High contrast. `verify-ipad-browser` has 1 new row (16 rows): a fresh profile in WebKit with the iPad Pro 11 profile and in Chromium makes no extra `Untitled` document. With a wait of 0 ms, the new row fails with 1 extra document in WebKit and 2 in Chromium.
- `verify-desktop` (test code only, no new row, 161 rows): the row "Retry now" runs in at most 3 rounds and counts any label other than `Connecting`, or a hidden button, as a race. `selectWordInEditor` waits until the selection is the word for 300 ms and no longer waits a fixed 150 ms. The row "Spelling first suggestion" and the app life log have more evidence for the next failure.
- Unit 34E: the new check `scripts/verify-visual-issues-browser.mjs` has 32 rows in Chromium and in WebKit with the iPad Pro 11 profile. It uses a test hub with a temp data folder, and it refuses a data folder that is missing, not empty, outside the temp folder, or real. With the exclude filter removed from the capture, the row about the tool in the picture fails. `verify-ipad-browser` has 1 new row (18 rows) for the button and the routes on the TLS listener. `verify-settings-browser` keeps its 44 rows. `verify-desktop` has no change.
- The unit tests: 1765 (sync 24, editor 1173, hub 381, desktop 187). Unit 34E adds 65 tests: 24 for the hub routes, 34 for the editor rules and the client, and 7 for the desktop bridge. Before unit 34E: 1700 (editor 1139, hub 357, desktop 180). Unit 34B adds 63 editor tests for the row menu logic, the color tag, the group delete, and the tint contrast in 14 themes. Unit 33A adds 14 tests: 10 for the Shift+Enter command and 4 for the new shortcut row and its search. Unit 34A adds 14 tests for the start wait (`tests/start-wait.test.ts`).
- Unit 34F (user request "also make the test run in background, dont change my window focus", and Q-A 14.2 "Tests and installs"): the desktop checks and the launch check of the install start the app with the test switch `X_EDITOR_TEST_BACKGROUND=1`. The test app has no Dock icon on macOS and opens its windows with no focus, so the app that you work in keeps the keyboard. `install-fleet --restart` starts the real app on macOS with `open -g`. The new check `scripts/verify-background-desktop.mjs` has 17 rows. A start with no switch is unchanged. The unit tests: 1941 (desktop 317, 30 new).

## 1.2.2 - 2026-10-15

A release of units 32A, 32B, and 32C, from the choices of the user on 2026-10-15
and 2026-10-12. Enter in a toggle title goes into the toggle, and a background
color with nothing selected colors the whole block. The Markdown source keeps
what you type, and a change of the view mode keeps the cursor and the scroll
position. Settings has a search box. A divider has twice the space, and the
line numbers of a code block and of the source stay on their lines after a
style change.

### Editor

- Change (user choice "Go to existing first line"): Enter in a toggle title goes into the toggle. The cursor goes to the start of the first body line, and a closed toggle opens. Enter adds no new line. If the body is one empty line, the cursor goes into that line, and no second empty line shows. The text after the cursor moves to a new first line of the body, in front of the old body, or into the empty first line. Before, Enter made a new line after the whole toggle. A heading, a list item, and every other block keep their Enter. Enter on an empty last line of a toggle body still leaves the toggle.
- New (user choice "No selection means whole block"): with the cursor in a block and nothing selected, **Background color** colors the whole block. In a toggle title it colors the whole toggle, the title and the body, in one box, open, closed, nested, and in a print. A selection keeps the rule of 1.2.1: the color goes to the selected text only. **Text color** keeps its rule too.
- A new pick replaces the background color of the block or the toggle, and **Default** removes it. If a block has a color on part of its text, the whole-block pick takes that color away and colors all the text with one span. An empty block, a block with only spaces, and a code block keep the rule of 1.2.1.
- New: the **A** menu ends its **Background color** column with a hint: `Colors the whole block`, `Colors the whole toggle`, `Colors the selected text`, or `Colors the text typed next`. `Mod+Shift+H` follows the same rules.
- New (user choice "Details tag plus text span"): a toggle with a color saves as `<details style="background-color: yellow">`, with the same 9 names. A block with a color saves one `<span style="background-color: yellow">` around all its text. Typora and Obsidian can show these colors. A `<details>` with any other attribute or style loads as a toggle with no color, as before.
- A box inside a colored toggle, and a colored span inside it, show the tint over the page and not over the tint around them. Two tints stacked gave the default text 3.09:1 on Nord. The lowest ratio of the default text on a box is 4.63:1, the same as on a tint.
- Change (user choice "divider space doubled"): a divider (`---`) has twice the space above and below. The space is 12 px above and 12 px below the line, where it was 6 px and 6 px. In a quote it is 12 px above and 44 px below, where it was 6 px and 22 px. The line itself stays the same: 1 px, the same color, the same width. A selected divider shows the same band. The space has no setting. It is in px, so it is the same in every theme and at every font size and line spacing. It shows in the editor, in Side by side, in a print, and on the iPad. A comparison with the build of 1.2.1 shows 0 differences outside the dividers, in 26 cases (14 themes, and 3 themes at the ends of the Page setup sliders).
- Fix (user choice "line numbers re-measure"): the line numbers of a code block and of the Markdown source stay on their lines after a change of the theme, the Text font, the Code font, the font size, or the line spacing, with no resize and no reload. Before, they kept the old heights, up to 67.19 px off at the fifth line of a code block in the checks, also while the code block had the focus. In the source of 17 lines at 24 px, the last number was 184 px off, and a resize did not fix it. The cause: CodeMirror measures its lines at a draw, a key, a scroll, and a resize, and not after a change of CSS only. The source has a fixed height, so CodeMirror did not measure its line height again at all. The app now makes every CodeMirror editor measure again one frame after such a change.

### View modes and the Markdown source

- Fix (user choice "No rewrite while typing"): a space that you type in the Markdown source stays when you wait before the next word. Before, 0.6 seconds after the last key the source changed to the standard form, which has no space at the end of a line, and the next word joined the word before. The cause was the same for a line of a paragraph, a list item, a task item, a heading, and a quote. Now the source text does not change while the cursor is in it. The document and the editor pane still take the text after the pause.
- Change: the standard form (for example `* item` for `+ item`) goes into the source when the cursor leaves the source and when you change the mode. The cursor and the top line of the source stay in place.
- Change: when the source applies its text, a block stays as it is if the Markdown of the old and the new block is the same, not counting the spaces at the end of a line. A space that you just typed at the end of a block in the editor pane stays, and the cursor does not move to the next block. An edit in the editor pane right after a click out of the source keeps both texts. This was not checked on 1.2.1.
- New (user choice "keep the cursor and the scroll position"): a change between **Editor**, **Source**, and **Side by side** keeps the cursor, the selection, and the scroll position, in all six directions. The cursor lands on the same text, and the page keeps the same line at the same height (within 5 px in the browser checks). A cursor in a tag, in the delimiter row of a table, in a code fence, or in the front matter lands on the nearest text. A fold that hides the cursor opens. In a long document the cost of one change is 9 ms to 34 ms at 1,000 lines and 97 ms to 308 ms at 10,000 lines. Over about 150,000 characters of Markdown from **Source**, the cursor lands at the same share of the text, not on the same word.
- Tests changed on purpose: the rows of the browser checks and the unit tests that said the source takes the standard form after the pause now say that it takes it when the focus leaves.

### Settings

- New (user choice "search bar"): Settings has a **Search settings** box at the top. It filters the rows of every section while you type: Theme, Page setup (with **Fonts and colors** and **Indent guides**), Spelling, File storage, Hub connection, Offline copy, the keyboard shortcuts, and About. A section with no match hides, with its heading.
- The match: type several words in any order. A row shows when every word is in its label, its hint, an option of its list, or, for a shortcut, in its name or its keys. The case and the accents do not count, so `fönt SIZE` finds **Font size**. A row shows with its hint and its label. The title of the section and the heading above the row count as words of the row, so `page size` finds **Font size**. A match on a title shows the whole section. A match on a heading, for example **Indent guides**, shows its whole block.
- With text in the box, Settings shows every section that has a match in one list, and the list of sections on the left shows only those sections. A click on a section takes you to it, and the box keeps its text. With no match, the line `No setting matches "your words".` shows.
- Escape empties the box and keeps Settings open. With an empty box, Escape closes Settings, as before. **Clear** does the same as the first Escape, and it works with a tap on the iPad. A close of Settings, and an open at a named section, empty the box. `Mod+F` (Ctrl+F on Ubuntu) puts the caret in the box while Settings is open, and the find of the editor and the browser stay closed.
- A row that other code hides stays hidden under every query, for example **Language** in Spelling on macOS, and the toolbar theme list while a machine Color theme hides it. The search hides rows with its own class, and an empty box gives back every row as it was.
- The box has the label `Search settings`, and a text size of 16 px, so the iPad does not zoom. Typing in it runs no shortcut of the editor.
- Change: Tab and Shift+Tab always stay inside Settings. Before, Tab from the last text field left the dialog in Safari, because Safari skips buttons.

### Tooling

- `verify-source-browser` (new, 26 rows): the slow space in 7 shapes, Side by side, the blur, an edit in the editor pane, the six switch directions, a selection, the hard cases, a fold, the cost at 1,000, 5,000, and 10,000 lines, and the WebKit iPad profile. `verify-view-modes-browser` changes the row of the standard form (23 rows). `verify-desktop` has 2 new rows and 2 changed rows.
- `verify-blocks-browser` has new rows for Enter into a closed toggle, an open toggle, an empty body, the text after the cursor with one undo step, and Enter in a heading and a list item (33 rows). `verify-colors-browser` has new rows for the whole-block background, the hint of the menu, a toggle closed, open, and nested, Export, the source, a reload, a second client, replace and Default, `Mod+Shift+H`, print, the contrast in 14 themes, and a tap on the iPad (38 rows). `verify-desktop` has a row for a whole-block color and a toggle color, and the row of the typed toggle follows the new Enter. `capture-docs-screenshots` makes `block-colors.png` (62 results).
- Unit 32C: `verify-settings-browser` has 28 new rows for the search, in Chromium and in WebKit with the iPad Pro 11 profile (41 rows). `verify-page-browser` has 5 new rows (43 rows): 39 style changes with the line numbers of a code block and of the source (the row of 31A does not fire a `resize` event any more), the doubled divider space in 14 themes and at the ends of the sliders, in print and in Side by side, and in WebKit. `verify-desktop` has a row for the search in the Electron app, and 161 rows in all. `capture-docs-screenshots` shows the search box in 7 images (62 results).
- The unit tests: 1609 (sync 24, editor 1048, hub 357, desktop 180). Unit 32C adds 37 tests for the search rules and for the remeasure, and changes the 3 tests of the Tab rule.

## 1.2.1 - 2026-10-09

A small release of unit 31A, from the choices of the user after 1.2.0. The
code blocks use the code font of the theme. Bold stays in one piece around a
color. Page setup has a Marker gap, and this machine keeps the last color.

### Editor

- Change: the code blocks use the code font of the theme, the same font as inline code, with every list of Page setup at **Document theme**. Before, the lines and the line numbers of a code block used the plain monospace font of the browser. A **Code font** of Page setup still wins.
- Fix: bold, italic, strikethrough, a highlight, and a link stay in one piece around a text color or a background color in the saved Markdown. Before, a color and bold that started on the same word saved as `<span style="color: red">**x**</span> **bold**`. Now the file has `**<span style="color: red">x</span> bold**`. When a color and a format overlap and neither holds the other, the color span splits in two, and the format stays in one piece.
- New: **Marker gap** in Page setup, with **−** and **+**: 0.20 em to 1.00 em in steps of 0.05 em, for this machine. The default 0.30 em gives the look of 1.2.0. The gap applies to the dots, the numbers, the checkboxes, and the toggle arrows, and the guides and the fold arrows move with it. **Reset all** resets it.
- Change: this machine keeps the last color of `Mod+Shift+H` after a reload and a restart. It does not go to the other machines or into the document. **Reset all** of Page setup keeps it. With no last color, the key still does nothing.

### Tooling

- `verify-page-browser` has rows for the Marker gap at the default, at 0.20 em, and at 1.00 em in the three guide modes and in print, and for the code font in the 14 themes (38 rows).
- `verify-colors-browser` has rows for bold and a color typed in a real editor and for the stored last color, in Chromium and in the WebKit iPad profile (24 rows).
- `verify-desktop` has a row for the last color after a restart of the app (157 rows).

## 1.2.0 - 2026-10-08

The third release. It collects round 30, units 30A to 30D, since 1.1.0
(2026-10-06). The list markers sit on their lines, and the sliders of Page
setup have **−** and **+** buttons. The indent guides have options, and
`Mod+Enter` opens a toggle. `Tab` nests a block, Enter in a toggle title
makes a line after it, and a drag puts a block into a toggle. A move is
one undo step. Page setup has a Color theme and fonts, and the text can
have a color and a background color.

### Editor

- Fix: the dot of a list, the number, the checkbox, the arrow of a toggle block, and the fold arrow of a list item sit on the first line of their text at every font size and line spacing. Before, the dot sat 3 px low at 16 px and 17 px high at 24 px with line spacing 2.40.
- Fix: the text of a list item starts 0.3em after its marker, about one space. Before, it started 19 px after the dot at 16 px.
- New: a **−** and a **+** button beside each slider of Page setup. One press moves the slider one step, and a button is off at the end of the range.
- New: options of the indent guides in Page setup: **Guide mode** (**Under parent markers**, **Grid inside indents**, or **Page rulers**), **Color**, **Opacity**, **Max number of lines**, **Line thickness**, and **Line style**. They apply to the editor, the Markdown source, and code blocks. The defaults look as before, and the options of 1.1.0 keep working.
- New: `Mod+Enter` (Cmd+Enter on macOS, Ctrl+Enter on Ubuntu), like Notion. It opens or closes the toggle at the cursor, folds or unfolds a heading or a list item with sub-items, and ticks or unticks a task. In a table and in a code block, it keeps its own action. `Mod+Alt+Enter` stays.
- New: `Tab` moves the block at the cursor into the toggle block or the list right above it, and `Shift+Tab` moves it out one level. Backspace on an empty nested line moves it out one level. A selection moves every block in it. `Tab` under a plain paragraph or a heading does nothing.
- New: a drag with the block handle onto the title of a closed toggle puts the block at the end of its body. The toggle gets a frame while the block is over its title.
- Change: Enter in a toggle title makes a new line after the whole toggle, open or closed. The text after the cursor moves to that line. Before, Enter opened the toggle and went into its body.
- Change: Enter on an empty last line of a toggle body moves the line out, after the toggle.
- Fix: a fold store in the format of the builds before 1.1.0, for a document that was empty at the load, moved to the new format only with the first content, so the first new toggle block showed open one time. The store now moves to the new format when the document loads.
- Fix: in **Page rulers**, no line touches the first letter of a line of text. Before, the line at the left edge of the text touched each paragraph.
- Fix: the fold arrow of a nested list item, and of a list item in a toggle body, keeps clear of the guide lines. Before, it met the guide of its parent on the iPad, where the arrows always show.
- New: **Color theme**, **Text font**, and **Code font** in Page setup, for every document on this machine. Each list starts with **Document theme**, where the `theme:` line of the document decides, as before. A Color theme sets the colors of one of the 14 themes and keeps the fonts. The fonts come from the 14 themes, each with the fallback fonts of its theme for macOS, Ubuntu, and the iPad. A sample line shows each pick. The file does not change.
- Change: while Page setup sets the colors, the toolbar shows **Page setup:** and the name of the colors in the place of its theme list. The theme picker and **Settings**, then **Theme**, say the same. With every list at **Document theme**, the page looks exactly as before.
- Fix: a `Tab`, a `Shift+Tab`, a Backspace or Enter that moves a line out, Enter in a toggle title, `Mod+Enter`, and a drop of a block are undo steps of their own. Before, a `Tab` within half a second of typing went back with the typing on one `Mod+Z`.
- New: colored text and colored background, like Notion. **A** in the toolbar opens a menu with **Text color** and **Background color**, each with **Default** and 9 colors: gray, brown, orange, yellow, green, blue, purple, pink, and red. `Mod+Shift+H` applies the last color again, and `Mod+P` has a row for each color.
- The Markdown keeps each color as `<span style="color: blue">` or `<span style="background-color: yellow">`. Typora and Obsidian show the color, and GitHub shows the plain text. Other HTML stays as it is, byte for byte.
- x-editor shows a muted shade of each color for the theme of the page, or for the Color theme of Page setup, with readable contrast on all 14 themes. A print uses shades that read on white.
- Change: the gaps between the toolbar buttons are 1 px, down from 2 px, so the new button fits and the toolbar keeps one row at 1200 px.

### Tooling

- New real browser check `verify-page-browser` (16 rows) in Chromium and in the WebKit iPad profile. It measures each list marker on its line in all 14 themes and at font sizes 12 to 24 px.
- `verify-desktop` has a new row for the **+** button and the dots of a list (152 rows), and two rows for `Mod+Enter` and `Tab` (154 rows).
- `verify-blocks-browser` has new rows for `Mod+Enter`, Enter in a toggle title, `Tab`, `Shift+Tab`, Backspace and Enter on an empty nested line, the undo of a move, the keys of a table, a code block, and the link list, the drag onto a toggle, the load of an old fold store, and the keys on the iPad (29 rows). `verify-page-browser` measures the page rulers and the fold arrows of nested items (20 rows). `verify-tags-browser` checks `Tab` in the tag list.
- The checks and the About test read the version from the `package.json` files, so a release needs no edit of a check.
- `verify-page-browser` has 9 new rows for the Color theme, the Text font, and the Code font, in Chromium and in the WebKit iPad profile (29 rows). `verify-blocks-browser` checks the undo of a `Tab` and a `Shift+Tab` right after typing (30 rows). `verify-desktop` has a row for the three lists in the desktop app (155 rows).
- New real browser check `verify-colors-browser` (21 rows) for colored text in Chromium and in the WebKit iPad profile with touch. `verify-desktop` has a row for colored text (156 rows), checks the new theme variable, and prints the exit and close events of the app before a FATAL line.
- `capture-docs-screenshots` makes `colors.png` and `page-setup-fonts.png`, the whole **Fonts and colors** block of Page setup.

## 1.1.0 - 2026-10-06

The second release. It collects the work of more than 90 commits since
1.0.0 (2026-09-28), in units 26A to 29A. Every item of the 1.0.0 roadmap
is in this release.

### File storage

- New: one **Files** table for every file. The pinned **Files** row at the top of the document list opens it in place of the document.
- Drag files onto the table, or click **Upload files**. The desktop app uploads each file to the folder `x-editor files` of your Google Drive, with a progress bar on the row. The limit is 100 MB for each file, and the app refuses a larger file before the upload starts.
- Each row has **Copy link**, **Insert**, **Open in browser**, **Download**, and **Remove**. **Remove** moves the file to the Drive trash, with **Undo** for 7 seconds.
- **Insert** adds a link chip for a file and an image for an image file. The Markdown keeps the Drive address, so an export keeps working links.
- The rows sync to every machine through the hub, in the reserved `__files` room.
- A new Settings section, **File storage**: **Log in**, **Log out**, **Log in again** after Google ends a login, the folder link, the limit, and the image cache with **Clear cache**.
- Each desktop app logs in to Google one time with the `drive.file` scope, and keeps the token, encrypted when the system has a key store. **Log out** deletes the Google login of this machine only, and sends no request to Google.
- In a browser, the table and the chips show and the links open. Upload, Download, Remove, and the images say that they need the desktop app.
- An upload of another machine with no progress for more than 15 minutes shows as `Stalled on <machine>`, with **Remove**.
- Each upload batch checks the folder `x-editor files` again. A folder in the Drive trash gets a new folder, and two machines that make the folder at the same time keep the same folder.
- The desktop app writes `drive-login-status.json` into its user data folder: the login state, the account, the protection of the token, and the result of a token check at each start. The file holds no secret. `node scripts/check-drive-login.mjs` prints that state for the three machines.

### iPad web app

- New: **Act as hub** can serve x-editor to an iPad on the same Wi-Fi, as a Home Screen web app. It needs no App Store app and no Apple developer account.
- A second hub port, 17018, serves `https` and `wss` on one origin. The desktops keep plain `ws` on port 17017. The second port starts only with a certificate in `ipad-tls` of the user data folder.
- New: `node scripts/ipad-cert.mjs` makes the certificate with mkcert. It never runs `mkcert -install`, and it never reads the CA key. The setup page `http://<hub>:17017/ipad-setup` gives the CA certificate and the steps for iPadOS 26.
- A service worker keeps the app shell, so the app starts from the Home Screen icon with no hub. The offline copy of every document runs on the iPad too. An image that the web app showed once shows again with no hub (up to 200 MB).
- The Files table on the iPad uploads, downloads, and removes through the hub, with the Google login of the hub machine.
- The **Search and commands** row at the top of the document list opens `Mod+P` on a touch screen. Links, tags, and folds have buttons or arrows for touch.
- Every change of the editor reaches the iPad web app with the next build of the hub.

### Editor

- New: three view modes. **Editor** shows the editor only, **Source** shows the Markdown in one editable text column, and **Side by side** shows both, and both are editable. The switch sits at the right end of the toolbar, and `Mod+Shift+E` moves to the next mode. The mode is a setting of each machine and each iPad.
- Type Markdown in the source. After a pause of 0.6 seconds, the document takes the change, and the source shows the standard form of the Markdown. Markdown that the editor has no place for stays in the source with a note.
- New: folds. An arrow left of a heading folds the blocks below it, up to the next heading of the same or a higher level. A list item with sub-items folds its sub-items. `Mod+Alt+Enter` folds or unfolds the block at the cursor. The folds belong to each machine and each document, and never change the document.
- New: the toggle block, a title line and a body that opens and closes. Insert it with **Toggle** in the `/` menu, with `>> ` at the start of an empty line, or with **Insert toggle block**. Its Markdown is `<details>` with `<summary>`.
- Change (user choice "New toggle starts closed", unit 29A): a new toggle block starts closed, with the cursor in its title. Enter in the title opens it and puts the cursor in the body. A toggle block from an import, a paste, or another machine starts closed too. The fold store of each document moves to a new format, and a toggle that was open before the update stays open.
- New: indent guides in nested lists, in toggle blocks, in code blocks, and in the Markdown source, with **Show indent guides**, **Guide step**, and **Guides in nested lists** in Settings.
- New: the Settings section **Page setup**, for each machine and all documents: page width, side margins, font size, line spacing, paragraph spacing, and letter spacing.
- New: tags. Type `#tag` in the text. Each tag shows as a chip, `Mod+P` then `#` lists every tag, and `Mod+click` on a tag lists the documents with it.
- New: links between documents. Type `[[` to pick a document. The link goes to the id of the document, so a rename never breaks it. The **Linked from** panel below each document lists the documents that link to it.
- Changed: a link opens with Cmd+click on macOS and the iPad, and with Ctrl+click on Ubuntu. A plain click puts the cursor in the link text. With the cursor in a link, an **Open** button shows next to it.
- The line numbers sit about 8 px left of the first letter of each block, and Settings has **Left margin: Normal or Minimal**. The line numbers hide the rows of the hidden blocks of a fold.
- Removed: the read-only source pane and its command **Toggle Markdown source**. The **Source** and **Side by side** modes replace it.
- The app loads about 225 kB more JavaScript at startup (86 kB gzip), for the Markdown language of CodeMirror.

### Documents and organization

- New: custom groups in the document list, like folders. Create, rename, collapse, reorder with a drag of the group header, and delete a group after a confirmation. A group delete moves its documents to **Ungrouped** and deletes no document. The groups sync to every machine and the iPad.
- New: templates. Mark a document as a template, then use **New from template**. `{{date}}`, `{{time}}`, and `{{title}}` get their values, and every format stays.
- New: **Open today's note** and `Mod+Shift+D` open the daily note of today, for example `2026-10-05 Monday`. A template named `Daily` gives its start text.
- New: version history. The hub keeps old versions of each document: one for each 10 minutes for 1 day, one for each hour for 7 days, and one for each day for 90 days, at most 500 MB in total. **Show version history** lists them, marks the changes in green and red, and **Restore this version** saves the document as a version first.
- New hub routes: `GET /versions/<room>`, `GET /versions/<room>/<id>`, and `POST /versions/<room>`. New variable: `X_EDITOR_VERSION_GAP_MS`.
- `Mod+P` opens one list: the commands, the documents by title, and the text matches. When the typed text matches a title, the documents come first. A leading `>` keeps the commands only. Every feature has a command, and a unit test fails when a feature or a key has no command.
- New: **Export as PDF** in the palette, and **File**, **Export as PDF…** in the desktop app. The desktop app saves a PDF with a Save dialog. A browser and the iPad web app open the print sheet. Folds and closed toggle blocks print open, and every theme prints dark text on white.
- New: one Settings dialog with the sections **Hub connection**, **Theme**, **Page setup**, **Offline copy**, **File storage**, **Spelling** (desktop app), **Keyboard shortcuts**, and **About**. Open it with the gear (⚙), with `Mod+,`, or from the menu of the desktop app.
- A trash restore and the undo of a delete keep the group, the template mark, the daily date, and the old ids of the document, so the old links still open it.

### Desktop

- New: the desktop app opens a `.md` or `.markdown` file from Finder (macOS) or from the file manager (Ubuntu), with **Open With**. The file becomes a new document, and the file does not change. The same unchanged file opens the same document again.
- x-editor is an **Alternate** app for Markdown files on macOS, so the default app does not change. On Ubuntu, `pnpm install-fleet` writes `MimeType=text/markdown;` and `%F` into the desktop entry.
- Fix (user choice "Restore GNOME Text Editor", unit 29A): the 28D install made x-editor the default app for Markdown files on Ubuntu. `pnpm install-fleet` now reads the default before and after it writes the desktop entry, and puts the old default back with `xdg-mime default`. An install with `--dest` only reads the default. A new install row on Ubuntu, **Default app for .md files kept**, names the default before and after.
- The app now runs once for each user data folder. A second start gives its files to the running app and quits.
- New: a right-click menu, with up to 5 spelling suggestions and **Add to dictionary** on a misspelled word, **Open link** and **Copy link address** on a link, and the edit commands. Code blocks, inline code, and the Markdown source show no red lines. The Settings section **Spelling** turns the spellcheck on or off for each machine.
- The desktop app menu has no Help menu. The Help menu of the default Electron menu opened the web site of Electron.
- `pnpm install-fleet` writes the Google OAuth client file `google-oauth-client.json` into the user data folder of each installed app, from the `.env` file of this Mac, and checks in a launch row that the app reads it.

### Fixes

- "Cant delete the `>` block": Backspace at the start of a quote line now lifts the line out of the quote.
- Export, the source, its **Copy** button, and a copy out of the editor wrote `<br />` for each empty line. They now write a plain empty line, and two or more empty lines in a row become one blank line.
- Enter on a text match of `Mod+P` now selects the word also in a document with a list.
- The link mark drew a link with an unknown address as `<a href="">`. A document link now keeps its address. Every other address still goes through the sanitizer of Milkdown.
- An upload goes on after its session ends during a retry. **Log out** during a token refresh no longer leaves a token file behind. A local request with a wrong `state` during the Google login gets a 400.
- Each answer of the image scheme `x-editor-file` has `content-security-policy: default-src 'none'; sandbox` and `x-content-type-options: nosniff`. The File storage channels answer only the app page of the main window.
- The launch check of `pnpm install-fleet` now turns on its console listeners only after the first load, so the initial empty document of the window gives no false preload error.
- The quit row of the launch check waits 30 s on the clock. On macOS, a quit of more than 5 s keeps a 3 s stack sample of the main process.
- Five checks that failed once in earlier runs now wait for the state that they read: the desktop unit test "shows Log in again after invalid_grant", and the `verify-desktop` rows of the tags, **Retry now**, and "Typing and backspace work", and the console rule of `verify-links-browser`.

### Tooling

- `pnpm verify-desktop`: 151 rows (56 in 1.0.0).
- New real browser checks, each in Chromium and in the WebKit iPad profile: `verify-ipad-browser` (15 rows), `verify-line-numbers-browser` (31), `verify-versions-browser` (12), `verify-links-browser` (17), `verify-groups-browser` (17), `verify-tags-browser` (17), `verify-view-modes-browser` (23), `verify-blocks-browser` (20), `verify-print-browser` (14), and `verify-files-browser`.
- New: `node scripts/verify-drive-files.mjs`, the check of the real Drive, with a second login of the same account.
- `pnpm install-fleet-harness`: 63 tests with fake machines.
- 1,337 unit tests (808 in 1.0.0).

### Known limits

- A pasted image file is refused, because a pasted image does not sync. Drag the image file onto the Files table, and insert it from there.
- Log in and Log out of File storage need the desktop app.
- On Ubuntu with no keyring, the Google token of File storage has no encryption. Only its file mode (600) protects it.
- While the Google Cloud project of the OAuth client is in Testing mode, Google ends each login of File storage after 7 days.
- No pairing for the iPad web app: any device on the Wi-Fi that trusts the certificate can read the documents and upload into Drive.
- The version history needs a connection to the hub. A restore changes the text of the document only.
- A link keeps the title of the time you inserted it.
- A fold finds its block again by the text of the block. A fold of a heading that another machine renamed opens.
- The title of a toggle block is plain text. An older build of the app does not know the toggle block.
- An empty line in the text exports as a plain empty line, and two or more empty lines in a row export as one blank line.
- On Ubuntu, the spellcheck needs one download of the dictionary from Google.
- The Ubuntu AppImage runs without the Chromium sandbox on Ubuntu 24.04 defaults.
- On Ubuntu, when no app was the default for Markdown files before the install, x-editor shows as the default app. The install row is then a WARN.
- The macOS app is not signed or notarized. The Ubuntu AppImage is not signed.
- No auto-update. Use `pnpm install-fleet`, or build again.
- A new machine adds one empty `Untitled` document to the shared list at its first start.

## 1.0.0 - 2026-09-28

The first release. It collects the work of more than 150 commits since
2026-09-14.

### Editor

- Markdown editor on Milkdown Crepe, with a restricted toolbar and Markdown shortcuts.
- Headings, bullet, ordered, and task lists, quotes, code blocks, tables, horizontal rules, highlight, links, and images from a web address.
- Inline forms for a link and an image, in place of a browser prompt.
- A pasted or dropped image file is refused with a message, because image files do not sync yet.
- 14 document themes, and a theme picker with a live preview that never writes to the document. The chrome of the app follows the theme.
- Find and replace, a live word count, and a document outline.
- A line numbers toggle for the document, the source pane, and the code blocks.
- A read-only Markdown source pane.
- Focus mode.
- A large title field above the text.
- Paste as plain text, and a Copy button on each code block.
- A save indicator for the local copy.

### Documents

- A document list with new, rename in place, pin, and delete.
- A delete runs at once, with Undo in a message for 7 seconds.
- A hub Trash that keeps a deleted document for 30 days, with a Trash dialog and a restore as a new document.
- A command palette with every toolbar command and the app commands.
- Quick open that searches the titles and the text of every document, with a snippet of the match.
- **About x-editor** in the command palette, with the version and the hub state.
- Import and export of `.md` files, with the theme in the frontmatter.
- The whole title of a document shows on the first line of its row in the list.

### Sync and hub

- Real-time sync with Yjs through a WebSocket hub on the local network, with live cursors.
- A connection panel that explains the state, with **Retry now**.
- Hub discovery on the local network, and **Act as hub** in the desktop app.
- An origin allowlist for every hub connection and request.
- The hub unloads a room 10 seconds after its last client leaves.
- The hub refuses a room name that it deleted (close code 4404).
- A delete waits in a queue until the undo ends and the hub answers. The hub keeps a room that changed after the delete.

### Storage

- A local IndexedDB copy of each document, with a journal for edits that are not yet stored when the page reloads.
- A background copy of every document to every machine, for work with no network.
- An optional Google Drive `appDataFolder` tier with a per-device chunk log and compaction, off unless `X_EDITOR_DRIVE=1`.

### Desktop

- An Electron shell for macOS and Ubuntu, with the native clipboard.
- An app icon and a Linux desktop entry.
- The app remembers the size and the position of its window.
- A macOS DMG for arm64 and a Linux AppImage for x64.

### Tooling

- `pnpm verify-desktop`: an end-to-end check of the Electron app (56 rows).
- `pnpm verify-fleet`: a check of three machines over SSH, with gathered logs (46 rows).
- `pnpm verify-appimage`: a build and launch check of the AppImage on Ubuntu (29 rows).
- `pnpm install-fleet`: a build and install of the packaged app on each machine, with one backup and a launch check.
  - The Ubuntu sandbox row is a WARN, not a FAIL, when the AppImage start script turned the sandbox off.
  - A build that fails with a network error retries one time after 10 s.
- Harnesses with fake machines for Ctrl+C and for `install-fleet`.
- Real browser checks of the Trash, the offline copy, and the search, and a script that makes the documentation screenshots.
- 808 unit tests.

### Known limits

- A pasted image file is refused, because image files do not sync yet.
- The Ubuntu AppImage runs without the Chromium sandbox on Ubuntu 24.04 defaults.
- A queued delete made offline does not see an offline edit that only removed text.
- Offline edits in a document that is then deleted do not reach the Trash. The Trash holds the hub copy.
- Drive compaction assumes a single writer.
- The Drive copy is not encrypted.
- The macOS app is not signed or notarized. The Ubuntu AppImage is not signed.
- No auto-update. Use `pnpm install-fleet`, or build again.
- A new machine adds one empty `Untitled` document to the shared list at its first start.

## Roadmap

- Every item of the 1.0.0 roadmap is in 1.1.0: S4 hub version snapshots, W3 document links and backlinks, O3 tags, W2 daily note and templates, D3 open a `.md` file from Finder, D4 PDF export, and D2 spellcheck menu.
- No new item is planned yet.
