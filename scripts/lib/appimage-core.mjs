// Pure helpers for `scripts/verify-appimage.mjs` (the Ubuntu AppImage check)
// and for `scripts/appimage-cdp-probe.mjs` (the Chrome DevTools Protocol
// client that runs on the Ubuntu machine). Nothing in this file starts a
// process, opens a socket, or touches the file system, so
// `packages/hub/tests/appimage-core.test.ts` checks every function under
// plain Node. `appimage-core.d.mts` holds the matching types.
//
// This file imports nothing, for the same reason as `fleet-core.mjs`: plain
// `node` loads it from `scripts/`, and the probe copy on the Ubuntu machine
// runs with no `node_modules` next to it.

export const DEFAULT_APPIMAGE_HOST = "my-linux"

// The default port of `pnpm hub` (`packages/hub/src/hub-config.ts`). The
// check never uses it, and it fails when the packaged app listens on it or
// connects to it.
export const FORBIDDEN_HUB_PORT = 17017

// The prefix of the one JSON line that the probe prints.
export const PROBE_RESULT_PREFIX = "APPIMAGE_PROBE_RESULT "

// The longest wait for a clean quit, from the user's brief.
export const QUIT_LIMIT_MS = 10_000

export const APPIMAGE_USAGE_TEXT = [
  "Usage: pnpm verify-appimage [options]",
  "",
  "Builds the Linux AppImage (x64) of HEAD on an Ubuntu machine over SSH, starts it",
  "in the graphical session of the logged-in user, checks it through the Chrome",
  "DevTools Protocol, and removes every file it made on that machine.",
  "",
  "Options:",
  "  --host <name>            The SSH host name from ~/.ssh/config. Default: my-linux.",
  "  --out <dir>              The log folder. Default: .fleet-logs/<timestamp>-appimage in",
  "                           this repository.",
  "  --screenshot-out <file>  Also copy the window screenshot to this file.",
  "  --help                   Print this text and exit.",
].join("\n")

// The same rule as `fleet-core.mjs`: the name also names a log folder.
const HOST_NAME_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._@-]*$/

function splitFlag(token) {
  const equals = token.indexOf("=")
  if (!token.startsWith("--") || equals === -1) return { flag: token, inlineValue: undefined }
  return { flag: token.slice(0, equals), inlineValue: token.slice(equals + 1) }
}

/**
 * Parses the command line of `verify-appimage.mjs`. Returns
 * `{ ok: true, args }` or `{ ok: false, error }`. Never throws.
 */
export function parseAppimageArgs(argv) {
  const args = { host: DEFAULT_APPIMAGE_HOST, out: null, screenshotOut: null, help: false }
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
      case "--host": {
        const value = takeValue()?.trim()
        if (!value) return { ok: false, error: "--host needs an SSH host name, for example --host my-linux." }
        if (!HOST_NAME_PATTERN.test(value)) return { ok: false, error: `"${value}" is not a valid SSH host name.` }
        if (value === "local") return { ok: false, error: '"local" is the name of this Mac in the logs. Name a remote machine.' }
        args.host = value
        break
      }
      case "--out": {
        const value = takeValue()?.trim()
        if (!value) return { ok: false, error: "--out needs a folder path." }
        args.out = value
        break
      }
      case "--screenshot-out": {
        const value = takeValue()?.trim()
        if (!value) return { ok: false, error: "--screenshot-out needs a file path." }
        args.screenshotOut = value
        break
      }
      case "--help":
      case "-h":
        args.help = true
        break
      default:
        return { ok: false, error: `Unknown option "${argv[index]}".` }
    }
  }
  return { ok: true, args }
}

// The phases that must pass before each phase runs, for `createHostTracker`
// of `fleet-core.mjs`. "remote" is the Ubuntu machine, "local" is this Mac.
export const APPIMAGE_REMOTE_DEPENDENCIES = {
  preflight: [],
  session: ["preflight"],
  sync: ["preflight"],
  install: ["sync"],
  build: ["install"],
  launch: ["build", "session"],
}

