// Pure helpers for `scripts/install-fleet.mjs`, the one command that builds
// the packaged app from the current commit on each machine and installs it
// there (Unit 24A, D5). Nothing in this file starts a process, opens a
// socket, or touches the file system, so `packages/hub/tests/install-core.test.ts`
// checks every function under plain Node. `install-core.d.mts` holds the
// matching types.
//
// This file imports only `fleet-core.mjs`, by a relative path, for the same
// reason as that file: plain `node` loads it from `scripts/`.
import { DEFAULT_FLEET_HOSTS, LOCAL_HOST, quoteForShell, remotePathExpr } from "./fleet-core.mjs"

export const DEFAULT_INSTALL_HOSTS = [LOCAL_HOST, ...DEFAULT_FLEET_HOSTS]

// The names that `packages/desktop/package.json` gives the app. The install
// never changes them: the Electron user data folder follows `productName`,
// so the documents of an earlier install stay where the new app reads them.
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
  "                   absolute path or start with ~/.",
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
    // asks for a path with a space in it.
    `  printf 'Exec="%s" %%U\\n' "$APPIMAGE_PATH"`,
    `  printf 'Icon=%s\\n' "$ICON_PATH"`,
    "  echo 'Terminal=false'",
    "  echo 'Categories=Office;'",
    "  echo 'Keywords=markdown;editor;notes;'",
    "  echo 'StartupWMClass=x-editor'",
    '} > "$ENTRY_FILE.installing" || exit 64',
  ].join("\n")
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
export const RUNNING_PROBE_SCRIPT = [
  "echo RUNNING_PROBE=1",
  String.raw`ps -Ao pid=,args= 2>/dev/null | grep -E '(x-editor\.app/Contents/MacOS/x-editor|/\.mount_x-edi[^/]*/x-editor|/appimage_extracted_[^/]*/x-editor)( |$)' | grep -v -- '--type=' | grep -v grep | sed 's/^ *//' | sed 's/^/RUNNING=/'`,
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
 * What to do on a machine where the app runs, or does not.
 * - "proceed": the app does not run.
 * - "skip": the app runs, and `--restart` is absent.
 * - "restart": the app runs, and `--restart` asks to quit it before the
 *   install and to start it again after.
 */
export function decideRunningAction({ host, running, restart }) {
  if (running.length === 0) return { action: "proceed", message: "x-editor does not run on this machine" }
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
      `cp ${quoteForShell(iconSource)} ${entry.iconExpr} || exit 66`,
      buildDesktopEntryScript({ appImageExpr: plan.targetExpr, iconExpr: entry.iconExpr, fileExpr: entry.fileExpr }),
      'if [ -e "$ENTRY_FILE" ] && ! cmp -s "$ENTRY_FILE" "$ENTRY_FILE.installing"; then',
      `  mv "$ENTRY_FILE" "$ENTRY_FILE${BACKUP_SUFFIX}" && echo "DESKTOP_BACKUP_MADE=$ENTRY_FILE${BACKUP_SUFFIX}"`,
      "fi",
      'mv "$ENTRY_FILE.installing" "$ENTRY_FILE" || exit 67',
      'echo "DESKTOP_FILE=$ENTRY_FILE"',
      'sed "s/^/DESKTOP_LINE=/" "$ENTRY_FILE"',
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
  if (expectedIconSha256 && values["ICON_SHA256"] !== expectedIconSha256) problems.push("the icon differs from packages/desktop/build-resources/icon.png")
  if (values["DESKTOP_VALID"] === "no") problems.push(`desktop-file-validate: ${String(stdout).split(/\r?\n/).filter((line) => line.startsWith("DESKTOP_PROBLEM=")).map((line) => line.slice(16)).join("; ")}`)
  return {
    check: "Desktop entry and icon written, the entry starts the installed AppImage",
    status: problems.length === 0 ? "PASS" : "FAIL",
    evidence: `${problems.length > 0 ? `${problems.join(", ")}. ` : ""}${values["DESKTOP_FILE"] ?? "(none)"}: Exec=${exec}, Icon=${entry["Icon"] ?? "(none)"}, validation=${values["DESKTOP_VALID"] ?? "?"}${values["DESKTOP_BACKUP_MADE"] ? `, earlier entry kept as ${values["DESKTOP_BACKUP_MADE"]}` : ""}`,
  }
}

/**
 * The note about the Chromium sandbox after an Ubuntu install, or null when
 * user namespaces work or a profile names the path. WHY a note and no
 * `--no-sandbox` in the desktop entry: the flag turns off a real security
 * boundary for every launch. The user decides. An AppArmor profile for the
 * installed path lets the sandbox use a user namespace.
 *
 * On 2026-09-27, the AppImage that this script installed on my-linux
 * started with no `--no-sandbox` and loaded the editor, although that
 * machine blocks unprivileged user namespaces. So the note is advice for a
 * start that fails, not a claim that the start fails.
 */
export function sandboxNote(values, host) {
  if (values["USERNS_WORKS"] === "yes" || values["APPARMOR_PROFILE"] === "yes") return null
  const target = values["INSTALLED_PATH"] ?? "<installed AppImage>"
  return [
    `${host}: this Ubuntu blocks unprivileged user namespaces, and no AppArmor profile names ${target}.`,
    "If the app does not start and its output names the sandbox, add a profile for that path, once, with sudo:",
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

/**
 * Starts the installed app again. `guiExports` holds the `export` lines of
 * the graphical session on Linux, and is empty on macOS, where `open`
 * reaches the session of the logged-in user.
 */
export function buildStartScript({ plan, guiExports }) {
  const start =
    plan.platform === "mac"
      ? `open ${plan.targetExpr} || exit 70`
      : [guiExports, "unset ELECTRON_RUN_AS_NODE", `setsid ${plan.targetExpr} >/dev/null 2>&1 </dev/null &`].filter(Boolean).join("\n")
  return [start, "sleep 5", RUNNING_PROBE_SCRIPT].join("\n")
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
  restart: ["install"],
}
