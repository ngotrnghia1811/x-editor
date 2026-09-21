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
  const rows = []

  try {
    hub = await startTestHub()
    print(`Test hub listening at ${hub.hubUrl}, data dir ${hub.dataDir} (X_EDITOR_DRIVE=0)`)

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
  }
}

main()
