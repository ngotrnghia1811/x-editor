// `scripts/install-fleet.mjs` end to end, with fake `ssh` and `scp`
// programs. Run it with `pnpm install-fleet-harness`.
//
// The same harness rules as `verify-fleet-sigint.test.mjs`: fake programs in
// a temporary folder at the front of PATH, one fake host name, and no real
// machine. The fake programs never open a network connection and never
// install anything. They log each call and print the lines that
// install-fleet reads. Every run uses `--host fake-install-a`, so this Mac
// builds and installs nothing either.
//
// The runs:
// 1. A normal install: every row passes.
// 2. The app runs, with no --restart: the machine is skipped with a clear
//    message, and nothing is built or installed.
// 3. The app runs, with --restart: the app quits, then the install runs,
//    then the app starts again, in that order.
// 4. Ctrl+C during the build: the run stops, the cleanup runs to its end,
//    nothing is installed, and the exit code is 130.
// Unit 25A, the launch check after each install:
// - Runs 1 and 3 also prove that the check runs after the install, and with
//   --restart before the real app starts again.
// 5. The launched app runs with the Chromium sandbox off, because the AppRun
//    script of the AppImage added --no-sandbox (v1.0): the sandbox row is a
//    WARN that names the reason, the RESULT line counts it, and the run
//    exits 0.
// 6. The launched app runs with the sandbox off for another reason: the
//    sandbox row fails, and the run exits 1.
// 7. The launched app shows no editor: the start row fails with the probe
//    error and the app output.
// v1.0, one retry of the build after a network error, with a fake builder:
// 8. The first build fails with `getaddrinfo ENOTFOUND github.com`, and the
//    retry passes: the row passes and names the retry.
// 9. Both builds fail with ENOTFOUND: the row fails and names the retry.
// 10. The build fails with an error that is not a network error: no retry.
// Unit 26B, the Google OAuth client file of File storage:
// - Run 1 also proves that the file goes to the machine on stdin after the
//   install, with the exact JSON of a fake `.env` file, and that no log,
//   no row, and no output holds the fake secret.
// 11. The `.env` file has no Google OAuth client: the row is SKIP with the
//    reason, and the run exits 0.
// 12. The real app runs from a file outside the --dest folder: the test
//    install goes on, and never quits the real app.
// Unit 26B-fix, F3, the launch row of the OAuth client file:
// - Run 1 also proves the PASS row, and run 11 proves a SKIP row.
// 13. The installed app finds no client file: the row fails, and the run
//     exits 1.
// The copy of the app log after a slow quit:
// - Run 1 also proves that a quit in less than 5 s keeps no copy.
// 14. The app quits after more than 5 s: the app log is in app.log in the
//     log folder of the machine, and the quit row names it. Fix A: the
//     stack sample of macOS is in quit-sample.txt next to it, and the row
//     names the 30 s limit on the clock.
// Unit 29A, the default app for .md files on Ubuntu:
// - Run 1 also proves that a --dest install only reads the default.
// 15. An install with no --dest, and another app stays the default: PASS.
// 16. An install with no --dest, and x-editor took the default: the script
//     puts the old default back, and the row passes and names it.
// 17. No app was the default before, and x-editor is the default after: a
//     WARN row, and no default is written.
// 18. The machine has no xdg-mime: a SKIP row with the reason.
import assert from "node:assert/strict"
import { spawn, spawnSync } from "node:child_process"
import { createHash } from "node:crypto"
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import os from "node:os"
import path from "node:path"
import { after, before, describe, test } from "node:test"
import { fileURLToPath } from "node:url"
import { NOT_STARTED_EVIDENCE } from "../lib/fleet-core.mjs"

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..")
const INSTALL_SCRIPT = path.join(REPO_ROOT, "scripts", "install-fleet.mjs")
const HOST = "fake-install-a"
const STEP_TIMEOUT_MS = 30_000
const RUN_TIMEOUT_MS = 60_000
const HEAD = spawnSync("git", ["rev-parse", "HEAD"], { cwd: REPO_ROOT, encoding: "utf-8" }).stdout.trim()
const ICON_SHA256 = createHash("sha256").update(readFileSync(path.join(REPO_ROOT, "packages/desktop/build-resources/icon.png"))).digest("hex")
// Unit 26B: the fake Google OAuth client of the harness. The harness never
// reads the real `.env` file of this Mac.
const FAKE_CLIENT_ID = "fake-harness-id.apps.googleusercontent.com"
const FAKE_CLIENT_SECRET = "fake-harness-secret-0123456789"
// Unit 29A: the row of the default app for .md files on Ubuntu.
const MIME_DEFAULT_CHECK = "Default app for .md files kept"

