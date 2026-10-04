import { execFileSync, spawnSync } from "node:child_process"
import { describe, expect, it } from "vitest"
// Relative path, not a package name: `scripts/lib/appimage-core.mjs` is not
// part of any workspace package, the same reason as `fleet-core.test.ts`.
import {
  APPIMAGE_REMOTE_DEPENDENCIES,
  buildAppEnvironment,
  buildAppimageCleanupScript,
  buildBuildScript,
  buildLaunchArgs,
  buildLaunchProbeScript,
  buildLaunchScript,
  buildTypingEvents,
  decideLaunchMode,
  decideSandbox,
  describeConsoleError,
  describeErrorSource,
  errorContextId,
  errorScriptUrl,
  formatErrorWithSource,
  evaluateAsar,
  evaluateDesktopEntry,
  evaluateHubPort,
  evaluateIcon,
  evaluateLaunchModeProof,
  evaluateMountGone,
  evaluateProbe,
  evaluateQuit,
  findBuildError,
  findPackagingWarnings,
  findPageTarget,
  formatMegabytes,
  isPackagedPageUrl,
  parseAppimageArgs,
  parseArtifactLines,
  parseDesktopEntry,
  parseProbeArgs,
  parseProbeLine,
  parseSecretFiles,
  PROBE_RESULT_PREFIX,
  shellQuote,
  type ProbeResult,
} from "../../../scripts/lib/appimage-core.mjs"
import { createHostTracker } from "../../../scripts/lib/fleet-core.mjs"

// Round 22, Unit 22E: the pure parts of `scripts/verify-appimage.mjs` and
// `scripts/appimage-cdp-probe.mjs`.
describe("parseAppimageArgs", () => {
  it("uses my-linux and no log folder by default", () => {
    expect(parseAppimageArgs([])).toEqual({ ok: true, args: { host: "my-linux", out: null, screenshotOut: null, help: false } })
  })

  it("reads each option in both the spaced and the = form", () => {
    expect(parseAppimageArgs(["--host", "box-2", "--out=/tmp/logs", "--screenshot-out", "/tmp/a.png"])).toEqual({
      ok: true,
      args: { host: "box-2", out: "/tmp/logs", screenshotOut: "/tmp/a.png", help: false },
    })
    expect(parseAppimageArgs(["-h"])).toMatchObject({ ok: true, args: { help: true } })
  })

  it("refuses an unknown option, a missing value, a bad host name, and the local name", () => {
    expect(parseAppimageArgs(["--hosts", "x"])).toEqual({ ok: false, error: 'Unknown option "--hosts".' })
    expect(parseAppimageArgs(["--host"])).toMatchObject({ ok: false })
    expect(parseAppimageArgs(["--out", "--help"])).toMatchObject({ ok: false })
    expect(parseAppimageArgs(["--host", "a b"])).toMatchObject({ ok: false })
    expect(parseAppimageArgs(["--host", "local"])).toMatchObject({ ok: false })
  })
})

describe("phase order", () => {
  it("runs the launch only after the build and the session passed", () => {
    const tracker = createHostTracker("u", APPIMAGE_REMOTE_DEPENDENCIES)
    tracker.record("preflight", "PASS")
    tracker.record("session", "FAIL")
    tracker.record("sync", "PASS")
    tracker.record("install", "PASS")
    tracker.record("build", "PASS")
    expect(tracker.blockedReason("launch")).toBe("skipped: the session phase failed on u")
    expect(tracker.blockedReason("build")).toBeNull()
  })
})

describe("decideLaunchMode", () => {
  it("mounts with FUSE only when libfuse.so.2, /dev/fuse, and fusermount are all present", () => {
    expect(decideLaunchMode({ libfuse2: true, fuseDevice: true, fusermount: true }).mode).toBe("fuse")
  })

  it("runs extract-and-run and names what is missing otherwise", () => {
    const decision = decideLaunchMode({ libfuse2: false, fuseDevice: true, fusermount: true })
    expect(decision.mode).toBe("extract-and-run")
    expect(decision.reason).toContain("libfuse.so.2 (package libfuse2t64) missing")
    expect(decision.reason).toContain("APPIMAGE_EXTRACT_AND_RUN=1")
  })
})

