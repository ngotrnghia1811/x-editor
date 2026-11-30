# x-editor

x-editor is a Markdown editor for one person with a few personal machines.
Each machine keeps a full copy of every document, so you can write with no
network. When the machines share a local network, a small hub on one of them
syncs every edit in real time. The Files table keeps your files in a folder of
your Google Drive, and a document can link to them. Google Drive can also keep
an extra copy of the hub data, but only when you turn it on.

![The editor with a document, the document list, and the toolbar](docs/images/first-document.png)

Version 1.2.2. See [CHANGELOG.md](CHANGELOG.md) for the changes and the roadmap.

## Features

- Editor
  - Markdown editor (Milkdown Crepe) with a toolbar and Markdown shortcuts.
  - A toolbar that you arrange: move the buttons, hide the ones that you do not use, and turn on a floating toolbar. One small square button sets the text style. See "Toolbar" below.
  - Headings, lists, task lists, quotes, code blocks, tables, links, and web images.
  - A divider (`---`, `Mod+Alt+R`) with room above and below it.
  - 15 themes for each document, with a picker that shows a live preview. **Master** is a dark theme with a green accent.
  - Find and replace, a word count with the path of the open file, a document outline, and line numbers next to the text, with a Normal or a Minimal left margin.
  - Four view modes: Editor, Source (an editable Markdown source), Side by side, and Web. Type Markdown in the source, and the editor follows after a short pause.
  - Split view: 1 to 4 panes (Single, 1x2, 2x1, 2x2). Each pane holds its own document and its own view mode. Drag the lines between the panes to change the sizes. See "Split view" below.
  - Web view: the document as a clean web page, for a blog post. **Export HTML** saves it as a page file with its pictures. The Markdown file stays the source.
  - Folds: fold a heading with its section, or a list item with its sub-items. The folds belong to each machine and stay after a restart.
  - A toggle block: a title line and a body that opens and closes. The Markdown is `<details>` with `<summary>`. The title can be a heading: `<summary><h2>Results</h2></summary>`.
  - Columns, like Notion: 2 to 4 blocks side by side. Drag a block by its handle to the side of another block, or type `/` and pick **2 columns**. Drag the gap to change the widths. A thin line in the gap separates the columns. The Markdown keeps hidden comment markers, so other apps show the blocks one after the other.
  - Indent guides in nested lists, in toggle blocks, in code blocks, and in the Markdown source, in three modes: under the parent markers, a grid inside the indents, or page rulers.
  - Page setup for each machine: page width, side margins, font size, line spacing, paragraph spacing, letter spacing, and the gap after a list marker, and a Color theme, a Text font, and a Code font for every document.
  - Colored text and colored background, like Notion: 9 colors from the toolbar menu, with shades for each theme. A background color with nothing selected colors the whole block, or the whole toggle. The Markdown keeps an HTML `<span>`, and `<details style="background-color: yellow">` for a toggle.
  - Text sizes, like Google Docs: a size box in the toolbar with 8 to 72 pt. Type a whole number or pick one from the list. The Markdown keeps `<span style="font-size: 14pt">`.
  - Math with LaTeX: type `$x^2$` for a formula in a line, or type `/` and pick **Math** for a block. The Markdown keeps `$x^2$` and `$$` lines. A dollar amount such as `costs $5 and $10` stays text.
  - Focus mode.
  - Paste as plain text, and a Copy button on each code block.
- Documents
  - A document list with a row menu: pin, template, rename, move to a group, color tag, choose icon, open in split view, Show in Finder (in the desktop app), and delete. Open it with a right click, with the **...** button of the row, or with a long press on the iPad.
  - An icon for every file: a page icon that takes the color tag, or an emoji that you choose in the row menu. The emoji syncs to every machine and the iPad. A closed sidebar becomes a rail of 44 px with one icon for each file.
  - The version of the app (for example `v1.2.2`) shows right of the word **Synced** in the status row. The iPad web app shows the version of the build that it runs.
  - A format guide: the document **x-editor format guide** is in your list after the first sync, with no command. It has one line for each task, for example `To change the text color: <span style="color: yellow">yellow text</span>`. Source mode shows the markup and Editor mode shows the result. It is also the file `x-editor format guide.md` in the sync folder. Other agents read the same text in `docs/x-editor-format-guide.md` to write x-editor files. The palette command **Open the format guide** opens it.
  - A sync folder in the desktop app: each machine writes every document as a `.md` file into `~/Documents/x-editor`, with one subfolder for each custom group. Changes in Finder or in another app come back into x-editor: new files and folders, renames, moves, deletes, and edits.
  - A color tag for each document and each custom group, from the 9 colors of the text. The tag tints the row. A group tag tints the header and all its rows. The tags sync to every machine and the iPad.
  - Custom groups in the document list, like folders: create, rename, reorder with a drag of the group header, collapse, and delete a group after a confirmation. A group delete sends its documents to the Trash. Move a document with a drag, with **Move to group** in the row menu, or with `Mod+P`. The groups sync to every machine and the iPad.
  - Templates: mark a document as a template, then make a new document from it. `{{date}}`, `{{time}}`, and `{{title}}` get their values, and every format stays.
  - A daily note for each day, titled for example `2026-10-05 Monday`, on `Mod+Shift+D` or **Open today's note**. A template named `Daily` gives its start text.
  - Undo for a delete, and a Trash that keeps a deleted document for 30 days.
  - A version history of each document on the hub, thinned like Time Machine, with a preview that marks the changes and a Restore that you can undo.
  - Links between documents: type `[[` to pick a document. A link never breaks on a rename, and a **Linked from** panel below each document lists the documents that link to it. `Mod+click` opens a link, and a plain click edits the link text.
  - Tags: type `#tag` in the text. Each tag shows as a chip, `Mod+P` then `#` lists the tags, and `Mod+click` on a tag lists the documents with it.
  - One list for everything on `Mod+P`: every command, the documents by title, and the text matches of every document. When a title matches, the documents come first. Type `>` first for commands only, or press `Mod+Shift+P`. Each command shows its key.
  - The **Search and commands** row at the top of the document list opens the same list, for a touch screen.
  - One Settings dialog for the hub connection, the theme, Page setup, the offline copy, File storage, Spelling and Folder (in the desktop app), Visual issues, the keyboard shortcuts, and About. Open it with the gear (⚙) at the top of the document list, or with `Mod+,`. A search box at the top filters the rows of every section while you type.
  - A visual issue tool: a round button at the bottom right reports a problem with a picture of the screen, a red pen, and a comment. The hub stores each report, and Settings lists them with **Mark resolved**.
  - Images and file links in the desktop app: drop an image file into a document. x-editor copies it into the folder `images` of the sync folder, and the hub keeps a copy for the other Macs and the iPad. Drag the corner of an image to resize it. Add a caption, edit the alt text, align the image, put a link on it, view it full screen, copy it, replace it, and crop it into a new file (section "Images and file links"). Hide one image, or all images, on this Mac. Drop any other file to add a link to it, and `Mod+click` opens the file in its default app.
  - Pictures from any folder of the sync folder: write `![fig](blog-figures/fig.png)` and the document shows the file. The hub keeps a copy, the other Macs and the iPad show it, and the picture updates when the file changes. A document that moves into a group still shows the pictures of the top of the sync folder. When x-pdf writes `fig (ink).png` next to `fig.png`, x-editor shows the copy by itself.
  - A link on a picture: it stays after a reload, on every machine, in the Web view, and in exported pages.
  - Import and export of `.md` files.
  - **Export as PDF**: the desktop app saves a PDF file of the document. A browser and the iPad web app open the print sheet, where you can save a PDF.
- Sync and hub
  - Real-time sync between your machines through a hub on your local network.
  - Live cursors of the other machines.
  - The desktop app can act as the hub, or the hub runs as its own process.
  - An iPad web app that the hub serves on your Wi-Fi, with work offline and sync later.
- Files
  - One Files table for every file, opened from the pinned **Files** row at the top of the document list.
  - Drag files onto the table. The desktop app uploads each file to the folder `x-editor files` of your Google Drive, with a progress bar. The limit is 100 MB for each file.
  - Copy link, Insert in the open document, Open in browser, Download, and Remove (with Undo) on each row.
  - A file shows as a link chip in a document. An image shows in the document. `Mod+click` on a chip opens the file in Drive.
- Storage
  - A local copy of every document on every machine, for work with no network.
  - Optional storage of the hub data in Google Drive (`appDataFolder`).
- Desktop
  - A desktop app for macOS and Ubuntu (Electron), with the native clipboard.
  - Hub discovery on the local network.
  - The app remembers the size and the position of its window.
  - Open a Markdown file from Finder (macOS) or from the file manager (Ubuntu): the file shows in the sidebar section **Opened** on that machine, and your edits save to the original file. Drag it into a group to sync it and keep the link.
  - Spelling: red lines below misspelled words, and a right-click menu with suggestions, **Add to dictionary**, and the edit commands.

## Install

No release file is published. Build the app from this repository on the
machine where you use it.

### Requirements

- Node.js 20.19.0 or newer.
- pnpm 10 or newer.
- Free disk space for the dependencies, Electron, and the package, several hundred MB.

The project tests each release with Node.js 24 and 26, and pnpm 12.
[docs/development.md](docs/development.md) explains how to install Node.js on
Ubuntu 24.04.

### macOS

1. Clone the repository and install the dependencies.

   ```sh
   git clone https://github.com/ngotrnghia1811/x-editor.git
   cd x-editor
   pnpm install
   ```

2. Build the editor, the desktop app, and the package.

   ```sh
   pnpm build
   pnpm --filter @x-editor/desktop build
   pnpm --filter @x-editor/desktop run package
   ```

3. Open the DMG file in `packages/desktop/release`.
4. Drag `x-editor.app` into `/Applications`.

The package is for Apple silicon (arm64). The app is not signed and not
notarized.

### Ubuntu

1. Install FUSE 2, which the AppImage needs.

   ```sh
   sudo apt install libfuse2t64
   ```

2. Clone the repository, then build the AppImage.

   ```sh
   git clone https://github.com/ngotrnghia1811/x-editor.git
   cd x-editor
   pnpm install
   pnpm build-appimage
   ```

3. Copy the `.AppImage` file from `packages/desktop/release` to `~/Applications`.
4. Make the file executable with `chmod +x`, then start it.

The AppImage is for x64, and it is not signed.

Risk on Ubuntu 24.04: the app renderer runs without the Chromium sandbox.
Ubuntu 24.04 uses AppArmor to restrict unprivileged user namespaces, and the
Chromium sandbox needs one. When the namespace is not available, the start
script of the AppImage adds `--no-sandbox` itself. The usual fix is an
AppArmor profile for the AppImage path. No such profile is tested for
x-editor. Open only documents and links that you trust.

### Update

x-editor has no auto-update. To update, pull the new commits and build again.
If you use the same three machines as the project, `pnpm install-fleet`
builds and installs the app on all of them. See
[docs/development.md](docs/development.md).

### Run in a browser, with no desktop app

```sh
pnpm install
pnpm dev
```

Open the address that the command prints, for example `http://localhost:5173/`.

## First start

The app opens one empty document. Type a title in the large field at the
top, press Enter, and write. Each edit goes into the local copy on this
machine. The status row then says `Saved on this machine`.

[docs/tutorial.md](docs/tutorial.md) shows each step with screenshots.

## Sync between machines

One machine runs the hub. The other machines connect to it on the local
network, on TCP port 17017.

1. Start a hub on one machine. Use one of these two ways:
   - In the desktop app, open Settings at **Hub connection** and turn on **Act as hub**.
   - From the repository, run `pnpm hub`.
2. Copy the hub address, for example `ws://<hub machine address>:17017`.
3. On each other machine, click the connection status at the right end of the status row. Settings opens at **Hub connection**.
4. Paste the address into the hub address field, then click **Connect**.

The desktop app also lists the hubs that it finds on the local network.

- Only one machine can be the hub at a time.
- If the hub machine sleeps or quits, the other machines keep their edits and send them later.
- On Ubuntu, allow the port with `sudo ufw allow 17017/tcp`.
- On macOS, allow the incoming connection the first time that the prompt shows.

## Files

![The Files table with the files of three machines and one upload](docs/images/files.png)