// One program for both names. It reads its own name to know which it is.
// It refuses any host that does not start with `fake-`.
const FAKE_PROGRAM = String.raw`
import { appendFileSync, existsSync, readFileSync, writeFileSync } from "node:fs"
import path from "node:path"

const name = path.basename(process.argv[1], ".mjs")
const args = process.argv.slice(2)
const log = (entry) => appendFileSync(process.env.FAKE_REMOTE_LOG, JSON.stringify({ ...entry, name, pid: process.pid, at: Date.now() }) + "\n")
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

const operands = []
for (let index = 0; index < args.length; index += 1) {
  if (args[index] === "-o") index += 1
  else if (!args[index].startsWith("-")) operands.push(args[index])
}
const host = name === "scp" ? (operands.find((operand) => operand.includes(":")) ?? "").split(":")[0] : operands[0]
if (!host || !host.startsWith("fake-")) {
  log({ event: "refused", host: host ?? null, args })
  console.error("fake " + name + ": refused host " + host + ", only fake- hosts are allowed")
  process.exit(255)
}

let script = ""
if (name === "ssh") for await (const chunk of process.stdin) script += chunk
// Unit 26B: the OAuth client step sends its script in the command line and
// the JSON on stdin.
const commandLine = operands.slice(1).join(" ")
const kind =
  name === "scp" ? "scp"
  : commandLine.includes("OAUTH_CLIENT_STEP=1") ? "oauth-client"
  : script.includes("LAUNCH_CHECK=1") ? "launch"
  : script.includes("TMP_GONE=yes") ? "cleanup"
  : script.includes("INSTALL_STEP=1") ? "install"
  : script.includes("electron-builder") ? "build"
  : script.includes("SYNC_ACTION=cloned") ? "sync"
  : script.includes("INSTALL_TMP=") ? "preflight"
  : script.includes("STILL_RUNNING=") ? "quit"
  : script.includes("show-environment") ? "gui-probe"
  : script.includes("setsid") || script.includes("open '") || script.includes("open -g ") ? "start"
  : script.includes("RUNNING_PROBE=1") ? "running-probe"
  : "other"
log({ event: "start", host, kind })

const root = process.env.FAKE_REMOTE_ROOT
const tmp = root + "/x-editor-install.fake"
const quitFile = root + "/quit-done"
const appRuns = process.env.FAKE_RUNNING === "1" && !existsSync(quitFile)
const out = (lines) => console.log(lines.join("\n"))

if (kind === "install") {
  // Unit 29A: what the install script asks of the default app guard.
  log({ event: "install-script", host, readsDefault: script.includes("xdg-mime query default text/markdown"), writesDefault: script.includes('xdg-mime default "$MIME_BEFORE" text/markdown') })
}

// Unit 29A: the lines of the default app guard, for each FAKE_MIME mode.
function mimeLines(mode, writes) {
  const gnome = "org.gnome.TextEditor.desktop"
  if (mode === "no-xdg-mime") return ["MIME_DEFAULT_TOOL=missing"]
  const readOnly = writes ? [] : ["MIME_DEFAULT_READ_ONLY=yes"]
  if (mode === "taken" && writes) return ["MIME_DEFAULT_BEFORE=" + gnome, "MIME_DEFAULT_AFTER=x-editor.desktop", "MIME_DEFAULT_RESTORED=" + gnome, "MIME_DEFAULT_FINAL=" + gnome]
  if (mode === "taken") return ["MIME_DEFAULT_BEFORE=" + gnome, "MIME_DEFAULT_AFTER=x-editor.desktop", ...readOnly]
  if (mode === "none") return ["MIME_DEFAULT_BEFORE=", "MIME_DEFAULT_AFTER=x-editor.desktop", ...readOnly]
  return ["MIME_DEFAULT_BEFORE=" + gnome, "MIME_DEFAULT_AFTER=" + gnome, ...readOnly]
}

if (kind === "preflight") {
  out(["UNAME_S=Linux", "UNAME_M=x86_64", "OS_VERSION=Ubuntu 24.04.5 LTS", "NODE_VERSION=v24.21.0", "PNPM_VERSION=12.5.1", "INSTALL_TMP=" + tmp])
} else if (kind === "running-probe") {
  out(["RUNNING_PROBE=1", ...(appRuns ? ["RUNNING=4242 /tmp/.mount_x-ediFAKE/x-editor", ...(process.env.FAKE_RUNNING_APPIMAGE ? ["RUNNING_APPIMAGE_FILE=" + process.env.FAKE_RUNNING_APPIMAGE] : [])] : [])])
} else if (kind === "sync") {
  out(["SYNC_ACTION=cloned", "REMOTE_HEAD=" + process.env.FAKE_HEAD, "REMOTE_BRANCH=master"])
} else if (kind === "build") {
  await sleep(Number(process.env.FAKE_BUILD_MS))
  const attemptsFile = root + "/build-attempts"
  const attempt = (existsSync(attemptsFile) ? Number(readFileSync(attemptsFile, "utf-8")) : 0) + 1
  writeFileSync(attemptsFile, String(attempt))
  const mode = process.env.FAKE_BUILD
  if ((mode === "network-once" && attempt === 1) || mode === "network-always") {
    console.error("  ⨯ Get \"https://github.com/electron/electron/releases/download/v44.4.3/electron-v44.4.3-linux-x64.zip\": dial tcp: lookup github.com")
    console.error("Error: getaddrinfo ENOTFOUND github.com")
    process.exit(42)
  }
  if (mode === "compile-error") {
    console.error("src/main.ts(1,1): error TS1005: ';' expected.")
    process.exit(41)
  }
  out(["BUILT_PATH=" + tmp + "/repo/packages/desktop/release/x-editor-0.1.0.AppImage", "BUILT_BYTES=126800000", "BUILT_SHA256=" + "a".repeat(64), "ICON_SOURCE=" + tmp + "/repo/packages/desktop/build-resources/icon.png"])
} else if (kind === "quit") {
  writeFileSync(quitFile, "yes")
  out(["SENT_TERM=4242", "STILL_RUNNING="])
} else if (kind === "gui-probe") {
  out(["DISPLAY=:0", "WAYLAND_DISPLAY=wayland-0", "XDG_RUNTIME_DIR=/run/user/1000"])
} else if (kind === "install") {
  const target = "/tmp/fake-dest/x-editor.AppImage"
  const icon = "/tmp/fake-dest/share/icons/hicolor/512x512/apps/x-editor.png"
  out([
    "INSTALL_STEP=1",
    "BACKUP_MADE=" + target + ".previous",
    "INSTALLED_PATH=" + target,
    "INSTALLED_EXECUTABLE=yes",
    "INSTALLED_SHA256=" + "a".repeat(64),
    "DESKTOP_FILE=/tmp/fake-dest/share/applications/x-editor.desktop",
    "DESKTOP_LINE=[Desktop Entry]",
    "DESKTOP_LINE=Name=x-editor",
    'DESKTOP_LINE=Exec="' + target + '" %F',
    "DESKTOP_LINE=MimeType=text/markdown;",
    "DESKTOP_LINE=Icon=" + icon,
    "DESKTOP_LINE=StartupWMClass=x-editor",
    "DESKTOP_VALID=yes",
    ...mimeLines(process.env.FAKE_MIME, script.includes('xdg-mime default "$MIME_BEFORE" text/markdown')),
    "ICON_FILE=" + icon,
    "ICON_SHA256=" + process.env.FAKE_ICON_SHA256,
    "USERNS_WORKS=no",
    "APPARMOR_PROFILE=yes",
  ])
} else if (kind === "launch") {
  const mode = process.env.FAKE_LAUNCH
  const noEditor = mode === "no-editor"
  // "sandbox-off": the AppRun script added --no-sandbox. "sandbox-broken":
  // no --no-sandbox, but the renderer still has no sandbox.
  const sandboxOff = mode === "sandbox-off"
  const sandboxBroken = mode === "sandbox-broken"
  // "slow-quit": the app quit after more than 5 s, so the check printed a
  // copy of the app log.
  const slowQuit = mode === "slow-quit"
  // Unit 26B-fix, F3: "no-client-file": the client file is not in the user
  // data folder, so the app says File storage is off. With no client in
  // the .env file, the step also finds no file.
  const noClientFile = mode === "no-client-file" || process.env.FAKE_ENV_CLIENT === "no"
  const clientStatus = { version: 1, app: { name: "@x-editor/desktop" }, client: noClientFile ? { available: false, source: null } : { available: true, source: "user-data-file" }, login: { state: "logged-out" }, startupCheck: { result: noClientFile ? "not-configured" : "no-token" } }
  const probe = noEditor
    ? { ok: false, stage: "first load", error: "timed out waiting for the editor of the first load", consoleErrors: [] }
    : { ok: true, stage: "done", consoleErrors: [], title: "Untitled - x-editor", href: "file:///tmp/fake-dest/run/.mount_x-ediAB/resources/editor/index.html?room=r1", milkdown: true, connectionLabel: "Offline", hubUrl: null, urlAtAttach: "about:blank", bridges: ["xEditorHostClipboard", "xEditorHostDiscovery", "xEditorHostHub", "xEditorHostMenu", "xEditorHostFiles", "xEditorHostOpenFile", "xEditorHostPrint", "xEditorHostSpelling"] }
  out([
    "LAUNCH_CHECK=1",
    "CDP_PORT=40001",
    'DESKTOP_EXEC=Exec="/tmp/fake-dest/x-editor.AppImage" %F',
    "DESKTOP_EXEC_ARGS=%F",
    "LAUNCH_COMMAND=/tmp/fake-dest/x-editor.AppImage --user-data-dir=<temporary profile> --remote-debugging-port=40001",
    "APP_PID=7000",
    "APPIMAGE_PROBE_RESULT " + JSON.stringify(probe),
    "PROBE_EXIT=" + (noEditor ? "1" : "0"),
    "LAUNCH_CLIENT_COPIED=" + (noClientFile ? "no" : "yes"),
    "LAUNCH_CLIENT_SOURCE=/tmp/fake-dest/x-editor-user-data/google-oauth-client.json",
    "LAUNCH_STATUS_JSON=" + JSON.stringify(clientStatus),
    noClientFile ? "STORAGE_LOG=[desktop] File storage is off: This app has no Google OAuth client, so it cannot use Google Drive." : "STORAGE_LOG=[desktop] File storage uses the Google OAuth client from the user-data-file.",
    "APP_PIDS=7000 7001 7002",
    "PORT_17017_SOCKETS=0",
    "LISTEN_BY_APP=127.0.0.1:40001",
    "MAIN_PID=7001",
    "MAIN_PIDNS=pid:[4026531836]",
    "MAIN_USERNS=user:[4026531837]",
    sandboxOff || sandboxBroken ? "RENDERER=7002 seccomp=0 pidns=pid:[4026531836] userns=user:[4026531837]" : "RENDERER=7002 seccomp=2 pidns=pid:[4026532900] userns=user:[4026532901]",
    "NO_SANDBOX_ARG=" + (sandboxOff ? "yes" : "no"),
    "NO_SANDBOX_PIDS=" + (sandboxOff ? "7001 7002" : ""),
    "USERNS_WORKS=" + (sandboxOff || sandboxBroken ? "no" : "yes"),
    "APPARMOR_RESTRICT_USERNS=" + (sandboxOff || sandboxBroken ? "1" : "0"),
    "APPRUN_ADDS_NO_SANDBOX=yes",
    ...(sandboxOff ? ["SANDBOX_LOG=[7000:FATAL:setuid_sandbox_host.cc] No usable sandbox"] : []),
    ...(noEditor ? ["APP_LOG=[7001:ERROR:fake] the window did not open"] : []),
    "SENT_TERM=7001",
    "EXIT_WAIT_MS=" + (slowQuit ? "6200" : "900"),
    "EXITED_IN_TIME=yes",
    ...(slowQuit ? ["QUIT_SAMPLE_EXIT=0", "QUIT_SAMPLE_AT_MS=5010", "QUIT_SAMPLE_KEPT=yes", "QUIT_SAMPLE_COPY=Call graph:", "QUIT_SAMPLE_COPY=    2000 Thread_1   DispatchQueue_1: com.apple.main-thread"] : []),
    ...(slowQuit ? ["APP_LOG_KEPT=yes", "APP_LOG_COPY=", "APP_LOG_COPY=DevTools listening on ws://127.0.0.1:40001/devtools/browser/fake", "APP_LOG_COPY=[desktop] File storage uses the Google OAuth client from the user-data-file."] : []),
    "PROFILE_REMOVED=yes",
  ])
} else if (kind === "oauth-client") {
  // The file the real script writes, here in the fake remote folder only.
  writeFileSync(root + "/oauth-client.json", script)
  out([
    "OAUTH_CLIENT_STEP=1",
    "OAUTH_CLIENT_FILE=/tmp/fake-dest/x-editor-user-data/google-oauth-client.json",
    "OAUTH_CLIENT_MODE=600",
    "OAUTH_CLIENT_BYTES=" + Buffer.byteLength(script),
    "OAUTH_CLIENT_HAS_ID=" + (script.includes('"client_id"') ? 1 : 0),
    "OAUTH_CLIENT_HAS_SECRET=" + (script.includes('"client_secret"') ? 1 : 0),
  ])
  log({ event: "oauth-client", host, dirInCommand: commandLine.includes("/tmp/fake-dest/x-editor-user-data") })
} else if (kind === "start") {
  out(["RUNNING_PROBE=1", "RUNNING=5555 /tmp/.mount_x-ediNEW/x-editor"])
} else if (kind === "cleanup") {
  await sleep(Number(process.env.FAKE_CLEANUP_MS))
  out(["REMOVED=" + tmp, "TMP_GONE=yes"])
}
log({ event: "end", host, kind })
`

