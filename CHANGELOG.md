# Changelog

## Unreleased

### Toggle blocks start closed (unit 29A)

- Change (user choice "New toggle starts closed"): a new toggle block starts closed, with the cursor in its title. Enter in the title opens it and puts the cursor in the body. A toggle block from an import, a paste, or another machine starts closed too.
- The fold store of each document moves to a new format, which holds the open toggles. A toggle that was open before the update stays open, and a closed one stays closed.
- 1 row more in `node scripts/verify-blocks-browser.mjs` (20 rows), and 2 rows more in `pnpm verify-desktop` (151 rows).

### The default app for Markdown files on Ubuntu (unit 29A)

- Fix (user choice "Restore GNOME Text Editor"): the 28D install made x-editor the default app for Markdown files on Ubuntu. `pnpm install-fleet` now reads the default before and after it writes the desktop entry, and puts the old default back with `xdg-mime default`. x-editor stays in **Open With**. An install with `--dest` only reads the default.
- A new install row on Ubuntu: **Default app for .md files kept**, with the default before and after. A WARN when no app was the default before, and a SKIP when the machine has no `xdg-mime`.

### Open a Markdown file from Finder, Export as PDF, and Spelling (unit 28D)

- New (user choice D3 "open .md from Finder"): the desktop app opens a `.md` or `.markdown` file from Finder (macOS) or from the file manager (Ubuntu), with **Open With**. The file becomes a new document with the file name as its title, and a notice says that changes stay in x-editor and do not change the file. The same unchanged file opens the same document again. x-editor is an **Alternate** app for Markdown files on macOS, so the default app does not change.
- The app now runs once for each user data folder. A second start gives its files to the running app, which comes to the front, and quits.
- On Ubuntu, `pnpm install-fleet` writes `MimeType=text/markdown;` and `%F` into the desktop entry, and updates the MIME cache of its folder.
- New (user choice D4 "PDF export", and "iPad print sheet" for the iPad): **Export as PDF** in the palette, and **File**, **Export as PDF…** in the desktop app. The desktop app saves a PDF with a Save dialog. A browser and the iPad web app open the print sheet. Only the title and the document print. Folds and closed toggle blocks print open, Page setup applies, and every theme prints dark text on white. Letter or A4 follows the region of the system, with margins of 2 cm.
- New (user choice D2 "spellcheck menu"): a right-click menu in the desktop app, with up to 5 spelling suggestions and **Add to dictionary** on a misspelled word, **Open link** and **Copy link address** on a link, and **Cut**, **Copy**, **Paste**, **Paste as plain text**, and **Select all**. Code blocks, inline code, and the Markdown source show no red lines. The Settings section **Spelling** turns the spellcheck on or off for each machine, and on Ubuntu picks the language. New palette commands: **Export as PDF**, **Turn spellcheck on or off**, and **Settings: Spelling**.
- Fix: the launch check of `pnpm install-fleet` failed once under a heavy load with two Electron preload errors from the initial empty document of the window. The probe now turns on its console listeners only after the first load, and the launch rows name the preload bridges of the real page.
- 17 screenshots that still showed the toolbar from before unit 28B now show the view switch. New screenshot: `print-preview.png`.
- New checks: `node scripts/verify-print-browser.mjs` (14 rows, Chromium and the WebKit iPad profile), and 12 rows more in `pnpm verify-desktop` (149 rows).

### Folds, toggle blocks, indent guides, and Page setup (unit 28C)

