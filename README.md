# x-editor

`x-editor` is a Markdown editor for one person across 3 personal machines.
It syncs edits in real time through a LAN hub, and it keeps every
machine's copy readable offline. See
`docs/adr/0001-x-editor-architecture.md` for the full architecture record.

## Requirements

- Node.js 20.19.0 or newer. Older versions lack `node:util`'s
  `styleText` export, which the editor's `rolldown` bundler needs.
- pnpm 10 or newer.
- This repository builds and runs its tests with Node.js v26.7.0 and pnpm
  12.4.1.
- Ubuntu 24.04 ships Node.js 18.19.1, which fails the check above. Fix it
  with NodeSource, for one pinned system version.

  ```sh
  curl -fsSL https://deb.nodesource.com/setup_24.x | sudo -E bash -
  sudo apt-get install -y nodejs
  ```

  As an alternative, use nvm, to switch Node versions per project.

  ```sh
  curl -o- https://raw.githubusercontent.com/nvm-sh/nvm/v0.40.7/install.sh | bash
  nvm install 24 && nvm use 24
  ```

### If `pnpm dev` still fails with a missing native binding

A Node.js upgrade on Ubuntu 24.04 can reveal this second, different error.

```
Error: Cannot find native binding. npm has a bug related to optional dependencies
  cause: Error: Cannot find module '@rolldown/binding-wasm32-wasi'
    cause: Error: Cannot find module '@rolldown/binding-linux-x64-gnu'
      cause: Error: Cannot find module '../rolldown-binding.linux-x64-gnu.node'
Node.js v24.21.0
```

1. Remove the stale install.
2. Reinstall.
3. Start the dev server.

```sh
rm -rf node_modules packages/*/node_modules
pnpm install
pnpm dev
```

The first `pnpm install` here ran under the old Node.js 18.19.1 and left
`node_modules` without a working native binary for `rolldown`. A plain
`pnpm install` later reports `Already up to date` and skips repair,
because pnpm does not verify that every native binary exists on disk.

## Install

1. Clone the repository, then move into it.

   ```sh
   git clone https://github.com/<your-account>/x-editor.git
   cd x-editor
   ```

2. Install dependencies.

   ```sh
   pnpm install
   ```

## Set up the `.env` file

The hub reads `.env` at the repository root. Git ignores the file.

```sh
cp .env.example .env
```

Edit `.env` and fill in `X_EDITOR_GOOGLE_CLIENT_ID`,
`X_EDITOR_GOOGLE_CLIENT_SECRET`, and `X_EDITOR_DRIVE`. A shell variable
always overrides the value in `.env`.

## Run the editor alone, with no sync

1. Start the editor.

   ```sh
   pnpm dev
   ```

2. Open the URL that the command prints, for example
   `http://localhost:5173/`.

The editor works with no hub running. It reads and writes through its own
IndexedDB copy.

## Multiple documents

The editor keeps every document in a left sidebar.

1. Click **New document** to create a document and open it.
2. Click a document's title in the sidebar to open that document.
3. Click **Rename** next to a document, type the new title, and press
   Enter. Press Escape to keep the old title. A rename replaces any title
   the editor derived from the document's own first heading.
4. Click **Delete** to remove a document. The delete runs at once, with
   no confirmation. A message at the bottom of the window says
   `Deleted <title>` and shows an **Undo** button for 7 seconds.
   - The message stays while the pointer or the keyboard focus is on it.
   - A delete with the keyboard moves the focus to **Undo**. Press Escape
     to close the message.
   - **Undo** brings back the text, the theme, the title, and the place in
     the list. The restored document gets a new `?room=` value.
   - Only the newest delete can be undone. A second delete replaces the
     message.
   - The delete also removes the document's local copy from the browser's
     IndexedDB storage. Every other machine removes its own local copy
     when the delete reaches it through sync. An undo reaches the other
     machines as a new document.
   - When the editor is connected to a hub, the hub keeps the deleted
     document in its trash for 30 days. See "Trash" below.
   - The delete reaches the hub only after the message closes with no
     undo: the time ran out, you pressed Escape or **Dismiss**, or a newer
     delete replaced the message. Until then, the hub keeps the room as it
     is. See "Delete while the hub is away" below.
5. Click **Pin** next to a document to keep it at the top of the list.
   Click **Unpin** to put it back in time order. The pin syncs to every
   machine. The command palette also offers **Pin this document** and
   **Unpin this document** for the open document.
6. Click the collapse button at the top of the sidebar to hide the list.
   The editor remembers this choice in the browser's own local storage.
7. Drag the right edge of the sidebar to change its width, from 180 to 480
   pixels. The editor column always keeps at least 360 pixels.
   - Press Tab to reach the edge. Press the Left or Right arrow key to
     change the width by 16 pixels, or by 64 pixels with Shift. Press Home
     or End for the smallest or the largest width.
   - Double-click the edge to go back to the default width of 240 pixels.
   - The editor remembers the width in the browser's own local storage.

The sidebar sorts documents newest first, by the time each one last
changed. Pinned documents come first, newest first among themselves. A document with no explicit title shows the text of its own
first heading instead of "Untitled".

When the address has no `?room=` value, the editor opens the first document
of the list. So a pinned document opens first at start, and after a delete of
the open document.

### Trash

The hub keeps each deleted document in a trash for 30 days. The trash lives
on the hub machine, in the `trash` folder of the hub data folder, so every
machine that connects to the hub sees the same trash.

1. Click **Trash** at the top of the sidebar. The Trash dialog lists each
   deleted document with its title and the time of the delete.
2. Click **Restore** on a row. The editor makes a new document with the old
   title and text, adds it to the list, and opens it. The item then leaves
   the trash.
3. Press Escape or click **Close** to close the dialog.