describe("decideSandbox", () => {
  it("keeps the sandbox when unprivileged user namespaces work", () => {
    expect(decideSandbox({ usernsRestrict: "0", usernsWorks: true, sandboxMode: "755", sandboxOwner: "me" }).noSandbox).toBe(false)
  })

  it("keeps the sandbox when chrome-sandbox is SUID root", () => {
    expect(decideSandbox({ usernsRestrict: "1", usernsWorks: false, sandboxMode: "4755", sandboxOwner: "root" }).noSandbox).toBe(false)
  })

  it("passes --no-sandbox, with the reason, when neither sandbox route works", () => {
    const decision = decideSandbox({ usernsRestrict: "1", usernsWorks: false, sandboxMode: "755", sandboxOwner: "you" })
    expect(decision.noSandbox).toBe(true)
    expect(decision.reason).toContain("apparmor_restrict_unprivileged_userns=1")
    expect(decision.reason).toContain("mode 755, owner you")
    expect(decision.reason).toContain("never sets this flag")
    // A SUID bit with another owner is not a working helper.
    expect(decideSandbox({ usernsRestrict: "1", usernsWorks: false, sandboxMode: "4755", sandboxOwner: "you" }).noSandbox).toBe(true)
    expect(decideSandbox({ usernsRestrict: "1", usernsWorks: false, sandboxMode: null, sandboxOwner: null }).reason).toContain("was not found")
  })
})

describe("build output", () => {
  it("reads the file name, the size, and the SHA-256 of the AppImage", () => {
    const sha = "a".repeat(64)
    expect(parseArtifactLines({ ARTIFACT_PATH: "/t/x.AppImage", ARTIFACT_NAME: "x.AppImage", ARTIFACT_BYTES: "131459360", ARTIFACT_SHA256: sha })).toEqual({
      path: "/t/x.AppImage",
      name: "x.AppImage",
      bytes: 131459360,
      sha256: sha,
    })
    expect(parseArtifactLines({ ARTIFACT_SHA256: "not-a-hash" })).toEqual({ path: null, name: null, bytes: null, sha256: null })
    expect(formatMegabytes(131459360)).toBe("131.5 MB")
  })

  it("names the electron-builder error line first, then a TypeScript or Vite error", () => {
    expect(findBuildError("• building\n  ⨯ executableName contains characters\nError: other")).toBe("⨯ executableName contains characters")
    expect(findBuildError("src/a.ts(1,1): error TS2322: bad")).toBe("src/a.ts(1,1): error TS2322: bad")
    expect(findBuildError("all fine")).toBeNull()
  })

  it("reads the names of secret files, never their content", () => {
    expect(parseSecretFiles("ARTIFACT_NAME=x\nSECRET_FILE=release/linux-unpacked/.env\nSECRET_FILE=app.asar:/a/google-token.json\n")).toEqual([
      "release/linux-unpacked/.env",
      "app.asar:/a/google-token.json",
    ])
  })

  it("builds the editor, then the desktop, then the AppImage, and publishes nothing", () => {
    const script = buildBuildScript({ repo: "/tmp/x-editor-appimage.ab/repo" })
    const order = ["pnpm --filter @x-editor/editor build", "pnpm --filter @x-editor/desktop build", "pnpm exec electron-builder --linux AppImage --x64 --publish never", "sha256sum"]
    const positions = order.map((part) => script.indexOf(part))
    expect(positions.every((position) => position >= 0)).toBe(true)
    expect([...positions].sort((a, b) => a - b)).toEqual(positions)
    expect(script).toContain("cd '/tmp/x-editor-appimage.ab/repo' || exit 13")
    // Only file names reach the log.
    expect(script).not.toMatch(/cat .*\.env|cat .*google-token/)
  })

  it("writes a build script that bash can parse", () => {
    execFileSync("bash", ["-n"], { input: buildBuildScript({ repo: "/tmp/r" }) })
  })
})

