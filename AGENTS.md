# x-editor

## Never

- Do not write outside `/Users/you/git_repo/x-editor`.
- Do not write into `.opencode/` or `.opencode-workspace/`. They are V1 folders and read only.
- Do not open a V1 database or `auth.json`.
- Do not read or print `.env`, `.env.*`, tokens or other credentials.
- Do not change these files that the user changed: the "workspaces" field of `package.json`, `opencode-local.sh`, `.opencode/reminders/`, `.opencode-v2/`.
- Do not stage files that are not part of your unit.
- Do not commit, push or release unless the user says so.
- Do not ask the user for a manual test. Write a script, or run `pnpm verify-fleet`.

## Checks

- Run quick checks for each unit: `pnpm typecheck`, `pnpm test`, and the `scripts/verify-*-browser.mjs` script of the part that you changed.
- Run one full check at the end of a round only.
- Check each build in a real Playwright browser.

## Writing

- Write docs, commit messages and reports in STE plain English.
- Write sentences of at most 20 words. Use the imperative for steps.
- Do not use semicolons, em-dashes or emphasis words such as IMPORTANT.
- Use bullets 3 to 4 levels deep for detail.
- Search 2026 sources first in a survey.

## Guidelines

- `docs/development.md`: workspace, commands, environment variables, hub, Drive tier, Files table, desktop app, checks, three-machine test, fleet install, machine setup. Code: `packages/hub`, `packages/desktop`, `scripts`.
- `docs/adr/0001-x-editor-architecture.md`: architecture decisions 1 to 18, sync, Yjs, Drive, editor, Markdown fidelity contract, risks. Code: `packages/sync`, `packages/editor`.
- `docs/tutorial.md`: user steps for each feature. Code: `packages/editor`.
- `README.md`: the 5-minute intro: what x-editor does and how to try it. Links to the manual. Code: `packages/editor`, `packages/desktop`.
- `docs/manual.md`: the full manual: features, install, sync, iPad, shortcuts, known limits. Code: `packages/editor`, `packages/desktop`.
- `docs/x-editor-format-guide.md`: the Markdown forms that x-editor reads and writes. Read it before you write an x-editor file. Code: `packages/editor/src/markdown`, `packages/editor/src/guide`.
- `docs/visual-issues.md`: the visual issue tool, its storage, hub routes, tests, and the review commands. Code: `packages/editor/src/visual-issues`, `packages/hub/src/visual-issues.ts`, `packages/desktop/src/main/hub-visual-issues.ts`.