- A restored document gets a new `?room=` value. It is a new document, not
  the old one.
- The hub removes an item 30 days after the delete, by itself. It checks
  when it starts and then once an hour. No command empties the trash or
  deletes an item at once.
- The trash needs a hub. With no hub address, the dialog says so. A delete
  while the hub is away reaches the trash when the hub is back. See "Delete
  while the hub is away" below.
- A document that the hub never received does not go to the trash.
- **Undo** in the delete message leaves no copy in the trash. The old room
  leaves the hub with no trash item, after the restored document reached
  the hub. So a later restore from the trash cannot make a second document.
- The hub refuses a room name that it deleted, also after a restart. A
  machine that still knows the old name cannot bring the room back, and the
  hub makes no empty room and no room file for it. See "Hub memory and
  deleted rooms" below.
- In the desktop app, the main process asks the hub for the list and the
  restore, because the window blocks a direct HTTP call. In a browser tab,
  the page asks the hub itself. The hub answers only an allowed origin (see
  "Allowed origins").
- With Google Drive on, a delete still removes the Drive copy of the
  document at once. The trash holds the text, because the hub reads the
  Drive copy into the trash first. A restore writes the new document to
  Drive again.

### Delete while the hub is away

The editor keeps each hub delete in a queue in the browser's own local
storage, one key for each document (`x-editor.hub-delete.<room>`). The
queue keeps the delete across a reload and a quit.

- The queue sends a delete when the hub answers: at start, when the
  connection to the hub comes back, after the delete message closes, and
  every 5 minutes.
- The delete then reaches the hub trash, the same as a delete while the hub
  answers.
- A delete keeps no queue entry when the editor has no hub address, because
  no hub had the document.

The rule that protects a later change on another machine:

- The delete names every change that this machine had seen when you deleted
  the document (the Yjs state vector of the document).
- The hub keeps the room when it holds a change that this machine had not
  seen, for example a paragraph that another machine typed later. The
  editor then puts the document back in the list, under its old name, and
  shows a message.
- A change that only removes text adds no new Yjs item, so this rule does
  not see it. That delete runs.
- A document with no local copy at the delete sends no state vector. The hub
  then deletes it, the same as before.

### Offline copy of every document

Each machine keeps a copy of every document in the list, also of a document
that it never opened. A background queue copies each document from the hub
into the browser's own IndexedDB storage. You can then open and search every
document while the hub is away.

- A line below the document list says how many documents this machine can
  show with no hub, for example `180 of 200 documents available offline` or
  `All 200 documents available offline`. Point at the line for more detail.
  The line shows only when a hub address is set.
- The queue copies one document at a time. Each copy opens the document, gets
  the newest changes from the hub, and closes the document again, so the
  window never holds every document in memory.
- The queue pauses while you type. It goes on after 3 seconds with no key
  press. A copy that already runs finishes first, because one copy takes a
  few milliseconds.
- The open document keeps its own connection to the hub. The queue never
  opens a second connection for it.
- The queue stays current:
  - A new document, or a document with a new change time in the list, goes
    back into the queue. The machine that edits a document writes the change
    time 5 seconds after the last key.
  - When the connection to the hub comes back, every document goes back into
    the queue.
  - Every 10 minutes, every document goes back into the queue, for a change
    that the list did not show.
- A document that leaves the list is never copied. A copy that runs for it
  stops, and the local copy goes.
- A copy only reads from the hub. It never sends text to the hub, so it
  cannot bring back a document that another machine deleted. An edit that
  this machine made while the hub was away still reaches the hub when you
  open that document again, the same as before.

### Title above the editor

A large title field sits above the document text. It shows the same
title as the sidebar and the window title.

- Click the field and type a new title. Press Enter, or click elsewhere,
  to save it. The sidebar, the window title, and the other machines then
  show the new title.
- Press Enter, or press the Down arrow key at the end of the title, to move
  the cursor to the first line of the document.
  - If the document starts with a paragraph or a heading, the cursor goes
    to the start of it. The document does not change.
  - If the document starts with any other block, for example a code block,
    a table, or a divider, the editor adds an empty paragraph before that
    block. The cursor goes into the new paragraph. Other machines see the
    new paragraph too.
- Press Escape to put back the saved title before you save.
- A typed title stays, the same as a sidebar rename. The first heading no
  longer changes it.
- Delete all the text and save to give the title back to the document. The
  title then follows the first heading again, or reads "Untitled". An
  empty field shows "Untitled" in grey.
- A rename in the sidebar, or on another machine, shows in the field at
  once.
- The field stays visible in focus mode.

Every open document still gets its own `?room=<id>` value in the address
bar, so a reload and the browser Back button both return to the correct
document. A room name that starts with two underscores, for example
`__index`, is reserved for the editor's own document list and cannot be
opened as a document.

### Import and export

- Click **Export**, or press Ctrl+S (Cmd+S on macOS), to download the open
  document as a `.md` file. The file name comes from the document title.
  The file carries a `theme:` frontmatter line only when the theme is not
  `default`.
- Click **Import**, or press Ctrl+O (Cmd+O on macOS), to open a file
  picker. You can also drop a `.md` file onto the editor area.
- Import accepts `.md` and `.markdown` files up to 2 MB. A file that fails
  either check shows a message next to the Export and Import buttons.
- Import always creates a new document. It never overwrites the open
  document, because overwriting a synced document destroys every other
  machine's copy with no undo.

### Find and replace, word count, and outline

Press Ctrl+F (Cmd+F on macOS) to open the find and replace panel. Press
Escape to close it.

- The panel shows the match count, for example `3 of 12`.
- Press Enter to move to the next match. Press Shift+Enter to move to
  the previous match.
- Turn on the case-sensitive toggle or the whole-word toggle to narrow
  the search.