describe("launch", () => {
  it("passes a temporary profile, the DevTools port, and --no-sandbox only when asked", () => {
    expect(buildLaunchArgs({ userDataDir: "/t/profile", cdpPort: 40001, noSandbox: false })).toEqual(["--user-data-dir=/t/profile", "--remote-debugging-port=40001"])
    expect(buildLaunchArgs({ userDataDir: "/t/profile", cdpPort: 40001, noSandbox: true })).toContain("--no-sandbox")
  })

  it("keeps Google Drive off, puts every folder in the run folder, and never uses port 17017", () => {
    const environment = buildAppEnvironment({ tmp: "/t", hubPort: 40002, extractAndRun: true })
    expect(environment).toEqual({
      X_EDITOR_DRIVE: "0",
      X_EDITOR_HUB_PORT: "40002",
      X_EDITOR_HUB_DATA_DIR: "/t/hub-data",
      XDG_CONFIG_HOME: "/t/config",
      TMPDIR: "/t/run",
      APPIMAGE_EXTRACT_AND_RUN: "1",
    })
    expect(buildAppEnvironment({ tmp: "/t", hubPort: 40002, extractAndRun: false })).not.toHaveProperty("APPIMAGE_EXTRACT_AND_RUN")
    expect(Object.values(environment)).not.toContain("17017")
  })

  it("starts the app in a session of its own, checks it, closes the window, and waits for the exit", () => {
    const script = buildLaunchScript({
      tmp: "/tmp/x-editor-appimage.ab",
      appImage: "/tmp/x-editor-appimage.ab/repo/packages/desktop/release/x-editor-0.1.0.AppImage",
      guiExports: "export DISPLAY=':0'",
      environment: buildAppEnvironment({ tmp: "/tmp/x-editor-appimage.ab", hubPort: 40002, extractAndRun: true }),
      launchArgs: buildLaunchArgs({ userDataDir: "/tmp/x-editor-appimage.ab/profile", cdpPort: 40001, noSandbox: true }),
      cdpPort: 40001,
      probeArgs: ["--package-root", "/tmp/x-editor-appimage.ab/run", "--screenshot", "/tmp/x-editor-appimage.ab/window.png"],
    })
    expect(script).toContain("setsid '/tmp/x-editor-appimage.ab/repo/packages/desktop/release/x-editor-0.1.0.AppImage' '--user-data-dir=/tmp/x-editor-appimage.ab/profile' '--remote-debugging-port=40001' '--no-sandbox'")
    expect(script).toContain("export X_EDITOR_DRIVE='0'")
    expect(script).toContain("export APPIMAGE_EXTRACT_AND_RUN='1'")
    const order = ["--action check", "PORT_17017_SOCKETS", "--action quit", "EXITED_IN_TIME", "LEFTOVER_PIDS"]
    const positions = order.map((part) => script.indexOf(part))
    expect(positions.every((position) => position >= 0)).toBe(true)
    expect([...positions].sort((a, b) => a - b)).toEqual(positions)
    // 100 steps of 0.1 s: the 10 s limit.
    expect(script).toContain("for STEP in $(seq 1 100)")
    execFileSync("bash", ["-n"], { input: script })
  })

  it("writes a probe script that bash can parse and that finds two ports other than 17017", () => {
    const script = buildLaunchProbeScript({ tmp: "/tmp/x-editor-appimage.ab", appImage: "/tmp/x.AppImage" })
    expect(script).toContain("--appimage-extract chrome-sandbox")
    expect(script).toContain("unshare --user --map-root-user true")
    expect(script).toContain("while(a===17017)")
    execFileSync("bash", ["-n"], { input: script })
  })
})

describe("cleanup", () => {
  it("removes only a folder of this check and stops only the processes of the run", () => {
    const script = buildAppimageCleanupScript({ tmp: "/tmp/x-editor-appimage.ab12" })
    expect(script).toContain("TMP='/tmp/x-editor-appimage.ab12'")
    expect(script).toContain('case "$TMP" in /tmp/x-editor-appimage.*)')
    expect(script).toContain('pkill -KILL -f -- "$TMP/"')
    expect(script).toContain('rm -rf "$TMP"')
    expect(script).not.toMatch(/pkill .*electron|killall/)
    execFileSync("bash", ["-n"], { input: script })
  })

  it("refuses to remove any other folder", () => {
    const result = spawnSync("bash", ["-c", `${buildAppimageCleanupScript({ tmp: "/home/someone" })}\necho NOT_REACHED`], { encoding: "utf-8" })
    expect(result.status).toBe(3)
    expect(result.stdout).toContain("REFUSED=")
    expect(result.stdout).not.toContain("NOT_REACHED")
  })
})

