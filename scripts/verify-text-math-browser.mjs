#!/usr/bin/env node
// Unit 37B and 37C: a real browser check of the point text sizes (8 to 72 pt,
// saved as `<span style="font-size: 14pt">`) and of the math (Crepe LaTeX,
// inline `$...$` and block `$$...$$`), in the plain web build and in the iPad
// web app, with no Electron. It builds the hub and the editor, and starts in
// this process, on free ports, never 17017 or 17018:
// - a test hub (`packages/hub/dist`) with Drive off, and its TLS listener
//   with a test certificate from openssl (`lib/test-tls.mjs`) for the iPad
//   web app,
// - `vite preview` of the editor on a loopback origin for Chromium.
// Chromium rows for the sizes: the size box of the toolbar and its menu, a
// size from the list, a typed size, a typed size out of range, the Markdown
// of Export, the box value for one size, a mix, and none, the keys that step
// the size, the palette rows, a size with colours, a size in a heading, a
// size typed at the caret, a file with spans and HTML that is not a size
// (byte for byte in the source and in Export), the Source mode, a second
// client, a reload, a paste, the print media, and the toolbar on one row.
// Chromium rows for the math: block and inline math render with KaTeX, the
// Markdown of Export and of the source, the slash item "Math", the dollar
// text that stays text, no console error, and the math on the 14 themes.
// WebKit rows, iPad Pro 11 profile over https with touch: a tap on the size
// box and on an entry, and the math with KaTeX fonts that load again with
// the hub off.
//
// WHY `ignoreHTTPSErrors` in WebKit: the same reason as
// `verify-ipad-browser.mjs`. Playwright WebKit on macOS trusts the system
// trust store only, and the test CA stays out of it.
//
// Usage: node scripts/verify-text-math-browser.mjs [--skip-build] [--out <dir>]
// Prints one line per check and a RESULT line. Exit code 1 on a failure.
import { spawn, spawnSync } from "node:child_process"
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { createRequire } from "node:module"
import net from "node:net"
import os from "node:os"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { chromium, devices, webkit } from "playwright"
import { createTestTls } from "./lib/test-tls.mjs"

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const REPO_ROOT = path.resolve(__dirname, "..")
const EDITOR_DIR = path.join(REPO_ROOT, "packages/editor")
const HUB_DIR = path.join(REPO_ROOT, "packages/hub")
const TIMEOUT_MS = 20000
const REAL_PORTS = new Set([17017, 17018])
const DEVICE = "iPad Pro 11"
const MOD = process.platform === "darwin" ? "Meta" : "Control"
const MOD_NAME = process.platform === "darwin" ? "Cmd" : "Ctrl"
const THEMES = ["default", "serif-large", "mono-compact", "high-contrast-dark", "warm-reading", "technical-wide", "compact-dense", "generous-legible", "solarized-light", "solarized-dark", "nord", "gruvbox-dark", "high-contrast", "sepia-paper"]
const SIZE_LIST = [8, 9, 10, 11, 12, 14, 18, 24, 30, 36, 48, 60, 72]
const POINT = 96 / 72

const rows = []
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

async function waitUntil(check, timeoutMs = TIMEOUT_MS) {
  const end = Date.now() + timeoutMs
  for (;;) {
    const value = await check()
    if (value) return value
    if (Date.now() > end) return null
    await sleep(150)
  }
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

async function importDocument(page, name, markdown) {
  const before = await roomOf(page)
  await page.locator(".x-file-transfer-input").setInputFiles({ name, mimeType: "text/markdown", buffer: Buffer.from(markdown) })
  await page.waitForFunction((previous) => new URL(location.href).searchParams.get("room") !== previous, before, { timeout: TIMEOUT_MS })
  await editor(page).waitFor({ timeout: TIMEOUT_MS })
  await sleep(800)
  return roomOf(page)
}

function paletteRows(page) {
  return page.evaluate(() => [...document.querySelectorAll(".x-palette-option")].map((row) => row.querySelector(".x-palette-option-label")?.textContent ?? ""))
}

async function runPalette(page, label) {
  await page.keyboard.press(`${MOD}+Shift+p`)
  await page.locator(".x-palette-backdrop:not([hidden])").waitFor({ timeout: 5000 })
  await page.locator(".x-palette-input").fill(`>${label}`)
  await sleep(250)
  const found = await paletteRows(page)
  const index = found.indexOf(label)
  if (index < 0) {
    await page.keyboard.press("Escape")
    return { ran: false, rows: found }
  }
  await page.locator(".x-palette-option").nth(index).click()
  await sleep(300)
  return { ran: true, rows: found }
}

// Selects the first occurrence of `word` in the document with a DOM range,
// the same selection that a double click on the word makes. ProseMirror
// reads it on `selectionchange`.
async function selectWord(page, word) {
  await editor(page).focus()
  const found = await page.evaluate((needle) => {
    const root = document.querySelector("#editor-root .ProseMirror")
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const at = node.textContent.indexOf(needle)
      if (at < 0) continue
      const range = document.createRange()
      range.setStart(node, at)
      range.setEnd(node, at + needle.length)
      const selection = window.getSelection()
      selection.removeAllRanges()
      selection.addRange(range)
      return true
    }
    return false
  }, word)
  await sleep(150)
  return found
}