- Click Replace to replace the current match. Click Replace all to
  replace every match.
- The search highlight never enters the document. It never syncs to
  another machine and never appears in an exported file.

The editor shows a live word count, character count, and reading time
in its own status area, below the toolbar buttons. The count excludes
the contents of a fenced code block. Select text to see the count for
that selection only. Reading time uses 200 words per minute.

The left sidebar shows an outline of the document's headings, below the
document list. Click a heading to jump to it and place the cursor
there. The outline highlights the heading nearest the cursor, and it
collapses with its own button, separate from the document list's own
collapse button. The outline hides itself when the document has no
heading.

### Command palette and quick open

Press Ctrl+Shift+P (Cmd+Shift+P on macOS) to open the command palette.

- Type part of a command name to filter the list. The filter ignores case.
- Press the Up and Down arrow keys to move. Press Enter to run the command.
- Press Escape to close the palette. Focus returns to the document.
- The list holds every toolbar command, one command for each theme,
  **Choose theme**, **Toggle line numbers**, find and replace, export,
  import, paste as plain text, new document, the sidebar toggle, focus mode,
  and the Markdown source pane.

Press Ctrl+P (Cmd+P on macOS) to open quick open. Type part of a document
title, or a word from the text of a document, then press Enter to open that
document. In a browser, this shortcut opens quick open instead of the print
dialog.

- The documents whose title matches come first. The documents whose text
  matches come below them, with a short piece of the text around the match.
  The search ignores case.
- Enter on a text match opens the document, scrolls to the first match, and
  selects it.
- The search reads the local copies (see "Offline copy of every document"),
  so it works with no hub. It shows at most 50 text matches.
- The search text of each document stays in the memory of the window. The
  queue reads it when it copies the document, so a search right after the
  start can miss a document that the queue did not reach yet. Quick open
  then says how many documents are not ready for search.

### Focus mode

Press Ctrl+Shift+Enter (Cmd+Shift+Enter on macOS), or run **Enter focus
mode** from the command palette, to hide the sidebar, the toolbar, the
status rows, and the Markdown source pane. The title and the text column
stay in the middle of the window.

- Press Escape, press the same keys again, or click **Exit focus mode** in
  the top right corner to leave focus mode.
- An Escape that closes a menu, the command palette, or a form closes only
  that item. Focus mode stays on.
- The command palette still opens in focus mode.
- The editor remembers focus mode in the browser's own local storage, so a
  reload keeps it.

### Themes

Each document has its own theme. The theme syncs to every machine with the
document, and the exported file carries it as a `theme:` frontmatter line.
The editor has 14 themes:

- Default, Serif large, Mono compact, High contrast dark, Warm reading,
  Technical wide, Compact dense, and Generous legible.
- Solarized light, Solarized dark, Nord, and Gruvbox dark, with the colours
  of the published palettes.
- High contrast: black text on white, for a reader who needs strong
  contrast.
- Sepia paper: dark brown text on a pale paper colour, with a book font.

Pick a theme from the theme list in the toolbar, or choose one with a
preview:

1. Click the **◐** button next to the theme list, or run **Choose theme**
   from the command palette. A grid of small theme cards opens. Each card
   shows the theme's background, text, heading, and accent colour.
2. Point at a card, or move between the cards with the arrow keys, Home,
   and End. The whole window shows that theme at once, as a preview. The
   preview does not change the document, and other machines do not see it.
3. Press Enter or click a card to choose that theme. Press Escape, or click
   outside the grid, to keep the current theme.

A theme that another machine chooses while the grid is open moves the
"(current)" mark. Your preview stays until you close the grid.

### Line numbers

Click the **#** button in the toolbar, or run **Toggle line numbers** from
the command palette, to show or hide the line numbers. They are off by
default. The editor remembers the choice in the browser's own local
storage.

- The document gets a number for each block, to the left of the block:
  one number for a paragraph, a heading, a whole list, a quote, a code
  block, a table, a divider, or an image.
- The Markdown source pane gets a number for each line of the Markdown.
- The numbers follow your edits and the edits from other machines.
- A copy of the text and an exported file never hold the numbers.
- Each code block gets a number for each code line, in a column at its
  left edge.
- The toggle has no keyboard shortcut.

The toggle controls all of these numbers, the code block numbers too.
Before this change, code blocks always showed their line numbers. Now a
code block shows no numbers while the toggle is off, and off is the
default.

### Markdown source

Press Ctrl+Shift+E (Cmd+Shift+E on macOS), click the **M↓** button at the
right end of the toolbar, or run **Toggle Markdown source** from the command
palette, to show the Markdown of the open document in a pane on the right.
Use the same keys or the same button to close it.

- The pane shows the same text as **Export**, with the `theme:`
  frontmatter line when the theme is not `default`.
- The pane is read only. Type in the document, not in the pane.
- The pane follows your edits and the edits from other machines, about
  0.2 seconds after the last change.
- Click **Copy** in the pane to copy the whole Markdown text.
- Long lines wrap inside the pane.
- The pane goes below the document when the editor area is narrower than
  640 pixels. The document column always keeps at least 360 pixels.
- Focus mode hides the pane. It comes back when you leave focus mode.
- With line numbers on, the pane shows a number for each Markdown line.
  **Copy** and a text selection copy the Markdown with no numbers.
- The editor remembers whether the pane is open in the browser's own local
  storage.

### Copy the code of a code block

Point at a code block to show its **Copy** button in the top right corner.
Click it to copy the code of that block.

- The copy holds only the code. It holds no line numbers and no language
  name.
- The button shows "Copied" for about 1.5 seconds. A screen reader
  announces the result.
- With the keyboard, put the cursor in the code block, press Escape, then
  press Tab. The button shows while it has the focus. Press Enter or Space
  to copy.