export const APPIMAGE_LOCAL_DEPENDENCIES = {
  preflight: [],
  sync: ["preflight"],
}

// ---------------------------------------------------------------------------
// Decisions
// ---------------------------------------------------------------------------

/**
 * How to start the AppImage. The AppImage runtime mounts its file system
 * with FUSE 2 (`libfuse.so.2`). With no FUSE 2, the runtime extracts the
 * image to `$TMPDIR` and runs it from there (`APPIMAGE_EXTRACT_AND_RUN=1`),
 * which needs no system package.
 */
export function decideLaunchMode({ libfuse2, fuseDevice, fusermount }) {
  if (libfuse2 && fuseDevice && fusermount) {
    return { mode: "fuse", reason: "libfuse.so.2, /dev/fuse, and fusermount are present, so the AppImage mounts its own file system" }
  }
  const missing = [libfuse2 ? null : "libfuse.so.2 (package libfuse2t64)", fuseDevice ? null : "/dev/fuse", fusermount ? null : "fusermount"].filter(Boolean)
  return {
    mode: "extract-and-run",
    reason: `${missing.join(", ")} missing, so the AppImage runs with APPIMAGE_EXTRACT_AND_RUN=1 from a temporary folder. No system package was installed`,
  }
}

/**
 * Whether the check must pass `--no-sandbox`. Chromium starts its sandbox
 * with an unprivileged user namespace, or with a SUID root `chrome-sandbox`
 * helper. `usernsWorks` is the result of `unshare --user --map-root-user
 * true`. `sandboxMode` and `sandboxOwner` come from `stat -c '%a %U'` of the
 * `chrome-sandbox` file inside the AppImage.
 */
export function decideSandbox({ usernsRestrict, usernsWorks, sandboxMode, sandboxOwner }) {
  const suidRoot = sandboxOwner === "root" && /^[4-7][0-7]{3}$/.test(String(sandboxMode ?? ""))
  const helper = sandboxMode ? `chrome-sandbox inside the AppImage is mode ${sandboxMode}, owner ${sandboxOwner}` : "chrome-sandbox was not found inside the AppImage"
  if (usernsWorks) return { noSandbox: false, reason: `unprivileged user namespaces work (apparmor_restrict_unprivileged_userns=${usernsRestrict}), so the Chromium sandbox stays on` }
  if (suidRoot) return { noSandbox: false, reason: `${helper}, so the SUID sandbox helper works and the sandbox stays on` }
  return {
    noSandbox: true,
    reason: `the check passes --no-sandbox: unprivileged user namespaces are blocked (apparmor_restrict_unprivileged_userns=${usernsRestrict}), and ${helper}, not SUID root. An AppImage file system belongs to the user, so its chrome-sandbox can never be SUID root. The application code never sets this flag`,
  }
}

// ---------------------------------------------------------------------------
// Remote scripts
// ---------------------------------------------------------------------------

// Single-quotes a value for a POSIX shell, the same rule as `quoteForShell`
// of `fleet-core.mjs`. WHY a copy: this file imports nothing.
export function shellQuote(value) {
  return `'${String(value).replace(/'/g, "'\\''")}'`
}