describe("probe helpers", () => {
  it("reads the probe options and refuses port 17017", () => {
    expect(parseProbeArgs(["--port", "40001", "--action", "check", "--package-root", "/t/run", "--screenshot", "/t/w.png"])).toMatchObject({ ok: true, args: { port: 40001, action: "check" } })
    expect(parseProbeArgs(["--port", "40001", "--action", "quit"])).toMatchObject({ ok: true })
    // Unit 25A: the launch check of install-fleet needs no screenshot.
    expect(parseProbeArgs(["--port", "40001", "--action", "launch"])).toMatchObject({ ok: true, args: { action: "launch" } })
    expect(parseProbeArgs(["--port", "17017", "--action", "quit"])).toMatchObject({ ok: false })
    expect(parseProbeArgs(["--port", "40001", "--action", "check"])).toMatchObject({ ok: false })
    expect(parseProbeArgs(["--port", "40001", "--action", "stop"])).toMatchObject({ ok: false })
    expect(parseProbeArgs(["--bogus", "1"])).toMatchObject({ ok: false })
  })

  it("picks the app window, not a DevTools window or a worker", () => {
    const page = { type: "page", url: "file:///t/index.html", webSocketDebuggerUrl: "ws://127.0.0.1:1/devtools/page/A" }
    expect(findPageTarget([{ type: "service_worker", url: "x", webSocketDebuggerUrl: "ws://w" }, { type: "page", url: "devtools://devtools/x", webSocketDebuggerUrl: "ws://d" }, page])).toBe(page)
    expect(findPageTarget([])).toBeNull()
    expect(findPageTarget("not a list")).toBeNull()
  })

  it("types one key down and one key up for each character", () => {
    expect(buildTypingEvents("hé")).toEqual([
      { type: "keyDown", key: "h", text: "h", unmodifiedText: "h" },
      { type: "keyUp", key: "h" },
      { type: "keyDown", key: "é", text: "é", unmodifiedText: "é" },
      { type: "keyUp", key: "é" },
    ])
  })

  it("describes console errors, exceptions, and error log entries, and ignores the rest", () => {
    expect(describeConsoleError("Runtime.consoleAPICalled", { type: "error", args: [{ value: "boom" }, { description: "Error: x" }] })).toBe("console.error: boom Error: x")
    expect(describeConsoleError("Runtime.consoleAPICalled", { type: "log", args: [{ value: "fine" }] })).toBeNull()
    expect(describeConsoleError("Runtime.exceptionThrown", { exceptionDetails: { exception: { description: "TypeError: y" } } })).toBe("exception: TypeError: y")
    expect(describeConsoleError("Log.entryAdded", { entry: { level: "error", source: "network", text: "404", url: "file:///a" } })).toBe("log network: 404 (file:///a)")
    expect(describeConsoleError("Log.entryAdded", { entry: { level: "warning", source: "other", text: "w" } })).toBeNull()
  })

  // Unit 24A, Q1: the source of each console error.
  it("reads the context id and the script URL of an error event", () => {
    const consoleCall = { type: "error", executionContextId: 7, stackTrace: { callFrames: [{ url: "" }, { url: "node:electron/js2c/sandbox_bundle" }] } }
    expect(errorContextId("Runtime.consoleAPICalled", consoleCall)).toBe(7)
    expect(errorScriptUrl("Runtime.consoleAPICalled", consoleCall)).toBe("node:electron/js2c/sandbox_bundle")
    const exception = { exceptionDetails: { executionContextId: 3, url: "file:///app/index.js" } }
    expect(errorContextId("Runtime.exceptionThrown", exception)).toBe(3)
    expect(errorScriptUrl("Runtime.exceptionThrown", exception)).toBe("file:///app/index.js")
    expect(errorContextId("Log.entryAdded", { entry: { url: "file:///a" } })).toBeNull()
    expect(errorScriptUrl("Log.entryAdded", { entry: { url: "file:///a" } })).toBe("file:///a")
    expect(errorScriptUrl("Runtime.consoleAPICalled", { type: "error" })).toBeNull()
  })

  it("names the frame type and the page address of an error", () => {
    const frames = { main: { url: "file:///run/resources/editor/index.html", parentId: null }, child: { url: "about:blank", parentId: "main" } }
    const mainWorld = { id: 1, origin: "file://", name: "", auxData: { frameId: "main", isDefault: true, type: "default" } }
    expect(describeErrorSource({ target: null, context: mainWorld, frames, mainFrameId: "main" })).toEqual({ frameType: "main frame", pageUrl: "file:///run/resources/editor/index.html" })
    const isolated = { id: 2, origin: "", name: "Electron Isolated Context", auxData: { frameId: "main", isDefault: false, type: "isolated" } }
    expect(describeErrorSource({ target: null, context: isolated, frames, mainFrameId: "main" }).frameType).toBe('main frame, isolated world "Electron Isolated Context"')
    const iframe = { id: 3, origin: "null", name: "", auxData: { frameId: "child", isDefault: true, type: "default" } }
    expect(describeErrorSource({ target: null, context: iframe, frames, mainFrameId: "main" })).toEqual({ frameType: "iframe", pageUrl: "about:blank" })
    expect(describeErrorSource({ target: { type: "worker", url: "file:///w.js" }, context: null, frames, mainFrameId: "main" })).toEqual({ frameType: "worker", pageUrl: "file:///w.js" })
    // Unit 24A, Q1: the FUSE-only error came from such a frame, with the origin "://".
    const dropped = { id: 4, origin: "://", name: "Electron Isolated Context", auxData: { frameId: "gone", isDefault: false, type: "isolated" } }
    expect(describeErrorSource({ target: null, context: dropped, frames, mainFrameId: "main" })).toEqual({
      frameType: 'frame gone, not in the frame tree (it never navigated), isolated world "Electron Isolated Context"',
      pageUrl: "://",
    })
    const newMain = { id: 5, origin: "file://", name: "", auxData: { frameId: "next", isDefault: true, type: "default" } }
    expect(describeErrorSource({ target: null, context: newMain, frames: { ...frames, next: { url: "file:///n", parentId: null } }, mainFrameId: "main" }).frameType).toBe("main frame of a new navigation")
    expect(describeErrorSource({ target: null, context: null, contextId: 9, frames, mainFrameId: "main" }).frameType).toContain("execution context 9 was never reported")
    expect(describeErrorSource({ target: null, context: null, frames, mainFrameId: "main" })).toEqual({
      frameType: "unknown (no execution context in the event)",
      pageUrl: "file:///run/resources/editor/index.html",
    })
    expect(formatErrorWithSource("console.error: x", { frameType: "main frame", pageUrl: "file:///p" }, "file:///s.js")).toBe("console.error: x [frame: main frame; page: file:///p; script: file:///s.js]")
    expect(formatErrorWithSource("console.error: x", { frameType: "worker", pageUrl: "file:///w" }, null)).toBe("console.error: x [frame: worker; page: file:///w]")
  })

  it("accepts only the editor index.html inside the package as the page URL", () => {
    const root = "/tmp/x-editor-appimage.ab/run"
    expect(isPackagedPageUrl(`file://${root}/appimage_extracted_1/resources/editor/index.html?room=r`, root)).toBe(true)
    expect(isPackagedPageUrl("http://localhost:5173/", root)).toBe(false)
    expect(isPackagedPageUrl("file:///home/me/x-editor/packages/editor/dist/index.html", root)).toBe(false)
    expect(isPackagedPageUrl(`file://${root}/other.html`, root)).toBe(false)
    expect(isPackagedPageUrl("not a url", root)).toBe(false)
    expect(isPackagedPageUrl(`file://${root}/a/resources/editor/index.html`, "")).toBe(false)
  })

  it("parses the last probe result line and ignores a broken one", () => {
    expect(parseProbeLine(`x\n${PROBE_RESULT_PREFIX}{"ok":true,"title":"a"}\n`)).toEqual({ ok: true, title: "a" })
    expect(parseProbeLine(`${PROBE_RESULT_PREFIX}{broken`)).toBeNull()
    expect(parseProbeLine("nothing")).toBeNull()
  })

  it("quotes a value with a single quote for the shell", () => {
    expect(shellQuote("it's")).toBe("'it'\\''s'")
  })
})