function readCalls(logFile) {
  if (!existsSync(logFile)) return []
  return readFileSync(logFile, "utf-8")
    .split("\n")
    .filter((line) => line.trim().length > 0)
    .map((line) => JSON.parse(line))
}

async function waitFor(condition, what) {
  const deadline = Date.now() + STEP_TIMEOUT_MS
  while (Date.now() < deadline) {
    if (condition()) return
    await new Promise((resolve) => setTimeout(resolve, 50))
  }
  throw new Error(`timed out after ${STEP_TIMEOUT_MS} ms waiting for ${what}`)
}

// One run of install-fleet with the fake programs. `interruptAt` names the
// kind of step at whose start the harness sends SIGINT, or null.
async function runInstall(label, { extraArgs = [], running = false, runningAppImage = "", buildMs = 50, interruptAt = null, launch = "ok", build = "ok", envFile = "client", mime = "kept", dest = true }) {
  const result = { dir: null, output: "", exit: null, calls: [], summary: null }
  result.dir = mkdtempSync(path.join(os.tmpdir(), `x-editor-install-fleet-${label}-`))
  const binDir = path.join(result.dir, "bin")
  const logFile = path.join(result.dir, "calls.jsonl")
  const outDir = path.join(result.dir, "logs")
  mkdirSync(binDir)
  mkdirSync(path.join(result.dir, "remote"))
  const fakeEnv = path.join(result.dir, "fake.env")
  if (envFile === "client") writeFileSync(fakeEnv, `X_EDITOR_DRIVE=0\nX_EDITOR_GOOGLE_CLIENT_ID=${FAKE_CLIENT_ID}\nX_EDITOR_GOOGLE_CLIENT_SECRET=${FAKE_CLIENT_SECRET}\n`, { mode: 0o600 })
  else if (envFile === "no-client") writeFileSync(fakeEnv, "X_EDITOR_DRIVE=0\n", { mode: 0o600 })
  for (const name of ["ssh", "scp"]) {
    const program = path.join(binDir, `${name}.mjs`)
    writeFileSync(program, FAKE_PROGRAM, "utf-8")
    const wrapper = path.join(binDir, name)
    writeFileSync(wrapper, `#!/bin/sh\nexec ${JSON.stringify(process.execPath)} ${JSON.stringify(program)} "$@"\n`, "utf-8")
    chmodSync(wrapper, 0o755)
  }
  const env = {
    ...process.env,
    PATH: `${binDir}${path.delimiter}${process.env.PATH ?? ""}`,
    X_EDITOR_DRIVE: "0",
    FAKE_REMOTE_LOG: logFile,
    FAKE_REMOTE_ROOT: path.join(result.dir, "remote"),
    FAKE_HEAD: HEAD,
    FAKE_ICON_SHA256: ICON_SHA256,
    FAKE_RUNNING: running ? "1" : "0",
    FAKE_RUNNING_APPIMAGE: runningAppImage,
    FAKE_BUILD_MS: String(buildMs),
    FAKE_CLEANUP_MS: interruptAt ? "1500" : "10",
    FAKE_LAUNCH: launch,
    FAKE_ENV_CLIENT: envFile === "client" ? "yes" : "no",
    FAKE_BUILD: build,
    FAKE_MIME: mime,
    // v1.0: the wait before the build retry, short for the harness.
    X_EDITOR_INSTALL_RETRY_DELAY_MS: "50",
    X_EDITOR_INSTALL_ENV_FILE: fakeEnv,
  }
  for (const name of ["ssh", "scp"]) {
    const found = spawnSync("sh", ["-c", `command -v ${name}`], { env, encoding: "utf-8" }).stdout.trim()
    assert.equal(found, path.join(binDir, name), `${name} must resolve to the fake program`)
  }
  // Unit 29A: a run with no --dest still reaches only the fake host.
  const child = spawn(process.execPath, [INSTALL_SCRIPT, "--host", HOST, ...(dest ? ["--dest", "/tmp/fake-dest"] : []), "--out", outDir, ...extraArgs], {
    cwd: REPO_ROOT,
    env,
    detached: true,
    stdio: ["ignore", "pipe", "pipe"],
  })
  child.stdout.on("data", (chunk) => {
    result.output += chunk.toString()
  })
  child.stderr.on("data", (chunk) => {
    result.output += chunk.toString()
  })
  const closed = new Promise((resolve) => child.once("close", (code, signal) => resolve({ code, signal })))
  try {
    if (interruptAt) {
      await waitFor(() => readCalls(logFile).some((call) => call.event === "start" && call.kind === interruptAt), `the ${interruptAt} step`)
      process.kill(-child.pid, "SIGINT")
    }
    let timer
    const timeout = new Promise((resolve) => {
      timer = setTimeout(() => resolve(null), RUN_TIMEOUT_MS)
    })
    result.exit = await Promise.race([closed, timeout])
    clearTimeout(timer)
  } finally {
    if (result.exit === null) {
      try {
        process.kill(-child.pid, "SIGKILL")
      } catch {
        // The group is already gone.
      }
    }
  }
  result.calls = readCalls(logFile)
  result.logDir = outDir
  const sentFile = path.join(result.dir, "remote", "oauth-client.json")
  result.sentClient = existsSync(sentFile) ? readFileSync(sentFile, "utf-8") : null
  const summaryFile = path.join(outDir, "summary.json")
  result.summary = existsSync(summaryFile) ? JSON.parse(readFileSync(summaryFile, "utf-8")) : null
  return result
}

