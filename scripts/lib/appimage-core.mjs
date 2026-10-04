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
    // Unit 23A: the size of app.asar, and the number of googleapis files in
    // it, for `evaluateAsar`.
    'echo "ASAR_BYTES=$(stat -c %s release/linux-unpacked/resources/app.asar 2>/dev/null)"',
    '[ -n "$ASAR" ] && node -e \'const a=require(process.argv[1]);console.log("ASAR_GOOGLEAPIS_FILES="+a.listPackage(process.argv[2]).filter((f)=>/^[\\/\\\\]node_modules[\\/\\\\]googleapis[\\/\\\\]/.test(f)).length)\' "$(realpath "$ASAR")" release/linux-unpacked/resources/app.asar',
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
    // Unit 23A: the desktop entry and the icon at the top of the image, for
    // `evaluateDesktopEntry` and `evaluateIcon`. `.DirIcon` is the icon
    // that a file manager shows for the AppImage file.
    'mkdir -p "$TMP/meta" && cd "$TMP/meta" || exit 13',
    '"$APPIMAGE" --appimage-extract "*.desktop" >/dev/null 2>&1',
    '"$APPIMAGE" --appimage-extract ".DirIcon" >/dev/null 2>&1',
    // `.DirIcon` is a link into `usr/share/icons`. The pattern of
    // `--appimage-extract` does not match across a `/`, so this takes out
    // the target of the link by its exact path.
    'ICON_LINK="$(readlink "$TMP/meta/squashfs-root/.DirIcon" 2>/dev/null)"',
    'if [ -n "$ICON_LINK" ]; then "$APPIMAGE" --appimage-extract "$ICON_LINK" >/dev/null 2>&1; fi',
    'DESKTOP="$(find "$TMP/meta/squashfs-root" -maxdepth 1 -name "*.desktop" -print -quit)"',
    'if [ -n "$DESKTOP" ]; then echo "DESKTOP_FILE=$(basename "$DESKTOP")"; sed "s/^/DESKTOP_LINE=/" "$DESKTOP"; fi',
    'ICON="$(readlink -f "$TMP/meta/squashfs-root/.DirIcon" 2>/dev/null)"',
    `if [ -f "$ICON" ]; then echo "ICON_FILE=\${ICON#$TMP/meta/squashfs-root/}"; echo "ICON_SHA256=$(sha256sum "$ICON" | cut -d " " -f 1)"; echo "ICON_SIZE=$(node -e 'const b=require("fs").readFileSync(process.argv[1]);console.log(b.toString("ascii",12,16)==="IHDR"?b.readUInt32BE(16)+"x"+b.readUInt32BE(20):"not-png")' "$ICON")"; fi`,
    'cd "$TMP" && rm -rf "$TMP/meta"',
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
// 3. List the TCP sockets of the app on port 17017 while the app runs.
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
    String.raw`PIDS_RE="$(pgrep -f -- "$TMP/" | paste -sd '|')"`,
    // Unit 26B: only the sockets of the processes of this run count, the
    // same rule as the launch check of `install-core.mjs`. WHY: a real
    // x-editor on the same machine can hold a connection to a real hub on
    // port 17017, and that connection is not a fault of the test app. The
    // total of the machine goes into the evidence.
    `echo "PORT_${FORBIDDEN_HUB_PORT}_SOCKETS=$([ -n "$PIDS_RE" ] && ss -Htanp 2>/dev/null | grep -E "pid=($PIDS_RE)," | awk '$4 ~ /:${FORBIDDEN_HUB_PORT}$/ || $5 ~ /:${FORBIDDEN_HUB_PORT}$/' | wc -l)"`,
    `echo "PORT_${FORBIDDEN_HUB_PORT}_ALL_SOCKETS=$(ss -Htan 2>/dev/null | awk '$4 ~ /:${FORBIDDEN_HUB_PORT}$/ || $5 ~ /:${FORBIDDEN_HUB_PORT}$/' | wc -l)"`,
    String.raw`echo "LISTEN_BY_APP=$([ -n "$PIDS_RE" ] && ss -Htlnup 2>/dev/null | grep -E "pid=($PIDS_RE)," | awk '{print $1 ":" $5}' | paste -sd ';')"`,
    // Unit 23A: where the app runs from, for `evaluateLaunchModeProof`. The
    // app executable sits at the top of the image, so its folder is the
    // FUSE mount, or the extracted folder. WHY not APPDIR from
    // `/proc/<pid>/environ`: Chromium writes its process title over that
    // memory, so the file no longer holds the environment. The cleanup
    // reads `appdir.txt`.
    'APP_EXE="$(readlink "/proc/$APP_PID/exe")"',
    // With extract-and-run, the runtime stays, so the app is its child.
    `if [ "$APP_EXE" = "$(readlink -f ${shellQuote(appImage)})" ]; then CHILD="$(pgrep -P "$APP_PID" | head -n 1)"; [ -n "$CHILD" ] && APP_EXE="$(readlink "/proc/$CHILD/exe")"; fi`,
    'echo "APP_EXE=$APP_EXE"',
    'APPDIR_OF_APP="$([ -n "$APP_EXE" ] && dirname "$APP_EXE")"',
    'echo "$APPDIR_OF_APP" > "$TMP/appdir.txt"',
    'echo "APPDIR_OF_APP=$APPDIR_OF_APP"',
    // The environment that this script gave the app.
    'echo "EXTRACT_ENV=$([ -n "${APPIMAGE_EXTRACT_AND_RUN:-}" ] && echo 1 || echo 0)"',
    String.raw`echo "APPDIR_FSTYPE=$(awk -v d="$APPDIR_OF_APP" '$2 == d { print $3 }' /proc/mounts | head -n 1)"`,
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
    // The FUSE process of the runtime unmounts the image after the app
    // exits, so this waits up to 5 s for the mount to go.
    "sleep 1",
    'for STEP in $(seq 1 50); do',
    String.raw`  [ -n "$APPDIR_OF_APP" ] && awk -v d="$APPDIR_OF_APP" '$2 == d { found = 1 } END { exit !found }' /proc/mounts || break`,
    "  sleep 0.1",
    "done",
    String.raw`echo "MOUNT_LEFT=$(awk -v d="$APPDIR_OF_APP" '$2 == d' /proc/mounts | wc -l)"`,
    'if [ -n "$APPDIR_OF_APP" ] && [ -e "$APPDIR_OF_APP" ]; then echo "APPDIR_LEFT=yes"; else echo "APPDIR_LEFT=no"; fi',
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
    // Unit 23A: a FUSE mount of this run that is still there, for example
    // after a stop by force. It can sit in the run folder, or where
    // `appdir.txt` names it. `rm -rf` cannot remove a mounted folder.
    'APPDIR_OF_APP="$(cat "$TMP/appdir.txt" 2>/dev/null)"',
    String.raw`for MOUNT in $(awk -v t="$TMP/" -v d="$APPDIR_OF_APP" 'index($2, t) == 1 || (d != "" && $2 == d) { print $2 }' /proc/mounts); do`,
    '  fusermount -u "$MOUNT" 2>/dev/null || fusermount -uz "$MOUNT" 2>/dev/null',
    '  echo "UNMOUNTED=$MOUNT"',
    "done",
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
  // Unit 25A: "launch" is the launch check of `install-fleet.mjs`. It loads
  // the page again with the listeners on and reads it, with no typing, no
  // clipboard, and no screenshot, so it never touches the clipboard of the
  // user on that machine.
  if (args.action !== "check" && args.action !== "quit" && args.action !== "launch") return { ok: false, error: '--action must be "check", "launch", or "quit".' }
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

