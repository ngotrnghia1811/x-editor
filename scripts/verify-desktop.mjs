#!/usr/bin/env node
// End-to-end verification for the Electron desktop shell (Part 3 of the
// brief). Runs unchanged on macOS and on Ubuntu 24.04: every path below
// is built from `import.meta.url`, and the only binaries it shells out to
// are the ones `pnpm install` already placed under each package's own
// `node_modules/.bin`.
//
// The user's standing rule, given 2026-09-21: "From now on if you want me
// to test some. Write an end-to-end script to automatic test it and I
// will run it." This script is that contract: it drives the real,
// packaged-shape app through Playwright's Electron support, not a mock.
import { spawn, spawnSync } from "node:child_process"
import { mkdtemp, rm, writeFile } from "node:fs/promises"
import { createRequire } from "node:module"
import net from "node:net"
import os from "node:os"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { _electron } from "playwright"

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const REPO_ROOT = path.resolve(__dirname, "..")
const HUB_DIR = path.join(REPO_ROOT, "packages/hub")
const DESKTOP_DIR = path.join(REPO_ROOT, "packages/desktop")
const EDITOR_DIR = path.join(REPO_ROOT, "packages/editor")
const TSX_BIN = path.join(HUB_DIR, "node_modules/.bin/tsx")
const HUB_ENTRY = path.join(HUB_DIR, "src/index.ts")

const HUB_START_TIMEOUT_MS = 10000
const WINDOW_READY_TIMEOUT_MS = 15000
const SYNC_TIMEOUT_MS = 10000
const DISCOVERY_TIMEOUT_MS = 35000

function getFreePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer()
    server.unref()
    server.on("error", reject)
    server.listen(0, "127.0.0.1", () => {
      const address = server.address()
      const port = typeof address === "object" && address !== null ? address.port : null
      server.close(() => (port ? resolve(port) : reject(new Error("could not read an ephemeral port"))))
    })
  })
}

// Part 4, check 9 of the brief (round 16): "Assert the port is free
// afterward." A raw bind-then-close is the only way to prove a port
// really is free, as opposed to merely believing the code that was
// supposed to release it.
function isPortFree(port) {
  return new Promise((resolve) => {
    const probe = net.createServer()
    probe.once("error", () => resolve(false))
    probe.listen(port, "0.0.0.0", () => {
      probe.close(() => resolve(true))
    })
  })
}

function waitForOutput(child, needle, timeoutMs) {
  return new Promise((resolve, reject) => {
    let buffer = ""
    const onData = (chunk) => {
      buffer += chunk.toString()
      if (buffer.includes(needle)) {
        cleanup()
        resolve(buffer)
      }
    }
    const timer = setTimeout(() => {
      cleanup()
      reject(new Error(`Timed out after ${timeoutMs}ms waiting for "${needle}". Output so far:\n${buffer}`))
    }, timeoutMs)
    function cleanup() {
      clearTimeout(timer)
      child.stdout.off("data", onData)
    }
    child.stdout.on("data", onData)
  })
}

// Runs a required build step synchronously, so `pnpm verify-desktop` is a
// single command with no separate "remember to build first" step, on
// either platform.
function runBuildStep(label, command, args, cwd) {
  console.log(`Building: ${label}...`)
  const result = spawnSync(command, args, { cwd, stdio: "inherit" })
  if (result.status !== 0) {
    throw new Error(`Build step failed: ${label} (exit code ${result.status})`)
  }
}

async function startTestHub() {
  const port = await getFreePort()
  const dataDir = await mkdtemp(path.join(os.tmpdir(), "x-editor-verify-desktop-hub-"))
  const child = spawn(TSX_BIN, [HUB_ENTRY], {
    cwd: HUB_DIR,
    env: {
      ...process.env,
      X_EDITOR_HUB_PORT: String(port),
      X_EDITOR_HUB_DATA_DIR: dataDir,
      // NEVER the user's real Google Drive. Part 6 of the brief requires
      // this for every hub this script starts.
      X_EDITOR_DRIVE: "0",
    },
    stdio: ["ignore", "pipe", "pipe"],
  })
  await waitForOutput(child, "x-editor hub is running", HUB_START_TIMEOUT_MS)
  return { child, port, dataDir, hubUrl: `ws://127.0.0.1:${port}` }
}

