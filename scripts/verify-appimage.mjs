#!/usr/bin/env node
// The Ubuntu AppImage check (round 22, Unit 22E). One command on this Mac:
// 1. Preflight: local git state, SSH reach, a new temporary folder on the
//    Ubuntu machine, and the graphical session of the logged-in user.
// 2. Code sync: a `git bundle` of HEAD over scp, cloned into the temporary
//    folder, then `pnpm install --frozen-lockfile`.
// 3. Build: the editor, the desktop main process, and electron-builder for
//    the Linux AppImage x64. The file name, the size, and the SHA-256.
// 4. Launch: the AppImage in the graphical session, with a temporary
//    profile, no hub, and the DevTools port on 127.0.0.1. The probe
//    (`appimage-cdp-probe.mjs`) checks the window, the editor, the
//    clipboard bridge, the page URL, the console, and takes a screenshot.
//    Then the window closes and the app must quit within 10 s.
// 5. Cleanup: the temporary folder goes, with the clone, `node_modules`,
//    the build output, and the extracted image in it.
//
// Every check is one PASS, FAIL, or SKIP row. The pure parts live in
// `lib/appimage-core.mjs` and `lib/fleet-core.mjs`, with tests in
// `packages/hub/tests/`. The process handling follows `verify-fleet.mjs`.
import { spawn } from "node:child_process"
import { createHash } from "node:crypto"
import { existsSync } from "node:fs"
import { appendFile, copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { fileURLToPath } from "node:url"
import {
  APPIMAGE_LOCAL_DEPENDENCIES,
  APPIMAGE_REMOTE_DEPENDENCIES,
  APPIMAGE_USAGE_TEXT,
  buildAppEnvironment,
  buildAppimageCleanupScript,
  buildBuildScript,
  buildLaunchArgs,
  buildLaunchProbeScript,
  buildLaunchScript,
  decideLaunchMode,
  decideSandbox,
  evaluateAsar,
  evaluateDesktopEntry,
  evaluateHubPort,
  evaluateIcon,
  evaluateLaunchModeProof,
  evaluateMountGone,
  evaluateProbe,
  evaluateQuit,
  findBuildError,
  findPackagingWarnings,
  formatMegabytes,
  parseAppimageArgs,
  parseArtifactLines,
  parseDesktopEntry,
  parseProbeLine,
  parseSecretFiles,
} from "./lib/appimage-core.mjs"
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

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const REPO_ROOT = path.resolve(__dirname, "..")
// Unit 23A: the committed app icon. The icon inside the AppImage must match it.
const ICON_FILE = path.join(REPO_ROOT, "packages/desktop/build-resources/icon.png")
const PROBE_FILES = [
  { local: path.join(__dirname, "appimage-cdp-probe.mjs"), remote: "probe/appimage-cdp-probe.mjs" },
  { local: path.join(__dirname, "lib/appimage-core.mjs"), remote: "probe/lib/appimage-core.mjs" },
]

// The same SSH options as `verify-fleet.mjs`.
const SSH_OPTIONS = ["-o", "BatchMode=yes", "-o", "ConnectTimeout=10", "-o", "ServerAliveInterval=15", "-o", "ServerAliveCountMax=4"]

const QUICK_MS = 60_000
const TRANSFER_MS = 5 * 60_000
const INSTALL_MS = 30 * 60_000
const BUILD_MS = 30 * 60_000
const LAUNCH_MS = 4 * 60_000
const PROBE_TIMEOUT_MS = 90_000
const PROGRESS_EVERY_MS = 30_000

// ---------------------------------------------------------------------------
// Rows and logs
// ---------------------------------------------------------------------------

function createRun(args) {
  const startedAt = new Date()
  const logDir = path.resolve(args.out ?? path.join(REPO_ROOT, ".fleet-logs", `${folderTimestamp(startedAt)}-appimage`))
  return {
    args,
    host: args.host,
    startedAt: startedAt.toISOString(),
    logDir,
    trackers: {
      [LOCAL_HOST]: createHostTracker(LOCAL_HOST, APPIMAGE_LOCAL_DEPENDENCIES),
      [args.host]: createHostTracker(args.host, APPIMAGE_REMOTE_DEPENDENCIES),
    },
    rows: [],
    notes: [],
    facts: {},
    transcript: [],
    children: new Set(),
    remoteTmp: null,
    localTmp: null,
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

function addRow(run, host, phase, check, status, evidence, processes = []) {
  const resolved = resolveCheckRow({ status, evidence, processStates: processes.map((result) => result.runState) })
  const row = { host, phase, check, status: resolved.status, evidence: redactSecrets(resolved.evidence) }
  run.rows.push(row)
  run.trackers[host]?.record(phase, row.status)
  say(run, `[${host}] ${row.status} ${check}: ${row.evidence}`)
  return row
}

// Records SKIP rows for checks that cannot run, and returns `true` when the
// phase is blocked or the run was stopped.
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

function runProcess(run, { host, phase, label, command, args, cwd, input, timeoutMs, detached = false }) {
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
        input !== undefined ? `script on stdin:\n${input}\n----- end of script -----` : null,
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
        console.error(`[appimage] could not write the ${host} ${phase} log: ${describeFailure(error)}`)
      })
      resolve({ code, signal, stdout, stderr, timedOut, durationMs, runState })
    }
    child.once("error", (error) => void finish(null, null, describeFailure(error)))
    child.once("close", (code, signal) => void finish(code, signal, null))
  })
}