// The build steps on the Ubuntu machine. It prints `ARTIFACT_*=` lines for
// `parseArtifactLines`, and `SECRET_FILE=` lines for each file in the
// unpacked app whose name looks like a secret.
export function buildBuildScript({ repo }) {
  return [
    "set -u",
    `cd ${shellQuote(repo)} || exit 13`,
    "pnpm --filter @x-editor/editor build || exit 40",
    "pnpm --filter @x-editor/desktop build || exit 41",
    "cd packages/desktop || exit 13",
    "rm -rf release",
    "pnpm exec electron-builder --linux AppImage --x64 --publish never || exit 42",
    'ARTIFACT="$(find release -maxdepth 1 -type f -name "*.AppImage" -print -quit)"',
    '[ -n "$ARTIFACT" ] || { echo "ARTIFACT_MISSING=yes"; exit 43; }',
    'echo "ARTIFACT_PATH=$(pwd)/$ARTIFACT"',
    'echo "ARTIFACT_NAME=$(basename "$ARTIFACT")"',
    'echo "ARTIFACT_BYTES=$(stat -c %s "$ARTIFACT")"',
    'echo "ARTIFACT_SHA256=$(sha256sum "$ARTIFACT" | cut -d " " -f 1)"',
    // WHY names only: a secret file name, never its content, reaches the log.
    "find release/linux-unpacked \\( -name '.env' -o -name '.env.*' -o -name 'google-token.json' -o -name '.x-editor-data' \\) -print | sed 's/^/SECRET_FILE=/'",
    "ASAR=\"$(find ../../node_modules/.pnpm -maxdepth 4 -type d -path '*@electron/asar' -print -quit)\"",
    '[ -n "$ASAR" ] && node -e \'const a=require(process.argv[1]);for (const f of a.listPackage(process.argv[2])) if (/(^|\\/)(\\.env(\\..*)?|google-token\\.json|\\.x-editor-data)$/.test(f)) console.log("SECRET_FILE=app.asar:"+f)\' "$(realpath "$ASAR")" release/linux-unpacked/resources/app.asar',
    'echo "ASAR_CHECKED=${ASAR:+yes}"',
  ].join("\n")
}

// Reads the `ARTIFACT_*=` lines of the build script.
export function parseArtifactLines(values) {
  const bytes = Number.parseInt(values["ARTIFACT_BYTES"] ?? "", 10)
  return {
    path: values["ARTIFACT_PATH"] ?? null,
    name: values["ARTIFACT_NAME"] ?? null,
    bytes: Number.isFinite(bytes) ? bytes : null,
    sha256: /^[0-9a-f]{64}$/.test(values["ARTIFACT_SHA256"] ?? "") ? values["ARTIFACT_SHA256"] : null,
  }
}

// The first line of the build output that names the failure: an
// electron-builder error line (it starts with "⨯"), a TypeScript error, or
// a Vite error. Returns null when no line matches.
export function findBuildError(output) {
  const lines = String(output)
    .split(/\r?\n/)
    .map((line) => line.trim())
  return lines.find((line) => line.startsWith("⨯")) ?? lines.find((line) => /error TS\d+|\[vite\].*error|^Error:/i.test(line)) ?? null
}

// Megabytes with one decimal, 1 MB = 1,000,000 bytes, the unit of `ls -h
// --si` and of most download pages.
export function formatMegabytes(bytes) {
  return `${(bytes / 1_000_000).toFixed(1)} MB`
}

// Reads the `SECRET_FILE=` lines of the build script.
export function parseSecretFiles(stdout) {
  return String(stdout)
    .split(/\r?\n/)
    .map((line) => /^SECRET_FILE=(.+)$/.exec(line.trim())?.[1])
    .filter((value) => value !== undefined)
}

// The probe of the launch environment: FUSE, the sandbox helper, and the
// user namespace restriction. `sb` is a scratch folder for the one file
// that `--appimage-extract` takes out of the image.
export function buildLaunchProbeScript({ tmp, appImage }) {
  return [
    "set -u",
    `TMP=${shellQuote(tmp)}`,
    `APPIMAGE=${shellQuote(appImage)}`,
    'if ldconfig -p 2>/dev/null | grep -q "libfuse\\.so\\.2"; then echo "LIBFUSE2=yes"; else echo "LIBFUSE2=no"; fi',
    'if [ -e /dev/fuse ]; then echo "FUSE_DEVICE=yes"; else echo "FUSE_DEVICE=no"; fi',
    'if command -v fusermount >/dev/null 2>&1; then echo "FUSERMOUNT=yes"; else echo "FUSERMOUNT=no"; fi',
    'echo "USERNS_RESTRICT=$(cat /proc/sys/kernel/apparmor_restrict_unprivileged_userns 2>/dev/null || echo unknown)"',
    'if unshare --user --map-root-user true 2>/dev/null; then echo "USERNS_WORKS=yes"; else echo "USERNS_WORKS=no"; fi',
    'mkdir -p "$TMP/sb" && cd "$TMP/sb" || exit 13',
    '"$APPIMAGE" --appimage-extract chrome-sandbox >/dev/null 2>&1',
    'SANDBOX="$(find "$TMP/sb" -name chrome-sandbox -print -quit)"',
    'if [ -n "$SANDBOX" ]; then echo "SANDBOX_MODE=$(stat -c %a "$SANDBOX")"; echo "SANDBOX_OWNER=$(stat -c %U "$SANDBOX")"; fi',
    'cd "$TMP" && rm -rf "$TMP/sb"',
    // Two free ports on 127.0.0.1: one for the DevTools protocol, one for
    // the in-process hub. Neither is 17017.
    `node -e 'const net=require("net");const take=()=>new Promise(r=>{const s=net.createServer().listen(0,"127.0.0.1",()=>{const p=s.address().port;s.close(()=>r(p))})});(async()=>{let a,b;do{a=await take()}while(a===${FORBIDDEN_HUB_PORT});do{b=await take()}while(b===${FORBIDDEN_HUB_PORT}||b===a);console.log("CDP_PORT="+a);console.log("HUB_PORT="+b)})()'`,
  ].join("\n")
}