- New (user request: "Foldable block (like notion)", user choice "Add a Toggle block too"): folds. An arrow left of a heading folds the blocks below it, up to the next heading of the same or a higher level. A list item with sub-items folds its sub-items. A marker after the first line shows the number of hidden blocks or items. On the iPad, the arrows always show.
- The folds belong to each machine and each document, and stay after a restart. They never change the document, the Markdown, or the other machines. Export, Copy, and print hold every block.
- The cursor never goes into a hidden block. A search match, a find match, **Go to heading**, a link, or a tag inside a fold opens the fold.
- `Mod+Alt+Enter` folds or unfolds the block at the cursor. New palette commands: **Fold or unfold the block at the cursor**, **Fold all headings**, **Unfold all**, and **Insert toggle block**.
- New: the toggle block, a title line and a body that opens and closes. Insert it with **Toggle** in the `/` menu or the **+** of the block handle, with `>> ` at the start of an empty line, or with **Insert toggle block**. Enter in the title goes into the body. Backspace at the start of an empty title keeps the body as normal blocks. A new toggle starts open, and the open state belongs to each machine.
- The Markdown of a toggle block is `<details>`, `<summary>Title</summary>`, a blank line, the body, a blank line, and `</details>`. An import of that Markdown, and the Markdown source, give a toggle block again.
- New (user choice "just make it configurable (default: every tab (4 spaces)), Nested lists"): indent guides. A thin line goes down from the marker of each list item along its nested list, and along the body of a toggle block. In the Markdown source and in code blocks, a guide goes at every step of 4 spaces. Settings has **Show indent guides**, **Guide step**, and **Guides in nested lists**, all on and 4 spaces by default. New palette command: **Show indent guides** or **Hide indent guides**.
- New (user choice "Each machine, all docs"): the Settings section **Page setup**, with page width (or full width), side margins, font size, line spacing, paragraph spacing, and letter spacing. Each field shows its value and has **Reset**. **Reset all** gives the look of the theme back. New palette commands: **Open page setup** and **Reset page setup**.
- The line numbers hide the rows of the hidden blocks and keep the numbers of the other blocks.
- Fix of three checks that failed once in earlier runs: the `verify-desktop` tag row now waits up to 25 seconds for the tag index of the second document. The **Retry now** row waits until the button is the top element at its centre, fails when the list of found hubs covers it, and tries again when an automatic attempt reconnects first. `verify-links-browser` counts only the 412 of a retried hub delete as a known console error.
- New checks: `node scripts/verify-blocks-browser.mjs` (19 rows, Chromium and the WebKit iPad profile), and 7 rows more in `pnpm verify-desktop` (137 rows).

### View modes: Editor, Source, and Side by side (unit 28B)

- New (user request: "Cant change mode to markdown source (need 3 mode (source, editor, side-by-side))"): three view modes. **Editor** shows the editor only. **Source** shows the Markdown of the document in one editable text column. **Side by side** shows the source on the left and the editor on the right, and both are editable.
- The switch sits at the right end of the toolbar, with three parts: ¶ Editor, M↓ Source, and ◫ Side by side. Point at a part to see its name. `Mod+Shift+E` moves to the next mode. New palette commands: **View: Editor**, **View: Source**, **View: Side by side**, **View: Next mode**, and **Copy the document as Markdown**.
- The mode is a setting of each machine and each iPad, for all documents. It stays after a restart. The first mode is **Editor**.
- Type Markdown in the source. After a pause of 0.6 seconds, the document takes the change, and the source shows the standard form of the Markdown where it differs, for example `* item` for `+ item`. The cursor stays in its place. An edit from the editor or from another machine shows in the source. When it arrives while you type, the source keeps both texts.
- Undo in the source undoes only what you typed in the source, and undo in the editor only what you typed in the editor.
- Markdown that the editor has no place for, for example a link reference definition, stays in the source with a note above it. The document does not get that text.
- In Source mode, the formatting buttons are off, `Mod+F` searches the source, and **Go to heading** puts the cursor on the heading line.
- In a window narrower than 680 pixels for the editor area, for example an iPad in portrait, **Side by side** puts the source above the editor.
- Removed: the read-only source pane, its **M↓** button, and its command **Toggle Markdown source**. Its **Copy** button is now above the source, and `Mod+Shift+E` now moves to the next mode. A machine with the pane open starts in **Side by side** once.
- Changed: focus mode keeps the view mode. Before, it hid the source pane.
- The app loads about 225 kB more JavaScript at startup (86 kB gzip), for the Markdown language of CodeMirror.
- Fix: the `verify-desktop` row "Typing and backspace work" read the text right after the third Backspace, and failed once. It now waits up to 2 seconds for the text.
- New checks: `node scripts/verify-view-modes-browser.mjs` (23 rows, Chromium and the WebKit iPad profile), and 9 rows more in `pnpm verify-desktop` (130 rows).

