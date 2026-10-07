import { execFileSync, spawnSync } from "node:child_process"
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs"
import os from "node:os"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
// Relative path, not a package name: `scripts/lib/install-core.mjs` is not
// part of any workspace package, the same reason as `fleet-core.test.ts`.
import {
  APP_ID,
  APP_LOG_COPY_LINES,
  appRunSandboxFallback,
  readAppLogCopy,
  SLOW_QUIT_LOG_MS,
  LAUNCH_QUIT_LIMIT_MS,
  launchQuitWaitLines,
  QUIT_SAMPLE_COMMAND,
  QUIT_SAMPLE_FILE_NAME,
  readQuitSampleCopy,
  buildDesktopEntryScript,
  buildInstallBuildScript,
  buildInstallCleanupScript,
  buildInstallScript,
  buildLaunchCheckScript,
  buildQuitScript,
  buildRetryReason,
  buildStartScript,
  decideRunningAction,
  DEFAULT_INSTALL_HOSTS,
  destProblem,
  evaluateBackup,
  evaluateDesktopEntryInstall,
  evaluateInstall,
  evaluateClientRow,
  evaluateLaunchCheck,
  INSTALL_PREFLIGHT_SCRIPT,
  installPlan,
  isPackagedEditorUrl,
  LAUNCH_CHECKS,
  launchCheckNames,
  networkErrorIn,
  parseBuildLines,
  parseInstallArgs,
  parseRunningLines,
  readRendererSandbox,
  RUNNING_PROBE_SCRIPT,
  sandboxNote,
  buildOAuthClientInstallScript,
  buildOAuthClientJson,
  evaluateOAuthClientInstall,
  OAUTH_CLIENT_CHECK,
  oauthClientDirExpr,
  oauthClientFromEnvText,
  blockingRunning,
  parseRunningAppImages,
  buildMimeDefaultAfterScript,
  buildMimeDefaultBeforeScript,
  evaluateMimeDefault,
  MIME_DEFAULT_CHECK,
} from "../../../scripts/lib/install-core.mjs"

describe("parseInstallArgs (Unit 24A, D5)", () => {
  it("defaults to all three machines, the real folders, and no restart", () => {
    expect(parseInstallArgs([])).toEqual({ ok: true, args: { hosts: DEFAULT_INSTALL_HOSTS, dest: null, restart: false, out: null, help: false } })
    expect(DEFAULT_INSTALL_HOSTS).toEqual(["local", "my-mini", "my-linux"])
  })

  it("limits the run to one machine with --host", () => {
    expect(parseInstallArgs(["--host", "my-mini"])).toMatchObject({ ok: true, args: { hosts: ["my-mini"] } })
    expect(parseInstallArgs(["--host=local"])).toMatchObject({ ok: true, args: { hosts: ["local"] } })
    expect(parseInstallArgs(["--host"])).toMatchObject({ ok: false })
    expect(parseInstallArgs(["--host", "bad host"])).toMatchObject({ ok: false })
  })

  it("takes --dest, --restart, and --out", () => {
    expect(parseInstallArgs(["--dest", "/tmp/x-test/", "--restart", "--out", "logs"])).toEqual({
      ok: true,
      args: { hosts: DEFAULT_INSTALL_HOSTS, dest: "/tmp/x-test", restart: true, out: "logs", help: false },
    })
    expect(parseInstallArgs(["--dest", "~/Apps-test"])).toMatchObject({ ok: true, args: { dest: "~/Apps-test" } })
  })

  it("refuses a relative, root, or home --dest, and an unknown option", () => {
    expect(parseInstallArgs(["--dest", "apps"])).toMatchObject({ ok: false })
    expect(destProblem("/")).toMatch(/below/)
    expect(destProblem("~")).toMatch(/below/)
    expect(destProblem("~/")).toMatch(/below/)
    expect(destProblem("/tmp/a\nb")).toMatch(/line break/)
    expect(destProblem("/tmp/ok")).toBeNull()
    expect(parseInstallArgs(["--restarts"])).toEqual({ ok: false, error: 'Unknown option "--restarts".' })
  })
})

describe("installPlan", () => {
  it("installs x-editor.app into /Applications on macOS, with no desktop entry", () => {
    const plan = installPlan({ unameS: "Darwin", dest: null })
    expect(plan).toMatchObject({ platform: "mac", folder: "/Applications", appName: "x-editor.app", targetExpr: "'/Applications/x-editor.app'", desktopEntry: null })
  })

  it("installs the AppImage into ~/Applications on Ubuntu, with the entry in ~/.local/share", () => {
    const plan = installPlan({ unameS: "Linux", dest: null })
    expect(plan?.targetExpr).toBe(`"$HOME"'/Applications/x-editor.AppImage'`)
    expect(plan?.desktopEntry?.fileExpr).toBe(`"$HOME"'/.local/share/applications/x-editor.desktop'`)
    expect(plan?.desktopEntry?.iconExpr).toBe(`"$HOME"'/.local/share/icons/hicolor/512x512/apps/x-editor.png'`)
  })

  it("puts everything under --dest, the desktop entry too", () => {
    const plan = installPlan({ unameS: "Linux", dest: "/tmp/t" })
    expect(plan?.targetExpr).toBe("'/tmp/t/x-editor.AppImage'")
    expect(plan?.desktopEntry?.fileExpr).toBe("'/tmp/t/share/applications/x-editor.desktop'")
    expect(installPlan({ unameS: "Darwin", dest: "/tmp/t" })?.targetExpr).toBe("'/tmp/t/x-editor.app'")
  })

  it("has no plan for an unknown platform", () => {
    expect(installPlan({ unameS: "FreeBSD", dest: null })).toBeNull()
    expect(installPlan({ unameS: undefined, dest: null })).toBeNull()
  })
})

