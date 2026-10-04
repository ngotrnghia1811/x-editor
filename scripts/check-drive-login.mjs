#!/usr/bin/env node
// Unit 26B-fix, F2: the File storage login state of the installed x-editor
// app on each machine, with no window, no token, and no change.
//
// On each machine (this Mac, my-mini, and my-linux by default) it reads:
// - the login status file of the app (`drive-login-status.json` in the
//   user data folder), which the app writes at each change of the login
//   state and after one token check at each start
//   (`packages/desktop/src/main/drive-files/login-status.ts`),
// - the metadata of the token file and of the OAuth client file: exists,
//   mode, change time. Never their content.
// It prints one row per machine: logged in or not, the account, the token
// protection (the Keychain or the keyring through safeStorage, or a plain
// file with mode 600), the result of the token check at the last start,
// and whether a login of an earlier app still works after an app update.
// Every line goes through `redactLoginText`.
//
// Usage: node scripts/check-drive-login.mjs [--host <name>]... [--local] [--dir <folder>] [--json]
// Exit code 0 when every machine answered, 1 when a machine gave no answer.
import { spawn } from "node:child_process"
import { DEFAULT_FLEET_HOSTS, LOCAL_HOST, parseKeyValueLines } from "./lib/fleet-core.mjs"
import { buildLoginStatusScript, evaluateLoginStatus, formatLoginTable, LOGIN_USAGE_TEXT, parseLoginArgs, redactLoginText } from "./lib/drive-login-core.mjs"

const SSH_OPTIONS = ["-o", "BatchMode=yes", "-o", "ConnectTimeout=10", "-o", "ServerAliveInterval=15", "-o", "ServerAliveCountMax=4"]
const TIMEOUT_MS = 30_000

function runOn(host, script) {
  return new Promise((resolve) => {
    const [command, args] = host === LOCAL_HOST ? ["bash", ["-s"]] : ["ssh", [...SSH_OPTIONS, host, "bash -s"]]
    const child = spawn(command, args, { stdio: ["pipe", "pipe", "pipe"] })
    let stdout = ""
    let stderr = ""
    const timer = setTimeout(() => child.kill("SIGKILL"), TIMEOUT_MS)
    child.stdout.on("data", (chunk) => (stdout += chunk))
    child.stderr.on("data", (chunk) => (stderr += chunk))
    child.on("error", (error) => {
      clearTimeout(timer)
      resolve({ code: -1, stdout, stderr: `${stderr}${error.message}` })
    })
    child.on("close", (code) => {
      clearTimeout(timer)
      resolve({ code, stdout, stderr })
    })
    child.stdin.end(script)
  })
}

async function main() {
  const parsed = parseLoginArgs(process.argv.slice(2), [LOCAL_HOST, ...DEFAULT_FLEET_HOSTS])
  if (!parsed.ok) {
    console.error(parsed.error)
    console.error(LOGIN_USAGE_TEXT)
    process.exitCode = 2
    return
  }
  if (parsed.args.help) {
    console.log(LOGIN_USAGE_TEXT)
    return
  }
  const script = buildLoginStatusScript({ dir: parsed.args.dir })
  console.log(`File storage login check, read-only, started ${new Date().toISOString()}. Machines: ${parsed.args.hosts.join(", ")}.`)
  const rows = await Promise.all(
    parsed.args.hosts.map(async (host) => {
      const result = await runOn(host, script)
      const row = evaluateLoginStatus({ host, values: parseKeyValueLines(result.stdout), nowMs: Date.now() })
      if (!row.read) row.notes.push(`exit ${result.code}${result.stderr.trim() ? `, ${result.stderr.trim().split("\n").slice(-2).join(" ")}` : ""}`)
      return row
    }),
  )
  console.log(redactLoginText(formatLoginTable(rows)))
  if (parsed.args.json) console.log(redactLoginText(JSON.stringify(rows, null, 2)))
  const read = rows.filter((row) => row.read).length
  const loggedIn = rows.filter((row) => row.loggedIn === "yes").length
  console.log(`RESULT: ${read} machines read, ${rows.length - read} not read, ${loggedIn} logged in`)
  process.exitCode = read === rows.length ? 0 : 1
}

main().catch((error) => {
  console.error(redactLoginText(`FATAL: ${error instanceof Error ? error.message : String(error)}`))
  process.exitCode = 1
})
