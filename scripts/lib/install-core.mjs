// Pure helpers for `scripts/install-fleet.mjs`, the one command that builds
// the packaged app from the current commit on each machine and installs it
// there (Unit 24A, D5). Nothing in this file starts a process, opens a
// socket, or touches the file system, so `packages/hub/tests/install-core.test.ts`
// checks every function under plain Node. `install-core.d.mts` holds the
// matching types.
//
// This file imports only `fleet-core.mjs`, by a relative path, for the same
// reason as that file: plain `node` loads it from `scripts/`.
import { parseEnv } from "node:util"
import { BACKGROUND_ENV_NAME } from "./desktop-launch.mjs"
import { DEFAULT_FLEET_HOSTS, LOCAL_HOST, quoteForShell, remotePathExpr } from "./fleet-core.mjs"

export const DEFAULT_INSTALL_HOSTS = [LOCAL_HOST, ...DEFAULT_FLEET_HOSTS]

// The names that `packages/desktop/package.json` gives the app. The install
// never changes them, so the documents of an earlier install stay where the
// new app reads them. Unit 26B: the Electron user data folder follows the
// `name` of `packages/desktop/package.json` (`@x-editor/desktop`), because
// that file has no top-level `productName`.
export const APP_ID = "com.x-editor.desktop"
export const PRODUCT_NAME = "x-editor"
export const MAC_APP_NAME = "x-editor.app"
export const LINUX_APP_NAME = "x-editor.AppImage"
export const DESKTOP_FILE_NAME = "x-editor.desktop"
export const ICON_FILE_NAME = "x-editor.png"

// The one backup copy of the app that an install replaces, and the folder
// that the new copy goes into before the swap. Both sit next to the app.
export const BACKUP_SUFFIX = ".previous"
export const STAGING_SUFFIX = ".installing"

// How long a graceful quit can take before the install gives up on a host.
export const QUIT_LIMIT_SECONDS = 20

export const INSTALL_USAGE_TEXT = [
  "Usage: pnpm install-fleet [options]",
  "",
  "Builds the packaged x-editor app from the current commit on each machine, and",
  "installs it there: x-editor.app in /Applications on macOS, and",
  "~/Applications/x-editor.AppImage with a desktop entry on Ubuntu.",
  "",
  "Options:",
  "  --host <name>    Install on one machine only: local (this Mac), or an SSH host",
  "                   name, for example my-mini. Default: local, my-mini, my-linux.",
  "  --dest <folder>  Install into this folder instead. On Ubuntu, the desktop entry",
  "                   and the icon then go into <folder>/share. The folder must be an",
  "                   absolute path or start with ~/. A running x-editor outside the",
  "                   folder does not block this test install, and keeps running.",
  "  --restart        Quit a running x-editor gracefully, install, and start it again.",
  "                   Without this option, a machine where x-editor runs is skipped.",
  "  --out <dir>      The log folder. Default: .fleet-logs/<timestamp>-install.",
  "  --help           Print this text and exit.",
].join("\n")

// The same rule as `fleet-core.mjs`: the name also names a log folder.
const HOST_NAME_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._@-]*$/

function splitFlag(token) {
  const equals = token.indexOf("=")
  if (!token.startsWith("--") || equals === -1) return { flag: token, inlineValue: undefined }
  return { flag: token.slice(0, equals), inlineValue: token.slice(equals + 1) }
}

/**
 * Parses the command line of `install-fleet.mjs`. Returns `{ ok: true, args }`
 * or `{ ok: false, error }`. Never throws.
 */
export function parseInstallArgs(argv) {
  const args = { hosts: [...DEFAULT_INSTALL_HOSTS], dest: null, restart: false, out: null, help: false }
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
        if (!value) return { ok: false, error: "--host needs a machine name, for example --host local or --host my-mini." }
        if (!HOST_NAME_PATTERN.test(value)) return { ok: false, error: `"${value}" is not a valid SSH host name.` }
        args.hosts = [value]
        break
      }
      case "--dest": {
        const value = takeValue()?.trim()
        if (!value) return { ok: false, error: "--dest needs a folder, for example --dest /tmp/x-editor-install-test." }
        const problem = destProblem(value)
        if (problem) return { ok: false, error: problem }
        args.dest = value.replace(/\/+$/, "") || "/"
        break
      }
      case "--out": {
        const value = takeValue()?.trim()
        if (!value) return { ok: false, error: "--out needs a folder path." }
        args.out = value
        break
      }
      case "--restart":
        args.restart = true
        break
      case "--help":
      case "-h":
        args.help = true
        break
      default:
        // WHY an unknown option is an error: a typo must not start a real
        // install into /Applications by accident.
        return { ok: false, error: `Unknown option "${argv[index]}".` }
    }
  }
  return { ok: true, args }
}

// The reason that a `--dest` value cannot be used, or null. WHY these
// rules: a relative folder means a different place on each machine, and
// the root folder or the home folder itself would get the backup and the
// staging copy next to every other file there.
export function destProblem(value) {
  if (!(value.startsWith("/") || value === "~" || value.startsWith("~/"))) return `--dest must be an absolute path or start with ~/. Found "${value}".`
  if (/[\n\r]/.test(value)) return "--dest must not hold a line break."
  const trimmed = value.replace(/\/+$/, "")
  if (trimmed === "" || trimmed === "~") return "--dest must name a folder below / or below ~, not the folder itself."
  return null
}

/**
 * Where the app and, on Ubuntu, the desktop entry go on one machine.
 * `unameS` is `uname -s` of that machine. Paths are shell expressions from
 * `remotePathExpr`, so a `~` expands on that machine.
 */
export function installPlan({ unameS, dest }) {
  if (unameS === "Darwin") {
    const folder = dest ?? "/Applications"
    return {
      platform: "mac",
      folder,
      folderExpr: remotePathExpr(folder),
      appName: MAC_APP_NAME,
      targetExpr: remotePathExpr(folder, `/${MAC_APP_NAME}`),
      desktopEntry: null,
    }
  }
  if (unameS === "Linux") {
    const folder = dest ?? "~/Applications"
    const share = dest ? `${dest}/share` : "~/.local/share"
    return {
      platform: "linux",
      folder,
      folderExpr: remotePathExpr(folder),
      appName: LINUX_APP_NAME,
      targetExpr: remotePathExpr(folder, `/${LINUX_APP_NAME}`),
      desktopEntry: {
        folderExpr: remotePathExpr(`${share}/applications`),
        fileExpr: remotePathExpr(`${share}/applications`, `/${DESKTOP_FILE_NAME}`),
        iconFolderExpr: remotePathExpr(`${share}/icons/hicolor/512x512/apps`),
        iconExpr: remotePathExpr(`${share}/icons/hicolor/512x512/apps`, `/${ICON_FILE_NAME}`),
        // Unit 29A: only an install into the folders of the user can change
        // the default app of the user, so only that install puts it back.
        // With --dest, the default is read and never written.
        restoreDefault: !dest,
      },
    }
  }
  return null
}

// The desktop entry fields that `packages/desktop/package.json` gives the
// AppImage, plus `Exec` and `Icon` for the installed paths.
export function buildDesktopEntryScript({ appImageExpr, iconExpr, fileExpr }) {
  // WHY a script and not a finished text: `appImageExpr` and `iconExpr`
  // hold `"$HOME"`, which only the shell of that machine can expand.
  return [
    `APPIMAGE_PATH=${appImageExpr}`,
    `ICON_PATH=${iconExpr}`,
    `ENTRY_FILE=${fileExpr}`,
    "{",
    "  echo '[Desktop Entry]'",
    "  echo 'Type=Application'",
    "  echo 'Name=x-editor'",
    "  echo 'GenericName=Markdown Editor'",
    "  echo 'Comment=Markdown editor that syncs your documents between your own machines'",
    // The Exec value quotes the path, as the desktop entry specification
    // asks for a path with a space in it. Unit 28D, D3: `%F` stands for the
    // local files to open, so "Open With" in the file manager gives the app
    // the paths of the Markdown files.
    `  printf 'Exec="%s" %%F\\n' "$APPIMAGE_PATH"`,
    `  printf 'Icon=%s\\n' "$ICON_PATH"`,
    "  echo 'Terminal=false'",
    "  echo 'Categories=Office;'",
    "  echo 'Keywords=markdown;editor;notes;'",
    // Unit 28D, D3: the file manager offers x-editor for a Markdown file.
    // Unit 29A: the entry and the MIME cache can make x-editor the default
    // app, so `buildInstallScript` puts the old default back.
    "  echo 'MimeType=text/markdown;'",
    "  echo 'StartupWMClass=x-editor'",
    '} > "$ENTRY_FILE.installing" || exit 64',
  ].join("\n")
}

// Unit 29A: the MIME type of the default app guard.
export const MARKDOWN_MIME_TYPE = "text/markdown"
export const MIME_DEFAULT_CHECK = "Default app for .md files kept"

// Unit 29A: reads the default app for Markdown files before the install
// writes the desktop entry. Empty output means that no app is the default.
// The user chose "Restore GNOME Text Editor": x-editor stays in the Open
// With list and never becomes the default app.
export function buildMimeDefaultBeforeScript() {
  return [
    "if command -v xdg-mime >/dev/null 2>&1; then",
    `  MIME_BEFORE="$(xdg-mime query default ${MARKDOWN_MIME_TYPE} 2>/dev/null | head -n 1)"`,
    '  echo "MIME_DEFAULT_BEFORE=$MIME_BEFORE"',
    "else",
    '  MIME_BEFORE=""',
    '  echo "MIME_DEFAULT_TOOL=missing"',
    "fi",
  ].join("\n")
}

