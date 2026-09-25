#!/usr/bin/env node
// The three-machine fleet test (round 20, C2). The user's words, given
// 2026-09-24: "I will run the test script in this machine, which should
// test all three machines and gather test logs." So this one command runs
// on this Mac, tests this Mac plus every remote machine in `--hosts` over
// SSH, and gathers every log into one local folder.
//
// Phases, in order. Each check is one PASS, FAIL, or SKIP row:
// 1. Preflight: local git state and LAN address, SSH reach and platform.
// 2. Toolchain: Node.js and pnpm on every remote machine, with an optional
//    user-scope install (`--bootstrap`).
// 3. Code sync: a `git bundle` over SSH, never GitHub, then
//    `pnpm install --frozen-lockfile` on every remote machine.
// 4. Unit checks: `pnpm typecheck` and `pnpm test` on all machines at once.
// 5. Live sync: one hub on this Mac, one headless client per machine, a
//    sequential chain in one room and concurrent writes in a second room.
// 6. Desktop: `pnpm verify-desktop` on each machine, one at a time.
// 7. Summary: the table, `summary.txt`, and `summary.json`.
//
// A failure on one machine never stops the others. A phase that depends on
// a failed phase reads SKIP with the reason. Every SSH call has a timeout.
// Cleanup runs after SIGINT and after any thrown error. The pure parts live
// in `lib/fleet-core.mjs`, with tests in `packages/hub/tests/`.
import { spawn } from "node:child_process"
import { existsSync } from "node:fs"
import { appendFile, copyFile, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises"
import net from "node:net"
import os from "node:os"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { MINIMUM_NODE_VERSION } from "./check-node-version.mjs"
import {
  assessToolchain,
  BOOTSTRAP_NODE_MAJOR,
  buildBootstrapScript,
  buildEnvExports,
  buildInstallGuidance,
  buildRemoteCleanupScript,
  buildSummary,
  buildSyncScript,
  checkConvergence,
  chooseHubAddress,
  createHostTracker,
  describeFailure,
  findGuiAccessError,
  folderTimestamp,
  formatResultLine,
  formatResultsTable,
  formatSeconds,
  formatSummaryText,
  formatVitestSummary,
  LOCAL_HOST,
  LOCAL_PHASE_DEPENDENCIES,
  NOT_STARTED_EVIDENCE,
  parseFleetArgs,
  parseInstalledLines,
  parseKeyValueLines,
  parseSyncOutput,
  parseToolchainProbe,
  parseVerifyDesktopOutput,
  parseVitestSummary,
  pickGuiEnvironment,
  quoteForShell,
  reasonNotToStart,
  redactSecrets,
  REMOTE_PHASE_DEPENDENCIES,
  REMOTE_PREAMBLE,
  remotePathExpr,
  resolveCheckRow,
  summarizeRows,
  TOOLCHAIN_PROBE_SCRIPT,
  uncommittedCodePaths,
  USAGE_TEXT,
} from "./lib/fleet-core.mjs"
import { findAndParseResultLine } from "./remote-sync-result.mjs"

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const REPO_ROOT = path.resolve(__dirname, "..")
const HUB_DIR = path.join(REPO_ROOT, "packages/hub")
const HUB_ENTRY = path.join(HUB_DIR, "src/index.ts")
// The fleet hub runs like `pnpm hub`: `node --import tsx src/index.ts`, one
// process. WHY not the `tsx` command: it relays a signal to a second Node
// process and sends SIGKILL 30 ms later, which can cut the SIGTERM shutdown
// of the hub short. `--import tsx` resolves `tsx` from the working folder,
// so every process that uses it starts in `HUB_DIR`. The repository root
// has no `tsx` package.
const HUB_ARGS = ["--import", "tsx", HUB_ENTRY]
const CLIENT_SCRIPT = path.join(REPO_ROOT, "scripts/remote-sync-client.mjs")
// The local sync client starts the same way, in one Node process, for the
// same reason. The script finds its own imports from its own path, so the
// working folder `HUB_DIR` changes nothing else.
const CLIENT_ARGS = ["--import", "tsx", CLIENT_SCRIPT]

// `BatchMode=yes` turns a missing key into a fast failure, not a password
// prompt that nobody can answer. The keep-alive options notice a machine
// that went to sleep during a long phase. macOS has no `timeout` command,
// so every call also runs under the timer in `runProcess`.
const SSH_OPTIONS = ["-o", "BatchMode=yes", "-o", "ConnectTimeout=10", "-o", "ServerAliveInterval=15", "-o", "ServerAliveCountMax=4"]

const QUICK_MS = 60_000
const TRANSFER_MS = 5 * 60_000
const BOOTSTRAP_MS = 20 * 60_000
const INSTALL_MS = 30 * 60_000
const TYPECHECK_MS = 20 * 60_000
const TEST_MS = 30 * 60_000
const CLIENT_TIMEOUT_MS = 45_000
const CLIENT_PROCESS_MS = 90_000
// Covers the first-launch Electron download (about 300 MB) and both builds.
const DESKTOP_MS = 40 * 60_000
const HUB_START_MS = 20_000
const PROGRESS_EVERY_MS = 30_000

const LOG_FILES = {
  preflight: "1-preflight.log",
  toolchain: "2-toolchain.log",
  sync: "3-code-sync.log",
  install: "3-code-sync.log",
  unit: "4-unit.log",
  livesync: "5-live-sync.log",
  desktop: "6-desktop.log",
  cleanup: "7-cleanup.log",
}

function randomToken() {
  return Math.random().toString(36).slice(2, 10)
}

// ---------------------------------------------------------------------------
// Console, rows, and log files
// ---------------------------------------------------------------------------

function createRun(args) {
  const startedAt = new Date()
  const logDir = path.resolve(args.out ?? path.join(REPO_ROOT, ".fleet-logs", folderTimestamp(startedAt)))
  const hosts = [LOCAL_HOST, ...args.hosts]
  const trackers = Object.fromEntries(
    hosts.map((host) => [host, createHostTracker(host, host === LOCAL_HOST ? LOCAL_PHASE_DEPENDENCIES : REMOTE_PHASE_DEPENDENCIES)]),
  )
  return {
    args,
    runId: `${folderTimestamp(startedAt).slice(0, 19)}-${randomToken()}`.replace(/[^A-Za-z0-9-]/g, ""),
    startedAt: startedAt.toISOString(),
    logDir,
    hosts,
    remoteHosts: [...args.hosts],
    trackers,
    rows: [],
    notes: [],
    installs: [],
    transcript: [],
    facts: Object.fromEntries(hosts.map((host) => [host, {}])),
    remoteTmp: {},
    localTmp: null,
    bundlePath: null,
    hub: null,
    hubUrlFor: {},
    children: new Set(),
    interrupted: false,
    // The first stop signal, and whether `cleanup` runs. See `onSignal`.
    stopSignal: null,
    cleaningUp: false,
    liveSync: { hops: [] },
  }
}

function say(run, text = "") {
  const clean = redactSecrets(text)
  console.log(clean)
  run.transcript.push(clean)
}

// `processes` holds the `runProcess` results that the check read. WHY:
// after a stop, `resolveCheckRow` turns a check whose processes never
// started into a SKIP, and names the stop in a check that it cut short.
function addRow(run, host, phase, check, status, evidence, processes = []) {
  const resolved = resolveCheckRow({ status, evidence, processStates: processes.map((result) => result.runState) })
  const row = { host, phase, check, status: resolved.status, evidence: redactSecrets(resolved.evidence) }
  run.rows.push(row)
  run.trackers[host]?.record(phase, row.status)
  say(run, `[${host}] ${row.status} ${check}: ${row.evidence}`)
  return row
}

// Records SKIP rows for a phase that cannot run, and returns `true` when
// the phase is blocked or the run was stopped.
function skipIfBlocked(run, host, phase, checks) {
  const reason = reasonNotToStart({ stopped: run.interrupted, blockedReason: run.trackers[host].blockedReason(phase) })
  if (reason === null) return false
  for (const check of checks) addRow(run, host, phase, check, "SKIP", reason)
  return true
}

async function appendLog(run, host, phase, text) {
  const folder = path.join(run.logDir, host)
  await mkdir(folder, { recursive: true })
  await appendFile(path.join(folder, LOG_FILES[phase] ?? `${phase}.log`), redactSecrets(text), "utf-8")
}

// ---------------------------------------------------------------------------
// Processes
// ---------------------------------------------------------------------------

// Runs one process with a timeout, a progress line every 30 seconds, and a
// full log entry: the exact command, the script it read on stdin, the exit
// code, and all of stdout and stderr. Never rejects. `runState` is one of
// the process states that `checkRunState` in `lib/fleet-core.mjs` reads.
// `detached` starts the process in a process group of its own. WHY: Ctrl+C
// in a terminal sends SIGINT to every process of the foreground group, so a
// detached cleanup step keeps running after a second Ctrl+C.
function runProcess(run, { host, phase, label, command, args, cwd, env, input, timeoutMs, detached = false }) {
  const startedAt = new Date()
  if (run.interrupted) {
    return Promise.resolve({ code: null, signal: null, stdout: "", stderr: "not started: the run was interrupted", timedOut: false, durationMs: 0, runState: "not-started" })
  }
  return new Promise((resolve) => {
    const child = spawn(command, args, { cwd, env: env ?? process.env, stdio: ["pipe", "pipe", "pipe"], detached })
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
      // The process can exit before it reads all of stdin, for example an
      // SSH connection that fails at once. The exit code reports that.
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
      // A spawn failure can emit both `error` and `close`.
      if (finished) return
      finished = true
      // WHY read the flag when the process ends: the process started before
      // any stop, so a stop that came before its end cut it short. `cleanup`
      // clears the flag while its own steps run, so those read "finished".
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
        cwd ? `cwd: ${cwd}` : null,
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
        console.error(`[fleet] could not write the ${host} ${phase} log: ${describeFailure(error)}`)
      })
      resolve({ code, signal, stdout, stderr, timedOut, durationMs, runState })
    }
    child.once("error", (error) => void finish(null, null, describeFailure(error)))
    child.once("close", (code, signal) => void finish(code, signal, null))
  })
}