function describeRun(label, options, checks) {
  describe(label, () => {
    let state = { dir: null, output: "", exit: null, calls: [], summary: null }
    before(async () => {
      state = await runInstall(label.replace(/[^a-z0-9]+/gi, "-").toLowerCase(), options)
    })
    after(() => {
      if (state.dir) rmSync(state.dir, { recursive: true, force: true })
    })
    const helpers = {
      state: () => state,
      rows: () => {
        assert.ok(state.summary, `summary.json must exist. Output:\n${state.output}`)
        return state.summary.rows.filter((row) => row.host === HOST)
      },
      kinds: () => state.calls.filter((call) => call.event === "start").map((call) => call.kind),
    }
    test("the fake programs got only the fake host name", () => {
      assert.ok(state.calls.length > 0, "the fake programs must log calls")
      for (const call of state.calls) assert.equal(call.host, HOST)
    })
    test("the cleanup ran to its end on the machine", () => {
      assert.equal(state.calls.filter((call) => call.event === "end" && call.kind === "cleanup").length, 1)
      const row = helpers.rows().find((candidate) => candidate.check === "Build folder removed (clone, node_modules, build output)")
      assert.equal(row?.status, "PASS", JSON.stringify(row))
    })
    checks(helpers)
  })
}

describeRun("a normal install", {}, ({ state, rows, kinds }) => {
  test("exits 0, and every row of the machine passes", () => {
    assert.deepEqual(state().exit, { code: 0, signal: null }, state().output)
    const failed = rows().filter((row) => row.status !== "PASS")
    assert.deepEqual(failed, [])
  })
  test("builds, then installs, with the backup, the install, and the desktop entry rows, then runs the launch check", () => {
    assert.deepEqual(kinds(), ["preflight", "running-probe", "scp", "sync", "build", "running-probe", "install", "oauth-client", "gui-probe", "launch", "cleanup"])
    const checks = rows().map((row) => row.check)
    for (const check of ["One backup of the replaced app", "Installed app matches the build, with the same app id and product name", "Desktop entry and icon written, the entry starts the installed AppImage and offers it for Markdown files"]) {
      assert.ok(checks.includes(check), `missing row: ${check}`)
    }
    assert.match(state().output, /RESULT: \d+ passed, 0 failed, 0 skipped/)
  })
  test("the launch check adds six passing rows, with the sandbox, the port 17017, and the OAuth client evidence", () => {
    const launch = rows().filter((row) => row.phase === "launch")
    assert.deepEqual(
      launch.map((row) => row.check),
      [
        "Installed app starts with a temporary profile, and the editor loads from the package",
        "0 renderer console errors during a full page load",
        "No hub and no connection on port 17017 while the app runs, and no hub address in the profile",
        "Installed app reads the Google OAuth client file from its user data folder, and that folder has the name that install-fleet writes to",
        "Started like the desktop entry, with no --no-sandbox, and the Chromium sandbox is on",
        "App quits after SIGTERM, leaves no process, and its temporary profile is removed",
      ],
    )
    assert.ok(launch.every((row) => row.status === "PASS"), JSON.stringify(launch))
    assert.match(launch[4].evidence, /--no-sandbox in a process command line=no, unprivileged user namespaces work=yes/)
    assert.match(launch[4].evidence, /renderers 1, with seccomp mode 2 and a namespace of their own 1/)
    assert.match(launch[2].evidence, /^0 TCP sockets of the app on port 17017/)
    assert.match(launch[3].evidence, /^client file copied at \/tmp\/fake-dest\/x-editor-user-data\/google-oauth-client\.json, app log: "\[desktop\] File storage uses the Google OAuth client from the user-data-file\.", login status file: client source=user-data-file, user data folder name=@x-editor\/desktop/)
  })
  test("with --dest, reads the default app for .md files and never writes it (Unit 29A)", () => {
    const call = state().calls.find((entry) => entry.event === "install-script")
    assert.deepEqual([call?.readsDefault, call?.writesDefault], [true, false])
    const row = rows().find((candidate) => candidate.check === MIME_DEFAULT_CHECK)
    assert.equal(row?.status, "PASS", JSON.stringify(row))
    assert.equal(row?.evidence, "default for text/markdown before org.gnome.TextEditor.desktop, after the install org.gnome.TextEditor.desktop. With --dest, the install only reads the default and never writes it.")
  })
  test("keeps no copy of the app log and no stack sample after a quit in less than 5 s", () => {
    assert.equal(existsSync(path.join(state().logDir, HOST, "app.log")), false)
    assert.equal(existsSync(path.join(state().logDir, HOST, "quit-sample.txt")), false)
    const quit = rows().find((row) => row.check === "App quits after SIGTERM, leaves no process, and its temporary profile is removed")
    assert.match(quit?.evidence ?? "", /after 900 ms/)
    assert.doesNotMatch(quit?.evidence ?? "", /app log kept/)
  })
})