// ---------------------------------------------------------------------------
// Unit 24A, Q1: where each console error comes from
// ---------------------------------------------------------------------------

/**
 * The execution context id that one error event names, or null. Only the
 * `Runtime` events name one. A `Log.entryAdded` entry names no context.
 */
export function errorContextId(method, params) {
  if (method === "Runtime.consoleAPICalled") return typeof params?.executionContextId === "number" ? params.executionContextId : null
  if (method === "Runtime.exceptionThrown") {
    const id = params?.exceptionDetails?.executionContextId
    return typeof id === "number" ? id : null
  }
  return null
}

/**
 * The script URL that one error event names, or null: the top stack frame,
 * the URL of the exception, or the URL of the log entry.
 */
export function errorScriptUrl(method, params) {
  const top = (trace) => trace?.callFrames?.find((frame) => typeof frame?.url === "string" && frame.url.length > 0)?.url ?? null
  if (method === "Runtime.consoleAPICalled") return top(params?.stackTrace)
  if (method === "Runtime.exceptionThrown") return top(params?.exceptionDetails?.stackTrace) ?? (params?.exceptionDetails?.url || null)
  if (method === "Log.entryAdded") return params?.entry?.url || null
  return null
}

/**
 * The frame type and the page address of one error. The probe collects:
 * - `target`: the attached target of the event, when the event came from a
 *   child session (a worker, or an out-of-process iframe), else null.
 * - `context`: the `Runtime.executionContextCreated` context of the event.
 * - `contextId`: the context id of the event, from `errorContextId`.
 * - `frames`: frame id -> `{ url, parentId }`, from the frame tree and
 *   `Page.frameNavigated`.
 * - `mainFrameId`: the id of the top frame of the page.
 * The frame type is "main frame", "iframe", a frame that never navigated,
 * or the target type (for example "worker"). A context that is not the default one adds the world name,
 * for example "main frame, isolated world Electron Isolated Context".
 */