- The desktop app copies through its native clipboard bridge. A browser
  uses its own clipboard.
- The button is not part of the document. It does not sync, and the
  Markdown export and the source pane do not show it.

### Paste as plain text

Press Ctrl+Shift+V (Cmd+Shift+V on macOS), or run **Paste as plain text**
from the command palette, to paste the clipboard text with no formatting.

- Bold, italic, links, and other formatting from the copied source do not
  come along. Markdown syntax in the text, for example `**word**`, stays
  literal text.
- Each line of the text becomes one paragraph. Inside a code block, the
  text goes in as it is.
- The normal paste, Ctrl+V (Cmd+V on macOS), does not change.
- The desktop app reads the clipboard through its native bridge. A browser
  can ask for permission to read the clipboard the first time. If the
  browser refuses, a message names the normal paste as the other way.

### Save indicator

The word count row shows `Saving…` while you type. It shows `Saved on
this machine` when no edit arrived for 600 ms. The label covers the copy in
this browser's own storage only. The connection control next to it shows
whether other machines have the edit.

### Connection control

The right end of the word count row shows the connection state: a coloured
dot and a word, for example `Synced` or `Offline`.

- Click the control, or press Enter or Space on it, to open the connection
  panel below it.
- The panel holds the full explanation of the state, **Retry now**, the
  count of other machines, the hub address field with **Connect** and
  **Disconnect**, and a **Show diagnostics** link.
- The desktop app also shows the discovered hubs and the **Act as hub**
  checkbox in the panel.
- Press Escape to close the panel. The focus goes back to the control.
- A click outside the panel, or a Tab past its last control, also closes
  it.
- **Show diagnostics** loads the page again with the diagnostics panel at
  the bottom. **Hide diagnostics** removes it.
- The toolbar holds only the editing and document controls.

## Run the hub, and connect the other machines

One machine runs the hub. The other machines connect to it over the LAN.

1. On the hub machine, start the hub.

   ```sh
   pnpm hub
   ```

2. Copy one `Network:` line that the hub prints, for example
   `ws://192.0.2.20:17017`.
3. On each other machine, open the editor, and click the connection
   control at the right end of the word count row.
4. Paste that address into the hub address field, and press Connect.

Two machines share one document by opening the same sidebar entry. See
"Multiple documents" above for the sidebar controls, and for how the
`?room=` address in the URL now follows the open document automatically.

### Hub memory and deleted rooms

The hub keeps a document in memory only while a machine has it open.

- When the last machine closes a document, the hub waits 10 seconds, writes
  the document to its file (and to Google Drive, when that tier is on), and
  then drops it from memory. The next open reads the file again.
- A machine that opens the document again within the 10 seconds gets it
  from memory, with no file read. That covers a short network drop and a
  switch back to the same document.
- The hub drops a document only after every storage tier has it. While a
  Google Drive write fails, the document stays in memory, and the hub tries
  again 10 seconds later.
- A document that a machine only read makes no file write and no Drive
  chunk.

The hub refuses a WebSocket to a document that it deleted, with close code
4404. The editor and the offline copy do not try that document again. The
hub keeps the deleted names in `deleted-rooms.jsonl` in its data folder, one
line for each delete, and also reads the names of the items in its trash.

Measure the memory of the hub before and after one pass of the offline copy
of 240 documents:

```sh
node scripts/measure-hub-memory.mjs
```

The script starts a hub on a free loopback port with Drive off, pulls every
document once, and prints the memory at start, right after the pass, and
20 seconds later. Unit 25A measured on this Mac, with 11.1 million
characters in 240 documents:

| Moment | Before the unload (heap used, RSS) | With the unload (heap used, RSS) |
|---|---|---|
| At start | 12.0 MiB, 99 to 100 MiB | 12.1 MiB, 97.5 MiB |
| Right after the pass | 66.3 MiB, 199 to 211 MiB | 66.4 MiB, 205.6 MiB |
| 20 seconds after the pass | 66.2 to 66.3 MiB, 119 to 122 MiB | 13.3 MiB, 73.6 MiB |

The pass takes less than 1 second, so every document is still in memory
right after it. The unload frees them within the 10 seconds of grace.

### If the hub does not answer

The connection panel explains the state in plain words. After 10
seconds with no answer from the hub, the panel also shows how long it
waited. The editor keeps your edits on this machine and sends them
when the hub returns.

Click **Retry now** to try the hub at once, for example after the hub
machine wakes up. With no click, the editor tries again on its own, at
most 30 seconds apart.

### Allowed origins

The hub checks the `Origin` header of every WebSocket connection and of
every `DELETE` and `OPTIONS` request. A browser sends this header, and a
web page cannot change it. The hub refuses a disallowed origin with HTTP
403.

The hub allows these origins with no configuration:

- A request with no `Origin` header. Only a non-browser client, for
  example the hub tests or `scripts/remote-sync-client.mjs`, omits it.
- `file://`, the origin of the packaged desktop app.
- `http://localhost`, `http://127.0.0.1`, and `http://[::1]`, with any
  port. `pnpm dev` serves the editor from one of these.

To allow another origin, for example an editor page served from a LAN
address, list it in `X_EDITOR_ALLOWED_ORIGINS` before you start the hub.
Separate two or more origins with commas. The hub compares each entry as
an exact string.

```sh
X_EDITOR_ALLOWED_ORIGINS=http://192.0.2.20:5173 pnpm hub
```

The hub prints one `[hub] refused ...` line for each refused request. The
line names the origin to add.

The hub refuses the origin `null` by default. Every web page can create a
sandboxed frame that sends `Origin: null`, so allowing it lets any web
page reach the hub. Add `null` to `X_EDITOR_ALLOWED_ORIGINS` only if a
client of your own needs it.

