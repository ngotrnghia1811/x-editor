# x-editor tutorial

This tutorial takes you from the install to two machines that sync. Each
step names the buttons and the keys. `Mod` is Cmd on macOS and Ctrl on
Ubuntu. The screenshots show sample text only.

The screenshots come from the browser build of the editor. The desktop app
shows the same window. `node scripts/capture-docs-screenshots.mjs` makes
them again.

## 1. Install

Build the app on the machine where you use it. [docs/manual.md](manual.md#install)
lists the commands for macOS and Ubuntu.

- On macOS, drag `x-editor.app` from the DMG into `/Applications`, then open it.
- On Ubuntu, copy the `.AppImage` file to `~/Applications`, make it executable, then start it.

## 2. Create your first document

The app opens with one empty document.

![The app at first start, with one empty document](images/first-start.png)

1. Click the large **Untitled** field at the top, and type a title.
2. Press Enter. The cursor goes to the first line of the document.
3. Type your text.

The document list on the left shows the new title. The status row shows the
word count, the path of the file, and `Saved on this machine` after you stop typing.
Point at the path to see the full text. Click it to copy it. In the desktop
app, right-click it to see **Show in Finder**.

To make another document, click **New document** at the top of the list.

## 3. Format with the toolbar and Markdown shortcuts

The toolbar holds every format. Point at a button to see its name and its
keys.

![The toolbar](images/toolbar.png)

You can also type Markdown. The editor turns it into the format as you type:

| Type this | To get |
|---|---|
| `## ` at the start of a line | A heading. Use one to six `#` signs. |
| `- ` at the start of a line | A bullet list. Press Enter two times to end the list. |
| `1. ` at the start of a line | An ordered list. |
| `> ` at the start of a line | A quote. Backspace at the start of a quote line takes the line out of the quote. |
| `**text**` | Bold text. |
| `*text*` | Italic text. |
| `` `text` `` | Inline code. |

![A document with a heading, a list, a quote, and inline code](images/first-document.png)

The **Text style** button in the toolbar also changes the block to a heading.
It shows ¶ in a paragraph and H1 to H6 in a heading. A click opens a menu.
Press `Mod+Z` to undo and `Mod+Y` to redo.

### Color text

1. Select a word.
2. Click **A** in the toolbar. A menu opens with **Text color** and **Background color**.
3. Click **Blue** under **Text color**. The word turns blue, and stays selected.
4. Click **A** again, and click **Yellow** under **Background color**. The word gets a yellow background too.
5. Select another word, and press `Mod+Shift+H`. The last color applies again.
6. To remove a color, select the text, click **A**, and click **Default** in its column.
7. Put the cursor in a paragraph, and select nothing. Click **A**, and click **Green** under **Background color**. The whole paragraph gets the color. The hint under the column says `Colors the whole block`.
8. Put the cursor in the title of a toggle block, click **A**, and click **Blue** under **Background color**. The title and the body show in one blue box. The hint says `Colors the whole toggle`.
9. Click **A**, and click **Default** under **Background color**. The color of the block, or of the toggle, goes away.

![The color menu of the toolbar over a document with colored text](images/colors.png)

![A background color on two paragraphs and on three toggle blocks, one inside another](images/block-colors.png)

- The menu works with the arrow keys, Enter, and Escape, and with a tap on the iPad.
- The colors change their shade with the theme, so they read on a dark theme too.
- With text selected, a background color applies to that text only. With nothing selected, it applies to the whole block. A text color with nothing selected applies to the text that you type next.
- A new pick replaces the background color of a block. If the block has a color on part of its text, the new color takes the whole block.
- The Markdown file keeps `<span style="color: blue">text</span>`. A whole block saves as one span around all its text, and a toggle saves as `<details style="background-color: blue">`. A viewer that reads the HTML style, for example Typora and Obsidian, shows the color, and GitHub shows the plain text.

### Change the text size

1. Select a word.
2. Click the size box in the toolbar, left of **A**. A menu opens with a number field and a list from 8 to 72 pt.
3. Click **24** in the list. The word grows to 24 pt, and stays selected. The box shows `24`.
4. Click the box again, type `14` in the number field, and press Enter. The word shrinks to 14 pt.
5. Press `Mod+Shift+.` to make the word one step larger in the list. Press `Mod+Shift+,` for one step smaller.
6. Select a word with a size and a word with no size. The box stays empty, because the sizes differ.
7. To remove a size, select the text, click the box, and click **Default**.
8. Click **Export Markdown**. The file holds `<span style="font-size: 24pt">word</span>`. GitHub shows the plain text.

- A size from 8 to 72 pt only. Other numbers show an error in the number field.
- With nothing selected, a pick applies to the text that you type next.
- Default text has no span in the file.
- The palette (`Mod+P`) has a row for each size, for example **Text size: 24 pt**.
- On the iPad, tap the box and tap a size in the list.

### Write a formula

1. Type `The area is $x^2$ here.` The formula shows as soon as you type the closing `$`.
2. Click the formula. A small box opens with the LaTeX text. Change `x^2` to `x^3`, and click away.
3. On an empty line, type `/` and pick **Math**. A math block opens. Type `\int_0^1 x\,dx = \frac{1}{2}`. The formula shows below the text.
4. On another empty line, type `$$` and a space. A second math block opens.
5. Type `Total: costs $5 and $10`. The text stays text. A dollar amount makes no formula.
6. Click **Export Markdown**. The file holds `$x^3$`, the `$$` lines of the blocks, and the dollar text as you typed it.

- The palette (`Mod+P`) has **Insert inline math** and **Insert a math block**.
- A formula takes the text color of the theme. A print and a PDF show it in dark text.
- Source mode shows the `$` and `$$` lines as text.
- The iPad shows formulas with no network after its first load.

### Repair a formula that shows as text

An older build of x-editor saved a formula as escaped text, for example `\$X\$`. Such a document shows the dollar signs and the LaTeX text.

1. Press `Mod+P` and run **Repair escaped math**. A dialog says, for example, `Found 8 math runs in 2 documents.` and lists the documents.
2. Click **Repair**. The dialog says how many runs it repaired. Click **Close**.
3. Open a repaired document. The formulas show drawn. Click **Export Markdown**. The file holds `$X$` and `$$` lines, with no backslash before a dollar sign.

- Click **Cancel** to change nothing. If the dialog says `No escaped math found.`, no document needs the repair.
- Every other line stays as it is. A dollar amount such as `costs $5 and $10` stays text.
- The hub saves the old text as a version first. Restore it from the version history if you want it back.

## 4. Add links and images

To add a link:

1. Select the words for the link.
2. Press `Mod+K`, or click the link button in the toolbar.
3. Type the web address, then press Enter or click **Add link**.

![The link form under the selected words](images/link-form.png)

To open a web link, hold `Mod` and click it. A plain click puts the cursor in
the link text. With the cursor in a link, the **Open** button next to the
link opens it too.

To add an image, click the image button in the toolbar, or press
`Mod+Alt+M`. The **Insert image** form asks for a web address of the image.

The editor refuses an image file that you paste or drop, because a pasted
image does not sync. A message at the top says so, and names the Files
table. Click **Dismiss** to close it. Step 17 shows how to add an image file
through the Files table.

![The message after a pasted image file](images/image-refused.png)

## 5. Pin a document

Each document in the list is one row. The row has a **...** button at its
right end. The button opens the row menu. The row menu holds the actions of the
row: **Pin**, **Mark as template**, **Rename**, **Move to group**, **Color tag**,
**Choose icon**, **Open in split view**, and **Delete**. Step 6, step 11, step 22,
step 23, step 37, and step 38 use it.

To open the row menu:

- Right click on the row.
- Or click the **...** button of the row. With the keyboard, press Tab to the button, then press Enter or Space.
- Or, on the iPad, press and hold the row for half a second.

In the open menu, press ArrowDown and ArrowUp to move, Enter to run an item, and
Escape to close the menu. The focus goes back to the **...** button.

To pin a document:

1. Open the row menu of the document.
2. Click **Pin**. The document moves to the top, with a bar of 8 px on its left edge.
3. To put it back in time order, open the row menu and click **Unpin**.

The pin syncs to every machine.

![A pinned document at the top of the list](images/sidebar-pinned.png)

A pinned document opens first when the app starts.

## 6. Rename a document

1. Open the row menu of the document, and click **Rename**.
2. Type the new title.
3. Press Enter to save it, or press Escape to keep the old title.

![The rename field in the document list](images/sidebar-rename.png)

You can also edit the large title field above the text.

## 7. Find a document or a command with Mod+P

1. Press `Mod+P`, or click **Search and commands** at the top of the document list.
2. Type part of a command name, part of a title, or a word from the text of any document.
3. Press the Up and Down arrow keys to choose, then press Enter.

![Quick open with a match in the text of another document](images/quick-open.png)

The list has three groups: **Commands**, **Documents** (the title matches),
and **Text matches**. When the typed text matches a title, **Documents**
comes first. Otherwise **Commands** comes first. A text match shows a short
piece of the text, with the match marked. Enter on a text match opens the
document and selects the match. The search reads the local copies, so it
also works with no hub.

## 8. Run a command

1. Press `Mod+Shift+P`. The same list opens with `>` typed, so it shows commands only. You can also type `>` yourself after `Mod+P`.
2. Type part of a command name.
3. Press Enter to run the command. Press Escape to close the list.

![The command palette](images/command-palette.png)

The list holds a command for every feature: every toolbar command, one
command for each theme, each Settings section, the Trash, the version
history (step 20), the Files table
with Insert, Download, and Remove for each file, rename, delete, pin, focus
mode, the left margin, and **Go to heading** for each heading of the open
document. A command with a key shows the key on its row.

Run **About x-editor** to open Settings at **About**, with the version and
the state of the hub.

![About in Settings, with the version and the hub state](images/about.png)

## 9. Open Settings

Settings holds the hub connection, the theme, the toolbar, the offline copy, File
storage, the keyboard shortcuts, and About.

1. Click the gear (⚙) at the top of the document list, or press `Mod+,`, or run **Open settings** from the palette.
2. Click a section in the list on the left. Or type in the **Search settings** box at the top, for example `font size`. Settings then lists the sections and the rows that match.
3. Press Escape to empty the box. Click **Close**, or press Escape again, to close the dialog.

In the desktop app, the app menu also has **Settings…** (`Cmd+,` on macOS,
`Ctrl+,` on Ubuntu).

![Settings with the keyboard shortcuts](images/settings.png)

- **Hub connection** holds the hub address, **Connect**, **Disconnect**, and **Act as hub** in the desktop app.
- **Theme** sets the theme of the open document. It also holds **Left margin** of this machine (see "Left margin" in the reference).
- **Toolbar** sets the order of the buttons, hides buttons, and turns on the floating toolbar (step 36).
- **Offline copy** shows the same count as the line under the document list.
- **File storage** holds the Google login of the Files table (step 17).
- **Visual issues** lists the reports of the round button, with **Mark resolved** (step 31).
- **Folder** shows the sync folder of the desktop app, with **Change...** and **Show in Finder** (step 32).
- **Keyboard shortcuts** lists every key of the app.
- **About** shows the version and the state of the hub.

## 10. Choose a theme

Each document has its own theme, and the theme syncs with the document.

1. Run **Choose theme** from the palette, or click **Choose theme…** in **Settings**, then **Theme**. The palette also has a **Document theme** row for each theme.
2. Point at a card, or move with the arrow keys. The window shows that theme as a preview.
3. Press Enter or click the card to choose it. Press Escape to keep the current theme.

![The theme picker with a preview of Sepia paper](images/theme-picker.png)

The preview does not change the document, and other machines do not see it.

## 11. Delete a document, and undo the delete

1. Open the row menu of the document, and click **Delete**. The document leaves the list at once.
2. A message at the bottom shows **Undo** for 7 seconds.
3. Click **Undo** to bring the document back.

![The delete message with Undo](images/delete-undo.png)

- The message stays while the pointer or the keyboard focus is on it.
- Only the newest delete can be undone.
- A document that comes back with **Undo** gets a new address. It leaves no copy in the Trash.

## 12. Restore a document from the Trash

When the delete message closes with no undo, the delete goes to the hub. The
hub keeps the document in its Trash for 30 days. The Trash needs a hub (see
step 14).

1. Click **Trash** at the top of the document list.
2. Click **Restore** on a row. The app makes a new document with the old title and text, and opens it.
3. Click **Close**, or press Escape, to close the dialog.

A restored document goes back to its group. If the group no longer exists, the
document shows in **Ungrouped**. A restore keeps the color tag.

![The Trash dialog with one deleted document](images/trash.png)

The hub removes each item 30 days after the delete. No command empties the
Trash.

## 13. Import and export Markdown

- Click **Export Markdown** (⬇) in the toolbar, or press `Mod+S`. The open document downloads as a `.md` file named after the title.
- Click **Import Markdown** (⬆), or press `Mod+O`, and choose a file. You can also drop a `.md` file onto the editor.

Import accepts `.md` and `.markdown` files up to 2 MB. An import always makes
a new document. It never overwrites the open document. The exported file has
a `theme:` line at the top only when the theme is not **Default**.

An empty line of the document exports as a plain empty line. Two or more
empty lines in a row export as one blank line, the way standard Markdown
keeps them. A file from an older x-editor with `<br />` lines still imports
with its empty lines.

## 14. Set up a second machine and sync

One machine runs the hub. The other machines connect to it on the local
network.

1. On the first machine, start a hub (see step 15, or run `pnpm hub` from the repository).
2. Copy the hub address, for example `ws://<hub machine address>:17017`.
3. On the second machine, click the connection status at the right end of the status row. It says `Offline` at first. Settings opens at **Hub connection**.
4. Paste the address into the field, then click **Connect**. The status says `Synced`.
5. Press Escape to close Settings.

![Hub connection in Settings, with the hub address and Synced](images/connection-panel.png)

The second machine now shows every document. An edit on one machine shows
on the other at once, with the cursor of the other machine and its name.

![The second machine with the same document and the cursor of the first machine](images/second-machine.png)

A second desktop machine adds one empty `Untitled` document at its first
start. It has no hub address yet. Delete it if you do not need it.

The iPad web app adds no `Untitled` document when the hub has documents. At
its first start it waits up to 3 seconds for the list of the hub.

The desktop app also lists the hubs that it finds on the network, above
the address field. A click on a found hub only fills the field. Click
**Connect** to join it.

## 15. Act as hub

In the desktop app, the **Hub connection** section of Settings has an
**Act as hub** checkbox. The browser build does not have it, so this step
has no screenshot.

1. Open Settings at **Hub connection**: click the connection status, or open Settings and click **Hub connection**.
2. Turn on **Act as hub**. The section shows the address for the other machines.
3. Paste that address on each other machine, as in step 14.

- The choice stays after a restart.
- If you quit the app while it is the hub, sync stops for every other machine. The section shows this warning.
- If the port is busy, for example because `pnpm hub` runs on the same machine, the checkbox turns off and the section says why.
- Only one machine can be the hub at a time.

## 16. Work offline and reconnect

Each machine keeps a copy of every document, also of documents that it never
opened. The line under the document list counts them, for example `All 4
documents available offline`.

When the hub goes away, the connection status says `Connecting`. Keep writing. Your
edits stay on this machine.

![Writing while the hub is away, with the offline count under the list](images/offline.png)

When the hub comes back, the app connects again by itself, at most 30
seconds apart. Click **Retry now** in the **Hub connection** section of
Settings to try at once.
The edits then reach the hub and the other machines.

A delete that you make while the hub is away waits in a queue, and goes to
the hub later. The hub keeps the document if another machine changed it
after your delete. The document then comes back to your list, with a
message.

## 17. Keep files in the Files table

The Files table keeps your files in the folder `x-editor files` of your
Google Drive. Every machine sees the same table. A document can link to a
file, and an image shows in the text. Upload, Download, Remove, and the
images need the desktop app or the iPad web app of step 19.

First, log in to Google one time on each machine:

1. Open Settings at **File storage**.
2. Click **Log in**. A Google page opens in your browser.
3. Choose your account, then click **Allow**. Keep the Google Drive box selected.
4. Go back to the app. The section says `Logged in to Google as <your address>`.

![File storage in Settings, logged in](images/file-storage.png)

The app keeps the login. You log in again only after **Log out**, or when
Google ends the login. The section then shows **Log in again**. While the
Google Cloud project is in Testing mode, Google ends each login after 7 days.

**Log out** deletes the Google login of this machine only. The other
machines stay logged in. To remove the access of x-editor on all machines:

1. Open your Google Account at https://myaccount.google.com.
2. Click **Security**.
3. Open **Your connections to third-party apps and services** (https://myaccount.google.com/connections).
4. Click x-editor, then remove its access.

At each start, the app reads the saved login and makes one small Drive call
to make sure that the login still works. On macOS, the Keychain can ask
**x-editor wants to use your confidential information** after an app update.
Click **Always Allow** to keep the login.

Then upload and use files:

1. Click **Files** at the top of the document list. The Files table takes the place of the document.
2. Drag files from Finder or the file manager onto the table, or click **Upload files**. Each row shows a progress bar during its upload.
3. Click **Insert** on a row. The app goes back to the document, and adds the file at the cursor.
4. Click **Back to the document**, or press Escape, to leave the table.

![The Files table with the files of three machines and one upload](images/files.png)

A file shows in the document as a link chip. `Mod+click` on the chip, or
**Open** next to the chip at the cursor, opens the Drive page of the file in
your browser. A plain click puts the cursor in the chip text. An image file
shows as an image.

![A file chip in a document](images/file-chip.png)

Each row also has these buttons:

- **Copy link** copies the Drive address of the file.
- **Open in browser** opens the Drive page of the file.
- **Download** saves the file in your Downloads folder, and shows it in Finder or the file manager.
- **Remove** moves the file to the Drive trash and removes the row. A message shows **Undo** for 7 seconds.

- The limit is 100 MB for each file. The app refuses a larger file before the upload starts.
- Only your own Google account can open a link.
- An exported `.md` file holds the Drive address of each file, so its links keep working.

## 18. Google Drive storage of the hub (optional)

The hub that `pnpm hub` starts can also keep its data in the hidden
`appDataFolder` of your Google Drive. It is off by default. The **Act as
hub** hub never uses Drive.

1. Create a Google OAuth client of type Desktop app.
2. Copy `.env.example` to `.env`, and fill in the client ID and the secret.
3. Run `pnpm drive-login` one time, and grant the access in the browser.
4. Start the hub with `X_EDITOR_DRIVE=1 pnpm hub`.

The token goes to `.x-editor-data/google-token.json`. Do not print, share,
or commit it. The Drive copy is not encrypted.
[docs/development.md](development.md#google-drive-tier) has the details.

## 19. Use x-editor on the iPad

The iPad gets x-editor as a Home Screen web app. The Mac that acts as hub
serves it on your Wi-Fi only. The iPad needs iPadOS 26 or later, and the
same Wi-Fi as the Mac. This step has no screenshot.

First, on the Mac that acts as hub, make the certificate one time. Run this
command in the x-editor repository:

```sh
node scripts/ipad-cert.mjs --user-data-dir "$HOME/Library/Application Support/@x-editor/desktop"
```

Then, on the Mac:

1. Open the desktop app.
2. Open Settings at **Hub connection**.
3. Turn on **Act as hub**. If it is on already, turn it off and on again.
4. Read the lines under the checkbox. They show `iPad web app: on at https://my-mac.local:17018`, the setup page, and the end date of the certificate.

Then, on the iPad:

1. Open Safari.
2. Go to the setup page, for example `http://my-mac.local:17017/ipad-setup`.
3. Tap **Download the certificate**.
4. When Safari asks to download a configuration profile, tap **Allow**.
5. Tap **Close**.
6. Open the **Settings** app.
7. Tap **Profile Downloaded**, below your name. Do this within 8 minutes.
8. Tap **Install** in the upper-right corner.
9. Enter the passcode of the iPad.
10. Tap **Install** on each warning, then tap **Done**.
11. In Settings, tap **General**, then **About**, then **Certificate Trust Settings**.
12. Under "Enable full trust for root certificates", turn on the switch for the mkcert certificate.
13. Tap **Continue**.
14. Open Safari, and go to `https://my-mac.local:17018`.
15. Wait until the editor shows your documents.
16. Tap the **More** button (three dots) next to the address, then tap **Share**.
17. Tap **Add to Home Screen**.
18. Turn on **Open as Web App**, then tap **Add**.
19. Open x-editor from the new Home Screen icon.
20. Keep it open on the Wi-Fi until the line under the document list says that every document is available offline.

Use it:

- Open x-editor from the Home Screen icon only.
- Away from home, the app starts with no hub. You can open and edit each document that the iPad copied.
- Back on the Wi-Fi with the Mac on, the edits sync by themselves.
- The Files table uploads through the Mac. The Mac must be logged in to Google in Settings, File storage.
- Insert, Download, Remove, and the images work on the iPad. **Remove** moves the file to the Drive trash through the Mac, and **Undo** brings it back.
- An image that the iPad showed once shows again away from home. The app keeps up to 200 MB of images, and drops the oldest first.
- Tap **Search and commands** at the top of the document list to open the list of commands and documents. With a keyboard, `Cmd+P` also opens it. Not verified: iPadOS can keep `Cmd+P` for itself.
- Any device on the Wi-Fi that trusts the certificate can open the web app and read your documents. The setup page and Settings name this risk.

## 20. See and restore an old version

The hub keeps old versions of each document. The version history needs a
hub (see step 14). It works in the desktop app, in a browser, and on the
iPad.

1. Open the document.
2. Press `Mod+P`, or click **Search and commands** at the top of the document list.
3. Type `version`, and choose **Show version history**.
4. Click a version in the list on the left. The newest version is at the top.
5. Read the preview on the right. Green marks text added since that version. Red marks text removed since that version.
6. To put the old text back, click **Restore this version**.
7. To close the dialog, click **Close**, or press Escape.

![The History dialog with an added word in green and a removed word in red](images/version-history.png)

- The hub saves a version every 10 minutes while the document changes, when the document closes, and before a restore. A document with no change gets no new version.
- The hub keeps one version for each 10 minutes for 1 day, one for each hour for 7 days, and one for each day for 90 days. All versions together take at most 500 MB, and the oldest go first.
- Restore first saves the document as a version, with the name **Before a restore**. Then the old text replaces the text on every machine. To undo the restore, restore that version.
- Restore changes the text only. The theme stays. The title stays, unless the title comes from the first heading of the text.
- With no hub, the dialog says so and shows no version.
- The versions stay on the disk of the hub machine only. Google Drive storage (step 18) does not hold them.

## 21. Link one document to another

A link goes to another document of your list. It works in the desktop app,
in a browser, and on the iPad with a keyboard.

1. Open the document that gets the link, and put the cursor in a paragraph.
2. Type `[[`. A list of your other documents opens below the cursor.
3. Type a part of the title, for example `meet`. The list shows only the titles with that text.
4. Press ArrowDown or ArrowUp to choose a document, and press Enter. The title of the document replaces `[[` and the typed text, as a link.
5. Hold `Mod` (Cmd on macOS and the iPad, Ctrl on Ubuntu) and click the link. The linked document opens in the same window. A plain click puts the cursor in the link text, so you can edit it.
6. Scroll to the end of the linked document. The **Linked from** panel shows the first document, with the text around the link.
7. Click the row in the panel. The first document opens, with the link selected.

![A link to another document, and the Linked from panel below the document](images/links.png)

- Escape closes the list, and the typed text stays.
- With the cursor in a link, an **Open** button shows next to the link. On the iPad, tap the link, then tap **Open**.
- With the keyboard, press `Mod+P` and choose **Insert link to a document**, **Open the linked document at the cursor**, or **Show linked documents**.
- The link goes to the document, not to its title. A rename of the document keeps the link. The link text stays as you inserted it.
- A trash restore and the undo of a delete give the document a new address. The old links still open it.
- A link to a deleted document shows with a line through. `Mod+click` or **Open** shows a message, and nothing changes.
- A web link and a file chip follow the same rule: `Mod+click` or **Open** opens it.
- The panel hides when no document links to the open one.
- **Export Markdown** writes a link as its title only. A picture with a link to a document is written as the picture only.

## 22. Put documents in groups

A group works like a folder in the document list. Each document is in one
group at most.

1. Click **New group** below the document list. A field for the name opens.
2. Type `Recipes`, and press Enter.
3. Open the row menu of a document, and click **Move to group**. Type `Rec`, and press Enter. The document moves into **Recipes**.
4. Drag another document onto the header **Recipes**. It moves there too.
5. Click the folder icon or the name **Recipes** in its header. The group collapses, and the icon changes to a closed folder. Click it again to open the group and see an open folder.
6. Drag the header **Recipes** above another group header. A line shows where the group goes. Release the mouse button, and the group moves there.
7. Point at the header. Click ✎ to rename the group, ↑ or ↓ to move it, or ✕ to delete it. The **...** button at the right end of the header opens the group menu with the same actions and **Color tag**.
8. After ✕, or after **Delete** in the group menu, a dialog names the group and the number of its documents. For example: Delete the group "Recipes" and its 3 documents? Press Escape or click **Cancel** to keep the group. Click **Delete group** to delete it.
9. A message at the bottom says that the group and its documents are in the Trash. Click **Open Trash** to see them. Step 12 shows how to restore a document.
10. Click **Sort** above the list, and click **Name**. Drag a row between two other rows. A line shows the place, and the sort changes to **Custom**.

![The document list with a pinned document, three groups, and Ungrouped](images/groups.png)

- A deleted group sends its documents to the Trash for 30 days. This includes pinned documents, templates, and daily notes.
- An empty group has a dialog that says the group is empty. Only the group goes.
- **Pinned** (pin icon) and **Ungrouped** (tray icon) fold, take a color tag, and move like a group, with no rename and no delete. **Templates** keeps its place and has no menu. It shows the same closed or open folder icon as a group. No header has a fold arrow.
- The palette command **Delete group: <name>** opens the same dialog.
- A pinned document shows in **Pinned** only. **Unpin** in the row menu puts it back in its group.
- The open document has a tinted row and a bar of 8 px on its left edge. A folded group that holds the open document shows the same bar on its header.
- While you drag a document onto a group, the group shows a ring of 6 px. While you drag a section, a line of 8 px shows where it lands. Between two rows, a line of 4 px shows where the document lands.
- The groups sync to every machine and the iPad. The collapse of a group belongs to this machine.
- On the iPad, press and hold a row for half a second, then tap **Move to group**. To drag a row or a header, hold it for half a second, then move the finger. The buttons of a group header always show there.
- With the keyboard, press Tab to reach a group header and its buttons, and press Enter. `Mod+P` has **New group**, **Move to group: <name>**, **Move out of group**, and the other group commands.

To tag a document or a group with a color:

1. Open the row menu of a document, or the group menu of a custom group.
2. Click **Color tag**. A list shows **No color** and 9 colors, each with a swatch.
3. Click a color. The row gets the background of that color, about twice as strong as the color of the text. A group tints its header and all its rows.
4. To remove the tag, open **Color tag** again and click **No color**.

- The open color has a check mark in the list.
- A tag on a document wins over the tag of its group.
- The open document keeps its bar on a row with a tag.
- The tags sync to every machine and the iPad. An older build of the app ignores them.
- A restore from the Trash does not bring back the tag of a document.

## 23. Use templates and the daily note

A template is a document that you copy into new documents.

1. Make a document with the title `Meeting notes`, and type this text:

   ```text
   # Meeting {{date}}
   Notes for {{title}}, started at {{time}}.
   ```

2. Open the row menu of the document, and click **Mark as template**. The document moves to **Templates**.
3. Press `Mod+P`, type `New from template`, and press Enter.
4. Choose **Meeting notes**, and press Enter. A new document opens with the title `Meeting notes 2026-10-05` (the date of today). The text reads `Meeting 2026-10-05` and `Notes for Meeting notes 2026-10-05, started at 14:05.`, with the formats of the template.

![The palette with New from template, and a template in the Templates section](images/templates.png)

To keep a daily note:

1. Make a document with the title `Daily`, and type its start text, for example `Plan for {{date}}`.
2. Mark it as a template.
3. Press `Mod+Shift+D`, or run **Open today's note** from `Mod+P`. A note with the title of today opens, for example `2026-10-05 Monday`, with the text of **Daily**.
4. Press `Mod+Shift+D` again later in the day, on this machine or another one. The same note opens.

- **Unmark as template** in the row menu of a template clears the mark, and the document goes back to its group.
- Without a template named `Daily`, the daily note starts empty.
- A daily note goes to **Ungrouped**. Move it to a group like any other document.

## 24. Tags

A tag is a word with `#` in front of it, in the text. It marks documents
that belong together, across groups.

1. In a document, type `#dinner` in the text. The tag shows as a chip.
2. In another document, type `#di`. A list of the known tags opens below the cursor, with the number of documents of each tag. Press Enter to put `#dinner ` in.
3. Hold `Mod` and click the chip. A list of the documents with `#dinner` opens.
4. Choose a document, and press Enter. It opens, with the tag selected.
5. Press `Mod+P`, and type `#`. The list shows every tag with its number of documents.

![The palette lists the tags after "#", with the number of documents for each tag](images/tags.png)

- A tag starts with `#` and a letter. Letters, digits, `-`, `_`, and `/` can follow, for example `#project/x`.
- `#Work` and `#work` are one tag.
- A `#` in code, in a link, in a web address, or after a letter makes no tag.
- On the iPad, tap a tag, then tap **Show** next to it.
- The commands **Show tags** and **Show documents with a tag** are in `Mod+P`.
- **Export Markdown** keeps each tag as `#tag` text.

## 25. View modes

The switch at the right end of the toolbar shows the document in four
ways: ¶ **Editor**, M↓ **Source**, ◫ **Side by side**, and ‹› **Web**. Point at a part
of the switch to see its name. Step 35 explains **Web**.

1. Open a document, and click ◫ **Side by side**. The Markdown of the document shows on the left, and the editor on the right.
2. Click in the source, and type `## Shopping` on a new line. Stop typing. After about 0.6 seconds, the editor shows the heading.
3. Type `+   milk` on a new line, and stop. The editor shows a list item. The source keeps `+   milk` as you typed it, and the cursor stays at the end of the line.
4. Click in the editor, and type a word. The source changes `+   milk` to `* milk`, the standard form, and the word shows in the source.
5. Click M↓ **Source**. The source fills the column, and the formatting buttons of the toolbar turn off. The cursor and the page stay on the same text.
6. Press `Mod+Shift+E` to go to the next mode. Press it again to come back to **Editor**. Again the cursor and the page stay where they were.

![Side by side: the Markdown source on the left, the editor on the right](images/view-modes.png)

- The mode is a setting of each machine and each iPad, for all documents. It stays after a restart. The first mode is **Editor**.
- The palette has **View: Editor**, **View: Source**, **View: Side by side**, **View: Web**, and **View: Next mode**.
- In a narrow window, for example an iPad in portrait, **Side by side** puts the source above the editor. Both stay editable.
- The source keeps a space that you typed, also when you wait a few seconds before the next word. The standard form comes when the cursor leaves the source.
- An edit from another machine that arrives while you type in the source goes into the source too. The source keeps your text and the other text.
- In a table, a toggle, a colored text, a code block, and the front matter, the cursor lands on the nearest text when you change the mode.
- `Mod+Z` in the source undoes only what you typed in the source. `Mod+Z` in the editor undoes only what you typed in the editor.
- Markdown that the editor has no place for, for example a link reference definition `[ref]: https://…`, stays in the source with a note above it. The document does not get that text.
- In **Source**, `Mod+F` opens the search of the source, and **Go to heading** in `Mod+P` puts the cursor on the heading line.
- **Copy** above the source copies the Markdown for use outside x-editor. A link to a document becomes its title. **Copy the document as Markdown** in `Mod+P` does the same in every mode.
- The `[[` list of documents and the tag list do not open in the source. Type the link `[Title](x-editor://doc/<id>)` or the tag `#tag` as text.

## 26. Fold and toggle blocks

A fold hides a part of a long document on this machine. The text stays in
the document, in the export, and on your other machines.

1. Open a document with two headings and some text below each one.
2. Point at the first heading. An arrow shows left of it. Click the arrow. The text below the heading hides, up to the next heading of the same level. A marker after the heading shows the number of hidden blocks.
3. Click the arrow again. The text shows again.
4. Put the cursor in the text below a heading, and press `Mod+Alt+Enter`. The heading folds, and the cursor goes to the end of the heading.
5. Press `Mod+Enter` (Cmd+Enter on macOS, Ctrl+Enter on Ubuntu). The heading unfolds.
6. On an empty line, type `>> `. A closed toggle block shows, with the cursor in its title. Type a title.
7. Press `Mod+Enter`. The toggle opens. Press ArrowDown, and the cursor goes into the body. Type some lines.
8. Press Enter on an empty last line of the body. The line moves out, after the toggle.
9. Click the arrow left of the title. The body closes. Click it again to open it.
10. Close the toggle, put the cursor in the title, and press Enter. The toggle opens, and the cursor goes to the start of the first body line. Enter adds no new line. If the cursor is inside the title, the text after the cursor moves to a new first line of the body.
11. To give a toggle a heading, put the cursor in its title and press `Mod+Alt+2`. The title gets the size of a level 2 heading. Press `Mod+Alt+0` to make it plain again. You can also type `/` and pick **Toggle heading 2**, or use the **¶** text style button in the toolbar.

![A folded heading with its marker, a closed toggle block, and the guides of a nested list](images/folds.png)

- A list item with sub-items has an arrow too. It hides the sub-items.
- On the iPad, the arrows always show. Tap an arrow.
- The palette has **Fold or unfold the block at the cursor**, **Fold all headings**, **Unfold all**, and **Insert toggle block**.
- The `/` menu, and the **+** of the block handle, have **Toggle** in the **Advanced** group.
- The folds and the open state of each toggle block stay on this machine after a restart. Another machine keeps its own.
- A new toggle block starts closed. A toggle block from an import, a paste, or another machine starts closed too.
- The arrow keys skip the hidden blocks. A search match, a find match, **Go to heading**, a link, or a tag inside a fold opens the fold.
- Backspace at the start of an empty toggle title takes the toggle away. The body stays as normal blocks.
- `Mod+Enter` in a task item ticks or unticks its checkbox. In a table and in a code block, it keeps its own action.
- **Export Markdown** writes a toggle block as `<details>`, with the title in `<summary>`. An import of that Markdown gives a toggle block again.
- A title with a heading level 2 is saved as `<summary><h2>Title</h2></summary>`. The **Outline**, the Web view, and Export HTML show it as a heading.

### Move blocks between levels

`Tab` and `Shift+Tab` move a block into a toggle block or a list, and out
again, like Notion.

1. Type a paragraph right below a toggle block, and keep the cursor in it.
2. Press `Tab`. The paragraph moves to the end of the toggle body, and the toggle opens.
3. Press `Shift+Tab`. The paragraph moves out again, right after the toggle.
4. Type a paragraph right below a list, and press `Tab`. The paragraph moves into the last item of the list.
5. In the body of a toggle, press Enter at the end of a line, then Backspace on the new empty line. The line moves out one level, after the toggle.
6. Drag a paragraph with the block handle onto the title of a closed toggle. The title gets a frame. Drop the paragraph. It goes to the end of the body, and the toggle stays closed.

- `Tab` under a plain paragraph or a heading does nothing.
- In a table and in a code block, `Tab` keeps its own action.
- `Mod+Z` takes back one move.

### Put blocks in columns

A layout of columns puts 2 to 4 blocks side by side, like Notion.

1. Type two paragraphs, `Alpha` and `Bravo`.
2. Point at `Bravo`. The block handle shows left of it. Drag the handle to the left edge of `Alpha`. A vertical blue line shows.
3. Drop the block. `Bravo` and `Alpha` sit side by side, in two columns.
4. Look at the gap between the two columns. A thin line separates them. Point at the gap, and the line gets stronger. Drag the gap to the right. The left column gets wider.
5. On an empty line, type `/` and pick **3 columns**. A layout with three empty columns shows.
6. Drag a block out of a column to above or below the layout. When one column is left, the blocks turn back into normal blocks.
7. Click **Export Markdown**. The file holds `<!-- columns -->`, `<!-- column 40% -->`, and `<!-- /columns -->`. Another Markdown app hides the comments and shows the blocks one after the other.

- The palette has **Insert 2 columns**, **Insert 3 columns**, and **Insert 4 columns**.
- Backspace on the only empty line of a column takes the column away.
- Below 600 px of editor width, the columns stack. The iPad keeps the columns.
- Print and **Export as PDF** keep the columns side by side.
- Source mode shows the markers as text.

## 27. Page setup and indent guides

**Page setup** sets the look of every document on this machine.

1. Press `Mod+P`, and run **Open page setup**. Settings opens at **Page setup**.
2. Move the **Font size** slider to the right. The text grows at once. The value shows next to the slider.
3. Move **Line spacing** and **Paragraph spacing**. The lines and the paragraphs move apart.
4. Click **Reset** next to **Font size**. The font size of the theme comes back.
5. Clear **Show indent guides**. The thin lines in the nested lists go away. Select it again.
6. Click **Reset all**. Every field goes back to its default.

![The Page setup section of Settings](images/page-setup.png)

- The fields are **Page width** (or **Full width**), **Side margins**, **Font size**, **Line spacing**, **Paragraph spacing**, and **Letter spacing**.
- The defaults give the look of the theme of the open document.
- The setup belongs to this machine and stays after a restart. The iPad keeps its own setup.
- The font size applies to the Markdown source too. The line spacing and the letter spacing apply to the editor only.
- **Guide step** sets the guides of the Markdown source and of code blocks: one guide at every 2, 3, 4, or 8 spaces at the start of a line.
- `Mod+P`, then **Reset page setup**, gives back every default, the indent guides too.
- **Fonts and colors** sets a **Color theme**, a **Text font**, and a **Code font** for every document on this machine. **Document theme** keeps the theme of each document.

![The Fonts and colors block of Page setup](images/page-setup-fonts.png)

## 28. Open a Markdown file from Finder or the file manager

The desktop app opens a Markdown file that you pick in the system.

1. Make a file `Trip.md` with a heading and a few lines, in any text editor.
2. On macOS, right-click the file in Finder, then **Open With**, then **x-editor**. On Ubuntu, right-click the file in the file manager, then **Open With**, then **x-editor**.
3. x-editor comes to the front. The sidebar shows a section **Opened** with a row `Trip.md`. The editor shows the text of the file.
4. Type a new line, and wait 2 seconds. Open `Trip.md` in the text editor. The new line is in the file.
5. Change the file in the text editor and save it. x-editor merges the change into the open text.
6. Open `Trip.md` from Finder again. x-editor shows the same row, and makes no second row.
7. Click `⋯` on the row, then **Show in Finder**. Finder selects the original file.
8. Drag the row `Trip.md` into a group. The row leaves **Opened**. A synced document `Trip` shows in the group.
9. Type in the document `Trip`. The original file gets the text. A change of the original file merges into the document.
10. To remove a row from **Opened**, click `⋯`, then **Close**. The file stays on the disk.

- The section **Opened** belongs to this Mac. The file is not a synced document, and it stays out of the hub and the sync folder, until you drag it into a group (step 8).
- x-editor writes the original file only after an edit. A file that you only read keeps its bytes.
- Before the first write, x-editor keeps one copy of the original file. To find the copies, open Settings, then **Folder**, then click **Show in Finder** next to **Backups**.
- If the original file is gone, the row shows "The file is not there any more." The text stays in the editor. x-editor never makes the file again.
- The file must end in `.md` or `.markdown`, hold UTF-8 text, and be 2 MB or less. Another file shows a message and makes no row.
- x-editor stays the second choice for Markdown files on macOS and on Ubuntu. The default app does not change.
- After step 8, the document syncs to your other machines like any document. Only this Mac writes the original file. The path of the file stays on this machine only.

## 29. Export as PDF

1. Open a document. Fold one heading.
2. Press `Mod+P`, and run **Export as PDF**. In the desktop app you can also use **File**, then **Export as PDF…**.
3. The desktop app shows a Save dialog with the name `<title>.pdf`. Click **Save**. The notice names the file, the number of pages, and the paper.
4. Open the PDF. The title is on top, and the folded section shows. The sidebar, the toolbar, and the line numbers are not in the PDF.
5. On the iPad, the same command opens the print sheet of iPadOS. Tap the share button, then **Save to Files**, to save a PDF.

![The print of a document: the title on top, the folded section open, and no app chrome](images/print-preview.png)

- The paper is Letter or A4, from the region of the system. The margins are 2 cm.
- **Page setup** changes the font size and the spacing of the PDF too.
- In Source mode, the PDF shows the formatted document.
- `Mod+P` opens the palette, never the print dialog.

## 30. Spelling

The desktop app shows a red line below a misspelled word.

1. Type `Thiss is wrongg.` in a document. Red lines show below `Thiss` and `wrongg`.
2. Right-click `wrongg`. The menu shows suggestions, then **Add to dictionary**, then **Cut**, **Copy**, **Paste**, **Paste as plain text**, and **Select all**.
3. Click the first suggestion. The word changes.
4. Type `` `wrongg` `` (inline code). No red line shows. A code block shows none either.
5. Press `Mod+P`, and run **Turn spellcheck off**. The red lines go away. Run **Turn spellcheck on** to get them back.

- **Settings**, then **Spelling**, holds the same switch. On Ubuntu, it also holds **Language**.
- On Ubuntu, the app downloads the dictionary of a language from Google the first time. On macOS, the spellchecker of the system works with no download.
- A right-click outside a misspelled word shows the edit commands only. A right-click on a link adds **Open link** and **Copy link address**.
- The iPad web app keeps the spellcheck of iPadOS.

## 31. Report a visual issue

Use the round button to report what looks wrong. The hub stores the report with a picture.

1. Look for the round button at the bottom right of the window. Its label is **Report a visual issue**.
2. Click the button. The page dims.
3. Drag over the part of the screen with the problem. A box shows the area. Press Esc to drop the drag. Press Esc again to stop.
4. Draw on the picture with the red pen. Click **Undo** to remove the last stroke. Click **Clear** to remove all strokes.
5. Write what is wrong in the **Comment (required)** box.
6. Click **Send issue**. The toast says `Issue sent. Thank you.`
7. Press `Mod+,`, then click **Visual issues**. The report shows with its picture. The count of open reports is at the top.
8. Type a note in **Resolution note (optional)**, then click **Mark resolved**. The report moves below the open reports and keeps its note.

- An area under 16 x 16 pixels takes no picture.
- If the send fails, the editor stays open with your drawing and your comment. Click **Send issue** again.
- The report needs a connection to the hub. With no hub, **Send issue** shows an error and keeps the drawing.
- Focus mode, print, and **Export as PDF** hide the button.
- On the iPad, the button sits at the bottom right in the same way.

## 32. Find your documents as files in the sync folder

The desktop app writes every document as a `.md` file into `~/Documents/x-editor`.

1. Open the row menu of a document, and click **Show in Finder**. On Ubuntu, the item says **Show in folder**. Finder opens the folder and selects the file of the document.
2. Type a line in the document. Wait 2 seconds. Open the file in another app, for example TextEdit. The file has the new line.
3. Open the group menu of a custom group, and click **Show in Finder**. Finder opens the subfolder of the group.
4. Rename the document in x-editor. The file gets the new name.
5. Press `Mod+,`, then click **Folder**. The section shows the path of the folder.
6. To use another folder, click **Change...**, and pick a folder. The app writes every document into it. The old folder stays as it is.

Changes in Finder come back into x-editor:

1. In Finder, put a new `.md` file into the sync folder. A new document with the file name as its title shows in the sidebar after about 1 second.
2. Make a new folder in the sync folder. A new custom group with the folder name shows in the sidebar.
3. Rename a file in Finder. The document gets the new file name, without `.md`, as its title.
4. Move a file into a subfolder. The document moves into the group of that subfolder.
5. Open a file in another app, for example TextEdit. Add a line, and save. The document gets the new line. Other text of the document stays.
6. Delete a file in Finder. The document goes to the x-editor Trash. Click **Trash** in the sidebar to restore it.

- Documents with no group sit at the top of the folder. Each custom group is a subfolder.
- Two documents with the same title give `Notes.md` and `Notes 2.md`.
- A delete in x-editor moves the file to the macOS Trash. A restore from the x-editor Trash writes the file again.
- A delete of a subfolder in Finder removes the group and sends its documents to the x-editor Trash.
- A delete in Finder on one machine deletes the document on all machines.
- When x-editor and the other app changed the same part in two ways, the document keeps both texts.
- Changes that you make while x-editor is closed come back at the next start.
- The app leaves files that are not `.md`, hidden files, and folders inside a group folder alone. It also leaves a `.md` file over 2 MB or a file that is not UTF-8 text alone. **Settings**, then **Folder**, lists such a file with the reason.
- The iPad web app has no sync folder.

## 33. Drop images and files into a document

Use the desktop app. A link to a file and an image file need a folder that you linked in step 32.

To add an image:

1. Drag an image file from Finder into the document. The file types are `.png`, `.jpg`, `.jpeg`, `.gif`, `.webp`, and `.svg`.
2. The image shows in the document. The app copied the file into `~/Documents/x-editor/images`. The text is `![photo](images/photo.png)`.
3. Drop a second image with the same name. The app names it `photo 2.png`, and keeps the first image.
4. To add an image from the clipboard, paste it. The app saves it as a file in the same way.
5. An image over 20 MB shows the message "The image is larger than 20 MB. Nothing was inserted."
6. If you did not link a sync folder, a dropped or pasted image shows the message "Link a sync folder in Settings before you drop or paste images." Nothing is inserted. Link a folder in step 32, then drop the image again.
7. Every other failure also shows one message and inserts nothing. For example, a file with no path on disk shows "x-editor cannot read the path of this file, so it added no link."

Other Macs and the iPad show the image too:

- The hub keeps a copy of each image. Another Mac writes the copy into its own `images` folder, about 10 seconds after it connects.
- The iPad web app and a browser tab load the image from the hub. They need the hub connection.

To resize an image:

1. Point at the image, or tap it on the iPad. A blue handle shows at the bottom-right corner.
2. Drag the handle. The height follows the width. You can also press the left and right arrow keys with the handle in focus. Shift makes the step 50 px.
3. The text of the document is now `<img src="images/photo.png" alt="photo" width="300">`. Other Markdown apps show the same size.
4. Click **Original size** in the bar of the image to go back to `![photo](images/photo.png)`.

To hide an image:

1. Point at the image, and click **Hide image**. The image shows as one line, `photo.png (hidden)`.
2. Click the line to show the image again.
3. To hide or show all images, click **View**, then **Show images**, or run **Show images on or off** from `Mod+P`.
4. The choice belongs to this Mac. The text of the document does not change, and the other machines still show the images.

To work with an image (caption, alt text, full screen, alignment, link):

1. Point at the image, or tap it on the iPad. A bar shows above the image.
2. Click under the image, type a caption, and press `Enter`. The text is `![photo](images/photo.png "My caption")`. Clear the caption to remove it. A title that an old file has shows as a caption.
3. Click **Alt** in the bar. Type the alt text in the small field, and click **Save**. `Esc` closes the field.
4. Click **Full screen**, or double-click the image. The image shows large over the page. Press `Esc` or click anywhere to close it.
5. Click one of the three align buttons to put the image left, center, or right. Click the same button again to go back. The text of a resized image is then `<img src="images/photo.png" alt="photo" width="300" align="center">`.
6. Click **Link**, and type an address. The text is `[![photo](images/photo.png)](https://example.com)`. A plain click selects the image. Hold `Cmd` (`Ctrl` on Ubuntu) and click to open the link. Click **Link** again to edit or remove the link.
7. Open the document on another machine, or switch to **Web**. The picture keeps its link there and after a reload.

To copy, find, replace, or crop an image:

1. Click **…** in the bar of the image, then **Copy image**. The app puts the picture on the clipboard. A browser asks for the clipboard permission first.
2. On the desktop app, click **…**, then **Show in Finder** (**Show in folder** on Ubuntu). The file shows in its folder.
3. Click **…**, then **Replace image…**, and choose a new image file. The app places it like a dropped image. The size, caption, alt text, alignment, and link stay.
4. Click **…**, then **Crop image…**. Drag the handles of the box over the picture, and click **Apply**. Click **Cancel** or press `Esc` to stop.
5. The app writes a new file next to the old one, for example `fig (crop).png`, and the image points at it. The old file stays. A second crop writes `fig (crop 2).png`.
6. The app does not crop an `.svg` or a `.gif` file. It shows a message instead. The iPad web app and a browser tab have no **Show in Finder**, **Replace image…**, and **Crop image…**.
7. Print and Export as PDF show the caption under the image and keep the alignment. They do not show the bar or the crop box.

To add a link to a file:

1. Drag a file that is not an image, for example `report.pdf`, into the document.
2. The document gets a link, `[report.pdf](/Users/you/Downloads/report.pdf)`. The app does not copy the file.
3. Click into the link text and type another name. The path does not change. Hover over the link to see the full path.
4. Hold `Cmd` (`Ctrl` on Ubuntu) and click the link. The file opens in its default app. A plain click edits the link text.
5. On a machine that has no file at that path, the app says "This file is not on this machine."
6. The app does not open programs or scripts, for example `.app`, `.command`, or `.sh`. It shows a message instead.

## 34. Show a picture from a folder of the sync folder

Use the desktop app with a sync folder from step 32. For example, you have the folder `~/Documents/x-editor/blog-figures` with the file `fig.png`.

1. Open a document at the top of the sync folder. Click M↓ **Source** to type Markdown (see step 25 for the view modes).
2. Type `![fig](blog-figures/fig.png)`. The path is relative to the folder of the document file.
3. Click ¶ **Editor**. The document shows the picture.
4. For a document in a group folder, type `![fig](../blog-figures/fig.png)`. The two dots go up one folder.
5. For a name with spaces, type `![fig](<blog-figures/fig (v2).png>)`. The form `blog-figures/fig%20(v2).png` works too.
6. Save the file `fig.png` again from another app. The document shows the new picture in about 1 second. You do not reload.
7. A path that leaves the sync folder, for example `../../secret.png`, shows a placeholder. x-editor reads nothing from it.
8. In a document in a group folder, type `![fig](blog-figures/fig.png)` with no two dots. The document still shows the picture.
9. Move the document to another group, or back to the top. In 5 seconds at most, the document shows the picture again. The text does not change.

The picture of a path that has no two dots comes from one of two places:

- x-editor looks first in the folder of the document file, for example `~/Documents/x-editor/BLOGPOST/blog-figures/fig.png`.
- If the file is not there, x-editor looks from the top of the sync folder, for example `~/Documents/x-editor/blog-figures/fig.png`.
- If both files exist, the file next to the document wins.
- Other Macs and the iPad use the same rule.
- A path with two dots never goes above the sync folder.
- Typora and Obsidian read a path from the folder of the document file only. They do not show a picture that x-editor finds from the top.

Other Macs and the iPad show the picture too:

- The hub keeps a copy of each picture that any `.md` file of the sync folder shows. The document does not need to be open. A file that you change in Finder or in x-pdf counts too (unit 35E).
- x-editor reads the paths again when a `.md` file changes. A new picture reaches the hub, and so the iPad, in about 30 seconds at most.
- Another Mac gets the new picture when its own copy of the post has the new line. After an edit in Finder, that copy can take up to 10 minutes.
- Another Mac writes the picture to the same path in its own sync folder, for example `~/Documents/x-editor/blog-figures/fig.png`.
- If that Mac has a different file at that path, x-editor keeps it and does not replace it. **Settings**, then **Folder**, lists the file with "Differs from the hub copy. x-editor changed neither."
- The iPad web app and a browser tab load the picture from the hub. A new version shows in 5 seconds at most.
- The text of the document keeps the path as you wrote it.

Show the ink that you draw in x-pdf (unit 38K):

1. In the document, write the path of the original picture, for example `![fig](blog-figures/fig.png)`.
2. Open `blog-figures/fig.png` in x-pdf and draw on it. About 5 seconds after your last stroke, x-pdf saves the result as `blog-figures/fig (ink).png` in the same folder.
3. Look at the document in x-editor. The picture shows your ink in about 1 second on a Mac, and in 5 seconds at most on the iPad. You do not reload and you type nothing.
4. Draw more in x-pdf. The picture in x-editor updates again by itself.
5. Look at the text of the document. It still has `blog-figures/fig.png`. A picture with ink has no mark.
6. Open the same document in Typora or Obsidian. They show the original picture, without the ink.

The copy always wins when it exists. A figure that you never drew on has no copy, and x-editor shows the original.

## 35. Show a document as a web page and export HTML

Use this for a blog post. For example, you have a post with pictures from `blog-figures/` and two columns.

1. Open the post. Click ‹› **Web** in the switch at the right end of the toolbar. The post shows as a web page in a column of about 720 px, with no editor bars.
2. Check the page. The headings, the lists, the pictures with their captions, and the columns show as a reader sees them. A toggle block opens when you click its title.
3. Click ¶ **Editor**, and change a word. Click ‹› **Web** again. The page shows the change. If another machine edits the post while you look at the page, the page updates by itself.
4. Click **Export HTML** at the top of the page, or press `Mod+P` and run **Export HTML**.
5. In the desktop app, a Save dialog shows the name `<title>.html`. Click **Save**. The app writes the page and a folder `<title> files` with the pictures, next to each other. A notice names the page and the number of pictures.
6. In a browser or on the iPad, the page downloads as one file. The pictures are inside it.
7. Open the `.html` file in a browser. It looks the same as the Web mode, and it follows the light or dark setting of the reader.
8. Add a formula, for example `$x^2 + y^2$` in a line, or a `$$` block with `\frac{a}{b}`. Click ‹› **Web**. The formulas show drawn. Export again. The page file now holds the KaTeX style and fonts, so it shows the formulas with no network.

- A formula that KaTeX cannot read, for example `$\frac{$`, shows the KaTeX error text in red. The rest of the page stays right.
- Money such as `costs $5 and $10` stays text.
- The Markdown file does not change. You always edit the Markdown. The page is only a view of it.
- A picture that x-editor cannot find keeps its path in the page. A notice names it.
- A formula carries its LaTeX source as a text label. A screen reader reads the label.
- A picture with an `https://` address, for example `![logo](https://example.com/logo.png)`, shows in the editor, in the Web mode, and in the exported page.
- Privacy: when you open the post, the app fetches its remote pictures. The host of a picture learns your IP address and that you opened the post.
- A picture with an `http://` address does not show in the desktop app, because the app blocks plain http. A browser or the iPad can change the address to `https://` first.
- A script, an `onclick` attribute, an iframe, and a `javascript:` link in your text show as plain text. They never run.
- To send the post, move the `.html` file and its `<title> files` folder together.
- `Mod+Shift+E` goes through Editor, Source, Side by side, and Web.

## 36. Arrange the toolbar and use the floating toolbar

Use this to keep the buttons that you need, in the order that you like.

1. Press `Mod+,`, then click **Toolbar** in the list of sections. The list shows every button, with a grip (⠿) and a switch.
2. Drag the grip of **Bold** up, above **Undo**. A blue line shows where the button lands. The toolbar changes at once. On an iPad, hold the grip for half a second first.
3. Turn off the switch of **Strikethrough**. The button leaves the toolbar. Its shortcut still works.
4. Turn on **Show the floating toolbar**. A small bar floats above the page, with **Bold**, **Italic**, **Highlight**, **Text and background color**, **Text size**, **Link**, and **Text style**.
5. Drag the grip of the floating bar to a place that suits you. The place stays after a restart.
6. Click **Fold the floating toolbar**. The bar becomes a round dot. Click the dot to open the bar again.
7. Click **Reset** in **Settings**, **Toolbar**. The toolbar has the default order and every button again, and the floating bar goes away.

- The floating bar has its own list of buttons. Turn a switch in the list under **Floating toolbar** to add or remove a button.
- Click **Rotate the floating toolbar** to make the bar vertical.
- The order and the hidden buttons belong to this device. Another machine keeps its own toolbar.

## 37. Split the view into panes

Use this to read or write in two to four documents at once. Each pane has its own document and its own view mode.

1. Click the layout button next to the view switch at the right end of the toolbar. Pick **Two panes side by side (1x2)**. A second pane opens on the right, and it is empty.
2. Click **Pick a document** in the second pane. Type a part of a title in the list, and press Enter. The document opens in the second pane.
3. Click the ◫ **Side by side** part of the view switch, or ‹› **Web**. The mode changes in the active pane only. The other pane keeps its mode.
4. Click in the first pane. A thin accent line moves to it. Click **Bold** in the toolbar. The change goes to the first pane only.
5. Click a document in the document list. It opens in the active pane.
6. Drag the line between the two panes to the left or to the right. Each pane keeps at least 20 percent of the space.
7. Press `Mod+Shift+S` to go to the next layout: **Single**, **1x2**, **2x1**, **2x2**, and again **Single**.

- The layout button and the palette (`Mod+P`) have the four layouts: **View: Single pane**, **View: Two panes side by side (1x2)**, **View: Two panes top and bottom (2x1)**, and **View: Four panes (2x2)**. **View: Go to the next pane** moves the focus to the next pane.
- The layout, the sizes, the document and the mode of each pane stay after a restart. They belong to this machine and this iPad.
- In a window under 900 px wide, for example an iPad in portrait, **1x2** and **2x2** show two panes, one above the other. The saved layout stays, and it comes back in a wide window.
- Open the same document in two panes to see two places of one text. Both panes edit the same live text, and the text stays in sync.
- A smaller layout closes the panes that do not fit and forgets their documents. A larger layout adds empty panes.
- **Export Markdown**, **Export as PDF**, **Export HTML**, Find and replace, the outline, and the status row act on the active pane.
- Move or hide the layout button in **Settings**, **Toolbar**.

## 38. Give a file an icon, use the icon rail, and read the format guide

Use this to find a document at a glance. Every row in the document list starts with an icon.

1. Look at the rows. Each row shows a page icon. If the row has a color tag, the icon has that color.
2. Open the row menu of a document, and click **Choose icon**. A small picker opens with groups of emoji.
3. Click an emoji. The picker closes, and the row shows the emoji. The icon syncs to every machine and the iPad.
4. To use an emoji that is not in the picker, open **Choose icon** again, paste one emoji into the field **Any emoji**, and press Enter. Two emoji or text show the hint "Type or paste one emoji."
5. To go back to the page icon, open the row menu and click **Remove icon**.
6. Click the ☰ button at the top of the sidebar. The sidebar closes to a strip of 44 px with one icon for each document, in the order of the list. A small gap marks a new section.
7. Point at an icon to see the title. Click an icon to open the document in the active pane. A mark shows the open document. Click ☰ again to open the sidebar.
8. Open the row menu of a document, and click **Open in split view**. In **Single** the layout changes to **1x2**, and the document opens in the right pane. In a split layout the document opens in the next pane.
9. Look at the status row. A small grey text, for example `v1.2.2`, shows right of the word `Synced`. On the iPad it shows the version of the web app that runs. If it is old, close x-editor on the iPad and open it again.
10. Look at the list after the first sync. The document "x-editor format guide" is there, and the desktop app writes it as `x-editor format guide.md` at the top of the sync folder. Open it. Each line says `To <do X>:` and shows the markup. Switch to **Source** to see the tags. Switch to **Editor** to see the result.
11. To open the guide from the palette, press `Mod+Shift+P`, type `format guide`, and press Enter. If you deleted the guide, the command makes it again.

- The emoji is stored in the document list, not in the `.md` file. The sync folder does not change.
- An older build of the app ignores the icon.
- Other agents read `docs/x-editor-format-guide.md` to write a file that x-editor reads and writes without a change.
- The app makes the guide only when it is connected to the hub. A guide that you delete stays deleted. A new version of the app changes the text of the guide only if you did not edit it.

## Reference

### Title field

- Enter, or the Down arrow key at the end of the title, moves the cursor to the first line of the document.
- Some documents start with a block that is not a paragraph or a heading, for example a code block. Enter then adds an empty paragraph before that block.
- Escape puts back the saved title before you save.
- A typed title stays. The first heading no longer changes it.
- Delete all the text of the title and save, to let the title follow the first heading again.
- An empty title shows "Untitled" in grey.
- Each document has its own `?room=<id>` value in the address, so a reload and the Back button open the same document.
- A room name that starts with two underscores, for example `__index`, is for the list of documents, and it cannot open as a document.

### Document list

- The list sorts the documents by the time of the last change, newest first. Pinned documents come first.
- With a group or a template, the list shows sections: **Pinned**, each group, **Templates**, and **Ungrouped**. Each section sorts newest first.
- At start, the newest pinned document opens. With no pin, the newest document that is not a template opens. After you delete the open document, the next one is the newest pinned document, then the newest document of the same group, then the newest document that is not a template.
- A document with no typed title shows the text of its first heading.
- The ☰ button at the top hides and shows the list.
- Drag the right edge of the list to change its width, from 180 to 480 pixels. The editor column keeps at least 360 pixels.
- To change the width with the keyboard, press Tab to reach the edge, then press the Left or Right arrow key. The width changes by 16 pixels, or 64 pixels with Shift. Home and End give the smallest and the largest width.
- Double-click the edge to go back to 240 pixels.
- The app remembers the width and the hidden state.

### Find and replace, word count, and outline

- Press `Mod+F` to open find and replace. Press Escape to close it.
- The panel shows the match count, for example `3 of 12`. Enter goes to the next match, and Shift+Enter to the one before.
- Toggles make the search case-sensitive or whole-word.
- **Replace** replaces the current match. **Replace all** replaces every match.
- The search highlight never goes into the document, the sync, or an export.
- The status row shows the words, the characters, and the reading time at 200 words per minute. It does not count the text of code blocks. Select text to count the selection only.
- The outline under the document list shows the headings. Click a heading to go to it. The outline hides when the document has no heading.

### Focus mode

- Press `Mod+Shift+Enter`, or run **Enter focus mode**, to hide the list, the toolbar, and the status rows. The view mode stays, so **Source** and **Side by side** keep the source.
- Press Escape, press the same keys again, or click **Exit focus mode**, to leave it.
- An Escape that closes a menu, the palette, or a form closes only that item.
- The app remembers focus mode after a reload.

### Themes

The app has 15 themes:

- Default, Serif large, Mono compact, High contrast dark, and Warm reading.
- Technical wide, Compact dense, Generous legible, and High contrast.
- Solarized light, Solarized dark, Nord, Gruvbox dark, and Sepia paper.
- Master, a dark theme with a green accent.

The palette rows **Document theme: <name>** also set the theme. The toolbar has no theme list.
A theme that another machine chooses while the picker is open moves the
"(current)" mark. Your preview stays until you close the picker.

### Line numbers

- Click **#** in the toolbar, or run **Toggle line numbers**, to show or hide the numbers. They are off by default.
- The document gets one number for each block. A whole list, a table, or a code block counts as one block.
- Each number sits next to its block, about 8 pixels left of the text. The text does not move when the numbers turn on.
- The number of the block with the cursor shows in the text colour. The other numbers are dimmer.
- The block handle (the **+** and the drag dots) shows left of the numbers.

### Left margin

- Open Settings at **Theme**, and set **Left margin** to **Normal** or **Minimal**. The palette commands **Left margin: Normal** and **Left margin: Minimal** do the same.
- **Normal** keeps the wide strip left of the text.
- **Minimal** makes the strip only as wide as the line numbers, or a narrow strip with the numbers off. The block handle then shows over the numbers, with its two buttons one above the other, while the pointer is on a line.
- The left margin applies to this machine only. The title keeps the left edge of the text in both.
- The Markdown source gets one number for each line, and each code block gets one number for each code line.
- A copy and an export never hold the numbers.

### View modes and the Markdown source

- The switch at the right end of the toolbar, the palette commands **View: Editor**, **View: Source**, and **View: Side by side**, and `Mod+Shift+E` change the mode. Step 25 shows each mode.
- The source shows the stored form of the Markdown. A link to a document keeps its `x-editor://doc/<id>` address there.
- The source takes the theme of the document, and its line numbers follow **Toggle line numbers**.
- **Side by side** puts the source above the editor when the editor area is narrower than 680 pixels.

### Code blocks and paste

- Point at a code block to show its **Copy** button. The copy holds only the code, with no line numbers.
- With the keyboard, put the cursor in the code block, press Escape, then press Tab, then press Enter.
- Press `Mod+Shift+V`, or run **Paste as plain text**, to paste text with no format. Each line becomes one paragraph.

### Status row

- `Saving…` shows while you type. `Saved on this machine` shows when no edit came for 600 ms. The label covers the local copy only.
- The connection status shows the state of the hub connection: `Offline`, `Connecting`, `Connected`, `Synced`, or `Error`. A small grey text right of it shows the version of the app, for example `v1.2.2`.
- Click the status, or press Enter or Space on it, to open Settings at **Hub connection**. The section holds the explanation of the state, **Retry now**, the count of other machines, the hub address field, **Connect**, **Disconnect**, and **Show diagnostics**.
- After 10 seconds with no answer from the hub, the section shows how long it waited.

### Files table

- The table sorts the files by the upload time, newest first.
- The columns are Name, Type, Size, Date, Machine, and Actions.
- A row that another machine uploads now says `Uploading on <machine>`.
- A row of another machine with no progress for more than 15 minutes says `Stalled on <machine>`, in the warning colour. That machine closed the app or lost its network. Click **Remove**, or wait. The uploading machine writes its progress time into the row at most once a minute.
- A failed upload keeps its row with the reason. **Remove** takes the row away.
- If the app closes during an upload, the row says `The upload stopped because the app closed.` at the next start.
- **Clear cache** in **File storage** removes the copies of the images on this machine. The app downloads an image again when a document shows it.
- The app asks Google for the `drive.file` scope only. It sees only the files and the folder that x-editor made.
- The token of each machine stays in the user data folder of the app, with mode 600. On macOS, the Keychain encrypts it. On Ubuntu, the keyring encrypts it. With no keyring, only the file mode protects it, and **File storage** says so.

### Settings

- The gear, `Mod+,`, the palette command **Open settings**, and the desktop app menu item **Settings…** open the same dialog.
- Settings is modal. Tab and Shift+Tab stay inside it, also in Safari. Escape closes it, and the focus goes back to where it was.
- A plain open shows the section that showed last.
- The **Search settings** box filters every section while you type. Type several words in any order. The case and the accents do not count. A row shows when every word is in its label, its hint, an option of its list, or the name or the keys of a shortcut. A match on a section title shows the whole section.
- With text in the box, Escape and **Clear** empty it. With an empty box, Escape closes Settings. `Mod+F` puts the caret in the box. A close of Settings empties the box.
- When no row matches, Settings shows the line `No setting matches "your words".`
- **Keyboard shortcuts** shows the keys of the toolbar buttons and of the app commands, in the form of this machine, for example `Cmd+B` on macOS and `Ctrl+B` on Ubuntu.
- **Visual issues** lists the reports of the round button. Open reports come first, then resolved reports, with the newest first in each group. See step 31.
- **Folder**, in the desktop app only, shows the path of the sync folder, **Change...**, **Show in Finder**, an error when the folder is missing, and the files that the app leaves alone. See step 32.
- In a window narrower than 576 pixels, the list of sections goes above the section.

### Window

- The desktop app remembers the size and the position of its window.
- On Ubuntu with Wayland, it keeps the size only, because Wayland does not let an app place its window.
- If the saved position is off every screen, the window opens in the middle of the main screen.

### Keep the connection stable

- Give the hub machine a fixed address. Reserve a DHCP lease on your router, or use the `.local` name of the machine. On Ubuntu, a `.local` name needs the `avahi-daemon` package.
- Stop the hub machine from sleeping. On macOS, `sudo pmset -a sleep 0` turns off system sleep. No edit is lost while the hub sleeps, but the edits wait until it wakes.
- Allow TCP port 17017 through the firewall. On Ubuntu, run `sudo ufw allow 17017/tcp`. On macOS, allow the Node.js or x-editor prompt the first time.
- Turn off client isolation (AP isolation) on the router, if the machines cannot reach each other on the same WiFi network.
- Prefer a wired connection for the hub machine. WiFi roaming can drop an open connection.
