# ADR 0001: x-editor Architecture

**Date:** 2026-09-14
**Status:** Accepted for Decision 1 through Decision 10. Decision 7 accepted 2026-09-21. Decision 8 and Decision 9 accepted 2026-09-28. Decision 10 accepted 2026-10-04.

## Context

- `x-editor` is a cross-platform, cross-machine text editor for real-time text editing across 3 personal machines.
- One human owns all 3 machines. There is no team, no multi-tenant requirement, and no public deployment.
- The machines run a mix of Ubuntu and macOS. All 3 machines sit on the same WiFi network.
- The user locked a batch of decisions on 2026-09-14 at 15:30. This document records that batch as Decision 1, Decision 5, and Decision 6.
- The batch also set a build principle: a clean codebase that borrows named patterns from other projects, with attribution. That principle appears across every decision below that cites a source project.
- The user deferred one choice, the desktop shell. This document records that choice as Decision 7, with a 4-axis efficiency analysis and a trigger that will settle it.
- The user chose a written architecture decision record over a prototype for this round. This document is that record. It contains no application code.

## Decision 1: Two-tier sync topology

- **Status:** Accepted
- **Decision:**
  - The application uses 2 sync tiers.
  - Tier 1 is the sub-second path. A CRDT travels over a plain WebSocket on the local network.
  - Tier 2 is the durable path. Google Drive `appDataFolder` holds append-only CRDT update chunks.
  - One machine stays awake as the hub for Tier 1. The user accepted this cost.
- **Reasons:**
  - The Google Drive Realtime API shut down on 2019-01-15, and Google shipped no equivalent replacement. Drive cannot serve as a real-time transport.
  - `changes.watch` notification bodies stay empty, as Decision 4 records in detail. The Drive `address` field needs an HTTPS webhook URL, which a laptop on a home network lacks. Drive cannot push real-time events to the application.
  - The local network holds no NAT between the 3 machines on one subnet. A direct WebSocket connection needs no hole punching and no relay server.
  - A durable off-network copy still matters, because Drive keeps the document available if all 3 machines go offline at the same time.
- **Rejected alternatives:**
  - A single Drive-only sync path: rejected. Every Obsidian Drive plugin that works today uses poll-based file sync, with last-writer-wins. This path loses concurrent edits and adds poll latency instead of sub-second sync.
  - A single local-network mesh with no cloud tier: `obsidian-livesync` states in its own documentation that "at least one device must be online to synchronise". A local-only mesh removes the cloud server, but it keeps the always-on-peer requirement, and it loses all history the moment every machine goes offline together.
- **Consequences:**
  - The hub machine must stay awake and reachable for Tier 1 sync to work.
  - If the hub machine goes offline, Tier 1 sync stops. Local edits continue on each machine inside its own CRDT copy. Tier 2 sync through Drive resumes when the machine regains Drive access.
  - The application needs one WebSocket client and one Drive chunk reader and writer, and both feed the same Yjs document. The CRDT merges updates from both tiers on its own, with no separate reconciliation step.

## Decision 2: Yjs as the CRDT engine

- **Status:** Accepted
- **Decision:**
  - The application uses Yjs v13 as the CRDT engine for the document model.
  - The project plans a later move to Yjs v14, once v14 leaves release-candidate status.
- **Reasons:**
  - Yjs v13 is the only engine in the survey with a mature provider ecosystem.
  - Milkdown Crepe's collaboration plugin, covered in Decision 6, already lists `y-prosemirror`, `y-protocols`, and `yjs` as peer dependencies. Yjs matches the editor stack with no adapter layer.
  - Yjs v14 entered release-candidate status on 2026-02-25. It keeps the document format, the update format, and the sync protocol unchanged from v13. A later version bump carries low risk. The only changes are the npm package names, which move to `@y/y` and `@y/protocols`, and a merge of `Y.Map`, `Y.Array`, and `Y.Text` into one `Y.Type`.
- **Rejected alternatives:**
  - Loro 1.13.7: ships `loro-protocol` since 2025, and it stands as the named second-version migration target. Its editor bindings for ProseMirror, TipTap, and CodeMirror stayed in beta as of May 2026.
  - Automerge 3.0, from July 2025: fixed its memory problem. A paste of the text of Moby Dick used roughly 700 MB of memory under Automerge 2 and roughly 1.3 MB under Automerge 3. Its rich-text support stays the weakest of the 3 engines in the survey.
  - Diamond Types and cola: both stay research-grade. Neither ships a network provider, and neither models rich text.
  - Operational Transformation, for example Etherpad 3.3.2 and CryptPad 2026.5.0: legacy for new projects, because OT needs a central server and turns offline editing into the hard case. This project needs offline editing to stay the easy case, across 3 machines that will not always share a network.
- **Consequences:**
  - The application commits to the Yjs document types `Y.Map`, `Y.Array`, and `Y.Text` for the current version.
  - A future move to Yjs v14 needs a package rename and an import rename across the codebase, not a document rewrite.
  - Loro stays the recorded fallback path. See Switch triggers for the condition that reopens this decision.

## Decision 3: LAN WebSocket hub as the real-time transport

- **Status:** Accepted
- **Decision:**
  - The application connects to one nominated hub machine over a plain WebSocket for Tier 1 sync.
  - The application finds the hub through a local discovery broadcast, styled after Syncthing.
  - The application also ships a manual hub address field. This field works with no discovery step, and it never depends on discovery.
- **Reasons:**
  - All 3 machines sit on one WiFi subnet. No NAT sits between them, so the connection needs no hole punching.
  - The discovery protocol borrows its design from Syncthing: broadcast UDP to `255.255.255.255` port `21027` for IPv4, multicast to `ff12::8384` port `21027` for IPv6, an announcement every 30 to 60 seconds, and a cache life of 3 announce intervals.
  - macOS 15 and later block Bonjour operations until the user grants local network access. MDM tools cannot set this permission, and `tccutil` cannot reset it. A persistent bug drops the grant after reboot, and the bug recurred on macOS 15.3, 26.x, and 27.x. A manual hub address field removes this failure mode, because it does not depend on Bonjour or mDNS at all.
- **Rejected alternatives:**
  - `y-webrtc`: its last npm publish is 2023-12-28. Issue #73, filed 2026-04-25, reports that the default `wss://y-webrtc-eu.fly.dev` signalling server opens the socket but never relays the subscribe frame. The WordPress core team wrote on 2026-04-01 that `y-webrtc` "is not recommended unless you are willing to invest in those servers".
  - A full peer-to-peer mesh with no nominated hub: `obsidian-livesync` states in its own documentation that "at least one device must be online to synchronise". A mesh removes the cloud relay, but it keeps the always-on-peer requirement recorded in Decision 1.
  - Iroh 1.0, released 2026-06-15: strong QUIC engineering, but it solves a cross-network problem this project does not have while the 3 machines share one WiFi network.
- **Consequences:**
  - The nominated hub machine carries the same always-awake cost recorded in Decision 1.
  - The manual hub address field ships in the first release. It is not a later fallback feature added after complaints.
  - See Switch triggers for the condition that points this decision toward Iroh 1.0.

## Decision 4: Google Drive `appDataFolder` as durable storage

- **Status:** Accepted
- **Decision:**
  - The application stores append-only CRDT update chunks inside the Google Drive `appDataFolder`.
  - The application requests the `drive.appdata` scope only.
  - Drive never serves as the real-time transport. Decision 1 and Decision 3 cover that role.
  - The storage layout uses one append-only update-log namespace per device, immutable and monotonically numbered chunk objects, and periodic compaction into one snapshot object.
- **Reasons:**
  - The Drive Realtime API shut down on 2019-01-15, and Google shipped no equivalent replacement.
  - Google states that `changes.watch` notification bodies "are always empty (the HTTP request body is empty, i.e., `Content-Length: 0`)". The `address` field needs an HTTPS webhook URL, which a laptop on a home network lacks.
  - Notification channels expire in at most 1 day for `files` and 1 week for `changes`, and they never renew on their own.
  - Drive v3 exposes no `etag` on the `File` resource and no conditional-write precondition. Concurrent writers overwrite each other, with no server-enforced lock and no transaction. An append-only chunk log avoids this problem, because each write creates a new immutable object. No write overwrites shared state.
  - Google classifies `drive.appdata` and `drive.file` as non-sensitive scopes, and Google states that a non-sensitive scope needs no additional security assessment. Restricted scopes such as `drive`, `drive.readonly`, and `drive.metadata` need an annual CASA security assessment, so the project avoids them.
  - Google's personal-use exception applies here, because one person owns all 3 machines: "One use case is if you are the only user of your app or if your app is used by only a few users, all of whom are known personally to you." The project stays in Testing mode with 3 test users for now. The user plans to publish the Cloud project to "In production" with the current Branding links (Decision 10). A login made in Testing mode ends after 7 days, because Testing mode ends each refresh token after 7 days.
  - The chunk layout borrows the content-chunking pattern from `vrtmrz/obsidian-livesync` (MIT license). This pattern also brings chunk-level conflict handling at the chunk boundary. The project can add that project's end-to-end encryption pattern later, where the remote stores ciphertext only. This addition is optional. It is not a locked requirement of this ADR.
  - The object-storage-backed document store design borrows from `jamsocket/y-sweet` (MIT license). Upstream stewardship weakened after the Jamsocket platform ended on 2026-03-04. The project treats `y-sweet` as a design reference, not as a runtime dependency.
  - The compaction cycle borrows the snapshot-plus-scattered-updates pattern from Loro. Automerge's `StorageAdapter` contract documents the same concurrent-write safety property, for the same reason: writes append rather than overwrite.
- **Rejected alternatives:**
  - A filesystem mount of Drive, for example through rclone, for the write path: rejected. rclone's own documentation states that filesystems expect 100 percent reliability, and cloud storage falls short of that standard. Its `--vfs-write-back` setting defaults to 5 seconds after last use, so a save is not durable at the moment the editor reports it as saved.
  - Drive revisions as the document history store: rejected. Unpinned revisions purge 30 days after newer content uploads, and pinned revisions cap at 200. Document history must live inside the CRDT instead.
- **Consequences:**
  - The application needs truncated exponential backoff, with a maximum backoff of 32 or 64 seconds. Drive quotas as of 2026-05-01 cap at 1,000,000 quota units per minute per project, 325,000 per minute per user per project, and 1 TB egress per day. A caller that exceeds these limits receives a `403: User rate limit exceeded` or a `429: Rate limit exceeded` error.
  - The application needs a compaction routine that folds old chunks into one snapshot object. This routine follows the Loro pattern, so the `appDataFolder` does not grow without limit.
  - Drive access failures never block local editing, because Drive holds durable storage only, and Tier 1 sync does not depend on it.
  - A Joplin maintainer answered on 2025-11-16 that "No, Google Drive is not natively supported". Record this as negative evidence. No mainstream editor treats Drive as a first-class real-time backend today. The x-editor 2-tier split is the response to that gap, not an assumption that Drive already solves it.

## Decision 5: Markdown fidelity contract and restricted toolbar