function runRemote(run, phase, label, script, timeoutMs, { detached = false } = {}) {
  return runProcess(run, { host: run.host, phase, label, command: "ssh", args: [...SSH_OPTIONS, run.host, "bash -s"], input: `${REMOTE_PREAMBLE}\n${script}\n`, timeoutMs, detached })
}

function runLocal(run, phase, label, command, args, timeoutMs = QUICK_MS) {
  return runProcess(run, { host: LOCAL_HOST, phase, label, command, args, cwd: REPO_ROOT, timeoutMs })
}

function scp(run, phase, label, from, to) {
  return runProcess(run, { host: run.host, phase, label, command: "scp", args: [...SSH_OPTIONS.slice(0, 4), "-q", from, to], timeoutMs: TRANSFER_MS })
}

function lastLines(text, count = 6) {
  return String(text).trim().split(/\r?\n/).slice(-count).join(" / ")
}

function processEvidence(result) {
  if (result.timedOut) return `killed after the timeout (${formatSeconds(result.durationMs)}). Last output: ${lastLines(result.stdout + result.stderr)}`
  return `exit ${result.code ?? "none"}${result.signal ? ` (signal ${result.signal})` : ""} in ${formatSeconds(result.durationMs)}. Last output: ${lastLines(result.stderr || result.stdout)}`
}

// The PID of the remote `bash` goes into the run folder, so the cleanup can
// stop that process group after a Ctrl+C. The trap removes the file when
// the step ends.
function pidFileLine(run, name) {
  const file = quoteForShell(`${run.remoteTmp}/${name}.pid`)
  return `echo $$ > ${file}\ntrap ${quoteForShell(`rm -f '${run.remoteTmp}/${name}.pid'`)} EXIT`
}

// ---------------------------------------------------------------------------
// Phases
// ---------------------------------------------------------------------------

