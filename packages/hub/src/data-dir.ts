import path from "node:path"

// Three levels up from `packages/hub/src` is the repository root, so the
// default data directory lands at `<repo-root>/.x-editor-data` regardless
// of the working directory a command was launched from. `index.ts` and
// `drive/drive-login-cli.ts` both need this exact default, so it lives
// here once instead of being computed twice.
const DEFAULT_DATA_DIR = path.resolve(import.meta.dirname, "..", "..", "..", ".x-editor-data")

export function resolveDataDir(): string {
  return process.env["X_EDITOR_HUB_DATA_DIR"] ?? DEFAULT_DATA_DIR
}
