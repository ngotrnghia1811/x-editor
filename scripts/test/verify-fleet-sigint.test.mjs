// Ctrl+C end to end for `scripts/verify-fleet.mjs`, with fake `ssh` and
// `scp` programs. Run it with `pnpm verify-fleet-sigint`.
//
// The user allowed this harness on 2026-09-24: fake programs in a temporary
// folder at the front of PATH, fake host names, and no real machine. The
// fake programs never open a network connection. They log each call, sleep
// to act like remote work, and print the lines that verify-fleet reads.
//
// The run:
// 1. Start verify-fleet with `--bootstrap` against two fake hosts, in a
//    process group of its own.
// 2. When both toolchain probes run, send SIGINT to the whole group. A
//    terminal sends Ctrl+C the same way: to every process in the group.
// 3. When both cleanup steps run, send SIGINT to the group again.
// 4. Wait for the exit, then read the console output, `summary.json`, and
//    the call log of the fake programs.
// The run happens twice: once as `node scripts/verify-fleet.mjs`, and once
// as `pnpm verify-fleet`, with pnpm as the parent process.
import assert from "node:assert/strict"
import { spawn, spawnSync } from "node:child_process"
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import os from "node:os"
import path from "node:path"
import { after, before, describe, test } from "node:test"
import { fileURLToPath } from "node:url"
import { INTERRUPTED_EVIDENCE, NOT_STARTED_EVIDENCE } from "../lib/fleet-core.mjs"

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..")
const FLEET_SCRIPT = path.join(REPO_ROOT, "scripts", "verify-fleet.mjs")
const FAKE_HOSTS = ["fake-fleet-a", "fake-fleet-b"]
const STEP_TIMEOUT_MS = 30_000
const RUN_TIMEOUT_MS = 60_000