describe("evaluateProbe", () => {
  const root = "/tmp/x-editor-appimage.ab/run"
  const good: ProbeResult = {
    ok: true,
    title: "Untitled - x-editor",
    href: `file://${root}/appimage_extracted_1/resources/editor/index.html?room=r`,
    milkdown: true,
    typed: { text: "hello", found: true },
    bridge: { present: true, writeOk: true, roundTrip: true, restored: true },
    consoleErrors: [],
    screenshotBytes: 2048,
  }

  it("passes every row for a good result", () => {
    const rows = evaluateProbe(good, { packageRoot: root })
    expect(rows).toHaveLength(6)
    expect(rows.every((entry) => entry.status === "PASS")).toBe(true)
  })

  it("fails the row of each broken part, and only that row", () => {
    const rows = evaluateProbe({ ...good, title: "Untitled", consoleErrors: ["console.error: boom"], href: "http://localhost:5173/" }, { packageRoot: root })
    expect(rows.map((entry) => entry.status)).toEqual(["FAIL", "PASS", "PASS", "FAIL", "FAIL", "PASS"])
    expect(rows[4]?.evidence).toContain("boom")
  })

  it("fails every row, with the stage, when the probe could not connect or printed nothing", () => {
    const rows = evaluateProbe({ ok: false, stage: "connect", error: "no app window" }, { packageRoot: root })
    expect(rows.every((entry) => entry.status === "FAIL" && entry.evidence.includes("no app window"))).toBe(true)
    expect(evaluateProbe(null, { packageRoot: root }).every((entry) => entry.evidence === "the probe printed no result line")).toBe(true)
  })
})

