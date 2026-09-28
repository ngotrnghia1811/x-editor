import { describe, expect, it } from "vitest"
// Relative path, not a package name: `scripts/lib/fleet-core.mjs` is not
// part of any workspace package, the same reason as
// `remote-sync-result.test.ts`.
import {
  assessToolchain,
  buildBootstrapScript,
  buildEnvExports,
  buildInstallGuidance,
  buildRemoteCleanupScript,
  buildRemoteSyncClientScript,
  buildSummary,
  buildSyncScript,
  checkConvergence,
  checkRunState,
  chooseHubAddress,
  createHostTracker,
  DEFAULT_FLEET_HOSTS,
  describeFailure,
  findGuiAccessError,
  formatResultLine,
  formatResultsTable,
  formatSummaryText,
  formatVitestSummary,
  isVersionAtLeast,
  LOCAL_PHASE_DEPENDENCIES,
  NOT_STARTED_EVIDENCE,
  INTERRUPTED_EVIDENCE,
  NVM_VERSION,
  parseFleetArgs,
  parseInstalledLines,
  parseSyncOutput,
  parseToolchainProbe,
  parseVerifyDesktopOutput,
  parseVitestSummary,
  pickGuiEnvironment,
  planSequentialChain,
  quoteForShell,
  reasonNotToStart,
  redactSecrets,
  REMOTE_PHASE_DEPENDENCIES,
  REMOTE_PREAMBLE,
  remotePathExpr,
  resolveCheckRow,
  summarizeRows,
  uncommittedCodePaths,
  type FleetRow,
} from "../../../scripts/lib/fleet-core.mjs"

// Round 20, C2: the pure parts of `scripts/verify-fleet.mjs`.
describe("parseFleetArgs", () => {
  it("uses the two default hosts and the default clone path", () => {
    const result = parseFleetArgs([])
    expect(result).toEqual({
      ok: true,
      args: {
        hosts: ["my-mini", "my-linux"],
        bootstrap: false,
        repoPath: "~/projects/x-editor",
        skipUnit: false,
        skipDesktop: false,
        out: null,
        help: false,
      },
    })
    expect(DEFAULT_FLEET_HOSTS).toEqual(["my-mini", "my-linux"])
  })

  it("reads every option, in both the spaced and the = form", () => {
    const result = parseFleetArgs(["--hosts", " a , b ,a", "--bootstrap", "--repo-path=/srv/x", "--skip-unit", "--skip-desktop", "--out", "logs"])
    expect(result.ok && result.args).toEqual({
      hosts: ["a", "b"],
      bootstrap: true,
      repoPath: "/srv/x",
      skipUnit: true,
      skipDesktop: true,
      out: "logs",
      help: false,
    })
  })

  it("accepts --help and -h", () => {
    expect(parseFleetArgs(["--help"]).ok && parseFleetArgs(["--help"])).toMatchObject({ args: { help: true } })
    expect(parseFleetArgs(["-h"])).toMatchObject({ ok: true, args: { help: true } })
  })

  it("refuses an unknown option, so a typo never starts a long run", () => {
    expect(parseFleetArgs(["--skip-desktops"])).toEqual({ ok: false, error: 'Unknown option "--skip-desktops".' })
  })

  it("refuses a missing value, a bad host name, and the reserved local name", () => {
    expect(parseFleetArgs(["--hosts"]).ok).toBe(false)
    expect(parseFleetArgs(["--hosts", "--bootstrap"]).ok).toBe(false)
    expect(parseFleetArgs(["--hosts", ","]).ok).toBe(false)
    expect(parseFleetArgs(["--hosts", "bad/host"])).toEqual({ ok: false, error: '"bad/host" is not a valid SSH host name.' })
    expect(parseFleetArgs(["--hosts", "local,my-mini"]).ok).toBe(false)
    expect(parseFleetArgs(["--repo-path"]).ok).toBe(false)
    expect(parseFleetArgs(["--out", ""]).ok).toBe(false)
  })
})