// Unit 29A: reads the default again after `update-desktop-database`. When
// another app was the default and x-editor is the default now, it puts the
// old default back with `xdg-mime default`. An empty default before stays
// empty: the install writes no default that the user never chose. With
// `restore` false (--dest), it only reads.
export function buildMimeDefaultAfterScript({ restore }) {
  const lines = [
    "if command -v xdg-mime >/dev/null 2>&1; then",
    `  MIME_AFTER="$(xdg-mime query default ${MARKDOWN_MIME_TYPE} 2>/dev/null | head -n 1)"`,
    '  echo "MIME_DEFAULT_AFTER=$MIME_AFTER"',
  ]
  if (restore) {
    lines.push(
      `  if [ -n "$MIME_BEFORE" ] && [ "$MIME_BEFORE" != "${DESKTOP_FILE_NAME}" ] && [ "$MIME_AFTER" = "${DESKTOP_FILE_NAME}" ]; then`,
      `    if xdg-mime default "$MIME_BEFORE" ${MARKDOWN_MIME_TYPE} >/dev/null 2>&1; then echo "MIME_DEFAULT_RESTORED=$MIME_BEFORE"; else echo "MIME_DEFAULT_RESTORED=failed"; fi`,
      `    echo "MIME_DEFAULT_FINAL=$(xdg-mime query default ${MARKDOWN_MIME_TYPE} 2>/dev/null | head -n 1)"`,
      "  fi",
    )
  } else {
    lines.push('  echo "MIME_DEFAULT_READ_ONLY=yes"')
  }
  lines.push("fi")
  return lines.join("\n")
}

/**
 * Unit 29A: the row of the default app for Markdown files on Ubuntu. A PASS
 * when x-editor is not the default after the install, or when it was the
 * default before. A WARN when no app was the default before and x-editor is
 * the default now (the install writes no default). A SKIP with no
 * `xdg-mime`.
 */
export function evaluateMimeDefault(values) {
  const check = MIME_DEFAULT_CHECK
  if (values["MIME_DEFAULT_TOOL"] === "missing") {
    return { check, status: "SKIP", evidence: "xdg-mime is not installed on this machine, so the install did not read the default app for .md files. The package xdg-utils has it." }
  }
  if (values["MIME_DEFAULT_BEFORE"] === undefined || values["MIME_DEFAULT_AFTER"] === undefined) {
    return { check, status: "FAIL", evidence: `no ${values["MIME_DEFAULT_BEFORE"] === undefined ? "MIME_DEFAULT_BEFORE" : "MIME_DEFAULT_AFTER"} line from the install script` }
  }
  const before = values["MIME_DEFAULT_BEFORE"]
  const after = values["MIME_DEFAULT_AFTER"]
  const restored = values["MIME_DEFAULT_RESTORED"]
  const final = values["MIME_DEFAULT_FINAL"] ?? after
  const name = (value) => (value === "" ? "(none)" : value)
  const readOnly = values["MIME_DEFAULT_READ_ONLY"] === "yes" ? " With --dest, the install only reads the default and never writes it." : ""
  const restoreText = restored === undefined ? "" : restored === "failed" ? `, xdg-mime default ${name(before)} ${MARKDOWN_MIME_TYPE} failed` : `, put back with xdg-mime default ${restored} ${MARKDOWN_MIME_TYPE}, now ${name(final)}`
  const facts = `default for ${MARKDOWN_MIME_TYPE} before ${name(before)}, after the install ${name(after)}${restoreText}.${readOnly}`
  if (restored === "failed") return { check, status: "FAIL", evidence: facts }
  if (final !== DESKTOP_FILE_NAME || before === DESKTOP_FILE_NAME) return { check, status: "PASS", evidence: facts }
  if (before === "") {
    return { check, status: "WARN", evidence: `WARN: ${facts} No app was the default before, so the install wrote no default, and x-editor shows as the default app now. Pick another app with Open With, Always use for this file type, if you want one.` }
  }
  return { check, status: "FAIL", evidence: facts }
}

// ---------------------------------------------------------------------------
// Scripts that run on each machine with `bash -s`
// ---------------------------------------------------------------------------

// The preflight: platform, tools, and a new temporary folder for the build.
export const INSTALL_PREFLIGHT_SCRIPT = [
  'echo "UNAME_S=$(uname -s)"',
  'echo "UNAME_M=$(uname -m)"',
  'if [ "$(uname -s)" = "Darwin" ]; then echo "OS_VERSION=macOS $(sw_vers -productVersion)"; else . /etc/os-release 2>/dev/null; echo "OS_VERSION=${PRETTY_NAME:-unknown}"; fi',
  'echo "NODE_VERSION=$(node --version 2>/dev/null || echo MISSING)"',
  'echo "PNPM_VERSION=$(pnpm --version 2>/dev/null | tail -n 1 || echo MISSING)"',
  'echo "INSTALL_TMP=$(mktemp -d "${TMPDIR:-/tmp}/x-editor-install.XXXXXX")"',
].join("\n")

// Lists the packaged x-editor processes on one machine, one
// `RUNNING=<pid> <command line>` line each. Only the main process of the
// app counts: Chromium helper processes have `--type=` in their command
// line. WHY these patterns:
// - macOS: the main executable is `x-editor.app/Contents/MacOS/x-editor`.
//   A helper runs from `x-editor Helper.app`, which the pattern skips.
// - Linux: the app runs from the FUSE mount of the AppImage
//   (`/tmp/.mount_x-edi.../x-editor`) or from the extracted folder
//   (`appimage_extracted_.../x-editor`).
// `pnpm verify-desktop` runs the unpacked Electron binary, which is named
// `Electron` or `electron`, so it does not count.
// Unit 26B: on Linux, each `RUNNING_APPIMAGE_FILE=<path>` line names one
// running AppImage file: the AppImage runtime keeps running with that path
// as its command, while the app itself runs from the FUSE mount. WHY not the
// `APPIMAGE` variable of the app: Chromium makes its process not dumpable,
// so `/proc/<pid>/environ` reads empty.
export const RUNNING_PROBE_SCRIPT = [
  "echo RUNNING_PROBE=1",
  String.raw`ps -Ao pid=,args= 2>/dev/null | grep -E '(x-editor\.app/Contents/MacOS/x-editor|/\.mount_x-edi[^/]*/x-editor|/appimage_extracted_[^/]*/x-editor)( |$)' | grep -v -- '--type=' | grep -v grep | sed 's/^ *//' | sed 's/^/RUNNING=/'`,
  String.raw`ps -Ao args= 2>/dev/null | grep -E '^[^ ]*x-editor[^ /]*\.AppImage( |$)' | grep -v grep | awk '{print "RUNNING_APPIMAGE_FILE=" $1}'`,
  ":",
].join("\n")

/**
 * Reads the `RUNNING=` lines of `RUNNING_PROBE_SCRIPT`.
 */
export function parseRunningLines(stdout) {
  return String(stdout)
    .split(/\r?\n/)
    .map((line) => /^RUNNING=(\d+)\s+(.*)$/.exec(line.trim()))
    .filter((match) => match !== null)
    .map((match) => ({ pid: Number.parseInt(match[1], 10), command: match[2] }))
}

/**
 * Unit 26B: reads the `RUNNING_APPIMAGE_FILE=` lines.
 */
export function parseRunningAppImages(stdout) {
  return String(stdout)
    .split(/\r?\n/)
    .map((line) => /^RUNNING_APPIMAGE_FILE=(.+)$/.exec(line.trim()))
    .filter((match) => match !== null)
    .map((match) => match[1])
}

/**
 * Unit 26B: with --dest, only an app inside the test folder blocks the
 * install, or an app whose file the probe could not tell. A real app in
 * /Applications or ~/Applications keeps running, because the test install
 * never replaces it, and the launch check uses a profile of its own.
 * - macOS: the command names the `.app` bundle.
 * - Linux: the command names the FUSE mount only, so every running AppImage
 *   file must be outside the test folder.
 */
export function blockingRunning(running, dest, appImages = []) {
  if (!dest) return running
  const folder = dest.replace(/\/+$/, "")
  const inDest = (appPath) => (folder.startsWith("~/") ? appPath.includes(`${folder.slice(1)}/`) : appPath.startsWith(`${folder}/`))
  return running.filter((entry) => {
    const bundle = /^(.*\/x-editor\.app)\/Contents\/MacOS\/x-editor(?: |$)/.exec(entry.command)
    if (bundle) return inDest(bundle[1])
    if (appImages.length === 0) return true
    return appImages.some(inDest)
  })
}

/**
 * What to do on a machine where the app runs, or does not.
 * - "proceed": the app does not run.
 * - "skip": the app runs, and `--restart` is absent.
 * - "restart": the app runs, and `--restart` asks to quit it before the
 *   install and to start it again after.
 */
export function decideRunningAction({ host, running, restart, dest = null, appImages = [] }) {
  const blocking = blockingRunning(running, dest, appImages)
  if (blocking.length === 0) {
    if (running.length === 0) return { action: "proceed", message: "x-editor does not run on this machine" }
    const outside = [...running.map((entry) => `${entry.pid} ${entry.command}`), ...appImages].join(", ")
    return { action: "proceed", message: `x-editor runs on ${host} outside the --dest folder (${outside}), and the test install leaves it as it is` }
  }
  running = blocking
  const pids = running.map((entry) => entry.pid).join(", ")
  if (!restart) {
    return {
      action: "skip",
      message: `x-editor runs on ${host} (pid ${pids}), so this machine is skipped. Quit x-editor there, or run pnpm install-fleet --restart`,
    }
  }
  return { action: "restart", message: `x-editor runs on ${host} (pid ${pids}). --restart quits it before the install and starts it again after` }
}

/**
 * The build on one machine, in the clone at `repo`. It prints `BUILT_*=`
 * lines for `parseBuildLines`.
 * - macOS: an unpacked `x-editor.app` (`--mac dir`), for the arch of that
 *   machine. A DMG is not needed for an install.
 * - Linux: the AppImage for x64.
 */