### Tags, Cmd+click links, group delete and drag, and two fixes (unit 28A)

- New: tags. Type `#tag` in the text, the same form as in Obsidian. A tag starts with `#` and a letter, and can hold letters of every language, digits, `-`, `_`, and `/` (nested tags such as `#project/x`). `#Work` and `#work` are one tag. A `#` in code, in a link, in a web address, or after a letter makes no tag.
- Each tag shows as a chip. `Mod+click` on a chip, or **Show** next to a tag at the cursor, lists the documents with the tag. `Mod+P` with `#` first lists every tag with its number of documents. Typing `#` and a letter offers the known tags. New palette commands: **Show tags** and **Show documents with a tag**. The tags come from the offline copy of every document on this machine.
- **Export Markdown** keeps a tag as `#tag`, also at the start of a line.
- Changed (user choice): a link opens with Cmd+click on macOS and the iPad, and with Ctrl+click on Ubuntu. A plain click puts the cursor in the link text, so you can edit it. With the cursor in a link, an **Open** button shows next to it, for the iPad. The tooltip of a link says `Cmd+click to open`. The same rule holds for a document link, a web link, and a file chip.
- Changed (user choice): ✕ on a group header and **Delete group: <name>** ask first, in a dialog that names the group and the number of documents that move to **Ungrouped**. **Cancel** has the focus, and Escape keeps the group.
- New (user choice): drag a group header above or below another group header to reorder the groups. A line shows where the group goes. A reorder now writes the order of the moved group only, so two machines that reorder at the same time keep both moves and end with one order.
- Fix: "Cant delete the `>` block". Backspace at the start of a quote line now lifts the line out of the quote. Before, Backspace did nothing in a quote at the top of a document, and joined a quote line into the line before it elsewhere.
- Fix: Export, the source pane, its **Copy** button, and a copy out of the editor wrote `<br />` for each empty line. They now write a plain empty line, and two or more empty lines in a row become one blank line. A file with `<br />` lines still imports with its empty lines.
- New checks: `node scripts/verify-tags-browser.mjs` (17 rows, Chromium and the WebKit iPad profile), 10 rows more in `pnpm verify-desktop` (122 rows), and 2 rows more in `node scripts/verify-groups-browser.mjs` (17 rows).

### Groups, templates, and the daily note (unit 27D)

- New: custom groups in the document list, like folders. **New group** below the list adds one. A group header collapses and opens the group, and has buttons to rename (✎), move (↑ ↓), and delete (✕) the group. The groups sync to every machine and the iPad.
- The list now shows **Pinned**, each group, **Templates**, and **Ungrouped**. A pinned document shows in **Pinned** only, with the name of its group. With no group and no template, the list has no headers.
- Move a document with a drag onto a group header, with **Move** under the document (a list of the places, also on the iPad), or with `Mod+P`. A group delete moves its documents to **Ungrouped** and deletes no document. The collapse of a group belongs to each machine.
- New: **Template** under a document marks it as a template. **New from template** in `Mod+P` copies the template with every format into a new document, and fills `{{date}}`, `{{time}}`, and `{{title}}`.
- New: **Open today's note** and `Mod+Shift+D` open the daily note of today, for example `2026-10-05 Monday`. Each call of the day opens the same note, on every machine. A template named `Daily` gives its start text.
- New palette commands: **Open today's note**, **New from template**, **New from template: <name>**, **Mark as template** and **Unmark as template**, **New group**, **Move to group...**, **Move to group: <name>**, **Move out of group**, **Rename group: <name>**, **Delete group: <name>**, **Move group up: <name>**, **Move group down: <name>**, **Collapse all groups**, and **Expand all groups**.
- A row of the document list now shows the time on the line of the title, and its buttons on a second line.
- The delete, the hub trash, and a restore keep the group, the template mark, and the daily date. A restored document goes back into its group when the group still exists.
- At start, a document that is not a template opens before a template. After a delete of the open document, the next document comes from the same group when the list has no pin.
- Fix: the desktop unit test "shows Log in again after invalid_grant" failed at random, because the status event of the Drive client comes after a read on disk. The test now waits for the event.
- New checks: `node scripts/verify-groups-browser.mjs` (15 rows, Chromium and the WebKit iPad profile), and 13 rows in `pnpm verify-desktop` (112 rows).

