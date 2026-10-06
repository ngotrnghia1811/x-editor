#!/usr/bin/env node
// Unit 28D, D4: a real browser check of "Export as PDF" in the plain web
// build and in the iPad web app, with no Electron. In a browser, the command
// opens the print sheet (`window.print()`), and the print stylesheet
// (`packages/editor/src/print/print.css`) decides what prints. It builds the
// hub and the editor, and starts in this process, on free ports, never 17017
// or 17018:
// - a test hub (`packages/hub/dist`) with Drive off, and its TLS listener
//   with a test certificate from openssl (`lib/test-tls.mjs`) for the iPad
//   web app,
// - `vite preview` of the editor on a loopback origin for Chromium.
// Chromium rows: the palette command calls `window.print` (a stub counts the
// calls), Cmd+P (Ctrl+P) opens the palette and does not print, and in the
// print media of the page: no app chrome, the title on top, the folded
// blocks and a closed toggle open, Page setup applies, no line numbers, the
// rich document in Source mode, dark text in a dark theme, readable links,
// and a PDF of the page with the title and the text. No console error.
// WebKit rows, iPad Pro 11 profile over https: inline code keeps the
// spellcheck of iPadOS, the command calls `window.print`, the print media
// hides the chrome and shows the folded blocks, and no console error.
//
// WHY `ignoreHTTPSErrors` in WebKit: the same reason as
// `verify-ipad-browser.mjs`. Playwright WebKit on macOS trusts the system
// trust store only, and the test CA stays out of it.
//
// Usage: node scripts/verify-print-browser.mjs [--skip-build] [--out <dir>]
// Prints one line per check and a RESULT line. Exit code 1 on a failure.
import { spawn, spawnSync } from "node:child_process"
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises"
import { createRequire } from "node:module"
import net from "node:net"
import os from "node:os"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { chromium, devices, webkit } from "playwright"
import { createTestTls } from "./lib/test-tls.mjs"
import { compactText, extractPdfText } from "./lib/pdf-text.mjs"

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const REPO_ROOT = path.resolve(__dirname, "..")
const EDITOR_DIR = path.join(REPO_ROOT, "packages/editor")
const HUB_DIR = path.join(REPO_ROOT, "packages/hub")
const TIMEOUT_MS = 20000
const REAL_PORTS = new Set([17017, 17018])
const DEVICE = "iPad Pro 11"
const MOD = process.platform === "darwin" ? "Meta" : "Control"

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const hubRequire = createRequire(path.join(HUB_DIR, "package.json"))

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

function waitForOutput(child, pattern, timeoutMs) {
  return new Promise((resolve, reject) => {
    let buffer = ""
    const onData = (chunk) => {
      buffer += chunk.toString()
      if (pattern.test(buffer)) {
        cleanup()
        resolve(buffer)
      }
    }
    const timer = setTimeout(() => {
      cleanup()
      reject(new Error(`Timed out waiting for ${pattern}. Output so far:\n${buffer}`))
    }, timeoutMs)
    function cleanup() {
      clearTimeout(timer)
      child.stdout.off("data", onData)
      child.stderr.off("data", onData)
    }
    child.stdout.on("data", onData)
    child.stderr.on("data", onData)
  })
}

async function stop(child) {
  if (!child || child.exitCode !== null || child.signalCode !== null) return
  child.kill("SIGTERM")
  await Promise.race([new Promise((resolve) => child.once("exit", resolve)), sleep(5000)])
  if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL")
}

const roomOf = (page) => page.evaluate(() => new URL(location.href).searchParams.get("room"))
const editor = (page) => page.locator("#editor-root .milkdown .ProseMirror").first()

async function connectPage(page, hubUrl) {
  await page.locator(".x-connection-toggle").click()
  await page.locator(".x-connection-input").fill(hubUrl)
  await page.getByRole("button", { name: "Connect", exact: true }).click()
  const synced = await page
    .waitForFunction(() => document.querySelector(".x-connection-label")?.textContent === "Synced", null, { timeout: TIMEOUT_MS })
    .then(
      () => true,
      () => false,
    )
  await page.keyboard.press("Escape")
  return synced
}

