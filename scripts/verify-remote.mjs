#!/usr/bin/env node
// SSH-driven remote verification (Part 1 of the brief). Runs FROM this
// Mac and drives a remote machine over SSH, so the user runs exactly one
// command here and never has to sit at the remote machine's own
// keyboard. Matches `scripts/verify-desktop.mjs`'s table format, its
// PASS/FAIL/SKIP evidence style, and its `finally`-block cleanup
// discipline, and `scripts/setup-ubuntu.sh`'s refusal pattern: this
// script reports what is missing and stops, it never silently works
// around a missing tool by installing one, unless the caller explicitly
// opts in with `--bootstrap`.
//
// The user's request, quoted exactly, asked on 2026-09-22: "when you
// write an ubuntu test script, can you use ssh from this machine to
// remote control it and completely automate the test from this
// machine?" This script is that automation, generalised to any SSH
// host name declared in `~/.ssh/config`, not only an Ubuntu one.
import { spawn } from "node:child_process"
import { mkdtemp, rm, writeFile } from "node:fs/promises"
import net from "node:net"
import os from "node:os"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { isNodeVersionSupported, MINIMUM_NODE_VERSION } from "./check-node-version.mjs"
import { findAndParseResultLine } from "./remote-sync-result.mjs"

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const REPO_ROOT = path.resolve(__dirname, "..")
const HUB_DIR = path.join(REPO_ROOT, "packages/hub")
const TSX_BIN = path.join(HUB_DIR, "node_modules/.bin/tsx")
const HUB_ENTRY = path.join(HUB_DIR, "src/index.ts")
const REMOTE_CLIENT_SCRIPT = path.join(REPO_ROOT, "scripts/remote-sync-client.mjs")

const SSH_CONNECT_TIMEOUT_S = 8
// `-o BatchMode=yes` everywhere this script calls `ssh`, not only in the
// preflight check: it turns a missing or unaccepted key into an
// immediate, catchable failure instead of a hung process waiting on a
// password prompt nobody can answer over this non-interactive pipe.
const SSH_BASE_OPTS = ["-o", "BatchMode=yes", "-o", `ConnectTimeout=${SSH_CONNECT_TIMEOUT_S}`]

const HUB_START_TIMEOUT_MS = 10000
const QUICK_SSH_TIMEOUT_MS = 15000
const INSTALL_SSH_TIMEOUT_MS = 300000
const SYNC_CLIENT_TIMEOUT_MS = 20000
const DESKTOP_VERIFY_TIMEOUT_MS = 240000

function printUsage() {
  console.error(
    [
      "Usage: pnpm verify-remote [--host <sshHost>] [--repo-path <path>] [--bootstrap]",
      "",
      "  --host <sshHost>    SSH host name from ~/.ssh/config. Default: my-linux.",
      "  --repo-path <path>  Remote clone location. Default: ~/projects/x-editor.",
      "  --bootstrap         Allow installing Node.js and pnpm on the remote machine.",
      "                      Without this flag, a missing tool is reported and this",
      "                      script exits 1. It never installs anything by itself.",
    ].join("\n"),
  )
}

function parseArgs(argv) {
  const args = { host: "my-linux", repoPath: "~/projects/x-editor", bootstrap: false }
  for (let index = 0; index < argv.length; index += 1) {
    const flag = argv[index]
    if (flag === "--host") {
      args.host = argv[index + 1] ?? args.host
      index += 1
    } else if (flag === "--repo-path") {
      args.repoPath = argv[index + 1] ?? args.repoPath
      index += 1
    } else if (flag === "--bootstrap") {
      args.bootstrap = true
    } else if (flag === "--help") {
      printUsage()
      process.exit(0)
    }
  }
  return args
}

