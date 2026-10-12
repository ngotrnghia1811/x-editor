#!/usr/bin/env node
// Unit 30D: a real browser check of colored text and colored background,
// in the plain web build and in the iPad web app, with no Electron. It
// builds the hub and the editor, and starts in this process, on free ports,
// never 17017 or 17018:
// - a test hub (`packages/hub/dist`) with Drive off, and its TLS listener
//   with a test certificate from openssl (`lib/test-tls.mjs`) for the iPad
//   web app,
// - `vite preview` of the editor on a loopback origin for Chromium.
// Chromium rows: the colour menu of the toolbar, each of the 9 text colours
// and 9 background colours on a word, the computed colour of each, the
// selection after a pick, the Markdown of Export, a reload, a dark theme and
// a Color theme of Page setup, Default, the keys of the menu, the key of the
// last colour, the palette rows, a second client, the Markdown source and
// Side by side, the round trip of a file with spans, a copy and a paste
// inside x-editor, a paste of HTML from another app, the print media and a
// PDF, the contrast on all 14 themes, and the toolbar on one row.
// Unit 31A rows in Chromium: bold and a colour on the same word, typed in a
// real editor, stay in one piece in the Markdown of Export and of the
// source, after a reload too, and the last colour of Mod+Shift+H is a value
// of this machine (no value, a broken value, a reload, and Reset all).
// WebKit rows, iPad Pro 11 profile over https with touch: the colours of
// the first client, a tap on the toolbar button and on an entry, a tap
// outside, the stored last colour after a reload, and no console error.
//
// WHY `ignoreHTTPSErrors` in WebKit: the same reason as
// `verify-ipad-browser.mjs`. Playwright WebKit on macOS trusts the system
// trust store only, and the test CA stays out of it.
//
// Usage: node scripts/verify-colors-browser.mjs [--skip-build] [--out <dir>]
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
import { compactText, extractPdfText } from "./lib/pdf-text.mjs"

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const REPO_ROOT = path.resolve(__dirname, "..")
const EDITOR_DIR = path.join(REPO_ROOT, "packages/editor")
const HUB_DIR = path.join(REPO_ROOT, "packages/hub")
const TIMEOUT_MS = 20000
const REAL_PORTS = new Set([17017, 17018])
const DEVICE = "iPad Pro 11"
const MOD = process.platform === "darwin" ? "Meta" : "Control"
const NAMES = ["gray", "brown", "orange", "yellow", "green", "blue", "purple", "pink", "red"]
const THEMES = ["default", "serif-large", "mono-compact", "high-contrast-dark", "warm-reading", "technical-wide", "compact-dense", "generous-legible", "solarized-light", "solarized-dark", "nord", "gruvbox-dark", "high-contrast", "sepia-paper"]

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
  const rows = await paletteRows(page)
  const index = rows.indexOf(label)
  if (index < 0) {
    await page.keyboard.press("Escape")
    return { ran: false, rows }
  }
  await page.locator(".x-palette-option").nth(index).click()
  await sleep(300)
  return { ran: true, rows }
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

const selectedText = (page) => page.evaluate(() => window.getSelection()?.toString() ?? "")

// Each colour span of the document: its text, its name, and the computed
// colour or background colour.
function colorSpans(page) {
  return page.evaluate(() =>
    [...document.querySelectorAll("#editor-root .ProseMirror [data-text-color], #editor-root .ProseMirror [data-background-color]")].map((span) => {
      const style = getComputedStyle(span)
      const text = span.getAttribute("data-text-color")
      return { text: span.textContent, kind: text ? "text" : "background", name: text ?? span.getAttribute("data-background-color"), color: style.color, background: style.backgroundColor }
    }),
  )
}

async function pickFromMenu(page, kind, name, { tap = false } = {}) {
  const button = page.locator('.x-toolbar-button[data-toolbar-id="color"]').first()
  if (tap) await button.tap()
  else await button.click()
  await page.locator(".x-color-menu:not([hidden])").waitFor({ timeout: 5000 })
  const entry = page.locator(`.x-color-menu-item[data-kind="${kind}"][data-name="${name ?? "default"}"]`)
  if (tap) await entry.tap()
  else await entry.click()
  await sleep(200)
}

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

const hexToRgb = (hex) => `rgb(${[1, 3, 5].map((at) => Number.parseInt(hex.slice(at, at + 2), 16)).join(", ")})`

function parseRgb(text) {
  const match = /rgba?\(([\d.]+),?\s*([\d.]+),?\s*([\d.]+)(?:\s*[,/]\s*([\d.]+))?\)/.exec(text ?? "")
  return match ? { r: Number(match[1]), g: Number(match[2]), b: Number(match[3]), a: match[4] === undefined ? 1 : Number(match[4]) } : null
}

function luminance({ r, g, b }) {
  const channel = (value) => {
    const srgb = value / 255
    return srgb <= 0.04045 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4
  }
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b)
}

function contrast(first, second) {
  const [light, dark] = [luminance(first), luminance(second)].sort((x, y) => y - x)
  return (light + 0.05) / (dark + 0.05)
}

const over = (top, bottom) => ({ r: top.r * top.a + bottom.r * (1 - top.a), g: top.g * top.a + bottom.g * (1 - top.a), b: top.b * top.a + bottom.b * (1 - top.a), a: 1 })

const rows = []