- **Status:** Accepted
- **Decision:**
  - The toolbar exposes 6 inline marks only: bold, italic, strikethrough, inline code, link, and `==highlight==`.
  - The toolbar exposes 9 block types only: heading, bullet list, ordered list, task list, blockquote, table, fenced code, image, and horizontal rule.
  - Font family, font size, line height, and text colour are not inline marks. They form a per-document theme, stored in YAML frontmatter, for example `theme: serif-large`, and rendered through CSS variables.
  - The `.md` file on Drive stays a real, portable Markdown file. Any other Markdown tool can open it and edit it.
  - Amendment, 2026-10-08 (Unit 30C, user choice "Machine, document fallback"): a machine can override the colours and the fonts of the document theme in Page setup (Decision 17). The `theme:` line of the document keeps its full meaning, and the file format does not change.
  - Amendment, 2026-10-08 (Unit 30D, user choice "HTML span, 9 colors"): text colour and background colour per word are allowed. The user asked for "colored text and colored background (like notion)", which reverses the choice of 2026-09-21 "No per-word font, size, or colour ever" for colour only. Font family and font size per word stay forbidden.
    - The toolbar gets two more inline marks, `textColor` and `backgroundColor`, each with one of 9 names: gray, brown, orange, yellow, green, blue, purple, pink, and red.
    - The file keeps each mark as an HTML span with one CSS property: `<span style="color: blue">text</span>` and `<span style="background-color: yellow">text</span>`. Text with both marks gets two nested spans, the text colour outside. The 9 names are CSS colour names, so Typora and Obsidian show a colour, GitHub shows the plain text, and the file stays real Markdown.
    - x-editor shows its own muted shade of each name for the theme of the page, with a light and a dark set, not the raw CSS colour (`markdown/colors.css`).
    - Anything else stays HTML byte for byte: another colour name, another property, two properties in one span, other quotes or attributes, and an empty span. A span in a code block or in inline code stays text. `tests/color-markdown.test.ts` proves the round trip.
    - Why a span and not a new token such as `{color}text{/color}`: a span is valid HTML in CommonMark, every Markdown tool keeps it, and the tools that render HTML show the colour.
  - Amendment, 2026-10-09 (Unit 31A, user choice "Fix the save order"): bold, italic, strikethrough, a highlight, and a link stay in one piece around a colour span in the file. A format that goes on past the colour opens outside the span. In a true overlap, the colour span splits in two and the format stays in one piece, because a split span reads the same in every tool and a split format can change the meaning of the text. Inside a word, the order of 1.2.0 stays, because CommonMark does not open `**` between a letter and `<`.
  - Amendment, 2026-10-09 (Unit 31A, user choice "Use the theme code font"): the lines of a code block use the code font of the theme, the same font as inline code. The base theme of CodeMirror set plain `monospace` before. A Code font of Page setup still wins (Decision 17).
  - Amendment, 2026-10-15 (Unit 32A, user choices "No selection means whole block" and "Details tag plus text span"): a background colour with nothing selected colours the whole block, and in a toggle title the whole toggle. A selection keeps the rule of 1.2.1, and a text colour keeps it too.
    - The file keeps a whole-block colour in the forms that the file already had. A paragraph, a heading, a list item, a task item, a quote line, and a table cell save one `<span style="background-color: NAME">` around all their inline content. A toggle saves `<details style="background-color: NAME">` with the same 9 names. So the file stays plain Markdown plus the HTML that Decision 5 allows, and Typora and Obsidian can show the box of a `<details>` with a colour.
    - A block colour is the same `backgroundColor` mark on all the text, not a new node attribute, so the Yjs document, the round trip, and the nesting rule of unit 31A need no change. Only the toggle gets an attribute, `color`, because a title holds no marks and the colour must cover the body too.
    - A new pick takes away every background mark of the block first, so a partial span goes and one span wraps all the text. Default removes the colour. An empty block, a block with only spaces, and a code block keep the rule of 1.2.1.
    - The parse reads only `<details style="background-color: NAME">` with the exact form that a span has. Any other attribute or style loads as a toggle with no colour, as before. This is the strict rule of Unit 30D for spans.
    - A box inside a coloured toggle is the tint over the page as a solid colour, so the tints do not stack and the default text keeps its contrast (4.63:1 at the lowest). The colour is in each CSS rule, not in a custom property of `:root`.
  - Amendment, 2026-11-24 (Unit 35A, user choice "HTML img width", Q-A 16.5): an image that the user resized is saved as `<img src="images/photo.png" alt="photo" width="300">`. An image that the user never resized stays `![photo](images/photo.png)`. This follows the same strict rule as the colour span and the toggle.
  - Amendment, 2026-11-24 (Unit 35C, Q-A 18.6): the path of an image stays as the user wrote it. `![fig](blog-figures/fig.png)`, `![fig](blog-figures/fig%20(ink).png)`, and `![fig](<blog-figures/fig (ink).png>)` each save byte for byte. The standard writer of remark escapes round brackets in a link address with no angle brackets (`\(ink\)`), so the image writer writes that address itself. It does this only for an image with no title, a path with round brackets and no space, no angle bracket, and no backslash, balanced brackets, and a plain alt text. Every other image uses the standard writer, which keeps the form with angle brackets (`<blog-figures/fig (ink).png>`) as it is.
    - The parse reads only an `<img>` tag with the attributes `src`, `alt`, `width`, `title`, and `align` (the last two came with Unit 36B), each once, in double quotes. The tag needs a width of 1 to 10,000 whole pixels or an `align` of `left`, `center`, or `right`. Any other tag, for example with `class`, `height`, a single quote, or neither `width` nor `align`, stays HTML byte for byte. `tests/image-markdown.test.ts` proves 21 such tags.
    - The save writes the attributes in the order `src`, `alt`, `width`, `title`, `align`, and skips what is not set. A file with another attribute order, or a closing `/>`, loads as an image and saves in this order. Before Unit 36B the tag had no title, so a resized image lost its title in the file.
    - The editor replaces Crepe `ImageBlock` with its own `image` node and one more attribute, `width`. A plain image in a paragraph keeps its alt text. The Crepe block stored its height ratio in the alt text and lost the alt text. The old `image-block` node still loads.
  - Amendment, 2026-11-25 (Unit 36B, user choices "all of these", Q-A 24.6): an image gets a caption, an alignment, and a link. The Markdown text changes only when the user edits one of them, or replaces or crops the picture. The other images keep their text byte for byte.
    - Caption: the caption is the title of the image. A plain image saves `![alt](fig.png "My caption")`. A resized or aligned image saves the same title in the tag: `<img src="fig.png" alt="alt" width="300" title="My caption">`. An empty caption has no title. A caption is one line of at most 500 characters. An old title shows as a caption. The editor no longer copies the alt text into the title when it reads a pasted `<img>`, so a pasted image gets no caption that nobody wrote.
    - Alignment: an aligned image saves as the `<img>` tag with `align="left"`, `align="center"`, or `align="right"`, in the order of the amendment of Unit 35C: `<img src="fig.png" alt="alt" width="300" title="My caption" align="center">`. An image with no alignment saves no `align`, so it keeps today's text. The Markdown tools that render HTML can show `align` on `img`, but this unit did not test their rendering (Typora, GitHub, and Obsidian). The file stays valid Markdown and HTML in every tool.
    - Link: a link on an image is the standard form `[![alt](fig.png "My caption")](https://example.com/)`. A resized or aligned image saves `[<img src="fig.png" alt="alt" width="300">](https://example.com/)`. The parse keeps both forms byte for byte (`tests/image-markdown.test.ts`, "a linked image").
    - Stays HTML: an `<img>` tag with a title and no width and no align, with an empty `title=""`, with an `align` that is not `left`, `center`, or `right` (also `CENTER` and an empty value), with a repeated `title` or `align`, and with any attribute that x-editor does not write.
    - Old files: a tag `<img ... width="300" title="t">` was HTML text before Unit 36B. It now loads as an image with the caption `t`, and it saves in the same text.
    - Replace and Crop (desktop app only) change only the `src` of the image. A crop writes a new file `<name> (crop).<ext>` next to the source, then `(crop 2)` and so on. It never overwrites a file, and the original stays. The new `src` keeps the style of the old one, with spaces and round brackets as `%20`, `%28`, and `%29`.
    - Decision 18 (desktop IPC): five new trusted channels, `images:read`, `images:copy`, `images:show`, `images:replace`, and `images:crop`. Each answers the x-editor page only (`handleTrusted`). A key must pass `isPictureKey`, a file stays inside the real sync folder, and the bytes have a cap (20 MB to read and to write, 64 MB for the clipboard). The write uses a hidden temp file and a hard link, so an existing file is never replaced. The page reads the bytes through `images:read` because the picture scheme has no CORS headers, and it decodes them from a `data:` address because the window policy allows no `blob:` image (`tests/image-csp-guard.test.ts`).

  - Amendment, 2026-11-29 (Unit 38I, user choice "Fix it (Unit 38I)", Q-A 37.2): the link of a picture is the attribute `href` of the `image` node, not a `link` mark. An empty value means no link.
    - Reason: `y-prosemirror` 1.3.7 stores the attributes of a node that is not text, and drops its marks. A link mark on a picture was lost after a reload and on a second client.
    - The file form does not change. A plain picture saves `[![alt](fig.png "title")](url)`. A resized or aligned picture saves `[<img ...>](url)`. A file in these forms from before loads as a picture with a link.
    - Only a link that holds one picture and nothing else becomes the attribute. A link with a title, with text next to the picture, or with two pictures stays a link mark, as before. Its picture parts still lose the link after a reload.
    - A paste or a link tool can put a link mark on a lone picture. The same step then moves the address into the attribute (`images/image-link-plugin.ts`). A load needs no step, because a file gives the attribute and the stored Yjs document holds no such mark.
    - A copy writes the picture inside an `<a>` with `data-x-image-href`. A paste keeps a web, relative, file, or document address. It drops a script address.

  - Amendment, 2026-11-25 (Unit 36A, user choice "Hidden markers", Q-A 24.2): a layout of 2 to 4 columns is saved with HTML comment markers. A comment shows nothing in other Markdown tools, so they show the blocks one after the other, as the Markdown export of Notion does.
    - The grammar has three markers. Each marker is the only content of its line, and the write form has a blank line around it.
      - Open: `<!-- columns -->` or `<!-- columns NN% -->`. The number is the width of the first column.
      - Next column: `<!-- column -->` or `<!-- column NN% -->`. The number is the width of the column that starts there.
      - Close: `<!-- /columns -->`.
    - A width is a whole number from 10 to 90, with no leading zero. Equal widths write no number. The file holds the widths as typed, so each machine and the iPad show the same widths.
    - Example of the canonical form:
      ```
      <!-- columns -->

      ## Left

      Text A

      <!-- column 40% -->

      ## Right

      Text B

      <!-- /columns -->
      ```
    - The parse reads the markers at the top level and in a toggle body. An open marker takes the first close marker after it. A layout needs 2 to 4 columns. Any marker that forms no valid layout stays HTML byte for byte: a close with no open, an open with no close, 1 column, 5 columns, a width of 5% or 95%, and a marker with other text. A marker inside a list, a quote, or a column makes no layout. A toggle in a column stays a toggle, and a layout in a toggle is allowed.
    - A file with the markers on adjacent lines and no blank line (the compact form) loads as the same layout. The next save writes the canonical form.
    - The node form: `columns_block` (content `column_block+`) and `column_block` (content `block+`, attribute `width`, a number or null). The width syncs through Yjs as an attribute. The editor repairs the layout after each local edit: a column with no block goes away, a layout with one column turns back into plain blocks, a layout inside a column turns into plain blocks, and the blocks of a fifth column join the fourth.
    - Fidelity row: `parse(serialize(doc))` equals `doc`, and `serialize(parse(text))` equals `text` for the canonical form. `tests/columns-markdown.test.ts` proves both, with the invalid markers.
    - Old builds and an iPad that is not updated show each marker as a line of plain text, for example `<!-- column -->`, and show the blocks stacked. They keep the markers when they save. Other Markdown tools hide the comments. The same happens in x-editor for a marker that forms no layout (`verify-columns-browser.mjs`, the stray marker row).
  - Amendment, 2026-11-25 (Unit 37A, user choice "Preview as web page", Q-A 25.3): the app writes a new export form, an HTML page. The user asked for "a html view" to work on blog posts. The `.md` file stays the only source. The Markdown text does not change, and no HTML file is read back.
    - View: the mode **Web** renders the Markdown of the document (the same text as Export Markdown) as a read only page. It adds no node, mark, or syntax to the contract. An unknown HTML tag in the text shows as plain text, not as markup.
    - Export HTML: the desktop app writes `<name>.html` and the folder `<name> files` with the pictures. A browser and the iPad write one file with `data:` pictures. The page is a copy that x-editor never reads. The file form of the Markdown does not change, so the fidelity row of this decision needs no new case.
    - Safety: a tree of allowed tags and attributes sits between the Markdown and the page. No script, iframe, `on*` attribute, `javascript:` link, or SVG picture reaches the page, in the app or in the file. The rule has unit tests and a break test (`tests/web-tree.test.ts`, `verify-web-view-browser.mjs`).
    - Decision 18 (desktop IPC): one new trusted channel, `export:html`. It answers the x-editor page only (`handleTrusted`). The main process checks the size of the page (8 MiB), of each picture (25 MiB), of all pictures (100 MiB), the number of files (200), and each file name. Each file goes through a temp file and a rename, and a file that the export did not write is never replaced.
  - Amendment, 2026-11-25 (Unit 37B, user choice "Point sizes", Q-A 25.4): a size per word is allowed, from 8 to 72 pt. The user asked "Also can we have different size text in a file like on google docs?" (Q-A 24.2 note). This reverses the sentence of the amendment of Unit 30D, "Font family and font size per word stay forbidden", for the font size only. The font family per word stays forbidden.
    - The form: `<span style="font-size: 14pt">text</span>`. The number is a whole number from 8 to 72, the unit is `pt` in lower case, and the span holds one property. The parse allows spaces around the parts and one `;` at the end, as for a colour span. The save writes the form above with one space after the colon.
    - Combined with colour: each property has its own span, and the size is the outer one. `<span style="font-size: 14pt"><span style="color: red"><span style="background-color: yellow">text</span></span></span>`. The mark `fontSize` has the lowest `priority` (10), so the save order of Unit 31A applies: bold, italic, and the other formats stay in one piece, and an overlap splits the span. A span with two properties is not read, so it stays HTML.
    - Stays HTML byte for byte: a size below 8 or above 72, `px`, `em`, `%`, and other units, a decimal, a leading zero, `PT` in capitals, an empty span, a span with two properties or with another attribute, a size span inside a size span, and a span in a code block or in inline code. `tests/size-markdown.test.ts` proves 21 such inputs and the round trip of every size from 8 to 72.
    - Default text has no span. A heading keeps its own size unless a span sits inside it. A paste from another app keeps a size in whole points from 8 to 72. A size in `px` is left out.
    - Why a span and why `pt`: it is the same reason as for a colour. Every Markdown tool keeps a span, and the tools that render HTML show the size. GitHub drops the `style` and shows the plain text. The unit is `pt` because the user named "like on google docs", and the list of that tool is in points.
  - Amendment, 2026-11-25 (Unit 37C, user choice "Turn on Crepe LaTeX", Q-A 25.5): the Crepe feature Latex is on. The user asked "Do we have latex support yet?". The feature was off because section 3.3 of the spec forbids inline marks that the fidelity contract does not name. A math is a node with a Markdown form, and this amendment names that form. The Toolbar and the TopBar of Crepe stay off.
    - The forms: a math in a line is `$x^2$`, and a block is `$$`, the LaTeX text, `$$`, each on a line of its own. The editor saves a math in a line before a digit as `$$x$$`, because a single `$` before a digit does not close a math.
    - The dollar rules (the rules of Pandoc), so that money stays text: a single `$` opens a math only when a character that is not a space follows. The closing `$` needs a character that is not a space before it, and no digit after it. A run of two or more `$` keeps the rules of `remark-math`. `costs $5 and $10`, `$HOME and $PATH`, `US$5 to US$10`, and `$20,000 and $30,000` stay text. The save writes `\$` only for a `$` that reads as a math, so a lone `$` saves with no backslash. `remark-math` alone read `costs $5 and $10` as a math, saved each `$` as `\$`, and broke `price $5 or $x$ here`. `tests/math-markdown.test.ts` proves the cases and two seeded random properties.
    - The block: only the exact language `LaTeX` of a code block saves as `$$`. A fenced block of the language `latex` (any other case) keeps its fence, because Crepe alone turned every case into `$$` and changed a code sample. A fenced block of the exact language `LaTeX` becomes a math block. This is a known limit.
    - A typed `$` that closes a pair with a space at an end, for example `costs $7 and $`, stays text, and the input rule of Crepe makes a math only for a pair that follows the rules above.
    - A pair of `$` in two text nodes, for example a `$`, an italic word, and a `$`, is not seen as a pair, so the save has no backslash and the next read can make a math. This is a known limit.
    - Not a risk for the contract: the math is a node of Crepe (`math_inline`, and a code block of the language `LaTeX`), so the Yjs document needs no new type. The assets (KaTeX CSS, fonts) were in the build before, and the shell cache of the iPad lists every file.
  - Amendment, 2026-11-25 (Unit 37C, Q-A 25.2 note "Need some separation line between column for better visual"): a layout of columns shows a thin line in the gap between two columns. It is a style of the screen and of the print only. The file does not change, and the grammar of Unit 36A stays.
  - Amendment, 2026-11-26 (Unit 37D, user choices "Fix both (Unit 37D)", Q-A 26.3, and "Make it darker", Q-A 26.4): the Web view and Export HTML draw math. The column line takes the muted text color of the theme (`--x-chrome-muted-color`). The Markdown text and the fidelity rules do not change. The content security policy changes in one place only (see the CSP bullet below).
    - Math: the Web view reads `$...$` and `$$...$$` with `remark-math` and the dollar rules of Unit 37C, and draws each formula with KaTeX (`trust: false`, `output: "html"`, no HTML input from the user). A bad formula shows the KaTeX error text. A fenced block with another language than `LaTeX` stays code, as in the editor.
    - Safety: the tree allowlist of Unit 37A gains one rule. A formula sub tree passes a second, smaller allowlist (`span`, `svg`, `path`, `line`, fixed attributes, fixed `style` declarations). Only the code that calls KaTeX sets the flag that opens it. The document text cannot set the flag. `tests/web-tree.test.ts` and `tests/web-math.test.ts` prove it, and a break test turned the math rule off and failed 9 unit tests and 6 browser rows.
    - Export HTML: a page with a formula carries the KaTeX style and the 20 KaTeX fonts as `data:` addresses inside the page, so the page works alone. A page with no formula carries none of it. The export needs no new IPC field.
    - Dependencies: `katex` and `remark-math` join the editor package with the ranges of Crepe, so the store has the same packages as before.
  - Amendment, 2026-11-26 (Unit 38E, user choice "Repair command", Q-A 34.2): the palette command **Repair escaped math** changes the text of documents. The user reported "The latex is not rendering in rich md view and html view (they should)" (Q-A 33.5 note). A build before Unit 37C had no math. It saved a formula as `\$X\$`, and the reader of Markdown shows that as the text `$X$`. The Markdown fidelity contract keeps the text of a document as the user wrote it. This command is the one case that changes text with no edit by the user, and it runs only on the click of the user.
    - Trigger: the command counts the runs in all documents and shows the count. It writes only after a click on **Repair**. **Cancel**, Escape, and a scan change nothing. No document is repaired at start, on open, or on sync.
    - Scope of the change: a `$ ... $` pair that the rules of Unit 37C accept becomes a math node. A `$$ ... $$` alone on a line becomes a math block. Every other line stays byte for byte. A dollar amount, a code span, a code block, a link text, and HTML stay as they are.
    - Where the backslash lives: remark removes the Markdown escapes `\$`, `\_`, and `\=` when it parses, so the Yjs document holds the plain text `$X$`. The repair works on the document and removes no backslash by string work. The backslash of the LaTeX (`\ldots`, `\mathrm`) stays.
    - Write path: one Yjs transaction for each document, as a diff on the existing fragment (`updateYFragment`). The other machines and the iPad get the repair through the hub, and the sync folder file is written again with `$X$` and `$$` lines. A deleted room stays deleted, because a `refused` answer of the hub skips the room.
    - Version history: the hub saves the old text as a version first (Decision 12), so the user can restore it. A document with no hub answer, or with no saved version, stays as it is.
    - Not a risk for the contract: no new node type, no new mark, no new dependency. A user text `\$x\$` that was written on purpose becomes a formula on a repair. The user sees the count and the document titles before the click.
  - Amendment, 2026-11-29 (Unit 38J, user choice "Heading inside summary", Q-A 38.4, from the note "enable header at the top of a fold", Q-A 37.5): the title of a toggle block can have a heading level from 1 to 6. The Markdown form is `<summary><h2>Title</h2></summary>`. The title keeps the node `toggle_title` and gets the attribute `level` (0 to 6, 0 is today).
    - Write: a title with level 1 to 6 saves as `<details>`, `<summary><hN>Title</hN></summary>`, a blank line, the body, a blank line, and `</details>`. The title text has `&`, `<`, and `>` escaped. A title with level 0 keeps today's bytes, `<summary>Title</summary>`, so no existing document changes.
    - Read: only the strict form is a heading: one tag `<h1>` to `<h6>`, no attribute, no tag inside, and the same closing tag, alone inside `<summary>`. Any other `<summary>` HTML (`<h2 id="x">`, `<h2><b>T</b></h2>`, `<h2>T</h3>`, text after the heading, other tags) loads as a plain title, as before, and saves as a plain `<summary>`. The proof is `tests/toggle-markdown.test.ts`: `parse(serialize(doc))` equals the document, and `serialize(parse(text))` equals the text, for both forms.
    - Sync: the level is an attribute of the node, so it syncs through Yjs like the `color` of a toggle (`tests/toggle-sync.test.ts`).
    - Scope: the toolbar, the keys `Mod-Alt-0` to `Mod-Alt-6`, and the slash items **Toggle heading 1** to **Toggle heading 3** set the level. The Outline lists the title as a heading. The Web view and Export HTML write `<summary><h2 id="...">`. The title has no marks, so inline marks inside a heading title do not exist.
    - Not verified: how GitHub, Typora, and other Markdown apps draw `<summary><h2>`. The form is valid HTML, and an app that does not read it shows the plain text of the title.
    - Label (user choice "Add the label", Q-A 28.3): each formula wrapper has `role="math"` and the LaTeX source as `aria-label`, in the Web view and in the exported page. KaTeX draws `output: "html"`, so the label is the only text version of a formula for a screen reader. Only a wrapper with the formula flag can carry these two attributes, so the document text cannot add them.
    - CSP (user choice "Allow https pictures", Q-A 28.1): `img-src` lists `https:` in the window of the desktop app (`packages/desktop/src/main/window-csp.ts`) and in the web app of the hub for a browser and the iPad (`packages/hub/src/web-app/web-app-files.ts`). `script-src`, `default-src`, `connect-src`, `style-src`, `font-src`, and every other directive stay as before. `http:` stays out of every directive. A script from a remote address never runs, and a script cannot send data through `connect-src`.
      - Reason: a blog post has pictures at an `https://` address, and the editor, the Web view, and the exported page must show them the same way. The editor showed no remote picture before, so this reverses the old limit that Unit 37A listed.
      - Cost (accepted by the user): when a document opens, the app fetches each remote picture. The host of a picture learns the IP address of the machine and that the document is open. A compromised dependency can send data to a host in the address of a picture. The comment in `window-csp.ts` names this cost.
      - A plain `http://` picture does not show in the desktop window. A browser or the iPad changes an `http://` picture on an `https` page to `https://` before the policy runs. So there the picture can show if the host answers over `https`, and no request goes out as `http`.
      - A Drive picture is not affected: the page has no token, so only the main process fetches its bytes (see the Drive decisions below).
      - Proof: `packages/desktop/tests/window-csp.test.ts`, `packages/hub/tests/web-app-listener.test.ts`, `packages/editor/tests/image-csp-guard.test.ts`, the policy rows of `scripts/verify-web-view-browser.mjs` and `scripts/verify-web-export-desktop.mjs`. A break test removed `https:` and failed 4 unit tests, 7 browser rows, and 1 desktop row.
  - `remark` with `remark-stringify` serialises a parsed document back into Markdown text. `markdown-it` and `marked` offer no such round trip, so the pipeline builds on `remark`.
  - `remark-gfm` covers tables, task lists, strikethrough, autolinks, and footnotes. This covers most of the locked block and mark list directly.
  - `==highlight==` sits outside GFM, and it will never join `remark-gfm`. The project adds the separate `remark-highlight-mark` package for that one token.
- **Rejected alternatives:**
  - Inline marks for font family, font size, line height, or colour: rejected. Markdown carries no native syntax for these. Any such mark breaks portability with other Markdown tools, and it contradicts the locked requirement that the `.md` file stay real and portable.
  - `markdown-it` or `marked` as the pipeline base: rejected. Neither turns its parsed structure back into Markdown text, and this project needs that round trip, not one-direction rendering.
  - A Markdown-mirror architecture, where the editor keeps an internal document format and writes out a separate Markdown copy on a schedule: rejected, because it breaks the requirement that the `.md` file stay the real file, not a generated mirror of a hidden source of truth. Logseq's Markdown Mirror concept stands as prior art for this rejected approach, cited here for attribution only.