// Runs a script with `bash -s` on a remote machine. WHY stdin: the script
// needs no second layer of shell quoting, and it runs in bash on both
// macOS (login shell zsh) and Ubuntu.
function runRemote(run, host, phase, label, script, timeoutMs, { detached = false } = {}) {
  return runProcess(run, {
    host,
    phase,
    label,
    command: "ssh",
    args: [...SSH_OPTIONS, host, "bash -s"],
    input: `${REMOTE_PREAMBLE}\n${script}\n`,
    timeoutMs,
    detached,
  })
}

function runLocal(run, phase, label, command, args, options = {}) {
  return runProcess(run, { host: LOCAL_HOST, phase, label, command, args, cwd: options.cwd ?? REPO_ROOT, env: options.env, timeoutMs: options.timeoutMs ?? QUICK_MS })
}

function lastLines(text, count = 6) {
  return String(text).trim().split(/\r?\n/).slice(-count).join(" / ")
}

function processEvidence(result) {
  if (result.timedOut) return `killed after the timeout (${formatSeconds(result.durationMs)}). Last output: ${lastLines(result.stdout + result.stderr)}`
  return `exit ${result.code ?? "none"}${result.signal ? ` (signal ${result.signal})` : ""} in ${formatSeconds(result.durationMs)}. Last output: ${lastLines(result.stderr || result.stdout)}`
}

// A shell expression for the repository path on a remote machine.
function repoExpr(run) {
  return remotePathExpr(run.args.repoPath)
}

// Writes the PID of the remote `bash` into the run's temporary folder, so
// cleanup can stop that process group after an interrupt. The trap removes
// the file when the step ends. WHY: a finished group's ID can later belong
// to a process that this run did not start.
function pidFileLine(run, host, name) {
  const tmp = run.remoteTmp[host]
  if (!tmp) return ":"
  const file = quoteForShell(`${tmp}/${name}.pid`)
  return `echo $$ > ${file}
trap ${quoteForShell(`rm -f '${tmp}/${name}.pid'`)} EXIT`
}

// ---------------------------------------------------------------------------
// Local helpers
// ---------------------------------------------------------------------------

function listLanAddresses() {
  const addresses = []
  for (const [name, entries] of Object.entries(os.networkInterfaces())) {
    for (const entry of entries ?? []) {
      if (entry.family === "IPv4" && !entry.internal) addresses.push({ name, address: entry.address })
    }
  }
  // WHY `en0` and `eth0` first: a VPN or a virtual machine bridge also has
  // an IPv4 address, and another machine on the LAN cannot reach it.
  const rank = (name) => (name === "en0" || name === "eth0" ? 0 : /^(en|eth|wl)/.test(name) ? 1 : 2)
  return addresses.sort((a, b) => rank(a.name) - rank(b.name))
}

function getFreePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer()
    server.unref()
    server.on("error", reject)
    server.listen(0, "0.0.0.0", () => {
      const address = server.address()
      const port = typeof address === "object" && address !== null ? address.port : null
      server.close(() => (port ? resolve(port) : reject(new Error("could not read an ephemeral port"))))
    })
  })
}

function isPortFree(port) {
  return new Promise((resolve) => {
    const probe = net.createServer()
    probe.once("error", () => resolve(false))
    probe.listen(port, "0.0.0.0", () => probe.close(() => resolve(true)))
  })
}

// ---------------------------------------------------------------------------
// Phase 1: preflight
// ---------------------------------------------------------------------------