Residual risk: the hub still allows every page that a browser loads from
loopback on the same machine. A local HTML file that a browser opens from
disk can also send `Origin: file://`. Do not run an untrusted local web
server or open an untrusted local HTML file while the hub runs.

## If the port is busy

A second hub cannot bind a port another hub already holds. It prints the
port, the PID already using it, its start time and command, and the
exact `kill` command to run. It never kills a process by itself.

## Keep the connection stable

This section covers how to keep three machines synced over many days, not
only for one test session.

### Give the hub machine a fixed address

1. Reserve a DHCP lease for the hub machine on your router, so its IP
   address never changes.
2. As an alternative, use the machine's `.local` name instead of its IP
   address.
3. On Ubuntu, `.local` name resolution needs the `avahi-daemon` package.

   ```sh
   sudo apt install avahi-daemon
   ```

### Stop the hub machine from sleeping

1. On macOS, turn off system sleep.

   ```sh
   sudo pmset -a sleep 0
   ```

2. A sleeping hub machine strands edits typed on the other machines until
   it wakes.
3. No edit is lost while the hub sleeps, because every machine keeps its
   own IndexedDB copy.

### Allow the port through the firewall

1. The hub listens on TCP port 17017 by default.
2. On Ubuntu, open the port.

   ```sh
   sudo ufw allow 17017/tcp
   ```

3. On macOS, approve the firewall prompt for the Node process the first
   time it appears.

### Check the router

Client isolation, sometimes called AP isolation, blocks traffic between
machines on the same WiFi network. If the machines cannot reach each
other, turn that router setting off.

### Prefer a wired connection for the hub machine

WiFi roaming can drop an open socket when a laptop switches access
points. A wired connection does not roam.

## Google Drive backup, optional

Drive backup stays off by default. The editor works fully with no Google
account configured.

### Create the OAuth client

1. Open the Google Cloud console and create a project.
2. Enable the Google Drive API for that project.
3. Configure the OAuth consent screen. Choose External, and keep the app
   in Testing mode.
4. Add your own Google account as a test user.
5. Create an OAuth client of type Desktop app.
6. Copy the client ID and the client secret.

Testing mode with a few known test users needs no Google security
assessment. The hub requests only the `drive.appdata` scope, and Google
classifies that scope as non-sensitive.

### Grant access and start the hub with Drive on

Fill in `.env` with the client ID and secret from the step above.

1. Run the login command once. It opens a consent page in your browser.
2. Start the hub.

```sh
pnpm drive-login
pnpm hub
```

Export the same three variables by hand instead.

```sh
export X_EDITOR_GOOGLE_CLIENT_ID=<your-client-id>
export X_EDITOR_GOOGLE_CLIENT_SECRET=<your-client-secret>
export X_EDITOR_DRIVE=1
```

The login command writes a token file to
`.x-editor-data/google-token.json`. This file is a credential.
`.gitignore` already excludes it. You must never commit it.

### Verify Google Drive end to end

`pnpm drive-verify` writes real chunks to your Drive account, compacts
them, restores from the result, and deletes everything it created.

```sh
pnpm drive-verify
```

Each step prints `PASS` or `FAIL`, and a final line names the total.

## Desktop app

`packages/desktop` wraps the editor in an Electron window. It adds a
native clipboard bridge and a dropdown of hubs discovered on the LAN.
Neither is possible in a plain browser tab.

### Run it in development

```sh
pnpm build
pnpm --filter @x-editor/desktop start
```

Set `X_EDITOR_DEV=1` before the second command to load the Vite dev
server (`pnpm dev`, started separately) instead of the built bundle.

### Window size and position

The app remembers the size and the position of its window, and opens the
next time at the same place.

- On Ubuntu with Wayland, the app keeps the size only. Wayland does not let
  an app place its own window.
- If the saved position is off every screen, for example after you unplug a
  monitor, the window opens in the middle of the main screen.
- The app stores the values in `window-bounds.json` in its own `userData`
  folder.

### Discovered hubs

A dropdown in the connection panel, before the manual hub address field,
lists every hub this machine heard announce itself on the LAN in the last
90 seconds. Only a desktop build shows this dropdown, because a browser has
no UDP API.

Clicking a discovered hub fills the manual address field only. It never
connects on its own and never overwrites what you already typed. The
manual address always wins. Press Connect after you fill or pick one.

### Act as hub

A checkbox in the connection panel, below the hub address field, starts a
hub inside this application's own process. Only a desktop build shows this
checkbox.

Turn it on to make this machine the hub the other machines connect to.
The checkbox shows the address to paste into their hub address field.
Turn it off to stop, or leave it off to keep connecting to a hub running
elsewhere, the same as before this feature existed. Only one of your
machines can be the hub at a time.

The choice persists across restarts. This application stores it in its
own `userData` folder, never inside this repository.

Closing this application while the checkbox is on stops sync for every
other machine. The interface shows this warning next to the checkbox
whenever the checkbox is on.

If the port this application tries is already busy, for example a
separate `pnpm hub` process already runs on the same machine, the
checkbox turns itself back off and the interface shows why. A failed
start at launch keeps your saved choice, so the next launch tries again.

### Build an installer

```sh
pnpm build
pnpm --filter @x-editor/desktop build
pnpm --filter @x-editor/desktop run package
```

`electron-builder` needs several hundred megabytes of free disk space of
its own, separate from the editor bundle. No code signing is configured.
This is a personal project for 3 known machines, not a public release.

The app icon is `packages/desktop/build-resources/icon.svg`. The file
`icon.png` next to it is the same drawing at 512 x 512 pixels.
`electron-builder` makes the macOS and the Linux icons from `icon.png`.
On Linux, the window also shows this icon.