- **Consequences:**
  - The project must read the source of `remark-highlight-mark` before it depends on the package, because the package carries a single maintainer.
  - `remark-stringify` writes a break at the end of a paragraph as a backslash plus a newline, and `remark-parse` reads that text back as a literal backslash character. Shift+Enter inside a WYSIWYG editor triggers this path. The plugin maintainer calls this input AST invalid, so the editor must normalise the document before it serialises the document.
  - `remark-stringify` promises compatibility with the Markdown format. It does not promise byte-for-byte stability. The project must write an idempotency property test before it ships any editor feature.

## Decision 6: Milkdown Crepe as the editor

- **Status:** Accepted
- **Decision:**
  - The application builds its editor on `@milkdown/crepe` plus Yjs, as a clean codebase written for this project.
  - The project does not fork `obsidian-livesync`. The project does not fork MarkText.
- **Reasons:**
  - The user wrote exactly: "option 1. you write everying, see what can be adopt from others."
  - Milkdown builds on ProseMirror, Yjs, and `remark`. Markdown works as the native parse and serialise format, not as a converter added at the edges.
  - `@milkdown/crepe` carries an MIT license, sits at version 7.22.0 as updated on npm on 2026-08-03, and reports roughly 233,000 weekly downloads.
  - Crepe ships these default features, and most match the locked toolbar directly: `Cursor`, `ListItem`, `LinkTooltip`, `ImageBlock`, `BlockEdit`, `Placeholder`, `Toolbar`, `CodeMirror`, `Table`, and `Latex`. Crepe disables `TopBar` by default.
  - The `CodeMirror` feature replaces standard code blocks with full CodeMirror 6 instances, and it exposes `theme`, `languages`, `extensions`, and `renderPreview` options for the fenced-code block.
  - `@milkdown/plugin-collab` carries an MIT license and lists `y-prosemirror`, `y-protocols`, and `yjs` as peer dependencies. This matches Decision 2 directly.
- **Rejected alternatives:**
  - A fork of `obsidian-livesync` or MarkText: rejected directly, because the user locked a clean-build choice over a fork.
  - Tiptap v3, MIT core, with `@tiptap/markdown` 3.7.0 and `@tiptap/y-tiptap`: kept as the recorded fallback, not the primary pick, because Milkdown already treats Markdown as its native format and Tiptap does not.
- **Consequences:**
  - `@milkdown/crepe` declares `vue ^3.5.20` as a dependency, because its UI components are built in Vue. Milkdown's core does not need Vue, but the batteries-included Crepe layer does. The host application carries a Vue runtime as a result.
  - No MIT-licensed component in the survey ships a font-family picker or a font-size picker. Under Decision 5 this gap does not matter, because those controls become theme settings instead of toolbar buttons.
  - The fenced-code block needs a node view that embeds a CodeMirror 6 instance inside ProseMirror. 3 references document this pattern: the official ProseMirror "Embedded code editor" example, the `prosemirror-codemirror-block` package from Emergence Engineering (0.5.10, March 2026), and Milkdown Crepe's own implementation.
  - `prosemirror-codemirror-block` warns that its `undo` and `redo` callbacks come from `prosemirror-history`, and it adds: "YJS uses a different one!" The node view must pass the Yjs undo commands into the code block, not the ProseMirror history commands.
  - Code highlighting inside the block uses Lezer, because the block already runs as a CodeMirror 6 instance.
  - The copy button attaches as a node view button, not as a decoration, because the same block also needs a language selector next to it.
  - The copy helper needs this exact signature: `copyText(text: string): Promise<boolean>`. It tries 3 tiers in order: a native host clipboard command first, `navigator.clipboard.writeText` second, and a hidden `<textarea>` with `document.execCommand('copy')` third, inside the user gesture. The visible "Copied" state gates on the returned boolean, because `navigator.clipboard` exists only in a secure context, and it fails silently in WebKitGTK on Linux.
  - See Switch triggers for the condition that points this decision toward Tiptap v3.

## Decision 7: Desktop shell

- **Status:** Accepted
- **Decision:**
  - The project uses Electron as the desktop shell.
  - The user locked this choice directly on 2026-09-21, quoting exactly: "Pick Electron now and skip the test entirely."
  - The Ubuntu trigger test named below was skipped by that explicit choice. It was not run.
  - This ADR keeps the efficiency analysis behind the user's original question intact, "What is the most efficient option for ubuntu and macos?", because the reasons it found still stand.
- **Reasons:**
  - **Candidates surveyed:**
    - Electron bundles one Chromium engine inside the application. Ubuntu and macOS render the editor through the identical engine.
      - Reported install size: 130 to 250 MB.
      - Reported background memory for a main-process-only design: roughly 50 to 80 MB.
    - Tauri 2 uses the operating system webview instead of a bundled engine. This means WebKitGTK on Ubuntu and WKWebView on macOS.
      - Both engines belong to the WebKit family, so this 2-platform target is a closer match than a 3-platform target that also needs WebView2.
      - One divergence remains: each Ubuntu release pins its own WebKitGTK version, so engine behaviour can shift between Ubuntu releases.
      - Reported background memory for a Rust core plus a Node sidecar: roughly 50 to 70 MB.
      - Tauri documentation warns that an AppImage grows from a few megabytes to 70 MB or more, because it must carry WebKitGTK and its dependency closure. The size advantage shrinks on Ubuntu, and Ubuntu is the platform where that advantage matters most.
    - A browser-based PWA plus a local sync daemon: the browser already on the machine hosts the editor, and a small daemon runs the LAN and Drive sync logic in the background.
      - A `launchd` daemon on macOS does not trigger the macOS local network privacy prompt. This removes a whole class of permission failure, the same class that Decision 3 records for Bonjour and mDNS.
      - Cost: no native menus, no system tray, and the browser tab must stay open for the editor to work.
      - The survey gives no install-size or background-memory number for this option, because it reuses a browser the machine already carries. Not verified: the exact memory and disk cost of the daemon process itself.
  - **Documented WebKitGTK defects that hit a rich-text editor directly, Tauri path only:**
    - `tauri#14772`, filed 2026-01-14, on Ubuntu 24.04 with webkit2gtk 2.50.3: typed characters cannot be deleted.
    - `tauri#13157`, filed 2025-04-06: a shadow copy of the DOM renders over the real DOM after the window maximises.
    - `wry` pull request #1724, from 2026-05: wry disables IME preedit on Linux, so CJK character composition does not appear inside `contenteditable`. The fix stays opt-in, and the default stays `false`.
    - The Tauri Linux Graphics Issues page, updated 2026-06-15: blank windows, flicker during resize, and an `AcceleratedSurfaceDMABuf was unable to construct a complete framebuffer` error.
    - `navigator.clipboard.writeText` fails silently in WebKitGTK on Linux, because of focus and permission issues.
    - Observation: every defect in this list targets `contenteditable`, IME input, or clipboard behaviour. All 3 surfaces sit at the center of a rich-text editor.
  - **Efficiency analysis across 4 axes:**

    | Axis | Electron | Tauri 2 | PWA plus local daemon |
    |---|---|---|---|
    | Developer time to a working editor | The developer targets one engine on both platforms. No per-distro engine variance needs a test. | The developer must test against the WebKitGTK version each Ubuntu release pins. The developer must also work around 5 documented `contenteditable` defects. | The project reuses the browser engine already on the machine. The project still needs a native daemon for hub discovery and Drive sync. |
    | Runtime memory on a laptop | Background memory runs roughly 50 to 80 MB, for a main-process-only design. | Background memory runs roughly 50 to 70 MB, for a Rust core plus a Node sidecar. | Not verified. The survey gives no number. The daemon alone is likely smaller than a bundled runtime, because the browser process is not a new cost. |
    | Install size and update size | Install size runs 130 to 250 MB. | Install size stays small on macOS, through the system WKWebView. On Ubuntu, the AppImage grows to 70 MB or more, because it carries WebKitGTK and its dependency closure. | Not verified. The survey gives no number. No bundled engine ships at all, because the daemon rides on the browser already installed. |
    | Defect risk for the rich-text component | Not verified. The survey lists no Chromium-specific `contenteditable` defect. The survey ran a defect search against WebKitGTK, but it ran no equivalent search against Chromium. Absence of a listed defect is not evidence of a defect-free engine. | Highest documented risk. 5 separate, dated, named defects hit `contenteditable`, IME, or clipboard. These are the exact surfaces a rich-text editor needs every day. | Runs inside the browser the user already runs daily, most often a Chromium-family browser, and it shares Electron's engine-maturity profile. Not verified. The survey lists no dedicated defect list for this path. |

  - **Recommendation for developer time:** choose Electron or the PWA-plus-daemon path. Both target one well-understood engine, and both avoid the per-distro WebKitGTK variance and the 5 documented Tauri defects.
  - **Recommendation for runtime memory:** the given ranges favor Tauri by a small margin, 50 to 70 MB against 50 to 80 MB for Electron. Treat this margin as small. The reported ranges are wide.
  - **Recommendation for install and update size:** the PWA-plus-daemon path carries the smallest footprint, because it ships no bundled engine. Between the other 2 shells, Tauri wins clearly only on macOS. On Ubuntu, the AppImage growth narrows the gap with Electron.
  - **Recommendation for defect risk:** avoid Tauri until the trigger test below clears. The 5 documented defects hit `contenteditable`, IME, and clipboard directly, and a Markdown editor needs all 3 every day.
  - **Overall recommendation:** treat Electron and the PWA-plus-daemon path as the safe default, because neither carries a documented list of `contenteditable` defects. Treat Tauri 2 as the higher-reward, higher-risk option. Its memory range beats Electron's by a small margin, and it can cut install size sharply on macOS, but only if the trigger test below shows that the 5 documented WebKitGTK defects do not reproduce on the target Ubuntu release. Do not lock Decision 7 before that test runs.
- **Rejected alternatives:**
  - A locked shell choice on 2026-09-14, with no prototype evidence: rejected at that time, because the WebKitGTK defect list was specific and recent enough to change the answer, and the memory and install-size margins between Electron and Tauri sat too close to call without a live check. The user's direct instruction on 2026-09-21 superseded this, choosing to accept that risk and skip the check.
- **Consequences:**
  - The project ships Electron as the desktop shell, effective 2026-09-21.
  - **Trigger that was defined to settle the deferral, and was skipped by direct user choice instead of run:** build the editor as a plain web page. Open it in Chrome and in Epiphany on Ubuntu 24.04. Record whether backspace, IME composition, and clipboard copy and paste work in both browsers.
    - If Epiphany, which runs on WebKitGTK, reproduces the delete-character defect, the IME defect, or the clipboard defect, treat this as evidence against Tauri. Choose Electron or the PWA-plus-daemon path in that case.
    - If Epiphany shows none of these 3 defects on the target Ubuntu release, treat this as evidence that Tauri stays viable. Weigh its memory and install-size margins against the other defects in the documented list, for example the shadow-DOM defect and the graphics defects.
  - The trigger test above never ran. The user's direct instruction on 2026-09-21 settled Decision 7 ahead of it, so this record stays for history, not as an open gate.
  - This choice can still reopen later, for example if a future Ubuntu release changes the WebKitGTK picture enough to revisit Tauri.

## Decision 8: Offline copy of every document, and an in-memory search text

- **Status:** Accepted, 2026-09-28 (Unit 24C, items S1 and O1).
- **Decision:**
  - Each machine keeps a local IndexedDB copy of every document in the synced index, not only of the documents it opened.
  - A background queue in the editor page (`packages/editor/src/offline/replication-queue.ts`) copies one document at a time. It skips the open document and every document that left the index, and it pauses while the user types.
  - A copy is a pull only (`packages/sync/src/replicate-room.ts`). The client sends its state vector on the hub WebSocket and applies the answer. It never answers the sync step 1 of the hub, so it never sends an update.
  - The copy job also reads the plain text of the document. The page keeps that text in memory, and the full-text search of quick open scans it. No search text goes to disk.
- **Reasons:**
  - The user asked for every document on every machine, and for a search of the document text that works offline.
  - A `WebsocketProvider` answers the sync step 1 of the hub with the whole local state. After a delete on another machine, that answer writes the deleted text into a new room of the same name, and the hub saves it. `packages/hub/tests/replicate-room.test.ts` shows this, and shows that the pull does not do it.
  - The copy job opens every document once per pass anyway, so the search text costs no second read. A quick open search of 200 documents with about 2.8 MB of text, with the render of the list, took 1.5 to 1.8 ms (median) and 2.8 to 3.7 ms (worst) in three runs of headless Chromium on the MacBook Pro, so an index structure or a search library adds no value at this size.
- **Rejected alternatives:**
  - A provider for each document, kept open: one socket and one `Y.Doc` in memory for each document, and the delete hazard above.
  - A search text store on disk: a second copy of every text that must follow every delete, for a start that the local pass already makes fast (204 documents in about 0.4 s).
  - A search library, for example a token index: a new dependency for a list of about 200 documents.
- **Consequences:**
  - An edit that a machine made while the hub was away, in a document that is closed now, reaches the hub only when the document opens again. That is the behavior from before this decision. The amendment of 2026-11-25 below changes it.
- **Amendment, 2026-11-25 (Unit 34H, user choice "Fix it (Unit 34H)", Q-A 22.3):** the editor keeps a list of unsent rooms, and sends each one when the hub comes back.
  - The list: local storage of the page, one key for each room (`x-editor.unsent-room.<room>`, `packages/editor/src/workspace/unsent-rooms.ts`). The editor marks a room before each seed of a closed room, on a merge of the sync folder into a closed room that the hub did not sync, and on a close of a document while the index connection is not `synced`. A seed that the hub syncs within 10 s clears the mark.
  - The send: at start, when the index connection becomes `synced`, and every 5 minutes, one room at a time. A short provider client opens the room and waits 10 s for `synced` or a close. After `synced`, the entry goes and the change time of the document in the index moves 1 ms, so the other machines pull the room at once.
  - The guard: a room that is not in the index gets no send, and its entry goes after 60 s. A close with a code from 4400 to 4499, for example 4404 for a deleted room (Decision 9), drops the entry. The pull-only copy queue stays as it is.
  - Reasons:
    - A `.md` file that a Mac added to the sync folder while the hub was away kept its text on that Mac only. The other Macs wrote an empty file and kept it. The user chose: "When the hub comes back, the app sends every document text that the hub does not have."
    - The provider path is the path that an open document uses, so the deleted room guard of the hub applies with no change.
  - Rejected alternatives:
    - A compare of the state vectors of every document with the hub: one request for each document on each connection, and the hub has no route for a list of vectors.
    - A rule on the other Mac that writes no file for an empty pull: it cannot tell a room that the hub never saw from a real empty document.
    - A push in the copy queue: it brings back the deleted text that this decision avoids.
  - Consequences:
    - The other Macs get the text within about 13 s after the hub comes back, in the two-Mac row of `scripts/verify-folder-desktop.mjs`.
    - A machine that deleted a document after the mark never sends it, because the room left the index.
    - The list lives in the local storage of one profile. A machine that loses its profile loses its marks, but the text stays in its local copy and its sync folder file.
  - A search right after the start can miss a document that the first pass did not reach yet. Quick open says how many documents are not ready.
  - The page memory grows with the text of all documents: 7.2 MB and 9.2 MB in two runs for 2.8 MB of text, because the page keeps a lower-case copy too.

## Decision 9: Hub room unload, the deleted room guard, and the queued hub delete

- **Status:** Accepted, 2026-09-28 (Unit 25A).
- **Decision:**
  - The hub drops a room from memory 10 seconds after its last client left, after it wrote the room to its file, and to Drive when that tier is on (`packages/hub/src/server.ts`, `ROOM_UNLOAD_GRACE_MS`).
    - A room stays in memory while a tier does not take its state, and the hub tries again after the next grace.
    - The load, the unload, and the delete of one room name run one at a time.
  - The hub keeps the name of each room that it deleted (`deleted-rooms.jsonl` in the data folder, plus the old names of the trash items). It refuses a WebSocket to such a name with close code 4404, before it loads anything.
  - The editor keeps each hub delete in a persisted queue (`packages/editor/src/workspace/hub-delete-queue.ts`), one `localStorage` key for each room.
    - The queue sends a delete only after its undo is no longer possible, and whenever the hub answers again.
    - The delete carries the state vector of the document as the deleting machine knew it. The hub keeps the room, and answers 409, when the room holds an item outside that vector. The editor then puts the document back in its list.
    - An undo turns the queued delete into a drop of the old room with no trash item (`copiedTo`). The hub runs it only when the new room on the hub holds every item of the old room, and answers 412 until then.
- **Reasons:**
  - Since Decision 8, every machine pulls every document once each 10 minutes. With no unload, one pass left every document in hub memory. `scripts/measure-hub-memory.mjs` measured 240 documents with 11.1 million characters: the heap used grew from 12.0 MiB to 66.3 MiB and stayed there. With the unload, it went back to 13.3 MiB within 20 seconds.
  - 10 seconds covers a reconnect of `y-websocket` after a short drop and a switch back to the same document, so neither reads the file again. The replication queue closes each room at once and comes back only after 10 minutes, so a longer grace keeps rooms for no reader.
  - A refusal, not an open and a drop: an open reads the disk and Drive, and a `WebsocketProvider` answers the sync of an empty room with its own copy of the old text. The refusal happens before any message. Close code 4404 is in the range where `y-websocket` does not reconnect, and the pull of Decision 8 ends with an error and no retry.
  - A persisted queue: a delete while the hub was away never reached the hub trash, and a reload lost it. The state vector rule keeps a later edit of another machine: a delete cannot remove text that the deleting machine never saw.
  - The delete after the undo ends: before, an undo left a copy in the hub trash, and a later restore of that copy made a second document.
- **Rejected alternatives:**
  - No grace, an unload at once: every reconnect and every quick switch reads the file again.
  - A delete that goes to the hub at once, and an undo that removes the trash item later: the undo then needs the hub, and a hub that is away at the undo leaves the copy.
  - A delete by time, the last delete wins: the clocks of the three machines differ, and a later edit on another machine is lost.