async function localPreflight(run) {
  const head = await runLocal(run, "preflight", "git rev-parse HEAD", "git", ["rev-parse", "HEAD"])
  const branch = await runLocal(run, "preflight", "git rev-parse --abbrev-ref HEAD", "git", ["rev-parse", "--abbrev-ref", "HEAD"])
  const origin = await runLocal(run, "preflight", "git remote get-url origin", "git", ["remote", "get-url", "origin"])
  const status = await runLocal(run, "preflight", "git status --porcelain", "git", ["status", "--porcelain"])
  run.localHead = head.stdout.trim()
  run.branch = branch.stdout.trim()
  run.originUrl = origin.stdout.trim()
  run.facts[LOCAL_HOST].commit = run.localHead
  run.facts[LOCAL_HOST].branch = run.branch

  const gitOk = head.code === 0 && /^[0-9a-f]{40}$/.test(run.localHead) && branch.code === 0 && run.branch !== "HEAD"
  const codeEdits = uncommittedCodePaths(status.stdout)
  let evidence = `HEAD ${run.localHead} on ${run.branch}, origin ${run.originUrl || "(none)"}`
  if (codeEdits.length > 0) {
    // Part 4.3: those edits are not in the bundle, so no remote tests them.
    evidence += `. WARNING: uncommitted edits under packages/ or scripts/ do not reach the remote machines: ${codeEdits.join(", ")}`
    run.notes.push(`Uncommitted edits under packages/ or scripts/ did not reach the remote machines: ${codeEdits.join(", ")}`)
  }
  addRow(run, LOCAL_HOST, "preflight", "Local git state", gitOk ? "PASS" : "FAIL", gitOk ? evidence : `git failed: ${processEvidence(head)}`, [head, branch, origin, status])

  const lan = listLanAddresses()
  run.lanAddress = lan[0]?.address ?? null
  run.facts[LOCAL_HOST].lanAddress = run.lanAddress
  run.facts[LOCAL_HOST].platform = `${os.platform()} ${os.arch()}`
  run.facts[LOCAL_HOST].os = os.release()
  addRow(
    run,
    LOCAL_HOST,
    "preflight",
    "Local LAN address",
    run.lanAddress ? "PASS" : "FAIL",
    run.lanAddress ? `${run.lanAddress} on ${lan[0].name}. All IPv4 addresses: ${lan.map((entry) => `${entry.name}=${entry.address}`).join(", ")}` : "no non-internal IPv4 address, so no other machine can reach a hub here",
  )

  const versions = await runLocal(run, "toolchain", "local node and pnpm versions", "sh", ["-c", "node --version; pnpm --version; sw_vers -productVersion 2>/dev/null || uname -r"])
  const [nodeVersion, pnpmVersion, osVersion] = versions.stdout.trim().split(/\r?\n/)
  run.localPnpmVersion = pnpmVersion?.trim() ?? null
  run.facts[LOCAL_HOST].node = nodeVersion?.trim()
  run.facts[LOCAL_HOST].pnpm = run.localPnpmVersion
  run.facts[LOCAL_HOST].os = `${os.platform() === "darwin" ? "macOS" : os.platform()} ${osVersion?.trim() ?? ""}`.trim()
  const localToolchainOk = versions.code === 0 && Boolean(nodeVersion) && Boolean(run.localPnpmVersion)
  addRow(
    run,
    LOCAL_HOST,
    "toolchain",
    "Local Node.js and pnpm",
    localToolchainOk ? "PASS" : "FAIL",
    localToolchainOk ? `node ${nodeVersion}, pnpm ${run.localPnpmVersion}` : processEvidence(versions),
    [versions],
  )
}

async function remotePreflight(run, host) {
  const script = [
    'echo "UNAME_S=$(uname -s)"',
    'echo "UNAME_M=$(uname -m)"',
    'if [ "$(uname -s)" = "Darwin" ]; then echo "OS_VERSION=macOS $(sw_vers -productVersion)"; else . /etc/os-release 2>/dev/null; echo "OS_VERSION=${PRETTY_NAME:-unknown}"; fi',
    'echo "REMOTE_USER=$(id -un)"',
    // The address this machine sees for the SSH client, which is this Mac.
    'echo "SEES_CLIENT_AT=${SSH_CONNECTION%% *}"',
    'echo "REMOTE_TMP=$(mktemp -d "${TMPDIR:-/tmp}/x-editor-fleet.XXXXXX")"',
  ].join("\n")
  const result = await runRemote(run, host, "preflight", "SSH reach, platform, and a temporary folder", script, QUICK_MS)
  const values = parseKeyValueLines(result.stdout)
  const ok = result.code === 0 && Boolean(values["UNAME_S"]) && Boolean(values["REMOTE_TMP"])
  if (values["REMOTE_TMP"]) run.remoteTmp[host] = values["REMOTE_TMP"]
  Object.assign(run.facts[host], {
    platform: values["UNAME_S"] ? `${values["UNAME_S"]} ${values["UNAME_M"] ?? ""}`.trim() : null,
    os: values["OS_VERSION"] ?? null,
    user: values["REMOTE_USER"] ?? null,
    seesThisMacAt: values["SEES_CLIENT_AT"] ?? null,
  })
  run.facts[host].unameS = values["UNAME_S"] ?? null
  addRow(
    run,
    host,
    "preflight",
    "SSH reachable, platform read",
    ok ? "PASS" : "FAIL",
    ok
      ? `${values["OS_VERSION"]}, ${values["UNAME_S"]} ${values["UNAME_M"]}, user ${values["REMOTE_USER"]}, sees this Mac at ${values["SEES_CLIENT_AT"]}`
      : `ssh ${SSH_OPTIONS.join(" ")} ${host} failed: ${processEvidence(result)}. Check that the machine is awake, that sshd runs, and that the name resolves.`,
    [result],
  )
}

// ---------------------------------------------------------------------------
// Phase 2: toolchain
// ---------------------------------------------------------------------------

async function remoteToolchain(run, host) {
  const checks = ["Node.js meets the minimum version", "pnpm is installed"]
  if (skipIfBlocked(run, host, "toolchain", checks)) return
  // The last probe process, so the two rows below can pass it to `addRow`.
  let probeResult = null
  const probeOnce = async (label) => {
    probeResult = await runRemote(run, host, "toolchain", label, TOOLCHAIN_PROBE_SCRIPT, QUICK_MS)
    return parseToolchainProbe(probeResult.stdout)
  }
  let probe = await probeOnce("toolchain probe")
  let assessment = assessToolchain(probe, MINIMUM_NODE_VERSION, run.localPnpmVersion ?? "0")
  const missing = { needNode: assessment.needNode, needPnpm: assessment.needPnpm, pnpmVersion: run.localPnpmVersion ?? "latest" }

  // WHY `run.interrupted`: a probe that the stop cut short printed nothing,
  // so it looks like a machine with no Node.js and no pnpm. A stopped run
  // installs nothing, so it announces no install and gives no advice.
  if ((assessment.needNode || assessment.needPnpm) && run.args.bootstrap && !run.interrupted) {
    say(run, `[${host}] --bootstrap: installing ${[assessment.needNode ? `nvm and Node.js ${BOOTSTRAP_NODE_MAJOR}` : null, assessment.needPnpm ? `pnpm ${run.localPnpmVersion}` : null].filter(Boolean).join(" and ")} in the user's home folder`)
    const result = await runRemote(run, host, "toolchain", "bootstrap install (user scope, no sudo)", buildBootstrapScript(missing), BOOTSTRAP_MS)
    for (const installed of parseInstalledLines(result.stdout)) run.installs.push(`${host}: ${installed}`)
    addRow(run, host, "toolchain", "Bootstrap install ran", result.code === 0 ? "PASS" : "FAIL", `${processEvidence(result)}. Installed: ${parseInstalledLines(result.stdout).join("; ") || "(nothing reported)"}`, [result])
    probe = await probeOnce("toolchain probe after bootstrap")
    assessment = assessToolchain(probe, MINIMUM_NODE_VERSION, run.localPnpmVersion ?? "0")
  }

  run.facts[host].node = probe.nodeVersion
  run.facts[host].pnpm = probe.pnpmVersion
  // WHY: a probe that the stop cut short printed nothing, so "not on PATH"
  // is not true. The row then gives no evidence of its own, and
  // `resolveCheckRow` names only the stop.
  const cutShort = probeResult?.runState === "interrupted"
  addRow(
    run,
    host,
    "toolchain",
    checks[0],
    assessment.nodeOk ? "PASS" : "FAIL",
    probe.nodeVersion
      ? `node ${probe.nodeVersion} at ${probe.nodePath}, need ${MINIMUM_NODE_VERSION} or newer`
      : cutShort
        ? ""
        : "node is not on PATH, after the nvm, Homebrew, and ~/.local/bin preamble",
    [probeResult],
  )
  addRow(
    run,
    host,
    "toolchain",
    checks[1],
    assessment.pnpmOk ? "PASS" : "FAIL",
    probe.pnpmVersion
      ? `pnpm ${probe.pnpmVersion} at ${probe.pnpmPath}; this Mac has ${run.localPnpmVersion}; same major version=${assessment.pnpmMajorMatches}`
      : cutShort
        ? ""
        : "pnpm is not on PATH",
    [probeResult],
  )
  if ((!assessment.nodeOk || !assessment.pnpmOk) && !run.interrupted) {
    const guidance = buildInstallGuidance({ needNode: !assessment.nodeOk, needPnpm: !assessment.pnpmOk, pnpmVersion: run.localPnpmVersion ?? "latest" })
    say(run, `[${host}] The toolchain is incomplete. ${run.args.bootstrap ? "The bootstrap did not fix it." : "Run with --bootstrap, or install by hand:"}`)
    say(run, guidance)
    await appendLog(run, host, "toolchain", `\n${guidance}\n`)
  }
}