export function describeErrorSource({ target, context, contextId = null, frames, mainFrameId }) {
  if (target) return { frameType: String(target.type || "unknown target"), pageUrl: target.url || "(no URL)" }
  const aux = context?.auxData ?? null
  const frameId = aux?.frameId ?? null
  const frame = frameId && frames ? (frames[frameId] ?? null) : null
  let frameType
  if (!context && contextId !== null) frameType = `unknown (execution context ${contextId} was never reported by Runtime.executionContextCreated)`
  else if (!context) frameType = "unknown (no execution context in the event)"
  else if (!frameId) frameType = `no frame (context type ${aux?.type ?? "unknown"})`
  else if (frameId === mainFrameId) frameType = "main frame"
  else if (frame) frameType = frame.parentId ? "iframe" : "main frame of a new navigation"
  // A frame that is not in the frame tree never navigated, for example a
  // frame that a reload made and then dropped.
  else frameType = `frame ${frameId}, not in the frame tree (it never navigated)`
  if (context && aux && aux.isDefault === false) frameType += `, ${aux.type ?? "non-default"} world${context.name ? ` ${JSON.stringify(context.name)}` : ""}`
  const pageUrl = frame?.url || context?.origin || (mainFrameId && frames?.[mainFrameId]?.url) || "(no URL)"
  return { frameType, pageUrl }
}

/**
 * The text of one error with its source, for the result line.
 */
export function formatErrorWithSource(text, source, scriptUrl) {
  return `${text} [frame: ${source.frameType}; page: ${source.pageUrl}${scriptUrl ? `; script: ${scriptUrl}` : ""}]`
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
  const all = values[`PORT_${FORBIDDEN_HUB_PORT}_ALL_SOCKETS`]
  return row(
    `No hub and no connection on port ${FORBIDDEN_HUB_PORT} while the app runs`,
    count === 0,
    `${Number.isFinite(count) ? count : "?"} TCP sockets of the app on port ${FORBIDDEN_HUB_PORT}${all === undefined ? "" : ` (${all} on the machine, other programs included)`}, sockets that the app listens on: ${values["LISTEN_BY_APP"] || "none"}, connection label ${JSON.stringify(connectionLabel ?? "")}`,
  )
}

// ---------------------------------------------------------------------------
// Unit 23A: launch mode proof, desktop entry, icon, and build warnings
// ---------------------------------------------------------------------------

/**
 * The proof row of the launch mode, from the `KEY=value` lines of the
 * launch script. `mode` is the decision of `decideLaunchMode`.
 * - "fuse": APPDIR is a FUSE mount (`/proc/mounts` type `fuse.*`) named
 *   `.mount_*`, and the app has no APPIMAGE_EXTRACT_AND_RUN.
 * - "extract-and-run": APPDIR is an `appimage_extracted_*` folder, it is
 *   not a mount, and the app has APPIMAGE_EXTRACT_AND_RUN.
 */
export function evaluateLaunchModeProof(values, mode) {
  const appdir = String(values["APPDIR_OF_APP"] ?? "")
  const fstype = String(values["APPDIR_FSTYPE"] ?? "")
  const extractEnv = values["EXTRACT_ENV"] ?? "?"
  const passed =
    mode === "fuse"
      ? /\/\.mount_[^/]+$/.test(appdir) && fstype.startsWith("fuse") && extractEnv === "0"
      : /\/appimage_extracted_[^/]+$/.test(appdir) && fstype === "" && extractEnv === "1"
  return row(
    "The app runs in the decided launch mode: from a FUSE mount, or from the extracted folder",
    passed,
    `mode ${mode}, APPDIR ${appdir || "(not found)"}, mount type ${fstype || "none"}, APPIMAGE_EXTRACT_AND_RUN in the app environment=${extractEnv === "1" ? "yes" : extractEnv === "0" ? "no" : "?"}, app executable ${values["APP_EXE"] || "?"}`,
  )
}

/**
 * After the quit: no mount at APPDIR, and no APPDIR folder, in both modes.
 */
export function evaluateMountGone(values, mode) {
  const appdir = String(values["APPDIR_OF_APP"] ?? "")
  const passed = appdir !== "" && values["MOUNT_LEFT"] === "0" && values["APPDIR_LEFT"] === "no" && values["EXTRACT_LEFT"] === "no"
  return row(
    "The FUSE mount, or the extracted image, is gone after the app quits",
    passed,
    `mode ${mode}, APPDIR ${appdir || "(not found)"}, mounts left there=${values["MOUNT_LEFT"] ?? "?"}, folder left=${values["APPDIR_LEFT"] ?? "?"}, extracted image left=${values["EXTRACT_LEFT"] ?? "?"}`,
  )
}