async function preflight(run) {
  const head = await runLocal(run, "preflight", "git rev-parse HEAD", "git", ["rev-parse", "HEAD"])
  const branch = await runLocal(run, "preflight", "git rev-parse --abbrev-ref HEAD", "git", ["rev-parse", "--abbrev-ref", "HEAD"])
  const origin = await runLocal(run, "preflight", "git remote get-url origin", "git", ["remote", "get-url", "origin"])
  const status = await runLocal(run, "preflight", "git status --porcelain", "git", ["status", "--porcelain"])
  run.localHead = head.stdout.trim()
  run.branch = branch.stdout.trim()
  run.originUrl = origin.stdout.trim()
  const gitOk = head.code === 0 && /^[0-9a-f]{40}$/.test(run.localHead) && branch.code === 0 && run.branch !== "HEAD"
  const edits = uncommittedCodePaths(status.stdout)
  let evidence = `HEAD ${run.localHead} on ${run.branch}`
  if (edits.length > 0) {
    evidence += `. WARNING: uncommitted edits under packages/ or scripts/ are not in the build: ${edits.join(", ")}`
    run.notes.push(`Uncommitted edits under packages/ or scripts/ did not reach ${run.host}: ${edits.join(", ")}`)
  }
  addRow(run, LOCAL_HOST, "preflight", "Local git state", gitOk ? "PASS" : "FAIL", gitOk ? evidence : `git failed: ${processEvidence(head)}`, [head, branch, origin, status])

  const script = [
    'echo "UNAME=$(uname -s) $(uname -m)"',
    '. /etc/os-release 2>/dev/null; echo "OS_VERSION=${PRETTY_NAME:-unknown}"',
    'echo "NODE_VERSION=$(node --version 2>/dev/null || echo MISSING)"',
    'echo "PNPM_VERSION=$(pnpm --version 2>/dev/null | tail -n 1 || echo MISSING)"',
    'echo "REMOTE_TMP=$(mktemp -d /tmp/x-editor-appimage.XXXXXX)"',
  ].join("\n")
  const result = await runRemote(run, "preflight", "SSH reach, platform, and a temporary folder", script, QUICK_MS)
  const values = parseKeyValueLines(result.stdout)
  if (values["REMOTE_TMP"]) run.remoteTmp = values["REMOTE_TMP"]
  Object.assign(run.facts, { os: values["OS_VERSION"], platform: values["UNAME"], node: values["NODE_VERSION"], pnpm: values["PNPM_VERSION"], remoteTmp: run.remoteTmp })
  const ok = result.code === 0 && values["UNAME"] === "Linux x86_64" && Boolean(run.remoteTmp) && values["NODE_VERSION"] !== "MISSING" && values["PNPM_VERSION"] !== "MISSING"
  addRow(
    run,
    run.host,
    "preflight",
    "SSH reachable, Linux x86_64 with Node.js and pnpm, temporary folder made",
    ok ? "PASS" : "FAIL",
    result.code === 0
      ? `${values["OS_VERSION"]}, ${values["UNAME"]}, node ${values["NODE_VERSION"]}, pnpm ${values["PNPM_VERSION"]}, folder ${run.remoteTmp}`
      : `ssh ${run.host} failed: ${processEvidence(result)}. Check that the machine is awake and that sshd runs.`,
    [result],
  )
}

// The graphical session of the logged-in user, the same probe as the
// desktop phase of `verify-fleet.mjs`.
async function findSession(run) {
  const check = "Graphical login session of this user found"
  if (skipIfBlocked(run, run.host, "session", [check])) return
  const probe = await runRemote(
    run,
    "session",
    "graphical session probe",
    [
      'ME="$(id -u)"',
      "loginctl list-sessions --no-legend 2>/dev/null | while read -r SID SUID REST; do",
      '  [ "$SUID" = "$ME" ] || continue',
      '  echo "SESSION=$SID $(loginctl show-session "$SID" -p Type --value) remote=$(loginctl show-session "$SID" -p Remote --value) active=$(loginctl show-session "$SID" -p Active --value)"',
      "done",
      "systemctl --user show-environment 2>/dev/null",
    ].join("\n"),
    QUICK_MS,
  )
  const sessions = probe.stdout.split(/\r?\n/).filter((line) => line.startsWith("SESSION="))
  const graphical = sessions.find((line) => /\s(wayland|x11)\s+remote=no\s+active=yes/.test(line))
  run.guiEnvironment = pickGuiEnvironment(probe.stdout)
  const ok = Boolean(graphical) && Boolean(run.guiEnvironment["DISPLAY"] || run.guiEnvironment["WAYLAND_DISPLAY"])
  addRow(
    run,
    run.host,
    "session",
    check,
    ok ? "PASS" : "FAIL",
    ok ? `${graphical.slice("SESSION=".length)}; environment ${JSON.stringify(run.guiEnvironment)}` : `no active local wayland or x11 session with a display. Sessions: ${sessions.join("; ") || "none"}`,
    [probe],
  )
}