// ---------------------------------------------------------------------------
// Phase 3: code sync and install
// ---------------------------------------------------------------------------

async function createBundle(run) {
  run.bundlePath = path.join(run.localTmp, "x-editor.bundle")
  const create = await runLocal(run, "sync", "git bundle create", "git", ["bundle", "create", run.bundlePath, "HEAD", run.branch])
  const verify = create.code === 0 ? await runLocal(run, "sync", "git bundle verify", "git", ["bundle", "verify", run.bundlePath]) : null
  const ok = create.code === 0 && verify?.code === 0
  addRow(
    run,
    LOCAL_HOST,
    "sync",
    "Git bundle of HEAD and the branch",
    ok ? "PASS" : "FAIL",
    ok ? `bundle of ${run.branch} at ${run.localHead}, verified` : processEvidence(verify ?? create),
    verify ? [create, verify] : [create],
  )
  return ok
}

// The bundle row when the bundle does not start: after a stop (the stop
// row also fails the local preflight), or after a failed local preflight.
// WHY a row: every check of the run has one row, so the table shows it.
function skipBundle(run) {
  const reason = reasonNotToStart({ stopped: run.interrupted, blockedReason: `skipped: the preflight phase failed on ${LOCAL_HOST}` })
  addRow(run, LOCAL_HOST, "sync", "Git bundle of HEAD and the branch", "SKIP", reason)
  return false
}

async function remoteSyncAndInstall(run, host, bundleOk) {
  const syncChecks = ["Bundle copied over scp", "Code sync from the bundle", "Remote HEAD matches this Mac"]
  if (skipIfBlocked(run, host, "sync", syncChecks)) {
    skipIfBlocked(run, host, "install", ["pnpm install --frozen-lockfile"])
    return
  }
  if (!bundleOk) {
    for (const check of syncChecks) addRow(run, host, "sync", check, "SKIP", "skipped: the git bundle on this Mac failed")
    skipIfBlocked(run, host, "install", ["pnpm install --frozen-lockfile"])
    return
  }
  const remoteBundle = `${run.remoteTmp[host]}/x-editor.bundle`
  const copy = await runProcess(run, {
    host,
    phase: "sync",
    label: "scp the bundle",
    command: "scp",
    args: [...SSH_OPTIONS.slice(0, 4), "-q", run.bundlePath, `${host}:${remoteBundle}`],
    timeoutMs: TRANSFER_MS,
  })
  addRow(run, host, "sync", syncChecks[0], copy.code === 0 ? "PASS" : "FAIL", copy.code === 0 ? `copied to ${remoteBundle} in ${formatSeconds(copy.durationMs)}` : processEvidence(copy), [copy])
  if (copy.code !== 0) {
    skipIfBlocked(run, host, "install", ["pnpm install --frozen-lockfile"])
    return
  }

  const script = buildSyncScript({ repoPath: run.args.repoPath, bundlePath: remoteBundle, branch: run.branch, originUrl: run.originUrl })
  const result = await runRemote(run, host, "sync", "code sync from the bundle", script, TRANSFER_MS)
  const sync = parseSyncOutput(result.stdout, result.code)
  let syncEvidence
  if (sync.action === "refused-dirty") {
    syncEvidence = `refused: the clone at ${run.args.repoPath} has uncommitted changes, so nothing was reset. Commit or remove them on that machine, then run again. Changes: ${sync.dirtyEntries.join("; ")}`
  } else if (sync.action === "refused-diverged") {
    syncEvidence = `refused: the branch on that machine has commits that this Mac lacks, so nothing was reset: ${sync.localOnlyCommits.join("; ")}`
  } else if (result.code === 0) {
    syncEvidence = `${sync.action === "cloned" ? `cloned into ${run.args.repoPath}, origin set to ${sync.remoteOrigin}` : `fetched the bundle and reset ${sync.remoteBranch} to it`}`
    if (sync.action === "cloned") run.installs.push(`${host}: created the clone ${run.args.repoPath}`)
  } else {
    syncEvidence = processEvidence(result)
  }
  addRow(run, host, "sync", syncChecks[1], result.code === 0 ? "PASS" : "FAIL", syncEvidence, [result])
  const headMatches = result.code === 0 && sync.remoteHead === run.localHead
  run.facts[host].commit = sync.remoteHead
  addRow(
    run,
    host,
    "sync",
    syncChecks[2],
    result.code === 0 ? (headMatches ? "PASS" : "FAIL") : "SKIP",
    result.code === 0 ? `remote ${sync.remoteHead}, local ${run.localHead}` : "skipped: the code sync did not finish",
    [result],
  )

  const installChecks = ["pnpm install --frozen-lockfile"]
  if (skipIfBlocked(run, host, "install", installChecks)) return
  const isLinux = run.facts[host].unameS === "Linux"
  // WHY the two variables: pnpm asks before it rebuilds a `node_modules`
  // that an older install made, and with no terminal it stops instead.
  const installScript = [
    "set -u",
    pidFileLine(run, host, "install"),
    `cd ${repoExpr(run)} || exit 13`,
    "export npm_config_confirm_modules_purge=false pnpm_config_confirm_modules_purge=false",
    'STORE_BEFORE="$(pnpm store path 2>/dev/null | tail -n 1)"',
    'if [ -n "$STORE_BEFORE" ] && [ -e "$STORE_BEFORE" ]; then echo "STORE_EXISTED=yes"; else echo "STORE_EXISTED=no"; fi',
    "pnpm install --frozen-lockfile || exit 30",
    isLinux
      ? [
          'BINDING="$(find node_modules -type f -name rolldown-binding.linux-x64-gnu.node -print -quit 2>/dev/null)"',
          'if [ -z "$BINDING" ]; then',
          '  echo "ROLLDOWN_FIRST_TRY=missing, removing node_modules and installing once more"',
          "  rm -rf node_modules packages/*/node_modules",
          "  pnpm install --frozen-lockfile || exit 31",
          '  BINDING="$(find node_modules -type f -name rolldown-binding.linux-x64-gnu.node -print -quit 2>/dev/null)"',
          "fi",
          'echo "ROLLDOWN_BINDING=${BINDING:-MISSING}"',
          '[ -n "$BINDING" ] || exit 32',
        ].join("\n")
      : ":",
    'echo "PNPM_STORE=$(pnpm store path 2>/dev/null | tail -n 1)"',
  ].join("\n")
  const install = await runRemote(run, host, "install", "pnpm install --frozen-lockfile", installScript, INSTALL_MS)
  const values = parseKeyValueLines(install.stdout)
  run.facts[host].pnpmStore = values["PNPM_STORE"] ?? null
  if (install.code === 0 && values["STORE_EXISTED"] === "no" && values["PNPM_STORE"]) {
    run.installs.push(`${host}: created the pnpm package store ${values["PNPM_STORE"]}`)
  }
  addRow(run, host, "install", installChecks[0], install.code === 0 ? "PASS" : "FAIL", install.code === 0 ? `installed in ${formatSeconds(install.durationMs)}` : processEvidence(install), [install])
  if (isLinux && (install.code === 0 || install.code === 32)) {
    const binding = values["ROLLDOWN_BINDING"]
    addRow(
      run,
      host,
      "install",
      "rolldown Linux native binding present",
      binding && binding !== "MISSING" ? "PASS" : "FAIL",
      `${binding ?? "not reported"}${values["ROLLDOWN_FIRST_TRY"] ? ` (first try: ${values["ROLLDOWN_FIRST_TRY"]})` : ""}`,
      [install],
    )
  }
}