export function buildInstallBuildScript({ repo, platform, arch }) {
  const builderArgs = platform === "mac" ? `--mac dir --${arch === "x86_64" ? "x64" : "arm64"}` : "--linux AppImage --x64"
  const find =
    platform === "mac"
      ? 'BUILT="$(find release -maxdepth 2 -type d -name "x-editor.app" -print -quit)"'
      : 'BUILT="$(find release -maxdepth 1 -type f -name "*.AppImage" -print -quit)"'
  const facts =
    platform === "mac"
      ? [
          'PLIST="$BUILT/Contents/Info.plist"',
          'echo "BUILT_BUNDLE_ID=$(/usr/libexec/PlistBuddy -c "Print :CFBundleIdentifier" "$PLIST" 2>/dev/null)"',
          'echo "BUILT_NAME=$(/usr/libexec/PlistBuddy -c "Print :CFBundleName" "$PLIST" 2>/dev/null)"',
          'echo "BUILT_VERSION=$(/usr/libexec/PlistBuddy -c "Print :CFBundleShortVersionString" "$PLIST" 2>/dev/null)"',
          'echo "BUILT_BYTES=$(du -sk "$BUILT" | cut -f 1)000"',
        ]
      : [
          'echo "BUILT_BYTES=$(stat -c %s "$BUILT")"',
          'echo "BUILT_SHA256=$(sha256sum "$BUILT" | cut -d " " -f 1)"',
        ]
  return [
    "set -u",
    `cd ${quoteForShell(repo)} || exit 13`,
    // WHY: pnpm asks before it rebuilds a `node_modules`, and with no
    // terminal it stops instead. The same variables as `verify-fleet.mjs`.
    "export npm_config_confirm_modules_purge=false pnpm_config_confirm_modules_purge=false",
    "pnpm install --frozen-lockfile || exit 30",
    "pnpm --filter @x-editor/editor build || exit 40",
    "pnpm --filter @x-editor/desktop build || exit 41",
    "cd packages/desktop || exit 13",
    "rm -rf release",
    `pnpm exec electron-builder ${builderArgs} --publish never || exit 42`,
    find,
    '[ -n "$BUILT" ] || { echo "BUILT_MISSING=yes"; exit 43; }',
    'BUILT="$(pwd)/$BUILT"',
    'echo "BUILT_PATH=$BUILT"',
    ...facts,
    'echo "ICON_SOURCE=$(pwd)/build-resources/icon.png"',
  ].join("\n")
}

/**
 * v1.0: the build retries one time after a network error. electron-builder
 * downloads Electron and its tools from github.com, and on 2026-09-28 two
 * builds failed with `getaddrinfo ENOTFOUND github.com`, where a manual
 * rerun passed. Only these three codes name a name lookup or a connection
 * that timed out. Any other failure is a real build failure and does not
 * retry.
 */
export const NETWORK_RETRY_CODES = ["ENOTFOUND", "EAI_AGAIN", "ETIMEDOUT"]
export const NETWORK_RETRY_DELAY_MS = 10_000

/**
 * The network error in the output of a failed build, for example
 * "ENOTFOUND github.com", or null when the output names none.
 */
export function networkErrorIn(output) {
  const match = new RegExp(`\\b(${NETWORK_RETRY_CODES.join("|")})\\b(?:[ \\t]+([A-Za-z0-9.:[\\]_-]+))?`).exec(String(output))
  if (!match) return null
  const target = (match[2] ?? "").replace(/[.:]+$/, "")
  return target ? `${match[1]} ${target}` : match[1]
}

/**
 * The reason to retry a finished build step, or null. A step retries at
 * most once, and never after a timeout or a stop by the user.
 */
export function buildRetryReason({ code, timedOut, interrupted, output, attempt }) {
  if (code === 0 || timedOut || interrupted || attempt !== 1) return null
  return networkErrorIn(output)
}

/**
 * Reads the `BUILT_*=` lines of the build script.
 */
export function parseBuildLines(values) {
  const bytes = Number.parseInt(values["BUILT_BYTES"] ?? "", 10)
  return {
    path: values["BUILT_PATH"] || null,
    bytes: Number.isFinite(bytes) ? bytes : null,
    sha256: /^[0-9a-f]{64}$/.test(values["BUILT_SHA256"] ?? "") ? values["BUILT_SHA256"] : null,
    bundleId: values["BUILT_BUNDLE_ID"] || null,
    name: values["BUILT_NAME"] || null,
    version: values["BUILT_VERSION"] || null,
    iconSource: values["ICON_SOURCE"] || null,
  }
}

/**
 * The install on one machine. The steps:
 * 1. Copy the new app next to the target, as `<target>.installing`. macOS
 *    uses `ditto`, which keeps the bundle links and attributes.
 * 2. Swap, with the stop signals ignored, so a Ctrl+C cannot stop the
 *    swap half way: the old backup goes, the current app becomes the one
 *    backup (`<target>.previous`), and the new copy becomes the target.
 *    When the second move fails, the first move is undone.
 * 3. On Ubuntu, write the icon and the desktop entry. An existing desktop
 *    entry that differs keeps one backup too.
 * 4. Read back what is installed, for `evaluateInstall`.
 * Nothing here touches the Electron user data folder.
 */
export function buildInstallScript({ plan, builtPath, iconSource }) {
  const lines = [
    "set -u",
    "echo INSTALL_STEP=1",
    `FOLDER=${plan.folderExpr}`,
    `TARGET=${plan.targetExpr}`,
    `BUILT=${quoteForShell(builtPath)}`,
    `STAGING="$TARGET${STAGING_SUFFIX}"`,
    `BACKUP="$TARGET${BACKUP_SUFFIX}"`,
    'mkdir -p "$FOLDER" || exit 60',
    'rm -rf "$STAGING"',
    plan.platform === "mac" ? 'ditto "$BUILT" "$STAGING" || { rm -rf "$STAGING"; exit 61; }' : 'cp "$BUILT" "$STAGING" && chmod 755 "$STAGING" || { rm -f "$STAGING"; exit 61; }',
    "trap '' HUP INT TERM",
    'if [ -e "$TARGET" ]; then',
    '  rm -rf "$BACKUP"',
    '  mv "$TARGET" "$BACKUP" || { rm -rf "$STAGING"; exit 62; }',
    '  echo "BACKUP_MADE=$BACKUP"',
    "else",
    '  echo "BACKUP_MADE=none"',
    "fi",
    'if ! mv "$STAGING" "$TARGET"; then',
    '  [ -e "$BACKUP" ] && [ ! -e "$TARGET" ] && mv "$BACKUP" "$TARGET" && echo "RESTORED_PREVIOUS=yes"',
    '  rm -rf "$STAGING"',
    "  exit 63",
    "fi",
    "trap - HUP INT TERM",
    'echo "INSTALLED_PATH=$TARGET"',
  ]
  if (plan.platform === "mac") {
    lines.push(
      'echo "INSTALLED_BUNDLE_ID=$(/usr/libexec/PlistBuddy -c "Print :CFBundleIdentifier" "$TARGET/Contents/Info.plist" 2>/dev/null)"',
      'echo "INSTALLED_NAME=$(/usr/libexec/PlistBuddy -c "Print :CFBundleName" "$TARGET/Contents/Info.plist" 2>/dev/null)"',
      'echo "INSTALLED_VERSION=$(/usr/libexec/PlistBuddy -c "Print :CFBundleShortVersionString" "$TARGET/Contents/Info.plist" 2>/dev/null)"',
      'if [ -x "$TARGET/Contents/MacOS/x-editor" ]; then echo "INSTALLED_EXECUTABLE=yes"; else echo "INSTALLED_EXECUTABLE=no"; fi',
      'echo "INSTALLED_ARCH=$(lipo -archs "$TARGET/Contents/MacOS/x-editor" 2>/dev/null)"',
      'if diff -rq "$BUILT" "$TARGET" >/dev/null 2>&1; then echo "INSTALLED_SAME_AS_BUILD=yes"; else echo "INSTALLED_SAME_AS_BUILD=no"; fi',
    )
  } else {
    const entry = plan.desktopEntry
    lines.push(
      'if [ -x "$TARGET" ]; then echo "INSTALLED_EXECUTABLE=yes"; else echo "INSTALLED_EXECUTABLE=no"; fi',
      'echo "INSTALLED_SHA256=$(sha256sum "$TARGET" | cut -d " " -f 1)"',
      `mkdir -p ${entry.folderExpr} ${entry.iconFolderExpr} || exit 65`,
      // Unit 29A: the default app before the new entry, for the guard below.
      buildMimeDefaultBeforeScript(),
      `cp ${quoteForShell(iconSource)} ${entry.iconExpr} || exit 66`,
      buildDesktopEntryScript({ appImageExpr: plan.targetExpr, iconExpr: entry.iconExpr, fileExpr: entry.fileExpr }),
      'if [ -e "$ENTRY_FILE" ] && ! cmp -s "$ENTRY_FILE" "$ENTRY_FILE.installing"; then',
      `  mv "$ENTRY_FILE" "$ENTRY_FILE${BACKUP_SUFFIX}" && echo "DESKTOP_BACKUP_MADE=$ENTRY_FILE${BACKUP_SUFFIX}"`,
      "fi",
      'mv "$ENTRY_FILE.installing" "$ENTRY_FILE" || exit 67',
      'echo "DESKTOP_FILE=$ENTRY_FILE"',
      'sed "s/^/DESKTOP_LINE=/" "$ENTRY_FILE"',
      // Unit 28D, D3: the cache of the MIME types of the folder of the entry,
      // so "Open With" lists x-editor at once. No sudo: only the folder of
      // the user (or of --dest). The guard after it keeps the default app.
      `if command -v update-desktop-database >/dev/null 2>&1 && [ -d ${entry.folderExpr} ]; then if update-desktop-database ${entry.folderExpr} >/dev/null 2>&1; then echo "DESKTOP_DATABASE=updated"; else echo "DESKTOP_DATABASE=failed"; fi; else echo "DESKTOP_DATABASE=not run, update-desktop-database is not installed"; fi`,
      // Unit 29A: the new entry and the MIME cache can make x-editor the
      // default app for Markdown files. The guard puts the old default back.
      buildMimeDefaultAfterScript({ restore: entry.restoreDefault === true }),
      'if command -v desktop-file-validate >/dev/null 2>&1; then if OUT="$(desktop-file-validate "$ENTRY_FILE" 2>&1)"; then echo "DESKTOP_VALID=yes"; else echo "DESKTOP_VALID=no"; printf "%s\\n" "$OUT" | sed "s/^/DESKTOP_PROBLEM=/"; fi; else echo "DESKTOP_VALID=not checked, desktop-file-validate is not installed"; fi',
      'echo "ICON_FILE=$ICON_PATH"',
      'echo "ICON_SHA256=$(sha256sum "$ICON_PATH" | cut -d " " -f 1)"',
      // The Chromium sandbox of an AppImage needs an unprivileged user
      // namespace, or an AppArmor profile that names this exact path.
      'if unshare --user --map-root-user true 2>/dev/null; then echo "USERNS_WORKS=yes"; else echo "USERNS_WORKS=no"; fi',
      'if grep -lsF "$TARGET" /etc/apparmor.d/* >/dev/null 2>&1; then echo "APPARMOR_PROFILE=yes"; else echo "APPARMOR_PROFILE=no"; fi',
    )
  }
  return lines.join("\n")
}

