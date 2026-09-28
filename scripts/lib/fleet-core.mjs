// Pure helpers for `scripts/verify-fleet.mjs`, the three-machine test.
// Nothing in this file starts a process, opens a socket, or touches the
// file system, so `packages/hub/tests/fleet-core.test.ts` checks every
// function under plain Node. `fleet-core.d.mts` holds the matching types.
//
// This file is plain JavaScript with no bare-specifier import, for the same
// reason as `scripts/remote-sync-result.mjs`: plain `node` loads it from
// `scripts/`, outside every workspace package.

export const LOCAL_HOST = "local"
export const DEFAULT_FLEET_HOSTS = ["my-mini", "my-linux"]
export const DEFAULT_REPO_PATH = "~/projects/x-editor"

// The latest nvm release on 2026-09-24, read from
// https://api.github.com/repos/nvm-sh/nvm/releases/latest (tag v0.40.8,
// published 2026-09-21). WHY a fixed version: the bootstrap pipes this
// install script into `bash` on another machine. A fixed tag runs the same
// script every time.
export const NVM_VERSION = "v0.40.8"
export const BOOTSTRAP_NODE_MAJOR = 24

export const PHASES = ["preflight", "toolchain", "sync", "install", "unit", "livesync", "desktop"]

// The phases that must pass before each phase runs on one remote host.
export const REMOTE_PHASE_DEPENDENCIES = {
  preflight: [],
  toolchain: ["preflight"],
  sync: ["toolchain"],
  install: ["sync"],
  unit: ["install"],
  livesync: ["install"],
  desktop: ["install"],
}

// This Mac is the source of the code, so it has no sync and no install
// phase of its own.
export const LOCAL_PHASE_DEPENDENCIES = {
  preflight: [],
  toolchain: ["preflight"],
  unit: ["toolchain"],
  livesync: ["toolchain"],
  desktop: ["toolchain"],
}

export const USAGE_TEXT = [
  "Usage: pnpm verify-fleet [options]",
  "",
  "Tests this Mac and the remote machines over SSH, and gathers every log",
  "into one local folder.",
  "",
  "Options:",
  "  --hosts <a,b>       SSH host names from ~/.ssh/config. Default: my-mini,my-linux.",
  "                      This Mac always takes part.",
  "  --bootstrap         Allow a user-scope install of Node.js or pnpm on a remote",
  "                      machine that lacks it. No sudo. Without this option, a missing",
  "                      tool is a FAIL with the exact install commands.",
  "  --repo-path <path>  The clone location on every remote machine. Default: ~/projects/x-editor.",
  "  --skip-unit         Skip pnpm typecheck and pnpm test on every machine.",
  "  --skip-desktop      Skip pnpm verify-desktop on every machine.",
  "  --out <dir>         The log folder. Default: .fleet-logs/<timestamp> in this repository.",
  "  --help              Print this text and exit.",
].join("\n")

// An SSH host alias or `user@host`. WHY this narrow set: the name also
// names a log folder, so it must not hold a path separator or a space.
const HOST_NAME_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._@-]*$/

function splitFlag(token) {
  const equals = token.indexOf("=")
  if (!token.startsWith("--") || equals === -1) return { flag: token, inlineValue: undefined }
  return { flag: token.slice(0, equals), inlineValue: token.slice(equals + 1) }
}

/**
 * Parses the command line. Returns `{ ok: true, args }` or
 * `{ ok: false, error }`. Never throws and never exits.
 */
export function parseFleetArgs(argv) {
  const args = {
    hosts: [...DEFAULT_FLEET_HOSTS],
    bootstrap: false,
    repoPath: DEFAULT_REPO_PATH,
    skipUnit: false,
    skipDesktop: false,
    out: null,
    help: false,
  }
  for (let index = 0; index < argv.length; index += 1) {
    const { flag, inlineValue } = splitFlag(argv[index])
    const takeValue = () => {
      if (inlineValue !== undefined) return inlineValue
      const next = argv[index + 1]
      if (next === undefined || next.startsWith("--")) return undefined
      index += 1
      return next
    }
    switch (flag) {
      case "--hosts": {
        const value = takeValue()
        if (value === undefined) return { ok: false, error: "--hosts needs a comma-separated list, for example --hosts my-mini,my-linux." }
        const hosts = [...new Set(value.split(",").map((host) => host.trim()).filter((host) => host.length > 0))]
        if (hosts.length === 0) return { ok: false, error: "--hosts needs at least one host name." }
        const invalid = hosts.find((host) => !HOST_NAME_PATTERN.test(host))
        if (invalid !== undefined) return { ok: false, error: `"${invalid}" is not a valid SSH host name.` }
        if (hosts.includes(LOCAL_HOST)) return { ok: false, error: `"${LOCAL_HOST}" is the name of this Mac in the logs. Do not list it in --hosts.` }
        args.hosts = hosts
        break
      }
      case "--repo-path": {
        const value = takeValue()
        if (value === undefined || value.trim().length === 0) return { ok: false, error: "--repo-path needs a path, for example ~/projects/x-editor." }
        args.repoPath = value.trim()
        break
      }
      case "--out": {
        const value = takeValue()
        if (value === undefined || value.trim().length === 0) return { ok: false, error: "--out needs a folder path." }
        args.out = value.trim()
        break
      }
      case "--bootstrap":
        args.bootstrap = true
        break
      case "--skip-unit":
        args.skipUnit = true
        break
      case "--skip-desktop":
        args.skipDesktop = true
        break
      case "--help":
      case "-h":
        args.help = true
        break
      default:
        // WHY an unknown option is an error: a typo such as
        // `--skip-desktops` must not start a 20-minute run by accident.
        return { ok: false, error: `Unknown option "${argv[index]}".` }
    }
  }
  return { ok: true, args }
}