// The command-line arguments of the packaged app for the check.
export function buildLaunchArgs({ userDataDir, cdpPort, noSandbox }) {
  // Chromium binds the DevTools port to 127.0.0.1 only, so no other
  // machine on the LAN can reach it.
  const args = [`--user-data-dir=${userDataDir}`, `--remote-debugging-port=${cdpPort}`]
  if (noSandbox) args.push("--no-sandbox")
  return args
}

// The environment of the packaged app for the check. WHY each value:
// - `X_EDITOR_DRIVE=0`: never the user's Google Drive.
// - `X_EDITOR_HUB_PORT` and `X_EDITOR_HUB_DATA_DIR`: a hub that the app
//   starts (only after an earlier "Act as hub" choice, which a new profile
//   does not hold) uses a free port and a temporary folder, never 17017.
// - `XDG_CONFIG_HOME`: a program that ignores `--user-data-dir` still
//   writes to the temporary folder.
// - `TMPDIR`: the AppImage runtime extracts the image here, so the cleanup
//   removes it.
export function buildAppEnvironment({ tmp, hubPort, extractAndRun }) {
  const environment = {
    X_EDITOR_DRIVE: "0",
    X_EDITOR_HUB_PORT: String(hubPort),
    X_EDITOR_HUB_DATA_DIR: `${tmp}/hub-data`,
    XDG_CONFIG_HOME: `${tmp}/config`,
    TMPDIR: `${tmp}/run`,
  }
  if (extractAndRun) environment.APPIMAGE_EXTRACT_AND_RUN = "1"
  return environment
}