/**
 * The install row from the `KEY=value` lines of the install script and the
 * facts of the build.
 */
export function evaluateInstall(values, build, plan) {
  const problems = []
  if (!values["INSTALLED_PATH"]) problems.push("no INSTALLED_PATH line")
  if (values["INSTALLED_EXECUTABLE"] !== "yes") problems.push("the installed app is not executable")
  if (plan.platform === "mac") {
    if (values["INSTALLED_BUNDLE_ID"] !== APP_ID) problems.push(`bundle id ${JSON.stringify(values["INSTALLED_BUNDLE_ID"] ?? null)}, want ${APP_ID}`)
    if (values["INSTALLED_NAME"] !== PRODUCT_NAME) problems.push(`bundle name ${JSON.stringify(values["INSTALLED_NAME"] ?? null)}, want ${PRODUCT_NAME}`)
    if (values["INSTALLED_SAME_AS_BUILD"] !== "yes") problems.push("the installed copy differs from the build")
  } else if (!build.sha256 || values["INSTALLED_SHA256"] !== build.sha256) {
    problems.push(`sha256 ${values["INSTALLED_SHA256"] ?? "?"} differs from the build ${build.sha256 ?? "?"}`)
  }
  const facts =
    plan.platform === "mac"
      ? `bundle id ${values["INSTALLED_BUNDLE_ID"] ?? "?"}, name ${values["INSTALLED_NAME"] ?? "?"}, version ${values["INSTALLED_VERSION"] ?? "?"}, arch ${values["INSTALLED_ARCH"] || "?"}, same files as the build=${values["INSTALLED_SAME_AS_BUILD"] ?? "?"}`
      : `sha256 ${values["INSTALLED_SHA256"] ?? "?"} (build ${build.sha256 ?? "?"}), executable=${values["INSTALLED_EXECUTABLE"] ?? "?"}`
  return {
    check: "Installed app matches the build, with the same app id and product name",
    status: problems.length === 0 ? "PASS" : "FAIL",
    evidence: problems.length === 0 ? `${values["INSTALLED_PATH"]}: ${facts}` : `${problems.join(", ")}. Found: ${facts}`,
  }
}

/**
 * The backup row. There is either one backup of the app that the install
 * replaced, or no earlier app and so no backup.
 */
export function evaluateBackup(values) {
  const made = values["BACKUP_MADE"]
  if (made === undefined) return { check: "One backup of the replaced app", status: "FAIL", evidence: "no BACKUP_MADE line" }
  return {
    check: "One backup of the replaced app",
    status: "PASS",
    evidence: made === "none" ? "no earlier app at the target, so no backup was needed" : `the earlier app is now ${made}`,
  }
}

/**
 * The desktop entry row of an Ubuntu install, from the `DESKTOP_*` and
 * `ICON_*` lines of the install script.
 */
export function evaluateDesktopEntryInstall(stdout, values, { expectedIconSha256 }) {
  const entry = {}
  for (const raw of String(stdout).split(/\r?\n/)) {
    if (!raw.startsWith("DESKTOP_LINE=")) continue
    const line = raw.slice("DESKTOP_LINE=".length)
    const equals = line.indexOf("=")
    if (equals > 0 && !line.startsWith("[")) entry[line.slice(0, equals)] = line.slice(equals + 1)
  }
  const problems = []
  if (!values["DESKTOP_FILE"]) problems.push("no desktop entry written")
  const exec = entry["Exec"] ?? ""
  if (!values["INSTALLED_PATH"] || !exec.startsWith(`"${values["INSTALLED_PATH"]}"`)) problems.push(`Exec=${JSON.stringify(exec)} does not start the installed AppImage`)
  if (entry["Icon"] !== values["ICON_FILE"]) problems.push(`Icon=${JSON.stringify(entry["Icon"] ?? null)}, want ${values["ICON_FILE"]}`)
  if (entry["Name"] !== "x-editor" || entry["StartupWMClass"] !== "x-editor") problems.push("Name or StartupWMClass is not x-editor")
  // Unit 28D, D3: the entry offers x-editor for a Markdown file, and gives
  // the app the paths of the files.
  if (!String(entry["MimeType"] ?? "").split(";").includes("text/markdown")) problems.push(`MimeType=${JSON.stringify(entry["MimeType"] ?? null)} does not name text/markdown`)
  if (exec !== "" && !/ %F$/.test(exec)) problems.push(`Exec=${JSON.stringify(exec)} does not end with the field code %F`)
  if (values["DESKTOP_DATABASE"] === "failed") problems.push("update-desktop-database failed")
  if (expectedIconSha256 && values["ICON_SHA256"] !== expectedIconSha256) problems.push("the icon differs from packages/desktop/build-resources/icon.png")
  if (values["DESKTOP_VALID"] === "no") problems.push(`desktop-file-validate: ${String(stdout).split(/\r?\n/).filter((line) => line.startsWith("DESKTOP_PROBLEM=")).map((line) => line.slice(16)).join("; ")}`)
  return {
    check: "Desktop entry and icon written, the entry starts the installed AppImage and offers it for Markdown files",
    status: problems.length === 0 ? "PASS" : "FAIL",
    evidence: `${problems.length > 0 ? `${problems.join(", ")}. ` : ""}${values["DESKTOP_FILE"] ?? "(none)"}: Exec=${exec}, MimeType=${entry["MimeType"] ?? "(none)"}, Icon=${entry["Icon"] ?? "(none)"}, validation=${values["DESKTOP_VALID"] ?? "?"}, MIME cache ${values["DESKTOP_DATABASE"] ?? "?"}${values["DESKTOP_BACKUP_MADE"] ? `, earlier entry kept as ${values["DESKTOP_BACKUP_MADE"]}` : ""}`,
  }
}

/**
 * The note about the Chromium sandbox after an Ubuntu install, or null when
 * user namespaces work or a profile names the path. WHY a note and no
 * `--no-sandbox` in the desktop entry: the flag turns off a real security
 * boundary for every launch. The user decides. An AppArmor profile for the
 * installed path lets the sandbox use a user namespace.
 *
 * Unit 25A, measured by the launch check on my-linux on 2026-09-28: the
 * app starts, but with the sandbox off. The `AppRun` script inside the
 * AppImage (from electron-builder) runs `unshare -Ur true`, and when that
 * fails, it adds `--no-sandbox` to the command line itself. The renderer then
 * ran with seccomp mode 0, in the namespaces of the main process. Not
 * verified: that the AppArmor profile below makes `unshare` work inside
 * `AppRun`, and so turns the sandbox on.
 */
export function sandboxNote(values, host) {
  if (values["USERNS_WORKS"] === "yes" || values["APPARMOR_PROFILE"] === "yes") return null
  const target = values["INSTALLED_PATH"] ?? "<installed AppImage>"
  return [
    `${host}: this Ubuntu blocks unprivileged user namespaces, and no AppArmor profile names ${target}.`,
    "The AppRun script of the AppImage then starts the app with the Chromium sandbox off. A profile for that path can allow a user namespace. This profile is not tested for x-editor. To try it, add it once, with sudo:",
    `  printf 'abi <abi/4.0>,\\ninclude <tunables/global>\\nprofile x-editor-appimage "${target}" flags=(unconfined) {\\n  userns,\\n}\\n' | sudo tee /etc/apparmor.d/x-editor-appimage`,
    "  sudo apparmor_parser -r /etc/apparmor.d/x-editor-appimage",
  ].join("\n")
}

/**
 * Asks each running app to quit, with SIGTERM. Electron treats SIGTERM as a
 * normal quit: the window closes, and the app saves its state. The script
 * waits up to `QUIT_LIMIT_SECONDS` and never kills the app by force.
 */
export function buildQuitScript({ pids }) {
  const list = pids.map((pid) => String(Number(pid))).join(" ")
  return [
    `PIDS=${quoteForShell(list)}`,
    "for PID in $PIDS; do kill -TERM \"$PID\" 2>/dev/null && echo \"SENT_TERM=$PID\"; done",
    `for STEP in $(seq 1 ${QUIT_LIMIT_SECONDS * 10}); do`,
    "  LEFT=''",
    '  for PID in $PIDS; do kill -0 "$PID" 2>/dev/null && LEFT="$LEFT $PID"; done',
    '  [ -z "$LEFT" ] && break',
    "  sleep 0.1",
    "done",
    'echo "STILL_RUNNING=${LEFT# }"',
  ].join("\n")
}

// Unit 35A: the same text as `QUIET_START_FLAG` in
// `packages/desktop/src/main/window-present.ts`. A unit test makes sure that
// the start script holds the flag of the app.
const QUIET_START_FLAG = "--x-editor-background-start"

/**
 * Starts the installed app again. `guiExports` holds the `export` lines of
 * the graphical session on Linux, and is empty on macOS, where `open`
 * reaches the session of the logged-in user.
 *
 * Unit 34F: on macOS, `open -g` starts the app in the background. The app
 * opens its window, but the app that the user works in keeps the focus.
 *
 * Unit 35A: `open -g` alone was not enough. A real restart showed the new app
 * in front, because the first `BrowserWindow.show()` of the app makes it the
 * active app. The start flag `QUIET_START_FLAG` makes the app use
 * `showInactive()` for its first show (`packages/desktop/src/main/window-present.ts`).
 *
 * Ubuntu has no `open -g`. The start there keeps the old command and gets no
 * flag, because no Ubuntu machine was on to test the flag in an AppImage.
 */
export function buildStartScript({ plan, guiExports }) {
  const start =
    plan.platform === "mac"
      ? `open -g ${plan.targetExpr} --args ${QUIET_START_FLAG} || exit 70`
      : [guiExports, "unset ELECTRON_RUN_AS_NODE", `setsid ${plan.targetExpr} >/dev/null 2>&1 </dev/null &`].filter(Boolean).join("\n")
  return [start, "sleep 5", RUNNING_PROBE_SCRIPT].join("\n")
}

// ---------------------------------------------------------------------------
// Unit 25A: the launch check after each install
// ---------------------------------------------------------------------------

