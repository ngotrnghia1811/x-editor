# The visual issue tool

Unit 34E (Q-A 9.9, 10.4 to 10.6). This guide names the code, the storage, the routes, the tests, and the review commands of the visual issue tool. The words and the sizes come from the oc2 skill `visual-issue-tool`. The owner knows them from three other tools. Keep them.

## What the owner sees

- A round button of 40 x 40 pixels with the label **Report a visual issue**. It sits 16 pixels from the right edge and 16 pixels from the bottom edge of the window.
  - The status row of x-editor is at the top of the page. The button at the bottom right never covers the connection status at the right end of that row.
  - The button shows in the desktop app (macOS and Ubuntu), in a browser tab, and in the iPad web app.
  - Focus mode hides it. Print and **Export as PDF** hide it.
  - Settings has no switch to hide it.
- A click on the button dims the page. The owner drags over the part of the screen with the issue.
  - Esc drops a drag and keeps the selection. A second Esc stops the selection.
  - An area under 16 x 16 pixels takes no picture.
- The editor shows the picture of the area.
  - The red pen draws on it. **Undo** removes the last stroke. **Clear** removes all strokes.
  - The comment is required, from 1 to 5000 characters.
  - **Cancel** closes the editor. **Send issue** sends the report, and the toast says `Issue sent. Thank you.`
  - If the send fails, the editor stays open with the drawing and the comment. The owner can send again.
- Settings has a section **Visual issues** (`Mod+,`, or the palette command **Settings: Visual issues**).
  - It shows the count of open reports, then the reports. Open reports come first, then resolved reports. Each group has the newest report first.
  - A small picture of each report opens at full size with a click.
  - An open report has the field **Resolution note (optional)** and the button **Mark resolved**.
  - A resolved report stays on the list with its note.
  - There is no delete and no reopen.

## The reports folder

The hub stores each report in its data folder. The folder `visual-issues/<id>/` holds two files: `report.json` and `picture.png`.

- The data folder is one of these:
  - `X_EDITOR_HUB_DATA_DIR`, when the variable is set.
  - `<userData>/hub-data` for the hub inside the desktop app (**Act as hub**).
  - `<repo>/.x-editor-data` for `pnpm hub`. `.gitignore` lists this folder.
- A report is never inside the repo, except in `.x-editor-data/`.
- The id has the form `YYYYMMDDTHHMMSSZ-xxxxxx` (UTC time, then 6 hex characters).
- The hub writes both files into a hidden temp folder (`.<id>.<pid>.tmp`) first. Then it renames the folder. A client never sees half a report.
- A resolve writes `report.json` again, through a temp file and a rename.

## The report fields

| Field | Meaning |
| --- | --- |
| `version` | The format of the file. Today it is 1. |
| `id` | The id of the report and the name of its folder. |
| `status` | `Open` or `Resolved`. |
| `comment` | The text of the owner, from 1 to 5000 characters. |
| `screen` | The x-editor screen: `editor`, `settings`, `files`, `trash`, `versions`, or `palette`. |
| `document` | The title of the open document, or `null`. |
| `viewMode` | `Editor`, `Source`, `Side by side`, or `Web`, or `null`. The hub test `packages/hub/tests/visual-issues.test.ts` keeps this list equal to the view mode labels. |
| `window` | `{ width, height }` of the window in CSS pixels. |
| `theme` | `light` or `dark`. |
| `createdAt` | The time of the send, as an ISO string. |
| `picture` | `{ file, width, height, bytes }`. The file is `picture.png`. |
| `resolution` | `null` for an open report. For a resolved report: `{ note, at }`, with the note trimmed and `at` as an ISO string. |

## The routes

The hub serves these routes on port 17017 and on the TLS port 17018 of the iPad web app. Both listeners share one handler (`handleHttp` in `packages/hub/src/server.ts`).