async function stopTestHub(hub) {
  if (!hub) return
  if (hub.child.exitCode === null) {
    hub.child.kill("SIGTERM")
    await Promise.race([
      new Promise((resolve) => hub.child.once("exit", resolve)),
      new Promise((resolve) => setTimeout(resolve, 5000)),
    ])
    if (hub.child.exitCode === null) hub.child.kill("SIGKILL")
  }
  await rm(hub.dataDir, { recursive: true, force: true })
}

function addResult(rows, check, passed, evidence) {
  rows.push({ check, result: passed ? "PASS" : "FAIL", evidence })
}

async function runChecks(rows, page, consoleErrors) {
  // 1. The Electron window opens and the editor renders.
  await page.waitForSelector("#editor-root .milkdown", { timeout: WINDOW_READY_TIMEOUT_MS })
  const toolbarCount = await page.locator("#toolbar-root .x-toolbar").count()
  const editorCount = await page.locator("#editor-root .milkdown").count()
  const sidebarCount = await page.locator("#sidebar-root").getByRole("button", { name: "New document" }).count()
  addResult(
    rows,
    "Window opens and editor renders",
    toolbarCount > 0 && editorCount > 0 && sidebarCount > 0,
    `toolbar elements=${toolbarCount}, editor elements=${editorCount}, sidebar "New document" button=${sidebarCount}`,
  )

  // 2. No console error other than a favicon.ico 404.
  const nonFaviconErrors = consoleErrors.filter((text) => !text.toLowerCase().includes("favicon"))
  addResult(
    rows,
    "No console error other than favicon.ico 404",
    nonFaviconErrors.length === 0,
    consoleErrors.length === 0 ? "no console errors" : JSON.stringify(consoleErrors),
  )

  // 3. Typing works: type "hello", backspace 3 times, text reads "he".
  // The exact check tauri#14772 describes (typed characters cannot be
  // deleted on Ubuntu WebKitGTK), now run against Electron's Chromium.
  const editable = page.locator("#editor-root .milkdown [contenteditable='true']").first()
  await editable.click()
  await page.keyboard.type("hello")
  await page.keyboard.press("Backspace")
  await page.keyboard.press("Backspace")
  await page.keyboard.press("Backspace")
  const typedText = ((await editable.textContent()) ?? "").trim()
  addResult(rows, "Typing and backspace work (tauri#14772 check)", typedText === "he", `text after 3 backspaces="${typedText}" (want "he")`)

  // 4. The native clipboard bridge is present and tier 1 succeeds.
  const clipboardButton = page.getByRole("button", { name: "Test clipboard" })
  await clipboardButton.click()
  await page
    .waitForFunction(() => {
      const rowEls = Array.from(document.querySelectorAll(".x-diagnostics-row"))
      const row = rowEls.find((candidate) => candidate.querySelector(".x-diagnostics-label")?.textContent === "Clipboard test")
      return row?.querySelector(".x-diagnostics-value")?.textContent?.includes("result:") ?? false
    }, { timeout: 5000 })
    .catch(() => {})
  const clipboardRowText = await page.evaluate(() => {
    const rowEls = Array.from(document.querySelectorAll(".x-diagnostics-row"))
    const row = rowEls.find((candidate) => candidate.querySelector(".x-diagnostics-label")?.textContent === "Clipboard test")
    return row?.querySelector(".x-diagnostics-value")?.textContent ?? "(row not found)"
  })
  const tierMatch = /tier:\s*([a-z-]+)/.exec(clipboardRowText)
  const resultMatch = /result:\s*(true|false)/.exec(clipboardRowText)
  const tier = tierMatch?.[1] ?? "unknown"
  const succeeded = resultMatch?.[1] === "true"
  addResult(
    rows,
    "Native clipboard bridge present, tier 1 succeeds",
    tier === "host-bridge" && succeeded,
    `tier="${tier}", copyText() returned=${resultMatch?.[1] ?? "unknown"} (raw: "${clipboardRowText}")`,
  )

  // 5. The code block copy button works.
  await page.getByRole("button", { name: "Fenced code block" }).click()
  const codeContent = page.locator(".milkdown-code-block .cm-content").first()
  await codeContent.click()
  await page.keyboard.type("const answer = 42;")
  const copyButton = page.locator(".milkdown-code-block .x-code-copy-button").first()
  await copyButton.click()
  await page.waitForTimeout(200)
  const copyButtonText = ((await copyButton.textContent()) ?? "").trim()
  addResult(rows, "Code block copy button works", copyButtonText === "Copied", `button text after click="${copyButtonText}" (want "Copied")`)

  return { tier, succeeded }
}

