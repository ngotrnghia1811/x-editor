#!/usr/bin/env node
// Unit 38A: a real browser check of the toolbar changes, in the plain web
// build and in the iPad web app, with no Electron. It builds the hub and the
// editor, and starts in this process, on free ports, never 17017 or 17018:
// - a test hub (`packages/hub/dist`) with Drive off, and its TLS listener
//   with a test certificate from openssl (`lib/test-tls.mjs`) for the iPad
//   web app,
// - `vite preview` of the editor on a loopback origin for Chromium.
// Chromium rows: the Page setup note, the Document theme list, and the
// theme button are gone from the toolbar. The heading control is one small
// square button, with a menu that works by mouse and by keyboard. Settings,
// Toolbar: the order by a mouse drag and by Alt and an arrow key, the Show
// switch, unknown saved ids, Reset, and a shortcut of a hidden button. The
// floating toolbar: on, drag, kept after a reload, kept inside a small
// window, rotate, fold and unfold, Bold from it, and a click that stays on
// it. The Master theme. The palette paths to the theme picker and Page
// setup. A finger on a touch screen. No console error.
// WebKit rows, iPad Pro 11 profile over https: the same controls with taps.
//
// WHY `ignoreHTTPSErrors` in WebKit: the same reason as
// `verify-ipad-browser.mjs`. Playwright WebKit on macOS trusts the system
// trust store only, and the test CA stays out of it.
//
// Usage: node scripts/verify-toolbar-browser.mjs [--skip-build] [--out <dir>]
// Prints one line per check and a RESULT line. Exit code 1 on a failure.
import { spawn, spawnSync } from "node:child_process"
import { mkdir, mkdtemp, rm } from "node:fs/promises"
import { createRequire } from "node:module"
import net from "node:net"
import os from "node:os"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { chromium, devices, webkit } from "playwright"
import { createTestTls } from "./lib/test-tls.mjs"
import { HEADING_BUTTON, documentThemeOf, headingButtonText, listDocumentThemes, runPaletteCommand, setDocumentTheme, setHeading } from "./lib/toolbar-controls.mjs"

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const REPO_ROOT = path.resolve(__dirname, "..")
const EDITOR_DIR = path.join(REPO_ROOT, "packages/editor")
const HUB_DIR = path.join(REPO_ROOT, "packages/hub")
const TIMEOUT_MS = 20000
const REAL_PORTS = new Set([17017, 17018])
const DEVICE = "iPad Pro 11"
const MOD = process.platform === "darwin" ? "Meta" : "Control"

// The default order of the bar entries (`toolbar/toolbar-layout.ts`).
const DEFAULT_ORDER = [
  "undo",
  "redo",
  "heading",
  "bold",
  "italic",
  "strikethrough",
  "inline-code",
  "highlight",
  "size",
  "color",
  "link",
  "bullet-list",
  "ordered-list",
  "task-list",
  "blockquote",
  "code-block",
  "table",
  "hr",
  "image",
  "line-numbers",
  "export",
  "import",
  "split-layout",
  "view-switch",
]
const FLOATING_DEFAULT = ["bold", "italic", "highlight", "color", "size", "link", "heading"]
const ORDER_KEY = "x-editor.toolbar-order"
const HIDDEN_KEY = "x-editor.toolbar-hidden"
const FLOATING_KEY = "x-editor.toolbar-floating"

const MASTER_DOC = [
  "# Master theme",
  "",
  "A paragraph with **bold**, *italic*, `inline code`, and a [link](https://example.com).",
  "",
  "## A list",
  "",
  "- First item",
  "- Second item",
  "",
  "> A quote for the Master theme.",
  "",
  "```js",
  "const value = 1",
  "```",
  "",
  "Last paragraph.",
  "",
].join("\n")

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
  while (Date.now() < end) {
    const value = await check()
    if (value) return value
    await sleep(120)
  }
  return null
}

function editor(page) {
  return page.locator("#editor-root .milkdown .ProseMirror").first()
}

const stored = (page, key) => page.evaluate((name) => localStorage.getItem(name), key)

async function reload(page) {
  await page.reload()
  await editor(page).waitFor({ timeout: TIMEOUT_MS })
  await sleep(300)
}

// The relative luminance and the contrast ratio of WCAG 2, from "#rrggbb".
function luminance(rgb) {
  const [r, g, b] = rgb.map((value) => {
    const channel = value / 255
    return channel <= 0.03928 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

function hexToRgb(hex) {
  const long = /^#([0-9a-f])([0-9a-f])([0-9a-f])$/i.exec(hex ?? "")
  const full = long ? `#${long[1]}${long[1]}${long[2]}${long[2]}${long[3]}${long[3]}` : hex
  const match = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})/i.exec(full ?? "")
  return match ? [parseInt(match[1], 16), parseInt(match[2], 16), parseInt(match[3], 16)] : null
}

function contrast(foreground, background) {
  const a = hexToRgb(foreground)
  const b = hexToRgb(background)
  if (!a || !b) return 0
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x)
  return (light + 0.05) / (dark + 0.05)
}

// The state of the main bar: the entries in the order of the page, the
// hidden ones, and the number of separators. The floating bar is another
// element, and its buttons are not children of `.x-toolbar`.
function barState(page) {
  return page.evaluate(() => {
    const root = document.querySelector(".x-toolbar")
    const idOf = (element) => element.dataset.toolbarId ?? (element.classList.contains("x-view-switch") ? "view-switch" : null)
    const entries = root ? [...root.children].filter((element) => idOf(element) !== null) : []
    return {
      visible: entries.filter((element) => !element.hidden).map(idOf),
      hidden: entries.filter((element) => element.hidden).map(idOf),
      separators: root ? root.querySelectorAll(":scope > .x-toolbar-separator").length : -1,
      selects: root ? root.querySelectorAll("select").length : -1,
      notes: root ? root.querySelectorAll(".x-toolbar-note").length : -1,
      themeControls: root ? root.querySelectorAll('[data-toolbar-id="theme"], [data-toolbar-id="theme-picker"], [aria-label="Choose theme"], [aria-label="Document theme"]').length : -1,
      text: root?.textContent ?? "",
    }
  })
}

function floatFacts(page) {
  return page.evaluate(() => {
    const element = document.querySelector(".x-floating-toolbar")
    if (!element) return null
    const rect = element.getBoundingClientRect()
    return {
      left: rect.left,
      top: rect.top,
      width: rect.width,
      height: rect.height,
      right: rect.right,
      bottom: rect.bottom,
      vw: window.innerWidth,
      vh: window.innerHeight,
      hidden: element.hidden,
      folded: element.dataset.folded,
      vertical: element.dataset.vertical,
      dragging: element.dataset.dragging ?? null,
      role: element.getAttribute("role"),
      label: element.getAttribute("aria-label"),
      ids: [...element.querySelectorAll(".x-floating-buttons [data-toolbar-id]")].map((button) => button.dataset.toolbarId),
    }
  })
}

// The place that `floatingPlace` computes for a fraction.
const expectedSpot = (fraction, size, view) => 8 + Math.max(0, view - size - 16) * fraction

async function openSettings(page, paletteLabel, section) {
  await runPaletteCommand(page, paletteLabel)
  await page.locator(`.x-settings-panel[data-section='${section}']`).waitFor({ state: "visible", timeout: 5000 })
}

async function closeSettings(page) {
  if (await page.locator(".x-settings-backdrop:not([hidden])").count()) await page.locator(".x-settings-close").click()
  await sleep(150)
}