describe("redactSecrets", () => {
  it("masks a bearer token, a Google client secret, and a Google access token", () => {
    const text = "Authorization: Bearer abc.DEF-123_x= then GOCSPX-AbCdEf_12-3 and ya29.a0AfH6SM-xyz_9.q"
    const redacted = redactSecrets(text)
    expect(redacted).toBe("Authorization: Bearer [redacted] then GOCSPX-[redacted] and ya29.[redacted]")
  })

  it("masks a private key block, also one cut off before its end line", () => {
    const whole = "a\n-----BEGIN RSA PRIVATE KEY-----\nMIIE\nabc\n-----END RSA PRIVATE KEY-----\nb"
    expect(redactSecrets(whole)).toBe("a\n[redacted private key block]\nb")
    const cut = "log line\n-----BEGIN OPENSSH PRIVATE KEY-----\nb3BlbnNzaC1rZXktdjEAAAAA"
    expect(redactSecrets(cut)).toBe("log line\n[redacted private key block]")
  })

  it("masks a password in a URL and keeps normal text", () => {
    expect(redactSecrets("origin https://user:s3cret@github.com/x.git")).toBe("origin https://user:[redacted]@github.com/x.git")
    expect(redactSecrets("PASS pnpm test 218/218 at ws://192.0.2.14:4321")).toBe("PASS pnpm test 218/218 at ws://192.0.2.14:4321")
  })

  it("keeps a thrown value down to its redacted message", () => {
    expect(describeFailure(new Error("token ya29.secret leaked"))).toBe("token ya29.[redacted] leaked")
    expect(describeFailure("plain")).toBe("plain")
  })
})

describe("shell quoting", () => {
  it("quotes a value with a single quote in it", () => {
    expect(quoteForShell("it's")).toBe("'it'\\''s'")
  })

  it("keeps a leading ~ outside the quotes, so the remote shell expands it", () => {
    expect(remotePathExpr("~/projects/x-editor")).toBe(`"$HOME"'/projects/x-editor'`)
    expect(remotePathExpr("~/projects/x-editor", "/.git")).toBe(`"$HOME"'/projects/x-editor/.git'`)
    expect(remotePathExpr("/srv/x")).toBe("'/srv/x'")
  })

  it("starts every remote script with the nvm, Homebrew, and ~/.local/bin preamble", () => {
    expect(REMOTE_PREAMBLE).toContain("$HOME/.local/bin:/opt/homebrew/bin:/usr/local/bin")
    expect(REMOTE_PREAMBLE).toContain('. "$HOME/.nvm/nvm.sh"')
  })
})

describe("GUI environment", () => {
  it("picks only the GUI variables from systemctl show-environment, and skips unsafe values", () => {
    const output = [
      "HOME=/home/u",
      "DISPLAY=:0",
      "WAYLAND_DISPLAY=wayland-0",
      "XAUTHORITY=/run/user/1000/.mutter-Xwaylandauth.BHW4V3",
      "XDG_RUNTIME_DIR=/run/user/1000",
      "DBUS_SESSION_BUS_ADDRESS=unix:path=/run/user/1000/bus",
      "XDG_SESSION_TYPE=$'wayland'",
    ].join("\n")
    expect(pickGuiEnvironment(output)).toEqual({
      DISPLAY: ":0",
      WAYLAND_DISPLAY: "wayland-0",
      XAUTHORITY: "/run/user/1000/.mutter-Xwaylandauth.BHW4V3",
      XDG_RUNTIME_DIR: "/run/user/1000",
      DBUS_SESSION_BUS_ADDRESS: "unix:path=/run/user/1000/bus",
    })
    expect(buildEnvExports({ DISPLAY: ":0" })).toBe("export DISPLAY=':0'")
  })
})

