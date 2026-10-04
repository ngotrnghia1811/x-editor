import { spawnSync } from "node:child_process"
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import os from "node:os"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
// Relative path, not a package name: `scripts/lib/drive-login-core.mjs` is
// not part of any workspace package, the same reason as `install-core.test.ts`.
import {
  buildLoginStatusScript,
  evaluateLoginStatus,
  formatLoginTable,
  parseLoginArgs,
  redactLoginText,
  STALLED_CHECK_MS,
} from "../../../scripts/lib/drive-login-core.mjs"

// Unit 26B-fix, F2: the login check of File storage on each machine. It
// reads the login status file of the app and the metadata of the token
// file, never a token.

const REPO_ROOT = path.resolve(__dirname, "..", "..", "..")
const NOW = Date.parse("2026-10-05T12:00:00.000Z")

function statusJson(overrides: { login?: Record<string, unknown>; startupCheck?: Record<string, unknown>; app?: Record<string, unknown> } = {}): string {
  return JSON.stringify({
    version: 1,
    writtenAt: "2026-10-05T11:59:00.000Z",
    app: { version: "1.0.0", name: "@x-editor/desktop", packaged: true, platform: "darwin", executableModifiedAt: "2026-10-05T10:00:00.000Z", ...overrides.app },
    client: { available: true, source: "user-data-file", unavailableReason: null },
    login: {
      state: "logged-in",
      email: "user@example.com",
      protection: "safe-storage",
      storageBackend: "keychain",
      tokenFileMode: "600",
      loggedInAt: "2026-10-04T09:00:00.000Z",
      loggedInWithApp: "2026-10-04T08:00:00.000Z",
      ...overrides.login,
    },
    startupCheck: { startedAt: "2026-10-05T11:58:00.000Z", endedAt: "2026-10-05T11:58:01.000Z", result: "ok", detail: null, ...overrides.startupCheck },
  })
}

function values(extra: Record<string, string>): Record<string, string> {
  return { LOGIN_CHECK: "1", USER_DATA_EXISTS: "yes", USER_DATA_DIR: "/u", STATUS_FILE: "yes", TOKEN_FILE: "yes", TOKEN_MODE: "600", CLIENT_FILE: "yes", CLIENT_MODE: "600", ...extra }
}

describe("parseLoginArgs", () => {
  it("reads the three machines by default, one machine, and --dir for one machine only", () => {
    expect(parseLoginArgs([], ["local", "my-mini", "my-linux"])).toEqual({ ok: true, args: { hosts: ["local", "my-mini", "my-linux"], dir: null, json: false, help: false } })
    expect(parseLoginArgs(["--local", "--dir", "/tmp/x"], ["local", "a"])).toEqual({ ok: true, args: { hosts: ["local"], dir: "/tmp/x", json: false, help: false } })
    expect(parseLoginArgs(["--dir", "/tmp/x"], ["local", "a"])).toEqual({ ok: false, error: "--dir needs exactly one machine" })
    expect(parseLoginArgs(["--host"], ["local"])).toEqual({ ok: false, error: "--host needs a value" })
    expect(parseLoginArgs(["--bad"], ["local"]).ok).toBe(false)
  })
})

describe("buildLoginStatusScript", () => {
  it("reads the status file and only the metadata of the token file and of the client file", () => {
    const script = buildLoginStatusScript()
    expect(script).toContain("'/Library/Application Support/@x-editor/desktop'")
    expect(script).toContain("${XDG_CONFIG_HOME:-$HOME/.config}")
    expect(script).toContain('head -c 20000 "$STATUS"')
    // The token file and the client file appear only in `stat` calls.
    for (const line of script.split("\n").filter((text) => text.includes("$TOKEN") || text.includes("$CLIENT"))) {
      expect(line).not.toMatch(/\b(cat|head|tail|tr|grep|sed|awk|cp|mv|rm)\b[^|]*"\$(TOKEN|CLIENT)"/)
    }
    expect(buildLoginStatusScript({ dir: "/tmp/it's here" })).toContain("DIR='/tmp/it'\\''s here'")
  })
})

