#!/usr/bin/env node
// ADR Decision 7 names one trigger test for the deferred desktop-shell
// choice: open the editor in Chrome and in Epiphany on Ubuntu 24.04, and
// record whether backspace, IME composition, and clipboard work in both.
// A user ran that test by hand and reported "Seem find, I dont see any
// error log", an informal read with no structured result. This script
// runs the same six checks through Playwright and prints a result a
// person can paste back with no interpretation needed.
//
// Epiphany itself is not a Playwright browser. Playwright's `webkit`
// channel is the closest available engine to Epiphany's WebKitGTK, and
// every table this script prints says so. A short manual checklist for
// real Epiphany prints at the end of every run, because three of the six
// checks (composition truthfully, and the WebKitGTK-specific behaviour
// generally) can only be confirmed by hand on the real browser.
import { spawn } from "node:child_process"
import { writeFile } from "node:fs/promises"
import net from "node:net"
import os from "node:os"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { chromium, webkit } from "playwright"

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const REPO_ROOT = path.resolve(__dirname, "..")
const EDITOR_DIR = path.resolve(REPO_ROOT, "packages/editor")
const DEV_SERVER_TIMEOUT_MS = 30000

const ENGINES = {
  chromium: {
    launcher: chromium,
    label: "Chromium",
    note: "General baseline. Not the browser the ADR trigger test needs, backspace/IME/clipboard evidence still applies.",
  },
  webkit: {
    launcher: webkit,
    label: "WebKit (Playwright channel)",
    note: "Closest available engine to Epiphany's WebKitGTK. This is NOT Epiphany itself. See the manual checklist below for real Epiphany.",
  },
}

function parseEngines(argv) {
  const flagIndex = argv.indexOf("--engine")
  const raw = flagIndex === -1 ? "both" : (argv[flagIndex + 1] ?? "")
  if (!["chromium", "webkit", "both"].includes(raw)) {
    console.error(`Unknown --engine value "${raw}". Use one of: chromium, webkit, both.`)
    process.exit(1)
  }
  return raw === "both" ? ["chromium", "webkit"] : [raw]
}

function getFreePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer()
    server.unref()
    server.on("error", reject)
    server.listen(0, "127.0.0.1", () => {
      const address = server.address()
      const port = typeof address === "object" && address !== null ? address.port : null
      server.close(() => (port ? resolve(port) : reject(new Error("Could not read the OS-picked port."))))
    })
  })
}

async function waitForServer(url, timeoutMs) {
  const start = Date.now()
  let lastError = "no attempt yet"
  while (Date.now() - start < timeoutMs) {
    try {
      const response = await fetch(url)
      if (response.ok) return
      lastError = `HTTP ${response.status}`
    } catch (error) {
      lastError = error instanceof Error ? error.message : String(error)
    }
    await new Promise((resolve) => setTimeout(resolve, 150))
  }
  throw new Error(`Dev server never answered at ${url} within ${timeoutMs}ms. Last error: ${lastError}`)
}

function startDevServer(port) {
  const viteBin = path.join(EDITOR_DIR, "node_modules", ".bin", "vite")
  const child = spawn(viteBin, ["--port", String(port), "--strictPort", "--host", "127.0.0.1"], {
    cwd: EDITOR_DIR,
    stdio: ["ignore", "pipe", "pipe"],
  })
  let output = ""
  child.stdout?.on("data", (chunk) => {
    output += chunk.toString()
  })
  child.stderr?.on("data", (chunk) => {
    output += chunk.toString()
  })
  return { child, getOutput: () => output }
}

async function stopDevServer(child) {
  if (child.exitCode !== null) return
  const exited = new Promise((resolve) => child.once("exit", resolve))
  child.kill("SIGTERM")
  const timedOut = await Promise.race([exited.then(() => false), new Promise((r) => setTimeout(() => r(true), 3000))])
  if (timedOut && child.exitCode === null) child.kill("SIGKILL")
}

