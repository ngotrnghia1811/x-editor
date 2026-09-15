# x-editor

`x-editor` is a Markdown editor for one person across 3 personal machines.
This round builds the first working prototype: a plain web page with a
Milkdown Crepe editor, a restricted formatting toolbar, and a code block with
a copy button. See `docs/adr/0001-x-editor-architecture.md` for the full
architecture decision record.

## Run it

This project needs pnpm and Node.js 20 or later.

```sh
pnpm install
pnpm dev
```

`pnpm dev` starts a Vite dev server and prints the local URL.

Other scripts:

- `pnpm build` builds the editor package for production.
- `pnpm typecheck` runs `tsc --noEmit` across the workspace.
- `pnpm test` runs the Vitest suite, including the Markdown round-trip
  idempotency test.

Open the printed URL with `?diagnostics=1` added to the query string to see
the diagnostics panel. That panel is the trigger test named in the ADR for
the deferred desktop-shell decision (Decision 7).

## What this round does not include

- No Electron, no Tauri, and no desktop packaging.
- No Yjs, no WebSocket, and no sync of any kind.
- No Google Drive code, no OAuth, and no chunk format.
- No user accounts and no server. The page holds its content in memory only.

## Markdown fidelity

The toolbar produces only the inline marks and block types the fidelity
contract in the ADR allows. Font, size, and line height are not inline
marks. They are a per-document theme, chosen from the theme dropdown, stored
in YAML frontmatter, for example `theme: serif-large`.

## License

MIT. See LICENSE.

Part of the x-app family: https://github.com/ngotrnghia1811/x-app