// The launch, check, and quit steps on the Ubuntu machine:
// 1. Start the AppImage in a session of its own, so the cleanup can stop
//    its whole process group. Its PID goes into `app.pid`.
// 2. Run the probe checks.
// 3. List the TCP sockets on port 17017 while the app runs.
// 4. Ask the probe to close the window, then wait up to 10 s for the exit.
// 5. List the processes of the run that are still alive.
export function buildLaunchScript({ tmp, appImage, guiExports, environment, launchArgs, cdpPort, probeArgs }) {
  const envLines = Object.entries(environment).map(([key, value]) => `export ${key}=${shellQuote(value)}`)
  const probe = `node "$TMP/probe/appimage-cdp-probe.mjs" --port ${Number(cdpPort)} ${probeArgs.map(shellQuote).join(" ")}`
  return [
    "set -u",
    `TMP=${shellQuote(tmp)}`,
    guiExports,
    ...envLines,
    "unset X_EDITOR_DEV ELECTRON_RUN_AS_NODE",
    'mkdir -p "$TMP/run" "$TMP/profile" "$TMP/config" "$TMP/hub-data"',
    `setsid ${shellQuote(appImage)} ${launchArgs.map(shellQuote).join(" ")} >"$TMP/app.log" 2>&1 </dev/null &`,
    "APP_PID=$!",
    'echo "$APP_PID" > "$TMP/app.pid"',
    'echo "APP_PID=$APP_PID"',
    `${probe} --action check`,
    'echo "PROBE_CHECK_EXIT=$?"',
    `echo "PORT_${FORBIDDEN_HUB_PORT}_SOCKETS=$(ss -Htan 2>/dev/null | awk '$4 ~ /:${FORBIDDEN_HUB_PORT}$/ || $5 ~ /:${FORBIDDEN_HUB_PORT}$/' | wc -l)"`,
    String.raw`PIDS_RE="$(pgrep -f -- "$TMP/" | paste -sd '|')"`,
    String.raw`echo "LISTEN_BY_APP=$([ -n "$PIDS_RE" ] && ss -Htlnup 2>/dev/null | grep -E "pid=($PIDS_RE)," | awk '{print $1 ":" $5}' | paste -sd ';')"`,
    'QUIT_START="$(date +%s%3N)"',
    `${probe} --action quit`,
    'echo "PROBE_QUIT_EXIT=$?"',
    'EXITED=no',
    "for STEP in $(seq 1 100); do",
    '  if ! kill -0 "$APP_PID" 2>/dev/null; then EXITED=yes; break; fi',
    "  sleep 0.1",
    "done",
    'QUIT_END="$(date +%s%3N)"',
    'echo "EXITED_IN_TIME=$EXITED"',
    'echo "EXIT_WAIT_MS=$((QUIT_END - QUIT_START))"',
    'if [ "$EXITED" = yes ]; then wait "$APP_PID"; echo "EXIT_CODE=$?"; fi',
    // Chromium helper processes can end a moment after the main process.
    "sleep 1",
    'LEFT="$(pgrep -f -- "$TMP/" | tr "\\n" " ")"',
    'echo "LEFTOVER_PIDS=$LEFT"',
    'if [ -n "$LEFT" ]; then ps -o pid=,args= -p "$(echo $LEFT | tr " " ",")" | sed "s/^/LEFTOVER_PROCESS=/" | cut -c 1-300; fi',
    'if [ "$EXITED" != yes ]; then kill -TERM -- "-$APP_PID" 2>/dev/null; sleep 3; kill -KILL -- "-$APP_PID" 2>/dev/null; echo "FORCED_STOP=yes"; fi',
    'rm -f "$TMP/app.pid"',
    'if ls -d "$TMP"/run/appimage_extracted_* >/dev/null 2>&1; then echo "EXTRACT_LEFT=yes"; else echo "EXTRACT_LEFT=no"; fi',
  ].join("\n")
}

// The cleanup on the Ubuntu machine. It stops only what this run started:
// the process group of each step that wrote a PID file into the run's
// folder, then any process whose command line names that folder. Then it
// removes the folder, with the clone, `node_modules`, the build output,
// the extracted image, and the temporary profile in it.
export function buildAppimageCleanupScript({ tmp }) {
  return [
    `TMP=${shellQuote(tmp)}`,
    'case "$TMP" in /tmp/x-editor-appimage.*) ;; *) echo "REFUSED=not a folder of this check"; exit 3;; esac',
    'for PIDFILE in "$TMP"/*.pid; do [ -f "$PIDFILE" ] || continue; PGID="$(cat "$PIDFILE")"; kill -TERM -- "-$PGID" 2>/dev/null && echo "STOPPED_GROUP=$PGID"; done',
    'if pgrep -f -- "$TMP/" >/dev/null; then sleep 3; pkill -KILL -f -- "$TMP/" && echo "KILLED_LEFTOVERS=yes"; fi',
    'rm -rf "$TMP" && echo "REMOVED=$TMP"',
    '[ ! -e "$TMP" ] && echo "TMP_GONE=yes"',
    'echo "PROCESSES_LEFT=$(pgrep -f -- "$TMP/" | wc -l)"',
  ].join("\n")
}

// ---------------------------------------------------------------------------
// The probe
// ---------------------------------------------------------------------------

/**
 * Parses the command line of `appimage-cdp-probe.mjs`. Never throws.
 */