async function syncCode(run) {
  const localCheck = "Git bundle of HEAD"
  const remoteChecks = ["Bundle and probe copied over scp", "Clone of the bundle in the temporary folder, HEAD matches this Mac"]
  if (skipIfBlocked(run, LOCAL_HOST, "sync", [localCheck])) {
    if (!skipIfBlocked(run, run.host, "sync", remoteChecks)) {
      for (const check of remoteChecks) addRow(run, run.host, "sync", check, "SKIP", `skipped: the preflight phase failed on ${LOCAL_HOST}`)
    }
    return
  }
  const bundlePath = path.join(run.localTmp, "x-editor.bundle")
  const create = await runLocal(run, "sync", "git bundle create", "git", ["bundle", "create", bundlePath, "HEAD", run.branch])
  const bundleOk = create.code === 0 && existsSync(bundlePath)
  addRow(run, LOCAL_HOST, "sync", localCheck, bundleOk ? "PASS" : "FAIL", bundleOk ? `bundle of ${run.branch} at ${run.localHead}` : processEvidence(create), [create])
  if (skipIfBlocked(run, run.host, "sync", remoteChecks)) return
  if (!bundleOk) {
    for (const check of remoteChecks) addRow(run, run.host, "sync", check, "SKIP", "skipped: the git bundle on this Mac failed")
    return
  }

  const makeDirs = await runRemote(run, "sync", "make the probe folder", `mkdir -p ${quoteForShell(`${run.remoteTmp}/probe/lib`)}`, QUICK_MS)
  const copies = [makeDirs]
  if (makeDirs.code === 0) {
    copies.push(await scp(run, "sync", "scp the bundle", bundlePath, `${run.host}:${run.remoteTmp}/x-editor.bundle`))
    for (const file of PROBE_FILES) copies.push(await scp(run, "sync", `scp ${path.basename(file.local)}`, file.local, `${run.host}:${run.remoteTmp}/${file.remote}`))
  }
  const copied = copies.length === 2 + PROBE_FILES.length && copies.every((result) => result.code === 0)
  addRow(run, run.host, "sync", remoteChecks[0], copied ? "PASS" : "FAIL", copied ? `copied to ${run.remoteTmp}` : processEvidence(copies.find((result) => result.code !== 0) ?? makeDirs), copies)
  if (!copied) {
    addRow(run, run.host, "sync", remoteChecks[1], "SKIP", "skipped: the copy failed")
    return
  }
  const script = buildSyncScript({ repoPath: `${run.remoteTmp}/repo`, bundlePath: `${run.remoteTmp}/x-editor.bundle`, branch: run.branch, originUrl: run.originUrl || "https://invalid.example/x-editor.git" })
  const result = await runRemote(run, "sync", "clone the bundle", script, TRANSFER_MS)
  const sync = parseSyncOutput(result.stdout, result.code)
  const matches = result.code === 0 && sync.action === "cloned" && sync.remoteHead === run.localHead
  run.facts.commit = sync.remoteHead
  addRow(run, run.host, "sync", remoteChecks[1], matches ? "PASS" : "FAIL", result.code === 0 ? `${sync.action} into ${run.remoteTmp}/repo, remote HEAD ${sync.remoteHead}, local ${run.localHead}` : processEvidence(result), [result])
}

async function install(run) {
  const check = "pnpm install --frozen-lockfile"
  if (skipIfBlocked(run, run.host, "install", [check])) return
  const script = [
    "set -u",
    pidFileLine(run, "install"),
    `cd ${quoteForShell(`${run.remoteTmp}/repo`)} || exit 13`,
    // WHY: pnpm asks before it rebuilds a `node_modules`, and with no
    // terminal it stops instead. The same variables as `verify-fleet.mjs`.
    "export npm_config_confirm_modules_purge=false pnpm_config_confirm_modules_purge=false",
    "pnpm install --frozen-lockfile || exit 30",
  ].join("\n")
  const result = await runRemote(run, "install", check, script, INSTALL_MS)
  addRow(run, run.host, "install", check, result.code === 0 ? "PASS" : "FAIL", result.code === 0 ? `installed in ${formatSeconds(result.durationMs)}` : processEvidence(result), [result])
}