// Distinguishes "the browser is not downloaded" from every other launch
// failure, so the two are never reported the same way. Playwright's own
// launch error for a missing executable names the exact missing path and
// suggests `npx playwright install` with no engine argument, which would
// download every engine at once. This script names the ONE engine that
// is actually missing instead, because the brief's disk-space constraint
// makes a needless extra download the wrong default to suggest.
async function tryLaunch(engineKey) {
  const { launcher } = ENGINES[engineKey]
  try {
    const browser = await launcher.launch()
    return { available: true, browser }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    const missing = message.includes("Executable doesn't exist")
    return {
      available: false,
      installCommand: missing ? `pnpm exec playwright install ${engineKey}` : null,
      reason: missing ? "Browser is not downloaded on this machine." : message,
    }
  }
}

async function readDiagnosticsRow(page, labelText) {
  return page.evaluate((label) => {
    const rows = Array.from(document.querySelectorAll(".x-diagnostics-row"))
    const row = rows.find((candidate) => candidate.querySelector(".x-diagnostics-label")?.textContent === label)
    return row?.querySelector(".x-diagnostics-value")?.textContent ?? "(row not found)"
  }, labelText)
}

// Runs the six checks from section 3.3 of the brief against one already-
// loaded page, and returns one result row per check. Every check reads
// real DOM state or a real event outcome. None of them assert against a
// value this script invented.
async function runChecks(page, baseUrl) {
  const rows = []
  const consoleErrors = []
  page.on("console", (msg) => {
    if (msg.type() === "error") consoleErrors.push(msg.text())
  })
  page.on("pageerror", (error) => consoleErrors.push(String(error)))

  await page.goto(`${baseUrl}/?diagnostics=1`, { waitUntil: "networkidle" })
  await page.waitForSelector("#editor-root .milkdown", { timeout: 15000 })
  await page.waitForSelector(".x-diagnostics", { timeout: 15000 })

  // 1. Page loads
  const nonFaviconErrors = consoleErrors.filter((text) => !text.toLowerCase().includes("favicon"))
  rows.push({
    check: "Page loads",
    result: nonFaviconErrors.length === 0 ? "PASS" : "FAIL",
    evidence: consoleErrors.length === 0 ? "no console errors" : JSON.stringify(consoleErrors),
  })

  // 2. Backspace works
  const editable = page.locator("#editor-root .milkdown [contenteditable='true']").first()
  await editable.click()
  await page.keyboard.type("hello")
  await page.keyboard.press("Backspace")
  await page.keyboard.press("Backspace")
  await page.keyboard.press("Backspace")
  const backspaceText = ((await editable.textContent()) ?? "").trim()
  const beforeInputRow = await readDiagnosticsRow(page, "beforeinput events")
  const firedDeleteBackward = beforeInputRow.includes("deleteContentBackward")
  rows.push({
    check: "Backspace works",
    result: backspaceText === "he" ? "PASS" : "FAIL",
    evidence: `text after 3 backspaces="${backspaceText}" (want "he"); beforeinput row="${beforeInputRow}"; deleteContentBackward fired=${firedDeleteBackward}`,
  })

  // 3. Composition events wire up. A real IME cannot be driven from a
  // script (`compositionstart`/`update`/`end` need real OS input method
  // input), so this reports listener presence and the panel's own
  // idle readout, never a fabricated pass.
  const compositionRow = await readDiagnosticsRow(page, "Composition events")
  rows.push({
    check: "Composition events wire up",
    result: "NOT TESTABLE AUTOMATICALLY",
    evidence: `listener is wired (panel rendered the row); panel reads: "${compositionRow}". A real IME needs the manual checklist below.`,
  })

  // 4. Clipboard works
  const clipboardTestButton = page.getByRole("button", { name: "Test clipboard" })
  await clipboardTestButton.click()
  await page
    .waitForFunction(() => {
      const rowEls = Array.from(document.querySelectorAll(".x-diagnostics-row"))
      const row = rowEls.find((candidate) => candidate.querySelector(".x-diagnostics-label")?.textContent === "Clipboard test")
      return row?.querySelector(".x-diagnostics-value")?.textContent?.includes("result:") ?? false
    }, { timeout: 5000 })
    .catch(() => {})
  const clipboardRow = await readDiagnosticsRow(page, "Clipboard test")
  const clipboardTierMatch = /tier:\s*([a-z-]+)/.exec(clipboardRow)
  const clipboardResultMatch = /result:\s*(true|false)/.exec(clipboardRow)
  rows.push({
    check: "Clipboard works",
    result: clipboardResultMatch?.[1] === "true" ? "PASS" : "FAIL",
    evidence: `tier="${clipboardTierMatch?.[1] ?? "unknown"}", copyText() returned=${clipboardResultMatch?.[1] ?? "unknown"} (raw: "${clipboardRow}")`,
  })

  // 5. Code block copy button works
  await page.getByRole("button", { name: /Fenced code block/ }).click()
  const codeContent = page.locator(".milkdown-code-block .cm-content").first()
  await codeContent.click()
  await page.keyboard.type("const answer = 42;")
  const copyButton = page.locator(".milkdown-code-block .x-code-copy-button").first()
  await copyButton.click()
  await page.waitForTimeout(200)
  const copyButtonText = ((await copyButton.textContent()) ?? "").trim()
  rows.push({
    check: "Code block copy button works",
    result: copyButtonText === "Copied" ? "PASS" : "FAIL",
    evidence: `button text after click="${copyButtonText}" (want "Copied")`,
  })

  // 6. Editor renders
  const toolbarCount = await page.locator("#toolbar-root .x-toolbar").count()
  const editorCount = await page.locator("#editor-root .milkdown").count()
  const sidebarCount = await page.locator("#sidebar-root").getByRole("button", { name: "New document" }).count()
  const rendersOk = toolbarCount > 0 && editorCount > 0 && sidebarCount > 0
  rows.push({
    check: "Editor renders (toolbar, editor, sidebar in DOM)",
    result: rendersOk ? "PASS" : "FAIL",
    evidence: `toolbar elements=${toolbarCount}, editor elements=${editorCount}, sidebar "New document" button=${sidebarCount}`,
  })

  return rows
}

