# x-editor development guide

This guide covers the workspace, the commands, the checks, and the setup of
the machines. [docs/manual.md](manual.md) is the user manual.
[README.md](../README.md) is the short intro.
[docs/tutorial.md](tutorial.md) is the user tutorial.
[docs/adr/0001-x-editor-architecture.md](adr/0001-x-editor-architecture.md)
records the architecture decisions.

## Workspace

x-editor is a pnpm workspace with TypeScript and Vite 8. Every package has
the version 1.2.2. The root `package.json` has no version. The About test
and the About rows of the checks read the version from the package files,
so a release changes only the four `package.json` files.

| Package | What it holds |
|---|---|
| `packages/editor` | The web editor: Milkdown Crepe 7.22.1, the themes, the one list of `Mod+P` (commands, documents, and full-text search), the line numbers and the left margin, the document list, the Trash dialog, the History dialog, the Settings dialog, the offline count line, and the visual issue tool. |
| `packages/sync` | The Yjs 13 client: y-websocket 3.1.0, y-indexeddb, the unload journal, and the pull-only `replicate-room`. |
| `packages/hub` | The hub: `ws` plus y-protocols, port 17017 by default, the trash, the version history, the room unload, the deleted room guard, the queued deletes, and the Drive tier. |
| `packages/desktop` | The Electron 44.4.3 shell: the native clipboard, UDP discovery, **Act as hub**, the app menu with **Settings…**, and the window bounds memory. |

`scripts/` holds the check scripts, the fleet scripts, and their pure parts
in `scripts/lib/`. `scripts/test/` holds the harnesses with fake machines.

## Requirements

- Node.js 20.19.0 or newer. Older versions lack the `styleText` export of `node:util`, which the `rolldown` bundler of the editor needs.
- pnpm 10 or newer.
- "Machine setup" below lists the Node.js and pnpm versions that the checks use.

Ubuntu 24.04 ships Node.js 18.19.1, which fails the check above. Install a
newer Node.js with NodeSource, for one pinned system version:

```sh
curl -fsSL https://deb.nodesource.com/setup_24.x | sudo -E bash -
sudo apt-get install -y nodejs
```

As an alternative, use nvm, to switch the Node.js version for each project:

```sh
curl -o- https://raw.githubusercontent.com/nvm-sh/nvm/v0.40.7/install.sh | bash
nvm install 24 && nvm use 24
```

### If `pnpm dev` still fails with a missing native binding

A Node.js upgrade on Ubuntu 24.04 can show this second, different error:

```
Error: Cannot find native binding. npm has a bug related to optional dependencies
  cause: Error: Cannot find module '@rolldown/binding-wasm32-wasi'
    cause: Error: Cannot find module '@rolldown/binding-linux-x64-gnu'
      cause: Error: Cannot find module '../rolldown-binding.linux-x64-gnu.node'
Node.js v24.21.0
```

1. Remove the stale install.
2. Install again.
3. Start the dev server.

```sh
rm -rf node_modules packages/*/node_modules
pnpm install
pnpm dev
```

The first `pnpm install` ran under the old Node.js 18.19.1, and it left
`node_modules` with no working native binary for `rolldown`. A plain `pnpm
install` then reports `Already up to date`, because pnpm does not make sure
that every native binary exists on disk.

## Commands

| Command | What it does |
|---|---|
| `pnpm install` | Installs the dependencies. A preinstall step checks the Node.js version. |
| `pnpm dev` | Starts the Vite dev server of the editor. |
| `pnpm build` | Builds the editor into `packages/editor/dist`. |
| `pnpm hub` | Starts the hub on port 17017, with its data in `.x-editor-data/`. |
| `pnpm typecheck` | Runs `tsc --noEmit` in every package. |
| `pnpm test` | Runs Vitest in every package. |
| `pnpm drive-login` | Asks Google for the Drive token of the hub. |
| `pnpm drive-verify` | Writes, compacts, restores, and deletes real Drive chunks. |
| `pnpm diagnostics` | Runs the webview diagnostics of ADR Decision 7. |
| `pnpm verify-desktop` | Checks the Electron app on this machine (162 rows). |
| `pnpm verify-fleet` | Checks all three machines (46 rows). |
| `pnpm verify-fleet-sigint` | Tests Ctrl+C of `verify-fleet` with fake machines. |
| `pnpm verify-appimage` | Builds and checks the AppImage on the Ubuntu machine (29 rows). |
| `pnpm build-appimage` | Builds the AppImage on the Ubuntu machine itself. |
| `pnpm install-fleet` | Builds and installs the packaged app on all three machines. |
| `pnpm install-fleet-harness` | Tests `install-fleet` with fake machines (63 tests). |
| `node scripts/ipad-cert.mjs` | Makes the TLS certificate of the iPad web app with mkcert. |
| `node scripts/check-drive-login.mjs` | Prints the File storage login state of the installed app on each machine, read-only, with no token. |

## Environment variables

| Variable | Used by | Meaning |
|---|---|---|
| `X_EDITOR_HUB_PORT` | hub, desktop | The hub port. The default is 17017. |
| `X_EDITOR_HUB_HOST` | hub | The address that the hub listens on. The default is `0.0.0.0`. |
| `X_EDITOR_HUB_DATA_DIR` | hub, desktop | The hub data folder. The default is `.x-editor-data/` for `pnpm hub`, and `hub-data` in the `userData` folder for **Act as hub**. |
| `X_EDITOR_DRIVE` | hub | `1` turns the Drive tier on. Any other value keeps it off. |
| `X_EDITOR_GOOGLE_CLIENT_ID`, `X_EDITOR_GOOGLE_CLIENT_SECRET` | hub, desktop, `install-fleet`, `verify-drive-files` | The OAuth client for Drive. The desktop app reads them before `google-oauth-client.json`. |
| `X_EDITOR_TEST_DRIVE_BASE_URL` | desktop, `verify-drive-files` | A fake Drive server for a test run, for example `http://127.0.0.1:4555`. Only a loopback `http` address with a port works. |
| `X_EDITOR_TEST_FOLDER_DIR` | desktop, `verify-folder-desktop` | The sync folder of a test run, an absolute path in a temp folder. It also turns on the test hooks of the folder link: the system trash goes to `<folder>.trash`, and **Show in Finder** and **Change...** record their calls. Never set it to `~/Documents/x-editor`. |
| `X_EDITOR_TEST_OPEN_STUB` | desktop, `verify-drop-desktop` | `1` in a test run only. **Cmd+click** on a file link opens no real app. The main process checks the path as usual, then records the real path in `globalThis.__xEditorOpenedPaths` and calls no `shell.openPath`. |
| `X_EDITOR_TEST_BACKGROUND` | desktop, `verify-desktop`, `verify-folder-desktop`, `verify-background-desktop`, `verify-web-export-desktop`, launch check of `install-fleet` | `1` in a test run only (the exact value). The app keeps out of the front: no Dock icon on macOS, every window opens without focus, and the app opens no link of the system. A normal start never sets it. See [Test runs stay in the background](#test-runs-stay-in-the-background-unit-34f). |
| `X_EDITOR_TEST_SAFE_STORAGE` | desktop, `verify-desktop` | `1` in a test run with a fake Drive server: the token goes through Electron `safeStorage`. Use it only with the test key store of Chromium (`--use-mock-keychain` on macOS, `--password-store=basic` on Linux). |
| `X_EDITOR_ALLOWED_ORIGINS` | hub | More allowed origins, separated by commas. |
| `X_EDITOR_VERSION_GAP_MS` | hub, desktop | The time from the first change after a version to the next version, in milliseconds. The default is 600000 (10 minutes). Only `verify-desktop` sets it, to 1500. |
| `X_EDITOR_DEV` | desktop | `1` loads the Vite dev server instead of the built editor. |
| `X_EDITOR_DIAGNOSTICS` | desktop | `1` opens the window with the diagnostics panel. |
| `X_EDITOR_VERIFY_ELECTRON_ARGS` | `verify-desktop`, `diagnose-text-reload` | Extra Electron arguments for a test run only. |
| `X_EDITOR_INSTALL_RETRY_DELAY_MS` | `install-fleet` | The wait before the build retry. Only the harness sets it. The default is 10000. |
| `X_EDITOR_INSTALL_ENV_FILE` | `install-fleet` | The `.env` file with the Google OAuth client. Only the harness sets it. The default is the root `.env` file. |

## The `.env` file

The hub reads `.env` at the repository root. Git ignores the file.

```sh
cp .env.example .env
```

Edit `.env` and fill in `X_EDITOR_GOOGLE_CLIENT_ID`,
`X_EDITOR_GOOGLE_CLIENT_SECRET`, and `X_EDITOR_DRIVE`. A shell variable
always overrides the value in `.env`. Do not print or commit the file.

## Run the editor alone

```sh
pnpm dev
```

Open the address that the command prints, for example
`http://localhost:5173/`. The editor works with no hub. It reads and writes
its own IndexedDB copy.

## Run the hub

```sh
pnpm hub
```

The hub prints one `Network:` line for each LAN address. Paste one of them
into the hub address field of each other machine.

### If the port is busy

A second hub cannot bind a port that another hub holds. It prints the port,
the PID that holds it, its start time and command, and the exact `kill`
command to run. It never stops a process by itself.

### Allowed origins

The hub checks the `Origin` header of every WebSocket connection and of
every `DELETE`, `POST`, and `OPTIONS` request. A browser sends this header,
and a web page cannot change it. The hub refuses an origin that is not
allowed with HTTP 403. A `GET` on `/trash`, `/versions`, and `/visual-issues`
follows the same rule, because those routes hold document text and pictures.

The hub allows these origins with no configuration:

- A request with no `Origin` header. Only a client that is not a browser omits it, for example the hub tests or `scripts/remote-sync-client.mjs`.
- `file://`, the origin of the packaged desktop app.
- `http://localhost`, `http://127.0.0.1`, and `http://[::1]`, with any port. `pnpm dev` serves the editor from one of these.

To allow another origin, for example an editor page on a LAN address, list
it in `X_EDITOR_ALLOWED_ORIGINS` before you start the hub. Separate two or
more origins with commas. The hub compares each entry as an exact string.

```sh
X_EDITOR_ALLOWED_ORIGINS=http://<address>:5173 pnpm hub
```

The hub prints one `[hub] refused ...` line for each refused request. The
line names the origin to add.

The hub refuses the origin `null` by default. Every web page can make a
sandboxed frame that sends `Origin: null`, so an allowed `null` lets any web
page reach the hub. Add `null` only if a client of your own needs it.

Residual risk: the hub still allows every page that a browser loads from
loopback on the same machine. A local HTML file that a browser opens from
disk can also send `Origin: file://`. Do not run an untrusted local web
server or open an untrusted local HTML file while the hub runs.

### Hub memory and deleted rooms

The hub keeps a document in memory only while a machine has it open.

- When the last machine closes a document, the hub waits 10 seconds. It then writes the document to its file, and to Drive when that tier is on, and drops it from memory.
- A machine that opens the document again within the 10 seconds gets it from memory, with no file read.
- The hub drops a document only after every storage tier has it. While a Drive write fails, the document stays in memory, and the hub tries again 10 seconds later.
- A document that a machine only read makes no file write and no Drive chunk.

The hub refuses a WebSocket to a document that it deleted, with close code
4404. The editor and the offline copy do not try that document again. The
hub keeps the deleted names in `deleted-rooms.jsonl` in its data folder, one
line for each delete. It also reads the names of the items in its trash.

Measure the memory of the hub before and after one pass of the offline copy
of 240 documents:

```sh
node scripts/measure-hub-memory.mjs
```

The script starts a hub on a free loopback port with Drive off, and pulls
every document one time. It prints the memory at start, right after the
pass, and 20 seconds later. Unit 25A measured on this Mac, with 11.1 million
characters in 240 documents:

| Moment | Before the unload (heap used, RSS) | With the unload (heap used, RSS) |
|---|---|---|
| At start | 12.0 MiB, 99 to 100 MiB | 12.1 MiB, 97.5 MiB |
| Right after the pass | 66.3 MiB, 199 to 211 MiB | 66.4 MiB, 205.6 MiB |
| 20 seconds after the pass | 66.2 to 66.3 MiB, 119 to 122 MiB | 13.3 MiB, 73.6 MiB |

The pass takes less than 1 second, so every document is still in memory
right after it. The unload frees them within the 10 seconds of grace.

### The hub trash

- The trash lives in the `trash` folder of the hub data folder, as `<id>.ybin` and `<id>.json` for each item. Every machine that connects to the hub sees the same trash.
- The hub answers `GET /trash` and `POST /trash/:id/restore`. A restore puts the state into a new room with a new name.
- The JSON file keeps a fixed list of fields of the delete body (`parseTrashMetadata` in `packages/hub/src/trash.ts`), and a restore answers with them. Since Unit 34D the list holds `colorTag`. A value that is not one of the 9 color names becomes `null`, and the delete still runs.
- The hub removes an item 30 days after the delete. It checks when it starts, and then one time an hour.
- A document that the hub never received does not go to the trash.
- In the desktop app, the main process asks the hub for the list and the restore, because the window blocks a direct HTTP call. In a browser tab, the page asks the hub itself. The hub answers only an allowed origin.
- With Drive on, a delete still removes the Drive copy at once. The hub reads the Drive copy into the trash first. A restore writes the new document to Drive again.

### The version history

Unit 27B. ADR 0001, Decision 12, holds the reasons.

- The versions live in the `versions` folder of the hub data folder, one folder for each room, as `<id>.ybin.gz` and `<id>.json` for each version. The room folder name is the room name through `encodeURIComponent`. The id is the time in milliseconds and 8 random hex digits, for example `1791278875330-8960058d`.
- `<id>.ybin.gz` holds the whole Yjs state of the room, gzip compressed. `<id>.json` holds the room, the time, the reason (`edit`, `close`, or `restore`), the compressed size, the length of the text, and the SHA-256 of the state.
- Size of one version, measured with `writeVersion`: a document of 1,000 lines (96,890 characters, a Yjs state of 191,188 bytes) gives 39,997 bytes. A document of 10,000 lines (960,890 characters, 1,425,767 bytes) gives 160,257 bytes.
- The hub saves a version 10 minutes after the first change since the last version (`X_EDITOR_VERSION_GAP_MS`), when a changed room leaves memory, when the hub closes, and before a restore. A room that a client only read gets no version. The reserved rooms (`__index`, `__files`) get no version.
- The thinning runs when the hub starts, and then one time an hour. It keeps the newest version of each 10-minute slot for 1 day, of each hour for 7 days, and of each day for 90 days. It keeps a `restore` version for 1 day in every case. Then it removes the oldest versions while all versions take more than 500 MB, but it keeps the newest version of each room.
- The hub answers `GET /versions/<room>` (the list), `GET /versions/<room>/<id>` (one version with its state in base64), and `POST /versions/<room>` (save the state now, reason `restore`). These routes follow the origin rule of the trash: a not-allowed origin gets 403 for every method. A bad room name or id gets 400. A deleted room gets 404.
- Every save, move, and thinning pass runs one at a time. A save of a room runs under the lock of the room, so it never runs in the middle of an unload or a delete. A save never keeps a room in memory.
- The versions of a deleted room stay under the old name, where no route serves them, until the thinning removes them. A restore from the trash, and the undo of a delete, move the versions to the new room.
- The versions stay on the local disk of the hub. The Drive tier does not hold them.
- In the desktop app, the main process asks the hub (`packages/desktop/src/main/hub-versions.ts`, IPC `hub:list-versions`, `hub:read-version`, and `hub:save-version`). A browser tab and the iPad web app use `fetch`.
- The editor: `history/history-panel.ts` (the dialog), `history/version-diff.ts` (a Myers diff of the blocks, then of the words inside a changed block), `history/version-body.ts` (the restore), and `workspace/hub-versions.ts` (the requests).
- A restore saves the version first, then replaces the `prosemirror` XML fragment of the open document with copies of the blocks of the version, in one Yjs transaction with the origin `x-editor-version-restore`.

### The visual issues (unit 34E)

Q-A 9.9, 10.4 to 10.6. The guide [visual-issues.md](visual-issues.md) holds the fields, the routes, the code paths, the tests, and the review commands.

- The round button (**Report a visual issue**, 40 x 40 px, 16 px from the right and bottom edge) opens a drag selection, a picture, a red pen editor, and a required comment. The editor code is in `packages/editor/src/visual-issues/`. The status row of x-editor sits at the top of the page, so the button at the bottom right never covers the connection status.
- The hub stores each report in `visual-issues/<id>/` (`report.json` and `picture.png`) of its data folder (`X_EDITOR_HUB_DATA_DIR`, `<userData>/hub-data` in the desktop app, or `<repo>/.x-editor-data` for `pnpm hub`, which `.gitignore` lists). It writes both files into a hidden temp folder first, then renames the folder.
- The hub answers `GET /visual-issues[?status=open|resolved]`, `GET /visual-issues/<id>`, `GET /visual-issues/<id>/picture.png`, `POST /visual-issues`, and `POST /visual-issues/<id>/resolve`. Port 17017 and the TLS port 17018 share the handler. There is no delete route and no reopen route.
- The write guard is the origin policy. A not-allowed origin gets 403 on every method. A picture over 4 MB gets 413. A bad comment gets 400. These routes have their own body limits (6 MiB for a send, 64 KiB for a resolve), apart from the 1 MiB limit of the delete routes.
- The desktop page uses 4 IPC bridges (`packages/desktop/src/main/hub-visual-issues.ts`, `hub:list-visual-issues`, `hub:send-visual-issue`, `hub:resolve-visual-issue`, and `hub:read-visual-issue-picture`), because its CSP does not allow `fetch` to the hub. The bridge keeps a size cap that fits a 4 MB picture. A browser tab and the iPad web app use `fetch`.
- `html-to-image` (MIT, in `packages/editor/package.json` only) makes the picture. Every element of the tool has `data-oc2-visual-issue-exclude`, and the capture filter leaves it out.
- Settings has the section `visual-issues`, with the palette command **Settings: Visual issues**.

### The queue of hub deletes

The editor keeps each hub delete in the local storage of the browser, one
key for each document (`x-editor.hub-delete.<room>`). The queue keeps the
delete across a reload and a quit.

- The queue sends a delete when the hub answers: at start, when the connection comes back, after the delete message closes, and every 5 minutes.
- A delete keeps no queue entry when the editor has no hub address, because no hub had the document.
- The delete names every change that this machine saw at the delete time.
  - `seenStateVector`: the Yjs state vector of the document. It names each added item.
  - `seenSnapshot` (Unit 34D): `Y.encodeSnapshot` of the local state, in base64 (`seenSnapshotOf` in `workspace/hub-delete-queue.ts`). It holds the state vector and the delete set, so it also names each removal.
  - The queue sends the snapshot only together with the vector. A snapshot over 3 MiB of text is left out with a console warning, and the vector rule applies.
- The hub answers 409 and keeps the room when it holds a change that this machine did not see. The editor then puts the document back in the list, under its old name, and shows the message `"<title>" is back in the list, because another machine changed it after your delete.`
  - With a snapshot, the hub uses `hasUnseenChangeOrRemoval` (`packages/hub/src/server.ts`), that is `Y.snapshotContainsUpdate`. A change that only removes text on another machine also keeps the room.
  - With only a vector (a client older than Unit 34D), the hub keeps the old rule `hasUnseenChange`. A change that only removes text adds no new Yjs item, so the old rule does not see it, and that delete runs.
  - A snapshot that does not decode answers 400. The hub reads a delete body of at most 4 MiB (1 MiB before Unit 34D) and answers 413 above it. The desktop main process passes a snapshot of at most 3 MiB of text (`MAX_SNAPSHOT_TEXT_LENGTH` in `packages/desktop/src/main/hub-room-delete.ts`).
- A document with no local copy at the delete sends no state vector and no snapshot. The hub then deletes it.
- After an **Undo**, the editor asks the hub to drop the old room with no trash item. The hub answers 412 until the restored room holds all the items of the old room.

### The list of unsent rooms (Unit 34H)

The editor keeps a list of the rooms whose text the hub possibly does not have
(`workspace/unsent-rooms.ts`, user choice "Fix it (Unit 34H)", Q-A 22.3). The
offline copy queue only reads from the hub, so before this unit a text that a
machine wrote while the hub was away stayed on that machine until the document
opened again.

- Storage: the local storage of the page, one key for each room (`x-editor.unsent-room.<room>`), with `{ room, markedAt, token }`. WHY: two tabs share local storage, as in the queue of hub deletes. A key that does not decode is removed.
- The editor marks a room before it writes a text into a closed room:
  - `seedRoomWithResend` in `main.ts` wraps every call of `seedRoomState`: a new document, a template copy, a daily note, an import, an **Undo**, a Trash restore, and a `.md` file that the sync folder adds. It marks the room first, and clears the mark when `seedRoomState` reports that the hub synced within `SEED_HUB_WAIT_MS` (10 s).
  - `mergeFolderEdit` and `mergeOpenedEdit` mark a closed room when the hub did not sync the merge.
  - A document that closes while the index connection is not `synced` gets a mark. This covers an edit that a machine made while the hub was away (ADR Decision 8, amendment of 2026-11-25).
  - A local-only room gets no mark.
- `flush` sends one room at a time, and stops when the index connection is not `synced`. It runs at start, when the index connection becomes `synced`, and every 5 minutes (`UNSENT_ROOM_RETRY_MS`).
- The decision for each entry (`decideUnsentRoom`):
  - The room is in the index: send it.
  - The room is not in the index, and the mark is younger than 60 s (`UNSENT_ROOM_GRACE_MS`): wait. WHY: a new document gets its index entry after the seed.
  - The room is not in the index, and the mark is older: drop the entry with no send. A deleted document never goes back to the hub.
- The send (`sendRoomState` in `workspace/room-state.ts`) opens a short provider client on the room, as `seedRoomState` does, and waits 10 s for `synced` or a close (`waitForSyncedOrClosed`). The provider answers the sync step 1 of the hub with the whole local state.
- The result (`actionAfterSend`):
  - `synced`: the entry goes, and `nudgeUpdatedAt` adds 1 ms to the change time of the document in the index. The other machines then put the document into their offline copy queue at once, and their sync folder gets the text.
  - `refused`: the hub closed the socket with a code from 4400 to 4499, for example 4404 for a deleted room (ADR Decision 9). The entry goes with a console warning, and the editor never sends that room again.
  - `no-answer`: the entry stays for the next flush.
- A new mark during a send gets a new token. The clear after the send keeps that newer mark.
- No rule stops an empty pull on another machine. WHY: the editor cannot tell a room that the hub never saw from a real empty document. The resend and the new change time write the text over the empty file later, and the skip rule of unit 34C-1 still keeps a file that another app changed.

### The offline copy queue

- The queue copies one document at a time. Each copy opens the document, gets the newest changes from the hub, and closes the document again. The window never holds every document in memory.
- The queue pauses while you type, and goes on after 3 seconds with no key press. A copy that already runs finishes first.
- The open document keeps its own connection to the hub. The queue never opens a second connection for it.
- A new document, or a document with a new change time in the list, goes back into the queue. The machine that edits a document writes the change time 5 seconds after the last key.
- When the connection to the hub comes back, and every 10 minutes, every document goes back into the queue.
- A document that leaves the list is never copied. A copy that runs for it stops, and the local copy goes.
- A copy only reads from the hub (`replicate-room` of `packages/sync`). It sends the state vector and never sends an update, so it cannot bring back a document that another machine deleted.
- The search text of each document stays in the memory of the window. The queue reads it when it copies the document.
- Unit 27C: the same read gives the links of the document (`extractPlainTextWithLinks` in `search/plain-text.ts`). The backlink index takes them (see "Links between documents").
- Unit 28A: the same read also gives the code parts of the text (code blocks and inline code). The tag index takes the text, the links, and the code parts (see "Tags").

### Links between documents

Unit 27C. ADR 0001, Decision 13, holds the reasons.

- The stored form is a normal Markdown link: `[Title](x-editor://doc/<id>)`. The text is the title of the target at the time of the insert. The id is the room name of the target. The editor accepts an id of 1 to 128 letters, digits, `-`, and `_`, that starts with a letter or a digit (`links/document-link.ts`). Any other `x-editor:` address is not a document link.
- The Markdown parser, the serializer, and the Yjs binding keep any address. Only the `toDOM` of the link mark of Milkdown runs `sanitizeLinkHref`, which knows no `x-editor:` address. `links/link-schema.ts` extends the link mark (`linkSchema.extendSchema`) and keeps the address of a document link only, with the class `x-doc-link` and the attribute `data-x-doc-id`. Every other address still goes through the sanitizer.
- `links/document-links-plugin.ts` holds three ProseMirror plugins: the `[[` picker, the broken style (an inline decoration with the class `x-doc-link-broken`), and a guard. The guard puts a document link back when the edit form of the Crepe link tooltip replaced it with an empty address.
- Unit 28A: `links/link-open-plugin.ts` holds the click rule of every link: a document link, a Drive file chip, and a web link (`links/link-open.ts`). Cmd+click on macOS and the iPad, Ctrl+click elsewhere, opens the link (`isOpenLinkClick`). A plain click places the caret. The press with the modifier key returns true from `mousedown`, so ProseMirror does not select the whole block. With the caret in a link, a floating **Open** button shows below the link end (or above it, or to its right, where the link tooltip of Crepe is not). The pointer cursor shows on a link only while the modifier key is down (the class `x-link-modifier-held`). A link with no title of its own gets the tooltip `Cmd+click to open` (`links/link-schema.ts`). The parse of a copied link drops that tooltip, so it never becomes a stored title.
- Cmd+click on a document link opens the target through the same path as a click in the document list. The desktop window never navigates to the address: `navigation-policy.ts` refuses it for a navigation and for the system browser.
- Resolution (`resolveDocumentId` in `documents/document-index.ts`): the id itself while the index holds it. Else the entry that lists the id in `formerIds`, the newest such entry. Else the link is broken.
- `formerIds` lives in the synced index entry. The undo of a delete adds the old id. A trash restore adds the old room name and the earlier ids, which the hub keeps in the JSON file of the trash item (`formerIds`) and sends back as `formerRoom` and `formerIds`. Each list keeps at most 20 ids.
- The backlink index (`links/backlink-index.ts`) lives in the memory of the window. It maps each target id to the source documents and a snippet around each link. The offline copy queue fills it for every closed document. The open document gives its links 300 ms after each change. A document that leaves the list leaves the index.
- The "Linked from" panel (`links/backlinks-panel.ts`) shows the sources for the id of the open document and its former ids, in the order of the document list. It shows no row for the open document itself, and none for a source that is not in the list.
- Export Markdown and the Copy button of the Markdown source write a document link as its text only (`withoutDocumentLinks` in `links/link-logic.ts`). The Markdown source shows the stored form.
- Unit 38I: `withoutDocumentLinks` also clears the `href` of a picture with a document link, so the export holds the picture only.
- Cost at 200 documents, measured by `tests/backlink-index.test.ts` on this Mac: the text alone takes about 1.9 ms for all 200 documents, the text and the links into the index take about 4.5 ms (median of 5 runs), with 1,000 links and about 177 KiB of snippets as JSON.

### Groups, templates, and the daily note

Unit 27D. ADR 0001, Decision 14, holds the reasons.

- Index fields. The `__index` document holds a second map, `groups`, keyed by group id. Each value is a `Y.Map` with `name`, `order`, and `createdAt`, and since Unit 34B an optional `colorTag` (`documents/document-groups.ts`). Each entry of `documents` can hold five more fields (`documents/document-index.ts`):
  - `groupId`: the id of its group. Absent for no group.
  - `template`: `true` for a template. Absent for no template.
  - `dailyDate`: the local date `YYYY-MM-DD` of a daily note. Absent for any other document.
  - `colorTag` (Unit 34B): one of the 9 names of `COLOR_NAMES` (`markdown/color-logic.ts`). Absent for no tag.
  - `icon` (Unit 38F, Q-A 34.3): one emoji that the row shows in place of the page icon. Absent for no icon. The emoji is in the synced index and never in the `.md` file.
- Shapes (`documents/index-fields.ts`, the desktop main process, and the hub): a group id has 1 to 128 letters, digits, `-`, and `_`, and starts with a letter or a digit. A daily date matches `\d{4}-\d{2}-\d{2}`. A value of another shape reads as absent. `isColorTag` accepts only the 9 names, so another string reads as absent. `isDocumentIcon` accepts one grapheme (`Intl.Segmenter`, with a regular expression as the fallback) of at most 16 UTF-8 bytes, with no space and no control character. A text of two emoji, a long ZWJ family (25 bytes), or a lone joiner reads as absent.
- An older build reads only the fields that it knows, and never reads `groups`. It shows a flat list. The undo of a delete on an older build drops the five fields.
- Each entry of `documents` and each group is a `Y.Map` with one `set` for each field. An older build that renames a document or reorders a group sets only that key, so it keeps the `colorTag` and the `icon` that it does not know (`tests/color-tag.test.ts`, `tests/icon-field.test.ts`).
- A document is in one group at most, because the entry names its group and the group holds no list. Two machines that move one document at the same time end with one group: the last write of Yjs wins.
- An entry whose `groupId` names no group shows in **Ungrouped** (`effectiveGroupId`). This covers a move on one machine and a delete of the group on another machine at the same time.
- Group delete (Unit 34B, Q-A 6.4, replaces the rule of Unit 27D). `main.ts` `runGroupDelete` calls `deleteGroupWithDocuments` (`documents/group-delete.ts`). It lists every document of the group (`groupDocumentIds`, the open document last, with pinned, template, and daily-note documents), and deletes each one through the normal path of a document delete: the hub delete, the queued hub delete when the hub is away, and the hub Trash for 30 days. Then it removes the group (`deleteGroupEntry`).
  - A document whose delete fails stays in the index and counts in `failed`. The group goes anyway, so that document shows in **Ungrouped** (`deleteGroupEntry` and `effectiveGroupId`). An alert names the count. A failed delete loses no document.
  - The flag `groupDeleteRunning` in `main.ts` stops the Undo message of each document. One message names the group and the count, with **Open Trash**. `deleteUndo.discard()` ends the pending Undo, so each document reaches the hub Trash.
  - If the open document is in the group, the app opens another document, as a normal delete does.
- Order: the smallest `order` first, then the id. Unit 28A: a reorder writes the `order` of the moved group only, a number between its new neighbours (`orderBetween`). Two machines that move two different groups at the same time write two different keys, so both moves stay. Two moves of the same group keep one of them, the same one on every machine. When no number fits (two neighbours with the same order), the reorder writes 0, 1, 2, and so on for every group whose number changes.
- Unit 28A, changed in Unit 38B: a drag of a section header onto the top half of another section puts the section before it, onto the bottom half after it (`groupDropIndex`, `dropPlaceAt`). A line of 8 px (5 px before Unit 34B) in the accent color (`is-group-drop-before`, `is-group-drop-after`) shows the place. Since Unit 38B the drag uses pointer events, not HTML drag events, and **Pinned** and **Ungrouped** move too (see the Unit 38B bullets below). **Templates** takes no section drop. A drag that starts on a header button, on the **...** button, or in the name field is no move. The ↑ and ↓ buttons and the palette stay, for the keyboard.
- Unit 28A: the delete of a group asks first, in `workspace/confirm-dialog.ts` (`role="alertdialog"`, the focus pattern of the Trash dialog). Unit 34B changed the text: the title names the group and the number of its documents (`groupDeleteTitle`, for example `Delete the group "Work" and its 3 documents?`), and the message says that the documents go to Trash for 30 days (`groupDeleteMessage`). For an empty group the message says that the group is empty. **Cancel** has the focus first, Escape and a press on the backdrop cancel, and the focus goes back to the control that opened the dialog (✕ or the **...** button). The palette command **Delete group: <name>** opens the same dialog.
- Sidebar sections (`sidebar/sidebar-sections.ts`): **Pinned** (every pinned document, and only there), each group, **Templates** (every template that is not pinned), and **Ungrouped**. Since Unit 38B the rows of each section follow the sort of this machine (`sidebar/list-sort.ts`), and the sections follow the section order (`documents/section-order.ts`). With no group and no template, the list has no headers.
- Moves (`moveEffects`): into a group sets `groupId` and clears the template mark. To **Ungrouped** clears `groupId` and the template mark. Into **Templates** sets the mark and keeps `groupId`, so **Unmark as template** returns the document to its group. A move never changes the pin.
- Collapse: per machine, in `localStorage` (`x-editor.collapsed-sections`, a JSON list of section keys such as `group:<id>` and `templates`). Since Unit 38B **Pinned** and **Ungrouped** collapse too, with the keys `pinned` and `ungrouped`.
  - Unit 38F (Q-A 34.4): the header has no fold arrow. The header button (`.x-sidebar-section-toggle`, `aria-expanded`) folds on a click on the icon or the name. A group and **Templates** show the closed folder icon when folded and the open folder icon when open (`sectionIcon(kind, folded)` in `sidebar/sidebar-sections.ts`, shapes `folder` and `folder-open` in `sidebar/sidebar-icons.ts`). **Pinned** keeps the pin and **Ungrouped** the tray. All icons start at the same left offset, so no empty indent is left of them (`tests/sidebar-rail-css.test.ts` and the row 19 of `verify-groups-browser`).
- Virtual sections (Unit 38B, Q-A 31.6). **Pinned** and **Ungrouped** take a color tag and a place in the section order. They have no rename and no delete. They are not entries of `groups`, so they never become a folder.
  - Storage: a third root map of `__index`, `sections` (`SECTIONS_MAP_NAME`, `documents/section-order.ts`). It holds flat keys with plain values: `pinned:order`, `pinned:colorTag`, `ungrouped:order`, and `ungrouped:colorTag`. WHY flat keys: a nested `Y.Map` that two machines create at the same time keeps the writes of one machine only. One plain key for each field keeps both writes, with the last writer for each key.
  - Older builds: they never call `getMap("sections")`. Yjs keeps and relays a root type that a build does not open, so an older build keeps the map when it edits the index. `buildFolderLayout`, the 34G join and merge rules, and the desktop folder plan read only `documents` and `groups`, so a virtual section never makes, moves, or renames a folder. `tests/section-order.test.ts` checks both rules with a document that never opens `sections`.
  - Order: `orderedSections` puts the groups and the two virtual sections on one number line. A virtual section with no stored number sits one below the smallest group (**Pinned**) or one above the largest (**Ungrouped**). `moveSectionEntry` writes one number between the new neighbours (`orderBetween`), and numbers the shown sections again only when no number fits. It stores a default number only for a shown section, so an empty hidden **Pinned** stays on top.
  - A new group (`createGroup`, and `createFolderGroup` when the id is new) gets its place from `placeNewGroupEntry`: after the last group, and before a stored virtual section that follows that group. A 34G join keeps the place of the joined group.
  - **Templates** has no order. It shows above **Ungrouped** when **Ungrouped** is last, else at the end.
- Sort (Unit 38B, Q-A 31.7, `sidebar/list-sort.ts`): **Name** (A to Z, numeric, no case), **Date changed** (newest `updatedAt` first, the default and the order before Unit 38B), **Date created** (newest `createdAt` first), and **Custom**. **Reverse order** flips the first three and is off in **Custom**. The choice is per machine, in `localStorage` (`x-editor.list-sort`, JSON `{ "kind", "reverse" }`). The sort acts on the rows inside each section, not on the order of the sections.
- Custom order (Unit 38B): each document entry can hold one string key per section, in the field `order:<section key>` (`orderField`), for example `order:ungrouped` or `order:group:<id>`. The key is a fractional index of base 62 (`documents/order-key.ts`, as `level-order` of x-pdf). **Custom** shows the keyed rows by key, then the rows with no key by name.
  - A drop writes one key between the neighbours (`placeKeys`, `keyBetween`). When no short key fits, it writes new keys for the shown rows of that section in their shown order.
  - A key of another section stays on the entry, so a document that comes back gets its old place. A key does not change `updatedAt`.
  - `restoreDocumentEntry` copies the keys, so the undo of a delete keeps the place. The hub trash files do not carry the keys, so a restore from the Trash puts the document after the placed rows.
  - Two machines that place two documents at the same time write two different entries, so both places stay. Two places of one document keep the last write of Yjs on every machine.
- Drag (Unit 38B, `sidebar/sidebar-drag.ts`, `sidebar/sidebar-drop.ts`): rows and movable section headers use pointer events, so a finger drag works on the iPad. A mouse starts the drag after 6 px. A finger or a pen starts it after a hold of 500 ms. A finger move of more than 8 px before the hold cancels the drag, so the list scrolls. The long-press menu opens at the same 500 ms, and the first move of the drag closes it.
  - `rowDropAim` decides the drop of a row: over a row, a line before it (top half) or after it (bottom half), and over a header or an empty part of a section, a move into that section. A pinned row stays in **Pinned**, and no other row goes into **Pinned**. A drop on its own place does nothing.
  - A line drop in another section first moves the document there (`moveEffects`, so a move into a real group moves its file as before), then writes the key. A line drop while the sort is not **Custom** switches the sort to **Custom** and shows `Sort: Custom` in the status line next to the **Sort** button for 4 s.
  - The row line is a 4 px accent line (`is-row-drop-before`, `is-row-drop-after`). A ghost (`.x-sidebar-drag-ghost`) follows the pointer. The click after a pointer drop is eaten for 400 ms, but a click from the keyboard (`detail` 0) is never eaten.
  - The Opened rows of Unit 35B keep their HTML drag (`OPENED_DRAG_TYPE`), because they live outside the document list.
- Icons and indent (Unit 38B, Q-A 31.5, `sidebar/sidebar-icons.ts`): a group header shows the folder icon of x-pdf, in the text color of the first color tag (`--x-color-text-<name>`). **Pinned** shows a pin, and **Ungrouped** a tray. Unit 38F: a group and **Templates** show the closed or the open folder (see Collapse), and no header has a fold arrow. Each row in a section starts with `.x-sidebar-item-indent`, 1.25rem wide since Unit 38F (2.75rem before, when the arrow took 1rem), with a 1 px guide line at `calc(1.25rem - 8px)` under the middle of the header icon. The 8 px accent bar stays at the left edge of the row.
- File icons (Unit 38F, Q-A 34.3, `sidebar/item-icon-logic.ts`, `sidebar/icon-picker.ts`, `sidebar/sidebar-icons.ts`): every row shows `.x-sidebar-item-icon` left of the title (`rowIconElement`).
  - With no `icon`, the row shows a page icon (`data-icon="page"`, an SVG), in the color of the effective tag (`tintOf`: the own tag, else the tag of the group) through `--x-item-icon-color`. With an `icon`, the row shows the emoji as text (`data-icon="emoji"`). A click on the icon opens the document.
  - The row menu has **Choose icon** after **Color tag**, and **Remove icon** only when the row has an icon. **Choose icon** opens a small popover (`createIconPicker`, `role="dialog"`, `aria-label` `Choose icon for <title>`): a grid of 48 common emoji in 4 groups (`EMOJI_GROUPS`), a text field **Any emoji** for any other emoji, and a hint (`ICON_INPUT_HINT`) when the text is not one emoji. The arrow keys, Home, and End move in the grid (`gridMoveIndex`). Escape, a click outside, a blur, and a resize close it. The picker calls `setDocumentIcon` before it closes, so the focus lands on the **...** button of the re-drawn row. No new dependency is used.
  - Storage: `setDocumentIconEntry` (`documents/document-index.ts`) sets the field, deletes it for `null`, does not change `updatedAt`, and returns false for a missing document, an invalid value, or no change. `restoreDocumentEntry` copies a valid icon, so the undo of a delete keeps it. The hub trash files do not carry the icon (the hub is outside Unit 38F), so a restore from the Trash gives the page icon back.
  - Palette commands that act on the open document: `app:choose-icon`, `app:remove-icon` (off with no icon), and `app:open-in-split`.
- Icon rail (Unit 38F, Q-A 34.4 d, `railItems` in `sidebar/item-icon-logic.ts`, `renderRail` in `sidebar/sidebar.ts`): when the sidebar is closed (`is-collapsed`), it is 44 px wide and `.x-sidebar-rail` shows one button for each document, in the order of the list (folded rows too, because the list is not drawn). A section start has a small gap above it (`is-section-start`). A button has `title` and the same `aria-label`, shows the emoji or the tinted page icon, and a click opens the document in the active pane. The open document has `is-current` and `aria-current="true"`. The rail scrolls on the y axis. The buttons exist only while the sidebar is closed. WHY: the DOM of an open sidebar stays small. The sidebar has no overlay mode on a narrow screen, so no narrow rule exists. `print.css` hides `#sidebar-root`, so the rail never prints. While closed, the sidebar hides the **Opened** section, the palette row, and the Files row too.
- Open in split view (Unit 38F, Q-A 34.4 c): the row menu item **Open in split view** is before **Show in Finder** and **Delete**. `openInSplitTarget` (`split/split-logic.ts`) decides: in **Single** it switches to **1x2** and uses pane 1, and in a split layout it uses the next shown pane after the active one (`nextActivePane` on `visiblePanes`, so a narrow screen follows what the page shows). `openInSplitView` in `main.ts` closes the Files view, sets the layout, opens the document in that pane unless it shows the room, and makes the pane active.
- Version text (Unit 38F, Q-A 34.4 a): `span.x-connection-version` sits in `.x-connection-status` after the **Synced** button and outside `.x-connection-toggle`, so the scripts that read the text of the button keep working. It shows `v` and `APP_VERSION` (`about/about.ts`, the version of `packages/editor/package.json` that Vite inlines in the desktop app and in the iPad web app, so the iPad shows the version of the build that it runs). `versionBadgeText` and `versionBadgeTitle` (`collab/connection-status.ts`) make the text and the title `x-editor <version>`. The color is `--x-chrome-muted-color`, and the size is 0.7rem.
- Start document (`workspace/start-document.ts`): the newest pinned document, else the newest document that is not a template, else the newest template. After a delete of the open document: the newest pinned document, then the newest other document of the same section, then the start rule.
- Start with an empty list (Unit 34A, `workspace/start-wait.ts`, `resolveStartRoom`): `startDocumentId` finds no document, so the start decides between a wait and a new document. `shouldWaitForHubAtStart` is true when the list is empty, a hub address is set, and the index connection is `connecting` or `connected`. The start then waits for `synced` for `START_HUB_WAIT_MS` (3000 ms) at most with `waitForConnectionState`, reads the list again, and makes a new document only when the list is still empty. With no hub address (the desktop app at its first start), with `synced`, `offline`, or `error`, or with a document in the list, it does not wait. WHY: the iPad web app stores the hub address before any sync client exists, so the list of the hub arrives a moment after the empty local copy, and the page made one extra `Untitled` document. A silent hub holds the start for 3 s at most. `tests/start-wait.test.ts` covers the rule with a real connection store and a real `documents` map.
- Sidebar highlights (Unit 34A, 1.5 times thicker in Unit 34B, `sidebar/sidebar.css`): the accent color of the theme (`--x-accent-color`) marks five states. Each mark is an inset `box-shadow`, so a row or a header keeps its size and no layout moves.
  - A pinned row (`is-pinned`) has a bar of 8 px on its left edge (5 px in Unit 34A).
  - The open row (`is-current`) has the same bar and a tint of 33 percent of the accent color (22 percent in Unit 34A, `color-mix`, with `--x-chrome-selected-color` as the fallback of an older browser). A row that is open and pinned has one bar, because both rules set the same shadow. In the Files view no row shows as open, so the bar goes too.
  - A folded group that holds the open document (`is-folded` and `has-current`) has the same bar of 8 px on its header, and its name keeps the accent color. An open group has no bar, because its row shows the open document.
  - A group during a drag of a document (`is-drop-target`) has a ring of 6 px (4 px in Unit 34A) and a tint of 24 percent.
  - The line between groups during a drag of a group (`is-group-drop-before`, `is-group-drop-after`) is 8 px thick (5 px in Unit 34A).
  - `verify-groups-browser` reads the computed style of each state in the default theme, Solarized dark, and High contrast.
- Row menu (Unit 34B, Q-A 6.6, 6.7, 7.2 to 7.5). The row buttons pin, template, rename, move, and delete are gone, and each document row is one line: the title, the time, and one **...** button (`.x-sidebar-item-menu`). A custom group header keeps its four icons and gets a **...** button too (`.x-sidebar-group-menu`).
  - Logic: `sidebar/row-menu-logic.ts` holds the item lists (`documentMenuItems`, `groupMenuItems`), the color choices (`colorChoices`), the winning color (`tintOf`: the own tag, else the tag of the group), the menu position (`placeMenu`, which flips up or left at an edge), the key moves, and the long press numbers (`LONG_PRESS_MS` 500, `LONG_PRESS_MOVE_PX` 10). `tests/row-menu-logic.test.ts` covers it.
  - View: `sidebar/row-menu.ts` draws one menu in `document.body` (`role="menu"`, items with `role="menuitem"`, the color list with `role="menuitemradio"` and `aria-checked`). It closes on a click outside, on a window blur, on a resize, on Tab, and on Escape. It closes on a scroll only when the scroll moved the **...** button (`openerMoved`, which compares the box of the button now with its box at the open). WHY: a `scroll` event comes one frame after its scroll. In the full run of `verify-desktop` the sidebar scrolled the open row into view just before the click on the button. Its event came 3 ms after the menu opened, and the first rule (any scroll closes) closed the menu at once, so the click on **Delete** found no item. A scroll of the editor, or of any box that does not hold the button, moves nothing, so the menu stays. The sidebar gives the menu the new button after each render (`retarget`), and the box is measured again then. The **...** button has `aria-haspopup="menu"` and `aria-expanded`. After an action or Escape, the focus goes back to the button of the same row.
  - Right click: the `contextmenu` handler of a row and of a custom group header calls `preventDefault` and opens the menu at the pointer. The handler skips a name field and a row in rename. WHY: the Electron main process builds a native menu from the facts of the page (`desktop/src/main/spelling-electron.ts`, `buildContextMenuTemplate`). For a sidebar row it holds no spelling fact and no link, so the template is empty (a text selection adds only Copy), and `preventDefault` stops the native event before it. `verify-desktop` checks it with `__xEditorLastContextMenu`.
  - Long press: `bindLongPress` takes only `pointerType` `touch`. A hold of 0.5 s opens the menu. A move of more than 10 px, a lift, or a cancel before 0.5 s stops it. After the menu opens, a click and a drag start are ignored for 1 s, and a new `pointerdown` ends that wait. The row has `-webkit-touch-callout: none` and `user-select: none`, and the rename field and the editor keep text selection.
  - Palette: the commands `app:toggle-pin`, `app:rename-document`, `app:delete-document`, `app:toggle-template`, and `app:move-to-group` still act on the open document. Unit 38F adds `app:choose-icon`, `app:remove-icon`, and `app:open-in-split`. `palette/feature-registry.ts` names the row menu.
- Color tag (Unit 34B, Q-A 4.5, 6.5). A document and a custom group each carry one `colorTag`, or none, from the 9 names of `COLOR_NAMES`. The page tint is `--x-color-bg-<name>` of `markdown/colors.css`. Since unit 38J the rows use `--x-color-row-<name>` (see "Look").
  - Write: `setDocumentColorTag` and `setGroupColorTag` (`documents/document-index.ts`, `documents/document-groups.ts`). A document tag does not change `updatedAt`, so the sort order stays. `No color` deletes the key. An invalid name changes nothing.
  - Read: `readSummary` and `readGroup` use `isColorTag`. `restoreDocumentEntry` copies `colorTag`, so the undo of a delete keeps it.
  - Look: a row gets `data-tint` and `--x-row-tint`. A tagged group tints its header and its rows (`data-tint-source="group"`), and a tag of a row wins (`own`). A tagged open row keeps the bar of 8 px and a ring of 2 px, with no accent tint over the tag, because that stack falls under 4.5:1 in Nord, Gruvbox dark, and High contrast dark (`tests/sidebar-tint-css.test.ts` measures the text contrast on every tint in 15 themes).
  - Tint strength (unit 38J, Q-A 38.3 "About twice as strong"): `applyTint` in `sidebar/sidebar.ts` sets `--x-row-tint` to `var(--x-color-row-<name>)`, and `markdown/colors.css` defines `--x-color-row-<name>` as the same rgb as `--x-color-bg-<name>` with the alpha `calc(var(--x-color-tint) * var(--x-row-tint-boost))`. The boost is 2 by default. The page tint (`--x-color-bg-<name>`, text, toggles) does not change. Four themes have a lower boost, the largest step of 0.1 that keeps the text on all 9 tints at 4.5:1 or more: Nord 1.1, Gruvbox dark 1.1, High contrast dark 1.7, and Master 1.7 (the cap rules are `[data-x-theme="..."], html[data-x-colors="..."] { --x-row-tint-boost: N }` after the `:root` block). The other 11 themes reach 2. The open row and the ring keep their own marks on top of the tint. `tests/sidebar-tint-css.test.ts` reads the boost from the CSS, checks 4.5:1 for each color in each theme, and fails when a cap is one step higher than the limit. `verify-groups-browser.mjs` row 18b reads the computed colors in 7 themes.
- The `[[` picker, the **Linked from** panel, the search of `Mod+P`, and the offline copy queue keep the flat order of `listDocuments` (pinned first, then newest first), not the sections.
- Delete, trash, and restore: the delete body, the queue of hub deletes, and the JSON file of the hub trash item keep `groupId`, `template`, `dailyDate`, and since Unit 34D `colorTag`. A restore answers with them. A restore and the undo of a delete put the document back into its group when the group still exists, else into **Ungrouped**. The template mark, the daily date, and the color tag stay. The 6 files of these fields are `packages/hub/src/trash.ts`, `packages/hub/src/server.ts`, `packages/desktop/src/main/hub-room-delete.ts`, `workspace/hub-http.ts`, `workspace/hub-trash.ts`, and `workspace/hub-delete-queue.ts`. Each file accepts only the 9 color names.
- Daily note (`documents/daily-note.ts`, `main.ts`): the title is the local date and the English weekday, for example `2026-10-05 Monday`. The daily note of a date is the entry with that `dailyDate`. When two machines made one while apart, the oldest entry (smallest `createdAt`, then smallest id) is the daily note on every machine. With a hub address set and the index connection on its way, **Open today's note** waits up to 3 s for the index of the hub first. The key is `Mod-Shift-d` (`OPEN_TODAY_NOTE_SHORTCUT`).
- Templates (`documents/template-copy.ts`): **New from template** copies the `Y.XmlFragment` of the template with `clone()`, the same way as a version restore, and the plain values of the `meta` map (the theme and the front matter). Then it fills `{{date}}`, `{{time}}`, and `{{title}}` inside each run of text, with the marks of that run. A placeholder that a mark splits stays. The state goes into the local copy of the new room first, and the index entry comes second, the same order as the undo of a delete. The template named `Daily` (no case, the oldest when more than one) gives the start text of a new daily note.

### Tags

Unit 28A, O3. ADR 0001, Decision 15, holds the reasons.

- The rule (`tags/tag-rule.ts`): `#` and a letter, then letters, digits, `-`, `_`, or `/`. Unicode letters and marks count (`\p{L}`, `\p{M}`). A `/` at the end drops. At most 100 characters after `#`. No tag after a letter, a digit, `_`, `-`, `/`, `&`, `#`, or `\`, inside a web address in the text, or in a part that the caller skips.
- The key of a tag is its name in Unicode NFC and lower case, so `#Work` and `#work` are one tag. The label is the form that most documents use, with ties to the lower case form.
- The tag index (`tags/tag-index.ts`) lives in the memory of the window, like the backlink index. The offline copy queue gives it the tags of each closed document: the text, minus the code parts and the text of each link. The open document gives its tags 300 ms after each change, in the same read as its links. A document that leaves the list leaves the index.
- The editor (`tags/tag-plugin.ts`): each tag is an inline decoration with the class `x-tag`, not a node, so the text and the Markdown stay `#tag`. After an edit, only the changed text blocks get new decorations. A change of more than 40 ranges builds them all again. Code blocks, inline code, and the text of a link get no chip.
- Cmd+click (Ctrl+click) on a chip, or **Show** of `links/link-open-plugin.ts` at a tag at the caret, lists the documents with the tag in the palette, in the order of the document list. A pick opens the document and selects the first place of the tag.
- The autocomplete opens when the user types `#` and a letter (`tagPrefixAt`), not for a change from another machine and not for a move of the caret. It lists at most 8 known tags, the tags that start with the typed text first. Enter or Tab puts `#<label>` and a space in. Escape closes it.
- `Mod+P` with a leading `#` lists the tags with their counts (`main.ts`, `tagPaletteRows`). The commands are **Show tags** (`app:show-tags`) and **Show documents with a tag** (`app:show-tag-documents`).
- Markdown: the remark serializer writes `\#` for a `#` at the start of a line. `tags/tag-markdown.ts` wraps the `text` handler of Milkdown (`remarkStringifyOptionsCtx`) and drops that backslash before a letter, because `#` and a letter is no heading in CommonMark.
- Cost at 200 documents (1.36 million characters, 1,600 tag places, 20 tags), measured on this Mac with Node 26: the tag pass over all 200 texts takes about 21 to 23 ms, the backlink pass 8 ms, and the read of the Yjs text with the links and the code parts 5.8 to 6.8 ms against 4.9 to 5.8 ms for the text alone. The index takes about 52 to 93 KiB of heap. The tag list of the palette takes 0.2 ms. One document of 6,800 characters takes 0.1 ms.

### Empty lines and quotes

- Unit 28A: an empty paragraph gives no Markdown node (`markdown/plain-empty-lines.ts`, an `extendSchema` of the paragraph of Milkdown). The preset wrote `<br />` for it. So Export, the Markdown source, its Copy button, and the plain text of a copy out of the editor write a plain empty line, and a run of empty paragraphs gives one blank line. The Yjs document keeps every empty paragraph. The parser keeps `remarkPreserveEmptyLine`, so a file with `<br />` lines still opens with empty paragraphs. A paste inside x-editor reads the HTML of the clipboard and keeps the empty paragraphs.
- Unit 28A: Backspace at the start of a text block whose parent is a quote lifts the block out of the quote (`editor/quote-backspace.ts`, priority 60 in `editor/extra-keymap.ts`). The Backspace of Milkdown has no `joinBackward`, so before this a quote at the top of a document stayed, and a quote line after a paragraph joined into it. Right after the `> ` input rule, Backspace still undoes the rule.


### View modes and the Markdown source

Unit 28B. ADR 0001, Decision 16, holds the reasons.

- Modes (`view-mode/view-mode-logic.ts`, `view-mode/view-mode.ts`): Editor, Source, Side by side, and Web (Unit 37A, see "Web view and Export HTML"), one value for each machine in `localStorage` (`x-editor.view-mode`), Editor by default. A machine with the old source pane open (`x-editor.source-pane` = `1`) starts in Side by side once. `#document-row` carries `data-view-mode`, and `view-mode/view-mode.css` lays out the modes. In Source mode and in Web mode the editor stays in the page with `display: none`, so the sync goes on.
- Switch: a radio group of four glyphs (¶, M↓, ◫, ‹›) at the right end of the toolbar, with the words as names and tooltips. The parts are 18 px wide, and the part of M↓ is 22 px (76 px in all). The arrow keys, Home, and End move and choose (`toolbar/roving-keys.ts`). WHY glyphs and these widths: the toolbar must stay one row in a window 1200 pixels wide, and 81 px are left. Four parts of 24 px or of 20 px made the toolbar wrap, and 19 px cut the M↓ glyph. `verify-web-view-browser.mjs` measures the row.
- Key: `Mod-Shift-e` (`CYCLE_VIEW_MODE_SHORTCUT`), the key of the old pane. No Milkdown, ProseMirror, y-prosemirror, or CodeMirror package and no Electron menu role binds it. Palette: **View: Editor**, **View: Source**, **View: Side by side**, **View: Web** (the mode of now stays out), **View: Next mode** (the key cycles Editor, Source, Side by side, Web), and **Copy the document as Markdown** (`source:copy`).
- Narrow window: below a main column of 680 px (`sideBySideLayout`, 360 px for the editor and 320 px for the source), Side by side puts the source above the editor, with 40% of the window height, sticky below the toolbar.
- Source editor (`view-mode/source-view.ts`): CodeMirror 6 with `@codemirror/lang-markdown` (GFM, no Markdown keymap, no HTML tag help), the code languages of `@codemirror/language-data`, history, search at the top, soft wrap, and line numbers from the app toggle. The colours come from the theme variables. The packages were in the lockfile already as packages of Crepe. `packages/editor/package.json` names them now, because pnpm lets a package import only the packages that it names.
- The link (`view-mode/source-sync.ts`): `base` is the document Markdown that the source text agrees with.
  - Document to source: 150 ms after a change of the `Y.Doc` (a local edit, a remote edit, the theme, or the front matter), the source gets the new Markdown. A source with typed text that is not in the document yet takes the three-way merge of `base`, the typed text, and the new Markdown (`mergeThreeWay` in `view-mode/text-merge.ts`): a line diff, then a character merge inside a changed line. Two edits of the same characters keep both lines, the document version first. Only the changed characters change (`textChanges`), so the caret and the scroll stay.
  - Source to document: 600 ms after the last typed key (`SOURCE_APPLY_PAUSE_MS`), the waiting document changes go into the source first, then the Milkdown parser reads the source, and `view-mode/block-apply.ts` replaces only the changed top-level blocks, in one transaction. An empty paragraph does not count, because the source never shows it, so the empty lines of the editor stay. The Yjs fragment keeps every block that did not change, so a remote cursor and a concurrent edit in it stay.
  - Standard form: after the apply, the source gets the Markdown of the document where it differs, as the smallest edits. Unit 32B (user choice "No rewrite while typing", 2026-10-15): the write never runs while the caret is in the source. The rule is `SourceSyncHost.hasFocus()`, which is `EditorView.hasFocus` of CodeMirror. WHY: the parser drops a space at the end of a line, so a rewrite 600 ms after a typed space removed it, and the next word joined the word before. The apply still runs after the pause, so the document and the editor pane show the text, but `apply` keeps `held` (`{ source, target }`: the text that the document took, and the same text with the standard form written, apart from the dropped words) and writes nothing. `releaseHeld` writes it once, in four cases: the source loses the focus (`noteBlur`, which `source-view.ts` calls in a microtask after the focus change, so a focus that comes back at once is no blur), the mode turns the source off (`setActive(false)`, also with the focus), a flush while the source has no focus, and a new apply with no focus. The write is a three-way merge of `held.source`, the text now, and `held.target`, so a change that the follow of the document made in the meantime stays. When a blur and a pending apply meet, the apply runs first. `noteBlur` with no pending apply writes the held form before it follows the document, so the two never meet in one merge. Before this order, an edit in the editor pane just after the click out of the source made a conflict of the merge and doubled the text (`tests/source-sync.test.ts`). `isDirty` stays true while the form waits. No rewrite runs while an input method composes. The rewrite of a blur keeps the top line of the source in place (`view.scrollSnapshot()` in `SourceView.write` for the origin `rewrite`).
  - A replace of blocks that the Markdown already holds: the editor can hold text that its Markdown leaves out, for example a space that the user just typed at the end of a block in the editor pane. The parser of the source drops that space, so a replace of the block (`blockEdits`) removed it and moved the caret to the next block. `blockEditsUnlessSame` in `view-mode/block-apply.ts` leaves out a replace when the old blocks and the new blocks serialize to the same Markdown, not counting the spaces at the end of a line (`withoutLineEndSpaces`, which keeps them inside a fenced code block). Only the blocks of a replace go through the serializer, so the cost follows the size of the change.
  - Front matter: the `theme` key sets the theme when the name is known. The other keys go into the synced `meta` map.
  - Dropped Markdown: the words of the source that the document did not keep (`droppedWords`) give a note above the source. The rewrite leaves those parts in the source, so the user sees them. The document, the export, and the other machines do not get them.
  - Flush: a switch to Editor, Export, Copy, a version restore, a document switch, `pagehide`, and a hidden page put the waiting text into the document at once.
- Undo: the apply goes into the document with `addToHistory: false`, so the Yjs undo of the editor never removes text typed in the source. The changes that the source gets from the document go in with `addToHistory: false` too, so the undo of the source never removes text of the editor or of another machine.
- Other features in Source mode: the formatting buttons and the paragraph style are disabled, and Undo and Redo act on the source. `Mod+F` opens the search of the source. **Go to heading** and the outline put the caret on the heading line (in Side by side the editor jumps, and the source shows the line). Quick open selects the text match in the source. **Insert** of the Files table puts the Markdown at the caret of the source. Focus mode keeps the mode. The `[[` picker, the tag list, and Cmd+click work in the editor only.
- Time of one parse and apply in Chromium on this Mac (median of 5 pauses, under a load of other apps): 86 to 89 ms at 1,000 lines, 922 to 972 ms at 10,000 lines. The browser check prints `MEASURE parse plus apply`.
- The place across a change of the mode (Unit 32B, user choice "keep the caret and the scroll position", 2026-10-15). `view-mode/view-mode.ts` calls `subscribeBefore` listeners before it paints the new mode. `view-mode/switch-position.ts` runs in this order: `capture(from, to)` before the paint, then the listeners (the source takes the document text, the focus moves), then `restore()`. A sync-order bug is the main risk, so each step has one place in `workspace/document-session.ts`.
  - The pane of the place: Editor gives the editor, Source gives the source, and Side by side gives the pane that had the focus last (`SourceView.wasLastFocused`).
  - The three places: the head and the anchor of the selection, and the place that keeps the scroll. The scroll place is the caret while its line is on the screen. If it is not, the scroll place is the character at 12 px (`TOP_PROBE_PIXELS`) below the top of the visible text. A blank line has no text, so the next line with text counts. A caret off the screen gives the place that the user looks at, not the caret.
  - The map (`view-mode/caret-map.ts`, pure functions, `tests/caret-map.test.ts`): editor to source, `textBeforePositions` puts a private marker character (U+E000 to U+E002) at each place in a copy of the document and serializes the copy with the same function that builds the source text, front matter included. The text before the marker is the offset (`offsetInText`, which also handles a table that pads its cells and a space that the standard form drops). The copy is never dispatched. Source to editor, `docPointsOf` puts the markers into the Markdown body, parses it, and reads the number of the block (empty paragraphs do not count, the rule of `block-apply.ts`) and the offset in the block. `docPointToPos` makes the position in the real document. A text with a marker character of its own gives no map.
  - Hard cases: `snapToTextEdge` moves an offset to the nearest text before the marker goes in. The marks at the start of a line (a bullet, a number, a task box, a quote, a heading mark) go behind them. An offset inside an HTML tag goes behind an opening tag and before a closing tag, so the caret in `<span style="...">` lands on the colored word. A line of a table that is a delimiter row, an offset before the first pipe, and an offset behind the last pipe go to the text of the nearest cell. The lines `<details>`, `<summary>`, `</summary>`, and `</details>` go to the start of the title, the start of the title, the end of the title, and the end of the body. A fence line goes into the code, and a line inside a fence stays (a `#` line there is code). The front matter gives the start of the document, and a ProseMirror caret never maps into the front matter. A blank line gets its own paragraph for the marker, and the point is the start of the next block. A try that makes another number of blocks than the document has (`countBlocks`) is not used, because a marker that broke a table or a toggle gives wrong numbers for every block after it. A second try puts the marker at the end of its line, and the last try takes the block with the same share of the text.
  - A caret inside a fold: the selection goes in with the meta `x-editor-fold-reveal`, so the fold plugin opens the fold that hides the caret. A caret that moves out of a code block of the editor (an editor of its own inside the editor) first takes the focus out of it, or the typed text would go into the code.
  - Scroll: the page scrolls in `#main-root`, which `scrollParentOf` finds. The source scrolls in its own `.cm-scroller`. `restore` puts the place at the height that it had on the screen, kept inside the visible part of the pane (a stacked Side by side shows the editor below the source, which sticks under the toolbar). The first pass runs at once. CodeMirror has not drawn a line far from the old scroll position and has only an estimate of its height, so more passes follow at 16, 60, 150, 300, 600, and 900 ms until two passes in a row end with an error under 1 px. A key press, a wheel turn, a pointer press, or a touch ends the passes, so the passes never fight the user.
  - Selection: a selection with both ends keeps both. Source to Editor keeps the text of the selection, checked in the browser check.
  - Cost, in Chromium on this Mac, median of 3 or 4 switches (the mean of the two middle values for 4), a test document of short blocks. The map includes the flush of the source, the serialize or the parse with the markers, and the changes of the selection (`MEASURE switch of the mode`):

    | Lines | Characters of Markdown | Editor to Source | Source to Editor |
    | --- | --- | --- | --- |
    | 1,000 | 18,141 | 8.9 ms | 34.4 ms |
    | 5,000 | 91,392 | 42.0 ms | 159.7 ms |
    | 10,000 | 183,892 | 97 ms | 308 ms with the parser (292 to 342 ms), 157 ms with the fallback |
    | 20,000 | 368,892 | 245 ms | 676 ms |
    | 40,000 | 738,893 | 750 ms | 1,680 ms |

  - Limits: above 150,000 characters of Markdown (`PARSE_LIMIT_CHARS`, 1.7 ms for each 1,000 characters, so about 250 ms at the limit) Source to Editor uses the share of the text (`offsetAtRatio`, `positionAtRatio`) and does not parse. Above 400,000 positions of the document (`SERIALIZE_LIMIT_SIZE`, about 245 ms) Editor to Source does the same. The fallback is exact only for a text where the Markdown marks and the editor positions grow at the same rate. The test document of 10,000 lines landed on the same word. Not verified on other documents.
- Size: the Markdown language of CodeMirror loads at startup, because `lang-markdown` imports the HTML, CSS, and JavaScript languages. The CodeMirror chunks grew from 427.8 kB (136.9 kB gzip) to 639.0 kB (218.2 kB gzip), and the app chunk from 225.2 kB to 239.5 kB. `vite.config.ts` splits CodeMirror into three groups, so each chunk stays under 500 kB.

### Split view (unit 38C)

Unit 38C. User choices of 2026-11-26: "Add option to split view (1x2 or 2x2)" (Q-A 31.1), "Both" (each pane has its own document and its own view mode, Q-A 32.2), and "Keep all four" (the layouts, the sizes, the narrow fold, and the same document twice, Q-A 32.3). ADR 0001, Decision 16, holds a dated note on the rule that changed. Code: `packages/editor/src/split/`, `workspace/room-pool.ts`, `workspace/open-rooms.ts`, `main.ts`.

- Layouts (`split/split-logic.ts`, pure): `single`, `1x2` (side by side), `2x1` (one above the other), and `2x2`. The state is `{ layout, col, row, panes: [{ room, mode }], active }`. `col` and `row` are the share of the first track, kept between 0.2 and 0.8 (`clampFraction`), so each pane keeps at least 20 percent. `parseSplitState` falls back to Single with an empty pane for any bad value. `dropMissingRooms` turns a pane whose document is gone into an empty pane. `resizePanes` keeps the active pane and the lowest other panes when the layout gets smaller, and adds empty panes when it gets larger.
- Saved key (`split/split-prefs.ts`): `x-editor.split-layout` in `localStorage` of each device, one JSON object, never synced. In Single the mode of the one pane also goes to the old key `x-editor.view-mode`, and Single reads that key at the start, so a machine that never splits behaves as before.
- Narrow fold (`displayLayout`, `visiblePanes`): when `window.innerWidth` is under 900 px (`NARROW_WIDTH_PX`), `1x2` and `2x2` show as `2x1`. A folded `2x2` shows pane 1 and the active pane (pane 1 and pane 2 when the active pane is one of the first two). The hidden panes keep their sessions with `display: none`. The saved layout stays, and `window` `resize` re-arranges the panes. A drag in a folded grid uses a size in memory that is never saved.
- DOM (`split/split-view.ts`, `split/split.css`): `#split-root` replaces the static `#document-row` of `index.html`. Each pane (`.x-pane`) builds the same skeleton with `createPane()`: `#document-row`, `#source-root`, `#editor-column`, `#title-root`, and `#editor-root`, plus the empty-pane block.
  - WHY the same ids in every pane: the CSS of 15 files and the print rules select these ids, so a copy with other ids needs a second copy of every rule. In Single the page has one pane, so the ids stay unique. In a split layout the ids repeat on purpose. Code must find an element through its pane (`PaneView`) and never through `getElementById`. The browser scripts use pane scoped selectors in a split layout.
  - In Single, `#split-root` and `.x-pane` use `display: contents`, so the page flows, scrolls, and sticks the toolbar as before. In a split layout `#main-root.is-split` is a column of the toolbar and a CSS grid. Each pane scrolls on its own and sets `--x-pane-height` (a `ResizeObserver`) for its sticky source column. The gutters are `role="separator"` elements (the pointer drag uses `dragFraction`, the arrow keys use `stepFraction`).
  - One shared toolbar. `#toolbar-root` stays one sticky bar. Each pane builds its toolbar into its own `div.x-pane-toolbar`, and only the wrapper of the active pane shows. An empty pane has a short bar (`.x-pane-empty-bar`) with the layout button. The bar leaves the DOM while the pane holds a document. WHY: it has the class `x-toolbar`, and a hidden copy before the real toolbar was the first `.x-toolbar` of the page for every script.
- Active pane (`main.ts`: `activatePane`, `activePane`, `currentSession`): `pointerdown` in the capture phase and `focusin` on a pane make it active. The "Pick a document" button is left out of that rule, because the swap of the toolbar moved the button before its click ended. `currentSession` is the session of the active pane, so every old use (the palette, Export, Find, the status row, the title, the window title, History, the folder writers) acts on the active pane. The sidebar opens a document into the active pane (`openDocument` has a `target` pane). On a change of the active pane the app flushes the files of the pane that leaves, closes the theme picker, moves the outline and the theme display (`split/pane-gates.ts`), attaches the connection row and the theme row of Settings, sets the sidebar selection, the window title, and the address bar, and saves the state.
- Rooms: `workspace/room-pool.ts` holds one `SyncClient` for each room with a count of holders, so two panes of one document share one `Y.Doc`, one IndexedDB store, and one WebSocket. The last release destroys the client, and a new acquire of a room that is closing waits for the end. `workspace/open-rooms.ts` replaces the old `sessionRooms` set with a claim for each pane, so a room stays "open" while any pane shows it (the replication queue, the folder merge, and the Opened merge read it). `DocumentSessionOptions.acquireClient` gives the lease. A session with no lease makes and destroys its own client, as before. The sync guards are not changed: the deleted-room guard, the unsent list, and the skip rule of the folder writer.
- Body change hand-off: `cancelBodyChange` returns true when a timer waited. A session that closes with a waiting timer calls `handOffBodyChange`, and another pane of the same room restarts the stamp with `noteBodyChanged()`, so the `updatedAt` stamp never gets lost.
- Writers: the folder writer and the Opened writer know one open document. The active pane uses them as before (`openDocumentChanged`, `flushOpenDocument`). A pane that is not active, and shows another room than the active pane, waits 2 seconds (`BACKGROUND_WRITE_MS`) and then calls `writeText` for its room. A flush request of the folder bridge or the Opened bridge, the unmount of a pane, and a change of the active pane write the waiting texts at once (`flushPaneSources`).
- Undo (`collab/yjs-undo-bridge.ts`): the bridge for the code block editors is a list. `registerYjsUndoRedo({ undo, redo, contains })` returns a remover, and `runYjsUndo` picks the entry that holds the focused node. WHY: the old single slot let the last editor win. Two panes of one room each have a `y-prosemirror` undo manager on the same fragment, and both track the same transaction origin, so an undo in one pane can undo an edit of the other pane. A limit, not tested in the browser.
- Milkdown commands (`toolbar/toolbar-items.ts` `callIn`, `editor/link-image-actions.ts`, `editor/extra-keymap.ts`): `$command.run()` of Milkdown calls the editor that Milkdown made last, because the command object is a module value. With two panes the Bold button of pane 1 changed pane 2 and a destroyed editor gave `Context "commands" not found`. Every call now goes through `ctx.get(commandsCtx).call(command.key, payload)` with the context of its own pane. `tests/toolbar-pane-routing.test.ts` proves it for the 12 buttons and the heading menu. Rule: never call `command.run()` of a Milkdown command in `packages/editor/src`.
- Theme and outline: the page has one theme and one outline panel. `createGatedThemeDisplay` and `createGatedOutline` give each pane a proxy that forwards only while the pane is active and replays its state when the pane becomes active.
- Commands (`palette/command-catalog.ts`): `app:split-single`, `app:split-1x2`, `app:split-2x1`, `app:split-2x2` (the command of the layout that shows is off), `app:split-next` (`Mod-Shift-s`, `CYCLE_SPLIT_LAYOUT_SHORTCUT`), and `app:pane-next`. WHY `Mod-Shift-s`: a search of `src`, the installed Milkdown, ProseMirror, CodeMirror, and y-prosemirror found no binding, and the app menu of the desktop app sets only the Settings key. The toolbar entry `split-layout` is not in the floating toolbar (like `view-switch`).
- Memory: an empty pane holds no editor. A pane that leaves the layout flushes its files, destroys its session, releases its room, and drops its view mode, title field, backlinks panel, and Web view. A smaller layout forgets the documents of the closed panes.
- Print: `print.css` prints only `.x-pane.is-active-pane`, with no gutter and no empty block. `createPrintDocument` is one for each pane, and the menu key and the command use the one of the active pane.
- Switch queue: `runSwitch(task, skippable, lane)` has one latest-token for each lane, and the lane is the pane. A click into pane A is not skipped by a later click into pane B.
- Check: `node scripts/verify-split-browser.mjs` (38 rows, see "Checks in a real browser").

### Web view and Export HTML

Unit 37A. ADR 0001, Decision 5, holds the note on the new export form. The Markdown file stays the only source.

- Mode: **Web** is the fourth value of `VIEW_MODES`. It is a mode of its own, so Side by side stays Editor plus Source. `showsSource("web")` and `showsEditor("web")` are false. The editor stays in the page with `display: none`, so the sync goes on.
- Page (`web-view/web-view.ts`): `createWebView` adds `div#web-root` to `#document-row`. It holds a bar with the **Export HTML** button and `article.x-web-page`. The page is read only. It renders when the mode turns to Web, 300 ms after a change of the `Y.Doc` (`WEB_RENDER_DELAY_MS`, so a remote edit or a typed edit in another mode shows), and when the picture context says that a picture changed. It renders nothing in the other modes.
- Markdown to tree (`web-view/web-render.ts`): the same dialect as `markdown/pipeline.ts` (remark, GFM, highlight mark), after the front matter. Then `wrapColumns` (with `wrapToggles`), `wrapColorSpans`, and `convertImgTags` run on the tree. A small converter makes `WebNode` values, not strings. No new dependency was added, because the editor package has no rehype or HTML sanitizer.
  - Headings get ids from `headingSlug` (accents and `đ` fold to ASCII, a repeat gets `-2`).
  - A paragraph with only one picture, or one linked picture, becomes `figure.x-web-figure` with a `figcaption` from the title. Width and alignment come from the `<img>` tag.
  - A toggle is `details.x-web-toggle`. Columns are `div.x-web-columns` with a `grid-template-columns` of `minmax(0, Nfr)` values from `effectiveWidths`.
  - A color span is `span[data-text-color]` or `span[data-background-color]`. A font size span (`<span style="font-size: 14pt">`, 8 to 72 pt) is rendered as the form that unit 37B saves.
  - A document link (`x-editor://doc/<id>`) is plain text in a span. Any other raw HTML (a script, an iframe, an `on*` attribute) shows as escaped text, never as markup.
  - Math (unit 37D): the processor adds `remark-math` and then `mathDollarRules` (`markdown/math-markdown.ts`), so the Web view reads `$...$` and `$$...$$` with the same Pandoc dollar rules as the editor (money such as `costs $5 and $10` and `$HOME` stay text). An `inlineMath` node and a `math` node become `renderMathNode(tex, display)` in `web-view/web-math.ts`. A code fence with another language, even `latex`, stays code. A formula inside inline code stays text.
  - KaTeX call: `renderToString` with `trust: false`, `throwOnError: true`, `strict: "ignore"`, `output: "html"`, `maxSize: 50`, and `maxExpand: 1000`. A formula over 20,000 characters or an output over 1,000,000 characters is an error. A bad formula shows the KaTeX error text in `span.x-web-math-error` (or `div.x-web-math-error` for a block). The rest of the page still renders.
  - WHY output `html` and no MathML: the sanitizer allowlist stays small (span, svg, path, line). The cost is that KaTeX marks its letters `aria-hidden`, so a screen reader would read nothing.
  - Label (Q-A 28.3): the wrapper of each formula (`span.x-web-math` or `div.x-web-math-block`) has `role="math"` and `aria-label` with the LaTeX source, as written in the document. The Web view and the exported page both carry it. `cleanFormulaWrapperAttributes` (`web-view/web-math-allow.ts`) keeps only these two attributes, only on a wrapper with the flag `katex: true`, and only a label of 1 to 20,000 characters. The source text is escaped in the page, so a quote, `&`, or `<` in a formula stays inert. A formula that KaTeX cannot read has no role and no label, because it shows its error text.
- Safety (`web-view/web-tree.ts`): every tree passes `sanitizeNodes` before it becomes a string (`serializeNodes`) or DOM (`buildDom`, which uses `createElement` and `setAttribute`, never `innerHTML`). The rules: a tag allowlist with an attribute allowlist for each tag, no `script`, `style`, `iframe`, `object`, or `embed` with their content, a link only to http, https, mailto, a relative path, or `#anchor`, a picture only to a relative path, http, https, or a base64 picture type (no SVG), a `style` value only in three fixed forms (a picture width, a font size, a column grid), and no `on*` attribute. A formula has its own list (`web-view/web-math-allow.ts`): it applies only below a wrapper with the flag `katex: true`, and only `renderMathNode` sets that flag, never the document text. The wrapper itself may carry only `role="math"` and the `aria-label` (see the label bullet). The list allows `span`, `svg`, `path`, and `line`, with their attributes (a class, `aria-hidden="true"`, a size, a `viewBox`, a path `d`) and a `style` of fixed declarations (sizes, margins, a color, `position: relative`, and `solid` borders). `parseKatexMarkup` (`web-view/katex-markup.ts`) is a small own tokenizer for the KaTeX output, because the unit tests run in Node with no DOM. `buildDom` uses `createElementNS` for `svg`, `path`, and `line`. A click on a link opens http, https, and mailto through `window.open` with `noopener,noreferrer`. A `#anchor` scrolls inside the page.
- Pictures in the page: a relative path goes through `getPictureContext().track(documentId, src)` and `createImageDisplayUrl()`, the same rules as the editor (desktop scheme, hub address, the 35D root fallback). `buildDom` sets no `src` before the picture hook does, because WebKit would ask the page server for the raw path. A missing picture shows its alt text in a dashed box (`x-web-broken`).
- Look: `web-view/web-page.css` styles `.x-web-page` (720 px column, the theme variables, so all 15 themes work, a separation line of 1 px between columns in the muted text colour (unit 37D), columns stacked below 600 px of the page width by a container query). `web-view/web-view.css` hides the editor column in Web mode and hides `#web-root` in print, so print and Export as PDF in Web mode print the editor document.
- Export HTML (`web-view/web-export.ts`, pure, tests in `tests/web-export.test.ts`): `planExport` finds each local picture, reads its bytes, and rewrites its address. `buildExportHtml` writes one page with the CSS inside (`exportCss`: a light style and a `prefers-color-scheme: dark` style, plus `markdown/colors.css` and `web-page.css` as `?raw` text). The export does not use the theme of the document. `vite.config.ts` has `test.css.include` for `?raw` CSS, because vitest returned an empty string for it.
  - Desktop (`main/html-export.ts`, `main/html-export-electron.ts`, channel `export:html`, bridge `window.xEditorHostHtml`): the page sends the title, the page text, and the picture files (`{ name, bytes }`). The main process checks them (page at most 8 MiB, a picture at most 25 MiB, all pictures at most 100 MiB, at most 200 files, a name of 1 to 120 characters with no separator and no leading dot), shows `dialog.showSaveDialog` with `<title>.html` in the Documents folder, and appends `.html` when it is missing. The pictures go into `<name> files` next to the page. The src values hold `x-editor-export-files/<name>` while the page is built, and the main process rewrites them to `<folder>/<name>` with the final names. Each file is written to a temp file and renamed. A file that the export did not write stays: the same bytes are kept, other bytes get a free name (` 2`, ` 3`), and a symlink is never written through. The page is written last. A folder name that is a file stops the export before the page is written.
  - Math in the export (unit 37D): a page with a formula carries the KaTeX style and the 20 KaTeX fonts inside the page text. `web-view/web-math-assets.ts` imports `katex/dist/katex.min.css?raw` and the 20 `katex/dist/fonts/KaTeX_*.woff2?inline` files, and `inlineKatexFonts` (`web-view/katex-css.ts`) rewrites each `@font-face` to one `data:font/woff2;base64,` address. `treeHasMath(nodes)` decides, so a page with no formula gets none of it. `web-view.ts` loads `web-math-assets.ts` with a dynamic `import()` only at export time, and passes the style to `planExport(... mathCss)` and `buildExportHtml(extraCss)`.
    - Choice: fonts go inline as `data:` addresses (about 340 KB more, only for a page with a formula). They do not go into `<name> files/`.
    - WHY not a copy into `<name> files/`: the desktop window loads the editor from `file://` and cannot fetch font files. A copy needs new IPC fields, limits, and name rules. A browser or iPad download must be one file. So one code path serves all three.
    - WHY all 20 faces: a map from KaTeX classes to faces is fragile, and a missing face breaks glyphs.
    - WHY a lazy chunk: the startup chunk stays at 512.60 kB. The chunk `web-math-assets-*.js` is 372 kB (265 kB gzip) and loads only at export.
    - In the app, the Web view gets the KaTeX style and fonts from the Crepe CSS that the editor already loads.
  - Picture bytes: the desktop reads each key through `HostImagesBridge.readImage`. A browser and the iPad web app fetch the display address (`fetchPictureBlob`).
  - Browser and iPad: no folder. The page is one file with the pictures as `data:` addresses (a picture at most 10 MB, all at most 50 MB), and it downloads as `<slug>.html` (`downloadHtmlFile`). A remote picture keeps its URL. A missing or too large picture keeps its path and goes into a notice: `Export HTML: N pictures not included: ...`.
  - No File menu item: `tests/app-menu.test.ts` asserts the whole menu. The command is **Export HTML** in the palette and the button of the Web view.
- Remote pictures (unit 37D, Q-A 28.1): a picture with an `https://` address shows in the editor, in the Web view, and in the exported page. The Web view and the editor use the same path, so the address stays as written. The fix is one word in the content security policy of each place that shows a page:
  - The desktop window: `CONTENT_SECURITY_POLICY` in `packages/desktop/src/main/window-csp.ts` (moved out of `create-window.ts`, because that file imports `electron` and a unit test cannot load it). `img-src 'self' data: x-editor-file: x-editor-image: https:`.
  - The web app (browser and iPad): `webAppContentSecurityPolicy` in `packages/hub/src/web-app/web-app-files.ts`. `img-src 'self' data: blob: https:`.
  - Unchanged: `script-src 'self'` (no remote script, no inline script), `default-src 'self'`, `connect-src`, `style-src`, `font-src`, and the other directives. `http:` is in no list.
  - Cost (privacy): when you open a document, the app fetches its remote pictures. The host of a picture learns your IP address and that the document is open. A compromised dependency could also send data in a picture address. The user accepted this cost.
  - A browser changes an `http://` picture on an `https` page to `https://` before it checks the policy (a Chromium and WebKit rule, seen in `verify-web-view-browser.mjs`). So on the iPad an `http://` picture can show when the host answers over https, and it never goes out as http. The desktop window loads from `file://`, so there the policy blocks `http://`.
  - Drive images are not affected: `drive-file-scheme.ts` still needs the token from the main process.
- Limits: the formatting buttons and the editor commands still act on the hidden editor in Web mode. `Mod+F` opens the find panel of the hidden editor, and the outline jump does nothing.
- Dependencies (unit 37D): `packages/editor/package.json` lists `katex` (`^0.18.0`) and `remark-math` (`^6.0.0`). These are the ranges that Crepe 7.22.1 uses, so the store keeps one copy (`katex` 0.18.7, `remark-math` 6.0.0) and no new package entered it. Before this change the editor package could not import them under the strict `pnpm` layout.
- Checks: `tests/web-tree.test.ts`, `web-render.test.ts`, `web-export.test.ts`, `web-math.test.ts` (57 tests: the tokenizer, `renderMathNode`, the allowlist, the label, `buildDom`, the page, and the export style), `column-line-style.test.ts` (21 tests), `image-csp-guard.test.ts` (the policy lists `https:` but not `http:`), `host-html-bridge.test.ts`, `packages/desktop/tests/html-export.test.ts`, `packages/desktop/tests/window-csp.test.ts` (7 tests that parse the real policy of the window), `packages/hub/tests/web-app-listener.test.ts` (the policy of the web app), `scripts/verify-web-view-browser.mjs`, and `scripts/verify-web-export-desktop.mjs` (an Export HTML run and a policy check in a real background Electron app).

### Folds and the toggle block

Unit 28C. ADR 0001, Decision 17, holds the reasons.

- Folds (`folding/fold-logic.ts`, `folding/fold-plugin.ts`): a view state only, drawn with ProseMirror decorations. The Yjs document, the Markdown, Export, Copy, and the other machines never see a fold. A heading folds the blocks after it up to the next heading of the same or a higher level, in the document or in a toggle body, when that section holds a block. A list item with a block after its first one folds those blocks. A toggle block folds its body.
- Decorations: `x-foldable` on each block that can fold, `x-folded` on a folded one, `x-fold-hidden` (`display: none` on the screen, shown in print) on each hidden block, `data-x-fold-marker` on the first line of a folded heading or item ("2 blocks", "3 items"), and `x-fold-caret` on the block of the caret. The arrow is a `::before` left of the box of the block (`folding/folding.css`), so no widget sits in the text. A `mousedown` left of the box on the first line toggles the fold. A tap on the iPad sends the same `mousedown`.
- Fold key (`foldKey`): the kind (`h`, `l`, or `o`), the text of the heading, of the first block of the item, or of the toggle title (white space folded, at most 120 characters), and the place among the blocks of the same kind and text, from 0. For example `h:Plan#0`. The key survives an edit above the block, a reload, and a remote edit. Limits: a rename of the block, or a new block with the same text above it, gives another key. In this window, the position map of each edit moves the fold to the new key (`remapFolded`). A rename on another machine opens the fold. A block with the same text that another machine adds above it can take the fold.
- Default (Unit 29A, user choice "New toggle starts closed"): a heading or a list item is open unless its key is in the set, and a toggle block is closed unless its key is in the set. So the set holds the folded headings and items (`h:`, `l:`) and the open toggles (`o:`). A new, imported, pasted, or remote toggle adds no key (`isClosed`, `openTarget`).
- Store (`folding/fold-store.ts`): `localStorage` key `x-editor.folds.<document id>`, the JSON object `{"v":2,"keys":[...]}`, at most 500 keys, newest last. A key with no block stays, because the document loads after the editor starts. The key of the store goes away when the set is empty. A deleted document keeps its key on the machine (a few hundred bytes).
- Migration from Unit 28C (`parseStoredFolds`, `legacyOpenToggles`): the old store is a plain JSON list, in which a toggle was open unless a `t:` key named it closed. The plugin waits until the document has more than the one empty paragraph of the editor start (`hasContent`). Then each toggle with no `t:` key gets its `o:` key, and the store is saved once in the new format. Unit 30B: `workspace/document-session.ts` sends a transaction with the meta `x-editor-fold-loaded` (`FOLD_LOADED_META`) right after the stored document binds, and a store that still waits moves to the new format then. Before, a document that was empty at the load kept the old list, and the first toggle that the user made later counted as an old open toggle and showed open one time.
- Caret rule (`appendTransaction`): a selection in a hidden block opens the folds that hide it when the transaction changed the document, scrolled the selection into view (the search, the find panel, Go to heading, the link and tag reveal), or carries the meta `x-editor-fold-reveal`. A paste, a drop, and a replace of the whole document (the Yjs binding, a remote edit, the `replaceAll` of an import) never open a block, so a toggle that ends the new content stays closed and the caret moves out of it (Unit 29A). Any other selection, for example an arrow key, skips the hidden blocks in the direction of the move. Enter at the end of a folded list item makes a new item after it (`enterAfterFold`).
- Keys: `Mod-Alt-Enter` (`FOLD_TOGGLE_SHORTCUT`) folds or unfolds the innermost block at the cursor. No installed package and no Electron menu role binds it. Palette: **Fold or unfold the block at the cursor**, **Fold all headings**, **Unfold all**, and **Insert toggle block**, in the editor and in Side by side, not in Source mode.
- `Mod-Enter` (Unit 30B, `TOGGLE_BLOCK_SHORTCUT`, `toggleBlockAtCursor` in `folding/fold-plugin.ts`, priority 60): from the block of the caret outward, the first block that can act does. The innermost list item, when it is a task, ticks or unticks (a task with sub-items ticks, as in Notion). A list item with sub-items folds. A heading with a section folds, from the heading itself. A toggle opens or closes, and a close that hides the caret puts it at the end of the title. The command returns false in a table and in a code block, so ExitTable of Milkdown and `exitCode` (priority 50) run there. CodeMirror takes the key first in a code block and in the Markdown source (`insertBlankLine`). Palette: **Open or close the toggle, fold or unfold, or tick the task at the cursor**.
- Line numbers (`line-numbers/block-gutter.ts`): a hidden top-level block keeps its number, and its row hides. The rows after it keep their numbers.
- Cost: the plugin reads every block after each edit. One typed key costs about 1 ms at 1,000 blocks and about 36 ms at 10,000 blocks (state only, Vitest under Node on this Mac).
- The Markdown source of Source mode and Side by side shows every line. It has no folds.
- Toggle block (`toggle/toggle-spec.ts`, `toggle/toggle-schema.ts`): the node `toggle_block` (group `block`, content `toggle_title block+`, defining) with the node `toggle_title` (content `text*`, no marks, isolating). The DOM is `div.x-toggle[data-type=toggle]` and `div.x-toggle-title[data-type=toggle-title]`. A paste of HTML `<details>` with `<summary>` gives a toggle too. The open state is a fold of this machine (`o:<title>#n` for an open toggle). A new toggle starts closed (Unit 29A). Unit 32A: the node has one attribute, `color` (one of the 9 names, or null), which syncs through Yjs as an attribute of the node. The DOM then has `class="x-toggle x-toggle-colored"` and `data-background-color="NAME"`, the same attribute as a coloured span, so `markdown/colors.css` gives the box its tint. A paste reads that attribute (a copy inside x-editor) and the `background-color` of a `<details>` only for the 9 names.
- Markdown (`toggle/toggle-markdown.ts`): export writes `<details>`, a line `<summary>Title</summary>` (the title with `&`, `<`, and `>` escaped), a blank line, the body, a blank line, and `</details>`, through a remark-stringify handler of the mdast node `xToggle`. The parse turns the HTML blocks `<details><summary>…</summary>` and `</details>` in one parent, nested ones too, into one `xToggle` (`wrapToggles`, a remark transform). A `<details>` with no `</details>`, or with no `<summary>`, stays HTML. The Markdown source and its apply use the same parser, so a toggle round-trips there. Unit 32A (user choice "Details tag plus text span"): a toggle with a colour writes `<details style="background-color: NAME">` in place of `<details>`, and the parse reads only that one form (`detailsColor`, the same spaces and semicolon rule as `parseColorOpenTag` of a span, lower case, one of the 9 names). A `<details>` with any other attribute or style (`open`, a class, `#fff6a8`, `teal`, `Yellow`, two properties, single quotes) loads as a toggle with no colour, as before, and saves as a plain `<details>`. The `open` attribute never mattered: the open state is a fold of this machine.
- Heading in the title (unit 38J, Q-A 38.4 "Heading inside summary", ADR 0001, Decision 5, Amendment 2026-11-29): `toggle_title` has the attribute `level` (0 to 6, default 0, `validate: "number"`). Level 0 is a plain title with the same DOM as before. Level 1 to 6 draws `div.x-toggle-title.x-toggle-title-heading[data-heading-level=N]`, and `folding/folding.css` gives it the size of that heading (2, 1.5, 1.17, 1, 0.83, and 0.67 times the text, bold) with no extra margin. The saved form is `<summary><h2>Title</h2></summary>`. `summaryHeading` (`toggle/toggle-markdown.ts`) reads only the strict form: one tag `<h1>` to `<h6>`, no attribute, no tag inside, and the same closing tag. Any other `<summary>` HTML loads as a plain title, as before. A plain title keeps its bytes. The level is a node attribute, so it syncs through Yjs like `color` (`tests/toggle-sync.test.ts`). The title has no marks (`marks: ""`), so a heading title holds plain text only.
  - Commands (`toggle/toggle-commands.ts`): `toggleTitleLevelOf(state)` reads the level of the title that holds the selection (null outside a title), `setToggleTitleLevel(level)` sets it with `setNodeMarkup` (false outside a title, true with no transaction for the same level), and `insertToggle(state, dispatch, level)` and `newToggle(state, title, level)` make a toggle with a heading title. Backspace at the start of a heading title turns it into a heading block of the same level.
  - Keys and menus: `Mod-Alt-0` to `Mod-Alt-6` (`toggle/toggle-plugin.ts`, priority 60, `ownUndoStep`) set the level in a title. They return false in every other block, so the heading keys of Milkdown run there. The **¶** text style button (`toolbar/toolbar-items.ts`, `getHeadingValue` and `setValue`) reads and sets the level when the selection is in a title, and it goes through `ctx` as before. The slash items **Toggle heading 1**, **Toggle heading 2**, and **Toggle heading 3** (`editor/create-editor.ts`) call `insertToggleBlock(ctx, level)`.
  - Outline, Source, and Web view: `extractOutline` (`outline/outline-logic.ts`) lists a title with a level 1 to 6 as a heading. `snapInToggleLine` (`view-mode/caret-map.ts`) puts the caret of a `<details>` line inside the heading text. `web-view/web-render.ts` writes `<details><summary><hN id="...">Title</hN></summary>`, and `web-view/web-page.css` draws the heading on the line of the arrow (`display: inline`, no margin). Export HTML and print use the same CSS.
  - Checks: `tests/toggle-markdown.test.ts`, `tests/toggle-commands.test.ts`, `tests/toggle-sync.test.ts`, `tests/outline-logic.test.ts`, `tests/web-render.test.ts`, and `tests/caret-map.test.ts` have the new tests. `verify-blocks-browser.mjs` rows 9a2 and 9a3 (slash item, keys, button, export, Source, Outline, second client) and `verify-web-view-browser.mjs` (a fold with an H2 title) have the browser rows.
- Keys (`toggle/toggle-commands.ts`, priority 60): Insert toggle block, the slash item, and the typed rule (`typedToggle`) put the caret in the new title. Unit 32A (user choice "Go to existing first line", 2026-10-15): Enter in the title goes into the toggle (`toggleTitleEnter`), and replaces the rule of unit 30B, a paragraph after the whole toggle. The caret goes to the start of the first body line. The command adds a paragraph only for the text after the caret, in front of the body, unless the first body block is an empty paragraph, and then the text goes into it. With no text after the caret, the document does not change. A body of one empty paragraph is the "empty body": the caret goes into that line, and no second empty line appears. A toggle with no body block gets one paragraph. A selection in the title goes away first. A closed toggle opens through the fold plugin (`appendTransaction` opens the folds that hide a selection that a transaction scrolls into view), so the command has no meta. Unit 33A (user choice "option 1", 2026-10-16): Shift+Enter in the title does nothing (`toggleTitleShiftEnter`, the key `ToggleShiftEnter`, priority 60, in `chainCommands`). WHY: Milkdown binds Shift-Enter to `InsertHardbreak`, and the title takes plain text only (`text*`), so `replaceSelectionWith` split the title and put the hard break in a new paragraph. Then `hardbreakClearMarkPlugin` called `setNodeMarkup` at the split, where no node sits, and threw the RangeError `No node at given position`. The title also got two spaces in Chromium. The command returns true with no transaction when the selection starts in a toggle title, so the document and the undo history do not change, and it returns false everywhere else, so the other blocks keep their hard break. It has no `ownUndoStep`, because it never changes the document. Unit 30B: Enter on an empty last body line still leaves the toggle (`exitToggleBody`, in the same `chainCommands`). Backspace at the start of the title takes the toggle away: the title becomes a paragraph when it has text, and the body stays as normal blocks. The typed rule `>> ` at the start of an empty paragraph makes a toggle (`> ` makes a quote). The slash menu of Crepe gets **Toggle** in the **Advanced** group (`buildMenu`), and the **+** of the block handle opens the same menu.
- Search, backlinks, tags, and the version preview read the `Y.Doc`, so they read the title and the body of a toggle with no change.
- Nesting keys (Unit 30B, `toggle/nest-commands.ts`, priority 60, wired in `toggle/toggle-plugin.ts`). The unit is the block at the caret: the block in the document, in a toggle body, or in a list item. The caret in a toggle title moves the toggle, the caret in the first paragraph of a list item moves the item, and the caret in a quote moves the quote. A selection moves every unit between its ends (`unitRange`).
  - `Tab` (`indentBlocks`): the units go to the end of the container right above them, a toggle body or the last item of a list. A list item with an item above it sinks (`sinkListItem`). The first items of a list move in a new list of the same type, which joins a list of the same type at the end of the container. The transaction carries `x-editor-fold-reveal`, so a closed toggle opens (Notion does the same). Under a paragraph, a heading, or on the first block, nothing moves, and the key returns true, so the focus stays in the editor.
  - `Shift+Tab` (`outdentBlocks`): units of a toggle body go right after the toggle, and a body with no block left gets one empty paragraph. Items of a list in a toggle body leave the toggle in a list of the same type. Blocks of a list item go right after the item, and the list splits there, with the numbers kept (`order`). An item of a nested list lifts (`liftListItem`), and an item of a list at the top becomes a paragraph, as before.
  - Backspace at the start of an empty paragraph in a toggle body or in a list item, and on an empty item of a nested list, moves it out one level (`outdentEmptyLine`). Enter on an empty last paragraph of a toggle body moves it out after the toggle (`exitToggleBody`).
  - The keys return false in a table and in a code block (NextCell and PrevCell of Milkdown, `indentWithTab` of CodeMirror), and while the link picker is open, so Tab adds four spaces there as before (`@milkdown/plugin-indent`). The tag list takes Tab first (`handleKeyDown`). Every other Tab is consumed: the four spaces of `@milkdown/plugin-indent` in a plain paragraph are gone (user choice "Nothing" under a paragraph or a heading).
  - Each command makes one transaction, so one `Mod-Z` of the Yjs undo takes it back (`tests/nest-commands.test.ts`). The undo joins the edits of 500 ms (`captureTimeout` of `Y.UndoManager`). Unit 30C: `ownUndoStep` (`collab/undo-boundary.ts`) calls `stopCapturing` before and after each move (Tab, Shift+Tab, the Backspace and Enter exits, Enter in a toggle title, `Mod-Enter`, the palette commands of these keys), and the drop handler calls it before and after every drop. `ySyncPlugin` writes a transaction to Yjs in the update of its view, inside `dispatch`, so the second call runs after the write of the move. A move is then one undo step, apart from the typing before and after it (`tests/undo-boundary.test.ts`).
  - WHY one entry for each key with `chainCommands`: `$useKeymap` keeps one command for each key of one keymap, and a second entry with the same key replaces the first.
- Drop onto a toggle (Unit 30B, `toggle/toggle-drop.ts`, `dropIntoToggle`): a drag of this editor (the block handle of Crepe, or a selection) over the title of a closed toggle gives the toggle `x-toggle-drop-target` (a frame and a tint of the accent colour) and hides the drop line of Crepe (`x-toggle-dropping` on the parent of the editor). The drop moves the block to the end of the body with the meta `uiEvent: drop`, so the toggle stays closed. A drop anywhere else, an open body too, keeps the drop line of Crepe (`prosemirror-drop-indicator`). WHY `handleDOMEvents.drop`: the drop line plugin is an earlier plugin and takes every drop in its `handleDrop`.

### The path on the status line (unit 38J)

Unit 38J, Q-A 38.2 "Left, after the word count". Code: `packages/editor/src/word-count/` and `packages/desktop/src/main/`.

- Form: the status line reads `705 words, ... 4 min read · <path>`. The path sits after the word count, before the save indicator and the connection control. Each pane of the split view has its own status line and its own session, so the path follows the document of that pane.
- Parts: `status-path-logic.ts` (pure: `relativeStatusPath`, `resolveStatusPath`, `splitStatusPath`, `copiedMessage`), `status-path-source.ts` (reads the path for one room, tells the view when it can change, and holds the optional **Show in Finder** action), `status-path-view.ts` (the DOM: `span.x-status-path-area` with `button.x-status-path`, the head and the tail of the path, and `span.x-status-path-note`), and `word-count-bar.ts` (mounts the view when the session gets a `statusPath` source). `main.ts` builds the source in `statusPathSourceFor(room)`.
- Desktop: two trusted IPC channels, `folder:document-path` (`FolderLinkService.documentPath(id)`, the absolute `.md` path of a synced document, or null) and `opened:path` (`service.pathOf(id)`, the real path of an Opened file). Both use `handleTrusted` and the id guards of the existing channels (`isDocumentId`, `isRecordId`). The preload has the literal channel names (`tests/ipc-channel-names.test.ts`). A document that you dragged out of Opened shows its sync-folder path.
- iPad and browser: there is no sync folder, so the path is the one that the desktop name rule gives: the folder of the group (`groupFolderNameOf`, one level, `images` becomes `images 2`) and the title (`cleanFileNameOf(title, "Untitled")` plus `.md`), joined with `/`. The number after a name clash is not known there. A document of **Ungrouped** has the file name only. With no title, nothing shows, and the area is empty (no dot).
- Long paths: the head (everything before the last `/`) has `overflow: hidden` and `text-overflow: ellipsis`. The tail (`/` and the file name) never shrinks. So the middle goes, and the start of the path and the file name stay. `splitStatusPath` is the pure rule for the two parts. The full path is in `title` and in `aria-label`.
- Click and right click: a click copies the full path with `copyText` and shows `Path copied` for 2 s. A right click opens the row menu with one item, **Show in Finder** (**Show in folder** on Ubuntu), only when the host has the action. It uses `revealInFolder` for a synced document and `revealOpenedRow` for an Opened row, so the guards of the folder link and of Opened apply. The browser has no such item.
- The view reads the path at once, again 0.7 s and 2.5 s after each change of the document index, the folder status, or the Opened list, so a rename and a move show. WHY the later reads: the folder link plans a new file name after the index changes.
- Checks: `tests/status-path-logic.test.ts` (17), `tests/status-path-source.test.ts` (12), `packages/desktop/tests/folder-link-document-path.test.ts` (6), and the new test in `packages/desktop/tests/opened-service.test.ts`. Rows: `verify-groups-browser.mjs` 20h (a long group name, the ellipsis, the copy, the right click, a rename and a move), `verify-ipad-browser.mjs` (the relative path in WebKit), `verify-folder-desktop.mjs` (the absolute path, the copy, **Show in Finder**, and a rename), and `verify-opened-desktop.mjs` (the real path of an Opened file). The two desktop rows replace `clipboard.writeText` in the main process, so a run never writes to the clipboard of the user.

### Columns (unit 36A)

Unit 36A. ADR 0001, Decision 5, Amendment 2026-11-25, holds the grammar and the fidelity row. Code: `packages/editor/src/columns/`.

- Nodes (`columns-spec.ts`, `columns-schema.ts`): `columns_block` (group `block`, content `column_block+`, defining, isolating) and `column_block` (content `block+`, attribute `width`, a number or null, defining, isolating). The DOM is `div.x-columns[data-type=columns]` with `div.x-column[data-type=column][data-width]`. WHY `column_block+` and not `{2,4}`: `deleteRange` of ProseMirror can delete the whole layout when the content rule fails, so the editor repairs the count in `normalizeColumns`.
- Markers (`columns-markdown.ts`, pure, no DOM): `<!-- columns -->`, `<!-- columns NN% -->` (the width of column 1), `<!-- column -->`, `<!-- column NN% -->` (the width of the column that starts there), and `<!-- /columns -->`. A width is a whole number from 10 to 90 with no leading zero. The write form has a blank line around each marker. The compact form (no blank line) loads too. `wrapColumns` is a remark transform. It runs the toggle transform first, scans the top level and the toggle bodies, and pairs an open marker with the first close marker after it. A layout needs 2 to 4 columns. Every other marker stays HTML byte for byte. `columnsHandler` writes the layout through `containerFlow`.
- Widths (`columns-logic.ts`, pure): `effectiveWidths` gives the columns with no number an equal share of the rest. `gridTemplate` makes `minmax(0, 60fr) 16px minmax(0, 40fr)`. `dragWidths` moves one gap, keeps each column at 10 percent or more, rounds with the largest remainder so the numbers add up to 100, and gives all `null` when the result is an equal split (equal widths write no number). Any other result writes a number for every column.
- Gap drag (`columns-plugin.ts`): a widget `div.x-column-gap` sits between two columns as a grid track of 16 px. A pointer drag shows the new widths at once and writes them in ONE transaction on release (one undo step, `stopUndoCapturing` before and after). Escape cancels. WHY the preview lives in the plugin state and not on the DOM: ProseMirror reads a changed class or style of a node, redraws the node, and replaces the gap element under the pointer. The preview is a node decoration that the plugin state holds.
- Narrow rule (`isNarrow(editorWidth, windowWidth)`): the columns stack when the editor is under 600 px wide. A window of 834 px or more (the iPad) stacks them only when the editor is under 500 px. WHY: the iPad Pro 11 in portrait with the open sidebar has an editor of 561 px, and the user wants the columns on the iPad. The class `x-columns-narrow` goes on the `ProseMirror` element. A `ResizeObserver` and the window `resize` event set it.
- Print and Export as PDF: `columns.css` forces `display: grid` in print, also with `x-columns-narrow`, and hides the gap and the drop line. `print.css` has no change.
- Separation line (unit 37C, `columns.css`): `#editor-root .ProseMirror .x-column-gap::before` draws a line of 1 px in the middle of the gap (`border-left: 1px solid var(--x-chrome-muted-color, #666666)`, `top: 0`, `bottom: 0`, `left: 50%`, `pointer-events: none`). WHY a border and not a background: a print keeps a border with no option for backgrounds. WHY `pointer-events: none` and the order: the grip of the gap is a later child that is positioned, so it draws over the line and takes the pointer. Unit 37D (Q-A 26.4, "Make it darker"): the line takes the muted text colour of the theme, `--x-chrome-muted-color`. WHY not the border colour: the border colour of a theme is a pale grey (`rgb(208, 208, 208)` in the default light theme), and the user could not see the line. The muted text colour of each of the 14 themes has a contrast of 4.5 to 1 or more on the page, and a higher contrast than the border colour (`tests/column-line-style.test.ts`). The line gets 40 percent of the muted colour and 60 percent of the text colour (`color-mix`) on hover and while a drag runs (`x-column-gap-active`). A theme whose muted colour equals its text colour (Nord) has no stronger step. The narrow rule hides the whole gap, so a stacked layout has no line. In a print the line is `#888888` (a mid grey). The file has no change.
- Side drop (`columns-plugin.ts`, `columns-commands.ts`): a drag of this editor over the left or right strip of a block shows `div.x-columns-drop-line`, a vertical line of 3 px on the edge of the block. The strip is the outer 24 px of the block, or a quarter of its width for a narrow block (`sideOfBlock`, pure). A drop on a block of the document or of a toggle body makes a layout of two. A drop on a block in a column adds a column before or after it, up to 4. `dropTargetAt` finds the target, and `sideDropTransaction` builds the change. It refuses a dragged block that holds a layout, a drop on the dragged block itself, and a fifth column (the drop is then a normal move and the line stays hidden). The drop handler runs before the handler of Crepe, and the class `x-columns-dropping` hides the horizontal drop line while the vertical line shows. A copy drag (Alt on a Mac, Ctrl elsewhere) copies the block.
- Block handle in a column: Crepe finds the block at the horizontal center of the editor, which is the gap between two columns. `createColumnsPlugin` records the last pointer position in a capture listener for `pointermove` and gives `view.posAtCoords` the real pointer x while the pointer is over a layout. WHY `pointermove` and a capture listener: the block plugin of Milkdown listens to `pointermove` and runs its first call at once, before the handlers of a later plugin. Milkdown also resolves the FIRST block of a parent to the parent, so the handle of the first block of a column holds the column node. `dragTheFirstBlock` turns that selection into the first block of the column when a drag starts. The handle is 66 px wide and floats 16 px left of a block, so in a row it covers the right end of the column before.
- Repairs (`normalizeInto`, `appendTransaction`, local changes only, never the changes that come from Yjs, so two machines do not repair twice): a row inside a column becomes plain blocks, a column with no block goes away, a row with one column becomes plain blocks (the user rule "one column left, normal blocks"), and the blocks of a fifth column join the fourth. `removeEmptiedColumns` takes a column away after a normal drag moves its only block out (ProseMirror leaves an empty paragraph there). A column that was empty before the drag stays. `removeEmptyColumn` is Backspace in the one empty paragraph of a column.
- Make columns: the slash menu items **2 columns**, **3 columns**, and **4 columns** (Advanced group), and the palette commands **Insert 2 columns**, **Insert 3 columns**, and **Insert 4 columns** (not in Source mode). `insertColumns` puts the layout in place of an empty paragraph, or after the block of the caret, in the document or in a toggle body. It does nothing in a column, a list, or a quote, and the palette shows a notice.
- Source mode: the markers show as text lines. `view-mode/block-apply.ts` needs no change, because a layout is one top-level block. `caret-map.ts` has `snapInColumnsLine`: a caret on a marker line moves to the first line of the next column, and a caret on the close marker goes to the end of the text above.
- Yjs: `tests/columns-sync.test.ts` builds two documents with the real schema. A new column, a removed column, a width, and the layout that turns back into blocks reach the other document with the same shape.
- Tests: 79 new editor tests. `columns-markdown.test.ts` 20 (valid layouts, the invalid markers, widths, toggles inside, a layout in a toggle, the compact form, the canonical form in both directions), `columns-commands.test.ts` 35 (insert, the repair rules, the side drop cases, `removeEmptyColumn`, `removeEmptiedColumns`), `columns-logic.test.ts` 18 (the width math, the equal split, the narrow rule, the side strip), `columns-sync.test.ts` 5, and 1 row in `caret-map.test.ts`.
- Break proof: with the repair rule for a row of one column turned off, 6 unit tests and 2 rows of `verify-columns-browser.mjs` failed (29 passed, 2 failed). After the restore, a search of `src`, `dist`, `tests`, and `scripts` found no break marker.
- Limits: no check covers the **+** of the block handle on the first block of a column (the handle holds the column node there, so the new empty paragraph can land next to the column). No check covers the copy drag. A stale block handle can throw `Cannot read properties of null (reading 'nodeSize')` in Milkdown when a mouse press lands on it after a document change. Old builds show the markers as lines of plain text.

### Page setup and indent guides

- Page setup (`page-setup/page-setup-logic.ts`, `page-setup/page-setup.ts`, `settings/page-setup-section.ts`): one value for each machine in `localStorage` (`x-editor.page-setup`), a JSON object with only the fields that differ from their default. Ranges: page width 560 to 1,400 px in steps of 20 (or full width), side margins 0 to 96 px, font size 12 to 24 px, line spacing 1.00 to 2.40, paragraph spacing 0 to 24 px, letter spacing -0.05 to 0.20 em, and the Marker gap 0.20 to 1.00 em in steps of 0.05 (unit 31A).
- A field at its default sets nothing on the page. A set field puts a CSS value on `<html>` (`--x-page-width`, `--x-side-margin`, `--x-font-size`, `--x-line-height`, `--x-paragraph-spacing`, `--x-letter-spacing`, `--x-page-marker-gap`) and, for five fields, a class (`x-page-width`, `x-page-side-margin`, `x-page-paragraph-spacing`, `x-page-letter-spacing`, `x-page-marker-gap`) that `page-setup/page-setup.css` reads. The font size and the line spacing set the theme values themselves, so the headings, the title, the line numbers, and the Markdown source (its size) follow. The source keeps its own line height of 1.6.
- A proof at the defaults: the same document in Chromium, with the build of `edd286b` and with this build, gives 0 differences in the computed style and the box of 128 elements (148 with the line numbers on), and the same screenshot bytes.
- Side margins use `min(value, 8vw)`, so a narrow window keeps room for the text. The browser check finds no sideways scroll with the widest values in a window 700 px wide and on the iPad in portrait.
- Paragraph spacing changes the paragraphs of the page and of a toggle body. A paragraph in a list, a quote, or a table keeps the 4 px of Crepe, so the list markers stay on their lines. The line numbers read the value.
- The Marker gap (unit 31A): the class rule of `page-setup.css` copies `--x-page-marker-gap` into `--x-marker-gap` on `#editor-root .milkdown`, where `style.css` sets 0.3em. The markers, the toggle arrow, the guides of the nested lists, the page rulers, and the fold arrows of nested items read `--x-marker-gap`, so they all follow. In **Grid inside indents** and **Page rulers**, one guide step holds the marker column and the gap, so the gap is `min(value, step - 0.75em)`, and the column keeps room for a number such as "1.". The minimum is 0.20em, because a page ruler of 1 px stands in the middle of the gap and at 0.10em it came 0.25 px from the first letter of a list item.
- A proof at the default: in the browser check, + then - on the Marker gap gives the same computed style of every element and pseudo element of the editor (375), and the comparison with the build of `0efdb9a` finds 0 differences outside the code blocks (see the code font below).
- The fold arrow of an item of a nested list, or of a list in a toggle body (Unit 30B, `folding/folding.css`), has its centre 1.3em left of the item (since unit 31A, 1em plus the marker gap) (1.5 steps in the grid mode), between the guide of its parent and the guide of the level above. Before, it met the guide of its parent, and on the iPad the arrows always show. A press on the arrow reads its place from its style (`handleArrowPress`).
- The **−** and **+** buttons (unit 30A, `settings/slider-step-logic.ts`, `settings/slider-step.ts`): one pair beside each slider of Page setup and beside the guide opacity. A press moves one step on the grid of the step from the minimum (`stepSlider`), so a theme value off the grid goes to the next step. A button is off at the end of the range and while its slider is off. A button that turns off gives the focus to its slider, so the focus stays in the dialog. No repeat while a button is held.
- List markers (unit 30A, `style.css`, `folding/folding.css`): the marker box of each list item takes the font, the line height, and the 4 px padding of the first paragraph of the item, so it has the same first line. The dot sits on the middle of the x-height (`vertical-align: middle`, with negative margins so the SVG does not make the line taller), the number on the baseline of the text, and the checkbox (1em) on the middle of the line box. Each marker ends at the right edge of its column (`--x-marker-width`, 1.2em), and the text starts `--x-marker-gap` (0.3em) after it. The arrow of a toggle block uses the same column and gap, and the arrows of a toggle and of a list item have the height of the first line (`1lh`). Before unit 30A, the fixed box of Crepe (24 x 32 px) put the dot 3 px low at 16 px and 17 px high at 24 px with 2.40, and the text started 19 px after the dot.
- Indent guides (`indent-guides/indent-guides-logic.ts`, `indent-guides/indent-guides.ts`, `indent-guides/indent-guides.css`): one value for each machine in `localStorage` (`x-editor.indent-guides`), defaults on, a step of 4 spaces, and nested lists on. `<html>` gets `x-indent-guides` and `x-indent-guides-lists`. In the editor, a `::before` of each nested list draws a 1 px line at the centre of the marker of the parent item (0.3em plus half the marker left of the list: a dot, a checkbox, or about 0.4em for a number), and a `::after` of an open toggle draws one along its body, below the centre of its arrow. In CodeMirror (the Markdown source and each code block), `indentGuidesExtension` marks the character at each step of the indentation of each line in view (`guideColumns`, a tab is 4 columns).
- The stored text of the guides (unit 30A): a JSON object with `on`, `step`, and `lists` always, and each new field only when it differs from its default: `mode` (`"markers"`, `"grid"`, or `"rulers"`), `color` (`"#rrggbb"`, none for the text colour of the theme), `opacity` (0 to 100 in steps of 2, default 24), `max` (1 to 10, none for all), `width` (1, 2, or 3 px), and `style` (`"solid"`, `"dashed"`, or `"dotted"`). For example `{"on":true,"step":4,"lists":true,"mode":"grid","max":3}`. A stored text of unit 28C reads as before, with the new fields at their defaults. A field with a value that the options do not offer takes its default.
- The options on the page: `--x-indent-guide-base`, `--x-indent-guide-opacity`, `--x-indent-guide-width`, and `--x-indent-guide-style` on `<html>`, and the classes `x-guides-grid`, `x-guides-rulers`, `x-guides-dashed`, and `x-guides-dotted`, only for a value that differs from its default. Each `var()` of `indent-guides.css` has the default as its fallback. The two grid modes measure one space of the text font with a hidden `span.x-guide-probe` and a `ResizeObserver`, and set `--x-guide-unit` (the step in px). A `<style id="x-indent-guides-sheet">` (`guideStyleSheet`, screen only) holds the page rulers (a `conic-gradient` tile for each line, so a dashed ruler works on every line, and since Unit 30B each ruler sits in the middle of the marker gap before its step, 0.15em left of it, so no ruler touches the first letter of a line) and the "Max number of lines" rule of the editor. In CodeMirror, the rulers are a background of each `.cm-line` in steps of `1ch`, half a `ch` left of each step (Unit 30B), and `max` cuts the marks of each line.
- A proof at the defaults: the same document (headings, three list kinds, nested items, an open toggle, a quote, and a code block) in Chromium, with the build of `6cc0111` (the marker fix, before the options) and with the build of the options, gives 0 differences in the computed style of 1,110 elements and pseudo elements, and 0 with a stored text of unit 28C (1,122).
- Colours: the guides are 24% of the text colour on the page colour, 1.37:1 to 1.99:1 on the page in the 14 themes. The fold arrows are 80% of the text colour, 3.37:1 to 12.63:1. The browser check measures both.
- Color theme, Text font, and Code font (unit 30C, `page-setup/theme-choice-logic.ts`, `page-setup/theme-choice.ts`, `page-setup/theme-choice-rows.ts`): one value for each machine in `localStorage` (`x-editor.theme-choice`), a JSON object with only the picked fields, for example `{"colors":"nord","textFont":"palatino","codeFont":"menlo"}`. A missing field is "Document theme". A name that this build does not ship, broken JSON, and blocked storage give "Document theme".
- Each theme of `style.css` has two rules: `[data-x-theme="X"]` with `--x-font-family`, `--x-font-family-code`, `--x-font-size`, and `--x-line-height`, and `[data-x-theme="X"], html[data-x-colors="X"]` with the 12 colours and `color-scheme`. `html[data-x-colors]` (specificity 0,1,1) outranks the `[data-x-theme]` rule of the document (0,1,0), so a Color theme of the machine wins and the fonts of the document stay. `tests/theme-css-properties.test.ts` checks the two rules of each theme, and that no colour is in a font rule and no font in a colour rule.
- The Text font sets `--x-font-family` on `<html>` and the Code font sets `--x-font-family-code`, the same way as the font size. The lists hold 14 text fonts and 6 code fonts. Each stack is the stack of a theme (`tests/theme-choice-logic.test.ts` reads `style.css`), so each keeps the fallbacks for macOS, Ubuntu, and the iPad. A sample line under each list shows the pick, because the native select menu of macOS and of the iPad ignores the font of an option. Chromium on Ubuntu shows each option in its own font.
- The base theme of CodeMirror sets `font-family: monospace` on `.cm-scroller`, so before unit 31A the lines and the line numbers of a code block showed the monospace font of the browser, and only inline code showed the code font of the theme. Unit 30C gave them a picked Code font through the class `x-theme-code-font`. Unit 31A (user choice "Use the theme code font"): `code-block/code-block.css` gives `#editor-root .milkdown-code-block .cm-scroller` the value `var(--x-font-family-code)` at all times, so a code block shows the code font of the theme, or the Code font of Page setup, which sets the same property on `<html>`. The class stays on `<html>` for the checks, and no rule reads it. The Markdown source has its own CodeMirror theme with the same font (`view-mode/source-view.ts`), so it did not change.
- The new baseline (unit 31A): the same document in all 14 themes, with the build of `0efdb9a` and with the build of unit 31A, gives 12,236 element and pseudo element samples (874 for each theme). 672 of them differ (48 for each theme), each one in a CodeMirror editor of a code block: the `font-family` changes from `monospace` to the code stack of the theme. In Chromium the caret of the code block has a new height and top in 6 samples (18 px to 19 px, 6 px to 5 px), because the line box of the new font differs. WebKit with the `iPad Pro 11` profile gives the same 672 font changes and nothing else. Outside the code blocks: 0 differences.
- The line numbers after a style change (unit 32C, `code-block/code-mirror-remeasure.ts`): CodeMirror measures its lines at a draw, a key, a scroll, and a resize, and not after a change of the theme, a font, the font size, or the line height. A code block and the Markdown source kept the old heights of the numbers (up to 8.41 px a line in a code block, and 184 px in all for 17 lines of the source at 24 px). The code block grows with its lines, so it needed only a measure. The source has a fixed height, so CodeMirror did not measure the line height again, also after a resize. `watchCodeMirrorMeasure` watches `style`, `class`, `data-x-theme`, and `data-x-colors` of `<html>`, and one frame after the last change it calls `remeasure` on each `.cm-editor`. `remeasure` reconfigures a compartment with one of two empty `EditorView.theme` extensions (`remeasureExtension`, in `code-mirror-config.ts` and `source-view.ts`). CodeMirror measures the content again after a change of its theme, the same step as for a font that finishes loading. A view with no extension gets `requestMeasure()`. The row of unit 31A fired a `resize` event to get the numbers right. That is gone, and the new row changes the theme (list and attribute), the Code font (Page setup and property), the font size, and the line spacing, with the editor focused and not focused, in the code block and in the source: 0 px in each of 39 changes. With the build of `9957f09` the same row fails (up to 67.19 px in a code block and 184 px in the source).
- The divider (unit 32C, user choice, 2026-10-15): Crepe gives the `hr` a line of 1 px, 6 px of padding above and below (a box of 13 px), and no margin, and 16 px of margin below an `hr` in a quote. `style.css` gives it 12 px of padding (a box of 25 px) and, in a quote, 32 px of margin below. The space is in px, as in Crepe, so it is the same in every theme and at every font size and line spacing. The line (1 px, the colour, the width) is the same, and the band of a selected divider stays 13 px (`::before` with `top` and `bottom` of 6 px). The proof: the same document with dividers (in a list, a quote, a toggle, and after a code block), in 14 themes at the default and in 3 themes at 12 px with line spacing 1.00, 24 px with 2.40, 12 px with 2.40, and 24 px with 1.00, in Chromium with the build of `9957f09` and with the build of unit 32C: 0 differences in the computed style of every element outside the dividers (26 cases), and 0 differences in the width, the left edge, and the height of every element outside the dividers, and each element below a divider moves by the 12 px of each divider above it, and by 28 px for a divider in a quote. The browser check measures the space in all 14 themes, at the ends of the sliders, in print, in Side by side, and in WebKit with the `iPad Pro 11` profile.
- The browser check measures the code font in all 15 themes: each line number sits on its line (top and height within 0.5 px), each indent mark of a code block sits on its column within 0.5 px, and the page rulers of a code block stand every 4 characters (`1ch` of the new font) with at least 1 px to each first letter.
- The toolbar has no theme list, no theme button, and no note "Page setup: <name>" (unit 38A, user choice "Remove all three" of 2026-11-26, which replaces the choice "Keep the note" of 2026-10-08). The items `theme` and `theme-picker` stay in `buildToolbarItems()` with `barless: true`, so the palette keeps "Document theme: <name>" and "Choose theme". While the machine sets the colours, the palette leaves out the "Document theme: <name>" commands. The theme picker shows a hint and keeps the colours of each card. Settings, Theme, still changes the theme of the document and says that the machine sets the colours.
- Print: the `!important` colours of `print/print.css` win over a Color theme, so the print stays dark on white. The Text font and the Code font print.
- A proof at the defaults: the same document (headings, marks, three list kinds, a toggle, a quote, a code block, and a table) with the build of `2ca48ed` and with the build of unit 30C, in all 14 themes through the theme list of the toolbar, gives 0 differences in the computed style of 12,194 element and pseudo element samples (871 for each theme) in Chromium, and 0 in WebKit with the `iPad Pro 11` profile. The custom properties are compared as a sorted set, because Chromium lists them in the order of their rules.
- A proof at the defaults (unit 32A): the same document (headings, marks, a colour span of each kind, two list kinds with tasks, a quote, a divider, a code block, a table, and three toggles, one nested and one with the attribute `open`, all open) with the build of `f1ad40d` and with the build of unit 32A, in all 14 themes, gives 3,850 element and pseudo element samples (275 for each theme). In Chromium 3 of them differ, and in WebKit with the `iPad Pro 11` profile 2 differ. Each one is the `opacity` of `div.prosemirror-virtual-cursor`, which an animation changes with the time. The other samples have no difference, with every custom property compared. A first form of the box rule put 9 custom properties on `:root`, and every sample then differed by those 9. The final rule has the colour in each selector, so no property is new.

### Colored text

Unit 30D. ADR 0001, Decision 5 (amendment of 2026-10-08), holds the reasons.

- The names (`markdown/color-logic.ts`): gray, brown, orange, yellow, green, blue, purple, pink, and red. Two marks, `textColor` and `backgroundColor`, each with one attribute `color`. The Yjs document stores them like the other marks.
- The parse: remark reads `<span ...>`, the text, and `</span>` as sibling nodes. `wrapColorSpans` (a `$remark` plugin of `markdown/color-marks.ts`) turns a pair into one `xTextColor` or `xBackgroundColor` node when the open tag is `<span style="color: NAME">` or `<span style="background-color: NAME">` (spaces around the parts and one `;` at the end allowed, lower case only), the end tag is exactly `</span>` in the same parent, and the span holds text that is not only spaces. A nested span of another kind counts for the depth. Code blocks and inline code hold text, so a span there stays text.
- The save: the handler `colorSpanHandler` (added to `remarkStringifyOptionsCtx` in `editor/create-editor.ts`) writes `<span style="color: NAME">` with one space after the colon. The marks have a lower `priority` (text 20, background 30) than bold and italic (50), so a span opens outside them, and text with both marks gets two nested spans, the text colour outside. The serializer of Milkdown moves spaces at the ends of a mark out of it.
- The order of the marks around a span (unit 31A, `markdown/color-nesting.ts`): the serializer of Milkdown opens the marks of one text in the order of their priority and does not look ahead, so 1.2.0 wrote `<span style="color: red">**x**</span> **bold**`. The `toMarkdown` runner of the doc node (`colorNestingDocSchema`, in place of the doc of the preset) first counts, for each text with a colour, how many of the next texts keep each mark (`planColorNesting`). The runner of a colour mark (`openColorMark`) opens each mark that goes on further than the colour before the span, the furthest first, with the runner of that mark. A mark that ends with the colour stays inside, as before.
  - A true overlap (the colour is open, and a mark starts inside it and goes on past it): the span closes, the mark opens, and the span opens again inside it. The colour span splits, and the format stays in one piece.
  - Inside a word (a letter or a digit right before the text), the order of 1.2.0 stays, because CommonMark does not open `**` between a letter and `<`, and remark would write the letter as `&#x61;`.
  - Inline code holds one value, so it never goes outside a span. Two format marks that overlap each other split as before.
  - The runner reads the stack of the serializer (`elements`, a plain field at run time) to know which marks are open, and ties each Markdown node to its mark by the node that the runner of the mark opens on a new state.
  - `tests/color-markdown.test.ts` builds each case as a document, saves it, reads it back, saves again, and compares the document and the bytes: colour inside bold, bold inside colour, both starting or ending on one word, the overlaps, a colour across a link, colour, background, and bold, and italic, strikethrough, a highlight, inline code, and a link.
- Byte for byte: a file with no colour span gives the same Markdown as before. `tests/color-markdown.test.ts` compares the save with and without the transform for empty and space-only spans, unknown names, other properties, two properties, upper case, single quotes, other attributes, a missing or other end tag, other HTML, code, and inline code.
- The editor draws `<span data-text-color="NAME" class="x-text-color">` and `<span data-background-color="NAME" class="x-background-color">`. A paste reads these attributes (a copy inside x-editor), and the `color` and `background-color` style of any element only for the 9 names (`colorFromCssValue`).
- The shades (`markdown/colors.css`): `--x-color-text-NAME` is `light-dark(light, dark)`, so the `color-scheme` of the colour rule of the theme, or of the Color theme of Page setup, picks the set. `--x-color-bg-NAME` is one colour with the alpha `--x-color-tint` of the colour rule (0.18 for a light theme, 0.3 for a dark one, 0.06 for Solarized light, and 0.1 for Solarized dark, whose body text has lower contrast). `print/print.css` sets a light `color-scheme` and a tint of 0.18, and the tints ask for `print-color-adjust: exact`. A browser with no `light-dark()` gets the light shades.
- Contrast (`tests/color-css.test.ts`, and the browser check in the page): the lowest text shade on its page is 4.59:1 (yellow on Warm reading), and the lowest default text on a tint is 4.63:1 (red on Solarized light, 4.65:1 measured in the page for pink).
- Unit 32A, a background colour with nothing selected (user choice "No selection means whole block", `markdown/color-commands.ts`): `backgroundScope` gives `toggle` when the selection is inside a toggle title, `block` when nothing is selected in a text block that holds some text and is not a code block, and `text` for a selection, an empty block, a block with only spaces, and a code block. `setColorCommand("background", …)` then sets the `color` of the toggle (`setNodeMarkup`), or takes away every background mark of the block and wraps all its inline content with one mark (`removeMark`, then `addMark`), or keeps the rule of 1.2.1. A block that has the colour already makes no transaction, so no undo step. A text colour never uses the scope. The mark is the same `backgroundColor` mark, so the Markdown is the span of unit 30D around all the text, bold, links, and inline code stay inside it (the nesting rule of unit 31A applies), a text colour of part of the text stays inside it, and a text colour of all the text stays outside. A reload of a file with a span around all the text gives a mark, not a new node. The Yjs document holds marks and one node attribute, so a second client needs no new code. `tests/color-commands.test.ts` and `tests/color-markdown.test.ts` hold the cases (the round trip of a paragraph, a heading, a list item, a task item, a quote, a toggle, nested toggles, a partial span, bold, link, and inline code in one block, an empty block).
- Unit 32A, the box of a toggle (`folding/folding.css`, `markdown/colors.css`): `.x-toggle[data-background-color]` has the tint of `[data-background-color]`, a 6 px radius, 0.5em right padding, 4 px bottom padding, and the same print rule as a span. The arrow sits in the marker column, inside the box. A closed toggle hides its body, so the box is the title. A box inside a coloured toggle, and a coloured span inside it, use the tint over the page as a solid colour (`color-mix(in srgb, rgb(…) calc(var(--x-color-tint) * 100%), var(--x-bg-color))`), so two tints do not stack. Without that rule the default text had 3.09:1 (yellow in yellow on Nord). The colour is in each rule, not in a custom property of `:root`, so a page with no block colour keeps its computed style.
- Contrast of the boxes (unit 32A, `tests/color-css.test.ts`, and the browser check): the default text on a box has the same ratio as on a tint, lowest 4.63:1 (red on Solarized light), alone or inside another box.
- The hint of the menu (unit 32A, `toolbar/color-menu.ts`): the Background column ends with `Colors the whole toggle`, `Colors the whole block`, `Colors the selected text`, or `Colors the text typed next` (`backgroundScopeHint`), read when the menu opens. It sits at the end of the column, so the rows of the two columns stay level.
- The menu (`toolbar/color-menu.ts`, `toolbar/color-menu.css`): a `role="menu"` with two groups of `menuitemradio` buttons. Up and Down move in a column, Left and Right go to the same row of the other column, Home and End, Enter picks, and Escape or Tab closes. A pick runs `setColorCommand` in one transaction and gives the focus back to the editor, so the selection stays. A press outside closes the menu. The toolbar button has `aria-haspopup="menu"` and `aria-expanded`.
- `Mod-Shift-h` (`APPLY_LAST_COLOR_SHORTCUT`, a ProseMirror keymap) applies the last pick of the menu or of the palette rows. With no pick yet, the key does nothing and still takes the key, because Safari opens its home page on Shift+Cmd+H.
- Unit 31A: the last pick is a value of this machine in `localStorage` (`x-editor.last-color`), for example `{"kind":"background","name":"yellow"}`, so it lasts after a reload and a restart. It does not sync and is not in the document. The key reads the stored value at each press, so two windows of one machine share it. A kind other than `text` or `background`, a name outside the 9, or broken JSON gives no colour (`parseStoredPickedColor`). With blocked storage, the pick stays for the page. **Default** is not a pick, and **Reset all** of Page setup does not clear the value, because it is not a setting of the page look. `pnpm verify-desktop` has a row for the value after a restart of the app.
- The palette: the family rows **Text color: NAME** and **Background color: NAME** (with **Default**), and **Apply the last color again**.
- The toolbar gap is 1 px, down from 2 px, so the new button fits in the row at 1200 px.

### Text sizes (unit 37B)

Unit 37B. ADR 0001, Decision 5 (amendment of 2026-11-25), holds the form and the reasons. Code: `packages/editor/src/markdown/size-*.ts`, `toolbar/size-menu.*`.

- The rules (`markdown/size-logic.ts`, pure): a size is a whole number of points from 8 to 72 (`SIZE_MIN`, `SIZE_MAX`). The list is 8, 9, 10, 11, 12, 14, 18, 24, 30, 36, 48, 60, and 72 (`SIZE_LIST`). `parseSizeOpenTag` reads `<span style="font-size: NNpt">` with spaces around the parts and one `;` at the end, in lower case only, and no leading zero. Other sizes (7, 73, `12px`, `14.5pt`, `14PT`, `1.5em`) and a span with two properties stay HTML byte for byte. `stepSize(current, direction)` moves one place in the list and stops at the ends. A size that is not in the list (13) goes to the next entry (14 up, 12 down). No size counts as 12 (`SIZE_REFERENCE`). `parseTypedSize` reads the box: digits with an optional `pt`, from 8 to 72. `sizeFromCssValue` is the paste rule: whole points from 8 to 72, and px is ignored.
- The mark (`markdown/size-commands.ts`, `markdown/size-marks.ts`): the mark `fontSize` with the attribute `size` and `priority` 10, so a size span opens outside the colour spans (text 20, background 30) and outside bold and italic. The DOM is `span.x-font-size[data-font-size]` with an inline `style="font-size: Npt"`, so the editor, a print, and a PDF need no other rule. `setSizeCommand(size | null)` sets or removes the mark on each range, or a stored mark with an empty selection. `sizeAtSelection` gives the size, with `null` for default or mixed sizes. `stepSizeCommand(direction)` steps from the size at the start of the selection.
- The Markdown (`markdown/color-logic.ts`, `markdown/color-nesting.ts`): `wrapColorSpans` also reads the size span as an `xFontSize` node, and `colorSpanHandler` writes it. A size span that holds a size node stays HTML. `COLOR_NAMES_SET` holds the mark `fontSize`, so the nesting plan of unit 31A orders the three span kinds with bold, italic, and the others, and an overlap splits the size span and not the format. The canonical form is one span for each property, the size outermost: `<span style="font-size: 14pt"><span style="color: red"><span style="background-color: yellow">x</span></span></span>`. A span with two properties is not read, so a file from another tool keeps it as HTML.
- The size box (`toolbar/toolbar-items.ts`, `toolbar/toolbar.ts`, `toolbar/size-menu.ts`, `toolbar/size-menu.css`): the toolbar item `size` sits before the colour button. It shows `span.x-toolbar-value` with the size (empty for default and for mixed sizes) and a caret that hides while a size shows. The item has `aria-haspopup="menu"`, and its label reads `Text size, 14`. The menu `div.x-size-menu` has a number field (`data-testid="size-menu-input"`, Enter applies, a wrong entry sets `aria-invalid` and keeps the menu open) and the rows Default and 8 to 72 as `menuitemradio` buttons. Arrow keys, Home, End, Escape, and Tab work as in the colour menu. On a touch screen (`pointer: coarse`) the focus goes to the checked row, so no soft keyboard opens. The toolbar has `.x-toolbar-button` at `min-width: 1.625rem` (it was 1.75rem), so the row stays on one line at 1200 px.
- The toolbar refresh (`workspace/document-session.ts`): the Milkdown `selectionUpdated` listener runs inside the `apply` of its plugin, while `view.state` is still the old state. The refresh now runs in a microtask. Before, the box showed the size of the selection before. The same lag held for each toolbar button that reads the view, for example the active state of bold.
- Keys (`editor/shortcuts.ts`): `SIZE_LARGER_SHORTCUT` is `Mod-Shift-.` and `SIZE_SMALLER_SHORTCUT` is `Mod-Shift-,`. A search of the editor and desktop source and of the installed Milkdown, ProseMirror, y-prosemirror, and CodeMirror packages found no binding. The Electron menu uses `Cmd+Plus` and `Cmd+-` only. ProseMirror reads the key with Shift by its key code when `Mod` is down. `scripts/verify-text-math-browser.mjs` presses the real keys in Chromium.
- The palette: the family `size:set` (rows **Text size: Default** and **Text size: 8 pt** to **Text size: 72 pt**), `size:larger`, `size:smaller`, and `toolbar:size`. They are off in Source mode.
- Tests: `tests/size-markdown.test.ts` (33: valid and invalid forms, all 65 sizes from 8 to 72, the nesting with colour, bold, and a link, 21 fixtures that stay HTML byte for byte, the step math), `tests/size-commands.test.ts` (16: the commands, the paste rule, the DOM, a second Yjs document), and the size mark in `tests/color-test-schema.ts`.

### The toolbar (unit 38A)

Unit 38A. User choices of 2026-11-26: "Remove all three" (the note, the theme list, and the theme button), "Shows the current level" (the heading button), and "Both, like x-pdf" (a Toolbar section in Settings and a floating toolbar). Code: `packages/editor/src/toolbar/`, `settings/toolbar-section.ts`.

- One registry. `toolbar/toolbar-items.ts` (`buildToolbarItems()`) still feeds the palette, the shortcut list, and `tests/palette-coverage.test.ts`. The bar, the floating bar, and Settings read the entries of `toolbar/toolbar-layout.ts` (`BAR_ENTRIES`, 24 ids since unit 38C, each with a group). The entries are the items without `barless`, plus `export`, `import`, `split-layout`, and `view-switch`. `tests/toolbar-layout.test.ts` fails when the two lists drift apart.
- The separators are not items any more. `barSlots(order, hidden)` puts one separator between two visible buttons of different groups, and none next to the view switch. A group that the user empties leaves no extra line.
- Saved keys (`toolbar/toolbar-prefs.ts`, `localStorage` of each device, read once, written on change, never synced): `x-editor.toolbar-order` (a JSON list of ids), `x-editor.toolbar-hidden` (a JSON list of ids), and `x-editor.toolbar-floating` (a JSON object, see below). `parseToolbarOrder` drops unknown and repeated ids and puts a missing id after its nearest earlier neighbour of the default order. A blocked storage keeps the state in memory.
- The bar (`toolbar/toolbar.ts`): `applyLayout()` puts the visible buttons in the saved order, adds the separators, and gives each hidden button the `hidden` attribute (the CSS rule `.x-toolbar [hidden]` uses `display: none !important`). **Export** and **Import** are direct children of `.x-toolbar` and the wrapper `.x-file-transfer-controls` keeps the file input and the status line after **Import**. The view switch stays one element: `adopt({ fileControls, viewSwitch, splitLayout })` places it. Since unit 38C `data-bar-end` keeps `margin-left: auto` on the first element of the visible run of `switch` entries at the end of the bar (`trailingSwitchStart` in `toolbar/toolbar-layout.ts`), so the layout button and the view switch stay together at the right end. The roving Tab focus covers the visible item buttons. **Export** and **Import** keep their own Tab stops, as before.
- A shortcut works when its button is hidden, because the keymaps of the editor and the window listeners do not read the bar. `scripts/verify-toolbar-browser.mjs` hides **Bold** and presses `Mod+B`.
- The heading button (`toolbar/heading-label.ts`, `toolbar/choice-menu.ts`, `toolbar/choice-menu.css`): the item `heading` stays a dropdown item with the options Paragraph and Heading 1 to 6, so the palette keeps "Paragraph style: Heading 2". On the bar it is a `button.x-toolbar-button` with `data-toolbar-id="heading"`, the text ¶ or H1 to H6, `aria-haspopup="menu"`, and the label `Text style, <current>`. `createChoiceMenu` is the generic menu of the page (one for each document session): `role="menu"`, rows with `role="menuitemradio"` and `aria-checked`, the focus on the checked row, arrow keys, Home, End, Escape, and Tab (the last two close the menu and give the focus back to the button), and a click outside closes it.
- The floating toolbar (`toolbar/floating-toolbar.ts`, `toolbar/floating-prefs.ts`, `toolbar/floating-toolbar.css`): `aside.x-floating-toolbar` with `role="toolbar"` in `document.body`, one for each document session. It is off by default, so `hidden` is set and it holds no button. The preferences are `{ enabled, buttons, order, x, y, vertical, folded }`. The default buttons are bold, italic, highlight, color, size, link, and heading. The view switch is never in it. `x` and `y` are fractions of the free room of the window (`floatingPlace` and `floatingFraction`, the formulas of x-pdf with a margin of 8 px), so a smaller window keeps the bar inside. The grip moves it with pointer events and `setPointerCapture`, so a finger works, and saves the place when the drag ends. The arrow keys move a focused grip by 0.02 (0.1 with Shift). **Rotate** makes it vertical and **Fold** makes it a round dot (the dot moves too, and a click right after a drag does nothing). The bar stops `pointerdown`, `pointermove`, `pointerup`, `pointercancel`, and `wheel` on itself, and nothing else.
- Settings (`settings/toolbar-section.ts`, `settings/toolbar-drag.ts`, `settings/toolbar-drag-logic.ts`, `settings/toolbar-section.css`): the section `toolbar` has one row for each entry with a grip (`aria-label` `Move <name>`), a switch (`Show <name>`), the switch **Show the floating toolbar**, the list of the floating bar (`Show floating <name>`), and **Reset** (it removes the three keys). A mouse drag starts after 6 px. A finger drag starts after a hold of 500 ms and stops when the finger moves 8 px first. `data-drop="before"` or `"after"` marks the row under the pointer, the pane scrolls near its edge, and Alt with the Up or Down arrow on a grip moves a row. The palette command **Settings: Toolbar** opens the section.
- The theme list, the theme button, and the note are gone from the bar (see "Page setup and indent guides"). `machineColorsNote` only turns the palette rows "Document theme: <name>" off.
- The Master theme (unit 38A, `themes.ts`, `style.css`): the 15th theme, dark, from the colours of the oc2 theme "master (custom)": background `#272626`, text `#ffffff`, accent `#8ef0c3`, surface `#1e1e1e`, border `#3c3c3c`. The danger colour is `#f27a7a` and not `#e84f4f`, because the oc2 red falls under 4.5:1 on the hover colour. The 13 properties of `THEME_COLOR_CSS_PROPERTIES` have no place for the inline code, the quote, or the list marker colours of the oc2 theme, and links use the accent. `page-setup/theme-choice-logic.ts` has a new Text font **Lucida Grande**, because a test ties each theme to one font stack. `scripts/verify-toolbar-browser.mjs` measures the contrast (text 15.09, accent 11.07, muted 10.44, danger 5.63).
- Tests: `tests/toolbar-layout.test.ts` (20), `tests/toolbar-prefs.test.ts` (13, with the heading label), `tests/floating-prefs.test.ts` (16), `tests/toolbar-drag-logic.test.ts` (7, with the names of the entries), and the theme tests. `scripts/lib/toolbar-controls.mjs` holds the helpers of the browser scripts: `setDocumentTheme` (the palette row), `listDocumentThemes`, `setHeading`, `runPaletteCommand`, and `HEADING_BUTTON`.

### Math (unit 37C)

Unit 37C. ADR 0001, Decision 5 (amendment of 2026-11-25), holds the forms and the reasons. Code: `packages/editor/src/markdown/math-*.ts`, `markdown/math.css`, `editor/create-editor.ts`.

- Crepe: the feature `Crepe.Feature.Latex` is on (it was off). It adds `remark-math`, the node `math_inline` (KaTeX draws it, and a click opens a small edit box), the code block of the language `LaTeX` with a KaTeX preview, the input rules for `$x$` and `$$ `, and the edit box. The Toolbar and the TopBar of Crepe stay off. `remark-math`, `mdast-util-math`, `micromark-extension-math`, and `katex` are dependencies of Crepe and no package of the editor names them (pnpm does not let the editor import them). The code attaches to the extensions that `remark-math` put into the processor, and `tests/math-markdown.test.ts` loads the real `remark-math` through the path of `@milkdown/crepe`. No new dependency.
- Assets: the KaTeX CSS comes in through the common CSS of Crepe (`@milkdown/crepe/theme/common/style.css`, imported in `main.ts`), and the Vite chunk `vendor-katex` was in the build before. Each font file of `dist/assets` (`KaTeX_*.woff2`, `.woff`, `.ttf`) is in the shell cache list of the service worker, because `listShellFiles` lists every file of the build folder except dot files and `.map` files. The CSP of the hub and of the desktop window already allows `font-src 'self' data:` and `style-src 'self' 'unsafe-inline'`. So the unit changed no cache list and no CSP.
- What Crepe did alone (found with a Node probe): `costs $5 and $10` read as the math `5 and `, each `$` of a plain text saved as `\$` (`costs \$5`), `price $5 or $x$ here` saved as the broken `price $5 or $x\$ here`, typing `costs $5 and $` made a math at the closing `$`, and every fenced block of the language `latex` in any case saved as `$$`.
- The dollar rules (`markdown/math-logic.ts`, pure, the rules of Pandoc): a single `$` opens a math only when no space or line end follows. The closing `$` needs no space or line end before it, and no digit after it. A run of two or more `$` keeps the rules of `remark-math`. `inlineMathAllowed(consumed, next)` is the check in the reader. `mathDollarPositions` and `splitAtMathDollars` find the `$` of a text that need `\$` in the file. When a text holds one pair, or `$$` at the start of a line, every `$` of that text gets a backslash, because `\$` still closes a math that a bare `$` opened. `inlineMathMarkdown` writes `$value$` with the value trimmed, a longer sign for a value with `$` in it, and `$$value$$` before a digit. `typedDollarStaysText(before)` is the typing rule: it keeps the `$` as text when the text between starts or ends with a space.
- The wiring (`markdown/math-markdown.ts`): `mathDollarRules` is a remark attacher (`remarkMathDollarRulesPlugin`). It wraps the construct `mathText` of the extension for the character `$` so a refused pair returns `nok`, and it takes the blanket entry `$` of the unsafe list of `mdast-util-math` away. `addMathStringifyHandlers` wraps the `text` handler (`mathTextHandler`, a backslash only at the positions above) and sets the `inlineMath` handler. `mathTypingPlugin` is a ProseMirror plugin with `handleTextInput`, and it runs before the input rules of Milkdown. `mathBlockFenceSchema` extends `codeBlockSchema` so that only the exact language `LaTeX` writes `$$`, and a fence of the language `latex` stays a fence.
- Commands (`markdown/math-commands.ts`): `insertInlineMathCommand` turns the selected text into a `math_inline` node, or puts `x` at the caret, and selects the node, so the edit box of Crepe opens. It does nothing in a code block. `insertMathBlockCommand` sets the block at the caret to a code block of the language `LaTeX`. The palette rows are **Insert inline math** and **Insert a math block** (off in Source mode).
- The slash item: the item **Math** of Crepe uses `addBlockTypeCommand`, which adds the block after the line and leaves the caret in the next paragraph. `editor/create-editor.ts` turns it off (`advancedGroup: { math: null }`) and adds an item **Math** that clears the line and runs `insertMathBlockCommand`, so the typing goes into the block. The icon is `MATH_MENU_ICON`.
- The look (`markdown/math.css`): Crepe colours a math in the line with `--crepe-color-primary`, which `style.css` maps to the accent colour. The file sets `color: inherit` for it and `var(--x-text-color)` for the preview of a block, so the math follows the text colour of each of the 15 themes. A print uses the dark colour of `print/print.css` with no change.
- Tests: `tests/math-markdown.test.ts` (27: the pure rules, the real `remark-math` with and without the rules, dollar texts byte for byte, the math forms, escaped pairs, backslash runs, `$$` at the line start, `$$x$$5`, two seeded random properties of 3,000 rounds each, and the two commands on a small schema).
- Break proof: with `inlineMathAllowed` always true, 5 of the 27 unit tests and 8 rows of `verify-text-math-browser.mjs` failed (27 passed, 8 failed). After the restore, a search of `src`, `dist`, `tests`, and `scripts` found no break marker.
- Limits: a pair of `$` in two different text nodes (a `$`, an italic word, a `$`) is not seen as a pair, so the file has no backslash and the next read can make a math. A user fence of the exact language `LaTeX` becomes `$$`. No check covers a paste of text with `$` from another app.

### Repair escaped math (unit 38E)

Unit 38E, Q-A 34.2. ADR 0001, Decision 5 (amendment of 2026-11-26), holds the reasons. Code: `packages/editor/src/markdown/math-repair*.ts`, `markdown/math-repair-dialog.css`, `folder-link/folder-converter.ts`, `main.ts` (`withRoomDoc`, `runMathRepair`).

- The cause (Observation, proved by `tests/math-repair.test.ts`): a build before unit 37C had no math. It saved `$X$` as the text `\$X\$`. The reader of Markdown (remark) removes the backslash of `\$`, `\_`, and `\=` when it parses, and keeps the backslash of `\ldots` and `\mathrm`, because `\l` and `\m` are no escapes. So the Yjs document holds the plain text `$X$`, `r_{i}`, and `=`. The 37C writer puts the backslash back on save, because the text would read as a math pair. The repair works in the document and does no string work on the file.
- The rule (`markdown/math-repair.ts`, pure, `repairEscapedMath(doc)`): it walks the document and finds each pair with `findMathPairs` of `markdown/math-logic.ts`. That function is the pair scan of `mathDollarPositions`, so the money rule and the Pandoc rule of unit 37C apply with no copy. A pair makes a `math_inline` node with the trimmed LaTeX and the marks of its text. A line of a paragraph (the part between two `hardbreak` nodes) that is one unmarked text with one `$$ ... $$` pair makes a code block of the language `LaTeX`, and the paragraph splits around it. A parent that cannot hold the block (the first paragraph of a list item, a callout, a table cell), a heading, and a marked text get inline math instead. A code block, a text with the mark `inlineCode`, a text with a link, an atom, an empty pair, a pair with a line end, and a run of three or more `$` stay as they are. Unchanged blocks keep the same node objects. A repaired document has no run left.
- The write (`folder-link/folder-converter.ts`): `countMath(doc)` reads the document of a `Y.Doc` and counts. `repairMath(doc)` does nothing for a count of 0, and else applies the repaired document with `updateYFragment` in one `doc.transact` with the origin `MATH_REPAIR_ORIGIN`. It is a diff on the existing fragment, so the blocks that did not change keep their Yjs items and a concurrent edit stays. The code never replaces a whole fragment. The hidden Crepe editor of the converter gives the schema, so the command works with no open document.
- The flow (`markdown/math-repair-flow.ts`, pure): `scanEscapedMath(steps, options)` counts one document at a time. A count of null (the hub gave no answer) and a thrown error skip the document. `repairEscapedMathDocuments(steps, scan, options)` reads each document again and does not trust the count of the scan.
- The dialog (`markdown/math-repair-dialog.ts` and `.css`): the states are `scanning`, `found`, `none`, `repairing`, and `done`, in the attribute `data-state`. It has the role `dialog`, and the focus starts on **Cancel**. Escape, a click on the backdrop, and **Cancel** close it, except in `repairing`. The texts are pure functions, tested in `tests/math-repair-flow.test.ts`.
- The wiring (`main.ts`): the palette command `app:repair-math` (**Repair escaped math**) runs `runMathRepair`. `withRoomDoc` runs inside `switchQueue`. An open document uses its live `Y.Doc`. A closed document opens in a short sync client, as `mergeFolderEdit` does, and the replication job of that room stops first. The `refused` answer of the hub (a deleted room) skips the document, so a deleted room stays deleted. The Trash is not in the index, so the scan never lists it. A local-only room (the Opened section) is not listed. A repair needs a hub answer, because the hub saves the old text as a version first (`saveVersionOnHub`, as `restoreVersion` does). With no hub answer, or with no saved version, the document stays as it is, and the dialog says how many documents it skipped. After a repair of a closed document, `replication.enqueue(room)` reads it again, so the offline copy, the search text, and the sync folder file (`folderWriter.writeText`) follow.
- Tests: `tests/math-repair.test.ts` (28: the cause, the inline runs, the block runs, the fallbacks, what stays as it is, the round trip through the real `remark-math` writer, and the Yjs diff with a concurrent edit) and `tests/math-repair-flow.test.ts` (18). `tests/math-markdown.test.ts` stays at 27 and covers the `findMathPairs` refactor. `tests/palette-coverage.test.ts` covers the new command. `scripts/verify-text-math-browser.mjs` has 10 new rows (a second hub, 2 documents with runs, 1 deleted, 1 with money only): the count dialog, Escape changes nothing, the repair, an open document, a closed document in the Editor view, the Markdown of that document, the Web view, a second client, the second run, and no console error. The script now has 45 rows.
- Break proof: with the block rule off (`blockAllowed` always false), 6 of the 28 unit tests of `tests/math-repair.test.ts` failed, and 5 of the 45 rows of `verify-text-math-browser.mjs` failed (40 passed, 5 failed). After the restore and a new build, a search of `packages` (with `dist`), `scripts`, `docs`, and the two top files found no break marker.
- Limits: a pair that spans two text nodes (a `$`, an italic word, a `$`) is not repaired, as in unit 37C. A user who wrote `\$x\$` on purpose gets a formula, because the file holds the same text as the old build wrote. A money amount before a code span with a dollar sign (`costs $5 and $10 `$x$``) pairs with that dollar by the Pandoc rule, and the 37C writer then saves a stray backslash. This is a limit of unit 37C and not of the repair. A desktop row of the sync folder file after a repair is not part of the unit.

### Open a Markdown file, Export as PDF, and Spelling

Unit 28D. ADR 0001, Decision 18, holds the reasons.

- File association (`packages/desktop/package.json`, `build.fileAssociations`): `.md` and `.markdown`, role `Editor`, rank `Alternate`, MIME type `text/markdown`. macOS gets `CFBundleDocumentTypes` in `Info.plist` with `LSHandlerRank = Alternate`, so x-editor shows in **Open With** and does not take over the default app. On Ubuntu, `pnpm install-fleet` writes the desktop entry with `MimeType=text/markdown;` and `Exec="<AppImage>" %F`, and runs `update-desktop-database` on the folder of the entry when the command exists (no `sudo`). Unit 29A: the new entry and the MIME cache made x-editor the default app for Markdown files on `my-linux`, so the install now keeps the default app of the user (see [Install the app on all three machines](#install-the-app-on-all-three-machines)).
- Single-instance lock (`main/index.ts`): `app.requestSingleInstanceLock()` before `ready`. A second start quits at once, and the first app gets its command line in `second-instance`, shows its window, and opens the files. Chromium keys the lock on the user data folder, so a start with another `--user-data-dir` runs next to the real app: `pnpm verify-desktop` and the launch check of `pnpm install-fleet` both ran next to the running real app on this Mac.
- Paths (`main/opened-file.ts`, `main/open-file-electron.ts`): the `open-file` event of macOS (registered before `ready`), the command line of the first start, and the command line of `second-instance`. `filePathsFromArgv` skips `argv[0]`, every flag, and every argument with no extension (the app folder `.` of `electron .`), and turns a `file://` address into its path. `resolveOpenedFile` reads only a path that the system gave: an absolute path, a `.md` or `.markdown` name, a file (not a folder), at most 2 MB, and valid UTF-8 (`TextDecoder` with `fatal: true`). It never throws, and it answers the file with its real path, or a message. `readOpenedFile` is the same call with no real path.
- IPC: `open-file:ready` (the page asks, only from the top frame of the main window on the app page, `main/trusted-ipc.ts`) and `open-file:opened` (the main process sends each result). Since unit 35B the main process registers the file in the Opened service first (see [The Opened section](#the-opened-section-unit-35b)). The queue (`OpenedFileQueue`) keeps the results until the page asks, and again after a reload. The page gets `{ok: true, id, kind, name, created}` or `{ok: false, name, message}`. The path never reaches the page.
- The page (`main.ts`, `openHostFile`): an entry of the kind `opened` opens its row in the section **Opened**. An entry of the kind `linked` opens its document, or ends the link when the document is not in the list any more. Before unit 35B the file became a new synced document. The `localStorage` key `x-editor.opened-files` and `file-transfer/opened-files.ts` are gone.
- Export as PDF (`print/print-document.ts`, `print/print.css`, `main/print-electron.ts`, `main/pdf-export.ts`): the palette command `app:export-pdf` and the File menu item `export-pdf` (no key, because `Mod+P` opens the palette). The page applies the text that waits in the Markdown source, sets the print title, and asks the main process on `print:export-pdf` with the title. The main process cleans the title into a file name, shows `dialog.showSaveDialog` with `<title>.pdf` in the Documents folder, and writes `webContents.printToPDF` with the paper of the system region (`paperSizeForLocale`: Letter for US, CA, MX, and a few more, else A4), margins of 2 cm, the backgrounds, and a document outline. A browser and the iPad web app call `window.print()`.
- Export HTML (Unit 37A, `web-view/web-export.ts`, `main/html-export.ts`, `main/html-export-electron.ts`): the palette command `app:export-html` and the button of the Web view. It has no File menu item. The main process asks on `export:html`, shows `dialog.showSaveDialog` with `<title>.html`, and writes the page and `<name> files/` with the pictures. A browser downloads one page with `data:` pictures. See "Web view and Export HTML".
- Print stylesheet (`print/print.css`): only `.x-print-title` and `#editor-root .ProseMirror` show. The sidebar, the toolbar and its status row, the dialogs, the palette, the source, the title field, the Linked from panel, the line numbers, the floating controls of Crepe, the hint of an empty line, and the caret hide. The page flows (no scroll box). The folds and the closed toggles print open, because `x-fold-hidden` hides a block on the screen only. Page setup keeps the font size, the line spacing, the paragraph spacing, and the letter spacing. The page width and the side margins go. Every theme prints `#111111` on white, links `#0b4fa8` and underlined, and code dark with no token colour.
- Measured on this Mac with `pnpm verify-desktop`: a document of 1,000 paragraphs gives 31 Letter pages, 106,552 bytes, in 259 ms to 364 ms from the command to the file. On `my-linux`: 31 pages, 44,005 bytes, 273 ms.
- Spelling (`main/spelling-electron.ts`, `main/spelling-settings.ts`, `main/context-menu.ts`): the spellchecker of Chromium is on by default in Electron. `spelling-settings.json` in the user data folder holds `enabled` (default `true`) and `language` (Linux only, default the language of Electron). macOS uses the spellchecker of the system. On Linux, Electron downloads a Hunspell dictionary (`.bdic`) from a Google address the first time, and keeps it in the user data folder. Electron cannot read the `.aff` and `.dic` files of the system, so the download stays allowed. IPC: `spelling:get-state`, `spelling:set-enabled`, `spelling:set-language`, and `menu:context-command` (the page runs **Paste as plain text** and **Open link** on a link to a document).
- Right-click menu (`buildContextMenuTemplate`): up to 5 suggestions and **Add to dictionary** on a misspelled word, **Open link** and **Copy link address** on a web or mail link (**Open link** only on a link to a document), then **Cut**, **Copy**, **Paste**, **Paste as plain text**, and **Select all** in an editable text, or **Copy** on a selection. In the desktop app, inline code gets `spellcheck="false"` (`inlineCodeAttr`, only with the spelling bridge, so the iPad web app keeps the spellcheck of iPadOS), and CodeMirror (code blocks and the Markdown source) sets `spellcheck="false"` itself, so Chromium gives no misspelled word there. `X_EDITOR_TEST_CONTEXT_MENU=1` (`pnpm verify-desktop`) keeps the menu off the screen and puts the last template in `globalThis.__xEditorLastContextMenu`.
- The iPad web app keeps the spellcheck of iPadOS. The Spelling section and its commands show only with the desktop bridge.
- `replaceMisspelling` acts on the selection of the page at the time of the click. The row "a click on the first suggestion" of `verify-desktop` failed in 1 of 3 runs of unit 30B, and the cause is not proved. Unit 30C: 3 runs with the old row passed, each with the selection "wrongg" before the click. The row now waits until the selection is the word for 300 ms, as with a menu on the screen, and logs the wait and the selection after the click.
- Run 4 of 7 of `verify-desktop` in unit 30C stopped with `FATAL: locator.click: Target page, context or browser has been closed` in `reopenRoom` at the end of the open file rows, after those rows passed. The cause is not proved. A probe of unit 30D ran the three second starts of these rows 60 times, then 36 more times with the first-start app and the minimize before them, and the page stayed open each time. `verify-desktop` now prints the line `App life before the FATAL:` with each exit of the main process (code, signal, and the last lines of its output) and each close or crash of the page, so the next failure tells an app that quit from a window that closed.
- Unit 34B changed `verify-desktop`, in the test code only. The first full run gave 59 passed and 1 failed, in the row "Delete while the hub is away", because the row menu closed 3 ms after it opened (see the row menu, above, for the cause and the fix in `row-menu.ts`). After the fix the full run gave 162 passed and 0 failed:
  - `selectWordInEditor` no longer throws after 5 seconds. It returns `{ok, word, found, selected}`, and the calling row fails with the expected word and the actual selection, so one stuck selection no longer ends the whole run with a FATAL.
  - The row buttons are gone, so the rows for delete, rename, pin, move, and template open the row menu with the helpers `openRow` and `rowMenuClick`.
  - The rows of the group delete expect the new dialog text, and the documents of the group in the Trash path.
  - One new row, `runSidebarRowMenuCheck` (162 rows): a right click on a sidebar row shows the menu of the page, and the main process builds no native menu (`__xEditorLastContextMenu` stays null).
- Unit 34A changed four parts of `verify-desktop`, in the test code only:
  - The row "Retry now" runs in rounds, at most 3. A round opens Settings, stops the hub, counts 6 failed attempts, restarts the hub, and reads the label and the button. A label other than `Connecting`, or a hidden button, means that an automatic attempt came first, and the round runs again. The row passes only when a click on **Retry now** in a round with the label `Connecting` reaches `Synced`.
  - `selectWordInEditor` waits until the selection of the page is the word for 300 ms, for at most 5 seconds, and throws a clear error after that. Before, it waited a fixed 150 ms, and `Mod+Shift+H` could see a caret and color the whole block after a cold restart.
  - The row "Spelling first suggestion" prints the paragraph, the selection, and the focus into its evidence when the word is still there after 3 seconds. It makes no retry.
  - The app life log also holds the `close` event of the app, `render-process-gone`, and `closed` of each window of the main process, and the line `Page address at the FATAL:` shows `page.url()` after a `Target page, context or browser has been closed`. The log prints after a FATAL only.

### The sync folder (units 34C-1 and 34C-2)

The desktop app writes every document as a `.md` file into a folder (unit 34C-1). Changes in Finder or in another app come back into the documents (unit 34C-2). docs/manual.md, "Sync folder (desktop app)", has the rules for the user.

- The page side (`packages/editor/src/folder-link/`):
  - `folder-writer.ts` sends the layout (id, title, group, `createdAt` of each document, and the groups) 300 ms after a change of the index, and only when it changed. It sends the text of the open document 2 s after the last change (`onContentChange`), before a switch to another document, and at quit.
  - A closed document gets its text in the read callback of the offline copy queue (`replicate` in `main.ts`). `readExportMarkdownOfDoc` (`file-transfer/file-transfer-controls.ts`) builds the ProseMirror node with `yXmlFragmentToProseMirrorRootNode` and the schema of the open editor, and runs the serializer of **Export Markdown**. A document that the queue reads while no editor is open goes into the queue again after the next open.
  - `host-folder-bridge.ts` reads `window.xEditorHostFolder`. With no bridge (a browser or the iPad web app), the page has no Folder section and no **Show in Finder** item.
  - `settings/folder-section.ts` builds Settings, **Folder**.
- The main process (`packages/desktop/src/main/folder-link/`):
  - `folder-plan.ts` (pure) turns the layout into paths: the name rule, the ` 2` rule, the order by `createdAt` then id, and one level of folders. Names compare with no case and in NFC, because the disk of macOS does the same.
  - `folder-link-service.ts` owns the folder. It runs one job at a time. It writes a temp file in the same folder and renames it, or links it to a new name so that a user file at that name is never replaced. It moves a file with a link and an unlink, and renames a group folder. It sends a deleted document to the system trash, and an empty group folder after its files.
  - The skip rule: before each write, move, or trash, the service compares the file with its record (inode, size, mtime, then a SHA-256 hash of the text). A file with another hash is `changed`, and a file that is gone is `missing`. The service never touches a skipped file. A skip ends when the file matches the record again, or after **Change...**.
  - `folder-link-store.ts` keeps the hidden list in `<userData>/folder-link.json` (version 1: the root, the first-link flag, one record for each document, and one for each group). It writes the list with a temp file and a rename. A broken file gives an empty list. A record with an unsafe path is dropped.
  - `folder-link-electron.ts` makes the default folder `app.getPath("documents")/x-editor` at the first link only. A run with `--user-data-dir` and no `X_EDITOR_TEST_FOLDER_DIR` links no folder, so `verify-desktop` and the launch checks never write into `~/Documents`. At quit, `before-quit` asks the page for a last write and waits at most 3 s.
  - `folder-link-messages.ts` checks each message of the page: at most 20,000 documents, 2,000 groups, a title of 2,000 characters, and a text of 16 MiB.
- IPC (all through `handleTrusted`): `folder:get-status`, `folder:set-layout`, `folder:write`, `folder:trash`, `folder:choose`, `folder:reveal`, and `folder:flush-done` from the page, and `folder:status-changed` and `folder:flush-request` to the page.
- The text of a closed document equals **Export Markdown** of the same document after a reopen. A table made in the live editor can differ in one place: its empty column alignment exports as `| ---- |`, but Yjs drops the empty value, so a reopen and the folder give `| :--- |`.
- The Finder direction (unit 34C-2):
  - The watch (`folder-watch.ts`): `fs.watch` with `recursive: true` on the root, a debounce of 300 ms, and a full scan at the start and every 30 s. No new package is needed, because the Node of Electron 44 watches a whole tree on macOS and Linux. A new root after **Change...** gets a new watch.
  - The scan (`folder-scan.ts`, pure): it compares the records with a listing of the disk (the top `.md` files, the top folders that are not hidden, and the `.md` files one level in). It gives findings:
    - A file at the path of its record is that document, also with a new inode, because an app that saves with a temp file gives a new inode at the same name.
    - A file with equal inode, size, and mtime is the own write of the app, so the scan ignores it. Other files get a hash check, and a new hash is an edit.
    - A record that lost its path follows an unclaimed file with the same inode. That is a rename or a move. `renamedTitle` gives the new title only when the name part changed, so a move keeps the title and the ` 2` name of the app never becomes a title.
    - A record with no file is missing. A file with no record is an add. Group folders follow the same rules, with the inode in the group record.
    - A missing file or folder becomes a delete only at a scan at least 1 s after the first scan that missed it (`DELETE_CONFIRM_MS`). An app that saves through a delete and a new file does not delete the document.
  - The base text: the service keeps the last text that it wrote or took for each document in `<userData>/folder-link-base/<id>.md`. It is not in `folder-link.json`, because that list is written again on every save. The base never syncs and never enters the repo. A record of 34C-1 has no base, and the merge then uses the common lines of the two texts as the base.
  - The changes (`folder-link-service.ts`): `takeChanges` scans and gives at most 50 changes, each with a token: `group-new`, `group-rename`, `group-delete`, `rename`, `edit`, `delete`, and `add`. Group changes come alone and first, so a new file in a new folder finds its group. `changeDone` settles a change with `done`, `later`, or `failed`. A change that waits 120 s goes back to the scan. While a change runs, the service does not write, move, or trash the files that it holds.
  - Left alone: a new or edited `.md` file over 2 MB or not UTF-8 text stays as it is. A `failed` change also stays. **Settings**, then **Folder**, lists each such file with its reason.
  - The page (`folder-link/folder-changes.ts`) runs the changes in a loop. It uses the normal paths of the app: `createGroup`, `renameGroup`, `renameDocument`, `setDocumentGroup`, `deleteDocument` (the Undo toast and the queued hub delete), and the group delete of unit 34B. It sends the layout before `done`, so the service sees the new name or group.
  - An add: `folder-converter.ts` keeps one hidden Milkdown editor on a detached element of the page, made with `createEditor`, so it has the same schema as the open editor. It parses the file with `parseImportedMarkdown` and the parser of that editor, and builds the Yjs state with `updateYFragment`. `seedRoomState` sends the state to the hub before the index gets the document. If the hub does not sync within 10 s, the room stays in the list of unsent rooms (Unit 34H), and the editor sends it when the hub comes back.
  - An edit: `mergeFileIntoDocument` (`folder-merge.ts`) runs `mergeThreeWay` of Source mode with the base, the file, and the text of the document. A same-part conflict keeps both texts, the document text first. The page opens a short sync client on the room, waits for the hub, and applies only the changed blocks with `blockEditsUnlessSame` and `applyBlockEdits`, then `updateYFragment`. It never replaces the whole fragment, so edits of other machines stay. An open document gets the change through the hub. With no hub sync in 5 s, an open document gets `later`.
  - IPC: `folder:take-changes` and `folder:change-done` from the page, and `folder:changes-ready` to the page.
- The join rule (unit 34G, Q-A 20.2): a new folder whose name equals a group joins that group. Before 34G, two running apps that saw the same new folder made two groups with one name. The ` 2` rule then renamed a folder on one Mac, and the loop moved files.
  - The name key (`groupNameKey` in `packages/editor/src/documents/document-groups.ts`): `cleanGroupName`, then Unicode NFC, then lower case. It is the compare of `pathKey` in `folder-plan.ts`.
  - The folder group id (`folderGroupId`): `folder-` and 16 hex digits, two FNV-1a 32-bit hashes of the name key. It fits the group id shape of the index (1 to 128 letters, digits, `-`, and `_`). Two Macs that make the same folder group write the same Yjs key, so the index holds one group.
  - `group-new` on the page calls `createFolderGroup` of the index (`createFolderGroupEntry`). It returns a group with the same name key (the folder group first, else the first group in sidebar order). Else it makes a group with the folder group id. If a renamed group holds that id, it makes a group with a random id. `packages/editor/src/main.ts` wires `createFolderGroup` into `createFolderChangeRunner`. A runner with no `createFolderGroup` uses `createGroup`.
  - The merge rule (`planGroupMerges`, `mergeGroupEntry`, `watchGroupMerges` in `document-index.ts`): when a name key holds a folder group and other groups, each other group merges into the folder group. Its documents move, its color tag goes over when the folder group has none, and its entry goes. The index client runs the merge in one transaction, in a microtask after each change of `groups`, and once at the start. Every Mac computes the same merge.
  - User-made duplicates: two groups with one name key and no folder group stay apart and keep the ` 2` folder name of 34C-2. A group made in the app with the name of a folder group, or renamed to it, joins the folder group.
  - The adoption (`adoptGroupFolders` in `folder-plan.ts`, pure, and `adoptFolders` in `folder-link-service.ts`): a group of the layout with no group record takes a top folder on disk with its folder name, when no record holds that folder and no running change holds it. The service writes the record with the inode, renames nothing, and logs "the folder X joins the group Y". A stale record (its group left the layout, for example after a merge) gives its folder to the new group, and the service drops it with no trash. The service adopts before it lists `group-new` and before each plan, so a joined folder never gets ` 2`.
  - The guards of 34C-1 and 34C-2 stay: the skip rule, the base text, `DELETE_CONFIRM_MS`, the safe paths, one change at a time, and no guard for many deletes (Q-A 13.2).
  - Known limit: two Macs that get the same new `.md` file at the same time make two documents, for example `Fig One.md` and `Fig One 2.md`.

### Images and file links (unit 35A)

The desktop app takes a dropped image into the folder `images` of the sync folder. The hub keeps a copy. A dropped file of another type becomes a link. The user choices are in Q-A 14.4 to 14.6 and 16.4 to 16.5.

- The folder `images` is the image folder of the app, and the sync folder rules of units 34C-1 and 34C-2 leave it alone:
  - `folder-scan.ts` `isGroupFolderName` is false for `images` (no case rule), so the folder is no group and its files are no documents.
  - `folder-plan.ts` starts the top names with `images`, so a group titled `images` becomes the folder `images 2`.
- The hub (`packages/hub/src/images.ts`, `image-names.ts`, and the routes in `server.ts`):
  - `GET /images` gives `{ images: [{ name, bytes }] }`. `GET /images/<name>` gives the bytes with the type of the extension, `x-content-type-options: nosniff`, a `content-security-policy` of `default-src 'none'; sandbox`, `cross-origin-resource-policy: cross-origin`, and `cache-control: no-store`.
  - `PUT /images/<name>` takes the raw bytes: 201 for a new image, 200 when the same bytes are there, 409 when other bytes are under that name, 400 for a bad name, an empty body, or bytes that do not match the extension, and 413 over 20 MB (the check of `content-length` comes first and the body is drained).
  - A name has no slash, no leading dot, at most 120 characters, and the extension `png`, `jpg`, `jpeg`, `gif`, `webp`, or `svg`. The kind is read from the magic bytes.
  - The store is `<hub data dir>/images/`. It writes a temp file in that folder and renames it, under one write lock. The images never enter the repo.
  - A foreign `Origin` gets 403 on `GET` and `PUT`, like the visual issue routes. A request with no `Origin` is allowed, because an `<img>` tag and the main process send none. Both listeners (17017 and 17018) serve the routes. The CORS methods now include `PUT`.
- The desktop main process (`packages/desktop/src/main/images/`):
  - `file-link-rules.ts` (pure): the refusal of a path for `Cmd+click`. A path must be absolute. It refuses programs and scripts by extension (`app`, `command`, `sh`, `pkg`, `dmg`, `exe`, `bat`, `workflow`, `scpt`, `jar`, `AppImage`, `desktop`, `ps1`, `lnk`, and more), and any file with an execute permission bit unless its extension is a document type.
  - `local-images.ts` reads and writes `<sync folder>/images`: a regular file only, a temp file and a rename, and it never replaces a file.
  - `image-sync.ts` takes the bytes of a drop, picks the name (the ` 2` rule against the local names and the hub names), sets the extension from the bytes, writes the file, and sends it to the hub. `reconcile` (every 10 s and at connect) downloads the hub images that are missing here and uploads the local images that the hub lacks. A `409` on upload is logged.
  - `image-scheme.ts` and `images-electron.ts`: the scheme `x-editor-image://local/<encoded name>` serves only a safe name from the folder `images`, and fetches the image from the hub when the file is missing. It is a privileged scheme and the CSP `img-src` lists it. No `file://` read of a free path happens.
  - `hub-images.ts` calls the hub from the main process.
  - `picture-actions-rules.ts` (pure) and `picture-actions.ts` (no Electron import) serve the image menu (unit 36B). `read` gives the bytes of a local picture (a page cannot read the picture scheme, because the scheme sends no CORS header). `realPath` gives the real file for **Show in Finder**, and only when it stays inside the sync folder. `replace` places a picked file like a drop (`importBytes`). `crop` refuses anything but `png`, `jpg`, `jpeg`, and `webp`, and writes `<name> (crop).<ext>`, then `(crop 2)` up to 50, through `writePicture` with no expected hash, so it never replaces a file. A crop of a file in `images/` also starts a hub pass (`imageWritten`).
  - `images-electron.ts` adds the five handlers. `images:copy` writes the clipboard with `clipboard.write([ClipboardItem])`, because Electron 44 has no `writeImage`. It refuses empty bytes, bytes over 64 MB, and bytes that `nativeImage` cannot read. `images:replace` opens `dialog.showOpenDialog` with an image filter.
  - Test hooks (active only when `X_EDITOR_TEST_FOLDER_DIR` is set): **Show in Finder** records `{ kind: "picture", path }` in `globalThis.__xEditorFolderReveals` and opens nothing. **Replace image** takes the next file from `globalThis.__xEditorImageNextPick` (`null` means the user cancelled) and opens no dialog.
- IPC (all through `handleTrusted`): `images:import`, `images:use-hub`, `images:sync-now`, `images:set-shown`, `images:read`, `images:copy`, `images:show`, `images:replace`, `images:crop`, and `file-link:open` from the page, and `menu:toggle-images` to the page. `app-menu.ts` has an explicit **View** submenu with the checkbox **Show images** and the same roles as before. The bridge is `window.xEditorHostImages` in the preload. It has `pathForFile`, which uses `webUtils.getPathForFile`.
- The editor (`packages/editor/src/images/`):
  - `image-markdown.ts`: Crepe `ImageBlock` is off. The editor has its own `image` node with the attributes `width` and `align` (unit 36B), next to `src`, `alt`, and `title` (the caption). `remarkImgTagPlugin` reads one strict `<img>` tag into that node. The save writes the tag when a width or an alignment is set, and `![alt](src "title")` otherwise. The strict read (`parseImgTag` in `image-logic.ts`) accepts only `src`, `alt`, `width`, `title`, and `align`, each once, in double quotes. The tag needs a `width` or an `align`. `align` is `left`, `center`, or `right`, and `title` is not empty. Any other tag stays HTML text. The tag of another attribute order is saved in the order `src`, `alt`, `width`, `title`, `align`. A link on an image is its attribute `href` (unit 38I, see "The link of a picture"). The paste rule (`readImageElement`) takes the caption from the `title` attribute only. It no longer copies the alt text.
  - Old documents with the Crepe `image-block` node still load. `LegacyImageBlockView` shows them.
  - `image-view.ts` is the node view: the picture in a frame, the bar above it (align left, center, and right, **Alt**, **Link**, **Full screen**, **…**, **Original size**, **Hide image**), the handle at the corner (drag, and arrow keys), the caption field under the picture, the small panel for the alt text and the link, the **…** menu, and the hidden line. The menu items come from `image-menu-logic.ts` (pure: `imageMenuItems`, `readImageLink`, `cropRefusal`, `cropSrcOf`). A bridge that lacks one of the five new members hides the desktop items.
  - `image-viewer.ts` is the full screen layer (`Esc` or a click closes it). `image-crop.ts` is the crop box, and `image-crop-logic.ts` is its math (pure: `initialBox`, `dragBox`, `keyStep`, `toNaturalRect`). `image-bytes.ts` turns bytes into a picture through a `data:` address, because the CSP of the window allows no `blob:` image (`tests/image-csp-guard.test.ts` guards it). `PictureContext.keyFor` gives the sync folder key of a `src`, and `null` for a web address.
  - `image-visibility.ts` keeps the choice of each machine in `localStorage` under `x-editor.images-visibility`. The key of one image is `<document id>|<src>`. **Show images** in the View menu and in the palette changes all images.
  - `image-drop.ts` turns a drop or a paste into an image node or a link. `collectDroppedPieces` is the pure part. Each file that cannot be added gives one message in the app alert (`onNotice`), and nothing is inserted for it: the message of the main process (for example no linked folder), the 20 MB message, the message for a file with no path, the message for a drop that lists no file, the message for a document that closed during the read, and the message for a failed insert. `file-link.ts` encodes a path with `encodeURIComponent` for each part and escapes the parentheses.
  - `image-display.ts` maps `images/<name>` to the desktop scheme, or to the hub origin in a browser and on the iPad.
- Limits: 20 MB for each image on every path. Ubuntu is not tested.

#### The link of a picture (unit 38I)

Q-A 37.2. ADR 0001, Decision 5 (amendment of 2026-11-29), holds the reasons.

- Cause: `y-prosemirror` 1.3.7 stores the attributes of a node that is not text, and drops its marks. A `link` mark on a picture was lost after a reload and on a second client.
- The `image` node has the attribute `href`. `null` or an empty text means no link. The file text is `[![alt](src "title")](url)` or `[<img ...>](url)`, as before.
- Parse (`convertLinkedImages` in `images/image-markdown.ts`): a link with no title and exactly one child, an image or a strict `<img>` tag, becomes the image with `href`. Any other link stays a link.
- Save (`writeImageNode`): a picture with `href` opens a link node around the picture. A picture that still has a `link` mark writes the mark only, so no link is written twice.
- Move of a mark (`imageLinkTransaction` in `images/image-link-logic.ts`, plugin `images/image-link-plugin.ts`): after each change, a link mark on a lone picture moves into `href`. The mark needs an address, no title, and no neighbor with the same mark. A mark that cannot move clears an older `href` with another address.
- A load needs no step. A file gives the attribute, and the stored Yjs document holds no mark on a picture. The move acts on a paste and on a link tool.
- The picture view (`images/image-view.ts`) wraps the picture in `a.x-image-anchor`. The anchor has an `href` only for an address that x-editor opens (`linkTargetOf`). The **Link** panel reads and writes the attribute. The click rules are in `links/link-open-plugin.ts`.
- Copy and paste: `imageDomSpec` writes `<a data-x-image-href="..."><img>`. The parse rule reads that attribute, and drops a script, data, or file address (`pastedImageHref`).
- Web view, Export HTML, and print: the Web view reads the link from the Markdown tree (`web-view/web-render.ts`, unchanged). Print uses the anchor of the editor.
- The file chip of a Drive link (`files/files.css`) skips `a.x-image-anchor`. A picture with such a link looks like a picture.
- Tests: `tests/image-markdown.test.ts` (the forms), `tests/image-link-logic.test.ts` (the move, the copy, and the export), and `tests/image-link-sync.test.ts` (two documents, a reload, and the cause).
- Known limits: a picture in a link with text, a second picture, or a title loses the link after a reload. An older build shows no link, and removes it only when it changes the picture.

### The Opened section (unit 35B)

A `.md` file that the system opens shows in the sidebar section **Opened** on this machine. The user choices are in Q-A 4.1, 14.7, 17.2, and 17.5. ADR 0001, Decision 18, holds the reasons.

- The local-only rule (`packages/sync/src/local-only-room.ts`): the room of an Opened row is `__opened-<id>`. `isLocalOnlyRoom` is true for that prefix only. The guard sits in the sync client, so no caller can skip it:
  - `createSyncClient` forces the hub address to `null` for a local-only room, never reads a stored address, and never attaches a provider. `setHubUrl` and `connect` do nothing for the hub, and write nothing to storage. The state stays `offline`.
  - `replicateRoom` skips the pull, and `pullFromHub` rejects before it opens a socket.
  - The room starts with `__`, so `?room=`, the popstate handler, and the hub Trash ignore it. `clearLocalRoomData` allows the local-only prefix and still refuses every other `__` name.
  - The replication queue only sends ids that are in the document index. A row has no index entry, so it is never queued.
  - The status row of an Opened document has no connection control, because it says `Offline`. Settings still shows the hub section.
  - Proof: `packages/sync/tests/local-only-room.test.ts` (13 tests, with a counting fake WebSocket and `fake-indexeddb`). It sits in the sync package because the editor and desktop tests have no `fake-indexeddb`. Row **Local only** of `verify-opened-desktop` checks that the test hub folder holds no `__opened-*.ybin` file.
- The main process (`packages/desktop/src/main/opened-link/`, plain Node with no Electron import except `opened-electron.ts`):
  - `opened-store.ts` keeps `<userData>/opened-files.json`: one record for each entry, with `id`, `kind` (`opened` or `linked`), the real `path`, `name`, `pathKey`, `ino`, `size` (`-1` means unknown), `mtimeMs`, `hash` (SHA-256 of the bytes), `exportHash`, and `openedAt`. It writes with a temp file and a rename. A broken file gives an empty list, and a bad or double record is dropped. The page never gets `path`.
  - The base text of each entry is `<userData>/opened-link-base/<id>.md` (a second `FolderLinkBaseStore`). The base and the hashes never enter the file and never sync.
  - `opened-service.ts` is the rule book, with one task chain. At most 200 entries of the kind `opened`.
  - `opened-watch.ts` watches the parent folders of the entries (not recursive, 300 ms debounce) and runs a full scan every 30 s.
  - `opened-electron.ts` registers the IPC and the quit flush (3 s, as the sync folder). It refuses a file inside the real sync folder with `x-editor did not open "<name>", because it is in your sync folder. Open its document in the sidebar.` **Show in Finder** uses `showItem` of `folder-link-electron.ts`, so the test hook `globalThis.__xEditorFolderReveals` records `{kind: 'file', path}` when `X_EDITOR_TEST_FOLDER_DIR` is set.
  - `folder-link/file-guard.ts` holds the file helpers that the sync folder service and the Opened service share: `checkFileAt`, `writeTempFile`, `replaceFileAtomic`, `hashText`, `errorCode`. A symlink or a folder at the path counts as changed.
- The write rule (`OpenedService.write`): the answer is one of `written`, `same`, `skipped`, `waiting`, `gone`, `no-link`, or `failed`.
  - A text with the hash of the last export, or the hash of the file, answers `same`. An unedited document never rewrites a file, so the first write of a file needs a real edit.
  - An empty text, or a text over 2 MB, is `skipped` with a message on the row.
  - A missing file answers `gone` with the message `The file is not there any more.` The service never makes the file again.
  - A file that changed since the last read (`checkFileAt` says `changed`) answers `skipped`, and the scan then reads the change and offers it to the page as a merge.
  - Else the service writes a temp file next to the original, copies the permission bits, renames, and records the new facts, the base, and the export hash.
- The backup of the first original (Unit 34D, user choice "Add a backup", Q-A 18.2): `opened-link/opened-backup.ts`.
  - Before the first write of an entry, the service copies the original bytes into `<userData>/opened-backup/<entry id>-<file name>` with `fs.copyFile` and `COPYFILE_EXCL`. A long name is cut to 240 bytes and keeps its extension.
  - The record keeps the name in `backupName`, so a second write, a restart, and a drag into a group (`convert` changes the id) make no second copy. A list of Unit 35B with no `backupName` reads as `null`.
  - A backup that exists already is never overwritten (`EEXIST` counts as done). A copy that fails blocks the write: the answer is `failed`, the file stays as it was, and the row shows `x-editor did not save to the file, because it cannot make a backup copy of the original file.`
  - The service never deletes a backup. **Close** keeps it.
  - Settings, **Folder** shows the backup folder with **Show in Finder** (`settings/folder-section.ts`, IPC `opened:backup-folder` and `opened:reveal-backups`). The place is Settings and not the row menu, because one folder holds the backups of all entries, also after **Close**.
- The scan (`OpenedService.scan`): for each entry it checks the file. A missing file, a path that is not a file, a binary file, a file over 2 MB, and an unreadable file set a message on the row. A changed text becomes a change `{token, kind: 'edit', id, entryKind, text, base}` for the page. `changeDone` takes the page answer `{outcome: 'done', text, before}`. The service writes the merged text to the file only when the document text before the merge differed from the last export (`hash(before) !== exportHash`), and only when the file is still unchanged. Else it only moves the base and the export hash.
- The base after `noteExport`: the page sends the export text of the seeded document, and the service keeps it as the base, so a form change of Export Markdown (for example `*` to `-`) is not an edit of the document.
- Entries of the kind `linked` come from `convert(openedId, documentId, exportText)`: the id becomes the document id, the base moves, and the export hash is the hash of the text. The service writes nothing in `convert`. `remove(id)` forgets an entry and never touches the file.
- IPC (all through `handleTrusted`, channel names in `shared/ipc-channels.ts` and as a literal copy in the preload, checked by `ipc-channel-names.test.ts`): `opened:list`, `opened:fetch`, `opened:note-export`, `opened:write`, `opened:remove`, `opened:convert`, `opened:reveal`, `opened:take-changes`, `opened:change-done`, `opened:backup-folder`, and `opened:reveal-backups` from the page, and `opened:list-changed`, `opened:changes-ready`, and `opened:flush-request` to the page. `opened:flush-done` answers the flush request. The bridge is `window.xEditorHostOpened`.
- The editor (`packages/editor/src/opened/` and `sidebar/opened-section.ts`), a pure logic file with tests next to each thin file:
  - `host-opened-bridge.ts`: types and readers of every answer.
  - `opened-state.ts`: the list of rows, and `linkOfRoom` (an Opened room gives its entry id only for the kind `opened`, a normal room only for the kind `linked`).
  - `opened-writer.ts`: the timer of 2 s, the flush at a document switch and at quit, and the dirty flag. Only a content change sets the flag, never a mount.
  - `opened-changes.ts` and `opened-merge.ts`: the change runner and `mergeFileIntoRoom`. An empty document takes the file text. Else `mergeFileIntoDocument` (the rule of the sync folder) merges with the base, the document text first. The page applies the result to the live document when the row is open, and to a short local client when it is closed. A local-only room never waits for the hub.
  - `opened-convert.ts`: `convertOpenedEntry` runs flush, read the room, new id, seed the new room, `convert` in the main process, add to the index and the group, open the document, and clear the old room, in this order. A step before `convert` that fails leaves the Opened entry as it was. `convert` refused (the entry is busy) discards the new room.
  - `workspace/document-session.ts`: the option `seedWhenEmpty` fills a room only when its text is empty. A mount of an existing room never fetches or overwrites. The session also has `doc` for the live merge.
  - `title/title-field.ts` `setFixedTitle` shows the file name read only. `refreshWindowTitle` and the print title use `titleOfRoom`.
  - The row menu (`row-menu-logic.ts` `openedMenuItems`, `opened-section.ts`): **Show in Finder** and **Close**. The drag type is `application/x-x-editor-opened`. `sidebar.ts` accepts it on a group section and on **Ungrouped** only (and on the whole list when no section has a header), never on **Templates** or **Pinned**.
  - **Close** on the open row writes the document first. `skipped` or `waiting` keeps the row and shows a message.
- The kind `linked`: the dragged document is a normal document of the index. The open document writes through `openedWriter` (the same timer). A closed document writes from the `onResult` of the replication queue. An outside edit merges through the rule of the sync folder, with the wait for the hub. A delete of the document (`onDocumentsRemoved`) calls `opened:remove`. Only the machine that has the entry writes the file, because only that machine has a record.
- Limits: the first save of an edited file writes the Export Markdown form of the text. A save by rename gives the file a new inode. The backup of the first original keeps the exact bytes. Its extended attributes are not tested. Ubuntu is not tested.

### Pictures from any folder of the sync folder (unit 35C)

A document shows a picture of any folder inside the sync folder by its relative path. The hub keeps a copy of each shown picture. The user choices are in Q-A 18.6, 19.5, and 19.6. The x-pdf side (the file `<name> (ink).png`) is not part of this repo. Unit 38K shows that file in place of the original. See the section "The ink copy of x-pdf (unit 38K)".

- The path rule (`packages/editor/src/images/picture-path.ts`, `resolvePictureSrc`):
  - A path is relative to the folder of the `.md` file of the document, as in Typora and Obsidian. A document at the top uses `blog-figures/fig.png`. A document in a group folder uses `../blog-figures/fig.png`. Since unit 35D, a path that is not found next to the `.md` file is also looked up from the top of the sync folder. See the section "Pictures after a move: the root fallback (unit 35D)".
  - The 35A form stays. A source that is exactly `images/<name>` stays relative to the sync folder, so the 35A route and the scheme host `local` work as before. A path that resolves to `images/<name>` (for example `../images/x.png`) is the same image.
  - The result is `images` (35A), `picture` with a key, `refused`, or no answer. No answer means: not a local path (a URL scheme, `//`, `#`, no picture extension). `refused` means: an absolute path, a backslash, an encoded slash, a `..` above the sync folder, or a hidden part.
  - Each part is decoded with `decodeURIComponent`, and the raw part stays when that throws. Both forms of Typora work: `![fig](<blog-figures/fig (v2).png>)` and `![fig](blog-figures/fig%20(v2).png)`.
  - The Markdown text never changes. `image-markdown.ts` writes the path as the user wrote it (`rawImageMarkdown`), because the standard writer escapes round brackets in a link address.
  - The folder of a document comes from the main process on the desktop (`pictures:document-folder`, `FolderLinkService.documentFolder`, the exact folder, also `Work 2`). The web page and the iPad use the group name with the folder name rule (`groupFolderNameOf`).
- The key rule (`packages/hub/src/picture-paths.ts`, `isPictureKey`, and a copy in the editor with the same test vectors):
  - A key is the path inside the sync folder, for example `blog-figures/fig.png`. It has at most 512 characters, 8 parts, and 200 characters for each part.
  - It has no leading `/`, no backslash, no control character, no empty part, no `.` or `..` part, and no part that starts with a dot. The last part has one of the 35A extensions (`png`, `jpg`, `jpeg`, `gif`, `webp`, `svg`).
  - The URL form encodes each part with `encodeURIComponent`. The hub refuses an encoded `/` or `\` in a part.
- The hub (`packages/hub/src/pictures.ts` and the routes in `server.ts`):
  - `GET /pictures` gives `{ pictures: [{ path, bytes, sha256, mtimeMs }] }` (5000 at most, no hidden file, no link followed). `GET /pictures/<key>` gives the bytes with the headers of the 35A route, `etag` and `x-picture-sha256`.
  - `PUT /pictures/<key>` takes the raw bytes: 201 for a new picture, 200 for the same bytes or for a replace (`replaced: true`), 400 for a bad key, an empty body, or bytes that do not fit the extension, 409 when a file blocks the folder or the target is no regular file, and 413 over 20 MB.
  - It replaces, unlike `PUT /images/<name>` (409 on other bytes), because a picture file changes on purpose. The write goes through a temp file in the target folder and a rename, under one write lock. There is no delete route.
  - A foreign `Origin` gets 403 on every picture route. A request with no `Origin` is allowed. Both listeners (17017 and 17018) serve the routes. The store is `<hub data dir>/pictures/`.
- The desktop main process (`packages/desktop/src/main/images/`):
  - The page sends the keys of the pictures that its open documents show (`pictures:set-references`, 800 keys at most since unit 38K (400 before), and it answers the keys that have a file on this Mac). Since unit 35E, the main process adds the keys of every `.md` file of the sync folder, also of a closed document. See the section "Pictures of closed documents (unit 35E)".
  - `picture-sync.ts` runs a local pass every 1 s and a hub pass every 5 s. The version of a file is `<size>-<mtime>`. The first sight of a file is a base and no change. A later change sends `pictures:changed` to the page, and the page shows the new picture in about 1 s.
  - A file goes to the hub only when its version stayed the same for 900 ms, so a half-written file is not sent. Before it replaces a hub copy, the Mac reads the hub list again.
  - The receiving rule (`picture-rules.ts`, `decidePicture`) uses three hashes: the record (the last hash that this Mac and the hub both had), the local file, and the hub copy.
    - The two are the same: nothing to do, and the record takes the hash.
    - The hub has no copy: send. The Mac has no file: fetch and write.
    - They differ and the record equals the hub copy: the user changed the file here, so send.
    - They differ and the record equals the local file: the hub copy changed, so fetch and write.
    - In every other case: keep both files, write nothing, and name the file in **Settings, Folder** with the text "Differs from the hub copy. x-editor changed neither." This is the case of a file that another app or the user made on this Mac.
  - `picture-files.ts` reads and writes the file. The real path of the file must stay inside the real path of the sync folder (a link out of the folder gives nothing). A write makes the missing folders, writes a temp file `.x-editor-picture-<random>.tmp` in the target folder, and renames it. A new file is placed with a hard link, so it never replaces a file that appeared in the meantime.
  - `picture-store.ts` keeps the records in `<userData>/picture-sync.json`. It clears them when the sync folder changes.
  - The scheme `x-editor-image://picture/<encoded key>?v=<version>` serves the picture. A missing file is fetched from the hub. A path that is not valid, a missing file, a file over 20 MB, and a file that is not a picture show a placeholder with the text and the path. The host `local` of 35A is unchanged.
  - The skipped pictures go to `FolderStatus.skipped` through `extraSkipped` of `FolderLinkService`, so Settings shows them as it shows a skipped document.
  - IPC (all through `handleTrusted`): `pictures:set-references` and `pictures:document-folder` from the page, and `pictures:changed` to the page. The bridge `window.xEditorHostImages` has `setPictureReferences`, `documentFolder`, and `onPictureChanged`.
- The editor (`packages/editor/src/images/picture-context.ts`):
  - One context counts the views that show a picture, waits 100 ms, and sends the keys to the main process. It adds `?v=<version>` to the address, so the cache never hides a change. This is the version token.
  - A browser and the iPad read `GET /pictures` every 5 s while a picture shows. The version is the first 12 characters of the `sha256`. A new picture in the hub shows in 5 s at most.
  - A refused path gets an address that cannot load. On the web page the picture shows the broken box with the path in its text. On the desktop it shows the placeholder "This picture path is not valid."
- Rows:
  - `verify-drop-desktop.mjs` has 6 new rows (35 rows): a picture in a subfolder, the hub copy, the live update (shown in 154 ms in the last run, the row allows 3 s), the second Mac with no local file, the escape refusal (`../outside.png` and a link that leaves the folder), and the skip rule (a different `user.png` on the second Mac stays and Settings names it).
  - `verify-images-browser.mjs` has 2 new rows (21 rows): a new `PUT` shows in the open page with no reload, and the hub routes (403, 404, a `%2e%2e` path with a raw HTTP request).
  - `verify-ipad-browser.mjs` has 1 new row (19 rows): the iPad page shows two pictures of a subfolder from the hub over https and refuses `../secret.png`.
- Limits:
  - Until unit 35E, only the pictures of an open document were scanned, sent, and copied. Unit 35E removed this limit (Q-A 28.4, 29.2).
  - On the web page and the iPad, a group folder that got a number (`Work 2`) resolves without the number.
  - An old Crepe `image-block` node shows the picture but does not track it.
  - A picture that the user deletes on a Mac comes back from the hub, because there is no delete route.
  - A picture that the second Mac fetches into a folder that does not exist makes that folder. The sync folder scan then makes a group with no document from it.
  - Two Macs that make the same new folder at the same time run the numbering of unit 34C-2 (`blog-figures 2`) and can move files between folders. This is a limit of 34C-2 and not of the pictures.
  - Ubuntu is not tested.

### Pictures after a move: the root fallback (unit 35D)

A document that moves between the top and a group keeps its pictures. The text of the document never changes. The user choices are in Q-A 21.2 and 22.2 ("Root fallback").

- The problem:
  - A path resolves from the folder of the `.md` file. A move into a group changed that folder.
  - The real case: 3 posts in `BLOGPOST/` hold 11 paths `blog-figures/<name>.png`. The files are in the top-level `blog-figures/`, so the posts showed no picture.
- The candidate rule (`packages/editor/src/images/picture-path.ts`):
  - `resolvePictureCandidates(src, folder)` gives up to two keys. Key 1 is `resolvePictureSrc(src, folder)`. Key 2 is `resolvePictureSrc(src, "")`. Key 2 exists only for a document in a group folder, and only when it differs from key 1.
  - Every guard of 35C stays, because both keys come from `resolvePictureSrc`. An absolute path, a backslash, an encoded slash, a hidden part, and a bad key give no key.
  - A `..` above the sync folder gives no key 2. The user has no `../` path, so the safe choice is to refuse.
  - Key 2 is never a dropped image `images/<name>`. Only key 1 can name it.
  - `pickPictureKey(keys, exists)` picks the first key that exists, so a file next to the `.md` file wins. It gives `null` while an earlier key is unknown. It gives key 1 when no key exists, so the placeholder names the nearest path.
- Where the page asks if a key exists (`packages/editor/src/images/picture-context.ts`):
  - The page sends the keys of all candidates (`currentKeys`, a sorted union).
  - Desktop: `pictures:set-references` answers the keys that have a file on this Mac. A later `pictures:changed` event tells about a new file (a version) or a gone file (an empty version).
  - Web page and iPad: the poll of `GET /pictures` every 5 s tells which keys the hub holds.
  - While an earlier key is unknown, the page shows a transparent picture, so a wrong picture never flashes. If the answer fails, the page shows key 1, as before 35D.
  - A file that appears later next to the document wins at the next event or poll.
  - A move shows the new picture after the next folder poll of the page (5 s) and one answer.
- The desktop main process (`packages/desktop/src/main/images/`):
  - `PictureSync.setReferences` runs the local pass, then the hub pass, and returns the keys with a file. It waits at most `PRESENT_WAIT_MS` (2 s) for the pass. The local pass runs first, so a silent hub never hides a local file.
  - Both keys are watched. A key with no file at any place does nothing.
  - A local file at key 2 goes to the hub at key 2. A second Mac with no local file gets the hub copy at key 2, at the same relative path. It never makes the folder of key 1.
  - The cap was 400 keys (`MAX_PICTURE_REFERENCES`), two for each of 200 pictures. Unit 38K raised it to 800.
- Rows:
  - `verify-folder-desktop.mjs` has 9 new rows (51 rows), and the flag `--pictures-only` runs only them: a picture at the top, a move in the app, a move in Finder, a group to the top, a group to a group, the hub copy, a same-name file next to the document, the escape refusal, and no console error. On the code of 35C, 5 of these rows failed.
  - `verify-drop-desktop.mjs` has 2 new rows (37 rows): app A and app B show the top-level `g.png` in a document of `BLOGPOST`. App B has no local file, gets the hub copy, and writes `blog-figures/g.png` with the same bytes.
  - `verify-images-browser.mjs` has 2 new rows (23 rows) and `verify-ipad-browser.mjs` has 1 new row (20 rows). A document that moves into a group shows the top-level picture within 6 s (the poll is 5 s). A same-name file next to the document wins. A file that appears later wins. `../../outside.png` stays refused.
- Limits:
  - Typora and Obsidian read a path from the folder of the `.md` file only. A path that works in x-editor through the fallback shows no picture there.
  - A `..` above the sync folder never falls back.
  - A file next to the document that the user deletes comes back from the hub (a 35C limit), so key 1 keeps showing. The row for a removal is not in the desktop check for this reason.
  - A blank picture shows for a moment while the first answer is on its way (2 s at most on the desktop).

### Pictures of closed documents (unit 35E)

The pictures of every `.md` file of the sync folder go to the hub and to the other Macs, also when no window shows the file. The user choice is "Send all (Unit 35E)" (Q-A 29.2). The user report is Q-A 28.4.

- The problem:
  - Unit 35C sent only the pictures that an open document shows, because only the page named them.
  - A post that a person edits in Finder, in x-pdf, or on the iPad is never open on the Mac. The real case: 3 posts in `BLOGPOST/` hold 11 pictures, and the hub held 7. The iPad and the second Mac showed broken boxes.
- The second reference source (`packages/desktop/src/main/folder-link/folder-pictures.ts`, `FolderPictureIndex`):
  - It does not walk the disk. The scan of unit 34C-2 already lists every `.md` file with its inode, size, and time. `FolderLinkService.collectChanges` gives that listing to the index right after `listDisk`.
  - A file is read again only when its inode, size, or time changed. A scan of unchanged files reads nothing.
  - A file over 2 MB or a file that is not UTF-8 text has no keys, because the app does not open it either (Q-A 12.6 d). A file that cannot be read keeps its old keys, so a half-written file never removes the pictures of a post from the hub.
  - The keys of all files are merged in path order and each key appears once. The cap is 800 keys since unit 38K, 400 before (`MAX_PICTURE_REFERENCES`, the same as the page). The cap counts keys, so a document in a group asks two keys for each picture (the 35D pair). Unit 38K adds the ink copy key of each `.png` key. The cut is the same on every Mac.
  - The index answers only when the key list changed. `FolderLinkService.setPictureKeysListener` gets it. A listener that registers late gets the last list at once. The scan runs 300 ms after a file event in the folder, at start, and every 30 s (`folder-watch.ts`).
  - A folder that is not linked, a missing folder, or a new folder (`setRoot`) gives the empty list. WHY: the keys of the old folder must not fetch pictures into the new folder.
- The key rule (`packages/desktop/src/main/images/markdown-pictures.ts`, a pure function with no disk access):
  - `pictureKeysOfMarkdown(text, folder)` gives the keys of a text. `folder` is the folder of the `.md` file, relative to the sync folder, and `""` is the top.
  - It reads `![alt](path)`, `![alt](path "title")` (also with `'` or round brackets), `![alt](<path with spaces>)`, `![alt](blog-figures/fig%20(ink).png)`, `<img src="path" ...>` in any attribute order (the form of unit 36B has `width`, `title`, and `align`), and `[![alt](src)](url)`.
  - It skips inline code, fenced code (`` ``` `` and `~~~`), a source with a scheme (`https:`, `data:`), `//`, and `#`. A source of the form `images/<name>` stays with unit 35A.
  - It resolves each source with `pictureKeysOfSrc(src, folder)`: the key from the folder of the file first, then the same path from the top for a document in a group (unit 35D). A `..` above the sync folder, an absolute path, a backslash, an encoded slash, and a hidden part give no key.
  - It does not read a reference-style picture (`![alt][ref]`). The editor does not write that form.
  - The work is bounded. A hostile text with many backticks, brackets, or open tags ends in less than 3 s in the test.
  - One rule has two copies (three since unit 38K, see the section "The ink copy of x-pdf (unit 38K)"). `resolvePictureCandidates` in `packages/editor/src/images/picture-path.ts` is the first, and `pictureKeysOfSrc` is the second. The desktop main process cannot import the editor package. Both use `isPictureKey` of the hub. Both test files carry the same vectors (`packages/editor/tests/picture-path.test.ts` and `packages/desktop/tests/markdown-pictures.test.ts`). Change both together.
- Merge in `PictureSync` (`packages/desktop/src/main/images/picture-sync.ts`):
  - The page keys (`setReferences`) and the folder keys (`setFolderReferences`) are two sets. The watched keys are their union.
  - A key leaves the watched keys only when it leaves both sets. Then its version, hash, and skip state go.
  - Only a page key sends `pictures:changed` to the page. A folder-only key keeps its version silently, because no view shows it.
  - Both keys of a pair are watched. A key with no file at any place does nothing. The Mac sends the key that has a file.
  - `images-electron.ts` connects the two: `folder.setPictureKeysListener((keys) => pictures.setFolderReferences(keys))`. The call runs the local pass and the hub pass at once. The timers keep the 1 s local pass and the 5 s hub pass.
  - The hub address comes from the page (`images:use-hub`). A Mac that has no hub address yet sends nothing and fetches nothing. The hub pass runs when the address arrives.
- The receiving side stays as in 35C:
  - Another Mac fetches a missing picture of any watched key, also a key of a closed document. It writes the file only by the rule of three hashes. A file that x-editor did not write is never replaced.
  - Every guard of 35C and 35D stays: the real path stays inside the real sync folder, no link out, 20 MB, the six types, a temp file and a rename (a hard link for a new file), a hidden part refused, and a missing sync folder is never made again.
- Rows:
  - `verify-drop-desktop.mjs` has 3 new rows (48 rows). The closed post `BLOGPOST/Closed Post.md` is written into the folder of the first app by the script. No window opens it. Its `<img src="blog-figures/f.png">` makes the picture reach the hub, and the second app writes `blog-figures/f.png` with the same bytes. The refused paths of the same post (`../../outside.png`, a link that leaves the folder, and a missing file) reach neither the hub nor the second app. An atomic rewrite of the post (a temp file and a rename, as Finder and x-pdf do) with a new line `![later](blog-figures/n.png)` sends `n.png` to the hub (about 1.6 s in the last run, the row allows 30 s). The row does not wait for the second app, because its copy of the post gets the new line from the offline copy queue (see the limits). On the code of unit 35D, 2 of these rows failed (the first and the third). In the last run the hub got `f.png` after 1.2 s and the second app wrote it after 5.3 s. The row allows 30 s and 60 s.
  - A break test turned off `folder.setPictureKeysListener` in `images-electron.ts` (the same 2 rows failed). The marker was removed, the app was built again, and a search of `src`, `dist`, and `scripts` found no marker.
- Limits:
  - A Mac sends and fetches only while x-editor runs and has the hub address. A post that changes while x-editor is closed is read at the next start.
  - A second Mac reads the pictures from its own copy of the post. An edit that another app makes to a closed post reaches the hub text at once, but it reaches the other Mac through the offline copy queue (`replication-queue.ts`). That queue revisits a closed document every 10 minutes (`REVISIT_INTERVAL_MS`), because the outside merge (`mergeFolderEdit`) writes no new `updatedAt`. In the verify run, the copy on the second Mac had no new line after 60 s. The pictures of that line reach the hub at once, so the iPad is not affected. This is a limit of unit 34C-2 and not of unit 35E.
  - The cap of 800 keys (400 before unit 38K) is for all files together. A sync folder with more pictures sends the first 800 keys in path order.
  - A picture that a `.md` file names, and that is not in the sync folder of any Mac, goes nowhere.

### The ink copy of x-pdf (unit 38K)

x-editor shows `<name> (ink).png` in place of `<name>.png` when the copy exists. The text of the document never changes. The user choices are "Live link, both apps" (Q-A 19.5), "Separate ink copy" (Q-A 19.6), and "Keep all three" (Q-A 41.4).

- What x-pdf does (read only, `x-pdf/packages/editor/src/figures/figure-path.ts`):
  - It writes the copy in the same folder as the original, about 5 s after the last ink change.
  - It writes a hidden temp file `.x-pdf-<12 characters>.tmp` in that folder, then makes one rename onto the copy name. The copy name never disappears.
  - It never changes the original and never deletes a copy. A copy with no ink holds the bytes of the original.
- The decisions of the user (Q-A 41.4):
  - The copy always wins when it exists, also when it is older than the original.
  - The picture has no mark that says "ink".
  - The version token uses both files, so a change of either file redraws the picture.
- The sibling rule (`inkKeyOf`, three copies, one test table):
  - The original key must end in `.png` (any case, as in x-pdf). The copy key is the same key with `.png` cut off and ` (ink).png` added. The copy name has a lower case `.png`, as x-pdf writes it.
  - A key that already ends in ` (ink).png` (any case) is a copy and has no second copy. The manual form `<blog-figures/fig (ink).png>` shows that file and nothing else.
  - Only a `.png` has a copy. A `.jpg`, `.gif`, `.webp`, and `.svg` have none.
  - The copy must be a valid picture key itself. A hidden part (so `.x-pdf-<12>.tmp`), a bad key, and a key over the limit give no copy.
  - The copy is in the folder of the resolved original, so it never leaves the sync folder. A refused path has no copy.
  - The three copies are `inkKeyOf` in `packages/hub/src/picture-paths.ts` (exported by `lib.ts`, used by the desktop), `inkKeyOf` in `packages/editor/src/images/picture-path.ts` (the editor package cannot import the hub), and `pictureKeysWithInk` in `packages/desktop/src/main/images/markdown-pictures.ts`. Each test file holds the same table `INK_VECTORS`: `packages/hub/tests/pictures.test.ts`, `packages/editor/tests/picture-path.test.ts`, and `packages/desktop/tests/markdown-pictures.test.ts`. Change the three together.
- The display (`packages/editor/src/images/picture-path.ts` and `picture-context.ts`):
  - `withInkKeys(keys)` puts the copy key after each key. `currentKeys` sends the union to the main process and the hub list check, so the page learns when a copy appears or goes.
  - `pickShownKey(keys, exists)` picks the original with the rule of unit 35D (`pickPictureKey`), where an original counts as present when it or its copy exists. It then shows the copy when the copy exists, and the original when it does not.
  - A copy with no original shows the copy (a real picture). A picture that has neither file keeps the placeholder of 35D.
  - The answer for a single key never waits. The original shows until the page learns that the copy exists. For a document in a group, the 35D wait covers the copy too.
  - The token is the own token of the original. When the copy shows, it is `<token of the original>_<token of the copy>`, and a part that is empty stays empty. A change of either file changes the address, and the address switches from the original to the copy key and back.
  - `keyFor` gives the key that shows. Copy image, **Show in Finder**, **Crop image…**, and Export HTML act on the picture that the user sees.
- The desktop main process:
  - `FolderPictureIndex` keys (`folder-pictures.ts`, `keysOf`) go through `pictureKeysWithInk`, so the hub holds the copy of a picture of a closed document too. `pictureKeysOfMarkdown` and `pictureKeysOfSrc` stay as before.
  - The cap `MAX_PICTURE_REFERENCES` counts keys. It is 800 now (400 before), because a `.png` of a document in a group asks 4 keys (the 35D pair and a copy of each). So the same number of `.png` pictures fits as before, and a copy never pushes an original out.
  - The local pass sees a rename onto the copy name as a change, because `statPicture` stats the real path and the rename gives a new inode and time. The page redraws in about 1 s. `picture-files.test.ts` writes a copy with a temp file and a rename and shows that the version changes.
  - The hub needs no change. It stores the copy as any key. The hidden temp file is never a key, so it is never watched, sent, or shown.
  - Every guard stays: the real path inside the real sync folder, no link out, 20 MB, the `isPictureKey` guard.
- Rows:
  - `verify-drop-desktop.mjs` has 11 new rows (59 rows). They use a temp folder with a fake original and a fake copy (two distinct PNGs) and a write with a hidden temp file and a rename. They cover: the picture before the copy exists, the copy by itself (the pixel and the served bytes of the copy, the same class, the text of the file unchanged, the export with the original path), the hub copy, the second Mac, a new write that redraws (about 1 s, and the inode changes), the token of both files, a deleted copy with a hub, a document in a group, a closed post, the hidden temp file, and a deleted copy with no hub.
  - `verify-images-browser.mjs` has 5 new rows (39 rows): Chromium and WebKit (the iPad profile) show the copy by itself within 8 s, a new copy redraws, a copy that leaves the hub shows the original again, and a group document finds the copy at the top of the sync folder.
  - `verify-ipad-browser.mjs` has 1 new row (22 rows): the iPad page shows the original, then the copy within the poll of 5 s, then a new copy.
  - On the code of unit 38H, 4 rows of the images script and 10 rows of the drop script failed. A break test turned off `pictureKeysWithInk` (a marker was in the code). The unit tests of the folder keys failed (50 tests), and the row "Ink copy of a closed document" failed. The marker was removed, all packages were built again, and a search of `src`, `dist`, `tests`, and `scripts` found no marker.
- Limits:
  - A copy that the user deletes on a Mac comes back from the hub (the 35C limit, because the hub has no delete route). The page shows the original again only on a Mac with no hub connection. The hub list of a browser and the iPad shows the original again when the copy leaves the hub folder.
  - Typora, Obsidian, and GitHub show the original, because they read the text.
  - The copy wins even when the user edits the original later. The user must erase the ink in x-pdf, or remove the copy from the hub folder, to see the new original.
  - The first display of a `.png` that has a copy shows the original for a moment, until the page learns that the copy exists (a 2 s answer on the desktop, a 5 s poll on the web). Then the copy takes its place.
  - The crop of a copy is named `<name> (ink) (crop).png`.

## Google Drive tier

The Drive tier stays off by default. The editor works fully with no Google
account. Only `pnpm hub` can use Drive. The in-process hub of **Act as hub**
starts with Drive off.

### Create the OAuth client

1. Open the Google Cloud console and create a project.
2. Turn on the Google Drive API for that project.
3. Configure the OAuth consent screen. Choose External.
4. Set the publishing status to **In production**. In Testing mode, Google ends each refresh token after 7 days.
5. Create an OAuth client of type Desktop app.
6. Copy the client ID and the client secret into `.env`.

The hub asks only for the `drive.appdata` scope. The desktop app (File
storage) asks only for the `drive.file` scope. Google classifies both scopes
as non-sensitive, so **In production** needs no Google verification. The
hub and the desktop app use the same OAuth client.

### Grant access and start the hub with Drive on

1. Run the login command one time. It opens a consent page in your browser.
2. Start the hub.

```sh
pnpm drive-login
pnpm hub
```

As an alternative, export the same three variables in the shell:

```sh
export X_EDITOR_GOOGLE_CLIENT_ID=<your-client-id>
export X_EDITOR_GOOGLE_CLIENT_SECRET=<your-client-secret>
export X_EDITOR_DRIVE=1
```

The login command writes the token file `google-token.json` into the hub
data folder, by default `.x-editor-data/google-token.json`. This file is a
credential. `.gitignore` excludes it. Never print it and never commit it.

The hub writes three kinds of files to Drive:

- One append-only log of Yjs update chunks for each document and each device.
- A snapshot after each compaction.
- Short lease files for the compaction.

The chunks are not encrypted. Chunk encryption is designed but not built.

Compaction takes a lease first, but Drive has no conditional write, so the
lease is a courtesy and not a lock. Run one hub with Drive on at a time.

### Check Google Drive end to end

`pnpm drive-verify` writes real chunks to your Drive account, compacts them,
restores from the result, and deletes everything that it made.

```sh
pnpm drive-verify
```

Each step prints `PASS` or `FAIL`, and a final line names the total.

## File storage (the Files table)

Unit 26B. Each desktop app uploads files to the folder `x-editor files` of
the Google Drive of the user. The hub takes no part. The code:

- `packages/editor/src/files/`: the Files table, the synced list, the upload queue, and Remove with Undo.
  - `files-index.ts` keeps the rows and the folder id in the reserved `__files` room, with the unload journal, the same way as the document index.
  - `host-files-bridge.ts` names the preload bridge `window.xEditorHostFiles`.
- `packages/editor/src/settings/file-storage-section.ts`: the **File storage** section of Settings.
- `packages/editor/src/editor/drive-file-display.ts`: the display address of a Drive image. Unit 28A: the click on a chip lives in `links/link-open-plugin.ts`, the same Cmd+click rule as every link.
- `packages/desktop/src/main/drive-files/`: the desktop Drive client in the main process, with `fetch` and no Google library.
  - `google-oauth.ts`: the loopback login with PKCE, the `drive.file` scope check, and the refresh.
  - Log out (unit 26B-logout) deletes the token file of this machine only and sends no request to Google. Inference: a revoke at Google can end the login of the other machines too. The user removes the access for all machines in the Google Account, at **Security**, **Your connections to third-party apps and services** (https://myaccount.google.com/connections).
  - `resumable-upload.ts`: the resumable upload, in chunks of 4 MiB (a multiple of 256 KiB), with a retry after a network error, a 5xx answer, or a rate limit.
  - `drive-files-service.ts`: the folder, the upload with the 100 MB limit, the download, the Drive trash, and the image bytes.
  - `token-store.ts`: the token file `google-drive-token.json` in the user data folder, mode 600, encrypted with Electron `safeStorage` when the system has a key store.
  - `file-cache.ts`: the disk cache of the images, at most 256 MB, in `drive-file-cache/` of the user data folder.
  - `drive-files-electron.ts`: the IPC channels `files:*`, and the scheme `x-editor-file://drive/<id>` that serves the image bytes to the page.
    - Unit 26B-fix: each channel answers only the top frame of the main window on the app page (`isTrustedIpcSender` of `navigation-policy.ts`). Any other frame gets an error.
    - Unit 26B-fix: each answer of the scheme has `content-security-policy: default-src 'none'; sandbox` and `x-content-type-options: nosniff`.
  - `login-status.ts`: the login status file `drive-login-status.json` (unit 26B-fix). See [The login status file](#the-login-status-file).
- Unit 26B-fix, the folder `x-editor files`:
  - Each upload batch checks the folder again. A batch is a set of uploads with less than 10 seconds between them. A folder in the Drive trash, or a deleted folder, gets a new folder.
  - After a create, the app lists the folders again and keeps the oldest one, so two machines that make the folder at the same time use the same folder. The new empty folder of the machine goes to the Drive trash.
- Unit 26B-fix, a stalled upload: the uploading machine writes the time of its last progress into the row (`updatedAt`), at most once a minute. Another machine shows an uploading row with no progress for more than 15 minutes as `Stalled on <machine>`.

The IPC channels are `files:get-status`, `files:status-changed`,
`files:login`, `files:cancel-login`, `files:logout`, `files:upload`,
`files:upload-progress`, `files:cancel-upload`, `files:download`,
`files:set-trashed`, and `files:clear-cache`.

### The Google OAuth client of the desktop app

The desktop app reads the client ID and the client secret from the first of
these places that has both:

1. The variables `X_EDITOR_GOOGLE_CLIENT_ID` and `X_EDITOR_GOOGLE_CLIENT_SECRET` of the process.
2. The file `google-oauth-client.json` in the user data folder of the app, with `client_id` and `client_secret`.
   - macOS: `~/Library/Application Support/@x-editor/desktop/google-oauth-client.json`.
   - Ubuntu: `~/.config/@x-editor/desktop/google-oauth-client.json`.
3. Only for a run from the repository (`pnpm --filter @x-editor/desktop start`): the root `.env` file.

`pnpm install-fleet` writes the file of step 2 on each machine, from the
`.env` file of this Mac. The values go to each machine on stdin. The logs
keep the script and the command line, never the values. Do not print, share,
or commit the file. With no client, **File storage** says so, and the Files
table shows the files but cannot upload.

### The token on Ubuntu with no keyring

Electron `safeStorage` encrypts the token with the Keychain on macOS, and
with GNOME Keyring or KWallet on Ubuntu. On Ubuntu with no keyring, Electron
has only the `basic_text` back end, which uses a fixed key. The app then
keeps the token as plain JSON in the mode-600 file, and **File storage**
says so.

### The login status file

Unit 26B-fix. The desktop app writes `drive-login-status.json` into its user
data folder, with mode 600:

- at the start, with the token check `running`, before the app reads the token,
- after the token check of the start: the app reads the token and makes one authorized Drive call (`about`), with no retry,
- at each change of the login state: Log in, Log out, and a login that Google ends.

The file names the login state, the account, the protection of the token
(`safe-storage` with the back end `keychain` or a Linux keyring, or
`file-permissions`), the mode of the token file, the source of the OAuth
client, the user data folder name, and the result of the token check
(`ok`, `no-token`, `unreadable`, `login-expired`, `network`, `drive-error`, or
`not-configured`). It also keeps the change time of the app at the login, so a
later check can tell that a login of an earlier app works after an update.
The file holds no token, no client id, and no client secret.

`node scripts/check-drive-login.mjs` reads the file on this Mac, `my-mini`,
and `my-linux`, over SSH, and prints one row for each machine:

```sh
node scripts/check-drive-login.mjs
node scripts/check-drive-login.mjs --host my-mini
node scripts/check-drive-login.mjs --local --dir <folder>
```

- It reads the status file, and only the mode and the change time of the token file and of the client file. It never reads their content.
- It changes nothing, and it does not start, quit, or touch the app.
- A token check that runs for more than 2 minutes shows as waiting, for example for a Keychain prompt.
- With no status file, the app is older than unit 26B-fix, or it did not start since the install. The row then says `no` for a missing token file.
- The exit code is 1 only when a machine gives no answer.

### The fake Drive server

`scripts/lib/fake-drive-server.mjs` answers the part of Google that the
desktop Drive client uses: the consent page, the token address, the revoke
address, Drive v3 files, and the resumable upload. Every test runs against
it on a free loopback port. The client sends no revoke. The revoke route
stays, so a test sees a revoke that comes back (`revokedCount`):

- `packages/desktop/tests/drive-files-service.test.ts` runs the whole client under plain Node.
- `pnpm verify-desktop` starts the app with `X_EDITOR_TEST_DRIVE_BASE_URL=http://127.0.0.1:<port>` and fake client values.
  - The app accepts only an `http` address on 127.0.0.1 or localhost with a port in that variable.
  - In a test run, the app never uses the Keychain or the keyring of the user, and opens no Finder window after a download.
  - Unit 26B-fix: `verify-desktop` sets `X_EDITOR_TEST_SAFE_STORAGE=1` and the test key store of Chromium (`--use-mock-keychain` on macOS, `--password-store=basic` on Linux). The token goes through `safeStorage`, and a row makes sure that the token file decrypts with the fixed key of the test key store only. A second row makes sure that the token check after a restart decrypts the token and makes one Drive call.
- Unit 26B-fix: the server models the access rule of `drive.file`. Each file keeps its Cloud project (the OAuth client id) and the login that made it. A token sees only the files of its project, with any login of the same account. A test fails when another project can read a file.
- Unit 26B-fix: an upload into a folder in the Drive trash answers 404 by default. `setTrashedParentMode("accept")` puts the file into the folder, as a trashed file. The answer of real Drive is Not verified, so the tests cover both.

### Check the real Google Drive

`node scripts/verify-drive-files.mjs` runs the desktop Drive client against
your real Google Drive. It uses its own token folder,
`.x-editor-data/verify-drive-files/`, never the token of the app.

1. It reads the OAuth client from the variables or from the root `.env` file.
2. With no saved token, it opens the Google login in your browser. Click **Allow**.
3. It finds or makes the folder `x-editor files`.
4. It uploads one small text file and one small PNG with the resumable upload.
5. It reads the metadata, downloads both files, and compares the bytes. It reads the PNG the way an inline image does, and checks the view address.
6. Unit 26B-fix, with `--second-token-dir`: a second login of the same account, with its own token folder (default `.x-editor-data/verify-drive-files-second/`). Click **Allow** a second time. The second login must find the same folder, download both files with the same bytes, and read the PNG bytes with an empty cache. This is the path of a second machine.
7. Unit 26B-fix: it makes a test folder of its own, moves it to the Drive trash, and uploads one small file into it. An observation row names the answer of Drive (404, or accepted). It deletes both for good.
8. It moves both files to the Drive trash, then deletes both for good. The folder stays.

```sh
node scripts/verify-drive-files.mjs --second-token-dir
node scripts/verify-drive-files.mjs --second-token-dir <folder>
```

The second token folder must differ from the first one. In `--fake` mode the
second login always runs, and a login of another Cloud project must see
neither the folder nor the files.

Each step prints `PASS` or `FAIL`, then a `RESULT:` line. The script never
prints a token or the client secret. Run `node scripts/verify-drive-files.mjs --fake`
to prove the script against the fake Drive server, with no Google account.
`node --test scripts/test/verify-drive-files.test.mjs` runs that proof and
fails if the output holds a fake secret.

## Desktop app

`packages/desktop` wraps the editor in an Electron window. It adds a native
clipboard bridge and a list of hubs that it finds on the LAN. A plain
browser tab cannot do either.

### Run it in development

```sh
pnpm build
pnpm --filter @x-editor/desktop start
```

Set `X_EDITOR_DEV=1` before the second command to load the Vite dev server
(`pnpm dev`, started in another terminal) instead of the built editor.

### Build a package

```sh
pnpm build
pnpm --filter @x-editor/desktop build
pnpm --filter @x-editor/desktop run package
```

- macOS builds a DMG for arm64. Ubuntu builds an AppImage for x64. The output goes to `packages/desktop/release`.
- `electron-builder` needs several hundred MB of free disk space of its own, apart from the editor bundle.
- No code signing is configured. This is a personal project for three known machines, not a public release.
- The app icon is `packages/desktop/build-resources/icon.svg`. The file `icon.png` next to it is the same drawing at 512 x 512 pixels. `electron-builder` makes the macOS and the Linux icons from `icon.png`. On Linux, the window also shows this icon.
- The Linux package holds the desktop entry `x-editor.desktop`, with a name, a comment, and the Office category. `desktopName` in `packages/desktop/package.json` names this file. Electron uses the same name as the window class, so the desktop links the open window to the entry.

### The Settings dialog

The gear at the top of the document list, `Mod+,`, the palette command
**Open settings**, and the connection status open one dialog
(`packages/editor/src/settings/`).

- Each section is one module that returns a `SettingsSection`: an `id`, a `label`, a `render()` function, and an optional `onShow()` function.
- `main.ts` registers the sections in the order of the list:
  - `hub`: the hub controls of the open document (`collab/connection-panel.ts`). Each document session builds them, and `main.ts` attaches them after each switch.
  - `theme`: the synced theme of the open document, the theme picker, and **Left margin** of this machine (unit 27A, `line-numbers/left-margin.ts`, stored in `x-editor.left-margin`).
  - `toolbar`: the order, the hidden buttons, and the floating toolbar of this device (unit 38A, `settings/toolbar-section.ts`). It sits after `page-setup`.
  - `offline`: the same count as the line under the document list.
  - `file-storage`: the Google login of the Files table, the folder, the limit, and the image cache.
  - `visual-issues`: the reports of the visual issue tool, with the open count and **Mark resolved** (unit 34E, `settings/visual-issues-section.ts`). It sits before `shortcuts`, and the desktop app puts `spelling` before it.
  - `shortcuts`: the rows of `settings/shortcut-list.ts`.
  - `about`: the version and the hub state.
- To add a section, write one module and add one `settingsRegistry.register(...)` call in `main.ts`.
- The dialog builds each section once and hides the sections that do not show. A section that changes with the open document needs a bind function, like `theme`.

#### The search box (unit 32C)

A search box sits between the header and the body of the dialog (user choice, 2026-10-15). The dialog shows one section at a time, so the search shows the matches of every section in one list.

- `settings/settings-search-logic.ts` holds the rules, with no DOM code (`tests/settings-search-logic.test.ts`, 32 tests). A section is a list of entries with a kind: `heading`, `row`, `text`, or `note`. `filterSettings(sections, query)` gives, for each entry, whether it shows.
  - The query splits on spaces. Each word must be in the text (`normalizeSearchText`: lower case, no accents, one space between words). The order does not count.
  - A group is a row with the `text` entries that follow it up to the next row (its hint and its label). A `text` entry before the first row of a block is a group of its own.
  - The text of a group for the match is the title of the section, the heading above it, and the group. So `page size` finds **Font size** in **Page setup**.
  - A match of the title of a section shows the whole section. A match of a heading, or of a `note` (the hint of a whole block), shows the whole block under that heading. A row marked `top` (**Reset all**) stands outside the block above it.
  - An entry with `skip` (a row that other code hides) never shows and is never touched.
  - `noResultText`, `resultSummary`, `searchEscapeAction`, and `isFindKey` hold the other rules: the no-result line, the text for a screen reader, Escape (clear, then close), and Cmd+F or Ctrl+F.
- `settings/settings-search.ts` reads the DOM and applies the result. It walks the content of each section: a `div` with no control of its own and no class that ends in `-row` is a wrapper, and its children are walked. Each other child is an entry. It reads the kind from the attribute `data-settings-search` (`text`, `note`, `row`, `section-row`, or `skip`), then from the tag (`h1` to `h6` is a heading, `tr` is a row), then from the controls inside (a control means a row). The text of an entry is its text, the `aria-label` of its parts, and every option of a select. It leaves out an element that has no box and an element with `aria-hidden`.
  - The search hides a row with one class, `x-settings-search-hidden` (`display: none !important`). It never reads or writes `hidden` and `style` of a row. Other code hides rows with those two (the Language row of Spelling on macOS, the buttons of File storage, the warning of the hub toggle). A row that other code hides has no box, so it gets `skip`. Each run first takes the class off every row, then reads the rows, then puts the class on the rows with no match. So a clear gives back every row exactly as it was.
  - A `MutationObserver` on the content of each section runs the search again when a row changes while a query is active (the Language row after the spelling state arrives, the hub controls after a document switch). The observer does not watch `class`, so the class of the search starts no loop.
  - `settings-dialog.ts` owns the `hidden` attribute of each panel (`paint`). With a query, a panel shows when its section has a match, and the list of sections shows only those sections. `onShow` runs only when a section starts to show, because `onShow` changes text, and the observer then runs the search again.
  - Where the dialog needed marks: the "Full width" label (`text`), "Reset all" (`section-row`), and the hints of **Fonts and colors** and **Indent guides** (`note`).
- The box is `type="search"` with `aria-label="Search settings"` and a text size of 16 px, so the iPad does not zoom. WebKit gives its own cross a Tab stop that the page does not reach, so the box has a **Clear** button, and the cross is off.
- Escape clears a box with text, and closes the dialog when the box is empty. A close of the dialog, and an open at a named section, empty the box. A click in the list of sections keeps the text and takes you to the section.
- Cmd+F (Ctrl+F) is a capture listener on the document, so it runs before the find of the editor (a `window` listener) and the find of the browser.
- Tab: `nextFocusIndex` moves the focus on every Tab (it replaces `trapFocusIndex` of unit 26A). Safari does not stop on buttons, so the old rule left the dialog from the last text field, in the build of `9957f09` too.
- `tests/shortcut-list.test.ts` fails when a `*_SHORTCUT` constant of `editor/shortcuts.ts`, or a toolbar button with a shortcut, has no row in the **Keyboard shortcuts** section.

### The command palette

Unit 27A. `Mod+P` opens one list (`packages/editor/src/palette/`): the
commands, then the documents with a title match, then the text matches.
Unit 27B: when the typed text matches a title, the documents come first. A
leading `>` keeps the commands only, and `Mod+Shift+P` opens the list with
`>` typed. The **Search and commands** row at the top of the document list
opens the same list.

- `palette/command-catalog.ts` holds the id, the label, and the key of every command that is not a toolbar command. The toolbar commands come from `toolbar/toolbar-items.ts`.
- A toolbar item with `barless: true` (unit 38A: `theme` and `theme-picker`) is a palette command only. The bar and the floating bar skip it.
- `main.ts` and `workspace/document-session.ts` give a handler for each id of their part through `buildCommands`. A missing handler fails `pnpm typecheck`. A handler of `null` leaves a command out for now, for example **Delete this document** with no document open.
- `palette/feature-registry.ts` lists each feature of the page and the command that reaches it. A control inside a dialog or a table names the command that opens that dialog or table.
- `tests/palette-coverage.test.ts` fails when a feature names no command, when a command of the catalog has no feature, when two commands share a label, or when a `*_SHORTCUT` constant has no command with that key. The two keys that open the list need no command.
- To add a feature, add its command to the catalog or the toolbar, its handler, and its entry in the registry.
- Unit 38F adds four commands to `APP_COMMANDS`: `app:choose-icon`, `app:remove-icon`, `app:open-in-split`, and `app:open-format-guide`. The feature **Status row: the version text next to the connection word** names `app:about`, because the test allows at most 4 `exempt` entries.

### The format guide

Unit 38F, Q-A 34.5. Unit 38H, Q-A 35.3, 36.2 and 36.3. `docs/x-editor-format-guide.md` shows how to write each form in x-editor. Other agents read it to write a fully formatted x-editor file. `AGENTS.md` points at it.

- Layout: the title, a short intro, then six headings (**Text**, **Lists and blocks**, **Columns**, **Pictures and links**, **Math**, **Document**), then the list **Rules for agents** at the end. Each task is a line `To <do X>: <raw markup>`, for example `To change the text color: <span style="color: yellow">yellow text</span>`. In **Source** you see the markup. In **Editor** you see the result.
- A form with more than one line, for example a table, a toggle, columns, or a math block, has a short line `To <do X>:` and then the live block under it. The Source view shows the markup of the block. The hidden markers of the columns show in a short fence of `markdown` under **Columns**, because **Editor** does not show them. The front matter of the theme shows in a fence for the same reason.
- Source of the forms: each task comes from the parsers and the serializer, not from memory (`markdown/color-logic.ts`, `markdown/size-logic.ts`, `markdown/math-logic.ts`, `columns/columns-markdown.ts`, `toggle/toggle-markdown.ts`, `images/image-logic.ts`, `links/document-link.ts`, `tags/`). The real editor writes `*` for a bullet and `***` for a rule, and it pads the cells of a table, so the guide shows those forms.
- Link lines (unit 38I): the guide has the task `To link a picture: [![a fig](blog-figures/fig.png)](https://example.com)`. The form of a document link shows as inline code, because every file keeps that form. A live `[[` or document link does not survive the export.
- Fixed point: the guide equals its own stored text in the real editor. Import the file, switch to **Source**, and the text equals the file (the first guide row of `verify-groups-browser.mjs`). **Export Markdown** writes a document link as text (Unit 27C), so the stored form, which the sync folder keeps, is the proof and not the export.
- The document makes itself (unit 38H). The app checks after each start, once the index connection is **synced** (`startFormatGuideKeeper` in `main.ts`). The pure rules are in `guide/guide-seed-logic.ts` (`decideGuideSeed`, `decideGuideUpdate`, `ownsClaim`). The state is in `documents/guide-state.ts`.
  - Seed rule: the index must be **synced**. Offline, the app seeds nothing, so two offline Macs do not make two guides. If the synced index has no guide (`findFormatGuide`) and the flag `seeded` is not set, the app makes the document with the id `x-editor-format-guide` in **Ungrouped**. The sidebar, the other Macs, the iPad, and the sync folder (`x-editor format guide.md` at the top) get it like any document.
  - The flag: the Yjs map `guide` of the index document holds flat keys `seeded`, `textHash`, `exportHash`, `claimHash`, and `claimToken`. `seedGuideEntry` writes the document entry and the flags in one transaction. A user who deletes the guide keeps `seeded`, so the app never makes it again. An older build ignores the map and passes it through.
  - Adopt rule: a guide that exists with no flag (made by the command of unit 38F) gets only the flag `seeded`. The app never changes its text.
  - Same text on every Mac: the Yjs client id of the seed comes from the hash of the bundled text (`guideClientId`). Two Macs that seed at the same moment make the same update, so Yjs merges them with no doubled text. The entry key is the fixed id, so the index holds one entry.
  - Update rule: when the bundled text changes in a new build, the app replaces the text only if the user did not edit it. It compares the hash of the current Export Markdown with `exportHash`, the hash that the app stored after its own write. If they differ, the user edited the text, and the app only records the new `textHash`. The check runs once for each bundled text.
  - One writer: a Mac writes `claimHash` and a `claimToken` in the index, waits 1.5 s (`GUIDE_CLAIM_SETTLE_MS`), and writes the text only if its token won. The hub saves a version of the room first (`saveVersionOnHub`). If the save fails, the app leaves the text. The change is one Yjs diff (`applyMarkdown` of the folder converter), never a new fragment.
  - Hash: `hashText` is a pure 53-bit hash in 14 hex characters, because `crypto.subtle` is missing on a plain http page.
  - Test switch: a Playwright or Electron test run has `navigator.webdriver` set, and the app seeds nothing, so the other scripts keep their row counts. A test sets `localStorage["x-editor.guide-seed"]` to `on` to seed anyway, or to `off` to never seed. A normal start has neither, and the app seeds.
- Command: **Open the format guide** (`app:open-format-guide`, `openFormatGuide` in `main.ts`) waits for a running check, then opens the guide (`findFormatGuide` finds it by the id, then by the title `x-editor format guide`). If the guide is missing and `seeded` is set, the user deleted it, and the hub refuses the old room id for good (ADR decision 9). The command then makes a new document with a new id and `formerIds` `["x-editor-format-guide"]`, so a link to the old id still works. If the guide is missing and the flag is not set (offline, before the first sync), it makes the document with the fixed id.
- Known limits: a guide deleted before unit 38H has no flag. The app seeds it again, but the hub refuses the old room id, so this copy does not sync. Delete it and run the command. The command makes a working copy. A guide that the 38F command made (adopted) never gets a new text.
- Tests: `tests/format-guide.test.ts` (34, one more in unit 38I) reads the file, the headings, the rule that each line is a `To` line or the live block of one, the front matter, the 15 theme names, the sizes, the 9 colors, the nesting order, the markers of columns, the attributes of `<img>`, the dollar rules, the tags, the prose rules of the guide (no semicolon, no em-dash, no contraction, no `should`, `may`, `might`, `could`, or `would`, and at most 25 words in a sentence), the standalone remark idempotency, and `findFormatGuide`. `tests/guide-seed-logic.test.ts` (21) covers the switch, the hash vectors, the client id, and the two decision tables. `tests/guide-state.test.ts` (19) covers the one transaction, a second seed that keeps the entry, the flag after a delete, the claim, an older build, and the fixed client id on bare `Y.Doc` objects. The standalone `markdown/pipeline.ts` is not the editor serializer, so the byte-for-byte proof stays in the browser row.
- Rows: `verify-groups-browser.mjs` has 9 guide rows (`--guide-only` runs only them): the hash vectors, a fresh client that gets the guide row with no command and a Source text that equals the file, a second client with no second guide, two clients that seed at the same moment (a Playwright `routeWebSocket` gate holds the index answers), a deleted guide that does not come back, the command after a delete, an edited guide that a new bundled text does not replace, an unedited guide that it replaces, and no console error. `verify-folder-desktop.mjs` has 3 guide rows and a safety row (`--guide-only`): the temp sync folder holds `x-editor format guide.md` with the bundled text after the first sync, a second start makes no second file, and no console error.
  - Unit 38I: the fresh client row also needs the inline code of the document link form, no live document link, and one live linked picture.

### Line numbers and the left margin

Unit 27A. The numbers of the document (`line-numbers/block-gutter.ts`) sit
in the left padding of `.ProseMirror`, 8 px left of the text
(`NUMBER_TEXT_GAP_PX`). The block handle of Crepe moves left of the numbers
through its `getOffset` (`blockHandleOffset` in `line-numbers-logic.ts`).

- Normal keeps the 88 px (5.5rem) padding, with the numbers on or off, so the text does not move. The handle then reaches into the 16 px side padding of the column. With 1000 blocks or more, it reaches about 5 px past it (a calculation, with no measurement).
- Minimal makes the padding as wide as the numbers (`--x-text-inset` and `--x-gutter-digits` in `line-numbers.css`), or 1.5rem with the numbers off. The two buttons of the handle stack, and the handle shows over the numbers.
- The number of the cursor block has the class `is-current` and the text colour. The other numbers use a 65% mix of the text colour and the background, because some themes give the muted colour the same value as the text colour.

The desktop app sets its own app menu (`packages/desktop/src/main/app-menu.ts`).

- On macOS, **Settings…** sits in the app menu with `Cmd+,`.
- On Ubuntu, **Settings…** sits in the File menu with `Ctrl+,`.
- The item sends `menu:open-settings` to the page through the preload bridge `window.xEditorHostMenu`.
- The menu keeps the Edit, View, and Window menus of the default Electron menu. It has no Help menu.

### The iPad web app

ADR 0001, Decision 11, holds the reasons. The parts:

- `packages/hub/src/web-app/`:
  - `static-files.ts`: the path rules, the file list of the app shell, the build id, the tags that the hub adds to `index.html`, and the manifest.
  - `service-worker.ts`: the text of `sw.js`, with the build id and the file list. Unit 27A: it keeps each image of `/files/image/<id>` in the cache `x-editor-images`, cache first, up to 200 MB, and drops the oldest image first. It never caches an answer with `x-editor-placeholder`, a download, the status, an upload, a remove, or a restore.
  - `web-app-files.ts`: serves the shell on the TLS listener, with a Content-Security-Policy on the page. Since unit 37D its `img-src` lists `https:` (see "Remote pictures" in the Web view section).
  - `setup-page.ts`: `/ipad-setup` and `/ipad-setup/x-editor-ca.crt` on both listeners.
  - `web-app-origins.ts`: the names of the certificate, and one origin for each name.
- `startWebApp` and `stopWebApp` of `packages/hub/src/server.ts`: the TLS listener with its own WebSocket server. It shares the rooms and the routes of the plain listener.
- `packages/desktop/src/main/web-app/`:
  - `web-app-tls.ts`: reads and checks `cert.pem`, `key.pem`, and `ca.pem` in `<userData>/ipad-tls/`. The key file must have no access for other users.
  - `hub-file-routes.ts`: `/files/status`, `/files/upload`, `/files/download/<id>`, and `/files/image/<id>`, with the Drive client of the desktop app. Unit 27A: `POST /files/remove/<id>` and `POST /files/restore/<id>` move a file to the Drive trash and back, for Remove and its Undo on the iPad. The origin rule of the hub applies to them, like every POST. The picture that names why an image did not load has the header `x-editor-placeholder: 1`.
- `InProcessHubController` (`packages/desktop/src/main/in-process-hub.ts`) starts the TLS listener after the hub, and puts its state into the hub state of Settings.
- `packages/editor/src/web-app/`:
  - `web-app-mode.ts`: reads the marker tag, stores the hub address of the page, puts the Files bridge of the hub on `window`, and registers the service worker.
  - `hub-files-bridge.ts`: upload with `XMLHttpRequest` and progress, download, the image address, and the File storage state of the hub machine.
- `packages/editor/public/icons/`: the app icon with the blue tile on the whole square, at 180, 192, and 512 pixels, made from `packages/desktop/build-resources/icon.svg`.

Make the certificate on the Mac that acts as hub:

```sh
node scripts/ipad-cert.mjs --user-data-dir "$HOME/Library/Application Support/@x-editor/desktop"
```

- `--dest <folder>` writes the three files into that folder instead. `--caroot <folder>` uses another mkcert CA folder. A test always passes both, with temporary folders.
- The tool refuses a destination folder inside the repository.
- Unit 27A: the tool refuses a mkcert CAROOT inside the repository, from `--caroot`, the `CAROOT` variable, or `mkcert -CAROOT`, before mkcert can write a CA there. The message names the safe folder and the command to run.
- Unit 27A: on macOS, when `XDG_DATA_HOME` points inside the repository and no CAROOT is set, the tool passes `CAROOT="$HOME/Library/Application Support/mkcert"`, the CAROOT of a normal Terminal. WHY: opencode sets `XDG_DATA_HOME` to `.opencode-workspace/data`, and mkcert once made its CA there.
- The tool prints the end date, the number of days (823 with mkcert 1.4.4), and the SHA-256 fingerprint of the CA. It never prints a key.
- Then turn **Act as hub** off and on.

| Variable | Meaning |
|---|---|
| `X_EDITOR_WEBAPP_PORT` | The port of the TLS listener. The default is 17018. Only `verify-desktop` sets it, to a free port. |
| `X_EDITOR_WEBAPP_TLS_DIR` | The certificate folder. The default is `ipad-tls` in the `userData` folder. Only `verify-desktop` sets it, to a temporary folder. |

### Test runs stay in the background (unit 34F)

A desktop check must not take the window focus of the user. The test app has no Dock icon and opens its windows without focus.

- The test switch is `X_EDITOR_TEST_BACKGROUND=1`.
  - Only a test sets it. Each script that starts the app calls `backgroundEnv` in `scripts/lib/desktop-launch.mjs`.
  - The exact value `1` turns it on. A normal start never sets it, so the real app shows and focuses its windows as before.
  - The launch check of `install-fleet` sets it too.
- One rule shows every window: `presentWindow` in `packages/desktop/src/main/window-present.ts`.
  - `background-electron.ts` holds the Electron calls. The rule file holds the logic, so a unit test runs it with a fake window.
  - With no switch, a request restores a minimized window when it asks for that, calls `show()`, and calls `focus()` when it asks for that.
  - With the switch, the app does these steps:
    - On macOS it sets the activation policy `accessory` before the first window. The app has no Dock icon and never becomes the active app.
    - It restores a minimized window, and it shows each window with `showInactive()`. It never calls `show()` or `focus()`.
    - It keeps a link for the system in the log and opens nothing, because the link would open another app in front.
  - A unit test fails when a file in `src/main` other than the rule calls `show`, `showInactive`, `focus`, `moveTop`, `app.focus`, or `restore`.
- A background run keeps the requests of the app in `globalThis.__xEditorBackground`:
  - `policy` is the activation policy, or `null`.
  - `presents` has one entry for each request: `reason` (`ready-to-show`, `load-failed`, or `show-main-window`), `focus`, `restore`, and `minimizedBefore`.
  - `externalOpens` has the links that the app kept.
- The second start with a .md path asks for the front twice: once for the `second-instance` event and once for the import. Each request asks for `focus` and `restore`.
- Playwright sends keys and mouse events to the page over CDP. They work on a window that has no system focus. The rows of `verify-desktop` need no change for that.
- Ubuntu uses `showInactive()` too. It has no Dock policy. This is not tested, because `my-linux` was off.
- The start flag of the install restart (unit 35A):
  - Observation: a real `pnpm install-fleet --host local --restart` under the sampler showed the installed app in front for 6 of 22 samples, although the start used `open -g`.
  - Cause: `BrowserWindow.show()` makes the app the active app on macOS, and the first show of the first window called it.
  - Fix: the macOS start script runs `open -g <app> --args --x-editor-background-start`. The flag name is `QUIET_START_FLAG` in `window-present.ts`.
  - With the flag, the first show (`ready-to-show` or `load-failed`) uses `showInactive()`. `QuietStart` gives this once.
  - A Dock click, a second start with a .md file, and the menu use `show-main-window`. They behave as before, so the user can bring the app to the front.
  - A start with no flag is unchanged. A test run keeps its own switch.
  - Ubuntu gets no flag. It keeps its command, because the AppImage was not tested with a flag.

Read the frontmost app of the user on macOS with `scripts/lib/frontmost-app.mjs`:

- It uses `lsappinfo front`. That needs no Automation permission. `osascript` with System Events also works on this Mac, but it can ask for a permission.
- `lsappinfo list` gives the type of each app. `Foreground` has a Dock icon, and `UIElement` has none.
- To sample the frontmost app during a long run, give the command after `--`:

```sh
node scripts/lib/frontmost-app.mjs --log <file> --every 2000 -- node scripts/verify-desktop.mjs
```

- The last line counts the samples that showed the test Electron (the goal is 0) and the samples that showed the installed x-editor app (you can work in it).

The rows of `verify-desktop` that need the front:

- The second start with a .md path checks the window state (visible, not minimized, one window) and that the app asked to show it with focus and restore. It cannot check the real focus, because a background run never takes it.
- `runRenameFocusLossCheck` blurs and focuses the window through Electron. That works with no system focus, and the row passes.

Measured on this Mac after unit 34F:

- The full `pnpm verify-desktop` gave 162 passed and 0 failed. The sampler took 75 samples in 150 s, and none showed the test Electron.
- `verify-folder-desktop` gave 37 passed and 0 failed with 51 samples and none on the test Electron.

### The version

The version of the app comes from the `version` field of each package. The
**About** section of Settings shows the version of
`packages/editor/package.json` and the hub state. The command palette entry
**About x-editor** opens Settings at that section. The macOS bundle and the
AppImage file name take the version of `packages/desktop/package.json`. Set
the same version in all four packages.

## Checks

Run these three on every change:

```sh
pnpm typecheck
pnpm test
pnpm build
```

The unit tests after units 38I and 38K: 3637 tests on this Mac (sync 37, editor 2398, hub 486, desktop 716). Unit 38I adds 24 editor tests. Unit 38K adds 65 editor tests, 29 hub tests and 44 desktop tests. The unit tests after unit 38J alone: 3475 tests on this Mac (sync 37, editor 2309, hub 457, desktop 672). Unit 38J adds 65 editor tests and 7 desktop tests (the status path, the row tint, the fold heading). The unit tests after unit 38H: 3403 tests on this Mac (sync 37, editor 2244, hub 457, desktop 665). Unit 38H adds 42 editor tests: `tests/guide-seed-logic.test.ts` 21, `tests/guide-state.test.ts` 19, and 2 more in `tests/format-guide.test.ts` (33 now, 31 before, rewritten for the `To` lines). The unit tests after unit 38G: 3361 tests on this Mac (sync 37, editor 2202, hub 457, desktop 665). Unit 38G adds 5 hub tests in `tests/visual-issues.test.ts` (one for each view mode and one that compares the hub list with the editor labels). The unit tests after units 38D, 38E and 38F: 3356 tests on this Mac (sync 37, editor 2202, hub 452, desktop 665). Unit 38E adds 46 editor tests (`tests/math-repair.test.ts` 28, `tests/math-repair-flow.test.ts` 18). The unit tests after unit 38F alone: 3310 tests on this Mac (sync 37, editor 2156, hub 452, desktop 665). Unit 38F adds 79 editor tests: `format-guide` 31, `icon-field` 15, `item-icon-logic` 14, `sidebar-rail-css` 10, 4 new in `split-logic`, 3 new in `connection-status`, and 1 new each in `row-menu-logic` and `sidebar-sections`. The unit tests after unit 38C: 3231 tests on this Mac (sync 37, editor 2077, hub 452, desktop 665). Unit 38C adds 90 editor tests: `split-logic` 35, `toolbar-pane-routing` 13, `toolbar-layout` 7 new, `split-prefs` 5, `room-pool` 6, `yjs-undo-bridge` 5, `split-two-panes-sync` 6 (one `Y.Doc` with two panes, two `Y.Doc` with concurrent edits, no doubled text), `open-rooms` 5, `pane-gates` 6, and `switch-queue` 2. The unit tests after units 38A and 38B: 3141 tests on this Mac (sync 37, editor 1987, hub 452, desktop 665). Unit 38A adds 64 editor tests and unit 38B adds 59. The unit tests after unit 35E: 3018 tests on this Mac (sync 37, editor 1864, hub 452, desktop 665). Unit 35E adds 89 desktop tests: `markdown-pictures` 58 (the key rule and the forms), `folder-pictures` 14 (the index of the `.md` files), `picture-sync` 9 (the merge of page keys and folder keys), and `folder-link-picture` 8 (the listener of the service). The unit tests after units 37A, 37B, 37C and 37D: 2929 tests on this Mac (sync 37, editor 1864, hub 452, desktop 576). The https picture rule and the formula label of unit 37D add 22 tests: 7 desktop (`window-csp`), 1 hub (`web-app-listener`), and 14 editor (`web-math` 13 for the label and `image-csp-guard` 1). Before them, unit 37D stood at 2907 tests (sync 37, editor 1850, hub 451, desktop 569). Unit 37D adds 65 editor tests (`web-math` 44 for the tokenizer, `renderMathNode`, the formula allowlist, the page, and the export style, and `column-line-style` 21 for the muted line color of the 14 themes). The unit tests after units 37A, 37B and 37C: 2842 tests on this Mac (sync 37, editor 1785, hub 451, desktop 569). Unit 37A adds 81 editor tests (`web-tree` 22, `web-render` 26 plus 1 for the size node, `web-export` 27, `host-html-bridge` 6) and 24 desktop tests (`html-export`). Units 37B and 37C add 76 editor tests (`size-markdown` 33, `size-commands` 16, `math-markdown` 27). The unit tests after units 36A and 36B: 2661 tests on this Mac (sync 37, editor 1628, hub 451, desktop 545). Unit 36A adds 79 editor tests (`tests/columns-markdown.test.ts` 20, `columns-commands.test.ts` 35, `columns-logic.test.ts` 18, `columns-sync.test.ts` 5, and 1 in `caret-map.test.ts`). The unit tests after unit 36B alone: 2582 tests on this Mac (sync 37, editor 1549, hub 451, desktop 545). Unit 36B adds 95 tests: 69 editor tests (`tests/image-markdown.test.ts` and `tests/image-logic.test.ts` for the caption, the alignment, the link, and the tags that stay HTML, `tests/image-menu-logic.test.ts` 14, `tests/image-crop-logic.test.ts` 13, `tests/host-images-bridge.test.ts` 5, `tests/picture-context.test.ts` 4 for `keyFor`, and `tests/image-csp-guard.test.ts` 2) and 26 desktop tests (`tests/picture-actions-rules.test.ts` 8 and `tests/picture-actions.test.ts` 18 for the read, the real path, the crop names, and the replace). The unit tests after unit 35D: 2487 tests on this Mac (sync 37, editor 1480, hub 451, desktop 519). Unit 35D adds 46 tests: 37 editor tests (`tests/picture-path.test.ts` 19 new: 12 for `resolvePictureCandidates` with the top, a group, a group to a group, `..`, the refusals, and the 35A `images/` form, and 7 for `pickPictureKey`, and `tests/picture-context.test.ts` 18 new: 11 for the desktop answer and 7 for the web poll, with a near file that wins, a file that appears later, a failed answer, and a move) and 9 desktop tests (`tests/picture-sync.test.ts` 8 new with a real hub and two Macs: the answer of present keys, a top file sent to the hub, a second Mac that gets the hub copy at the top key and makes no group folder, both files kept apart, a near file that appears and goes, and a hub that never answers, and `tests/picture-rules.test.ts` 1 new for the cap of 400). The unit tests after unit 34G: 2427 tests on this Mac (sync 37, editor 1429, hub 451, desktop 510). Unit 34G adds 25 tests: 14 editor tests (`tests/folder-group-join.test.ts`: the name key, the folder group id, the join of a user group, the merge rule, user-made duplicates kept apart, two machines that converge on one group, and the change runner) and 11 desktop tests (`tests/folder-group-join.test.ts`: 7 tests of `adoptGroupFolders` and 4 service tests, a join with no second folder, a new folder with no group name, a merged group that keeps its folder and files, and user-made duplicates that keep `Notes 2`). The unit tests after unit 35C: 2402 tests on this Mac (sync 37, editor 1415, hub 451, desktop 499). Unit 35C adds 181 tests: 43 hub tests (`tests/pictures.test.ts`: the key vectors, the routes with 201, 200, a replace, 403, 413, 404, 400, and 409, a raw path escape, a link inside the store, and no temp file left), 68 editor tests (`tests/picture-path.test.ts` 36, with the same key vectors as the hub, `picture-context.test.ts` 20, and `picture-markdown.test.ts` 12 for the byte for byte save of each path form), and 70 desktop tests (`tests/picture-rules.test.ts` 20, `picture-files.test.ts` 15, `picture-store.test.ts` 5, `picture-scheme.test.ts` 5, `picture-sync.test.ts` 19 with a real hub and two Macs, and `folder-link-picture.test.ts` 6). The unit tests after unit 34D: 2221 tests on this Mac (sync 37, editor 1347, hub 408, desktop 429). Unit 34D adds 31 tests: 10 hub tests (`tests/deleted-room-guard.test.ts`: the snapshot rule, a text-only removal, an old client with only the vector, a bad snapshot, the 4 MiB cap, and `tests/trash.test.ts`: the color tag in the trash item and the restore answer, an unknown tag), 11 editor tests (`tests/hub-delete-queue.test.ts`, `hub-trash.test.ts`, `color-tag.test.ts`, `folder-section.test.ts`), and 10 desktop tests (`tests/hub-room-delete.test.ts`: the snapshot cap and the color tag, `opened-service.test.ts` and `opened-store.test.ts`: the backup). The unit tests after unit 35B: 2190 tests on this Mac (sync 37, editor 1336, hub 398, desktop 419). Unit 35B adds 130 tests net: 13 sync tests, 51 editor tests (57 new and 6 old tests removed), and 66 desktop tests. The sync tests are in `tests/local-only-room.test.ts` (13: a local-only room opens no socket with an option address, a stored address, `setHubUrl`, or `connect`, writes nothing to storage, and is refused by `pullFromHub` and `replicateRoom`, and a normal room is the control). The editor tests are in `tests/opened-writer.test.ts` (13, the 2 s timer and the dirty flag), `opened-changes.test.ts` (8), `opened-merge.test.ts` (6, the empty document, a same-part conflict with the document text first), `opened-convert.test.ts` (9, the order of steps and the rollback), `opened-state.test.ts` (8), `host-opened-bridge.test.ts` (7), and `empty-document.test.ts` (6). The 6 removed tests belonged to `file-transfer/opened-files.ts`. The desktop tests are in `tests/opened-service.test.ts` (46: open and the same file again, the write rules, the skip rule for a changed file, the gone-file rule, the scan, a merge that writes only after an edit, `convert`, `remove`, and the base after `noteExport`), `opened-store.test.ts` (7), `opened-messages.test.ts` (4), `opened-watch.test.ts` (6), and 3 new tests in `opened-file.test.ts`. The unit tests after unit 35A: 2060 tests on this Mac (sync 24, editor 1285, hub 398, desktop 353). Unit 35A adds 119 tests: 66 editor tests (`tests/image-markdown.test.ts`, `image-logic.test.ts`, `file-link.test.ts`, `image-visibility.test.ts`, and `image-host-sync.test.ts`: the plain and the `<img width>` round trip, the strict read, 13 tags that stay HTML text, the width rules, the path encoding, the hidden keys, and the host sync, and `image-drop.test.ts`: 12 tests for the rule that each file that cannot be added gives one message and adds nothing), 17 hub tests in `tests/images.test.ts` (create, read, list, the 403, 404, 409, 413, 400 answers, and the temp file and rename), and 36 desktop tests (`tests/file-link-rules.test.ts`, `image-scheme.test.ts`, `local-images.test.ts`, and `image-sync.test.ts` with a real hub and two Macs, the new View menu tests in `app-menu.test.ts`, 7 tests in `window-present.test.ts` for the start flag, and 2 in `background-scripts.test.ts`). The unit tests after unit 34F: 1941 tests on this Mac (sync 24, editor 1219, hub 381, desktop 317). Unit 34F adds 30 desktop tests: 12 in `tests/window-present.test.ts` (the switch value, the policy, the real calls of the rule, the background calls and the log, and the scan of `src/main` for a direct call) and 18 in `tests/background-scripts.test.ts` (`backgroundEnv`, the `lsappinfo` parsers, the frontmost reader and the sampler, `open -g` in the macOS start script, the Ubuntu start script, and the switch in the launch check). The unit tests after unit 34C-2: 1911 tests on this Mac (sync 24, editor 1219, hub 381, desktop 287). Unit 34C-2 adds 69 tests: 51 desktop tests in `tests/folder-scan.test.ts` (24, the names, the title rule, the scan findings, the delete delay, and the 2 MB and UTF-8 reasons), `tests/folder-link-finder.test.ts` (19, own writes, an edit with its base, a rename, a move, a delete, an add, a new folder, a folder rename and delete, the left-alone files, the outcomes, a skipped file of 34C-1, changes while closed, and the first link), `tests/folder-watch.test.ts` (5, the first scan, the debounce, the second scan of a delete, the 30 s scan, and a new root), and 3 new tests in `tests/folder-link-messages.test.ts` (the change messages), and 18 editor tests in `tests/folder-merge.test.ts` (6, the merge with and without a base, and the same-part conflict) and `tests/folder-changes.test.ts` (12, the order of each change, the outcomes, and the change reader). The unit tests after unit 34C-1: 1842 tests on this Mac (sync 24, editor 1201, hub 381, desktop 236). Unit 34C-1 adds 77 tests: 49 desktop tests in `tests/folder-plan.test.ts` (18, the name rule, the ` 2` rule, the order, a user file at a name, and the safe paths), `tests/folder-link-service.test.ts` (26, the first link, the writes, a rename, a move, a group rename, the trash, the skip of a changed file, a user file, a missing folder, **Change...**, and **Show in Finder**), and `tests/folder-link-messages.test.ts` (5, the message checks and caps), and 28 editor tests in `tests/folder-writer.test.ts` (15, the layout delay, the 2 s write, the flush, and the limit), `tests/folder-section.test.ts` (9, the note, the skipped heading, the search words, and the bridge readers), and 4 new tests in `tests/row-menu-logic.test.ts` (the **Show in Finder** item and its label). The unit tests after unit 34E: 1765 tests on this Mac (sync 24, editor 1173, hub 381, desktop 187). Unit 34E adds 65 tests: 24 hub tests in `tests/visual-issues.test.ts` (the routes, the limits, the origin guard, and the temp folder and rename), 34 editor tests in `tests/visual-issue-logic.test.ts` (23, the area rule, the shrink steps, the comment rule, the list order, and the report fields) and `tests/hub-visual-issues.test.ts` (11, the client of the routes), and 7 desktop tests in `tests/hub-visual-issues.test.ts` (the bridges against a real hub, and the size cap). Before unit 34E there were 1700 tests (editor 1139, hub 357, desktop 180). Unit 34B adds 63 editor tests in 4 new files and 2 changed files: `tests/row-menu-logic.test.ts` (the menu items, the colors, the winning tint, the position, the key moves, the long press numbers, and the close on a scroll), `tests/color-tag.test.ts` (the validator, a set and a clear, the sync, an older build that renames, and the restore), `tests/group-delete.test.ts` (10 tests: every document of a group goes to Trash, the open document last, a failed delete, and a restore into **Ungrouped** when its group is gone), `tests/sidebar-tint-css.test.ts` (the text contrast on every tint in 14 themes, and the CSS rules for the widths, the one-line row, and the touch callout), and a new title text in `tests/sidebar-sections.test.ts` and `tests/document-groups.test.ts`. Unit 34A adds 14 editor tests in `tests/start-wait.test.ts`: 4 for `shouldWaitForHubAtStart` and 10 for `resolveStartRoom`. Unit 33A added 14 editor tests: 10 for `toggleTitleShiftEnter` in `tests/toggle-commands.test.ts` and 4 for the Enter row of Settings and its search in `tests/shortcut-list.test.ts`. The hub test of the real mkcert runs only on a machine with `/opt/homebrew/bin/mkcert`, so the other machines skip 1.

### Flaky rows (unit 38D)

Five rows failed once and passed on a rerun. Unit 38D changed the test scripts only. No app code changed. Each row now waits for the state that it needs, and it fails with a clear message when the state never comes.

- Flags of `scripts/verify-desktop.mjs`:
  - `--only=runColorChecks,runSpellcheckChecks` runs `runChecks` and the named steps only. It skips the restart rows. A step can need an earlier step, for example the hub rows need `runHubConnectCheck`.
  - `--skip-build` skips the editor build and the desktop build.
  - Use these flags to loop one row. A release check still runs the whole script.
- Row **Colored text** (`selectWordInEditor` in `verify-desktop.mjs`):
  - Observation: two logs (units 34C-2 and 34A) show a selection that stayed a caret for 5 seconds. The words after it colored fine.
  - Inference: the editor wrote its own caret after the script set the range, and nothing set the range again.
  - Rule: set the range, and set it again each time the selection is not the word or the editor has no focus. The word must stay selected for 300 ms within 5 seconds. The evidence line `selection sets (word:times)` counts the sets.
- Row **Spelling, a click on the first suggestion** (`runSpellcheckChecks`):
  - Observation: the log of unit 38C shows the right menu (word `wrongg`, 3 suggestions) and a caret at offset 34 after 3044 ms, so the right-click did not select the word.
  - Inference: the page put back its own caret after the right-click.
  - Rule: wait until the selection is `wrongg` for 300 ms. If it is not, right-click the word again, at most 3 tries. Then click the first suggestion. The evidence line `selection tries` lists each try.
- Step `reopenRoom` (it is a helper at the end of most steps, not one row):
  - Observation: the only log (unit 34E) shows `element is not visible` for 30 seconds. The cause of the hidden row is not proved.
  - Rule: wait 5 seconds for the row. If it stays hidden, write the evidence, leave focus mode, open a collapsed sidebar, and unfold a folded section that holds the row. Then wait again, at most 3 tries. After the click, wait 5 seconds until the room in the address is the wanted room, and click again if it is not. The old code ignored a wrong room.
- Row **WebKit tap on Background Green** (`scripts/verify-colors-browser.mjs`):
  - Observation: no failure log exists, so the cause is not known.
  - Inference: a caret that the script set with a fixed 200 ms sleep was not yet read by the editor, so the tap colored another block.
  - Rule: `selectWord` and `caretAtEnd` use `holdSelection`. It sets the range again when the selection is lost, and it needs the selection for 300 ms within 5 seconds. The Green row fails when a caret is not placed, and it waits for the result instead of a fixed sleep.
- Row **Heading menu** (`scripts/verify-toolbar-browser.mjs`):
  - Observation: one log (unit 38C) shows the button `H2` and a caret in an `H2` after Enter. The new heading holds more text after the caret, because `Mod+End` stops at the end of a visual line.
  - Inference: Enter came before the editor read the caret that End set, so Enter split the heading.
  - Rule: `holdState` waits for the state before each key. After the pick: two `h2`, the button reads `H2`, the menu is closed, and the caret is in the new heading. After End: the caret is at the end of the heading text. After Enter: the button reads the paragraph sign.
- Proof: 5 full runs of `verify-desktop.mjs` (162 passed, 0 failed each), 5 runs of `verify-colors-browser.mjs` (38 passed), and 5 runs of `verify-toolbar-browser.mjs` (28 passed).
  - In the 5 runs of `verify-desktop.mjs`, each word was set once and the Spelling row needed try 1 only.
  - No failure of an old script was reproduced. The old toolbar script passed 11 of 11 runs, and 30 loops of the heading row under heavy load.
  - The fixes follow the evidence in the old logs and the rule "wait for the state". A future failure will show its evidence lines.

### Checks in a real browser

Each script does these steps:

1. Build the editor, and serve the build with `vite preview` on a loopback port.
2. Start a test hub on a free port (never 17017), with Drive off and a temporary data folder.
3. Drive headless Chromium with Playwright.
4. Print one line for each check, then a `RESULT:` line.

- `node scripts/verify-settings-browser.mjs` checks the Settings dialog (45 rows). Unit 34C-1 adds one row: the browser has no folder bridge and no **Folder** section. It opens the dialog with the gear, with `Mod+,`, with the connection status, and with **About x-editor**. It connects and disconnects, changes the theme, and checks the focus trap, every theme, and a 480 pixel window. Unit 32C: it checks the search box in Chromium and in WebKit with the `iPad Pro 11` profile (touch, portrait): its place and label, the rules of the match (any order, case, accents, a hint and a label, a heading, a title, the keys of a shortcut), the no-result line, Escape twice, Cmd+F from three places with the find panel closed, the rows that other code hides (a snapshot of every element before and after a clear), the toolbar theme list while a machine Color theme hides it, the Page setup slider while a query is active, 16 Tab stops, typing with no editor shortcut, a close and an open at a named section, and a 480 pixel window. Unit 33A: it checks the row **Enter in a toggle title: go into the toggle** in the Keyboard shortcuts list, and the search that finds it with `toggle enter`, `ENTER Toggle`, `toggle title`, and `go into`, in Chromium and in WebKit. It saves one screenshot of each. Pass `--out <dir>` for the folder.
- `node scripts/verify-trash-browser.mjs` checks the Trash dialog. It also proves that **Undo** leaves no copy in the trash. It also proves that a delete while the page is disconnected keeps a document that another client changed later. Since Unit 34B it opens the row menu (`.x-sidebar-item-menu`) and clicks **Delete**, because the row buttons are gone. Unit 34D adds 2 rows (11 rows). In the first row, a second client only removes text while the page is disconnected, and the hub keeps the room. The second row restores a document with a color tag from the Trash and checks the tint after a reload. `--screenshots <dir>` saves `trash-restore-color-tag.png`.
- `node scripts/verify-files-browser.mjs` checks the Files table in the browser build. It writes rows to the hub as another machine, and checks the table, Insert, the chips, the Markdown export, a plain click and a Cmd+click on a chip, Copy link, Open in browser, and the messages that name the desktop app. Unit 26B-fix: it also writes two uploading rows of other machines, and makes sure that the row with no progress for 20 minutes shows as stalled and the fresh row does not. A Playwright route answers every request to `drive.google.com`, so no request leaves the machine.
- `node scripts/verify-offline-browser.mjs` checks the offline copy and the full-text search of quick open. It also measures a first copy of 200 documents of mixed size and the time of one search.
- `node scripts/verify-ipad-browser.mjs` checks the iPad web app in Playwright WebKit with the `iPad Pro 11` profile. It does not use `vite preview`. It makes a certificate with the real mkcert and a temporary CAROOT, starts the hub of `packages/hub/dist` with the TLS listener on free ports, and the Files routes of `packages/desktop/dist` with the fake Drive server. Unit 38J adds one row (22 rows): the status line shows the path that the sync folder gives the document. It checks the trust chain in Node, the page over `https`, the manifest and the service worker, sync over `wss`, an upload through the hub, Download, Insert with the image, the 100 MB check, a reload with the hub stopped, and the offline copy of a document of another machine. Unit 27A adds the palette from the sidebar row with a tap, Remove and Undo through the hub, and the image after a reload with the hub stopped. Unit 34A adds one row: a fresh profile of the web app, in WebKit with the iPad profile and in Chromium, against a hub that already holds documents, makes no extra `Untitled` document and adds no document to the hub. Unit 34B adds one row for the long press: a short touch and a move of 20 px do not open the row menu, a hold of 0.5 s opens it with the items of a document (since Unit 38F: Pin, Mark as template, Rename, Color tag, Choose icon, Open in split view, Delete), a real tap on the row only opens the document, and a real tap on the **...** button opens the menu. Unit 34E adds one row: the iPad web app shows the round visual issue button, and a report that the page posts from its own origin reaches the hub over `https` (the list, the one report, the PNG, and the two files in the data folder, 18 rows). Unit 35C adds one row (19 rows): the page shows `blog-figures/fig.png` and `<blog-figures/fig (ink).png>` from the hub over `https`, refuses `../secret.png` with the broken box, and keeps the three paths in the source. Unit 35D adds one row (20 rows): a document that moves into the group `BLOGPOST` keeps the top-level pictures within 6 s, a same-name file next to the document wins, and `../../outside.png` stays refused. Playwright WebKit cannot hold a finger, so the row sends touch pointer events with `dispatchEvent`. A real finger on a real iPad is not tested. `--out <dir>` saves `menu-ipad-longpress-webkit.png`. Run `pnpm exec playwright install webkit` one time first.
  - WebKit runs with `ignoreHTTPSErrors`, because Playwright WebKit trusts only the macOS trust store, and the test CA stays out of it. A row proves that WebKit refuses the page without the flag, and a row proves the chain in Node with the test CA.
- `node scripts/verify-visual-issues-browser.mjs` checks unit 34E, the visual issue tool (33 rows). It builds the editor, serves it with `vite preview`, and starts a test hub on a free port with a temp data folder. The script refuses to run when the folder is missing, is not empty, is outside the temp folder, or is a real data folder (one row proves the refusal). In Chromium it checks the button box (40 x 40 px, 16 px from the right and bottom edge, round), that it does not overlap the status row or the connection status, a dark theme, Focus mode, print media, Esc that drops a drag and then stops, an area under 16 x 16 px (a 10 x 10 drag and a 120 x 6 drag), the pen with Undo and Clear, the required comment and its counter, Send issue with the toast and the focus on the button, the two files and the fields in the data folder, the stroke in the PNG, a picture that leaves the tool out (the button gets a magenta background, and the PNG at its place must hold no magenta pixel), a picture that holds the page (a green marker), a broken image that does not stop the capture, an offline send that keeps the drawing and the comment, a send with no hub, Settings search, the open count, **Mark resolved** with a note, the second resolve (409), a foreign `Origin` (403), a picture over 4 MB (413), and bad comments (400). In WebKit with the `iPad Pro 11` profile it checks the button box, the whole flow with the PNG at the pixel ratio 2, and the Settings list. The data folder holds the reports of the run and the script removes it at the end. Pass `--out <dir>` for the screenshots (`button-light-theme.png`, `button-dark-theme.png`, `selection-drag.png`, `pen-editor-with-stroke-and-comment.png`, `toast-issue-sent.png`, `offline-send-error.png`, `settings-visual-issues-list.png`, `settings-visual-issues-list-resolved.png`, and the `webkit-ipad-*` files). With the exclude filter removed in `capture-area.ts`, the row about the tool in the picture fails.
- `node scripts/verify-line-numbers-browser.mjs` checks the line numbers, the left margin, and the one list of the palette, with no hub, in Chromium at 1280 x 860 and in WebKit with the `iPad Pro 11 landscape` profile, in the themes `default` and `nord`. It measures the gap from each number to its text (8 px, within 3 px), the text and title edges, the colour of the cursor number, and the place of the block handle in Normal and Minimal. It also checks the code block numbers and the numbers of the Markdown source, `Mod+P` with its three groups, `>`, `Mod+Shift+P`, and the **Search and commands** row (31 rows). Unit 27B: Enter on a text match must select the word in a document with a list. It saves one screenshot of each layout. Pass `--out <dir>` to choose the folder.
- `node scripts/verify-versions-browser.mjs` checks the version history (12 rows). It starts the hub of `packages/hub/dist` in the process of the script, with a save gap of 1.5 s and the TLS listener with a test certificate from openssl, and `vite preview` for Chromium. In Chromium it checks a version after an edit, the History dialog from `Mod+P`, the green and red marks with a contrast of at least 4.5 in all 15 themes, Restore with a second browser, the undo of a restore, Escape, and the messages with no hub and with a hub that does not answer. In WebKit with the `iPad Pro 11` profile over `https`, it checks the list, the preview, and Restore. Pass `--out <dir>` for the screenshots.
- `node scripts/verify-links-browser.mjs` checks the links between documents (17 rows). It starts the hub of `packages/hub/dist` in the process of the script, with the TLS listener and a test certificate from openssl, and `vite preview` for Chromium. In Chromium it checks the `[[` picker with the keyboard, the stored link in the page, the Markdown source, and the hub, the export text, a plain click that edits the link text and a Cmd+click that opens the document in the same page, the "Linked from" panel, a rename and a reload, the hidden panel, the three palette commands, a live update from a second browser, the broken style and the message, and a link after a trash restore and after the undo of a delete. In WebKit with the `iPad Pro 11` profile over `https`, it checks the picker with a hardware keyboard, a tap on a link and its **Open** button, the panel, and a broken link. Pass `--out <dir>` for the screenshots.
- `node scripts/verify-columns-browser.mjs` checks unit 36A, the columns, and the separation line of unit 37C (36 rows in Chromium and WebKit). It builds the hub and the editor (skip it with `--skip-build`), serves the editor with `vite preview` and an https web listener, and starts a test hub on a free port with a temp data folder. In Chromium with two pages on the same hub it checks a file in the canonical form (one layout, the second column at 40 percent, one gap, Export equal to the file), a gap drag (the widths during the drag, both numbers written on release, the second page, a drag to the middle that writes no number), the slash menu items and the palette command, Backspace in an empty column, a drag by the block handle to the left strip of a block (the vertical line of 3 px while the mouse is down, the layout, Export), a drop on the right strip that adds a third and a fourth column, a fifth column that is refused with no line and one `Mod+Z` that takes the move back, a drag of three blocks out of a layout (the layout of one column turns back into the plain block), a window of 500 px (the columns stack), the print media (the columns stay side by side) and a PDF, Source mode (the marker lines, and an edit of a marker to 70 percent), markers that make no layout (they stay in Export), the dark theme High contrast dark, and no console error. In WebKit with the `iPad Pro 11` profile over `https` it checks that the two columns stay side by side with an editor of 561 px. Pass `--out <dir>` for the screenshots (`columns-two-light.png`, `columns-two-dark.png`, `columns-dark-theme.png`, `columns-slash-two.png`, `columns-slash-three-four.png`, `columns-drop-line.png`, `columns-side-result-two.png`, `columns-side-result-four.png`, `columns-gap-resize.png`, `columns-narrow-stacked.png`, `columns-print-preview.png`, `columns-source-markers.png`, and `columns-ipad.png`). Unit 36A also adds one row to `verify-ipad-browser.mjs` (21 rows): a layout in a document of the iPad page stays side by side in the window of 834 px.
  - Unit 37C adds 5 rows to the columns script: the line shows (1 px, solid, the muted text colour of the theme and not its border colour, in a gap of 16 px, `pointer-events: none`, the grip above it), the line is stronger on hover and back after the pointer leaves, the line follows the muted text colour in all 15 themes, a window of 500 px (the gap and the line are gone), and the print media (the mid grey `rgb(136, 136, 136)`, also when stacked). Unit 37D changes four of these rows from the border colour to the muted colour. The screenshots are `columns-line-light.png` and `columns-line-dark.png` (High contrast dark).
- `node scripts/verify-text-math-browser.mjs` checks units 37B and 37C, the text sizes and the math (35 rows). It builds the hub and the editor (skip it with `--skip-build`), starts the hub in the process of the script with the TLS listener and a test certificate from openssl, serves the editor with `vite preview`, and uses a temp data folder. Pass `--out <dir>` for the screenshots. It prints `RESULT: N passed, M failed`.
  - Sizes (Chromium): the menu (13 sizes and Default, the number field), a size from the list, a typed 36, the entries 7, 73, `abc`, `14.5`, `-12`, and an empty box refused, Export in the canonical form, the value in the box (14, empty for mixed sizes, empty for default), the keys `Mod+Shift+.` and `Mod+Shift+,` (14, 18, 14, 12, 11), the palette rows, a size with a text colour and a background on one word (three spans, the size outermost), a heading, a stored mark with nothing selected, a selection of several words, a second client in both directions, a reload, the Markdown source (the raw spans, the box off), a file with sizes beside other marks and HTML that is not a size (byte for byte in the source and in Export), a paste of HTML (20 pt kept, 20 px and 90 pt left out), the print media (computed sizes), and the toolbar on one row at 1200 px.
  - Math (Chromium): a file with `$x^2 + y^2$`, a `$$` block, and a fenced `latex` block renders with KaTeX (the fonts load with status 200), dollar text stays text (`costs $5 and $10`, `$HOME and $PATH`, `US$5 to US$10`, `$20,000 and $30,000`, `\$x\$`), Export and the source equal the file byte for byte (also after a switch to Source and back), typing (`costs $7 and $` then `10 dollars` stays text, `$y^3$` makes a math), the slash item **Math**, the typed `$$ ` and a space, the two palette rows, a second client, the math colour equals the text colour in all 15 themes, and the print media (dark text, size above 0).
  - WebKit with the `iPad Pro 11` profile over `https`: the sizes show, a tap on the size box and on 24 sets the size (the focus is on a row, no soft keyboard, a tap outside closes), the math renders with the fonts, the shell cache of the service worker lists 59 KaTeX font files, and with the hub stopped the page loads a font from the cache and a reload still shows the math. WHY the hub stops and the context does not go offline: `setOffline(true)` of WebKit blocks the page before the service worker answers. The only console errors are the known 404 of `/files/status`.
  - Screenshots (`--out`): `size-menu.png`, `size-mixed.png`, `size-source.png`, `size-print.png`, `size-toolbar-1200.png`, `size-ipad.png`, `size-ipad-menu.png`, `math-light.png`, `math-dark.png`, `math-typed.png`, `math-palette.png`, `math-print.png`, and `math-ipad.png`.
- `node scripts/verify-web-view-browser.mjs` checks unit 37A, the Web view and Export HTML, and unit 37D, math, the formula label, and remote pictures (31 rows in Chromium and WebKit, and unit 38J adds one row: a fold with an H2 title shows as `<details><summary><h2>`). It builds the hub and the editor (skip it with `--skip-build`), starts a test hub with an https web listener on free ports and a temp data folder, and puts three pictures in the top-level `blog-figures/` of the hub. A post in the group BLOGPOST then finds them through the 35D root fallback. In Chromium it checks the four-part switch on one toolbar row at 1200 px, the page (a column of 720 px, headings with ids, lists, task boxes, a table, code, a quote, colors, the highlight), the pictures (widths, a name with round brackets, a linked picture, a caption, the alignment, a remote picture, and a gone picture with its path), the columns (side by side with a 40 percent column and a separation line, stacked below 600 px), a toggle that opens, the safety of a script tag, an `on*` attribute, and a `javascript:` link, a click on an external link and on an anchor, an edit in Editor and an edit of a second page that show in Web, the palette commands and the key, the dark theme, and **Export HTML** as a download (4 `data:` pictures, the remote URL and the gone path kept, the notice). It opens the exported file in a second context (title, pictures, columns, a toggle, no script, and a dark scheme). Unit 37D adds math rows: the post has a `## Math` part with an inline formula, a `$$` fraction and root, money text, a bad formula, and a `\href{javascript:...}` formula. The rows check that KaTeX draws the formulas (3 `.katex` elements, a superscript, a fraction, a root, and the KaTeX fonts loaded), that money stays text, that the bad formula shows the KaTeX error text, that no formula makes a link, and that the exported page carries the KaTeX markup, 20 `data:font/woff2` fonts, no `url(fonts/`, and no `<script`. A label row checks that each formula has `role="math"` and its LaTeX source as `aria-label`, also in the exported page. A remote picture row (Q-A 28.1) checks that an `https://` picture loads in the Editor mode and in the Web mode, that no request goes out as `http://`, and that an inline script and a script from a remote address never run (two `securitypolicyviolation` events). The test address `https://remote-pictures.test/` never resolves, because the context routes it to a test picture. A second row loads two probe pictures: an `https` one that loads with no violation, and a plain `http` one on a loopback address that the policy blocks with an `img-src` violation. A browser changes an `http://` picture on an `https` page to `https://` before the policy runs, so the block of a plain `http` picture needs a loopback address, which the browser does not change. In WebKit with the `iPad Pro 11` profile over `https` it checks the Web mode and the download (also with the formula markup, the label, and the 20 fonts), the formulas, the same remote picture and policy rows, and that no picture asks for a raw path after the switch. The WebKit context sets `serviceWorkers: "block"`, because Playwright does not route the requests of a page that a service worker controls, and the service worker answers only requests of the same origin. It prints `RESULT: N passed, M failed`. Pass `--out <dir>` for the screenshots (`web-view-light.png`, `web-view-light-columns.png`, `web-view-narrow.png`, `web-view-dark.png`, `web-view-math.png`, `web-view-exported-light.png`, `web-view-exported-columns.png`, `web-view-exported-dark.png`, `web-view-exported-math.png`, `web-view-ipad.png`, and `web-view-ipad-math.png`). The scroll to a formula uses `behavior: "instant"`, because a smooth scroll was not finished when the screenshot ran. Unit 37A also changes `verify-view-modes-browser.mjs` (the switch and the cycle know four modes, 23 rows) and one row of `verify-desktop.mjs` (the cycle). It runs no Electron.
- `node scripts/verify-web-export-desktop.mjs` checks unit 37D, **Export HTML** in a real background Electron app and the policy of its window (15 rows). It builds the editor and the desktop app (skip it with `--skip-build`) and starts Electron through `scripts/lib/desktop-launch.mjs` (the test switch `X_EDITOR_TEST_BACKGROUND=1`) with a temp `--user-data-dir`, `X_EDITOR_TEST_FOLDER_DIR` in a temp folder, and free ports for the in-process hub and the web app. It starts no external hub and no Drive. The script refuses the real `~/Documents/x-editor`, a folder inside it, and an empty folder, and its last row makes sure that the real folder is the same as before. It stubs `dialog.showSaveDialog` in the main process with a temp path, as the other desktop scripts stub Finder, and records each call. A document has a picture (`blog-figures/fig.png`), an inline formula, a `$$` formula, a bad formula, money text, and two columns. The rows check the Web mode in the app (2 `.katex`, 1 display formula, a fraction, the KaTeX error text, the picture 200 px wide, and 2 columns), the policy of the window (Q-A 28.1: a local `https` server on `127.0.0.1` with the test certificate of `scripts/lib/test-tls.mjs`, a certificate check of the test session that accepts `127.0.0.1`, and `securitypolicyviolation` events: an `https` picture loads, a plain `http` picture, an inline script, a script from an `https` address, and a request to an `https` address are blocked, and the server sees only the request for the picture), the first export (the notice, the default path that the dialog got, the page, and `<name> files/fig.png` with the bytes of the sync picture), the page text (the picture path, the KaTeX markup, the error text, money text, 20 `data:font/woff2` fonts, and no `url(fonts/`, no `<script`, no `on*=`, and no `javascript:`), the page alone in headless Chromium (the formulas, the fonts loaded, the picture, the columns, no script, and no console error), a second export after the sync picture changed (the old `fig.png` stays byte for byte and the new one is `fig 2.png`), a third export (no `fig 3.png`), an export to another page name (the first page and folder stay the same), a canceled dialog (nothing written and no notice), no console error, and the real sync folder untouched. `--out <dir>` saves `web-export-desktop-01-web-mode.png` and `web-export-desktop-02-exported-page.png`. Run it under `node scripts/lib/frontmost-app.mjs --log <file> --every 2000 -- node scripts/verify-web-export-desktop.mjs` to count the samples where an app took the front. `verify-desktop.mjs` has no list of the other desktop scripts, so it does not list this one.
- `node scripts/verify-folder-desktop.mjs` checks units 34C-1 and 34C-2, the sync folder in both directions, in the built Electron app (56 rows, 4 of them from unit 38H and 1 from unit 38J, the path on the status line, and the flag `--guide-only` runs only them). It builds the editor and the desktop app (skip it with `--skip-build`), starts a test hub on a free port with a temp data folder, and starts Electron with a temp `--user-data-dir` and `X_EDITOR_TEST_FOLDER_DIR` in a temp folder. The script refuses to run when the folder is empty or is `~/Documents/x-editor`, and its last row makes sure that `~/Documents/x-editor` does not exist. It checks the first link (top level and group subfolders), the ` 2` rule, the file text against **Export Markdown** of an open and of a closed document (headings, lists, a toggle block, colored text, a table, a code block, a link, front matter, and tags), the write 2 s after typing with the hidden list, a closed document that the hub changes, a rename with the same inode, a move to a group, a group rename, **Show in Finder** on a document and a group, a delete and a restore, a user file at the target name, the Settings search, a group delete, a missing folder and its return, **Change...**, a write at quit, and no console error. Unit 38B adds one row (52 rows): a mouse drag between two **Ungrouped** rows (`Sort: Custom`), ↑ and a green tag on **Ungrouped**, and the sort **Name** change no file of the folder (the name and the text of every file before and after) and trash nothing, and the **Ungrouped** files stay at the top. `--out <dir>` saves `folder-38b-reorder.png`. The test hooks of `X_EDITOR_TEST_FOLDER_DIR` stand in for the system trash, `shell.showItemInFolder`, `shell.openPath`, and the folder dialog. Unit 35D adds 9 rows with its own app, hub, and folder (the flag `--pictures-only` runs only them): a document with `![f](blog-figures/f.png)` and the file in the top-level `blog-figures/` shows the picture at the top, after **Move to group** in the app, after a move in Finder, from a group back to the top, and from a group to a group. The hub holds the top key only. A file `BLOGPOST/blog-figures/f.png` next to a document wins. `../../outside.png`, an absolute path, and `../outside.png` stay refused. The pictures differ in width (31, 47, and 77 px), because a placeholder is an SVG and a width tells a real picture from a placeholder. `--out <dir>` saves `desktop-moved-document-in-group-shows-top-level-picture.png` and `desktop-same-name-file-next-to-document-wins.png`.
  - Unit 34C-2 rows: the first link takes a file that was there and trashes nothing, an outside edit of a closed document merges, a user file becomes a document, a Finder add (in less than 5 s), a new folder, a rename (the title follows), a move (the group follows), a folder rename, a file delete and a folder delete (the documents go to the x-editor Trash, and no file goes to the system trash), an outside edit of the open document, a 3 MB file and a file that is not UTF-8 (left alone and listed in Settings), other, hidden, and nested files left alone, and an own write that does not come back.
  - Unit 34G rows (3): the script starts its own hub on a free port and two Electron apps, Mac A and Mac B, each with a temp `--user-data-dir` and a temp sync folder under `two-macs/`. The row **Two Macs, join** puts the group `Joined` into the hub index and a folder `Joined` with `Inside.md` on Mac B before its first link. It needs one group `Joined` with the same id on both Macs, no `Joined 2` folder, and the file of Mac B kept. The row **Two Macs, same new folder** makes `blog-figures` with two `.md` files and `fig.png` on both Macs at once. It needs one group, no `blog-figures 2` folder, every file in its folder on both Macs, and no trash call. The third row needs no folder link error in either page. Run only these rows with `--two-macs-only`. With `--out <folder>`, the rows save `two-macs-sidebar-a.png`, `two-macs-sidebar-b.png`, and `folders.txt`, a listing of both sync folders.
  - Unit 34H rows (2):
    - **Two Macs, text** reads `Joined/Inside.md` on Mac A and waits 60 s until it equals the text of Mac B (`Inside body.\n`). Mac B added that file before it had a hub address.
    - **Two Macs, hub down** stops the test hub, adds `Offline Add.md` on Mac B, and makes sure that Mac A has no such file. Then it starts the hub again on the same port and data folder (`startTwoHub`), and waits 120 s for the text on Mac A. It took about 13 s in the runs of unit 34H.
    - Both rows failed on the code before the fix (Mac A had 0 bytes) and with the resend off. Both passed after the fix.
  - The proof of unit 34G: on the code before 34G, the join row and the same-folder row failed (`Joined 2/` on both Macs, and `fig.png` of Mac B moved into `blog-figures 2/`). With the join of `createFolderGroupEntry` off, the same two rows failed again. The edit was removed, both builds ran again, and a search of `src`, `dist`, `tests`, and `scripts` found no break marker.
  - After the quit row, the script changes the second folder while the app is closed: an edit of the same part as the hub, a rename, an add, a delete, and a record of 34C-1 that was skipped as `changed`. It starts the app again and checks each change, the same-part conflict that keeps both texts, and the merge of the skipped file.
  - With the inode match of a rename turned off in `folder-scan.ts`, the Finder rename and Finder move rows fail (23 passed, 3 failed with the FATAL row).
  - `--out <dir>` saves `folder-tree.txt`, `row-menu-document-show-in-finder.png`, `row-menu-group-show-in-finder.png`, `settings-folder-missing.png`, `sidebar-after-finder-add-rename-move.png`, `sidebar-after-finder-delete.png`, `merged-open-document.png`, `settings-folder-left-alone.png`, `settings-folder-left-alone-window.png`, and `sidebar-after-changes-while-closed.png`. Run it with `env -u X_EDITOR_DRIVE -u X_EDITOR_GOOGLE_CLIENT_ID -u X_EDITOR_GOOGLE_CLIENT_SECRET`.
- `node scripts/verify-drop-desktop.mjs` checks unit 35A, image drop, resize, hide, and file links, and unit 35C, pictures from a subfolder, and unit 36B, the image menu, and unit 35E, the pictures of closed documents, in the built Electron app (48 rows). It builds the editor and the desktop app (skip it with `--skip-build`), starts a test hub on a free port with a temp data folder, and starts two Electron apps, each with a temp `--user-data-dir`, its own temp sync folder (`X_EDITOR_TEST_FOLDER_DIR`), and `X_EDITOR_TEST_OPEN_STUB=1`. A third app has no linked folder (the script removes `X_EDITOR_TEST_FOLDER_DIR` for it, and `--user-data-dir` keeps it from linking the real folder). Five rows use it: a drop of an image file with a path, a drop of an image file that the page made, a paste of an image, a drop of a file with no path, and a drop that lists no file. Each row needs one visible message in the app alert and no `<img>` in the page. The apps stay in the background (`scripts/lib/desktop-launch.mjs`). The script refuses an empty folder, the real `~/Documents/x-editor`, and a folder inside it. The 6 rows of unit 35C make a folder `blog-figures` on the first Mac only, because two running apps that made the same new folder started the numbering of unit 34C-2 before unit 34G. `verify-folder-desktop` now checks that case. They check the pictures, the hub copy, the live update, the second Mac, the escape refusal, and the skip rule. Unit 35D adds 2 rows: a document of `BLOGPOST` with `![g](blog-figures/g.png)` shows the top-level `g.png` on the first app, and on the second app, which has no local file, from the hub copy. The second app writes `blog-figures/g.png` with the same bytes and makes no `BLOGPOST/blog-figures` folder. `--out <dir>` saves `35d-01-first-app-group-document-top-picture.png` and `35d-02-second-app-group-document-top-picture.png`. Unit 35E adds 3 rows with a closed post `BLOGPOST/Closed Post.md` that the script writes (see the section "Pictures of closed documents (unit 35E)"): its pictures reach the hub and the second app with no window open, its refused paths reach neither, and an atomic rewrite that adds a picture line sends the new picture to the hub. `--out <dir>` saves `35e-01-closed-document-pictures.png`. Unit 36B adds 8 rows in a new document `Menu` on the first app: the menu items and their labels, **Copy image** (the main process reads an `image/png` of 300 by 200 from the clipboard), **Show in Finder** (the recorded path, no real Finder), **Crop image…** (`fig (crop).png` of 160 by 120, the old file with the same bytes, the new `src`, then `fig (crop 2).png` with the first crop unchanged and the width, caption, alignment, and link of a linked picture kept), **Cancel** and `Esc` that write nothing, a refused SVG and GIF with the message and no file, and **Replace image…** (a cancel changes nothing, a picked file becomes `images/replacement.png` with a hub copy, and only the `src` changes). `--out <dir>` also saves `36b-01-desktop-image-menu.png`, `36b-02-crop-box.png`, `36b-03-crop-result.png`, and `36b-04-replace-result.png`. Its last row makes sure that the real folder was not changed.
  - A drop: the script gives a real file to an `<input type=file>` with `setInputFiles`, then dispatches a `drop` event with a `DataTransfer` that holds that `File` on the editor. `webUtils.getPathForFile` then returns the real path, as it does for a drop from Finder.
  - Image rows: the bytes in `images/`, the Markdown text, the picture in the page, the folder `images` that is no group, the hub copy, a second Mac that gets the file, the text, and the picture, the ` 2` name, the 20 MB cap, the resize by a real mouse drag (Export, the folder file, Source mode, and a reopen), an outside edit of the width, **Original size**, **Hide image**, the state of each Mac, a click on the hidden line, **Show images** in the View menu (the script reads the real menu item and calls its click) and in the palette.
  - File link rows: a dropped PDF gives a link with no copy, the hover title with the path, a plain click opens nothing, `Cmd+click` records the real path in the stub, a second Mac gets the link, a missing path shows "This file is not on this machine.", and a `.sh` and a `.command` file are refused with the program message. The last rows check that the page logs no console error.
  - `--out <dir>` saves `01-dropped-image.png`, `02-second-mac-image.png`, `03-resize-in-use.png`, `04-hidden-image-line.png`, `05-show-images-off.png`, `06-palette-show-images.png`, `07-file-link-hover.png`, `08-light.png`, and `09-dark.png`.
  - The break test (one time): with the width write of `image-markdown.ts` off, the resize row, the outside edit row, and the FATAL row failed (9 passed, 3 failed). With the refusal of programs in `file-link-rules.ts` off, the program refusal row failed (23 passed, 1 failed). The edits were removed, the editor and the desktop app were built again, and a search of `src` and `dist` found no break marker.
  - A second break test (one time, after the fix of the drop messages): with the message of a failed import and the message for an empty drop off, four rows of the no-folder app failed (25 passed, 4 failed), and the row **Image file: a paste and a drop add no blob: image, and each shows a message** of `verify-desktop.mjs` failed with an empty message. The edits were removed, and a search of `src`, `dist`, and `scripts` found no break marker.
  - Run it with `env -u X_EDITOR_DRIVE -u X_EDITOR_GOOGLE_CLIENT_ID -u X_EDITOR_GOOGLE_CLIENT_SECRET`.
- `node scripts/verify-opened-desktop.mjs` checks unit 35B, the section **Opened**, in the built Electron app (24 rows, 1 from unit 38J: the real path on the status line). Unit 34D adds 2 backup rows: the first save makes one exact copy in `opened-backup`, and a later save adds no copy. The second row also reads the backup line of Settings, **Folder** and clicks **Show in Finder**. It builds the editor and the desktop app (skip it with `--skip-build`), starts a test hub on a free port with a temp data folder, and starts Electron with a temp `--user-data-dir`, its own temp sync folder (`X_EDITOR_TEST_FOLDER_DIR`), `X_EDITOR_TEST_OPEN_STUB=1`, and free ports for the in-process hub and the web app. The opened files live in a temp folder too. The script refuses a missing folder, the real `~/Documents/x-editor`, and a folder inside it, and `freePort` never returns 17017 or 17018. A second Electron app with the same profile and the same environment gets the path of a file in its command line, as Finder does. The apps stay in the background (`scripts/lib/desktop-launch.mjs`).
  - Rows: the two guards, a control (a normal document reaches the test hub), open a `.md` file (a row in **Opened**, the title, the text, and no synced document), local only (after 3.5 s the hub folders hold no `__opened-*.ybin`), save back (the file holds the text after 2 s and not after 0.7 s, and no temp file stays), a restart (the list and the text stay), an outside edit that merges, an outside edit and an app edit of one line (both kept, the app text first), no rewrite (a file with `*` bullets and CRLF line ends keeps its bytes, its mtime, and its inode after 5 s and after **Close**), a moved and a deleted file (the message on the row, no file made again, the text stays), **Show in Finder** (the real path in the test hook), the same file opened again (the same row, no copy), a file over 2 MB and a file that is not UTF-8 (the old messages, no row, bytes kept), **Close**, a drag into a group (a synced document in the group, the row gone, the hub has the room, and no `__opened-*` room), the link after the drag (an app edit reaches the file, an outside edit merges into the document), the same file opened again after the drag (the document opens), a first start with a path (its own profile), no page error, and a last row that makes sure the real folder was not changed.
  - `--out <dir>` saves `01-opened-section.png`, `02-row-menu.png`, `03-gone-file-message.png`, `04-group-after-drag.png`, and `05-refused-big-file.png`.
  - The break tests (one time each): with the local-only guard of `create-sync-client.ts` off, the rows **Local only** and **Drag into a group** failed (the hub got `__opened-*.ybin`, 18 passed and 2 failed). With the `exportHash` rule of `opened-service.ts` off (in `dist` only), the row **No rewrite** failed (19 passed and 1 failed, the file got a new inode). The edits were removed, both builds ran again, and a search of `src`, `dist`, `tests`, and `scripts` found no break marker. The unit tests have their own break proofs: the skip rule of `writeChecked` (3 tests failed) and the local-only guard (3 tests failed).
  - Run it with `env -u X_EDITOR_DRIVE -u X_EDITOR_GOOGLE_CLIENT_ID -u X_EDITOR_GOOGLE_CLIENT_SECRET`.
- `node scripts/verify-images-browser.mjs` checks the images in a browser and on the iPad (34 rows). It serves the editor with `vite preview`, starts a hub with an `images` folder in a temp data folder, and uses Chromium and WebKit with the `iPad Pro 11` profile over `https`. It checks that an image document loads its pictures from the hub route, the handle (a tap shows it, the arrow keys resize it), the width in the saved text, **Hide image** and the hidden line, **Show images** in the palette, an old Crepe `image-block` node, the message of a dropped image file (the old Import message), `Cmd+click` on a file link (the message that names the desktop app), no **Opened** section, the origin rules of the hub routes (foreign `Origin` 403 on `GET` and `PUT`, a missing image 404, and the list), the pictures of unit 35C (a path of a subfolder, a new file shown with no reload, a refused path, and the routes of `/pictures` with a raw HTTP request for the `%2e%2e` path), the root fallback of unit 35D (2 rows: a document that moves into the group `Work` keeps the top-level `f.png` within 6 s, a same-name file next to the document wins, a file that appears next to it later wins within 8 s, and `../../outside.png` and `/etc/leak.png` stay refused), and no console error. The one expected error is the 404 of the picture that the page refuses to resolve. Unit 36B adds 11 rows in a new document `Image menu` (8 in Chromium and 3 in WebKit): the captions in the plain form and in the `<img width>` form, a caption edit and a cleared caption with no other line changed, the alt panel (**Save** and `Esc`), full screen by a double click and by the button (`Esc` and a click close it, the text stays), the three alignments in the saved order `src`, `alt`, `width`, `title`, `align`, a link (a plain click opens nothing, `Cmd+click` calls the stubbed `window.open`, **Remove link** restores the text), the **…** menu of a browser (only **Copy image**), the print media rules (bar, handle, and viewer hidden, caption and alignment kept), and on the iPad profile a tap that shows the bar, full screen, the menu with a stubbed `navigator.clipboard.write` (one `image/png` item), an alignment tap, and a caption. `--out <dir>` saves `browser-caption.png`, `browser-alt-panel.png`, `browser-full-screen.png`, `browser-align-center.png`, `browser-link.png`, `browser-image-menu.png`, `ipad-webkit-full-screen.png`, `ipad-webkit-image-menu.png`, and `ipad-webkit-caption.png`. It also saves `browser-images.png`, `browser-subfolder-picture.png`, `browser-group-document-top-picture.png`, and `ipad-webkit-*.png`.
  - Unit 38I adds 12 link rows (46 rows now), and the flag `--link-only` runs only them. They start in a new document with a plain picture, two linked pictures, and a mixed link.
    - The rows check the file text, **Link** add, edit, and remove, a reload, the plain click and `Cmd+click`, the Web view, Export HTML, a PDF print, a second client, the iPad profile, paste, and the file chip.
    - `--out <dir>` saves `38i-linked-picture-after-reload.png`, `38i-linked-picture-second-client.png`, `38i-linked-picture-web-view.png`, and `38i-linked-picture-ipad.png`.
    - Proof: on the code of unit 38H, the reload row failed, because every link was gone. With the `href` parse turned off, all 10 link rows of that run failed.
    - The print row and the chip row came later. The chip row failed on a build without the new rule in `files/files.css`.
- `node scripts/verify-background-desktop.mjs` checks unit 34F, that a desktop test run stays in the background (17 rows on macOS). It builds the editor and the desktop app (skip it with `--skip-build`) and starts the built Electron app with the test switch, a temp `--user-data-dir`, and `X_EDITOR_TEST_FOLDER_DIR` in a temp folder. It refuses a folder in the real `~/Documents/x-editor` and starts no hub. It never starts an app without the switch. On Ubuntu the frontmost rows print SKIP, and the other rows run.
  - It reads the frontmost app before the start and again after each step, with `lsappinfo`. A row fails when the test Electron is in front. The installed x-editor app is another app and does not count. A sampler reads the frontmost app every 200 ms during the whole run, and every 100 ms during the second start.
  - Steps: the start (policy `accessory`, the first window asked for with no focus, visible), the Dock type of the test app (`UIElement`), a new document with a title and typed text, the Settings with `Mod+,`, the second start with a .md path on a minimized window (the window comes back, and the app asked for the show with focus and restore), the round visual issue button and Esc, and a console and link check.
  - Two rows use the built files with no window: the built rule with a fake window calls `restore`, `show`, and `focus` with no switch and `restore` and `showInactive` with the switch, and a scan of `packages/desktop/dist/main` finds no other call that shows or focuses a window. The last row makes sure that `~/Documents/x-editor` was not created.
  - The break test (one time, with a temporary edit of `backgroundEnv` that never sets the switch): 6 passed, 11 failed. The test app took the front, the policy was missing, and the Dock type was `Foreground`. The edit was removed, and a search of `src`, `dist`, and `scripts` found no break code. A run of the script does not repeat it, because it would take the focus.
  - Run it with `env -u X_EDITOR_DRIVE -u X_EDITOR_GOOGLE_CLIENT_ID -u X_EDITOR_GOOGLE_CLIENT_SECRET`.
- `node scripts/verify-groups-browser.mjs` checks the groups, the templates, the daily note, and the format guide (50 rows, 9 of them guide rows of unit 38H, 2 rows of unit 38J (18b: the stronger row tint in 7 themes, 20h: the path on the status line), and the flag `--guide-only` runs only them). Unit 34C-1 adds one row: in the browser the document menu and the group menu have no **Show in Finder** item. It starts the hub of `packages/hub/dist` in the process of the script, with the TLS listener and a test certificate from openssl, and `vite preview` for Chromium. In Chromium, with two pages on the same hub, it checks a new group with its name field, the sync of the groups, a move with **Move to group** in the row menu and with a drag, a rename and a reorder with the keyboard, the collapse after a reload, a pin in a group, the template mark, **New from template** with its placeholders and formats, the daily note on `Mod+Shift+D` and from the palette of the second page, the `Daily` template text, the palette commands, a drag of a group header with its drop line, the confirmation dialog of a group delete with Escape and with **Delete group**, and the same dialog from the palette. Unit 34A adds 3 rows that read the computed style of the sidebar highlights. The first row covers a pinned row, the open row, a row that is open and pinned, a plain row, and the drop ring during a row drag. The second row covers the folded group that holds the open document. The third row compares the accent color of the bars and the ring in the default theme, Solarized dark, and High contrast. The row of the group drag also checks that its line is 8 px thick. Unit 34B changes those rows to the new widths (bars of 8 px, a tint of 33 percent, a ring of 6 px) and adds these rows:
  - The group delete row uses a new group `Scratch` with two new documents. It reads the dialog text with the count, the Escape that keeps the group, the message of the Trash, both titles in the hub Trash folder, and the same result on the second page. A second row restores one document and finds it in **Ungrouped**.
  - A right click opens the document menu with the items in their order, and the menu has `role="menu"`.
  - The **...** button: its `aria-label`, `aria-haspopup`, and `aria-expanded`, Enter and Space, the arrow keys, Home and End, Escape with the focus back on the button, a click outside, a scroll of the list that moves the button, and a menu inside a window of 420 px. A row is one line with no old buttons.
  - The close on a scroll (one row, after the full run of `verify-desktop` found the cause): a scroll event that comes after the open for an earlier scroll keeps the menu, so does a scroll of a box that does not hold the button (a plain box, and the editor box with a height of 20 px), a scroll of the list that moves the button closes it, and so do a resize and a `blur` of the window. With the old rule (any scroll closes) the row fails: the menu closed in the first three cases.
  - The group menu: its items in order, **Move up** off on the first group, **Move down** off on the last group, the four icons still there, and no menu on **Pinned**, **Templates**, and **Ungrouped**. Unit 38B changes it: **Move up** and **Move down** follow the order of the movable sections, **Ungrouped** opens the section menu (**Move up**, **Move down**, **Color tag**), and **Templates** opens no menu.
  - Unit 38B adds 5 rows (32 rows), and changes the row of the header drag to read the last drop line and at most one line at a time, because a pointer drag shows the line while it moves:
    - The icons: a folder with an SVG on each group, the color of the first tag on a tagged group, a tray on **Ungrouped**, and no icon on **Templates**. The indent of 2.75rem with its guide line on every row, and the 8 px bar of the open row. Unit 38F changes this row: an open group shows `folder-open` and a folded group `folder`, **Templates** shows a folder, no header has `.x-sidebar-section-chevron`, and the indent is 1.25rem.
    - The virtual sections: the pin icon of **Pinned**, its menu with no rename and no delete, its fold after a reload, a green tag on **Ungrouped** on its header, its rows, and the second page, ↑ on **Ungrouped** on both pages, a header drag back to the end, and a fold that stays on one page.
    - The sort: the label `Sort: Date changed`, the menu items with their checks, the orders of **Name**, **Reverse order**, and **Date created**, **Reverse order** off in **Custom**, the kind after a reload, and the second page that keeps its own kind.
    - A mouse drag between two rows: one line of 4 px, the new order, `Sort: Custom` on the button and in the status line, the open document unchanged, the same order on the second page, and a drop after a row of **Work** that moves the document into **Work** at that place on both pages.
    - In WebKit `iPad Pro 11`, a touch drag with pointer events: a move of 20 px before the hold drags nothing, and a hold of 600 ms arms the drag, shows the line, places the row, closes the long-press menu, and switches to `Sort: Custom`.
  - The color tag: the list of **No color** and 9 colors, the tint of a document and of a group, the document tag that wins, the open row that keeps its bar of 8 px on a tag in three themes, the same tags on the second page, the tags after a reload, and **No color**.
  - Unit 38F adds the rows 20a to 20g and one iPad row (40 rows in all). The rows 20a to 20g read the page icon and its tint, the picker, the fold by icon, the icon rail, the version text, and the format guide:
    - Page icon: every row has an icon. A row with a blue tag shows a `page` SVG in the computed color of `--x-color-text-blue`.
    - Choose icon: the picker (`role="dialog"`, 48 emoji in 4 groups, the field **Any emoji**) opens from the row menu. The text `ab` shows the hint and keeps the picker open. A click on an emoji and a typed fox set the icon on both pages, and the focus goes back to the **...** button of the row. **Remove icon** shows only with an icon and gives the page icon back on both pages.
    - Fold by icon: a click on the icon folds and unfolds (`folder`, `folder-open`), a click on the name folds, the header stays a `button` with `aria-expanded`, no `.x-sidebar-section-chevron` is in the DOM, and the left offset of the group icon equals the pin icon and the tray icon.
    - Icon rail: the closed sidebar is 44 px wide, the rail lists the rows in the DOM order (folded rows too), each button has `title` equal to `aria-label`, the gap of a section start, the `is-current` mark with `aria-current`, a click opens the document, the rail scrolls in a window of 300 px, print hides it, and an open sidebar has no rail button.
    - Version text: `.x-connection-version` shows `v<version>` with the title `x-editor <version>`, sits right of the visible word of the connection pill (`.x-connection-summary`) and outside `.x-connection-toggle`, is smaller than that word, and has the muted color. The iPad row (WebKit) shows the same text.
    - Format guide: the command **Open the format guide** makes one document with the id `x-editor-format-guide` in **Ungrouped**, the second page lists it, the Source text equals `docs/x-editor-format-guide.md` byte for byte, and the live examples render (KaTeX, 2 column layouts, 3 toggles (the third has a heading title, unit 38J), `mark`, the document link, the pink `TODO:` background, the 24 pt size at 32 px). A second run opens the same document.
    - The row 15 (the right-click menu) lists Choose icon and Open in split view, and the row 19 reads the new folder icons. The row of Unit 34B runs in a window of 900 px, because the 8 items of the menu cover the **...** button in a window of 420 px.
  The script saves `sidebar-<light|dark|high-contrast>.png`, `sidebar-<theme>-folded.png`, `tags-<theme>.png`, `menu-document-light.png`, `menu-group-<theme>.png`, and `menu-colors-<theme>.png` in the `--out` folder. Unit 38B adds `sidebar-38b-light.png`, `sidebar-38b-dark.png`, `virtual-folded.png`, `sort-menu.png`, `drop-line-rows.png`, and `sidebar-ipad-38b.png`. Unit 38F adds `icons-38f-light.png`, `icons-emoji-38f-light.png`, `icons-emoji-38f-dark.png`, `rail-38f-light.png`, `rail-38f-dark.png`, `folders-38f-light.png`, `folders-38f-dark.png`, `folders-38f-pinned-light.png`, `version-38f-light.png`, `version-38f-dark.png`, `guide-38f-light.png`, and `guide-38f-dark.png`. In WebKit with the `iPad Pro 11` profile over `https`, it checks the group buttons with no hover, a move with a tap in the row menu, the same daily note, and a template copy. Pass `--out <dir>` for the screenshots.
- `node scripts/verify-tags-browser.mjs` checks unit 28A (17 rows). It starts the hub of `packages/hub/dist` in the process of the script, with the TLS listener and a test certificate from openssl, and `vite preview` for Chromium. In Chromium, with two pages on the same hub, it checks the tag chips and the text that is no tag, the tags of the second page in the palette after `#`, Cmd+click on a chip, a plain click and **Show**, the autocomplete (Unit 30B: Tab in the list puts the tag in and moves no block), the palette commands, the export of a tag, five Backspace paths of a quote, Cmd+A and Delete in a quote, and the export, the Markdown source, and Copy with no `<br />`. In WebKit with the `iPad Pro 11` profile over `https`, it checks the chips, a tap and **Show**, the tags in the palette, a tap on a link and **Open**, the quote paths with a hardware keyboard, and the Markdown source. Pass `--out <dir>` for the screenshots.
- `node scripts/verify-view-modes-browser.mjs` checks unit 28B (23 rows). It starts the hub of `packages/hub/dist` in the process of the script, with the TLS listener and a test certificate from openssl, and `vite preview` for Chromium. In Chromium, with two pages on the same hub, it checks the switch and its keys, the palette commands, `Mod+Shift+E`, the mode after a reload, typing in the source with the pause, no rewrite while the caret is in the source and the standard form when the focus leaves it (unit 32B), an editor edit in the source with the place of the top line kept, a remote edit during source typing, the undo of each side, the note for dropped Markdown, the toolbar in Source mode, the search and **Go to heading**, the line numbers, Copy, the old pane gone, a window of 860 px, the contrast of the source in all 15 themes, and the time of one parse and apply at 1,000 and 10,000 lines. In WebKit with the `iPad Pro 11` profile over `https`, it checks the modes with taps, typing in the source, the layout in portrait, and the mode after a reload. Pass `--out <dir>` for the screenshots.
- `node scripts/verify-toolbar-browser.mjs` checks unit 38A (28 rows). It builds the hub and the editor (skip it with `--skip-build`), starts a test hub with an https web listener on free ports with a temporary data folder, and runs `vite preview`. In Chromium at 1412 x 1097 it checks the bar (24 entries in the default order, 8 separators, no select, no note, no theme control, also with a Color theme of Page setup), the heading button (a square like **Bold**, ¶ and H2, the menu by mouse and by keyboard, the palette row), Settings, **Toolbar** (the rows, a mouse drag, Alt with an arrow, a reload, a hidden button, a saved order with an unknown id, **Reset** and the three keys), a hidden **Bold** with `Mod+B`, the floating bar (off by default, on, a drag, the place after a reload, a window of 640 x 480, rotate, fold and unfold, **Bold** from the bar, typing, the floating list), the Master theme (colours, contrast, the picker, Settings, the palette), and **Choose theme** and **Open page setup** from the palette. A second Chromium context with touch checks a hold and a drag of a row and a finger drag of the grip through the DevTools protocol. In WebKit with the `iPad Pro 11` profile over `https` it checks the bar, the heading menu with a tap, Settings, **Toolbar**, and the floating bar. It saves the screenshots in the `--out` folder (`toolbar-default-1412x1097.png`, `heading-menu-1412x1097.png`, `settings-toolbar-1412x1097.png`, `floating-open-1412x1097.png`, `floating-folded-1412x1097.png`, `master-theme-1412x1097.png`, and more). The other scripts that looked for the theme list, the note, or the heading list use `scripts/lib/toolbar-controls.mjs`.
- `node scripts/verify-split-browser.mjs` checks unit 38C, the split view (34 rows, 38 since unit 38F). It builds the editor (skip it with `--skip-build`), serves it with `vite preview`, starts a test hub on a free port with a temp data folder, and uses Chromium and WebKit with the `iPad Pro 11` profile, headless. It prints `RESULT: N passed, M failed`. Pass `--out <dir>` for the screenshots (the default is the folder `x-editor-split-shots` of the temp folder).
  - Single: one pane, unique ids, the page scrolls, the toolbar sticks, the layout button shows Single. The toolbar stays on one row at 1200 px with the layout button next to the view switch.
  - Layouts: the menu of the layout button (four labels), 1x2 with an empty second pane and the hint, a document picked into the second pane (the URL follows), 2x1, the palette command for 2x2, four documents in four modes (Editor, Source, Side by side, Web), `Mod+Shift+S` through the four layouts, and the six palette commands.
  - Active pane: the accent outline, the sidebar opens into the active pane, **Bold** from the toolbar acts on the active pane only, the page theme follows the active pane, and the mark shows in all 15 themes.
  - Same document twice: one WebSocket for the room, the text once in each pane, typing in either pane shows in the other with no doubled text, and a second page on the hub reads the text once.
  - Sizes: a drag of the column line saved and kept after a reload, a drag past the edge stops at 20 percent, the row line and the arrow keys (5 percent).
  - Layout changes: a smaller layout closes the panes that do not fit, a larger one adds empty panes, a saved pane with a deleted document comes back empty, a document deleted while it shows in a pane leaves an empty pane, and Back to Single leaves one pane, one editor, and no extra connection.
  - Narrow window: 2x2 folds to two stacked panes under 900 px, the saved layout stays, a wide window brings the four panes back, and a folded 2x2 shows the third or the fourth pane when it is active.
  - Print: only the active pane is visible in the print media.
  - WebKit iPad Pro 11: a tap on the layout button, 1x2 folds to 2x1 in portrait, a tap on **Pick a document**, a tap on a pane moves the active mark, and landscape shows 1x2 side by side. No console error in either browser.
  - Open in split view (unit 38F, 38 rows in all): the menu item sits right before **Delete**. From Single it switches to 1x2 and opens the document in pane 1, which becomes the active pane. In 1x2 it opens the document in the next pane after the active one, twice, so the second use goes to the other pane. A third row goes back to Single. In WebKit landscape a tap on **...** and on the item does the same. The screenshots are `open-in-split-from-single.png` and `ipad-open-in-split.png`.
  - Break test (unit 38C, one time): with `callIn` in `toolbar/toolbar-items.ts` changed back to `command.run(payload)`, `tests/toolbar-pane-routing.test.ts` failed for all 12 buttons, and the script gave 32 passed and 2 failed (the Bold row and the console row with 7 `Context "commands" not found` errors). The restore gave 34 passed.
  - Screenshots: `1x2-empty-second-pane.png`, `1x2-editor-and-web.png`, `1x2-active-pane-mark.png`, `1x2-bold-per-pane.png`, `1x2-same-document-twice.png`, `2x1.png`, `2x2-four-documents-four-modes.png`, `2x2-after-resize.png`, `2x2-theme-follows-active-pane.png`, `2x2-dark-theme-nord.png`, `2x2-dark-theme-high-contrast.png`, `2x2-folded-800.png`, `2x2-deleted-document-empty-pane.png`, `back-to-single.png`, `ipad-portrait-1x2-folded.png`, and `ipad-landscape-1x2.png`.
- `node scripts/verify-source-browser.mjs` checks unit 32B (26 rows). It starts the hub, the web listener, and `vite preview` the same way as `verify-view-modes-browser.mjs`. In Chromium it types in a real CodeMirror source with a real wait of 800 ms (a paragraph, a list item, a task item, a heading, an ordered item, a quote, and a space in the middle of a line), checks the document side in Side by side, the standard form on blur and on a switch, and an edit in the editor pane just after a click out of the source (typed with a key every 40 ms, which put the blur between two keys). It then checks all six switch directions with a long document, with the caret in the middle and near the end, and with the caret out of sight, with a tolerance of 5 px (`MEASURE` in the row text, and a `ok` or `BAD` line for each case). It checks a selection of two words, the hard cases (a heading, a table header and body cell, a toggle title and body, coloured text, a code line, a list item, a task item, the delimiter row, the line start, the bullet mark, the tags of a span, the tags of a toggle, a blank line, the front matter, empty paragraphs that only the editor has, and a fold that hides the caret), and the time of one switch at 1,000, 5,000, and 10,000 lines. In WebKit with the `iPad Pro 11` profile over `https`, it checks the slow space and four switch directions. The iPad rows tap with `page.touchscreen.tap` and wait for the page to rest, because a tap while the page still moves only stops the movement, and a mouse press near the top edge of the WebKit iPad profile scrolls the page to the top. Pass `--out <dir>` for the screenshots.
- `node scripts/verify-blocks-browser.mjs` checks unit 28C, the toggle default of unit 29A, the keys of unit 30B, the undo step of a move of unit 30C, and Enter into a toggle of unit 32A (38 rows, 2 of them from unit 38J: rows 9a2 and 9a3, a heading in a fold title). It starts the hub of `packages/hub/dist` in the process of the script, with the TLS listener and a test certificate from openssl, and `vite preview` for Chromium. In Chromium, with two pages on the same hub, it checks a fold by a click with the line numbers and the marker, the export and the second page, the fold after a reload, the caret rule, the find panel, **Fold all headings**, and **Go to heading** in a fold, the key and the palette commands, a list item fold, the toggle block (the slash menu, `Mod+Enter`, the sync, a close on one page only, Export, the import, the Source view, `>> `, and Backspace), unit 30B (`Mod+Enter` on a toggle, a heading, a list item, a task, a table, and a code block, Enter in a toggle title (unit 32A: a closed toggle with a body, an open one, an empty body with a second Enter that leaves the toggle, the text after the caret with one `Mod+Z`, and Enter in a heading and a list item), `Tab` into a toggle and a list item with the second page, `Shift+Tab`, a selection over two blocks, one `Mod+Z` for a `Tab`, one `Mod+Z` for a `Tab` and for a `Shift+Tab` right after typing with no pause (unit 30C), Backspace and Enter on an empty nested line, `Tab` in a table, a code block, and the link picker, a drag with the block handle onto a closed toggle and into an open body, and an old fold store of an empty document), unit 33A (Shift+Enter in a toggle title does nothing: a closed toggle with the caret at the end, at the start, in the middle, with a selection, and pressed twice, an open toggle, one `Mod+Z` that takes back an X typed before it, an empty title, an outer and an inner title, each with the same document, the same Export Markdown, and no console error, and Shift+Enter still makes a hard break in a paragraph, a heading, a list item, and a toggle body), the indent guides and their options, the contrast of the guides and the fold arrows in all 15 themes, Page setup (the six fields, a reload, the toolbar at 1200 px, and Reset all), no sideways scroll with the widest values, and print. In WebKit with the `iPad Pro 11` profile over `https`, it checks the arrows on a touch screen, a fold and a toggle by tap, the Source view of a toggle, `Tab`, `Shift+Tab`, and `Mod+Enter` with a hardware keyboard, and Page setup in portrait. Pass `--out <dir>` for the screenshots.
- `node scripts/verify-print-browser.mjs` checks unit 28D, D4 (14 rows). It starts the hub of `packages/hub/dist` in the process of the script, with the TLS listener and a test certificate from openssl, and `vite preview` for Chromium. In Chromium, it checks that the palette command **Export as PDF** calls `window.print` once (a stub, so no print sheet opens), that `Mod+P` opens the palette and does not print, and, in the print media of the page, no app chrome, the title on top, the folded blocks and a closed toggle open, links and text colours, a PDF of the page with the title and a body line (`page.pdf`, read by `scripts/lib/pdf-text.mjs`), Page setup, and the rich document in Source mode with a dark theme. In WebKit with the `iPad Pro 11` profile over `https`, it checks that inline code keeps the spellcheck of iPadOS, the command from the palette row of the sidebar, the print media, and no console error. Pass `--out <dir>` for the PDF and the screenshots.
- `node scripts/verify-page-browser.mjs` checks unit 30A, the guide fixes of unit 30B, the fonts and colours of unit 30C, the Marker gap and the code font of unit 31A, and unit 32C: the line numbers after a style change and the space of a divider (43 rows), with no hub, with `vite preview` for Chromium and for WebKit with the `iPad Pro 11` profile. In Chromium it measures each list marker (the dot, the number, the checkbox), the toggle arrow open and closed, and the fold arrows of a heading and a list item: the centre within 1 px of its first line, and the gap 0.3em within 0.6 px. It measures at the defaults, at font sizes 12, 16, 20, and 24 px with line spacings of the theme, 1.00, 1.60, and 2.40, and in all 15 themes, and prints `MEASURE` lines. It also checks the guides below the parent markers, the **−** and **+** buttons of each slider with the mouse and the keyboard, **Grid inside indents** (the text and the guides on the steps), **Page rulers** (all and 3), the colour, the opacity, the thickness, the style, and the max in the editor, the code block, and the Side by side source, **Reset all**, a stored text of unit 28C, and no console error. Unit 30B: it measures the space from each page ruler to the first letter of each line (at least 1 px) and from the fold arrow of each nested list item, and of a list item in a toggle body, to every guide around it (at least 2 px), in the default and the grid mode. Unit 30C: it checks the three lists of Page setup (Document theme first, each font option in its font), Color theme Nord (the colours of the text, the heading, the list, the title, the Markdown source, and the chrome, with the fonts unchanged), the note in the place of the toolbar theme list with the toolbar in one row, the hint of the theme picker, Text font Palatino and Code font Ubuntu Mono (the text, the title, the block numbers, the code block and its numbers, and the source), a reload, the fallback to the `theme:` line when the document theme changes, the print sheet, and Reset all. Unit 31A: the Marker gap slider (0.20 to 1.00 em, the default with nothing on the page, + and - give back the same computed style of the editor), the markers at 0.20em and 1.00em at three font sizes, the guides and the fold arrows in the three guide modes at both ends, the print sheet at both ends, a reload, Reset all, and the code font: in all 15 themes the lines, the line numbers, and inline code use the code stack of the theme, each number sits on its line, each indent mark on its column, the code rulers stand every 4 characters, and a Code font of Page setup still wins. A row that needs the Marker gap fails, and the check goes on, on a build with no Marker gap. In WebKit it measures the markers at the defaults and at 24 px with 2.40, the fold arrow of a nested item, the grid mode, the three lists of unit 30C live and after a reload, and the Marker gap at 1.00em with a reload and the code font in 4 themes (unit 31A). Pass `--out <dir>` for the screenshots.
- `node scripts/verify-colors-browser.mjs` checks unit 30D, the colour parts of unit 31A, and the whole-block background of unit 32A (38 rows). It starts the hub of `packages/hub/dist` in the process of the script, with the TLS listener and a test certificate from openssl, and `vite preview` for Chromium. In Chromium it checks the colour menu, each of the 9 text colours and 9 backgrounds on a word with the computed colour and the selection after the pick, the Markdown of Export, a reload, the dark theme Nord, the Color theme of Page setup (Gruvbox dark and Solarized light), **Default**, the keys of the menu, `Mod+Shift+H`, the palette rows, a second client, the Markdown source and Side by side, a copy and a paste inside x-editor, a paste of HTML from another app, a file with spans in every place (byte for byte in the source), the print media with a PDF, the contrast in all 15 themes, and the toolbar on one row at 1200 px. Unit 32A: a background with a caret and no selection on a paragraph, a heading, a list item, a task item, a quote, and a table cell (one span, the tint 0.18, the caret kept), a selected word and a text colour with a caret as in 1.2.1, the hint of the menu, a toggle closed, open, and nested (the box around the title and the body with the arrow inside it, and a solid colour for a box inside a box), Export and the source (`<details style="background-color: NAME">` and the one span), a reload, a second client in both directions, replace, Default, and a partial span, `Mod+Shift+H`, print with a PDF, and the default text on 19 coloured toggles in all 15 themes (at least 4.5:1). Unit 31A: bold, italic, red, blue, and a yellow background typed and picked in a real editor give one line with each bold and italic in one piece, in Export, in the source, and after a reload. `Mod+Shift+H` with no stored colour, with a name outside the 9, and with broken JSON takes the key and colours nothing, a pick is stored, the key applies it after a reload, and Reset all of Page setup keeps it. In WebKit with the `iPad Pro 11` profile over `https`, it checks the colours of the first client, a tap on the button, on an entry, and outside the menu, the stored last colour after a reload (unit 31A), and a tap that colours a block and a toggle with no selection (unit 32A). Pass `--out <dir>` for the screenshots.
- `scripts/lib/pdf-text.mjs` reads the text of a PDF that Chromium writes, with no dependency: it inflates the Flate streams, reads the `/ToUnicode` maps, and decodes the `Tj` and `TJ` strings. `pdftotext` is not on `my-mini`.
- `node scripts/capture-docs-screenshots.mjs` makes the screenshots in `docs/images` again, with sample text only. Unit 30D adds `colors.png` and `page-setup-fonts.png` (the whole **Fonts and colors** block, because the dialog is as high as the window). Unit 32A adds `block-colors.png` (two coloured paragraphs and three coloured toggles, one inside another), and `colors.png` shows the hint of the menu. Unit 34B changes the script to open the row menu (`rowMenuAction`) for pin, rename, delete, move, and template, and makes 22 images again that show the document list with one line for each row. The last run had 62 rows and 33 images with 2017 KB. Each image must be at most 1280 x 800 pixels and less than 200 KB, and all images together less than 3 MB. Pass `--out <dir>` to write them to another folder.

Check that typed text survives a reload or a quit right after the last key,
with no hub. The script runs 8 tries of each case by default:

```sh
node scripts/diagnose-text-reload.mjs --tries 8
```

### Webview diagnostics

ADR Decision 7 names one trigger test for the desktop shell. The test opens
the editor in Chrome and in Epiphany on Ubuntu 24.04. It records whether
backspace, IME composition, and the clipboard work in both.
`scripts/run-webview-diagnostics.mjs` runs the part of that test that a
script can drive, through Playwright.

```sh
pnpm diagnostics
pnpm diagnostics --engine chromium
pnpm diagnostics --engine webkit
```

- `--engine` takes `chromium`, `webkit`, or `both`. The default is `both`.
- The script starts its own dev server on a free port, never 5173 or 17017, and needs no hub.
- Epiphany is not a Playwright browser. `webkit` is the closest Playwright engine to the WebKitGTK of Epiphany, and the script prints that substitution.
- If a browser is not downloaded, the script prints the exact `pnpm exec playwright install <engine>` command and exits 1. It never downloads a browser itself.
- The script prints a result table, a summary line, and a manual checklist for real Epiphany. The checklist covers the parts that a script cannot drive, for example a real IME.
- It writes the same report to `webview-diagnostics-<engine>-<timestamp>.txt` in the temporary folder of the system, never into this repository, and prints that path.

## Test all three machines

Run one command on this Mac. It tests this Mac and the remote machines over
SSH, and it puts every log into one local folder.

```sh
pnpm verify-fleet --bootstrap
```

- Options:
  - `--hosts my-mini,my-linux` names the remote machines. These two are the default.
  - `--bootstrap` allows an install of Node.js or pnpm for the user only, with no `sudo`.
  - `--repo-path <path>` sets the remote clone. The default is `~/projects/x-editor`.
  - `--skip-unit`, `--skip-desktop`, and `--out <dir>` skip a phase or move the logs.
- Phases, in order:
  1. Preflight: SSH reach, the platform, and the LAN address of this Mac.
  2. Toolchain: Node.js 20.19.0 or newer, and pnpm, on each remote machine.
  3. Code sync: a `git bundle` of HEAD over SSH, then `pnpm install --frozen-lockfile`.
     - The sync does not use GitHub, so commits that are not pushed reach the remote machines.
     - A remote clone with uncommitted changes is never reset. That machine stops.
  4. Unit checks: `pnpm typecheck` and `pnpm test` on all machines at once.
  5. Live sync: one hub on this Mac, and one headless client on each machine.
     - A chain in one room proves that each machine reads the edits made before it.
     - Concurrent writes in a second room prove that every machine ends with the same text.
  6. Desktop: `pnpm verify-desktop` on each machine, one at a time.
     - On Ubuntu 24.04, the test run turns the Chromium sandbox off. The app never does.
- Logs:
  - `.fleet-logs/<timestamp>/` holds `summary.txt`, `summary.json`, `run.log`, and one folder for each machine.
  - Each machine folder holds one log for each phase, with the exact command and its full output.
  - The script masks tokens and private keys before it writes any log.
- First run on `my-mini`: `--bootstrap` installs pnpm into `~/.local`, and the clone goes to `~/projects/x-editor`. `summary.txt` lists every item that the run installed.
- Stop the run with Ctrl+C:
  - The running steps stop. A check that did not start reads SKIP.
  - The cleanup then stops the remote steps of this run and removes its temporary folders.
  - A second Ctrl+C does not stop the cleanup. Wait for the summary.

To test remote machines over SSH, always use `pnpm verify-fleet` on this
machine.

### Test Ctrl+C with fake machines

This test connects to no machine. It puts fake `ssh` and `scp` programs at
the front of `PATH`, and it uses fake host names.

```sh
pnpm verify-fleet-sigint
```

- The test starts `verify-fleet` and presses Ctrl+C two times: one time during the toolchain phase, and one time during the cleanup.
- It does this two times: with `node scripts/verify-fleet.mjs`, and with `pnpm verify-fleet`, where pnpm is the parent process.
- The test makes sure that:
  - the run stops with exit code 130, and no process of the run stays,
  - every cleanup step runs to its end,
  - the table has one row for each check, and the checks that did not start read SKIP,
  - the toolchain rows only say that the run stopped during the check,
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
     - The script makes sure that the package holds no `.env`, `google-token.json`, or `.x-editor-data`.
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
     - `X_EDITOR_DRIVE=0` is set. A new profile holds no **Act as hub** choice, so no hub starts.
     - Before the start, the script takes two files out of the image:
       - `x-editor.desktop` must hold Name, Comment, Categories, Icon, and StartupWMClass.
       - The icon must be the committed `icon.png`, byte for byte, at 512 x 512 pixels.
  5. Checks through the Chrome DevTools Protocol on 127.0.0.1 of the Ubuntu machine:
     - The window title ends with "x-editor", and the editor mounts and takes typed text.
     - The clipboard bridge of the preload script exists, and a round trip works. The check puts the earlier clipboard text back.
     - The page is the `index.html` inside the package, not a dev server.
     - A full page load gives no console error. Each error names its frame type (main frame, iframe, or worker), its world, and its page address.
     - No TCP socket uses port 17017 while the app runs.
     - The app quits within 10 s after its window closes, and no process stays.
     - A screenshot of the window comes back to this Mac.
  6. Cleanup: the temporary folder goes, with the clone, `node_modules`, and the build output. A FUSE mount of the run that is still there is unmounted first.
- Logs:
  - `.fleet-logs/<timestamp>-appimage/` holds `summary.txt`, `summary.json`, `run.log`, and one folder for each machine.
  - The Ubuntu folder holds one log for each phase, `app.log` of the packaged app, and `appimage-window.png`.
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
    - The desktop entry goes to `~/.local/share/applications/x-editor.desktop`, with `MimeType=text/markdown;` and `Exec="<AppImage>" %F`. The install then runs `update-desktop-database` on that folder, when the command exists.
    - The default app for Markdown files stays as it was (Unit 29A, user choice "Restore GNOME Text Editor"). The install reads `xdg-mime query default text/markdown` before it writes the entry, and again after `update-desktop-database`. If another app was the default and `x-editor.desktop` is the default after, the install runs `xdg-mime default <old app> text/markdown`. If no app was the default before, the install writes no default.
    - The icon goes to `~/.local/share/icons/hicolor/512x512/apps/x-editor.png`.
- Options:
  - `--host <name>` installs on one machine only: `local` for this Mac, `my-mini`, or `my-linux`.
  - `--dest <folder>` installs into another folder on every machine. Use it for a test.
    - On Ubuntu, the desktop entry and the icon then go into `<folder>/share`. The install only reads the default app for Markdown files and never writes it.
  - `--restart` quits a running x-editor, installs, and starts it again.
    - Unit 34F: on macOS the start uses `open -g`, so the app opens in the background and the app that you work in keeps the focus.
    - Unit 35A: `open -g` alone was not enough. The start also passes `--args --x-editor-background-start`, and the app shows its first window with `showInactive()`.
    - Ubuntu has no such flag. The start there is unchanged, and the window manager decides about the focus. This is not tested, because `my-linux` was off.
  - `--out <dir>` moves the logs.
- Phases, in order:
  1. Preflight: the local git state, a `git bundle` of HEAD, and a new temporary folder on each machine.
  2. Running app check: a machine where x-editor runs is skipped, with a message.
     - With `--dest`, only an app inside that folder counts. The real app in `/Applications` or `~/Applications` keeps running next to the test install. On Ubuntu, the check reads the path of each running AppImage file from the process list.
     - With `--restart`, the script sends the app a normal quit signal just before the install.
     - The script never stops the app by force. If the app does not quit within 20 s, that machine is skipped.
  3. Code sync: the bundle goes to each machine over scp, the same way as `pnpm verify-fleet`.
  4. Build, on all machines at once: `pnpm install --frozen-lockfile`, the editor, the desktop app, and `electron-builder`.
     - macOS builds an unpacked `x-editor.app`. It needs no DMG.
     - Ubuntu builds the AppImage.
     - A build that fails with `ENOTFOUND`, `EAI_AGAIN`, or `ETIMEDOUT` in its output runs one more time after 10 s. The row then names the retry, for example `PASS after 1 retry: ENOTFOUND github.com`. Any other failure does not retry.
  5. Install, one machine at a time:
     - An app that is already at the target becomes one backup: `x-editor.app.previous` or `x-editor.AppImage.previous`. The install replaces an older backup.
     - macOS copies the app with `ditto`.
     - A table row makes sure that the installed app matches the build, with the same app id and product name. On macOS, the row names the version of the installed bundle.
     - On Ubuntu, the row **Default app for .md files kept** names the default for `text/markdown` before and after the install, and the app that the install put back. It is a PASS when the default after is not `x-editor.desktop`, or when it was `x-editor.desktop` before. It is a WARN when no app was the default before and `x-editor.desktop` is the default after. It is a SKIP with the reason when the machine has no `xdg-mime`.
  6. Google OAuth client file, right after each install: `google-oauth-client.json` with mode 600 in the user data folder of the app (see [File storage](#the-google-oauth-client-of-the-desktop-app)).
     - The values come from `X_EDITOR_GOOGLE_CLIENT_ID` and `X_EDITOR_GOOGLE_CLIENT_SECRET` in the `.env` file of this Mac.
     - They go to each machine on stdin. The logs show `stdin: not logged`.
     - With `--dest <folder>`, the file goes into `<folder>/x-editor-user-data/` instead, so a test install never writes to the real user data folder.
     - With no values in `.env`, the row is SKIP, and File storage stays off on that machine.
  7. Launch check, right after each install. With `--restart`, it runs before the real app starts again.
     - Unit 34F: the check sets `X_EDITOR_TEST_BACKGROUND=1`, so its window does not take the focus of the user (see [Test runs stay in the background](#test-runs-stay-in-the-background-unit-34f)).
     - The installed app starts with a temporary profile (`--user-data-dir` in the build folder).
       - Your documents and settings stay untouched.
       - A running x-editor does not block the check, because the profile folder differs.
     - The check reads the window over the DevTools port on 127.0.0.1 (`scripts/appimage-cdp-probe.mjs --action launch`):
       - The editor loads from the package, the preload of the real page ran (its `window.xEditorHostClipboard` bridge exists), and a full page load gives no console error.
       - Unit 28D: the probe waits for the first load before it turns on its console listeners, then reloads the page with the listeners on. The window starts with the initial empty document of Chromium (origin `://`), and Electron runs its sandboxed preload bundle in the "Electron Isolated Context" world of that document with no startup data. That logs "sandboxed_renderer.bundle.js script failed to run" and "Cannot destructure property 'preloadScripts' of 'binding.startupData' as it is null". The document never shows. A probe that listened before the first navigation saw both errors (the `--restart` run at `6938d54`, load average 43). The console row names the address of the window when the probe attached.
       - The check types nothing and does not touch the clipboard.
     - The app starts no hub and joins no hub:
       - A new profile holds no **Act as hub** choice and no hub address.
       - `X_EDITOR_HUB_PORT` is a free port, never 17017, and `X_EDITOR_DRIVE=0` is set.
       - A row counts the TCP sockets of the app on port 17017. It must be 0.
     - On Ubuntu, the app starts from the `Exec` line of the installed desktop entry, with no `--no-sandbox`.
       - A row makes sure that each renderer process runs with the Chromium sandbox: seccomp mode 2 and a namespace of its own.
       - The row is a WARN, not a FAIL, when the `AppRun` script of the AppImage added `--no-sandbox` because unprivileged user namespaces do not work. The row names the reason, for example `kernel.apparmor_restrict_unprivileged_userns=1`.
       - Every other sandbox failure is a FAIL.
     - Unit 26B-fix: the check copies the OAuth client file that the install wrote into the temporary profile, with mode 600. A row makes sure that the app log says `File storage uses the Google OAuth client from the user-data-file`, and that the login status file of the app names the same source and the user data folder name `@x-editor/desktop`. The row is SKIP when this Mac has no client. The profile has no Google token, so the app makes no Google request.
     - SIGTERM quits the app. All its processes must end within 30 s on the clock, and the temporary profile goes.
       - If the quit takes more than 5 s, or the app does not quit, the check keeps a copy of the app log in `app.log` in the log folder of the machine.
       - On macOS, the check then also runs `/usr/bin/sample <main pid> 3` one time and keeps the output in `quit-sample.txt` next to `app.log`. The full path matters, because `sample` on the `PATH` of this Mac is a Python script of miniforge.
       - Ubuntu takes no sample.
  8. Cleanup: the temporary folder goes, with the clone, `node_modules`, and the build output.
- The `RESULT:` line counts WARN rows apart, for example `RESULT: 42 passed, 0 failed, 0 skipped, 1 warning`. A WARN row does not change the exit code. A run with no WARN row prints the line with no warning count.
- Your documents stay. In the `userData` folder of the app (`@x-editor/desktop`), the install writes `google-oauth-client.json` only, and touches no other file. It never changes the app id (`com.x-editor.desktop`) or the product name (`x-editor`), so the new app reads the same folder.
- The app is not signed. This is a personal project for three known machines.
- Ubuntu 24.04 blocks the user namespaces that the Chromium sandbox can use:
  - The desktop entry does not turn the sandbox off.
  - The `AppRun` script inside the AppImage (from electron-builder) adds `--no-sandbox` by itself when `unshare -Ur true` fails. The app then starts, but with the Chromium sandbox off.
  - On `my-linux`, `kernel.apparmor_restrict_unprivileged_userns` is 1, and `sudo` needs a password, so no AppArmor profile is installed.
  - The summary prints two `sudo` commands that add an AppArmor profile for the installed path. The profile is not tested for x-editor.
- Logs: `.fleet-logs/<timestamp>-install/` holds `summary.txt`, `summary.json`, `run.log`, and one folder for each machine.
- Stop the run with Ctrl+C: the running steps stop, and the cleanup removes the temporary folders. An install that already started its final swap finishes it, so the target never stays empty.

### Test the install script with a fake machine

This test connects to no machine and installs nothing. It puts fake `ssh`
and `scp` programs at the front of `PATH`.

```sh
pnpm install-fleet-harness
```

The test runs these cases:

- A normal install, a skip for a running app, a `--restart`, and a Ctrl+C during the build.
- A launch check with the sandbox off because of the `AppRun` fallback: a WARN row, and exit code 0.
- A launch check with the sandbox off for another reason: a FAIL row, and exit code 1.
- A launch check with an app that shows no editor.
- A fake builder that fails one time with `getaddrinfo ENOTFOUND github.com`: one retry, and a PASS row that names it.
- A fake builder that fails two times with `ENOTFOUND`: a FAIL row that names the retry.
- A fake builder that fails with a compile error: no retry.
- Unit 26B: the Google OAuth client file goes to the fake machine on stdin, with the exact JSON of a fake `.env` file, and no log holds the values. A `.env` file with no client gives a SKIP row.
- Unit 26B: the real app runs from an AppImage outside the `--dest` folder. The test install goes on and quits nothing.
- Unit 26B-fix: the launch row of the OAuth client file passes in a normal install, is SKIP with no client in `.env`, and fails when the app finds no client file.
- Unit 29A: the row **Default app for .md files kept**. An install with `--dest` reads the default and never writes it. An install with no `--dest` gives a PASS when another app stays the default, and a PASS that names the put-back app when x-editor took the default. No default before gives a WARN, and a machine with no `xdg-mime` gives a SKIP. The unit tests in `packages/hub/tests/install-core.test.ts` run the guard in `bash` with a fake `xdg-mime`.

## Machine setup

The fleet scripts use the SSH aliases `my-mini` and `my-linux`.

| Machine | System | Node.js and pnpm |
|---|---|---|
| This Mac (MacBook Pro) | macOS 15.7.3 | Node.js 26.7.0, pnpm 12.4.1 |
| `my-mini` | macOS 15.6 | Homebrew Node.js 24.6.0, pnpm 12.4.1 in `~/.local/bin` |
| `my-linux` | Ubuntu 24.04.5, Wayland | Node.js 24.21.0, pnpm 12.5.1 |

- On `my-linux`, the test runs of `verify-desktop` pass `--no-sandbox` only through `X_EDITOR_VERIFY_ELECTRON_ARGS`.
- Playwright Chromium is not installed on `my-mini`, so the browser checks run on this Mac.

### Set up an Ubuntu machine

After you pull this repository on the Ubuntu machine, run
`scripts/setup-ubuntu.sh`. The script checks Node.js and pnpm, removes a
stale `node_modules` tree, and installs the dependencies again. It then
makes sure that the Linux native binding of the `rolldown` bundler exists.

```sh
scripts/setup-ubuntu.sh
```

Pass `--yes` to skip every confirmation prompt. Pass `--help` to print the
usage. The script refuses to run on a machine that is not Linux. It never
runs `sudo` itself. It only prints a `sudo` command for you to run by hand,
for example the `epiphany-browser` install line at the end.

### Build the Linux AppImage on the Ubuntu machine

Run this on the Ubuntu machine itself, after you pull this repository.

```sh
pnpm build-appimage
```

The script checks Node.js, FUSE, and the system libraries that Electron
needs. It warns about the Electron download of about 300 MB. It builds the
editor and the desktop bundles, and runs `electron-builder` for the Linux
AppImage x64 target. It prints the path and the size of the file.

The app can stop with a message that names "The SUID sandbox helper binary
was found". The cause is a known Ubuntu 24.04 defect, not a bug in this
project. Ubuntu 23.10 and later restrict the unprivileged user namespace of
the Chromium sandbox through AppArmor by default. The script prints an
AppArmor profile at the end of the build, which grants this one file a
`userns,` permission. It also prints a manual `--no-sandbox` flag, as a
choice that you can make by hand. The code of this project never sets that
flag for you. Neither printed fix is tested for x-editor.

FUSE 2 must be present to run the AppImage. On Ubuntu 24.04, install it with
`sudo apt install libfuse2t64`. Ubuntu renamed the package from `libfuse2`
in that release. The script checks for it and prints the same command if it
is missing.

### Run the hub as a service on macOS

`scripts/install-hub-service.sh` installs the hub as a `launchd` agent of
your own user, at `~/Library/LaunchAgents/com.x-editor.hub.plist`.

```sh
scripts/install-hub-service.sh
```

An agent runs as the logged-in user and needs no `sudo`. It starts at login,
not at boot, and the macOS local network privacy policy applies to it.

The script finds `pnpm` on your `PATH`, writes the plist from
`scripts/com.x-editor.hub.plist.template`, then loads and starts the
service. It waits for the hub to bind port 17017. If the hub does not
start, it fails and prints the log paths.

Check the service:

```sh
launchctl print gui/501/com.x-editor.hub
tail -f ~/Library/Logs/x-editor/hub.out.log
tail -f ~/Library/Logs/x-editor/hub.err.log
scripts/install-hub-service.sh --uninstall
```

If your user ID differs, replace `501` with the number that `id -u` prints.
The uninstall step stops the agent and deletes the plist. It does not
delete the log files or `.x-editor-data/`.

### Run the hub as a root daemon instead

A `launchd` daemon runs as root from `/Library/LaunchDaemons/`, starts at
boot before any login, and needs `sudo` to install. The macOS local network
privacy policy does not apply to a daemon. That policy applies only inside
the login session of a user.

This project does not install a daemon. The hub process reads this
repository under your own home folder, and a root process that reads a user
folder can hit file permission problems. Build a daemon variant only if the
hub must run on a machine where no user logs in, for example a headless
server.