export function parseProbeArgs(argv) {
  const args = { port: null, action: null, packageRoot: null, screenshot: null, text: "AppImage check text", timeoutMs: 60_000 }
  for (let index = 0; index < argv.length; index += 1) {
    const flag = argv[index]
    const value = argv[index + 1]
    index += 1
    switch (flag) {
      case "--port":
        args.port = Number.parseInt(value ?? "", 10)
        break
      case "--action":
        args.action = value ?? null
        break
      case "--package-root":
        args.packageRoot = value ?? null
        break
      case "--screenshot":
        args.screenshot = value ?? null
        break
      case "--text":
        args.text = value ?? ""
        break
      case "--timeout-ms":
        args.timeoutMs = Number.parseInt(value ?? "", 10)
        break
      default:
        return { ok: false, error: `Unknown option "${flag}".` }
    }
  }
  if (!Number.isInteger(args.port) || args.port <= 0 || args.port === FORBIDDEN_HUB_PORT) return { ok: false, error: "--port needs a free port number other than 17017." }
  if (args.action !== "check" && args.action !== "quit") return { ok: false, error: '--action must be "check" or "quit".' }
  if (args.action === "check" && (!args.packageRoot || !args.screenshot)) return { ok: false, error: "--action check needs --package-root and --screenshot." }
  if (!Number.isInteger(args.timeoutMs) || args.timeoutMs <= 0) return { ok: false, error: "--timeout-ms needs a positive whole number." }
  return { ok: true, args }
}

// The app window among the targets of `/json/list`. WHY the URL rule: a
// DevTools window or a service worker is a target too.
export function findPageTarget(targets) {
  if (!Array.isArray(targets)) return null
  return targets.find((target) => target?.type === "page" && typeof target.webSocketDebuggerUrl === "string" && !String(target.url).startsWith("devtools://")) ?? null
}

// The `Input.dispatchKeyEvent` parameters that type `text`, one character
// at a time, the way a keyboard does.
export function buildTypingEvents(text) {
  const events = []
  for (const character of String(text)) {
    events.push({ type: "keyDown", key: character, text: character, unmodifiedText: character })
    events.push({ type: "keyUp", key: character })
  }
  return events
}

// A one-line text of one console message or exception event of the
// DevTools protocol, or null for an event that is not an error.
export function describeConsoleError(method, params) {
  if (method === "Runtime.consoleAPICalled" && (params?.type === "error" || params?.type === "assert")) {
    return `console.${params.type}: ${(params.args ?? []).map((arg) => arg?.value ?? arg?.description ?? arg?.type).join(" ")}`
  }
  if (method === "Runtime.exceptionThrown") {
    const details = params?.exceptionDetails
    return `exception: ${details?.exception?.description ?? details?.text ?? "unknown"}`
  }
  if (method === "Log.entryAdded" && params?.entry?.level === "error") {
    return `log ${params.entry.source}: ${params.entry.text}${params.entry.url ? ` (${params.entry.url})` : ""}`
  }
  return null
}

// `true` when the page URL is the editor `index.html` of the package,
// under `packageRoot`, and not a dev server.
export function isPackagedPageUrl(href, packageRoot) {
  let url
  try {
    url = new URL(href)
  } catch {
    return false
  }
  if (url.protocol !== "file:") return false
  const file = decodeURIComponent(url.pathname)
  const root = String(packageRoot ?? "").replace(/\/+$/, "")
  return root.length > 0 && file.startsWith(`${root}/`) && file.endsWith("/resources/editor/index.html")
}

// Finds and parses the probe result line. Returns null when there is none,
// or when the line holds no valid JSON object.
export function parseProbeLine(stdout) {
  const line = String(stdout)
    .split(/\r?\n/)
    .reverse()
    .find((candidate) => candidate.startsWith(PROBE_RESULT_PREFIX))
  if (!line) return null
  try {
    const parsed = JSON.parse(line.slice(PROBE_RESULT_PREFIX.length))
    return parsed !== null && typeof parsed === "object" ? parsed : null
  } catch {
    return null
  }
}