### Links between documents (unit 27C)

- New: type `[[` in the text to pick another document. A list opens at the cursor. Typing filters it by title, the arrow keys move, Enter inserts the link, and Escape closes the list and keeps the typed text. The list has no row for the open document.
- A link is a normal Markdown link with the title as its text: `[Title](x-editor://doc/<id>)`. It goes to the id, so a rename never breaks it. The link text stays as you inserted it.
- A click on a link opens the document in the same window, in the desktop app, in a browser, and in the iPad web app. The window never navigates, and no system browser opens.
- New: the **Linked from** panel below each document lists the documents that link to it, with the text around the link. A click on a row opens that document and selects the link. The panel hides when no document links here. It follows the offline copy of every document on this machine, and the edits of the open document.
- A link to a deleted document shows muted, with a dashed underline and a line through. A click on it shows that the document was deleted, and offers no destructive action.
- A trash restore and the undo of a delete give a document a new id. The index entry now keeps the old ids (`formerIds`), so the old links still open the document. The hub trash keeps them too, and a restore answers with `formerRoom` and `formerIds`.
- New palette commands: **Insert link to a document**, **Open the linked document at the cursor**, and **Show linked documents**.
- **Export Markdown** and the **Copy** button of the source pane write a document link as its title only. The source pane shows the stored link. Web links and Drive file links stay as they were.
- Fix: the link mark drew a link with an unknown address as `<a href="">`. A document link now keeps its address in the page. Every other address still goes through the sanitizer of Milkdown.
- New checks: `node scripts/verify-links-browser.mjs` (17 rows, Chromium and the WebKit iPad profile), and 8 rows in `pnpm verify-desktop` (99 rows).

### Version history (unit 27B)

- New: the hub keeps old versions of each document. Run **Show version history** from `Mod+P` to see them.
- The hub saves a version 10 minutes after the first change since the last version, when a changed document leaves the memory of the hub, when the hub closes, and before a restore. A document with no change gets no new version.
- The hub keeps one version for each 10 minutes for 1 day, one for each hour for 7 days, and one for each day for 90 days. All versions together take at most 500 MB, and the oldest go first.
- The History dialog lists the versions, newest first, with the time, the reason, and the length of the text. A click shows the text of the version. Green marks text added since that version, and red marks text removed since that version, in every theme.
- **Restore this version** first saves the document as a version, **Before a restore**, then puts the old text back as one edit that syncs to every machine. To undo the restore, restore that version.
- The versions stay on the disk of the hub machine. Google Drive storage does not hold them. A restore from the Trash keeps the history of the document.
- New hub routes: `GET /versions/<room>`, `GET /versions/<room>/<id>`, and `POST /versions/<room>`, with the origin rule of the Trash. New variable: `X_EDITOR_VERSION_GAP_MS`.
- `Mod+P`: when the typed text matches a document title, the documents now come before the commands. Before, `doc` showed 19 theme commands first.
- Fix: Enter on a text match of `Mod+P` now selects the word also in a document with a list. Before, the list item view of Crepe put the cursor back to the start of the document one frame later.
- README: the iPad upload line in "Known limits" now says what the iPad can do.
- New checks: `node scripts/verify-versions-browser.mjs` (12 rows, Chromium and the WebKit iPad profile), 5 rows in `pnpm verify-desktop` (91 rows), and the selection of the word in `node scripts/verify-line-numbers-browser.mjs`.

### Line numbers, the left margin, and one list on Cmd+P (unit 27A)