describe("toolchain", () => {
  it("compares versions with and without a leading v", () => {
    expect(isVersionAtLeast("v24.6.0", "20.19.0")).toBe(true)
    expect(isVersionAtLeast("20.18.9", "20.19.0")).toBe(false)
    expect(isVersionAtLeast("20.19.0", "20.19.0")).toBe(true)
  })

  it("reads a probe of a machine with Node.js and no pnpm", () => {
    const probe = parseToolchainProbe(
      ["NODE_BIN=/opt/homebrew/bin/node", "NODE_VERSION=v24.6.0", "PNPM_BIN=MISSING", "PNPM_VERSION=", "COREPACK_BIN=/opt/homebrew/bin/corepack", "NPM_BIN=/opt/homebrew/bin/npm", "NVM_PRESENT=no"].join(
        "\n",
      ),
    )
    expect(probe).toEqual({
      nodePath: "/opt/homebrew/bin/node",
      nodeVersion: "24.6.0",
      pnpmPath: null,
      pnpmVersion: null,
      corepackPath: "/opt/homebrew/bin/corepack",
      npmPath: "/opt/homebrew/bin/npm",
      hasNvm: false,
    })
    expect(assessToolchain(probe, "20.19.0", "12.4.1")).toEqual({ nodeOk: true, pnpmOk: false, needNode: false, needPnpm: true, pnpmMajorMatches: false })
  })

  it("prints install commands for only the missing tools", () => {
    const pnpmOnly = buildInstallGuidance({ needNode: false, needPnpm: true, pnpmVersion: "12.4.1" })
    expect(pnpmOnly).toContain("corepack prepare pnpm@12.4.1 --activate")
    expect(pnpmOnly).toContain('npm install -g --prefix "$HOME/.local" pnpm@12.4.1')
    expect(pnpmOnly).not.toContain("nvm")
    const both = buildInstallGuidance({ needNode: true, needPnpm: true, pnpmVersion: "12.4.1" })
    expect(both).toContain(`https://raw.githubusercontent.com/nvm-sh/nvm/${NVM_VERSION}/install.sh`)
  })

  it("bootstraps in the home folder only, with no sudo and no profile edit", () => {
    const nodeAndPnpm = buildBootstrapScript({ needNode: true, needPnpm: true, pnpmVersion: "12.4.1" })
    expect(nodeAndPnpm).not.toContain("sudo")
    expect(nodeAndPnpm).toContain("PROFILE=/dev/null")
    expect(nodeAndPnpm).toContain(`nvm/${NVM_VERSION}/install.sh`)
    expect(nodeAndPnpm).toContain("nvm install 24")
    expect(nodeAndPnpm).toContain('corepack enable --install-directory "$HOME/.local/bin" pnpm')
    // A failed corepack attempt removes a corepack folder that it created.
    expect(nodeAndPnpm).toContain('if [ "$CP_HOME_EXISTED" = no ] && [ -e "$CP_HOME" ]; then rm -rf "$CP_HOME"')
    const pnpmOnly = buildBootstrapScript({ needNode: false, needPnpm: true, pnpmVersion: "12.4.1" })
    expect(pnpmOnly).not.toContain("nvm install")
    expect(parseInstalledLines("x\nINSTALLED=pnpm-npm-link /h/.local/bin/pnpm\nINSTALLED=nvm v0.40.8 /h/.nvm\n")).toEqual(["pnpm-npm-link /h/.local/bin/pnpm", "nvm v0.40.8 /h/.nvm"])
  })
})