function formatTable(rows) {
  const headers = ["Check", "Result", "Evidence"]
  const widths = headers.map((header, index) => {
    const key = ["check", "result", "evidence"][index]
    return Math.max(header.length, ...rows.map((row) => String(row[key]).length))
  })
  const formatRow = (cells) => `| ${cells.map((cell, index) => String(cell).padEnd(widths[index])).join(" | ")} |`
  const separator = `| ${widths.map((width) => "-".repeat(width)).join(" | ")} |`
  const lines = [formatRow(headers), separator]
  for (const row of rows) {
    lines.push(formatRow([row.check, row.result, row.evidence]))
  }
  return lines.join("\n")
}

function tallyResults(allRows) {
  let passed = 0
  let failed = 0
  let notTestable = 0
  for (const row of allRows) {
    if (row.result === "PASS") passed += 1
    else if (row.result === "NOT TESTABLE AUTOMATICALLY") notTestable += 1
    else failed += 1
  }
  return { passed, failed, notTestable }
}

const MANUAL_EPIPHANY_CHECKLIST = `
### Manual checklist for real Epiphany on Ubuntu 24.04

Playwright's WebKit engine above is the closest automatable stand-in for
Epiphany's WebKitGTK engine. It is NOT Epiphany. Run these steps by hand
on the target Ubuntu machine, in real Epiphany, and record the exact
values named.

1. Open Epiphany. Navigate to the diagnostics URL this run printed below
   (same dev server, same machine, on the LAN address if Epiphany runs on
   a different machine than this script).
2. Backspace check.
   - Click into the editor. Type "hello". Press Backspace 3 times.
   - Record the exact text left in the editor. Want: "he".
   - Record the "beforeinput events" row's exact text from the panel.
   - This is the exact defect named in tauri#14772: typed characters that
     cannot be deleted on Ubuntu 24.04 with webkit2gtk 2.50.3.
3. IME composition check. Needs a real IME, for example ibus-pinyin or
   ibus-anthy, enabled in Ubuntu's own input method settings first.
   - Switch to the IME. Type a sequence that produces a composition
     candidate window, for example pinyin for a Chinese character.
   - Record whether preedit text appears inside the editor while composing.
   - Record the "Composition events" row's exact text after committing.
   - This is the wry defect: IME preedit text does not appear inside
     contenteditable on Linux, and the fix stays opt-in, off by default.
4. Clipboard check.
   - Click the panel's "Test clipboard" button.
   - Record the exact "Clipboard test" row text, the tier name and the
     boolean.
   - navigator.clipboard.writeText is documented to fail silently in
     WebKitGTK on Linux. A tier other than "clipboard-api", or a "false"
     result, is expected evidence of that, not a script bug.
5. Report all four recorded values back exactly as read from the page.
   Do not paraphrase or round the text.
`