The Linux package holds the desktop entry `x-editor.desktop`, with a name,
a comment, and the Office category. `desktopName` in
`packages/desktop/package.json` names this file. Electron uses the same name
as the window class, so the desktop links the open window to the entry.

## Run the checks

```sh
pnpm typecheck
pnpm test
pnpm build
```

Check the Trash dialog in a real browser, against `vite preview` of the
build and a test hub with Drive off:

```sh
node scripts/verify-trash-browser.mjs
```

The trash check also proves that **Undo** leaves no copy in the trash, and
that a delete while the page is disconnected keeps a document that another
client changed after the delete.

Check the offline copy and the full-text search of quick open in a real
browser, against `vite preview` of the build and a test hub with Drive off.
The script also measures a first copy of 200 documents of mixed size and the
time of one search:

```sh
node scripts/verify-offline-browser.mjs
```

Check that typed text survives a reload or a quit at once after the last
key, with no hub. The script runs 8 tries of each case by default:

```sh
node scripts/diagnose-text-reload.mjs --tries 8
```

## Test all three machines

Run one command on this Mac. It tests this Mac and the remote machines over
SSH, and it gathers every log into one local folder.

```sh
pnpm verify-fleet --bootstrap
```

- Options:
  - `--hosts my-mini,my-linux` names the remote machines. These two are the default.
  - `--bootstrap` allows a user-scope install of Node.js or pnpm, with no `sudo`.
  - `--repo-path <path>` sets the remote clone. The default is `~/projects/x-editor`.
  - `--skip-unit`, `--skip-desktop`, and `--out <dir>` skip a phase or move the logs.
- Phases, in order:
  1. Preflight: SSH reach, the platform, and the LAN address of this Mac.
  2. Toolchain: Node.js 20.19.0 or newer, and pnpm, on each remote machine.
  3. Code sync: a `git bundle` of HEAD over SSH, then `pnpm install --frozen-lockfile`.
     - The sync does not use GitHub, so unpushed commits reach the remote machines.
     - A remote clone with uncommitted changes is never reset. That machine stops.
  4. Unit checks: `pnpm typecheck` and `pnpm test` on all machines at once.
  5. Live sync: one hub on this Mac, and one headless client on each machine.
     - A chain in one room proves that each machine reads the edits made before it.
     - Concurrent writes in a second room prove that every machine ends with the same text.
  6. Desktop: `pnpm verify-desktop` on each machine, one at a time.
     - On Ubuntu 24.04, the test run turns the Chromium sandbox off. The app never does.
- Logs:
  - `.fleet-logs/<timestamp>/` holds `summary.txt`, `summary.json`, `run.log`, and one folder per machine.
  - Each machine folder holds one log per phase, with the exact command and its full output.
  - The script masks tokens and private keys before it writes any log.
- First run on `my-mini`: `--bootstrap` installs pnpm into `~/.local`, and the clone
  goes to `~/projects/x-editor`. `summary.txt` lists every item that the run installed.
- Stop the run with Ctrl+C:
  - The running steps stop. A check that did not start reads SKIP.
  - The cleanup then stops the remote steps of this run and removes its temporary folders.
  - A second Ctrl+C does not stop the cleanup. Wait for the summary.

### Test Ctrl+C with fake machines

This test does not connect to a machine. It puts fake `ssh` and `scp`
programs at the front of `PATH`, and it uses fake host names.

```sh
pnpm verify-fleet-sigint
```

- The test starts `verify-fleet` and presses Ctrl+C two times: once during the
  toolchain phase, and once during the cleanup.
- The test does this two times: once with `node scripts/verify-fleet.mjs`, and
  once with `pnpm verify-fleet`, where pnpm is the parent process.
- The test makes sure that:
  - the run stops with exit code 130, and no process of the run stays behind,
  - every cleanup step runs to its end,
  - the table has one row for each check, and the checks that did not start read SKIP,
  - the toolchain rows only say that the run was stopped during the check,
  - the output has no install advice and no bootstrap line,
  - the second Ctrl+C adds no row.

## Ubuntu AppImage check

Run one command on this Mac. It builds the Linux AppImage of HEAD on the
Ubuntu machine, starts the packaged app there, and checks it.

```sh
pnpm verify-appimage
```

- Options:
  - `--host <name>` names the Ubuntu machine. The default is `my-linux`.
  - `--out <dir>` moves the logs.
  - `--screenshot-out <file>` also copies the window screenshot to this file.
- Phases, in order:
  1. Preflight: the local git state, SSH reach, and a new folder `/tmp/x-editor-appimage.XXXXXX`.
     - The script also finds the graphical session of the logged-in user.
  2. Code sync: a `git bundle` of HEAD over scp, cloned into that folder.
     - Then `pnpm install --frozen-lockfile` runs in the clone.
     - Uncommitted edits do not reach the build. The first row names them.
  3. Build: the editor, the desktop main process, then `electron-builder --linux AppImage --x64`.
     - The table shows the file name, the size in MB, and the SHA-256.
     - The script checks that the package holds no `.env`, `google-token.json`, or `.x-editor-data`.
     - The build log must not say that the icon, `desktopName`, or the author is missing.
     - The table shows the size of `app.asar`. The row fails when a file of the full `googleapis` package is in it.
  4. Launch: the AppImage starts in the Wayland or X11 session of the user.
     - With FUSE 2 (`libfuse.so.2`), the AppImage mounts its own file system, the normal way.
       - A row proves that the app runs from a `.mount_*` FUSE mount, with no `APPIMAGE_EXTRACT_AND_RUN`.
       - A row proves that the mount is gone after the app quits.
     - With no FUSE 2, the image runs with `APPIMAGE_EXTRACT_AND_RUN=1` from an extracted folder.
       - The same two rows then prove the extracted folder, and that it is gone after the quit.
     - The check passes `--no-sandbox` only when the Chromium sandbox cannot start. The row names the reason.
     - The profile, the configuration, the hub data, the mount, and the extracted image stay in the temporary folder.
     - `X_EDITOR_DRIVE=0` is set. A new profile holds no "Act as hub" choice, so no hub starts.
     - Before the start, the script takes two files out of the image:
       - `x-editor.desktop` must hold Name, Comment, Categories, Icon, and StartupWMClass.
       - The icon must be the committed `icon.png`, byte for byte, at 512 x 512 pixels.
  5. Checks through the Chrome DevTools Protocol on 127.0.0.1 of the Ubuntu machine:
     - The window title ends with "x-editor", and the editor mounts and takes typed text.
     - The clipboard bridge of the preload script exists, and a round trip works.
       - The check puts the earlier clipboard text back.
     - The page is the `index.html` inside the package, not a dev server.
     - A full page load gives no console error.
       - Each error names its frame type (main frame, iframe, or worker), its world, and its page address.
     - No TCP socket uses port 17017 while the app runs.
     - The app quits within 10 s after its window closes, and no process stays.
     - A screenshot of the window comes back to this Mac.
  6. Cleanup: the temporary folder goes, with the clone, `node_modules`, and the build output.
     - A FUSE mount of the run that is still there is unmounted first.