// A selection from the start of `first` to the end of `last`, over text
// nodes that a size splits.
async function selectBetween(page, first, last) {
  await editor(page).focus()
  const found = await page.evaluate(({ from, to }) => {
    const root = document.querySelector("#editor-root .ProseMirror")
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
    let start = null
    let end = null
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (!start && node.textContent.includes(from)) start = { node, at: node.textContent.indexOf(from) }
      if (start && node.textContent.includes(to)) {
        end = { node, at: node.textContent.indexOf(to) + to.length }
        break
      }
    }
    if (!start || !end) return false
    const range = document.createRange()
    range.setStart(start.node, start.at)
    range.setEnd(end.node, end.at)
    const selection = window.getSelection()
    selection.removeAllRanges()
    selection.addRange(range)
    return true
  }, { from: first, to: last })
  await sleep(150)
  return found
}

const selectedText = (page) => page.evaluate(() => window.getSelection()?.toString() ?? "")

// The caret at the end of the paragraph or heading with this exact text.
async function caretAtEnd(page, text) {
  await editor(page).focus()
  const found = await page.evaluate((needle) => {
    const root = document.querySelector("#editor-root .ProseMirror")
    const target = [...root.querySelectorAll("p, h1, h2, h3")].find((element) => {
      const copy = element.cloneNode(true)
      copy.querySelectorAll(".ProseMirror-yjs-cursor").forEach((cursor) => cursor.remove())
      return copy.textContent === needle
    })
    if (!target) return false
    const range = document.createRange()
    range.selectNodeContents(target)
    range.collapse(false)
    const selection = window.getSelection()
    selection.removeAllRanges()
    selection.addRange(range)
    return true
  }, text)
  await sleep(200)
  return found
}

// Each size span of the document: its text, its size, the computed size in
// points, and its inline style.
function sizeSpans(page) {
  return page.evaluate(() =>
    [...document.querySelectorAll("#editor-root .ProseMirror [data-font-size]")].map((span) => ({
      text: span.textContent,
      size: Number(span.getAttribute("data-font-size")),
      points: Math.round((Number.parseFloat(getComputedStyle(span).fontSize) * 72) / 96 * 100) / 100,
      style: (span.getAttribute("style") ?? "").replace(/;\s*$/, ""),
    })),
  )
}

const boxValue = (page) => page.locator('.x-toolbar-button[data-toolbar-id="size"] .x-toolbar-value').textContent()

async function exportMarkdown(page) {
  const download = page.waitForEvent("download", { timeout: TIMEOUT_MS })
  await page.locator('.x-file-transfer-controls button[aria-label^="Export Markdown"]').click()
  const file = await download
  const target = await file.path()
  return readFile(target, "utf-8")
}

// The text of the CodeMirror source. The same internal link as
// `verify-view-modes-browser.mjs` (CodeMirror 6.43, pinned by the lockfile).
function sourceText(page) {
  return page.evaluate(() => {
    const content = document.querySelector(".x-source .cm-content")
    const view = content?.cmTile?.root?.view ?? content?.cmView?.rootView?.view ?? null
    return view ? view.state.doc.toString() : null
  })
}