async function build(run) {
  const checks = [
    "Editor, desktop, and electron-builder Linux AppImage x64 build",
    "AppImage file: name, size, SHA-256",
    "Package holds no .env, google-token.json, or .x-editor-data",
    "electron-builder names no missing icon, desktopName, or author",
    evaluateAsar({}).check,
  ]
  if (skipIfBlocked(run, run.host, "build", checks)) return
  const script = [pidFileLine(run, "build"), buildBuildScript({ repo: `${run.remoteTmp}/repo` })].join("\n")
  const result = await runRemote(run, "build", "build the AppImage", script, BUILD_MS)
  const values = parseKeyValueLines(result.stdout)
  const artifact = parseArtifactLines(values)
  const built = result.code === 0 && artifact.path !== null
  const buildError = findBuildError(`${result.stdout}\n${result.stderr}`)
  addRow(run, run.host, "build", checks[0], built ? "PASS" : "FAIL", built ? `built in ${formatSeconds(result.durationMs)}` : `${processEvidence(result)}${buildError ? `. Error: ${buildError}` : ""}`, [result])
  if (!built) {
    for (const check of checks.slice(1)) addRow(run, run.host, "build", check, "SKIP", "skipped: the build failed", [result])
    return
  }
  run.artifact = artifact
  run.facts.appImage = `${artifact.name}, ${artifact.bytes === null ? "?" : formatMegabytes(artifact.bytes)} (${artifact.bytes} bytes), sha256 ${artifact.sha256}`
  addRow(run, run.host, "build", checks[1], artifact.name && artifact.bytes && artifact.sha256 ? "PASS" : "FAIL", run.facts.appImage, [result])
  const secrets = parseSecretFiles(result.stdout)
  const asarChecked = values["ASAR_CHECKED"] === "yes"
  addRow(
    run,
    run.host,
    "build",
    checks[2],
    secrets.length === 0 && asarChecked ? "PASS" : "FAIL",
    secrets.length === 0 ? `no such file in release/linux-unpacked, and none in app.asar (asar listed=${asarChecked})` : `found: ${secrets.join(", ")}`,
    [result],
  )
  const warnings = findPackagingWarnings(`${result.stdout}\n${result.stderr}`)
  addRow(run, run.host, "build", checks[3], warnings.length === 0 ? "PASS" : "FAIL", warnings.length === 0 ? "no \"desktopName is not set\", \"default Electron icon is used\", or \"author is missed\" line in the build log" : warnings.join(" | "), [result])
  const asarRow = evaluateAsar(values)
  run.facts.appAsar = asarRow.evidence
  addRow(run, run.host, "build", asarRow.check, asarRow.status, asarRow.evidence, [result])
}

