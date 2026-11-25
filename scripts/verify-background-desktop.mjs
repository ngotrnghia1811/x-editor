#!/usr/bin/env node
// Unit 34F: a real Electron check that a desktop test run stays in the
// background. The test app must never take the window focus of the user.
//
// What the check proves, with the test switch `X_EDITOR_TEST_BACKGROUND=1`
// (set by `backgroundEnv` of `scripts/lib/desktop-launch.mjs`):
// - macOS: the app has the activation policy "accessory" and no Dock icon.
// - The app opens its window, takes a document and a typed text, opens the
//   Settings, restores a minimized window after a second start with a .md
//   path, and starts the visual issue tool. After each step the frontmost
//   app of the user is not the test app.
// - The run asks for the front and the focus where the real app does, and a
//   log in the app (`globalThis.__xEditorBackground`) holds each request.
// - A start with no switch still calls show and focus. A hidden check reads
//   the built rule with a fake window, so no window comes to the front.
//
// How it reads the frontmost app (macOS): `lsappinfo front`. It needs no
// Automation permission, unlike `osascript` with System Events. On Ubuntu
// the frontmost rows print SKIP, and the other rows run.
//
// Safety rules of this script:
// - The app gets a fresh temporary `--user-data-dir` and a temporary folder
//   in `X_EDITOR_TEST_FOLDER_DIR`. The script refuses a folder in the real
//   ~/Documents/x-editor and never uses the real user data folder.
// - A free hub port, never 17017. Drive is off. No hub is started.
// - The script never starts an app without the switch. The break test of the
//   unit was a one-time run (see docs/development.md, "Checks").
//
// Usage: node scripts/verify-background-desktop.mjs [--skip-build]
// Prints one line per check and a RESULT line. Exit code 1 on a failure.
import { spawn, spawnSync } from "node:child_process"
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs"
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises"
import { createRequire } from "node:module"
import net from "node:net"
import os from "node:os"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { _electron } from "playwright"
import { backgroundEnv } from "./lib/desktop-launch.mjs"
import { appsOfExecutable, frontmostSupported, listApps, readFrontmostApp, startSampling } from "./lib/frontmost-app.mjs"

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const REPO_ROOT = path.resolve(__dirname, "..")
const DESKTOP_DIR = path.join(REPO_ROOT, "packages/desktop")
const DIST_MAIN = path.join(DESKTOP_DIR, "dist/main")
const REAL_PORTS = new Set([17017, 17018])
const TIMEOUT_MS = 20000
const MOD = process.platform === "darwin" ? "Meta" : "Control"
const REAL_FOLDER = path.join(os.homedir(), "Documents", "x-editor")
const SAMPLE_EVERY_MS = 200
const SETTLE_MS = 700
// Since unit 35B an opened .md file shows as the current row of the section
// Opened. The old notice "Opened <name> as a new document" is gone.
const OPENED_ROW_TITLE = "section.x-sidebar-opened li.x-opened-item.is-current .x-sidebar-item-title"
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

const skipBuild = process.argv.slice(2).includes("--skip-build")

// ---------------------------------------------------------------------------
// Guards and small helpers
// ---------------------------------------------------------------------------

function touchesRealFolder(dir) {
  const target = path.resolve(dir)
  const real = path.resolve(REAL_FOLDER)
  return target === real || target.startsWith(`${real}${path.sep}`) || real.startsWith(`${target}${path.sep}`)
}

function assertSafeTestFolder(dir) {
  if (typeof dir !== "string" || dir.trim() === "") throw new Error("Refused: X_EDITOR_TEST_FOLDER_DIR is missing. The app would link the real ~/Documents/x-editor.")
  if (touchesRealFolder(dir)) throw new Error(`Refused: X_EDITOR_TEST_FOLDER_DIR=${dir} points at the real ${REAL_FOLDER}.`)
}

function freePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer()
    server.unref()
    server.on("error", reject)
    server.listen(0, "127.0.0.1", () => {
      const address = server.address()
      const port = typeof address === "object" && address !== null ? address.port : null
      server.close(() => (port && !REAL_PORTS.has(port) ? resolve(port) : reject(new Error(`no usable free port (${port})`))))
    })
  })
}

async function waitUntil(check, timeoutMs = TIMEOUT_MS) {
  const end = Date.now() + timeoutMs
  while (Date.now() < end) {
    const value = await check()
    if (value) return value
    await sleep(150)
  }
  return null
}

function runBuildStep(label, command, commandArgs) {
  console.log(`Building: ${label}...`)
  const result = spawnSync(command, commandArgs, { cwd: REPO_ROOT, stdio: "inherit" })
  if (result.status !== 0) throw new Error(`Build step failed: ${label} (exit code ${result.status})`)
}

function testKeyStoreArgs() {
  return process.platform === "darwin" ? ["--use-mock-keychain"] : process.platform === "linux" ? ["--password-store=basic"] : []
}

function readExtraElectronArgs() {
  return (process.env["X_EDITOR_VERIFY_ELECTRON_ARGS"] ?? "").split(/\s+/).filter((arg) => arg.length > 0)
}

const roomOf = (page) => page.evaluate(() => new URL(location.href).searchParams.get("room"))

// The title of the current row in the section Opened, or "" when no such row shows.
function readOpenedRowTitle(page) {
  return page.evaluate((selector) => {
    const title = document.querySelector(selector)
    return title instanceof HTMLElement ? (title.textContent ?? "").trim() : ""
  }, OPENED_ROW_TITLE)
}

// The log of requests that the app keeps in a background run.
const backgroundLog = (app) =>
  app.evaluate(() => {
    const hooks = globalThis.__xEditorBackground
    return hooks ? { policy: hooks.policy, presents: hooks.presents.map((entry) => ({ ...entry })), externalOpens: [...hooks.externalOpens] } : null
  })

const windowFacts = (app) =>
  app.evaluate(({ BrowserWindow }) => {
    const windows = BrowserWindow.getAllWindows()
    const found = windows[0]
    return found ? { count: windows.length, visible: found.isVisible(), minimized: found.isMinimized(), focused: found.isFocused() } : null
  })

// A second app with the same profile and a .md path, the way the file manager
// starts one. The lock gives the path to the first app, and the second app
// quits. It runs in the background too.
function runSecondInstance({ electronPath, userDataDir, files }) {
  return new Promise((resolve) => {
    const started = Date.now()
    const child = spawn(electronPath, [".", `--user-data-dir=${userDataDir}`, ...readExtraElectronArgs(), ...files], {
      cwd: DESKTOP_DIR,
      env: backgroundEnv({ ...process.env, X_EDITOR_DRIVE: "0", ELECTRON_RUN_AS_NODE: "" }),
      stdio: ["ignore", "pipe", "pipe"],
    })
    let output = ""
    child.stdout.on("data", (chunk) => (output += chunk.toString()))
    child.stderr.on("data", (chunk) => (output += chunk.toString()))
    const timer = setTimeout(() => child.kill("SIGKILL"), 20000)
    child.on("exit", (code, signal) => {
      clearTimeout(timer)
      resolve({ code, signal, ms: Date.now() - started, output: output.slice(0, 400) })
    })
  })
}

// Every .js file under `dir`, with its text.
function readDistFiles(dir) {
  const files = []
  for (const name of readdirSync(dir)) {
    const full = path.join(dir, name)
    if (statSync(full).isDirectory()) files.push(...readDistFiles(full))
    else if (name.endsWith(".js")) files.push({ file: path.relative(REPO_ROOT, full), text: readFileSync(full, "utf8") })
  }
  return files
}

// ---------------------------------------------------------------------------
// The checks
// ---------------------------------------------------------------------------