describe("evaluateQuit and evaluateHubPort", () => {
  it("passes a quit within 10 s with no process left", () => {
    expect(evaluateQuit({ PROBE_QUIT_EXIT: "0", EXITED_IN_TIME: "yes", EXIT_WAIT_MS: "1521", EXIT_CODE: "0", LEFTOVER_PIDS: "" }).status).toBe("PASS")
  })

  it("fails a late quit, a leftover process, or a failed close request", () => {
    expect(evaluateQuit({ PROBE_QUIT_EXIT: "0", EXITED_IN_TIME: "no", EXIT_WAIT_MS: "10050", LEFTOVER_PIDS: "" }).status).toBe("FAIL")
    expect(evaluateQuit({ PROBE_QUIT_EXIT: "0", EXITED_IN_TIME: "yes", EXIT_WAIT_MS: "900", LEFTOVER_PIDS: "4242 " }).evidence).toContain("4242")
    expect(evaluateQuit({ PROBE_QUIT_EXIT: "0", EXITED_IN_TIME: "yes", EXIT_WAIT_MS: "900", LEFTOVER_PIDS: "4242" }).status).toBe("FAIL")
    expect(evaluateQuit({ PROBE_QUIT_EXIT: "1", EXITED_IN_TIME: "yes", EXIT_WAIT_MS: "900", LEFTOVER_PIDS: "" }).status).toBe("FAIL")
  })

  it("fails when any TCP socket used port 17017", () => {
    expect(evaluateHubPort({ PORT_17017_SOCKETS: "0", LISTEN_BY_APP: "udp:0.0.0.0:21027" }, "Offline")).toMatchObject({ status: "PASS" })
    expect(evaluateHubPort({ PORT_17017_SOCKETS: "1" }, "Synced").status).toBe("FAIL")
    expect(evaluateHubPort({}, null).status).toBe("FAIL")
    // Unit 26B: a connection of another program on the machine does not count.
    const other = evaluateHubPort({ PORT_17017_SOCKETS: "0", PORT_17017_ALL_SOCKETS: "2" }, "Offline")
    expect(other.status).toBe("PASS")
    expect(other.evidence).toMatch(/^0 TCP sockets of the app on port 17017 \(2 on the machine, other programs included\)/)
  })
})