// ---------------------------------------------------------------------------
// Redaction
// ---------------------------------------------------------------------------

const REDACTIONS = [
  // A complete private key block, then a block that the capture cut off.
  [/-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/g, "[redacted private key block]"],
  [/-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*$/g, "[redacted private key block]"],
  [/\b(Bearer)\s+[A-Za-z0-9\-._~+/]+=*/gi, "$1 [redacted]"],
  [/GOCSPX-[A-Za-z0-9_-]+/g, "GOCSPX-[redacted]"],
  [/ya29\.[A-Za-z0-9_\-.]+/g, "ya29.[redacted]"],
  // A password inside a URL, for example https://user:secret@github.com.
  [/\b(https?:\/\/[^\s:/@]+):[^\s@/]+@/gi, "$1:[redacted]@"],
]

// Masks everything that looks like a credential before the text reaches a
// log file: a bearer token, a Google client secret (`GOCSPX-`), a Google
// access token (`ya29.`), a private key block, and a password in a URL.
export function redactSecrets(text) {
  let result = String(text)
  for (const [pattern, replacement] of REDACTIONS) result = result.replace(pattern, replacement)
  return result
}

// One line of text for any caught value, safe to log. WHY not the raw
// object: the project rule (audit Major 2, round 18) is that a log line
// never carries a raw error object.
export function describeFailure(error) {
  if (error instanceof Error) return redactSecrets(error.message.length > 0 ? error.message : error.name)
  try {
    return redactSecrets(String(error))
  } catch {
    return "a thrown value that cannot be converted to text"
  }
}

// ---------------------------------------------------------------------------
// Shell quoting
// ---------------------------------------------------------------------------

// Single-quotes a value for a POSIX shell. A single quote inside the value
// becomes the standard `'\''` sequence.
export function quoteForShell(value) {
  return `'${String(value).replace(/'/g, "'\\''")}'`
}

// A shell expression for a remote path. WHY: a `~` inside quotes never
// expands, so `~/x` becomes `"$HOME"'/x'`. `suffix` adds a literal tail.
export function remotePathExpr(remotePath, suffix = "") {
  if (remotePath === "~") return `"$HOME"${quoteForShell(suffix)}`
  if (remotePath.startsWith("~/")) return `"$HOME"${quoteForShell(remotePath.slice(1) + suffix)}`
  return quoteForShell(remotePath + suffix)
}

// The first lines of every remote script. A non-interactive SSH command
// loads no shell profile, so nvm, Homebrew, and a user-scope pnpm are not
// on `PATH` by themselves.
export const REMOTE_PREAMBLE = [
  'export PATH="$HOME/.local/bin:/opt/homebrew/bin:/usr/local/bin:$PATH"',
  'if [ -s "$HOME/.nvm/nvm.sh" ]; then . "$HOME/.nvm/nvm.sh" >/dev/null 2>&1; fi',
].join("\n")

// Reads `KEY=value` lines. Every other line is ignored. The first `=`
// splits the key from the value. A later line wins over an earlier one.
export function parseKeyValueLines(text) {
  const values = {}
  for (const line of String(text).split(/\r?\n/)) {
    const match = /^([A-Z][A-Z0-9_]*)=(.*)$/.exec(line.trim())
    if (match) values[match[1]] = match[2]
  }
  return values
}

// The variables that a GUI program needs to reach the graphical login
// session from an SSH shell.
export const GUI_ENVIRONMENT_KEYS = ["DISPLAY", "WAYLAND_DISPLAY", "XAUTHORITY", "XDG_RUNTIME_DIR", "DBUS_SESSION_BUS_ADDRESS", "XDG_SESSION_TYPE"]