async function openSizeMenu(page, { tap = false } = {}) {
  const button = page.locator('.x-toolbar-button[data-toolbar-id="size"]').first()
  if (tap) await button.tap()
  else await button.click()
  await page.locator(".x-size-menu:not([hidden])").waitFor({ timeout: 5000 })
}

async function pickSize(page, size, { tap = false } = {}) {
  await openSizeMenu(page, { tap })
  const entry = page.locator(`.x-size-menu-item[data-size="${size ?? "default"}"]`)
  if (tap) await entry.tap()
  else await entry.click()
  await sleep(250)
}

async function typeSize(page, text) {
  await openSizeMenu(page)
  const input = page.locator(".x-size-menu-input")
  await input.fill(text)
  await input.press("Enter")
  await sleep(250)
}

const SIZES_MD = [
  "# Sizes",
  "",
  "Words: alpha beta gamma delta epsilon zeta eta theta.",
  "",
  "Mix: one two three four.",
  "",
  "Typing here",
  "",
  "Plain control paragraph.",
  "",
  "Paste: target.",
  "",
].join("\n")

// A file with sizes in every place of the round trip, in the one form that
// x-editor writes, and HTML that is not a size of 8 to 72 pt.
const SIZE_ROUND_TRIP_MD = [
  "# Round trip sizes",
  "",
  'A <span style="font-size: 14pt">fourteen</span> word and a <span style="font-size: 72pt">biggest</span> and a <span style="font-size: 8pt">smallest</span> one.',
  "",
  '<span style="font-size: 18pt"><span style="color: red"><span style="background-color: yellow">all three</span></span></span> kinds.',
  "",
  '<span style="font-size: 24pt">**bold** and *italic* and `code`</span>',
  "",
  '<span style="font-size: 30pt">[a link](https://example.com/page)</span> and <span style="font-size: 12pt">==mark==</span>',
  "",
  "# <span style=\"font-size: 36pt\">Sized heading</span>",
  "",
  "* <span style=\"font-size: 48pt\">sized item</span>",
  "",
  'Kept: <span style="font-size: 7pt">seven</span>, <span style="font-size: 73pt">seventy-three</span>, <span style="font-size: 14px">pixels</span>, <span style="font-size: 14.5pt">decimal</span>, <span style="font-size: 14pt; color: red">two</span>, <span style="font-size: 14pt"></span>, <kbd>Cmd</kbd>.',
  "",
  "```",
  '<span style="font-size: 14pt">code block</span>',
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
  const outDir = outIndex >= 0 && process.argv[outIndex + 1] ? path.resolve(process.argv[outIndex + 1]) : await mkdtemp(path.join(os.tmpdir(), "x-editor-text-math-shots-"))
  await mkdir(outDir, { recursive: true })

  const { startHub } = hubRequire("./dist/lib.js")
  const work = await mkdtemp(path.join(os.tmpdir(), "x-editor-verify-text-math-"))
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
    const context = await chromiumBrowser.newContext({ viewport: { width: 1280, height: 900 }, permissions: ["clipboard-read", "clipboard-write"] })
    const page = await context.newPage()
    const consoleErrors = []
    page.on("console", (message) => {
      if (message.type() === "error") consoleErrors.push(message.text())
    })
    page.on("pageerror", (error) => consoleErrors.push(String(error)))
    await page.goto(`${appOrigin}/`)
    await editor(page).waitFor({ timeout: TIMEOUT_MS })
    const synced = await connectPage(page, hubUrl)
    const room = await importDocument(page, "Sizes Check.md", SIZES_MD)

    // ---- Part 1: the sizes (Unit 37B) ----

    // The menu.
    await selectWord(page, "alpha")
    await openSizeMenu(page)
    const menu = await page.evaluate(() => {
      const element = document.querySelector(".x-size-menu")
      const button = document.querySelector('.x-toolbar-button[data-toolbar-id="size"]')
      return {
        role: element.getAttribute("role"),
        label: element.getAttribute("aria-label"),
        entries: [...element.querySelectorAll(".x-size-menu-item")].map((item) => ({ size: item.getAttribute("data-size"), role: item.getAttribute("role"), checked: item.getAttribute("aria-checked") })),
        input: element.querySelector(".x-size-menu-input")?.getAttribute("placeholder") ?? null,
        expanded: button.getAttribute("aria-expanded"),
        popup: button.getAttribute("aria-haspopup"),
        focused: document.activeElement?.className ?? null,
      }
    })
    await page.screenshot({ path: path.join(outDir, "size-menu.png") })
    add(
      "The size box of the toolbar opens a menu with a number box and the entries Default, 8, 9, 10, 11, 12, 14, 18, 24, 30, 36, 48, 60, and 72, Default checked, and the focus in the number box",
      synced &&
        menu.role === "menu" &&
        menu.label === "Text size" &&
        menu.popup === "menu" &&
        menu.expanded === "true" &&
        JSON.stringify(menu.entries.map((entry) => entry.size)) === JSON.stringify(["default", ...SIZE_LIST.map(String)]) &&
        menu.entries.every((entry) => entry.role === "menuitemradio") &&
        menu.entries[0]?.checked === "true" &&
        menu.input === "8 to 72" &&
        menu.focused === "x-size-menu-input",
      JSON.stringify({ synced, ...menu, entries: menu.entries.length }),
    )
    await page.keyboard.press("Escape")
    await sleep(150)

    // A size from the list.
    await selectWord(page, "alpha")
    await pickSize(page, 14)
    const alpha = (await sizeSpans(page)).filter((span) => span.text === "alpha")
    const alphaSelection = await selectedText(page)
    add(
      "A size from the list (14) sets the selected word to 14 pt (computed 14 pt, inline style font-size: 14pt) and keeps it selected",
      alpha.length === 1 && alpha[0]?.size === 14 && Math.abs((alpha[0]?.points ?? 0) - 14) < 0.1 && alpha[0]?.style === "font-size: 14pt" && alphaSelection === "alpha",
      JSON.stringify({ alpha, alphaSelection }),
    )

    // A typed size, and the typed sizes that are not allowed.
    await selectWord(page, "beta")
    await typeSize(page, "36")
    const beta = (await sizeSpans(page)).filter((span) => span.text === "beta")
    const refused = []
    await selectWord(page, "gamma")
    for (const text of ["7", "73", "abc", "14.5", "-12", ""]) {
      await openSizeMenu(page)
      const input = page.locator(".x-size-menu-input")
      await input.fill(text)
      await input.press("Enter")
      await sleep(150)
      refused.push({ text, invalid: await input.getAttribute("aria-invalid"), open: (await page.locator(".x-size-menu:not([hidden])").count()) === 1, gamma: (await sizeSpans(page)).filter((span) => span.text === "gamma").length })
      await page.keyboard.press("Escape")
      await sleep(100)
      await selectWord(page, "gamma")
    }
    add(
      "A typed size (36) sets the word to 36 pt, and 7, 73, abc, 14.5, -12, and an empty box set nothing, mark the box as invalid, and keep the menu open",
      beta.length === 1 && beta[0]?.size === 36 && Math.abs((beta[0]?.points ?? 0) - 36) < 0.1 && refused.every((entry) => entry.invalid === "true" && entry.open && entry.gamma === 0),
      JSON.stringify({ beta, refused }),
    )

    // The Markdown of Export.
    const exported = await exportMarkdown(page)
    const wordsLine = exported.split("\n").find((line) => line.startsWith("Words:")) ?? ""
    add(
      "The Markdown of Export holds the canonical form of each size: <span style=\"font-size: 14pt\">alpha</span> and <span style=\"font-size: 36pt\">beta</span>",
      wordsLine === 'Words: <span style="font-size: 14pt">alpha</span> <span style="font-size: 36pt">beta</span> gamma delta epsilon zeta eta theta.',
      JSON.stringify(wordsLine),
    )

    // The value of the box.
    await selectWord(page, "alpha")
    const valueOne = await waitUntil(async () => ((await boxValue(page)) === "14" ? "14" : null))
    const labelOne = await page.locator('.x-toolbar-button[data-toolbar-id="size"]').getAttribute("aria-label")
    await selectBetween(page, "alpha", "beta")
    await sleep(250)
    const valueMixed = await boxValue(page)
    await selectWord(page, "delta")
    await sleep(250)
    const valueDefault = await boxValue(page)
    add(
      "The size box of the toolbar shows 14 on a word of 14 pt (with the label \"Text size, 14\"), and nothing on a mix of sizes and on default text",
      valueOne === "14" && labelOne === "Text size, 14" && valueMixed === "" && valueDefault === "",
      JSON.stringify({ valueOne, labelOne, valueMixed, valueDefault }),
    )

    // The keys.
    await selectWord(page, "gamma")
    const steps = []
    for (const key of [".", ".", ",", ",", ","]) {
      await page.keyboard.press(`${MOD}+Shift+${key}`)
      await sleep(200)
      steps.push((await sizeSpans(page)).find((span) => span.text === "gamma")?.size ?? null)
    }
    add(
      `${MOD_NAME}+Shift+. and ${MOD_NAME}+Shift+, step the size of the selected word up and down the list: default to 14, 18, then back to 14, 12, and 11`,
      JSON.stringify(steps) === JSON.stringify([14, 18, 14, 12, 11]),
      JSON.stringify(steps),
    )

    // The palette rows.
    await selectWord(page, "delta")
    const paletteSet = await runPalette(page, "Text size: 24 pt")
    const delta24 = (await sizeSpans(page)).filter((span) => span.text === "delta")
    await selectWord(page, "delta")
    const paletteLarger = await runPalette(page, "Make the text one size larger")
    const delta30 = (await sizeSpans(page)).filter((span) => span.text === "delta")
    await selectWord(page, "delta")
    const paletteDefault = await runPalette(page, "Text size: Default")
    const deltaDefault = (await sizeSpans(page)).filter((span) => span.text === "delta")
    await page.keyboard.press(`${MOD}+Shift+p`)
    await page.locator(".x-palette-input").fill(">size")
    await sleep(250)
    const sizeRows = await paletteRows(page)
    await page.keyboard.press("Escape")
    add(
      "The palette has a row for each size and Default, the size box, and the two step commands, and the rows set 24 pt, step to 30 pt, and remove the size",
      paletteSet.ran &&
        delta24.length === 1 &&
        delta24[0]?.size === 24 &&
        paletteLarger.ran &&
        delta30.length === 1 &&
        delta30[0]?.size === 30 &&
        paletteDefault.ran &&
        deltaDefault.length === 0 &&
        sizeRows.includes("Text size: Default") &&
        sizeRows.includes("Text size: 72 pt") &&
        sizeRows.includes("Text size") &&
        sizeRows.includes("Make the text one size smaller"),
      JSON.stringify({ delta24: delta24.map((span) => span.size), delta30: delta30.map((span) => span.size), deltaDefault: deltaDefault.length, rows: sizeRows.length, first: sizeRows.slice(0, 5) }),
    )

    // A size with a text colour and a background colour.
    await selectWord(page, "epsilon")
    await page.locator('.x-toolbar-button[data-toolbar-id="color"]').click()
    await page.locator(".x-color-menu:not([hidden])").waitFor({ timeout: 5000 })
    await page.locator(".x-color-menu-item[data-kind='background'][data-name='yellow']").click()
    await sleep(200)
    await selectWord(page, "epsilon")
    await page.locator('.x-toolbar-button[data-toolbar-id="color"]').click()
    await page.locator(".x-color-menu:not([hidden])").waitFor({ timeout: 5000 })
    await page.locator(".x-color-menu-item[data-kind='text'][data-name='red']").click()
    await sleep(200)
    await selectWord(page, "epsilon")
    await pickSize(page, 18)
    const colorExport = await exportMarkdown(page)
    const colorLine = colorExport.split("\n").find((line) => line.startsWith("Words:")) ?? ""
    add(
      "A size with a text colour and a background colour on one word saves as three spans, the size outermost, one property for each span",
      colorLine.includes('<span style="font-size: 18pt"><span style="color: red"><span style="background-color: yellow">epsilon</span></span></span>'),
      JSON.stringify(colorLine),
    )

    // A heading keeps its size until a size is set in it.
    const headingBefore = await page.evaluate(() => Math.round(Number.parseFloat(getComputedStyle(document.querySelector("#editor-root .ProseMirror h1")).fontSize) * 100) / 100)
    await selectWord(page, "Sizes")
    await pickSize(page, 12)
    const headingAfter = await page.evaluate(() => {
      const heading = document.querySelector("#editor-root .ProseMirror h1")
      const span = heading.querySelector("[data-font-size]")
      return { heading: Math.round(Number.parseFloat(getComputedStyle(heading).fontSize) * 100) / 100, span: span ? Math.round(Number.parseFloat(getComputedStyle(span).fontSize) * 100) / 100 : null }
    })
    const headingExport = (await exportMarkdown(page)).split("\n").find((line) => line.startsWith("# ")) ?? ""
    await selectWord(page, "Sizes")
    await pickSize(page, null)
    const headingReset = await page.evaluate(() => ({ spans: document.querySelectorAll("#editor-root .ProseMirror h1 [data-font-size]").length, size: Math.round(Number.parseFloat(getComputedStyle(document.querySelector("#editor-root .ProseMirror h1")).fontSize) * 100) / 100 }))
    add(
      "A heading keeps its own size with no span, a size inside it sets the text to 12 pt (16 px) and saves as a span in the heading line, and Default gives the heading size back",
      headingBefore > 20 && headingAfter.span === 16 && headingExport === '# <span style="font-size: 12pt">Sizes</span>' && headingReset.spans === 0 && headingReset.size === headingBefore,
      JSON.stringify({ headingBefore, headingAfter, headingExport, headingReset }),
    )

    // A size typed at the caret with nothing selected.
    await caretAtEnd(page, "Typing here")
    await pickSize(page, 24)
    await page.keyboard.type(" big")
    await sleep(250)
    const typed = (await sizeSpans(page)).filter((span) => span.text.includes("big"))
    add(
      "A size picked with nothing selected applies to the text typed next (a stored mark)",
      typed.length === 1 && typed[0]?.size === 24 && typed[0]?.text === " big",
      JSON.stringify(typed),
    )

    // A selection that holds a mix of sizes takes one size.
    await selectBetween(page, "one", "four")
    await pickSize(page, 10)
    const mixed = await sizeSpans(page)
    const mixLine = (await exportMarkdown(page)).split("\n").find((line) => line.startsWith("Mix:")) ?? ""
    add(
      "A selection of several words takes one size, and the Markdown holds one span",
      mixLine === 'Mix: <span style="font-size: 10pt">one two three four</span>.' && mixed.filter((span) => span.text.includes("one")).length === 1,
      JSON.stringify(mixLine),
    )
    await page.screenshot({ path: path.join(outDir, "size-mixed.png") })

    // A second client sees the sizes, and a size that it sets shows in the first client.
    const second = await chromiumBrowser.newContext({ viewport: { width: 1280, height: 900 } })
    const other = await second.newPage()
    await other.goto(`${appOrigin}/?room=${room}`)
    await editor(other).waitFor({ timeout: TIMEOUT_MS })
    const otherSynced = await connectPage(other, hubUrl)
    const otherSpans = await waitUntil(async () => {
      const spans = await sizeSpans(other)
      return spans.length >= 5 ? spans : null
    })
    await selectWord(other, "theta")
    await pickSize(other, 60)
    const backInFirst = await waitUntil(async () => (await sizeSpans(page)).find((span) => span.text === "theta" && span.size === 60) ?? null)
    const firstSpans = await sizeSpans(page)
    add(
      "A second client of the same document sees the same size spans, and a size that it sets shows in the first client",
      otherSynced && otherSpans !== null && otherSpans.some((span) => span.text === "alpha" && span.size === 14 && Math.abs(span.points - 14) < 0.1) && backInFirst !== null && firstSpans.length >= 6,
      `second synced ${otherSynced}, spans in the second ${otherSpans?.length ?? 0}, in the first ${firstSpans.length}, 60 back ${backInFirst !== null}`,
    )
    await second.close()

    // A reload keeps the sizes.
    await page.reload()
    await editor(page).waitFor({ timeout: TIMEOUT_MS })
    const reloaded = await waitUntil(async () => {
      const spans = await sizeSpans(page)
      return spans.length >= 6 ? spans : null
    })
    add("A reload keeps the sizes of the document", reloaded !== null && reloaded.some((span) => span.text === "beta" && span.size === 36), `spans ${reloaded?.length ?? 0}`)

    // The Markdown source: the raw spans, a round trip, and the toolbar box off.
    await runPalette(page, "View: Source")
    const sourceView = await waitUntil(async () => {
      const text = await sourceText(page)
      return text && text.includes('<span style="font-size: 36pt">beta</span>') ? text : null
    })
    const boxOff = await page.locator('.x-toolbar-button[data-toolbar-id="size"]').isDisabled()
    await page.screenshot({ path: path.join(outDir, "size-source.png") })
    await runPalette(page, "View: Editor")
    add(
      "The Markdown source shows the raw size spans, and the size box of the toolbar is off in Source mode",
      sourceView !== null && sourceView.includes('<span style="font-size: 14pt">alpha</span>') && boxOff,
      `source ${JSON.stringify((sourceView ?? "").split("\n").find((line) => line.startsWith("Words")))}, box off ${boxOff}`,
    )

    // A file with sizes in every place: the source shows the same bytes.
    const roundRoom = await importDocument(page, "Round Trip Sizes.md", SIZE_ROUND_TRIP_MD)
    await runPalette(page, "View: Source")
    const roundSource = await waitUntil(async () => {
      const text = await sourceText(page)
      return text && text.includes("Round trip sizes") ? text : null
    })
    await runPalette(page, "View: Editor")
    const roundSpans = await sizeSpans(page)
    const roundExport = await exportMarkdown(page)
    add(
      "A file with sizes beside colours, bold, italic, code, a link, a highlight, a heading, a list, and HTML that is not a size of 8 to 72 pt (7, 73, px, decimal, two properties, empty, code block) gives the same Markdown back, byte for byte, in the source and in Export",
      roundSource === SIZE_ROUND_TRIP_MD && roundExport.endsWith(SIZE_ROUND_TRIP_MD) && roundSpans.length >= 11 && !roundSpans.some((span) => ["seven", "seventy-three", "pixels", "decimal", "two"].includes(span.text)),
      `room ${roundRoom}, same source ${roundSource === SIZE_ROUND_TRIP_MD}, same export ${roundExport.endsWith(SIZE_ROUND_TRIP_MD)}, spans ${roundSpans.length}${roundSource === SIZE_ROUND_TRIP_MD ? "" : `, source ${JSON.stringify(roundSource)}`}${roundExport.endsWith(SIZE_ROUND_TRIP_MD) ? "" : `, export ${JSON.stringify(roundExport)}`}`,
    )

    // A paste of HTML from another app: a size in whole pt keeps, a size in px stays out.
    await page.goto(`${appOrigin}/?room=${room}`)
    await editor(page).waitFor({ timeout: TIMEOUT_MS })
    await waitUntil(async () => ((await sizeSpans(page)).length >= 6 ? true : null))
    await selectWord(page, "target")
    await page.keyboard.press("End")
    await page.evaluate(() => {
      const data = new DataTransfer()
      data.setData("text/html", '<meta charset="utf-8"><span style="font-size: 20pt">pastept</span> <span style="font-size: 20px">pastepx</span> <span style="font-size: 90pt">pastebig</span> ')
      data.setData("text/plain", "pastept pastepx pastebig ")
      document.querySelector("#editor-root .ProseMirror").dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }))
    })
    await sleep(300)
    const pastedSizes = (await sizeSpans(page)).filter((span) => span.text.startsWith("paste"))
    const pastedText = await editor(page).textContent()
    add(
      "A paste of HTML from another app keeps a size of 20 pt, and leaves 20 px and 90 pt out with their text",
      JSON.stringify(pastedSizes.map((span) => `${span.text}:${span.size}`)) === JSON.stringify(["pastept:20"]) && pastedText.includes("pastepx") && pastedText.includes("pastebig"),
      JSON.stringify(pastedSizes),
    )

    // The print media: the sizes stay.
    await page.emulateMedia({ media: "print" })
    await sleep(300)
    const printSizes = await sizeSpans(page)
    await page.screenshot({ path: path.join(outDir, "size-print.png") })
    await page.emulateMedia({ media: "screen" })
    add(
      "The print media keeps the sizes of the words: alpha 14 pt, beta 36 pt, theta 60 pt (computed in the page)",
      ["alpha:14", "beta:36", "theta:60"].every((entry) => {
        const [text, size] = entry.split(":")
        const span = printSizes.find((candidate) => candidate.text === text)
        return span !== undefined && Math.abs(span.points - Number(size)) < 0.1
      }),
      JSON.stringify(printSizes.slice(0, 4).map((span) => `${span.text}:${span.points}`)),
    )

    // The toolbar on one row at the default window width of the desktop app.
    await page.setViewportSize({ width: 1200, height: 800 })
    await sleep(300)
    const toolbarRows = await page.evaluate(() => {
      const items = [...document.querySelectorAll(".x-toolbar > *")].filter((element) => element.getBoundingClientRect().height > 0)
      const tops = items.map((element) => Math.round(element.getBoundingClientRect().top))
      const bar = document.querySelector(".x-toolbar").getBoundingClientRect()
      return { rows: new Set(tops).size, spare: Math.round(bar.right - Math.max(...items.map((element) => element.getBoundingClientRect().right))), height: Math.round(bar.height) }
    })
    await page.locator(".x-toolbar").screenshot({ path: path.join(outDir, "size-toolbar-1200.png") })
    await page.setViewportSize({ width: 1280, height: 900 })
    add("The toolbar with the size box stays on one row in a window 1200 pixels wide, with the sidebar open", toolbarRows.rows === 1, JSON.stringify(toolbarRows))

    add("No console error in the Chromium page", consoleErrors.length === 0, JSON.stringify(consoleErrors))
    await context.close()

    // 2. The iPad web app over https in WebKit, with touch.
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
    const ipadSpans = await waitUntil(async () => {
      const spans = await sizeSpans(ipadPage)
      return spans.length >= 6 ? spans : null
    })
    add(`WebKit, "${DEVICE}" over https: the sizes of the first client show`, ipadSpans !== null && ipadSpans.some((span) => span.text === "beta" && Math.abs(span.points - 36) < 0.1), `spans ${ipadSpans?.length ?? 0}`)
    await editor(ipadPage).tap()
    await selectWord(ipadPage, "zeta")
    await pickSize(ipadPage, 24, { tap: true })
    await ipadPage.screenshot({ path: path.join(outDir, "size-ipad.png") })
    const ipadZeta = (await sizeSpans(ipadPage)).filter((span) => span.text === "zeta")
    const ipadSelection = await selectedText(ipadPage)
    await selectWord(ipadPage, "gamma")
    await ipadPage.locator('.x-toolbar-button[data-toolbar-id="size"]').tap()
    await ipadPage.locator(".x-size-menu:not([hidden])").waitFor({ timeout: 5000 })
    await ipadPage.screenshot({ path: path.join(outDir, "size-ipad-menu.png") })
    const ipadFocus = await ipadPage.evaluate(() => document.activeElement?.className ?? null)
    // A tap low in the page, away from the menu.
    const outside = await ipadPage.evaluate(() => ({ x: Math.round(window.innerWidth * 0.6), y: window.innerHeight - 40 }))
    await ipadPage.touchscreen.tap(outside.x, outside.y)
    await sleep(200)
    const ipadClosed = await ipadPage.locator(".x-size-menu:not([hidden])").count()
    add(
      "WebKit iPad with touch: a tap on the size box and on the entry 24 sets the selected word to 24 pt and keeps it selected, the menu puts the focus on a row and not in the number box (no soft keyboard), and a tap outside closes the menu",
      ipadZeta.length === 1 && ipadZeta[0]?.size === 24 && Math.abs((ipadZeta[0]?.points ?? 0) - 24) < 0.1 && ipadSelection === "zeta" && ipadFocus === "x-size-menu-item" && ipadClosed === 0,
      JSON.stringify({ ipadZeta, ipadSelection, ipadFocus, ipadClosed }),
    )

    const filesStatus = ipadFailed.filter((entry) => entry === "404 /files/status").length
    const otherFailed = ipadFailed.filter((entry) => entry !== "404 /files/status")
    const otherErrors = ipadErrors.filter((text) => !text.includes("status of 404")).length + Math.max(0, ipadErrors.filter((text) => text.includes("status of 404")).length - filesStatus)
    add("No console error and no failed request in the iPad page, except the 404 of /files/status of a listener with no Files routes", otherFailed.length === 0 && otherErrors === 0, JSON.stringify({ errors: ipadErrors, failed: ipadFailed }))
    await ipad.close()
    await writeFile(path.join(outDir, "sizes-check.md"), SIZES_MD)
    await writeFile(path.join(outDir, "round-trip-sizes.md"), SIZE_ROUND_TRIP_MD)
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