// ---------------------------------------------------------------------------
// Phase 4: unit checks
// ---------------------------------------------------------------------------

async function unitChecks(run, host) {
  const checks = ["pnpm typecheck", "pnpm test"]
  if (run.args.skipUnit) {
    for (const check of checks) addRow(run, host, "unit", check, "SKIP", "skipped: --skip-unit")
    return
  }
  if (skipIfBlocked(run, host, "unit", checks)) return
  const runStep = (label, command, timeoutMs) =>
    host === LOCAL_HOST
      ? runLocal(run, "unit", label, "pnpm", [command], { timeoutMs })
      : runRemote(run, host, "unit", label, [pidFileLine(run, host, `unit-${command}`), `cd ${repoExpr(run)} || exit 13`, `pnpm ${command}`].join("\n"), timeoutMs)
  const typecheck = await runStep("pnpm typecheck", "typecheck", TYPECHECK_MS)
  addRow(run, host, "unit", checks[0], typecheck.code === 0 ? "PASS" : "FAIL", typecheck.code === 0 ? `exit 0 in ${formatSeconds(typecheck.durationMs)}` : processEvidence(typecheck), [typecheck])
  const test = await runStep("pnpm test", "test", TEST_MS)
  const summary = parseVitestSummary(test.stdout)
  run.facts[host].tests = formatVitestSummary(summary)
  addRow(
    run,
    host,
    "unit",
    checks[1],
    test.code === 0 && summary.totals.failed === 0 && summary.packages.length > 0 ? "PASS" : "FAIL",
    `${formatVitestSummary(summary)}; ${test.code === 0 ? `exit 0 in ${formatSeconds(test.durationMs)}` : processEvidence(test)}`,
    [test],
  )
}

// ---------------------------------------------------------------------------
// Phase 5: live sync
// ---------------------------------------------------------------------------

function waitForHubBanner(child, timeoutMs) {
  return new Promise((resolve) => {
    let buffer = ""
    const onData = (chunk) => {
      buffer += chunk.toString()
      if (buffer.includes("x-editor hub is running")) done(true)
    }
    const timer = setTimeout(() => done(false), timeoutMs)
    function done(ok) {
      clearTimeout(timer)
      child.stdout.off("data", onData)
      child.off("exit", onExit)
      resolve({ ok, output: buffer })
    }
    function onExit() {
      done(false)
    }
    child.stdout.on("data", onData)
    child.once("exit", onExit)
  })
}

async function startFleetHub(run) {
  const port = await getFreePort()
  const dataDir = path.join(run.localTmp, "hub-data")
  await mkdir(dataDir, { recursive: true })
  const child = spawn(process.execPath, HUB_ARGS, {
    cwd: HUB_DIR,
    env: {
      ...process.env,
      X_EDITOR_HUB_PORT: String(port),
      X_EDITOR_HUB_DATA_DIR: dataDir,
      X_EDITOR_HUB_HOST: "0.0.0.0",
      // NEVER the user's real Google Drive, on any hub this script starts.
      X_EDITOR_DRIVE: "0",
    },
    stdio: ["ignore", "pipe", "pipe"],
  })
  const hub = { child, port, dataDir, output: "" }
  child.stdout.on("data", (chunk) => {
    hub.output += chunk.toString()
  })
  child.stderr.on("data", (chunk) => {
    hub.output += chunk.toString()
  })
  run.hub = hub
  const banner = await waitForHubBanner(child, HUB_START_MS)
  // The same process state as a `runProcess` result, for `addRow`.
  return { ...banner, hub, runState: run.interrupted ? "interrupted" : "finished" }
}

async function stopFleetHub(run) {
  const hub = run.hub
  if (!hub) return null
  run.hub = null
  if (hub.child.exitCode === null && hub.child.signalCode === null) {
    const exited = new Promise((resolve) => hub.child.once("exit", (code, signal) => resolve({ code, signal })))
    hub.child.kill("SIGTERM")
    const outcome = await Promise.race([exited, new Promise((resolve) => setTimeout(() => resolve(null), 10_000))])
    if (outcome === null) {
      hub.child.kill("SIGKILL")
      await exited
    }
  }
  const free = await isPortFree(hub.port)
  await appendLog(run, LOCAL_HOST, "livesync", `===== fleet hub output (port ${hub.port}) =====\n${hub.output}\nexit code: ${hub.child.exitCode ?? "none"}, signal: ${hub.child.signalCode ?? "none"}\n\n`)
  return { port: hub.port, free, exitCode: hub.child.exitCode, signal: hub.child.signalCode }
}

// Runs one headless sync client on one machine. `wallMs` includes the SSH
// connection and the process start, so it is not a network latency number.
async function runSyncClient(run, host, { room, text, waitFor, holdMs, label }) {
  const hubUrl = run.hubUrlFor[host]
  const clientArgs = ["--hub", hubUrl, "--room", room, "--timeout-ms", String(CLIENT_TIMEOUT_MS)]
  if (text) clientArgs.push("--text", text)
  for (const marker of waitFor) clientArgs.push("--wait-for", marker)
  if (holdMs > 0) clientArgs.push("--hold-ms", String(holdMs))
  const result =
    host === LOCAL_HOST
      ? await runProcess(run, { host, phase: "livesync", label, command: process.execPath, args: [...CLIENT_ARGS, ...clientArgs], cwd: HUB_DIR, timeoutMs: CLIENT_PROCESS_MS })
      : await runRemote(
          run,
          host,
          "livesync",
          label,
          [`cd ${repoExpr(run)} || exit 13`, `exec packages/hub/node_modules/.bin/tsx scripts/remote-sync-client.mjs ${clientArgs.map(quoteForShell).join(" ")}`].join("\n"),
          CLIENT_PROCESS_MS,
        )
  let parsed = null
  let parseError = null
  try {
    parsed = findAndParseResultLine(result.stdout)
  } catch (error) {
    parseError = describeFailure(error)
  }
  return { result, parsed, parseError, wallMs: result.durationMs }
}

function describeClient(outcome) {
  const { parsed, parseError, result, wallMs } = outcome
  if (parsed?.ok === true) {
    return `text now "${parsed.finalText ?? parsed.textBeforeInsert}", synced after ${parsed.syncMs ?? "?"} ms, waited ${parsed.waitMs ?? 0} ms for earlier markers, client ran ${parsed.tookMs} ms, wall ${wallMs} ms including SSH and process start`
  }
  if (parsed?.ok === false) return `client failed: ${parsed.error} (state ${parsed.finalConnectionState}); ${processEvidence(result)}`
  return `no result line: ${parseError}; ${processEvidence(result)}`
}