- **Consequences:**
  - Right after one pass, every document is still in memory, because the pass takes less than 1 second. The peak stays the same. The unload lowers the memory after the pass.
  - A change that only removes text adds no Yjs item, so the state vector rule does not see it, and the queued delete runs.
  - The hub delete of a document arrives up to about 7 seconds after the delete, or later while the pointer rests on the message.
  - The hub keeps one line for each deleted room name, with no purge. The editor names each document with a new random UUID, so a name never comes back.
  - An old room of an undo stays on the hub until the new room reaches the hub. A new room that never reaches the hub keeps the old room on the hub, and the queue asks again every 5 minutes.
- **Amendment, 2026-11-24 (Unit 34D, user choice "Fix 1 and 2", Q-A 4.7):** the queued delete also carries a Yjs snapshot of the local state (`seenSnapshot`, `Y.encodeSnapshot` in base64). A snapshot holds the state vector and the delete set.
  - The hub keeps the room, and answers 409, when `Y.snapshotContainsUpdate(seen, room state)` is false. That is the case for an item outside the vector, and also for a removal outside the delete set. This replaces the consequence "A change that only removes text adds no Yjs item, so the state vector rule does not see it" for a client of Unit 34D or later.
  - A client older than Unit 34D sends only the vector, and the hub keeps the vector rule for it. The hub cannot know which removals such a client saw, so it keeps the behavior of 1.2.2 for it.
  - The client sends the vector with the snapshot, so a hub older than Unit 34D keeps its vector rule. A snapshot over 3 MiB of text is left out, and the vector rule applies. The hub reads a delete body of at most 4 MiB.
  - Reasons: the user chose to fix sync gap 2. The snapshot functions are in `yjs` already, so no new dependency exists. The rule errs on the safe side: a doubt keeps the room, and the user can delete it again.
  - Rejected: a comparison of the document text (a format change looks like a text change, and the hub does not render Markdown), and a delete set only, with no vector (an old hub then reads no vector and deletes at once).
  - Consequences: sync gap 3 stays. Offline edits in a document that another machine deleted do not reach the trash.

## Decision 10: The Files table, with one synced index and a Drive client in each desktop app