const barRow = (page, id) => page.locator(`[data-toolbar-list="bar"] [data-toolbar-row="${id}"]`)
const gripOf = (page, id) => barRow(page, id).locator(".x-toolbar-grip")
const showSwitch = (page, name) => page.locator(`[data-toolbar-list="bar"] input[aria-label="Show ${name}"]`)

// A drag of a grip with the mouse. Returns the drop mark on the target row
// just before the button goes up.
async function dragRow(page, handle, target, where) {
  await handle.scrollIntoViewIfNeeded()
  const from = await handle.boundingBox()
  const to = await target.boundingBox()
  if (!from || !to) throw new Error("no box for the drag")
  const sx = from.x + from.width / 2
  const sy = from.y + from.height / 2
  const tx = to.x + to.width / 2
  const ty = where === "before" ? to.y + 3 : to.y + to.height - 3
  await page.mouse.move(sx, sy)
  await page.mouse.down()
  await page.mouse.move(sx + 4, sy + (ty < sy ? -8 : 8), { steps: 2 })
  await page.mouse.move(tx, ty, { steps: 12 })
  const mark = await target.getAttribute("data-drop")
  await page.mouse.up()
  await sleep(150)
  return mark
}

// A finger on a touch screen, by the DevTools protocol.
async function finger(cdp, from, to, { holdMs = 0, steps = 10 } = {}) {
  const send = (type, points) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: points })
  await send("touchStart", [{ x: from.x, y: from.y }])
  if (holdMs) await sleep(holdMs)
  for (let step = 1; step <= steps; step += 1) {
    await send("touchMove", [{ x: from.x + ((to.x - from.x) * step) / steps, y: from.y + ((to.y - from.y) * step) / steps }])
    await sleep(16)
  }
  await send("touchEnd", [])
  await sleep(200)
}

const center = (box) => ({ x: box.x + box.width / 2, y: box.y + box.height / 2 })

// Unit 38D: waits until `check` (it runs in the page, with `arg`) returns
// true 300 ms in a row, for at most 5 s. It never throws. A `check` that
// returns something else than true gives the facts of the page, and the last
// facts go into the evidence of the row.
// WHY: ProseMirror reads the selection of the page on `selectionchange` and
// a key reads the state of ProseMirror. A key that follows a pick or another
// key too early acts on the old selection. One run of the heading menu row
// pressed Enter in an H2 and the button still read H2, with the caret in an
// H2 (log of unit 38C, `toolbar.log`). Observation: the new heading holds
// more text after the caret ("Menu heading a link."), because the key
// `Mod+End` stops at the end of a visual line. Inference: Enter came before
// ProseMirror read the caret that End set, so Enter split the heading into
// two H2 and the caret stayed in an H2. No run of unit 38D showed it.
async function holdState(page, check, arg, { timeoutMs = 5000, stableMs = 300 } = {}) {
  const started = Date.now()
  let stableSince = null
  let last = null
  while (Date.now() - started < timeoutMs) {
    last = await page.evaluate(check, arg)
    if (last === true) stableSince ??= Date.now()
    else stableSince = null
    if (stableSince !== null && Date.now() - stableSince >= stableMs) return { ok: true, waitedMs: Date.now() - started }
    await sleep(50)
  }
  return { ok: false, waitedMs: Date.now() - started, last }
}

// The caret goes to the end of the document, a new paragraph starts, the
// text is typed, and the new line is selected.
async function typeLineAndSelect(page, text) {
  await editor(page).focus()
  await page.keyboard.press(`${MOD}+End`)
  await page.keyboard.press("Enter")
  await page.keyboard.type(text)
  await page.keyboard.press("Shift+Home")
}

