// Unit 26B-fix, F2: the pure parts of `scripts/check-drive-login.mjs`, so
// `packages/hub/tests/drive-login-core.test.ts` checks them under plain
// Node. `drive-login-core.d.mts` holds the types.
//
// The check reads, on each machine, the login status file that the
// installed app writes into its user data folder
// (`packages/desktop/src/main/drive-files/login-status.ts`). It also reads
// the metadata of the token file (exists, mode, change time) and of the
// OAuth client file. It never reads the content of the token file or of
// the client file, and it changes nothing.
import { quoteForShell } from "./fleet-core.mjs"
import { USER_DATA_FOLDER_NAME } from "./install-core.mjs"

export const LOGIN_STATUS_FILE_NAME = "drive-login-status.json"
export const TOKEN_FILE_NAME = "google-drive-token.json"
export const CLIENT_FILE_NAME = "google-oauth-client.json"
// A token check at the start that still runs after this long waits for
// something, for example a Keychain prompt on the screen.
export const STALLED_CHECK_MS = 2 * 60 * 1000

export const LOGIN_USAGE_TEXT = [
  "Usage: node scripts/check-drive-login.mjs [--host <name>]... [--local] [--dir <folder>] [--json]",
  "",
  "Reads the File storage login state of the installed x-editor app on each machine:",
  "this Mac (local), my-mini, and my-linux by default. Read-only: it reads the",
  "login status file of the app and the metadata of the token file, never a token.",
  "",
  "  --host <name>   a machine to read (repeat it). \"local\" is this Mac.",
  "  --local         this Mac only.",
  "  --dir <folder>  read this folder in place of the user data folder of the app",
  "                  (one machine only).",
  "  --json          print the rows as JSON after the table.",
].join("\n")

export function parseLoginArgs(argv, defaultHosts) {
  const args = { hosts: [], dir: null, json: false, help: false }
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]
    if (arg === "--help" || arg === "-h") args.help = true
    else if (arg === "--json") args.json = true
    else if (arg === "--local") args.hosts.push("local")
    else if (arg === "--host" || arg === "--dir") {
      const value = argv[index + 1]
      if (!value || value.startsWith("--")) return { ok: false, error: `${arg} needs a value` }
      index += 1
      if (arg === "--host") args.hosts.push(value)
      else args.dir = value
    } else return { ok: false, error: `Unknown argument: ${arg}` }
  }
  if (args.hosts.length === 0) args.hosts = [...defaultHosts]
  args.hosts = [...new Set(args.hosts)]
  if (args.dir !== null && args.hosts.length !== 1) return { ok: false, error: "--dir needs exactly one machine" }
  return { ok: true, args }
}

/**
 * The read-only script for one machine. It prints `KEY=value` lines: the
 * user data folder, the login status file on one line, the mode and the
 * change time of the token file, the mode of the client file, and the
 * change time of the installed app. It never prints the content of the
 * token file or of the client file.
 */