- Each line number now sits about 8 px left of the first letter of its block, in place of about 98 px. The text does not move when the numbers turn on. The block handle shows left of the numbers.
- The numbers are larger (0.8rem, was 0.7rem). The number of the block with the cursor shows in the text colour, and the other numbers are dimmer, in every theme.
- New: **Left margin: Normal or Minimal** in Settings, Theme, for this machine only. Minimal makes the strip left of the text only as wide as the numbers. The block handle then shows over the numbers, with its two buttons one above the other.
- `Mod+P` opens one list: the commands, then the documents by title, then the text matches. A leading `>` keeps the commands only. `Mod+Shift+P` opens the same list with `>` typed. Each command shows its key.
- New: the **Search and commands** row at the top of the document list opens the same list, for the iPad.
- Every feature now has a command in the list, for example **Open the Trash**, **Rename this document**, **Delete this document**, one command for each Settings section, **Connect to the hub**, **Disconnect from the hub**, **Upload files to File storage**, **Insert file**, **Download file**, and **Remove file** for each file, **Go to heading** for each heading, and **Collapse or expand the outline**. A unit test fails when a feature or a key has no command.
- iPad: **Remove** in the Files table now moves the file to the Drive trash through the hub machine, with **Undo**.
- iPad: an image that the web app showed once shows again with no hub. The service worker keeps up to 200 MB of images, and drops the oldest first.
- `node scripts/ipad-cert.mjs` refuses a mkcert CAROOT inside the repository. On macOS, with `XDG_DATA_HOME` inside the repository and no CAROOT, it uses `$HOME/Library/Application Support/mkcert`.
- New checks: `node scripts/verify-line-numbers-browser.mjs` (31 rows), 5 rows in `pnpm verify-desktop` (86 rows), and 3 rows in `node scripts/verify-ipad-browser.mjs` (15 rows).

### iPad web app (unit 26C-1)

- **Act as hub** can serve x-editor to an iPad on the same Wi-Fi, as a Home Screen web app. It needs no App Store app and no Apple developer account.
- A second hub port, 17018, serves `https` and `wss` on one origin. The desktops keep plain `ws` on port 17017.
- The second port starts only with a certificate in `ipad-tls` of the user data folder. With no certificate, a busy port, or no editor files, Settings, Hub connection, shows the reason, and port 17017 keeps working.
- New: `node scripts/ipad-cert.mjs` makes the certificate with mkcert, for `my-mac.local`, `192.0.2.14`, and `localhost`. It never runs `mkcert -install`, and it never reads the CA key. The files get mode 600.
- New: the setup page `http://<hub>:17017/ipad-setup` gives the CA certificate and the steps for iPadOS 26.
- Settings, Hub connection, shows the state of the iPad web app, the setup page, and the end date of the certificate.
- The web app uses its own origin as the hub address. A service worker keeps the app shell, so the app starts from the Home Screen icon with no hub. The offline copy of every document runs on the iPad too.
- The Files table on the iPad uploads through the hub, with progress, and the desktop app of the hub uploads each file with its own Google login. Insert, Download, and the images work on the iPad. The 100 MB limit applies on the iPad and on the hub.
- No pairing: any device on the Wi-Fi that trusts the certificate can read the documents and upload into Drive.
- New checks: `node scripts/verify-ipad-browser.mjs` (Playwright WebKit with an iPad profile, 12 rows), and 5 rows in `pnpm verify-desktop` (81 rows).

### Files