// One program for both names. It reads its own name to know which it is.
// WHY the host check: the program refuses any host name that does not
// start with `fake-`, so a mistake in this harness cannot reach a real
// machine, even through a real SSH configuration.
const FAKE_PROGRAM = String.raw`
import { appendFileSync } from "node:fs"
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
const kind =
  name === "scp" ? "scp"
  : script.includes("REMOTE_TMP=") ? "preflight"
  : script.includes("NODE_BIN=") ? "toolchain-probe"
  : script.includes("TMP_GONE=yes") ? "cleanup"
  : "other"
log({ event: "start", host, kind })

if (kind === "preflight") {
  const tmp = path.join(process.env.FAKE_REMOTE_ROOT, host)
  console.log(["UNAME_S=Darwin", "UNAME_M=arm64", "OS_VERSION=macOS 15.6", "REMOTE_USER=fake", "SEES_CLIENT_AT=127.0.0.1", "REMOTE_TMP=" + tmp].join("\n"))
} else if (kind === "toolchain-probe") {
  // Long remote work. The first SIGINT lands here.
  await sleep(Number(process.env.FAKE_PROBE_MS))
  console.log(["NODE_BIN=/fake/node", "NODE_VERSION=v24.6.0", "PNPM_BIN=/fake/pnpm", "PNPM_VERSION=12.4.1"].join("\n"))
} else if (kind === "cleanup") {
  // Slow cleanup. The second SIGINT lands here.
  await sleep(Number(process.env.FAKE_CLEANUP_MS))
  console.log(["REMOVED=fake", "TMP_GONE=yes"].join("\n"))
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

// The group of `child` is empty once no process in it is left. WHY: under
// `pnpm`, the parent can exit before the verify-fleet process under it.
function groupAlive(pid) {
  try {
    process.kill(-pid, 0)
    return true
  } catch {
    return false
  }
}

// One run of verify-fleet with the fake programs and two Ctrl+C presses.
// `command` and `args` start the run: `node scripts/verify-fleet.mjs`, or
// `pnpm verify-fleet`, which puts pnpm between the terminal and the script.
async function runStoppedFleet(label, command, commandArgs) {
  const result = { dir: null, output: "", exit: null, groupGone: false, calls: [], summary: null }
  result.dir = mkdtempSync(path.join(os.tmpdir(), `x-editor-fleet-sigint-${label}-`))
  const binDir = path.join(result.dir, "bin")
  const logFile = path.join(result.dir, "calls.jsonl")
  const outDir = path.join(result.dir, "logs")
  mkdirSync(binDir)
  mkdirSync(path.join(result.dir, "remote"))
  // `ssh` and `scp` are small shell wrappers that start `ssh.mjs` and
  // `scp.mjs`, two copies of the same program.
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
    FAKE_PROBE_MS: "120000",
    FAKE_CLEANUP_MS: "2500",
  }
  // The guard of the guard: with this PATH, `ssh` and `scp` must name the
  // fake programs, or the run does not start.
  for (const name of ["ssh", "scp"]) {
    const found = spawnSync("sh", ["-c", `command -v ${name}`], { env, encoding: "utf-8" }).stdout.trim()
    assert.equal(found, path.join(binDir, name), `${name} must resolve to the fake program`)
  }

  const child = spawn(command, [...commandArgs, "--hosts", FAKE_HOSTS.join(","), "--bootstrap", "--out", outDir], {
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
  // `close`, not `exit`: `close` waits until every process that shares the
  // output pipes closed them, the verify-fleet process under pnpm too.
  const closed = new Promise((resolve) => child.once("close", (code, signal) => resolve({ code, signal })))
  const killGroup = () => {
    try {
      process.kill(-child.pid, "SIGKILL")
    } catch {
      // The group is already gone.
    }
  }
  const started = (kind) => FAKE_HOSTS.every((host) => readCalls(logFile).some((call) => call.event === "start" && call.kind === kind && call.host === host))
  try {
    await waitFor(() => started("toolchain-probe"), "both toolchain probes")
    process.kill(-child.pid, "SIGINT")
    await waitFor(() => started("cleanup"), "both cleanup steps")
    process.kill(-child.pid, "SIGINT")
    let timer
    const timeout = new Promise((resolve) => {
      timer = setTimeout(() => resolve(null), RUN_TIMEOUT_MS)
    })
    result.exit = await Promise.race([closed, timeout])
    clearTimeout(timer)
    // The detached cleanup steps have process groups of their own, so this
    // group is empty once verify-fleet and pnpm are gone.
    const deadline = Date.now() + STEP_TIMEOUT_MS
    while (groupAlive(child.pid) && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 50))
    result.groupGone = !groupAlive(child.pid)
  } finally {
    if (result.exit === null || result.exit === undefined || !result.groupGone) killGroup()
  }
  result.calls = readCalls(logFile)
  const summaryFile = path.join(outDir, "summary.json")
  result.summary = existsSync(summaryFile) ? JSON.parse(readFileSync(summaryFile, "utf-8")) : null
  return result
}

// The same checks run twice:
// - `node scripts/verify-fleet.mjs`, the script alone in its group.
// - `pnpm verify-fleet`, with pnpm as the parent process, the way a user
//   starts the run. A terminal sends Ctrl+C to pnpm and to the script.
function describeStoppedRun(label, start) {
  describe(label, () => {
    let state = { dir: null, output: "", exit: null, groupGone: false, calls: [], summary: null }

    before(async () => {
      state = await start()
    })

    after(() => {
      if (state.dir) rmSync(state.dir, { recursive: true, force: true })
    })

    function rows() {
      assert.ok(state.summary, `summary.json must exist. Output:\n${state.output}`)
      return state.summary.rows
    }

    test("the fake programs got only fake host names", () => {
      assert.ok(state.calls.length > 0, "the fake programs must log calls")
      assert.deepEqual(
        state.calls.filter((call) => call.event === "refused"),
        [],
      )
      for (const call of state.calls) assert.ok(FAKE_HOSTS.includes(call.host), `unexpected host ${call.host}`)
    })

    test("the process exits with code 130 after two SIGINTs, and no process of its group is left", () => {
      assert.deepEqual(state.exit, { code: 130, signal: null }, `exit ${JSON.stringify(state.exit)}. Output:\n${state.output}`)
      assert.equal(state.groupGone, true, "the process group must be empty after the exit")
    })

    test("every cleanup SSH step ran to its end, and its row passed", () => {
      for (const host of FAKE_HOSTS) {
        const ends = state.calls.filter((call) => call.event === "end" && call.kind === "cleanup" && call.host === host)
        assert.equal(ends.length, 1, `the cleanup step on ${host} must end on its own`)
        const row = rows().find((candidate) => candidate.host === host && candidate.check === "Bundle and temporary folder removed")
        assert.equal(row?.status, "PASS", `cleanup row on ${host}: ${JSON.stringify(row)}`)
      }
      const local = rows().find((row) => row.host === "local" && row.check === "Local bundle and hub data removed")
      assert.equal(local?.status, "PASS", JSON.stringify(local))
    })

    test("the table has a SKIP row for the git bundle", () => {
      const bundle = rows().filter((row) => row.check === "Git bundle of HEAD and the branch")
      assert.deepEqual(
        bundle.map((row) => [row.status, row.evidence]),
        [["SKIP", NOT_STARTED_EVIDENCE]],
      )
      assert.match(state.output, /Git bundle of HEAD and the branch/)
    })

    test("the checks that never started read SKIP", () => {
      const expected = [
        ["local", "pnpm typecheck"],
        ["local", "pnpm test"],
        ["local", "Three-machine live sync test"],
        ["local", "pnpm verify-desktop"],
        ...FAKE_HOSTS.flatMap((host) => [
          [host, "Bundle copied over scp"],
          [host, "pnpm install --frozen-lockfile"],
          [host, "pnpm verify-desktop"],
        ]),
      ]
      for (const [host, check] of expected) {
        const row = rows().find((candidate) => candidate.host === host && candidate.check === check)
        assert.deepEqual([row?.status, row?.evidence], ["SKIP", NOT_STARTED_EVIDENCE], `${host} / ${check}: ${JSON.stringify(row)}`)
      }
      assert.equal(
        state.calls.filter((call) => call.kind === "scp").length,
        0,
        "no scp call after the stop",
      )
    })

    test("the console prints no toolchain guidance and no bootstrap install line", () => {
      assert.doesNotMatch(state.output, /--bootstrap: installing/)
      assert.doesNotMatch(state.output, /The toolchain is incomplete/)
      assert.doesNotMatch(state.output, /Install Node\.js with nvm/)
      assert.doesNotMatch(state.output, /Bootstrap install ran/)
    })

    test("the second SIGINT adds no row", () => {
      const interrupted = rows().filter((row) => /^Run interrupted by /.test(row.check))
      assert.equal(interrupted.length, 1, JSON.stringify(interrupted))
      assert.equal((state.output.match(/\| Run interrupted by SIGINT /g) ?? []).length, 1)
    })

    // Round 22: the first SIGINT lands while the toolchain probes run, so the
    // probes print nothing. The two toolchain rows of each host must name only
    // the stop. They must not claim that node or pnpm is missing.
    test("the toolchain rows name only the stop", () => {
      for (const host of FAKE_HOSTS) {
        for (const check of ["Node.js meets the minimum version", "pnpm is installed"]) {
          const row = rows().find((candidate) => candidate.host === host && candidate.check === check)
          assert.deepEqual([row?.status, row?.evidence], ["FAIL", INTERRUPTED_EVIDENCE], `${host} / ${check}: ${JSON.stringify(row)}`)
        }
      }
      assert.doesNotMatch(state.output, /is not on PATH/)
    })
  })
}

describeStoppedRun("node scripts/verify-fleet.mjs", () => runStoppedFleet("node", process.execPath, [FLEET_SCRIPT]))
describeStoppedRun("pnpm verify-fleet", () => runStoppedFleet("pnpm", "pnpm", ["verify-fleet"]))