export function buildLoginStatusScript({ dir = null } = {}) {
  return [
    "set -u",
    "echo LOGIN_CHECK=1",
    'case "$(uname -s)" in',
    `  Darwin) DEFAULT_DIR="$HOME"${quoteForShell(`/Library/Application Support/${USER_DATA_FOLDER_NAME}`)}; APP_FILE="/Applications/x-editor.app/Contents/MacOS/x-editor";;`,
    `  *) DEFAULT_DIR="\${XDG_CONFIG_HOME:-$HOME/.config}"${quoteForShell(`/${USER_DATA_FOLDER_NAME}`)}; APP_FILE="$HOME/Applications/x-editor.AppImage";;`,
    "esac",
    dir === null ? 'DIR="$DEFAULT_DIR"' : `DIR=${quoteForShell(dir)}`,
    'echo "PLATFORM=$(uname -s)"',
    'echo "USER_DATA_DIR=$DIR"',
    'if [ -d "$DIR" ]; then echo USER_DATA_EXISTS=yes; else echo USER_DATA_EXISTS=no; fi',
    'file_mtime() { stat -c %Y "$1" 2>/dev/null || stat -f %m "$1" 2>/dev/null; }',
    'file_mode() { stat -c %a "$1" 2>/dev/null || stat -f %Lp "$1" 2>/dev/null; }',
    `STATUS="$DIR/${LOGIN_STATUS_FILE_NAME}"`,
    `if [ -f "$STATUS" ]; then echo STATUS_FILE=yes; echo "STATUS_JSON=$(head -c 20000 "$STATUS" | tr -d '\\n\\r')"; else echo STATUS_FILE=no; fi`,
    `TOKEN="$DIR/${TOKEN_FILE_NAME}"`,
    'if [ -f "$TOKEN" ]; then echo TOKEN_FILE=yes; echo "TOKEN_MODE=$(file_mode "$TOKEN")"; echo "TOKEN_MTIME=$(file_mtime "$TOKEN")"; else echo TOKEN_FILE=no; fi',
    `CLIENT="$DIR/${CLIENT_FILE_NAME}"`,
    'if [ -f "$CLIENT" ]; then echo CLIENT_FILE=yes; echo "CLIENT_MODE=$(file_mode "$CLIENT")"; else echo CLIENT_FILE=no; fi',
    'if [ -e "$APP_FILE" ]; then echo "APP_FILE=$APP_FILE"; echo "APP_MTIME=$(file_mtime "$APP_FILE")"; else echo "APP_FILE=none"; fi',
    'echo "NOW=$(date +%s)"',
  ].join("\n")
}

// Every value that looks like a Google secret, in place of the value.
const SECRET_PATTERNS = [
  [/\b(Bearer)\s+[A-Za-z0-9\-._~+/]+=*/gi, "$1 [redacted]"],
  [/GOCSPX-[A-Za-z0-9_-]+/g, "GOCSPX-[redacted]"],
  [/ya29\.[A-Za-z0-9_\-.]+/g, "ya29.[redacted]"],
  [/1\/\/[A-Za-z0-9_-]{20,}/g, "[redacted refresh token]"],
  [/[0-9]+-[a-z0-9]+\.apps\.googleusercontent\.com/g, "[redacted client id]"],
]

export function redactLoginText(text) {
  let result = String(text)
  for (const [pattern, replacement] of SECRET_PATTERNS) result = result.replace(pattern, replacement)
  return result
}

export function parseStatusJson(text) {
  if (typeof text !== "string" || text.trim() === "") return null
  try {
    const value = JSON.parse(text)
    return value && typeof value === "object" && value.version === 1 && value.login && typeof value.login === "object" ? value : null
  } catch {
    return null
  }
}

function protectionLabel(login) {
  if (!login.protection) return "none"
  if (login.protection === "file-permissions") return `plain file, mode ${login.tokenFileMode ?? "?"}${login.storageBackend ? ` (safeStorage back end ${login.storageBackend} not used)` : ""}`
  if (login.storageBackend === "keychain") return "macOS Keychain (safeStorage)"
  return `keyring ${login.storageBackend ?? "?"} (safeStorage)`
}

function shortTime(iso) {
  return typeof iso === "string" && iso.length >= 16 ? `${iso.slice(0, 16).replace("T", " ")} UTC` : "?"
}

/**
 * One row for one machine, from the `KEY=value` lines of
 * `buildLoginStatusScript`. `read` is false when the machine gave no
 * answer. `nowMs` is the time of this check.
 */