describeRun("the launched app quits after more than 5 s", { launch: "slow-quit" }, ({ state, rows }) => {
  test("writes the copy of the app log to app.log in the log folder of the machine, and the quit row names it", () => {
    assert.deepEqual(state().exit, { code: 0, signal: null }, state().output)
    const file = path.join(state().logDir, HOST, "app.log")
    assert.equal(readFileSync(file, "utf-8"), "\nDevTools listening on ws://127.0.0.1:40001/devtools/browser/fake\n[desktop] File storage uses the Google OAuth client from the user-data-file.\n")
    const quit = rows().find((row) => row.check === "App quits after SIGTERM, leaves no process, and its temporary profile is removed")
    assert.equal(quit?.status, "PASS", JSON.stringify(quit))
    assert.match(quit?.evidence ?? "", /after 6200 ms \(limit 30 s on the clock\).*app log kept in app\.log in the log folder of the machine \(quit over 5 s or no quit\), 3 s stack sample of the main process at 5010 ms kept in quit-sample\.txt in the log folder of the machine$/)
  })
  test("writes the stack sample of the slow quit to quit-sample.txt next to app.log (Fix A)", () => {
    const file = path.join(state().logDir, HOST, "quit-sample.txt")
    assert.equal(readFileSync(file, "utf-8"), "Call graph:\n    2000 Thread_1   DispatchQueue_1: com.apple.main-thread\n")
  })
})