async function runHubConnectCheck(rows, page, hubUrl) {
  const input = page.locator(".x-connection-input")
  await input.fill(hubUrl)
  // `exact: true` matters here: "Disconnect" contains "Connect" as a
  // substring, and Playwright's accessible-name match is substring-based
  // by default, so an inexact match resolves to both buttons at once.
  await page.getByRole("button", { name: "Connect", exact: true }).click()
  let finalLabel = "(never reached Synced)"
  let reachedSynced = false
  try {
    await page.waitForFunction(
      () => document.querySelector(".x-connection-label")?.textContent === "Synced",
      { timeout: SYNC_TIMEOUT_MS },
    )
    reachedSynced = true
    finalLabel = "Synced"
  } catch {
    finalLabel = (await page.locator(".x-connection-label").textContent()) ?? "(no label found)"
  }
  addResult(rows, "Hub connects (connection panel reads Synced)", reachedSynced, `connection label="${finalLabel}", hub URL="${hubUrl}"`)
}

async function runDiscoveryCheck(rows, page) {
  let discovered = []
  let sawAtLeastOne = false
  const deadline = Date.now() + DISCOVERY_TIMEOUT_MS
  while (Date.now() < deadline) {
    discovered = await page.evaluate(() => window.xEditorHostDiscovery?.listDiscoveredHubs() ?? Promise.resolve([]))
    if (Array.isArray(discovered) && discovered.length > 0) {
      sawAtLeastOne = true
      break
    }
    await new Promise((resolve) => setTimeout(resolve, 1000))
  }
  const optionCount = await page.locator(".x-discovered-hubs option").count()
  addResult(
    rows,
    "Discovery: discovered-hub list shows at least one entry within 35s",
    sawAtLeastOne && optionCount > 1,
    sawAtLeastOne
      ? `saw ${discovered.length} hub(s), real packet(s): ${JSON.stringify(discovered)}, dropdown option count=${optionCount}`
      : `no hub discovered within ${DISCOVERY_TIMEOUT_MS}ms, dropdown option count=${optionCount}`,
  )
}

// Part 4, check 8 of the brief (round 16): "The 'Act as hub' toggle
// turns on, the hub starts in-process, and the connection panel reaches
// Synced against the in-process hub." Checks the checkbox on, reads the
// address the toggle itself displays (the same text a real user would
// read), then reuses the exact "type an address and press Connect" flow
// `runHubConnectCheck` already drives for the standalone test hub,
// against this in-process one instead. Returns the hub URL so
// `runHubToggleOffCheck` can report it, or `null` if the check failed.
async function runHubToggleOnCheck(rows, page, expectedPort) {
  const checkbox = page.getByRole("checkbox", { name: "Act as hub" })
  if ((await checkbox.count()) === 0) {
    addResult(rows, "Act as hub toggle turns on and reaches Synced", false, 'no checkbox with accessible name "Act as hub" was found')
    return null
  }

  await checkbox.check()
  await page
    .waitForFunction(() => {
      const box = document.querySelector(".x-hub-toggle-checkbox")
      return box instanceof HTMLInputElement && box.checked
    }, { timeout: 5000 })
    .catch(() => {})

  const addressText = (await page.locator(".x-hub-toggle-address").first().textContent().catch(() => null)) ?? ""
  const match = /ws:\/\/[^\s,]+/.exec(addressText)
  const hubUrl = match?.[0] ?? null
  const errorText = (await page.locator(".x-hub-toggle-error").first().textContent().catch(() => "")) ?? ""

  if (!hubUrl) {
    addResult(
      rows,
      "Act as hub toggle turns on and reaches Synced",
      false,
      `checkbox checked=${await checkbox.isChecked()}, address text="${addressText}", error text="${errorText}"`,
    )
    return null
  }

  const portMatch = /:(\d+)$/.exec(hubUrl)
  const actualPort = portMatch ? Number.parseInt(portMatch[1], 10) : null

  const input = page.locator(".x-connection-input")
  await input.fill(hubUrl)
  await page.getByRole("button", { name: "Connect", exact: true }).click()
  let reachedSynced = false
  let finalLabel = "(never reached Synced)"
  try {
    await page.waitForFunction(() => document.querySelector(".x-connection-label")?.textContent === "Synced", {
      timeout: SYNC_TIMEOUT_MS,
    })
    reachedSynced = true
    finalLabel = "Synced"
  } catch {
    finalLabel = (await page.locator(".x-connection-label").textContent()) ?? "(no label found)"
  }

  addResult(
    rows,
    "Act as hub toggle turns on and reaches Synced",
    reachedSynced && actualPort === expectedPort,
    `hub address from toggle="${hubUrl}" (expected port ${expectedPort}, got ${actualPort}), connection label="${finalLabel}"`,
  )
  return hubUrl
}