// A general child-process runner with its own timer-based timeout, since
// this script runs on macOS, where the `timeout` shell command does not
// exist by default (confirmed on this machine, 2026-09-22). Every SSH
// call in this file goes through this function, so a remote machine that
// hangs mid-command can never hang this script forever.
function runCommand(command, args, options = {}) {
  const { timeoutMs = QUICK_SSH_TIMEOUT_MS, env = process.env } = options
  return new Promise((resolve) => {
    const child = spawn(command, args, { env, stdio: ["ignore", "pipe", "pipe"] })
    let stdout = ""
    let stderr = ""
    let timedOut = false
    const timer = setTimeout(() => {
      timedOut = true
      child.kill("SIGKILL")
    }, timeoutMs)
    child.stdout.on("data", (chunk) => {
      stdout += chunk.toString()
    })
    child.stderr.on("data", (chunk) => {
      stderr += chunk.toString()
    })
    child.on("error", (error) => {
      clearTimeout(timer)
      resolve({ code: null, stdout, stderr: `${stderr}\n${error.message}`, timedOut })
    })
    child.on("close", (code) => {
      clearTimeout(timer)
      resolve({ code, stdout, stderr, timedOut })
    })
  })
}

function runSsh(host, remoteCommand, options = {}) {
  return runCommand("ssh", [...SSH_BASE_OPTS, host, remoteCommand], options)
}

function quoteForRemoteShell(value) {
  // Wraps in single quotes, escaping any single quote in `value` with the
  // standard `'\''` shell idiom, so a room name or marker text with no
  // control characters can never break out of its argument, even though
  // every value this script itself generates is already a plain
  // alphanumeric token (see `randomToken` below).
  return `'${value.replace(/'/g, "'\\''")}'`
}

// A leading `~` inside single quotes never expands, on any POSIX shell:
// tilde expansion only ever applies to an UNQUOTED tilde. A first, real
// SSH run against `my-linux` (2026-09-22, see the Phase 3 report)
// caught this directly: `cd '~/projects/x-editor'` failed with "No such
// file or directory" on a real machine, because the remote shell went
// looking for a literal directory named `~`. This rewrites a leading
// `~/` into an UNQUOTED `"$HOME"` (double quotes still allow variable
// expansion) concatenated with a safely single-quoted remainder, the
// standard fix for this exact class of bug. `suffix` lets a caller
// append a literal tail, for example `/.git`, without building a second
// quoted expression and concatenating it by hand at every call site.
function remotePathExpr(remotePath, suffix = "") {
  if (remotePath === "~") return `"$HOME"${quoteForRemoteShell(suffix)}`
  if (remotePath.startsWith("~/")) return `"$HOME"${quoteForRemoteShell(remotePath.slice(1) + suffix)}`
  return quoteForRemoteShell(remotePath + suffix)
}