const rows = []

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
  const outDir = outIndex >= 0 && process.argv[outIndex + 1] ? path.resolve(process.argv[outIndex + 1]) : await mkdtemp(path.join(os.tmpdir(), "x-editor-toolbar-shots-"))
  await mkdir(outDir, { recursive: true })
  const shot = (page, name, options = {}) => page.screenshot({ path: path.join(outDir, name), ...options })

  const { startHub } = hubRequire("./dist/lib.js")
  const work = await mkdtemp(path.join(os.tmpdir(), "x-editor-verify-toolbar-"))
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
    console.log(`Test hub ${hubUrl} and ${webOrigin} (X_EDITOR_DRIVE=0), data in ${work}. Preview ${appOrigin}/. Screenshots in ${outDir}`)

    const chromiumBrowser = await chromium.launch()
    browsers.push(chromiumBrowser)
    const context = await chromiumBrowser.newContext({ viewport: { width: 1412, height: 1097 } })
    const page = await context.newPage()
    const consoleErrors = []
    page.on("console", (message) => {
      if (message.type() === "error") consoleErrors.push(message.text())
    })
    page.on("pageerror", (error) => consoleErrors.push(String(error)))
    await page.goto(`${appOrigin}/`)
    await editor(page).waitFor({ timeout: TIMEOUT_MS })
    await sleep(500)

    // 1. The three controls are gone, and the bar holds every button once.
    const start = await barState(page)
    add(
      "The toolbar has no Document theme list, no theme button, no Page setup note, and no native list: the bar holds the 24 entries in the default order, with 8 separators between the groups",
      start.selects === 0 &&
        start.notes === 0 &&
        start.themeControls === 0 &&
        !start.text.includes("Page setup:") &&
        JSON.stringify(start.visible) === JSON.stringify(DEFAULT_ORDER) &&
        start.hidden.length === 0 &&
        start.separators === 8,
      JSON.stringify({ selects: start.selects, notes: start.notes, themeControls: start.themeControls, visible: start.visible.length, hidden: start.hidden, separators: start.separators }),
    )
    await shot(page, "toolbar-default-1412x1097.png")

    // 2. A machine Color theme in Page setup puts no note in the bar.
    await openSettings(page, "Open page setup", "page-setup")
    await page.locator("#x-theme-choice-colors").selectOption("nord")
    await sleep(300)
    const colorsApplied = await page.evaluate(() => document.documentElement.dataset.xColors ?? null)
    await closeSettings(page)
    const withColors = await barState(page)
    await openSettings(page, "Open page setup", "page-setup")
    await page.locator("#x-theme-choice-colors").selectOption("document")
    await closeSettings(page)
    add(
      "While Page setup sets the colors (Nord), the bar still has no theme control and no \"Page setup:\" note",
      colorsApplied === "nord" && withColors.selects === 0 && withColors.notes === 0 && withColors.themeControls === 0 && !withColors.text.includes("Page setup:"),
      `colors ${colorsApplied}, ${JSON.stringify({ selects: withColors.selects, notes: withColors.notes, themeControls: withColors.themeControls })}`,
    )

    // 3. The Master theme, with a document that shows every kind of text.
    await page.locator(".x-file-transfer-input").setInputFiles({ name: "master-theme.md", mimeType: "text/markdown", buffer: Buffer.from(MASTER_DOC) })
    const imported = await waitUntil(async () => ((await editor(page).textContent().catch(() => "")) ?? "").includes("Last paragraph.") || null)
    const themes = await listDocumentThemes(page)
    await setDocumentTheme(page, "master")
    await sleep(400)
    const master = await page.evaluate(() => {
      const style = getComputedStyle(document.documentElement)
      const get = (name) => style.getPropertyValue(name).trim()
      const painted = (element) => {
        for (let node = element; node; node = node.parentElement) {
          const color = getComputedStyle(node).backgroundColor
          if (color && color !== "rgba(0, 0, 0, 0)" && color !== "transparent") return color
        }
        return null
      }
      const paragraph = document.querySelector("#editor-root .ProseMirror p")
      const toolbar = document.querySelector(".x-toolbar")
      return {
        theme: document.documentElement.dataset.xTheme ?? null,
        scheme: style.colorScheme,
        vars: {
          bg: get("--x-bg-color"),
          text: get("--x-text-color"),
          accent: get("--x-accent-color"),
          surface: get("--x-surface-color"),
          border: get("--x-border-color"),
          chromeText: get("--x-chrome-text-color"),
          chromeMuted: get("--x-chrome-muted-color"),
          danger: get("--x-danger-color"),
          warning: get("--x-warning-color"),
          success: get("--x-success-color"),
        },
        paragraphColor: paragraph ? getComputedStyle(paragraph).color : null,
        editorBackground: paragraph ? painted(paragraph) : null,
        toolbarBackground: toolbar ? getComputedStyle(toolbar).backgroundColor : null,
      }
    })
    const v = master.vars
    add(
      "The Master theme (the 15th theme, dark, from the oc2 theme) applies by the palette: #272626 page, white text, #8ef0c3 accent, #1e1e1e chrome, and text, accent, and status colors with a contrast of at least 4.5 to 1",
      imported !== null &&
        themes.length === 15 &&
        themes.includes("master") &&
        master.theme === "master" &&
        master.scheme.includes("dark") &&
        JSON.stringify(hexToRgb(v.bg)) === "[39,38,38]" &&
        JSON.stringify(hexToRgb(v.text)) === "[255,255,255]" &&
        JSON.stringify(hexToRgb(v.accent)) === "[142,240,195]" &&
        JSON.stringify(hexToRgb(v.surface)) === "[30,30,30]" &&
        master.editorBackground === "rgb(39, 38, 38)" &&
        master.paragraphColor === "rgb(255, 255, 255)" &&
        master.toolbarBackground === "rgb(30, 30, 30)" &&
        contrast(v.text, v.bg) >= 4.5 &&
        contrast(v.accent, v.bg) >= 4.5 &&
        contrast(v.chromeText, v.surface) >= 4.5 &&
        contrast(v.chromeMuted, v.surface) >= 4.5 &&
        contrast(v.danger, v.bg) >= 4.5 &&
        contrast(v.warning, v.bg) >= 4.5 &&
        contrast(v.success, v.bg) >= 4.5,
      `imported ${imported !== null}, themes ${themes.length}, ${JSON.stringify(master)}, text ${contrast(v.text, v.bg).toFixed(2)}, accent ${contrast(v.accent, v.bg).toFixed(2)}, muted ${contrast(v.chromeMuted, v.surface).toFixed(2)}, danger ${contrast(v.danger, v.bg).toFixed(2)}`,
    )
    await shot(page, "master-theme-1412x1097.png")
    await page.locator(".x-toolbar").first().screenshot({ path: path.join(outDir, "toolbar-master.png") })

    // 4. Master in the theme picker, in Settings, and in the palette.
    await runPaletteCommand(page, "Choose theme")
    await page.locator(".x-theme-picker-backdrop:not([hidden])").waitFor({ timeout: 5000 })
    const pickerCards = await page.locator(".x-theme-card").count()
    const masterCard = await page.locator('.x-theme-card-preview[data-x-theme="master"]').count()
    await shot(page, "theme-picker-master.png")
    await page.keyboard.press("Escape")
    await page.locator(".x-theme-picker-backdrop:not([hidden])").waitFor({ state: "detached", timeout: 5000 }).catch(() => {})
    await openSettings(page, "Settings: Theme and left margin", "theme")
    const settingsMaster = await page.locator('#x-settings-theme-select option[value="master"]').count()
    await closeSettings(page)
    add(
      "Master shows in the theme picker (one card of 15), in the Settings theme list, and in the palette (Document theme: Master)",
      pickerCards === 15 && masterCard === 1 && settingsMaster === 1 && themes.includes("master"),
      `cards ${pickerCards}, master cards ${masterCard}, settings option ${settingsMaster}, palette ${themes.includes("master")}`,
    )

    // 5. Palette and Settings keep the paths of the two removed controls.
    await runPaletteCommand(page, "Open page setup")
    const pageSetupShown = await page.locator(".x-settings-panel[data-section='page-setup']").isVisible()
    await closeSettings(page)
    await runPaletteCommand(page, "Choose theme")
    const pickerShown = (await page.locator(".x-theme-picker-backdrop:not([hidden])").count()) === 1
    await page.keyboard.press("Escape")
    await page.locator(".x-theme-picker-backdrop:not([hidden])").waitFor({ state: "detached", timeout: 5000 }).catch(() => {})
    await page.keyboard.press(`${MOD}+,`)
    await page.getByRole("dialog", { name: "Settings" }).waitFor({ state: "visible", timeout: 5000 })
    const navItems = await page.locator(".x-settings-nav-item").allTextContents()
    await page.keyboard.press("Escape")
    await sleep(200)
    add(
      "The palette commands Open page setup and Choose theme still open Page setup and the theme picker, and Settings (Mod+,) lists the sections Theme and Toolbar",
      pageSetupShown && pickerShown && navItems.includes("Theme") && navItems.includes("Toolbar"),
      `page setup ${pageSetupShown}, picker ${pickerShown}, nav ${JSON.stringify(navItems)}`,
    )

    // 6. The heading button.
    await page.locator("#editor-root .ProseMirror p").first().click()
    const heading = page.locator(HEADING_BUTTON)
    const headingBox = await heading.boundingBox()
    const boldBox = await page.locator('.x-toolbar > .x-toolbar-button[data-toolbar-id="bold"]').boundingBox()
    const headingFacts = await heading.evaluate((element) => ({ tag: element.tagName, text: element.textContent?.trim(), label: element.getAttribute("aria-label"), popup: element.getAttribute("aria-haspopup"), expanded: element.getAttribute("aria-expanded") }))
    add(
      "The heading control is one small square button like the other tools: the same height as Bold, a width of at most 40 px, the text ¶ in a paragraph, and the name Text style with the current value",
      headingBox !== null &&
        boldBox !== null &&
        Math.abs(headingBox.height - boldBox.height) <= 1 &&
        headingBox.width <= 40 &&
        headingFacts.tag === "BUTTON" &&
        headingFacts.text === "\u00B6" &&
        headingFacts.label === "Text style, Paragraph" &&
        headingFacts.popup === "menu" &&
        headingFacts.expanded === "false",
      `heading ${JSON.stringify(headingBox)}, bold ${JSON.stringify(boldBox)}, ${JSON.stringify(headingFacts)}`,
    )

    // 7. The menu by mouse: the options, the check mark, the pick, and the follow of the caret.
    // A short new line, so that End and Enter act on one visual line.
    await editor(page).focus()
    await page.keyboard.press(`${MOD}+End`)
    await page.keyboard.press("Enter")
    await page.keyboard.type("Menu heading")
    await heading.click()
    const menu = page.locator(".x-choice-menu:not([hidden])")
    await menu.waitFor({ timeout: 5000 })
    const menuFacts = await page.evaluate(() => ({
      role: document.querySelector(".x-choice-menu:not([hidden])")?.getAttribute("role"),
      labels: [...document.querySelectorAll(".x-choice-menu:not([hidden]) .x-choice-menu-item")].map((item) => item.textContent?.trim()),
      checked: [...document.querySelectorAll(".x-choice-menu:not([hidden]) [aria-checked='true']")].map((item) => item.textContent?.trim()),
      expanded: document.querySelector('.x-toolbar > .x-toolbar-button[data-toolbar-id="heading"]')?.getAttribute("aria-expanded"),
    }))
    await shot(page, "heading-menu-1412x1097.png", { clip: { x: 0, y: 0, width: 760, height: 360 } })
    await menu.locator('.x-choice-menu-item[data-value="2"]').click()
    // Unit 38D: wait for the state that End and Enter need (the heading is
    // made, the menu is closed, the focus is in the editor, and the caret is
    // in the heading), not for 300 ms.
    const picked = await holdState(page, () => {
      const block = [...document.querySelectorAll("#editor-root .ProseMirror h2")].find((element) => element.textContent.startsWith("Menu heading"))
      const facts = {
        h2: document.querySelectorAll("#editor-root .ProseMirror h2").length,
        text: document.querySelector('.x-toolbar > .x-toolbar-button[data-toolbar-id="heading"]')?.textContent?.trim(),
        menuOpen: document.querySelectorAll(".x-choice-menu:not([hidden])").length,
        focusInEditor: document.activeElement?.closest(".ProseMirror") !== null,
        caretInHeading: block ? block.contains(window.getSelection()?.anchorNode ?? null) : null,
        h2Texts: [...document.querySelectorAll("#editor-root .ProseMirror h2")].map((element) => element.textContent),
      }
      return facts.h2 === 2 && facts.text === "H2" && facts.menuOpen === 0 && facts.focusInEditor && facts.caretInHeading === true ? true : facts
    })
    const afterPick = await page.evaluate(() => ({
      h2: document.querySelectorAll("#editor-root .ProseMirror h2").length,
      text: document.querySelector('.x-toolbar > .x-toolbar-button[data-toolbar-id="heading"]')?.textContent?.trim(),
      label: document.querySelector('.x-toolbar > .x-toolbar-button[data-toolbar-id="heading"]')?.getAttribute("aria-label"),
      menuOpen: document.querySelectorAll(".x-choice-menu:not([hidden])").length,
      focusInEditor: document.activeElement?.closest(".ProseMirror") !== null,
    }))
    await page.keyboard.press("End")
    // The caret is at the end when all the text of the heading is before it.
    const atEnd = await holdState(page, () => {
      const block = [...document.querySelectorAll("#editor-root .ProseMirror h2")].find((element) => element.textContent.startsWith("Menu heading"))
      const selection = window.getSelection()
      if (!block || !selection || selection.rangeCount === 0 || !selection.isCollapsed || !block.contains(selection.anchorNode)) return { inHeading: false }
      const before = document.createRange()
      before.selectNodeContents(block)
      before.setEnd(selection.anchorNode, selection.anchorOffset)
      return before.toString().length === block.textContent.length ? true : { inHeading: true, textBeforeCaret: before.toString() }
    })
    await page.keyboard.press("Enter")
    const entered = await holdState(page, () => document.querySelector('.x-toolbar > .x-toolbar-button[data-toolbar-id="heading"]')?.textContent?.trim() === "\u00B6" || document.querySelector('.x-toolbar > .x-toolbar-button[data-toolbar-id="heading"]')?.textContent?.trim())
    const afterEnter = await headingButtonText(page)
    const caretTag = await page.evaluate(() => (window.getSelection()?.anchorNode?.parentElement ?? null)?.closest("h1,h2,h3,h4,h5,h6,p")?.tagName ?? null)
    add(
      "The heading menu by mouse: it lists Paragraph and Heading 1 to 6 with the current one marked; a click on Heading 2 makes the paragraph a heading, the button reads H2 with the name Text style, Heading 2, the focus returns to the editor, and the button follows the caret (¶ in the next paragraph)",
      menuFacts.role === "menu" &&
        JSON.stringify(menuFacts.labels) === JSON.stringify(["Paragraph", "Heading 1", "Heading 2", "Heading 3", "Heading 4", "Heading 5", "Heading 6"]) &&
        JSON.stringify(menuFacts.checked) === '["Paragraph"]' &&
        menuFacts.expanded === "true" &&
        afterPick.h2 === 2 &&
        afterPick.text === "H2" &&
        afterPick.label === "Text style, Heading 2" &&
        afterPick.menuOpen === 0 &&
        afterPick.focusInEditor &&
        picked.ok &&
        atEnd.ok &&
        afterEnter === "\u00B6",
      `menu ${JSON.stringify(menuFacts)}, after pick ${JSON.stringify(afterPick)}, state after the pick ${JSON.stringify(picked)}, caret at the end after End ${JSON.stringify(atEnd)}, button after Enter ${JSON.stringify(entered)}, after Enter ${afterEnter} (caret in ${caretTag})`,
    )

    // 8. Every level, and the palette command of the same list.
    const texts = []
    for (const value of ["1", "3", "4", "5", "6", "0"]) {
      await setHeading(page, value)
      texts.push(await headingButtonText(page))
    }
    await runPaletteCommand(page, "Paragraph style: Heading 3")
    await sleep(200)
    const afterPalette = await headingButtonText(page)
    await setHeading(page, "0")
    add(
      "The button reads H1, H3, H4, H5, H6, and ¶ for each pick, and the palette command Paragraph style: Heading 3 still sets a heading (H3)",
      JSON.stringify(texts) === JSON.stringify(["H1", "H3", "H4", "H5", "H6", "\u00B6"]) && afterPalette === "H3",
      `texts ${JSON.stringify(texts)}, palette ${afterPalette}`,
    )

    // 9. The menu by keyboard, and the roving focus of the bar.
    await heading.focus()
    await page.keyboard.press("Enter")
    await menu.waitFor({ timeout: 5000 })
    const opened = await page.evaluate(() => ({ focus: document.activeElement?.textContent?.trim(), checked: document.activeElement?.getAttribute("aria-checked"), expanded: document.querySelector('.x-toolbar > .x-toolbar-button[data-toolbar-id="heading"]')?.getAttribute("aria-expanded") }))
    await page.keyboard.press("ArrowDown")
    const movedFocus = await page.evaluate(() => document.activeElement?.textContent?.trim())
    await page.keyboard.press("End")
    const endFocus = await page.evaluate(() => document.activeElement?.textContent?.trim())
    await page.keyboard.press("Home")
    await page.keyboard.press("ArrowDown")
    await page.keyboard.press("Enter")
    await sleep(300)
    const afterKeyPick = await page.evaluate(() => ({ text: document.querySelector('.x-toolbar > .x-toolbar-button[data-toolbar-id="heading"]')?.textContent?.trim(), h1: document.querySelectorAll("#editor-root .ProseMirror h1").length, menuOpen: document.querySelectorAll(".x-choice-menu:not([hidden])").length }))
    await heading.focus()
    await page.keyboard.press("Space")
    await menu.waitFor({ timeout: 5000 })
    await page.keyboard.press("Escape")
    await sleep(200)
    const afterEscape = await page.evaluate(() => ({ menuOpen: document.querySelectorAll(".x-choice-menu:not([hidden])").length, focusIsButton: document.activeElement === document.querySelector('.x-toolbar > .x-toolbar-button[data-toolbar-id="heading"]'), expanded: document.querySelector('.x-toolbar > .x-toolbar-button[data-toolbar-id="heading"]')?.getAttribute("aria-expanded") }))
    await page.locator('.x-toolbar > .x-toolbar-button[data-toolbar-id="bold"]').focus()
    await page.keyboard.press("ArrowRight")
    const rovingFocus = await page.evaluate(() => document.activeElement?.getAttribute("data-toolbar-id"))
    const tabStops = await page.evaluate(() => [...document.querySelectorAll(".x-toolbar > .x-toolbar-button")].filter((button) => button.tabIndex === 0 && button.dataset.toolbarId !== "export" && button.dataset.toolbarId !== "import" && button.dataset.toolbarId !== "split-layout").length)
    await setHeading(page, "0")
    add(
      "The heading menu by keyboard: Enter opens it with the focus on the current item, the arrow keys, Home, and End move, Enter picks (H1), Space opens, Escape closes and returns the focus to the button; the roving Tab stop works (ArrowRight from Bold goes to Italic, one Tab stop)",
      opened.focus === "Paragraph" &&
        opened.checked === "true" &&
        opened.expanded === "true" &&
        movedFocus === "Heading 1" &&
        endFocus === "Heading 6" &&
        afterKeyPick.text === "H1" &&
        afterKeyPick.h1 >= 1 &&
        afterKeyPick.menuOpen === 0 &&
        afterEscape.menuOpen === 0 &&
        afterEscape.focusIsButton &&
        afterEscape.expanded === "false" &&
        rovingFocus === "italic" &&
        tabStops === 1,
      `opened ${JSON.stringify(opened)}, arrow ${movedFocus}, end ${endFocus}, pick ${JSON.stringify(afterKeyPick)}, escape ${JSON.stringify(afterEscape)}, roving ${rovingFocus}, tab stops ${tabStops}`,
    )

    // 10. Settings, Toolbar: the list, and a drag of Bold above Undo by the mouse.
    await openSettings(page, "Settings: Toolbar", "toolbar")
    const listFacts = await page.evaluate(() => {
      const ids = (list) => [...document.querySelectorAll(`[data-toolbar-list="${list}"] [data-toolbar-row]`)].map((row) => row.getAttribute("data-toolbar-row"))
      const first = document.querySelector('[data-toolbar-list="bar"] [data-toolbar-row="bold"]')
      return {
        bar: ids("bar"),
        floating: ids("floating"),
        grip: first?.querySelector(".x-toolbar-grip")?.getAttribute("aria-label") ?? null,
        show: first?.querySelector("input[type=checkbox]")?.getAttribute("aria-label") ?? null,
        floatingSwitch: document.querySelector(".x-toolbar-floating-enabled")?.getAttribute("aria-label") ?? null,
        floatingOn: document.querySelector(".x-toolbar-floating-enabled")?.checked ?? null,
        reset: document.querySelector(".x-toolbar-reset")?.getAttribute("aria-label") ?? null,
      }
    })
    await shot(page, "settings-toolbar-1412x1097.png")
    const mark = await dragRow(page, gripOf(page, "bold"), barRow(page, "undo"), "before")
    const movedOrder = ["bold", ...DEFAULT_ORDER.filter((id) => id !== "bold")]
    const afterDrag = await barState(page)
    const settingsOrder = await page.evaluate(() => [...document.querySelectorAll('[data-toolbar-list="bar"] [data-toolbar-row]')].map((row) => row.getAttribute("data-toolbar-row")))
    const savedOrder = JSON.parse((await stored(page, ORDER_KEY)) ?? "null")
    add(
      "Settings, Toolbar lists the 24 bar buttons and 22 floating buttons (no view switch and no split layout button) (each with a grip named Move <name> and a Show switch); a mouse drag of Bold above Undo shows a drop line, moves the button in the bar and the list, and saves the order",
      JSON.stringify(listFacts.bar) === JSON.stringify(DEFAULT_ORDER) &&
        listFacts.floating.length === 22 &&
        !listFacts.floating.includes("view-switch") &&
        !listFacts.floating.includes("split-layout") &&
        listFacts.grip === "Move Bold" &&
        listFacts.show === "Show Bold" &&
        listFacts.floatingSwitch === "Show the floating toolbar" &&
        listFacts.floatingOn === false &&
        listFacts.reset === "Reset the toolbar" &&
        mark === "before" &&
        JSON.stringify(afterDrag.visible) === JSON.stringify(movedOrder) &&
        JSON.stringify(settingsOrder) === JSON.stringify(movedOrder) &&
        JSON.stringify(savedOrder) === JSON.stringify(movedOrder),
      `list ${JSON.stringify({ ...listFacts, bar: listFacts.bar.length, floating: listFacts.floating.length })}, drop mark ${mark}, bar ${JSON.stringify(afterDrag.visible.slice(0, 4))}, saved ${JSON.stringify(savedOrder?.slice(0, 4))}`,
    )

    // 11. The order after a reload, and the keys of a grip.
    await closeSettings(page)
    await reload(page)
    const afterReload = await barState(page)
    await openSettings(page, "Settings: Toolbar", "toolbar")
    await gripOf(page, "bold").focus()
    await page.keyboard.press("Alt+ArrowDown")
    await sleep(200)
    const afterAltDown = await barState(page)
    const focusKept = await page.evaluate(() => document.activeElement?.getAttribute("aria-label"))
    await page.keyboard.press("Alt+ArrowUp")
    await sleep(200)
    const afterAltUp = await barState(page)
    add(
      "The order stays after a reload; Alt and ArrowDown on a grip moves Bold down one place (after Undo), Alt and ArrowUp moves it back, and the focus stays on the grip",
      JSON.stringify(afterReload.visible) === JSON.stringify(movedOrder) &&
        JSON.stringify(afterAltDown.visible.slice(0, 3)) === JSON.stringify(["undo", "bold", "redo"]) &&
        focusKept === "Move Bold" &&
        JSON.stringify(afterAltUp.visible) === JSON.stringify(movedOrder),
      `after reload ${JSON.stringify(afterReload.visible.slice(0, 4))}, Alt+Down ${JSON.stringify(afterAltDown.visible.slice(0, 4))}, focus ${focusKept}, Alt+Up ${JSON.stringify(afterAltUp.visible.slice(0, 4))}`,
    )

    // 12. A hidden button: the switch, the reload, and the shortcut.
    await page.locator(".x-toolbar-reset").click()
    await sleep(200)
    await showSwitch(page, "Strikethrough").uncheck()
    await sleep(200)
    const afterHide = await barState(page)
    const savedHidden = JSON.parse((await stored(page, HIDDEN_KEY)) ?? "null")
    await closeSettings(page)
    await reload(page)
    const hiddenAfterReload = await barState(page)
    await openSettings(page, "Settings: Toolbar", "toolbar")
    const switchAfterReload = await showSwitch(page, "Strikethrough").isChecked()
    add(
      "The Show switch hides one button (Strikethrough): the bar loses it and keeps the other 23, the order stays, the choice is saved and stays after a reload, and the switch stays off",
      afterHide.hidden.length === 1 &&
        afterHide.hidden[0] === "strikethrough" &&
        afterHide.visible.length === 23 &&
        JSON.stringify(savedHidden) === '["strikethrough"]' &&
        JSON.stringify(hiddenAfterReload.hidden) === '["strikethrough"]' &&
        hiddenAfterReload.visible.length === 23 &&
        switchAfterReload === false,
      `hidden ${JSON.stringify(afterHide.hidden)}, saved ${JSON.stringify(savedHidden)}, after reload ${JSON.stringify(hiddenAfterReload.hidden)}, switch ${switchAfterReload}`,
    )

    // 13. Unknown saved ids, and the place of a new button.
    await closeSettings(page)
    await page.evaluate(
      ([orderKey, hiddenKey]) => {
        localStorage.setItem(orderKey, JSON.stringify(["bold", "ghost", "undo"]))
        localStorage.setItem(hiddenKey, JSON.stringify(["ghost", "strikethrough"]))
      },
      [ORDER_KEY, HIDDEN_KEY],
    )
    await reload(page)
    const withGhost = await barState(page)
    const all = [...withGhost.visible, ...withGhost.hidden]
    add(
      "A saved order with an unknown id (ghost) drops it: the bar holds each of the 24 entries once, keeps the saved order of Bold and Undo, puts the new buttons at their default place (Redo after Undo), and keeps the hidden Strikethrough",
      !all.includes("ghost") &&
        new Set(all).size === 24 &&
        all.length === 24 &&
        withGhost.visible.indexOf("bold") < withGhost.visible.indexOf("undo") &&
        withGhost.visible.indexOf("redo") === withGhost.visible.indexOf("undo") + 1 &&
        JSON.stringify(withGhost.hidden) === '["strikethrough"]',
      `visible ${JSON.stringify(withGhost.visible)}, hidden ${JSON.stringify(withGhost.hidden)}`,
    )

    // 14. Reset.
    await openSettings(page, "Settings: Toolbar", "toolbar")
    await page.locator(".x-toolbar-reset").click()
    await sleep(250)
    const afterResetState = await barState(page)
    const keysAfterReset = [await stored(page, ORDER_KEY), await stored(page, HIDDEN_KEY), await stored(page, FLOATING_KEY)]
    const switchesOn = await page.evaluate(() => [...document.querySelectorAll('[data-toolbar-list="bar"] input[type=checkbox]')].every((box) => box.checked))
    await closeSettings(page)
    await reload(page)
    const resetAfterReload = await barState(page)
    add(
      "Reset restores the default order, shows every button, turns every switch on, and removes the three saved keys; the default stays after a reload",
      JSON.stringify(afterResetState.visible) === JSON.stringify(DEFAULT_ORDER) &&
        afterResetState.hidden.length === 0 &&
        switchesOn &&
        keysAfterReset.every((value) => value === null) &&
        JSON.stringify(resetAfterReload.visible) === JSON.stringify(DEFAULT_ORDER),
      `visible ${afterResetState.visible.length}, hidden ${afterResetState.hidden.length}, keys ${JSON.stringify(keysAfterReset)}, switches ${switchesOn}`,
    )

    // 15. The shortcut of a hidden button.
    await openSettings(page, "Settings: Toolbar", "toolbar")
    await showSwitch(page, "Bold").uncheck()
    await sleep(200)
    const boldHidden = await page.locator('.x-toolbar > [data-toolbar-id="bold"]').isVisible()
    await closeSettings(page)
    await typeLineAndSelect(page, "Hidden bold shortcut")
    await page.keyboard.press(`${MOD}+b`)
    await sleep(300)
    const strongText = await page.evaluate(() => [...document.querySelectorAll("#editor-root .ProseMirror strong")].map((element) => element.textContent))
    add(
      "A shortcut works when its button is hidden: with Bold hidden in the bar, Mod+B makes the selected text bold",
      boldHidden === false && strongText.some((text) => text?.includes("Hidden bold shortcut")),
      `bold visible ${boldHidden}, strong ${JSON.stringify(strongText)}`,
    )
    await openSettings(page, "Settings: Toolbar", "toolbar")
    await page.locator(".x-toolbar-reset").click()
    await closeSettings(page)

    // 16. The floating toolbar: off by default, on, and the default list.
    const floatOff = await floatFacts(page)
    await openSettings(page, "Settings: Toolbar", "toolbar")
    await page.locator(".x-toolbar-floating-enabled").check()
    await sleep(250)
    await closeSettings(page)
    await sleep(200)
    const floatOn = await floatFacts(page)
    const savedFloating = JSON.parse((await stored(page, FLOATING_KEY)) ?? "null")
    add(
      "The floating toolbar is off by default; the Settings switch turns it on with the default list (Bold, Italic, Highlight, Color, Size, Link, Heading) at x 0.5 and y 0.2 of the window, in a toolbar named Floating toolbar",
      (floatOff === null || floatOff.hidden) &&
        floatOn !== null &&
        !floatOn.hidden &&
        floatOn.role === "toolbar" &&
        floatOn.label === "Floating toolbar" &&
        JSON.stringify(floatOn.ids) === JSON.stringify(FLOATING_DEFAULT) &&
        savedFloating?.enabled === true &&
        Math.abs(floatOn.left - expectedSpot(0.5, floatOn.width, floatOn.vw)) < 1.5 &&
        Math.abs(floatOn.top - expectedSpot(0.2, floatOn.height, floatOn.vh)) < 1.5,
      `off ${JSON.stringify(floatOff && { hidden: floatOff.hidden })}, on ${JSON.stringify(floatOn)}, saved ${JSON.stringify(savedFloating)}`,
    )
    await shot(page, "floating-open-1412x1097.png")

    // 17. A drag of the grip, kept after a reload.
    const grip = page.locator(".x-floating-grip")
    const gripBox = await grip.boundingBox()
    const g = center(gripBox)
    await page.mouse.move(g.x, g.y)
    await page.mouse.down()
    await page.mouse.move(g.x - 100, g.y + 60, { steps: 4 })
    const dragging = (await floatFacts(page)).dragging
    await page.mouse.move(g.x - 300, g.y + 200, { steps: 10 })
    await page.mouse.up()
    await sleep(250)
    const dragged = await floatFacts(page)
    const savedAfterDrag = JSON.parse((await stored(page, FLOATING_KEY)) ?? "null")
    await reload(page)
    const afterDragReload = await floatFacts(page)
    add(
      "A drag of the grip moves the floating toolbar with the pointer (300 px left, 200 px down), saves the place as window fractions, and keeps it after a reload (within 1.5 px)",
      dragging === "true" &&
        dragged !== null &&
        dragged.dragging === null &&
        Math.abs(dragged.left - (floatOn.left - 300)) < 3 &&
        Math.abs(dragged.top - (floatOn.top + 200)) < 3 &&
        savedAfterDrag !== null &&
        savedAfterDrag.x > 0 &&
        savedAfterDrag.x < 0.5 &&
        savedAfterDrag.y > 0.2 &&
        afterDragReload !== null &&
        !afterDragReload.hidden &&
        Math.abs(afterDragReload.left - dragged.left) < 1.5 &&
        Math.abs(afterDragReload.top - dragged.top) < 1.5,
      `before ${floatOn.left.toFixed(1)},${floatOn.top.toFixed(1)}, after drag ${dragged?.left.toFixed(1)},${dragged?.top.toFixed(1)}, saved ${JSON.stringify(savedAfterDrag)}, after reload ${afterDragReload?.left.toFixed(1)},${afterDragReload?.top.toFixed(1)}`,
    )

    // 18. A small window keeps the bar inside, and a large window puts it back.
    await page.setViewportSize({ width: 640, height: 480 })
    await sleep(300)
    const small = await floatFacts(page)
    await page.setViewportSize({ width: 1412, height: 1097 })
    await sleep(300)
    const large = await floatFacts(page)
    add(
      "The floating toolbar stays inside a small window (640 by 480) and returns to its saved place when the window grows again (within 1.5 px)",
      small !== null &&
        small.left >= 0 &&
        small.top >= 0 &&
        small.right <= 640.5 &&
        small.bottom <= 480.5 &&
        large !== null &&
        Math.abs(large.left - dragged.left) < 1.5 &&
        Math.abs(large.top - dragged.top) < 1.5,
      `small ${JSON.stringify(small && { left: small.left, top: small.top, right: small.right, bottom: small.bottom })}, large ${large?.left.toFixed(1)},${large?.top.toFixed(1)}`,
    )

    // 19. Rotate, fold, unfold.
    await page.getByRole("button", { name: "Rotate the floating toolbar" }).click()
    await sleep(250)
    const vertical = await floatFacts(page)
    const rotatePressed = await page.getByRole("button", { name: "Rotate the floating toolbar" }).getAttribute("aria-pressed")
    await reload(page)
    const verticalAfterReload = await floatFacts(page)
    await page.getByRole("button", { name: "Rotate the floating toolbar" }).click()
    await sleep(250)
    const horizontal = await floatFacts(page)
    await page.getByRole("button", { name: "Fold the floating toolbar" }).click()
    await sleep(250)
    const folded = await floatFacts(page)
    const dotShown = await page.locator(".x-floating-dot").isVisible()
    const buttonsShown = await page.locator(".x-floating-buttons").isVisible()
    await shot(page, "floating-folded-1412x1097.png")
    await reload(page)
    const foldedAfterReload = await floatFacts(page)
    await page.getByRole("button", { name: "Unfold the floating toolbar" }).click()
    await sleep(250)
    const unfolded = await floatFacts(page)
    const buttonsBack = await page.locator(".x-floating-buttons").isVisible()
    add(
      "Rotate makes the bar vertical (taller than wide, kept after a reload) and back; Fold shrinks it to a dot with no buttons, the fold stays after a reload, and the dot unfolds it",
      vertical?.vertical === "true" &&
        vertical.height > vertical.width &&
        rotatePressed === "true" &&
        verticalAfterReload?.vertical === "true" &&
        horizontal?.vertical === "false" &&
        horizontal.width > horizontal.height &&
        folded?.folded === "true" &&
        dotShown &&
        !buttonsShown &&
        folded.width < 80 &&
        folded.height < 80 &&
        foldedAfterReload?.folded === "true" &&
        unfolded?.folded === "false" &&
        buttonsBack,
      `vertical ${vertical?.width.toFixed(0)}x${vertical?.height.toFixed(0)}, horizontal ${horizontal?.width.toFixed(0)}x${horizontal?.height.toFixed(0)}, folded ${folded?.width.toFixed(0)}x${folded?.height.toFixed(0)} dot ${dotShown} buttons ${buttonsShown}, after reload ${foldedAfterReload?.folded}, unfolded ${unfolded?.folded}`,
    )

    // 20. A click on the bar stays on the bar, and Bold from the bar works.
    await page.evaluate(() => {
      window.__pointerDowns = 0
      document.addEventListener("pointerdown", () => (window.__pointerDowns += 1))
    })
    await page.locator(".x-floating-grip").click()
    const downsOnBar = await page.evaluate(() => window.__pointerDowns)
    await typeLineAndSelect(page, "Floating bold text")
    const downsAfterEditor = await page.evaluate(() => window.__pointerDowns)
    await page.locator('.x-floating-buttons [data-toolbar-id="bold"]').click()
    await sleep(300)
    const boldFacts = await page.evaluate(() => ({
      strong: [...document.querySelectorAll("#editor-root .ProseMirror strong")].map((element) => element.textContent),
      pressed: document.querySelector('.x-floating-buttons [data-toolbar-id="bold"]')?.getAttribute("aria-pressed"),
      focusInEditor: document.activeElement?.closest(".ProseMirror") !== null,
    }))
    await page.keyboard.press("End")
    await page.keyboard.type(" and more")
    await sleep(200)
    const typed = ((await editor(page).textContent()) ?? "").includes("Floating bold text and more")
    add(
      "A pointer press on the floating bar does not reach the page (0 presses at the document), Bold from the floating bar makes the selected text bold with the button pressed and the focus back in the editor, and typing in the editor still works",
      downsOnBar === 0 && downsAfterEditor === 0 && boldFacts.strong.some((text) => text?.includes("Floating bold text")) && boldFacts.pressed === "true" && boldFacts.focusInEditor && typed,
      `presses on the bar ${downsOnBar}, ${JSON.stringify(boldFacts)}, typed ${typed}`,
    )

    // 21. The floating list in Settings, and Reset.
    await openSettings(page, "Settings: Toolbar", "toolbar")
    await page.locator('[data-toolbar-list="floating"] input[aria-label="Show floating Link"]').uncheck()
    await sleep(250)
    const withoutLink = await floatFacts(page)
    const savedWithoutLink = JSON.parse((await stored(page, FLOATING_KEY)) ?? "null")
    await page.locator(".x-toolbar-reset").click()
    await sleep(250)
    const afterFloatReset = await floatFacts(page)
    const keysAfterFloatReset = [await stored(page, ORDER_KEY), await stored(page, HIDDEN_KEY), await stored(page, FLOATING_KEY)]
    await closeSettings(page)
    add(
      "The floating list has its own Show switches (Link off removes it from the floating bar only, and the main bar keeps it); Reset turns the floating toolbar off and removes the saved keys",
      withoutLink !== null &&
        !withoutLink.ids.includes("link") &&
        savedWithoutLink?.buttons?.includes("link") === false &&
        (await barState(page)).visible.includes("link") &&
        afterFloatReset !== null &&
        afterFloatReset.hidden &&
        keysAfterFloatReset.every((value) => value === null),
      `floating ids ${JSON.stringify(withoutLink?.ids)}, saved ${JSON.stringify(savedWithoutLink?.buttons)}, after reset hidden ${afterFloatReset?.hidden}, keys ${JSON.stringify(keysAfterFloatReset)}`,
    )

    // 22. Nord in the bar, for the picture of the report (dark chrome).
    await setDocumentTheme(page, "nord")
    await sleep(300)
    const nordTheme = await documentThemeOf(page)
    await shot(page, "toolbar-nord-1412x1097.png")
    await setDocumentTheme(page, "master")
    add("Settings can switch the document theme between Nord and Master through the palette (the theme attribute follows)", nordTheme === "nord" && (await documentThemeOf(page)) === "master", `nord ${nordTheme}, now ${await documentThemeOf(page)}`)
    add("No console error in the Chromium page", consoleErrors.length === 0, JSON.stringify(consoleErrors))
    await context.close()

    // 23. A touch screen: the floating grip and the Settings list by a finger.
    const touchContext = await chromiumBrowser.newContext({ viewport: { width: 1024, height: 768 }, hasTouch: true })
    const touchPage = await touchContext.newPage()
    const touchErrors = []
    touchPage.on("console", (message) => {
      if (message.type() === "error") touchErrors.push(message.text())
    })
    touchPage.on("pageerror", (error) => touchErrors.push(String(error)))
    await touchPage.goto(`${appOrigin}/`)
    await editor(touchPage).waitFor({ timeout: TIMEOUT_MS })
    await sleep(500)
    const cdp = await touchContext.newCDPSession(touchPage)
    await openSettings(touchPage, "Settings: Toolbar", "toolbar")
    await touchPage.locator(".x-toolbar-floating-enabled").check()
    await sleep(200)
    const touchHandle = await gripOf(touchPage, "bold").boundingBox()
    const touchTarget = await barRow(touchPage, "undo").boundingBox()
    const orderBefore = (await barState(touchPage)).visible
    // A finger that moves at once, with no hold, does not drag the row.
    await finger(cdp, center(touchHandle), { x: center(touchHandle).x, y: touchTarget.y + 3 }, { holdMs: 0, steps: 3 })
    const afterQuick = (await barState(touchPage)).visible
    // A finger that holds first drags it above Undo. The quick move may have scrolled the pane, so measure again.
    await gripOf(touchPage, "bold").scrollIntoViewIfNeeded()
    const holdHandle = await gripOf(touchPage, "bold").boundingBox()
    const holdTarget = await barRow(touchPage, "undo").boundingBox()
    await finger(cdp, center(holdHandle), { x: center(holdHandle).x, y: holdTarget.y + 3 }, { holdMs: 650, steps: 10 })
    const afterHold = (await barState(touchPage)).visible
    await closeSettings(touchPage)
    const touchFloat = await floatFacts(touchPage)
    const touchGrip = await touchPage.locator(".x-floating-grip").boundingBox()
    await finger(cdp, center(touchGrip), { x: center(touchGrip).x - 150, y: center(touchGrip).y + 120 }, { steps: 10 })
    const touchMoved = await floatFacts(touchPage)
    const touchSaved = JSON.parse((await stored(touchPage, FLOATING_KEY)) ?? "null")
    add(
      "A finger on a touch screen: a quick move on a grip does not drag the row, a hold of 650 ms then a move drags Bold above Undo, and a finger on the floating grip moves the floating bar (150 px left, 120 px down) and saves the place",
      JSON.stringify(afterQuick) === JSON.stringify(orderBefore) &&
        JSON.stringify(afterHold) === JSON.stringify(["bold", ...DEFAULT_ORDER.filter((id) => id !== "bold")]) &&
        touchFloat !== null &&
        touchMoved !== null &&
        Math.abs(touchMoved.left - (touchFloat.left - 150)) < 4 &&
        Math.abs(touchMoved.top - (touchFloat.top + 120)) < 4 &&
        touchSaved !== null &&
        touchSaved.x < 0.5,
      `quick ${JSON.stringify(afterQuick.slice(0, 4))}, hold ${JSON.stringify(afterHold.slice(0, 4))}, float ${touchFloat?.left.toFixed(1)},${touchFloat?.top.toFixed(1)} to ${touchMoved?.left.toFixed(1)},${touchMoved?.top.toFixed(1)}, saved ${JSON.stringify(touchSaved && { x: touchSaved.x, y: touchSaved.y })}`,
    )
    add("No console error in the touch page", touchErrors.length === 0, JSON.stringify(touchErrors))
    await touchContext.close()

    // 24. The iPad web app over https in WebKit.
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
    await ipadPage.goto(`${webOrigin}/`, { timeout: TIMEOUT_MS })
    await ipadPage.waitForSelector(".milkdown .ProseMirror", { timeout: TIMEOUT_MS })
    await sleep(800)
    const ipadStart = await barState(ipadPage)
    await editor(ipadPage).tap()
    await ipadPage.keyboard.type("iPad heading text")
    await ipadPage.locator(HEADING_BUTTON).tap()
    await ipadPage.locator(".x-choice-menu:not([hidden])").waitFor({ timeout: 5000 })
    await ipadPage.locator('.x-choice-menu:not([hidden]) .x-choice-menu-item[data-value="2"]').tap()
    await sleep(300)
    const ipadHeading = await ipadPage.evaluate(() => ({ text: document.querySelector('.x-toolbar > .x-toolbar-button[data-toolbar-id="heading"]')?.textContent?.trim(), h2: document.querySelectorAll("#editor-root .ProseMirror h2").length }))
    await shot(ipadPage, "toolbar-ipad.png")
    add(
      `WebKit, "${DEVICE}" over https: no theme control, no note, and no native list in the bar; the heading button shows ¶, and a tap with the menu makes a Heading 2 (the button reads H2)`,
      ipadStart.selects === 0 && ipadStart.notes === 0 && ipadStart.themeControls === 0 && ipadStart.visible.includes("heading") && ipadHeading.text === "H2" && ipadHeading.h2 === 1,
      `start ${JSON.stringify({ selects: ipadStart.selects, notes: ipadStart.notes, themeControls: ipadStart.themeControls, visible: ipadStart.visible.length })}, heading ${JSON.stringify(ipadHeading)}`,
    )
    await ipadPage.locator(".x-sidebar-header").getByRole("button", { name: "Settings", exact: true }).tap()
    await ipadPage.getByRole("dialog", { name: "Settings" }).waitFor({ state: "visible", timeout: 5000 })
    await ipadPage.locator(".x-settings-nav-item", { hasText: "Toolbar" }).tap()
    await ipadPage.locator(".x-settings-panel[data-section='toolbar']").waitFor({ state: "visible", timeout: 5000 })
    const ipadRows = await ipadPage.locator('[data-toolbar-list="bar"] [data-toolbar-row]').count()
    await ipadPage.locator(".x-toolbar-floating-enabled").check()
    await ipadPage.locator(".x-settings-close").tap()
    await sleep(300)
    const ipadFloat = await floatFacts(ipadPage)
    await ipadPage.getByRole("button", { name: "Fold the floating toolbar" }).tap()
    await sleep(250)
    const ipadFolded = await floatFacts(ipadPage)
    await ipadPage.getByRole("button", { name: "Unfold the floating toolbar" }).tap()
    await sleep(250)
    const ipadUnfolded = await floatFacts(ipadPage)
    await ipadPage.locator("#editor-root .ProseMirror h2").first().tap({ position: { x: 4, y: 4 } })
    await ipadPage.keyboard.press("End")
    await ipadPage.keyboard.type(" tapped")
    await ipadPage.keyboard.press("Shift+Home")
    await ipadPage.locator('.x-floating-buttons [data-toolbar-id="bold"]').tap()
    await sleep(300)
    const ipadBold = await ipadPage.evaluate(() => document.querySelectorAll("#editor-root .ProseMirror strong").length)
    await shot(ipadPage, "floating-ipad.png")
    add(
      `WebKit, "${DEVICE}": Settings has the Toolbar section with 24 rows; a tap on the switch shows the floating bar inside the window, a tap on Fold makes a dot, a tap on the dot unfolds it, and Bold from the bar makes text bold`,
      ipadRows === 24 &&
        ipadFloat !== null &&
        !ipadFloat.hidden &&
        ipadFloat.left >= 0 &&
        ipadFloat.right <= ipadFloat.vw + 0.5 &&
        ipadFolded?.folded === "true" &&
        ipadUnfolded?.folded === "false" &&
        ipadBold >= 1,
      `rows ${ipadRows}, float ${JSON.stringify(ipadFloat && { left: ipadFloat.left, right: ipadFloat.right, vw: ipadFloat.vw })}, folded ${ipadFolded?.folded}, unfolded ${ipadUnfolded?.folded}, strong ${ipadBold}`,
    )
    const filesStatus = ipadFailed.filter((entry) => entry === "404 /files/status").length
    const otherFailed = ipadFailed.filter((entry) => entry !== "404 /files/status")
    const otherErrors = ipadErrors.filter((text) => !text.includes("status of 404")).length + Math.max(0, ipadErrors.filter((text) => text.includes("status of 404")).length - filesStatus)
    add("No console error and no failed request in the iPad page, except the 404 of /files/status of a listener with no Files routes", otherFailed.length === 0 && otherErrors === 0, JSON.stringify({ errors: ipadErrors, failed: ipadFailed }))
    await ipad.close()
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