// Part 4, check 9 of the brief (round 16): "The toggle turns off and the
// in-process hub stops. Assert the port is free afterward." Disconnects
// the client first, matching the order a real user would click in
// (Disconnect, then flip the toggle off), so the toggle-off request is
// never racing a socket this same window still holds open.
async function runHubToggleOffCheck(rows, page, port) {
  const checkbox = page.getByRole("checkbox", { name: "Act as hub" })
  if ((await checkbox.count()) === 0) {
    addResult(rows, "Act as hub toggle turns off and frees the port", false, 'no checkbox with accessible name "Act as hub" was found')
    return
  }

  await page
    .getByRole("button", { name: "Disconnect", exact: true })
    .click()
    .catch(() => {})
  await checkbox.uncheck()
  await page
    .waitForFunction(() => {
      const box = document.querySelector(".x-hub-toggle-checkbox")
      return !(box instanceof HTMLInputElement) || !box.checked
    }, { timeout: 5000 })
    .catch(() => {})

  // `hub.close()` awaits every room flush and every socket release
  // before it resolves (`packages/hub/src/server.ts`), and the renderer
  // learns "off" through one more IPC round trip on top of that. This
  // margin covers that round trip; it does not paper over a real leak,
  // because `isPortFree` below still does a real bind.
  await new Promise((resolve) => setTimeout(resolve, 500))

  const free = await isPortFree(port)
  addResult(rows, "Act as hub toggle turns off and frees the port", free, `bound port ${port} again successfully = ${free}`)
}

// Part 4, check 10 of the brief (round 16): "Theme switching. Switch to
// each of the 8 themes and assert the computed font-family changes."
// Reads the option list from the real toolbar `<select>` instead of
// hard-coding "8," so this check fails loudly if the dropdown and
// `THEME_NAMES` (`packages/editor/src/themes.ts`) ever drift apart.
async function runThemeSwitchCheck(rows, page) {
  const select = page.locator('.x-toolbar-select[aria-label="Document theme"]')
  if ((await select.count()) === 0) {
    addResult(rows, "Theme switching changes the computed font-family across all 8 themes", false, "no theme <select> found")
    return
  }

  const optionValues = await select.locator("option").evaluateAll((options) => options.map((option) => option.value))
  const seenFontFamilies = []
  for (const value of optionValues) {
    await select.selectOption(value)
    const fontFamily = await page
      .locator("#editor-root .milkdown")
      .first()
      .evaluate((element) => getComputedStyle(element).fontFamily)
    seenFontFamilies.push({ value, fontFamily })
  }

  const distinctCount = new Set(seenFontFamilies.map((entry) => entry.fontFamily)).size
  addResult(
    rows,
    "Theme switching changes the computed font-family across all 8 themes",
    optionValues.length === 8 && distinctCount === optionValues.length,
    `theme count=${optionValues.length}, distinct computed font-family values=${distinctCount}, detail=${JSON.stringify(seenFontFamilies)}`,
  )
}

function formatTable(rows) {
  const headers = ["Check", "Result", "Evidence"]
  const widths = headers.map((header, index) => {
    const key = ["check", "result", "evidence"][index]
    return Math.max(header.length, ...rows.map((row) => String(row[key]).length))
  })
  const formatRow = (cells) => `| ${cells.map((cell, index) => String(cell).padEnd(widths[index])).join(" | ")} |`
  const separator = `| ${widths.map((width) => "-".repeat(width)).join(" | ")} |`
  return [formatRow(headers), separator, ...rows.map((row) => formatRow([row.check, row.result, row.evidence]))].join("\n")
}

async function writeReport(lines) {
  const timestamp = new Date().toISOString().replace(/[:.]/g, "-")
  const reportPath = path.join(os.tmpdir(), `verify-desktop-${timestamp}.txt`)
  await writeFile(reportPath, lines.join("\n") + "\n", "utf-8")
  return reportPath
}