// The port of the real hub. The launch check fails when the app opens a
// socket on it.
export const REAL_HUB_PORT = 17017

// The folder of the launch check, inside the build folder of the run, so
// the cleanup of the run removes whatever the check leaves.
export const LAUNCH_FOLDER_NAME = "launch"

// The PID file of the started app. The cleanup of the run stops the process
// group of every `*.pid` file in the build folder, so a Ctrl+C during the
// check stops the app too.
export const LAUNCH_PID_FILE_NAME = "launch-app.pid"

// Unit 26B-fix, F3: the login status file of File storage in the user data
// folder of the app (`packages/desktop/src/main/drive-files/login-status.ts`).
export const LOGIN_STATUS_FILE_NAME = "drive-login-status.json"

// The launch check keeps a copy of the app log when the quit takes longer
// than this, or when the app does not quit. WHY: the app log is in the
// temporary profile, which the check removes, so a slow quit had no log.
export const SLOW_QUIT_LOG_MS = 5000
// The most bytes of the app log that the check prints for the copy.
export const APP_LOG_COPY_MAX_BYTES = 200_000
// The prefix of each line of the copy in the output of the check.
export const APP_LOG_COPY_PREFIX = "APP_LOG_COPY="

/**
 * The shell lines of the launch check that print the app log, one
 * `APP_LOG_COPY=` line for each line of the log, after `APP_LOG_KEPT=yes`.
 * They run after the wait for the quit, before the profile is removed, and
 * only when `EXITED` is not `yes` or `EXIT_WAIT` is more than
 * `SLOW_QUIT_LOG_MS`. The app prints no token to its log.
 */
export const APP_LOG_COPY_LINES = [
  `if [ "$EXITED" != yes ] || [ "\${EXIT_WAIT:-0}" -gt ${SLOW_QUIT_LOG_MS} ]; then`,
  '  echo "APP_LOG_KEPT=yes"',
  `  head -c ${APP_LOG_COPY_MAX_BYTES} "$LAUNCH/app.log" 2>/dev/null | awk '{ print "${APP_LOG_COPY_PREFIX}" $0 }'`,
  "fi",
]

/**
 * The copy of the app log in the output of the launch check, as text with
 * one line for each line of the log, or null when the check kept no copy.
 */
export function readAppLogCopy(stdout) {
  return readPrefixedCopy(stdout, "APP_LOG_KEPT=yes", APP_LOG_COPY_PREFIX)
}

function readPrefixedCopy(stdout, marker, prefix) {
  const lines = String(stdout).split(/\r?\n/)
  if (!lines.includes(marker)) return null
  const copy = lines.filter((line) => line.startsWith(prefix)).map((line) => line.slice(prefix.length))
  return copy.length > 0 ? `${copy.join("\n")}\n` : ""
}

// Fix A (2026-10-05): the limit of the quit of the launch check, measured
// on the clock. WHY the clock: the old loop counted 200 steps of
// `sleep 0.1`, and each step also ran `pgrep`, so under a high CPU load
// the loop took about 32 s and the row said 20 s.
export const LAUNCH_QUIT_LIMIT_MS = 30_000
// Fix A: on macOS, a quit that takes longer than `SLOW_QUIT_LOG_MS` gets one
// stack sample of the main process of this many seconds. WHY: an Electron
// 44.4.3 main process stalls in the Chromium shutdown after SIGTERM while
// the CPU is saturated (aki-execute, 2026-10-05), and a sample shows where.
export const QUIT_SAMPLE_SECONDS = 3
// WHY the full path: `sample` on the PATH of this Mac is a Python script of
// miniforge, not the macOS tool.
export const QUIT_SAMPLE_COMMAND = "/usr/bin/sample"
// The most bytes of the sample that the check prints.
export const QUIT_SAMPLE_MAX_BYTES = 1_000_000
export const QUIT_SAMPLE_COPY_PREFIX = "QUIT_SAMPLE_COPY="
// The name of the copy of the sample in the log folder of the machine.
export const QUIT_SAMPLE_FILE_NAME = "quit-sample.txt"

/**
 * The shell lines of the quit wait of the launch check. They need the
 * variables `MAIN_PID`, `QUIT_LIMIT_MS`, `QUIT_SAMPLE_AFTER_MS`, and
 * `QUIT_SAMPLE_BIN`, and the function `app_pids`. They set `EXITED` and
 * `EXIT_WAIT`. On macOS they take one stack sample of the main process when
 * it still runs after `QUIT_SAMPLE_AFTER_MS`, and print it after the wait.
 * WHY perl for the clock: macOS `date` has no milliseconds, and perl with
 * `Time::HiRes` is on both macOS and Ubuntu, and starts faster than node.
 */
export function launchQuitWaitLines(platform) {
  const mac = platform === "mac"
  return [
    "now_ms() { perl -MTime::HiRes=time -e 'printf \"%d\\n\", time * 1000'; }",
    'QUIT_START="$(now_ms)"',
    'kill -TERM "$MAIN_PID" 2>/dev/null && echo "SENT_TERM=$MAIN_PID"',
    "EXITED=no",
    "SAMPLED=no",
    "while :; do",
    '  if [ -z "$(app_pids)" ]; then EXITED=yes; break; fi',
    '  ELAPSED="$(( $(now_ms) - QUIT_START ))"',
    '  [ "$ELAPSED" -ge "$QUIT_LIMIT_MS" ] && break',
    ...(mac
      ? [
          '  if [ "$SAMPLED" = no ] && [ "$ELAPSED" -gt "$QUIT_SAMPLE_AFTER_MS" ] && kill -0 "$MAIN_PID" 2>/dev/null; then',
          "    SAMPLED=yes",
          `    "$QUIT_SAMPLE_BIN" "$MAIN_PID" ${QUIT_SAMPLE_SECONDS} -mayDie -file "$LAUNCH/${QUIT_SAMPLE_FILE_NAME}" >"$LAUNCH/quit-sample.out" 2>&1`,
          '    echo "QUIT_SAMPLE_EXIT=$?"',
          '    echo "QUIT_SAMPLE_AT_MS=$ELAPSED"',
          "  fi",
        ]
      : []),
    "  sleep 0.1",
    "done",
    'EXIT_WAIT="$(( $(now_ms) - QUIT_START ))"',
    ...(mac
      ? [
          `if [ -s "$LAUNCH/${QUIT_SAMPLE_FILE_NAME}" ]; then`,
          '  echo "QUIT_SAMPLE_KEPT=yes"',
          `  head -c ${QUIT_SAMPLE_MAX_BYTES} "$LAUNCH/${QUIT_SAMPLE_FILE_NAME}" | awk '{ print "${QUIT_SAMPLE_COPY_PREFIX}" $0 }'`,
          'elif [ "$SAMPLED" = yes ]; then',
          `  echo "QUIT_SAMPLE_ERROR=$(head -c 300 "$LAUNCH/quit-sample.out" 2>/dev/null | tr '\\n\\r' '  ')"`,
          "fi",
        ]
      : []),
  ]
}

/**
 * The stack sample of a slow quit in the output of the launch check, as
 * text, or null when the check kept no sample.
 */
export function readQuitSampleCopy(stdout) {
  return readPrefixedCopy(stdout, "QUIT_SAMPLE_KEPT=yes", QUIT_SAMPLE_COPY_PREFIX)
}

/**
 * The launch check on one machine, right after the install. It starts the
 * installed app with a temporary profile, lets `appimage-cdp-probe.mjs
 * --action launch` read the window over the DevTools port, quits the app
 * with SIGTERM, and removes the profile. It prints `KEY=value` lines for
 * `evaluateLaunchCheck`, and one `APPIMAGE_PROBE_RESULT {json}` line.
 *
 * How the check keeps the real app, its data, and the real hub safe:
 * - `--user-data-dir` points at a new folder, so the real documents and
 *   settings stay untouched. A new profile has no "Act as hub" choice and no
 *   hub address, so the app starts no hub and joins no hub.
 * - `X_EDITOR_HUB_PORT` is a free port other than 17017, and
 *   `X_EDITOR_HUB_DATA_DIR` is in the temporary folder, for a hub that the
 *   app starts anyway. `X_EDITOR_DRIVE=0` keeps Google Drive off.
 * - A different profile folder means a different Chromium single-instance
 *   lock, so a running real app does not block the check.
 * - The app starts in a session of its own. The check quits only the main
 *   process of that session with SIGTERM, waits up to `LAUNCH_QUIT_LIMIT_MS`
 *   on the clock,
 *   and stops the session by force only when it is still there, which the
 *   check reports as a failure.
 * On Ubuntu, the app starts from the `Exec` line of the installed desktop
 * entry, with the same program and no extra flag besides the profile and
 * the DevTools port. The check reads the Chromium sandbox of each renderer
 * process from `/proc`: seccomp mode 2, and its own PID or user namespace.
 */