function row(check, passed, evidence) {
  return { check, status: passed ? "PASS" : "FAIL", evidence }
}

/**
 * The check rows of one probe `check` result. `result` is null when the
 * probe printed no result line.
 */
export function evaluateProbe(result, { packageRoot }) {
  const checks = [
    "Main window opens, and its title ends with x-editor",
    "Editor mounts (.milkdown), and typed text appears in it",
    "Preload clipboard bridge exists, and a clipboard round trip works",
    "Loaded page is a file inside the package, not http://localhost",
    "0 renderer console errors",
    "Screenshot of the packaged window",
  ]
  if (!result) return checks.map((check) => row(check, false, "the probe printed no result line"))
  if (result.ok === false && !result.title && !result.href) {
    return checks.map((check) => row(check, false, `the probe failed at "${result.stage ?? "unknown"}": ${result.error ?? "no error text"}`))
  }
  const title = String(result.title ?? "")
  const typed = result.typed ?? {}
  const bridge = result.bridge ?? {}
  const errors = Array.isArray(result.consoleErrors) ? result.consoleErrors : []
  return [
    row(checks[0], title.endsWith("x-editor"), `window title ${JSON.stringify(title)}`),
    row(checks[1], result.milkdown === true && typed.found === true, `.milkdown present=${result.milkdown}, typed ${JSON.stringify(typed.text ?? "")}, found in the editor=${typed.found}`),
    row(
      checks[2],
      bridge.present === true && bridge.writeOk === true && bridge.roundTrip === true,
      `window.xEditorHostClipboard present=${bridge.present}, writeText returned ${bridge.writeOk}, readText gave the same text back=${bridge.roundTrip}, earlier clipboard text restored=${bridge.restored}`,
    ),
    row(checks[3], isPackagedPageUrl(result.href, packageRoot), `${result.href ?? "(no URL)"}, package root ${packageRoot}`),
    row(checks[4], errors.length === 0 && result.ok !== false, errors.length === 0 ? `no console error during a full page load${result.ok === false ? `, but the probe failed: ${result.error}` : ""}` : JSON.stringify(errors)),
    row(checks[5], typeof result.screenshotBytes === "number" && result.screenshotBytes > 0, `${result.screenshotBytes ?? 0} bytes of PNG from Page.captureScreenshot`),
  ]
}

/**
 * The quit row from the `KEY=value` lines of the launch script.
 */
export function evaluateQuit(values) {
  const waited = Number.parseInt(values["EXIT_WAIT_MS"] ?? "", 10)
  const leftovers = String(values["LEFTOVER_PIDS"] ?? "").trim()
  const inTime = values["EXITED_IN_TIME"] === "yes" && Number.isFinite(waited) && waited <= QUIT_LIMIT_MS
  const passed = inTime && leftovers === "" && values["PROBE_QUIT_EXIT"] === "0"
  return row(
    "App quits cleanly within 10 s after its window closes, and leaves no process",
    passed,
    `window.close() sent (probe exit ${values["PROBE_QUIT_EXIT"] ?? "?"}), exited=${values["EXITED_IN_TIME"] ?? "?"} after ${Number.isFinite(waited) ? waited : "?"} ms, exit code ${values["EXIT_CODE"] ?? "none"}, processes left: ${leftovers || "none"}${values["FORCED_STOP"] === "yes" ? ", stopped by force" : ""}`,
  )
}

/**
 * The hub row: no TCP socket on port 17017 while the app ran.
 */
export function evaluateHubPort(values, connectionLabel) {
  const count = Number.parseInt(values[`PORT_${FORBIDDEN_HUB_PORT}_SOCKETS`] ?? "", 10)
  return row(
    `No hub and no connection on port ${FORBIDDEN_HUB_PORT} while the app runs`,
    count === 0,
    `${Number.isFinite(count) ? count : "?"} TCP sockets on port ${FORBIDDEN_HUB_PORT}, sockets that the app listens on: ${values["LISTEN_BY_APP"] || "none"}, connection label ${JSON.stringify(connectionLabel ?? "")}`,
  )
}