async function launch(run) {
  const probeChecks = evaluateProbe(null, { packageRoot: "" }).map((entry) => entry.check)
  const metaChecks = [evaluateDesktopEntry(null, {}).check, evaluateIcon({}, "").check]
  const checks = [
    "Launch mode: FUSE or extract-and-run",
    "Chromium sandbox: on, or --no-sandbox with the reason",
    ...metaChecks,
    ...probeChecks,
    evaluateLaunchModeProof({}, "fuse").check,
    "No hub and no connection on port 17017 while the app runs",
    "App quits cleanly within 10 s after its window closes, and leaves no process",
    evaluateMountGone({}, "fuse").check,
    "Screenshot copied back to this Mac",
  ]
  if (skipIfBlocked(run, run.host, "launch", checks)) return
  const appImage = run.artifact.path
  const probe = await runRemote(run, "launch", "FUSE, sandbox, and port probe", buildLaunchProbeScript({ tmp: run.remoteTmp, appImage }), QUICK_MS)
  const env = parseKeyValueLines(probe.stdout)
  const mode = decideLaunchMode({ libfuse2: env["LIBFUSE2"] === "yes", fuseDevice: env["FUSE_DEVICE"] === "yes", fusermount: env["FUSERMOUNT"] === "yes" })
  const sandbox = decideSandbox({ usernsRestrict: env["USERNS_RESTRICT"] ?? "unknown", usernsWorks: env["USERNS_WORKS"] === "yes", sandboxMode: env["SANDBOX_MODE"] ?? null, sandboxOwner: env["SANDBOX_OWNER"] ?? null })
  const cdpPort = Number.parseInt(env["CDP_PORT"] ?? "", 10)
  const hubPort = Number.parseInt(env["HUB_PORT"] ?? "", 10)
  const probeOk = probe.code === 0 && Number.isInteger(cdpPort) && Number.isInteger(hubPort)
  run.facts.launchMode = mode.mode
  run.facts.noSandbox = sandbox.noSandbox
  addRow(run, run.host, "launch", checks[0], probeOk ? "PASS" : "FAIL", probeOk ? `${mode.mode}: ${mode.reason}` : processEvidence(probe), [probe])
  addRow(run, run.host, "launch", checks[1], probeOk ? "PASS" : "FAIL", probeOk ? sandbox.reason : processEvidence(probe), [probe])
  if (!probeOk) {
    for (const check of checks.slice(2)) addRow(run, run.host, "launch", check, "SKIP", "skipped: the launch probe failed", [probe])
    return
  }
  // Unit 23A: the desktop entry and the icon that the probe took out of the image.
  const desktopRow = evaluateDesktopEntry(env["DESKTOP_FILE"] ?? null, parseDesktopEntry(probe.stdout))
  addRow(run, run.host, "launch", desktopRow.check, desktopRow.status, desktopRow.evidence, [probe])
  const iconSha256 = existsSync(ICON_FILE) ? createHash("sha256").update(await readFile(ICON_FILE)).digest("hex") : "(no committed icon.png)"
  const iconRow = evaluateIcon(env, iconSha256)
  addRow(run, run.host, "launch", iconRow.check, iconRow.status, iconRow.evidence, [probe])
  run.notes.push(`Launch mode: ${mode.mode}. ${mode.reason}.`)
  run.notes.push(`Sandbox: ${sandbox.noSandbox ? "--no-sandbox" : "on"}. ${sandbox.reason}.`)
  run.notes.push("The app ran with --user-data-dir, XDG_CONFIG_HOME, TMPDIR, and X_EDITOR_HUB_DATA_DIR in the temporary folder, X_EDITOR_DRIVE=0, and X_EDITOR_HUB_PORT on a free port. A new profile holds no \"Act as hub\" choice, so the app starts no hub.")
  say(run, `[${run.host}] ${sandbox.reason}`)

  const packageRoot = `${run.remoteTmp}/run`
  const script = buildLaunchScript({
    tmp: run.remoteTmp,
    appImage,
    guiExports: buildEnvExports(run.guiEnvironment),
    environment: buildAppEnvironment({ tmp: run.remoteTmp, hubPort, extractAndRun: mode.mode === "extract-and-run" }),
    launchArgs: buildLaunchArgs({ userDataDir: `${run.remoteTmp}/profile`, cdpPort, noSandbox: sandbox.noSandbox }),
    cdpPort,
    probeArgs: ["--package-root", packageRoot, "--screenshot", `${run.remoteTmp}/window.png`, "--timeout-ms", String(PROBE_TIMEOUT_MS)],
  })
  const result = await runRemote(run, "launch", "start the AppImage, check it, and close its window", `${pidFileLine(run, "launch")}\n${script}`, LAUNCH_MS)
  const values = parseKeyValueLines(result.stdout)
  // The first result line is the check. The quit line comes after it.
  const checkLine = result.stdout.split(/\r?\n/).filter((line) => line.startsWith("APPIMAGE_PROBE_RESULT ")).at(0) ?? ""
  const probeResult = parseProbeLine(checkLine)
  for (const entry of evaluateProbe(probeResult, { packageRoot })) addRow(run, run.host, "launch", entry.check, entry.status, entry.evidence, [result])
  const modeRow = evaluateLaunchModeProof(values, mode.mode)
  addRow(run, run.host, "launch", modeRow.check, modeRow.status, modeRow.evidence, [result])
  const hubRow = evaluateHubPort(values, probeResult?.connectionLabel)
  addRow(run, run.host, "launch", hubRow.check, hubRow.status, hubRow.evidence, [result])
  const quitRow = evaluateQuit(values)
  addRow(run, run.host, "launch", quitRow.check, quitRow.status, `${quitRow.evidence}, extracted image left=${values["EXTRACT_LEFT"] ?? "?"}`, [result])
  const goneRow = evaluateMountGone(values, mode.mode)
  addRow(run, run.host, "launch", goneRow.check, goneRow.status, goneRow.evidence, [result])

  // WHY: a stopped run copies nothing back, so this check did not start.
  if (run.interrupted) {
    addRow(run, run.host, "launch", checks.at(-1), "SKIP", NOT_STARTED_EVIDENCE)
    return
  }
  // The app log and the screenshot go into the log folder.
  const logTarget = path.join(run.logDir, run.host, "app.log")
  await scp(run, "launch", "scp the app log", `${run.host}:${run.remoteTmp}/app.log`, logTarget)
  const shotTarget = path.join(run.logDir, run.host, "appimage-window.png")
  const shot = probeResult?.screenshotBytes ? await scp(run, "launch", "scp the screenshot", `${run.host}:${run.remoteTmp}/window.png`, shotTarget) : null
  let shotEvidence = shot ? (shot.code === 0 ? shotTarget : processEvidence(shot)) : "no screenshot was taken"
  if (shot?.code === 0 && run.args.screenshotOut) {
    await mkdir(path.dirname(path.resolve(run.args.screenshotOut)), { recursive: true })
    await copyFile(shotTarget, path.resolve(run.args.screenshotOut))
    shotEvidence += ` and ${path.resolve(run.args.screenshotOut)}`
  }
  addRow(run, run.host, "launch", checks.at(-1), shot?.code === 0 ? "PASS" : "FAIL", shotEvidence, shot ? [shot] : [])
}