export function buildLaunchCheckScript({ plan, tmp, guiExports, clientDirExpr = null }) {
  const launchVariables = [
    "set -u",
    "echo LAUNCH_CHECK=1",
    `TMP=${quoteForShell(tmp)}`,
    `LAUNCH="$TMP/${LAUNCH_FOLDER_NAME}"`,
    `PIDFILE="$TMP/${LAUNCH_PID_FILE_NAME}"`,
    'PROBE="$TMP/repo/scripts/appimage-cdp-probe.mjs"',
    'rm -rf "$LAUNCH"',
    'mkdir -p "$LAUNCH/p" "$LAUNCH/hub-data" "$LAUNCH/config" "$LAUNCH/run" || exit 80',
    guiExports ?? "",
    // Two free ports on 127.0.0.1: the DevTools port and a hub port. Neither is 17017.
    `PORTS="$(node -e 'const net=require("net");const take=()=>new Promise(r=>{const s=net.createServer().listen(0,"127.0.0.1",()=>{const p=s.address().port;s.close(()=>r(p))})});(async()=>{let a,b;do{a=await take()}while(a===${REAL_HUB_PORT});do{b=await take()}while(b===${REAL_HUB_PORT}||b===a);console.log(a+" "+b)})()')"`,
    'CDP_PORT="${PORTS% *}"',
    'HUB_PORT="${PORTS#* }"',
    '[ -n "$CDP_PORT" ] && [ -n "$HUB_PORT" ] || { echo "LAUNCH_ERROR=no free port"; exit 81; }',
    'echo "CDP_PORT=$CDP_PORT"',
    "export X_EDITOR_DRIVE=0",
    // Unit 34F: the check is a test run. The switch keeps its window from
    // taking the focus of the user. The installed app reads it at start.
    `export ${BACKGROUND_ENV_NAME}=1`,
    'export X_EDITOR_HUB_PORT="$HUB_PORT"',
    'export X_EDITOR_HUB_DATA_DIR="$LAUNCH/hub-data"',
    "unset X_EDITOR_DEV ELECTRON_RUN_AS_NODE",
    // Unit 26B-fix, F3: a copy of the OAuth client file that install-fleet
    // wrote, in the temporary profile, with mode 600. The profile has no
    // Google token, so the app makes no Google request.
    ...(clientDirExpr
      ? [
          `CLIENT_SOURCE=${clientDirExpr}/${OAUTH_CLIENT_FILE_NAME}`,
          `if [ -f "$CLIENT_SOURCE" ] && (umask 077 && cp "$CLIENT_SOURCE" "$LAUNCH/p/${OAUTH_CLIENT_FILE_NAME}" && chmod 600 "$LAUNCH/p/${OAUTH_CLIENT_FILE_NAME}"); then echo LAUNCH_CLIENT_COPIED=yes; else echo LAUNCH_CLIENT_COPIED=no; fi`,
          'echo "LAUNCH_CLIENT_SOURCE=$CLIENT_SOURCE"',
        ]
      : ["echo LAUNCH_CLIENT_COPIED=no"]),
  ]
  const start =
    plan.platform === "mac"
      ? [
          `APP_EXE=${plan.targetExpr}/Contents/MacOS/x-editor`,
          'echo "LAUNCH_COMMAND=$APP_EXE --user-data-dir=<temporary profile> --remote-debugging-port=$CDP_PORT"',
          // WHY perl: macOS has no `setsid` command. The app gets a session
          // and a process group of its own, with its PID as the group id.
          `perl -MPOSIX -e 'POSIX::setsid(); exec @ARGV or exit 127' "$APP_EXE" --user-data-dir="$LAUNCH/p" --remote-debugging-port="$CDP_PORT" >"$LAUNCH/app.log" 2>&1 </dev/null &`,
        ]
      : [
          'export XDG_CONFIG_HOME="$LAUNCH/config" TMPDIR="$LAUNCH/run"',
          `ENTRY_FILE=${plan.desktopEntry.fileExpr}`,
          `EXEC_LINE="$(grep -m 1 '^Exec=' "$ENTRY_FILE")"`,
          'echo "DESKTOP_EXEC=$EXEC_LINE"',
          String.raw`APP_EXE="$(printf '%s' "$EXEC_LINE" | sed -n 's/^Exec="\([^"]*\)".*/\1/p')"`,
          `echo "DESKTOP_EXEC_ARGS=$(printf '%s' "$EXEC_LINE" | sed -n 's/^Exec="[^"]*" *//p')"`,
          '[ -n "$APP_EXE" ] || { echo "LAUNCH_ERROR=the desktop entry has no quoted Exec path"; exit 82; }',
          'echo "LAUNCH_COMMAND=$APP_EXE --user-data-dir=<temporary profile> --remote-debugging-port=$CDP_PORT"',
          // The field code `%F` of the entry stands for files to open. The
          // check opens none, so it passes no argument for it.
          'setsid "$APP_EXE" --user-data-dir="$LAUNCH/p" --remote-debugging-port="$CDP_PORT" >"$LAUNCH/app.log" 2>&1 </dev/null &',
        ]
  const group = [
    "APP_PID=$!",
    'echo "$APP_PID" > "$PIDFILE"',
    'echo "APP_PID=$APP_PID"',
    'node "$PROBE" --port "$CDP_PORT" --action launch --timeout-ms 60000',
    'echo "PROBE_EXIT=$?"',
    // Unit 26B-fix, F3: the login status file of File storage, once the
    // token check of the start ended (10 seconds at most), and the File
    // storage lines of the app log. Neither holds a secret.
    `STATUS_FILE="$LAUNCH/p/${LOGIN_STATUS_FILE_NAME}"`,
    `for STEP in $(seq 1 50); do if [ -f "$STATUS_FILE" ] && ! grep -q '"result": "running"' "$STATUS_FILE"; then break; fi; sleep 0.2; done`,
    `echo "LAUNCH_STATUS_JSON=$(head -c 20000 "$STATUS_FILE" 2>/dev/null | tr -d '\n\r')"`,
    `grep -m 3 "File storage" "$LAUNCH/app.log" 2>/dev/null | cut -c 1-300 | sed 's/^/STORAGE_LOG=/'`,
    // Every process of the app: its process group, and every process that
    // names the temporary folder (a helper that left the group).
    'app_pids() { { pgrep -g "$APP_PID" 2>/dev/null; pgrep -f -- "$LAUNCH/" 2>/dev/null; } | sort -un | paste -s -d " " -; }',
    'GROUP="$(app_pids)"',
    'echo "APP_PIDS=$GROUP"',
  ]
  const sockets =
    plan.platform === "mac"
      ? [
          `echo "PORT_${REAL_HUB_PORT}_SOCKETS=$([ -n "$GROUP" ] && lsof -nP -a -p "$(echo $GROUP | tr ' ' ',')" -iTCP:${REAL_HUB_PORT} 2>/dev/null | tail -n +2 | wc -l | tr -d ' ')"`,
          `echo "LISTEN_BY_APP=$([ -n "$GROUP" ] && lsof -nP -a -p "$(echo $GROUP | tr ' ' ',')" -iTCP -sTCP:LISTEN 2>/dev/null | awk 'NR > 1 { print $9 }' | paste -s -d ';' -)"`,
          'MAIN_PID="$APP_PID"',
        ]
      : [
          'PIDS_RE="$(echo $GROUP | tr " " "|")"',
          `echo "PORT_${REAL_HUB_PORT}_SOCKETS=$([ -n "$PIDS_RE" ] && ss -Htanp 2>/dev/null | grep -E "pid=($PIDS_RE)," | awk '$4 ~ /:${REAL_HUB_PORT}$/ || $5 ~ /:${REAL_HUB_PORT}$/' | wc -l)"`,
          `echo "LISTEN_BY_APP=$([ -n "$PIDS_RE" ] && ss -Htlnp 2>/dev/null | grep -E "pid=($PIDS_RE)," | awk '{ print $4 }' | paste -s -d ';' -)"`,
          // The main process: the `x-editor` program of the image, with no
          // `--type=` in its command line. WHY the program name: the FUSE
          // process of the AppImage runtime has the same command line, and
          // its program is the AppImage file.
          'MAIN_PID=""',
          String.raw`for PID in $GROUP; do CMD="$(tr "\0" " " < "/proc/$PID/cmdline" 2>/dev/null)"; EXE="$(readlink "/proc/$PID/exe" 2>/dev/null)"; case "$CMD" in *--type=*) continue;; esac; case "$EXE" in */x-editor) [ -z "$MAIN_PID" ] && MAIN_PID="$PID";; esac; done`,
          '[ -n "$MAIN_PID" ] || MAIN_PID="$APP_PID"',
          'echo "MAIN_PID=$MAIN_PID"',
          'echo "MAIN_PIDNS=$(readlink "/proc/$MAIN_PID/ns/pid" 2>/dev/null)"',
          'echo "MAIN_USERNS=$(readlink "/proc/$MAIN_PID/ns/user" 2>/dev/null)"',
          'NO_SANDBOX=no',
          'NO_SANDBOX_PIDS=""',
          String.raw`for PID in $GROUP; do CMD="$(tr "\0" " " < "/proc/$PID/cmdline" 2>/dev/null)"; case "$CMD" in *--no-sandbox*) NO_SANDBOX=yes; NO_SANDBOX_PIDS="$NO_SANDBOX_PIDS $PID";; esac; case "$CMD" in *--type=renderer*) echo "RENDERER=$PID seccomp=$(awk '/^Seccomp:/ { print $2 }' "/proc/$PID/status" 2>/dev/null) pidns=$(readlink "/proc/$PID/ns/pid" 2>/dev/null) userns=$(readlink "/proc/$PID/ns/user" 2>/dev/null)";; esac; done`,
          'echo "NO_SANDBOX_ARG=$NO_SANDBOX"',
          'echo "NO_SANDBOX_PIDS=${NO_SANDBOX_PIDS# }"',
          // Why the flag can appear with no flag in the desktop entry: the
          // `AppRun` script of an electron-builder AppImage adds
          // `--no-sandbox` when `unshare -Ur true` fails.
          'if unshare -Ur true 2>/dev/null; then echo "USERNS_WORKS=yes"; else echo "USERNS_WORKS=no"; fi',
          // v1.0: the Ubuntu switch that blocks unprivileged user namespaces
          // for a program with no AppArmor profile. The WARN row names it.
          'echo "APPARMOR_RESTRICT_USERNS=$(cat /proc/sys/kernel/apparmor_restrict_unprivileged_userns 2>/dev/null)"',
          String.raw`APPRUN="$(ls -d "$LAUNCH"/run/.mount_*/AppRun 2>/dev/null | head -n 1)"; if [ -n "$APPRUN" ] && grep -q "NO_SANDBOX=(--no-sandbox)" "$APPRUN"; then echo "APPRUN_ADDS_NO_SANDBOX=yes"; elif [ -n "$APPRUN" ]; then echo "APPRUN_ADDS_NO_SANDBOX=no"; fi`,
          `grep -i -m 5 "sandbox" "$LAUNCH/app.log" 2>/dev/null | cut -c 1-300 | sed 's/^/SANDBOX_LOG=/'`,
        ]
  const quit = [
    `QUIT_LIMIT_MS=${LAUNCH_QUIT_LIMIT_MS}`,
    `QUIT_SAMPLE_AFTER_MS=${SLOW_QUIT_LOG_MS}`,
    `QUIT_SAMPLE_BIN=${QUIT_SAMPLE_COMMAND}`,
    ...launchQuitWaitLines(plan.platform),
    'echo "EXIT_WAIT_MS=$EXIT_WAIT"',
    'echo "EXITED_IN_TIME=$EXITED"',
    'if [ "$EXITED" != yes ]; then echo "LEFTOVER_PIDS=$(app_pids)"; kill -KILL -- "-$APP_PID" 2>/dev/null; for PID in $(app_pids); do kill -KILL "$PID" 2>/dev/null; done; echo "FORCED_STOP=yes"; fi',
    `grep -i -m 5 -E "fatal|error" "$LAUNCH/app.log" 2>/dev/null | cut -c 1-300 | sed 's/^/APP_LOG=/'`,
    ...APP_LOG_COPY_LINES,
    // A FUSE mount of the AppImage that stayed in the temporary folder.
    ...(plan.platform === "linux" ? [String.raw`for MOUNT in $(awk -v t="$LAUNCH/" 'index($2, t) == 1 { print $2 }' /proc/mounts); do fusermount -u "$MOUNT" 2>/dev/null || fusermount -uz "$MOUNT" 2>/dev/null; echo "UNMOUNTED=$MOUNT"; done`] : []),
    'rm -f "$PIDFILE"',
    'rm -rf "$LAUNCH"',
    'if [ ! -e "$LAUNCH" ]; then echo "PROFILE_REMOVED=yes"; else echo "PROFILE_REMOVED=no"; fi',
  ]
  return [...launchVariables, ...start, ...group, ...sockets, ...quit].filter((line) => line !== "").join("\n")
}