async function liveSync(run) {
  // WHY: a stopped run starts no hub and no client. The hub does not go
  // through `runProcess`, so nothing else refuses to start it.
  if (run.interrupted) {
    addRow(run, LOCAL_HOST, "livesync", "Three-machine live sync test", "SKIP", NOT_STARTED_EVIDENCE)
    return
  }
  const participants = run.hosts.filter((host) => run.trackers[host].blockedReason("livesync") === null)
  const blocked = run.hosts.filter((host) => !participants.includes(host))
  for (const host of blocked) addRow(run, host, "livesync", "Takes part in the live sync test", "SKIP", run.trackers[host].blockedReason("livesync"))
  if (!participants.includes(LOCAL_HOST) || participants.length < 2 || !run.lanAddress) {
    addRow(run, LOCAL_HOST, "livesync", "Three-machine live sync test", "SKIP", `skipped: needs this Mac, its LAN address, and at least one ready remote machine. Ready: ${participants.join(", ") || "none"}`)
    return
  }

  const started = await startFleetHub(run)
  addRow(
    run,
    LOCAL_HOST,
    "livesync",
    "Fleet hub started on this Mac",
    started.ok ? "PASS" : "FAIL",
    started.ok ? `listening on 0.0.0.0:${started.hub.port}, data in a temporary folder, X_EDITOR_DRIVE=0` : `the hub did not print its ready line within ${formatSeconds(HUB_START_MS)}: ${lastLines(started.output)}`,
    [started],
  )
  if (!started.ok) {
    await stopFleetHub(run)
    return
  }
  // Each machine connects through the address it sees for this Mac, which
  // is the LAN address in a plain home network.
  for (const host of participants) {
    const address = host === LOCAL_HOST ? run.lanAddress : chooseHubAddress(run.facts[host].seesThisMacAt, run.lanAddress)
    run.hubUrlFor[host] = `ws://${address}:${started.hub.port}`
    run.facts[host].hubUrl = run.hubUrlFor[host]
  }
  run.facts[LOCAL_HOST].fleetHub = `ws://${run.lanAddress}:${started.hub.port}`

  try {
    // Sequential chain: each machine waits for the markers of the machines
    // before it, then writes its own. A fresh client on this Mac reads all.
    const sequentialRoom = `fleet-${run.runId}-sequential`
    const written = []
    for (const host of participants) {
      const marker = `seq-${host.replace(/[^A-Za-z0-9]/g, "")}-${randomToken()}`
      const outcome = await runSyncClient(run, host, { room: sequentialRoom, text: marker, waitFor: [...written], holdMs: 1000, label: `sequential: wait for ${written.length} marker(s), write ${marker}` })
      const finalText = outcome.parsed?.finalText ?? ""
      const ok = outcome.parsed?.ok === true && [...written, marker].every((expected) => finalText.includes(expected))
      addRow(run, host, "livesync", `Sequential hop: read ${written.length} earlier marker(s), then write its own`, ok ? "PASS" : "FAIL", describeClient(outcome), [outcome.result])
      run.liveSync.hops.push(`sequential ${host}: wall ${outcome.wallMs} ms, client ${outcome.parsed?.tookMs ?? "?"} ms, waited ${outcome.parsed?.waitMs ?? "?"} ms`)
      if (ok) written.push(marker)
    }
    const reader = await runSyncClient(run, LOCAL_HOST, { room: sequentialRoom, text: "", waitFor: written, holdMs: 0, label: "sequential: a fresh client reads every marker" })
    const readerText = reader.parsed?.finalText ?? ""
    // A machine that could not write already has its own FAIL row, so this
    // row checks only the markers that were written.
    addRow(
      run,
      LOCAL_HOST,
      "livesync",
      "Sequential: a fresh client on this Mac reads every written marker",
      reader.parsed?.ok === true && written.length > 0 && written.every((marker) => readerText.includes(marker)) ? "PASS" : "FAIL",
      `${describeClient(reader)}; ${written.length} of ${participants.length} machines wrote a marker: ${JSON.stringify(written)}`,
      [reader.result],
    )
    run.liveSync.hops.push(`sequential fresh read on this Mac: wall ${reader.wallMs} ms`)

    // Concurrent writes: every machine writes at the same time, then a
    // fresh client on every machine reads the room.
    const concurrentRoom = `fleet-${run.runId}-concurrent`
    const markers = Object.fromEntries(participants.map((host) => [host, `par-${host.replace(/[^A-Za-z0-9]/g, "")}-${randomToken()}`]))
    const writers = await Promise.all(
      participants.map((host) => runSyncClient(run, host, { room: concurrentRoom, text: markers[host], waitFor: [], holdMs: 3000, label: `concurrent: write ${markers[host]}` })),
    )
    participants.forEach((host, index) => {
      const outcome = writers[index]
      addRow(run, host, "livesync", "Concurrent write", outcome.parsed?.ok === true ? "PASS" : "FAIL", describeClient(outcome), [outcome.result])
      run.liveSync.hops.push(`concurrent write ${host}: wall ${outcome.wallMs} ms`)
    })
    const allMarkers = participants.filter((_, index) => writers[index].parsed?.ok === true).map((host) => markers[host])
    const readers = await Promise.all(
      participants.map((host) => runSyncClient(run, host, { room: concurrentRoom, text: "", waitFor: allMarkers, holdMs: 0, label: "concurrent: a fresh client reads the room" })),
    )
    const finalTexts = {}
    participants.forEach((host, index) => {
      const outcome = readers[index]
      if (outcome.parsed?.ok === true) finalTexts[host] = outcome.parsed.finalText ?? outcome.parsed.textBeforeInsert
      addRow(run, host, "livesync", "Concurrent: a fresh client reads the room", outcome.parsed?.ok === true ? "PASS" : "FAIL", describeClient(outcome), [outcome.result])
      run.liveSync.hops.push(`concurrent fresh read ${host}: wall ${outcome.wallMs} ms`)
    })
    // The markers of the writers that succeeded, and the texts of the readers
    // that succeeded. A failed writer or reader has its own FAIL row above.
    const convergence = checkConvergence(finalTexts, allMarkers)
    addRow(
      run,
      LOCAL_HOST,
      "livesync",
      "Concurrent: every machine ends with the same text, holding every marker",
      convergence.identical && convergence.allPresent && Object.keys(finalTexts).length >= 2 ? "PASS" : "FAIL",
      `${Object.keys(finalTexts).length} of ${participants.length} machines read the room; final texts=${JSON.stringify(finalTexts)}${convergence.missing.length > 0 ? `; missing: ${convergence.missing.join(", ")}` : ""}`,
      readers.map((outcome) => outcome.result),
    )
  } finally {
    const stopped = await stopFleetHub(run)
    if (stopped) {
      addRow(
        run,
        LOCAL_HOST,
        "livesync",
        "Fleet hub stopped and its port is free",
        stopped.free ? "PASS" : "FAIL",
        `port ${stopped.port} free=${stopped.free}, hub exit code ${stopped.exitCode ?? "none"}, signal ${stopped.signal ?? "none"}`,
      )
    }
  }
}

// ---------------------------------------------------------------------------
// Phase 6: desktop
// ---------------------------------------------------------------------------

async function copyLocalReport(run, host, reportPath) {
  if (!reportPath || !existsSync(reportPath)) return "no report file"
  const target = path.join(run.logDir, host, "6-verify-desktop-report.txt")
  await copyFile(reportPath, target)
  await rm(reportPath, { force: true })
  return target
}

async function fetchRemoteReport(run, host, reportPath) {
  if (!reportPath) return "no report path in the output"
  const target = path.join(run.logDir, host, "6-verify-desktop-report.txt")
  const copy = await runProcess(run, { host, phase: "desktop", label: "scp the verify-desktop report", command: "scp", args: [...SSH_OPTIONS.slice(0, 4), "-q", `${host}:${reportPath}`, target], timeoutMs: TRANSFER_MS })
  if (copy.code !== 0) return `copy failed: ${processEvidence(copy)}`
  // The report now lives in the log folder. The copy in the remote
  // temporary directory is removed, like every other file this run made.
  await runRemote(run, host, "desktop", "remove the remote report copy", `rm -f ${quoteForShell(reportPath)}`, QUICK_MS)
  return target
}