| Route | Answer |
| --- | --- |
| `GET /visual-issues` | 200 with `{ open, resolved, reports }`. Open reports come first, then the newest first. |
| `GET /visual-issues?status=open` or `?status=resolved` | The same, with only that status in `reports`. Another value gives 400. |
| `GET /visual-issues/<id>` | 200 with the report, or 404. |
| `GET /visual-issues/<id>/picture.png` | 200 with `image/png`, or 404. |
| `POST /visual-issues` | 201 with the report. 400 for a bad body or comment. 413 for a picture over 4 MB, or a body over 6 MiB. |
| `POST /visual-issues/<id>/resolve` | 200 with the report. The body `{ "note": "..." }` is optional (at most 2000 characters). 404, 409 for a second resolve, 413 for a body over 64 KiB. |

- The body of `POST /visual-issues` has these keys: `picture` (a `data:image/png;base64,...` address), `comment`, `screen`, `document`, `viewMode`, `width`, `height`, and `theme`. Another key gives 400.
- Every other method on these paths gives 405. There is no delete route and no reopen route.
- x-editor has no sign-in. The write guard is the origin policy of the hub (`packages/hub/src/origin-policy.ts`).
  - A request with a foreign `Origin` header gets 403 on every method, a read too. The hub writes nothing.
  - A request with no `Origin` header passes, as it does for `/trash`. A tool such as `curl` sends none.
  - Allowed origins: the loopback addresses, `file://`, the origins of the iPad web app, and the origins in `allowedOrigins`.
- The hub has its own body limit for these routes (6 MiB for a send and 64 KiB for a resolve). The limit of 1 MiB of the delete routes does not apply.
- The desktop page cannot fetch the hub directly, because its CSP allows `ws:` and not `http:`. It uses 4 IPC bridges. See "The code" below.

## The code

- Hub, `packages/hub/src/`:
  - `visual-issues.ts`: the store (list, read, picture, create, resolve), the limits, the id form, and the body checks.
  - `server.ts`: `handleVisualIssueRequest`, the body reader with its limit, and the origin check in `handleHttp`.
  - `lib.ts`: exports for the desktop bridge (`isVisualIssueId` and the limits).
- Desktop, `packages/desktop/src/`:
  - `main/hub-visual-issues.ts`: the 4 bridges. The send has a size cap of 6 MiB, and the picture read has a cap of 4 MiB.
  - `shared/ipc-channels.ts` and `preload/index.ts`: the 4 channels `hub:list-visual-issues`, `hub:send-visual-issue`, `hub:resolve-visual-issue`, and `hub:read-visual-issue-picture`. Both files keep the same text.
  - `main/index.ts`: the handlers, through `handleTrusted`, so only the app page can call them.
- Editor, `packages/editor/src/`:
  - `visual-issues/visual-issue-logic.ts`: the words, the sizes, and the pure rules (area, shrink steps, comment, order, fields).
  - `visual-issues/capture-area.ts`: the picture, with `html-to-image`, the exclude filter, and the scroll fix.
  - `visual-issues/visual-issue-reporter.ts`: the button and the selection layer.
  - `visual-issues/visual-issue-editor.ts`: the pen editor.
  - `visual-issues/visual-issue-toast.ts` and `visual-issues/visual-issues.css`: the toast and every style, with the theme variables.
  - `workspace/hub-visual-issues.ts`: the client of the routes (a bridge on the desktop, `fetch` in a browser).
  - `settings/visual-issues-section.ts`: the section of Settings.
  - `main.ts`: the registration of the section and the start of the tool.

## The picture

- Every element of the tool has the attribute `data-oc2-visual-issue-exclude`. The capture filter leaves these elements out, so the button and the dim layer never show in the picture.
- `html-to-image` gets `imagePlaceholder` (a blank PNG of 1 x 1 pixel) and `onImageErrorHandler: () => undefined`. Without them, one broken image stops the capture with `[object Event]`.
- The scroll fix draws a scrolled box at its scroll position. The picture uses the same fix as the other tools.
- The limit is 4 MB. The editor shrinks the picture to 3/4, 1/2, and 1/3 of its size until it fits. The pen strokes are merged into the PNG before the check.

## The tests