- One **Files** table for every file. The pinned **Files** row at the top of the document list opens it in place of the document.
- Drag files onto the table, or click **Upload files**. The desktop app uploads each file to the folder `x-editor files` of your Google Drive, with a progress bar on the row.
- The limit is 100 MB for each file. The app refuses a larger file before the upload starts.
- Each row has **Copy link**, **Insert**, **Open in browser**, **Download**, and **Remove**. **Remove** moves the file to the Drive trash, with **Undo** for 7 seconds.
- **Insert** adds a link chip for a file and an image for an image file. The Markdown keeps the Drive address, so an export keeps working links.
- The rows sync to every machine through the hub, in the reserved `__files` room.
- A new Settings section, **File storage**: **Log in**, **Log out**, **Log in again** after Google ends a login, the folder link, the limit, and the image cache with **Clear cache**.
- **Log out** deletes the Google login of this machine only, and sends no request to Google. The other machines stay logged in. Settings says so next to the button. To remove the access of x-editor on all machines, open your Google Account, then **Security**, then **Your connections to third-party apps and services** (https://myaccount.google.com/connections).
- Each desktop app logs in to Google one time with the `drive.file` scope, and keeps the token, encrypted when the system has a key store.
- In a browser, the table and the chips show and the links open. Upload, Download, Remove, and the images say that they need the desktop app.
- A pasted image file is still refused. The message now points to the Files table.
- `pnpm install-fleet` writes the Google OAuth client file `google-oauth-client.json` into the user data folder of each installed app, from the `.env` file of this Mac.
- New checks: `node scripts/verify-files-browser.mjs`, `node scripts/verify-drive-files.mjs` (the real Drive check), and 11 rows in `pnpm verify-desktop` against a fake Drive server.

### File storage checks and fixes (unit 26B-fix)

- An upload of another machine with no progress for more than 15 minutes shows as `Stalled on <machine>`, in the warning colour, with **Remove**. The uploading machine writes its progress time into the row at most once a minute.
- Each upload batch checks the folder `x-editor files` again. A folder in the Drive trash gets a new folder, so no file goes into the trash.
- Two machines that make the folder at the same time now keep the same folder: each one lists the folders again after its create and keeps the oldest.
- An upload goes on after its session ends during a retry, for example a 503 and then a 404.
- **Log out** during a token refresh no longer leaves a token file behind.
- A local request with a wrong `state` during the Google login gets a 400, and the login goes on waiting.
- Each answer of the image scheme `x-editor-file` has `content-security-policy: default-src 'none'; sandbox` and `x-content-type-options: nosniff`.
- The File storage channels answer only the app page of the main window.
- The desktop app writes `drive-login-status.json` into its user data folder: the login state, the account, the protection of the token, and the result of a token check at each start. The token check makes one Drive call. The file holds no secret.
- New: `node scripts/check-drive-login.mjs` prints that state for this Mac, `my-mini`, and `my-linux`. It never reads a token.
- `node scripts/verify-drive-files.mjs --second-token-dir` adds a second login of the same account. It must find the same folder and read the same bytes. An observation row names the answer of Drive to an upload into a folder in the trash.
- The fake Drive server now gives each Cloud project access to its own files only, the way `drive.file` works.
- `pnpm verify-desktop` runs the token through `safeStorage` with the test key store of Chromium, and checks the token after a restart (76 rows).
- `pnpm install-fleet` has a new launch row: the installed app reads its OAuth client file from a user data folder with the name that `install-fleet` writes to.
- The quit row of the `pnpm install-fleet` launch check now waits 30 s on the clock. Before, it counted 200 steps of 0.1 s, which took about 32 s on a busy Mac and said 20 s.
- On macOS, a quit of more than 5 s now also keeps a 3 s stack sample of the main process (`/usr/bin/sample`) in `quit-sample.txt` in the log folder of the machine.

### Settings

- One Settings dialog with six sections: **Hub connection**, **Theme**, **Offline copy**, **File storage**, **Keyboard shortcuts**, and **About**.
- Open it with the gear (⚙) at the top of the document list, with `Mod+,`, or with the palette command **Open settings**.
- The desktop app has a **Settings…** item in its menu: in the app menu with `Cmd+,` on macOS, and in the File menu with `Ctrl+,` on Ubuntu.
- The hub address, **Connect**, **Disconnect**, **Retry now**, and **Act as hub** moved from the popover of the connection status into **Hub connection**.
- The connection status at the right end of the status row stays. A click opens Settings at **Hub connection**.
- **About x-editor** in the palette opens Settings at **About**.
- **Keyboard shortcuts** lists the keys of the toolbar and of the app commands. A test fails when a key has no row.
- After **Retry now** connects and hides, the focus goes to **Connect** in the same dialog.
- The desktop app menu has no Help menu. The Help menu of the default Electron menu opened the web site of Electron.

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

- S4: hub version snapshots.
- W3: document links and backlinks.
- O3: tags.
- W2: daily note and templates.
- D3: open a `.md` file from Finder.
- D4: PDF export.
- D2: spellcheck menu.