function randomToken(prefix) {
  return `${prefix}-${Math.random().toString(36).slice(2, 10)}`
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

// Mirrors `packages/hub/src/banner.ts`'s `listLanAddresses`, kept as its
// own small copy here rather than imported, so this orchestrator's own
// top-level imports stay plain Node builtins plus two same-directory
// relative files. Both readings of `os.networkInterfaces()` must agree,
// and they do, because both read the same live OS call, not a hard-coded
// address (Part 1.3 of the brief: "Do not hard-code `192.0.2.14`").
function listLanAddresses() {
  const interfaces = os.networkInterfaces()
  const addresses = []
  for (const entries of Object.values(interfaces)) {
    if (!entries) continue
    for (const entry of entries) {
      if (entry.family === "IPv4" && !entry.internal) addresses.push(entry.address)
    }
  }
  return addresses
}

function waitForOutput(child, needle, timeoutMs) {
  return new Promise((resolve, reject) => {
    let buffer = ""
    const onData = (chunk) => {
      buffer += chunk.toString()
      if (buffer.includes(needle)) {
        cleanup()
        resolve(buffer)
      }
    }
    const timer = setTimeout(() => {
      cleanup()
      reject(new Error(`Timed out after ${timeoutMs}ms waiting for "${needle}". Output so far:\n${buffer}`))
    }, timeoutMs)
    function cleanup() {
      clearTimeout(timer)
      child.stdout.off("data", onData)
    }
    child.stdout.on("data", onData)
  })
}

async function startLocalHub() {
  const port = await getFreePort()
  const dataDir = await mkdtemp(path.join(os.tmpdir(), "x-editor-verify-remote-hub-"))
  const child = spawn(TSX_BIN, [HUB_ENTRY], {
    cwd: HUB_DIR,
    env: {
      ...process.env,
      X_EDITOR_HUB_PORT: String(port),
      X_EDITOR_HUB_DATA_DIR: dataDir,
      X_EDITOR_HUB_HOST: "0.0.0.0",
      // NEVER the user's real Google Drive. Every hub this script starts
      // uses this and a temporary data directory (Part 6 of the brief).
      X_EDITOR_DRIVE: "0",
    },
    stdio: ["ignore", "pipe", "pipe"],
  })
  await waitForOutput(child, "x-editor hub is running", HUB_START_TIMEOUT_MS)
  return { child, port, dataDir }
}

async function stopLocalHub(hub) {
  if (!hub) return
  if (hub.child.exitCode === null) {
    hub.child.kill("SIGTERM")
    await Promise.race([
      new Promise((resolve) => hub.child.once("exit", resolve)),
      new Promise((resolve) => setTimeout(resolve, 5000)),
    ])
    if (hub.child.exitCode === null) hub.child.kill("SIGKILL")
  }
  await rm(hub.dataDir, { recursive: true, force: true })
}

// Runs `remote-sync-client.mjs` as a LOCAL child process, through the
// exact same `tsx` binary and the exact same script file the SSH leg
// below runs remotely. One implementation, two callers, so the local
// proof and the real remote run can never quietly diverge.
async function runLocalSyncClient(hubUrl, room, text, timeoutMs = SYNC_CLIENT_TIMEOUT_MS) {
  const result = await runCommand(
    TSX_BIN,
    [REMOTE_CLIENT_SCRIPT, "--hub", hubUrl, "--room", room, "--text", text, "--timeout-ms", String(timeoutMs - 2000)],
    { timeoutMs },
  )
  return { ...result, parsed: findAndParseResultLine(result.stdout) }
}

function addResult(rows, check, status, evidence) {
  rows.push({ check, result: status, evidence })
}

function formatTable(rows) {
  const headers = ["Check", "Result", "Evidence"]
  const widths = headers.map((header, index) => {
    const key = ["check", "result", "evidence"][index]
    return Math.max(header.length, ...rows.map((row) => String(row[key]).length))
  })
  const formatRow = (cells) => `| ${cells.map((cell, index) => String(cell).padEnd(widths[index])).join(" | ")} |`
  const separator = `| ${widths.map((width) => "-".repeat(width)).join(" | ")} |`
  return [formatRow(headers), separator, ...rows.map((row) => formatRow([row.check, row.result, row.evidence]))].join("\n")
}

async function writeReport(lines) {
  const timestamp = new Date().toISOString().replace(/[:.]/g, "-")
  const reportPath = path.join(os.tmpdir(), `verify-remote-${timestamp}.txt`)
  await writeFile(reportPath, lines.join("\n") + "\n", "utf-8")
  return reportPath
}

function summarize(rows) {
  const passed = rows.filter((row) => row.result === "PASS").length
  const failed = rows.filter((row) => row.result === "FAIL").length
  const skipped = rows.filter((row) => row.result === "SKIP").length
  return { passed, failed, skipped }
}

// ---------------------------------------------------------------------
// Phase 1: preflight.
// ---------------------------------------------------------------------

async function preflight(host, print) {
  print(`-- Phase 1: preflight (${host}) --`)
  const reach = await runSsh(host, "true", { timeoutMs: (SSH_CONNECT_TIMEOUT_S + 5) * 1000 })
  if (reach.code !== 0) {
    print(`ssh -o BatchMode=yes -o ConnectTimeout=${SSH_CONNECT_TIMEOUT_S} ${host} true`)
    print(`Exit code: ${reach.code ?? "(process killed after timeout)"}`)
    print(`stderr:\n${reach.stderr.trim()}`)
    print("")
    print("Three likely causes, in the order worth checking:")
    print("  1. The machine is asleep or off the network.")
    print("  2. sshd is not running on the remote machine.")
    print("  3. The hostname does not resolve. Try the raw IP address with --host.")
    return { reachable: false, unameS: null, unameM: null, osVersion: null }
  }

  const infoCommand =
    "sh -c 'echo UNAME_S=$(uname -s); echo UNAME_M=$(uname -m); " +
    "if [ \"$(uname -s)\" = \"Darwin\" ]; then echo OS_VERSION=$(sw_vers -productVersion); " +
    "else . /etc/os-release 2>/dev/null; echo OS_VERSION=${PRETTY_NAME:-unknown}; fi'"
  const info = await runSsh(host, infoCommand, { timeoutMs: QUICK_SSH_TIMEOUT_MS })
  const unameS = /UNAME_S=(\S+)/.exec(info.stdout)?.[1] ?? "unknown"
  const unameM = /UNAME_M=(\S+)/.exec(info.stdout)?.[1] ?? "unknown"
  const osVersion = /OS_VERSION=(.+)/.exec(info.stdout)?.[1]?.trim() ?? "unknown"
  print(`Remote reachable. uname -s=${unameS}, uname -m=${unameM}, OS version=${osVersion}`)
  return { reachable: true, unameS, unameM, osVersion }
}

// ---------------------------------------------------------------------
// Phase 2: toolchain check.
// ---------------------------------------------------------------------

function buildInstallGuidance(unameS) {
  const nvmLines = [
    "  nvm (works on macOS and Linux):",
    "    curl -o- https://raw.githubusercontent.com/nvm-sh/nvm/v0.40.7/install.sh | bash",
    "    nvm install 24 && nvm use 24",
  ]
  if (unameS === "Darwin") {
    return [
      `Node.js ${MINIMUM_NODE_VERSION} or newer is required. Install it on the remote macOS machine with:`,
      "  Homebrew:",
      "    brew install node",
      ...nvmLines,
      "Then install pnpm:",
      "  corepack enable pnpm",
      "  (or: npm install -g pnpm)",
    ].join("\n")
  }
  if (unameS === "Linux") {
    return [
      `Node.js ${MINIMUM_NODE_VERSION} or newer is required. Install it on the remote Linux machine with:`,
      "  NodeSource, for one pinned system version:",
      "    curl -fsSL https://deb.nodesource.com/setup_24.x | sudo -E bash -",
      "    sudo apt-get install -y nodejs",
      ...nvmLines,
      "Then install pnpm:",
      "  corepack enable pnpm",
      "  (or: npm install -g pnpm)",
    ].join("\n")
  }
  return [`Node.js ${MINIMUM_NODE_VERSION} or newer is required.`, ...nvmLines, "Then install pnpm: corepack enable pnpm"].join(
    "\n",
  )
}

async function readToolchain(host) {
  const command =
    "sh -c 'if command -v node >/dev/null 2>&1; then echo NODE_VERSION=$(node --version); else echo NODE_VERSION=MISSING; fi; " +
    "if command -v pnpm >/dev/null 2>&1; then echo PNPM_VERSION=$(pnpm --version); else echo PNPM_VERSION=MISSING; fi'"
  const result = await runSsh(host, command, { timeoutMs: QUICK_SSH_TIMEOUT_MS })
  const nodeRaw = /NODE_VERSION=(\S+)/.exec(result.stdout)?.[1] ?? "MISSING"
  const pnpmRaw = /PNPM_VERSION=(\S+)/.exec(result.stdout)?.[1] ?? "MISSING"
  return {
    nodeVersion: nodeRaw === "MISSING" ? null : nodeRaw.replace(/^v/, ""),
    pnpmVersion: pnpmRaw === "MISSING" ? null : pnpmRaw,
  }
}

// WHY this refuses to install anything without `--bootstrap`: this
// machine is not this project's own machine, and installing software on
// it on the user's behalf, without being asked, is exactly the kind of
// silent side effect Part 6 of the brief forbids ("Do NOT install
// anything on any remote machine. Never pass --bootstrap to a real
// host" for THIS session, and the flag exists so a future, deliberate
// run can opt in by name).
async function bootstrapToolchain(host, print) {
  const nvmInstall =
    'sh -c \'curl -o- https://raw.githubusercontent.com/nvm-sh/nvm/v0.40.7/install.sh | bash && ' +
    'export NVM_DIR="$HOME/.nvm" && . "$NVM_DIR/nvm.sh" && nvm install 24 && nvm use 24 && ' +
    "(corepack enable pnpm || npm install -g pnpm)'"
  print(`[ssh ${host}] ${nvmInstall}`)
  return runSsh(host, nvmInstall, { timeoutMs: INSTALL_SSH_TIMEOUT_MS })
}

async function toolchainCheck(host, unameS, bootstrap, print, rows) {
  print("-- Phase 2: toolchain check --")
  let toolchain = await readToolchain(host)
  print(`Remote node --version: ${toolchain.nodeVersion ?? "MISSING"}`)
  print(`Remote pnpm --version: ${toolchain.pnpmVersion ?? "MISSING"}`)

  const nodeOk = toolchain.nodeVersion !== null && isNodeVersionSupported(toolchain.nodeVersion, MINIMUM_NODE_VERSION)
  const pnpmOk = toolchain.pnpmVersion !== null

  if ((!nodeOk || !pnpmOk) && bootstrap) {
    print("--bootstrap was passed. Installing the missing toolchain on the remote machine.")
    await bootstrapToolchain(host, print)
    toolchain = await readToolchain(host)
    print(`After bootstrap, remote node --version: ${toolchain.nodeVersion ?? "MISSING"}`)
    print(`After bootstrap, remote pnpm --version: ${toolchain.pnpmVersion ?? "MISSING"}`)
  }

  const finalNodeOk = toolchain.nodeVersion !== null && isNodeVersionSupported(toolchain.nodeVersion, MINIMUM_NODE_VERSION)
  const finalPnpmOk = toolchain.pnpmVersion !== null

  addResult(
    rows,
    "Remote Node.js meets the minimum version",
    finalNodeOk ? "PASS" : "FAIL",
    toolchain.nodeVersion
      ? `found ${toolchain.nodeVersion}, need >= ${MINIMUM_NODE_VERSION}`
      : "node is not installed on the remote machine",
  )
  addResult(
    rows,
    "Remote pnpm is installed",
    finalPnpmOk ? "PASS" : "FAIL",
    toolchain.pnpmVersion ? `found ${toolchain.pnpmVersion}` : "pnpm is not installed on the remote machine",
  )

  if (!finalNodeOk || !finalPnpmOk) {
    print("")
    print(buildInstallGuidance(unameS))
    print("")
    print("Run again with --bootstrap to let this script install the toolchain, or install it by hand and run again.")
  }

  return finalNodeOk && finalPnpmOk
}

// ---------------------------------------------------------------------
// Phase 3: repository sync.
// ---------------------------------------------------------------------

async function repositorySync(host, repoPath, print, rows) {
  print("-- Phase 3: repository sync --")
  const localHead = (await runCommand("git", ["rev-parse", "HEAD"], { timeoutMs: QUICK_SSH_TIMEOUT_MS })).stdout.trim()
  const remoteUrl = (await runCommand("git", ["remote", "get-url", "origin"], { timeoutMs: QUICK_SSH_TIMEOUT_MS })).stdout.trim()

  const existsCommand = `test -d ${remotePathExpr(repoPath, "/.git")} && echo YES || echo NO`
  const existsCheck = await runSsh(host, existsCommand, { timeoutMs: QUICK_SSH_TIMEOUT_MS })
  const exists = existsCheck.stdout.includes("YES")

  if (!exists) {
    // `path.posix.dirname` runs in this Mac's own Node process, on the
    // plain string `repoPath` already holds, so the parent directory is
    // computed here instead of through a remote `dirname` call, which
    // would need the exact same tilde-safe quoting as every other use
    // of `repoPath` below.
    const parentDir = path.posix.dirname(repoPath)
    const cloneCommand = `mkdir -p ${remotePathExpr(parentDir)} && git clone ${quoteForRemoteShell(remoteUrl)} ${remotePathExpr(repoPath)}`
    print(`[ssh ${host}] ${cloneCommand}`)
    const cloneResult = await runSsh(host, cloneCommand, { timeoutMs: INSTALL_SSH_TIMEOUT_MS })
    addResult(
      rows,
      "Remote clone created",
      cloneResult.code === 0 ? "PASS" : "FAIL",
      cloneResult.code === 0 ? `cloned into ${repoPath}` : cloneResult.stderr.trim().slice(0, 300),
    )
    if (cloneResult.code !== 0) return { ok: false, remoteHead: null, localHead }
  } else {
    const updateCommand = `cd ${remotePathExpr(repoPath)} && git fetch origin && git reset --hard origin/master`
    print(`[ssh ${host}] ${updateCommand}`)
    const updateResult = await runSsh(host, updateCommand, { timeoutMs: INSTALL_SSH_TIMEOUT_MS })
    addResult(
      rows,
      "Remote clone updated to origin/master",
      updateResult.code === 0 ? "PASS" : "FAIL",
      updateResult.code === 0 ? updateResult.stdout.trim().split("\n").pop() ?? "" : updateResult.stderr.trim().slice(0, 300),
    )
    if (updateResult.code !== 0) return { ok: false, remoteHead: null, localHead }
  }

  const headResult = await runSsh(host, `cd ${remotePathExpr(repoPath)} && git rev-parse HEAD`, {
    timeoutMs: QUICK_SSH_TIMEOUT_MS,
  })
  const remoteHead = headResult.stdout.trim()
  addResult(
    rows,
    "Remote commit matches this machine's HEAD",
    remoteHead === localHead ? "PASS" : "FAIL",
    `remote=${remoteHead || "(none)"}, local=${localHead}`,
  )

  const installCommand = `cd ${remotePathExpr(repoPath)} && pnpm install`
  print(`[ssh ${host}] ${installCommand}`)
  const installResult = await runSsh(host, installCommand, { timeoutMs: INSTALL_SSH_TIMEOUT_MS })
  addResult(
    rows,
    "Remote pnpm install completes",
    installResult.code === 0 ? "PASS" : "FAIL",
    installResult.code === 0 ? "exit 0" : installResult.stderr.trim().slice(0, 300),
  )

  return { ok: remoteHead === localHead && installResult.code === 0, remoteHead, localHead }
}

// ---------------------------------------------------------------------
// Phase 4: the two-machine sync test.
// ---------------------------------------------------------------------

async function twoMachineSyncTest(host, repoPath, print, rows) {
  print("-- Phase 4: two-machine sync test --")
  const lanAddresses = listLanAddresses()
  if (lanAddresses.length === 0) {
    addResult(rows, "Two-machine sync test", "FAIL", "this Mac has no non-internal IPv4 address, so a remote peer cannot reach it")
    return
  }
  const lanAddress = lanAddresses[0]

  let hub
  try {
    hub = await startLocalHub()
    const hubUrlLan = `ws://${lanAddress}:${hub.port}`
    const hubUrlLoopback = `ws://127.0.0.1:${hub.port}`
    print(`Local hub listening on ${hubUrlLan} (also reachable at ${hubUrlLoopback})`)

    const room = randomToken("verify-remote-room")
    const localMarker = randomToken("local-marker")
    const remoteMarker = randomToken("remote-marker")

    const localWrite = await runLocalSyncClient(hubUrlLoopback, room, localMarker)
    addResult(
      rows,
      "Local client reaches synced and writes",
      localWrite.parsed.ok && localWrite.parsed.finalConnectionState === "synced" ? "PASS" : "FAIL",
      JSON.stringify(localWrite.parsed),
    )

    const remoteCommand = `cd ${remotePathExpr(repoPath)} && packages/hub/node_modules/.bin/tsx scripts/remote-sync-client.mjs --hub ${quoteForRemoteShell(hubUrlLan)} --room ${quoteForRemoteShell(room)} --text ${quoteForRemoteShell(remoteMarker)}`
    print(`[ssh ${host}] ${remoteCommand}`)
    const remoteStartedAt = Date.now()
    const remoteRun = await runSsh(host, remoteCommand, { timeoutMs: SYNC_CLIENT_TIMEOUT_MS + 5000 })

    let remoteParsed = null
    let remoteParseError = null
    try {
      remoteParsed = findAndParseResultLine(remoteRun.stdout)
    } catch (error) {
      remoteParseError = error instanceof Error ? error.message : String(error)
    }

    addResult(
      rows,
      "Remote client reaches synced (not only connected)",
      remoteParsed?.ok === true && remoteParsed.finalConnectionState === "synced" ? "PASS" : "FAIL",
      remoteParsed ? JSON.stringify(remoteParsed) : `no parsable result line. stderr: ${remoteRun.stderr.trim().slice(0, 300)}. parse error: ${remoteParseError}`,
    )

    const sawLocalTextOnRemote = remoteParsed?.ok === true && remoteParsed.textBeforeInsert.includes(localMarker)
    addResult(
      rows,
      "Direction 1: text typed locally appears on the remote machine",
      sawLocalTextOnRemote ? "PASS" : "FAIL",
      remoteParsed?.ok === true
        ? `remote saw textBeforeInsert="${remoteParsed.textBeforeInsert}", expected to include "${localMarker}"`
        : "remote client did not return a success result to check against",
    )

    let sawRemoteTextLocally = false
    let roundTripMs = null
    if (remoteParsed?.ok === true) {
      const localRead = await runLocalSyncClient(hubUrlLoopback, room, "")
      const remoteEndedAt = Date.now()
      roundTripMs = remoteEndedAt - remoteStartedAt
      sawRemoteTextLocally = localRead.parsed.ok === true && localRead.parsed.textBeforeInsert.includes(remoteMarker)
      addResult(
        rows,
        "Direction 2: text typed on the remote machine appears locally",
        sawRemoteTextLocally ? "PASS" : "FAIL",
        localRead.parsed.ok === true
          ? `a fresh local client read textBeforeInsert="${localRead.parsed.textBeforeInsert}", expected to include "${remoteMarker}"`
          : `local read-back failed: ${JSON.stringify(localRead.parsed)}`,
      )
    } else {
      addResult(rows, "Direction 2: text typed on the remote machine appears locally", "FAIL", "skipped: the remote client itself did not succeed")
    }

    addResult(
      rows,
      "Round-trip time measured",
      roundTripMs !== null ? "PASS" : "FAIL",
      roundTripMs !== null
        ? `${roundTripMs}ms, measured from the start of the remote SSH edit command to a fresh local client observing that edit`
        : "no measurement: the remote or local leg failed before a time could be recorded",
    )
  } finally {
    await stopLocalHub(hub)
  }
}

// ---------------------------------------------------------------------
// Phase 5: remote desktop verification (only when the remote machine has
// a display).
// ---------------------------------------------------------------------

async function remoteDesktopVerification(host, unameS, repoPath, print, rows) {
  print("-- Phase 5: remote desktop verification --")
  if (unameS === "Darwin") {
    addResult(
      rows,
      "Remote desktop verification",
      "SKIP",
      "remote machine is macOS reached over SSH, which has no GUI session by default. Electron cannot launch headless here.",
    )
    return
  }
  if (unameS === "Linux") {
    const displayCheck = await runSsh(host, "sh -c 'echo DISPLAY=${DISPLAY:-} WAYLAND_DISPLAY=${WAYLAND_DISPLAY:-}'", {
      timeoutMs: QUICK_SSH_TIMEOUT_MS,
    })
    const display = /DISPLAY=(\S*)/.exec(displayCheck.stdout)?.[1] ?? ""
    const waylandDisplay = /WAYLAND_DISPLAY=(\S*)/.exec(displayCheck.stdout)?.[1] ?? ""
    if (!display && !waylandDisplay) {
      addResult(rows, "Remote desktop verification", "SKIP", "no $DISPLAY and no $WAYLAND_DISPLAY over this SSH session: the remote machine is headless")
      return
    }
    const command = `cd ${remotePathExpr(repoPath)} && DISPLAY=${quoteForRemoteShell(display)} pnpm verify-desktop`
    print(`[ssh ${host}] ${command}`)
    const result = await runSsh(host, command, { timeoutMs: DESKTOP_VERIFY_TIMEOUT_MS })
    print(result.stdout)
    const resultLine = /RESULT: (\d+) passed, (\d+) failed/.exec(result.stdout)
    const remoteFailed = resultLine ? Number.parseInt(resultLine[2], 10) : null
    addResult(
      rows,
      "Remote desktop verification (pnpm verify-desktop)",
      result.code === 0 && remoteFailed === 0 ? "PASS" : "FAIL",
      resultLine ? resultLine[0] : `exit ${result.code}, no RESULT: line found. stderr: ${result.stderr.trim().slice(0, 300)}`,
    )
    return
  }
  addResult(rows, "Remote desktop verification", "SKIP", `unrecognised platform "${unameS}", not attempted`)
}

// ---------------------------------------------------------------------

async function main() {
  const args = parseArgs(process.argv.slice(2))
  const outputLines = []
  const print = (text = "") => {
    console.log(text)
    outputLines.push(text)
  }

  print(`x-editor SSH-driven remote verification. Run started: ${new Date().toISOString()}`)
  print(`Target host: ${args.host}`)
  print(`Remote repo path: ${args.repoPath}`)
  print(`Bootstrap allowed: ${args.bootstrap}`)
  print("")

  const rows = []

  try {
    const preflightResult = await preflight(args.host, print)
    addResult(rows, "SSH reachability", preflightResult.reachable ? "PASS" : "FAIL", preflightResult.reachable ? "connected" : "see the printed SSH error above")
    if (!preflightResult.reachable) {
      print("")
      print(formatTable(rows))
      const { passed, failed, skipped } = summarize(rows)
      print(`RESULT: ${passed} passed, ${failed} failed, ${skipped} skipped`)
      await writeReport(outputLines)
      process.exitCode = 1
      return
    }
    addResult(
      rows,
      "Remote platform reported",
      "PASS",
      `uname -s=${preflightResult.unameS}, uname -m=${preflightResult.unameM}, OS version=${preflightResult.osVersion}`,
    )

    const toolchainOk = await toolchainCheck(args.host, preflightResult.unameS, args.bootstrap, print, rows)
    if (!toolchainOk) {
      print("")
      print(formatTable(rows))
      const { passed, failed, skipped } = summarize(rows)
      print(`RESULT: ${passed} passed, ${failed} failed, ${skipped} skipped`)
      await writeReport(outputLines)
      process.exitCode = 1
      return
    }

    const syncResult = await repositorySync(args.host, args.repoPath, print, rows)
    print(`Remote commit: ${syncResult.remoteHead ?? "(unknown)"}  |  Local HEAD: ${syncResult.localHead}`)

    if (syncResult.ok) {
      await twoMachineSyncTest(args.host, args.repoPath, print, rows)
      await remoteDesktopVerification(args.host, preflightResult.unameS, args.repoPath, print, rows)
    } else {
      addResult(rows, "Two-machine sync test", "SKIP", "skipped: repository sync did not complete")
      addResult(rows, "Remote desktop verification", "SKIP", "skipped: repository sync did not complete")
    }

    print("")
    print(formatTable(rows))
    print("")
    const { passed, failed, skipped } = summarize(rows)
    print(`RESULT: ${passed} passed, ${failed} failed, ${skipped} skipped`)
    const reportPath = await writeReport(outputLines)
    print(`Full report written to: ${reportPath}`)
    process.exitCode = failed > 0 ? 1 : 0
  } catch (error) {
    print(`FATAL: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}`)
    print(formatTable(rows))
    const { passed, failed, skipped } = summarize(rows)
    print(`RESULT: ${passed} passed, ${failed + 1} failed, ${skipped} skipped`)
    await writeReport(outputLines)
    process.exitCode = 1
  }
}

main()