Click **Files** at the top of the document list. The Files table shows every
file of x-editor, newest first, with its type, size, date, and the machine
that uploaded it.

1. Open Settings at **File storage**, and click **Log in** one time on each machine. A Google page opens in your browser. Click **Allow**.
2. Drag files onto the table, or click **Upload files**.
3. Click **Insert** on a row to add the file to the open document. A file shows as a link chip, and an image shows in the text.

- Each desktop app uploads by itself, with its own Google login. The hub does not take part.
- The app keeps the login, so you log in again only after **Log out**, or when Google ends the login. Settings then shows **Log in again**.
- **Log out** deletes the Google login of this machine only. The other machines stay logged in. To remove the access of x-editor on all machines, open your Google Account, then **Security**, then **Your connections to third-party apps and services** (https://myaccount.google.com/connections).
- The app asks for the `drive.file` scope only. It sees only the files and the folder that x-editor made.
- Only your own Google account can open a link. Another account sees a page that asks for access.
- The Markdown of a document holds the Drive address of each file, for example `https://drive.google.com/file/d/<id>/view`. An exported `.md` file keeps working links.
- **Remove** moves the file to the Drive trash, and **Undo** brings it back. Google empties the Drive trash after 30 days.
- In a browser with no desktop app, the table and the chips show, and `Mod+click` on a chip opens its link. Upload, Download, Remove, and the images need the desktop app.
- Each installed app needs the Google OAuth client file. `pnpm install-fleet` copies it from the `.env` file of the Mac that runs the install. [docs/development.md](docs/development.md) has the steps.
- An upload of another machine with no progress for more than 15 minutes shows as `Stalled on <machine>`, in the warning colour, with **Remove**.
- `node scripts/check-drive-login.mjs` prints the login state of File storage on each machine: logged in or not, the account, the protection of the token, and the result of the token check at the last start. It prints no token.

## iPad web app

The Mac that acts as hub can serve x-editor to an iPad on the same Wi-Fi, as
a Home Screen web app. No App Store app and no Apple developer account are
needed.

1. On the Mac, make the certificate one time: `node scripts/ipad-cert.mjs --user-data-dir "$HOME/Library/Application Support/@x-editor/desktop"`.
2. In the desktop app, turn **Act as hub** off and on. Settings, Hub connection, then shows the web app address, the setup page, and the end date of the certificate.
3. On the iPad, open the setup page in Safari, for example `http://my-mac.local:17017/ipad-setup`, and follow its steps.

- The web app runs over `https` and `wss` on port 17018. The desktops keep port 17017.
- mkcert makes the certificate. The tool never runs `mkcert -install`, and the CA key stays on the Mac.
- The web app starts from its Home Screen icon with no hub, and opens and edits each copied document. The edits sync when the iPad is back on the Wi-Fi with the hub on.
- Uploads from the iPad go through the Mac, with the Google login of the Mac. **Remove** on the iPad moves the file to the Drive trash through the Mac, with **Undo**. Log in and Log out stay on the desktop app.
- An image that the iPad showed once shows again with no hub. The web app keeps up to 200 MB of images, and drops the oldest first.
- No pairing: any device on the Wi-Fi that trusts the certificate can read your documents and upload into your Drive.
- [docs/tutorial.md](docs/tutorial.md) step 19 lists every step on the iPad.

## Google Drive storage (optional)

Drive storage is off unless you start the hub with `X_EDITOR_DRIVE=1`. It
works with `pnpm hub` only. The **Act as hub** hub of the desktop app never
uses Drive.

- What goes to Drive: the Yjs update chunks and snapshots of each document, and small lease files.
- Where it goes: the hidden `appDataFolder` of your Google Drive. The hub asks for the `drive.appdata` scope only.
- The chunks are not encrypted. Drive holds the text of your documents as plain data.
- The token lives in `.x-editor-data/google-token.json`, or in `google-token.json` in the folder that `X_EDITOR_HUB_DATA_DIR` names.

Do not print, share, or commit the token file or the `.env` file. Both hold credentials.

To set it up, create a Google OAuth client of type Desktop app, then follow
these steps:

1. Copy `.env.example` to `.env`, and fill in the client ID and the client secret.
2. Run `pnpm drive-login` one time. A consent page opens in your browser.
3. Start the hub with `X_EDITOR_DRIVE=1 pnpm hub`.

[docs/development.md](docs/development.md) has the full steps and `pnpm drive-verify`.

## Offline use

Each machine keeps a copy of every document in the list, also of a document
that it never opened. A background queue copies each document from the hub
to the machine. A line under the document list shows the count, for example
`All 12 documents available offline`.

- With the hub away, you can open, edit, and search every document that has a copy.
- Edits wait on the machine. They go to the hub when the connection comes back.
- A document that you add while the hub is away reaches the other Macs and the iPad when the hub comes back. This also holds for a document that you never open again on that Mac, for example a `.md` file that you put into the sync folder.
- The queue pauses while you type, and it only reads from the hub.

## Trash and delete

- **Delete** in the row menu removes a document at once. A message with **Undo** shows for 7 seconds.
- **Delete** on a group asks first, then sends every document of the group to the Trash. See the section Groups, templates, and the daily note.
- **Undo** brings the document back, with a new address, and leaves no copy in the Trash.
- After the message closes, the delete goes to the hub. The hub keeps the document in its Trash for 30 days.
- A delete made while the hub is away waits in a queue, and goes to the hub later.
- The hub keeps a document that another machine changed after your delete. The document then comes back to your list.
  - This also holds for a change that only removes text, for example a deleted sentence. An older build sees only added text.
- **Trash** at the top of the list shows the deleted documents. **Restore** makes a new document with the old title and text.
- A restored document goes back to its group. If the group no longer exists, the document shows in **Ungrouped**.
- A restored document keeps its color tag, as **Undo** does.
- No command empties the Trash. The hub removes each item after 30 days.

## Version history

The hub keeps old versions of each document, so a bad edit or a bad sync
never loses text for good. Open the document, press `Mod+P`, and run
**Show version history**.

![The History dialog with a version, an added word in green, and a removed word in red](docs/images/version-history.png)

- The hub saves a version every 10 minutes while a document changes, when the document closes, and before a restore. A document with no change gets no new version.
- The hub keeps one version for each 10 minutes for 1 day, one for each hour for 7 days, and one for each day for 90 days. All versions together take at most 500 MB. The oldest go first.
- A click on a version shows its text. Green marks text added since that version. Red marks text removed since that version.
- **Restore this version** first saves the document as a version, then puts the old text back. Every machine gets the old text. To undo the restore, restore the version **Before a restore** at the top of the list.
- The versions stay on the disk of the hub machine only. Google Drive storage does not hold them.

## Links between documents

A link goes to another document of your list. A link keeps working after a
rename, a trash restore, or the undo of a delete.

![A link to another document, and the Linked from panel below the document](docs/images/links.png)

- Type `[[` in the text. A list of your other documents opens at the cursor. Type a part of a title to filter the list.
- Use ArrowDown and ArrowUp to move, and Enter to insert the link. Escape closes the list and keeps the typed text.
- The link shows the title of the document at the time you inserted it. The Markdown is `[Title](x-editor://doc/<id>)`.
- `Mod+click` on the link (Cmd+click on macOS and the iPad, Ctrl+click on Ubuntu) opens the document in the same window. A plain click puts the cursor in the link text, so you can edit it. The tooltip of a link says `Cmd+click to open`.
- With the cursor in a link, an **Open** button shows next to the link. Tap it on the iPad, where no key is down. The palette command **Open the linked document at the cursor** does the same with the keyboard.
- The same rule holds for a web link and for a file chip: `Mod+click` or **Open** opens it in the browser.
- The command **Insert link to a document** types `[[` for you.
- Below the text of each document, the **Linked from** panel lists each document with a link to it, with the text around the link. A click on a row opens that document and selects the link. The panel hides when no document links to the open one.
- The command **Show linked documents** puts the focus on the first row of the panel.
- A link to a deleted document shows with a line through. `Mod+click` or **Open** tells you that the document was deleted. Restore the document from the Trash, and the link works again.
- **Export Markdown** and the **Copy** button of the Markdown source write a link as its title only, because the `x-editor://` address works only inside x-editor.
  - A picture with such a link is written as the picture only.

## Groups, templates, and the daily note

The document list can hold groups, like folders. Each document is in one
group at most. The groups, the templates, and the daily notes sync to every
machine and the iPad.

![The document list with a pinned document, three groups, and Ungrouped](docs/images/groups.png)

- The list shows **Pinned**, each group, **Templates**, and **Ungrouped**. By default, **Pinned** is on top and **Ungrouped** is last. With no group and no template, the list shows no headers, as before.
- Each header has an icon and no fold arrow (Units 38B and 38F):
  - A group has a closed folder icon when it is folded and an open folder icon when it is open. The icon takes the color of the group tag.
  - **Pinned** has a pin icon, and **Ungrouped** has a tray icon. These two are virtual sections: they hold documents, but they are not folders.
  - **Templates** has the same closed and open folder icon as a group.
  - A click on the icon or on the name folds or opens the section. The icons of all headers start at the same place, with no empty space before them.
- The rows of a section are indented by 1.25rem, with a thin guide line under the icon of the header, as in x-pdf.
- Each row starts with an icon. The default is a page icon in the color of the color tag of the row, or of its group. **Choose icon** in the row menu sets an emoji instead. **Remove icon** gives back the page icon.
- **Pinned** and **Ungrouped** act like a group: they fold, they take a color tag, and they move up and down among the groups. They have no rename and no delete. Nothing changes in the sync folder: **Ungrouped** files stay at the top of the folder, and a pinned document stays in the folder of its group.
- **New group** below the list adds a group, with a field for its name.
- On a group header: click the icon or the name to collapse or open the group. Point at the header for the buttons ✎ (rename), ↑ and ↓ (move the group), and ✕ (delete the group). **Pinned** and **Ungrouped** have ↑ and ↓ only. On the iPad the buttons always show.
- Each row of a document is one line: the title, the time, and a **...** button at the right end.
- The row menu holds the actions of a row. Open it in one of three ways:
  - Right click on the row. The page menu of the browser does not show.
  - Press the **...** button of the row. With the keyboard, focus the button and press Enter or Space.
  - On the iPad, press and hold the row for half a second. A move of the finger or a short tap does not open it.
- The menu of a document has: **Pin** or **Unpin**, **Mark as template** or **Unmark as template**, **Rename**, **Move to group**, **Color tag**, **Choose icon**, **Remove icon**, **Open in split view**, and **Delete**. **Move to group** shows only when a custom group exists. **Remove icon** shows only when the document has an emoji. **Show in Finder** comes before **Delete** in the desktop app.
- **Choose icon** opens a small picker with 4 groups of emoji and a field for any other emoji. Type or paste one emoji and press Enter. A click on an emoji sets it at once, and the picker closes. Two emoji or text show the hint "Type or paste one emoji." The emoji is part of the document list, not of the `.md` file, so the sync folder does not change.
- **Open in split view** opens the document in a second pane. In **Single** it switches to **1x2** and shows the document on the right. In a split layout it opens the document in the next pane after the active pane. See "Split view".
- The icon rail: the ☰ button at the top of the sidebar, or **Collapse or expand the sidebar** in the palette, closes the sidebar and leaves a strip of 44 px with one icon for each document, in the order of the list. A small gap marks a new section. Point at an icon to see the title. A click opens the document in the active pane. The open document has a mark. The strip scrolls when the documents do not fit. It never prints.
- The menu of a custom group has: **Rename**, **Move up**, **Move down**, **Color tag**, and **Delete**. The menu of **Pinned** and **Ungrouped** has **Move up**, **Move down**, and **Color tag**. **Move up** is off on the top section, and **Move down** is off on the last section that moves. **Templates** has no menu.
- In the menu, the arrow keys move, Enter runs the item, and Escape closes the menu. The focus then goes back to the **...** button of the row. A click outside, a resize of the window, or a switch to another window also closes the menu. A scroll of the list closes it when the scroll moves the row. A scroll of the editor does not close it.
- Drag a section header above or below another section header to reorder the sections. A line shows where the section goes. This works for the groups, **Pinned**, and **Ungrouped**. **Templates** keeps its place, above **Ungrouped** when **Ungrouped** is last. The ↑ and ↓ buttons and the menu do the same with the keyboard. The palette commands **Move group up** and **Move group down** move a group among the other groups.
- The drag works with a mouse and with a finger on the iPad. With a mouse, the drag starts after a move of 6 px. With a finger, hold the row or the header for half a second, then move. A quick swipe scrolls the list.
- The **Sort** button above the list sorts the documents of each section. The choices are **Name**, **Date changed**, **Date created**, **Custom**, and **Reverse order**. The default is **Date changed**, newest first, as before.
  - The sort belongs to this machine. It stays after a restart.
  - **Reverse order** is off in **Custom**.
  - The sort does not change the order of the sections.
- Drag a document between two rows to put it there. A line of 4 px shows the place. The sort then changes to **Custom**, and the message "Sort: Custom" shows next to the button.
  - The **Custom** order syncs to every machine and the iPad. Each section keeps its own order. A document that you never placed comes after the placed ones, by name.
  - A drop between two rows of another section moves the document into that section, as **Move to group** does. A drop on a header moves it into that section too.
  - A sort, a **Custom** order, and a move of **Pinned** or **Ungrouped** never move, rename, or delete a file. Only a move into another group moves the file to the folder of that group.
- **Delete** on a group asks first, in a dialog that names the group and the number of its documents. For example: Delete the group "Work" and its 3 documents? **Cancel** has the focus, and Escape keeps the group.
  - **Delete group** sends every document of the group to the Trash for 30 days. This includes pinned documents, templates, and daily notes. Then the group goes.
  - A message with **Open Trash** names the group and the number of documents. **Restore** in the Trash gives back one document at a time.
  - For an empty group, the dialog says that the group is empty. Only the group goes.
  - Older builds moved the documents to **Ungrouped**. The documents were never deleted.
- **Move to group** in the row menu opens a list of the places: **Ungrouped**, each group, and **Templates**. You can also drag a document onto a group header.
- A pinned document shows in **Pinned** only, with the name of its group. **Unpin** puts it back in its group.
- **Color tag** opens a list of **No color** and the 9 colors of the text: gray, brown, orange, yellow, green, blue, purple, pink, and red. The color now in use has a check mark.
  - A document with a tag has the background of that color.
  - A group with a tag colors its header and all its rows.
  - The tint of a tagged row or header is about twice as strong as the tint of the same color in the text (unit 38J). Four themes use a lower factor, so that the text keeps a contrast of 4.5 to 1: Nord and Gruvbox dark 1.1, High contrast dark and Master 1.7.
  - A tag on a document wins over the tag of its group.
  - The tags of documents and custom groups sync to every machine and the iPad. An older build of the app ignores the tags.
  - A **Files** row has no tag.
- The list uses the accent color of the theme to mark five states. Each mark is thick enough to see in every theme, also on a row with a color tag.
  - A pinned document has a bar of 8 px on its left edge.
  - The open document has the same bar and a stronger tint.
  - A folded group that holds the open document has the bar on its header.
  - A group shows a ring of 6 px while you drag a document onto it.
  - A line of 8 px shows where a dragged section lands. A line of 4 px shows where a dragged document lands.
- The collapse of a section belongs to this machine. It stays after a restart.
- A new document goes to **Ungrouped**.

![The palette with New from template, and a template in the Templates section](docs/images/templates.png)

- **Mark as template** in the row menu marks a document as a template, and it moves to **Templates**. **Unmark as template** clears the mark, and the document goes back to its group.
- `Mod+P`, then **New from template**, lists the templates. The new document gets a copy of the template with every format, and the title `<template title> <date>`. A template title with `{{date}}` or `{{time}}` gets these values in place of the date after it.
- In the text of a template, `{{date}}` becomes the date (`2026-10-05`), `{{time}}` the time (`14:05`, 24 hours), and `{{title}}` the title of the new document. The values use the date and the time of this machine.
- `Mod+Shift+D`, or **Open today's note** in `Mod+P`, opens the note of today. The first call of the day makes it. Each later call, on any machine, opens the same note, also after a rename.
- A template with the title `Daily` gives the start text of a new daily note. With no such template, a daily note starts empty, with its title above the text.
- The palette also has **New group**, **Move to group...**, **Move to group: <name>**, **Move out of group**, **Rename group: <name>**, **Delete group: <name>**, **Move group up: <name>**, **Move group down: <name>**, **Collapse all groups**, **Expand all groups**, and **Mark as template** or **Unmark as template**. For the open document it has **Choose an icon for this document**, **Remove the icon of this document**, and **Open this document in split view**. **Open the format guide** opens the guide document, or makes it again after you delete it.

## Tags

A tag is a word with `#` in front of it, in the text of a document, the
same form as in Obsidian. The Markdown keeps the tag as plain text.

![The palette lists the tags after "#", with the number of documents for each tag](docs/images/tags.png)

- A tag starts with `#` and a letter. Letters, digits, `-`, `_`, and `/` can follow. For example, `#work` and `#project/x` (a nested tag) are tags, and `#2026` is no tag. Letters of every language count.
- No tag in code, in inline code, in the text of a link, in a web address (`https://x.org/#part`), or after a letter (`C#`). `# ` with a space at the start of a line is a heading.
- `#Work` and `#work` are one tag.
- Each tag shows as a chip in the text. `Mod+click` on a chip, or **Show** next to a tag at the cursor, lists the documents with the tag. Pick one to open it at the tag.
- Type `#` and a letter, and a list of the known tags opens at the cursor, with the number of documents of each. ArrowDown and ArrowUp move, Enter or Tab puts the tag in, and Escape closes the list.
- `Mod+P`, then `#`, lists every tag with its number of documents. Type more letters to filter. The commands **Show tags** and **Show documents with a tag** do the same.
- The tags come from the offline copy of each document on this machine, so the list covers every document in the list. An edit on another machine shows after the offline copy reads it.
- **Export Markdown** writes each tag as `#tag`.

## View modes

The switch at the right end of the toolbar (you can move it) has four parts: ¶ Editor, M↓
Source, ◫ Side by side, and ‹› Web. The mode is a setting of each machine and each
iPad, for all documents, and it stays after a restart.

![Side by side: the Markdown source on the left, the editor on the right](docs/images/view-modes.png)

- **Editor** shows the editor only.
- **Source** shows the Markdown of the document in one editable text column. The formatting buttons of the toolbar are off there, because you type the Markdown.
- **Side by side** shows the source on the left and the editor on the right. Both are editable. In a narrow window, for example an iPad in portrait, the source goes above the editor.
- **Web** shows the document as a web page. See "Web view and Export HTML" below.
- `Mod+Shift+E` moves to the next mode. The palette has **View: Editor**, **View: Source**, **View: Side by side**, **View: Web**, and **View: Next mode**.
- Type Markdown in the source. After a pause of 0.6 seconds, the document takes the change, and the editor shows it. While the cursor is in the source, the source text stays exactly as you typed it, for example a space at the end of a line. The source shows the standard form of the Markdown, for example `* item` for `+ item`, when the cursor leaves the source or when you change the mode.
- A change of the mode keeps the cursor, the selection, and the scroll position, in all six directions. The cursor lands on the same text in the new mode, and the page keeps the same line at the same height on the screen. A cursor in a tag, in the line of a table that holds no text, in a code fence, or in the front matter lands on the nearest text. In **Side by side**, the pane that had the cursor last gives the place.
- An edit from the editor or from another machine shows in the source. When it arrives while you type, the source keeps both texts.
- Undo in the source undoes only what you typed in the source. Undo in the editor undoes only what you typed in the editor.
- Markdown that the editor has no place for, for example a link reference definition `[ref]: https://…`, stays in the source with a note above it. The document, the export, and the other machines do not get that text.
- In Source mode, `Mod+F` searches the source, and **Go to heading** puts the cursor on the heading line.
- The **Copy** button above the source copies the Markdown for use outside x-editor. A link to a document becomes its title. The command **Copy the document as Markdown** does the same in every mode.

## Split view

Split view shows 1 to 4 documents at once. Each pane has its own document and its own
view mode (Editor, Source, Side by side, or Web). The layout button sits next to the view
switch at the right end of the toolbar. You can move or hide it in Settings, **Toolbar**.

- **Single** shows one pane, as before. **1x2** puts two panes side by side. **2x1** puts one pane above the other. **2x2** shows four panes in a grid.
- Pick a layout with the layout button or with the palette (`Mod+P`): **View: Single pane**, **View: Two panes side by side (1x2)**, **View: Two panes top and bottom (2x1)**, and **View: Four panes (2x2)**. `Mod+Shift+S` moves to the next layout. **View: Go to the next pane** moves the focus to the next pane.
- A new pane is empty. It shows a **Pick a document** button that opens the `Mod+P` list. A pane with no document holds no editor.
- **Open in split view** in the row menu of a document (or the palette command **Open this document in split view**) opens it in a second pane. In **Single** the layout changes to **1x2** and the document shows on the right. In a split layout the document opens in the next pane after the active pane, and that pane becomes active.
- A click or the focus in a pane makes it the active pane. A thin accent line marks it. The sidebar opens a document into the active pane.
- The toolbar, the floating toolbar, the palette commands, **Export Markdown**, **Export as PDF**, **Export HTML**, Find and replace, the outline, the status row, the window title, and the selection in the sidebar all follow the active pane.
- Drag the line between two panes to change the sizes. Each pane keeps at least 20 percent of the width or of the height. You can also focus a line and press the arrow keys.
- The layout, the sizes, the document and the mode of each pane, and the active pane stay after a restart. They belong to each machine and each iPad.
- A narrow window folds the grid. In a window under 900 px wide, for example an iPad in portrait, **1x2** and **2x2** show two panes, one above the other. **2x2** shows the first pane and the active pane. The saved layout stays, and it comes back when the window is wide again.
- The same document can be open in two panes. Both panes edit the same live text over one connection, and the text stays in sync.
- A smaller layout closes the panes that do not fit and forgets their documents. The active pane stays. A larger layout adds empty panes.
- If a saved pane holds a document that is gone, for example deleted on another machine, the pane is empty after the start.
- **Export as PDF** and the print sheet print the active pane only.

## Web view and Export HTML

The **Web** mode shows the open document as a clean web page. Use it to read a
blog post the way a reader sees it. The page is read only. To edit, go back to
Editor, Source, or Side by side.

- The page has a column of about 720 px with no editor bars. It shows headings, lists, task lists, tables, code blocks, quotes, toggle blocks (closed, they open with a click), columns, colored text, and highlights.
- Pictures show with their width, their alignment, and their caption (the title of the picture). A picture inside a link stays a link. The pictures use the same paths as the editor, also for a post in a group that uses the `blog-figures/` folder at the top of the sync folder.
- The page follows what you type. Type in Editor or Source, then switch to **Web**, and the text is there. An edit from another machine shows within a second while you look at the page.
- Columns sit side by side with a thin line between them. Below 600 px of page width they stack.
- A formula between `$` signs or in a `$$` block shows drawn, as in the editor. Money such as `costs $5 and $10` stays text. A formula that KaTeX cannot read shows the KaTeX error text in red, and the rest of the page stays right. Each formula carries its LaTeX source as a text label for a screen reader (`role="math"` and `aria-label`).
- A picture with an `https://` address shows in the editor, in the Web mode, and in the exported page. A picture with an `http://` address does not show in the desktop app, because the app blocks plain http. A browser or the iPad can change an `http://` address to `https://` before it loads, so the picture shows when the host answers over https.
- Privacy: when you open a document, the app fetches its remote pictures. The host of a picture learns your IP address and that you opened the document. A script from a remote address never runs.
- Links open in the browser. A link to another document shows as plain text.
- The page is safe. A script tag, an `onclick` attribute, an iframe, and a `javascript:` link in your text show as plain text and never run.
- The palette has **View: Web** and **Export HTML**. The page has an **Export HTML** button too.
- **Export HTML** in the desktop app shows a Save dialog with `<title>.html`. It saves one page with its style inside and a folder `<title> files` next to it with the pictures. The page uses relative paths to the folder, so you can move both together. A picture file with the same name and other content gets a number, for example `fig 2.png`. The app never replaces a file that it did not write.
- **Export HTML** in a browser and on the iPad downloads one page file with the pictures inside it. A remote picture keeps its web address.
- A page with a formula carries the KaTeX style and the 20 KaTeX fonts inside the page file, as `data:` addresses. The page file grows by about 340 KB, and it shows the formulas right when you open it alone with no network. A page with no formula carries none of it.
- A picture that x-editor cannot read keeps its path in the page, and a short message names it.
- The exported page has a light style and a dark style, and it follows the setting of the reader. It does not use the theme of the document.
- The Markdown file does not change. Export HTML never writes into it.

## Folds and toggle blocks

A fold hides a part of the document on this machine only. The text stays in
the document, in the export, and on the other machines.

![A folded heading with its marker, a closed toggle block, and the guides of a nested list](docs/images/folds.png)

- Point at a heading. An arrow shows left of it. Click the arrow, and the blocks below the heading hide, up to the next heading of the same or a higher level. A marker after the heading shows the number of hidden blocks, for example `… 2 blocks`. Click the arrow again to show the blocks.
- A list item with sub-items has the same arrow. It hides the sub-items, and the marker shows their number, for example `… 3 items`.
- On the iPad, the arrows always show. Tap an arrow.
- `Mod+Enter` (Cmd+Enter on macOS, Ctrl+Enter on Ubuntu) acts on the block at the cursor, like Notion:
  - In a toggle block, the title or the body, it opens or closes the toggle. A close that hides the cursor puts it at the end of the title.
  - In a heading with a section, or in a list item with sub-items, it folds or unfolds it.
  - In a task item, it ticks or unticks the checkbox. A task item with sub-items ticks too.
  - In a table and in a code block, it keeps its own action: a new line after the block.
- `Mod+Alt+Enter` folds or unfolds the block at the cursor too. The palette has **Fold or unfold the block at the cursor**, **Fold all headings**, and **Unfold all**.
- The folds of each document stay on this machine after a restart. Another machine and the iPad keep their own folds.
- The cursor never goes into a hidden block. The arrow keys skip the hidden blocks. A search match, a find match, **Go to heading**, a link, or a tag inside a fold opens the fold first.
- Export, Copy, and print hold every block, folded or not.
- A toggle block has a title line and a body that holds any blocks. Click the arrow left of the title to open or close the body. A new toggle block starts closed, with the cursor in its title.
- To add a toggle block, type `/` and pick **Toggle** (the **+** of the block handle opens the same menu), type `>> ` at the start of an empty line, or use the palette command **Insert toggle block**.
- Enter in the title goes into the toggle. The cursor goes to the start of the first body line, and a closed toggle opens. Enter adds no new line. If the body is one empty line, the cursor goes into that line.
- The text after the cursor moves with Enter. It becomes a new first line of the body, in front of the old body. If the first body line is empty, the text goes into that line. No text is lost. At the start of the title, the whole title moves down, and the title is empty.
- Shift+Enter in the title does nothing. It adds no space and no line, and the console shows no error. In every other block, Shift+Enter keeps its hard break.
- Enter in a heading, in a list item, and in every other block keeps its own action. Backspace at the start of an empty title takes the toggle away and keeps the body as normal blocks.
- The title of a toggle block can be a heading of level 1 to 6 (unit 38J). To make one, type `/` and pick **Toggle heading 1**, **Toggle heading 2**, or **Toggle heading 3**. With the cursor in a title, use the **¶** text style button of the toolbar, or `Mod+Alt+1` to `Mod+Alt+6` (`Mod+Alt+0` gives a plain title again). The title shows at the size of that heading, the **Outline** lists it, and the Web view and Export HTML show it as `<summary><h2>`.
- Enter on an empty last line of a toggle body moves the line out, after the toggle, the same as Enter on an empty last item of a list.
- Drag a block with the block handle onto the title of a closed toggle. The title gets a frame, and the block goes to the end of the body. The toggle stays closed. In an open toggle, drop the block at a place in the body.

### Move blocks between levels

`Tab` and `Shift+Tab` move the block at the cursor between the levels of
the toggle blocks and the lists, like Notion.

- `Tab` moves the block into the toggle block or the list right above it, as its last block. A closed toggle opens. A list item with an item above it becomes a sub-item, as before.
- `Tab` under a plain paragraph or a heading, and on the first block, does nothing. The cursor stays in the editor.
- `Shift+Tab` moves the block out one level, to right after its toggle or its list item. An item of a nested list moves to the outer list.
- Backspace at the start of an empty line in a toggle body or in a list item moves the line out one level. An empty item of a nested list moves to the outer list.
- With a selection over several blocks, `Tab` and `Shift+Tab` move all of them.
- In a table, `Tab` and `Shift+Tab` move between the cells. In a code block, they indent the line. In the tag list, `Tab` puts the tag in.
- One `Mod+Z` takes back one move. The new structure syncs to every machine and the iPad. The open state of each toggle stays on each machine.
- The palette has **Move the block into the toggle or the list item above**, **Move the block out one level**, and **Open or close the toggle, fold or unfold, or tick the task at the cursor**.
- The open state of a toggle block belongs to this machine, like a fold. The title and the body sync to every machine. A toggle block from another machine, from an import, or from a paste starts closed.
- The Markdown of a toggle block is the HTML element `<details>`, which GitHub shows the same way:

  ```
  <details>
  <summary>Title</summary>

  The text of the body.

  </details>
  ```

  A title with a heading level 2 is saved as `<summary><h2>Title</h2></summary>`. A `<summary>` with other HTML loads as a plain title, as before.

## Columns

A layout of columns puts 2 to 4 blocks side by side, like Notion. Each column
holds any blocks: text, a list, a toggle, a table, an image, or code.

- Make columns with a drag. Point at a block, and drag its block handle to the left or right edge of another block. A vertical line shows where the new column goes. Drop the block, and the two blocks sit side by side.
- Drag a block to the left or right edge of a block in a layout. The block becomes a new column. A layout has 4 columns at most. A drop on the edge of a layout with 4 columns is a normal move.
- Make columns with a menu. Type `/` and pick **2 columns**, **3 columns**, or **4 columns**. The palette has **Insert 2 columns**, **Insert 3 columns**, and **Insert 4 columns**. Each column starts with one empty line.
- Change the widths. Point at the gap between two columns, and drag it. The two columns next to the gap change, and the width of each column is a whole percent from 10 to 90. Equal widths are the default and save no number.
- Drag a block out of a column to above or below the layout. It moves like any other block.
- A column with no block goes away. Backspace on the only empty line of a column also takes the column away. A layout with one column left turns back into normal blocks.
- A layout inside a column is not possible. A layout inside a toggle block is possible, and a toggle block inside a column is possible.
- On a narrow screen, the columns stack top to bottom with the left column first. The editor must be at least 600 px wide to show columns. An iPad window of 834 px or more keeps the columns down to an editor width of 500 px.
- A thin vertical line in the gap between two columns shows where one column ends. It uses the muted text color of the theme, so it stays clear in each of the 15 themes. The line gets stronger when you point at the gap, and the drag handle stays on top of it. A stacked layout on a narrow screen has no line.
- Print and **Export as PDF** keep the columns side by side, with a light gray line in the gap. The line is a screen and print style only. It adds nothing to the Markdown file.
- Source mode shows the markers as text and you can edit them. A change in the source shows in the editor after a short pause.
- The columns and the widths sync to every machine and the iPad. One `Mod+Z` takes back one move.
- The Markdown file has hidden comment markers. The first column has no marker of its own, because `<!-- columns -->` opens it. The width of a column goes in the marker that starts it:

  ```
  <!-- columns -->

  ## Left

  Text A

  <!-- column 40% -->

  ## Right

  Text B

  <!-- /columns -->
  ```

  - `<!-- columns 60% -->` gives the first column a width. `<!-- column -->` starts a column with no width.
  - A width outside 10 to 90, a layout with 1 or 5 columns, and a marker with no partner stay as HTML text, byte for byte.
  - A Markdown tool that hides HTML comments shows the blocks one after the other, with no visible marker.

## Settings

Settings holds the hub connection, the theme, Page setup, the toolbar, the offline copy, File
storage, Spelling and Folder (in the desktop app), Visual issues, the keyboard shortcuts, and About. Open
it with the gear (⚙) at the top of the document list, with `Mod+,`, or with the
palette command **Open settings**.

![The Settings window with the keyboard shortcuts and the search box](docs/images/settings.png)

The **search box** at the top filters the rows of every section while you type.

- With no text in the box, Settings shows one section at a time, as before.
- With text, Settings shows every section that has a match, in one list. The list of sections on the left shows only those sections, and a click on one takes you to it. The box keeps its text while you click.
- Type several words, in any order. A row shows when every word is in its label, in its hint, in an option of its list, or, for a shortcut, in its name or its keys. The case and the accents do not count. For example, `size font`, `FONT SIZE`, and `fönt sïze` find the same rows.
- A row shows with its hint and its label, for example **Page width** with **Full width**. The title of its section and the heading above it count as words of the row, so `page size` finds **Font size** in **Page setup**.
- A match on the title of a section shows the whole section. A match on a heading, for example **Indent guides**, or on the hint of a block, shows the whole block.
- When no row matches, the line `No setting matches "your words".` shows.
- **Clear** (or Escape) empties the box, and Settings shows the section of before. A second Escape closes Settings. Close and open Settings again, and the box is empty.
- `Mod+F` puts the caret in the box while Settings is open. The find of the editor and the find of the browser stay closed.
- A row that the app hides on purpose stays hidden, for example **Language** in Spelling on macOS. The search does not find it.
- On the iPad, the box has a text size of 16 px, so the page does not zoom when you tap it.

## Toolbar

The toolbar sits above the document. Each button shows its name and its shortcut in a tooltip.

- The **Text style** button is one small square, like the other buttons. It shows ¶ in a paragraph and H1 to H6 in a heading.
  - A click opens a menu: **Paragraph** and **Heading 1** to **Heading 6**. A check mark shows the current style.
  - Enter or Space on the button opens the menu. The arrow keys move, Enter picks, and Escape closes the menu.
- The toolbar has no theme list, no theme button, and no **Page setup:** note. To change the theme, open **Settings**, then **Theme**. The palette has **Choose theme** and one **Document theme** row for each theme.

### Arrange the toolbar

**Settings**, then **Toolbar**, lists every button, also **Export Markdown**, **Import Markdown**, the line numbers button, and the view switch. The palette command **Settings: Toolbar** opens it.

- Drag the grip (⠿) of a row to move the button. A blue line shows where it lands.
  - On an iPad, hold the grip for half a second, then drag.
  - With a keyboard, press Alt and the Up or Down arrow on the grip.
- The switch of a row shows or hides the button. A shortcut still works when its button is hidden. For example, `Mod+B` bolds with **Bold** hidden.
- **Reset** gives back the default order, shows every button, and turns the floating toolbar off.
- The order and the hidden buttons belong to each device. They do not sync. A saved order that lacks a new button puts the button at its default place.
- The bar puts a thin separator between two groups of visible buttons, so a group that you empty leaves no extra line.

### Floating toolbar

The floating toolbar is off by default. Turn on **Show the floating toolbar** in **Settings**, then **Toolbar**.

- It has its own list of buttons and its own order. The default buttons are **Bold**, **Italic**, **Highlight**, **Text and background color**, **Text size**, **Link**, and **Text style**. The view switch stays on the main toolbar.
- Drag its grip (⠿) to move it. A finger works too. The arrow keys move the focused grip. The place stays after a restart.
- **Rotate the floating toolbar** makes it vertical. **Fold the floating toolbar** makes it a round dot. Tap the dot to open it again.
- The bar stays inside the window when you resize the window.
- A button of the floating bar works on the selected text. Typing in the editor works while the bar shows.

## Report a visual issue

A round button at the bottom right of the window, with the label **Report a
visual issue**, sends a report about what you see. The report holds a picture of
the part of the screen that you choose, your drawing on it, and a comment. The
hub stores the report. The desktop app, a browser tab, and the iPad web app all
show the button.

1. Click the round button. The page dims.
2. Drag over the part of the screen with the issue. Press Esc to drop the drag. Press Esc again to stop. An area under 16 x 16 pixels takes no picture.
3. Draw on the picture with the red pen. **Undo** removes the last stroke. **Clear** removes all strokes.
4. Write a comment of 1 to 5000 characters. The comment is required.
5. Click **Send issue**. The toast says `Issue sent. Thank you.`

If the send fails, the editor stays open with your drawing and your comment. Click **Send issue** again.

- The report needs a connection to the hub. With no hub, **Send issue** shows an error and keeps the drawing.
- The hub keeps each report in a folder `visual-issues/<id>/` of its data folder, with `report.json` and `picture.png`.
- The report also names the screen (for example editor or settings), the window size, the theme, the open document, and the view mode.
- Focus mode, print, and **Export as PDF** hide the button. Settings has no switch to hide it.
- Settings, **Visual issues** lists the reports. Open reports come first, then resolved reports, with the newest first in each group. The section shows the count of open reports. An open report has a field for a note and the button **Mark resolved**. A resolved report stays on the list with its note.

The guide for developers is [docs/visual-issues.md](docs/visual-issues.md).

## Page setup and indent guides

**Page setup** in Settings sets how the page looks on this machine, for every
document. `Mod+P`, then **Open page setup**, opens it.

![The Page setup section of Settings](docs/images/page-setup.png)

- **Page width**: 560 px to 1,400 px, or **Full width**. A narrow window uses its own width.
- **Side margins**: 0 px to 96 px. A narrow window uses at most 8% of its width for each side.
- **Font size**: 12 px to 24 px. The headings, the title, and the Markdown source follow it.
- **Line spacing**: 1.00 to 2.40.
- **Paragraph spacing**: 0 px to 24 px above and below each paragraph.
- **Letter spacing**: -0.05 em to 0.20 em.
- **Marker gap**: 0.20 em to 1.00 em, 0.30 em by default, in steps of 0.05 em. It is the space between the dot, the number, the checkbox, or the toggle arrow and its text. The guides and the fold arrows move with it. In **Grid inside indents** and **Page rulers**, the gap stops where the marker keeps its room on the guide step.
- The list markers follow the font size and the line spacing. The dot, the number, the checkbox, and the toggle arrow sit on the first line of their text, one marker gap before it.
- Each slider has a **−** and a **+** button beside it. One press moves the slider one step. A button is off at the end of the range.
- Each field shows its value and has **Reset**. **Reset all**, or the palette command **Reset page setup**, gives back the defaults. The defaults give the look of the theme of the document.
- **Fonts and colors**: **Color theme** (the colors of one of the 15 themes), **Text font** (15 fonts, one from each theme), and **Code font** (SF Mono, Menlo, Consolas, Ubuntu Mono, DejaVu Sans Mono, and Liberation Mono). Each list starts with **Document theme**. With **Document theme**, the `theme:` line of the document decides, as before. A pick applies to every document on this machine and wins over the theme of the document. The other machines keep their own choice, and the file does not change.
  - Each font keeps the fallback fonts of its theme, so macOS, Ubuntu, and the iPad show a close match. A sample line under each list shows the pick in its font or in its colors.
  - The Text font reaches the text, the headings, the title, and the line numbers. The Code font reaches the code blocks, the Markdown source, and the version history.
  - With **Document theme**, the code blocks use the code font of the theme, the same font as inline code. Before 1.2.1, the code blocks used the plain monospace font of the browser.
  - The toolbar has no theme list and no theme button. **Settings**, then **Theme**, changes the theme of the document, for the fonts on this machine and for the other machines. While **Color theme** is not **Document theme**, the colors of this machine win over that theme.

  ![The Fonts and colors block of Page setup](docs/images/page-setup-fonts.png)

- **Show indent guides** (on by default) turns the guides on or off. **Guides in nested lists** (on by default) turns off the list guides only.
- **Guide mode** (**Under parent markers** by default):
  - **Under parent markers**: a thin line below the marker of each list item along its nested list, and along the body of a toggle block.
  - **Grid inside indents**: each level of a list, a toggle block, and a quote is one guide step wide, in spaces of the text font. A guide stands on each step, so the guides make straight columns down the page.
  - **Page rulers**: a line at each step from the left edge of the text, down the whole page, also through plain paragraphs. Each line sits a little left of its step, so no line touches the first letter of a line of text.
- **Guide step** (4 spaces by default): the step of the two grid modes, and of the guides in the Markdown source and in code blocks. A tab counts as 4 spaces.
- **Color** (**Theme text color** by default, or **Custom color** with a color picker), **Opacity** (0% to 100%, 24% by default, with **−** and **+**), **Max number of lines** (1 to 10 from the left, or **All**), **Line thickness** (1 px, 2 px, or 3 px), and **Line style** (solid, dashed, or dotted). They apply to the editor, the Markdown source, and code blocks.
- The guides do not change the document and do not show in a print. The palette command **Show indent guides** or **Hide indent guides** turns them on or off.

![The options of the indent guides in Page setup](docs/images/indent-guides.png)

## Colored text

Select text or put the cursor in a block, then click **A** in the toolbar.
The menu has two columns, **Text color** and **Background color**, each with
**Default** and 9 colors: gray, brown, orange, yellow, green, blue, purple,
pink, and red. Under **Background color**, a hint names where a pick goes:
`Colors the selected text`, `Colors the whole block`, or `Colors the whole toggle`.

![The color menu of the toolbar over a document with colored text](docs/images/colors.png)

- With text selected, a pick colors the selected text, and the selection stays. **Default** removes the color of its column.
- With nothing selected, **Background color** colors the whole block (see below). **Text color** applies to the text that you type next.
- Text can have one text color and one background color at the same time.
- `Mod+Shift+H` applies the last color of the menu again, with the same rules for a selection and for the whole block. This machine keeps the last color after a reload and a restart. It does not go to the other machines or into the document, and **Reset all** of Page setup keeps it. With no last color yet, the key does nothing.
- The menu works with the keyboard: the arrow keys move, Enter picks, and Escape closes. On the iPad, tap the button and an entry.
- `Mod+P` has a row for each color, for example **Text color: Blue** and **Background color: Default**.
- x-editor shows a muted shade of each color, with a light set and a dark set. The shades follow the theme of the document, or the **Color theme** of Page setup. The highlight `==text==` stays as it is.
- A print and a PDF use the light shades, which read on white paper.
- A paste from another app keeps a color only when it is one of the 9 names. A copy and a paste inside x-editor keep every color.

The Markdown file keeps each color as an HTML span with a CSS color name:

```markdown
<span style="color: blue">blue text</span>
<span style="background-color: yellow">yellow background</span>
<span style="color: red"><span style="background-color: yellow">both</span></span>
```

Bold, italic, strikethrough, a highlight, and a link stay in one piece around
a color span. A format that goes on past the color stays outside the span:

```markdown
**<span style="color: red">bold</span> and more bold**
```

When a color starts inside a format and ends after it, x-editor splits the
color span in two, not the format.

Typora and Obsidian show these colors. GitHub shows the plain text. The
Markdown source and Side by side show the raw span. x-editor reads a span with
other spaces or a semicolon at the end, and saves it in the form above. Any
other HTML, for example a span with another color name or with two properties,
stays as it is, byte for byte.

### Background color of a whole block

![A background color on two paragraphs and on three toggle blocks, one inside another](docs/images/block-colors.png)

- Put the cursor in a paragraph, a heading, a list item, a task item, a quote line, or a table cell. Select nothing. Pick a **Background color**. The color goes to all the text of that block.
- Put the cursor in the title of a toggle block. Pick a **Background color**. The color goes to the whole toggle, the title and the body, in one box. The box looks the same when the toggle is open, closed, nested in another toggle, and in a print. The blocks in the body keep their own colors on top of the box. A selection that stays inside the title colors the whole toggle too, because a title holds no format.
- A new pick replaces the background color of the block or the toggle. **Default** removes it. If the block has a color on part of its text, the whole-block pick takes that color away first, and then colors all the text with one span.
- Text color, bold, italic, links, and inline code stay as they are. Inline code takes the background color too.
- Select text first, and the background colors only that text, as before. The highlight `==text==` is a separate format.
- An empty block, a block with only spaces, and a code block have no text to color. A pick there applies to the text that you type next, or does nothing in a code block. A pick with the cursor in a table colors the text of that cell. The table, a divider, and an image keep their look.
- A new line made with Enter has no color.

The Markdown file keeps a whole-block color as one span around all the text of
the block, and a toggle color on its `<details>` tag, with the same 9 names:

```markdown
<span style="background-color: yellow">All the text of this paragraph.</span>

<details style="background-color: green">
<summary>Plan</summary>

The body is in the same box.

</details>
```

A viewer that reads the HTML style, for example Typora and Obsidian, shows
the box of a `<details>` with a color. GitHub shows a plain toggle. Another
`<details>` attribute or style, for example `open`, loads as a toggle with no
color and saves as a plain `<details>`. A `<details>` with no style loads as
before.

## Text sizes

Select text, then use the size box in the toolbar, left of the **A** button. The
box shows the size of the selected text in points, for example `14`. It stays
empty for the default size and for a selection with more than one size.

- Click the box. The menu has a number field and a list: **Default**, 8, 9, 10, 11, 12, 14, 18, 24, 30, 36, 48, 60, and 72 pt.
- Pick a size from the list, or type a whole number from 8 to 72 and press Enter. Any other entry shows an error and the menu stays open.
- **Default** removes the size. Default text has no span in the file.
- With text selected, a pick sizes the selected text, and the selection stays. With nothing selected, a pick applies to the text that you type next.
- `Mod+Shift+.` makes the text one size larger and `Mod+Shift+,` makes it one size smaller. Each key moves one step in the list. Default text counts as 12 pt, so one step up gives 14 pt. The steps stop at 8 and 72.
- `Mod+P` has a row for each size, for example **Text size: 24 pt**, and the rows **Text size: Default**, **Make the text one size larger**, and **Make the text one size smaller**.
- A heading keeps its own size until you set a size inside it. A size inside a heading sets the text to that size.
- Text can have a size, a text color, and a background color at the same time.
- The Source mode shows the span as text, and the size box is off there. A print and a PDF keep the sizes.
- On the iPad, tap the box and an entry. The menu puts the focus on the list and not in the number field, so the soft keyboard stays closed. Tap the number field to type a size.
- A paste from another app keeps a size in whole points from 8 to 72, for example `font-size: 20pt`. A size in px, a size in other units, and a size out of range are left out. A copy and a paste inside x-editor keep every size.

The Markdown file keeps each size as an HTML span with a CSS size in points:

```markdown
<span style="font-size: 14pt">fourteen points</span>
<span style="font-size: 18pt"><span style="color: red">red and large</span></span>
```

A size and a color are separate spans, because each span holds one property.
The size span is always the outer one. x-editor reads a span with other spaces
or a semicolon at the end, and saves it in the form above. Any other HTML, for
example a size of 7 pt, 73 pt, `12px`, `1.5em`, `14.5pt`, `14PT`, a span with two
properties, or a size span inside a size span, stays as it is, byte for byte.

GitHub drops the style and shows the plain text. The Markdown source and Side
by side show the raw span.

## Math

x-editor draws LaTeX formulas with KaTeX, in the editor, in a print, and in a PDF.

- Type `$x^2$` in a line. The formula appears when you type the closing `$`. Click the formula to edit it in a small box.
- Make a block. Type `/` and pick **Math**, or type `$$` and a space at the start of an empty line. The block shows the LaTeX text, and the formula below it. Edit the LaTeX text in the block.
- `Mod+P` has **Insert inline math** and **Insert a math block**. **Insert inline math** turns the selected text into a formula, or inserts `x` at the cursor and opens the box.
- The formula takes the text color of the theme, in all 15 themes. A print and a PDF show it in dark text on white.
- The Source mode shows `$x^2$` and the `$$` lines as text. The KaTeX fonts load with the app, and the iPad keeps them in its offline copy.

The Markdown file keeps the common forms:

```markdown
The area is $x^2 + y^2$ here.

$$
\int_0^1 x\,dx = \frac{1}{2}
$$
```

A dollar amount stays text, so the file does not change on a save. x-editor
follows the Pandoc rule for a formula in a line:

- The opening `$` needs a character that is not a space right after it.
- The closing `$` needs a character that is not a space right before it, and no digit right after it.
- So `costs $5 and $10`, `$HOME and $PATH`, and `US$5 to US$10` are text. x-editor saves a lone `$` with no backslash.
- A pair of `$$` in a line is always a formula.
- When a text has a dollar pair that reads as a formula, x-editor saves each of its dollar signs with a backslash, for example `\$x\$`. A text with a pair of `\$` stays text.
- While you type, a closing `$` after a space, for example `costs $7 and $`, does not start a formula.

A fenced code block with the language `latex` stays a code block with a
preview, and its file keeps the fence. Only the exact language `LaTeX`, with
those capitals, is a math block and is saved as `$$` lines.

### Repair escaped math

An older build of x-editor (before 2026-11-25) had no math. It saved a formula as
escaped text, for example `\$X\$` or `\$\$ X \= (d, c) \$\$` on one line. Such a
file shows the dollar signs and the LaTeX text, not a drawn formula.

- Press `Mod+P` and run **Repair escaped math**. The dialog counts the runs in all your documents, open and closed. It says, for example, `Found 8 math runs in 2 documents.` and lists each document.
- Click **Repair** to write them as real math. Click **Cancel** to change nothing. A count of zero says `No escaped math found.`
- Each `$ ... $` run becomes a formula in the line. A `$$ ... $$` alone on its line becomes a math block. The backslashes of the older build are gone. The backslashes of the LaTeX stay, for example `\ldots`.
- Every other line stays as it is. A dollar amount such as `costs $5 and $10`, a code span, a code block, and a link text stay as they are.
- The hub saves the old text as a version first. You can restore it from the version history. The other Macs and the iPad get the repaired text, and the sync folder file holds `$X$` and `$$` lines.
- Limit: if you wrote `\$x\$` on purpose to show a dollar text, the command makes a formula of it. The command needs the hub to answer. A document that the hub does not answer for stays as it is, and the dialog counts it as skipped.

A tool with no math support shows the dollar signs and the LaTeX text as plain
text.

## Sync folder (desktop app)

The desktop app writes every document as a Markdown file into a folder on
the disk. Other apps, for example Finder, Typora, or Obsidian, can read the
files.

- The folder is `~/Documents/x-editor` on macOS and Ubuntu. The app makes it at the first start.
- Documents with no group sit at the top of the folder. Each custom group is a subfolder with the group name. Pin, template, and daily-note marks do not change the place.
- The file name is the title and `.md`. A character that a file name cannot hold, for example `/` or `:`, becomes `-`. A document with no title gives `Untitled.md`.
- A second document with the same name in one folder gets ` 2`, then ` 3`, for example `Notes.md` and `Notes 2.md`. The older document keeps the plain name. The case of the letters does not count.
- The file text is the same text as **Export Markdown**.
- The app writes a file 2 seconds after you stop typing, when an edit from another machine arrives, and at quit. It writes a temp file first and then renames it, so a cut write never leaves a broken file.
- Each machine writes every document into its own folder, also the documents that you did not open on that machine.
- A rename in the app renames the file. **Move to group** moves the file to the subfolder of the group. A group rename renames the subfolder.
- **Delete** in the app moves the file to the macOS Trash (the trash on Ubuntu). A restore from the x-editor Trash writes the file again. A group delete moves its files, then its empty subfolder, to the macOS Trash.
- The app never overwrites a file that it did not write. When a file of that name is there, the new file gets the next free name, for example `Notes 2.md`.
- Changes that you make in Finder or in another app come back into x-editor in about 1 second. The app also reads the whole folder at the start and every 30 seconds, so a change that the watch missed comes back too:
  - A new `.md` file becomes a new document. A file in a subfolder goes into the group of that subfolder.
  - If the hub is away when you add the file, the other Macs get its text when the hub comes back. Before, they kept an empty file.
  - A new subfolder becomes a new custom group with the folder name.
  - A new folder with the name of a group joins that group. The case of the letters does not count. The app makes no second group and no folder with ` 2`.
  - When two Macs make the same new folder at the same time, both Macs end with one group and the same folder name. No file moves.
  - Two groups that you name the same in the app still get two folders, for example `Notes` and `Notes 2`.
  - A rename of a file sets the document title to the new file name without `.md`. A move into another subfolder moves the document into that group. A move to the top makes it ungrouped.
  - A rename of a subfolder renames the group.
  - A deleted file sends its document to the x-editor Trash for 30 days. A deleted subfolder removes the group and sends its documents to the x-editor Trash.
  - An edit of a file merges the changed parts into the document, as **Source** mode does. Edits that other machines make at the same time stay.
  - When the app and the file changed the same part in two ways, the document keeps both texts, the text of x-editor first and the text of the file after it.
- Changes that you make while the app is closed come back at the next start.
- The first link of a folder sends nothing to the Trash. The app adds the `.md` files that it finds and writes the missing documents.
- The app leaves some files alone and does not make documents of them:
  - files that are not `.md`, hidden files (the name starts with a dot), and folders inside a group folder.
  - the folder `images`. It is the image folder of the app (see **Images and file links**), so it is never a group.
  - a `.md` file over 2 MB, or a file that is not UTF-8 text. **Settings**, then **Folder**, lists such a file with the reason.
- **Show in Finder** in the row menu selects the file of a document in Finder. On a group, it opens the subfolder. On Ubuntu, the item says **Show in folder**. A file that the app did not write yet shows a short message. Try again after a few seconds.
- **Settings**, then **Folder**, shows the path of the folder, **Change...**, and **Show in Finder**. **Change...** picks another folder, and the app writes every document into it. The old folder stays as it is.
- When the folder is missing, for example on a drive that is not there, the app writes nothing and does not make the folder again. **Settings**, then **Folder**, shows the error. The app writes again when the folder is back, or when you choose another folder.
- Each machine keeps a hidden list of its files in `folder-link.json` in the app data folder. The list links each file name and file number to a document, so a rename or a move in Finder finds its document. The `.md` files hold no id and no mark of x-editor.
- Each machine also keeps the last text that it wrote for each file, in the folder `folder-link-base` of the app data folder. The merge of an outside edit compares the file with that text. These texts never sync.
- The iPad web app and a browser have no folder, no **Folder** section, and no **Show in Finder**.

## Images and file links

Drop a file from Finder (or the file manager) into a document in the desktop app.

- An image file (`.png`, `.jpg`, `.jpeg`, `.gif`, `.webp`, `.svg`) is copied into the folder `images` of the sync folder, for example `~/Documents/x-editor/images/photo.png`. The text of the document gets `![photo](images/photo.png)`. The path is relative to the sync folder.
  - A second image with the same name gets ` 2`, for example `photo 2.png`. A space in the path shows as `%20`.
  - The limit is 20 MB for each image. A larger image shows the message "The image is larger than 20 MB. Nothing was inserted." and nothing changes.
  - A pasted image file works the same way in the desktop app. A browser tab and the iPad web app still refuse a pasted image file.
  - The app does not overwrite an image that is already in `images`. The folder `images` is the image folder of the app, so it is never a group.
  - When x-editor cannot add a dropped or pasted file, it shows one message and inserts nothing. Each failed file has its own message:
    - No sync folder is linked: "Link a sync folder in Settings before you drop or paste images."
    - The file has no path on disk, for example a file that a web page made: "x-editor cannot read the path of this file, so it added no link." (An image of that kind still works, because x-editor reads its bytes.)
    - The drop holds no file: "x-editor found no file in this drop. Nothing was inserted."
    - You open another document while x-editor reads the file: "The document closed before x-editor could add the dropped file. Nothing was inserted."
- The hub keeps a copy of each image in the folder `images` of its data folder. Another Mac writes the copy into its own `images` folder, about 10 seconds after it connects to the hub. The iPad web app and a browser tab load the image from the hub. With no hub, the image uploads when the hub is back.
- Drag the handle at the bottom-right corner of an image to resize it. The height follows the width. The arrow keys also change the width, by 10 px, or by 50 px with Shift. The smallest width is 32 px.
  - A resized image is saved as `<img src="images/photo.png" alt="photo" width="300">`. Typora, GitHub, and VS Code show that size.
  - An image that you never resized stays `![photo](images/photo.png)`. **Original size** in the bar of the image returns to this form.
- **Hide image** in the bar of an image hides it. The image shows as one line, for example `photo.png (hidden)`. A click on the line shows the image again.
  - **Show images** in the **View** menu, and **Show images on or off** in the command palette, hide or show all images.
  - The choice belongs to this machine. The Markdown text and the synced document do not change, so every other app and machine still shows the image.
  - **Hide image** hides every use of the same image file in one document.
- Point at an image, or select it, to see its bar. The bar holds the buttons of the next points. It sits above the image.
  - **Caption**: click under the image and type. Press `Enter` to save and `Esc` to undo. The caption is the title of the image in the Markdown text: `![alt](fig.png "My caption")`. An empty caption removes the title. An old title of an image shows as a caption. The caption prints under the image.
  - **Alt**: the **Alt** button opens a small field for the alt text. A screen reader and a broken image show it.
  - **Full screen**: a double click on the image, or the **Full screen** button, shows the image large over the page. Press `Esc` or click to close. This works on the iPad (tap the button).
  - **Align left**, **Align center**, **Align right**: the image is saved as `<img src="fig.png" alt="alt" width="300" title="My caption" align="center">`. A second press on the same button goes back to the plain form. An aligned image has its own line.
  - **Link**: the **Link** button adds, edits, or removes a link on the image. The text is the standard form `[![alt](fig.png)](https://example.com/)`. `Mod+click` on the image opens the link (`Ctrl+click` on Ubuntu). A plain click selects the image. x-editor opens only web addresses, mail addresses, and documents, never a program or a script.
    - The link stays after a reload and on every machine. The Web view, **Export HTML**, and print keep it.
  - **More** (the `…` button) lists the actions of the next points. The desktop app shows all of them. A browser tab and the iPad web app show **Copy image** only, and only when the browser allows the clipboard.
  - **Copy image** puts the picture on the system clipboard as a PNG.
  - **Show in Finder** (**Show in folder** on Ubuntu) shows the picture file in Finder. It works for a picture file inside the sync folder.
  - **Replace image…** (desktop app) asks for another image file. The new file is placed like a dropped file. The width, caption, alt text, alignment, and link stay.
  - **Crop image…** (desktop app) opens a crop box over the picture. Drag the handles or use the arrow keys, then click **Apply**. x-editor writes the new picture as `fig (crop).png` next to the original file, then `fig (crop 2).png` and so on. The original file stays, and the image points at the new file. A `.svg` or a `.gif` picture cannot be cropped, and the app says so.
- Any other file becomes a link with the file name as text and the full path as the address, for example `[report.pdf](/Users/you/Downloads/report.pdf)`. x-editor does not copy the file.
  - Edit the link text like any link text. The path stays the same. A hover over the link shows the full path.
  - `Mod+click` on the link opens the file in its default app (`Ctrl+click` on Ubuntu). A plain click edits the link text.
  - x-editor does not open programs or scripts, for example `.app`, `.command`, `.sh`, `.exe`, or a file with the execute permission. It shows a message and opens nothing.
  - A machine that has no file at that path shows "This file is not on this machine."
- The iPad web app and a browser tab show images from the hub. They have no drop of files, and `Mod+click` on a file link shows "A link to a file opens in the x-editor desktop app only."

### Pictures from any folder of the sync folder

A document can show a picture from any folder inside the sync folder. You write the path in the text of the document. You do not drop the file.

- Write the path of the picture relative to the folder of the document file. Examples:
  - A document at the top of the sync folder: `![fig](blog-figures/fig.png)`.
  - A document in a group folder: `![fig](../blog-figures/fig.png)`, or `![fig](blog-figures/fig.png)` when `blog-figures` is at the top (see the next point).
  - A name with spaces or round brackets: `![fig](<blog-figures/fig (v2).png>)` or `![fig](blog-figures/fig%20(v2).png)`. Both forms work, as in Typora.
  - The path `images/photo.png` keeps its meaning from the section above. It is relative to the sync folder.
- x-editor never changes the path. The file of the document and the export keep the text as you wrote it.
- If x-editor does not find the picture next to the document file, it also looks from the top of the sync folder.
  - Example: a document in the group `BLOGPOST` has `![fig](blog-figures/fig.png)`. It shows `blog-figures/fig.png` of the top of the sync folder when `BLOGPOST/blog-figures/fig.png` does not exist.
  - If the same name exists in both places, the file next to the document wins.
  - A document that you move to a new group, or back to the top, keeps its pictures. You change no path. The picture shows again in 5 seconds at most.
  - This works on this Mac, on the other Macs, and on the iPad. A Mac that has no file gets the hub copy at the same path from the top of its sync folder.
  - A path with `..` above the sync folder never uses this rule. It stays refused.
- The picture types are `.png`, `.jpg`, `.jpeg`, `.gif`, `.webp`, and `.svg`. The limit is 20 MB for each picture.
- A path that leaves the sync folder shows a placeholder and nothing is read. This covers `../../secret.png`, an absolute path, and a link in the folder that points outside it.
- A picture that does not exist shows a placeholder with its path. Nothing else happens.
- When the file changes on disk, the open document shows the new picture in about 1 second with no reload. For example, an app that draws on `fig.png` and saves it.
- The hub keeps a copy of each picture that any `.md` file of the sync folder shows, open or closed (unit 35E). It does not copy the other files of the folder.
  - x-editor reads the picture paths of each `.md` file in the sync folder and in its group folders. It reads again when a file changes, also when another app such as Finder or x-pdf writes it.
  - It reads `![alt](path)`, `![alt](path "title")`, `![alt](<path with spaces>)`, `<img src="path">`, and a picture inside a link. It skips code spans and code blocks.
  - Another Mac writes the picture to the same path in its own sync folder, for example `~/Documents/x-editor/blog-figures/fig.png`. It does this when the document is open and when it is closed.
  - x-editor never replaces a file on that Mac that differs from the hub copy and that x-editor did not write. It keeps both files and lists the file in **Settings, Folder** with "Differs from the hub copy. x-editor changed neither."
  - The iPad web app and a browser tab load the picture from the hub. A new version shows in 5 seconds at most.
- The app x-pdf writes a copy with ink as `<name> (ink).png` in the same folder as `<name>.png` (unit 38K). x-editor shows the copy in place of the original. You type nothing.
  - Write the path of the original, for example `![fig](blog-figures/fig.png)`. When `blog-figures/fig (ink).png` exists, x-editor shows it. When it does not exist, x-editor shows `fig.png`.
  - The copy always wins, also when it is older than the original. x-editor puts no mark on the picture.
  - The text of the document does not change. The file and the export keep `blog-figures/fig.png`.
  - The picture redraws by itself. A Mac shows a new copy in about 1 second. The iPad and a browser tab show it in 5 seconds at most.
  - The hub keeps the copy, so the other Macs, the iPad, and a browser tab show it too.
  - A path that already names a copy, for example `<blog-figures/fig (ink).png>`, shows that file and nothing else.
  - A copy with no original file shows too.
  - The copy of `Fig.PNG` is `Fig (ink).png`. This is the rule of x-pdf.
- Limits:
  - x-editor sends at most 800 picture paths of all `.md` files together (400 before unit 38K). A `.png` path counts 2 paths, the original and its copy. A document in a group counts 2 more. The paths are taken in file order, and later paths wait.
  - x-editor does not read a picture that is written as a reference, for example `![alt][ref]`. It does not read a `.md` file over 2 MB or a file that is not UTF-8 text.
  - Typora and Obsidian still read a path from the folder of the document file. A path that works in x-editor through the top of the sync folder shows no picture in them.
  - If you delete a picture on one Mac, it comes back from the hub while a document shows it. This holds for an ink copy too. A deleted copy shows the original again only on a Mac with no hub connection.
  - Typora and Obsidian show the original, never the ink copy.
  - Ubuntu is not tested.

## Open a Markdown file from Finder

The desktop app opens `.md` and `.markdown` files from the system.

- macOS: right-click a Markdown file in Finder, then **Open With**, then **x-editor**. x-editor does not take over the default app for Markdown files. To make x-editor the default, use **Get Info**, then **Open with**, then **Change All**.
- Ubuntu: right-click a Markdown file in the file manager, then **Open With**, then **x-editor**. `pnpm install-fleet` writes the desktop entry with the Markdown type, and keeps the default app for Markdown files that you chose.
- The file shows as a row in the sidebar section **Opened**, with the file name as its title. The title is read only.
  - The section belongs to this Mac. The file is not a synced document. It does not go to the hub, the iPad web app, another Mac, or the sync folder.
  - The row menu (the `⋯` button, or a right click) holds **Show in Finder** (**Show in folder** on Ubuntu) and **Close**.
  - **Close** removes the row from the list. It never deletes the file.
  - The list stays after you quit and start x-editor again. The section holds at most 200 rows.
- Your edits save to the original file 2 seconds after you stop typing. x-editor also saves when you open another document, and when you quit.
  - x-editor writes a temporary file next to the original, then renames it. A power loss cannot leave half a file.
  - x-editor does not write a file that you did not edit. A plain open and **Close** leave the bytes of the file as they were.
  - The first save after an edit writes the text in the form of **Export Markdown**. Some marks can change in form, for example `-` bullets become `*` bullets.
- Another app can change the original file while the row is open. x-editor reads the change and merges it into the open text.
  - A part that only the other app changed takes the new text.
  - A part that both changed keeps both texts, with your text first.
  - x-editor never overwrites a file that changed outside x-editor and that it has not read yet.
- If the original file is gone or moved, x-editor writes nothing, and never makes the file again. The row shows "The file is not there any more." The text stays in the editor. Use **Close** to remove the row.
  - A file that is not UTF-8 text, or is larger than 2 MB, gets a message on the row. x-editor writes nothing to it.
  - If the file cannot be saved, the row shows "x-editor cannot save to the file."
- **Close** on the row that is open saves the last change first. If the file changed in the meantime, **Close** shows "x-editor did not close "<name>", because the last change is not in the file yet. Try again in a moment." and keeps the row.
- Open the same file again, and x-editor shows its row. It makes no second row.
- Drag a row from **Opened** into a group, or into **Ungrouped**, to make a synced document.
  - The document has the file name as its title. The row leaves **Opened**.
  - The document keeps the link to the original file. An edit in x-editor, on any machine, writes to the original file on the Mac where the file is. An outside edit of the original file merges into the document, as for a file in the sync folder.
  - Only the Mac where the file is writes to it. The other machines show the synced document, and never a path of another Mac.
  - Open the same file again, and x-editor opens that document.
  - A delete of the document ends the link. The file stays. **Undo** of the delete makes a document with a new id, so the link does not come back.
- A file in the sync folder opens as its own document, so x-editor refuses it with a message.
- The limits of **Import Markdown** apply: at most 2 MB, and UTF-8 text only.

## Export as PDF

`Mod+P`, then **Export as PDF**, prints the open document. In the desktop app,
**File**, then **Export as PDF…**, does the same.

![The print of a document: the title on top, the folded section open, and no app chrome](docs/images/print-preview.png)

- The desktop app shows a Save dialog with `<title>.pdf`, then saves the PDF. The paper is Letter in the United States, Canada, and a few more regions, and A4 elsewhere, from the region of the system. The margins are 2 cm.
- A browser and the iPad web app open the print sheet. On the iPad, **Print**, then the share button, then **Save to Files** saves a PDF.
- Only the document prints: the title on top, then the text. The sidebar, the toolbar, the status row, the line numbers, and the Markdown source do not print.
- Folded blocks and closed toggle blocks print open.
- The font size, the line spacing, the paragraph spacing, the letter spacing, the Text font, and the Code font of **Page setup** apply. The page width and the side margins do not, because the paper has its own.
- The text prints dark on white in every theme and every Color theme, and links print blue and underlined.
- Colored text and colored backgrounds print in the light shades, which read on white.
- In Source mode, the PDF shows the formatted document, not the Markdown.
- `Mod+P` opens the palette, not the print dialog.

## Spelling

The desktop app checks the spelling of the document as you type.

- A misspelled word gets a red line. Right-click it for up to 5 suggestions and **Add to dictionary**.
- The right-click menu also holds **Cut**, **Copy**, **Paste**, **Paste as plain text**, and **Select all**. On a link, it holds **Open link** and **Copy link address**.
- Code blocks, inline code, and the Markdown source show no red lines.
- **Settings**, then **Spelling**, turns the spellcheck on or off for this machine. The palette command **Turn spellcheck off** (or **on**) does the same.
- macOS uses its own spellchecker, with the languages of **System Settings**, **Keyboard**, **Text Input**.
- On Ubuntu, Settings also has **Language**. The app downloads the dictionary of a language from Google the first time, and keeps it on the machine.
- The iPad web app keeps the spellcheck of iPadOS.

## Keyboard shortcuts

`Mod` is Cmd on macOS and Ctrl on Ubuntu.

| Action | Keys |
|---|---|
| Search commands, documents, and text | Mod+P |
| Search commands only (the same list with `>`) | Mod+Shift+P |
| Open today's note | Mod+Shift+D |
| Find and replace | Mod+F |
| Search in Settings, while Settings is open | Mod+F |
| Export Markdown | Mod+S |
| Import Markdown | Mod+O |
| Paste as plain text | Mod+Shift+V |
| Next view mode (Editor, Source, Side by side, Web) | Mod+Shift+E |
| Next split layout (Single, 1x2, 2x1, 2x2) | Mod+Shift+S |
| Focus mode | Mod+Shift+Enter |
| Fold or unfold the block at the cursor | Mod+Alt+Enter |
| Enter in a toggle title: go into the toggle | Enter |
| Heading level of a toggle title (0 is a plain title) | Mod+Alt+0 to Mod+Alt+6 |
| Undo, redo | Mod+Z, Mod+Y |
| Bold, italic, inline code | Mod+B, Mod+I, Mod+E |
| Strikethrough, highlight | Mod+Alt+X, Mod+Alt+H |
| Apply the last text or background color again | Mod+Shift+H |
| Make the text one size larger, one size smaller | Mod+Shift+., Mod+Shift+, |
| Link, image | Mod+K, Mod+Alt+M |
| Open a link, list the documents with a tag | Mod+click |
| Bullet, ordered, task list | Mod+Alt+8, Mod+Alt+7, Mod+Alt+9 |
| Quote, code block | Mod+Shift+B, Mod+Alt+C |
| Table, horizontal rule | Mod+Alt+T, Mod+Alt+R |

Markdown shortcuts also work as you type. For example, type `## ` for a
heading, `- ` for a list, `> ` for a quote, or `**text**` for bold.

## Known limits

- Split view: two panes of one document can share their undo history. An undo in one pane can undo a change that you made in the other pane.
- Split view: the page shows one theme, the theme of the document in the active pane. The theme of a document in another pane shows when you make that pane active.
- Split view: the outline, the hub connection row of Settings, and the selection in the document list show the active pane only. Each pane has its own **Linked from** panel.
- Split view: each open pane holds a live editor, so four large documents use more memory than one.
- Split view: a drag of a line in a folded grid changes the sizes only until the window gets wide again. A folded grid does not save its sizes.
- Split view: the crossing of the two lines in a 2x2 grid drags the line between the rows. Drag the column line above or below the crossing.
- Split view: a tap on the layout button, on a pane, and on **Pick a document** is tested with simulated touch events in WebKit. A drag of a line with a finger, and a real finger on an iPad, are not tested.
- Web view: the page is a mode of its own. Web and Source do not show side by side.
- Web view: the formatting buttons stay on in Web mode and act on the hidden editor. `Mod+F` opens the find panel of the hidden editor, and a click in the outline does not move the page.
- Web view: a link to another document is plain text on the page. The exported page draws a formula with the KaTeX fonts, and the LaTeX source is its only text version for a screen reader.
- Web view: the desktop part of **Export HTML** (the Save dialog and the folder of pictures) has no File menu item. Use the palette or the button.
- A browser tab and the iPad web app refuse a pasted image file, because it has no folder to go to. Drag the image file onto the Files table, and insert it from there. The desktop app copies a pasted or dropped image into the folder `images`.
- An image of the folder `images` needs the hub for the iPad web app and for a second Mac. A Mac with no hub connection shows only the images that it has in its own `images` folder.
- Two Macs that add an image with the same name while they are apart keep two different files. The hub keeps the first one. The second Mac logs the clash and keeps showing its own file under that name. The iPad shows the hub file. Rename one image file to fix it.
- A file link holds the full path of one machine. Another machine shows "This file is not on this machine." The iPad web app and a browser tab cannot open it.
- **Hide image** and **Show images** belong to each machine. **Hide image** hides every use of one image file in the same document.
- A resized or aligned image is saved as an `<img>` tag with `src`, `alt`, `width`, `title`, and `align`. Another tag with other attributes, for example `class`, or a tag with a title and no width and no align, stays as HTML text and does not show as an image. An old tag with a `width` and a `title` now shows as an image with a caption.
- The caption of an image is its title, one line of at most 500 characters. Other Markdown tools show it as a tooltip, not under the image.
- An aligned image takes its own line in the editor. This tool did not test how GitHub, Typora, and Obsidian render `align` on `img`.
- Copy image needs the desktop app. A browser tab and the iPad web app copy only when the browser allows the clipboard and the page loads the picture from the hub. **Show in Finder**, **Replace image…**, and **Crop image…** need the desktop app.
- **Crop image…** cannot crop an `.svg` or a `.gif` picture. A crop box works on a picture file that x-editor can read, up to 20 MB.
- The bar of a pointed image can cover the caption of the image above it while the pointer stays on the lower image. Move the pointer away to see the caption.
- Ink copy of x-pdf: x-editor shows `<name> (ink).png` in place of `<name>.png` on every screen, but Typora, Obsidian, and GitHub show the original. A copy that you delete on a Mac comes back from the hub. `Copy image`, **Show in Finder**, and **Crop image…** act on the picture that you see, so on the copy.
- A document group titled `images` gets the folder name `images 2` in the sync folder, because the folder `images` is the image folder of the app.
- A picture loses its link after a reload when the link also holds text or a second picture. A link with a title does the same. Give each picture its own link with no title.
- An older build of the app shows a linked picture with no link, and writes it with no link. A change of that picture on the older build removes the link for every machine. Update every machine and reload the iPad web app.
- An older build of the app shows **Pinned** on top and **Ungrouped** last, with no color tag on them and no **Custom** order. It keeps the order and the tags of a newer build when it edits the list. A group that an older build makes can show below a moved **Ungrouped** on a newer build.
- The list does not scroll by itself while you drag a row or a header. Fold a section or scroll first to reach a far place.
- An emoji icon needs one emoji of at most 16 bytes. A long sequence, for example a family with skin tones, is refused. An older build of the app ignores the icon and keeps it when it edits the list.
- A document that you restore from the Trash of the hub, after a delete on another machine, loses its emoji icon. **Undo** right after a delete keeps it. The icon is part of the document list, not of the `.md` file.
- The app makes the format guide only while it is connected to the hub, so two offline Macs make no second copy. If you delete the guide, it does not come back. A new version of the app replaces its text only when you did not edit it. A guide that the older command made is never updated. A guide that you deleted before this change can come back once as a copy that does not sync. Delete that copy, and run **Open the format guide**.
- The icon rail shows only while the sidebar is closed. The sidebar has no narrow overlay mode, so the rail has no narrow-window rule. The menu of a row is taller than before. In a window of 420 px high, the test saw it cover the **...** button of its row.
- The **Sort** choice is the same for every section. **Pinned** and **Templates** follow it too.
- Images and file links are tested on macOS with scripts. Ubuntu is not tested.
- Log in and Log out of File storage need the desktop app. The iPad web app uploads, downloads, removes, and shows images through the hub, with the Google login of the hub machine.
- On Ubuntu with no keyring, the Google token of File storage has no encryption. Only its file mode (600) protects it.
- While the Google Cloud project of the OAuth client is in Testing mode, Google ends each login of File storage after 7 days.
- The macOS app has no signing identity, so the Keychain can ask for access again after an app update. `node scripts/check-drive-login.mjs` shows a token check that waits.
- The Ubuntu AppImage runs without the Chromium sandbox on Ubuntu 24.04 defaults.
- A delete that waits in the queue does not see an edit on another machine that only removed text. That delete runs.
- Offline edits in a document that is then deleted do not reach the Trash. The Trash holds the hub copy.
- Drive compaction assumes that one hub writes to Drive at a time.
- The macOS app is not signed or notarized. The Ubuntu AppImage is not signed.
- No auto-update. Use `pnpm install-fleet`, or build again.
- A new desktop machine adds one empty `Untitled` document to the shared list at its first start. It has no hub address yet.
  - The iPad web app adds no `Untitled` document when the hub has documents. It waits up to 3 seconds for the list of the hub before it makes a first document.
  - A hub that stays silent for 3 seconds, or a hub with no documents, still gives the first `Untitled` document.
- The version history needs a connection to the hub. A restore changes the text of the document only. The title stays, unless the title comes from the first heading. The theme stays.
- The **Linked from** panel lists the documents that this machine has in its offline copy. A document that the offline copy did not read yet shows after its first read.
- A link keeps the title of the time you inserted it. A rename of the target does not change the link text.
- On the iPad, use **Move to group** in the row menu to put a document in a group, and ↑ and ↓ to reorder the groups. A drag with a finger is not tested on a real iPad.
- The long press of half a second on the iPad is tested with simulated touch events in WebKit. A real finger is not tested.
- An empty line in the text exports as a plain empty line, and two or more empty lines in a row export as one blank line. An import of that file gives one empty line there.
- `Mod+P` with `#` first lists tags. To search the text for a word with `#`, type the word with no `#`.
- Two machines that make the daily note of the same day while they are apart keep two notes. The older note is the daily note on every machine, and the other one stays a normal document.
- A placeholder that a format splits, for example `{{da` in bold and `te}}` plain, stays as it is in the new document.
- A fold finds its block again by the text of the block and its place among the blocks with the same text. A fold of a heading that another machine renamed opens.
- The title of a toggle block is plain text, with no bold, link, or other format.
- An older build of the app does not know the toggle block. Update every machine and reload the iPad web app before you use toggle blocks.
- Other Markdown apps that hide HTML comments show the blocks of a layout of columns one after the other, with no visible marker. Not tested: how each app keeps the markers when it saves the file.
- An older build of the app, and an iPad that is not updated, show each column marker as a line of plain text and the blocks stacked. Update every machine and reload the iPad web app before you use columns.
- A drag with a finger to make columns is not tested on a real iPad. The iPad row checks the layout only. `/columns` and the palette work on the iPad.
- The block handle floats left of a block, so in a layout it covers the last part of the column on its left while it shows for the next column.
- A Markdown file that opens on a new desktop machine with no document also leaves the empty `Untitled` document of the first start.
- On Ubuntu, the spellcheck needs one download of the dictionary from Google. With no network at the first use, the red lines show after the next start with a network.
- The print sheet of a browser can add its own header and footer. Turn them off in the print sheet.
- GitHub and other tools with no HTML show colored text as plain text.
- When a color and a format overlap and neither holds the other, the saved Markdown splits the color span in two, for example `<span style="color: red">a</span> **<span style="color: red">b</span> c**`. Inside a word, for example a bold and colored second letter, the format goes inside the span and can split. The look and the text stay the same.
- The print sheet of a browser leaves out background colors when its option for backgrounds is off.
- GitHub and other tools with no HTML style show sized text at the normal size. Typora, Obsidian, and other apps with math are not tested for the size spans and the formulas.
- A size is a whole number of points from 8 to 72. A size outside that range, a size in px or another unit, and a decimal size stay as HTML text, byte for byte, and show no size in the editor. A paste from another app drops a size in px.
- x-editor looks for a dollar pair inside one piece of text. A `$` before an italic word and a `$` after it are in different pieces. x-editor saves them with no backslash, so the next read of the file can turn them into a formula.
- A fenced code block with the exact language `LaTeX` becomes a math block and is saved as `$$` lines. Use `latex` in small letters for a fenced code block of LaTeX.
- A background color of a whole block is a span around its text, so it covers the text and not the full width of the block. A toggle box covers the full width.
- The space around a divider has no setting. It is 12 px above and 12 px below the line, and 12 px above and 44 px below in a quote, twice the space of 1.2.1, in px for every theme and every font size.
- The visual issue tool has no pairing on port 17018. Any device on the same Wi-Fi that reaches the port can send reports and read reports and pictures. The hub accepts a write only from an allowed origin.
- Reports of the visual issue tool need the hub. With no hub connection, nothing waits in a queue. **Send issue** shows an error, and you send again later.
- A web image that the page cannot read shows blank in the picture of a visual issue.
- The area selection of the visual issue tool is tested with a simulated mouse in WebKit with the iPad profile. A real finger on an iPad is not tested.
- A file that you delete in Finder on one machine deletes its document on all machines, because the list of documents syncs. Each other machine then moves its own file to its trash. The x-editor Trash keeps the document for 30 days.
- Many files that go missing at once, while the folder stays, all go to the x-editor Trash. Restore them from the x-editor Trash.
- A delete in Finder comes back after a second read of the folder, about 1 to 2 seconds later. An app that saves a file through a short delete does not delete the document.
- An outside edit of a file whose last x-editor text is unknown, for example a file that an older build skipped as **Changed by another app**, keeps both texts of every part that differs.
- The file of a new document from Finder keeps its own text until x-editor writes it again. The text can then change in form, for example `-` bullets become `*` bullets, as in **Export Markdown**.
- Two Macs that get the same new `.md` file at the same time, for example from a copy on both Macs, make two documents. Each Mac then has `Fig One.md` and `Fig One 2.md`. No file is lost. Delete the extra document in the app.
- The Finder direction is tested on macOS with a script. Ubuntu is not tested.
- The section **Opened** is tested on macOS with a script and a test Electron app. A real Finder double click, two Macs at the same time, and Ubuntu are not tested.
- The original file of an **Opened** row must be on this Mac. A network drive is not tested.
- x-editor saves an **Opened** file by a rename. The file gets a new file number. A hard link to the file, and its extended attributes such as Finder tags, do not carry over. The permission bits stay.
- The first save of an edited **Opened** file writes the Export Markdown form of the text, so some marks change in form. A file with no edit is never rewritten.
- Before that first save, x-editor keeps one exact copy of the original file in the folder `opened-backup` of its user data. Settings, **Folder** names the folder and has **Show in Finder**. x-editor never deletes a backup. If the copy fails, x-editor does not save, and the row shows a message.
- A document that you drag out of **Opened** keeps its link only while it stays in the list of documents. After a delete and **Undo**, the document has a new id and no link.
- An **Opened** row shows no connection control, no **Linked from** panel, and no version history, because it never syncs.
- The iPad web app and a browser tab have no section **Opened**.
- The iPad web app has no sync folder. Its documents reach the folder of each desktop machine through the hub.
- The search of Settings finds the text that a row shows in this build. It does not find a setting by another name, and it does not search the text of a section that the app does not show, for example Spelling in a browser.
- In a very long document, a change of the mode puts the cursor at the same share of the text and not on the same word. The limit is about 150,000 characters of Markdown when you change from **Source**, and about 400,000 characters when you change from **Editor**. A test document of 10,000 lines (183,892 characters) landed on the same word, but a document with other markup can land a few lines away.
- The path on the status line (unit 38J) is the full path of the file on the desktop app. The iPad web app and a browser tab show the path that the sync folder gives the document: the folder of its group and the title, for example `BLOGPOST/BlogPost-OComp.md`. They do not know the number that the desktop app adds after a name clash, for example `Same 2.md`.
- The path on the status line of a document that is also linked to an **Opened** file shows the path in the sync folder. A row of the **Opened** section shows the real path of its file.
- A fold title that has a heading level is saved as `<summary><h2>...</h2></summary>`. A `<summary>` with a tag attribute or with another tag inside the heading loads as a plain title. How GitHub and other Markdown apps draw a heading inside `<summary>` is not tested.

## More documentation

- [docs/tutorial.md](docs/tutorial.md): a step-by-step tutorial with screenshots.
- [docs/development.md](docs/development.md): the workspace, the commands, the checks, and the machine setup.
- [docs/x-editor-format-guide.md](docs/x-editor-format-guide.md): how to write each form in x-editor, one `To <do X>: <markup>` line for each task.
- [docs/visual-issues.md](docs/visual-issues.md): the visual issue tool, its storage, its routes, its tests, and the review commands.
- [docs/adr/0001-x-editor-architecture.md](docs/adr/0001-x-editor-architecture.md): the architecture decisions.
- [CHANGELOG.md](CHANGELOG.md): the changes in each version, and the roadmap.

## License

MIT. See LICENSE.

Part of the x-app family: https://github.com/ngotrnghia1811/x-app