- Logs:
  - `.fleet-logs/<timestamp>-appimage/` holds `summary.txt`, `summary.json`, `run.log`, and one folder per machine.
  - The Ubuntu folder holds one log per phase, `app.log` of the packaged app, and `appimage-window.png`.
- The caches of electron-builder (`~/.cache/electron-builder`) and Electron (`~/.cache/electron`) stay on the Ubuntu machine, so the next build is faster.
- Stop the run with Ctrl+C:
  - The running steps stop, and the checks that did not start read SKIP.
  - The cleanup stops the app of this run and removes the temporary folder.
  - A second Ctrl+C does not stop the cleanup and adds no row.

## Install the app on all three machines

Run one command on this Mac. It builds the packaged app from the current
commit on each machine, and installs it there.

```sh
pnpm install-fleet
```

- Where the app goes:
  - macOS (this Mac and `my-mini`): `/Applications/x-editor.app`.
  - Ubuntu (`my-linux`): `~/Applications/x-editor.AppImage`.
    - The desktop entry goes to `~/.local/share/applications/x-editor.desktop`.
    - The icon goes to `~/.local/share/icons/hicolor/512x512/apps/x-editor.png`.
- Options:
  - `--host <name>` installs on one machine only: `local` for this Mac, `my-mini`, or `my-linux`.
  - `--dest <folder>` installs into another folder on every machine. Use it for a test.
    - On Ubuntu, the desktop entry and the icon then go into `<folder>/share`.
  - `--restart` quits a running x-editor, installs, and starts it again.
  - `--out <dir>` moves the logs.
- Phases, in order:
  1. Preflight: the local git state, a `git bundle` of HEAD, and a new temporary folder on each machine.
  2. Running app check: a machine where x-editor runs is skipped, with a message.
     - With `--restart`, the script sends the app a normal quit signal just before the install.
     - The script never stops the app by force. If the app does not quit within 20 s, that machine is skipped.
  3. Code sync: the bundle goes to each machine over scp, the same way as `pnpm verify-fleet`.
  4. Build, on all machines at once: `pnpm install --frozen-lockfile`, the editor, the desktop app, and `electron-builder`.
     - macOS builds an unpacked `x-editor.app`. It needs no DMG.
     - Ubuntu builds the AppImage.
  5. Install, one machine at a time:
     - An app that is already at the target becomes one backup: `x-editor.app.previous` or `x-editor.AppImage.previous`.
       The install replaces an older backup.
     - macOS copies the app with `ditto`.
     - A table row checks that the installed app matches the build, with the same app id and product name.
  6. Launch check, right after each install. With `--restart`, it runs before the real app starts again.
     - The installed app starts with a temporary profile (`--user-data-dir` in the build folder).
       - Your documents and settings stay untouched.
       - A running x-editor does not block the check, because the profile folder differs.
     - The check reads the window over the DevTools port on 127.0.0.1 (`scripts/appimage-cdp-probe.mjs --action launch`):
       - The editor loads from the package, and a full page load gives no console error.
       - The check types nothing and does not touch the clipboard.
     - The app starts no hub and joins no hub:
       - A new profile holds no "Act as hub" choice and no hub address.
       - `X_EDITOR_HUB_PORT` is a free port, never 17017, and `X_EDITOR_DRIVE=0` is set.
       - A row counts the TCP sockets of the app on port 17017. It must be 0.
     - On Ubuntu, the app starts from the `Exec` line of the installed desktop entry, with no `--no-sandbox`.
       - A row checks that each renderer process runs with the Chromium sandbox: seccomp mode 2 and a namespace of its own.
     - SIGTERM quits the app. All its processes must end within 20 s, and the temporary profile goes.
  7. Cleanup: the temporary folder goes, with the clone, `node_modules`, and the build output.
- Your documents stay. The install never touches the `userData` folder of the app, and it never changes the
  app id (`com.x-editor.desktop`) or the product name (`x-editor`), so the new app reads the same folder.
- The app is not signed. This is a personal project for 3 known machines.
- Ubuntu 24.04 blocks the user namespaces that the Chromium sandbox can use.
  - The desktop entry does not turn the sandbox off.
  - The `AppRun` script inside the AppImage (from electron-builder) adds `--no-sandbox` by itself when
    `unshare -Ur true` fails. The app then starts, but with the Chromium sandbox off.
    On `my-linux`, the launch check of Unit 25A showed this: its sandbox row fails.
  - The summary then prints two `sudo` commands that add an AppArmor profile for the installed path.
    Not verified: that this profile turns the sandbox on.
