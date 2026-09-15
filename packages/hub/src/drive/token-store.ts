import { existsSync } from "node:fs"
import { chmod, mkdir, readFile, writeFile } from "node:fs/promises"
import path from "node:path"
import type { Credentials } from "google-auth-library"

const TOKEN_FILE_NAME = "google-token.json"

export function tokenFilePath(dataDir: string): string {
  return path.join(dataDir, TOKEN_FILE_NAME)
}

export async function saveToken(dataDir: string, token: Credentials): Promise<void> {
  await mkdir(dataDir, { recursive: true })
  const filePath = tokenFilePath(dataDir)
  // WHY 0600: this file carries a Google refresh token, a long-lived
  // credential (Part 4.2 of the brief). The explicit `chmod` follows the
  // `writeFile` call because `writeFile`'s own `mode` option is still
  // subject to the process `umask`, which can leave the file group- or
  // world-readable on some systems.
  await writeFile(filePath, JSON.stringify(token), { mode: 0o600 })
  await chmod(filePath, 0o600)
}

export async function loadToken(dataDir: string): Promise<Credentials | null> {
  const filePath = tokenFilePath(dataDir)
  if (!existsSync(filePath)) return null
  const raw = await readFile(filePath, "utf8")
  return JSON.parse(raw) as Credentials
}
