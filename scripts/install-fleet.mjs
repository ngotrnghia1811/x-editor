#!/usr/bin/env node
// `pnpm install-fleet` (Unit 24A, D5): one command on this Mac builds the
// packaged app from the current commit on each machine, and installs it
// there. The user asked, 2026-09-27: "with package app, is it easy to
// update?" This script is the answer: no code signing, no auto-update, one
// command.
//
// Phases, in order. Each check is one PASS, FAIL, or SKIP row:
// 1. Preflight: local git state and a `git bundle` of HEAD, then the
//    platform and a new temporary folder on every machine.
// 2. Running: a machine where the packaged app runs is skipped, unless
//    `--restart` asks to quit the app before the install and start it after.
//    Unit 26B: with `--dest`, only an app inside that folder counts, so a
//    test install runs next to the real app and never quits it.
// 3. Code sync: the bundle goes over scp (the same way as `verify-fleet`),
//    and a clone of it goes into the temporary folder. HEAD must match.
// 4. Build: `pnpm install --frozen-lockfile`, the editor, the desktop main
//    process, and electron-builder, on all machines at once. macOS builds an
//    unpacked `x-editor.app`, Ubuntu builds the AppImage. A build that fails
//    with ENOTFOUND, EAI_AGAIN, or ETIMEDOUT runs one more time after 10 s.
// 5. Install, one machine at a time: one backup of the replaced app, the
//    new app, and on Ubuntu a desktop entry with the icon. Unit 29A: on
//    Ubuntu, the install reads the default app for Markdown files before and
//    after the entry (`xdg-mime query default text/markdown`), and puts the
//    old default back when x-editor took it. With `--dest`, it only reads.
// 5b. Unit 26B, right after each install: the Google OAuth client of File
//    storage goes from the `.env` file of this Mac into
//    `google-oauth-client.json` in the user data folder of the app, with
//    mode 600. The two values travel on stdin only. The logs keep the
//    script and the command line, never the values. With `--dest`, the file
//    goes into `<dest>/x-editor-user-data/` instead, so a test install
//    never writes to the real user data folder. With no values in `.env`,
//    the row is SKIP and File storage stays off on that machine.
// 6. Launch check (Unit 25A), right after each install: the installed app
//    starts with a temporary profile, the editor loads with no console
//    error, no hub and no connection to port 17017 shows, and on Ubuntu the
//    app starts from the desktop entry with the Chromium sandbox on (a WARN
//    row when the AppRun script of the AppImage turned it off). Then
//    SIGTERM quits it, and the profile goes. With --restart, the check runs
//    before the real app starts again.
// 7. Cleanup: the temporary folder goes, with the clone, `node_modules`, and
//    the build output in it.
//
// The install never touches the Electron user data folder, and never
// changes the app id or the product name, so the documents of the earlier
// install stay. A failure on one machine never stops the others. Ctrl+C
// stops the running steps and runs the cleanup to its end, the same rules
// as `verify-fleet.mjs`. The pure parts live in `lib/install-core.mjs`, with
// tests in `packages/hub/tests/install-core.test.ts`.
import { spawn } from "node:child_process"
import { createHash } from "node:crypto"
import { existsSync } from "node:fs"
import { appendFile, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { fileURLToPath } from "node:url"
import {
  buildEnvExports,
  buildSyncScript,
  createHostTracker,
  describeFailure,
  folderTimestamp,
  formatResultLine,
  formatResultsTable,
  formatSeconds,
  LOCAL_HOST,
  NOT_STARTED_EVIDENCE,
  parseKeyValueLines,
  parseSyncOutput,
  pickGuiEnvironment,
  quoteForShell,
  reasonNotToStart,
  redactSecrets,
  REMOTE_PREAMBLE,
  resolveCheckRow,
  summarizeRows,
  uncommittedCodePaths,
} from "./lib/fleet-core.mjs"
import { parseProbeLine } from "./lib/appimage-core.mjs"
import {
  buildInstallBuildScript,
  buildInstallCleanupScript,
  buildInstallScript,
  buildLaunchCheckScript,
  buildQuitScript,
  buildRetryReason,
  buildOAuthClientInstallScript,
  buildOAuthClientJson,
  buildStartScript,
  decideRunningAction,
  evaluateBackup,
  evaluateDesktopEntryInstall,
  evaluateMimeDefault,
  MIME_DEFAULT_CHECK,
  evaluateInstall,
  evaluateLaunchCheck,
  INSTALL_PHASE_DEPENDENCIES,
  INSTALL_PREFLIGHT_SCRIPT,
  INSTALL_USAGE_TEXT,
  installPlan,
  launchCheckNames,
  NETWORK_RETRY_DELAY_MS,
  OAUTH_CLIENT_CHECK,
  oauthClientDirExpr,
  oauthClientFromEnvText,
  evaluateOAuthClientInstall,
  parseBuildLines,
  parseInstallArgs,
  parseRunningAppImages,
  parseRunningLines,
  QUIT_LIMIT_SECONDS,
  QUIT_SAMPLE_FILE_NAME,
  readAppLogCopy,
  readQuitSampleCopy,
  RUNNING_PROBE_SCRIPT,
  sandboxNote,
} from "./lib/install-core.mjs"

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const REPO_ROOT = path.resolve(__dirname, "..")
const ICON_FILE = path.join(REPO_ROOT, "packages/desktop/build-resources/icon.png")

// The same SSH options as `verify-fleet.mjs`.
const SSH_OPTIONS = ["-o", "BatchMode=yes", "-o", "ConnectTimeout=10", "-o", "ServerAliveInterval=15", "-o", "ServerAliveCountMax=4"]

const QUICK_MS = 60_000
const TRANSFER_MS = 5 * 60_000
const BUILD_MS = 40 * 60_000
const INSTALL_MS = 5 * 60_000
// Unit 25A: the start, the probe (at most 60 s), and the quit (at most 30 s
// on the clock, Fix A, with a 3 s stack sample on macOS).
const LAUNCH_MS = 3 * 60_000
const PROGRESS_EVERY_MS = 30_000
// v1.0: the wait before the one retry of a build after a network error.
// `X_EDITOR_INSTALL_RETRY_DELAY_MS` exists for the harness only
// (`scripts/test/install-fleet.test.mjs`), so its runs stay fast.
const RETRY_DELAY_MS = readRetryDelay(process.env.X_EDITOR_INSTALL_RETRY_DELAY_MS)
// Unit 26B: the `.env` file with the Google OAuth client.
// `X_EDITOR_INSTALL_ENV_FILE` exists for the harness only, so its runs
// never read the real `.env` file of this Mac.
const ENV_FILE = process.env.X_EDITOR_INSTALL_ENV_FILE ?? path.join(REPO_ROOT, ".env")

function readRetryDelay(text) {
  const value = Number.parseInt(text ?? "", 10)
  return Number.isFinite(value) && value >= 0 ? value : NETWORK_RETRY_DELAY_MS
}

// ---------------------------------------------------------------------------
// Rows and logs
// ---------------------------------------------------------------------------

function createRun(args) {
  const startedAt = new Date()
  const logDir = path.resolve(args.out ?? path.join(REPO_ROOT, ".fleet-logs", `${folderTimestamp(startedAt)}-install`))
  return {
    args,
    hosts: [...args.hosts],
    startedAt: startedAt.toISOString(),
    logDir,
    trackers: Object.fromEntries(args.hosts.map((host) => [host, createHostTracker(host, INSTALL_PHASE_DEPENDENCIES)])),
    localTracker: createHostTracker(LOCAL_HOST, { preflight: [] }),
    rows: [],
    notes: [],
    facts: Object.fromEntries(args.hosts.map((host) => [host, {}])),
    hostTmp: {},
    plans: {},
    builds: {},
    running: {},
    transcript: [],
    children: new Set(),
    localTmp: null,
    bundlePath: null,
    interrupted: false,
    stopSignal: null,
    cleaningUp: false,
  }
}

function say(run, text = "") {
  const clean = redactSecrets(text)
  console.log(clean)
  run.transcript.push(clean)
}

function trackerOf(run, host) {
  return run.trackers[host] ?? (host === LOCAL_HOST ? run.localTracker : null)
}

function addRow(run, host, phase, check, status, evidence, processes = []) {
  const resolved = resolveCheckRow({ status, evidence, processStates: processes.map((result) => result.runState) })
  const row = { host, phase, check, status: resolved.status, evidence: redactSecrets(resolved.evidence) }
  run.rows.push(row)
  trackerOf(run, host)?.record(phase, row.status)
  say(run, `[${host}] ${row.status} ${check}: ${row.evidence}`)
  return row
}

function skipIfBlocked(run, host, phase, checks) {
  const reason = reasonNotToStart({ stopped: run.interrupted, blockedReason: run.trackers[host].blockedReason(phase) })
  if (reason === null) return false
  for (const check of checks) addRow(run, host, phase, check, "SKIP", reason)
  return true
}

async function appendLog(run, host, phase, text) {
  const folder = path.join(run.logDir, host)
  await mkdir(folder, { recursive: true })
  await appendFile(path.join(folder, `${phase}.log`), redactSecrets(text), "utf-8")
}

// ---------------------------------------------------------------------------
// Processes, the same rules as `runProcess` of `verify-fleet.mjs`
// ---------------------------------------------------------------------------

// Unit 26B: `logInput: false` keeps stdin out of the log, for the Google
// OAuth client.
function runProcess(run, { host, phase, label, command, args, cwd, input, timeoutMs, detached = false, logInput = true }) {
  const startedAt = new Date()
  if (run.interrupted) {
    return Promise.resolve({ code: null, signal: null, stdout: "", stderr: "not started: the run was interrupted", timedOut: false, durationMs: 0, runState: "not-started" })
  }
  return new Promise((resolve) => {
    const child = spawn(command, args, { cwd, stdio: ["pipe", "pipe", "pipe"], detached })
    run.children.add(child)
    let stdout = ""
    let stderr = ""
    let timedOut = false
    child.stdout.on("data", (chunk) => {
      stdout += chunk.toString()
    })
    child.stderr.on("data", (chunk) => {
      stderr += chunk.toString()
    })
    child.stdin.on("error", () => {
      // The process can exit before it reads all of stdin. The exit code
      // reports that.
    })
    if (input !== undefined) child.stdin.end(input)
    else child.stdin.end()
    const timer = setTimeout(() => {
      timedOut = true
      child.kill("SIGKILL")
    }, timeoutMs)
    const progress = setInterval(() => {
      say(run, `[${host}] ${label}: still running, ${formatSeconds(Date.now() - startedAt.getTime())} so far`)
    }, PROGRESS_EVERY_MS)
    let finished = false
    const finish = async (code, signal, spawnError) => {
      if (finished) return
      finished = true
      const runState = run.interrupted ? "interrupted" : "finished"
      clearTimeout(timer)
      clearInterval(progress)
      run.children.delete(child)
      const endedAt = new Date()
      const durationMs = endedAt.getTime() - startedAt.getTime()
      if (spawnError) stderr += `\n${spawnError}`
      const header = [
        `===== ${label} =====`,
        `command: ${[command, ...args].join(" ")}`,
        input === undefined ? null : logInput ? `script on stdin:\n${input}\n----- end of script -----` : "stdin: not logged (it holds the Google OAuth client)",
        `started: ${startedAt.toISOString()}`,
        `ended: ${endedAt.toISOString()} (${formatSeconds(durationMs)})`,
        `exit code: ${code ?? "none"}${signal ? `, signal ${signal}` : ""}${timedOut ? `, killed after the ${formatSeconds(timeoutMs)} timeout` : ""}`,
        "----- stdout -----",
        stdout,
        "----- stderr -----",
        stderr,
        "",
      ]
        .filter((line) => line !== null)
        .join("\n")
      await appendLog(run, host, phase, `${header}\n`).catch((error) => {
        console.error(`[install] could not write the ${host} ${phase} log: ${describeFailure(error)}`)
      })
      resolve({ code, signal, stdout, stderr, timedOut, durationMs, runState })
    }
    child.once("error", (error) => void finish(null, null, describeFailure(error)))
    child.once("close", (code, signal) => void finish(code, signal, null))
  })
}

// Runs a script with `bash -s` on one machine: over SSH for a remote host,
// or here for this Mac. WHY one path for both: every step is the same
// script on every machine, so this Mac installs the same way as the others.
function runScript(run, host, phase, label, script, timeoutMs, { detached = false } = {}) {
  const input = `${REMOTE_PREAMBLE}\n${script}\n`
  if (host === LOCAL_HOST) return runProcess(run, { host, phase, label, command: "bash", args: ["-s"], cwd: REPO_ROOT, input, timeoutMs, detached })
  return runProcess(run, { host, phase, label, command: "ssh", args: [...SSH_OPTIONS, host, "bash -s"], input, timeoutMs, detached })
}

function lastLines(text, count = 6) {
  return String(text).trim().split(/\r?\n/).slice(-count).join(" / ")
}

function processEvidence(result) {
  if (result.timedOut) return `killed after the timeout (${formatSeconds(result.durationMs)}). Last output: ${lastLines(result.stdout + result.stderr)}`
  return `exit ${result.code ?? "none"}${result.signal ? ` (signal ${result.signal})` : ""} in ${formatSeconds(result.durationMs)}. Last output: ${lastLines(result.stderr || result.stdout)}`
}

// The PID of the step's `bash` goes into the temporary folder, so the
// cleanup can stop that process group after a Ctrl+C.
function pidFileLine(run, host, name) {
  const tmp = run.hostTmp[host]
  if (!tmp) return ":"
  return `echo $$ > ${quoteForShell(`${tmp}/${name}.pid`)}\ntrap ${quoteForShell(`rm -f '${tmp}/${name}.pid'`)} EXIT`
}

// ---------------------------------------------------------------------------
// Phases
// ---------------------------------------------------------------------------

async function localPreflight(run) {
  const head = await runProcess(run, { host: LOCAL_HOST, phase: "preflight", label: "git rev-parse HEAD", command: "git", args: ["rev-parse", "HEAD"], cwd: REPO_ROOT, timeoutMs: QUICK_MS })
  const branch = await runProcess(run, { host: LOCAL_HOST, phase: "preflight", label: "git rev-parse --abbrev-ref HEAD", command: "git", args: ["rev-parse", "--abbrev-ref", "HEAD"], cwd: REPO_ROOT, timeoutMs: QUICK_MS })
  const origin = await runProcess(run, { host: LOCAL_HOST, phase: "preflight", label: "git remote get-url origin", command: "git", args: ["remote", "get-url", "origin"], cwd: REPO_ROOT, timeoutMs: QUICK_MS })
  const status = await runProcess(run, { host: LOCAL_HOST, phase: "preflight", label: "git status --porcelain", command: "git", args: ["status", "--porcelain"], cwd: REPO_ROOT, timeoutMs: QUICK_MS })
  run.localHead = head.stdout.trim()
  run.branch = branch.stdout.trim()
  run.originUrl = origin.stdout.trim()
  const gitOk = head.code === 0 && /^[0-9a-f]{40}$/.test(run.localHead) && branch.code === 0 && run.branch !== "HEAD"
  const edits = uncommittedCodePaths(status.stdout)
  let evidence = `HEAD ${run.localHead} on ${run.branch}`
  if (edits.length > 0) {
    evidence += `. WARNING: uncommitted edits under packages/ or scripts/ are not in the build: ${edits.join(", ")}`
    run.notes.push(`Uncommitted edits under packages/ or scripts/ are not in the build: ${edits.join(", ")}`)
  }
  addRow(run, LOCAL_HOST, "preflight", "Local git state", gitOk ? "PASS" : "FAIL", gitOk ? evidence : `git failed: ${processEvidence(head)}`, [head, branch, origin, status])
  if (!gitOk) return false
  run.bundlePath = path.join(run.localTmp, "x-editor.bundle")
  const bundle = await runProcess(run, { host: LOCAL_HOST, phase: "preflight", label: "git bundle create", command: "git", args: ["bundle", "create", run.bundlePath, "HEAD", run.branch], cwd: REPO_ROOT, timeoutMs: TRANSFER_MS })
  const ok = bundle.code === 0 && existsSync(run.bundlePath)
  addRow(run, LOCAL_HOST, "preflight", "Git bundle of HEAD", ok ? "PASS" : "FAIL", ok ? `bundle of ${run.branch} at ${run.localHead}` : processEvidence(bundle), [bundle])
  return ok
}

async function hostPreflight(run, host, localOk) {
  const check = host === LOCAL_HOST ? "This Mac: platform read, temporary folder made" : "SSH reachable, platform read, temporary folder made"
  if (!localOk) {
    addRow(run, host, "preflight", check, "SKIP", run.interrupted ? NOT_STARTED_EVIDENCE : "skipped: the local git state or the git bundle failed")
    return
  }
  const result = await runScript(run, host, "preflight", "platform and a temporary folder", INSTALL_PREFLIGHT_SCRIPT, QUICK_MS)
  const values = parseKeyValueLines(result.stdout)
  if (values["INSTALL_TMP"]) run.hostTmp[host] = values["INSTALL_TMP"]
  const plan = installPlan({ unameS: values["UNAME_S"], dest: run.args.dest })
  if (plan) run.plans[host] = plan
  Object.assign(run.facts[host], {
    os: values["OS_VERSION"] ?? null,
    arch: values["UNAME_M"] ?? null,
    node: values["NODE_VERSION"] ?? null,
    pnpm: values["PNPM_VERSION"] ?? null,
    target: plan ? `${plan.folder}/${plan.appName}` : null,
  })
  const ok = result.code === 0 && Boolean(run.hostTmp[host]) && plan !== null && values["NODE_VERSION"] !== "MISSING" && values["PNPM_VERSION"] !== "MISSING"
  addRow(
    run,
    host,
    "preflight",
    check,
    ok ? "PASS" : "FAIL",
    result.code === 0
      ? `${values["OS_VERSION"]}, ${values["UNAME_S"]} ${values["UNAME_M"]}, node ${values["NODE_VERSION"]}, pnpm ${values["PNPM_VERSION"]}, build folder ${run.hostTmp[host]}, target ${plan ? `${plan.folder}/${plan.appName}` : `none: unknown platform "${values["UNAME_S"]}"`}`
      : `${host === LOCAL_HOST ? "bash" : `ssh ${host}`} failed: ${processEvidence(result)}`,
    [result],
  )
}

async function probeRunning(run, host) {
  const result = await runScript(run, host, "running", "find a running x-editor", RUNNING_PROBE_SCRIPT, QUICK_MS)
  return { result, running: parseRunningLines(result.stdout), appImages: parseRunningAppImages(result.stdout), ok: result.code === 0 && result.stdout.includes("RUNNING_PROBE=1") }
}

async function runningCheck(run, host) {
  const check = "x-editor is not running, or --restart handles it"
  if (skipIfBlocked(run, host, "running", [check])) return
  const probe = await probeRunning(run, host)
  if (!probe.ok) {
    addRow(run, host, "running", check, "FAIL", `the process probe failed: ${processEvidence(probe.result)}`, [probe.result])
    return
  }
  const decision = decideRunningAction({ host, running: probe.running, restart: run.args.restart, dest: run.args.dest, appImages: probe.appImages })
  run.running[host] = decision.action
  const detail = probe.running.map((entry) => `${entry.pid} ${entry.command}`).join("; ")
  addRow(run, host, "running", check, decision.action === "skip" ? "SKIP" : "PASS", `${decision.message}${detail ? `. Processes: ${detail}` : ""}`, [probe.result])
}

async function syncCode(run, host) {
  const checks = host === LOCAL_HOST ? ["Clone of the bundle in the build folder, HEAD matches"] : ["Bundle copied over scp", "Clone of the bundle in the build folder, HEAD matches"]
  if (skipIfBlocked(run, host, "sync", checks)) return
  const tmp = run.hostTmp[host]
  let bundle = run.bundlePath
  if (host !== LOCAL_HOST) {
    bundle = `${tmp}/x-editor.bundle`
    const copy = await runProcess(run, { host, phase: "sync", label: "scp the bundle", command: "scp", args: [...SSH_OPTIONS.slice(0, 4), "-q", run.bundlePath, `${host}:${bundle}`], timeoutMs: TRANSFER_MS })
    addRow(run, host, "sync", checks[0], copy.code === 0 ? "PASS" : "FAIL", copy.code === 0 ? `copied to ${bundle} in ${formatSeconds(copy.durationMs)}` : processEvidence(copy), [copy])
    if (copy.code !== 0) {
      addRow(run, host, "sync", checks[1], "SKIP", "skipped: the copy failed", [copy])
      return
    }
  }
  const script = buildSyncScript({ repoPath: `${tmp}/repo`, bundlePath: bundle, branch: run.branch, originUrl: run.originUrl || "https://invalid.example/x-editor.git" })
  const result = await runScript(run, host, "sync", "clone the bundle", script, TRANSFER_MS)
  const sync = parseSyncOutput(result.stdout, result.code)
  const matches = result.code === 0 && sync.action === "cloned" && sync.remoteHead === run.localHead
  run.facts[host].commit = sync.remoteHead
  addRow(run, host, "sync", checks.at(-1), matches ? "PASS" : "FAIL", result.code === 0 ? `${sync.action} into ${tmp}/repo, HEAD ${sync.remoteHead}, this Mac ${run.localHead}` : processEvidence(result), [result])
}

async function buildApp(run, host) {
  const check = "Packaged app built from the clone"
  if (skipIfBlocked(run, host, "build", [check])) return
  const plan = run.plans[host]
  const tmp = run.hostTmp[host]
  const script = [pidFileLine(run, host, "build"), buildInstallBuildScript({ repo: `${tmp}/repo`, platform: plan.platform, arch: run.facts[host].arch })].join("\n")
  const label = plan.platform === "mac" ? "build x-editor.app" : "build the AppImage"
  let result = await runScript(run, host, "build", label, script, BUILD_MS)
  // v1.0: one retry after a network error (`buildRetryReason`).
  const retry = buildRetryReason({ code: result.code, timedOut: result.timedOut, interrupted: run.interrupted, output: `${result.stdout}\n${result.stderr}`, attempt: 1 })
  if (retry !== null) {
    say(run, `[${host}] ${label}: ${retry}, a network error. One retry in ${formatSeconds(RETRY_DELAY_MS)}.`)
    await waitUnlessStopped(run, RETRY_DELAY_MS)
    result = await runScript(run, host, "build", `${label}, retry after ${retry}`, script, BUILD_MS)
  }
  const build = parseBuildLines(parseKeyValueLines(result.stdout))
  run.builds[host] = build
  const ok = result.code === 0 && build.path !== null && (plan.platform === "mac" ? build.bundleId !== null : build.sha256 !== null)
  const facts = plan.platform === "mac" ? `bundle id ${build.bundleId}, name ${build.name}, version ${build.version}` : `sha256 ${build.sha256}`
  const retryNote = retry === null ? "" : ok ? `PASS after 1 retry: ${retry}. ` : `failed after 1 retry, the first try failed with ${retry}. `
  if (retry !== null) run.notes.push(`${host}: the build retried one time after ${retry}. The retry ${ok ? "passed" : "failed"}.`)
  addRow(run, host, "build", check, ok ? "PASS" : "FAIL", `${retryNote}${ok ? `${build.path}, ${build.bytes === null ? "?" : `${(build.bytes / 1_000_000).toFixed(1)} MB`}, ${facts}, built in ${formatSeconds(result.durationMs)}` : processEvidence(result)}`, [result])
}

// Waits `ms`, or less when the user stops the run.
async function waitUnlessStopped(run, ms) {
  const until = Date.now() + ms
  while (!run.interrupted && Date.now() < until) await new Promise((resolve) => setTimeout(resolve, Math.min(200, until - Date.now())))
}

async function installApp(run, host, iconSha256) {
  const plan = run.plans[host]
  const checks = [
    "x-editor still does not run, or quits for --restart",
    "One backup of the replaced app",
    "Installed app matches the build, with the same app id and product name",
    ...(plan?.platform === "linux" ? ["Desktop entry and icon written, the entry starts the installed AppImage and offers it for Markdown files", MIME_DEFAULT_CHECK] : []),
    OAUTH_CLIENT_CHECK,
  ]
  if (skipIfBlocked(run, host, "install", checks)) {
    // Unit 25A: the launch check shows as skipped too, with the same reason.
    skipIfBlocked(run, host, "launch", launchCheckNames(plan?.platform ?? "mac"))
    return
  }
  // The app can start during the build, so the check runs again here.
  const probe = await probeRunning(run, host)
  const decision = decideRunningAction({ host, running: probe.running, restart: run.args.restart, dest: run.args.dest, appImages: probe.appImages })
  let guiExports = ""
  if (decision.action === "skip" || !probe.ok) {
    addRow(run, host, "install", checks[0], probe.ok ? "SKIP" : "FAIL", probe.ok ? decision.message : `the process probe failed: ${processEvidence(probe.result)}`, [probe.result])
    for (const check of checks.slice(1)) addRow(run, host, "install", check, "SKIP", "skipped: x-editor runs on this machine")
    for (const check of launchCheckNames(plan.platform)) addRow(run, host, "launch", check, "SKIP", "skipped: nothing was installed")
    return
  }
  if (decision.action === "restart") {
    run.running[host] = "restart"
    if (plan.platform === "linux") guiExports = await readGuiExports(run, host)
    const quit = await runScript(run, host, "install", "quit x-editor with SIGTERM", buildQuitScript({ pids: probe.running.map((entry) => entry.pid) }), QUICK_MS)
    const left = parseKeyValueLines(quit.stdout)["STILL_RUNNING"] ?? "?"
    const quitOk = quit.code === 0 && left === ""
    addRow(run, host, "install", checks[0], quitOk ? "PASS" : "FAIL", quitOk ? `x-editor quit after SIGTERM (pid ${probe.running.map((entry) => entry.pid).join(", ")})` : `x-editor still runs after ${QUIT_LIMIT_SECONDS} s (pid ${left}), so nothing was installed. Quit it by hand. ${processEvidence(quit)}`, [quit])
    if (!quitOk) {
      for (const check of checks.slice(1)) addRow(run, host, "install", check, "SKIP", "skipped: x-editor did not quit")
      for (const check of launchCheckNames(plan.platform)) addRow(run, host, "launch", check, "SKIP", "skipped: nothing was installed")
      return
    }
  } else {
    addRow(run, host, "install", checks[0], "PASS", decision.message, [probe.result])
  }
  const build = run.builds[host]
  const script = [pidFileLine(run, host, "install"), buildInstallScript({ plan, builtPath: build.path, iconSource: build.iconSource ?? "" })].join("\n")
  const result = await runScript(run, host, "install", `install into ${plan.folder}`, script, INSTALL_MS)
  const values = parseKeyValueLines(result.stdout)
  if (result.code !== 0) {
    addRow(run, host, "install", checks[1], values["BACKUP_MADE"] ? "PASS" : "FAIL", values["BACKUP_MADE"] ? evaluateBackup(values).evidence : processEvidence(result), [result])
    addRow(run, host, "install", checks[2], "FAIL", `${values["RESTORED_PREVIOUS"] === "yes" ? "the earlier app was put back. " : ""}${processEvidence(result)}`, [result])
    if (plan.platform === "linux") {
      addRow(run, host, "install", checks[3], "SKIP", "skipped: the install failed", [result])
      addRow(run, host, "install", MIME_DEFAULT_CHECK, "SKIP", "skipped: the install failed", [result])
    }
    addRow(run, host, "install", OAUTH_CLIENT_CHECK, "SKIP", "skipped: the install failed", [result])
    for (const check of launchCheckNames(plan.platform)) addRow(run, host, "launch", check, "SKIP", "skipped: the install failed")
    return
  }
  const backup = evaluateBackup(values)
  addRow(run, host, "install", backup.check, backup.status, backup.evidence, [result])
  const installed = evaluateInstall(values, build, plan)
  addRow(run, host, "install", installed.check, installed.status, installed.evidence, [result])
  run.facts[host].installed = values["INSTALLED_PATH"] ?? null
  if (plan.platform === "linux") {
    const entry = evaluateDesktopEntryInstall(result.stdout, values, { expectedIconSha256: iconSha256 })
    addRow(run, host, "install", entry.check, entry.status, entry.evidence, [result])
    // Unit 29A: the default app for Markdown files stays as it was.
    const mimeDefault = evaluateMimeDefault(values)
    addRow(run, host, "install", mimeDefault.check, mimeDefault.status, mimeDefault.evidence, [result])
    const note = sandboxNote(values, host)
    if (note) {
      run.notes.push(note)
      say(run, note)
    }
  }
  const clientStatus = await installOAuthClient(run, host, plan)
  // Unit 25A: the check runs before the real app starts again.
  if (plan.platform === "linux" && guiExports === "") guiExports = await readGuiExports(run, host)
  await launchCheck(run, host, plan, guiExports, clientStatus)
  if (decision.action === "restart") await restartApp(run, host, plan, guiExports)
}

// Unit 26B: reads the Google OAuth client from the `.env` file of this Mac.
// Null with a reason when the file or a value is missing.
async function readOAuthClient() {
  let text
  try {
    text = await readFile(ENV_FILE, "utf-8")
  } catch (error) {
    return { client: null, reason: error?.code === "ENOENT" ? `${ENV_FILE} does not exist` : `${ENV_FILE} could not be read (${error?.code ?? "unknown error"})` }
  }
  const client = oauthClientFromEnvText(text)
  return client ? { client, reason: null } : { client: null, reason: `${ENV_FILE} has no X_EDITOR_GOOGLE_CLIENT_ID and X_EDITOR_GOOGLE_CLIENT_SECRET` }
}

// Unit 26B: writes `google-oauth-client.json` on one machine. The JSON goes
// on stdin, with `logInput: false`. The script goes in the command line, so
// stdin carries the JSON only. Unit 26B-fix: resolves the status of the
// row, for the client row of the launch check.
async function installOAuthClient(run, host, plan) {
  if (skipIfBlocked(run, host, "install", [OAUTH_CLIENT_CHECK])) return "SKIP"
  const { client, reason } = await readOAuthClient()
  if (!client) {
    addRow(run, host, "install", OAUTH_CLIENT_CHECK, "SKIP", `skipped: ${reason}. File storage stays off on ${host} until the file exists.`)
    return "SKIP"
  }
  const json = buildOAuthClientJson(client)
  const script = buildOAuthClientInstallScript({ dirExpr: oauthClientDirExpr({ platform: plan.platform, dest: run.args.dest }) })
  const label = "write the Google OAuth client file from stdin"
  const result =
    host === LOCAL_HOST
      ? await runProcess(run, { host, phase: "install", label, command: "bash", args: ["-c", `${REMOTE_PREAMBLE}\n${script}`], cwd: REPO_ROOT, input: json, timeoutMs: QUICK_MS, logInput: false })
      : await runProcess(run, { host, phase: "install", label, command: "ssh", args: [...SSH_OPTIONS, host, `bash -c ${quoteForShell(`${REMOTE_PREAMBLE}\n${script}`)}`], input: json, timeoutMs: QUICK_MS, logInput: false })
  if (result.code !== 0) {
    addRow(run, host, "install", OAUTH_CLIENT_CHECK, "FAIL", processEvidence(result), [result])
    return "FAIL"
  }
  const row = evaluateOAuthClientInstall(parseKeyValueLines(result.stdout), Buffer.byteLength(json, "utf-8"))
  addRow(run, host, "install", row.check, row.status, row.evidence, [result])
  return row.status
}

// Unit 25A: starts the installed app with a temporary profile and checks it
// (`buildLaunchCheckScript` of `lib/install-core.mjs` names each rule and
// why). The probe runs from the clone in the build folder of this run.
// Unit 26B-fix, F3: the check also copies the OAuth client file into the
// temporary profile and proves that the installed app reads it.
async function launchCheck(run, host, plan, guiExports, clientStatus) {
  const checks = launchCheckNames(plan.platform)
  if (skipIfBlocked(run, host, "launch", checks)) return
  const clientDirExpr = oauthClientDirExpr({ platform: plan.platform, dest: run.args.dest })
  const script = [pidFileLine(run, host, "launch"), buildLaunchCheckScript({ plan, tmp: run.hostTmp[host], guiExports, clientDirExpr })].join("\n")
  const result = await runScript(run, host, "launch", "start the installed app with a temporary profile, check it, and quit it", script, LAUNCH_MS)
  const values = parseKeyValueLines(result.stdout)
  if (values["LAUNCH_CHECK"] !== "1" || values["APP_PID"] === undefined) {
    for (const check of checks) addRow(run, host, "launch", check, "FAIL", `the app did not start: ${values["LAUNCH_ERROR"] ?? processEvidence(result)}`, [result])
    return
  }
  // The copy of the app log after a slow quit or no quit, in the log folder
  // of the machine. The temporary profile with the app log is gone by now.
  const appLog = readAppLogCopy(result.stdout)
  if (appLog !== null) {
    await mkdir(path.join(run.logDir, host), { recursive: true })
    await writeFile(path.join(run.logDir, host, "app.log"), redactSecrets(appLog), "utf-8")
  }
  // Fix A: the stack sample of the main process after a slow quit on macOS,
  // next to the copy of the app log.
  const sample = readQuitSampleCopy(result.stdout)
  if (sample !== null) {
    await mkdir(path.join(run.logDir, host), { recursive: true })
    await writeFile(path.join(run.logDir, host, QUIT_SAMPLE_FILE_NAME), redactSecrets(sample), "utf-8")
  }
  for (const row of evaluateLaunchCheck({ stdout: result.stdout, values, probe: parseProbeLine(result.stdout), platform: plan.platform, clientExpected: clientStatus !== "SKIP" })) {
    addRow(run, host, "launch", row.check, row.status, row.evidence, [result])
  }
}

// The graphical session of the logged-in user on Ubuntu, the same probe as
// `verify-fleet.mjs`, so the app starts on that screen.
async function readGuiExports(run, host) {
  const probe = await runScript(run, host, "install", "graphical session probe", "systemctl --user show-environment 2>/dev/null; :", QUICK_MS)
  return buildEnvExports(pickGuiEnvironment(probe.stdout))
}

async function restartApp(run, host, plan, guiExports) {
  const check = "x-editor started again after the install"
  if (skipIfBlocked(run, host, "restart", [check])) return
  const result = await runScript(run, host, "restart", "start x-editor", buildStartScript({ plan, guiExports }), QUICK_MS)
  const running = parseRunningLines(result.stdout)
  addRow(
    run,
    host,
    "restart",
    check,
    result.code === 0 && running.length > 0 ? "PASS" : "FAIL",
    running.length > 0 ? `runs again: ${running.map((entry) => `${entry.pid} ${entry.command}`).join("; ")}` : `no x-editor process 5 s after the start. ${processEvidence(result)}`,
    [result],
  )
}

// ---------------------------------------------------------------------------
// Cleanup and summary
// ---------------------------------------------------------------------------

async function cleanup(run) {
  run.cleaningUp = true
  for (const child of run.children) child.kill("SIGTERM")
  // WHY: the cleanup runs its own steps after a stop too, and `runProcess`
  // refuses new work while `interrupted` is set.
  const wasInterrupted = run.interrupted
  run.interrupted = false
  await Promise.all(
    run.hosts
      .filter((host) => run.hostTmp[host])
      .map(async (host) => {
        const tmp = run.hostTmp[host]
        const script = buildInstallCleanupScript({ tmp, targetExpr: run.plans[host]?.targetExpr ?? null })
        const result = await runScript(run, host, "cleanup", "stop the steps of this run and remove the build folder", script, QUICK_MS, { detached: true })
        const values = parseKeyValueLines(result.stdout)
        const extra = [result.stdout.includes("STOPPED_GROUP=") ? "stopped leftover step process groups" : null, values["REMOVED_STAGING"] ? `removed the unfinished copy ${values["REMOVED_STAGING"]}` : null].filter(Boolean)
        addRow(
          run,
          host,
          "cleanup",
          "Build folder removed (clone, node_modules, build output)",
          values["TMP_GONE"] === "yes" ? "PASS" : "FAIL",
          values["TMP_GONE"] === "yes" ? `removed ${tmp}${extra.length > 0 ? `; ${extra.join("; ")}` : ""}` : processEvidence(result),
        )
      }),
  )
  run.interrupted = wasInterrupted
  if (run.localTmp) {
    await rm(run.localTmp, { recursive: true, force: true })
    const gone = !existsSync(run.localTmp)
    addRow(run, LOCAL_HOST, "cleanup", "Local bundle removed", gone ? "PASS" : "FAIL", gone ? `removed ${run.localTmp}` : `still present: ${run.localTmp}`)
  }
}

async function writeSummary(run) {
  const totals = summarizeRows(run.rows)
  const summary = {
    startedAt: run.startedAt,
    finishedAt: new Date().toISOString(),
    commit: run.localHead ?? "unknown",
    branch: run.branch ?? "unknown",
    dest: run.args.dest,
    restart: run.args.restart,
    hosts: run.facts,
    notes: run.notes,
    rows: run.rows,
    totals,
    resultLine: formatResultLine(totals),
    logDir: run.logDir,
  }
  const text = [
    "x-editor install on the fleet",
    `Started: ${summary.startedAt}`,
    `Finished: ${summary.finishedAt}`,
    `Commit: ${summary.commit} on branch ${summary.branch}`,
    `Target folder: ${run.args.dest ?? "/Applications on macOS, ~/Applications on Ubuntu"}`,
    "Hosts:",
    ...Object.entries(run.facts).map(
      ([host, facts]) =>
        `- ${host}: ${Object.entries(facts)
          .filter(([, value]) => value !== null && value !== undefined && value !== "")
          .map(([key, value]) => `${key}=${value}`)
          .join(", ")}`,
    ),
    "",
    "Notes:",
    ...(run.notes.length > 0 ? run.notes.map((note) => `- ${note}`) : ["- none"]),
    "",
    formatResultsTable(run.rows),
    "",
    summary.resultLine,
    `Log folder: ${run.logDir}`,
    "",
  ].join("\n")
  await mkdir(run.logDir, { recursive: true })
  await writeFile(path.join(run.logDir, "summary.json"), `${redactSecrets(JSON.stringify(summary, null, 2))}\n`, "utf-8")
  await writeFile(path.join(run.logDir, "summary.txt"), redactSecrets(text), "utf-8")
  return summary
}

async function main() {
  const parsed = parseInstallArgs(process.argv.slice(2))
  if (!parsed.ok) {
    console.error(parsed.error)
    console.error("")
    console.error(INSTALL_USAGE_TEXT)
    process.exitCode = 2
    return
  }
  if (parsed.args.help) {
    console.log(INSTALL_USAGE_TEXT)
    return
  }
  const run = createRun(parsed.args)
  for (const host of new Set([LOCAL_HOST, ...run.hosts])) await mkdir(path.join(run.logDir, host), { recursive: true })
  run.localTmp = await mkdtemp(path.join(os.tmpdir(), "x-editor-install-fleet-"))

  // The same rule as `verify-fleet.mjs`: the first signal adds one row and
  // stops the running steps. A later signal, or one during the cleanup,
  // only prints a line, so the cleanup runs to its end.
  const onSignal = (signal) => {
    if (run.stopSignal !== null || run.cleaningUp) {
      say(run, `\n${signal} received. The run is already stopping. The cleanup runs to its end.`)
      return
    }
    run.stopSignal = signal
    run.interrupted = true
    say(run, `\n${signal} received. Stopping the running steps, then cleaning up.`)
    addRow(run, LOCAL_HOST, "preflight", `Run interrupted by ${signal}`, "FAIL", "the run stopped before every phase finished")
    for (const child of run.children) child.kill("SIGTERM")
  }
  process.on("SIGINT", () => onSignal("SIGINT"))
  process.on("SIGTERM", () => onSignal("SIGTERM"))

  say(run, `x-editor install on ${run.hosts.join(", ")}, started ${run.startedAt}`)
  say(run, `Target: ${run.args.dest ? `${run.args.dest} on every machine` : "/Applications on macOS, ~/Applications on Ubuntu"}. Restart a running app: ${run.args.restart}`)
  say(run, `Logs: ${run.logDir}`)
  say(run, "")
  try {
    say(run, "== Preflight ==")
    const localOk = await localPreflight(run)
    await Promise.all(run.hosts.map((host) => hostPreflight(run, host, localOk)))
    say(run, "== Running app check ==")
    await Promise.all(run.hosts.map((host) => runningCheck(run, host)))
    say(run, "== Code sync ==")
    await Promise.all(run.hosts.map((host) => syncCode(run, host)))
    say(run, "== Build on every machine at once ==")
    await Promise.all(run.hosts.map((host) => buildApp(run, host)))
    say(run, "== Install, one machine at a time ==")
    const iconSha256 = existsSync(ICON_FILE) ? createHash("sha256").update(await readFile(ICON_FILE)).digest("hex") : null
    for (const host of run.hosts) await installApp(run, host, iconSha256)
  } catch (error) {
    addRow(run, LOCAL_HOST, "preflight", "Install script error", "FAIL", `the script threw: ${describeFailure(error)}`)
  } finally {
    say(run, "== Cleanup ==")
    await cleanup(run).catch((error) => say(run, `[local] cleanup failed: ${describeFailure(error)}`))
    const summary = await writeSummary(run)
    say(run, "")
    say(run, "== Summary ==")
    say(run, formatResultsTable(run.rows))
    say(run, "")
    say(run, summary.resultLine)
    say(run, `Log folder: ${run.logDir}`)
    await writeFile(path.join(run.logDir, "run.log"), `${run.transcript.join("\n")}\n`, "utf-8")
    process.exitCode = run.interrupted ? 130 : summary.totals.failed > 0 ? 1 : 0
  }
}

main().catch((error) => {
  console.error(`[install] FATAL: ${describeFailure(error)}`)
  process.exitCode = 1
})