describe("code sync", () => {
  it("builds a sync script that refuses a dirty or a diverged clone before any reset", () => {
    const script = buildSyncScript({ repoPath: "~/projects/x-editor", bundlePath: "/tmp/f/x-editor.bundle", branch: "master", originUrl: "https://github.com/o/x.git" })
    expect(script).toContain(`REPO="$HOME"'/projects/x-editor'`)
    expect(script.indexOf("git status --porcelain")).toBeLessThan(script.indexOf("git reset"))
    expect(script.indexOf("merge-base --is-ancestor")).toBeLessThan(script.indexOf("git reset"))
    expect(script).toContain("remote set-url origin 'https://github.com/o/x.git'")
    expect(script).not.toContain("git clean")
  })

  it("reads the sync output, including the dirty entries", () => {
    const parsed = parseSyncOutput("SYNC_ACTION=refused-dirty\nDIRTY_ENTRY:  M README.md\nDIRTY_ENTRY: ?? notes.txt\n", 20)
    expect(parsed.action).toBe("refused-dirty")
    expect(parsed.dirtyEntries).toEqual([" M README.md", "?? notes.txt"])
    const ok = parseSyncOutput("SYNC_ACTION=reset\nREMOTE_HEAD=abc\nREMOTE_BRANCH=master\nREMOTE_ORIGIN=https://x\n", 0)
    expect(ok).toMatchObject({ action: "reset", remoteHead: "abc", remoteBranch: "master", localOnlyCommits: [] })
  })

  it("cleans up only this run: its PID files, its room clients, and its temporary folder", () => {
    const script = buildRemoteCleanupScript({ tmp: "/tmp/x-editor-fleet.ab12", runId: "2026-09-24T20-09-22-40a23tyt" })
    expect(script).toContain("TMP='/tmp/x-editor-fleet.ab12'")
    expect(script).toContain("pkill -TERM -f 'remote-sync-client.mjs .*--room fleet-2026-09-24T20-09-22-40a23tyt-'")
    expect(script).toContain('rm -rf "$TMP"')
    expect(script).not.toMatch(/pkill -[A-Z]+ -f 'node|killall/)
  })

  it("starts a remote sync client with node --import tsx in packages/hub, like the local client", () => {
    const script = buildRemoteSyncClientScript({ repoExpr: '"$HOME"\'/projects/x-editor\'', clientArgs: ["--hub", "ws://192.0.2.20:4000", "--room", "fleet-r1-chain", "--text", "it's"] })
    expect(script.split("\n")).toEqual([
      `cd "$HOME"'/projects/x-editor' || exit 13`,
      "cd packages/hub || exit 13",
      `exec node --import tsx ../../scripts/remote-sync-client.mjs '--hub' 'ws://192.0.2.20:4000' '--room' 'fleet-r1-chain' '--text' 'it'\\''s'`,
    ])
    expect(script).not.toContain("node_modules/.bin/tsx")
    // The cleanup script finds the client by this name and the room.
    expect(script).toMatch(/remote-sync-client\.mjs .*--room' 'fleet-r1-/)
  })

  it("names only the uncommitted paths that a remote machine would miss", () => {
    expect(uncommittedCodePaths(" M opencode-local.sh\n M package.json\n M packages/editor/src/a.ts\n?? scripts/new.mjs\n")).toEqual([
      "packages/editor/src/a.ts",
      "scripts/new.mjs",
    ])
  })
})

describe("output parsers", () => {
  it("reads the per-package Vitest lines of pnpm test", () => {
    const output = [
      "packages/sync test:       Tests  6 passed (6)",
      "packages/editor test:       Tests  218 passed (218)",
      "packages/hub test:       Tests  1 failed | 84 passed (85)",
      "\u001b[32mpackages/desktop test:       Tests  41 passed (41)\u001b[39m",
    ].join("\n")
    const summary = parseVitestSummary(output)
    expect(summary.packages.map((entry) => entry.name)).toEqual(["sync", "editor", "hub", "desktop"])
    expect(summary.totals).toEqual({ passed: 349, failed: 1, total: 350 })
    expect(formatVitestSummary(summary)).toBe("sync 6/6, editor 218/218, hub 84/85 (1 failed), desktop 41/41; total 349/350")
    expect(formatVitestSummary(parseVitestSummary("nothing"))).toBe("no Vitest summary line found")
  })

  it("reads the RESULT line and the report path of verify-desktop", () => {
    const parsed = parseVerifyDesktopOutput("x\nRESULT: 24 passed, 0 failed\nFull report written to: /tmp/verify-desktop-1.txt\n")
    expect(parsed).toEqual({ passed: 24, failed: 0, resultLine: "RESULT: 24 passed, 0 failed", reportPath: "/tmp/verify-desktop-1.txt" })
    expect(parseVerifyDesktopOutput("no result")).toEqual({ passed: null, failed: null, resultLine: null, reportPath: null })
  })

  it("finds the exact line of a GUI access failure, and nothing in a normal failure", () => {
    expect(findGuiAccessError("a\nelectron.launch: Process failed to launch!\nb")).toBe("electron.launch: Process failed to launch!")
    expect(findGuiAccessError("RESULT: 20 passed, 2 failed")).toBeNull()
  })
})

describe("live sync plan", () => {
  it("uses the IPv4 address a machine sees for this Mac, and the LAN address for anything else", () => {
    expect(chooseHubAddress("192.0.2.14", "10.0.0.2")).toBe("192.0.2.14")
    expect(chooseHubAddress("fe80::10e0:1ac:b9df:3161%en1", "192.0.2.14")).toBe("192.0.2.14")
    expect(chooseHubAddress("127.0.0.1", "192.0.2.14")).toBe("192.0.2.14")
    expect(chooseHubAddress("300.1.1.1", "192.0.2.14")).toBe("192.0.2.14")
    expect(chooseHubAddress(null, "192.0.2.14")).toBe("192.0.2.14")
  })

  it("makes every machine wait for the markers before it, then adds a fresh read on this Mac", () => {
    const hops = planSequentialChain([
      { host: "local", marker: "A" },
      { host: "my-mini", marker: "B" },
      { host: "my-linux", marker: "C" },
    ])
    expect(hops).toEqual([
      { host: "local", writeMarker: "A", waitFor: [], fresh: false },
      { host: "my-mini", writeMarker: "B", waitFor: ["A"], fresh: false },
      { host: "my-linux", writeMarker: "C", waitFor: ["A", "B"], fresh: false },
      { host: "local", writeMarker: null, waitFor: ["A", "B", "C"], fresh: true },
    ])
  })

  it("passes convergence only when every text is the same and holds every marker", () => {
    expect(checkConvergence({ a: "XYZ", b: "XYZ", c: "XYZ" }, ["X", "Y", "Z"])).toEqual({ identical: true, missing: [], allPresent: true })
    expect(checkConvergence({ a: "XYZ", b: "XZY" }, ["X", "Y", "Z"]).identical).toBe(false)
    expect(checkConvergence({ a: "XY", b: "XY" }, ["X", "Y", "Z"])).toEqual({ identical: true, missing: ["a lacks Z", "b lacks Z"], allPresent: false })
    expect(checkConvergence({}, ["X"]).identical).toBe(false)
  })
})

describe("host tracker", () => {
  it("runs a phase only when every phase it depends on passed", () => {
    const tracker = createHostTracker("my-mini", REMOTE_PHASE_DEPENDENCIES)
    expect(tracker.blockedReason("preflight")).toBeNull()
    expect(tracker.blockedReason("toolchain")).toBe("skipped: the preflight phase did not run on my-mini")
    tracker.record("preflight", "PASS")
    tracker.record("toolchain", "PASS")
    tracker.record("sync", "PASS")
    tracker.record("sync", "FAIL")
    expect(tracker.outcome("sync")).toBe("FAIL")
    expect(tracker.blockedReason("install")).toBe("skipped: the sync phase failed on my-mini")
    expect(tracker.blockedReason("toolchain")).toBeNull()
  })

  it("counts a phase of PASS and SKIP checks as passed, and a phase of only SKIP checks as skipped", () => {
    const tracker = createHostTracker("local", LOCAL_PHASE_DEPENDENCIES)
    tracker.record("preflight", "PASS")
    tracker.record("toolchain", "SKIP")
    expect(tracker.blockedReason("unit")).toBe("skipped: the toolchain phase was skipped on local")
    tracker.record("toolchain", "PASS")
    expect(tracker.outcome("toolchain")).toBe("PASS")
    expect(tracker.blockedReason("desktop")).toBeNull()
  })

  it("refuses an unknown status", () => {
    const tracker = createHostTracker("x", REMOTE_PHASE_DEPENDENCIES)
    expect(() => tracker.record("preflight", "MAYBE" as never)).toThrow(/unknown status/)
  })
})

// Round 21: after Ctrl+C, `runProcess` in `scripts/verify-fleet.mjs` refuses
// every new process. A refused result has no exit code, so every check
// after the stop used to print FAIL.
describe("a stopped run", () => {
  it("reads a check whose processes never started as SKIP, with the not-started evidence", () => {
    expect(
      resolveCheckRow({ status: "FAIL", evidence: "exit none in 0.0 s. Last output: not started: the run was interrupted", processStates: ["not-started"] }),
    ).toEqual({ status: "SKIP", evidence: "not started, the run was stopped" })
    // A probe that never ran must not give a SKIP with a false reason either.
    expect(resolveCheckRow({ status: "SKIP", evidence: "no GUI session of this user", processStates: ["not-started", "not-started"] })).toEqual({
      status: "SKIP",
      evidence: NOT_STARTED_EVIDENCE,
    })
    expect(checkRunState(["not-started", "not-started"])).toBe("not-started")
  })

  it("keeps a check that the stop cut short as FAIL, with evidence that names the stop", () => {
    expect(resolveCheckRow({ status: "FAIL", evidence: "exit none (signal SIGTERM) in 12.0 s", processStates: ["interrupted"] })).toEqual({
      status: "FAIL",
      evidence: "interrupted, the run was stopped during this check: exit none (signal SIGTERM) in 12.0 s",
    })
    // One step of the check ran, and the stop refused the next step.
    expect(checkRunState(["finished", "not-started"])).toBe("interrupted")
    expect(resolveCheckRow({ status: "FAIL", evidence: "git failed", processStates: ["finished", "not-started"] })).toEqual({
      status: "FAIL",
      evidence: "interrupted, the run was stopped during this check: git failed",
    })
  })

  // Round 22: a toolchain probe that the stop cut short printed nothing, so
  // its parsed evidence ("node is not on PATH") was false. The script now
  // passes no evidence for such a check, and the row names only the stop.
  it("names only the stop when a check that the stop cut short has no evidence", () => {
    expect(resolveCheckRow({ status: "FAIL", evidence: "", processStates: ["interrupted"] })).toEqual({
      status: "FAIL",
      evidence: INTERRUPTED_EVIDENCE,
    })
    expect(INTERRUPTED_EVIDENCE).toBe("interrupted, the run was stopped during this check")
    expect(INTERRUPTED_EVIDENCE).not.toMatch(/PATH/)
  })

  it("leaves a check that the stop did not touch as it is", () => {
    expect(resolveCheckRow({ status: "FAIL", evidence: "exit 1 in 3.0 s", processStates: ["finished"] })).toEqual({ status: "FAIL", evidence: "exit 1 in 3.0 s" })
    expect(resolveCheckRow({ status: "PASS", evidence: "exit 0 in 3.0 s", processStates: ["interrupted"] })).toEqual({ status: "PASS", evidence: "exit 0 in 3.0 s" })
    // No process: the check ran inside the script, for example the LAN address.
    expect(checkRunState([])).toBe("finished")
    expect(resolveCheckRow({ status: "FAIL", evidence: "no non-internal IPv4 address", processStates: [] })).toEqual({
      status: "FAIL",
      evidence: "no non-internal IPv4 address",
    })
  })

  it("names the stop, before a failed dependency, as the reason that a phase does not start", () => {
    const blocked = "skipped: the sync phase failed on my-mini"
    expect(reasonNotToStart({ stopped: true, blockedReason: null })).toBe("not started, the run was stopped")
    expect(reasonNotToStart({ stopped: true, blockedReason: blocked })).toBe(NOT_STARTED_EVIDENCE)
    expect(reasonNotToStart({ stopped: false, blockedReason: blocked })).toBe(blocked)
    expect(reasonNotToStart({ stopped: false, blockedReason: null })).toBeNull()
  })

  it("counts a run stopped during pnpm typecheck as one FAIL and the checks after it as SKIP", () => {
    const typecheck = resolveCheckRow({ status: "FAIL", evidence: "exit none (signal SIGTERM) in 30.0 s", processStates: ["interrupted"] })
    const test = resolveCheckRow({ status: "FAIL", evidence: "no Vitest summary line found; exit none in 0.0 s", processStates: ["not-started"] })
    const rows: FleetRow[] = [
      { host: "local", phase: "preflight", check: "Local git state", status: "PASS", evidence: "HEAD abc" },
      { host: "local", phase: "unit", check: "pnpm typecheck", ...typecheck },
      { host: "local", phase: "unit", check: "pnpm test", ...test },
      { host: "local", phase: "desktop", check: "pnpm verify-desktop", status: "SKIP", evidence: reasonNotToStart({ stopped: true, blockedReason: null }) ?? "" },
    ]
    expect(summarizeRows(rows)).toEqual({ passed: 1, failed: 1, skipped: 2, warnings: 0 })
    expect(rows.filter((row) => row.status === "SKIP").map((row) => row.evidence)).toEqual([NOT_STARTED_EVIDENCE, NOT_STARTED_EVIDENCE])
  })
})

describe("summary", () => {
  const rows: FleetRow[] = [
    { host: "local", phase: "preflight", check: "Local git state", status: "PASS", evidence: "HEAD abc" },
    { host: "my-mini", phase: "toolchain", check: "pnpm is installed", status: "FAIL", evidence: "pnpm is not on PATH" },
    { host: "my-mini", phase: "sync", check: "Code sync", status: "SKIP", evidence: "skipped: the toolchain phase failed on my-mini" },
  ]

  it("counts the rows and prints the RESULT line", () => {
    expect(summarizeRows(rows)).toEqual({ passed: 1, failed: 1, skipped: 1, warnings: 0 })
    expect(formatResultLine(summarizeRows(rows))).toBe("RESULT: 1 passed, 1 failed, 1 skipped")
  })

  it("counts WARN rows apart, and names them in the RESULT line only when there is one (v1.0)", () => {
    const warn: FleetRow = { host: "my-linux", phase: "launch", check: "sandbox", status: "WARN", evidence: "AppRun fallback" }
    expect(summarizeRows([...rows, warn])).toEqual({ passed: 1, failed: 1, skipped: 1, warnings: 1 })
    expect(formatResultLine(summarizeRows([...rows, warn]))).toBe("RESULT: 1 passed, 1 failed, 1 skipped, 1 warning")
    expect(formatResultLine(summarizeRows([...rows, warn, warn]))).toBe("RESULT: 1 passed, 1 failed, 1 skipped, 2 warnings")
    expect(formatResultLine({ passed: 2, failed: 0, skipped: 0 })).toBe("RESULT: 2 passed, 0 failed, 0 skipped")
  })

  it("lets a phase with only WARN rows unblock the phases after it (v1.0)", () => {
    const tracker = createHostTracker("u", { launch: [], restart: ["launch"] })
    tracker.record("launch", "WARN")
    expect(tracker.outcome("launch")).toBe("PASS")
    expect(tracker.blockedReason("restart")).toBeNull()
    tracker.record("launch", "FAIL")
    expect(tracker.blockedReason("restart")).toBe("skipped: the launch phase failed on u")
  })

  it("prints one table line per row, with aligned columns", () => {
    const table = formatResultsTable(rows).split("\n")
    expect(table).toHaveLength(5)
    expect(table[0]).toMatch(/^\| Host +\| Phase +\| Check +\| Result \| Evidence +\|$/)
    expect(new Set(table.map((line) => line.length)).size).toBe(1)
  })

  it("builds summary.json data and summary.txt text from the same rows", () => {
    const summary = buildSummary({
      startedAt: "2026-09-24T10:00:00.000Z",
      finishedAt: "2026-09-24T10:05:00.000Z",
      commit: "abc",
      branch: "master",
      lanAddress: "192.0.2.14",
      hosts: { local: { node: "v26.7.0" }, "my-mini": { node: "24.6.0", pnpm: null } },
      rows,
      liveSync: { hops: ["sequential local: wall 900 ms"] },
      installs: ["my-mini: pnpm-npm /h/.local/bin/pnpm"],
      logDir: "/tmp/logs",
      notes: ["a note"],
    })
    expect(summary.durationMs).toBe(300_000)
    expect(summary.totals).toEqual({ passed: 1, failed: 1, skipped: 1, warnings: 0 })
    expect(summary.resultLine).toBe("RESULT: 1 passed, 1 failed, 1 skipped")
    const text = formatSummaryText(summary)
    expect(text).toContain("Commit: abc on branch master")
    expect(text).toContain("- my-mini: node=24.6.0")
    expect(text).toContain("not a network latency number")
    expect(text).toContain("Installed by --bootstrap")
    expect(text).toContain("RESULT: 1 passed, 1 failed, 1 skipped")
    expect(text.trimEnd().endsWith("Log folder: /tmp/logs")).toBe(true)
  })
})