// Unit 23A: the proof of the launch mode, both branches, and the checks of
// the desktop entry, the icon, and the build warnings.
describe("evaluateLaunchModeProof and evaluateMountGone", () => {
  const fuseRunning = {
    APPDIR_OF_APP: "/tmp/x-editor-appimage.ab/run/.mount_x-editAbC123",
    APPDIR_FSTYPE: "fuse.x-editor-0.1.0.AppImage",
    EXTRACT_ENV: "0",
    APP_EXE: "/tmp/x-editor-appimage.ab/run/.mount_x-editAbC123/x-editor",
  }
  const extractRunning = {
    APPDIR_OF_APP: "/tmp/x-editor-appimage.ab/run/appimage_extracted_6c08a5",
    APPDIR_FSTYPE: "",
    EXTRACT_ENV: "1",
  }

  it("passes the FUSE branch for a FUSE mount with no APPIMAGE_EXTRACT_AND_RUN", () => {
    const result = evaluateLaunchModeProof(fuseRunning, "fuse")
    expect(result.status).toBe("PASS")
    expect(result.evidence).toContain("mount type fuse.x-editor-0.1.0.AppImage")
  })

  it("fails the FUSE branch for an extracted folder, a missing mount, or APPIMAGE_EXTRACT_AND_RUN", () => {
    expect(evaluateLaunchModeProof(extractRunning, "fuse").status).toBe("FAIL")
    expect(evaluateLaunchModeProof({ ...fuseRunning, APPDIR_FSTYPE: "" }, "fuse").status).toBe("FAIL")
    expect(evaluateLaunchModeProof({ ...fuseRunning, EXTRACT_ENV: "1" }, "fuse").status).toBe("FAIL")
    expect(evaluateLaunchModeProof({}, "fuse").evidence).toContain("APPDIR (not found)")
  })

  it("passes the extract-and-run branch for the extracted folder, and fails it for a FUSE mount", () => {
    expect(evaluateLaunchModeProof(extractRunning, "extract-and-run").status).toBe("PASS")
    expect(evaluateLaunchModeProof(fuseRunning, "extract-and-run").status).toBe("FAIL")
  })

  it("passes the check after the quit only when no mount and no folder is left, in both branches", () => {
    const gone = { MOUNT_LEFT: "0", APPDIR_LEFT: "no", EXTRACT_LEFT: "no" }
    expect(evaluateMountGone({ ...fuseRunning, ...gone }, "fuse").status).toBe("PASS")
    expect(evaluateMountGone({ ...extractRunning, ...gone }, "extract-and-run").status).toBe("PASS")
    expect(evaluateMountGone({ ...fuseRunning, ...gone, MOUNT_LEFT: "1" }, "fuse").status).toBe("FAIL")
    expect(evaluateMountGone({ ...fuseRunning, ...gone, APPDIR_LEFT: "yes" }, "fuse").status).toBe("FAIL")
    expect(evaluateMountGone({ ...extractRunning, ...gone, EXTRACT_LEFT: "yes" }, "extract-and-run").status).toBe("FAIL")
    expect(evaluateMountGone(gone, "fuse").status).toBe("FAIL")
  })

  it("finds APPDIR from the app executable and waits for the mount to go after the quit", () => {
    const script = buildLaunchScript({
      tmp: "/tmp/x-editor-appimage.ab",
      appImage: "/tmp/x.AppImage",
      guiExports: "",
      environment: buildAppEnvironment({ tmp: "/tmp/x-editor-appimage.ab", hubPort: 40002, extractAndRun: false }),
      launchArgs: [],
      cdpPort: 40001,
      probeArgs: [],
    })
    const order = ["--action check", "APPDIR_OF_APP=", "APPDIR_FSTYPE=", "--action quit", "MOUNT_LEFT=", "APPDIR_LEFT="]
    const positions = order.map((part) => script.indexOf(part))
    expect(positions.every((position) => position >= 0)).toBe(true)
    expect([...positions].sort((a, b) => a - b)).toEqual(positions)
    expect(script).toContain('readlink "/proc/$APP_PID/exe"')
    // With extract-and-run, the app is a child of the runtime.
    expect(script).toContain("readlink -f '/tmp/x.AppImage'")
    expect(script).not.toContain("APPIMAGE_EXTRACT_AND_RUN='1'")
    execFileSync("bash", ["-n"], { input: script })
  })

  it("unmounts a leftover FUSE mount of the run before it removes the folder", () => {
    const script = buildAppimageCleanupScript({ tmp: "/tmp/x-editor-appimage.ab12" })
    expect(script.indexOf("fusermount -u")).toBeGreaterThan(-1)
    expect(script.indexOf("fusermount -u")).toBeLessThan(script.indexOf('rm -rf "$TMP"'))
    expect(script).toContain('cat "$TMP/appdir.txt"')
    execFileSync("bash", ["-n"], { input: script })
  })
})