// Every file below `dir`, read as text.
function readAllFiles(dir) {
  const texts = []
  for (const entry of readdirSync(dir, { withFileTypes: true, recursive: true })) {
    if (entry.isFile()) texts.push(readFileSync(path.join(entry.parentPath ?? entry.path, entry.name), "utf-8"))
  }
  return texts.join("\n")
}

describeRun("a normal install, the Google OAuth client file", {}, ({ state, rows }) => {
  test("sends the exact JSON of the .env file on stdin after the install, and the row passes", () => {
    assert.deepEqual(state().exit, { code: 0, signal: null }, state().output)
    assert.equal(state().sentClient, `${JSON.stringify({ client_id: FAKE_CLIENT_ID, client_secret: FAKE_CLIENT_SECRET })}\n`)
    const row = rows().find((candidate) => candidate.check === "Google OAuth client file of File storage written with mode 600")
    assert.equal(row?.status, "PASS", JSON.stringify(row))
    assert.match(row?.evidence ?? "", /^\/tmp\/fake-dest\/x-editor-user-data\/google-oauth-client\.json, mode 600, \d+ bytes \(this Mac sent \d+\), client_id and client_secret keys present=true\. The values are not printed\.$/)
    const call = state().calls.find((entry) => entry.event === "oauth-client")
    assert.equal(call?.dirInCommand, true, "with --dest, the file goes below the test folder")
  })
  test("no output, no log file, and no summary holds the client id or the secret", () => {
    const logs = readAllFiles(state().logDir)
    assert.match(logs, /stdin: not logged \(it holds the Google OAuth client\)/)
    for (const value of [FAKE_CLIENT_SECRET, "harness-secret", FAKE_CLIENT_ID]) {
      assert.ok(!state().output.includes(value), `the output holds ${value}`)
      assert.ok(!logs.includes(value), `a log file holds ${value}`)
    }
  })
})

describeRun("the .env file has no Google OAuth client", { envFile: "no-client" }, ({ state, rows, kinds }) => {
  test("marks the row SKIP with the reason, sends nothing, and exits 0", () => {
    assert.deepEqual(state().exit, { code: 0, signal: null }, state().output)
    assert.ok(!kinds().includes("oauth-client"), JSON.stringify(kinds()))
    const row = rows().find((candidate) => candidate.check === "Google OAuth client file of File storage written with mode 600")
    assert.equal(row?.status, "SKIP")
    assert.match(row?.evidence ?? "", /has no X_EDITOR_GOOGLE_CLIENT_ID and X_EDITOR_GOOGLE_CLIENT_SECRET\. File storage stays off on fake-install-a until the file exists\.$/)
    // Unit 26B-fix, F3: the client row of the launch check is a SKIP too.
    const launchRow = rows().find((candidate) => candidate.check.startsWith("Installed app reads the Google OAuth client file"))
    assert.equal(launchRow?.status, "SKIP", JSON.stringify(launchRow))
    assert.match(state().output, /RESULT: \d+ passed, 0 failed, 2 skipped/)
  })
})