describe("evaluateLoginStatus", () => {
  it("names the login, the account, the Keychain protection, and a token that works after an app update", () => {
    const row = evaluateLoginStatus({ host: "my-mini", values: values({ STATUS_JSON: statusJson() }), nowMs: NOW })
    expect(row).toMatchObject({ read: true, loggedIn: "yes", account: "user@example.com", protection: "macOS Keychain (safeStorage)", afterUpdate: "yes: a login with an earlier app works with this app", client: "found (user-data-file)" })
    expect(row.startupCheck).toBe("ok at 2026-10-05 11:58 UTC")
  })

  it("says not proven yet when the login and the check ran with the same app, and names a plain file and a keyring", () => {
    const same = evaluateLoginStatus({ host: "a", values: values({ STATUS_JSON: statusJson({ login: { loggedInWithApp: "2026-10-05T10:00:00.000Z" } }) }), nowMs: NOW })
    expect(same.afterUpdate).toBe("not proven yet: the login and the check ran with the same app")
    const plain = evaluateLoginStatus({ host: "a", values: values({ STATUS_JSON: statusJson({ login: { protection: "file-permissions", storageBackend: "basic_text" } }) }), nowMs: NOW })
    expect(plain.protection).toBe("plain file, mode 600 (safeStorage back end basic_text not used)")
    const keyring = evaluateLoginStatus({ host: "a", values: values({ STATUS_JSON: statusJson({ login: { storageBackend: "gnome_libsecret" } }) }), nowMs: NOW })
    expect(keyring.protection).toBe("keyring gnome_libsecret (safeStorage)")
  })

  it("names a token that the app could not decrypt after an update, and a check that waits", () => {
    const failed = evaluateLoginStatus({
      host: "a",
      values: values({ STATUS_JSON: statusJson({ login: { state: "login-expired", protection: null }, startupCheck: { result: "unreadable", detail: "The app could not read the saved Google login. Log in again." } }) }),
      nowMs: NOW,
    })
    expect(failed.loggedIn).toBe("expired")
    expect(failed.afterUpdate).toBe("no: unreadable, The app could not read the saved Google login. Log in again.")
    const waiting = evaluateLoginStatus({
      host: "a",
      values: values({ STATUS_JSON: statusJson({ startupCheck: { startedAt: new Date(NOW - STALLED_CHECK_MS - 1000).toISOString(), endedAt: null, result: "running" } }) }),
      nowMs: NOW,
    })
    expect(waiting.startupCheck).toMatch(/^running since .*: it waits, for example for a Keychain prompt$/)
  })

  it("says not logged in for an app with no status file and no token file, and notes a machine with no answer", () => {
    const old = evaluateLoginStatus({ host: "my-linux", values: values({ STATUS_FILE: "no", TOKEN_FILE: "no" }), nowMs: NOW })
    expect(old).toMatchObject({ loggedIn: "no", protection: "none", client: "client file present, mode 600" })
    expect(old.notes[0]).toMatch(/^no login status file/)
    const silent = evaluateLoginStatus({ host: "x", values: {}, nowMs: NOW })
    expect(silent).toMatchObject({ read: false, loggedIn: "unknown" })
    expect(formatLoginTable([old, silent])).toMatch(/^\| Machine +\| Logged in/)
  })

  it("redacts every value that looks like a Google secret", () => {
    const text = redactLoginText("ya29.abcDEF GOCSPX-secretValue 1//0gAbCdEfGhIjKlMnOpQrStUv 123456-abcdef.apps.googleusercontent.com Bearer abc.def")
    expect(text).toBe("ya29.[redacted] GOCSPX-[redacted] [redacted refresh token] [redacted client id] Bearer [redacted]")
  })
})

describe("scripts/check-drive-login.mjs on a test folder", () => {
  let dir: string
  beforeEach(() => {
    dir = mkdtempSync(path.join(os.tmpdir(), "x-editor-drive-login-"))
  })
  afterEach(() => rmSync(dir, { recursive: true, force: true }))

  it("prints one row with the login state, and never the content of the token file or of the client file", () => {
    writeFileSync(path.join(dir, "drive-login-status.json"), `${statusJson()}\n`, { mode: 0o600 })
    const tokenText = JSON.stringify({ version: 1, protection: "file-permissions", data: JSON.stringify({ refreshToken: "fake-refresh-SHOULD-NOT-PRINT", accessToken: "ya29.fake-access" }) })
    writeFileSync(path.join(dir, "google-drive-token.json"), tokenText)
    chmodSync(path.join(dir, "google-drive-token.json"), 0o600)
    writeFileSync(path.join(dir, "google-oauth-client.json"), JSON.stringify({ client_id: "fake-client-id-SHOULD-NOT-PRINT", client_secret: "fake-secret-SHOULD-NOT-PRINT" }), { mode: 0o600 })
    const result = spawnSync(process.execPath, ["scripts/check-drive-login.mjs", "--local", "--dir", dir, "--json"], { cwd: REPO_ROOT, encoding: "utf8", env: { ...process.env, X_EDITOR_DRIVE: "0" }, timeout: 30_000 })
    const output = `${result.stdout}\n${result.stderr}`
    expect(result.status, output).toBe(0)
    expect(output).toMatch(/\| local +\| yes +\| user@example\.com +\| macOS Keychain \(safeStorage\)/)
    expect(output).toMatch(/^RESULT: 1 machines read, 0 not read, 1 logged in$/m)
    for (const secret of ["SHOULD-NOT-PRINT", "fake-refresh", "ya29.fake"]) expect(output.includes(secret), secret).toBe(false)
  })
})