- **Status:** Accepted, 2026-10-04 (Unit 26B).
- **Decision:**
  - One Files table holds every file of x-editor. A pinned "Files" row at the top of the document list opens it in place of the document.
  - The rows live in a reserved Yjs room, `__files`, the same way as the document index: the same hub WebSocket, the same IndexedDB copy, and the unload journal (`packages/editor/src/files/files-index.ts`). Each row holds the Drive file id, the name, the size, the MIME type, the upload time, the machine name, and the state. The same document holds the Drive id of the folder.
  - Each desktop app uploads by itself, from its Electron main process (`packages/desktop/src/main/drive-files/`). The hub takes no part.
    - Scope `drive.file` only, in one consent with `access_type=offline` and `prompt=consent`, through the loopback flow with PKCE in the system browser. The app refuses a login that does not grant `drive.file`.
    - The token stays in the user data folder with mode 600, encrypted with Electron `safeStorage` when the system has a key store.
    - Unit 26B-fix: the app writes `drive-login-status.json` into the same folder at each change of the login state, and after one token check at each start. The token check reads the token and makes one authorized Drive call. The file holds no secret. `node scripts/check-drive-login.mjs` reads it on each machine, with the mode of the token file and never its content.
    - Unit 26B-logout: Log out deletes the token file of this machine only, and sends no request to Google. The other machines stay logged in. The user removes the access of x-editor for all machines in the Google Account, at Security, "Your connections to third-party apps and services" (https://myaccount.google.com/connections). The app has no button for that.
    - The folder `x-editor files` is visible in Drive. Sharing stays restricted to the account of the user.
    - A resumable upload with `fetch`, in chunks of 4 MiB, with truncated exponential backoff. The limit is 100 MB for each file, checked before the upload starts.
    - Remove moves the file to the Drive trash. It never deletes a file for good.
    - Unit 26B-fix: the File storage channels answer only the top frame of the main window on the app page. Each answer of the image scheme has `content-security-policy: default-src 'none'; sandbox` and `x-content-type-options: nosniff`.
  - The Markdown of a document keeps the Drive view address, `https://drive.google.com/file/d/<id>/view`. Only the display changes: a link shows as a chip, and the desktop app shows an image through the scheme `x-editor-file://drive/<id>`, served by the main process from a disk cache or from Drive.
  - The installed apps get the OAuth client from `google-oauth-client.json` in the user data folder. `pnpm install-fleet` writes it from the `.env` file of this Mac, on stdin. The build holds no client value.
- **Reasons:**
  - The user asked for "a separate file storage tab. I will drag file into that tab. treat it like a spreadsheet document", and chose one table over a new kind of document.
  - The user chose an upload from each desktop app, not through the hub. The hub path waits for the iPad unit.
  - `drive.file` is non-sensitive, needs no verification in production, and access is per Cloud project, so machine B reads a file that machine A uploaded with the same client.
  - A desktop client cannot add a scope later, and Google keeps at most 100 refresh tokens for each account and client. So the app asks once, and starts no new consent while a token works.
  - `files.create` of the Google library opens no resumable session. A small `fetch` uploader can, and it keeps the Google libraries out of the desktop app.
  - A view address opens in any browser that is signed in to the account, so an exported document keeps working links. The page has no token, so a Drive image cannot load from the page. Only the main process can fetch the image bytes. (Since Unit 37D the window lists `https:` for other pictures, but a Drive address needs the token anyway.)
  - The synced folder id lets every machine upload into the same folder. A machine with no synced id looks for a folder of that name first, and makes the folder only when it finds none. The first search does not stop a race: two machines with no synced id can both find no folder and both make one. So each machine lists the folders again after its create, keeps the oldest folder (the smaller id for the same time), and moves its own new empty folder to the Drive trash. The synced id then converges on that folder.
  - Each upload batch checks the folder again, so a folder that the user moved to the Drive trash gets no new file. The app then makes a new folder. A batch is a set of uploads with less than 10 seconds between them. The answer of real Drive to an upload into a folder in the trash is Not verified, so the fake Drive server models a 404 and an accepted upload, and the check covers both. `scripts/verify-drive-files.mjs` records the real answer in an observation row.
- **Rejected alternatives:**
  - The upload through the hub: not chosen by the user for this unit.
  - One table for each document, or a new document kind: more UI for one person with one Drive folder.
  - The images as `data:` addresses in the Markdown: a document grows by the size of each image, and every machine syncs the bytes.
  - A link that anyone can open: the user chose a restricted link.
  - The client secret in the build output: an installed desktop app cannot keep it secret, and the project rule keeps it out of git and every build.
  - A revoke at Google at Log out (until Unit 26B-logout). Inference, Not verified: a revoke can end the whole grant of the OAuth client for the account, and so the login of the other two machines. The user chose "Log out on this machine only" on 2026-10-04.
- **Consequences:**
  - The browser build shows the table and the chips and opens the links, but cannot upload, download, remove, or show a Drive image. It says that these need the desktop app.
  - The uploading machine writes the time of its last progress into the row, at most once a minute. Another machine shows an uploading row with no progress for more than 15 minutes as "Stalled" in the warning colour, with Remove. The row stays "uploading" in the synced list. The uploading machine marks its own row failed at its next start, with the reason that the upload stopped. WHY 15 minutes: one chunk of 4 MiB ends in less than 15 minutes on any link faster than 5 KB/s, and the margin covers a clock difference of a few minutes between machines.
  - A Drive file that the user deletes in Drive keeps its row. Download then says that Drive does not have the file any more.
  - On Ubuntu with no keyring, the token has no encryption, only the file mode 600.
  - The real Google path is proven by `scripts/verify-drive-files.mjs` only. Every test uses the fake Drive server (`scripts/lib/fake-drive-server.mjs`). Unit 26B-fix: the fake server keeps the Cloud project and the login of each file, and a token sees only the files of its project. `--second-token-dir` adds a second login of the same account with its own token folder, which must find the same folder and read the same bytes.
  - A login made while the Cloud project is in Testing mode ends after 7 days. Settings then shows Log in again.
  - The macOS build has no signing identity. Inference: the Keychain can ask the user again after an app update before `safeStorage` decrypts the token. The login status file shows a token check that waits, and whether a login of an earlier app works after an update. Not verified on a real install yet.

## Decision 11: The iPad web app, served by the hub over TLS on the local network

- **Status:** Accepted, 2026-10-05 (Unit 26C-1).
- **Decision:**
  - The iPad gets a Home Screen web app, not an App Store app. "Act as hub" in the desktop app on this Mac serves it. No Capacitor, no Apple developer account, no Tailscale, no internet access.
  - A second listener of the hub, on port 17018, serves `https` and `wss` on one origin (`startWebApp` in `packages/hub/src/server.ts`).
    - It shares the rooms, the routes, the room unload, and the deleted-room guard of the plain listener. Desktops keep plain `ws` on port 17017, with no change.
    - It serves the built editor, with a marker tag, a web app manifest, the Apple meta tags, and a Content-Security-Policy added to `index.html`.
    - It starts only when "Act as hub" is on and the certificate folder holds a valid leaf and key. A missing certificate, missing editor files, or a busy port shows the reason in Settings, Hub connection, and port 17017 keeps working.
  - Trust model (mkcert):
    - `scripts/ipad-cert.mjs` runs mkcert 1.4.4 on this Mac. mkcert keeps a local CA in its CAROOT folder, and signs a leaf for `my-mac.local`, `192.0.2.14`, and `localhost`.
    - The tool never runs `mkcert -install`, so the CA stays out of the trust store of the Mac (user choice).
    - The tool reads only the public CA certificate. The CA key never leaves the CAROOT folder, and never goes into the repository, a log, a served address, or the app bundle.
    - The leaf lists the names in SubjectAltName with serverAuth, and lives 823 days, under the limit of 825 days of Apple (https://support.apple.com/en-us/103769).
    - The files go to `<userData>/ipad-tls/` with mode 600: `cert.pem`, `key.pem`, and `ca.pem`. `pnpm install-fleet` never touches that folder.
    - The setup page of the hub, `http://<host>:17017/ipad-setup`, gives the CA certificate (DER, `application/x-x509-ca-cert`) and the steps to install it and to turn on full trust.
  - No pairing on port 17018 (user choice, 2026-10-05, risk accepted). The listener keeps the origin rule: a state-changing request and a WebSocket must come from an origin of the certificate names, so another web site in the iPad browser cannot use the hub.
  - Offline model:
    - In web-app mode the editor uses its own origin as the hub (`wss://<host>:17018`), with no address to type (`packages/editor/src/web-app/web-app-mode.ts`).
    - A service worker keeps every file of the app shell. It answers the start page and each shell file from its cache first. A new build gives a new worker, which takes over at the next launch.
    - Unit 27A, 2026-10-06: the service worker also keeps each image of the Files table (`/files/image/<id>`), cache first, up to 200 MB, and drops the oldest image first. A Drive id names one upload, and the app never changes the bytes of a file, so a cached image never goes stale. The byte limit keeps the storage of the web app small, because Safari can drop all the storage of a site, the offline copy of the documents included. The reason picture of the hub (`x-editor-placeholder`) never goes into the cache.
    - IndexedDB keeps the documents, and the offline copy of Decision 8 runs on the iPad too. With no hub, the app starts from the Home Screen icon and opens and edits each copied document. The edits sync when the hub is back.
  - Upload path: the iPad has no Google login. It sends each file to the hub on 17018, and the desktop main process uploads it with its own Drive client of Decision 10: the same folder `x-editor files`, the same limit of 100 MB, and the same row in the `__files` room, with the machine name `iPad`. Download and the inline images go through the same client and its cache (`packages/desktop/src/main/web-app/hub-file-routes.ts`).
  - Unit 27A, 2026-10-06, Remove on the iPad: `POST /files/remove/<id>` and `POST /files/restore/<id>` of the hub move the Drive file to the Drive trash and back, through the same client. The Undo of the iPad restores the file from the Drive trash, the same as the desktop. WHY not a request held back until the toast ends: Safari can stop a Home Screen app at any time, and a held request then never runs.
  - Unit 27A, 2026-10-06: `scripts/ipad-cert.mjs` refuses a CAROOT inside the repository, so the CA key cannot reach a commit. The CA stays in `~/Library/Application Support/mkcert` on this Mac (user choice).
  - Amendment, 2026-11-22 (Unit 34A, user choice "Fix 1 and 2" of sync gap 1): the start of the page waits for the index of the hub before it makes a first document.
    - The rule: the local list is empty, a hub address is set, and the index connection is `connecting` or `connected`. Then the start waits for `synced`, for 3 s at most, reads the list again, and makes a new document only when the list is still empty (`workspace/start-wait.ts`, `resolveStartRoom`).
    - WHY: the web app stores the hub address before the first sync client exists, so the index connects at once. A fresh profile has an empty local copy, and the list of the hub arrives a moment after the first read. The page made one extra `Untitled` document in that moment, and the hub kept it.
    - A silent hub holds the start for 3 s at most. A desktop app on a new machine has no hub address at its first start, so it does not wait, and its first `Untitled` document stays by design (Decision 18, Consequences).
    - `scripts/verify-ipad-browser.mjs` has a row for it in WebKit with the iPad profile and in Chromium.
- **Reasons:**
  - The user asked for an iPad option that connects only on the home Wi-Fi, works offline away from home, and syncs later. A Home Screen web app does all of this with no Apple account.
  - The iPad cannot trust the TLS listener before it has the CA, so the first step uses plain HTTP on the port that already exists. The CA certificate is public, so plain HTTP exposes no secret.
  - A service worker and IndexedDB need a secure context, and `crypto.randomUUID` needs one too. So the web app needs `https`, and a trusted certificate for its name.
  - One origin for the page, the WebSocket, and the Files routes needs no CORS and keeps the origin rule simple.
  - The desktop Drive client already holds the login, the folder, the limit, and the cache. Running it for the iPad adds no second login and no token on the iPad.
- **Rejected alternatives:**
  - A native or Capacitor app: needs an Apple developer account and a build for each change.
  - Tailscale or any access from the internet: the user wants LAN only.
  - Pairing with a code on port 17018: the user chose no pairing.
  - The CA in the trust store of the Mac (`mkcert -install`): the user chose not to.
  - TLS on port 17017 for every client: it changes the desktops, which work today.
  - A login to Google on the iPad: a second token on a device with no key store of the app.
- **Consequences:**
  - Any device on the Wi-Fi that trusts the CA and reaches port 17018 can read every document and upload into the Drive of the user. A device that does not trust the CA can still reach the listener, with a certificate warning.
  - A person on the same Wi-Fi can swap the CA file during the setup on plain HTTP. Inference: the risk is small on a home network. The setup page and the tool print the SHA-256 fingerprint of the CA for a check by eye.
  - iPadOS keeps the storage of a Home Screen web app apart from Safari. Inference, Not verified on iPadOS 26: the first launch from the icon needs the hub, so the service worker and the offline copy fill that storage.
  - Log in and Log out of Google stay on the desktop app. The web app says so. Unit 27A: Remove of a Drive file works on the iPad through the hub.
  - The leaf ends after 823 days. Settings shows the end date. A new run of `scripts/ipad-cert.mjs` makes a new leaf with the same CA, so the iPad needs no new profile.
  - The real iPad path is Not verified by any check. `scripts/verify-ipad-browser.mjs` runs Playwright WebKit with an iPad profile, with `ignoreHTTPSErrors`, because Playwright WebKit trusts the macOS trust store only. Node proves the trust chain against the test CA in the same run.

## Decision 12: A version history on the hub, thinned like Time Machine, with a restore as a normal edit

- **Status:** Accepted, 2026-10-06 (Unit 27B).
- **Decision:**
  - Storage: the hub keeps each version as two files in `<dataDir>/versions/<room>/` (`packages/hub/src/versions.ts`): `<id>.ybin.gz`, the whole Yjs state of the room with gzip, and `<id>.json`, the facts (room, time, reason, size, text length, SHA-256 of the state). The id is the time in milliseconds and 8 random hex digits. The reserved rooms (`__index`, `__files`) get no version.
  - Save trigger: a version 10 minutes after the first change since the last version, a version when a changed room leaves memory (the unload of Decision 9) or the hub closes, and a version before a restore. A room that a client only read gets no version. A save that finds the same state as the newest version writes nothing.
  - Thinning: at start and each hour, with the clock of the hub. One version for each 10-minute slot for 1 day, each hour for 7 days, and each day for 90 days, the newest of each slot. A version from before a restore stays for 1 day in every case. Then a cap of 500 MB for all versions, the oldest first, with the newest version of each room kept.
  - Locks: a save runs under the lock of its room (Decision 9), so it never runs during an unload or a delete of that room. Every write to the versions folder runs one at a time. A save of a room not in memory reads it through a throwaway `Y.Doc`, so it never keeps a room in memory.
  - Routes: `GET /versions/<room>`, `GET /versions/<room>/<id>`, and `POST /versions/<room>`, on both listeners, with the origin rule of the trash. The desktop app asks through its main process (IPC `hub:list-versions`, `hub:read-version`, `hub:save-version`), the browser and the iPad with `fetch`.
  - Restore model (user choice, 2026-10-05): the editor asks the hub to save the document as a version first. Then it replaces the body of the open document with copies of the blocks of the old version, in one Yjs transaction. Every machine gets it as a normal synced edit. The user undoes a restore with the version "Before a restore". The meta map (the theme) and the title in the index stay. A title that comes from the first heading follows the new text.
  - Preview: the plain text of the version, with a diff against the text now. A Myers diff of the blocks, then of the words inside each changed block. Added text has a green tint and an underline, removed text a red tint and a line through.
  - Deleted rooms: the versions stay under the old name until the thinning removes them, and no route serves them. A restore from the trash and the undo of a delete move them to the new room.
- **Reasons:**
  - The user asked for a history like Time Machine, so a bad edit or a bad sync never loses text for good, and chose the tiers, the cap, the restore model, and the preview with marks.
  - The whole Yjs state, and not only the text: a restore has every detail of the old document, and the file has the format of a room file. gzip makes it 4 to 10 times smaller with `node:zlib` and no dependency. Measured: 1,000 lines give 39,997 bytes (state 191,188 bytes), 10,000 lines give 160,257 bytes (state 1,425,767 bytes).
  - A timer from the first change, and not from the last: a long session of typing still gets a version every 10 minutes.
  - A restore as a normal edit, and not a reset of the room: the other machines hold the old items of the room, and a reset room would get them back at the next sync. A new edit always wins over the old items.
  - Copies of the blocks: an item of Yjs belongs to its own document and client, so the old items cannot come back. `clone()` of Yjs 13.6 makes new items with the same content and marks.
  - A diff of blocks then words: a long document stays fast, because each block that did not change is one piece, and a word diff shows what changed inside a block. Changes that only white space keeps apart join, so a new sentence reads old then new.
  - Fixed green and red tints: the success and danger colours of a theme turn grey over a dark blue surface. The tint at 32% keeps a contrast of at least 5.6 in all 14 themes (`scripts/verify-versions-browser.mjs`).
- **Rejected alternatives:**
  - Yjs snapshots with garbage collection off: every room then keeps every deleted item forever, and the room files grow.
  - Versions on Drive: Drive has its own quota, and the user chose the hub disk. Drive does not hold the versions.
  - A restore as a new document, like the trash: the user chose to put the old text back into the same document.
  - A diff library (for example jsdiff): about 60 lines of Myers diff do the same job with no new dependency.
  - Versions of the document list (`__index`): it changes with each edit of any document, and a restore of it is not a feature.
- **Consequences:**
  - The version history needs the hub. Each machine keeps its own copy of each document (Decision 8), but only the hub keeps versions.
  - A machine that edits offline for a long time gives the hub one change when it comes back, so the versions of that time are on that machine only in its Yjs state, not as versions.
  - A version can hold a state from before the last edits of a machine that did not reach the hub yet. The editor asks for a restore only while the document is in sync.
  - The newest version of each room stays even above the cap, so 500 MB is a goal, not a hard limit, when many rooms hold a large newest version.
  - The versions of a deleted room take disk space for up to 90 days.
  - The test hooks: `X_EDITOR_VERSION_GAP_MS` sets the save gap, and the hub options `now`, `versionThinIntervalMs`, and `versionCapBytes` move the clock, the timer, and the cap in tests.

## Decision 13: Links between documents by id, with an alias rule for a new id, and a backlink index from the offline copy

- **Status:** Accepted, 2026-10-06 (Unit 27C).
- **Decision:**
  - Stored form (user choice, 2026-10-05): a normal Markdown link, `[Title](x-editor://doc/<id>)`. The text is the title at the time of the insert. The link goes to the id, so a rename never breaks it. The user types `[[` to pick the document.
  - Draw: the link mark of Milkdown keeps its parser and its serializer. A narrow extension of its `toDOM` (`packages/editor/src/links/link-schema.ts`) keeps the address of a document link only, for an id of 1 to 128 letters, digits, `-`, and `_`. Every other address still goes through `sanitizeLinkHref`.
  - Open: a click on a document link, or the palette command, opens the target through the same path as the document list. The desktop window refuses the address for a navigation and for the system browser (Decision 7).
  - Amended 2026-10-06 (Unit 28A, user choice "Open links with Cmd+click only"): Cmd+click (Ctrl+click on Linux and on a non-Mac browser) opens a link. A plain click or a tap places the caret, so the link text stays editable. An **Open** button next to a link at the caret is the way on a touch screen. Drive file chips and web links follow the same rule, so one rule covers every link in the text.
  - Alias rule: a trash restore and the undo of a delete give a document a NEW id (Decision 9 and the trash of unit 24B). The new index entry keeps the old ids in `formerIds`, at most 20. A link resolves to the id itself, else to the newest entry that lists the id in `formerIds`, else it shows as broken. The hub trash keeps `formerIds` with the item, and a restore answers with the old room name and the earlier ids.
  - Backlink index: in the memory of each window. The offline copy queue (Decision 8) reads the links of each document in the same pass as its search text. The open document gives its links 300 ms after each change. The "Linked from" panel below the document lists the sources for the id of the open document and its former ids. A source that is not in the list, and the open document itself, never show.
  - Export (user choice): Export Markdown and the Copy button of the source pane (the Markdown source after Decision 16) write a document link as its text only.
- **Reasons:**
  - A Markdown link keeps the file readable in any Markdown tool, and the title as text reads well in the export. The `[[Title]]` syntax of Obsidian breaks on a rename and is not CommonMark.
  - The sanitizer of Milkdown drew the address as an empty one, so the page could not tell which document a link named. The parser and the serializer already kept the address, so a change of the draw step alone fixes it, and the sanitizer keeps its job for every other address.
  - The new id of a restore keeps a restore safe from a late removal of the old room on another machine. An alias in the synced index keeps that rule, and keeps every old link working on every machine.
  - The offline copy already opens every document for the search. The links come from the same read, so the panel costs no second pass and no second synced copy that can disagree with the text. Measured at 200 documents with 1,000 links: about 2.6 ms more than the text alone, and about 177 KiB of snippets.
- **Rejected alternatives:**
  - A link by title: a rename breaks it, and two documents can have the same title.
  - An update of every link at a restore: it writes into documents that the user did not open, on one machine, while other machines can still hold the old text.
  - Backlinks in the synced index: a second copy of the links, written by each machine that edits, which can disagree with the text.
  - A full replacement of the link mark: it must copy the parser and the serializer of Milkdown, and it drifts at the next update.
- **Consequences:**
  - The panel lists only the documents that the offline copy of this machine read. A new machine shows the full list after its first pass.
  - The link text does not follow a rename of the target. The panel and the click use the id.
  - A hub older than unit 27C sends no former ids at a restore, so a link to the old id then shows as broken.
  - Markdown text with the stored form, for example the text of the Markdown source that the user selects by hand, carries an address that only x-editor opens.

## Decision 14: Groups, templates, and daily notes as fields of the synced index

- **Status:** Accepted, 2026-10-06 (Unit 27D).
- **Decision:**
  - Groups (user choice, 2026-10-05): folder-like, one group for each document at most. A second map `groups` in the `__index` document holds the groups (name and order). Each index entry names its group in `groupId`. The groups sync like the titles, to every machine and the iPad.
  - Pins (user choice): **Pinned** stays on top only. A pinned document shows there, not in its group. **Unpin** returns it to its group.
  - Templates (user choice): a `template` flag on the index entry, set and cleared like the pin. **Templates** is a built-in section, not an entry of `groups`. A move into **Templates** sets the flag. A move into a group or **Ungrouped** clears it.
  - New from template: a copy of the Yjs body and the `meta` values of the template, not a Markdown round trip. The copy fills `{{date}}`, `{{time}}`, and `{{title}}` inside each run of text.
  - Daily note (user choice): the title `YYYY-MM-DD Weekday`, the local date, English weekday names. The note of a day is the entry with the field `dailyDate`, so a rename keeps it. When two machines made a note for the same day while apart, the oldest entry wins on every machine.
  - The collapse of a group stays on each machine, in `localStorage`.
  - Amended 2026-10-06 (Unit 28A, user choices "Confirm before a group delete" and "Drag groups to reorder"): a dialog asks before a group delete. A drag of a group header reorders the groups. A reorder writes the order of the moved group only, a number between its new neighbours, and numbers every group again only when no number fits.
  - Amendment, 2026-11-22 (Unit 34B, user choice "Documents go to Trash", Q-A 6.4): a group delete sends every document of the group to the Trash, and then removes the group. It replaces the rule of Unit 27D, "the documents move to Ungrouped". The dialog before the delete stays, and it now names the group and the number of its documents. Each document goes through the path of a normal delete (the hub delete, the queued hub delete when the hub is away, and the hub Trash for 30 days). This includes pinned documents, templates, and daily notes. One message with **Open Trash** replaces the Undo message of each document. A document whose delete fails stays in the index and shows in **Ungrouped**, because the group goes anyway.
  - Amendment, 2026-11-22 (Unit 34B, user choices "Documents, 9 colors" and "Group tints header and rows", Q-A 4.5, 6.5): a document and a custom group can each carry one color tag, from the 9 colors of the text (Decision 5). The tag is the optional field `colorTag` of an entry of `documents` and of a `groups` map. A tag changes no `updatedAt` and no order. A tagged group tints its header and its rows, and the tag of a document wins over the tag of its group. The row menu (right click, a **...** button, or a long press on the iPad) holds the actions that the row buttons held before (user choice "Menu plus a ... button", Q-A 4.6).
  - Amendment, 2026-11-26 (Unit 38B, user choices "Keep both", "Virtual sections", and "Like x-pdf", Q-A 31.5 to 31.7): the user asked for "an icon for each group", "indentation for files in group (like in x-pdf)", "Ungrouped and Pinned should also be a group (can be tagger, folded, etc)", and to "move the group and file arounds, with a sort button (like in x-pdf)".
    - A group header shows a folder icon in the color of its tag. **Pinned** and **Ungrouped** show other icons (a pin and a tray), as the note of Q-A 31.6 asked. The rows of a section are indented.
    - **Pinned** and **Ungrouped** become virtual sections: a fold, a color tag, and a place among the groups, with no rename and no delete. The rule "**Pinned** stays on top only" of Unit 27D now holds only for the default place. A pinned document still shows only in **Pinned** and keeps its `groupId`.
    - The tag and the place of a virtual section live in a new root map `sections` of `__index`, with flat keys (`pinned:order`, `pinned:colorTag`, `ungrouped:order`, `ungrouped:colorTag`). It is not an entry of `groups`, so it never makes a group named Pinned or Ungrouped, and no folder.
    - A sort of this machine (Name, Date changed, Date created, Custom, and Reverse order) orders the rows of each section. Date changed stays the default. The Custom order syncs as one fractional string key per section on each document entry (`order:<section key>`), as the level order of x-pdf.
    - A drag of a row between two rows places it and switches the sort to Custom. Rows and headers drag with pointer events, with a hold of 500 ms on touch, so the drag works on the iPad. The keyboard and menu paths stay.
    - Reasons: one plain key for each field merges with the last writer per key, so two machines that reorder at once converge. A nested map that two machines create at once loses the writes of one. An older build never opens `sections` and ignores the `order:` fields, and Yjs keeps both through its edits. A string key between two keys needs one write, where a number list needs a write for each row.
    - Rejected: a group entry for **Pinned** and **Ungrouped** (the folder writer and the 34G rules read `groups`, so it would make folders), a list of ids per section (two machines that insert at once lose one insert), and HTML drag events (iPad Safari starts its own drag on a long press).
    - Consequences: an older build shows **Pinned** on top and **Ungrouped** last, with no tag on them and the old order of rows. A group that an older build makes gets the last number, so it can show below a moved **Ungrouped** on a newer build. The hub trash does not keep the Custom keys, so a document restored from the Trash goes after the placed rows.
  - Amendment, 2026-11-26 (Unit 38F, user choices "Page icon plus your own" and "Keep all four", Q-A 34.3, 34.4): every file shows an icon, and the user can pick an emoji for a file.
    - A row shows a page icon in the color of its tag (the own tag, else the tag of the group). The row menu has **Choose icon** and **Remove icon**. **Remove icon** gives the page icon back.
    - The emoji is the optional field `icon` of an entry of `documents`, one string. It is never written into the `.md` file, so the Markdown text and the fidelity rules do not change. A value is valid when it is one grapheme of at most 16 UTF-8 bytes with no space and no control character. Any other value reads as absent.
    - A set of `icon` changes no `updatedAt` and no order. The undo of a delete keeps it (`restoreDocumentEntry`).
    - The header of a section has no fold arrow. The icon shows the closed or the open folder, and a click on the icon or the name folds. **Open in split view** is a new item of the row menu. A closed sidebar shows a rail of 44 px with one icon for each file. The status row shows the version of the running build next to the connection word.
    - Reasons: a field of the entry syncs to every machine and the iPad, with one `set` for each field, so two machines that set two different fields keep both. A field in the index needs no new room, no new route, and no change of the file format. An older build ignores the field, and it keeps the field when it renames or reorders (the same rule as `colorTag`).
    - Rejected: an emoji at the start of the title (it changes the file name and the Markdown), a field in the front matter of the `.md` file (it changes the file and the sync folder), and a library of emoji (a new dependency for one grid).
    - Consequences: an older build shows no icon, and its undo of a delete drops the icon. The hub trash files do not carry `icon` (the hub is outside Unit 38F), so a restore from the Trash gives the page icon back. The undo of a delete keeps it.
  - Amendment, 2026-11-26 (Unit 38H, user note "write it into the x-edit local storage so I can view it in x-edit", user choices "One line per task" and "Also in the sync folder", Q-A 36.2, 36.3): the app makes the format guide document by itself, and the guide text is a list of lines `To <do X>: <raw markup>`.
    - The rule: after each start, once the connection of the index is `synced`, the app checks the index. If the index has no guide and the flag `seeded` is not set, the app makes the document `x-editor-format-guide` in **Ungrouped** with the bundled text. An offline app seeds nothing, so two offline Macs do not make two guides. This replaces the known limit of Unit 38F.
    - The flag is the Yjs map `guide` in the `__index` document, with flat keys `seeded`, `textHash`, `exportHash`, `claimHash`, and `claimToken`. The entry and the flags go in one transaction. A user who deletes the guide keeps `seeded`, so the app never makes the guide again. An older build ignores the map and passes it through.
    - The Yjs client id of the seed comes from the hash of the bundled text. Two Macs that seed at the same moment write the same update, so Yjs merges them with no doubled text.
    - The update rule: when a new build bundles a new text, the app replaces the text only if the hash of the current Export Markdown equals `exportHash`, that is, only if the user did not edit it. One Mac wins a claim in the index and writes one Yjs diff after the hub saved a version. A guide that the user edited keeps its text.
    - A guide that exists with no flag (made by the command of Unit 38F) gets the flag only. The hub refuses a deleted room id for good (Decision 9), so after a delete the command **Open the format guide** makes a new document with a new id and `formerIds` `["x-editor-format-guide"]`. The link of the guide to itself still opens it.
    - Reasons: the flag in the synced index is the one signal that every Mac sees, and a Trash probe adds a failure mode. The hash of the text proves that the user did not edit it without a copy of the old text.
    - Rejected: a seed with no check of the connection (two copies), a seed that checks the hub Trash (a failure mode and a slow start), a replace of the text on every new build (it loses an edit of the user), and a new dependency for the hash.
    - Consequences: a guide that a user deleted before Unit 38H has no flag, so the app seeds it once more, and the hub refuses its room id. A test run with `navigator.webdriver` seeds nothing unless `localStorage["x-editor.guide-seed"]` is `on`.
- **Reasons:**
  - The index already syncs to every machine, offline first, through one connection. Groups as index fields need no new room, no new route, and no new sync path.
  - A group id on the entry, not a list of members on the group, keeps the rule "one group at most" true after any merge of Yjs. A document of a deleted group shows in **Ungrouped**, so no merge can lose a document.
  - A copy of the Yjs content keeps every node and mark that the editor knows, also the ones that Markdown writes in a lossy way (the language of a code block, a document link, a task item state).
  - A synced date field finds the same note on every machine. A title search breaks on a rename and on two notes with the same title.
  - A collapse is a view of one screen. A collapse on the iPad must not hide a group on the desktop.
- **Rejected alternatives:**
  - A tree of nested folders: more rules for a move and a delete, and the user asked for one level.
  - Tags in place of groups: tags are the later backlog item O3, and the user asked for folders now.
  - A list of members on each group: two machines can then put one document into two groups.
  - The Markdown of the template as the start text: a round trip can lose formats, and it runs the import path for an edit of one document.
  - A daily note found by its title: a rename makes a second note.
- **Consequences:**
  - An older build shows a flat list and keeps working. Its undo of a delete drops the group, the template mark, the daily date, and the color tag of that document. An older build that renames a document or reorders a group keeps the `colorTag` key, because each field is one `set` on a `Y.Map` (Unit 34B).
  - Since Unit 34D (user choice "Fix it in 34D", Q-A 9.7), a restore from the Trash keeps the color tag, as the undo of a delete does. The hub trash item holds `colorTag`.
  - Two machines that make the daily note of one day while apart keep two notes. The older one opens. The other one stays a normal document with the same date.
  - A placeholder that a format splits stays in the copy.
  - The `[[` picker, the **Linked from** panel, and the search keep the flat order: pinned first, then newest first.

## Decision 15: Tags as inline text, with chips as decorations and an in-memory tag index from the offline copy

- **Status:** Accepted, 2026-10-06 (Unit 28A, O3). The user chose tags as the next feature and left the model to the implementer. Each choice below is easy to reverse.
- **Decision:**
  - Form: inline `#tag` in the text, the same form as Obsidian. `#` and a letter, then letters, digits, `-`, `_`, or `/` (nested tags such as `#project/x`). Unicode letters count. No tag in code, in inline code, in the text of a link, in a web address, after a letter or a digit, or as a heading mark (`# ` with a space).
  - Case: `#Work` and `#work` are one tag (NFC and lower case). The label is the form that most documents use.
  - Editor: each tag shows as a chip, an inline decoration. No new node and no new mark, so the Yjs document, the Markdown, and every older build keep plain text.
  - Index: in the memory of each window, the same way as the backlink index (Decision 13). The offline copy queue (Decision 8) reads the tags of each closed document in the same pass as its text and its links. The open document gives its tags 300 ms after each change.
  - Find: Cmd+click (Ctrl+click) on a chip or **Show** at a tag lists the documents with the tag. `Mod+P` with a leading `#` lists the tags with their document counts. Typing `#` and a letter offers the known tags.
  - Markdown: a tag at the start of a line exports as `#tag`, with no backslash.
- **Reasons:**
  - Inline text keeps the Markdown portable. A file opens in Obsidian and in other tools with the same tags, and an import of such a file gives tags with no step.
  - A decoration costs nothing in the stored document and changes no sync path. A node or a mark needs a parser rule, a serializer rule, and an upgrade path for older builds.
  - The offline copy already reads every document. The tags come from the same read, with no second synced copy that can disagree with the text. Measured at 200 documents (1.36 million characters): about 21 to 23 ms for the tag pass of all 200 documents, about 1 ms more for the read of the code parts, and 52 to 93 KiB of heap.
  - The remark serializer escapes a `#` at the start of a line because `# ` starts a heading. `#` and a letter is no heading in CommonMark, so the escape there is not needed, and it breaks the tag in other tools.
- **Rejected alternatives:**
  - Tags in the synced index or in front matter: a second copy that can disagree with the text, and front matter hides the tags from the reader.
  - A tag node or mark: a schema change and a Markdown extension for a word of text.
  - Case-sensitive tags: `#Work` and `#work` then split one topic.
- **Consequences:**
  - The tag list covers the documents that the offline copy of this machine read. A new machine shows the full list after its first pass.
  - A word with `#` at the start of the `Mod+P` field now lists tags, not text matches.
  - A `#` before a letter at a word start is always a tag in the editor. An imported file with `\#word` gives the text `#word`, which shows as a chip and exports as `#word` with no backslash.

## Decision 16: Three view modes, with an editable Markdown source that applies changed blocks after a pause

- **Status:** Accepted, 2026-10-06 (Unit 28B). The user asked for three modes (source, editor, side by side), and chose: an editable source, the editor follows, x-editor writes the standard form after each pause, and sync continues. The switch sits at the right end of the toolbar, with three palette commands and one key that cycles the modes, and the mode belongs to each machine and each iPad. The modes replace the read-only source pane.
- **Decision:**
  - Modes: Editor, Source, and Side by side, one value in `localStorage` for each machine, Editor by default. Below a main column of 680 px, Side by side puts the source above the editor.
  - Source editor: CodeMirror 6, with the Markdown language, history, search, and the theme colours.
  - Apply: 600 ms after the last typed key, the Milkdown parser reads the whole source, and only the changed top-level blocks replace the blocks of the document, in one transaction. Empty paragraphs do not count.
  - Concurrency: the source keeps `base`, the document Markdown that it agrees with. A document change while the source holds typed text goes into the source as a three-way merge of `base`, the typed text, and the new Markdown: lines first, then characters inside a changed line. Two edits of the same characters keep both versions.
  - Standard form: after the apply, the source gets the document Markdown where it differs, as the smallest edits, so the caret and the scroll stay.
  - Undo: the apply is out of the Yjs undo history, and the document changes in the source are out of the CodeMirror history.
  - Dropped Markdown: a note names the words that the document did not keep, and the rewrite leaves that text in the source.
  - Amendment, 2026-10-15 (Unit 32B, user choice "No rewrite while typing"): the standard form never goes into the source while the caret is in the source text (the CodeMirror editor has the focus). The apply after the pause still goes into the document, so the editor pane shows the typed text, but the source text stays as typed. The standard form goes in once when the focus leaves the source, when the mode turns the source off, and on a flush while the source has no focus. It goes in as a three-way merge of the text at the apply, the text with the standard form, and the text of that moment, before the changes of the document since.
  - Amendment, 2026-10-15 (Unit 32B, user choice "keep the caret and the scroll position when the mode changes"): a change between Editor, Source, and Side by side keeps the caret, the selection, and the scroll position, in all six directions. The caret goes through a private marker character in a copy of the document (serialize) or of the source text (parse), and a caret in a tag, a table row, a fence, or the front matter goes to the nearest text. Above 150,000 characters of Markdown from Source, and above 400,000 positions from Editor, the place is the same share of the text.
  - Amendment, 2026-11-26 (Unit 38C, user choices "Both" and "Keep all four", Q-A 32.2 and 32.3): the rule "one open document" changes to 1 to 4 panes. Each pane holds its own document and its own view mode. The layouts are Single, 1x2, 2x1, and 2x2, and the layout, the sizes, and the room and mode of each pane are saved for each machine in `localStorage` (`x-editor.split-layout`). One pane is active. The sidebar, the toolbar, the palette, Export, Find, and the window title act on the active pane. A window under 900 px folds 1x2 and 2x2 to two stacked panes, and the saved layout stays.
- **Reasons:**
  - The Yjs document stays the one source of truth. The source is a view of it with a short buffer of typed text, so sync, the offline copy, versions, links, and tags need no change.
  - A replace of the changed blocks keeps the Yjs items of every other block, so the cursor of another machine and an edit that arrives at the same time stay. A replace of the whole fragment loses the remote cursor, and a unit test with two Y.Docs shows it.
  - The three-way merge never drops the typed text or the remote text. The character step merges the common case of two edits in one paragraph, which is one Markdown line.
  - The pause keeps the parse out of the typing. At 10,000 lines the parse and apply take about 1 s, and the pause hides the cost for a document of normal size (about 90 ms at 1,000 lines).
  - Two separate undo histories match what the user sees: each side undoes its own typing, and neither removes the text of the other side.
  - CodeMirror ships with Crepe already, so the source adds no new editor library.
  - Amendment, 2026-10-15 (Unit 32B): the parser drops a space at the end of a line, so a rewrite 600 ms after a typed space removed the space and joined the next word to the word before. The user types slowly, so the pause is no safe moment for a rewrite. The source text is the text of the user while the caret is in it.
  - Amendment, 2026-10-15 (Unit 32B): only the serializer and the parser know where a text sits in the Markdown (a heading mark, a list bullet, an address, and a table pipe are in the source and not in the editor), so a marker character through them is exact where a count of characters is not. The cost is one serialize or one parse for each switch, measured in `docs/development.md`.
  - Amendment, 2026-11-26 (Unit 38C): a room pool gives one `SyncClient` for each room, counted by the panes that show it. Two panes of one room share one `Y.Doc`, one IndexedDB store, and one WebSocket, so the text cannot double and the sync guards (the deleted room guard, the unsent list, and the folder writer rule) see one room. A unit test with one `Y.Doc` and two editors in turn, and a browser row with a socket count, show it. An empty pane holds no editor, and a pane that leaves the layout destroys its editor and gives back its lease.
- **Rejected alternatives:**
  - A `Y.Text` for the Markdown beside the `Y.XmlFragment`: two synced copies of one document that can disagree, and every older build ignores one of them.
  - A replace of the whole document with the parsed source on each pause (the `replaceAll` of Milkdown), with no merge: it moves the remote cursors, and a remote edit that arrives during the typing vanishes.
  - A plain `<textarea>`: no Markdown colours, no search, and no undo history of its own that the app can keep apart from the document changes.
  - The formatting buttons as Markdown inserts in Source mode: more code for a mode in which the user types the Markdown. The buttons are disabled there.
- **Consequences:**
  - Markdown that the schema cannot hold, for example a link reference definition, stays in the source of this window only. The note says so. The document and the other machines never get it.
  - Two edits of the same characters keep both lines in the source and then in the document, the document version first. The user removes one.
  - The startup JavaScript grows by about 225 kB (86 kB gzip), because the Markdown language of CodeMirror imports the HTML, CSS, and JavaScript languages.
  - The `[[` picker, the tag list, and Cmd+click work in the editor only. In the source, the user types the link or the tag as text.
  - Amendment, 2026-10-15 (Unit 32B): while the caret is in the source, the source can differ from the standard form by a space at the end of a line, so `isDirty` stays true until the focus leaves. A remote edit at the same place as such a space keeps both versions, as before.
  - Amendment, 2026-10-15 (Unit 32B): in a very long document the caret lands at the same share of the text and not on the same word. The editor pane keeps a space that the user typed in it, because a replace of blocks is left out when the Markdown of the old and the new blocks is the same, not counting the spaces at the end of a line.
  - Amendment, 2026-11-26 (Unit 38C): in a split layout the element ids of the pane skeleton (`#editor-root`, `#source-root`, and the others) repeat on purpose, because about 15 style files use id selectors. The code finds the elements through the pane object and never through `getElementById`. The Single layout has one pane, so its ids stay unique and the page works as before.
  - Amendment, 2026-11-26 (Unit 38C): Milkdown `$command.run()` acts on the editor that Milkdown created last, so it breaks with two editors. Every toolbar button now calls `ctx.get(commandsCtx).call(key)` on the context of its own pane. A unit test and a browser row fail when a button uses `run()` again.
  - Amendment, 2026-11-26 (Unit 38C): two panes of one room share one Yjs undo history, because both undo managers track the same origin. An undo in one pane can undo an edit of the other pane. The folder writers keep one rule: the active pane writes through the open document path, and a pane that is not active writes 2 s after its last change.

## Decision 17: Folds and toggle state as decorations of each machine, the toggle block as `<details>`, and Page setup as CSS values of each machine

- **Status:** Accepted, 2026-10-06 (Unit 28C). The user asked for foldable blocks like Notion, chose a toggle block too, asked for configurable indent guides (a guide at every 4 spaces, nested lists on), and chose a Page setup for each machine and all documents.
- **Decision:**
  - A fold is a ProseMirror decoration of this machine. The key of a folded block is its kind, its text, and its place among the blocks with the same kind and text. The keys of each document stay in `localStorage`. A heading folds its section, a list item folds its blocks after the first one, and a toggle block folds its body.
  - A selection that a program puts in a hidden block opens the folds that hide it. A selection that moves into a hidden block with the arrow keys skips it.
  - The toggle block is a node `toggle_block` with a `toggle_title` and a body of blocks. Its open state is a fold, not a node attribute. Its Markdown is the HTML element `<details>` with `<summary>`, with the body as normal Markdown between them.
  - Amendment, 2026-10-06 (Unit 29A, user choice "New toggle starts closed"): a toggle block is closed unless this machine stores it as open. The store holds the folded headings and items and the open toggles. A new toggle, an imported or pasted `<details>`, and a toggle from another machine start closed. A store from Unit 28C moves to the new format and keeps the open state of each toggle.
  - The indent guides of the editor are CSS pseudo elements that follow the list structure. The guides of CodeMirror are mark decorations at each step of spaces.
  - Page setup is a set of CSS values on `<html>` for each machine. A field at its default sets nothing.
  - Amendment, 2026-10-08 (Unit 30A, user request): a list marker gets the first line of its item. Its box takes the font, the line height, and the padding of the first paragraph. The dot sits on the middle of the x-height, the number on the baseline, and the checkbox and the arrows on the middle of the line box. Each marker ends 0.3em left of its text.
  - Amendment, 2026-10-08 (Unit 30B, user choices "Toggles, folds, checkboxes", "Line after the toggle", "Tab, plus drag", and "Nothing" under a paragraph or a heading): the keys act on the block structure like Notion. `Mod-Enter` opens or closes the nearest toggle, folds a heading or a list item with sub-items, and ticks a task. It returns false in a table and in a code block, so their own `Mod-Enter` runs there. Enter in a toggle title makes a paragraph after the whole toggle. `Tab` moves the block at the caret into the toggle or the list item right above it, and `Shift+Tab` moves it out one level. A drag onto the title of a closed toggle puts the block at the end of its body. Each move is one transaction of the document, so it syncs as a normal edit and one undo takes it back. The open state stays a fold of each machine.
  - Amendment, 2026-10-08 (Unit 30C, user choices "Machine, document fallback" and "Curated list"): Page setup gets a Color theme, a Text font, and a Code font. Each list starts with "Document theme", where the `theme:` line of the document decides as before. A pick applies to every document on this machine and overrides that part of the document theme. Each theme of `style.css` has a font rule and a colour rule. The colour rule also matches `html[data-x-colors="<name>"]`, which outranks the `[data-x-theme]` rule of the document, so the colours of the machine win and the fonts of the document stay. The Text font and the Code font set `--x-font-family` and `--x-font-family-code` on `<html>`, like the font size. Each font is the stack of a theme, with its fallbacks for macOS, Ubuntu, and the iPad. The theme list of the toolbar is for the colours. While the machine sets the colours, a note "Page setup: <name>" takes its place. The `theme:` line, the `meta` map, and the file format do not change.
  - Amendment, 2026-10-08 (Unit 30A, user choices "both options, user select" and the five guide controls): the indent guides get a mode (under the parent markers, a grid inside the indents, or page rulers), a colour, an opacity, a most count of lines, a thickness, and a style, in the same stored value of each machine. The grid modes measure one space of the text font in the page. The rulers and the most count are a generated style sheet. A field at its default sets nothing, and each `var()` has its default as a fallback.
  - Amendment, 2026-10-09 (Unit 31A, user choice "Page setup slider"): the gap between a list marker and its text is a Page setup field of each machine, "Marker gap", 0.20em to 1.00em, with 0.30em as the default and as the look of 1.2.0. The markers, the toggle arrow, the fold arrows, the guides, and the rulers follow it. In the grid modes the gap stops where the marker column keeps 0.75em of the step. The last colour of `Mod-Shift-h` is a value of each machine in `localStorage` too (user choice "Remember per machine"), outside Page setup, so Reset all keeps it.
  - Amendment, 2026-10-15 (Unit 32A, user choice "Go to existing first line"): Enter in a toggle title goes into the toggle, and replaces the rule of unit 30B, "Line after the toggle". The caret goes to the start of the first body line, and a closed toggle opens. The command adds no line, except for the text after the caret, which becomes a new first body line in front of the body (or goes into an empty first body line). A body of one empty paragraph counts as an empty body, and gets no second empty line. This applies to toggle blocks only. A heading, a list item, and every other block keep their Enter. Enter on an empty last body line still leaves the toggle. Shift+Enter has no new rule ("ignore this"). The open state stays a fold of each machine: the move of the caret opens the toggle through the fold plugin, and the Yjs document sees the move of the caret only as a selection. A toggle colour (Decision 5, amendment of the same date) is an attribute of the toggle node in the Yjs document, so it syncs to every client, and the open state still does not.
  - Amendment, 2026-10-15 (Unit 32C, user choice "search bar"): Settings has a search box at its top. The dialog shows one section at a time, so a query shows every section that has a match, in one list, and the list of sections shows only those sections. The rules are pure (`settings-search-logic.ts`): every word of the query in any order, no case and no accents, a row with its hint and its label, the title of the section and the heading above a row count as words of the row, and a match on a title, a heading, or the hint of a block shows the whole section or block. The DOM code hides a row with one class of its own and never writes `hidden` or `style` of a row, because other code hides rows on purpose with those two. Each run takes the class off every row first, so a clear restores every row. Escape clears the box before it closes the dialog, Cmd+F (Ctrl+F) puts the caret in the box through a capture listener, a close of the dialog empties the box, and Tab moves the focus on every press, because Safari skips buttons.
  - Amendment, 2026-10-15 (Unit 32C, user choice "divider space doubled"): a divider has twice the space of Crepe above and below, a fixed value with no Page setup field: 12 px of padding on each side where Crepe had 6 px, and 32 px of margin below a divider in a quote where Crepe had 16 px. The value is in px, as in Crepe, so it is the same in every theme. The line and the band of a selected divider keep their size.
  - Amendment, 2026-10-15 (Unit 32C, user choice "line numbers re-measure"): CodeMirror measures its lines at a draw, a key, a scroll, and a resize, and not after a change of CSS only, so the line numbers of a code block and of the Markdown source kept the old heights after a change of the theme, a font, the font size, or the line height. One watcher on `<html>` makes every CodeMirror editor measure again one frame after a change of `style`, `class`, `data-x-theme`, or `data-x-colors`. A reconfiguration of the theme extension of each editor makes CodeMirror measure the content again, which a plain `requestMeasure()` did not do for the source, whose height is fixed.
  - Amendment, 2026-11-05 (Unit 33A, user choice "option 1" of 2026-10-16): Shift+Enter in a toggle title does nothing, and replaces the sentence "Shift+Enter has no new rule" of the amendment of 2026-10-15 (Unit 32A). Milkdown binds Shift-Enter to a hard break, and the title takes plain text only, so the hard break split the title and then threw the RangeError "No node at given position" in `hardbreakClearMarkPlugin`. The toggle keymap (priority 60) has one more entry, `ToggleShiftEnter`, whose command returns true with no transaction when the selection starts in a toggle title, and false everywhere else. The document and the undo history do not change. A paragraph, a heading, a list item, a code block, and a toggle body keep their hard break. Settings, Keyboard shortcuts, lists the row "Enter in a toggle title: go into the toggle" (user choice "Settings row for Enter").
  - Amendment, 2026-11-26 (Unit 38A, user choice "Remove all three", Q-A 31.2): the toolbar has no theme list, no theme button, and no note "Page setup: <name>". This replaces the sentence "While the machine sets the colours, a note "Page setup: <name>" takes its place" of the amendment of 2026-10-08 (Unit 30C), and the user choice "Keep the note" of that day. The theme items stay in the registry with `barless: true`, so the palette keeps "Choose theme" and "Document theme: <name>", and Settings, Theme, keeps the picker. Page setup and its Color theme do not change. The saved Markdown, the `theme:` line, and the file format do not change.
  - Amendment, 2026-11-26 (Unit 38A, user choices "Shows the current level" and "Both, like x-pdf", Q-A 31.3, 31.4): the heading control is one square button with a menu, and the order and the visibility of each toolbar button are a setting of each device (`x-editor.toolbar-order`, `x-editor.toolbar-hidden`), with an optional floating toolbar (`x-editor.toolbar-floating`). The file format and the sync do not change, and a shortcut works while its button is hidden. The 15th theme "Master" (dark, from the oc2 theme "master (custom)") joins the list.
- **Reasons:**
  - Decorations keep the Yjs document free of view state. The user chose folds per machine, and a fold in the document closes the same block on every machine and in every export.
  - A key from the text survives a reload, an edit above the block, and a remote edit that replaces the whole fragment, with no id in the document. The position map of each local edit keeps the fold of a block whose text the user edits.
  - The rule for the selection covers every reveal path (the search, the find panel, Go to heading, the link and tag reveal) with one place in the code.
  - `<details>` and `<summary>` render as a toggle on GitHub and in many Markdown tools, and CommonMark parses them as HTML blocks around normal Markdown, so the body keeps its formats.
  - A pseudo element and a mark decoration move no text, take no click, and are not in the text of a copy or an export.
  - With no value set at the defaults, the page with the defaults is exactly the page of before, and a test compares the two builds.
  - Unit 30A: a marker box with a fixed size (24 x 32 px in Crepe) leaves its line at every other font size and line spacing. A box with the metrics of the text keeps the marker on the line with no number for each font, and a browser check measures it in all 14 themes.
  - Unit 30A: a step "in spaces of the text font" has no CSS unit (`ch` is the width of a digit), so the page measures it. A `ResizeObserver` on a hidden run of spaces follows a theme, a font size, a letter spacing, and a late font load with no other code.
  - Unit 30A: a ruler of `conic-gradient` tiles draws a dashed or a dotted line on every line of CodeMirror and behind every block of the editor, with no element in the document.
  - Unit 30B: the user asked for the keys of Notion. A key that moves blocks in the document reaches every machine and the iPad with no new sync code, because the Yjs binding mirrors each transaction. One transaction for each key gives one step of undo.
  - Unit 30B: the key rules return false in a table, a code block, and the link picker, so the keymaps of Milkdown and CodeMirror keep those places as before, with no change to their packages.
  - Unit 30C: one rule for each part of a theme keeps `style.css` the one source of every value. The colour rule applies alone with no copy of a colour in TypeScript, and the cards of the theme picker and the sample of Page setup use the same rule. With no pick, the page gets no attribute and no property, and a test compares the computed style of the two builds in all 14 themes.
  - Unit 30C: `Y.UndoManager` joins the changes of 500 ms into one step. `stopCapturing` before and after each structural move of Unit 30B makes the move one step of its own.
- **Rejected alternatives:**
  - A fold flag in the document: it reaches every machine and every export.
  - A block id attribute in the document for the fold key: every block of every old document needs one, and the Markdown does not keep it.
  - A toggle Markdown of its own, for example a `> [!toggle]` callout: other tools do not show it as a toggle, and `> ` belongs to the quote.
  - An open attribute on the toggle node: the open state syncs then, and the user chose view state of each machine.
  - A closed key for each new toggle (Unit 29A): the store grows by one key for each toggle. With "closed" as the default, only the open toggles take a key.
  - Imported and pasted toggles open, new toggles closed (Unit 29A): two rules for one block, and the Markdown holds no open state to tell them apart.
  - Widget decorations for the arrows: a widget in the text of a heading changes the caret moves at the start of the line.
  - Page setup in the front matter of each document: the user chose one setup for each machine and all documents.
  - A text bullet "•" in place of the SVG dot of Crepe (Unit 30A): the glyph and its place differ in each font, and the measure of the dot needs one shape.
  - A guide element in the document for the grid and the rulers (Unit 30A): the guides must stay out of the Yjs document, the export, and the copy.
  - Repeat while a "-" or "+" button is held (Unit 30A): the slider already takes a drag and the arrow keys for long moves, and a long press on the iPad opens the text menu.
  - `Mod-Enter` for the folds only (Unit 28C): the user asked for the Notion key, and a rule that returns false in a table and in a code block keeps their own `Mod-Enter`.
  - A nest under a paragraph or a heading on `Tab` (Unit 30B): Markdown has no child block of a paragraph, and the user chose "Nothing".
  - A drop handler through `handleDrop` (Unit 30B): the drop line plugin of Crepe takes every drop there first, so the toggle rule uses `handleDOMEvents.drop`.
  - A copy of the 14 colour sets in TypeScript, set as inline values on `<html>` (Unit 30C): two sources of each colour, and a test to keep them equal.
  - A new theme name for each pair of colours and fonts (Unit 30C): 14 colour sets and 14 fonts give 196 names, and the user chose a choice of each machine.
  - A theme list of the toolbar that stays on while the machine sets the colours (Unit 30C): a pick there changes nothing on the screen of this machine.
- **Consequences:**
  - A fold of a block that another machine renames opens. A deleted document keeps its fold key on the machine.
  - The fold plugin reads every block after each edit: about 1 ms at 1,000 blocks and about 36 ms at 10,000 blocks.
  - The title of a toggle block is plain text.
  - An older build does not know the toggle block. Every machine and the iPad web app need the new build before the user makes toggle blocks.
  - The Markdown source shows every line. It has no folds.
  - Unit 30A: the text of a nested list starts 1.5em right of its parent (34 px before, 24 px now at 16 px). In the grid modes a checkbox (1em) is wider than a step of 2 or 4 spaces in some fonts, and it reaches into the step on its left.
  - Unit 30B: `Tab` in a plain paragraph no longer adds four spaces (`@milkdown/plugin-indent`). It still does in the link picker. A move of the blocks of a list item out of the item splits the list there. The undo of Yjs joins the edits of 500 ms, so a `Tab` right after typing joins the typing in one undo step. Unit 30C closes this: each move is an undo step of its own.
  - Unit 30C: the base theme of CodeMirror sets `monospace` on `.cm-scroller`, so with "Document theme" the lines of a code block in the editor keep the generic `monospace` of the browser, as before, and not the code font of the theme. A picked Code font reaches them (`html.x-theme-code-font`). The print keeps dark text on white paper with any Color theme.
  - Unit 30C: while the machine sets the colours, the palette does not list the "Document theme: <name>" commands, because the theme list of the toolbar was off. Settings, Theme, still changes the theme of the document. Unit 38A removes the list from the toolbar, and the palette rule stays.
  - Unit 30B: in the page rulers mode, each ruler sits 0.15em left of its step in the editor and half a `ch` left of it in CodeMirror, so no ruler touches the first letter of a line. The fold arrow of a nested list item sits 1.3em left of the item, between two guides.

## Decision 18: An opened Markdown file as a new document through the import path, PDF from one print stylesheet, and the Chromium spellchecker with a menu of the main process

- **Status:** Accepted, 2026-10-06 (Unit 28D). The user chose D3 "open .md from Finder", D4 "PDF export" with "iPad print sheet" for the iPad, and D2 "spellcheck menu".
- **Decision:**
  - The desktop app registers `.md` and `.markdown` as an Editor with the rank Alternate on macOS, and as `text/markdown` with `%F` in the desktop entry on Ubuntu. One app runs for each user data folder (`requestSingleInstanceLock`).
  - The main process reads a file only from a path that the system gave (`open-file`, the command line, `second-instance`), with the rules of the Import button, and sends the name, the text, a hash of the content, and a hash key of the path to the page. The page imports the text as a new synced document, and keeps the key, the content hash, and the document id in `localStorage`. The same unchanged file opens the same document.
  - One print stylesheet decides what prints. The desktop app writes `printToPDF` output after a Save dialog. A browser and the iPad web app call `window.print()`. The PDF shows the rich document in every view mode.
  - The paper is Letter in the regions of the CLDR that use it, and A4 elsewhere, from the system locale.
  - The spellchecker of Chromium stays on (Electron's default). The main process builds the right-click menu from the `context-menu` params. Inline code, code blocks, and the Markdown source have `spellcheck="false"`. The setting On or Off, and the language on Linux, stay in the user data folder.
  - On Linux, the app allows the dictionary download of Electron from Google.
- **Reasons:**
  - The import path already holds the size limit, the UTF-8 rule, the front matter, and the sync of a new document, so an opened file and an imported file behave the same.
  - A new document, and not an edit of the file, keeps the synced copy the source of truth on every machine. A write to the file needs a watcher, a conflict rule, and a path on each machine. (The amendment of 2026-11-23, Unit 34C-1, replaces this last sentence with the sync folder.)
  - The page never gets a path, so a compromised page cannot ask the main process for another file, and the synced index holds no path of a machine.
  - Rank Alternate puts x-editor in **Open With** without a change of the default app that the user chose.
  - Chromium keys the single-instance lock on the user data folder, so the test runs with a temporary profile keep working next to the real app.
  - One stylesheet gives the same page on the desktop, in a browser, and on the iPad, and the browser check measures it with print media emulation.
  - Electron cannot read the `.aff` and `.dic` files of the system. The `.bdic` file of the download is the only dictionary that Electron reads on Linux.
- **Rejected alternatives:**
  - Open the file in place and write changes back: the user asked to open the file, and a write needs a watcher and a conflict rule on three machines.
  - Rank Default or Owner on macOS: it can take over the default app for Markdown files.
  - A desktop entry on Ubuntu with no guard (Unit 28D as built): the MIME cache of the folder of the user comes first, so x-editor took over the default app on `my-linux`. Unit 29A adds the guard of `pnpm install-fleet`, which puts the old default back with `xdg-mime default`.
  - The path in the synced index: another machine gets a path of this machine.
  - A PDF library in the page: a new dependency, and the print stylesheet of Chromium already gives the layout.
  - The Markdown source in the PDF of Source mode: a PDF is for a reader, and the source is for an editor.
  - A dictionary server of our own for Linux, or no spellcheck on Linux: more work, or a missing feature on one machine.
  - Hunspell in JavaScript in the page: a new dependency, and red lines that Chromium does not draw.
- **Consequences:**
  - A file that changed becomes a new document. An old copy stays in the list until the user deletes it.
  - A Markdown file that opens at the first start of a new desktop profile also leaves the empty `Untitled` document of that start. The desktop app has no hub address then, so it does not wait for a hub (Decision 11, amendment of Unit 34A).
  - On Linux, the first use of a language makes one request to a Google address for its dictionary.
  - The print shows dark text on white in every theme, and code with no token colour.
  - The launch probe of `install-fleet` and `verify-appimage` listens only after the first load, so the Electron errors of the initial empty document do not count.
- **Amendment, 2026-11-23 (Unit 34C-1, user choices "Two-way, like x-pdf", "Two steps", "Hidden list on each machine", and "Keep all", Q-A 4.3, 6.3, 9.2, 9.4, 9.5):** the desktop app writes every document into a sync folder. It replaces the reason "A write to the file needs a watcher, a conflict rule, and a path on each machine" and the README rule "x-editor reads the file once. It never writes to the file." The rest of this decision stays. An opened file still becomes a new document, and x-editor does not change the opened file.
  - The folder is `~/Documents/x-editor` (`app.getPath("documents")`) by default. Ungrouped documents sit at its top, and each custom group is one subfolder. The file name is the title and `.md`, with bad characters as `-`, and a repeat name in one folder gets ` 2`. The order of the names is the order of `createdAt`, then the id, so the same documents give the same names on every run.
  - The file text is the text of **Export Markdown**. A closed document goes through the same serializer: the page reads the offline copy and builds the ProseMirror node with `yXmlFragmentToProseMirrorRootNode` and the schema of the open editor.
  - The page sends the layout (ids, titles, groups, `createdAt`) and the text of each document. The main process owns the folder, the names, the moves, the system trash, and a hidden list in `<userData>/folder-link.json`. Each record holds the path, the inode, the size, the mtime, and a SHA-256 hash of the text that this machine wrote last. The page never gets a path, as before.
  - The skip rule: before each write, rename, move, or trash, the main process compares the file with its record. A file with another hash is a file that another app changed. The app skips it and lists it in **Settings**, then **Folder**. A file that is not in the hidden list belongs to the user, and the app takes the next free name. The app trashes a file only on a delete in the app, never because a file is not in the layout.
  - A missing folder stops every write, and the app does not make it again. **Change...** writes everything into a new folder and leaves the old one as it is.
  - Reasons: the user asked for the files "like in x-pdf" (Q-A 4.3, 6.3), in two steps (Q-A 9.2). The synced copy stays the source of truth in step 1. A file with no id line keeps the Markdown clean for other apps (Q-A 9.4). A hash compare sees an outside edit that keeps the size and the mtime.
  - Consequences: changes in Finder or in another app do not come back yet. Unit 34C-2 adds that. The iPad web app has no folder. A test profile with `--user-data-dir` links no folder unless `X_EDITOR_TEST_FOLDER_DIR` names one, so a check never writes into `~/Documents`.
- **Amendment, 2026-11-24 (Unit 34C-2, user choices "Merge into the document", "Hidden list on each machine", "Keep all", and "Keep all five", Q-A 9.3, 9.4, 9.6, 12.6):** changes in the sync folder come back into x-editor on the desktop app. It replaces the consequence "changes in Finder or in another app do not come back yet" of the amendment of 2026-11-23. The synced copy stays the source of truth. A file change becomes a normal change of the app.
  - The main process watches the folder with `fs.watch` (recursive) and scans it at the start and every 30 s. A file that matches its record is an own write of the app and gives no change.
  - The file number (inode) links a moved or renamed file to its document. A file at the path of its record stays that document, also with a new inode, because many apps save through a temp file.
  - A new `.md` file becomes a document through the import parser. A new folder becomes a group. A rename sets the title to the new file name. A move sets the group. A deleted file or folder uses the delete of the app and the group delete of unit 34B, so the documents go to the x-editor Trash. A missing file counts as deleted only at a second scan at least 1 s later.
  - An outside edit merges with `mergeThreeWay` of Source mode. The base is the last text that this machine wrote, kept in `<userData>/folder-link-base/`. It never syncs. A same-part conflict keeps both texts, the document text first. The page applies only the changed blocks to the Yjs document, so edits of other machines stay.
  - A file over 2 MB or not UTF-8 text stays alone, the same limits as an opened file. The app lists it in **Settings**, then **Folder**.
  - Reasons: the user asked for a two-way link "like in x-pdf" (Q-A 6.3) with these rules (Q-A 9.3, 9.6, 12.6). A merge keeps the edits of other machines, and a full replace of the document loses them.
  - Consequences: a delete in Finder on one machine deletes the document on every machine, and each other machine moves its file to its trash. The x-editor Trash keeps the document for 30 days. Many files that go missing at once all go to the x-editor Trash. Ubuntu is not tested.
- **Amendment, 2026-11-24 (Unit 35A, user choices "Folder plus hub", "Link to the file where it is", "Edit the text in place", "Both, on this Mac only", and "HTML img width", Q-A 14.4 to 14.6, 16.4, 16.5):** the desktop app takes dropped images and files into a document. The other parts of this decision stay. An opened Markdown file still becomes a new document in this unit (the user chose the section **Opened** in Q-A 14.7, and the amendment of Unit 35B below builds it).
  - A dropped image file is copied into `<sync folder>/images/<name>.<ext>`. The Markdown holds the relative path `images/<name>.<ext>`, so Typora, Obsidian, and GitHub read it from the folder. The folder `images` is reserved: it is never a group, and a group titled `images` gets the folder name `images 2`.
  - The hub keeps a copy of each image in `<hub data dir>/images/` and serves it on `GET /images/<name>`. A second Mac writes the copy into its own `images` folder. The iPad and a browser tab load the image from the hub. The hub routes follow the rules of the visual issue routes: a foreign `Origin` gets 403, a size cap of 20 MB gives 413, and a write uses a temp file and a rename. A name that holds other bytes gives 409, so the first image keeps its name. The first image wins, and the second Mac logs the clash.
  - The page never reads a free path. The desktop page shows `images/<name>` through the privileged scheme `x-editor-image`, which serves only a safe name from the folder `images`. The CSP `img-src` lists it.
  - A dropped file of another type becomes a link `[name](/full/path)`. The page asks the main process to open it on `Cmd+click`. The main process checks that the path is absolute, exists, and is a file, and refuses programs and scripts. The page sends the path text of the link and the main process decides. The link holds the path of one machine, so another machine says "This file is not on this machine."
  - The editor has its own `image` node with a `width` attribute, and Crepe `ImageBlock` is off. Reasons: `ImageBlock` keeps its height ratio in the alt text, so it drops the alt text of the file, and it resizes only the height. The old `image-block` node still loads, with a simple view.
  - Hide image and Show images are the state of one machine in `localStorage`. The file text and the synced document do not change.
  - Rejected: a hub-only image with no folder copy (a Mac with no hub shows no image, and Typora shows a broken link), an image in the Files table of Google Drive (it needs a login and the Drive tier), a copy of every dropped file (a PDF can be large and per machine), and the Obsidian form `![photo|300](...)` (only Obsidian reads it).
  - Consequences: the iPad and a second Mac need the hub for a new image. Two Macs that add the same image name while apart keep two files, and the hub keeps the first. A resized image drops its title in the file, because the strict tag has `src`, `alt`, and `width` only. Ubuntu is not tested.
- **Amendment, 2026-11-24 (Unit 35B, user choices "Drag keeps the link" and "35B next, then 34D", Q-A 4.1, 14.7, 17.2):** an opened Markdown file shows in the sidebar section **Opened** on this machine. It replaces the decision "The page imports the text as a new synced document" and the rejected alternative "Open the file in place and write changes back". The other parts of this decision stay.
  - The main process registers each opened file in `<userData>/opened-files.json` and sends the page an entry id, a kind, and a name. The path never reaches the page. The same file opened again gives the same entry, so no copy exists.
  - The text of an entry lives in a local-only room, `__opened-<id>`. The sync client never attaches a hub provider to that prefix and never stores a hub address for it. The guard is in `packages/sync`, so no page code can skip it. The room is not in the document index, so the replication queue and the sync folder ignore it.
  - Edits save to the original file 2 s after typing, at a document switch, and at quit. The main process writes a temp file next to the original and renames it, as in 34C-1. It writes only when the document text differs from the last export, and only when the file still matches its record (inode, size, mtime, then the SHA-256 of the bytes). A missing file gives a message on the row and no write. x-editor never makes the file again.
  - An outside edit merges into the open text with the rule of 34C-2: the base text is in `<userData>/opened-link-base/`, the merge is `mergeThreeWay`, and a same-part conflict keeps both texts, the document text first. The base and the hashes never go into the file, and no id line goes into it.
  - A file over 2 MB or not UTF-8 text, and a file inside the sync folder, are refused. The row shows a message for a file that turns bad after the open.
  - A drag of a row into a group or **Ungrouped** makes a normal synced document and keeps the two-way link. The page copies the state of the local room into a new document id, tells the main process (`opened:convert`), adds the index entry, opens it, and clears the local room, in that order. A failure before the `convert` call leaves the Opened entry as it was. The entry then has the kind `linked`. Only this machine has the record, so only this machine writes the file. Other machines show the synced document.
  - A delete of a linked document ends the link and keeps the file. **Close** on an Opened row removes the record and the base, and never deletes the file.
  - Reasons: the user chose the section **Opened** with a link that survives a drag into a group (Q-A 14.7). The local-only room keeps a file that the user did not put into x-editor off the hub and off the other machines. The write rules reuse the checks of 34C-1 and 34C-2 (`folder-link/file-guard.ts`, `mergeFileIntoDocument`), so a file of the user is never overwritten after an outside change.
  - Rejected: a local copy queue with a guard on the hub side (one missed guard puts the file text on every machine), a new document with a path in the synced index (another machine gets a path of this machine), and a write with no hash check (it overwrites an outside edit).
  - Consequences: the first save of an edited file writes the **Export Markdown** form of the text, so some marks change in form. A save by rename gives the file a new inode, so a hard link and extended attributes do not carry over. A delete and **Undo** of a linked document gives a new id and no link. The section **Opened** is tested on macOS with a script. Ubuntu, a real Finder double click, and two Macs at once are not tested.
- **Amendment, 2026-11-24 (Unit 35C, user choices "Live link, both apps" and "Separate ink copy", Q-A 18.6, 19.5, 19.6):** a document shows a picture from any folder inside the sync folder by its relative path. It extends the amendment of Unit 35A, where the page shows only `images/<name>`. The other parts of this decision stay. The x-pdf part is in the x-pdf project.
  - The path in the Markdown is relative to the folder of the `.md` file of the document, as in Typora and Obsidian. The form `images/<name>` of 35A keeps its meaning (relative to the sync folder). A path that leaves the sync folder (a `..` above it, an absolute path, a backslash, or a link in the folder that points outside) is refused, and nothing is read. The text of the document and the export keep the path byte for byte.
  - The hub keeps a copy of each picture that an open document shows, under a key of the relative path (`PUT` and `GET /pictures/<key>`). A second Mac fetches the copy into the same relative path of its sync folder. The iPad and a browser tab load it from the hub. The route replaces a picture, because the file is meant to change, and the 35A route never replaces.
  - A Mac decides with three hashes: the last hash that this Mac and the hub both had, the local file, and the hub copy. A Mac sends its file only when the hub copy is the one it knew. It writes a file only when the local file is the one it knew. In every other case, it keeps both files, writes nothing, and names the file in **Settings, Folder**. A file of the user or of another app on a Mac is never overwritten.
  - The page shows a new version through a version in the address (`?v=`). The desktop reads the size and the time of the file every 1 s. A browser reads the hash list of the hub every 5 s.
  - Reasons: the user wants to draw into the figures of the folder with x-pdf and see them in x-editor (Q-A 18.6). x-pdf never changes an original and writes a separate copy `<name> (ink).png` (Q-A 19.6), so a path in the document and a file in the folder are enough. A watcher of the whole folder would copy every file to the hub, so only the pictures that a document shows go there.
  - Rejected: a copy of the whole folder to the hub (a `.pptx` file and a `src/` folder are large and not for the page), a path relative to the sync folder only (it differs from Typora, Obsidian, and GitHub, so the picture breaks in other apps), and an overwrite of a differing file on the second Mac (it can lose a file of the user).
  - Consequences: until Unit 35E, only the pictures of an open document were scanned and copied. The amendment of Unit 35E below removes this limit. A moved document keeps its pictures through the amendment of Unit 35D below. A picture that the user deletes comes back from the hub, because there is no delete route. A fetched picture into a missing folder makes that folder, and the scan of 34C-2 then shows a group with no document. Two Macs that make the same new folder at the same time started the numbering of 34C-2 (the amendment of Unit 34G below fixes it). Ubuntu is not tested.
- **Amendment, 2026-11-24 (Unit 34G, user choice "Fix it now (Unit 34G)", Q-A 20.2):** a new folder whose name equals a group joins that group. It changes the rule "A new folder becomes a group" of the amendment of Unit 34C-2 for this case only. The other parts of this decision stay.
  - The name compare is the compare of the folder plan: the clean name, Unicode NFC, and no case.
  - A group that the app makes from a new folder gets a fixed id from its name, `folder-<16 hex>` (`folderGroupId`, two FNV-1a hashes of the name key). Two Macs that make the same folder group before the index syncs write the same Yjs key, so the index holds one group.
  - When a name key holds a folder group and other groups, each other group merges into the folder group (`planGroupMerges`, `mergeGroupEntry`). Its documents move, its color tag goes over when the folder group has none, and its entry goes. Every Mac computes the same merge, so the result is the same on every Mac.
  - The desktop service adopts a folder on disk with the name of a group that has no folder record (`adoptGroupFolders`). It writes the record, renames nothing, and sends no `group-new`. A stale record of a merged group gives its folder to the new group. No file goes to the trash and no file moves.
  - Two groups with the same name and no folder group are groups that the user made in the app. They keep the rule of 34C-2, so the second group gets the folder name ` 2`. A group that the user makes in the app with the name of a folder group joins the folder group.
  - Reasons: two running apps that saw the same new folder made two groups with one name. The ` 2` rule then renamed a folder on one Mac, the other Mac saw a new folder, and the loop moved files of the user (found by the Unit 35C builder). A fixed id needs no extra round trip to the hub and gives one group with no merge in the common case.
  - Rejected: a merge by `createdAt` with random ids only (two Macs see the two groups at different times, so a document can point at a removed group for a while), and a known limit (the user chose the fix, Q-A 20.2).
  - Consequences: two Macs that get the same new `.md` file at the same time still make two documents (`Fig One.md` and `Fig One 2.md`). A group renamed to the name of a folder group joins that group.
- **Amendment, 2026-11-25 (Unit 35D, user choice "Root fallback", Q-A 21.2, 22.2):** a picture path that x-editor does not find next to the `.md` file is also looked up from the top of the sync folder. The Markdown text never changes.
  - Rule: a relative path has up to two keys. Key 1 is the path from the folder of the `.md` file (the rule of Unit 35C). Key 2 is the same path from the top of the sync folder. Key 2 exists only for a document in a group and only when it differs from key 1.
  - The first key with a file wins. A file next to the document wins over a file at the top. If no key has a file, key 1 names the placeholder.
  - Guards stay. Key 2 goes through the same checks as key 1: no absolute path, no backslash, no encoded slash, no hidden part, `isPictureKey`. A `..` above the sync folder is refused for key 1 and for key 2, so it never falls back. The 35A rule that `images/<name>` is a drop picture stays.
  - Where existence is decided: the desktop main process answers `pictures:set-references` with the keys that have a file on this Mac, after a local pass and a hub pass with a wait of 2 seconds at most. The web page and the iPad page use the hub list that they poll every 5 seconds. The page picks the key and shows a blank picture while it does not know.
  - Hub copy: the page sends the keys of both candidates, so the cap is 400 keys (two for each of 200 pictures). A key with no file anywhere does nothing. The key that exists is uploaded or fetched at the same relative path, so every Mac gets the same file at the same path and never makes the folder of key 1.
  - Reasons: the user asked "If I move a file, example - to a new group, the image will not show because the path change. Can we fix this?" (Q-A 21.2). Three real posts in `BLOGPOST/` hold 11 paths `blog-figures/<name>.png` and the files are in the top-level `blog-figures/`. The user chose the root fallback because the text never changes (Q-A 22.2, with Q-A 20.3).
  - Rejected: rewrite the paths when a document moves (it changes the text, and a Finder move has no hook), every path from the top (it breaks the 35C rule and the `../` form), and a "Fix picture paths" command (the user must act after each move).
  - Consequences: Typora and Obsidian read a path from the folder of the `.md` file only, so they do not show a picture that x-editor finds from the top. A picture that the user deletes still comes back from the hub for both keys, because there is no delete route (the limit of Unit 35C).
- **Amendment, 2026-11-26 (Unit 35E, user choice "Send all (Unit 35E)", Q-A 28.4, 29.2):** the desktop app reads the picture paths of every `.md` file of the sync folder, open or closed, and keeps their hub copies current. It replaces the rule of Unit 35C that only the pictures of an open document go to the hub. The other parts of this decision stay.
  - Rule: the keys of the pictures come from two sources. The page names the pictures of its open documents, as before. The main process reads each `.md` file that the scan of Unit 34C-2 lists, and applies the path rule of Unit 35C and the two keys of Unit 35D. A key is watched while either source names it.
  - Reading: a file is read again only when its inode, size, or time changed. A file over 2 MB or not UTF-8 text has no keys, as in 34C-2. The cap stays 400 keys for all files together, taken in path order.
  - Guards stay: only files inside the sync folder, a real path inside the real folder, no link out, 20 MB, the six picture types, a temp file and a rename, a hidden part refused, and the rule of three hashes. A file that x-editor did not write is never overwritten.
  - Fetch: a Mac also fetches a picture that only a closed document names. Without this, the second Mac and the iPad stay empty for a post that no Mac opened.
  - Reasons: the user could not see the pictures of a blog post on the iPad (Q-A 28.4). Cause: the hub held 7 of 11 pictures of 3 posts, because the posts were edited in Finder and never open on the Mac. The user chose to send the pictures of all files (Q-A 29.2).
  - Rejected: a button "Send pictures" (the user must act again after each edit), a watcher of the whole folder that copies every file (large files that no document names), and a parse in the page for closed documents (the page does not hold their text).
  - Consequences: the hub holds more files (the real case: 11 pictures, about 3 MB). The path rule has a second copy in the desktop main process, because it cannot import the editor package. Both copies use the key rule of the hub and the same test vectors. A reference-style picture `![alt][ref]` is not read. Ubuntu is not tested.
- **Amendment, 2026-11-26 (Unit 38B, Q-A 31.6 and 31.7):** the sync folder does not change for the virtual sections and the sort. **Ungrouped** documents stay at the top of the folder, each custom group stays one subfolder, and a pinned document stays in the folder of its group.
  - The folder layout (`buildFolderLayout`) reads only `documents` and `groups`. It never reads the map `sections` or the `order:` fields, so a sort, a Custom order, a move of a virtual section, and its color tag move, rename, write, and trash no file.
  - Only a move into another real group moves a file, as before. A drop of a row between two rows of another group is such a move.
  - The 34G join and merge rules do not change. A new group from a folder gets its place among the sections only when its id is new.
- **Amendment, 2026-11-29 (Unit 38K, user choices "Live link, both apps", "Separate ink copy", and "Keep all three", Q-A 19.5, 19.6, 41.4):** x-editor shows the ink copy `<name> (ink).png` of x-pdf in place of `<name>.png`. This is display only. The text of the document never changes.
  - Rule: when a `.png` picture has a sibling `<name> (ink).png` in the same folder as the resolved original, the sibling shows. The original shows when there is no sibling. A path that is already a copy shows as itself. A copy with no original shows too. The rule works after the root fallback of Unit 35D, on the desktop, the iPad web app, a browser tab, the Web view, and Export HTML.
  - Decisions of the user: the copy always wins, also when it is older than the original. The picture has no mark. The version token holds both files, so a change of either file redraws the picture.
  - Rule copies: the sibling rule has three copies that change together, `inkKeyOf` in the hub, `inkKeyOf` in the editor, and `pictureKeysWithInk` in the desktop main process, with one test table in each package.
  - Hub copy: the Mac adds the sibling key of each `.png` key to the keys that it watches, so the hub, the other Macs, and the iPad get the copy. The hub does not change. The cap of keys goes from 400 to 800, because a `.png` of a document in a group asks 4 keys.
  - Name rule: x-pdf writes the copy of `Fig.PNG` as `Fig (ink).png`, so the original ends in `.png` in any case and the copy name has a lower case `.png`. A hidden temp file `.x-pdf-<12>.tmp` is a hidden name and is never a key.
  - Reasons: the user draws on figures in x-pdf and wants to see the result in x-editor with no typing (Q-A 19.5, 19.6). x-pdf never changes an original, so the copy is the only place of the ink.
  - Rejected: a mark or a setting for the ink (the user asked for neither, Q-A 41.4), a change of the text to the copy path (the path stays as written, so Typora and Obsidian keep the original), and a hub delete route for the copy (a limit of Unit 35C, left for the user to decide).
  - Consequences: Typora, Obsidian, and GitHub show the original. A copy that the user deletes on a Mac comes back from the hub, so the original shows again only on a Mac with no hub connection.

## Markdown fidelity contract

- `remark-stringify` promises compatibility with the Markdown format. It does not promise byte-for-byte stability. Read every "Yes" in this table as "yes, subject to the idempotency test required in Decision 5."

| Construct | Markdown representation | Round-trip safe | Notes |
|---|---|---|---|
| Bold | `**text**` | Yes | Base CommonMark syntax, handled by `remark` and `remark-stringify` directly. |
| Italic | `*text*` | Yes | Base CommonMark syntax, handled by `remark` and `remark-stringify` directly. |
| Strikethrough | `~~text~~` | Yes | Covered by `remark-gfm`. |
| Inline code | A span wrapped in single backtick characters | Yes | Base CommonMark syntax, handled by `remark` and `remark-stringify` directly. |
| Link | `[text](url)` | Yes | Base CommonMark syntax, handled by `remark` and `remark-stringify` directly. |
| Text size | `<span style="font-size: 14pt">text</span>` | Yes | Unit 37B, Decision 5 (amendment of 2026-11-25). A whole number from 8 to 72 with `pt`. The span is outside the colour spans. Any other size span stays HTML byte for byte. GitHub shows the plain text. |
| Math in a line | `$x^2$` | Yes | Unit 37C. The rules of Pandoc for the `$` signs, so `costs $5 and $10` stays text. Before a digit the form is `$$x$$`. |
| Math block | `$$`, the LaTeX text, `$$`, each on its own line | Yes | Unit 37C. A code block of the exact language `LaTeX`. A fenced block of the language `latex` keeps its fence. |
| Highlight | `==text==` | Not verified | Outside GFM. Needs the separate `remark-highlight-mark` package, which carries a single maintainer. Read its source before you depend on it. |
| Heading | `# text` through `###### text` | Yes | Base CommonMark syntax. |
| Bullet list | `- item` | Yes | Base CommonMark syntax. |
| Ordered list | `1. item` | Yes | Base CommonMark syntax. |
| Task list | `- [ ] item` | Yes | Covered by `remark-gfm`. |
| Blockquote | `> text` | Yes | Base CommonMark syntax. |
| Empty line | A blank line between blocks | Lossy | Unit 28A: an empty paragraph exports as a plain empty line, and a run of empty paragraphs as one blank line, in place of `<br />` (user choice). An import of the file gives one empty line there. An import of `<br />` lines still gives empty paragraphs. |
| Tag | `#tag` | Yes | Plain text (Decision 15). A tag at the start of a line exports with no backslash. |
| Toggle block | `<details>`, `<summary>Title</summary>`, a blank line, the body, a blank line, `</details>` | Yes | Decision 17. The title is plain text, with `&`, `<`, and `>` escaped. The open state is not in the Markdown. |
| Toggle block with a heading title | `<details>`, `<summary><h2>Title</h2></summary>` (a level 1 to 6), a blank line, the body, a blank line, `</details>` | Yes | Unit 38J, Decision 5 (amendment of 2026-11-29). Only the strict form with no attribute and no inner tag is a heading. Other `<summary>` HTML loads as a plain title. A plain title keeps today's bytes. How other apps draw it is not verified. |
| Table | Rows of cells. Each row starts and ends with a vertical bar character. A vertical bar sits between cells. | Yes | Covered by `remark-gfm`. |
| Fenced code | A block that opens and closes with a line of 3 backtick characters, with an optional language tag after the opening line | Yes | Base CommonMark syntax. Also the CodeMirror 6 node view described in Decision 6. |
| Image | `![alt](url)` | Yes | Base CommonMark syntax. |
| Horizontal rule | `---` | Yes | Base CommonMark syntax. |

- One hazard sits outside this table: a Shift+Enter soft break inside a paragraph serialises as a backslash plus a newline, and the parser reads that text back as a literal backslash character. Decision 5 records the fix, namely document normalisation before serialisation.

## Risks

| Risk | Severity | Mitigation |
|---|---|---|
| macOS blocks Bonjour and mDNS discovery behind a local network privacy prompt that MDM cannot set and `tccutil` cannot reset, and the grant drops after reboot on 15.3, 26.x, and 27.x | High | Ship the manual hub address field from the first release, so discovery is never the only path to a hub connection that works. |
| Drive v3 exposes no `etag` and no conditional write, so concurrent writers can overwrite each other, with no lock and no transaction | High | Store append-only, immutable, per-device chunk objects. Do not overwrite one shared file. |
| `remark-stringify` turns a Shift+Enter soft break into a backslash plus a newline, and `remark-parse` reads that text back as a literal backslash character | Medium | Normalise the document before serialisation, and add an idempotency property test before any editor feature ships. |
| `y-webrtc` depends on an unmaintained signalling server, last published 2023-12-28, that opens a socket but does not relay the subscribe frame | Medium | Use the Decision 3 WebSocket-to-hub transport. Do not adopt `y-webrtc` for this project. |
| Drive API quota limits return `403` or `429` errors under bursty sync traffic | Medium | Apply truncated exponential backoff, with a maximum backoff of 32 or 64 seconds. |

## Switch triggers

- **Decision 1, two-tier topology:** reopens if the plan to keep one machine always awake as the hub no longer suits the user's routine.
- **Decision 2, Yjs:** reopens if Loro's ProseMirror, TipTap, and CodeMirror bindings leave beta before Yjs v14 ships as stable.
- **Decision 3, LAN WebSocket hub:** reopens if the 3 machines start to sync across separate networks. Iroh 1.0 is the named upgrade path for that case.
- **Decision 4, Drive durable storage:** reopens if Google ships a real-time Drive mechanism that a laptop on a home network can receive with no HTTPS webhook endpoint.
- **Decision 5, Markdown fidelity contract:** reopens if the required idempotency property test finds a round-trip loss in the locked block or mark set, beyond the known Shift+Enter break defect.
- **Decision 6, Milkdown Crepe:** reopens if the Vue dependency that `@milkdown/crepe` pulls in becomes unacceptable for the chosen shell. Tiptap v3 is the recorded fallback for that case.
- **Decision 7, desktop shell:** locked to Electron on 2026-09-21 by direct user instruction, with the trigger test recorded above skipped, not run. Reopens only if a future Ubuntu release changes the WebKitGTK picture enough to revisit Tauri.
- **Decision 10, Files table:** reopens when the iPad app needs uploads, because the iPad has no desktop main process. The hub path of Unit 26C then needs the `drive.file` scope too.

## Open questions

- Whether the project accepts `remark-highlight-mark` after the required source review, or forks or vendors the package instead, because the package carries a single maintainer.
- Whether the project schedules the Yjs v14 upgrade as soon as v14 leaves release-candidate status, or waits for a later window.
- Whether the project revisits Loro once its ProseMirror, TipTap, and CodeMirror bindings leave beta.