async function main() {
  const rows = []
  const add = (label, passed, evidence) => {
    rows.push({ label, passed })
    console.log(`${passed ? "PASS" : "FAIL"} ${label}`)
    console.log(`     ${evidence}`)
  }
  const skip = (label, reason) => console.log(`SKIP ${label}\n     ${reason}`)
  if (process.env["X_EDITOR_DRIVE"] === "1") throw new Error("Refused: X_EDITOR_DRIVE=1. Run with `env -u X_EDITOR_DRIVE`.")
  const realFolderBefore = existsSync(REAL_FOLDER)
  const canReadFront = frontmostSupported()

  if (!skipBuild) {
    runBuildStep("editor bundle", "pnpm", ["--filter", "@x-editor/editor", "build"])
    runBuildStep("desktop main/preload", "pnpm", ["--filter", "@x-editor/desktop", "build"])
  }
  const electronPath = createRequire(path.join(DESKTOP_DIR, "package.json"))("electron")
  // The bundle of the test app. The user's installed x-editor app is another
  // bundle, and this check never counts it.
  const electronBundle = electronPath.split("/Contents/MacOS/")[0]
  const isTestApp = (app) => app !== null && (app.executablePath === electronPath || app.bundlePath === electronBundle)
  const describeApp = (app) => (app ? `${app.name} (pid ${app.pid})` : "no app")

  const work = await mkdtemp(path.join(os.tmpdir(), "x-editor-verify-background-"))
  const root = path.join(work, "x-editor")
  const userDataDir = path.join(work, "profile")
  const filesDir = path.join(work, "files")
  assertSafeTestFolder(root)
  await Promise.all([mkdir(userDataDir), mkdir(filesDir), mkdir(path.join(work, "hub-data"))])
  console.log(`Test folder ${root}, profile ${userDataDir}`)

  // The frontmost app before the test app starts, and a sampler for the whole
  // run. A sample that shows the test app is a failure of the last row.
  const baseline = canReadFront ? readFrontmostApp() : null
  console.log(canReadFront ? `Frontmost app before the run: ${describeApp(baseline)}` : "Frontmost app: not readable on this platform, the frontmost rows are skipped.")
  const samples = { total: 0, test: 0, unread: 0, last: null }
  const sampler = canReadFront
    ? startSampling(SAMPLE_EVERY_MS, (app) => {
        samples.total += 1
        if (!app) samples.unread += 1
        else if (isTestApp(app)) samples.test += 1
        samples.last = app
      })
    : null

  // One row for "the frontmost app is not the test app". `step` names the
  // step that just ended. The row waits a moment so the system can switch.
  const frontRow = async (step) => {
    const label = `Frontmost app: after ${step} it is not the test app`
    if (!canReadFront) return skip(label, "The frontmost app is read on macOS only.")
    await sleep(SETTLE_MS)
    const now = readFrontmostApp()
    const same = now !== null && baseline !== null && now.pid === baseline.pid
    const note = isTestApp(now) ? ", THE TEST APP TOOK THE FRONT" : same ? ", the same app" : ", another app (the user changed apps)"
    add(label, now !== null && !isTestApp(now), `now ${describeApp(now)}, before the run ${describeApp(baseline)}${note}`)
  }

  let app = null
  try {
    const inProcessHubPort = await freePort()
    const webAppPort = await freePort()
    app = await _electron.launch({
      executablePath: electronPath,
      args: [".", `--user-data-dir=${userDataDir}`, ...testKeyStoreArgs(), ...readExtraElectronArgs()],
      cwd: DESKTOP_DIR,
      env: backgroundEnv({
        ...process.env,
        X_EDITOR_DRIVE: "0",
        X_EDITOR_TEST_SAFE_STORAGE: "1",
        X_EDITOR_TEST_CONTEXT_MENU: "1",
        X_EDITOR_HUB_PORT: String(inProcessHubPort),
        X_EDITOR_HUB_DATA_DIR: path.join(work, "hub-data"),
        X_EDITOR_WEBAPP_PORT: String(webAppPort),
        X_EDITOR_WEBAPP_TLS_DIR: path.join(work, "ipad-tls"),
        X_EDITOR_TEST_FOLDER_DIR: root,
      }),
    })
    const appPid = app.process().pid
    const page = await app.firstWindow()
    const consoleErrors = []
    page.on("console", (message) => message.type() === "error" && consoleErrors.push(message.text()))
    page.on("pageerror", (error) => consoleErrors.push(String(error)))
    await page.waitForSelector("#editor-root .milkdown", { timeout: TIMEOUT_MS })

    // 1. The start.
    const log = await backgroundLog(app)
    const ready = log?.presents.find((entry) => entry.reason === "ready-to-show") ?? null
    const facts = await windowFacts(app)
    const wantedPolicy = process.platform === "darwin" ? "accessory" : null
    add(
      "Start: the app runs in background mode, asks to show its first window without focus, and the window is visible",
      log !== null && log.policy === wantedPolicy && ready !== null && ready.focus === false && ready.restore === false && facts !== null && facts.visible && facts.count === 1,
      `policy=${JSON.stringify(log?.policy)} (want ${JSON.stringify(wantedPolicy)}), ready-to-show request=${JSON.stringify(ready)}, window=${JSON.stringify(facts)} (the field "focused" is the system focus of the window and is only evidence)`,
    )
    await frontRow("the start")

    // 2. The Dock. `lsappinfo list` gives the type of each app: "Foreground"
    // has a Dock icon, "UIElement" has none.
    if (process.platform === "darwin") {
      const found = await waitUntil(() => appsOfExecutable(listApps(), electronPath).find((entry) => entry.pid === appPid) ?? null, 8000)
      add(
        "Dock: the test app has the type UIElement, so no Dock icon and no menu bar of its own",
        found !== null && found.type === "UIElement",
        `lsappinfo entry of pid ${appPid}: ${JSON.stringify(found && { name: found.name, pid: found.pid, type: found.type })}`,
      )
    } else {
      skip("Dock: the test app has the type UIElement", "The Dock policy is a macOS feature. Ubuntu has no such policy.")
    }

    // 3. A document and typed text. Playwright sends keys through the page
    // (CDP), so they work on a window with no system focus.
    const roomBefore = await roomOf(page)
    await page.getByRole("button", { name: "New document", exact: true }).click({ timeout: 10000 })
    await page.waitForFunction((previous) => new URL(location.href).searchParams.get("room") !== previous, roomBefore, { timeout: TIMEOUT_MS })
    await page.locator("#editor-root .milkdown").first().waitFor({ timeout: TIMEOUT_MS })
    await page.locator(".x-title-input").fill("Background check")
    await page.locator(".x-title-input").press("Enter")
    await page.keyboard.type("Typed with no system focus.")
    const typed = await waitUntil(async () => ((await page.locator("#editor-root .ProseMirror").first().textContent()) ?? "").includes("Typed with no system focus."), 8000)
    const title = await page.locator(".x-title-input").inputValue()
    add(
      "Document: a new document takes a title and typed text with no system focus",
      typed !== null && title === "Background check",
      `title=${JSON.stringify(title)}, editor text has the typed line=${typed !== null}`,
    )
    await frontRow("a new document and typed text")

    // 4. The Settings, with the keyboard shortcut of the page.
    await page.locator("#editor-root .ProseMirror").first().click()
    await page.keyboard.press(`${MOD}+,`)
    const settingsOpen = await page
      .locator(".x-settings-backdrop")
      .waitFor({ state: "visible", timeout: 5000 })
      .then(
        () => true,
        () => false,
      )
    if (settingsOpen) await page.locator(".x-settings-close").click({ timeout: 5000 })
    const settingsClosed = await page.locator(".x-settings-backdrop").isVisible().then((visible) => !visible)
    add("Settings: the dialog opens with the shortcut and closes, with no system focus", settingsOpen && settingsClosed, `opened=${settingsOpen}, closed=${settingsClosed}`)
    await frontRow("the Settings")

    // 5. A second start with a .md path restores a minimized window. In a
    // background run the app cannot take the focus, so the row reads the
    // request of the app and the state of the window. A sampler watches the
    // frontmost app during the start.
    const note = path.join(filesDir, "Background Note.md")
    await writeFile(note, "# Background heading\n\nA line of the background file.\n")
    await page.locator(".x-app-alert-dismiss").click({ timeout: 1500 }).catch(() => {})
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.minimize())
    const minimized = await waitUntil(() => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.isMinimized() ?? false), 5000)
    const presentsBefore = (await backgroundLog(app))?.presents.length ?? 0
    const during = { total: 0, test: 0 }
    const watch = canReadFront
      ? startSampling(100, (front) => {
          during.total += 1
          if (front && isTestApp(front)) during.test += 1
        })
      : null
    const run = await runSecondInstance({ electronPath, userDataDir, files: [note] })
    const openedRow = await waitUntil(async () => (await readOpenedRowTitle(page)) === "Background Note.md", 15000)
    await sleep(SETTLE_MS)
    watch?.stop()
    const afterLog = await backgroundLog(app)
    const asked = (afterLog?.presents.slice(presentsBefore) ?? []).filter((entry) => entry.reason === "show-main-window")
    const afterWindow = await windowFacts(app)
    add(
      "Second start: a .md path restores the minimized window, and the app asks to show it with focus and restore",
      minimized !== null &&
        run.code === 0 &&
        openedRow !== null &&
        afterWindow !== null &&
        !afterWindow.minimized &&
        afterWindow.visible &&
        afterWindow.count === 1 &&
        // WHY at least one: the second-instance event and the open-file
        // import each ask once. Every request asks for focus and restore.
        asked.length >= 1 &&
        asked.every((entry) => entry.focus === true && entry.restore === true) &&
        asked[0].minimizedBefore === true,
      `minimized before=${minimized !== null}, second app exit ${run.code} after ${run.ms} ms${run.code === 0 ? "" : `, output ${JSON.stringify(run.output)}`}, current Opened row=${JSON.stringify(openedRow ? "Background Note.md" : "")}, window after=${JSON.stringify(afterWindow)}, requests=${JSON.stringify(asked)}`,
    )
    if (canReadFront) {
      add(
        "Second start: the frontmost app was never the test app during the start",
        during.total > 0 && during.test === 0,
        `${during.total} samples every 100 ms, ${during.test} showed the test app`,
      )
    } else {
      skip("Second start: the frontmost app was never the test app during the start", "The frontmost app is read on macOS only.")
    }
    await frontRow("the second start")

    // 6. The visual issue tool: the round button starts the area selection.
    const button = page.locator(".x-visual-issue-button")
    const buttonShown = await button.isVisible()
    if (buttonShown) await button.click({ timeout: 5000 })
    const selecting = await page.evaluate(() => document.querySelector(".x-visual-issue-button")?.dataset["phase"] ?? null)
    const hint = ((await page.locator(".x-visual-issue-hint").textContent({ timeout: 3000 }).catch(() => "")) ?? "").trim()
    await page.keyboard.press("Escape")
    const idle = await page.evaluate(() => document.querySelector(".x-visual-issue-button")?.dataset["phase"] ?? null)
    add(
      "Visual issue tool: the round button starts the area selection and Esc stops it, with no system focus",
      buttonShown && selecting === "selecting" && hint.startsWith("Drag over the part of the screen") && idle === "idle",
      `button shown=${buttonShown}, phase after click=${JSON.stringify(selecting)}, hint=${JSON.stringify(hint.slice(0, 60))}, phase after Esc=${JSON.stringify(idle)}`,
    )
    await frontRow("the visual issue tool")

    // 7. The built rule, with a fake window. This is the hidden check of the
    // real start path: no window comes to the front.
    const dist = createRequire(import.meta.url)(path.join(DIST_MAIN, "window-present.js"))
    const fake = (minimizedWindow) => {
      const calls = []
      return {
        calls,
        window: {
          isMinimized: () => minimizedWindow,
          restore: () => calls.push("restore"),
          show: () => calls.push("show"),
          showInactive: () => calls.push("showInactive"),
          focus: () => calls.push("focus"),
        },
      }
    }
    const realMain = fake(true)
    dist.presentWindow(realMain.window, { reason: "show-main-window", focus: true, restore: true }, { background: false, record: () => {} })
    const realFirst = fake(false)
    dist.presentWindow(realFirst.window, { reason: "ready-to-show", focus: false, restore: false }, { background: false, record: () => {} })
    const testMain = fake(true)
    dist.presentWindow(testMain.window, { reason: "show-main-window", focus: true, restore: true }, { background: true, record: () => {} })
    add(
      "Real start: with no switch the built rule restores, shows, and focuses as before, and a background run never does",
      JSON.stringify(realMain.calls) === JSON.stringify(["restore", "show", "focus"]) &&
        JSON.stringify(realFirst.calls) === JSON.stringify(["show"]) &&
        JSON.stringify(testMain.calls) === JSON.stringify(["restore", "showInactive"]) &&
        dist.isBackgroundMode({}) === false &&
        dist.isBackgroundMode({ X_EDITOR_TEST_BACKGROUND: "true" }) === false &&
        dist.isBackgroundMode({ X_EDITOR_TEST_BACKGROUND: "1" }) === true &&
        dist.activationPolicyFor(false, "darwin") === null,
      `real show-main-window calls ${JSON.stringify(realMain.calls)}, real first window calls ${JSON.stringify(realFirst.calls)}, background calls ${JSON.stringify(testMain.calls)}`,
    )

    // 8. No other call shows or focuses a window in the built app.
    // A comment line is no call. The same rule as the unit test of the source.
    const FORBIDDEN = /\.(show|showInactive|focus|moveTop)\(\s*\)|\bapp\.focus\(|\.restore\(\s*\)|activateIgnoringOtherApps/
    const direct = readDistFiles(DIST_MAIN)
      .filter((entry) => !entry.file.endsWith(path.join("main", "window-present.js")))
      .filter((entry) => entry.text.split("\n").some((line) => FORBIDDEN.test(line) && !/^\s*(\/\/|\*|\/\*)/.test(line)))
      .map((entry) => entry.file)
    add("Built app: no file except window-present.js shows, focuses, or restores a window", direct.length === 0, `files with a direct call: ${JSON.stringify(direct)}`)

    // 9. The page and the app logged no error, and nothing opened a link.
    const finalLog = await backgroundLog(app)
    add(
      "Run: the page has no console error and the app opened no link of the system",
      consoleErrors.length === 0 && finalLog !== null && finalLog.externalOpens.length === 0,
      `console errors ${JSON.stringify(consoleErrors.slice(0, 3))}, kept links ${JSON.stringify(finalLog?.externalOpens)}`,
    )
  } catch (error) {
    add("Run: the checks end without an error", false, error instanceof Error ? (error.stack ?? error.message) : String(error))
  } finally {
    await app?.close().catch(() => {})
    sampler?.stop()
    await rm(work, { recursive: true, force: true })
  }

  if (canReadFront) {
    add(
      "Whole run: the frontmost app was sampled every 200 ms and was never the test app",
      samples.total > 0 && samples.test === 0,
      `${samples.total} samples, ${samples.test} showed the test app, ${samples.unread} unread, the last app was ${describeApp(samples.last)}`,
    )
  } else {
    skip("Whole run: the frontmost app was never the test app", "The frontmost app is read on macOS only.")
  }
  add("Real folder: the run did not create ~/Documents/x-editor", realFolderBefore || !existsSync(REAL_FOLDER), `~/Documents/x-editor existed before=${realFolderBefore}, after=${existsSync(REAL_FOLDER)}`)

  const passed = rows.filter((row) => row.passed).length
  const failed = rows.length - passed
  console.log(`RESULT: ${passed} passed, ${failed} failed`)
  process.exitCode = failed > 0 ? 1 : 0
}

await main()