// The `DESKTOP_LINE=` lines of the launch probe, as `key -> value` of the
// `[Desktop Entry]` group.
export function parseDesktopEntry(stdout) {
  const entry = {}
  let group = null
  for (const raw of String(stdout).split(/\r?\n/)) {
    if (!raw.startsWith("DESKTOP_LINE=")) continue
    const line = raw.slice("DESKTOP_LINE=".length).trim()
    const header = /^\[(.+)\]$/.exec(line)
    if (header) {
      group = header[1]
      continue
    }
    const equals = line.indexOf("=")
    if (group === "Desktop Entry" && equals > 0) entry[line.slice(0, equals)] = line.slice(equals + 1)
  }
  return entry
}

// The desktop entry that `packages/desktop/package.json` asks for.
export const EXPECTED_DESKTOP_FILE = "x-editor.desktop"

/**
 * The row of the `.desktop` file at the top of the AppImage.
 */
export function evaluateDesktopEntry(fileName, entry) {
  const problems = []
  if (fileName !== EXPECTED_DESKTOP_FILE) problems.push(`file name ${JSON.stringify(fileName ?? null)}, want ${EXPECTED_DESKTOP_FILE}`)
  const want = { Type: "Application", Name: "x-editor", Icon: "x-editor", StartupWMClass: "x-editor" }
  for (const [key, value] of Object.entries(want)) if (entry[key] !== value) problems.push(`${key}=${JSON.stringify(entry[key] ?? null)}, want ${value}`)
  if (!entry["Comment"]) problems.push("no Comment")
  if (!String(entry["Categories"] ?? "").split(";").includes("Office")) problems.push(`Categories=${JSON.stringify(entry["Categories"] ?? null)}, want Office`)
  if (!entry["Exec"]) problems.push("no Exec")
  const shown = ["Name", "Comment", "Categories", "Icon", "StartupWMClass", "Exec"].map((key) => `${key}=${entry[key] ?? "(none)"}`).join("; ")
  return row(
    "Desktop entry inside the AppImage: x-editor.desktop with Name, Comment, Categories, Icon, and StartupWMClass",
    problems.length === 0,
    problems.length === 0 ? `${fileName}: ${shown}` : `${problems.join(", ")}. Found: ${shown}`,
  )
}

/**
 * The row of the icon at the top of the AppImage (`.DirIcon`). It must be
 * the committed `packages/desktop/build-resources/icon.png`, byte for byte,
 * so the default Electron icon cannot pass.
 */
export function evaluateIcon(values, expectedSha256) {
  const sha = values["ICON_SHA256"] ?? null
  const size = values["ICON_SIZE"] ?? null
  const passed = sha !== null && sha === expectedSha256 && size === "512x512"
  return row(
    "Icon inside the AppImage: the x-editor icon, 512 x 512 pixels, not the default Electron icon",
    passed,
    `.DirIcon -> ${values["ICON_FILE"] ?? "(none)"}, size ${size ?? "?"}, sha256 ${sha ?? "?"}, committed icon.png sha256 ${expectedSha256}${sha !== null && sha !== expectedSha256 ? " (different)" : ""}`,
  )
}

/**
 * The app.asar row: its size, and no file of the full `googleapis` package
 * in it. WHY (Unit 23A): that package holds every Google API, about 50 MB
 * of app.asar. The hub needs only `@googleapis/drive`.
 */
export function evaluateAsar(values) {
  const bytes = Number.parseInt(values["ASAR_BYTES"] ?? "", 10)
  const googleapisFiles = Number.parseInt(values["ASAR_GOOGLEAPIS_FILES"] ?? "", 10)
  return row(
    "app.asar size, and no file of the full googleapis package in it",
    Number.isFinite(bytes) && googleapisFiles === 0,
    `app.asar ${Number.isFinite(bytes) ? `${formatMegabytes(bytes)} (${bytes} bytes)` : "?"}, googleapis files in it=${Number.isFinite(googleapisFiles) ? googleapisFiles : "?"}`,
  )
}

// electron-builder warnings that Unit 23A and Unit 24A fixed. A line that
// names one of them means that the icon, the desktop name, or the author
// is missing again.
// Unit 24A, Q1: the "author is missed" warning, fixed by the `author` field of
// `packages/desktop/package.json`.
const PACKAGING_WARNINGS = [/desktopName is not set/, /default Electron icon is used/, /author is missed/]

/**
 * The electron-builder log lines of the build that name a missing icon or a
 * missing `desktopName`.
 */
export function findPackagingWarnings(output) {
  return String(output)
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => PACKAGING_WARNINGS.some((pattern) => pattern.test(line)))
}