export function evaluateLoginStatus({ host, values, nowMs }) {
  const row = { host, read: values["LOGIN_CHECK"] === "1", loggedIn: "unknown", account: "-", protection: "-", startupCheck: "-", afterUpdate: "-", client: "-", notes: [] }
  if (!row.read) {
    row.notes.push("the machine gave no answer")
    return row
  }
  const tokenFile = values["TOKEN_FILE"] === "yes"
  const clientFile = values["CLIENT_FILE"] === "yes"
  if (values["USER_DATA_EXISTS"] !== "yes") row.notes.push(`no user data folder at ${values["USER_DATA_DIR"] ?? "?"}: the app never started on this machine`)
  const status = parseStatusJson(values["STATUS_JSON"])
  if (!status) {
    row.loggedIn = tokenFile ? "unknown" : "no"
    row.protection = tokenFile ? `token file mode ${values["TOKEN_MODE"] ?? "?"}` : "none"
    row.client = clientFile ? `client file present, mode ${values["CLIENT_MODE"] ?? "?"}` : "no client file"
    row.notes.push(values["STATUS_FILE"] === "yes" ? "the login status file is not valid" : "no login status file: the app is older than unit 26B-fix, or it did not start since the install")
    if (tokenFile) row.notes.push("a token file exists")
    return row
  }
  const login = status.login
  const check = status.startupCheck ?? {}
  row.loggedIn = login.state === "logged-in" ? "yes" : login.state === "login-expired" ? "expired" : login.state === "logging-in" ? "logging in" : "no"
  row.account = login.email ?? "-"
  row.protection = protectionLabel(login)
  row.client = status.client?.available ? `found (${status.client.source ?? "?"})` : `not found: ${status.client?.unavailableReason ?? "?"}`
  const startedMs = Date.parse(check.startedAt ?? "")
  if (check.result === "running") {
    row.startupCheck = Number.isFinite(startedMs) && nowMs - startedMs > STALLED_CHECK_MS ? `running since ${shortTime(check.startedAt)}: it waits, for example for a Keychain prompt` : `running since ${shortTime(check.startedAt)}`
  } else {
    row.startupCheck = `${check.result ?? "?"} at ${shortTime(check.endedAt)}${check.detail ? `: ${check.detail}` : ""}`
  }
  if (login.state === "logged-in") {
    if (check.result === "ok" && login.loggedInWithApp && status.app?.executableModifiedAt && login.loggedInWithApp !== status.app.executableModifiedAt) {
      row.afterUpdate = "yes: a login with an earlier app works with this app"
    } else if (check.result === "ok") {
      row.afterUpdate = "not proven yet: the login and the check ran with the same app"
    } else {
      row.afterUpdate = `not known: the check at the start gave ${check.result ?? "?"}`
    }
  } else if (check.result === "unreadable" || check.result === "login-expired") {
    row.afterUpdate = `no: ${check.result}${check.detail ? `, ${check.detail}` : ""}`
  }
  if (login.state === "logged-in" && !tokenFile) row.notes.push("the status file says logged in, but no token file exists")
  if (login.state !== "logged-in" && tokenFile) row.notes.push(`a token file exists (mode ${values["TOKEN_MODE"] ?? "?"})`)
  if (tokenFile && values["TOKEN_MODE"] !== "600") row.notes.push(`the token file has mode ${values["TOKEN_MODE"] ?? "?"}, not 600`)
  if (status.app?.name && status.app.name !== USER_DATA_FOLDER_NAME) row.notes.push(`the app uses the user data folder name ${status.app.name}, not ${USER_DATA_FOLDER_NAME}`)
  row.notes.push(`status written ${shortTime(status.writtenAt)} by app ${status.app?.version ?? "?"}`)
  return row
}

export function formatLoginTable(rows) {
  const headers = ["Machine", "Logged in", "Account", "Token protection", "Token check at start", "Token after app update", "OAuth client", "Notes"]
  const cells = rows.map((row) => [row.host, row.loggedIn, row.account, row.protection, row.startupCheck, row.afterUpdate, row.client, row.notes.join("; ")])
  const widths = headers.map((header, index) => Math.max(header.length, ...cells.map((line) => String(line[index]).length)))
  const line = (values) => `| ${values.map((value, index) => String(value).padEnd(widths[index])).join(" | ")} |`
  return [line(headers), `| ${widths.map((width) => "-".repeat(width)).join(" | ")} |`, ...cells.map(line)].join("\n")
}
