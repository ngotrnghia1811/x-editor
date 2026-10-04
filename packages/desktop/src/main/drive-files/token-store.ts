import { chmod, mkdir, readFile, rename, rm, writeFile } from "node:fs/promises"
import path from "node:path"
import type { DriveToken } from "./google-oauth"

// Unit 26B: the Google token of the desktop app, in one file in the
// Electron `userData` folder. Deliberately independent of `electron`: the
// caller gives the cipher (`TokenCipher`), so the tests use a fake one.
//
// Two kinds of protection:
// - "safe-storage": Electron `safeStorage` encrypts the token. On macOS
//   the key is in the Keychain. On Linux the key is in the keyring of the
//   desktop (GNOME Keyring or KWallet).
// - "file-permissions": the file holds the token as plain JSON. Only the
//   mode 600 of the file protects it. The app uses this when `safeStorage`
//   is not available, and on Linux when the only `safeStorage` back end is
//   "basic_text" (no keyring: a fixed key, which protects nothing).
// The file has mode 600 in both cases.

export const DRIVE_TOKEN_FILE_NAME = "google-drive-token.json"

export type TokenProtection = "safe-storage" | "file-permissions"

export interface TokenCipher {
  readonly protection: TokenProtection
  encrypt(text: string): Buffer
  decrypt(data: Buffer): string
}

export const PLAIN_TOKEN_CIPHER: TokenCipher = {
  protection: "file-permissions",
  encrypt: (text) => Buffer.from(text, "utf8"),
  decrypt: (data) => data.toString("utf8"),
}

interface TokenFile {
  version: 1
  protection: TokenProtection
  // base64 of the encrypted JSON for "safe-storage", the JSON itself for
  // "file-permissions".
  data: string
}

export function driveTokenFilePath(userDataDir: string): string {
  return path.join(userDataDir, DRIVE_TOKEN_FILE_NAME)
}

function isDriveToken(value: unknown): value is DriveToken {
  if (typeof value !== "object" || value === null) return false
  const token = value as Partial<DriveToken>
  return typeof token.refreshToken === "string" && token.refreshToken.length > 0 && typeof token.scope === "string"
}

// Writes the file with mode 600, through a temporary file and a rename,
// so a crash in the middle never leaves half a token.
export async function saveDriveToken(userDataDir: string, token: DriveToken, cipher: TokenCipher): Promise<void> {
  await mkdir(userDataDir, { recursive: true })
  const json = JSON.stringify(token)
  const file: TokenFile = {
    version: 1,
    protection: cipher.protection,
    data: cipher.protection === "safe-storage" ? cipher.encrypt(json).toString("base64") : json,
  }
  const target = driveTokenFilePath(userDataDir)
  const temporary = `${target}.tmp`
  await writeFile(temporary, `${JSON.stringify(file)}\n`, { mode: 0o600 })
  // WHY `chmod` after the write: the `mode` of `writeFile` goes through the
  // `umask` of the process.
  await chmod(temporary, 0o600)
  await rename(temporary, target)
}

export type LoadTokenResult =
  | { kind: "none" }
  | { kind: "token"; token: DriveToken; protection: TokenProtection }
  | { kind: "unreadable"; reason: string }

// Reads the token. "unreadable" covers a damaged file, and a file that the
// cipher cannot decrypt, for example after the user denied the Keychain
// access. The caller then asks the user to log in again.
export async function loadDriveToken(userDataDir: string, cipher: TokenCipher): Promise<LoadTokenResult> {
  let text: string
  try {
    text = await readFile(driveTokenFilePath(userDataDir), "utf8")
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return { kind: "none" }
    return { kind: "unreadable", reason: `the token file could not be read (${(error as NodeJS.ErrnoException).code ?? "unknown error"})` }
  }
  let file: Partial<TokenFile>
  try {
    file = JSON.parse(text) as Partial<TokenFile>
  } catch {
    return { kind: "unreadable", reason: "the token file is not valid JSON" }
  }
  if (file.version !== 1 || typeof file.data !== "string") return { kind: "unreadable", reason: "the token file has an unknown format" }
  let json: string
  if (file.protection === "safe-storage") {
    if (cipher.protection !== "safe-storage") return { kind: "unreadable", reason: "the token is encrypted, and the encryption of this system is not available now" }
    try {
      json = cipher.decrypt(Buffer.from(file.data, "base64"))
    } catch {
      return { kind: "unreadable", reason: "the token could not be decrypted" }
    }
  } else if (file.protection === "file-permissions") {
    json = file.data
  } else {
    return { kind: "unreadable", reason: "the token file has an unknown protection" }
  }
  let token: unknown
  try {
    token = JSON.parse(json)
  } catch {
    return { kind: "unreadable", reason: "the token is not valid JSON" }
  }
  if (!isDriveToken(token)) return { kind: "unreadable", reason: "the token has no refresh token" }
  return { kind: "token", token, protection: file.protection }
}

export async function deleteDriveToken(userDataDir: string): Promise<void> {
  await rm(driveTokenFilePath(userDataDir), { force: true })
  await rm(`${driveTokenFilePath(userDataDir)}.tmp`, { force: true })
}