describeRun("the app runs, with no --restart", { running: true }, ({ state, rows, kinds }) => {
  test("skips the machine with a message that names --restart, and builds nothing", () => {
    assert.deepEqual(state().exit, { code: 0, signal: null }, state().output)
    const running = rows().find((row) => row.phase === "running")
    assert.equal(running?.status, "SKIP")
    assert.match(running?.evidence ?? "", /x-editor runs on fake-install-a \(pid 4242\).*--restart/)
    assert.ok(!kinds().includes("build") && !kinds().includes("install") && !kinds().includes("quit"), JSON.stringify(kinds()))
    assert.ok(rows().filter((row) => row.phase === "install").every((row) => row.status === "SKIP"))
  })
})

describeRun("the real app runs outside the --dest folder", { running: true, runningAppImage: "/home/fake/Applications/x-editor.AppImage" }, ({ state, rows, kinds }) => {
  test("installs into the test folder next to the running app, and quits nothing", () => {
    assert.deepEqual(state().exit, { code: 0, signal: null }, state().output)
    const running = rows().find((row) => row.phase === "running")
    assert.equal(running?.status, "PASS")
    assert.match(running?.evidence ?? "", /outside the --dest folder \(4242 \/tmp\/\.mount_x-ediFAKE\/x-editor, \/home\/fake\/Applications\/x-editor\.AppImage\), and the test install leaves it as it is/)
    assert.ok(kinds().includes("install") && !kinds().includes("quit") && !kinds().includes("start"), JSON.stringify(kinds()))
  })
})

describeRun("the app runs, with --restart", { running: true, extraArgs: ["--restart"] }, ({ state, rows, kinds }) => {
  test("quits the app, installs, and starts it again, in that order", () => {
    assert.deepEqual(state().exit, { code: 0, signal: null }, state().output)
    const order = kinds().filter((kind) => ["build", "quit", "install", "launch", "start"].includes(kind))
    // Unit 25A: the launch check runs before the real app starts again.
    assert.deepEqual(order, ["build", "quit", "install", "launch", "start"])
    assert.equal(rows().find((row) => row.check === "x-editor started again after the install")?.status, "PASS")
    assert.equal(rows().find((row) => row.check === "x-editor still does not run, or quits for --restart")?.status, "PASS")
  })
})

describeRun("Ctrl+C during the build", { buildMs: 120_000, interruptAt: "build" }, ({ state, rows, kinds }) => {
  test("exits 130, and installs nothing", () => {
    assert.deepEqual(state().exit, { code: 130, signal: null }, state().output)
    assert.ok(!kinds().includes("install"), JSON.stringify(kinds()))
    for (const row of rows().filter((candidate) => candidate.phase === "install")) {
      assert.deepEqual([row.status, row.evidence], ["SKIP", NOT_STARTED_EVIDENCE], JSON.stringify(row))
    }
    const interrupted = state().summary.rows.filter((row) => /^Run interrupted by /.test(row.check))
    assert.equal(interrupted.length, 1)
  })
})

const SANDBOX_CHECK = "Started like the desktop entry, with no --no-sandbox, and the Chromium sandbox is on"

describeRun("the launched app runs with the sandbox off, because AppRun added --no-sandbox", { launch: "sandbox-off" }, ({ state, rows }) => {
  test("marks the sandbox row WARN with the reason, counts it in the RESULT line, and exits 0", () => {
    assert.deepEqual(state().exit, { code: 0, signal: null }, state().output)
    const sandbox = rows().find((row) => row.check === SANDBOX_CHECK)
    assert.equal(sandbox?.status, "WARN")
    assert.match(sandbox?.evidence ?? "", /^WARN: the renderer runs without the Chromium sandbox\. The AppRun script of the AppImage added --no-sandbox, because the AppArmor restriction of unprivileged user namespaces is on \(kernel\.apparmor_restrict_unprivileged_userns=1\)/)
    assert.match(sandbox?.evidence ?? "", /--no-sandbox in a process command line=yes \(pid 7001 7002\), unprivileged user namespaces work=no, AppRun adds --no-sandbox when they do not=yes/)
    assert.match(sandbox?.evidence ?? "", /No usable sandbox/)
    const others = rows().filter((row) => row.phase === "launch" && row !== sandbox)
    assert.ok(others.every((row) => row.status === "PASS"), JSON.stringify(others))
    assert.match(state().output, /RESULT: \d+ passed, 0 failed, 0 skipped, 1 warning\n/)
    assert.equal(state().summary.totals.warnings, 1)
  })
})

describeRun("the launched app runs with the sandbox off for another reason", { launch: "sandbox-broken" }, ({ state, rows }) => {
  test("fails the sandbox row, and exits 1", () => {
    assert.deepEqual(state().exit, { code: 1, signal: null }, state().output)
    const sandbox = rows().find((row) => row.check === SANDBOX_CHECK)
    assert.equal(sandbox?.status, "FAIL")
    assert.match(sandbox?.evidence ?? "", /--no-sandbox in a process command line=no/)
    assert.match(sandbox?.evidence ?? "", /with seccomp mode 2 and a namespace of their own 0/)
    assert.match(state().output, /RESULT: \d+ passed, 1 failed, 0 skipped\n/)
  })
})

describeRun("the launched app shows no editor", { launch: "no-editor" }, ({ state, rows }) => {
  test("fails the start row with the probe error and the app output", () => {
    assert.deepEqual(state().exit, { code: 1, signal: null }, state().output)
    const start = rows().find((row) => row.check === "Installed app starts with a temporary profile, and the editor loads from the package")
    assert.equal(start?.status, "FAIL")
    assert.match(start?.evidence ?? "", /the probe failed at "first load"/)
    assert.match(start?.evidence ?? "", /the window did not open/)
    // The quit and the profile removal still pass: the check cleans up.
    assert.equal(rows().find((row) => row.check === "App quits after SIGTERM, leaves no process, and its temporary profile is removed")?.status, "PASS")
  })
})