// The checks of `evaluateLaunchCheck`, in order. Only Ubuntu has the
// sandbox row.
export const LAUNCH_CHECKS = {
  start: "Installed app starts with a temporary profile, and the editor loads from the package",
  console: "0 renderer console errors during a full page load",
  hub: "No hub and no connection on port 17017 while the app runs, and no hub address in the profile",
  client: "Installed app reads the Google OAuth client file from its user data folder, and that folder has the name that install-fleet writes to",
  sandbox: "Started like the desktop entry, with no --no-sandbox, and the Chromium sandbox is on",
  quit: "App quits after SIGTERM, leaves no process, and its temporary profile is removed",
}

export function launchCheckNames(platform) {
  return platform === "linux" ? Object.values(LAUNCH_CHECKS) : Object.values(LAUNCH_CHECKS).filter((check) => check !== LAUNCH_CHECKS.sandbox)
}

// Fix A: the part of the quit row about the stack sample of macOS.
function quitSampleNote(values) {
  const at = values["QUIT_SAMPLE_AT_MS"] ? ` at ${values["QUIT_SAMPLE_AT_MS"]} ms` : ""
  if (values["QUIT_SAMPLE_KEPT"] === "yes") {
    return `, ${QUIT_SAMPLE_SECONDS} s stack sample of the main process${at} kept in ${QUIT_SAMPLE_FILE_NAME} in the log folder of the machine`
  }
  if (values["QUIT_SAMPLE_EXIT"] !== undefined) {
    return `, the stack sample of the main process${at} failed (exit ${values["QUIT_SAMPLE_EXIT"]}): ${values["QUIT_SAMPLE_ERROR"] || "no output"}`
  }
  return ""
}

function launchRow(check, passed, evidence) {
  return { check, status: passed ? "PASS" : "FAIL", evidence }
}

/**
 * v1.0: the reason of a WARN sandbox row, or null. The row is a WARN, not a
 * FAIL, only when the app started like the desktop entry, and the `AppRun`
 * script of the AppImage added `--no-sandbox` itself, because unprivileged
 * user namespaces do not work on the machine. Ubuntu 24.04 blocks them by
 * default (`kernel.apparmor_restrict_unprivileged_userns=1`), and a fix
 * needs an AppArmor profile, which needs sudo. Every other sandbox failure
 * stays a FAIL.
 */
export function appRunSandboxFallback({ entryOk, values }) {
  if (!entryOk) return null
  if (values["NO_SANDBOX_ARG"] !== "yes" || values["USERNS_WORKS"] !== "no" || values["APPRUN_ADDS_NO_SANDBOX"] !== "yes") return null
  const restrict = values["APPARMOR_RESTRICT_USERNS"] ?? ""
  const cause =
    restrict === "1"
      ? "the AppArmor restriction of unprivileged user namespaces is on (kernel.apparmor_restrict_unprivileged_userns=1)"
      : `unprivileged user namespaces do not work (kernel.apparmor_restrict_unprivileged_userns=${restrict || "?"})`
  return `WARN: the renderer runs without the Chromium sandbox. The AppRun script of the AppImage added --no-sandbox, because ${cause}`
}

// `true` for the `file:` address of the editor page inside a packaged app:
// `.../Contents/Resources/editor/index.html` on macOS, and
// `.../resources/editor/index.html` in an AppImage.
export function isPackagedEditorUrl(href) {
  let url
  try {
    url = new URL(href)
  } catch {
    return false
  }
  return url.protocol === "file:" && /\/[Rr]esources\/editor\/index\.html$/.test(decodeURIComponent(url.pathname))
}

/**
 * The sandbox facts of the `RENDERER=` lines: each renderer process, its
 * seccomp mode, and whether its PID or user namespace differs from the main
 * process. Chromium on Linux puts each renderer into a namespace sandbox
 * (layer 1) and a seccomp-bpf filter (layer 2, `Seccomp: 2`).
 */
export function readRendererSandbox(stdout, values) {
  const renderers = []
  for (const line of String(stdout).split(/\r?\n/)) {
    const match = /^RENDERER=(\d+) seccomp=(\S*) pidns=(\S*) userns=(\S*)$/.exec(line.trim())
    if (match) renderers.push({ pid: Number(match[1]), seccomp: match[2], pidns: match[3], userns: match[4] })
  }
  const sandboxed = renderers.filter(
    (renderer) => renderer.seccomp === "2" && ((renderer.pidns !== "" && renderer.pidns !== values["MAIN_PIDNS"]) || (renderer.userns !== "" && renderer.userns !== values["MAIN_USERNS"])),
  )
  return { renderers, sandboxedCount: sandboxed.length }
}

/**
 * The rows of one launch check, from the `KEY=value` lines and the probe
 * result of `buildLaunchCheckScript`. `probe` is null when the probe printed
 * no result line.
 */
/**
 * Unit 26B-fix, F3: the row of the OAuth client file. It passes when the
 * check copied the client file into the temporary profile, the app log
 * names the user data file as the source of the client, and the login
 * status file of the app names the same source and the user data folder
 * name `USER_DATA_FOLDER_NAME`. `clientExpected` is false when this Mac has
 * no client, so install-fleet wrote no file, and the row is a SKIP.
 */
export function evaluateClientRow({ stdout, values, clientExpected = true }) {
  const logLines = String(stdout)
    .split(/\r?\n/)
    .filter((line) => line.startsWith("STORAGE_LOG="))
    .map((line) => line.slice("STORAGE_LOG=".length))
  let status = null
  try {
    status = values["LAUNCH_STATUS_JSON"] ? JSON.parse(values["LAUNCH_STATUS_JSON"]) : null
  } catch {
    status = null
  }
  const copied = values["LAUNCH_CLIENT_COPIED"] === "yes"
  if (!copied && !clientExpected) {
    return { check: LAUNCH_CHECKS.client, status: "SKIP", evidence: "skipped: this Mac has no Google OAuth client, so install-fleet wrote no client file" }
  }
  const logOk = logLines.some((line) => line.includes("File storage uses the Google OAuth client from the user-data-file"))
  const source = status?.client?.source ?? null
  const name = status?.app?.name ?? null
  const passed = copied && logOk && source === "user-data-file" && name === USER_DATA_FOLDER_NAME
  return {
    check: LAUNCH_CHECKS.client,
    status: passed ? "PASS" : "FAIL",
    evidence: `client file ${copied ? "copied" : "not found"} at ${values["LAUNCH_CLIENT_SOURCE"] ?? "?"}, app log: ${logLines.length > 0 ? logLines.map((line) => JSON.stringify(line)).join(" | ") : "no File storage line"}, login status file: client source=${source ?? "?"}, user data folder name=${name ?? "?"} (install-fleet writes to ${USER_DATA_FOLDER_NAME}), token check=${status?.startupCheck?.result ?? "?"}`,
  }
}