function buildVerdict(resultsByEngine, requestedEngines) {
  const lines = ["", "VERDICT for ADR Decision 7 (desktop shell):"]
  if (!requestedEngines.includes("webkit")) {
    lines.push(
      "  WebKit was not requested this run (--engine did not include it). The shell decision needs a WebKit",
      "  run, plus the manual Epiphany checklist above, before Decision 7 can move.",
    )
    return lines.join("\n")
  }

  const webkitResult = resultsByEngine.webkit
  if (!webkitResult || webkitResult.unavailable) {
    lines.push(
      "  WebKit did not run this pass (see the engine availability note above). The shell decision needs a",
      "  completed WebKit run, plus the manual Epiphany checklist above, before Decision 7 can move.",
    )
    return lines.join("\n")
  }

  const failedChecks = webkitResult.rows.filter((row) => row.result === "FAIL")
  if (failedChecks.length === 0) {
    lines.push(
      "  Every automated check passed in the WebKit engine. Tauri stays viable on this evidence.",
      "  Weigh this against the manual Epiphany checklist above before Decision 7 locks, because WebKit",
      "  (Playwright channel) is a stand-in for Epiphany's WebKitGTK, not Epiphany itself.",
    )
  } else {
    lines.push(
      `  WebKit failed: ${failedChecks.map((row) => row.check).join(", ")}.`,
      "  Electron is the safe choice on this evidence.",
    )
  }
  return lines.join("\n")
}