// Unit 26B-fix, F3: install-fleet wrote the client file, but the app finds
// no client in its user data folder.
describeRun("the installed app finds no Google OAuth client file", { launch: "no-client-file" }, ({ state, rows }) => {
  test("fails the client row with the app log line, and exits 1", () => {
    assert.deepEqual(state().exit, { code: 1, signal: null }, state().output)
    const row = rows().find((candidate) => candidate.check.startsWith("Installed app reads the Google OAuth client file"))
    assert.equal(row?.status, "FAIL", JSON.stringify(row))
    assert.match(row?.evidence ?? "", /client file not found at .*File storage is off: This app has no Google OAuth client.*client source=\?/)
    assert.match(state().output, /RESULT: \d+ passed, 1 failed, 0 skipped/)
  })
})

const BUILD_CHECK = "Packaged app built from the clone"

describeRun("the first build fails with ENOTFOUND, and the retry passes", { build: "network-once" }, ({ state, rows, kinds }) => {
  test("builds two times, passes the build row with the retry named, and installs", () => {
    assert.deepEqual(state().exit, { code: 0, signal: null }, state().output)
    assert.equal(kinds().filter((kind) => kind === "build").length, 2)
    const build = rows().find((row) => row.check === BUILD_CHECK)
    assert.equal(build?.status, "PASS")
    assert.match(build?.evidence ?? "", /^PASS after 1 retry: ENOTFOUND github\.com\. /)
    assert.ok(kinds().includes("install"), JSON.stringify(kinds()))
    assert.match(state().output, /ENOTFOUND github\.com, a network error\. One retry in/)
  })
})

describeRun("both builds fail with ENOTFOUND", { build: "network-always" }, ({ state, rows, kinds }) => {
  test("builds two times, fails the build row with the retry named, and installs nothing", () => {
    assert.deepEqual(state().exit, { code: 1, signal: null }, state().output)
    assert.equal(kinds().filter((kind) => kind === "build").length, 2)
    const build = rows().find((row) => row.check === BUILD_CHECK)
    assert.equal(build?.status, "FAIL")
    assert.match(build?.evidence ?? "", /^failed after 1 retry, the first try failed with ENOTFOUND github\.com\. exit 42/)
    assert.ok(!kinds().includes("install"), JSON.stringify(kinds()))
  })
})

describeRun("the build fails with an error that is not a network error", { build: "compile-error" }, ({ state, rows, kinds }) => {
  test("builds one time only, and fails the build row with no retry", () => {
    assert.deepEqual(state().exit, { code: 1, signal: null }, state().output)
    assert.equal(kinds().filter((kind) => kind === "build").length, 1)
    const build = rows().find((row) => row.check === BUILD_CHECK)
    assert.equal(build?.status, "FAIL")
    assert.doesNotMatch(build?.evidence ?? "", /retry/)
    assert.match(build?.evidence ?? "", /error TS1005/)
  })
})

// Unit 29A: the default app for .md files on Ubuntu.
describeRun("an install with no --dest, and another app stays the default", { dest: false }, ({ state, rows }) => {
  test("sends the guard that can write the default, and passes the row with the default before and after", () => {
    assert.deepEqual(state().exit, { code: 0, signal: null }, state().output)
    const call = state().calls.find((entry) => entry.event === "install-script")
    assert.deepEqual([call?.readsDefault, call?.writesDefault], [true, true])
    const row = rows().find((candidate) => candidate.check === MIME_DEFAULT_CHECK)
    assert.equal(row?.status, "PASS", JSON.stringify(row))
    assert.equal(row?.evidence, "default for text/markdown before org.gnome.TextEditor.desktop, after the install org.gnome.TextEditor.desktop.")
  })
})

describeRun("an install with no --dest, and x-editor took the default", { dest: false, mime: "taken" }, ({ state, rows }) => {
  test("puts the old default back, and the row passes and names it", () => {
    assert.deepEqual(state().exit, { code: 0, signal: null }, state().output)
    const row = rows().find((candidate) => candidate.check === MIME_DEFAULT_CHECK)
    assert.equal(row?.status, "PASS", JSON.stringify(row))
    assert.equal(row?.evidence, "default for text/markdown before org.gnome.TextEditor.desktop, after the install x-editor.desktop, put back with xdg-mime default org.gnome.TextEditor.desktop text/markdown, now org.gnome.TextEditor.desktop.")
  })
})

describeRun("no app was the default before the install", { dest: false, mime: "none" }, ({ state, rows }) => {
  test("writes no default, marks the row WARN, and exits 0", () => {
    assert.deepEqual(state().exit, { code: 0, signal: null }, state().output)
    const row = rows().find((candidate) => candidate.check === MIME_DEFAULT_CHECK)
    assert.equal(row?.status, "WARN", JSON.stringify(row))
    assert.match(row?.evidence ?? "", /^WARN: default for text\/markdown before \(none\), after the install x-editor\.desktop\. No app was the default before, so the install wrote no default/)
    assert.match(state().output, /RESULT: \d+ passed, 0 failed, 0 skipped, 1 warning\n/)
  })
})

describeRun("the machine has no xdg-mime", { mime: "no-xdg-mime" }, ({ state, rows }) => {
  test("marks the row SKIP with the reason, and exits 0", () => {
    assert.deepEqual(state().exit, { code: 0, signal: null }, state().output)
    const row = rows().find((candidate) => candidate.check === MIME_DEFAULT_CHECK)
    assert.equal(row?.status, "SKIP", JSON.stringify(row))
    assert.match(row?.evidence ?? "", /^xdg-mime is not installed on this machine/)
  })
})