export function evaluateLaunchCheck({ stdout, values, probe, platform, clientExpected = true }) {
  const rows = []
  const title = String(probe?.title ?? "")
  const errors = Array.isArray(probe?.consoleErrors) ? probe.consoleErrors : []
  const probeFailed = probe === null ? "the probe printed no result line" : probe.ok === false ? `the probe failed at "${probe.stage ?? "unknown"}": ${probe.error ?? "no error text"}` : null
  const appLog = String(stdout)
    .split(/\r?\n/)
    .filter((line) => line.startsWith("APP_LOG=") || line.startsWith("SANDBOX_LOG="))
    .map((line) => line.slice(line.indexOf("=") + 1))
  const logNote = appLog.length > 0 ? `. App output: ${appLog.join(" | ")}` : ""
  // Unit 28D: the preload of the real page ran: its clipboard bridge exists.
  const bridges = Array.isArray(probe?.bridges) ? probe.bridges : []
  const started = probeFailed === null && probe?.milkdown === true && title.endsWith("x-editor") && isPackagedEditorUrl(probe?.href) && bridges.includes("xEditorHostClipboard")
  rows.push(
    launchRow(
      LAUNCH_CHECKS.start,
      started,
      `${values["LAUNCH_COMMAND"] ?? "no LAUNCH_COMMAND line"}. ${probeFailed ?? `window title ${JSON.stringify(title)}, .milkdown present=${probe?.milkdown}, page ${probe?.href ?? "(no URL)"}, preload bridges ${bridges.length > 0 ? bridges.join(" ") : "none"}`}${started ? "" : logNote}`,
    ),
  )
  // Unit 28D: the address of the window when the probe attached tells
  // whether the probe attached before the first navigation.
  const attach = probe?.urlAtAttach === undefined ? "" : `, address when the probe attached ${JSON.stringify(probe.urlAtAttach)}`
  rows.push(launchRow(LAUNCH_CHECKS.console, probeFailed === null && errors.length === 0, probeFailed ?? (errors.length === 0 ? `no console error during a full page load${attach}` : `${JSON.stringify(errors)}${attach}`)))
  const sockets = Number.parseInt(values[`PORT_${REAL_HUB_PORT}_SOCKETS`] ?? "", 10)
  const listening = String(values["LISTEN_BY_APP"] ?? "")
  const hubUrl = probe?.hubUrl ?? null
  rows.push(
    launchRow(
      LAUNCH_CHECKS.hub,
      probeFailed === null && sockets === 0 && !listening.includes(`:${REAL_HUB_PORT}`) && hubUrl === null,
      `${Number.isFinite(sockets) ? sockets : "?"} TCP sockets of the app on port ${REAL_HUB_PORT}, sockets that the app listens on: ${listening || "none"}, hub address in the profile: ${hubUrl === null ? "none" : JSON.stringify(hubUrl)}, connection label ${JSON.stringify(probe?.connectionLabel ?? "")}`,
    ),
  )
  rows.push(evaluateClientRow({ stdout, values, clientExpected }))
  if (platform === "linux") {
    const exec = values["DESKTOP_EXEC"] ?? ""
    const execArgs = String(values["DESKTOP_EXEC_ARGS"] ?? "").trim()
    const { renderers, sandboxedCount } = readRendererSandbox(stdout, values)
    const noSandbox = values["NO_SANDBOX_ARG"] === "yes"
    const entryOk = started && exec !== "" && !exec.includes("--no-sandbox") && execArgs === "%F"
    const passed = entryOk && !noSandbox && renderers.length > 0 && sandboxedCount === renderers.length
    const fallback = passed ? null : appRunSandboxFallback({ entryOk, values })
    rows.push({
      check: LAUNCH_CHECKS.sandbox,
      status: passed ? "PASS" : fallback ? "WARN" : "FAIL",
      evidence: `${fallback ? `${fallback}. ` : ""}desktop entry ${exec || "(no Exec line)"}, --no-sandbox in a process command line=${noSandbox ? `yes (pid ${values["NO_SANDBOX_PIDS"] || "?"})` : values["NO_SANDBOX_ARG"] === "no" ? "no" : "?"}, unprivileged user namespaces work=${values["USERNS_WORKS"] ?? "?"}, AppRun adds --no-sandbox when they do not=${values["APPRUN_ADDS_NO_SANDBOX"] ?? "?"}, renderers ${renderers.length}, with seccomp mode 2 and a namespace of their own ${sandboxedCount}: ${renderers.map((renderer) => `${renderer.pid} seccomp=${renderer.seccomp} pidns=${renderer.pidns} userns=${renderer.userns}`).join("; ") || "none"}, main pidns=${values["MAIN_PIDNS"] ?? "?"} userns=${values["MAIN_USERNS"] ?? "?"}${passed ? "" : logNote}`,
    })
  }
  const waited = Number.parseInt(values["EXIT_WAIT_MS"] ?? "", 10)
  const quitOk = values["SENT_TERM"] !== undefined && values["EXITED_IN_TIME"] === "yes" && values["FORCED_STOP"] !== "yes" && values["PROFILE_REMOVED"] === "yes"
  rows.push(
    launchRow(
      LAUNCH_CHECKS.quit,
      quitOk,
      `SIGTERM sent to ${values["SENT_TERM"] ?? "no process"}, all app processes gone=${values["EXITED_IN_TIME"] ?? "?"} after ${Number.isFinite(waited) ? waited : "?"} ms (limit ${LAUNCH_QUIT_LIMIT_MS / 1000} s on the clock)${values["FORCED_STOP"] === "yes" ? `, stopped by force, processes left: ${values["LEFTOVER_PIDS"] ?? "?"}` : ""}${values["UNMOUNTED"] ? `, unmounted ${values["UNMOUNTED"]}` : ""}, temporary profile removed=${values["PROFILE_REMOVED"] ?? "?"}${values["APP_LOG_KEPT"] === "yes" ? `, app log kept in app.log in the log folder of the machine (quit over ${SLOW_QUIT_LOG_MS / 1000} s or no quit)` : ""}${quitSampleNote(values)}`,
    ),
  )
  return rows
}

/**
 * The cleanup on one machine. It stops the process group of each step that
 * wrote a PID file into the build folder, removes a staging copy that a
 * stopped install left next to the target, and removes the build folder
 * with the clone, `node_modules`, and the build output in it. It refuses a
 * folder that this script did not make.
 */
export function buildInstallCleanupScript({ tmp, targetExpr }) {
  const lines = [
    `TMP=${quoteForShell(tmp)}`,
    'case "$(basename "$TMP")" in x-editor-install.*) ;; *) echo "REFUSED=not a folder of install-fleet"; exit 3;; esac',
    'for PIDFILE in "$TMP"/*.pid; do [ -f "$PIDFILE" ] || continue; PGID="$(cat "$PIDFILE")"; kill -TERM -- "-$PGID" 2>/dev/null && echo "STOPPED_GROUP=$PGID"; done',
  ]
  if (targetExpr) {
    lines.push(`STAGING=${targetExpr}${quoteForShell(STAGING_SUFFIX)}`, 'if [ -e "$STAGING" ]; then rm -rf "$STAGING" && echo "REMOVED_STAGING=$STAGING"; fi')
  }
  lines.push('rm -rf "$TMP" && echo "REMOVED=$TMP"', '[ ! -e "$TMP" ] && echo "TMP_GONE=yes"')
  return lines.join("\n")
}

// The phases that must pass before each phase runs on one machine, for
// `createHostTracker` of `fleet-core.mjs`.
export const INSTALL_PHASE_DEPENDENCIES = {
  preflight: [],
  running: ["preflight"],
  sync: ["running"],
  build: ["sync"],
  install: ["build"],
  // Unit 25A: the launch check needs the install. The restart does not need
  // the launch check: an app that the run quit must start again either way.
  launch: ["install"],
  restart: ["install"],
}

// ---------------------------------------------------------------------------
// Unit 26B: the Google OAuth client file of File storage
// ---------------------------------------------------------------------------

// The file that the desktop app reads in its user data folder
// (`packages/desktop/src/main/drive-files/oauth-client-config.ts`).
export const OAUTH_CLIENT_FILE_NAME = "google-oauth-client.json"
export const USER_DATA_FOLDER_NAME = "@x-editor/desktop"
// With `--dest`, the file goes into this folder below the test folder, so a
// test install never writes to the real user data folder.
export const TEST_USER_DATA_FOLDER_NAME = "x-editor-user-data"
export const OAUTH_CLIENT_CHECK = "Google OAuth client file of File storage written with mode 600"

/**
 * Reads the two values of the Google OAuth client from the text of a
 * `.env` file, and nothing else. Null when a value is missing.
 */
export function oauthClientFromEnvText(text) {
  let values
  try {
    values = parseEnv(String(text))
  } catch {
    return null
  }
  const clientId = (values.X_EDITOR_GOOGLE_CLIENT_ID ?? "").trim()
  const clientSecret = (values.X_EDITOR_GOOGLE_CLIENT_SECRET ?? "").trim()
  if (clientId === "" || clientSecret === "") return null
  return { clientId, clientSecret }
}

/**
 * The text of the file. It goes to the machine on stdin only, never in a
 * script or a command line, because the logs keep both.
 */
export function buildOAuthClientJson(client) {
  return `${JSON.stringify({ client_id: client.clientId, client_secret: client.clientSecret })}\n`
}

/**
 * The folder of the file on one machine, as a shell expression: the
 * Electron user data folder of the app, or a folder below `--dest`.
 */
export function oauthClientDirExpr({ platform, dest }) {
  if (dest) return remotePathExpr(dest.replace(/\/+$/, ""), `/${TEST_USER_DATA_FOLDER_NAME}`)
  if (platform === "mac") return `"$HOME"${quoteForShell(`/Library/Application Support/${USER_DATA_FOLDER_NAME}`)}`
  return `"\${XDG_CONFIG_HOME:-$HOME/.config}"${quoteForShell(`/${USER_DATA_FOLDER_NAME}`)}`
}

/**
 * The script that writes the file from stdin with mode 600, through a
 * temporary name, and prints `OAUTH_CLIENT_*=` lines with no secret: the
 * path, the mode, the size, and whether each of the two keys is there.
 */
export function buildOAuthClientInstallScript({ dirExpr }) {
  return [
    "set -u",
    "umask 077",
    `DIR=${dirExpr}`,
    `FILE="$DIR/${OAUTH_CLIENT_FILE_NAME}"`,
    'mkdir -p "$DIR" || exit 70',
    'cat > "$FILE.installing" || exit 71',
    'chmod 600 "$FILE.installing" || exit 72',
    'mv -f "$FILE.installing" "$FILE" || exit 73',
    "echo OAUTH_CLIENT_STEP=1",
    'echo "OAUTH_CLIENT_FILE=$FILE"',
    'echo "OAUTH_CLIENT_MODE=$(stat -c %a "$FILE" 2>/dev/null || stat -f %Lp "$FILE")"',
    `echo "OAUTH_CLIENT_BYTES=$(wc -c < "$FILE" | tr -d ' ')"`,
    `echo "OAUTH_CLIENT_HAS_ID=$(grep -c '"client_id"' "$FILE")"`,
    `echo "OAUTH_CLIENT_HAS_SECRET=$(grep -c '"client_secret"' "$FILE")"`,
  ].join("\n")
}

/**
 * The row of the step, from its `OAUTH_CLIENT_*=` lines.
 */
export function evaluateOAuthClientInstall(values, expectedBytes) {
  const file = values["OAUTH_CLIENT_FILE"] ?? "?"
  const mode = values["OAUTH_CLIENT_MODE"] ?? "?"
  const bytes = Number.parseInt(values["OAUTH_CLIENT_BYTES"] ?? "-1", 10)
  const keys = values["OAUTH_CLIENT_HAS_ID"] === "1" && values["OAUTH_CLIENT_HAS_SECRET"] === "1"
  const passed = values["OAUTH_CLIENT_STEP"] === "1" && mode === "600" && bytes === expectedBytes && keys
  return {
    check: OAUTH_CLIENT_CHECK,
    status: passed ? "PASS" : "FAIL",
    evidence: `${file}, mode ${mode}, ${bytes} bytes (this Mac sent ${expectedBytes}), client_id and client_secret keys present=${keys}. The values are not printed.`,
  }
}