const TEXT_WORDS = NAMES.map((name) => `t${name}`)
const BG_WORDS = NAMES.map((name) => `b${name}`)
const COLORS_MD = ["# Colors", "", `Text: ${TEXT_WORDS.join(" ")} end.`, "", `Back: ${BG_WORDS.join(" ")} end.`, "", "Keys: alpha beta gamma delta epsilon zeta.", "", "Paste here.", ""].join("\n")

// A file with spans in every place of the round trip, in the one form that
// x-editor writes, and HTML that is not a colour.
const ROUND_TRIP_MD = [
  "# Round trip",
  "",
  'A <span style="color: blue">blue</span> word and a <span style="background-color: yellow">yellow</span> one.',
  "",
  '<span style="color: red"><span style="background-color: yellow">both</span></span> kinds.',
  "",
  '<span style="color: green">**bold** and *italic* and `code`</span>',
  "",
  '<span style="color: purple">[a link](https://example.com/page)</span> and <span style="background-color: pink">==mark==</span>',
  "",
  '<span style="color: orange">#todo tag</span> and <span style="color: brown">[Plan](x-editor://doc/abc123)</span>',
  "",
  '<span style="color: blue">one line',
  'next line</span> after a soft break.',
  "",
  'Kept: <span style="color: teal">teal</span>, <span style="font-weight: bold">bold</span>, <span style="color: blue"></span>, <kbd>Cmd</kbd>.',
  "",
  "```",
  '<span style="color: blue">code block</span>',
  "```",
  "",
].join("\n")