// Picks the GUI variables from `systemctl --user show-environment` output.
// A value with a quote, a newline, or a `$` is left out, because a plain
// value never holds one.
export function pickGuiEnvironment(showEnvironmentOutput) {
  const all = parseKeyValueLines(showEnvironmentOutput)
  const picked = {}
  for (const key of GUI_ENVIRONMENT_KEYS) {
    const value = all[key]
    if (value !== undefined && value.length > 0 && !/['"$\n\\]/.test(value)) picked[key] = value
  }
  return picked
}

// `export KEY='value'` lines for a remote script.
export function buildEnvExports(environment) {
  return Object.entries(environment)
    .map(([key, value]) => `export ${key}=${quoteForShell(value)}`)
    .join("\n")
}

// ---------------------------------------------------------------------------
// Toolchain
// ---------------------------------------------------------------------------

function parseVersion(version) {
  const core = String(version).replace(/^v/, "").split("-")[0] ?? ""
  const parts = core.split(".").map((part) => Number.parseInt(part, 10))
  return { major: parts[0] ?? 0, minor: parts[1] ?? 0, patch: parts[2] ?? 0 }
}

// `true` when `version` is at least `minimum`. Both may start with `v`.
export function isVersionAtLeast(version, minimum) {
  const actual = parseVersion(version)
  const required = parseVersion(minimum)
  if (actual.major !== required.major) return actual.major > required.major
  if (actual.minor !== required.minor) return actual.minor > required.minor
  return actual.patch >= required.patch
}

export function majorVersion(version) {
  return parseVersion(version).major
}

// Reads the toolchain probe output (see `TOOLCHAIN_PROBE_SCRIPT`).
export function parseToolchainProbe(stdout) {
  const values = parseKeyValueLines(stdout)
  const read = (key) => {
    const value = values[key]
    return value === undefined || value === "" || value === "MISSING" ? null : value
  }
  return {
    nodePath: read("NODE_BIN"),
    nodeVersion: read("NODE_VERSION")?.replace(/^v/, "") ?? null,
    pnpmPath: read("PNPM_BIN"),
    pnpmVersion: read("PNPM_VERSION"),
    corepackPath: read("COREPACK_BIN"),
    npmPath: read("NPM_BIN"),
    hasNvm: values["NVM_PRESENT"] === "yes",
  }
}

export const TOOLCHAIN_PROBE_SCRIPT = [
  'echo "NODE_BIN=$(command -v node || echo MISSING)"',
  'echo "NODE_VERSION=$(node --version 2>/dev/null || echo MISSING)"',
  'echo "PNPM_BIN=$(command -v pnpm || echo MISSING)"',
  'echo "PNPM_VERSION=$(pnpm --version 2>/dev/null | tail -n 1 || echo MISSING)"',
  'echo "COREPACK_BIN=$(command -v corepack || echo MISSING)"',
  'echo "NPM_BIN=$(command -v npm || echo MISSING)"',
  'if [ -s "$HOME/.nvm/nvm.sh" ]; then echo "NVM_PRESENT=yes"; else echo "NVM_PRESENT=no"; fi',
].join("\n")

// What the toolchain check decides for one host.
export function assessToolchain(probe, minimumNode, localPnpmVersion) {
  const nodeOk = probe.nodeVersion !== null && isVersionAtLeast(probe.nodeVersion, minimumNode)
  const pnpmOk = probe.pnpmVersion !== null
  return {
    nodeOk,
    pnpmOk,
    needNode: !nodeOk,
    needPnpm: !pnpmOk,
    pnpmMajorMatches: pnpmOk && majorVersion(probe.pnpmVersion) === majorVersion(localPnpmVersion),
  }
}

// The exact commands a user runs by hand when `--bootstrap` is absent.
export function buildInstallGuidance({ needNode, needPnpm, pnpmVersion }) {
  const lines = []
  if (needNode) {
    lines.push(
      "Install Node.js with nvm, in your home folder, with no sudo:",
      `  curl -o- https://raw.githubusercontent.com/nvm-sh/nvm/${NVM_VERSION}/install.sh | bash`,
      `  nvm install ${BOOTSTRAP_NODE_MAJOR}`,
    )
  }
  if (needPnpm) {
    lines.push(
      `Install pnpm ${pnpmVersion}, the version on this Mac, in your home folder:`,
      '  corepack enable --install-directory "$HOME/.local/bin" pnpm',
      `  corepack prepare pnpm@${pnpmVersion} --activate`,
      "Or, if corepack fails:",
      `  npm install -g --prefix "$HOME/.local" pnpm@${pnpmVersion}`,
    )
  }
  if (lines.length > 0) lines.push("Then run this command again, or run it with --bootstrap to let it install these.")
  return lines.join("\n")
}

// The bootstrap script for one host. It installs only what is missing, and
// only in the user's home folder. It prints `INSTALLED=<what> <where>`
// lines, so the summary can say what to remove later.
export function buildBootstrapScript({ needNode, needPnpm, pnpmVersion }) {
  const lines = ["set -u"]
  if (needNode) {
    lines.push(
      "# WHY PROFILE=/dev/null: the nvm installer then leaves the shell profile files unchanged.",
      'NVM_SCRIPT="$(mktemp)"',
      `curl -fsSL -o "$NVM_SCRIPT" https://raw.githubusercontent.com/nvm-sh/nvm/${NVM_VERSION}/install.sh || exit 40`,
      'PROFILE=/dev/null bash "$NVM_SCRIPT" || exit 41',
      'rm -f "$NVM_SCRIPT"',
      'export NVM_DIR="$HOME/.nvm"',
      '. "$NVM_DIR/nvm.sh" || exit 42',
      `nvm install ${BOOTSTRAP_NODE_MAJOR} || exit 43`,
      `nvm alias default ${BOOTSTRAP_NODE_MAJOR} || exit 44`,
      `echo "INSTALLED=nvm ${NVM_VERSION} $HOME/.nvm"`,
      'echo "INSTALLED=node $(node --version) $HOME/.nvm/versions/node"',
    )
  }
  if (needPnpm) {
    lines.push(
      'mkdir -p "$HOME/.local/bin"',
      "export COREPACK_ENABLE_DOWNLOAD_PROMPT=0",
      'CP_HOME="${COREPACK_HOME:-$HOME/.cache/node/corepack}"',
      'if [ -e "$CP_HOME" ]; then CP_HOME_EXISTED=yes; else CP_HOME_EXISTED=no; fi',
      'COREPACK_ERROR="corepack is not on PATH"',
      "if command -v corepack >/dev/null 2>&1; then",
      `  corepack enable --install-directory "$HOME/.local/bin" pnpm && corepack prepare pnpm@${pnpmVersion} --activate`,
      '  COREPACK_ERROR="$("$HOME/.local/bin/pnpm" --version 2>&1 >/dev/null | grep -m 1 -E "Error|error" || true)"',
      '  if [ -z "$COREPACK_ERROR" ] && "$HOME/.local/bin/pnpm" --version >/dev/null 2>&1; then COREPACK_OK=yes; else COREPACK_OK=no; fi',
      "else",
      "  COREPACK_OK=no",
      "fi",
      'if [ "$COREPACK_OK" = yes ]; then',
      '  echo "INSTALLED=pnpm-corepack-shims $HOME/.local/bin/pnpm $HOME/.local/bin/pnpx"',
      '  echo "INSTALLED=pnpm-corepack-cache $CP_HOME"',
      "else",
      '  echo "COREPACK_ROUTE=failed: ${COREPACK_ERROR:-no error text}. Trying npm."',
      // WHY the cleanup: the failed attempt leaves its shims and, on a
      // machine with no corepack folder before, a download cache.
      '  if command -v corepack >/dev/null 2>&1; then corepack disable --install-directory "$HOME/.local/bin" pnpm >/dev/null 2>&1; fi',
      '  if [ "$CP_HOME_EXISTED" = no ] && [ -e "$CP_HOME" ]; then rm -rf "$CP_HOME" && echo "COREPACK_ATTEMPT_REMOVED=$CP_HOME"; fi',
      `  npm install -g --prefix "$HOME/.local" pnpm@${pnpmVersion} || exit 45`,
      '  echo "INSTALLED=pnpm-npm-package $HOME/.local/lib/node_modules/pnpm"',
      '  for BIN in "$HOME/.local/bin/"*; do case "$(readlink "$BIN" 2>/dev/null)" in *node_modules/pnpm/*) echo "INSTALLED=pnpm-npm-link $BIN";; esac; done',
      "fi",
    )
  }
  lines.push('echo "PNPM_AFTER=$(pnpm --version 2>/dev/null | tail -n 1 || echo MISSING)"')
  lines.push('echo "NODE_AFTER=$(node --version 2>/dev/null || echo MISSING)"')
  return lines.join("\n")
}

// Reads the `INSTALLED=` lines of the bootstrap output.
export function parseInstalledLines(stdout) {
  return String(stdout)
    .split(/\r?\n/)
    .map((line) => /^INSTALLED=(.+)$/.exec(line.trim())?.[1])
    .filter((value) => value !== undefined)
}

// ---------------------------------------------------------------------------
// Code sync
// ---------------------------------------------------------------------------

// The remote code sync script. See Part 4.3 of the brief:
// - No clone yet: clone the bundle, then point `origin` back at GitHub.
// - A clone with uncommitted changes: stop and list them. Nothing changes.
// - A clone whose branch has commits that the bundle lacks: stop and list
//   them. WHY: `reset --hard` would drop those commits from the branch.
// - Otherwise: fetch the bundle and move the branch to it.
export function buildSyncScript({ repoPath, bundlePath, branch, originUrl }) {
  const repo = remotePathExpr(repoPath)
  return [
    "set -u",
    `REPO=${repo}`,
    `BUNDLE=${quoteForShell(bundlePath)}`,
    `BRANCH=${quoteForShell(branch)}`,
    'if [ ! -d "$REPO/.git" ]; then',
    '  mkdir -p "$(dirname "$REPO")" || exit 10',
    '  git clone --branch "$BRANCH" "$BUNDLE" "$REPO" || exit 11',
    `  git -C "$REPO" remote set-url origin ${quoteForShell(originUrl)} || exit 12`,
    '  echo "SYNC_ACTION=cloned"',
    "else",
    '  cd "$REPO" || exit 13',
    '  DIRTY="$(git status --porcelain)"',
    '  if [ -n "$DIRTY" ]; then',
    '    echo "SYNC_ACTION=refused-dirty"',
    "    printf '%s\\n' \"$DIRTY\" | sed 's/^/DIRTY_ENTRY: /'",
    "    exit 20",
    "  fi",
    '  git fetch --quiet "$BUNDLE" "$BRANCH" || exit 14',
    '  if [ "$(git rev-parse --abbrev-ref HEAD)" != "$BRANCH" ]; then git checkout --quiet "$BRANCH" || exit 15; fi',
    "  if ! git merge-base --is-ancestor HEAD FETCH_HEAD; then",
    '    echo "SYNC_ACTION=refused-diverged"',
    "    git log --oneline FETCH_HEAD..HEAD | sed 's/^/LOCAL_ONLY_COMMIT: /'",
    "    exit 21",
    "  fi",
    '  git reset --quiet --hard FETCH_HEAD || exit 16',
    '  echo "SYNC_ACTION=reset"',
    "fi",
    'echo "REMOTE_HEAD=$(git -C "$REPO" rev-parse HEAD)"',
    'echo "REMOTE_BRANCH=$(git -C "$REPO" rev-parse --abbrev-ref HEAD)"',
    'echo "REMOTE_ORIGIN=$(git -C "$REPO" remote get-url origin)"',
  ].join("\n")
}

// The cleanup script for one remote machine. It stops only what this run
// started, and nothing else:
// - the process group of each long step that wrote a PID file in the run's
//   temporary folder (the file goes away when the step ends normally), and
// - every sync client whose room name holds this run's ID. WHY the room
//   name: it is unique to the run, and it matches whatever hub address the
//   client used, IPv4 or not.
// Then it removes the temporary folder with the bundle in it.
export function buildRemoteCleanupScript({ tmp, runId }) {
  return [
    `TMP=${quoteForShell(tmp)}`,
    'for PIDFILE in "$TMP"/*.pid; do [ -f "$PIDFILE" ] || continue; PGID="$(cat "$PIDFILE")"; kill -TERM -- "-$PGID" 2>/dev/null && echo "STOPPED_GROUP=$PGID"; done',
    `pkill -TERM -f ${quoteForShell(`remote-sync-client.mjs .*--room fleet-${runId}-`)} 2>/dev/null && echo "STOPPED_CLIENTS=yes"`,
    'rm -rf "$TMP" && echo "REMOVED=$TMP"',
    '[ ! -e "$TMP" ] && echo "TMP_GONE=yes"',
  ].join("\n")
}

// The remote step that starts one headless sync client. It starts the same
// way as the local client in `verify-fleet.mjs`: `node --import tsx`, one
// Node process, with `packages/hub` as the working folder. WHY one process:
// the `tsx` command runs the script in a second Node process and relays each
// signal to it, then sends SIGKILL 30 ms later. WHY `packages/hub`:
// `--import tsx` resolves `tsx` from the working folder, and the repository
// root has no `tsx` package. `repoExpr` is a shell expression for the clone,
// from `remotePathExpr`. The script path keeps `remote-sync-client.mjs`, the
// name that the cleanup script stops.
export function buildRemoteSyncClientScript({ repoExpr, clientArgs }) {
  return [
    `cd ${repoExpr} || exit 13`,
    "cd packages/hub || exit 13",
    `exec node --import tsx ../../scripts/remote-sync-client.mjs ${clientArgs.map(quoteForShell).join(" ")}`,
  ].join("\n")
}

// Reads the sync script output into one result.
export function parseSyncOutput(stdout, exitCode) {
  const values = parseKeyValueLines(stdout)
  const lines = String(stdout).split(/\r?\n/)
  return {
    action: values["SYNC_ACTION"] ?? null,
    remoteHead: values["REMOTE_HEAD"] ?? null,
    remoteBranch: values["REMOTE_BRANCH"] ?? null,
    remoteOrigin: values["REMOTE_ORIGIN"] ?? null,
    dirtyEntries: lines.filter((line) => line.startsWith("DIRTY_ENTRY: ")).map((line) => line.slice("DIRTY_ENTRY: ".length)),
    localOnlyCommits: lines.filter((line) => line.startsWith("LOCAL_ONLY_COMMIT: ")).map((line) => line.slice("LOCAL_ONLY_COMMIT: ".length)),
    exitCode,
  }
}

// Lines of `git status --porcelain` that touch `packages/` or `scripts/`.
// Those local edits are not in the bundle, so no remote machine tests them.
export function uncommittedCodePaths(porcelain) {
  return String(porcelain)
    .split(/\r?\n/)
    .filter((line) => line.trim().length > 0)
    .map((line) => line.slice(3))
    .filter((file) => file.startsWith("packages/") || file.startsWith("scripts/"))
}

// ---------------------------------------------------------------------------
// Output parsers
// ---------------------------------------------------------------------------

// Removes ANSI colour codes.
export function stripAnsi(text) {
  // eslint-disable-next-line no-control-regex
  return String(text).replace(/\u001b\[[0-9;]*m/g, "")
}

// Reads the per-package Vitest lines of `pnpm test`, for example
// `packages/editor test:       Tests  218 passed (218)`.
export function parseVitestSummary(output) {
  const packages = []
  for (const rawLine of stripAnsi(output).split(/\r?\n/)) {
    const match = /^(\S+)\s+test:\s+Tests\s+(.+?)\s+\((\d+)\)\s*$/.exec(rawLine.trim())
    if (!match) continue
    const counts = match[2]
    const read = (word) => Number.parseInt(new RegExp(`(\\d+) ${word}`).exec(counts)?.[1] ?? "0", 10)
    packages.push({
      name: match[1].replace(/^packages\//, ""),
      passed: read("passed"),
      failed: read("failed"),
      skipped: read("skipped"),
      total: Number.parseInt(match[3], 10),
    })
  }
  const totals = packages.reduce(
    (sum, entry) => ({ passed: sum.passed + entry.passed, failed: sum.failed + entry.failed, total: sum.total + entry.total }),
    { passed: 0, failed: 0, total: 0 },
  )
  return { packages, totals }
}

export function formatVitestSummary(summary) {
  if (summary.packages.length === 0) return "no Vitest summary line found"
  const parts = summary.packages.map((entry) => `${entry.name} ${entry.passed}/${entry.total}${entry.failed > 0 ? ` (${entry.failed} failed)` : ""}`)
  return `${parts.join(", ")}; total ${summary.totals.passed}/${summary.totals.total}`
}

// Reads the RESULT line and the report path of `pnpm verify-desktop`.
export function parseVerifyDesktopOutput(output) {
  const text = stripAnsi(output)
  const results = [...text.matchAll(/RESULT: (\d+) passed, (\d+) failed/g)]
  const last = results.at(-1)
  const reports = [...text.matchAll(/Full report written to: (\S+)/g)]
  return {
    passed: last ? Number.parseInt(last[1], 10) : null,
    failed: last ? Number.parseInt(last[2], 10) : null,
    resultLine: last ? last[0] : null,
    reportPath: reports.at(-1)?.[1] ?? null,
  }
}

// Error text that means the harness could not reach a graphical session.
const GUI_ACCESS_PATTERNS = [
  /Process failed to launch/i,
  /Failed to connect to the window server/i,
  /kCGErrorFailure/,
  /cannot open display/i,
  /Missing X server or \$DISPLAY/i,
  /Authorization required, but no authorization protocol specified/i,
  /Unable to open X display/i,
  /Failed to connect to Wayland display/i,
  /electron\.launch: Timeout/i,
]

// Returns the first output line that names a GUI access failure, or null.
export function findGuiAccessError(output) {
  for (const line of stripAnsi(output).split(/\r?\n/)) {
    if (GUI_ACCESS_PATTERNS.some((pattern) => pattern.test(line))) return line.trim()
  }
  return null
}

// ---------------------------------------------------------------------------
// Live sync plan
// ---------------------------------------------------------------------------

// The hub address one remote machine uses. `seenAddress` is the address
// that machine sees for this Mac (`$SSH_CONNECTION`). WHY only IPv4: the
// hub listens on 0.0.0.0, which is IPv4 only, and an IPv6 link-local
// address, for example `fe80::1%en1` over a `.local` name, is not a valid
// WebSocket URL host. Any other value falls back to the LAN address.
export function chooseHubAddress(seenAddress, lanAddress) {
  const ipv4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(String(seenAddress ?? "").trim())
  if (ipv4 && ipv4.slice(1).every((part) => Number(part) <= 255) && !ipv4[1].startsWith("127")) return ipv4[0]
  return lanAddress
}

// The sequential chain in one room. `writers` is the ordered list of hosts
// that take part, with their markers, and the first one is this Mac. Each
// writer waits for every earlier marker, then writes its own. A last,
// fresh client on this Mac reads every marker.
export function planSequentialChain(writers) {
  const hops = []
  const seen = []
  for (const writer of writers) {
    hops.push({ host: writer.host, writeMarker: writer.marker, waitFor: [...seen], fresh: false })
    seen.push(writer.marker)
  }
  hops.push({ host: LOCAL_HOST, writeMarker: null, waitFor: [...seen], fresh: true })
  return hops
}

// Checks the final texts of the concurrent room: every text holds every
// marker, and every text is the same.
export function checkConvergence(finalTexts, markers) {
  const entries = Object.entries(finalTexts)
  const missing = entries.flatMap(([host, text]) => markers.filter((marker) => !String(text).includes(marker)).map((marker) => `${host} lacks ${marker}`))
  const distinct = new Set(entries.map(([, text]) => text))
  return { identical: entries.length > 0 && distinct.size === 1, missing, allPresent: entries.length > 0 && missing.length === 0 }
}

// ---------------------------------------------------------------------------
// Results
// ---------------------------------------------------------------------------

const STATUS_WEIGHT = { PASS: 0, WARN: 0, SKIP: 1, FAIL: 2 }

// The outcome of a phase from its checks. A FAIL wins. A mix of PASS and
// SKIP counts as PASS, because the checks that ran passed. v1.0: a WARN row
// counts as PASS here. The check ran, and a known limit of the machine made
// the WARN, so the later phases still run.
function combineStatus(previous, status) {
  const next = status === "WARN" ? "PASS" : status
  if (previous === undefined) return next
  if (previous === "FAIL" || next === "FAIL") return "FAIL"
  if (previous === "PASS" || next === "PASS") return "PASS"
  return "SKIP"
}

// The state of one host across the phases. A phase runs only when every
// phase it depends on passed. Otherwise `blockedReason` names why not.
export function createHostTracker(host, dependencies) {
  const outcomes = new Map()
  return {
    host,
    record(phase, status) {
      if (!(status in STATUS_WEIGHT)) throw new Error(`unknown status "${status}"`)
      outcomes.set(phase, combineStatus(outcomes.get(phase), status))
    },
    outcome(phase) {
      return outcomes.get(phase) ?? null
    },
    blockedReason(phase) {
      for (const dependency of dependencies[phase] ?? []) {
        const outcome = outcomes.get(dependency)
        if (outcome === undefined) return `skipped: the ${dependency} phase did not run on ${host}`
        if (outcome === "FAIL") return `skipped: the ${dependency} phase failed on ${host}`
        if (outcome === "SKIP") return `skipped: the ${dependency} phase was skipped on ${host}`
      }
      return null
    },
  }
}

// ---------------------------------------------------------------------------
// A stopped run
// ---------------------------------------------------------------------------

// The evidence of a check that never started, because the user stopped the
// run, for example with Ctrl+C.
export const NOT_STARTED_EVIDENCE = "not started, the run was stopped"

// The evidence of a check that the stop cut short. `resolveCheckRow` puts it
// in front of the evidence of the check.
export const INTERRUPTED_EVIDENCE = "interrupted, the run was stopped during this check"

// The state of one process of a check, set by the script that ran it:
// - "finished": the process ran to its own end.
// - "interrupted": the process still ran when the run was stopped.
// - "not-started": the stopped run did not start the process.
// The state of a check follows from the states of its processes:
// - No process: the check ran inside the script, so it finished.
// - Every process "not-started": the check never started.
// - Otherwise, any process that did not finish: the stop cut the check short.
export function checkRunState(processStates) {
  if (processStates.length === 0) return "finished"
  if (processStates.every((state) => state === "not-started")) return "not-started"
  if (processStates.some((state) => state !== "finished")) return "interrupted"
  return "finished"
}

// The status and the evidence of one check row after a stop:
// - A check that never started reads SKIP, with `NOT_STARTED_EVIDENCE`.
//   WHY not FAIL: nothing ran, so nothing failed.
// - A FAIL of a check that the stop cut short stays FAIL, and the evidence
//   names the stop. An empty evidence gives `INTERRUPTED_EVIDENCE` alone.
//   WHY: a script passes no evidence when the stop left nothing true to
//   say, for example a probe that printed nothing.
// - Every other row stays as it is.
export function resolveCheckRow({ status, evidence, processStates }) {
  const state = checkRunState(processStates)
  if (state === "not-started") return { status: "SKIP", evidence: NOT_STARTED_EVIDENCE }
  if (state === "interrupted" && status === "FAIL") return { status, evidence: evidence ? `${INTERRUPTED_EVIDENCE}: ${evidence}` : INTERRUPTED_EVIDENCE }
  return { status, evidence }
}

// The reason that a phase does not start on one host, or null when it can
// start. WHY the stop comes first: a stopped run starts no new check, even
// on a host where an earlier phase failed.
export function reasonNotToStart({ stopped, blockedReason }) {
  return stopped ? NOT_STARTED_EVIDENCE : blockedReason
}

export function summarizeRows(rows) {
  return {
    passed: rows.filter((row) => row.status === "PASS").length,
    failed: rows.filter((row) => row.status === "FAIL").length,
    skipped: rows.filter((row) => row.status === "SKIP").length,
    warnings: rows.filter((row) => row.status === "WARN").length,
  }
}

// v1.0: the line names the WARN rows only when there is one, so a run with
// no WARN row prints the same line as before. A WARN row never counts as a
// failure, so it never changes the exit code.
export function formatResultLine(totals) {
  const warnings = totals.warnings ?? 0
  const suffix = warnings > 0 ? `, ${warnings} ${warnings === 1 ? "warning" : "warnings"}` : ""
  return `RESULT: ${totals.passed} passed, ${totals.failed} failed, ${totals.skipped} skipped${suffix}`
}

// A plain-text table with one row per check.
export function formatResultsTable(rows) {
  const headers = ["Host", "Phase", "Check", "Result", "Evidence"]
  const keys = ["host", "phase", "check", "status", "evidence"]
  const cells = rows.map((row) => keys.map((key) => String(row[key] ?? "").replace(/\s*\n\s*/g, " ")))
  const widths = headers.map((header, index) => Math.max(header.length, ...cells.map((line) => line[index].length)))
  const formatLine = (line) => `| ${line.map((cell, index) => cell.padEnd(widths[index])).join(" | ")} |`
  const separator = `| ${widths.map((width) => "-".repeat(width)).join(" | ")} |`
  return [formatLine(headers), separator, ...cells.map(formatLine)].join("\n")
}

// A folder-safe ISO timestamp, for example 2026-09-24T19-30-00-000Z.
export function folderTimestamp(date) {
  return date.toISOString().replace(/[:.]/g, "-")
}

export function formatSeconds(ms) {
  return `${(ms / 1000).toFixed(1)} s`
}

// The data of `summary.json`. `summary.txt` prints the same data as text.
export function buildSummary({ startedAt, finishedAt, commit, branch, lanAddress, hosts, rows, liveSync, installs, logDir, notes }) {
  const totals = summarizeRows(rows)
  return {
    startedAt,
    finishedAt,
    durationMs: Date.parse(finishedAt) - Date.parse(startedAt),
    commit,
    branch,
    lanAddress,
    hosts,
    liveSync,
    installs,
    notes,
    rows,
    totals,
    resultLine: formatResultLine(totals),
    logDir,
  }
}

export function formatSummaryText(summary) {
  const lines = []
  lines.push("x-editor three-machine fleet test")
  lines.push(`Started: ${summary.startedAt}`)
  lines.push(`Finished: ${summary.finishedAt} (${formatSeconds(summary.durationMs)})`)
  lines.push(`Commit: ${summary.commit} on branch ${summary.branch}`)
  lines.push(`Hub machine LAN address: ${summary.lanAddress ?? "(none found)"}`)
  lines.push("")
  lines.push("Hosts:")
  for (const [name, facts] of Object.entries(summary.hosts)) {
    const parts = Object.entries(facts)
      .filter(([, value]) => value !== null && value !== undefined && value !== "")
      .map(([key, value]) => `${key}=${value}`)
    lines.push(`- ${name}: ${parts.join(", ")}`)
  }
  if (summary.liveSync) {
    lines.push("")
    lines.push("Live sync timings. Each time includes the SSH connection and the process start on that machine, so it is not a network latency number:")
    for (const hop of summary.liveSync.hops ?? []) lines.push(`- ${hop}`)
  }
  if (summary.installs && summary.installs.length > 0) {
    lines.push("")
    lines.push("Installed by --bootstrap (remove these by hand to undo):")
    for (const install of summary.installs) lines.push(`- ${install}`)
  }
  if (summary.notes && summary.notes.length > 0) {
    lines.push("")
    lines.push("Notes:")
    for (const note of summary.notes) lines.push(`- ${note}`)
  }
  lines.push("")
  lines.push(formatResultsTable(summary.rows))
  lines.push("")
  lines.push(summary.resultLine)
  lines.push(`Log folder: ${summary.logDir}`)
  return `${lines.join("\n")}\n`
}
