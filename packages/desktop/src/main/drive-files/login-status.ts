import { chmod, mkdir, readFile, rename, stat, writeFile } from "node:fs/promises"
import path from "node:path"
import type { DriveLoginState } from "./drive-files-types"
import type { OAuthClientSource } from "./oauth-client-config"
import { driveTokenFilePath, type TokenProtection } from "./token-store"

// Unit 26B-fix, F2: the login status file of File storage. The app writes
// it into the Electron `userData` folder at each change of the login state
// and after one token check at each start. `scripts/check-drive-login.mjs`
// reads it on each machine, so aki-main learns the login state of an
// installed app with no window, no token, and no change to the profile.
//
// The file holds no secret: no token, no client id, no client secret. It
// names the account, the protection of the token file (the Keychain or the
// keyring of the system, or the file mode 600 only), and the result of the
// token check at the start. Deliberately independent of `electron`.

export const DRIVE_LOGIN_STATUS_FILE_NAME = "drive-login-status.json"

// The result of the token check at the start of the app:
// - "running": the check started and did not end yet. A check that runs for
//   minutes waits for something, for example a Keychain prompt.
// - "ok": the app read the token, and one authorized Drive call worked.
// - "no-token": no saved login.
// - "unreadable": the token file is damaged, or the cipher could not
//   decrypt it, for example after the user denied the Keychain access.
// - "login-expired": Google refused the refresh token (invalid_grant).
// - "network": no answer from Google. The login state stays as it is.
// - "drive-error": another error of Google.
// - "not-configured": File storage has no OAuth client on this machine.
export type StartupCheckResult = "running" | "ok" | "no-token" | "unreadable" | "login-expired" | "network" | "drive-error" | "not-configured"

export interface AppFacts {
  version: string
  // The name of the user data folder that Electron uses (`app.getName()`).
  name: string
  packaged: boolean
  platform: string
  // The change time of the app: the AppImage, the `app.asar` of a packaged
  // app, or the executable. A new install gives a new time, so the check
  // script can tell that the token check ran with another app than the
  // login.
  executableModifiedAt: string | null
}

export interface LoginStatusFile {
  version: 1
  writtenAt: string
  app: AppFacts
  client: { available: boolean; source: OAuthClientSource | null; unavailableReason: string | null }
  login: {
    state: DriveLoginState
    email: string | null
    protection: TokenProtection | null
    // "keychain" on macOS, the `safeStorage` back end on Linux (for
    // example "gnome_libsecret" or "basic_text"), or null with no
    // `safeStorage`.
    storageBackend: string | null
    tokenFileMode: string | null
    loggedInAt: string | null
    // `app.executableModifiedAt` at the time of the login.
    loggedInWithApp: string | null
  }
  startupCheck: { startedAt: string; endedAt: string | null; result: StartupCheckResult; detail: string | null }
}

// The facts that do not change while the app runs.
export interface LoginStatusContext {
  app: AppFacts
  clientSource: OAuthClientSource | null
  storageBackend: string | null
}

export function loginStatusFilePath(userDataDir: string): string {
  return path.join(userDataDir, DRIVE_LOGIN_STATUS_FILE_NAME)
}

// The mode of the token file as three octal digits, from its metadata
// only. The content of the token file is never read here.
export async function tokenFileMode(userDataDir: string): Promise<string | null> {
  try {
    return ((await stat(driveTokenFilePath(userDataDir))).mode & 0o777).toString(8)
  } catch {
    return null
  }
}

export async function readLoginStatus(userDataDir: string): Promise<LoginStatusFile | null> {
  try {
    const value = JSON.parse(await readFile(loginStatusFilePath(userDataDir), "utf8")) as Partial<LoginStatusFile>
    return value.version === 1 && typeof value.login === "object" && value.login !== null ? (value as LoginStatusFile) : null
  } catch {
    return null
  }
}

// Writes the file through a temporary file and a rename, with mode 600.
export async function writeLoginStatus(userDataDir: string, status: LoginStatusFile): Promise<void> {
  await mkdir(userDataDir, { recursive: true })
  const target = loginStatusFilePath(userDataDir)
  const temporary = `${target}.tmp`
  await writeFile(temporary, `${JSON.stringify(status, null, 2)}\n`, { mode: 0o600 })
  await chmod(temporary, 0o600)
  await rename(temporary, target)
}