describe("evaluateDesktopEntry, evaluateIcon, and findPackagingWarnings", () => {
  const desktopStdout = [
    "DESKTOP_FILE=x-editor.desktop",
    "DESKTOP_LINE=[Desktop Entry]",
    "DESKTOP_LINE=Name=x-editor",
    "DESKTOP_LINE=Exec=AppRun --no-sandbox %U",
    "DESKTOP_LINE=Terminal=false",
    "DESKTOP_LINE=Type=Application",
    "DESKTOP_LINE=Icon=x-editor",
    "DESKTOP_LINE=StartupWMClass=x-editor",
    "DESKTOP_LINE=Comment=Markdown editor",
    "DESKTOP_LINE=Categories=Office;",
    "DESKTOP_LINE=",
    "DESKTOP_LINE=[Desktop Action New]",
    "DESKTOP_LINE=Name=Other",
  ].join("\n")

  it("reads only the [Desktop Entry] group", () => {
    const entry = parseDesktopEntry(desktopStdout)
    expect(entry["Name"]).toBe("x-editor")
    expect(entry["Categories"]).toBe("Office;")
    expect(Object.keys(entry)).not.toContain("[Desktop Action New]")
  })

  it("passes a complete x-editor.desktop, and names each missing or wrong field", () => {
    expect(evaluateDesktopEntry("x-editor.desktop", parseDesktopEntry(desktopStdout)).status).toBe("PASS")
    const entry: Record<string, string> = { ...parseDesktopEntry(desktopStdout), StartupWMClass: "x-editor-desktop" }
    delete entry["Comment"]
    const result = evaluateDesktopEntry("x-editor-desktop.desktop", entry)
    expect(result.status).toBe("FAIL")
    expect(result.evidence).toContain("want x-editor.desktop")
    expect(result.evidence).toContain("no Comment")
    expect(result.evidence).toContain("StartupWMClass")
  })

  it("passes the committed icon at 512 x 512, and fails another icon or another size", () => {
    const sha = "b".repeat(64)
    expect(evaluateIcon({ ICON_FILE: "x-editor.png", ICON_SHA256: sha, ICON_SIZE: "512x512" }, sha).status).toBe("PASS")
    expect(evaluateIcon({ ICON_FILE: "x-editor.png", ICON_SHA256: "c".repeat(64), ICON_SIZE: "512x512" }, sha).evidence).toContain("(different)")
    expect(evaluateIcon({ ICON_SHA256: sha, ICON_SIZE: "256x256" }, sha).status).toBe("FAIL")
    expect(evaluateIcon({}, sha).status).toBe("FAIL")
  })

  it("finds the electron-builder lines about a missing desktopName, icon, or author", () => {
    const log = "  • building target=AppImage\n  • electron uses desktopName ...  reason=desktopName is not set in package.json\n  • default Electron icon is used  reason=application icon is not set\n  ⚠ author is missed in the package.json  appPackageFile=/r/packages/desktop/package.json\n"
    expect(findPackagingWarnings(log)).toHaveLength(3)
    expect(findPackagingWarnings("  • building target=AppImage\n")).toEqual([])
  })

  it("takes the desktop entry and the icon out of the image in a script that bash can parse", () => {
    const script = buildLaunchProbeScript({ tmp: "/tmp/x-editor-appimage.ab", appImage: "/tmp/x.AppImage" })
    expect(script).toContain('--appimage-extract "*.desktop"')
    expect(script).toContain('--appimage-extract ".DirIcon"')
    // `.DirIcon` links into usr/share/icons, so the link target comes out too.
    expect(script).toContain('--appimage-extract "$ICON_LINK"')
    expect(script).toContain('rm -rf "$TMP/meta"')
    execFileSync("bash", ["-n"], { input: script })
  })
})

describe("evaluateAsar", () => {
  it("names the size of app.asar, and fails when a file of the full googleapis package is in it", () => {
    const result = evaluateAsar({ ASAR_BYTES: "52000000", ASAR_GOOGLEAPIS_FILES: "1234" })
    expect(result.status).toBe("FAIL")
    expect(result.evidence).toBe("app.asar 52.0 MB (52000000 bytes), googleapis files in it=1234")
    expect(evaluateAsar({ ASAR_BYTES: "4000000", ASAR_GOOGLEAPIS_FILES: "0" }).status).toBe("PASS")
    expect(evaluateAsar({ ASAR_BYTES: "4000000" }).status).toBe("FAIL")
    expect(evaluateAsar({}).status).toBe("FAIL")
  })

  it("lists the googleapis files of app.asar in the build script", () => {
    expect(buildBuildScript({ repo: "/tmp/r" })).toContain("ASAR_GOOGLEAPIS_FILES=")
  })
})