- Hub routes: `packages/hub/tests/visual-issues.test.ts` (24 tests). It covers create, list, the filter, one report, the picture, resolve, the second resolve (409), a foreign `Origin` (403), a picture over 4 MB (413), bad comments (400), the temp folder and the rename, and a data folder that is a temp folder.
- Editor rules: `packages/editor/tests/visual-issue-logic.test.ts` (23 tests) and `packages/editor/tests/hub-visual-issues.test.ts` (11 tests).
- Desktop bridge: `packages/desktop/tests/hub-visual-issues.test.ts` (7 tests, against a real hub) and `packages/desktop/tests/ipc-channel-names.test.ts`.
- Browser: `scripts/verify-visual-issues-browser.mjs` (33 rows, in Chromium and in WebKit with the "iPad Pro 11" profile).
  - It starts a test hub with a temp data folder. It refuses to run when the folder is missing, is not empty, is outside the temp folder, or is a real data folder.
  - It proves that the picture leaves the tool out. With the exclude filter removed, the row `The picture leaves the tool out` fails.
- iPad web app: one row of `scripts/verify-ipad-browser.mjs` checks the button and the routes on the TLS listener.

Run them with the clean-env wrapper:

```
scripts/dev/cleanenv.sh pnpm test
env -u X_EDITOR_DRIVE node scripts/verify-visual-issues-browser.mjs
```

## Commands for the review (aki-main)

Use the hub that runs on port 17017. Replace `<id>` with an id from the list. Send the `Origin` header that the origin policy allows.

```
ORIGIN='Origin: http://127.0.0.1:17017'
HUB=http://127.0.0.1:17017

# 1. List the open reports (count, then the reports, newest first).
curl -s -H "$ORIGIN" "$HUB/visual-issues?status=open"

# 2. Read one report.
curl -s -H "$ORIGIN" "$HUB/visual-issues/<id>"

# 3. Save the picture to a temp file, then look at it.
curl -s -H "$ORIGIN" -o "${TMPDIR:-/tmp}/visual-issue-<id>.png" "$HUB/visual-issues/<id>/picture.png"

# 4. Resolve the report with a note, after the fix.
curl -s -X POST -H "$ORIGIN" -H 'content-type: application/json' \
  -d '{"note":"Fixed in commit <hash>."}' "$HUB/visual-issues/<id>/resolve"
```

- Step 4 answers 409 when the report is already resolved. A resolve cannot be undone.
- A hub inside the desktop app also listens on 17017. A hub with a changed port needs that port in `HUB`.
- On the machine of the hub, the files are in `visual-issues/<id>/` in the data folder. Read `report.json` there when the hub does not answer.

## Rules for a change

- Keep these words as they are: `Report a visual issue`, `Send issue`, `Issue sent. Thank you.`, `Mark resolved`, `Cancel`, `Undo`, `Clear`, and `Visual issues`.
- Keep the size of the button (40 x 40 pixels) and its place (16 pixels from the right and the bottom edge).
- Keep the attribute `data-oc2-visual-issue-exclude` on every element of the tool.
- Keep `imagePlaceholder`, `onImageErrorHandler`, and the scroll fix in `capture-area.ts`.
- Keep the temp folder and the rename in the store. Keep the origin check for every method on `/visual-issues`.
- Add no delete route and no reopen route. The owner chose a list that only grows.
- Add every new file of the tool to this guide.

## Known limits

- x-editor has no pairing on port 17018. Any device on the Wi-Fi that reaches the port can send reports and read reports and pictures. The owner accepted this, as for `/trash`.
- Reports need the hub. With no hub connection, **Send issue** shows an error and keeps the drawing. Nothing waits in a queue.
- A web image that the page cannot read shows blank in the picture. The capture uses the blank placeholder for any image that fails.
- The area selection is tested with a simulated mouse in WebKit with the iPad profile. A real finger on an iPad is not tested.
- The picture has the size of the area at the pixel ratio of the screen. A very large area on a screen with a high ratio can shrink to 1/3 of its size to stay under 4 MB.