- Logs: `.fleet-logs/<timestamp>-install/` holds `summary.txt`, `summary.json`, `run.log`, and one folder per machine.
- Stop the run with Ctrl+C: the running steps stop, and the cleanup removes the temporary folders.
  An install that already started its final swap finishes it, so the target never stays empty.

### Test the install script with a fake machine

This test does not connect to a machine and installs nothing. It puts fake
`ssh` and `scp` programs at the front of `PATH`.

```sh
pnpm install-fleet-harness
```

The test runs a normal install, a skip for a running app, a `--restart`, and a
Ctrl+C during the build. It also runs the launch check with an app that runs
with the sandbox off, and with an app that shows no editor.

## What does not work yet

- Chunk encryption is designed but not implemented. Drive holds
  plaintext today.
- An image file cannot go into a document yet, because an image file does not
  sync. A pasted image file shows a message instead. An image link from the
  web works, through **Insert image**.

## Operations

### Set up an Ubuntu machine

After you pull this repository on the Ubuntu machine, run
`scripts/setup-ubuntu.sh`. The script checks Node.js and pnpm, removes a
stale `node_modules` tree, reinstalls dependencies, and checks that the
Linux native binding for the rolldown bundler exists.

```sh
scripts/setup-ubuntu.sh
```

Pass `--yes` to skip every confirmation prompt. Pass `--help` to print
usage and exit.

The script refuses to run on a non-Linux machine. It never runs `sudo`
itself. It only prints a `sudo` command for you to run by hand, for
example the `epiphany-browser` install line at the end.

### Build the Linux AppImage

Run this on the Ubuntu machine itself, after you pull this repository.

```sh
pnpm build-appimage
```

The script checks Node.js, checks for FUSE and for the system libraries
Electron needs, warns about the roughly 300 MB Electron download, builds
the editor and desktop bundles, and runs `electron-builder` for the
Linux AppImage x64 target. It prints the finished file's path and size.

If the app aborts with a message naming "The SUID sandbox helper binary
was found," this is a known Ubuntu 24.04 defect, not a bug in this
project. Ubuntu 23.10 and later restrict the Chromium sandbox's
unprivileged user namespace through AppArmor by default. The script
prints the fix at the end of the build: an AppArmor profile that grants
this one file a `userns,` permission, which keeps the real sandbox. A
manual `--no-sandbox` flag is also printed, as an explicit choice you can
run once by hand. This project's own code never sets that flag for you.

FUSE 2 must be present to run the AppImage. On Ubuntu 24.04, install it
with `sudo apt install libfuse2t64`. Ubuntu renamed the package from
`libfuse2` on that release. The script checks for it and prints this
same command if it is missing.

### Run the hub as a service

`scripts/install-hub-service.sh` installs the hub as a `launchd` agent
under your own user account, at
`~/Library/LaunchAgents/com.x-editor.hub.plist`.

```sh
scripts/install-hub-service.sh
```

An agent runs as the logged-in user and needs no `sudo`. It starts at
login, not at boot, and it is subject to the macOS local network privacy
policy. See "Run the hub as a root daemon instead" below for the
trade-off of the alternative.

The script finds `pnpm` on your `PATH`, writes the plist from
`scripts/com.x-editor.hub.plist.template`, then loads and starts the
service. It waits for the hub to bind port 17017, and it fails with the
log paths printed if the hub does not start.

### Check the service

```sh
launchctl print gui/501/com.x-editor.hub
tail -f ~/Library/Logs/x-editor/hub.out.log
tail -f ~/Library/Logs/x-editor/hub.err.log
scripts/install-hub-service.sh --uninstall
```

If your user ID differs, replace `501` with the number that `id -u`
prints. The uninstall step stops the agent and deletes the plist. It
does not delete the log files or `.x-editor-data/`.

### Run the hub as a root daemon instead

A `launchd` daemon runs as root from `/Library/LaunchDaemons/`, starts at
boot before any login, and needs `sudo` to install. A daemon is NOT
subject to the macOS local network privacy policy. That policy applies
only inside a user's own login session.

This project does not install a daemon by default. The hub process needs
to read this repository under your own home directory. A root process
that reads a user directory can hit file permission problems. Build a
daemon variant only if the hub must survive a machine that never logs in
a user, for example a headless server.

### Diagnostics

ADR Decision 7 names one trigger test for the desktop shell choice: open
the editor in Chrome and in Epiphany on Ubuntu 24.04, and record whether
backspace, IME composition, and clipboard work in both.
`scripts/run-webview-diagnostics.mjs` runs the automatable part of that
test through Playwright, and prints a result you can paste back with no
interpretation needed.

```sh
pnpm diagnostics
pnpm diagnostics --engine chromium
pnpm diagnostics --engine webkit
```

`--engine` takes `chromium`, `webkit`, or `both`. It defaults to `both`.
The script starts its own dev server on a free port, never 5173 or
17017, and needs no hub. Epiphany itself is not a Playwright browser.
`webkit` is Playwright's closest engine to Epiphany's WebKitGTK, and the
script prints that substitution in its own output.

If a browser is not downloaded on this machine, the script prints the
exact `pnpm exec playwright install <engine>` command and exits 1. It
never downloads a browser itself.

The script prints a result table, then a summary line, then a manual
checklist for real Epiphany, covering the parts a script cannot drive,
for example a real IME. It also writes the same report to a
`webview-diagnostics-<engine>-<timestamp>.txt` file in your system
temporary directory, never into this repository, and prints that path.

### Remote verification over SSH

To test remote machines over SSH, run `pnpm verify-fleet` on this machine.
[Test all three machines](#test-all-three-machines) lists its options and
its phases.

## License

MIT. See LICENSE.

Part of the x-app family: https://github.com/ngotrnghia1811/x-app