// ---------------------------------------------------------------------------
// Cleanup and summary
// ---------------------------------------------------------------------------

async function cleanup(run) {
  run.cleaningUp = true
  for (const child of run.children) child.kill("SIGTERM")
  // WHY: the cleanup runs its own SSH calls after a stop too, and
  // `runProcess` refuses new work while `interrupted` is set.
  const wasInterrupted = run.interrupted
  run.interrupted = false
  if (run.remoteTmp) {
    const result = await runRemote(run, "cleanup", "stop the processes of this run and remove the temporary folder", buildAppimageCleanupScript({ tmp: run.remoteTmp }), QUICK_MS, { detached: true })
    const values = parseKeyValueLines(result.stdout)
    const stopped = [
      values["KILLED_LEFTOVERS"] === "yes" ? "killed leftover processes" : null,
      result.stdout.includes("STOPPED_GROUP=") ? "stopped leftover step process groups" : null,
      values["UNMOUNTED"] ? `unmounted a leftover FUSE mount ${values["UNMOUNTED"]}` : null,
    ].filter(Boolean)
    const ok = values["TMP_GONE"] === "yes" && values["PROCESSES_LEFT"] === "0"
    addRow(
      run,
      run.host,
      "cleanup",
      "Temporary folder removed (clone, node_modules, build output, extracted image, profile), no process left",
      ok ? "PASS" : "FAIL",
      ok ? `removed ${run.remoteTmp}${stopped.length > 0 ? `; ${stopped.join("; ")}` : "; no process of this run was left"}` : processEvidence(result),
    )
  }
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
    host: run.host,
    commit: run.localHead ?? "unknown",
    branch: run.branch ?? "unknown",
    facts: run.facts,
    notes: run.notes,
    rows: run.rows,
    totals,
    resultLine: formatResultLine(totals),
    logDir: run.logDir,
  }
  const text = [
    "x-editor Ubuntu AppImage check",
    `Started: ${summary.startedAt}`,
    `Finished: ${summary.finishedAt}`,
    `Commit: ${summary.commit} on branch ${summary.branch}`,
    `Host: ${run.host}: ${Object.entries(run.facts)
      .filter(([, value]) => value !== null && value !== undefined && value !== "")
      .map(([key, value]) => `${key}=${value}`)
      .join(", ")}`,
    "",
    "Notes:",
    ...run.notes.map((note) => `- ${note}`),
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
  const parsed = parseAppimageArgs(process.argv.slice(2))
  if (!parsed.ok) {
    console.error(parsed.error)
    console.error("")
    console.error(APPIMAGE_USAGE_TEXT)
    process.exitCode = 2
    return
  }
  if (parsed.args.help) {
    console.log(APPIMAGE_USAGE_TEXT)
    return
  }
  const run = createRun(parsed.args)
  await mkdir(path.join(run.logDir, run.host), { recursive: true })
  await mkdir(path.join(run.logDir, LOCAL_HOST), { recursive: true })
  run.localTmp = await mkdtemp(path.join(os.tmpdir(), "x-editor-appimage-"))

  // The same rule as `verify-fleet.mjs`: the first signal adds one row and
  // stops the running steps. A later signal, or one during the cleanup,
  // only prints a line, so the cleanup runs to its end.
  const onSignal = (signal) => {
    if (run.stopSignal !== null || run.cleaningUp) {
      say(run, `\n${signal} received. The run is already stopping. The cleanup runs to its end, so nothing of this run stays on ${run.host}.`)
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

  say(run, `x-editor Ubuntu AppImage check on ${run.host}, started ${run.startedAt}`)
  say(run, `Logs: ${run.logDir}`)
  say(run, "")
  try {
    say(run, "== Preflight ==")
    await preflight(run)
    await findSession(run)
    say(run, "== Code sync and install ==")
    await syncCode(run)
    await install(run)
    say(run, "== Build ==")
    await build(run)
    say(run, "== Launch and check ==")
    await launch(run)
  } catch (error) {
    addRow(run, LOCAL_HOST, "preflight", "AppImage check script error", "FAIL", `the script threw: ${describeFailure(error)}`)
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
  console.error(`[appimage] FATAL: ${describeFailure(error)}`)
  process.exitCode = 1
})
