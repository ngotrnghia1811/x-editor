import { readFile } from "node:fs/promises"
import path from "node:path"
import { parseEnv } from "node:util"
import type { OAuthClient } from "./google-oauth"

// Unit 26B: where the desktop app finds the Google OAuth client (the
// client id and the client secret). Deliberately independent of `electron`.
//
// The order:
// 1. The variables X_EDITOR_GOOGLE_CLIENT_ID and X_EDITOR_GOOGLE_CLIENT_SECRET
//    of the process. A test run sets fake values here.
// 2. The file `google-oauth-client.json` in the Electron `userData` folder.
//    `pnpm install-fleet` writes it on each machine with mode 600
//    (`scripts/lib/install-core.mjs`, `buildOAuthClientInstallScript`).
// 3. Only for a run from the repository (`pnpm --filter @x-editor/desktop
//    start`): the `.env` file at the root of the repository. The app reads
//    the two values only. It never changes `process.env`.
//
// WHY no secret in the build: an installed desktop app cannot keep a
// client secret secret, and Google says so for installed apps. The rule of
// this project is still that the secret never enters git, a build output,
// a log file, or a test fixture. So the secret stays in the `.env` file of
// this Mac and in the mode-600 file of each machine.

export const OAUTH_CLIENT_FILE_NAME = "google-oauth-client.json"
export const CLIENT_ID_VARIABLE = "X_EDITOR_GOOGLE_CLIENT_ID"
export const CLIENT_SECRET_VARIABLE = "X_EDITOR_GOOGLE_CLIENT_SECRET"

export type OAuthClientSource = "environment" | "user-data-file" | "repository-env"

export type OAuthClientResult = { ok: true; client: OAuthClient; source: OAuthClientSource } | { ok: false; reason: string }

function clientFrom(id: unknown, secret: unknown): OAuthClient | null {
  if (typeof id !== "string" || typeof secret !== "string") return null
  const clientId = id.trim()
  const clientSecret = secret.trim()
  if (clientId.length === 0 || clientSecret.length === 0) return null
  return { clientId, clientSecret }
}

// Reads the file of `install-fleet` (`{ "client_id", "client_secret" }`),
// or the file that the Google Cloud console gives for a desktop client
// (`{ "installed": { "client_id", "client_secret" } }`).
export function parseOAuthClientJson(text: string): OAuthClient | null {
  let value: unknown
  try {
    value = JSON.parse(text)
  } catch {
    return null
  }
  if (typeof value !== "object" || value === null) return null
  const record = value as Record<string, unknown>
  const inner = typeof record["installed"] === "object" && record["installed"] !== null ? (record["installed"] as Record<string, unknown>) : record
  return clientFrom(inner["client_id"], inner["client_secret"])
}

// Reads the two values from the text of a `.env` file, and nothing else.
export function parseOAuthClientEnv(text: string): OAuthClient | null {
  let values: Record<string, string>
  try {
    values = parseEnv(text) as Record<string, string>
  } catch {
    return null
  }
  return clientFrom(values[CLIENT_ID_VARIABLE], values[CLIENT_SECRET_VARIABLE])
}

export interface ResolveOAuthClientOptions {
  env: Record<string, string | undefined>
  userDataDir: string
  // The `.env` file of the repository, or null for an installed app.
  repositoryEnvPath: string | null
  readText?: (filePath: string) => Promise<string>
}

async function readIfPresent(readText: (filePath: string) => Promise<string>, filePath: string): Promise<string | null> {
  try {
    return await readText(filePath)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null
    throw error
  }
}

export async function resolveOAuthClient(options: ResolveOAuthClientOptions): Promise<OAuthClientResult> {
  const readText = options.readText ?? ((filePath: string) => readFile(filePath, "utf8"))
  const fromEnv = clientFrom(options.env[CLIENT_ID_VARIABLE], options.env[CLIENT_SECRET_VARIABLE])
  if (fromEnv) return { ok: true, client: fromEnv, source: "environment" }

  const filePath = path.join(options.userDataDir, OAUTH_CLIENT_FILE_NAME)
  let fileText: string | null
  try {
    fileText = await readIfPresent(readText, filePath)
  } catch (error) {
    return { ok: false, reason: `${filePath} could not be read (${(error as NodeJS.ErrnoException).code ?? "unknown error"}).` }
  }
  if (fileText !== null) {
    const client = parseOAuthClientJson(fileText)
    return client ? { ok: true, client, source: "user-data-file" } : { ok: false, reason: `${filePath} has no client_id and client_secret.` }
  }

  if (options.repositoryEnvPath !== null) {
    let envText: string | null = null
    try {
      envText = await readIfPresent(readText, options.repositoryEnvPath)
    } catch (error) {
      return { ok: false, reason: `${options.repositoryEnvPath} could not be read (${(error as NodeJS.ErrnoException).code ?? "unknown error"}).` }
    }
    const client = envText === null ? null : parseOAuthClientEnv(envText)
    if (client) return { ok: true, client, source: "repository-env" }
  }
  return { ok: false, reason: `No Google OAuth client: ${filePath} does not exist.` }
}
