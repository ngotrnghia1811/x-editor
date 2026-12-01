# x-editor

x-editor is a Markdown editor for one person with a few machines.

It takes the parts of Notion and Google Docs that one person uses every day. It leaves the rest out. Every machine keeps a full copy of every document, so you can write with no network. When your machines share a local network, a small hub on one of them syncs each edit in real time. x-editor runs as a desktop app on macOS and Ubuntu, and as a web app on the iPad. The desktop app also writes each document as a plain `.md` file, so other apps can read your notes.

![The editor with a document, the document list, and the toolbar](docs/images/first-document.png)

## What it does

- Notion
  - Blocks in 2 to 4 columns side by side, made with a drag or the `/` menu
  - Toggle blocks, also with a heading as the title
  - Colored text and colored block backgrounds, in 9 colors
  - A handle on each block to drag it to a new place
  - Links to other documents with `[[`, and a "Linked from" list
  - An emoji or a page icon for each document
  - Templates for new documents
  - Math with LaTeX, in a line or as a block
  - A Trash that keeps a deleted document for 30 days
- Google Docs
  - A formatting toolbar
  - Text sizes from 8 to 72 pt
  - Page width, margins and line spacing
  - Find and replace, a word count and a document outline
  - Spell check with suggestions and your own dictionary
  - Version history with a preview of the changes and a restore
  - Live cursors of your other machines
  - Paste as plain text
  - Export as PDF
- Additional Features
  - Four view types: Editor, Source, Side by side and Web
  - Split view with 1 to 4 panes, each with its own document
  - A full offline copy of every document on every machine
  - Sync through a hub on your own network, with no cloud service
  - An iPad web app that the hub serves on your Wi-Fi
  - A sync folder of `.md` files that follows your changes in Finder
  - Open a Markdown file from Finder and edit the original file
  - Groups and color tags in the document list
  - A daily note, and `#tags` in the text
  - One list on Cmd+P or Ctrl+P for commands, titles and text
  - Folds for headings and list items
  - 15 themes, indent guides and a focus mode
  - A toolbar that you can arrange, and a floating toolbar
  - A Files table that uploads to your Google Drive, up to 100 MB a file
  - A Web view and Export HTML, for a blog post
  - Images that you drop in, then resize, caption or crop
  - A button that reports a screen problem with a picture and a red pen

Columns, toggles and colors stay plain Markdown. x-editor keeps them as small HTML tags or hidden comments, so other Markdown apps still show your text. The sync folder, the Finder features, image drop and crop, file uploads, and spell check need the desktop app.

![Source and Editor side by side, with the Linked from list](docs/images/view-modes.png)

![Toggle blocks with colored backgrounds](docs/images/block-colors.png)

## Try it

You need Node.js 20.19.0 or newer and pnpm 10 or newer. No release file is published, so you build the app on the machine where you use it.

To try the editor in a browser, clone this repository and run these commands in its folder:

```sh
pnpm install
pnpm dev
```

Open the address that the command prints, for example `http://localhost:5173/`.

To build the Mac app, run these commands:

```sh
pnpm install
pnpm build
pnpm --filter @x-editor/desktop build
pnpm --filter @x-editor/desktop run package
```

Open the DMG file in `packages/desktop/release`, and drag `x-editor.app` into `/Applications`. The package is for Apple silicon. It is not signed and not notarized.

To build the Ubuntu app, run these commands:

```sh
sudo apt install libfuse2t64
pnpm install
pnpm build-appimage
```

The first line installs FUSE 2, which the AppImage needs. Copy the `.AppImage` file from `packages/desktop/release` to a folder of your choice. Make it executable with `chmod +x`, then start it. The AppImage is for x64 and is not signed.

To sync two machines, pick one as the hub. In its desktop app, open Settings at Hub connection and turn on Act as hub. You can also run `pnpm hub` in the repository. On each other machine, paste `ws://<hub-host>:17017` into the hub address field. Then click Connect.

## Learn more

- [docs/manual.md](docs/manual.md): the full manual, with every feature and the known limits.
- [docs/tutorial.md](docs/tutorial.md): a step-by-step tutorial with screenshots, the iPad setup included.
- [docs/development.md](docs/development.md): the workspace, the commands and the checks.
- [docs/x-editor-format-guide.md](docs/x-editor-format-guide.md): how to write each format by hand, for people and agents.
- [docs/adr/0001-x-editor-architecture.md](docs/adr/0001-x-editor-architecture.md): the architecture decisions.
- [CHANGELOG.md](CHANGELOG.md): the changes in each version.

## License

MIT. See LICENSE.

Part of the x-app family: https://github.com/ngotrnghia1811/x-app
