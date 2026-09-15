# x-editor

`x-editor` is a Markdown editor for one person across 3 personal machines.
This round adds the real-time sync layer: a LAN WebSocket hub, an offline
IndexedDB cache, and live cursors, on top of the Milkdown Crepe editor from
the previous round. See `docs/adr/0001-x-editor-architecture.md` for the
full architecture decision record.

## Run it

This project needs pnpm and Node.js 20 or later.

```sh
pnpm install
pnpm dev
```

`pnpm dev` starts a Vite dev server and prints the local URL. The editor
loads, edits, and saves with no hub running, through its IndexedDB cache.

## Run the hub

Start the LAN sync hub in a separate terminal:

```sh
pnpm hub
```

The hub prints every `ws://` address on the LAN. Paste one of them into the
editor's connection panel, at the right end of the toolbar, and press
Connect. The manual address always wins over any discovered address.

Add `?room=<name>` to the editor URL to work in a named room. The default
room is `default`.

Other scripts:

- `pnpm build` builds the editor package for production.
- `pnpm typecheck` runs `tsc --noEmit` across the workspace.
- `pnpm test` runs the Vitest suite across all three packages.

Open the printed URL with `?diagnostics=1` added to the query string to see
the diagnostics panel. That panel is the trigger test named in the ADR for
the deferred desktop-shell decision (Decision 7).

## Packages

- `packages/editor` (`@x-editor/editor`): the browser application.
- `packages/sync` (`@x-editor/sync`): the browser-safe Yjs client, the
  hub-address field, and the connection state machine.
- `packages/hub` (`@x-editor/hub`): the Node-only WebSocket relay and LAN
  announcer. Never imported by the browser bundle.

## What this round does not include

- No Electron, no Tauri, and no desktop packaging.
- No Google Drive code, no OAuth, and no chunk format.
- No automatic LAN discovery in the browser. A browser cannot listen for a
  UDP broadcast, so the manual hub address is the primary path. The hub's
  UDP announcer waits for a later desktop-shell round to consume it.
- No user accounts.

## Markdown fidelity

The toolbar produces only the inline marks and block types the fidelity
contract in the ADR allows. Font, size, and line height are not inline
marks. They are a per-document theme, chosen from the theme dropdown, stored
in YAML frontmatter, for example `theme: serif-large`.

## License

MIT. See LICENSE.

Part of the x-app family: https://github.com/ngotrnghia1811/x-app
