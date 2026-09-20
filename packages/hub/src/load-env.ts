import path from "node:path"

// Three levels up from `packages/hub/src` is the repository root, the same
// path `data-dir.ts` resolves for its own default. `.env` lives there,
// next to the tracked `.env.example` template.
const REPO_ROOT = path.resolve(import.meta.dirname, "..", "..", "..")
const DEFAULT_ENV_PATH = path.join(REPO_ROOT, ".env")

function isMissingFileError(error: unknown): error is NodeJS.ErrnoException {
  return typeof error === "object" && error !== null && (error as NodeJS.ErrnoException).code === "ENOENT"
}

// A real, already-exported environment variable must always win over a
// `.env` value, because a user who types `X_EDITOR_DRIVE=0 pnpm hub`
// expects that override to take effect. `process.loadEnvFile()` already
// keeps this precedence on its own, confirmed against Node v26.7.0: a key
// already present in `process.env` survives a `.env` file that redefines
// it. A missing `.env` file is normal, not an error, because most
// contributors run the hub with no Drive credentials at all, so only
// `ENOENT` is swallowed here. Any other failure, for example a
// permissions error on the file, still reaches the caller.
export function loadEnvFile(envPath: string = DEFAULT_ENV_PATH): void {
  try {
    process.loadEnvFile(envPath)
  } catch (error) {
    if (isMissingFileError(error)) return
    throw error
  }
}