describe("running app detection", () => {
  it("reads the RUNNING lines", () => {
    const stdout = "RUNNING_PROBE=1\nRUNNING=4242 /Applications/x-editor.app/Contents/MacOS/x-editor\nnoise\nRUNNING=17 /tmp/.mount_x-ediAb/x-editor --no-sandbox\n"
    expect(parseRunningLines(stdout)).toEqual([
      { pid: 4242, command: "/Applications/x-editor.app/Contents/MacOS/x-editor" },
      { pid: 17, command: "/tmp/.mount_x-ediAb/x-editor --no-sandbox" },
    ])
  })

  it("skips a machine where the app runs, unless --restart is given", () => {
    expect(decideRunningAction({ host: "my-mini", running: [], restart: false }).action).toBe("proceed")
    const skip = decideRunningAction({ host: "my-mini", running: [{ pid: 9, command: "x" }], restart: false })
    expect(skip.action).toBe("skip")
    expect(skip.message).toContain("my-mini (pid 9)")
    expect(skip.message).toContain("--restart")
    expect(decideRunningAction({ host: "my-mini", running: [{ pid: 9, command: "x" }], restart: true }).action).toBe("restart")
  })

  it("matches the packaged app on both platforms, and not a helper or the unpacked Electron", () => {
    const sample = [
      "  101 /Applications/x-editor.app/Contents/MacOS/x-editor",
      "  102 /Applications/x-editor.app/Contents/Frameworks/x-editor Helper (Renderer).app/Contents/MacOS/x-editor Helper (Renderer) --type=renderer",
      "  103 /tmp/.mount_x-ediQx1/x-editor",
      "  104 /tmp/.mount_x-ediQx1/x-editor --type=zygote",
      "  105 /home/u/x-editor/node_modules/electron/dist/electron .",
      "  106 /tmp/run/appimage_extracted_abc/x-editor --no-sandbox",
      "  107 vim /tmp/notes-about-x-editor.txt",
    ].join("\n")
    const dir = mkdtempSync(path.join(os.tmpdir(), "x-editor-running-probe-"))
    try {
      const file = path.join(dir, "ps.txt")
      writeFileSync(file, `${sample}\n`)
      const script = RUNNING_PROBE_SCRIPT.replace("ps -Ao pid=,args= 2>/dev/null", `cat '${file}'`)
      expect(script).toContain(`cat '${file}'`)
      const out = execFileSync("bash", ["-s"], { input: script, encoding: "utf-8" })
      expect(parseRunningLines(out).map((entry) => entry.pid)).toEqual([101, 103, 106])
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

describe("build script", () => {
  it("builds an unpacked app for the arch on macOS, and the AppImage on Linux", () => {
    const mac = buildInstallBuildScript({ repo: "/tmp/r", platform: "mac", arch: "arm64" })
    expect(mac).toContain("pnpm install --frozen-lockfile")
    expect(mac).toContain("electron-builder --mac dir --arm64 --publish never")
    expect(buildInstallBuildScript({ repo: "/tmp/r", platform: "mac", arch: "x86_64" })).toContain("--mac dir --x64")
    const linux = buildInstallBuildScript({ repo: "/tmp/r", platform: "linux", arch: "x86_64" })
    expect(linux).toContain("electron-builder --linux AppImage --x64 --publish never")
    expect(linux).toContain("BUILT_SHA256")
    for (const script of [mac, linux, INSTALL_PREFLIGHT_SCRIPT]) execFileSync("bash", ["-n"], { input: script })
  })

  it("reads the BUILT lines", () => {
    const sha = "a".repeat(64)
    expect(parseBuildLines({ BUILT_PATH: "/r/x.AppImage", BUILT_BYTES: "1200", BUILT_SHA256: sha, ICON_SOURCE: "/r/icon.png" })).toEqual({
      path: "/r/x.AppImage",
      bytes: 1200,
      sha256: sha,
      bundleId: null,
      name: null,
      version: null,
      iconSource: "/r/icon.png",
    })
    expect(parseBuildLines({ BUILT_SHA256: "short" }).sha256).toBeNull()
  })
})

describe("install script, run for real in a temporary folder", () => {
  let dir: string
  let bin: string

  beforeEach(() => {
    dir = mkdtempSync(path.join(os.tmpdir(), "x-editor-install-core-test-"))
    // A fake `ditto` (macOS only) that copies a folder the way `cp -R` does,
    // so this test runs on Ubuntu too.
    bin = path.join(dir, "bin")
    mkdirSync(bin)
    writeFileSync(path.join(bin, "ditto"), '#!/bin/sh\nexec cp -R "$1" "$2"\n')
    chmodSync(path.join(bin, "ditto"), 0o755)
  })

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true })
  })

  function buildApp(marker: string): string {
    const app = path.join(dir, `build-${marker}`, "x-editor.app")
    mkdirSync(path.join(app, "Contents", "MacOS"), { recursive: true })
    writeFileSync(path.join(app, "Contents", "MacOS", "x-editor"), `#!/bin/sh\necho ${marker}\n`)
    chmodSync(path.join(app, "Contents", "MacOS", "x-editor"), 0o755)
    return app
  }

  function install(builtPath: string): Record<string, string> {
    const plan = installPlan({ unameS: "Darwin", dest: path.join(dir, "dest") })
    if (!plan) throw new Error("no plan")
    const out = execFileSync("bash", ["-s"], { input: buildInstallScript({ plan, builtPath, iconSource: "" }), encoding: "utf-8", env: { ...process.env, PATH: `${bin}:${process.env["PATH"] ?? ""}` } })
    return Object.fromEntries(out.split("\n").filter((line) => /^[A-Z_]+=/.test(line)).map((line) => [line.slice(0, line.indexOf("=")), line.slice(line.indexOf("=") + 1)]))
  }

  it("installs, then keeps exactly one backup of the replaced app, and leaves other files alone", () => {
    const dest = path.join(dir, "dest")
    mkdirSync(dest)
    writeFileSync(path.join(dest, "user-notes.txt"), "keep me")
    const target = path.join(dest, "x-editor.app")
    const read = (app: string) => readFileSync(path.join(app, "Contents", "MacOS", "x-editor"), "utf-8")

    expect(install(buildApp("one"))).toMatchObject({ BACKUP_MADE: "none", INSTALLED_PATH: target, INSTALLED_EXECUTABLE: "yes", INSTALLED_SAME_AS_BUILD: "yes" })
    expect(read(target)).toContain("one")

    expect(install(buildApp("two"))).toMatchObject({ BACKUP_MADE: `${target}.previous` })
    expect(read(target)).toContain("two")
    expect(read(`${target}.previous`)).toContain("one")

    install(buildApp("three"))
    expect(read(target)).toContain("three")
    expect(read(`${target}.previous`)).toContain("two")
    expect(readdirSync(dest).sort()).toEqual(["user-notes.txt", "x-editor.app", "x-editor.app.previous"])
    expect(readFileSync(path.join(dest, "user-notes.txt"), "utf-8")).toBe("keep me")
  })

  it("keeps the current app when the copy fails", () => {
    const dest = path.join(dir, "dest")
    install(buildApp("one"))
    const plan = installPlan({ unameS: "Darwin", dest })
    if (!plan) throw new Error("no plan")
    const result = spawnSync("bash", ["-s"], { input: buildInstallScript({ plan, builtPath: path.join(dir, "missing.app"), iconSource: "" }), encoding: "utf-8", env: { ...process.env, PATH: `${bin}:${process.env["PATH"] ?? ""}` } })
    expect(result.status).toBe(61)
    expect(readdirSync(dest).sort()).toEqual(["x-editor.app"])
  })

  it("writes a desktop entry that starts the AppImage and names the icon", () => {
    const entryFile = path.join(dir, "x-editor.desktop")
    const script = `${buildDesktopEntryScript({ appImageExpr: "'/home/u/Applications/x-editor.AppImage'", iconExpr: "'/home/u/icon.png'", fileExpr: `'${entryFile}'` })}\nmv "$ENTRY_FILE.installing" "$ENTRY_FILE"`
    execFileSync("bash", ["-s"], { input: script })
    const text = readFileSync(entryFile, "utf-8")
    expect(text.split("\n")).toEqual([
      "[Desktop Entry]",
      "Type=Application",
      "Name=x-editor",
      "GenericName=Markdown Editor",
      "Comment=Markdown editor that syncs your documents between your own machines",
      'Exec="/home/u/Applications/x-editor.AppImage" %F',
      "Icon=/home/u/icon.png",
      "Terminal=false",
      "Categories=Office;",
      "Keywords=markdown;editor;notes;",
      "MimeType=text/markdown;",
      "StartupWMClass=x-editor",
      "",
    ])
  })

  it("writes Linux install, quit, start, and cleanup scripts that bash can parse", () => {
    const plan = installPlan({ unameS: "Linux", dest: null })
    if (!plan) throw new Error("no plan")
    execFileSync("bash", ["-n"], { input: buildInstallScript({ plan, builtPath: "/tmp/b/x.AppImage", iconSource: "/tmp/b/icon.png" }) })
    execFileSync("bash", ["-n"], { input: buildQuitScript({ pids: [1, 2] }) })
    execFileSync("bash", ["-n"], { input: buildStartScript({ plan, guiExports: "export DISPLAY=':0'" }) })
    execFileSync("bash", ["-n"], { input: buildInstallCleanupScript({ tmp: "/tmp/x-editor-install.ab", targetExpr: plan.targetExpr }) })
  })
})

describe("quit and cleanup", () => {
  it("never sends SIGKILL to the app", () => {
    const script = buildQuitScript({ pids: [123] })
    expect(script).toContain("kill -TERM")
    expect(script).not.toMatch(/KILL|-9/)
  })

  it("the cleanup refuses a folder that install-fleet did not make", () => {
    const result = spawnSync("bash", ["-c", `${buildInstallCleanupScript({ tmp: "/home/someone", targetExpr: null })}\necho NOT_REACHED`], { encoding: "utf-8" })
    expect(result.stdout).toContain("REFUSED=")
    expect(result.stdout).not.toContain("NOT_REACHED")
  })

  it("the cleanup removes the build folder and an unfinished staging copy", () => {
    const base = mkdtempSync(path.join(os.tmpdir(), "x-editor-install-cleanup-"))
    try {
      const tmp = path.join(base, "x-editor-install.test1")
      mkdirSync(path.join(tmp, "repo"), { recursive: true })
      const staging = path.join(base, "dest", "x-editor.AppImage.installing")
      mkdirSync(path.dirname(staging), { recursive: true })
      writeFileSync(staging, "partial")
      writeFileSync(path.join(base, "dest", "x-editor.AppImage"), "current")
      const out = execFileSync("bash", ["-s"], { input: buildInstallCleanupScript({ tmp, targetExpr: `'${path.join(base, "dest", "x-editor.AppImage")}'` }), encoding: "utf-8" })
      expect(out).toContain("TMP_GONE=yes")
      expect(existsSync(tmp)).toBe(false)
      expect(existsSync(staging)).toBe(false)
      expect(readFileSync(path.join(base, "dest", "x-editor.AppImage"), "utf-8")).toBe("current")
    } finally {
      rmSync(base, { recursive: true, force: true })
    }
  })
})

describe("result rows", () => {
  const macPlan = installPlan({ unameS: "Darwin", dest: null })
  const linuxPlan = installPlan({ unameS: "Linux", dest: "/tmp/t" })
  const sha = "b".repeat(64)
  const build = { path: "/b", bytes: 1, sha256: sha, bundleId: APP_ID, name: "x-editor", version: "0.1.0", iconSource: "/b/icon.png" }

  it("passes a macOS install with the same bundle id and name, and fails another id", () => {
    if (!macPlan) throw new Error("no plan")
    const values = { INSTALLED_PATH: "/Applications/x-editor.app", INSTALLED_EXECUTABLE: "yes", INSTALLED_BUNDLE_ID: APP_ID, INSTALLED_NAME: "x-editor", INSTALLED_SAME_AS_BUILD: "yes" }
    expect(evaluateInstall(values, build, macPlan).status).toBe("PASS")
    expect(evaluateInstall({ ...values, INSTALLED_BUNDLE_ID: "com.other" }, build, macPlan).evidence).toContain("want com.x-editor.desktop")
  })

  it("passes a Linux install only when the sha256 matches the build", () => {
    if (!linuxPlan) throw new Error("no plan")
    const values = { INSTALLED_PATH: "/tmp/t/x-editor.AppImage", INSTALLED_EXECUTABLE: "yes", INSTALLED_SHA256: sha }
    expect(evaluateInstall(values, build, linuxPlan).status).toBe("PASS")
    expect(evaluateInstall({ ...values, INSTALLED_SHA256: "c".repeat(64) }, build, linuxPlan).status).toBe("FAIL")
  })

  it("reports the backup", () => {
    expect(evaluateBackup({ BACKUP_MADE: "none" }).evidence).toContain("no earlier app")
    expect(evaluateBackup({ BACKUP_MADE: "/A/x-editor.app.previous" }).evidence).toContain("/A/x-editor.app.previous")
    expect(evaluateBackup({}).status).toBe("FAIL")
  })

  it("checks the desktop entry against the installed paths and the icon", () => {
    const stdout = [
      "DESKTOP_LINE=[Desktop Entry]",
      "DESKTOP_LINE=Name=x-editor",
      'DESKTOP_LINE=Exec="/tmp/t/x-editor.AppImage" %F',
      "DESKTOP_LINE=MimeType=text/markdown;",
      "DESKTOP_LINE=Icon=/tmp/t/share/icons/hicolor/512x512/apps/x-editor.png",
      "DESKTOP_LINE=StartupWMClass=x-editor",
    ].join("\n")
    const values = {
      DESKTOP_FILE: "/tmp/t/share/applications/x-editor.desktop",
      INSTALLED_PATH: "/tmp/t/x-editor.AppImage",
      ICON_FILE: "/tmp/t/share/icons/hicolor/512x512/apps/x-editor.png",
      ICON_SHA256: sha,
      DESKTOP_VALID: "yes",
    }
    expect(evaluateDesktopEntryInstall(stdout, values, { expectedIconSha256: sha }).status).toBe("PASS")
    expect(evaluateDesktopEntryInstall(stdout, { ...values, INSTALLED_PATH: "/other" }, { expectedIconSha256: sha }).status).toBe("FAIL")
    expect(evaluateDesktopEntryInstall(stdout, values, { expectedIconSha256: "c".repeat(64) }).evidence).toContain("icon differs")
    // Unit 28D, D3: the entry must offer x-editor for Markdown files and pass the file paths.
    const noMime = stdout.replace("DESKTOP_LINE=MimeType=text/markdown;\n", "")
    expect(evaluateDesktopEntryInstall(noMime, values, { expectedIconSha256: sha }).evidence).toContain("does not name text/markdown")
    const oldExec = stdout.replace('" %F', '" %U')
    expect(evaluateDesktopEntryInstall(oldExec, values, { expectedIconSha256: sha }).evidence).toContain("does not end with the field code %F")
    expect(evaluateDesktopEntryInstall(stdout, { ...values, DESKTOP_DATABASE: "failed" }, { expectedIconSha256: sha }).status).toBe("FAIL")
  })

  it("adds a sandbox note only when neither user namespaces nor an AppArmor profile work", () => {
    expect(sandboxNote({ USERNS_WORKS: "yes" }, "u")).toBeNull()
    expect(sandboxNote({ USERNS_WORKS: "no", APPARMOR_PROFILE: "yes" }, "u")).toBeNull()
    const note = sandboxNote({ USERNS_WORKS: "no", APPARMOR_PROFILE: "no", INSTALLED_PATH: "/home/u/Applications/x-editor.AppImage" }, "my-linux")
    expect(note).toContain('profile x-editor-appimage "/home/u/Applications/x-editor.AppImage"')
    expect(note).not.toContain("--no-sandbox")
    expect(note).toContain("This profile is not tested for x-editor.")
  })
})

describe("launch check (Unit 25A)", () => {
  const macPlan = installPlan({ unameS: "Darwin", dest: "/tmp/xe-install-test" })
  const linuxPlan = installPlan({ unameS: "Linux", dest: null })
  const goodProbe = {
    ok: true,
    stage: "done",
    consoleErrors: [],
    title: "Untitled - x-editor",
    href: "file:///tmp/xe-install-test/x-editor.app/Contents/Resources/editor/index.html?room=r",
    milkdown: true,
    connectionLabel: "Offline",
    hubUrl: null,
    urlAtAttach: "about:blank",
    bridges: ["xEditorHostClipboard", "xEditorHostDiscovery", "xEditorHostHub", "xEditorHostMenu", "xEditorHostFiles", "xEditorHostOpenFile", "xEditorHostPrint", "xEditorHostSpelling"],
  }
  const quitLines = { SENT_TERM: "7001", EXITED_IN_TIME: "yes", EXIT_WAIT_MS: "800", PROFILE_REMOVED: "yes" }

  it("starts the app with a temporary profile, a free DevTools port, Drive off, and a hub port that is never 17017", () => {
    if (!macPlan || !linuxPlan) throw new Error("no plan")
    for (const plan of [macPlan, linuxPlan]) {
      const script = buildLaunchCheckScript({ plan, tmp: "/tmp/x-editor-install.abc", guiExports: "" })
      expect(script).toContain('--user-data-dir="$LAUNCH/p"')
      expect(script).toContain('--remote-debugging-port="$CDP_PORT"')
      expect(script).toContain("export X_EDITOR_DRIVE=0")
      expect(script).toContain('export X_EDITOR_HUB_PORT="$HUB_PORT"')
      expect(script).toContain("while(b===17017||b===a)")
      expect(script).toContain('--action launch')
      expect(script).toContain('kill -TERM "$MAIN_PID"')
      expect(script).toContain('rm -rf "$LAUNCH"')
      expect(script).not.toContain("--no-sandbox\"")
      expect(spawnSync("bash", ["-n"], { input: script }).status).toBe(0)
    }
    const mac = buildLaunchCheckScript({ plan: macPlan, tmp: "/tmp/x-editor-install.abc" })
    expect(mac).toContain("APP_EXE='/tmp/xe-install-test/x-editor.app'/Contents/MacOS/x-editor")
    expect(mac).toContain("POSIX::setsid()")
    const linux = buildLaunchCheckScript({ plan: linuxPlan, tmp: "/tmp/x-editor-install.abc" })
    // Ubuntu: the program comes from the Exec line of the installed desktop entry.
    expect(linux).toContain(`ENTRY_FILE="$HOME"'/.local/share/applications/x-editor.desktop'`)
    expect(linux).toContain('setsid "$APP_EXE" --user-data-dir="$LAUNCH/p"')
  })

  it("reads the Exec path of a desktop entry the same way as the script, with a real shell", () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "x-editor-launch-exec-"))
    try {
      const entry = path.join(dir, "x-editor.desktop")
      writeFileSync(entry, '[Desktop Entry]\nName=x-editor\nExec="/home/u/Applications/x-editor.AppImage" %F\n')
      const out = execFileSync("bash", ["-c", `EXEC_LINE="$(grep -m 1 '^Exec=' "$1")"; printf '%s' "$EXEC_LINE" | sed -n 's/^Exec="\\([^"]*\\)".*/\\1/p'; echo; printf '%s' "$EXEC_LINE" | sed -n 's/^Exec="[^"]*" *//p'`, "bash", entry], { encoding: "utf-8" })
      expect(out.split("\n").slice(0, 2)).toEqual(["/home/u/Applications/x-editor.AppImage", "%F"])
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it("accepts only the editor page inside a packaged app", () => {
    expect(isPackagedEditorUrl("file:///Applications/x-editor.app/Contents/Resources/editor/index.html?room=a")).toBe(true)
    expect(isPackagedEditorUrl("file:///tmp/.mount_x-ediAB/resources/editor/index.html")).toBe(true)
    expect(isPackagedEditorUrl("http://localhost:5173/index.html")).toBe(false)
    expect(isPackagedEditorUrl("file:///tmp/other/index.html")).toBe(false)
    expect(isPackagedEditorUrl(null)).toBe(false)
  })

  // Unit 26B-fix, F3: the lines of an app that read its OAuth client file.
  const clientStatusJson = JSON.stringify({ version: 1, app: { name: "@x-editor/desktop" }, client: { available: true, source: "user-data-file" }, login: { state: "logged-out" }, startupCheck: { result: "no-token" } })
  const clientLines = { LAUNCH_CLIENT_COPIED: "yes", LAUNCH_CLIENT_SOURCE: "/u/google-oauth-client.json", LAUNCH_STATUS_JSON: clientStatusJson }
  const clientLog = "STORAGE_LOG=[desktop] File storage uses the Google OAuth client from the user-data-file."

  it("passes a macOS launch with five rows, and names the socket count and the hub address", () => {
    const rows = evaluateLaunchCheck({ stdout: clientLog, values: { LAUNCH_COMMAND: "x", PORT_17017_SOCKETS: "0", LISTEN_BY_APP: "127.0.0.1:40001", ...quitLines, ...clientLines }, probe: goodProbe, platform: "mac" })
    expect(rows.map((row) => row.check)).toEqual(launchCheckNames("mac"))
    expect(rows.every((row) => row.status === "PASS")).toBe(true)
    expect(rows[2]?.evidence).toContain("hub address in the profile: none")
  })

  it("fails the hub row for a socket on 17017, a listen on 17017, or a hub address in the profile", () => {
    const base = { PORT_17017_SOCKETS: "0", ...quitLines }
    const hubRow = (values: Record<string, string>, probe: Record<string, unknown>) => evaluateLaunchCheck({ stdout: "", values, probe, platform: "mac" })[2]
    expect(hubRow({ ...base, PORT_17017_SOCKETS: "1" }, goodProbe)?.status).toBe("FAIL")
    expect(hubRow({ ...base, LISTEN_BY_APP: "*:17017" }, goodProbe)?.status).toBe("FAIL")
    expect(hubRow(base, { ...goodProbe, hubUrl: "ws://192.0.2.2:17017" })?.status).toBe("FAIL")
  })

  it("fails the start row when the real page has no preload bridge (unit 28D)", () => {
    const rows = evaluateLaunchCheck({ stdout: "", values: { PORT_17017_SOCKETS: "0", ...quitLines }, probe: { ...goodProbe, bridges: [] }, platform: "mac" })
    expect(rows[0]?.status).toBe("FAIL")
    expect(rows[0]?.evidence).toContain("preload bridges none")
  })

  it("fails the console row for an error, and every page row when the probe failed", () => {
    const withError = evaluateLaunchCheck({ stdout: "", values: { PORT_17017_SOCKETS: "0", ...quitLines }, probe: { ...goodProbe, consoleErrors: ["exception: boom"] }, platform: "mac" })
    expect(withError[1]).toMatchObject({ status: "FAIL", evidence: '["exception: boom"], address when the probe attached "about:blank"' })
    const noProbe = evaluateLaunchCheck({ stdout: "APP_LOG=[1:FATAL] boom", values: quitLines, probe: null, platform: "mac" })
    expect(noProbe.slice(0, 3).every((row) => row.status === "FAIL")).toBe(true)
    expect(noProbe[0]?.evidence).toContain("App output: [1:FATAL] boom")
  })

  it("passes the Ubuntu sandbox row only for renderers with seccomp mode 2 in a namespace of their own, and no --no-sandbox", () => {
    const linuxProbe = { ...goodProbe, href: "file:///tmp/l/run/.mount_x-ediAB/resources/editor/index.html" }
    const values = {
      DESKTOP_EXEC: 'Exec="/home/u/Applications/x-editor.AppImage" %F',
      DESKTOP_EXEC_ARGS: "%F",
      NO_SANDBOX_ARG: "no",
      MAIN_PIDNS: "pid:[1]",
      MAIN_USERNS: "user:[1]",
      PORT_17017_SOCKETS: "0",
      ...quitLines,
    }
    const on = "RENDERER=10 seccomp=2 pidns=pid:[2] userns=user:[2]\nRENDERER=11 seccomp=2 pidns=pid:[3] userns=user:[1]"
    const rows = evaluateLaunchCheck({ stdout: on, values, probe: linuxProbe, platform: "linux" })
    expect(rows.map((row) => row.check)).toEqual(launchCheckNames("linux"))
    expect(rows.find((row) => row.check === LAUNCH_CHECKS.sandbox)?.status).toBe("PASS")
    expect(readRendererSandbox(on, values)).toMatchObject({ sandboxedCount: 2 })

    const sandboxRow = (stdout: string, extra: Record<string, string>) => evaluateLaunchCheck({ stdout, values: { ...values, ...extra }, probe: linuxProbe, platform: "linux" }).find((row) => row.check === LAUNCH_CHECKS.sandbox)
    expect(sandboxRow(on, { NO_SANDBOX_ARG: "yes" })?.status).toBe("FAIL")
    expect(sandboxRow("RENDERER=10 seccomp=0 pidns=pid:[2] userns=user:[2]", {})?.status).toBe("FAIL")
    expect(sandboxRow("RENDERER=10 seccomp=2 pidns=pid:[1] userns=user:[1]", {})?.status).toBe("FAIL")
    expect(sandboxRow("", {})?.status).toBe("FAIL")
    expect(sandboxRow(on, { DESKTOP_EXEC: 'Exec="/a" --no-sandbox %F', DESKTOP_EXEC_ARGS: "--no-sandbox %F" })?.status).toBe("FAIL")

    // v1.0: the AppRun fallback of the AppImage is a WARN that names the
    // reason. Every other sandbox failure stays a FAIL.
    const off = "RENDERER=10 seccomp=0 pidns=pid:[1] userns=user:[1]"
    const fallback = { NO_SANDBOX_ARG: "yes", USERNS_WORKS: "no", APPRUN_ADDS_NO_SANDBOX: "yes", APPARMOR_RESTRICT_USERNS: "1" }
    const warn = sandboxRow(off, fallback)
    expect(warn?.status).toBe("WARN")
    expect(warn?.evidence).toMatch(/^WARN: the renderer runs without the Chromium sandbox\. The AppRun script of the AppImage added --no-sandbox, because the AppArmor restriction of unprivileged user namespaces is on \(kernel\.apparmor_restrict_unprivileged_userns=1\)/)
    expect(sandboxRow(off, { ...fallback, APPARMOR_RESTRICT_USERNS: "" })?.evidence).toContain("because unprivileged user namespaces do not work (kernel.apparmor_restrict_unprivileged_userns=?)")
    expect(sandboxRow(off, { ...fallback, USERNS_WORKS: "yes" })?.status).toBe("FAIL")
    expect(sandboxRow(off, { ...fallback, APPRUN_ADDS_NO_SANDBOX: "no" })?.status).toBe("FAIL")
    expect(sandboxRow(off, { ...fallback, NO_SANDBOX_ARG: "no" })?.status).toBe("FAIL")
    expect(sandboxRow(off, { ...fallback, DESKTOP_EXEC: 'Exec="/a" --no-sandbox %F', DESKTOP_EXEC_ARGS: "--no-sandbox %F" })?.status).toBe("FAIL")
    const noEditor = evaluateLaunchCheck({ stdout: off, values: { ...values, ...fallback }, probe: null, platform: "linux" }).find((row) => row.check === LAUNCH_CHECKS.sandbox)
    expect(noEditor?.status).toBe("FAIL")
    expect(appRunSandboxFallback({ entryOk: false, values: fallback })).toBeNull()
  })

  it("copies the OAuth client file into the temporary profile with mode 600, and reads the login status file before the quit", () => {
    if (!macPlan) throw new Error("no plan")
    const script = buildLaunchCheckScript({ plan: macPlan, tmp: "/tmp/x-editor-install.abc", clientDirExpr: oauthClientDirExpr({ platform: "mac", dest: "/tmp/xe-install-test" }) })
    expect(script).toContain("CLIENT_SOURCE='/tmp/xe-install-test/x-editor-user-data'/google-oauth-client.json")
    expect(script).toContain('(umask 077 && cp "$CLIENT_SOURCE" "$LAUNCH/p/google-oauth-client.json" && chmod 600 "$LAUNCH/p/google-oauth-client.json")')
    expect(script.indexOf("LAUNCH_STATUS_JSON")).toBeLessThan(script.indexOf('kill -TERM "$MAIN_PID"'))
    expect(script).not.toMatch(/cat "\$CLIENT_SOURCE"|echo .*\$\(cat/)
    expect(spawnSync("bash", ["-n"], { input: script }).status).toBe(0)
    expect(buildLaunchCheckScript({ plan: macPlan, tmp: "/tmp/x" })).toContain("echo LAUNCH_CLIENT_COPIED=no")
  })

  it("passes the client row only when the app log and the login status file name the user data file and the folder name", () => {
    expect(evaluateClientRow({ stdout: clientLog, values: clientLines })).toMatchObject({ check: LAUNCH_CHECKS.client, status: "PASS" })
    const missing = evaluateClientRow({ stdout: "STORAGE_LOG=[desktop] File storage is off: This app has no Google OAuth client", values: { LAUNCH_CLIENT_COPIED: "no", LAUNCH_STATUS_JSON: JSON.stringify({ app: { name: "@x-editor/desktop" }, client: { available: false, source: null } }) } })
    expect(missing.status).toBe("FAIL")
    expect(missing.evidence).toContain("client file not found")
    expect(evaluateClientRow({ stdout: "", values: { LAUNCH_CLIENT_COPIED: "no" }, clientExpected: false })).toMatchObject({ status: "SKIP" })
    const otherName = evaluateClientRow({ stdout: clientLog, values: { ...clientLines, LAUNCH_STATUS_JSON: clientStatusJson.replace("@x-editor/desktop", "x-editor") } })
    expect(otherName.status).toBe("FAIL")
    expect(otherName.evidence).toContain("user data folder name=x-editor (install-fleet writes to @x-editor/desktop)")
  })

  it("fails the quit row after a stop by force, or with the profile still there", () => {
    const quitRow = (extra: Record<string, string>) => evaluateLaunchCheck({ stdout: "", values: { PORT_17017_SOCKETS: "0", ...quitLines, ...extra }, probe: goodProbe, platform: "mac" }).at(-1)
    expect(quitRow({})?.status).toBe("PASS")
    expect(quitRow({ EXITED_IN_TIME: "no", FORCED_STOP: "yes", LEFTOVER_PIDS: "7001" })).toMatchObject({ status: "FAIL" })
    expect(quitRow({ PROFILE_REMOVED: "no" })?.status).toBe("FAIL")
  })

  // The copy of the app log after a slow quit or no quit. The temporary
  // profile with the app log is removed at the end of the check.
  it("prints the app log for a quit over 5 s or no quit, with a real shell, before the profile is removed", () => {
    if (!macPlan || !linuxPlan) throw new Error("no plan")
    expect(SLOW_QUIT_LOG_MS).toBe(5000)
    for (const plan of [macPlan, linuxPlan]) {
      const script = buildLaunchCheckScript({ plan, tmp: "/tmp/x-editor-install.abc" })
      const copyAt = script.indexOf(APP_LOG_COPY_LINES.join("\n"))
      expect(copyAt).toBeGreaterThan(script.indexOf('echo "FORCED_STOP=yes"'))
      expect(copyAt).toBeLessThan(script.indexOf('rm -rf "$LAUNCH"', script.indexOf("kill -TERM")))
      expect(script).toContain('echo "EXIT_WAIT_MS=$EXIT_WAIT"')
      expect(spawnSync("bash", ["-n"], { input: script }).status).toBe(0)
    }
    const dir = mkdtempSync(path.join(os.tmpdir(), "x-editor-launch-log-"))
    try {
      // The last line has no newline, like a log of a killed app.
      writeFileSync(path.join(dir, "app.log"), "\nDevTools listening on ws://127.0.0.1:40001/devtools/browser/x\n[desktop] File storage uses the Google OAuth client from the user-data-file.")
      const run = (exited: string, wait: string): string =>
        execFileSync("bash", ["-c", `LAUNCH="$1"; EXITED="$2"; EXIT_WAIT="$3"\n${APP_LOG_COPY_LINES.join("\n")}\necho "PROFILE_REMOVED=yes"`, "bash", dir, exited, wait], { encoding: "utf-8" })
      const expected = "\nDevTools listening on ws://127.0.0.1:40001/devtools/browser/x\n[desktop] File storage uses the Google OAuth client from the user-data-file.\n"
      expect(run("yes", "900")).toBe("PROFILE_REMOVED=yes\n")
      expect(run("yes", "5000")).toBe("PROFILE_REMOVED=yes\n")
      const slow = run("yes", "18849")
      expect(slow.split("\n")[0]).toBe("APP_LOG_KEPT=yes")
      expect(slow.endsWith("\nPROFILE_REMOVED=yes\n")).toBe(true)
      expect(readAppLogCopy(slow)).toBe(expected)
      expect(readAppLogCopy(run("no", "31607"))).toBe(expected)
      expect(readAppLogCopy(run("yes", "900"))).toBeNull()
      rmSync(path.join(dir, "app.log"))
      expect(readAppLogCopy(run("no", "31607"))).toBe("")
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it("names the kept app log in the quit row", () => {
    const quitRow = (extra: Record<string, string>) => evaluateLaunchCheck({ stdout: "", values: { PORT_17017_SOCKETS: "0", ...quitLines, ...extra }, probe: goodProbe, platform: "mac" }).at(-1)
    expect(quitRow({})?.evidence).not.toContain("app log kept")
    const slow = quitRow({ EXIT_WAIT_MS: "18849", APP_LOG_KEPT: "yes" })
    expect(slow?.status).toBe("PASS")
    expect(slow?.evidence).toContain("after 18849 ms (limit 30 s on the clock)")
    expect(slow?.evidence).toContain("app log kept in app.log in the log folder of the machine (quit over 5 s or no quit)")
  })

  // Fix A (2026-10-05): the quit wait runs on the clock, and macOS takes one
  // stack sample of the main process after 5 s.
  it("waits 30 s on the clock, and runs /usr/bin/sample on macOS only", () => {
    if (!macPlan || !linuxPlan) throw new Error("no plan")
    expect(LAUNCH_QUIT_LIMIT_MS).toBe(30_000)
    expect(QUIT_SAMPLE_COMMAND).toBe("/usr/bin/sample")
    const mac = buildLaunchCheckScript({ plan: macPlan, tmp: "/tmp/x-editor-install.abc" })
    const linux = buildLaunchCheckScript({ plan: linuxPlan, tmp: "/tmp/x-editor-install.abc" })
    for (const script of [mac, linux]) {
      expect(script).toContain("QUIT_LIMIT_MS=30000")
      expect(script).toContain("QUIT_SAMPLE_AFTER_MS=5000")
      expect(script).not.toContain("seq 1 200")
      expect(spawnSync("bash", ["-n"], { input: script }).status).toBe(0)
    }
    expect(mac).toContain('"$QUIT_SAMPLE_BIN" "$MAIN_PID" 3 -mayDie -file')
    expect(linux).not.toContain("QUIT_SAMPLE_BIN\" \"$MAIN_PID")
    // The sample lines come before the removal of the profile.
    expect(mac.indexOf('echo "QUIT_SAMPLE_KEPT=yes"')).toBeLessThan(mac.indexOf('rm -rf "$LAUNCH"', mac.indexOf("kill -TERM")))
  })

  describe("the quit wait with a real shell", () => {
    let dir = ""
    beforeEach(() => {
      dir = mkdtempSync(path.join(os.tmpdir(), "x-editor-quit-wait-"))
      // A fake sample tool: it writes the file that `-file` names.
      writeFileSync(path.join(dir, "sample"), '#!/bin/bash\nwhile [ $# -gt 0 ]; do [ "$1" = -file ] && OUT="$2"; shift; done\nprintf "Call graph:\\n    fake Chromium shutdown frame\\n" > "$OUT"\n')
      chmodSync(path.join(dir, "sample"), 0o755)
    })
    afterEach(() => rmSync(dir, { recursive: true, force: true }))

    // `exitAfterMs`: the fake app quits this long after the start, or never
    // with null. `pidsCostMs`: the time of each `app_pids` call, like a
    // `pgrep` on a busy machine.
    function runWait(platform: string, options: { limitMs: number; sampleAfterMs: number; exitAfterMs: number | null; pidsCostMs: number }) {
      const script = [
        `LAUNCH=${JSON.stringify(dir)}`,
        "MAIN_PID=$$",
        `QUIT_LIMIT_MS=${options.limitMs}`,
        `QUIT_SAMPLE_AFTER_MS=${options.sampleAfterMs}`,
        `QUIT_SAMPLE_BIN=${JSON.stringify(path.join(dir, "sample"))}`,
        "kill() { [ \"$1\" = -TERM ] && return 0; builtin kill \"$@\"; }",
        "START_FAKE=\"$(perl -MTime::HiRes=time -e 'printf \"%d\\n\", time * 1000')\"",
        `app_pids() { sleep ${options.pidsCostMs / 1000}; NOW="$(perl -MTime::HiRes=time -e 'printf "%d\\n", time * 1000')"; ${options.exitAfterMs === null ? "echo 7001" : `[ $(( NOW - START_FAKE )) -lt ${options.exitAfterMs} ] && echo 7001`}; }`,
        ...launchQuitWaitLines(platform),
        'echo "EXITED=$EXITED"',
        'echo "EXIT_WAIT=$EXIT_WAIT"',
      ].join("\n")
      const stdout = execFileSync("bash", ["-c", script], { encoding: "utf-8" })
      const values = Object.fromEntries(stdout.split("\n").filter((line) => /^[A-Z_]+=/.test(line)).map((line) => [line.slice(0, line.indexOf("=")), line.slice(line.indexOf("=") + 1)]))
      return { stdout, values, waited: Number(values["EXIT_WAIT"]) }
    }

    it("stops at the limit on the clock, even when each process check is slow", () => {
      // The old loop counted steps: 10 steps of 0.1 s plus a 0.4 s check
      // took 5 s for a limit of 1 s.
      const { values, waited } = runWait("linux", { limitMs: 1000, sampleAfterMs: 500, exitAfterMs: null, pidsCostMs: 400 })
      expect(values["EXITED"]).toBe("no")
      expect(waited).toBeGreaterThanOrEqual(1000)
      expect(waited).toBeLessThan(2500)
      // Ubuntu takes no sample.
      expect(values["QUIT_SAMPLE_EXIT"]).toBeUndefined()
    })

    it("takes no sample for a quick quit", () => {
      const { stdout, values } = runWait("mac", { limitMs: 5000, sampleAfterMs: 1500, exitAfterMs: 200, pidsCostMs: 0 })
      expect(values["EXITED"]).toBe("yes")
      expect(values["QUIT_SAMPLE_EXIT"]).toBeUndefined()
      expect(readQuitSampleCopy(stdout)).toBeNull()
      expect(existsSync(path.join(dir, QUIT_SAMPLE_FILE_NAME))).toBe(false)
    })

    it("takes one sample of the main process on macOS when the quit is slow, and prints it", () => {
      const { stdout, values } = runWait("mac", { limitMs: 5000, sampleAfterMs: 300, exitAfterMs: 1200, pidsCostMs: 0 })
      expect(values["EXITED"]).toBe("yes")
      expect(values["QUIT_SAMPLE_EXIT"]).toBe("0")
      expect(stdout.match(/QUIT_SAMPLE_EXIT=/g)).toHaveLength(1)
      expect(readQuitSampleCopy(stdout)).toBe("Call graph:\n    fake Chromium shutdown frame\n")
    })

    it("reports a sample that failed", () => {
      writeFileSync(path.join(dir, "sample"), "#!/bin/bash\necho 'sample cannot examine process 1 because you do not have appropriate privileges' >&2\nexit 1\n")
      const { stdout, values } = runWait("mac", { limitMs: 3000, sampleAfterMs: 300, exitAfterMs: 1000, pidsCostMs: 0 })
      expect(values["QUIT_SAMPLE_EXIT"]).toBe("1")
      expect(values["QUIT_SAMPLE_ERROR"]).toContain("do not have appropriate privileges")
      expect(readQuitSampleCopy(stdout)).toBeNull()
    })
  })

  it("names the kept stack sample, or its failure, in the quit row", () => {
    const quitRow = (extra: Record<string, string>) => evaluateLaunchCheck({ stdout: "", values: { PORT_17017_SOCKETS: "0", ...quitLines, ...extra }, probe: goodProbe, platform: "mac" }).at(-1)
    expect(quitRow({})?.evidence).not.toContain("stack sample")
    expect(quitRow({ QUIT_SAMPLE_EXIT: "0", QUIT_SAMPLE_AT_MS: "5012", QUIT_SAMPLE_KEPT: "yes" })?.evidence).toContain(
      "3 s stack sample of the main process at 5012 ms kept in quit-sample.txt in the log folder of the machine",
    )
    expect(quitRow({ QUIT_SAMPLE_EXIT: "1", QUIT_SAMPLE_AT_MS: "5012", QUIT_SAMPLE_ERROR: "no permission" })?.evidence).toContain(
      "the stack sample of the main process at 5012 ms failed (exit 1): no permission",
    )
  })
})

describe("the build retry after a network error (v1.0)", () => {
  it("names the network error and its host in the build output", () => {
    expect(networkErrorIn("  ⨯ download failed\nError: getaddrinfo ENOTFOUND github.com\n")).toBe("ENOTFOUND github.com")
    expect(networkErrorIn("getaddrinfo EAI_AGAIN github.com.")).toBe("EAI_AGAIN github.com")
    expect(networkErrorIn("connect ETIMEDOUT 140.82.112.3:443")).toBe("ETIMEDOUT 140.82.112.3:443")
    expect(networkErrorIn("ETIMEDOUT")).toBe("ETIMEDOUT")
    expect(networkErrorIn("ENOENT: no such file or directory")).toBeNull()
    expect(networkErrorIn("error TS1005: ';' expected.")).toBeNull()
  })

  it("retries one time, only after a network error, never after a timeout or a stop", () => {
    const failed = { code: 42, timedOut: false, interrupted: false, output: "getaddrinfo ENOTFOUND github.com", attempt: 1 }
    expect(buildRetryReason(failed)).toBe("ENOTFOUND github.com")
    expect(buildRetryReason({ ...failed, attempt: 2 })).toBeNull()
    expect(buildRetryReason({ ...failed, code: 0 })).toBeNull()
    expect(buildRetryReason({ ...failed, timedOut: true })).toBeNull()
    expect(buildRetryReason({ ...failed, interrupted: true })).toBeNull()
    expect(buildRetryReason({ ...failed, output: "error TS1005" })).toBeNull()
  })
})

describe("the Google OAuth client file of File storage (Unit 26B)", () => {
  it("reads only the two values of the .env text", () => {
    expect(oauthClientFromEnvText("X_EDITOR_DRIVE=0\nX_EDITOR_GOOGLE_CLIENT_ID=id-1\nX_EDITOR_GOOGLE_CLIENT_SECRET=secret-1\n")).toEqual({ clientId: "id-1", clientSecret: "secret-1" })
    expect(oauthClientFromEnvText("X_EDITOR_GOOGLE_CLIENT_ID=id-1\n")).toBeNull()
    expect(oauthClientFromEnvText("")).toBeNull()
  })

  it("writes the JSON of the desktop app, and the folder of the app user data or of --dest", () => {
    expect(buildOAuthClientJson({ clientId: "a", clientSecret: "b" })).toBe('{"client_id":"a","client_secret":"b"}\n')
    expect(oauthClientDirExpr({ platform: "mac", dest: null })).toBe(`"$HOME"'/Library/Application Support/@x-editor/desktop'`)
    expect(oauthClientDirExpr({ platform: "linux", dest: null })).toBe(`"\${XDG_CONFIG_HOME:-$HOME/.config}"'/@x-editor/desktop'`)
    expect(oauthClientDirExpr({ platform: "linux", dest: "/tmp/xe-install-test/" })).toBe("'/tmp/xe-install-test/x-editor-user-data'")
    expect(oauthClientDirExpr({ platform: "mac", dest: "~/Apps-test" })).toBe(`"$HOME"'/Apps-test/x-editor-user-data'`)
  })

  it("writes the file from stdin with mode 600 and prints no value, in a real shell", () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "x-editor-oauth-client-script-"))
    try {
      const json = buildOAuthClientJson({ clientId: "id-1", clientSecret: "secret-1" })
      const script = buildOAuthClientInstallScript({ dirExpr: `'${dir}/user data'` })
      expect(script).not.toContain("secret-1")
      const result = spawnSync("bash", ["-c", script], { input: json, encoding: "utf-8" })
      expect(result.status).toBe(0)
      expect(result.stdout).not.toContain("secret-1")
      const file = path.join(dir, "user data", "google-oauth-client.json")
      expect(readFileSync(file, "utf-8")).toBe(json)
      const values = Object.fromEntries(result.stdout.trim().split("\n").map((line) => [line.slice(0, line.indexOf("=")), line.slice(line.indexOf("=") + 1)]))
      expect(evaluateOAuthClientInstall(values, Buffer.byteLength(json))).toMatchObject({ check: OAUTH_CLIENT_CHECK, status: "PASS" })
      expect(existsSync(`${file}.installing`)).toBe(false)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it("fails the row for a wrong mode, a wrong size, or a missing key", () => {
    const good = { OAUTH_CLIENT_STEP: "1", OAUTH_CLIENT_FILE: "/x/google-oauth-client.json", OAUTH_CLIENT_MODE: "600", OAUTH_CLIENT_BYTES: "40", OAUTH_CLIENT_HAS_ID: "1", OAUTH_CLIENT_HAS_SECRET: "1" }
    expect(evaluateOAuthClientInstall(good, 40).status).toBe("PASS")
    expect(evaluateOAuthClientInstall({ ...good, OAUTH_CLIENT_MODE: "644" }, 40).status).toBe("FAIL")
    expect(evaluateOAuthClientInstall(good, 41).status).toBe("FAIL")
    expect(evaluateOAuthClientInstall({ ...good, OAUTH_CLIENT_HAS_SECRET: "0" }, 40).status).toBe("FAIL")
  })
})

describe("a running app and --dest (Unit 26B)", () => {
  const mac = { pid: 1, command: "/Applications/x-editor.app/Contents/MacOS/x-editor" }
  const linux = { pid: 2, command: "/tmp/.mount_x-editAB/x-editor --no-sandbox" }

  it("reads the running AppImage files", () => {
    expect(parseRunningAppImages("RUNNING_PROBE=1\nRUNNING=2 /tmp/.mount_x/x-editor\nRUNNING_APPIMAGE_FILE=/home/u/Applications/x-editor.AppImage\n")).toEqual(["/home/u/Applications/x-editor.AppImage"])
  })

  it("keeps every running app as a block with no --dest", () => {
    expect(blockingRunning([mac, linux], null, ["/home/u/Applications/x-editor.AppImage"])).toEqual([mac, linux])
  })

  it("lets a test install go on next to the real app, and blocks an app inside the test folder or an app of no known file", () => {
    expect(blockingRunning([mac], "/tmp/xe-install-test", [])).toEqual([])
    expect(blockingRunning([{ pid: 3, command: "/tmp/xe-install-test/x-editor.app/Contents/MacOS/x-editor" }], "/tmp/xe-install-test/", [])).toHaveLength(1)
    expect(blockingRunning([linux], "/tmp/xe-install-test", ["/home/u/Applications/x-editor.AppImage"])).toEqual([])
    expect(blockingRunning([linux], "/tmp/xe-install-test", ["/tmp/xe-install-test/x-editor.AppImage"])).toEqual([linux])
    expect(blockingRunning([linux], "/tmp/xe-install-test", [])).toEqual([linux])
    expect(blockingRunning([linux], "~/Apps-test", ["/home/u/Apps-test/x-editor.AppImage"])).toEqual([linux])
  })

  it("names the running app in the decision with --dest, and still skips with no --dest", () => {
    expect(decideRunningAction({ host: "my-mini", running: [mac], restart: false, dest: "/tmp/t" })).toMatchObject({ action: "proceed" })
    expect(decideRunningAction({ host: "my-mini", running: [mac], restart: false, dest: "/tmp/t" }).message).toMatch(/outside the --dest folder/)
    expect(decideRunningAction({ host: "my-mini", running: [mac], restart: false }).action).toBe("skip")
  })
})

// Unit 26C-1: install-fleet keeps the certificate folder of the iPad web app
// (`<userData>/ipad-tls/`). The install replaces the app only, and writes
// one file into the user data folder.
describe("the certificate folder of the iPad web app (Unit 26C-1)", () => {
  it("names no ipad-tls folder and removes nothing in the user data folder in any install script", () => {
    for (const unameS of ["Darwin", "Linux"]) {
      const plan = installPlan({ unameS, dest: null })
      if (!plan) throw new Error("no plan")
      const scripts = [
        buildInstallScript({ plan, builtPath: "/tmp/x-editor-install.abc/repo/release/x", iconSource: "/tmp/x-editor-install.abc/icon.png" }),
        buildInstallCleanupScript({ tmp: "/tmp/x-editor-install.abc", targetExpr: plan.targetExpr }),
        buildOAuthClientInstallScript({ dirExpr: oauthClientDirExpr({ platform: plan.platform, dest: null }) }),
      ]
      for (const script of scripts) {
        expect(script).not.toContain("ipad-tls")
        for (const line of script.split("\n").filter((text) => /\brm\b/.test(text))) {
          expect(line).not.toMatch(/Application Support|\.config|\$DIR|@x-editor/)
        }
      }
    }
  })

  it("keeps cert.pem, key.pem, and ca.pem when the client file goes into the same user data folder, in a real shell", () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "x-editor-keep-ipad-tls-"))
    try {
      const userData = path.join(dir, "user data")
      mkdirSync(path.join(userData, "ipad-tls"), { recursive: true })
      for (const name of ["cert.pem", "key.pem", "ca.pem"]) writeFileSync(path.join(userData, "ipad-tls", name), `${name} text`, { mode: 0o600 })
      const result = spawnSync("bash", ["-c", buildOAuthClientInstallScript({ dirExpr: `'${userData}'` })], { input: buildOAuthClientJson({ clientId: "a", clientSecret: "b" }), encoding: "utf-8" })
      expect(result.status).toBe(0)
      expect(readdirSync(path.join(userData, "ipad-tls")).sort()).toEqual(["ca.pem", "cert.pem", "key.pem"])
      for (const name of ["cert.pem", "key.pem", "ca.pem"]) expect(readFileSync(path.join(userData, "ipad-tls", name), "utf-8")).toBe(`${name} text`)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

// Unit 29A: the user chose "Restore GNOME Text Editor". The install keeps
// the default app for Markdown files on Ubuntu.
describe("the default app for .md files (Unit 29A)", () => {
  const GNOME = "org.gnome.TextEditor.desktop"
  let dir: string
  let bin: string
  let state: string

  beforeEach(() => {
    dir = mkdtempSync(path.join(os.tmpdir(), "x-editor-mime-default-test-"))
    bin = path.join(dir, "bin")
    mkdirSync(bin)
    state = path.join(dir, "default")
    // A fake `xdg-mime` that keeps the default in one file, so the test
    // never reads or writes the MIME defaults of this machine.
    writeFileSync(
      path.join(bin, "xdg-mime"),
      [
        "#!/bin/sh",
        'if [ "$1" = query ] && [ "$2" = default ] && [ "$3" = text/markdown ]; then [ -f "$FAKE_STATE" ] && cat "$FAKE_STATE"; exit 0; fi',
        'if [ "$1" = default ] && [ "$3" = text/markdown ]; then printf "%s\\n" "$2" > "$FAKE_STATE"; echo "$2" >> "$FAKE_STATE.writes"; exit 0; fi',
        "exit 2",
      ].join("\n"),
    )
    chmodSync(path.join(bin, "xdg-mime"), 0o755)
  })

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true })
  })

  // Runs the guard around a stand-in for the new entry and the MIME cache:
  // `after` is the default that the cache gives after the entry, or null
  // for no change. Returns the KEY=value lines, the default at the end, and
  // the writes of `xdg-mime default`.
  function guard(before: string | null, after: string | null, { restore = true, withTool = true } = {}) {
    if (before !== null) writeFileSync(state, `${before}\n`)
    const take = after === null ? ":" : `printf '%s\\n' ${JSON.stringify(after)} > "$FAKE_STATE"`
    const script = ["set -u", buildMimeDefaultBeforeScript(), take, buildMimeDefaultAfterScript({ restore })].join("\n")
    // With no tool, PATH holds only `head`, so `command -v xdg-mime` fails
    // on Ubuntu too, where /usr/bin/xdg-mime exists.
    let pathValue = `${bin}:${process.env["PATH"] ?? ""}`
    if (!withTool) {
      const only = path.join(dir, "only-head")
      mkdirSync(only)
      const head = execFileSync("sh", ["-c", "command -v head"], { encoding: "utf-8" }).trim()
      writeFileSync(path.join(only, "head"), `#!/bin/sh\nexec ${head} "$@"\n`)
      chmodSync(path.join(only, "head"), 0o755)
      pathValue = only
    }
    const result = spawnSync("/bin/bash", ["-s"], { input: script, encoding: "utf-8", env: { PATH: pathValue, FAKE_STATE: state } })
    const values = Object.fromEntries(
      result.stdout
        .split("\n")
        .filter((line) => /^[A-Z_]+=/.test(line))
        .map((line) => [line.slice(0, line.indexOf("=")), line.slice(line.indexOf("=") + 1)]),
    )
    const end = existsSync(state) ? readFileSync(state, "utf-8").trim() : ""
    const writes = existsSync(`${state}.writes`) ? readFileSync(`${state}.writes`, "utf-8").trim().split("\n") : []
    return { code: result.status, values, end, writes }
  }

  it("puts the old default back when x-editor took it, and the row passes", () => {
    const run = guard(GNOME, "x-editor.desktop")
    expect(run.code).toBe(0)
    expect(run.values).toEqual({ MIME_DEFAULT_BEFORE: GNOME, MIME_DEFAULT_AFTER: "x-editor.desktop", MIME_DEFAULT_RESTORED: GNOME, MIME_DEFAULT_FINAL: GNOME })
    expect(run.end).toBe(GNOME)
    expect(run.writes).toEqual([GNOME])
    expect(evaluateMimeDefault(run.values)).toEqual({
      check: MIME_DEFAULT_CHECK,
      status: "PASS",
      evidence: `default for text/markdown before ${GNOME}, after the install x-editor.desktop, put back with xdg-mime default ${GNOME} text/markdown, now ${GNOME}.`,
    })
  })

  it("writes nothing when the default stays another app", () => {
    const run = guard(GNOME, null)
    expect(run.values).toEqual({ MIME_DEFAULT_BEFORE: GNOME, MIME_DEFAULT_AFTER: GNOME })
    expect(run.writes).toEqual([])
    expect(evaluateMimeDefault(run.values).status).toBe("PASS")
  })

  it("writes no default when no app was the default before, and the row is a WARN", () => {
    const run = guard(null, "x-editor.desktop")
    expect(run.values).toEqual({ MIME_DEFAULT_BEFORE: "", MIME_DEFAULT_AFTER: "x-editor.desktop" })
    expect(run.writes).toEqual([])
    const row = evaluateMimeDefault(run.values)
    expect(row.status).toBe("WARN")
    expect(row.evidence).toMatch(/^WARN: default for text\/markdown before \(none\), after the install x-editor\.desktop\. No app was the default before, so the install wrote no default/)
  })

  it("keeps x-editor when the user chose it before", () => {
    const run = guard("x-editor.desktop", null)
    expect(run.writes).toEqual([])
    expect(evaluateMimeDefault(run.values).status).toBe("PASS")
  })

  it("only reads with --dest, even when the default changed", () => {
    const run = guard(GNOME, "x-editor.desktop", { restore: false })
    expect(run.values).toEqual({ MIME_DEFAULT_BEFORE: GNOME, MIME_DEFAULT_AFTER: "x-editor.desktop", MIME_DEFAULT_READ_ONLY: "yes" })
    expect(run.writes).toEqual([])
    expect(evaluateMimeDefault(run.values).status).toBe("FAIL")
  })

  it("skips the row with the reason when the machine has no xdg-mime", () => {
    const run = guard(GNOME, null, { withTool: false })
    expect(run.code).toBe(0)
    expect(run.values).toEqual({ MIME_DEFAULT_TOOL: "missing" })
    const row = evaluateMimeDefault(run.values)
    expect(row.status).toBe("SKIP")
    expect(row.evidence).toContain("xdg-mime is not installed on this machine")
  })

  it("fails the row when the restore fails, or when a line is missing", () => {
    expect(evaluateMimeDefault({ MIME_DEFAULT_BEFORE: GNOME, MIME_DEFAULT_AFTER: "x-editor.desktop", MIME_DEFAULT_RESTORED: "failed" }).status).toBe("FAIL")
    expect(evaluateMimeDefault({ MIME_DEFAULT_BEFORE: GNOME }).evidence).toBe("no MIME_DEFAULT_AFTER line from the install script")
    expect(evaluateMimeDefault({}).status).toBe("FAIL")
  })

  it("reads the default before the new entry and checks it after the MIME cache, and writes it only with no --dest", () => {
    const user = installPlan({ unameS: "Linux", dest: null })
    const test = installPlan({ unameS: "Linux", dest: "/tmp/t" })
    if (!user || !test) throw new Error("no plan")
    expect(user.desktopEntry?.restoreDefault).toBe(true)
    expect(test.desktopEntry?.restoreDefault).toBe(false)
    const script = buildInstallScript({ plan: user, builtPath: "/tmp/b/x.AppImage", iconSource: "/tmp/b/icon.png" })
    const beforeAt = script.indexOf("MIME_DEFAULT_BEFORE=")
    const entryAt = script.indexOf('> "$ENTRY_FILE.installing"')
    const cacheAt = script.indexOf("update-desktop-database ")
    const afterAt = script.indexOf("MIME_DEFAULT_AFTER=")
    expect(beforeAt).toBeGreaterThan(0)
    expect(beforeAt).toBeLessThan(entryAt)
    expect(cacheAt).toBeLessThan(afterAt)
    expect(script).toContain('xdg-mime default "$MIME_BEFORE" text/markdown')
    const testScript = buildInstallScript({ plan: test, builtPath: "/tmp/b/x.AppImage", iconSource: "/tmp/b/icon.png" })
    expect(testScript).toContain("xdg-mime query default text/markdown")
    expect(testScript).not.toContain("xdg-mime default ")
    execFileSync("bash", ["-n"], { input: script })
  })
})