async function main() {
  const outputLines = []
  const print = (text = "") => {
    console.log(text)
    outputLines.push(text)
  }

  print(`x-editor desktop end-to-end verification. Run started: ${new Date().toISOString()}`)
  print(`Platform: ${process.platform} ${process.arch}`)
  print("")

  runBuildStep("editor bundle", "pnpm", ["--filter", "@x-editor/editor", "build"], REPO_ROOT)
  runBuildStep("desktop main/preload", "pnpm", ["--filter", "@x-editor/desktop", "build"], REPO_ROOT)

  const desktopRequire = createRequire(path.join(DESKTOP_DIR, "package.json"))
  const electronExecutablePath = desktopRequire("electron")

  let hub
  let electronApp
  let electronUserDataDir
  let inProcessHubDataDir
  const rows = []

  // Part 4, check 11 of the brief (round 16): "The platform is reported
  // in the output, read from process.platform, so the user's Ubuntu run
  // is distinguishable from the macOS run in the pasted output." This
  // row makes that value part of the same PASS/FAIL table the rest of
  // this script already produces, alongside the plain info line above.
  addResult(rows, "Platform reported", true, `process.platform="${process.platform}", process.arch="${process.arch}"`)

  try {
    hub = await startTestHub()
    print(`Test hub listening at ${hub.hubUrl}, data dir ${hub.dataDir} (X_EDITOR_DRIVE=0)`)

    // A second, free, non-17017 port and a second temporary directory,
    // both for the IN-PROCESS hub the "Act as hub" toggle starts inside
    // the very Electron window this script launches below. Separate
    // from `hub` above (the standalone hub this script spawns as its
    // own child process) on purpose: checks 8 and 9 must prove the
    // toggle's OWN hub starts and stops correctly, not reuse the
    // standalone one. Part 6 of the brief requires this for every hub
    // this script starts.
    const inProcessHubPort = await getFreePort()
    inProcessHubDataDir = await mkdtemp(path.join(os.tmpdir(), "x-editor-verify-desktop-in-process-hub-"))

    // A fresh `--user-data-dir` every run, never Electron's default,
    // persistent, per-machine profile folder. Without this, a document
    // typed by an earlier run of this same script stays in that
    // profile's IndexedDB and reopens on the next run, so "type hello,
    // backspace 3 times" reads back stale leftover text instead of a
    // clean "he". A real run caught exactly this the first time this
    // script ran twice in a row.
    electronUserDataDir = await mkdtemp(path.join(os.tmpdir(), "x-editor-verify-desktop-profile-"))

    electronApp = await _electron.launch({
      executablePath: electronExecutablePath,
      args: [".", `--user-data-dir=${electronUserDataDir}`],
      cwd: DESKTOP_DIR,
      env: {
        ...process.env,
        X_EDITOR_DIAGNOSTICS: "1",
        // Read by `packages/desktop/src/main/index.ts`'s
        // `resolveHubPort`/`resolveHubDataDir`, the same env var names
        // `packages/hub`'s own standalone CLI already defines. Neither
        // is 17017, and X_EDITOR_DRIVE is not set to "1" here, matching
        // the in-process hub's own `drive: null` default.
        X_EDITOR_HUB_PORT: String(inProcessHubPort),
        X_EDITOR_HUB_DATA_DIR: inProcessHubDataDir,
      },
    })

    const consoleErrors = []
    const page = await electronApp.firstWindow()
    page.on("console", (msg) => {
      if (msg.type() === "error") consoleErrors.push(msg.text())
    })
    page.on("pageerror", (error) => consoleErrors.push(String(error)))

    await runChecks(rows, page, consoleErrors)
    await runHubConnectCheck(rows, page, hub.hubUrl)
    await runDiscoveryCheck(rows, page)
    await runHubToggleOnCheck(rows, page, inProcessHubPort)
    await runHubToggleOffCheck(rows, page, inProcessHubPort)
    await runThemeSwitchCheck(rows, page)

    print(formatTable(rows))
    print("")

    const passed = rows.filter((row) => row.result === "PASS").length
    const failed = rows.filter((row) => row.result === "FAIL").length
    print(`RESULT: ${passed} passed, ${failed} failed`)

    const reportPath = await writeReport(outputLines)
    print(`Full report written to: ${reportPath}`)

    process.exitCode = failed > 0 ? 1 : 0
  } catch (error) {
    print(`FATAL: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}`)
    print(formatTable(rows))
    const passed = rows.filter((row) => row.result === "PASS").length
    const failed = rows.filter((row) => row.result === "FAIL").length + 1
    print(`RESULT: ${passed} passed, ${failed} failed`)
    await writeReport(outputLines)
    process.exitCode = 1
  } finally {
    if (electronApp) await electronApp.close().catch(() => {})
    await stopTestHub(hub)
    if (electronUserDataDir) await rm(electronUserDataDir, { recursive: true, force: true })
    if (inProcessHubDataDir) await rm(inProcessHubDataDir, { recursive: true, force: true })
  }
}

main()