// Export writes a link to a document as its title only (Unit 28B).
const ROUND_TRIP_EXPORT = ROUND_TRIP_MD.replace("[Plan](x-editor://doc/abc123)", "Plan")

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
  const outDir = outIndex >= 0 && process.argv[outIndex + 1] ? path.resolve(process.argv[outIndex + 1]) : await mkdtemp(path.join(os.tmpdir(), "x-editor-colors-shots-"))
  await mkdir(outDir, { recursive: true })

  // The shades of `colors.css`, read from the file, so this check and the
  // stylesheet cannot drift apart.
  const colorsCss = await readFile(path.join(EDITOR_DIR, "src/markdown/colors.css"), "utf-8")
  const shades = Object.fromEntries(
    NAMES.map((name) => {
      const match = new RegExp(`--x-color-text-${name}: light-dark\\((#[0-9a-f]{6}), (#[0-9a-f]{6})\\)`).exec(colorsCss)
      return [name, { light: hexToRgb(match?.[1] ?? "#000000"), dark: hexToRgb(match?.[2] ?? "#000000") }]
    }),
  )

  const { startHub } = hubRequire("./dist/lib.js")
  const work = await mkdtemp(path.join(os.tmpdir(), "x-editor-verify-colors-"))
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
    const room = await importDocument(page, "Colors Check.md", COLORS_MD)

    // The menu.
    await selectWord(page, "tblue")
    await page.locator('.x-toolbar-button[data-toolbar-id="color"]').click()
    await page.locator(".x-color-menu:not([hidden])").waitFor({ timeout: 5000 })
    const menu = await page.evaluate(() => {
      const element = document.querySelector(".x-color-menu")
      const columns = [...element.querySelectorAll(".x-color-menu-column")].map((column) => ({
        heading: column.querySelector(".x-color-menu-heading")?.textContent,
        entries: [...column.querySelectorAll(".x-color-menu-item")].map((item) => ({
          label: item.querySelector(".x-color-menu-label")?.textContent,
          swatch: item.querySelector(".x-color-menu-swatch") !== null,
          role: item.getAttribute("role"),
          checked: item.getAttribute("aria-checked"),
        })),
      }))
      const button = document.querySelector('.x-toolbar-button[data-toolbar-id="color"]')
      return { role: element.getAttribute("role"), columns, expanded: button.getAttribute("aria-expanded"), popup: button.getAttribute("aria-haspopup"), focused: document.activeElement?.getAttribute("aria-label") }
    })
    await page.screenshot({ path: path.join(outDir, "colors-menu.png") })
    const expectedLabels = ["Default", "Gray", "Brown", "Orange", "Yellow", "Green", "Blue", "Purple", "Pink", "Red"]
    add(
      "The toolbar button opens a menu with two groups, Text color and Background color, each with Default and the 9 colours, each entry with a swatch and a name, and the focus on the current text colour",
      synced &&
        menu.role === "menu" &&
        menu.popup === "menu" &&
        menu.expanded === "true" &&
        menu.columns.map((column) => column.heading).join("|") === "Text color|Background color" &&
        menu.columns.every((column) => JSON.stringify(column.entries.map((entry) => entry.label)) === JSON.stringify(expectedLabels) && column.entries.every((entry) => entry.swatch && entry.role === "menuitemradio")) &&
        menu.columns.every((column) => column.entries[0]?.checked === "true") &&
        menu.focused === "Text color: Default",
      JSON.stringify({ synced, role: menu.role, popup: menu.popup, expanded: menu.expanded, headings: menu.columns.map((column) => column.heading), first: menu.columns[0]?.entries.slice(0, 3), focused: menu.focused }),
    )
    await page.keyboard.press("Escape")
    await sleep(150)

    // Each text colour and each background colour.
    const selections = []
    for (const name of NAMES) {
      await selectWord(page, `t${name}`)
      await pickFromMenu(page, "text", name)
      selections.push({ word: `t${name}`, after: await selectedText(page) })
      await selectWord(page, `b${name}`)
      await pickFromMenu(page, "background", name)
      selections.push({ word: `b${name}`, after: await selectedText(page) })
    }
    const applied = await colorSpans(page)
    const textOk = NAMES.every((name) => applied.some((span) => span.kind === "text" && span.name === name && span.text === `t${name}` && span.color === shades[name].light))
    const backgroundOk = NAMES.every((name) => {
      const span = applied.find((candidate) => candidate.kind === "background" && candidate.name === name && candidate.text === `b${name}`)
      const color = parseRgb(span?.background)
      return color !== null && Math.abs(color.a - 0.18) < 0.01
    })
    add(
      "Each of the 9 text colours and the 9 background colours applies to its word, the text takes the light shade of colors.css, the background a tint with alpha 0.18, and the selection keeps its word after each pick",
      textOk && backgroundOk && selections.every((entry) => entry.after === entry.word) && applied.length === 18,
      `spans ${applied.length}, text ${JSON.stringify(applied.filter((span) => span.kind === "text").map((span) => `${span.name}=${span.color}`))}, background ${JSON.stringify(applied.filter((span) => span.kind === "background").map((span) => `${span.name}=${span.background}`))}, selections ${JSON.stringify(selections.filter((entry) => entry.after !== entry.word))}`,
    )
    await page.screenshot({ path: path.join(outDir, "colors-applied.png") })

    // The Markdown of Export.
    const exported = await exportMarkdown(page)
    const expectedText = `Text: ${NAMES.map((name) => `<span style="color: ${name}">t${name}</span>`).join(" ")} end.`
    const expectedBack = `Back: ${NAMES.map((name) => `<span style="background-color: ${name}">b${name}</span>`).join(" ")} end.`
    add("The Markdown of Export has one span for each colour, <span style=\"color: NAME\"> and <span style=\"background-color: NAME\">", exported.includes(expectedText) && exported.includes(expectedBack), JSON.stringify(exported.slice(0, 600)))

    // A reload keeps the marks.
    await page.reload()
    await editor(page).waitFor({ timeout: TIMEOUT_MS })
    const reloaded = await waitUntil(async () => {
      const spans = await colorSpans(page)
      return spans.length === 18 ? spans : null
    })
    add("After a reload, the 18 spans and their computed colours are the same", reloaded !== null && JSON.stringify(reloaded) === JSON.stringify(applied), `spans after ${reloaded?.length ?? 0}`)

    // A dark document theme, then a Color theme of Page setup.
    const themeSelect = page.locator('.x-toolbar-select[aria-label="Document theme"]')
    await themeSelect.selectOption("nord")
    await sleep(300)
    const nordSpans = await colorSpans(page)
    await page.screenshot({ path: path.join(outDir, "colors-nord.png") })
    const nordText = NAMES.every((name) => nordSpans.some((span) => span.kind === "text" && span.name === name && span.color === shades[name].dark))
    const nordAlpha = nordSpans.filter((span) => span.kind === "background").every((span) => Math.abs((parseRgb(span.background)?.a ?? 0) - 0.3) < 0.01)
    add("The dark document theme Nord gives the dark shade of each text colour, and tints with alpha 0.3", nordText && nordAlpha, JSON.stringify(nordSpans.slice(0, 4).map((span) => `${span.name} ${span.color} ${span.background}`)))
    await themeSelect.selectOption("default")
    await sleep(200)
    await runPalette(page, "Open page setup")
    await page.locator(".x-settings-panel[data-section='page-setup']").waitFor({ state: "visible", timeout: 5000 })
    await page.locator("#x-theme-choice-colors").selectOption("gruvbox-dark")
    await sleep(300)
    const machineSpans = await colorSpans(page)
    const machineColors = await page.evaluate(() => ({ colors: document.documentElement.dataset.xColors, theme: document.documentElement.dataset.xTheme }))
    await page.locator(".x-settings-close").click()
    await sleep(200)
    await page.screenshot({ path: path.join(outDir, "colors-machine-gruvbox.png") })
    const machineText = NAMES.every((name) => machineSpans.some((span) => span.kind === "text" && span.name === name && span.color === shades[name].dark))
    await runPalette(page, "Open page setup")
    await page.locator("#x-theme-choice-colors").selectOption("solarized-light")
    await sleep(300)
    const solarizedSpans = await colorSpans(page)
    await page.locator("#x-theme-choice-colors").selectOption("document")
    await sleep(200)
    await page.locator(".x-settings-close").click()
    await sleep(200)
    const backToLight = await colorSpans(page)
    const solarizedAlpha = solarizedSpans.filter((span) => span.kind === "background").every((span) => Math.abs((parseRgb(span.background)?.a ?? 0) - 0.06) < 0.01)
    add(
      "The Color theme of Page setup changes the shades too: Gruvbox dark on a document with theme default gives the dark shades, Solarized light gives the light shades and its paler tint (alpha 0.06), and Document theme gives the light shades back",
      machineColors.colors === "gruvbox-dark" && machineColors.theme === "default" && machineText && solarizedAlpha && JSON.stringify(backToLight) === JSON.stringify(applied),
      JSON.stringify({ machineColors, gruvbox: machineSpans.slice(0, 2), solarized: solarizedSpans.filter((span) => span.kind === "background").slice(0, 2), back: backToLight.length }),
    )

    // Default removes a colour.
    await selectWord(page, "tred")
    await pickFromMenu(page, "text", null)
    await selectWord(page, "bred")
    await pickFromMenu(page, "background", null)
    const afterDefault = await colorSpans(page)
    const exportedAfterDefault = await exportMarkdown(page)
    add(
      "Default removes the colour of its kind: tred and bred have no span in the page and in the Markdown, and the other 16 stay",
      afterDefault.length === 16 && !afterDefault.some((span) => span.text === "tred" || span.text === "bred") && exportedAfterDefault.includes(" tred end.") && exportedAfterDefault.includes(" bred end."),
      `spans ${afterDefault.length}, markdown ${JSON.stringify(exportedAfterDefault.split("\n").filter((line) => line.startsWith("Text") || line.startsWith("Back")).map((line) => line.slice(-60)))}`,
    )

    // The keys of the menu.
    await selectWord(page, "alpha")
    const colorButton = page.locator('.x-toolbar-button[data-toolbar-id="color"]')
    await colorButton.focus()
    await page.keyboard.press("Enter")
    await page.locator(".x-color-menu:not([hidden])").waitFor({ timeout: 5000 })
    for (let step = 0; step < 6; step += 1) await page.keyboard.press("ArrowDown")
    const focusedBeforeEnter = await page.evaluate(() => document.activeElement?.getAttribute("aria-label"))
    await page.keyboard.press("Enter")
    await sleep(200)
    const afterEnter = { open: await page.locator(".x-color-menu:not([hidden])").count(), selection: await selectedText(page), spans: (await colorSpans(page)).filter((span) => span.text === "alpha") }
    await selectWord(page, "beta")
    await colorButton.focus()
    await page.keyboard.press("Enter")
    await page.keyboard.press("ArrowRight")
    await page.keyboard.press("End")
    const focusedAfterEnd = await page.evaluate(() => document.activeElement?.getAttribute("aria-label"))
    await page.keyboard.press("Escape")
    await sleep(200)
    const afterEscape = {
      open: await page.locator(".x-color-menu:not([hidden])").count(),
      selection: await selectedText(page),
      focusInEditor: await page.evaluate(() => document.activeElement?.classList.contains("ProseMirror") ?? false),
      spans: (await colorSpans(page)).filter((span) => span.text === "beta"),
    }
    add(
      "The keys of the menu: Enter on the toolbar button opens it, ArrowDown moves to Blue and Enter applies it and closes the menu with the word still selected, ArrowRight and End reach Background color: Red, and Escape closes the menu with no change and the focus and the selection back in the editor",
      focusedBeforeEnter === "Text color: Blue" &&
        afterEnter.open === 0 &&
        afterEnter.selection === "alpha" &&
        afterEnter.spans.length === 1 &&
        afterEnter.spans[0]?.name === "blue" &&
        focusedAfterEnd === "Background color: Red" &&
        afterEscape.open === 0 &&
        afterEscape.selection === "beta" &&
        afterEscape.focusInEditor &&
        afterEscape.spans.length === 0,
      JSON.stringify({ focusedBeforeEnter, afterEnter, focusedAfterEnd, afterEscape }),
    )

    // The key of the last colour.
    await selectWord(page, "gamma")
    await page.keyboard.press(`${MOD}+Shift+h`)
    await sleep(200)
    const gamma = (await colorSpans(page)).filter((span) => span.text === "gamma")
    await selectWord(page, "delta")
    await pickFromMenu(page, "background", "green")
    await selectWord(page, "epsilon")
    await page.keyboard.press(`${MOD}+Shift+h`)
    await sleep(200)
    const epsilon = (await colorSpans(page)).filter((span) => span.text === "epsilon")
    add(
      `${MOD === "Meta" ? "Cmd" : "Ctrl"}+Shift+H applies the last colour again: the blue text of the keys on gamma, then the green background of the menu on epsilon`,
      gamma.length === 1 && gamma[0]?.kind === "text" && gamma[0]?.name === "blue" && epsilon.length === 1 && epsilon[0]?.kind === "background" && epsilon[0]?.name === "green",
      JSON.stringify({ gamma, epsilon }),
    )

    // The palette rows.
    await selectWord(page, "zeta")
    const paletteText = await runPalette(page, "Text color: Purple")
    const paletteBack = await runPalette(page, "Background color: Orange")
    const zeta = (await colorSpans(page)).filter((span) => span.text === "zeta")
    await page.keyboard.press(`${MOD}+Shift+p`)
    await page.locator(".x-palette-input").fill(">color")
    await sleep(250)
    const colorRows = await paletteRows(page)
    await page.keyboard.press("Escape")
    add(
      "The palette has a row for each colour and Default of each kind, the colour menu, and the last colour with its key, and the rows apply the colours",
      paletteText.ran && paletteBack.ran && zeta.length === 2 && colorRows.includes("Text color: Default") && colorRows.includes("Background color: Red") && colorRows.includes("Text and background color") && colorRows.includes("Apply the last color again"),
      `zeta ${JSON.stringify(zeta.map((span) => `${span.kind}=${span.name}`))}, rows ${colorRows.length}: ${JSON.stringify(colorRows.slice(0, 6))}`,
    )

    // A second client sees the colours, and its own colour comes back.
    const second = await chromiumBrowser.newContext({ viewport: { width: 1280, height: 900 } })
    const other = await second.newPage()
    await other.goto(`${appOrigin}/?room=${room}`)
    await editor(other).waitFor({ timeout: TIMEOUT_MS })
    const otherSynced = await connectPage(other, hubUrl)
    const otherSpans = await waitUntil(async () => {
      const spans = await colorSpans(other)
      return spans.length >= 21 ? spans : null
    })
    await selectWord(other, "Paste")
    await pickFromMenu(other, "text", "pink")
    const backInFirst = await waitUntil(async () => {
      const spans = await colorSpans(page)
      return spans.find((span) => span.text === "Paste" && span.name === "pink") ?? null
    })
    const firstSpans = await colorSpans(page)
    add(
      "A second client of the same document sees the same colour spans, and a colour that it picks shows in the first client",
      otherSynced && otherSpans !== null && JSON.stringify(otherSpans.map((span) => `${span.text}:${span.kind}:${span.name}`).sort()) === JSON.stringify(firstSpans.filter((span) => span.text !== "Paste").map((span) => `${span.text}:${span.kind}:${span.name}`).sort()) && backInFirst !== null,
      `second synced ${otherSynced}, spans in the second ${otherSpans?.length ?? 0}, in the first ${firstSpans.length}, pink back ${backInFirst !== null}`,
    )
    await second.close()

    // The Markdown source and Side by side.
    await runPalette(page, "View: Source")
    const sourceView = await waitUntil(async () => {
      const text = await sourceText(page)
      return text && text.includes('<span style="color: blue">tblue</span>') ? text : null
    })
    await page.screenshot({ path: path.join(outDir, "colors-source.png") })
    await runPalette(page, "View: Side by side")
    await sleep(400)
    const sideSource = await sourceText(page)
    const sideSpans = await colorSpans(page)
    await page.screenshot({ path: path.join(outDir, "colors-side-by-side.png") })
    await runPalette(page, "View: Editor")
    add(
      "The Markdown source shows the raw spans, and Side by side shows the raw spans on the left and the colours on the right",
      sourceView !== null && (sideSource ?? "").includes('<span style="background-color: green">delta</span>') && sideSpans.length >= 21,
      `source ${JSON.stringify((sourceView ?? "").split("\n").find((line) => line.startsWith("Text"))?.slice(0, 120))}, side spans ${sideSpans.length}`,
    )

    // Copy and paste inside x-editor.
    await selectWord(page, "tgreen")
    await page.keyboard.press(`${MOD}+c`)
    await selectWord(page, "here")
    await page.keyboard.press("End")
    await page.keyboard.type(" ")
    await page.keyboard.press(`${MOD}+v`)
    await sleep(300)
    const copies = (await colorSpans(page)).filter((span) => span.text === "tgreen")
    // A paste of HTML from another app: a span with one of the 9 names maps
    // to the mark, and any other colour stays out.
    await selectWord(page, "Keys:")
    await page.keyboard.press("Home")
    await page.evaluate(() => {
      const data = new DataTransfer()
      data.setData("text/html", '<meta charset="utf-8"><span style="color: blue">fromweb</span> <span style="color: rgb(1, 2, 3)">otherweb</span> <span style="background-color: yellow">tintweb</span> <span style="color: teal">tealweb</span> ')
      data.setData("text/plain", "fromweb otherweb tintweb tealweb ")
      const target = document.querySelector("#editor-root .ProseMirror")
      target.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }))
    })
    await sleep(300)
    const pasted = (await colorSpans(page)).filter((span) => span.text.endsWith("web"))
    const pastedText = await editor(page).textContent()
    add(
      "A copy and a paste inside x-editor keep the colour, and a paste of HTML from another app keeps blue and yellow, and leaves rgb(1, 2, 3) and teal out with their text",
      copies.length === 2 &&
        copies.every((span) => span.name === "green") &&
        JSON.stringify(pasted.map((span) => `${span.text}:${span.kind}:${span.name}`)) === JSON.stringify(["fromweb:text:blue", "tintweb:background:yellow"]) &&
        pastedText.includes("otherweb") &&
        pastedText.includes("tealweb"),
      JSON.stringify({ copies, pasted: pasted.map((span) => `${span.text}:${span.kind}:${span.name}`) }),
    )

    // A file with spans in every place: the source shows the same bytes.
    const roundRoom = await importDocument(page, "Round Trip.md", ROUND_TRIP_MD)
    await runPalette(page, "View: Source")
    const roundSource = await waitUntil(async () => {
      const text = await sourceText(page)
      return text && text.includes("Round trip") ? text : null
    })
    await runPalette(page, "View: Editor")
    const roundSpans = await colorSpans(page)
    const roundExport = await exportMarkdown(page)
    add(
      "A file with spans beside bold, italic, code, a link, a highlight, a tag, a document link, a soft line break, both kinds, and HTML that is not a colour gives the same Markdown back, byte for byte, in the source, and in Export with the document link as its title",
      roundSource === ROUND_TRIP_MD && roundExport.endsWith(ROUND_TRIP_EXPORT) && roundSpans.length >= 10 && !roundSpans.some((span) => span.text === "teal"),
      `room ${roundRoom}, same source ${roundSource === ROUND_TRIP_MD}, same export ${roundExport.endsWith(ROUND_TRIP_EXPORT)}, spans ${roundSpans.length}${roundSource === ROUND_TRIP_MD ? "" : `, source ${JSON.stringify(roundSource)}`}${roundExport.endsWith(ROUND_TRIP_EXPORT) ? "" : `, export ${JSON.stringify(roundExport)}`}`,
    )

    // The print media, with a dark theme on the screen.
    await page.goto(`${appOrigin}/?room=${room}`)
    await editor(page).waitFor({ timeout: TIMEOUT_MS })
    await waitUntil(async () => ((await colorSpans(page)).length >= 21 ? true : null))
    await page.locator('.x-toolbar-select[aria-label="Document theme"]').selectOption("high-contrast-dark")
    await sleep(300)
    await page.emulateMedia({ media: "print" })
    await sleep(300)
    const printSpans = await colorSpans(page)
    const printAdjust = await page.evaluate(() => {
      const span = document.querySelector("#editor-root .ProseMirror [data-background-color]")
      return span ? getComputedStyle(span).printColorAdjust : null
    })
    await page.setViewportSize({ width: 794, height: 1123 })
    await page.screenshot({ path: path.join(outDir, "colors-print.png") })
    await page.pdf({ path: path.join(outDir, "colors-print.pdf"), format: "A4", printBackground: true })
    const pdfText = compactText(extractPdfText(await readFile(path.join(outDir, "colors-print.pdf"))))
    await page.setViewportSize({ width: 1280, height: 900 })
    await page.emulateMedia({ media: "screen" })
    const printText = NAMES.filter((name) => name !== "red").every((name) => printSpans.some((span) => span.kind === "text" && span.name === name && span.color === shades[name].light))
    const printTint = printSpans.filter((span) => span.kind === "background").every((span) => Math.abs((parseRgb(span.background)?.a ?? 0) - 0.18) < 0.01)
    add(
      "The print media with the dark theme High contrast dark on the screen prints the light shades and tints with alpha 0.18, which read on white, asks the browser to print the tints, and the PDF holds the coloured words",
      printText && printTint && printAdjust === "exact" && pdfText.includes("tblue") && pdfText.includes("bgreen"),
      `print adjust ${printAdjust}, text ${JSON.stringify(printSpans.filter((span) => span.kind === "text").slice(0, 3).map((span) => span.color))}, pdf ${pdfText.includes("tblue")}`,
    )

    // The contrast on the 14 themes, measured in the page.
    let lowestText = { ratio: Infinity }
    let lowestTint = { ratio: Infinity }
    for (const theme of THEMES) {
      await page.locator('.x-toolbar-select[aria-label="Document theme"]').selectOption(theme)
      await sleep(120)
      const facts = await page.evaluate(() => {
        const root = getComputedStyle(document.documentElement)
        const pm = document.querySelector("#editor-root .ProseMirror")
        return {
          page: getComputedStyle(document.body).backgroundColor,
          text: getComputedStyle(pm).color,
          spans: [...pm.querySelectorAll("[data-text-color], [data-background-color]")].map((span) => ({ kind: span.hasAttribute("data-text-color") ? "text" : "background", name: span.getAttribute("data-text-color") ?? span.getAttribute("data-background-color"), color: getComputedStyle(span).color, background: getComputedStyle(span).backgroundColor })),
          tint: root.getPropertyValue("--x-color-tint").trim(),
        }
      })
      const pageColor = parseRgb(facts.page)
      const textColor = parseRgb(facts.text)
      for (const span of facts.spans) {
        if (span.kind === "text") {
          const ratio = contrast(parseRgb(span.color), pageColor)
          if (ratio < lowestText.ratio) lowestText = { ratio, theme, name: span.name }
        } else {
          const ratio = contrast(textColor, over(parseRgb(span.background), pageColor))
          if (ratio < lowestTint.ratio) lowestTint = { ratio, theme, name: span.name }
        }
      }
    }
    await page.locator('.x-toolbar-select[aria-label="Document theme"]').selectOption("default")
    add(
      "On each of the 14 themes, each text colour keeps 4.5:1 or better on the page, and the default text keeps 4.5:1 or better on each background tint (computed in the page)",
      lowestText.ratio >= 4.5 && lowestTint.ratio >= 4.5,
      `lowest text ${lowestText.ratio.toFixed(2)}:1 (${lowestText.name} on ${lowestText.theme}), lowest tint ${lowestTint.ratio.toFixed(2)}:1 (${lowestTint.name} on ${lowestTint.theme})`,
    )

    // Unit 31A: bold and a colour on the same word, typed in a real editor.
    // 1.2.0 saved `<span style="color: red">**bold**</span> **text**`.
    await importDocument(page, "Bold Check.md", "Start line\n")
    await editor(page).locator("p").first().click()
    await page.keyboard.press("End")
    await page.keyboard.press("Enter")
    await page.keyboard.type("Plain then bold text here and more.")
    await sleep(200)
    // Bold on "bold text here", then red on "bold" alone, then the same
    // with a colour that ends with the bold, then a background over all.
    const selectText = async (needle) => {
      await selectWord(page, needle)
      return selectedText(page)
    }
    await selectText("bold text here")
    await page.keyboard.press(`${MOD}+b`)
    await sleep(150)
    await selectText("bold")
    await pickFromMenu(page, "text", "red")
    await selectText("here")
    await pickFromMenu(page, "text", "blue")
    await selectText("and more")
    await page.keyboard.press(`${MOD}+i`)
    await sleep(150)
    await selectText("more")
    await pickFromMenu(page, "background", "yellow")
    await sleep(400)
    const boldExport = await exportMarkdown(page)
    const boldLine = boldExport.split("\n").find((line) => line.startsWith("Plain then")) ?? ""
    const boldRuns = () =>
      page.evaluate(() => {
        const paragraph = [...document.querySelectorAll("#editor-root .ProseMirror p")].find((element) => element.textContent.startsWith("Plain then"))
        const runs = []
        const walker = document.createTreeWalker(paragraph, NodeFilter.SHOW_TEXT)
        for (let node = walker.nextNode(); node; node = walker.nextNode()) {
          const marks = []
          for (let element = node.parentElement; element && element !== paragraph; element = element.parentElement) {
            if (element.matches("strong")) marks.push("bold")
            if (element.matches("em")) marks.push("italic")
            if (element.hasAttribute("data-text-color")) marks.push(`text=${element.getAttribute("data-text-color")}`)
            if (element.hasAttribute("data-background-color")) marks.push(`background=${element.getAttribute("data-background-color")}`)
          }
          runs.push(`${node.textContent}[${marks.sort().join(",")}]`)
        }
        return runs
      })
    const runsBefore = await boldRuns()
    await page.reload()
    await editor(page).waitFor({ timeout: TIMEOUT_MS })
    await page.waitForFunction(() => [...document.querySelectorAll("#editor-root .ProseMirror p")].some((element) => element.textContent.startsWith("Plain then")), null, { timeout: TIMEOUT_MS })
    await sleep(500)
    const runsAfter = await boldRuns()
    const boldExportAgain = await exportMarkdown(page)
    await page.getByRole("radio", { name: "Side by side" }).click()
    await page.locator(".x-source .cm-content").waitFor({ timeout: 5000 })
    await sleep(400)
    const boldSource = (await sourceText(page)) ?? ""
    await page.getByRole("radio", { name: "Editor" }).click()
    await sleep(200)
    const wantLine = 'Plain then **<span style="color: red">bold</span> text <span style="color: blue">here</span>** *and <span style="background-color: yellow">more</span>*.'
    add(
      "Unit 31A: in a real editor, bold on \"bold text here\" with red on \"bold\" and blue on \"here\", and italic on \"and more\" with a yellow background on \"more\", save with each bold and italic in one piece. The Markdown of Export, the source, and the Export after a reload are the same line, and the marks of each run come back after the reload",
      boldLine === wantLine &&
        boldLine.split("**").length === 3 &&
        boldExportAgain.split("\n").find((line) => line.startsWith("Plain then")) === wantLine &&
        boldSource.includes(wantLine) &&
        JSON.stringify(runsAfter) === JSON.stringify(runsBefore) &&
        runsBefore.includes("bold[bold,text=red]") &&
        runsBefore.includes("more[background=yellow,italic]"),
      JSON.stringify({ boldLine, runsBefore, runsAfter, sourceHas: boldSource.includes(wantLine) }),
    )

    // Unit 31A: the last colour of Mod+Shift+H is a value of this machine.
    // With no stored value and with a broken one, the key does nothing and
    // the browser runs no action of its own. A pick lasts after a reload,
    // and Reset all of Page setup keeps it.
    const lastKey = async (word) => {
      await selectWord(page, word)
      // WHY no `once`: the presses of Meta and Shift come first.
      await page.evaluate(() => {
        window.__xShiftH = null
        window.__xShiftHListener = (event) => {
          if (event.key.toLowerCase() === "h" && event.shiftKey) window.__xShiftH = event.defaultPrevented
        }
        window.addEventListener("keydown", window.__xShiftHListener)
      })
      await page.keyboard.press(`${MOD}+Shift+h`)
      await sleep(200)
      const prevented = await page.evaluate(() => {
        window.removeEventListener("keydown", window.__xShiftHListener)
        return window.__xShiftH
      })
      return { prevented, spans: (await colorSpans(page)).filter((span) => span.text === word) }
    }
    await importDocument(page, "Last Color Check.md", "Last: kappa lambda mu nu xi omicron.\n")
    await page.evaluate(() => localStorage.removeItem("x-editor.last-color"))
    await page.reload()
    await editor(page).waitFor({ timeout: TIMEOUT_MS })
    await sleep(500)
    const noValue = await lastKey("kappa")
    await page.evaluate(() => localStorage.setItem("x-editor.last-color", '{"kind":"text","name":"teal"}'))
    const brokenValue = await lastKey("lambda")
    await page.evaluate(() => localStorage.setItem("x-editor.last-color", "{not json"))
    const brokenText = await lastKey("lambda")
    await selectWord(page, "mu")
    await pickFromMenu(page, "background", "purple")
    const storedPick = await page.evaluate(() => localStorage.getItem("x-editor.last-color"))
    await page.reload()
    await editor(page).waitFor({ timeout: TIMEOUT_MS })
    await sleep(500)
    const afterReload = await lastKey("nu")
    await runPalette(page, "Open page setup")
    await page.locator(".x-page-setup-reset-all").click().catch(() => {})
    await sleep(200)
    if (await page.locator(".x-settings-backdrop").isVisible()) await page.locator(".x-settings-close").click()
    await sleep(200)
    const afterReset = await lastKey("xi")
    const storedAfterReset = await page.evaluate(() => localStorage.getItem("x-editor.last-color"))
    add(
      "Unit 31A: with no stored last colour, and with a stored name outside the 9 or a broken text, Mod+Shift+H takes the key (default prevented) and colours nothing. A pick from the menu stores {\"kind\":\"background\",\"name\":\"purple\"}, the key applies it after a reload, and Reset all of Page setup keeps it",
      noValue.prevented === true &&
        noValue.spans.length === 0 &&
        brokenValue.prevented === true &&
        brokenValue.spans.length === 0 &&
        brokenText.prevented === true &&
        brokenText.spans.length === 0 &&
        storedPick === '{"kind":"background","name":"purple"}' &&
        afterReload.spans.length === 1 &&
        afterReload.spans[0]?.kind === "background" &&
        afterReload.spans[0]?.name === "purple" &&
        afterReset.spans.length === 1 &&
        afterReset.spans[0]?.name === "purple" &&
        storedAfterReset === storedPick,
      JSON.stringify({ noValue, brokenValue, brokenText, storedPick, afterReload, afterReset, storedAfterReset }),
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
    await page.locator(".x-toolbar").screenshot({ path: path.join(outDir, "colors-toolbar-1200.png") })
    await page.setViewportSize({ width: 1280, height: 900 })
    add("The toolbar with the colour button stays on one row in a window 1200 pixels wide, with the sidebar open", toolbarRows.rows === 1, JSON.stringify(toolbarRows))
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
      const spans = await colorSpans(ipadPage)
      return spans.length >= 21 ? spans : null
    })
    const ipadTextOk = NAMES.filter((name) => name !== "red").every((name) => (ipadSpans ?? []).some((span) => span.kind === "text" && span.name === name && span.color === shades[name].light))
    add(`WebKit, "${DEVICE}" over https: the colours of the first client show with the light shades`, ipadSpans !== null && ipadTextOk, `spans ${ipadSpans?.length ?? 0}`)
    await editor(ipadPage).tap()
    await selectWord(ipadPage, "tred")
    await pickFromMenu(ipadPage, "text", "red", { tap: true })
    await ipadPage.screenshot({ path: path.join(outDir, "colors-ipad.png") })
    const ipadRed = (await colorSpans(ipadPage)).filter((span) => span.text === "tred")
    const ipadSelection = await selectedText(ipadPage)
    await selectWord(ipadPage, "bred")
    await ipadPage.locator('.x-toolbar-button[data-toolbar-id="color"]').tap()
    await ipadPage.locator(".x-color-menu:not([hidden])").waitFor({ timeout: 5000 })
    await ipadPage.screenshot({ path: path.join(outDir, "colors-ipad-menu.png") })
    await ipadPage.locator(".x-color-menu-item[data-kind='background'][data-name='red']").tap()
    await sleep(200)
    const ipadBackground = (await colorSpans(ipadPage)).filter((span) => span.text === "bred")
    await ipadPage.locator('.x-toolbar-button[data-toolbar-id="color"]').tap()
    await ipadPage.locator(".x-color-menu:not([hidden])").waitFor({ timeout: 5000 })
    // A tap low in the page, away from the menu.
    const outside = await ipadPage.evaluate(() => ({ x: Math.round(window.innerWidth * 0.6), y: window.innerHeight - 40 }))
    await ipadPage.touchscreen.tap(outside.x, outside.y)
    await sleep(200)
    const ipadClosed = await ipadPage.locator(".x-color-menu:not([hidden])").count()
    add(
      `WebKit iPad with touch: a tap on the toolbar button and on "Text color: Red" colours the selected word and keeps it selected, a tap on "Background color: Red" adds the tint, and a tap outside closes the menu`,
      ipadRed.length === 1 && ipadRed[0]?.color === shades.red.light && ipadSelection === "tred" && ipadBackground.length === 1 && ipadBackground[0]?.kind === "background" && ipadClosed === 0,
      JSON.stringify({ ipadRed, ipadSelection, ipadBackground, ipadClosed }),
    )
    // Unit 31A: the last colour of the iPad page lasts after a reload. The
    // last pick of the iPad was the red background.
    const ipadStored = await ipadPage.evaluate(() => localStorage.getItem("x-editor.last-color"))
    await ipadPage.reload()
    await ipadPage.waitForSelector(".milkdown .ProseMirror h1", { timeout: TIMEOUT_MS })
    await sleep(800)
    await editor(ipadPage).tap()
    await selectWord(ipadPage, "tgray")
    await ipadPage.keyboard.press("Meta+Shift+h")
    await sleep(300)
    const ipadKey = (await colorSpans(ipadPage)).filter((span) => span.text === "tgray")
    add(
      "WebKit iPad, Unit 31A: the last colour (Background color: Red) is stored on the iPad and applies with Cmd+Shift+H after a reload",
      ipadStored === '{"kind":"background","name":"red"}' && ipadKey.some((span) => span.kind === "background" && span.name === "red"),
      JSON.stringify({ ipadStored, ipadKey }),
    )
    const filesStatus = ipadFailed.filter((entry) => entry === "404 /files/status").length
    const otherFailed = ipadFailed.filter((entry) => entry !== "404 /files/status")
    const otherErrors = ipadErrors.filter((text) => !text.includes("status of 404")).length + Math.max(0, ipadErrors.filter((text) => text.includes("status of 404")).length - filesStatus)
    add("No console error and no failed request in the iPad page, except the 404 of /files/status of a listener with no Files routes", otherFailed.length === 0 && otherErrors === 0, JSON.stringify({ errors: ipadErrors, failed: ipadFailed }))
    await ipad.close()
    await writeFile(path.join(outDir, "colors-check.md"), COLORS_MD)
    await writeFile(path.join(outDir, "round-trip.md"), ROUND_TRIP_MD)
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