function desktopRow(run, host, result, parsedOutput, reportTarget, extra) {
  const { passed, failed, resultLine } = parsedOutput
  if (result.code === 0 && failed === 0) {
    addRow(run, host, "desktop", "pnpm verify-desktop", "PASS", `${resultLine} in ${formatSeconds(result.durationMs)}; report ${reportTarget}${extra}`, [result])
    return
  }
  const guiError = findGuiAccessError(`${result.stdout}\n${result.stderr}`)
  if (resultLine === null && guiError !== null) {
    // Part 4.4: a GUI access failure is a SKIP with the exact error.
    addRow(run, host, "desktop", "pnpm verify-desktop", "SKIP", `the harness could not reach a graphical session: "${guiError}"; report ${reportTarget}${extra}`, [result])
    return
  }
  addRow(run, host, "desktop", "pnpm verify-desktop", "FAIL", `${resultLine ?? "no RESULT line"} (passed ${passed ?? "?"}, failed ${failed ?? "?"}); ${processEvidence(result)}; report ${reportTarget}${extra}`, [result])
}

async function localDesktop(run) {
  const result = await runLocal(run, "desktop", "pnpm verify-desktop", "pnpm", ["verify-desktop"], { timeoutMs: DESKTOP_MS })
  const parsed = parseVerifyDesktopOutput(result.stdout)
  const report = await copyLocalReport(run, LOCAL_HOST, parsed.reportPath)
  desktopRow(run, LOCAL_HOST, result, parsed, report, "")
}

async function remoteDesktop(run, host) {
  const unameS = run.facts[host].unameS
  if (unameS === "Linux") {
    const probe = await runRemote(
      run,
      host,
      "desktop",
      "graphical session probe",
      [
        'ME="$(id -u)"',
        "loginctl list-sessions --no-legend 2>/dev/null | while read -r SID SUID REST; do",
        '  [ "$SUID" = "$ME" ] || continue',
        '  echo "SESSION=$SID $(loginctl show-session "$SID" -p Type --value) remote=$(loginctl show-session "$SID" -p Remote --value) active=$(loginctl show-session "$SID" -p Active --value)"',
        "done",
        "systemctl --user show-environment 2>/dev/null",
        'echo "USERNS_RESTRICT=$(cat /proc/sys/kernel/apparmor_restrict_unprivileged_userns 2>/dev/null || echo unknown)"',
      ].join("\n"),
      QUICK_MS,
    )
    const sessions = probe.stdout.split(/\r?\n/).filter((line) => line.startsWith("SESSION="))
    const graphical = sessions.find((line) => /\s(wayland|x11)\s+remote=no\s+active=yes/.test(line))
    const environment = pickGuiEnvironment(probe.stdout)
    const userns = parseKeyValueLines(probe.stdout)["USERNS_RESTRICT"] ?? "unknown"
    if (!graphical || (!environment["DISPLAY"] && !environment["WAYLAND_DISPLAY"])) {
      addRow(run, host, "desktop", "Graphical login session found", "SKIP", `no active local wayland or x11 session with a display for this user. Sessions: ${sessions.join("; ") || "none"}`, [probe])
      addRow(run, host, "desktop", "pnpm verify-desktop", "SKIP", "skipped: no graphical session to show the window", [probe])
      return
    }
    addRow(run, host, "desktop", "Graphical login session found", "PASS", `${graphical.slice("SESSION=".length)}; environment ${JSON.stringify(environment)}`, [probe])
    // Part 4.4: the sandbox goes off for this test harness only.
    const sandboxNote = `The Chromium sandbox is OFF for the verify-desktop run on ${host} only (X_EDITOR_VERIFY_ELECTRON_ARGS=--no-sandbox). Reason: Ubuntu 24.04 restricts unprivileged user namespaces (apparmor_restrict_unprivileged_userns=${userns}), and node_modules/electron/dist/chrome-sandbox is not SUID root. The application code never sets this flag.`
    say(run, `[${host}] ${sandboxNote}`)
    run.notes.push(sandboxNote)
    const script = [
      buildEnvExports(environment),
      "export X_EDITOR_VERIFY_ELECTRON_ARGS=--no-sandbox",
      pidFileLine(run, host, "desktop"),
      `cd ${repoExpr(run)} || exit 13`,
      "pnpm verify-desktop",
      "CODE=$?",
      'echo "CHROME_SANDBOX_MODE=$(stat -c %a:%U node_modules/electron/dist/chrome-sandbox 2>/dev/null || find node_modules/.pnpm -path "*electron/dist/chrome-sandbox" -exec stat -c %a:%U {} \\; 2>/dev/null | head -n 1)"',
      "exit $CODE",
    ].join("\n")
    const result = await runRemote(run, host, "desktop", "pnpm verify-desktop (first run downloads Electron, about 300 MB)", script, DESKTOP_MS)
    const parsed = parseVerifyDesktopOutput(result.stdout)
    const report = await fetchRemoteReport(run, host, parsed.reportPath)
    const sandboxMode = parseKeyValueLines(result.stdout)["CHROME_SANDBOX_MODE"]
    desktopRow(run, host, result, parsed, report, `; chrome-sandbox mode:owner=${sandboxMode || "unknown"}`)
    return
  }
  if (unameS === "Darwin") {
    const probe = await runRemote(
      run,
      host,
      "desktop",
      "GUI session probe",
      [
        'echo "CONSOLE_USER=$(stat -f %Su /dev/console)"',
        'echo "ME=$(id -un)"',
        'if pgrep -u "$(id -u)" -x loginwindow >/dev/null; then echo "LOGINWINDOW=yes"; else echo "LOGINWINDOW=no"; fi',
        'if pgrep -u "$(id -u)" -x Dock >/dev/null; then echo "DOCK=yes"; else echo "DOCK=no"; fi',
      ].join("\n"),
      QUICK_MS,
    )
    const values = parseKeyValueLines(probe.stdout)
    const hasGui = values["CONSOLE_USER"] === values["ME"] && values["LOGINWINDOW"] === "yes" && values["DOCK"] === "yes"
    const guiEvidence = `console user=${values["CONSOLE_USER"]}, SSH user=${values["ME"]}, loginwindow=${values["LOGINWINDOW"]}, Dock=${values["DOCK"]}`
    if (!hasGui) {
      addRow(run, host, "desktop", "GUI session of the SSH user found", "SKIP", `no GUI session of this user: ${guiEvidence}`, [probe])
      addRow(run, host, "desktop", "pnpm verify-desktop", "SKIP", "skipped: a macOS app started over SSH needs a console GUI session of the same user", [probe])
      return
    }
    addRow(run, host, "desktop", "GUI session of the SSH user found", "PASS", guiEvidence, [probe])
    const script = [pidFileLine(run, host, "desktop"), `cd ${repoExpr(run)} || exit 13`, "pnpm verify-desktop"].join("\n")
    const result = await runRemote(run, host, "desktop", "pnpm verify-desktop (first run downloads Electron)", script, DESKTOP_MS)
    const parsed = parseVerifyDesktopOutput(result.stdout)
    const report = await fetchRemoteReport(run, host, parsed.reportPath)
    desktopRow(run, host, result, parsed, report, "")
    return
  }
  addRow(run, host, "desktop", "pnpm verify-desktop", "SKIP", `unknown platform "${unameS}", not attempted`)
}