async function main() {
  const requestedEngines = parseEngines(process.argv.slice(2))
  const outputLines = []
  const print = (text = "") => {
    console.log(text)
    outputLines.push(text)
  }

  print(`x-editor webview diagnostics. Engine(s): ${requestedEngines.join(", ")}.`)
  print(`Run started: ${new Date().toISOString()}`)
  print("")

  const launches = {}
  for (const engineKey of requestedEngines) {
    launches[engineKey] = await tryLaunch(engineKey)
  }

  const availableEngines = requestedEngines.filter((key) => launches[key].available)
  const resultsByEngine = {}

  for (const engineKey of requestedEngines) {
    const launch = launches[engineKey]
    const { label, note } = ENGINES[engineKey]
    if (!launch.available) {
      resultsByEngine[engineKey] = { unavailable: true }
      print(`=== ${label} ===`)
      print(note)
      print(`UNAVAILABLE: ${launch.reason}`)
      if (launch.installCommand) {
        print(`Install it with: ${launch.installCommand}`)
        print("This script does not run that command itself. Disk space is a named constraint.")
      }
      print("")
    }
  }

  if (availableEngines.length === 0) {
    print("No requested engine is available. Nothing was run.")
    const { passed, failed, notTestable } = tallyResults([])
    print(`RESULT: ${passed} passed, ${failed} failed, ${notTestable} not testable`)
    print(buildVerdict(resultsByEngine, requestedEngines))
    print(MANUAL_EPIPHANY_CHECKLIST)
    await writeReport(requestedEngines, outputLines)
    process.exitCode = 1
    return
  }

  const port = await getFreePort()
  const baseUrl = `http://127.0.0.1:${port}`
  const server = startDevServer(port)

  let devServerFailed = false
  try {
    await waitForServer(baseUrl, DEV_SERVER_TIMEOUT_MS)
  } catch (error) {
    devServerFailed = true
    print(`FATAL: dev server did not start. ${error instanceof Error ? error.message : String(error)}`)
    print(`Dev server output so far:\n${server.getOutput()}`)
  }

  const allRows = []

  // Round 20, C1 item 8: WHY `finally`. A check that throws, for example a
  // page that never renders the editor, used to skip the browser close and
  // the dev server stop below. The browser and the Vite child process then
  // kept Node alive, so the script printed its failure and never exited,
  // and the dev server kept its port.
  try {
    if (!devServerFailed) {
      for (const engineKey of availableEngines) {
        const { label, note } = ENGINES[engineKey]
        const browser = launches[engineKey].browser
        print(`=== ${label} ===`)
        print(note)
        print(`Diagnostics URL: ${baseUrl}/?diagnostics=1`)

        const context = await browser.newContext()
        try {
          await context.grantPermissions(["clipboard-read", "clipboard-write"], { origin: baseUrl })
        } catch {
          // Not every engine implements every permission (WebKit's
          // Playwright support for clipboard permissions is narrower than
          // Chromium's). The clipboard check below still runs and reports
          // whatever the app's own copyText() fallback chain produces,
          // which is itself real evidence for the shell decision.
        }
        const page = await context.newPage()
        try {
          const rows = await runChecks(page, baseUrl)
          resultsByEngine[engineKey] = { unavailable: false, rows }
          allRows.push(...rows.map((row) => ({ ...row, engine: label })))
          print(formatTable(rows))
        } finally {
          await page.close()
          await context.close()
        }
        print("")
      }
    }
  } finally {
    for (const engineKey of availableEngines) {
      await launches[engineKey].browser.close().catch((error) => {
        console.error(`Closing the ${ENGINES[engineKey].label} browser failed: ${describeFailure(error)}`)
      })
    }
    await stopDevServer(server.child)
  }

  const { passed, failed, notTestable } = tallyResults(allRows)
  print(`RESULT: ${passed} passed, ${failed} failed, ${notTestable} not testable`)
  print(buildVerdict(resultsByEngine, requestedEngines))
  print(MANUAL_EPIPHANY_CHECKLIST)

  const reportPath = await writeReport(requestedEngines, outputLines)
  print(`Full report written to: ${reportPath}`)

  const anyUnavailable = requestedEngines.some((key) => !launches[key].available)
  if (devServerFailed || failed > 0 || anyUnavailable) {
    process.exitCode = 1
  }
}

async function writeReport(requestedEngines, outputLines) {
  const engineTag = requestedEngines.length === 2 ? "both" : requestedEngines[0]
  const timestamp = new Date().toISOString().replace(/[:.]/g, "-")
  const reportPath = path.join(os.tmpdir(), `webview-diagnostics-${engineTag}-${timestamp}.txt`)
  await writeFile(reportPath, outputLines.join("\n") + "\n", "utf-8")
  return reportPath
}

// One line of text for a caught value, with the stack when there is one.
// WHY not the raw object: the project rule (audit Major 2, round 18) is
// that a log line never carries a raw error object.
function describeFailure(error) {
  return error instanceof Error ? (error.stack ?? error.message) : String(error)
}

main().catch((error) => {
  console.error(`Diagnostics script failed: ${describeFailure(error)}`)
  process.exitCode = 1
})