// Imports Markdown as a new document through the Import file field, and
// returns its room.
async function importDocument(page, name, markdown) {
  const before = await roomOf(page)
  await page.locator(".x-file-transfer-input").setInputFiles({ name, mimeType: "text/markdown", buffer: Buffer.from(markdown) })
  await page.waitForFunction((previous) => new URL(location.href).searchParams.get("room") !== previous, before, { timeout: TIMEOUT_MS })
  await editor(page).waitFor({ timeout: TIMEOUT_MS })
  await sleep(800)
  return roomOf(page)
}

// A press on the arrow of a block: left of its box, on its first line.
async function pressArrow(page, locator, { tap = false } = {}) {
  const box = await locator.boundingBox()
  if (!box) return false
  const owner = await locator.evaluate((element) => {
    const title = element.matches(".x-toggle") ? element.querySelector(".x-toggle-title") : element
    const rect = title.getBoundingClientRect()
    return { x: rect.left - 12, y: rect.top + Math.min(rect.height, 32) / 2 }
  })
  if (tap) await page.touchscreen.tap(owner.x, owner.y)
  else {
    await page.mouse.move(box.x + 20, box.y + 4)
    await page.mouse.click(owner.x, owner.y)
  }
  await sleep(300)
  return true
}

// The text of each top-level block that shows, in order.
function visibleBlocks(page) {
  return page.evaluate(() =>
    [...document.querySelectorAll("#editor-root .ProseMirror > :not(.prosemirror-virtual-cursor)")]
      .filter((element) => element.getBoundingClientRect().height > 0)
      .map((element) => element.textContent.trim().replace(/\s+/g, " ").slice(0, 30)),
  )
}

// Counts the calls of `window.print` with a stub, so no print sheet opens.
function stubPrint(page) {
  return page.evaluate(() => {
    window.__xEditorPrintCalls = 0
    window.print = () => {
      window.__xEditorPrintCalls += 1
    }
  })
}

const printCalls = (page) => page.evaluate(() => window.__xEditorPrintCalls ?? -1)

function paletteRows(page) {
  return page.evaluate(() => [...document.querySelectorAll(".x-palette-option")].map((row) => row.querySelector(".x-palette-option-label")?.textContent ?? ""))
}

// Runs a palette command by its label. `how` is "keys" or "tap" (the
// palette button of the sidebar, for a touch screen).
async function runPalette(page, label, how = "keys") {
  if (how === "tap") await page.locator(".x-sidebar-palette-row").first().tap()
  else await page.keyboard.press(`${MOD}+Shift+p`)
  await page.locator(".x-palette-backdrop:not([hidden])").waitFor({ timeout: 5000 })
  await page.locator(".x-palette-input").fill(`>${label}`)
  await sleep(250)
  const rows = await paletteRows(page)
  const index = rows.indexOf(label)
  if (index < 0) {
    await page.keyboard.press("Escape")
    return { ran: false, rows }
  }
  await page.locator(".x-palette-option").nth(index).click()
  await sleep(400)
  return { ran: true, rows }
}

// What the page shows in the print media: the elements of the app chrome
// that still take space, the title on paper, and the look of the text.
function readPrintLook(page) {
  return page.evaluate(() => {
    const shows = (element) => {
      if (!(element instanceof HTMLElement)) return false
      const style = getComputedStyle(element)
      const rect = element.getBoundingClientRect()
      return style.display !== "none" && style.visibility !== "hidden" && rect.width > 0 && rect.height > 0
    }
    const pm = document.querySelector("#editor-root .milkdown .ProseMirror")
    const title = document.querySelector(".x-print-title")
    // Every element that shows and is not the print title, the document
    // text, or a parent of the two.
    const allowed = (element) => element === title || title?.contains(element) || element === pm || pm?.contains(element) || element.contains(pm) || element.contains(title)
    const extra = [...document.body.querySelectorAll("*")].filter((element) => shows(element) && !allowed(element) && element.closest("svg") === null)
    const describe = (element) => `${element.tagName.toLowerCase()}${element.id ? `#${element.id}` : ""}${element.className && typeof element.className === "string" ? `.${element.className.trim().split(/\s+/).join(".")}` : ""}`
    const chrome = ["#sidebar-root", "#toolbar-root", ".x-sidebar-resizer", "#source-root", "#title-root", ".x-backlinks", ".x-block-gutter", ".x-word-count", ".x-palette-backdrop", ".x-app-alert"]
    const pmStyle = pm ? getComputedStyle(pm) : null
    const firstParagraph = document.querySelector("#editor-root .ProseMirror > p")
    const link = document.querySelector("#editor-root .ProseMirror a")
    const editorRoot = document.querySelector("#editor-root")
    return {
      extra: extra.map(describe).slice(0, 20),
      extraCount: extra.length,
      chromeShowing: chrome.filter((selector) => [...document.querySelectorAll(selector)].some(shows)),
      title: title && shows(title) ? title.textContent : null,
      fontSize: pmStyle?.fontSize ?? null,
      lineHeight: pmStyle?.lineHeight ?? null,
      color: pmStyle?.color ?? null,
      paragraphPaddingTop: firstParagraph ? getComputedStyle(firstParagraph).paddingTop : null,
      editorMaxWidth: editorRoot ? getComputedStyle(editorRoot).maxWidth : null,
      editorPaddingLeft: editorRoot ? getComputedStyle(editorRoot).paddingLeft : null,
      editorShows: editorRoot ? shows(editorRoot) : false,
      linkColor: link ? getComputedStyle(link).color : null,
      linkLine: link ? getComputedStyle(link).textDecorationLine : null,
      mainOverflow: getComputedStyle(document.querySelector("#main-root")).overflowY,
    }
  })
}