// Names the Electron download cache on a remote machine, so the summary
// can say where the first-launch download went.
async function noteElectronCache(run, host) {
  const result = await runRemote(
    run,
    host,
    "desktop",
    "find the Electron download cache",
    'for DIR in "$HOME/Library/Caches/electron" "$HOME/.cache/electron"; do [ -d "$DIR" ] && echo "ELECTRON_CACHE=$DIR $(du -sh "$DIR" 2>/dev/null | cut -f1)"; done; :',
    QUICK_MS,
  )
  const cache = parseKeyValueLines(result.stdout)["ELECTRON_CACHE"]
  if (cache) run.notes.push(`${host}: the Electron download cache of verify-desktop is ${cache}.`)
}

async function desktopChecks(run) {
  for (const host of run.hosts) {
    if (run.args.skipDesktop) {
      addRow(run, host, "desktop", "pnpm verify-desktop", "SKIP", "skipped: --skip-desktop")
      continue
    }
    if (skipIfBlocked(run, host, "desktop", ["pnpm verify-desktop"])) continue
    // One machine at a time: the checks start their own hubs and windows.
    if (host === LOCAL_HOST) await localDesktop(run)
    else {
      await remoteDesktop(run, host)
      await noteElectronCache(run, host)
    }
  }
}

// ---------------------------------------------------------------------------
// Cleanup
// ---------------------------------------------------------------------------

async function cleanup(run) {
  run.cleaningUp = true
  const stopped = await stopFleetHub(run).catch((error) => ({ error: describeFailure(error) }))
  if (stopped?.error) say(run, `[local] stopping the fleet hub failed: ${stopped.error}`)
  for (const child of run.children) child.kill("SIGTERM")

  // WHY a new flag: cleanup must run its own SSH calls even after an
  // interrupt, and `runProcess` refuses new work once `interrupted` is set.
  const wasInterrupted = run.interrupted
  run.interrupted = false
  await Promise.all(
    run.remoteHosts
      .filter((host) => run.remoteTmp[host])
      .map(async (host) => {
        const tmp = run.remoteTmp[host]
        const script = buildRemoteCleanupScript({ tmp, runId: run.runId })
        const result = await runRemote(run, host, "cleanup", "stop this run's remote processes, remove the bundle and the temporary folder", script, QUICK_MS, { detached: true })
        const values = parseKeyValueLines(result.stdout)
        const stopped = [values["STOPPED_CLIENTS"] === "yes" ? "stopped leftover sync clients of this run" : null, result.stdout.includes("STOPPED_GROUP=") ? "stopped leftover step process groups of this run" : null].filter(Boolean)
        addRow(
          run,
          host,
          "cleanup",
          "Bundle and temporary folder removed",
          values["TMP_GONE"] === "yes" ? "PASS" : "FAIL",
          values["TMP_GONE"] === "yes" ? `removed ${tmp}${stopped.length > 0 ? `; ${stopped.join("; ")}` : "; no process of this run was left"}` : processEvidence(result),
        )
      }),
  )
  run.interrupted = wasInterrupted
  if (run.localTmp) {
    await rm(run.localTmp, { recursive: true, force: true })
    const gone = !existsSync(run.localTmp)
    addRow(run, LOCAL_HOST, "cleanup", "Local bundle and hub data removed", gone ? "PASS" : "FAIL", gone ? `removed ${run.localTmp}` : `still present: ${run.localTmp}`)
  }
}

// ---------------------------------------------------------------------------
// Summary
// ---------------------------------------------------------------------------

async function writeSummary(run) {
  const finishedAt = new Date().toISOString()
  const summary = buildSummary({
    startedAt: run.startedAt,
    finishedAt,
    commit: run.localHead ?? "unknown",
    branch: run.branch ?? "unknown",
    lanAddress: run.lanAddress ?? null,
    hosts: run.facts,
    rows: run.rows,
    liveSync: run.liveSync,
    installs: run.installs,
    logDir: run.logDir,
    notes: run.notes,
  })
  await mkdir(run.logDir, { recursive: true })
  await writeFile(path.join(run.logDir, "summary.json"), `${redactSecrets(JSON.stringify(summary, null, 2))}\n`, "utf-8")
  await writeFile(path.join(run.logDir, "summary.txt"), redactSecrets(formatSummaryText(summary)), "utf-8")
  return summary
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

async function main() {
  const parsed = parseFleetArgs(process.argv.slice(2))
  if (!parsed.ok) {
    console.error(parsed.error)
    console.error("")
    console.error(USAGE_TEXT)
    process.exitCode = 2
    return
  }
  if (parsed.args.help) {
    console.log(USAGE_TEXT)
    return
  }

  const run = createRun(parsed.args)
  await mkdir(run.logDir, { recursive: true })
  for (const host of run.hosts) await mkdir(path.join(run.logDir, host), { recursive: true })
  run.localTmp = await mkdtemp(path.join(os.tmpdir(), "x-editor-fleet-"))

  // WHY `stopSignal` and not `interrupted`: `cleanup` clears `interrupted`
  // while its own steps run. A second Ctrl+C then read as a first one: it
  // added a second "Run interrupted" row and stopped the cleanup steps.
  // Now any later signal, or one during the cleanup, only prints a line.
  const onSignal = (signal) => {
    if (run.stopSignal !== null || run.cleaningUp) {
      say(run, `\n${signal} received. The run is already stopping. The cleanup runs to its end, so no step of this run stays on a remote machine.`)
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

  say(run, `x-editor fleet test. Run ${run.runId}, started ${run.startedAt}`)
  say(run, `Machines: this Mac (${LOCAL_HOST}) and ${run.remoteHosts.join(", ")}. Remote clone: ${run.args.repoPath}. Bootstrap allowed: ${run.args.bootstrap}`)
  say(run, `Logs: ${run.logDir}`)
  say(run, "")

  try {
    say(run, "== Phase 1: preflight ==")
    await Promise.all([localPreflight(run), ...run.remoteHosts.map((host) => remotePreflight(run, host))])

    say(run, "== Phase 2: toolchain ==")
    await Promise.all(run.remoteHosts.map((host) => remoteToolchain(run, host)))

    say(run, "== Phase 3: code sync and install ==")
    const bundleOk = run.trackers[LOCAL_HOST].outcome("preflight") === "PASS" ? await createBundle(run) : skipBundle(run)
    await Promise.all(run.remoteHosts.map((host) => remoteSyncAndInstall(run, host, bundleOk)))

    say(run, "== Phase 4: unit checks on every machine at once ==")
    await Promise.all(run.hosts.map((host) => unitChecks(run, host)))

    say(run, "== Phase 5: three-machine live sync ==")
    await liveSync(run)

    say(run, "== Phase 6: desktop app, one machine at a time ==")
    await desktopChecks(run)
  } catch (error) {
    addRow(run, LOCAL_HOST, "preflight", "Fleet script error", "FAIL", `the script threw: ${describeFailure(error)}`)
  } finally {
    say(run, "== Cleanup ==")
    await cleanup(run).catch((error) => {
      say(run, `[local] cleanup failed: ${describeFailure(error)}`)
    })
    const summary = await writeSummary(run)
    say(run, "")
    say(run, "== Summary ==")
    say(run, formatResultsTable(run.rows))
    say(run, "")
    say(run, formatResultLine(summarizeRows(run.rows)))
    say(run, `Log folder: ${run.logDir}`)
    await writeFile(path.join(run.logDir, "run.log"), `${run.transcript.join("\n")}\n`, "utf-8")
    process.exitCode = run.interrupted ? 130 : summary.totals.failed > 0 ? 1 : 0
  }
}

main().catch((error) => {
  console.error(`[fleet] FATAL: ${describeFailure(error)}`)
  process.exitCode = 1
})