const rows = []

const PRINT_MD = [
  "# Plan",
  "",
  "Intro line for the print check.",
  "",
  "## Folded section",
  "",
  "Hidden by a fold on the screen.",
  "",
  "<details>",
  "<summary>Closed toggle</summary>",
  "",
  "Toggle body for the print check.",
  "",
  "</details>",
  "",
  "A [web link](https://example.com/page) and `inline code` here.",
  "",
  "```js",
  "const value = 1",
  "```",
  "",
].join("\n")

async function main() {
  const add = (check, passed, evidence) => {
    rows.push({ check, passed })
    console.log(`${passed ? "PASS" : "FAIL"} | ${check} | ${evidence}`)
  }
  if (process.env.X_EDITOR_DRIVE === "1") throw new Error("X_EDITOR_DRIVE=1 is set. This check runs with Drive off only.")
  process.env.X_EDITOR_DRIVE = "0"
  if (!process.argv.includes("--skip-build")) {
    for (const filter of ["@x-editor/hub", "@x-editor/editor"]) {
      const build = spawnSync("pnpm", ["--filter", filter, "build"], { cwd: REPO_ROOT, stdio: "inherit" })
      if (build.status !== 0) throw new Error(`the build of ${filter} failed`)
    }
  }
  const outIndex = process.argv.indexOf("--out")
  const outDir = outIndex >= 0 && process.argv[outIndex + 1] ? path.resolve(process.argv[outIndex + 1]) : await mkdtemp(path.join(os.tmpdir(), "x-editor-print-shots-"))
  await mkdir(outDir, { recursive: true })

  const { startHub } = hubRequire("./dist/lib.js")
  const work = await mkdtemp(path.join(os.tmpdir(), "x-editor-verify-print-"))
  const tls = createTestTls({ names: ["localhost", "127.0.0.1"] })
  let hub = null
  let preview = null
  const browsers = []
  try {
    const hubPort = await freePort()
    const webPort = await freePort()
    const previewPort = await freePort()
    hub = await startHub({ host: "127.0.0.1", port: hubPort, dataDir: path.join(work, "hub-data"), drive: null, allowedOrigins: [] })
    const webOrigin = `https://localhost:${webPort}`
    await hub.startWebApp({ port: webPort, host: "127.0.0.1", key: tls.keyPem, cert: tls.certPem, staticDir: path.join(EDITOR_DIR, "dist"), origins: [webOrigin] })
    const hubUrl = `ws://127.0.0.1:${hubPort}`
    preview = spawn(path.join(EDITOR_DIR, "node_modules/.bin/vite"), ["preview", "--host", "localhost", "--port", String(previewPort), "--strictPort"], { cwd: EDITOR_DIR, env: process.env, stdio: ["ignore", "pipe", "pipe"] })
    await waitForOutput(preview, new RegExp(`localhost:${previewPort}`), TIMEOUT_MS)
    const appOrigin = `http://localhost:${previewPort}`
    console.log(`Test hub ${hubUrl} and ${webOrigin} (X_EDITOR_DRIVE=0), data in ${work}. Preview ${appOrigin}/. Output in ${outDir}`)

    // 1. Chromium.
    const chromiumBrowser = await chromium.launch()
    browsers.push(chromiumBrowser)
    const context = await chromiumBrowser.newContext({ viewport: { width: 1280, height: 900 } })
    const page = await context.newPage()
    const consoleErrors = []
    page.on("console", (message) => {
      if (message.type() === "error") consoleErrors.push(message.text())
    })
    page.on("pageerror", (error) => consoleErrors.push(String(error)))
    await page.goto(`${appOrigin}/`)
    await editor(page).waitFor({ timeout: TIMEOUT_MS })
    // The line numbers show, so the print must hide them.
    await page.evaluate(() => localStorage.setItem("x-editor.line-numbers", "1"))
    await page.reload()
    await editor(page).waitFor({ timeout: TIMEOUT_MS })
    const synced = await connectPage(page, hubUrl)
    const room = await importDocument(page, "Print Check.md", PRINT_MD)
    const onScreenAll = await visibleBlocks(page)
    // A fold of the heading "Folded section", and a closed toggle.
    await pressArrow(page, page.locator("#editor-root .ProseMirror > h2", { hasText: "Folded section" }))
    const onScreenFolded = await visibleBlocks(page)
    const toggleShown = await page.evaluate(() => document.querySelector("#editor-root .x-toggle") !== null)
    await stubPrint(page)

    // The command and the key.
    const command = await runPalette(page, "Export as PDF")
    const callsAfterCommand = await printCalls(page)
    add(
      'Chromium: the palette command "Export as PDF" calls window.print once (a stub, no print sheet), and the command needs no key',
      synced && command.ran && callsAfterCommand === 1,
      `synced ${synced}, ran ${command.ran}, print calls ${callsAfterCommand}, rows ${JSON.stringify(command.rows.slice(0, 5))}`,
    )
    await editor(page).click()
    await page.keyboard.press(`${MOD}+p`)
    const paletteOpen = await page
      .locator(".x-palette-backdrop:not([hidden])")
      .waitFor({ timeout: 3000 })
      .then(
        () => true,
        () => false,
      )
    const callsAfterKey = await printCalls(page)
    await page.keyboard.press("Escape")
    add(`Chromium: ${MOD === "Meta" ? "Cmd" : "Ctrl"}+P opens the palette and does not print`, paletteOpen && callsAfterKey === 1, `palette open ${paletteOpen}, print calls ${callsAfterKey}`)

    // The print media of the page.
    await page.emulateMedia({ media: "print" })
    await sleep(300)
    const printBlocks = await visibleBlocks(page)
    const look = await readPrintLook(page)
    add(
      "Chromium print media: no sidebar, toolbar, status row, palette, Markdown source, title field, Linked from panel, or line numbers, and no other element outside the title and the document text",
      look.chromeShowing.length === 0 && look.extraCount === 0 && look.editorShows,
      `chrome that shows ${JSON.stringify(look.chromeShowing)}, other elements ${look.extraCount} ${JSON.stringify(look.extra)}`,
    )
    add(
      "Chromium print media: the title of the document on top, and the page flows (no scroll box)",
      look.title === "Print Check" && look.mainOverflow === "visible",
      `title ${JSON.stringify(look.title)}, overflow of #main-root ${look.mainOverflow}`,
    )
    add(
      "Chromium print media: the folded blocks and the body of a closed toggle print, and the screen hides them",
      printBlocks.length === onScreenAll.length && onScreenFolded.length < onScreenAll.length && toggleShown && printBlocks.some((text) => text.includes("Toggle body")),
      `screen before the fold ${onScreenAll.length} blocks, after ${onScreenFolded.length}, print ${printBlocks.length}: ${JSON.stringify(printBlocks)}`,
    )
    add(
      "Chromium print media: links are readable (dark blue, underlined), and the text is dark on white",
      look.linkColor === "rgb(11, 79, 168)" && look.linkLine.includes("underline") && look.color === "rgb(17, 17, 17)",
      `link ${look.linkColor} ${look.linkLine}, text ${look.color}`,
    )
    await page.pdf({ path: path.join(outDir, "print-chromium.pdf"), format: "A4" })
    const pdfText = extractPdfText(await import("node:fs/promises").then((fs) => fs.readFile(path.join(outDir, "print-chromium.pdf"))))
    add(
      "Chromium: a PDF of the page (page.pdf) holds the title and a body line, and no sidebar text",
      compactText(pdfText).includes("PrintCheck") && compactText(pdfText).includes(compactText("Intro line for the print check.")) && !compactText(pdfText).includes("Newdocument") && !compactText(pdfText).includes("Pleaseenter"),
      `text ${JSON.stringify(pdfText.slice(0, 200))}`,
    )
    await page.setViewportSize({ width: 794, height: 1123 })
    await page.screenshot({ path: path.join(outDir, "print-preview.png") })
    await page.setViewportSize({ width: 1280, height: 900 })
    await page.emulateMedia({ media: "screen" })

    // Page setup, a dark theme, and Source mode.
    await page.evaluate(() => {
      localStorage.setItem("x-editor.page-setup", JSON.stringify({ pageWidth: 600, sideMargin: 64, fontSize: 20, lineSpacing: 1.8, paragraphSpacing: 12, letterSpacing: 0 }))
      localStorage.setItem("x-editor.view-mode", "source")
    })
    await page.reload()
    await editor(page).waitFor({ state: "attached", timeout: TIMEOUT_MS })
    await sleep(800)
    await page.locator(".x-toolbar select").first().waitFor({ state: "attached", timeout: TIMEOUT_MS }).catch(() => {})
    await page.evaluate(() => {
      document.documentElement.dataset.xTheme = "dracula"
    })
    const screenSource = await page.evaluate(() => getComputedStyle(document.querySelector("#source-root")).display)
    await page.emulateMedia({ media: "print" })
    await sleep(300)
    const sourceLook = await readPrintLook(page)
    const sourceBlocks = await visibleBlocks(page)
    add(
      "Chromium print media: Page setup applies (20 px text, line spacing 1.8, paragraph spacing 12 px), and the page width and side margins do not (the paper has its own)",
      sourceLook.fontSize === "20px" && sourceLook.lineHeight === "36px" && sourceLook.paragraphPaddingTop === "12px" && sourceLook.editorMaxWidth === "none" && sourceLook.editorPaddingLeft === "0px",
      JSON.stringify({ fontSize: sourceLook.fontSize, lineHeight: sourceLook.lineHeight, paragraph: sourceLook.paragraphPaddingTop, maxWidth: sourceLook.editorMaxWidth, paddingLeft: sourceLook.editorPaddingLeft }),
    )
    add(
      "Chromium print media in Source mode with a dark theme: the rich document prints, not the Markdown source, with dark text",
      screenSource !== "none" && sourceLook.chromeShowing.length === 0 && sourceLook.editorShows && sourceBlocks.length === onScreenAll.length && sourceLook.color === "rgb(17, 17, 17)",
      `source on the screen ${screenSource}, chrome ${JSON.stringify(sourceLook.chromeShowing)}, blocks ${sourceBlocks.length}, text ${sourceLook.color}`,
    )
    await page.emulateMedia({ media: "screen" })
    await page.evaluate(() => {
      localStorage.removeItem("x-editor.page-setup")
      localStorage.setItem("x-editor.view-mode", "editor")
    })
    add("No console error in the Chromium page", consoleErrors.length === 0, JSON.stringify(consoleErrors))
    await context.close()

    // 2. The iPad web app over https in WebKit.
    const webkitBrowser = await webkit.launch()
    browsers.push(webkitBrowser)
    const ipad = await webkitBrowser.newContext({ ...devices[DEVICE], ignoreHTTPSErrors: true })
    const ipadPage = await ipad.newPage()
    const ipadErrors = []
    ipadPage.on("console", (message) => {
      if (message.type() === "error") ipadErrors.push(message.text())
    })
    ipadPage.on("pageerror", (error) => ipadErrors.push(String(error)))
    const ipadFailed = []
    ipadPage.on("response", (response) => {
      if (response.status() >= 400) ipadFailed.push(`${response.status()} ${new URL(response.url()).pathname}`)
    })
    await ipadPage.goto(`${webOrigin}/?room=${room}`, { timeout: TIMEOUT_MS })
    await ipadPage.waitForSelector(".milkdown .ProseMirror h1", { timeout: TIMEOUT_MS })
    await ipadPage.waitForFunction(() => document.querySelector(".x-connection-label")?.textContent === "Synced", undefined, { timeout: TIMEOUT_MS })
    await sleep(500)
    const ipadAll = await visibleBlocks(ipadPage)
    await pressArrow(ipadPage, ipadPage.locator("#editor-root .ProseMirror > h2", { hasText: "Folded section" }), { tap: true })
    const ipadFolded = await visibleBlocks(ipadPage)
    // Unit 28D, D2: the iPad web app keeps the spellcheck of iPadOS, so inline
    // code has no spellcheck attribute there (the desktop app sets "false").
    const ipadInlineSpellcheck = await ipadPage.evaluate(() => {
      const code = document.querySelector("#editor-root .ProseMirror code")
      return code ? code.getAttribute("spellcheck") : "no inline code"
    })
    add("WebKit iPad: inline code keeps the spellcheck of the browser (no spellcheck attribute), and only the desktop app turns it off", ipadInlineSpellcheck === null, `spellcheck attribute of inline code ${JSON.stringify(ipadInlineSpellcheck)}`)
    await stubPrint(ipadPage)
    const ipadCommand = await runPalette(ipadPage, "Export as PDF", "tap")
    const ipadCalls = await printCalls(ipadPage)
    add(
      `WebKit, "${DEVICE}" over https: the palette command "Export as PDF", from the palette button of the sidebar, calls window.print once, which opens the print sheet of iPadOS`,
      ipadCommand.ran && ipadCalls === 1,
      `ran ${ipadCommand.ran}, print calls ${ipadCalls}`,
    )
    await ipadPage.emulateMedia({ media: "print" })
    await sleep(300)
    const ipadLook = await readPrintLook(ipadPage)
    const ipadPrintBlocks = await visibleBlocks(ipadPage)
    await ipadPage.screenshot({ path: path.join(outDir, "print-ipad.png") })
    add(
      "WebKit iPad print media: no app chrome, the title on top, and the folded blocks print",
      ipadLook.chromeShowing.length === 0 && ipadLook.extraCount === 0 && ipadLook.title === "Print Check" && ipadFolded.length < ipadAll.length && ipadPrintBlocks.length === ipadAll.length,
      `chrome ${JSON.stringify(ipadLook.chromeShowing)}, other ${ipadLook.extraCount} ${JSON.stringify(ipadLook.extra)}, title ${JSON.stringify(ipadLook.title)}, blocks ${ipadAll.length} / folded ${ipadFolded.length} / print ${ipadPrintBlocks.length}`,
    )
    await ipadPage.emulateMedia({ media: "screen" })
    // The same rule as `verify-view-modes-browser.mjs`: this listener has no
    // Files routes, so /files/status answers 404, and WebKit logs one
    // console error for each.
    const filesStatus = ipadFailed.filter((entry) => entry === "404 /files/status").length
    const otherFailed = ipadFailed.filter((entry) => entry !== "404 /files/status")
    const otherErrors = ipadErrors.filter((text) => !text.includes("status of 404")).length + Math.max(0, ipadErrors.filter((text) => text.includes("status of 404")).length - filesStatus)
    add(
      "No console error and no failed request in the iPad page, except the 404 of /files/status of a listener with no Files routes",
      otherFailed.length === 0 && otherErrors === 0,
      JSON.stringify({ errors: ipadErrors, failed: ipadFailed }),
    )
    await ipad.close()
    await writeFile(path.join(outDir, "print-check.md"), PRINT_MD)
  } finally {
    for (const browser of browsers) await browser.close().catch(() => {})
    await stop(preview)
    await hub?.close().catch(() => {})
    tls.remove()
    await rm(work, { recursive: true, force: true })
  }
  const passed = rows.filter((row) => row.passed).length
  const failed = rows.length - passed
  console.log(`RESULT: ${passed} passed, ${failed} failed`)
  return failed === 0 ? 0 : 1
}

main().then(
  (code) => process.exit(code),
  (error) => {
    console.error(`FATAL: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}`)
    const passed = rows.filter((row) => row.passed).length
    console.log(`RESULT: ${passed} passed, ${rows.length - passed + 1} failed`)
    process.exit(1)
  },
)
