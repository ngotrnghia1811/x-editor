#!/usr/bin/env node
// Unit 28C: a real browser check of the folds, the toggle block, the indent
// guides, and Page setup, in the plain web build and in the iPad web app,
// with no Electron. It builds the hub and the editor, and starts in this
// process, on free ports, never 17017 or 17018:
// - a test hub (`packages/hub/dist`) with Drive off, and its TLS listener
//   with a test certificate from openssl (`lib/test-tls.mjs`) for the iPad
//   web app,
// - `vite preview` of the editor on a loopback origin for Chromium.
// Chromium rows, two pages on the same hub: a fold by a click with the line
// numbers, the marker, the export, the fold after a reload and not on the
// second page, the key and the palette commands, the caret rule, the find
// panel and Go to heading in a fold, a list item fold, the toggle block
// (slash menu, a new toggle starts closed with the caret in its title, Enter,
// Backspace, sync, export, import, the Source view, the migration of a fold
// store from Unit 28C), the
// indent guides and their options, the colours in all 15 themes, Page
// setup (values, reload, Reset all, toolbar one row at 1200 px, no
// sideways scroll), print, and no console error. Unit 30C: a Tab and a
// Shift+Tab right after typing, with no pause, are undo steps of their own.
// Unit 33A: Shift+Enter in a toggle title does nothing (a closed, an open,
// an empty, and a nested title, with no console error and no undo step), and
// Shift+Enter elsewhere still makes a hard break.
// WebKit rows, iPad Pro 11 profile over https: a fold and a toggle by tap
// (a toggle from another client starts closed),
// the arrows on a touch screen, Page setup at the widest values with no
// sideways scroll, the Source view round trip of a toggle, and no console
// error.
//
// WHY `ignoreHTTPSErrors` in WebKit: the same reason as
// `verify-ipad-browser.mjs`. Playwright WebKit on macOS trusts the system
// trust store only, and the test CA stays out of it.
//
// Usage: node scripts/verify-blocks-browser.mjs [--skip-build] [--out <dir>]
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
import { listDocumentThemes, setDocumentTheme } from "./lib/toolbar-controls.mjs"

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

async function waitUntil(check, timeoutMs = TIMEOUT_MS) {
  const end = Date.now() + timeoutMs
  while (Date.now() < end) {
    const value = await check()
    if (value) return value
    await sleep(150)
  }
  return null
}

const roomOf = (page) => page.evaluate(() => new URL(location.href).searchParams.get("room"))

function editor(page) {
  return page.locator("#editor-root .milkdown .ProseMirror").first()
}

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

async function newDocument(page, title) {
  const before = await roomOf(page)
  await page.getByRole("button", { name: "New document", exact: true }).click()
  await page.waitForFunction((previous) => new URL(location.href).searchParams.get("room") !== previous, before, { timeout: TIMEOUT_MS })
  await page.locator("#editor-root .milkdown").first().waitFor({ state: "attached", timeout: TIMEOUT_MS })
  await page.locator(".x-title-input").fill(title)
  await page.locator(".x-title-input").press("Enter")
  return roomOf(page)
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

async function openRoom(page, room) {
  await page.locator(`.x-sidebar-item[data-document-id="${room}"] .x-sidebar-item-title`).first().click()
  await page.waitForFunction((want) => new URL(location.href).searchParams.get("room") === want, room, { timeout: TIMEOUT_MS })
  await editor(page).waitFor({ timeout: TIMEOUT_MS })
  await sleep(500)
}

// The text of each top-level block that shows, in order.
function visibleBlocks(page) {
  return page.evaluate(() =>
    [...document.querySelectorAll("#editor-root .ProseMirror > :not(.prosemirror-virtual-cursor)")]
      .filter((element) => element.getBoundingClientRect().height > 0)
      .map((element) => (element.matches(".x-toggle") ? `toggle:${element.querySelector(".x-toggle-title")?.textContent ?? ""}` : element.textContent.trim().replace(/\s+/g, " ").slice(0, 30))),
  )
}

// The rows of the line number gutter: "n@top" for a row that shows, "(n)"
// for a hidden one.
function numberRows(page) {
  return page.evaluate(() =>
    [...document.querySelectorAll(".x-block-number")].map((row) => (row.hidden ? `(${row.textContent})` : `${row.textContent}@${Math.round(Number.parseFloat(row.style.top))}`)),
  )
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

// Unit 29A: the state of the first toggle block ("open" or "closed", from
// the decoration of the fold plugin) and the place of the caret ("title",
// "body", or "outside").
function toggleFacts(page) {
  return page.evaluate(() => {
    const toggle = document.querySelector("#editor-root .x-toggle")
    const anchor = window.getSelection()?.anchorNode ?? null
    const element = anchor ? (anchor.nodeType === Node.ELEMENT_NODE ? anchor : anchor.parentElement) : null
    const caret = element?.closest(".x-toggle-title") ? "title" : element?.closest(".x-toggle") ? "body" : "outside"
    return { state: toggle?.getAttribute("data-x-fold") ?? null, caret }
  })
}

// Unit 30B: the structure of the document of a page, read from the
// ProseMirror node of the editor, with the empty paragraphs at its end
// left out (the trailing paragraph of Crepe). "p:text", "h1:text",
// "toggle[title:… …]", "bullet_list[li[…]]", and a task item as "task[x][…]"
// or "task[ ][…]".
function docShape(page) {
  return page.evaluate(() => {
    const doc = document.querySelector("#editor-root .ProseMirror")?.pmViewDesc?.node
    if (!doc) return null
    const walk = (node) => {
      const parts = []
      node.forEach((child) => {
        const name = child.type.name
        if (child.isTextblock) parts.push(`${name === "toggle_title" ? "title" : name === "heading" ? `h${child.attrs.level}` : name === "paragraph" ? "p" : name}:${child.textContent}`)
        else if (name === "list_item") parts.push(`${child.attrs.checked == null ? "li" : child.attrs.checked ? "task[x]" : "task[ ]"}[${walk(child)}]`)
        else parts.push(`${name === "toggle_block" ? "toggle" : name}[${walk(child)}]`)
      })
      return parts.join(" ")
    }
    return walk(doc).replace(/( p:)+$/, "")
  })
}

// Unit 30B: the block of the caret, and whether the focus stays in the
// editor.
function caretFacts(page) {
  return page.evaluate(() => {
    const anchor = window.getSelection()?.anchorNode ?? null
    const element = anchor ? (anchor.nodeType === Node.ELEMENT_NODE ? anchor : anchor.parentElement) : null
    const block = element?.closest("p, h1, h2, h3, .x-toggle-title, td, th, .cm-line")
    return { text: block?.textContent ?? null, inToggle: Boolean(element?.closest(".x-toggle")), focus: document.activeElement?.classList.contains("ProseMirror") ?? false }
  })
}

// Puts the caret at the end (or the start) of the block with this exact
// text. WHY the pause: ProseMirror reads the selection of a click or an
// arrow key a moment later, and a key at once after it acts on the old
// place (the same pause as row 9).
async function placeCaret(page, text, where = "end") {
  await editor(page).locator("p, h1, h2, h3, .x-toggle-title").filter({ hasText: new RegExp(`^${text}$`) }).first().click()
  await page.keyboard.press(where === "end" ? "End" : "Home")
  await sleep(250)
}

async function press(page, key) {
  await page.keyboard.press(key)
  await sleep(300)
}

function toggleState(page, title) {
  return page.evaluate((want) => [...document.querySelectorAll("#editor-root .x-toggle")].find((toggle) => toggle.querySelector(".x-toggle-title")?.textContent === want)?.getAttribute("data-x-fold") ?? null, title)
}

// Drags a block by the block handle of Crepe to a point, the way a user
// does with the mouse. `during` runs while the pointer is over the point,
// before the drop.
async function dragBlock(page, text, point, during) {
  const block = editor(page).locator("p").filter({ hasText: new RegExp(`^${text}$`) }).first()
  const box = await block.boundingBox()
  await page.mouse.move(box.x + 30, box.y + box.height / 2)
  await sleep(450)
  const handle = await page.locator(".milkdown-block-handle .operation-item").last().boundingBox()
  await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2)
  await page.mouse.down()
  await page.mouse.move(handle.x + 6, handle.y + 6, { steps: 3 })
  await page.mouse.move(point.x, point.y, { steps: 12 })
  await sleep(250)
  const seen = during ? await during() : null
  await page.mouse.up()
  await sleep(400)
  return seen
}

function paletteRows(page) {
  return page.evaluate(() => [...document.querySelectorAll(".x-palette-option")].map((row) => row.querySelector(".x-palette-option-label")?.textContent ?? ""))
}

async function runPalette(page, text) {
  await page.keyboard.press(`${MOD}+Shift+p`)
  await page.locator(".x-palette-backdrop:not([hidden])").waitFor({ timeout: 5000 })
  await page.locator(".x-palette-input").fill(`>${text}`)
  await sleep(200)
  const rows = await paletteRows(page)
  const index = rows.indexOf(text)
  if (index < 0) {
    await page.keyboard.press("Escape")
    return { ran: false, rows }
  }
  await page.locator(".x-palette-option").nth(index).click()
  await sleep(250)
  return { ran: true, rows }
}

function sourceText(page) {
  return page.evaluate(() => {
    const content = document.querySelector(".x-source .cm-content")
    const view = content?.cmTile?.root?.view ?? content?.cmView?.rootView?.view ?? null
    return view ? view.state.doc.toString() : null
  })
}

// The Export text of the open document, read from the Blob of the
// download, with no save dialog (the same way as `verify-desktop.mjs`).
async function captureExport(page) {
  await page.evaluate(() => {
    window.__xExport = null
    window.__xOriginals = { createObjectURL: URL.createObjectURL, click: HTMLAnchorElement.prototype.click }
    const original = URL.createObjectURL.bind(URL)
    URL.createObjectURL = (blob) => {
      void blob.text().then((text) => (window.__xExport = text))
      return original(blob)
    }
    const click = HTMLAnchorElement.prototype.click
    HTMLAnchorElement.prototype.click = function () {
      if (this.hasAttribute("download")) return
      click.call(this)
    }
  })
  await page.keyboard.press(`${MOD}+s`)
  const text = await waitUntil(() => page.evaluate(() => window.__xExport), 5000)
  await page.evaluate(() => {
    URL.createObjectURL = window.__xOriginals.createObjectURL
    HTMLAnchorElement.prototype.click = window.__xOriginals.click
  })
  return text ?? ""
}

// The relative luminance and the contrast ratio of WCAG 2. A colour can be
// "rgb(...)", "rgba(...)", or "color(srgb r g b)" (the form of a
// `color-mix()`).
function parseColor(text) {
  const srgb = /color\(srgb\s+([\d.]+)\s+([\d.]+)\s+([\d.]+)/.exec(text ?? "")
  if (srgb) return [Number(srgb[1]) * 255, Number(srgb[2]) * 255, Number(srgb[3]) * 255]
  const match = /rgba?\(([\d.]+),\s*([\d.]+),\s*([\d.]+)/.exec(text ?? "")
  return match ? [Number(match[1]), Number(match[2]), Number(match[3])] : null
}

function luminance(rgb) {
  const [r, g, b] = rgb.map((value) => {
    const channel = value / 255
    return channel <= 0.03928 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

function contrast(foreground, background) {
  const a = parseColor(foreground)
  const b = parseColor(background)
  if (!a || !b) return 0
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x)
  return (light + 0.05) / (dark + 0.05)
}

// The facts of the indent guides of the open document: the place of each
// list guide and of each marker, and the count of the guides of the code
// blocks and of the source.
function guideFacts(page) {
  return page.evaluate(() => {
    const guides = [...document.querySelectorAll("#editor-root .ProseMirror .content-dom > :is(ul, ol)")].map((list) => {
      const style = getComputedStyle(list, "::before")
      return { shown: style.content !== "none" && style.display !== "none", x: list.getBoundingClientRect().left + Number.parseFloat(style.left) + 0.5, color: style.borderLeftColor, pointer: style.pointerEvents }
    })
    const parents = [...document.querySelectorAll("#editor-root .ProseMirror .content-dom > :is(ul, ol)")].map((list) => {
      // Unit 30A: the centre of the marker itself (the SVG of a dot), not of
      // its column, because the marker ends at the right edge of the column.
      const label = list.closest(".milkdown-list-item-block")?.querySelector(":scope > .list-item > .label-wrapper > .label")
      const box = (label?.querySelector("svg") ?? label)?.getBoundingClientRect()
      return box ? box.left + box.width / 2 : null
    })
    return {
      classes: document.documentElement.className,
      guides,
      parents,
      code: document.querySelectorAll("#editor-root .cm-x-indent-guide").length,
      source: document.querySelectorAll(".x-source .cm-x-indent-guide").length,
      background: getComputedStyle(document.querySelector("#editor-root .milkdown")).backgroundColor,
    }
  })
}

// The computed look of the first paragraph and of the column.
function pageLook(page) {
  return page.evaluate(() => {
    const paragraph = document.querySelector("#editor-root .ProseMirror > p")
    const text = paragraph ? getComputedStyle(paragraph) : null
    const root = getComputedStyle(document.querySelector("#editor-root"))
    const title = getComputedStyle(document.querySelector("#title-root"))
    return {
      fontSize: text?.fontSize ?? null,
      lineHeight: text?.lineHeight ?? null,
      paddingTop: text?.paddingTop ?? null,
      letterSpacing: text?.letterSpacing ?? null,
      maxWidth: root.maxWidth,
      paddingLeft: root.paddingLeft,
      titleMaxWidth: title.maxWidth,
      scrollWidth: document.documentElement.scrollWidth,
      clientWidth: document.documentElement.clientWidth,
      mainScrollWidth: document.querySelector("#main-root").scrollWidth,
      mainClientWidth: document.querySelector("#main-root").clientWidth,
      htmlStyle: document.documentElement.getAttribute("style") ?? "",
    }
  })
}

async function openPageSetup(page) {
  const result = await runPalette(page, "Open page setup")
  await page.locator(".x-settings-panel[data-section='page-setup']").waitFor({ state: "visible", timeout: 5000 })
  return result.ran
}

async function closeSettings(page) {
  if (await page.locator(".x-settings-backdrop").isVisible()) await page.locator(".x-settings-close").click()
}

// Moves one slider of Page setup by `presses` key presses, the way a user
// does with the keyboard.
async function nudge(page, field, key, presses) {
  const slider = page.locator(`#x-page-setup-${field}`)
  await slider.focus()
  for (let index = 0; index < presses; index += 1) await page.keyboard.press(key)
}

const rows = []

// Unit 30B: the documents of the Cmd+Enter and the Tab rows.
const KEYS_MD = "# Plan\n\nplan text\n\n- [ ] todo\n- [ ] todo with kids\n    - kid\n- plain\n    - plain kid\n\n<details>\n<summary>Box</summary>\n\nbox body\n\n</details>\n\n| a | b |\n| - | - |\n| 1 | 2 |\n\n```js\nx = 1\n```\n\nend\n"
const NEST_MD = "<details>\n<summary>Box</summary>\n\ninside\n\n</details>\n\nbelow one\n\nbelow two\n\n- item a\n- item b\n\nunder list\n\nfirst para\n\nsecond para\n"

const FOLD_MD = `# Alpha\n\nalpha one\n\nalpha two\n\n## Beta\n\nbeta one with needle\n\n- item a\n    - sub a1\n    - sub a2\n- item b\n\n# Gamma\n\ngamma one\n\n## Delta\n\ndelta one\n`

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
  const outDir = outIndex >= 0 && process.argv[outIndex + 1] ? path.resolve(process.argv[outIndex + 1]) : await mkdtemp(path.join(os.tmpdir(), "x-editor-blocks-shots-"))
  await mkdir(outDir, { recursive: true })

  const { startHub } = hubRequire("./dist/lib.js")
  const work = await mkdtemp(path.join(os.tmpdir(), "x-editor-verify-blocks-"))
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
    const contextA = await chromiumBrowser.newContext({ viewport: { width: 1280, height: 900 } })
    const contextB = await chromiumBrowser.newContext({ viewport: { width: 1280, height: 900 } })
    const page = await contextA.newPage()
    const pageB = await contextB.newPage()
    const consoleErrors = []
    for (const [name, target] of [
      ["A", page],
      ["B", pageB],
    ]) {
      target.on("console", (message) => {
        if (message.type() === "error") consoleErrors.push(`${name}: ${message.text()}`)
      })
      target.on("pageerror", (error) => consoleErrors.push(`${name} after ${rows.length} rows: ${String(error)} ${String(error.stack ?? "").split("\n").slice(1, 6).join(" | ")}`))
    }
    await page.goto(`${appOrigin}/`)
    await editor(page).waitFor({ timeout: TIMEOUT_MS })
    // The line numbers show for the fold rows.
    await page.evaluate(() => localStorage.setItem("x-editor.line-numbers", "1"))
    await page.reload()
    await editor(page).waitFor({ timeout: TIMEOUT_MS })
    const syncedA = await connectPage(page, hubUrl)
    await pageB.goto(`${appOrigin}/`)
    await editor(pageB).waitFor({ timeout: TIMEOUT_MS })
    const syncedB = await connectPage(pageB, hubUrl)

    // 1. A fold by a click on the arrow of a heading.
    const foldRoom = await importDocument(page, "Fold check.md", FOLD_MD)
    const numbersBefore = await numberRows(page)
    const startBlocks = await visibleBlocks(page)
    const alpha = page.locator("#editor-root .ProseMirror > h1", { hasText: "Alpha" })
    await pressArrow(page, alpha)
    const foldedBlocks = await visibleBlocks(page)
    const numbersAfter = await numberRows(page)
    const marker = await alpha.getAttribute("data-x-fold-marker")
    const stored = await page.evaluate((room) => localStorage.getItem(`x-editor.folds.${room}`), foldRoom)
    await page.screenshot({ path: path.join(outDir, "blocks-fold-chromium.png") })
    // Gamma is block 7.
    const gammaBefore = numbersBefore.find((row) => row.startsWith("7@"))
    const gammaAfter = numbersAfter.find((row) => row.startsWith("7@"))
    add(
      "A click on the arrow of a heading hides the blocks up to the next heading of the same level, shows a marker, and keeps the numbers of the blocks after it, with the rows of the hidden blocks hidden",
      syncedA &&
        syncedB &&
        JSON.stringify(foldedBlocks) === JSON.stringify(["Alpha", "Gamma", "gamma one", "Delta", "delta one"]) &&
        marker === "5 blocks" &&
        numbersAfter.slice(1, 6).every((row) => row.startsWith("(")) &&
        gammaAfter !== undefined &&
        gammaBefore !== undefined &&
        Number(gammaAfter.split("@")[1]) < Number(gammaBefore.split("@")[1]) &&
        stored === '{"v":2,"keys":["h:Alpha#0"]}',
      `synced ${syncedA}/${syncedB}, before ${JSON.stringify(startBlocks)}, after ${JSON.stringify(foldedBlocks)}, marker ${JSON.stringify(marker)}, numbers before ${JSON.stringify(numbersBefore)}, after ${JSON.stringify(numbersAfter)}, stored ${stored}`,
    )

    // 2. The fold is a view state: the export holds every block, the second
    // page shows every block, and a reload keeps the fold.
    await editor(page).locator("p", { hasText: "delta one" }).click()
    const exported = await captureExport(page)
    await openRoom(pageB, foldRoom)
    const otherBlocks = await waitUntil(async () => {
      const blocks = await visibleBlocks(pageB)
      return blocks.includes("beta one with needle") ? blocks : null
    }, 8000)
    await page.reload()
    await editor(page).waitFor({ timeout: TIMEOUT_MS })
    const reloaded = await waitUntil(async () => {
      const blocks = await visibleBlocks(page)
      return blocks.includes("Gamma") && !blocks.includes("alpha one") ? blocks : null
    }, 8000)
    add(
      "The fold is a view state of this machine: the export holds the folded blocks, a second client shows every block, and the fold stays after a reload",
      exported === FOLD_MD.replace("- item a\n    - sub a1\n    - sub a2\n- item b", "* item a\n  * sub a1\n  * sub a2\n* item b") && otherBlocks !== null && reloaded !== null,
      `export ${JSON.stringify(exported)}, second page ${JSON.stringify(otherBlocks)}, after the reload ${JSON.stringify(reloaded)}`,
    )

    // 3. The caret skips the hidden blocks, and Enter at the end of a folded
    // heading opens it.
    await editor(page).locator("h1", { hasText: "Alpha" }).click()
    await page.keyboard.press("End")
    await page.keyboard.press("ArrowDown")
    await sleep(200)
    const caretBlock = await page.evaluate(() => window.getSelection()?.anchorNode?.parentElement?.closest("#editor-root .ProseMirror > *")?.textContent ?? null)
    add(
      "ArrowDown from the end of a folded heading puts the caret on the next block that shows, never in a hidden block",
      caretBlock === "Gamma",
      `caret block after ArrowDown ${JSON.stringify(caretBlock)}, blocks ${JSON.stringify(await visibleBlocks(page))}`,
    )

    // 4. The find panel and Go to heading open the folds that hide the match.
    await page.keyboard.press(`${MOD}+f`)
    await page.locator(".x-find-replace-input").first().fill("needle")
    await page.keyboard.press("Enter")
    await sleep(400)
    const afterFind = await visibleBlocks(page)
    await page.keyboard.press("Escape")
    await runPalette(page, "Fold all headings")
    const allFolded = await visibleBlocks(page)
    await page.locator(".x-outline-item-button", { hasText: "Delta" }).click()
    await sleep(400)
    const afterJump = await visibleBlocks(page)
    add(
      "A find match inside a fold opens the fold. Fold all headings folds each heading. Go to heading of a hidden heading opens the folds that hide it, and the heading keeps its own fold",
      afterFind.includes("beta one with needle") && JSON.stringify(allFolded) === JSON.stringify(["Alpha", "Gamma"]) && JSON.stringify(afterJump) === JSON.stringify(["Alpha", "Gamma", "gamma one", "Delta"]),
      `after find ${JSON.stringify(afterFind)}, after Fold all headings ${JSON.stringify(allFolded)}, after Go to heading Delta ${JSON.stringify(afterJump)}`,
    )

    // 5. The key and the palette commands.
    await runPalette(page, "Unfold all")
    const unfolded = await visibleBlocks(page)
    await editor(page).locator("p", { hasText: "gamma one" }).click()
    await page.keyboard.press(`${MOD}+Alt+Enter`)
    await sleep(300)
    const byKey = await visibleBlocks(page)
    const caretAfterKey = await page.evaluate(() => window.getSelection()?.anchorNode?.parentElement?.closest("#editor-root .ProseMirror > *")?.textContent ?? null)
    await runPalette(page, "Fold or unfold the block at the cursor")
    const byPalette = await visibleBlocks(page)
    add(
      "Unfold all shows every block. The key Mod-Alt-Enter in a section folds its heading and puts the caret on it. The palette command unfolds it again",
      unfolded.length === startBlocks.length && JSON.stringify(byKey) === JSON.stringify(["Alpha", "alpha one", "alpha two", "Beta", "beta one with needle", "item a sub a1 sub a2 item b", "Gamma"]) && caretAfterKey === "Gamma" && byPalette.length === startBlocks.length,
      `unfold all ${unfolded.length}/${startBlocks.length}, by key ${JSON.stringify(byKey)}, caret ${JSON.stringify(caretAfterKey)}, by palette ${byPalette.length}`,
    )

    // 6. A list item with sub-items.
    const itemA = page.locator("#editor-root .milkdown-list-item-block.x-foldable").first()
    await pressArrow(page, itemA)
    const subShown = await page.evaluate(() => [...document.querySelectorAll("#editor-root .ProseMirror li")].filter((item) => item.getBoundingClientRect().height > 0).map((item) => item.querySelector("p")?.textContent))
    const itemMarker = await page.locator("#editor-root .milkdown-list-item-block.x-folded > .list-item p").first().getAttribute("data-x-fold-marker")
    await pressArrow(page, itemA)
    add(
      "A click on the arrow of a list item with sub-items hides its sub-items and shows the marker \"2 items\"",
      JSON.stringify(subShown) === JSON.stringify(["item a", "item b"]) && itemMarker === "2 items",
      `items that show ${JSON.stringify(subShown)}, marker ${JSON.stringify(itemMarker)}`,
    )

    // 7. The toggle block: the slash menu, a new toggle starts closed with
    // the caret in its title, Enter opens it and goes into the body, the sync
    // to the second page (closed there), and an open and a close that stay on
    // their own page.
    const toggleRoom = await newDocument(page, "Toggle check")
    await page.keyboard.type("Before the toggle")
    await page.keyboard.press("Enter")
    await page.keyboard.type("/toggle")
    await sleep(400)
    const slashItems = await page.evaluate(() => [...document.querySelectorAll(".milkdown-slash-menu li")].map((item) => item.textContent?.trim()))
    await page.keyboard.press("Enter")
    await sleep(300)
    const toggleNew = await toggleFacts(page)
    await page.keyboard.type("Toggle title")
    // Unit 30B: Cmd+Enter (Ctrl+Enter) opens the toggle, and ArrowDown goes
    // into its body. Enter in the title makes a line after the toggle (the
    // rows of Unit 30B below).
    await sleep(250)
    await page.keyboard.press(`${MOD}+Enter`)
    await sleep(200)
    await page.keyboard.press("ArrowDown")
    await sleep(250)
    const toggleEntered = await toggleFacts(page)
    await page.keyboard.type("Hidden body text")
    await sleep(500)
    const toggleShape = await page.evaluate(() => {
      const toggle = document.querySelector("#editor-root .x-toggle")
      return toggle ? { title: toggle.querySelector(".x-toggle-title")?.textContent, body: [...toggle.children].slice(1).map((child) => child.textContent) } : null
    })
    await openRoom(pageB, toggleRoom)
    const synced = await waitUntil(() =>
      pageB.evaluate(() => {
        const toggle = document.querySelector("#editor-root .x-toggle")
        return toggle && toggle.textContent?.includes("Hidden body text") ? { title: toggle.querySelector(".x-toggle-title")?.textContent } : null
      }),
    10000)
    const bodyHeight = (target) =>
      target.evaluate(() => {
        const body = document.querySelector("#editor-root .x-toggle > p")
        return body ? body.getBoundingClientRect().height : null
      })
    const closedThereFirst = (await bodyHeight(pageB)) === 0
    await pressArrow(page, page.locator("#editor-root .x-toggle").first())
    await pressArrow(pageB, pageB.locator("#editor-root .x-toggle").first())
    const closedHere = (await bodyHeight(page)) === 0
    const openThere = ((await bodyHeight(pageB)) ?? 0) > 0
    await page.screenshot({ path: path.join(outDir, "blocks-toggle-chromium.png") })
    add(
      "The slash menu has Toggle. A new toggle starts closed with the caret in its title. Cmd+Enter opens it, and ArrowDown goes into the body. The toggle syncs to a second client and starts closed there. A click on its arrow here closes it here, and a click there opens it there",
      slashItems.includes("Toggle") &&
        toggleNew.state === "closed" &&
        toggleNew.caret === "title" &&
        toggleEntered.state === "open" &&
        toggleEntered.caret === "body" &&
        toggleShape?.title === "Toggle title" &&
        JSON.stringify(toggleShape?.body) === '["Hidden body text"]' &&
        synced?.title === "Toggle title" &&
        closedThereFirst &&
        closedHere &&
        openThere,
      `slash ${JSON.stringify(slashItems)}, new ${JSON.stringify(toggleNew)}, after Enter ${JSON.stringify(toggleEntered)}, shape ${JSON.stringify(toggleShape)}, second page ${JSON.stringify(synced)}, closed there first ${closedThereFirst}, closed here ${closedHere}, open there ${openThere}`,
    )

    // 7b. Unit 29A: the migration of a fold store from Unit 28C (a plain
    // list, in which a toggle with no "t:" key was open). The second page
    // keeps its toggle open after a reload with an old list, and closed with
    // an old list that names it.
    const migrateWith = async (list) => {
      await pageB.evaluate(({ room, value }) => localStorage.setItem(`x-editor.folds.${room}`, value), { room: toggleRoom, value: list })
      await pageB.reload()
      await pageB.locator("#editor-root .x-toggle").first().waitFor({ timeout: TIMEOUT_MS })
      await sleep(600)
      return { facts: await toggleFacts(pageB), stored: await pageB.evaluate((room) => localStorage.getItem(`x-editor.folds.${room}`), toggleRoom) }
    }
    const oldOpen = await migrateWith('["h:Other#0"]')
    const oldClosed = await migrateWith('["t:Toggle title#0"]')
    add(
      "A fold store from Unit 28C keeps the state of each toggle: a toggle that the old list did not name stays open, a toggle that it named stays closed, and the store moves to the new format",
      oldOpen.facts.state === "open" &&
        oldOpen.stored === '{"v":2,"keys":["h:Other#0","o:Toggle title#0"]}' &&
        oldClosed.facts.state === "closed" &&
        (oldClosed.stored === null || oldClosed.stored === '{"v":2,"keys":[]}'),
      `old list with no t: key ${JSON.stringify(oldOpen)}, old list with the t: key ${JSON.stringify(oldClosed)}`,
    )

    // 8. Export, Copy, import, and the Source view of a toggle.
    const toggleExport = await captureExport(page)
    const importedRoom = await importDocument(page, "Toggle import.md", toggleExport)
    const importedShape = await page.evaluate(() => {
      const toggle = document.querySelector("#editor-root .x-toggle")
      return toggle ? `${toggle.querySelector(".x-toggle-title")?.textContent}|${[...toggle.children].slice(1).map((child) => child.textContent).join("|")}` : null
    })
    const importedState = (await toggleFacts(page)).state
    await page.getByRole("radio", { name: "Source" }).click()
    const source = await waitUntil(async () => {
      const text = await sourceText(page)
      return text?.includes("<details>") ? text : null
    }, 8000)
    await page.locator(".x-source .cm-line", { hasText: "Hidden body text" }).first().click()
    await page.keyboard.press("End")
    await page.keyboard.type(" plus source")
    await sleep(1500)
    const status = (await page.locator(".x-source-status").textContent().catch(() => "")) ?? ""
    await page.getByRole("radio", { name: "Editor" }).click()
    await sleep(300)
    const afterSource = await page.evaluate(() => {
      const toggle = document.querySelector("#editor-root .x-toggle")
      return toggle ? `${toggle.querySelector(".x-toggle-title")?.textContent}|${[...toggle.children].slice(1).map((child) => child.textContent).join("|")}` : null
    })
    const rawHtml = await page.evaluate(() => document.querySelector("#editor-root .ProseMirror")?.textContent?.includes("<details>") ?? false)
    add(
      "A toggle exports as <details>, <summary>, the body, </details>. The import of that file gives a toggle that starts closed. An edit of its body in the Source view keeps the toggle, with no note and no raw HTML",
      toggleExport === "Before the toggle\n\n<details>\n<summary>Toggle title</summary>\n\nHidden body text\n\n</details>\n" &&
        importedRoom !== toggleRoom &&
        importedShape === "Toggle title|Hidden body text" &&
        importedState === "closed" &&
        source === toggleExport &&
        afterSource === "Toggle title|Hidden body text plus source" &&
        status === "" &&
        !rawHtml,
      `export ${JSON.stringify(toggleExport)}, imported ${JSON.stringify(importedShape)} (${importedState}), source ${JSON.stringify(source)}, after the source edit ${JSON.stringify(afterSource)}, note ${JSON.stringify(status)}, raw HTML ${rawHtml}`,
    )

    // 9. Backspace at the start of an empty title keeps the body.
    await newDocument(page, "Toggle backspace")
    await page.keyboard.type(">> ")
    await sleep(200)
    const typedNew = await toggleFacts(page)
    await page.keyboard.press(`${MOD}+Enter`)
    await sleep(200)
    await page.keyboard.press("ArrowDown")
    await sleep(250)
    const typedEntered = await toggleFacts(page)
    await page.keyboard.type("kept body")
    // A short pause, the way a person pauses: an ArrowUp at once after
    // the last key ran before the editor read the typed text.
    await sleep(400)
    await page.keyboard.press("ArrowUp")
    await page.keyboard.press("Home")
    const beforeBackspace = await page.evaluate(() => document.querySelectorAll("#editor-root .x-toggle").length)
    await page.keyboard.press("Backspace")
    await sleep(300)
    const afterBackspace = await page.evaluate(() => ({ toggles: document.querySelectorAll("#editor-root .x-toggle").length, blocks: [...document.querySelectorAll("#editor-root .ProseMirror > p")].map((p) => p.textContent) }))
    add(
      "The typed rule \">> \" makes a toggle that starts closed with the caret in its title. Cmd+Enter opens it, and ArrowDown goes into the body. Backspace at the start of its empty title takes the toggle away and keeps the body as a paragraph",
      typedNew.state === "closed" && typedNew.caret === "title" && typedEntered.state === "open" && typedEntered.caret === "body" && beforeBackspace === 1 && afterBackspace.toggles === 0 && afterBackspace.blocks.includes("kept body"),
      `new ${JSON.stringify(typedNew)}, after Enter ${JSON.stringify(typedEntered)}, toggles before ${beforeBackspace}, after ${JSON.stringify(afterBackspace)}`,
    )

    // 9a2. Unit 38J (user choice "Heading inside summary", Q-A 38.4): a fold
    // title can be a heading. The slash item "Toggle heading 2", the keys
    // Cmd+Alt+0 to 6, and the square ¶ button set the level. The title looks
    // like that heading. The Markdown holds <summary><h2>..</h2></summary>,
    // the Source view and a second client keep the level, and the Outline
    // lists the title.
    const headingRoom = await newDocument(page, "Fold heading check")
    await page.keyboard.type("/toggle heading 2")
    await sleep(400)
    const headingSlashItems = await page.evaluate(() => [...document.querySelectorAll(".milkdown-slash-menu li")].map((item) => item.textContent?.trim()))
    await page.keyboard.press("Enter")
    await sleep(300)
    await page.keyboard.type("Results")
    await sleep(250)
    await page.keyboard.press(`${MOD}+Enter`)
    await sleep(200)
    await page.keyboard.press("ArrowDown")
    await sleep(250)
    await page.keyboard.type("Body line")
    await sleep(400)
    const titleLook = () =>
      page.evaluate(() => {
        const title = document.querySelector("#editor-root .x-toggle > .x-toggle-title")
        const root = document.querySelector("#editor-root .ProseMirror")
        if (!title || !root) return null
        const size = Number.parseFloat(getComputedStyle(title).fontSize)
        const base = Number.parseFloat(getComputedStyle(root).fontSize)
        const anchor = window.getSelection()?.anchorNode ?? null
        const element = anchor ? (anchor.nodeType === Node.ELEMENT_NODE ? anchor : anchor.parentElement) : null
        return {
          text: title.textContent,
          level: title.getAttribute("data-heading-level"),
          ratio: Math.round((size / base) * 100) / 100,
          weight: Number(getComputedStyle(title).fontWeight),
          caretInTitle: element?.closest(".x-toggle-title") !== null && element?.closest(".x-toggle-title") !== undefined,
          button: document.querySelector('.x-toolbar > .x-toolbar-button[data-toolbar-id="heading"]')?.textContent?.trim() ?? null,
        }
      })
    const headingButton = page.locator('.x-toolbar > .x-toolbar-button[data-toolbar-id="heading"]')
    const fromSlash = await titleLook()
    await page.locator("#editor-root .x-toggle > .x-toggle-title").click()
    await sleep(250)
    const keyFacts = []
    for (const level of [3, 1, 0, 2]) {
      await page.keyboard.press(`${MOD}+Alt+${level}`)
      await sleep(250)
      keyFacts.push({ key: level, ...(await titleLook()) })
    }
    await headingButton.click()
    await page.locator(".x-choice-menu:not([hidden])").waitFor({ timeout: 5000 })
    await page.locator('.x-choice-menu:not([hidden]) .x-choice-menu-item[data-value="3"]').click()
    await sleep(300)
    const byButton = await titleLook()
    await headingButton.click()
    await page.locator(".x-choice-menu:not([hidden])").waitFor({ timeout: 5000 })
    await page.locator('.x-choice-menu:not([hidden]) .x-choice-menu-item[data-value="0"]').click()
    await sleep(300)
    const byButtonPlain = await titleLook()
    await page.keyboard.press(`${MOD}+Alt+2`)
    await sleep(300)
    const heading2 = await titleLook()
    const headingExport = await captureExport(page)
    add(
      "A fold title can be a heading. The slash item Toggle heading 2 makes a fold with an H2 title (about 1.5 times the text size, bold, caret in the title). Cmd+Alt+3, 1, 0, 2 set the level and 0 makes it plain. The square button shows H3 for it, and its menu sets Heading 3 and Paragraph. The Markdown holds <summary><h2>..</h2></summary>",
      headingSlashItems.includes("Toggle heading 2") &&
        fromSlash?.level === "2" &&
        fromSlash.text === "Results" &&
        Math.abs((fromSlash.ratio ?? 0) - 1.5) < 0.06 &&
        (fromSlash.weight ?? 0) >= 600 &&
        keyFacts.map((entry) => entry.level).join(",") === "3,1,,2" &&
        Math.abs((keyFacts[1]?.ratio ?? 0) - 2) < 0.06 &&
        keyFacts[2]?.ratio === 1 &&
        keyFacts.every((entry) => entry.caretInTitle) &&
        keyFacts[0]?.button === "H3" &&
        keyFacts[2]?.button === "\u00B6" &&
        byButton?.level === "3" &&
        byButton.button === "H3" &&
        byButtonPlain?.level === null &&
        byButtonPlain.button === "\u00B6" &&
        heading2?.level === "2" &&
        headingExport === "<details>\n<summary><h2>Results</h2></summary>\n\nBody line\n\n</details>\n",
      `slash ${JSON.stringify(headingSlashItems)}, from the slash item ${JSON.stringify(fromSlash)}, keys ${JSON.stringify(keyFacts)}, menu Heading 3 ${JSON.stringify(byButton)}, menu Paragraph ${JSON.stringify(byButtonPlain)}, back to H2 ${JSON.stringify(heading2)}, export ${JSON.stringify(headingExport)}`,
    )

    // 9a3. The Source view shows the same Markdown, an edit there keeps the
    // level, the Outline lists the title and a click on it goes to the title,
    // and a second client shows and follows the level.
    await page.getByRole("radio", { name: "Source" }).click()
    const headingSource = await waitUntil(async () => {
      const text = await sourceText(page)
      return text?.includes("<details>") ? text : null
    }, 8000)
    await page.locator(".x-source .cm-line", { hasText: "Results" }).first().click()
    await page.keyboard.press("End")
    await sleep(100)
    // The caret sits behind </summary>: move it before the closing tags.
    for (let index = 0; index < "</h2></summary>".length; index += 1) await page.keyboard.press("ArrowLeft")
    await page.keyboard.type(" more")
    await sleep(1500)
    await page.screenshot({ path: path.join(outDir, "blocks-fold-heading-source-chromium.png") })
    const sourceNote = (await page.locator(".x-source-status").textContent().catch(() => "")) ?? ""
    await page.getByRole("radio", { name: "Editor" }).click()
    await sleep(400)
    const afterHeadingSource = await titleLook()
    const outlineTexts = await page.locator(".x-outline-item-button").allTextContents()
    await page.locator(".x-outline-item-button", { hasText: "Results more" }).first().click()
    await sleep(300)
    const afterOutline = await titleLook()
    await openRoom(pageB, headingRoom)
    const secondClient = await waitUntil(
      () =>
        pageB.evaluate(() => {
          const title = document.querySelector("#editor-root .x-toggle > .x-toggle-title")
          // The text can hold the name label of the cursor of the other client.
          return title && title.textContent.endsWith("Results more") ? title.getAttribute("data-heading-level") : null
        }),
      10000,
    )
    const secondClientLook = await pageB.evaluate(() => {
      const title = document.querySelector("#editor-root .x-toggle > .x-toggle-title")
      return { text: title?.textContent ?? null, level: title?.getAttribute("data-heading-level") ?? null, room: new URL(location.href).searchParams.get("room") }
    })
    await page.keyboard.press(`${MOD}+Alt+1`)
    const secondClientChange = await waitUntil(
      () =>
        pageB.evaluate(() => {
          const title = document.querySelector("#editor-root .x-toggle > .x-toggle-title")
          return title?.getAttribute("data-heading-level") === "1" ? "1" : null
        }),
      10000,
    )
    add(
      "The Source view of a fold with a heading title shows <summary><h2>..</h2></summary>. A source edit keeps the level (no note), the Outline lists the title and a click on it puts the caret in the title, and a second client shows the level and follows a change of it",
      headingSource === headingExport &&
        sourceNote === "" &&
        afterHeadingSource?.text === "Results more" &&
        afterHeadingSource.level === "2" &&
        outlineTexts.some((text) => text.includes("Results more")) &&
        afterOutline?.caretInTitle === true &&
        secondClient === "2" &&
        secondClientChange === "1",
      `source ${JSON.stringify(headingSource)}, note ${JSON.stringify(sourceNote)}, after the source edit ${JSON.stringify(afterHeadingSource)}, outline ${JSON.stringify(outlineTexts)}, after a click in the Outline ${JSON.stringify(afterOutline)}, second client ${JSON.stringify(secondClient)} (${JSON.stringify(secondClientLook)}), after a change ${JSON.stringify(secondClientChange)}`,
    )
    await page.screenshot({ path: path.join(outDir, "blocks-fold-heading-chromium.png") })

    // 9b. Unit 30B: Cmd+Enter (Ctrl+Enter on Ubuntu), like Notion, and the
    // keys of a table and a code block, which keep their own Mod-Enter.
    await importDocument(page, "Keys.md", KEYS_MD)
    await placeCaret(page, "Box")
    await press(page, `${MOD}+Enter`)
    const boxOpened = await toggleState(page, "Box")
    await placeCaret(page, "box body")
    await press(page, `${MOD}+Enter`)
    const boxClosed = await toggleState(page, "Box")
    const caretAfterClose = await caretFacts(page)
    await placeCaret(page, "Plan")
    await press(page, `${MOD}+Enter`)
    const headingFolded = await page.evaluate(() => document.querySelector("#editor-root .ProseMirror > h1")?.classList.contains("x-folded") ?? null)
    await press(page, `${MOD}+Enter`)
    await placeCaret(page, "plain")
    await press(page, `${MOD}+Enter`)
    const itemFolded = await page.evaluate(() => [...document.querySelectorAll("#editor-root .milkdown-list-item-block.x-folded")].map((item) => item.querySelector("p")?.textContent))
    await press(page, `${MOD}+Enter`)
    await placeCaret(page, "todo")
    await press(page, `${MOD}+Enter`)
    await placeCaret(page, "todo with kids")
    await press(page, `${MOD}+Enter`)
    const ticked = await docShape(page)
    const kidsFolded = await page.evaluate(() => document.querySelectorAll("#editor-root .milkdown-list-item-block.x-folded").length)
    await editor(page).locator("td", { hasText: "1" }).click()
    await sleep(250)
    await press(page, `${MOD}+Enter`)
    const afterTable = { caret: await caretFacts(page), shape: await docShape(page) }
    await editor(page).locator(".cm-line", { hasText: "x = 1" }).click()
    await sleep(250)
    await press(page, `${MOD}+Enter`)
    const afterCode = { caret: await caretFacts(page), shape: await docShape(page) }
    add(
      "Cmd+Enter (Ctrl+Enter) opens a toggle from its title and closes it from its body with the caret back at the end of the title, folds and unfolds a heading and a list item with sub-items, and ticks a task item, also one with sub-items (as in Notion). In a table and in a code block it keeps its own action, a new line after the block",
      boxOpened === "open" &&
        boxClosed === "closed" &&
        caretAfterClose.text === "Box" &&
        headingFolded === true &&
        JSON.stringify(itemFolded) === '["plain"]' &&
        ticked?.includes("task[x][p:todo] task[x][p:todo with kids") &&
        kidsFolded === 0 &&
        afterTable.caret.text === "" &&
        afterTable.shape?.includes("table_row[table_cell[p:1] table_cell[p:2]]] p: code_block") &&
        afterCode.caret.text === "" &&
        afterCode.shape?.includes("code_block:x = 1 p: p:end"),
      `toggle ${boxOpened}/${boxClosed} caret ${JSON.stringify(caretAfterClose)}, heading folded ${headingFolded}, items folded ${JSON.stringify(itemFolded)}, after the ticks ${JSON.stringify(ticked)} (folded items ${kidsFolded}), table ${JSON.stringify(afterTable)}, code ${JSON.stringify(afterCode)}`,
    )

    // 9c. Unit 32A (user choice "Go to existing first line", 2026-10-15):
    // Enter in a toggle title goes INTO the toggle. Unit 30B made a line
    // after the whole toggle. The five rows below are the checks of the new
    // rule.
    const ENTER_MD = [
      "<details>",
      "<summary>Closed one</summary>",
      "",
      "first line",
      "",
      "second line",
      "",
      "</details>",
      "",
      "<details>",
      "<summary>Empty one</summary>",
      "",
      "</details>",
      "",
      "<details>",
      "<summary>Alpha Beta</summary>",
      "",
      "hidden body",
      "",
      "</details>",
      "",
      "# Head",
      "",
      "* item",
      "",
      "after",
      "",
    ].join("\n")
    await importDocument(page, "Enter.md", ENTER_MD)
    const enterStart = await docShape(page)

    // A closed toggle with a body: the caret goes to the start of the first
    // body line, the toggle opens, and no line is added.
    await placeCaret(page, "Closed one")
    const closedBefore = await toggleState(page, "Closed one")
    await press(page, "Enter")
    const enterClosed = { shape: await docShape(page), state: await toggleState(page, "Closed one"), caret: await caretFacts(page) }
    await page.keyboard.type("X")
    await sleep(250)
    const typedAtStart = await editor(page).locator("p").filter({ hasText: /^Xfirst line$/ }).count()
    await page.keyboard.press("Backspace")
    await sleep(200)

    // An open toggle with a body: the same.
    await placeCaret(page, "Closed one")
    await press(page, "Enter")
    const enterOpen = { shape: await docShape(page), state: await toggleState(page, "Closed one"), caret: await caretFacts(page) }
    await page.screenshot({ path: path.join(outDir, "blocks-toggle-enter-chromium.png") })
    add(
      "Enter in the title of a closed toggle with a body opens it and puts the caret at the start of the first body line, with no new line. Enter in the title of an open toggle does the same",
      closedBefore === "closed" &&
        enterClosed.shape === enterStart &&
        enterClosed.state === "open" &&
        enterClosed.caret.text === "first line" &&
        enterClosed.caret.inToggle &&
        enterClosed.caret.focus &&
        typedAtStart === 1 &&
        enterOpen.shape === enterStart &&
        enterOpen.state === "open" &&
        enterOpen.caret.text === "first line",
      `closed before ${closedBefore}, start ${JSON.stringify(enterStart)}, after Enter ${JSON.stringify(enterClosed)}, "X" typed at the start of the first line ${typedAtStart}, open toggle ${JSON.stringify(enterOpen)}`,
    )

    // An empty body: Enter goes into its one empty line and adds no second
    // one. A second Enter, on that empty last body line, leaves the toggle.
    await placeCaret(page, "Empty one")
    const emptyBefore = await toggleState(page, "Empty one")
    await press(page, "Enter")
    const enterEmpty = { shape: await docShape(page), state: await toggleState(page, "Empty one"), caret: await caretFacts(page) }
    await page.keyboard.type("typed")
    await sleep(250)
    const emptyTyped = (await docShape(page))?.includes("toggle[title:Empty one p:typed]") ?? false
    for (let index = 0; index < 5; index += 1) await page.keyboard.press("Backspace")
    await sleep(250)
    await press(page, "Enter")
    const exitEmpty = { shape: await docShape(page), caret: await caretFacts(page) }
    add(
      "Enter in the title of a toggle with an empty body opens it and puts the caret in its one empty line, with no second empty line. Enter on that empty last body line leaves the toggle, as in 1.2.1",
      emptyBefore === "closed" &&
        enterEmpty.shape.includes("toggle[title:Empty one p:] ") &&
        enterEmpty.state === "open" &&
        enterEmpty.caret.text === "" &&
        enterEmpty.caret.inToggle &&
        emptyTyped &&
        exitEmpty.shape.includes("toggle[title:Empty one p:] p: toggle[title:Alpha Beta") &&
        !exitEmpty.caret.inToggle &&
        exitEmpty.caret.text === "",
      `before ${emptyBefore}, after Enter ${JSON.stringify(enterEmpty)}, typed in the line ${emptyTyped}, second Enter ${JSON.stringify(exitEmpty)}`,
    )

    // Text after the caret: it moves to a new first body line, the caret
    // goes to its start, and one Cmd+Z takes the Enter back with no loss of
    // the typing before it.
    await placeCaret(page, "after")
    await page.keyboard.type(" more")
    await sleep(100)
    await placeCaret(page, "Alpha Beta")
    for (let index = 0; index < 4; index += 1) await page.keyboard.press("ArrowLeft")
    await sleep(250)
    const splitBefore = await docShape(page)
    await press(page, "Enter")
    const enterSplit = { shape: await docShape(page), state: await toggleState(page, "Alpha "), caret: await caretFacts(page) }
    await page.keyboard.press(`${MOD}+z`)
    await sleep(500)
    const afterUndo = await docShape(page)
    add(
      "Enter inside a toggle title moves the text after the caret to a new first body line before the old body, the caret goes to the start of that line, and the toggle opens. One Cmd+Z (Ctrl+Z) takes the Enter back and keeps the typing before it",
      enterSplit.shape.includes("toggle[title:Alpha  p:Beta p:hidden body]") &&
        enterSplit.state === "open" &&
        enterSplit.caret.text === "Beta" &&
        afterUndo === splitBefore &&
        afterUndo.includes("p:after more"),
      `before ${JSON.stringify(splitBefore)}, after Enter ${JSON.stringify(enterSplit)}, after one Cmd+Z ${JSON.stringify(afterUndo)}`,
    )

    // Headings, list items, and paragraphs keep their own Enter. Unit 33A
    // moved the Shift+Enter check of this row to the three rows of 9c-2.
    await placeCaret(page, "Head")
    await press(page, "Enter")
    const afterHeading = await docShape(page)
    await page.keyboard.type("under head")
    await placeCaret(page, "item")
    await press(page, "Enter")
    await page.keyboard.type("item two")
    await sleep(250)
    const afterItem = await docShape(page)
    add(
      "Enter in a heading and in a list item keeps its own action (a new paragraph under the heading, a new item)",
      afterHeading.includes("h1:Head p:") && afterItem.includes("li[p:item] li[p:item two]"),
      `after Enter in the heading ${JSON.stringify(afterHeading)}, in the item ${JSON.stringify(afterItem)}`,
    )

    // 9c-2. Unit 33A (user choice "option 1", 2026-10-16): Shift+Enter in a
    // toggle title does nothing. Before this unit, Milkdown's hard break
    // split the title and threw the RangeError "No node at given position",
    // and the browser then added two spaces to the title. These three rows
    // press the real key in a real page and read the console, the Markdown
    // of the Export, and the ProseMirror document. Nothing here removes an
    // error from the shared list, so the last row of the script fails too
    // if an error shows.
    const SHIFT_MD = [
      "<details>",
      "<summary>Closed one</summary>",
      "",
      "first line",
      "",
      "</details>",
      "",
      "<details>",
      "<summary>Outer</summary>",
      "",
      "<details>",
      "<summary>Inner</summary>",
      "",
      "deep body",
      "",
      "</details>",
      "",
      "</details>",
      "",
      "plain paragraph",
      "",
      "# Head",
      "",
      "* item",
      "",
    ].join("\n")
    await importDocument(page, "ShiftEnter.md", SHIFT_MD)
    const shiftStart = { shape: await docShape(page), markdown: await captureExport(page), state: await toggleState(page, "Closed one") }
    const shiftErrorsFrom = consoleErrors.length
    // WHY not `placeCaret`: it needs the exact text of the title. On a build
    // before Unit 33A, Shift+Enter adds two spaces to the title, and the
    // rows must then fail with that evidence and not stop the script. So
    // the helper takes the place of the title in the document: 0 is
    // "Closed one", and 1 is "Outer".
    const placeInTitle = async (index, where = "end") => {
      await editor(page).locator(".x-toggle-title").nth(index).click()
      await page.keyboard.press(where === "end" ? "End" : "Home")
      await sleep(250)
    }
    // The facts of the page after one Shift+Enter, to compare with the start.
    const shiftFacts = async () => ({ shape: await docShape(page), markdown: await captureExport(page), state: await toggleState(page, "Closed one"), caret: await caretFacts(page) })
    const shiftCases = []
    for (const how of ["end", "start", "middle", "selection"]) {
      await placeInTitle(0, how === "start" ? "start" : "end")
      for (let index = 0; index < 4; index += 1) {
        if (how === "middle") await page.keyboard.press("ArrowLeft")
        else if (how === "selection") await page.keyboard.press("Shift+ArrowLeft")
      }
      await sleep(250)
      await press(page, "Shift+Enter")
      shiftCases.push({ how, ...(await shiftFacts()) })
    }
    // Two presses in a row change nothing either.
    await placeInTitle(0)
    await page.keyboard.press("Shift+Enter")
    await press(page, "Shift+Enter")
    shiftCases.push({ how: "twice", ...(await shiftFacts()) })
    const closedErrors = consoleErrors.slice(shiftErrorsFrom).map((text) => text.slice(0, 120))
    add(
      "Shift+Enter in the title of a closed toggle does nothing, with the caret at the end, at the start, and in the middle of the title, with 4 characters selected in the title, and pressed twice: the document, the Markdown of the Export, and the closed state stay as they were, the title keeps its text with no added space, the caret stays in the title, and the console shows no error",
      shiftStart.state === "closed" &&
        shiftCases.length === 5 &&
        shiftCases.every(
          (result) =>
            result.shape === shiftStart.shape &&
            result.markdown === shiftStart.markdown &&
            result.state === "closed" &&
            result.caret.inToggle &&
            result.caret.focus &&
            result.caret.text === "Closed one",
        ) &&
        shiftStart.markdown.includes("<summary>Closed one</summary>") &&
        closedErrors.length === 0,
      `start ${JSON.stringify(shiftStart)}, cases ${JSON.stringify(shiftCases.map((result) => ({ how: result.how, same: result.shape === shiftStart.shape && result.markdown === shiftStart.markdown, state: result.state, caret: result.caret })))}, console errors ${JSON.stringify(closedErrors)}`,
    )

    // An open toggle, one undo step, an empty title, and nested toggles.
    await placeInTitle(0)
    await press(page, `${MOD}+Enter`)
    const openState = await toggleState(page, "Closed one")
    await press(page, "Shift+Enter")
    const openFacts = await shiftFacts()
    // One undo step: "X" typed in the title, then Shift+Enter, then one
    // Cmd+Z (Ctrl+Z) takes the "X" away. A Shift+Enter that made a step of
    // its own would leave the "X".
    await placeInTitle(0)
    await page.keyboard.type("X")
    await sleep(250)
    const typedShape = await docShape(page)
    await press(page, "Shift+Enter")
    const afterShift = await docShape(page)
    await page.keyboard.press(`${MOD}+z`)
    await sleep(500)
    const afterUndoShift = await docShape(page)
    // An empty title: select the whole title and remove it.
    await placeInTitle(0)
    await page.keyboard.press("Shift+Home")
    await page.keyboard.press("Backspace")
    await sleep(250)
    const emptyShape = await docShape(page)
    const emptyMarkdown = await captureExport(page)
    await press(page, "Shift+Enter")
    const emptyAfter = { shape: await docShape(page), markdown: await captureExport(page), caret: await caretFacts(page) }
    // Nested toggles: the outer title, then Enter into the inner title.
    await placeInTitle(1)
    const nestedBefore = { shape: await docShape(page), markdown: await captureExport(page) }
    await press(page, "Shift+Enter")
    const outerAfter = { shape: await docShape(page), markdown: await captureExport(page), caret: await caretFacts(page) }
    await press(page, "Enter")
    const intoInner = await caretFacts(page)
    await press(page, "Shift+Enter")
    const innerAfter = { shape: await docShape(page), markdown: await captureExport(page), caret: await caretFacts(page) }
    const shiftOtherErrors = consoleErrors.slice(shiftErrorsFrom + closedErrors.length).map((text) => text.slice(0, 120))
    add(
      "Shift+Enter in the title of an open toggle, in an empty title, in the title of an outer toggle, and in the title of an inner toggle does nothing, adds no undo step (one Cmd+Z takes back the X typed before it), and shows no console error",
      openState === "open" &&
        openFacts.shape === shiftStart.shape &&
        openFacts.markdown === shiftStart.markdown &&
        openFacts.state === "open" &&
        openFacts.caret.text === "Closed one" &&
        typedShape.includes("title:Closed oneX") &&
        afterShift === typedShape &&
        afterUndoShift === shiftStart.shape &&
        emptyShape.includes("toggle[title: p:first line]") &&
        emptyAfter.shape === emptyShape &&
        emptyAfter.markdown === emptyMarkdown &&
        emptyAfter.caret.inToggle &&
        emptyAfter.caret.text === "" &&
        outerAfter.shape === nestedBefore.shape &&
        outerAfter.markdown === nestedBefore.markdown &&
        outerAfter.caret.text === "Outer" &&
        intoInner.text === "Inner" &&
        innerAfter.shape === nestedBefore.shape &&
        innerAfter.markdown === nestedBefore.markdown &&
        innerAfter.caret.text === "Inner" &&
        shiftOtherErrors.length === 0,
      `open ${openState} ${JSON.stringify({ same: openFacts.shape === shiftStart.shape, markdownSame: openFacts.markdown === shiftStart.markdown, caret: openFacts.caret })}, typed ${JSON.stringify(typedShape)}, after Shift+Enter ${JSON.stringify(afterShift)}, after one Cmd+Z ${JSON.stringify(afterUndoShift)}, empty title ${JSON.stringify({ emptyShape, emptyAfter: emptyAfter.shape, same: emptyAfter.markdown === emptyMarkdown, caret: emptyAfter.caret })}, outer ${JSON.stringify({ same: outerAfter.shape === nestedBefore.shape, markdownSame: outerAfter.markdown === nestedBefore.markdown, caret: outerAfter.caret })}, Enter into the inner title ${JSON.stringify(intoInner)}, inner ${JSON.stringify({ same: innerAfter.shape === nestedBefore.shape, markdownSame: innerAfter.markdown === nestedBefore.markdown, caret: innerAfter.caret })}, console errors ${JSON.stringify(shiftOtherErrors)}`,
    )

    // Shift+Enter elsewhere keeps its hard break: in a paragraph, a heading,
    // a list item, and a line of a toggle body. The caret is inside the
    // text, because a break at the end of a block is not kept in the
    // Markdown (`markdown/normalize-trailing-break.ts`).
    const hardBreaks = () =>
      page.evaluate(() => {
        const doc = document.querySelector("#editor-root .ProseMirror")?.pmViewDesc?.node
        let count = 0
        doc?.descendants((node) => {
          if (node.type.name === "hardbreak") count += 1
          return true
        })
        return count
      })
    // WHY the key: a fold finds its block again by the text of the title
    // (`folding/fold-logic.ts`), so the toggle with the emptied title is
    // closed again, and Cmd+Enter (Ctrl+Enter) opens it.
    await placeInTitle(0)
    await press(page, `${MOD}+Enter`)
    const bodyOpen = await toggleState(page, "")
    const breaksBefore = await hardBreaks()
    const breakSteps = []
    for (const [text, rights] of [
      ["plain paragraph", 5],
      ["Head", 2],
      ["item", 2],
      ["first line", 5],
    ]) {
      await placeCaret(page, text, "start")
      for (let index = 0; index < rights; index += 1) await page.keyboard.press("ArrowRight")
      await sleep(200)
      const before = await hardBreaks()
      await press(page, "Shift+Enter")
      breakSteps.push({ text, before, after: await hardBreaks(), caret: (await caretFacts(page)).inToggle })
    }
    const breakErrors = consoleErrors.slice(shiftErrorsFrom + closedErrors.length + shiftOtherErrors.length).map((text) => text.slice(0, 120))
    add(
      "Shift+Enter outside a toggle title still makes a hard break, one in a paragraph, a heading, a list item, and a line of a toggle body, and shows no console error",
      bodyOpen === "open" && breaksBefore === 0 && breakSteps.length === 4 && breakSteps.every((step, index) => step.after === step.before + 1 && step.before === index) && breakErrors.length === 0,
      `toggle ${bodyOpen}, hard breaks at the start ${breaksBefore}, steps ${JSON.stringify(breakSteps)}, console errors ${JSON.stringify(breakErrors)}`,
    )

    // 9d. Unit 30B: Tab moves a block into the toggle or the list item
    // above it, the move syncs to the second page, and Tab under a
    // paragraph or a heading does nothing and keeps the focus.
    const nestRoom = await importDocument(page, "Nest.md", NEST_MD)
    const nestStart = await docShape(page)
    await page.screenshot({ path: path.join(outDir, "blocks-nest-before-chromium.png") })
    await placeCaret(page, "below one")
    await press(page, "Tab")
    const intoToggle = { shape: await docShape(page), state: await toggleState(page, "Box"), caret: await caretFacts(page) }
    await placeCaret(page, "under list")
    await press(page, "Tab")
    const intoItem = await docShape(page)
    await placeCaret(page, "item b")
    await press(page, "Tab")
    const sunk = await docShape(page)
    await page.screenshot({ path: path.join(outDir, "blocks-nest-after-chromium.png") })
    await placeCaret(page, "second para")
    await press(page, "Tab")
    const underParagraph = { shape: await docShape(page), caret: await caretFacts(page) }
    await placeCaret(page, "Box")
    await press(page, "Tab")
    const firstBlock = { shape: await docShape(page), caret: await caretFacts(page) }
    await openRoom(pageB, nestRoom)
    const nestOnB = await waitUntil(async () => {
      const shape = await docShape(pageB)
      return shape === sunk ? shape : null
    }, 10000)
    add(
      "Tab moves a paragraph below a closed toggle to the end of its body and opens it, a paragraph below a list into its last item, and an item into the item above it. Tab under a paragraph and on the first block does nothing, and the focus stays in the editor. The second page gets the new structure",
      intoToggle.shape === "toggle[title:Box p:inside p:below one] p:below two bullet_list[li[p:item a] li[p:item b]] p:under list p:first para p:second para" &&
        intoToggle.state === "open" &&
        intoToggle.caret.text === "below one" &&
        intoItem === "toggle[title:Box p:inside p:below one] p:below two bullet_list[li[p:item a] li[p:item b p:under list]] p:first para p:second para" &&
        sunk === "toggle[title:Box p:inside p:below one] p:below two bullet_list[li[p:item a bullet_list[li[p:item b p:under list]]]] p:first para p:second para" &&
        underParagraph.shape === sunk &&
        underParagraph.caret.focus &&
        underParagraph.caret.text === "second para" &&
        firstBlock.shape === sunk &&
        firstBlock.caret.focus &&
        nestOnB === sunk,
      `start ${JSON.stringify(nestStart)}, into the toggle ${JSON.stringify(intoToggle)}, into the item ${JSON.stringify(intoItem)}, sunk ${JSON.stringify(sunk)}, under a paragraph ${JSON.stringify(underParagraph)}, first block ${JSON.stringify(firstBlock)}, second page ${JSON.stringify(nestOnB)}`,
    )

    // 9e. Unit 30B: Shift+Tab moves a block out one level, a selection
    // over two blocks moves both, and one Cmd+Z takes a Tab back.
    await placeCaret(page, "below one")
    await press(page, "Shift+Tab")
    const outOfToggle = await docShape(page)
    await placeCaret(page, "item b")
    await press(page, "Shift+Tab")
    const lifted = await docShape(page)
    await placeCaret(page, "below one", "start")
    await page.keyboard.press("Shift+ArrowDown")
    await sleep(250)
    await press(page, "Tab")
    const twoIn = await docShape(page)
    await press(page, "Shift+Tab")
    const twoOut = await docShape(page)
    // The undo of Yjs joins the edits of 500 ms into one step, so the user
    // pauses before and after the Tab.
    await placeCaret(page, "second para")
    await sleep(700)
    const beforeUndoTab = await docShape(page)
    await placeCaret(page, "below one")
    await press(page, "Tab")
    const tabbed = await docShape(page)
    await sleep(700)
    await press(page, `${MOD}+z`)
    const undone = await docShape(page)
    add(
      "Shift+Tab moves a block of a toggle body to right after the toggle and lifts an item of a nested list into the outer list. With a selection over two blocks, Tab moves both into the toggle and Shift+Tab moves both out. One Cmd+Z (Ctrl+Z) takes a Tab back",
      outOfToggle === "toggle[title:Box p:inside] p:below one p:below two bullet_list[li[p:item a bullet_list[li[p:item b p:under list]]]] p:first para p:second para" &&
        lifted === "toggle[title:Box p:inside] p:below one p:below two bullet_list[li[p:item a] li[p:item b p:under list]] p:first para p:second para" &&
        twoIn === "toggle[title:Box p:inside p:below one p:below two] bullet_list[li[p:item a] li[p:item b p:under list]] p:first para p:second para" &&
        twoOut === lifted &&
        tabbed !== beforeUndoTab &&
        undone === beforeUndoTab,
      `out of the toggle ${JSON.stringify(outOfToggle)}, lifted ${JSON.stringify(lifted)}, two in ${JSON.stringify(twoIn)}, two out ${JSON.stringify(twoOut)}, before ${JSON.stringify(beforeUndoTab)}, after Tab ${JSON.stringify(tabbed)}, after Cmd+Z ${JSON.stringify(undone)}`,
    )

    // 9e2. Unit 30C: a Tab or a Shift+Tab right after typing is an undo
    // step of its own (`collab/undo-boundary.ts`). No pause between the
    // letter, the key, and Cmd+Z: the first Cmd+Z takes only the move back,
    // and the second takes the letter back. The pause before the letter
    // only keeps it apart from the edits of the row above.
    await sleep(700)
    await placeCaret(page, "below one")
    await page.keyboard.type("Q")
    await page.keyboard.press("Tab")
    const fastTab = await docShape(page)
    await page.keyboard.press(`${MOD}+z`)
    await sleep(300)
    const fastTabUndo = await docShape(page)
    await page.keyboard.press(`${MOD}+z`)
    await sleep(300)
    const fastTabLetterUndo = await docShape(page)
    await sleep(700)
    await placeCaret(page, "inside")
    await page.keyboard.type("R")
    await page.keyboard.press("Shift+Tab")
    const fastShiftTab = await docShape(page)
    await page.keyboard.press(`${MOD}+z`)
    await sleep(300)
    const fastShiftTabUndo = await docShape(page)
    await page.keyboard.press(`${MOD}+z`)
    await sleep(300)
    const fastShiftTabLetterUndo = await docShape(page)
    add(
      "A Tab and a Shift+Tab pressed right after typing, with no pause, are undo steps of their own: one Cmd+Z (Ctrl+Z) takes back only the move and keeps the letter, and a second Cmd+Z takes back the letter",
      fastTab === beforeUndoTab.replace("toggle[title:Box p:inside] p:below one", "toggle[title:Box p:inside p:below oneQ]") &&
        fastTabUndo === beforeUndoTab.replace("p:below one", "p:below oneQ") &&
        fastTabLetterUndo === beforeUndoTab &&
        fastShiftTab === beforeUndoTab.replace("toggle[title:Box p:inside]", "toggle[title:Box p:] p:insideR") &&
        fastShiftTabUndo === beforeUndoTab.replace("p:inside]", "p:insideR]") &&
        fastShiftTabLetterUndo === beforeUndoTab,
      `before ${JSON.stringify(beforeUndoTab)}, Tab ${JSON.stringify(fastTab)}, Cmd+Z ${JSON.stringify(fastTabUndo)}, Cmd+Z ${JSON.stringify(fastTabLetterUndo)}, Shift+Tab ${JSON.stringify(fastShiftTab)}, Cmd+Z ${JSON.stringify(fastShiftTabUndo)}, Cmd+Z ${JSON.stringify(fastShiftTabLetterUndo)}`,
    )

    // 9f. Unit 30B: Backspace on an empty line in a toggle body moves it out
    // one level, Enter on an empty last line of the body leaves the toggle,
    // and Backspace on an empty item of a nested list lifts it.
    await placeCaret(page, "inside")
    await press(page, "Enter")
    const emptyInBody = await docShape(page)
    await press(page, "Backspace")
    const backspaced = { shape: await docShape(page), caret: await caretFacts(page) }
    await page.keyboard.type("out by backspace")
    await placeCaret(page, "inside")
    await press(page, "Enter")
    await press(page, "Enter")
    const entered = { shape: await docShape(page), caret: await caretFacts(page) }
    await page.keyboard.type("out by enter")
    await importDocument(page, "Empty item.md", "- top\n    - nested\n")
    await placeCaret(page, "nested")
    for (let index = 0; index < "nested".length; index += 1) await page.keyboard.press("Backspace")
    await sleep(250)
    await press(page, "Backspace")
    const liftedItem = await docShape(page)
    add(
      "Backspace at the start of an empty line in a toggle body moves the line out after the toggle (level 2 to level 1). Enter on an empty last line of the body leaves the toggle. Backspace on an empty item of a nested list makes it an item of the outer list",
      emptyInBody === "toggle[title:Box p:inside p:] p:below one p:below two bullet_list[li[p:item a] li[p:item b p:under list]] p:first para p:second para" &&
        backspaced.shape === "toggle[title:Box p:inside] p: p:below one p:below two bullet_list[li[p:item a] li[p:item b p:under list]] p:first para p:second para" &&
        !backspaced.caret.inToggle &&
        entered.shape === "toggle[title:Box p:inside] p: p:out by backspace p:below one p:below two bullet_list[li[p:item a] li[p:item b p:under list]] p:first para p:second para" &&
        !entered.caret.inToggle &&
        liftedItem === "bullet_list[li[p:top] li[p:]]",
      `empty line in the body ${JSON.stringify(emptyInBody)}, after Backspace ${JSON.stringify(backspaced)}, after Enter on the empty last line ${JSON.stringify(entered)}, nested item ${JSON.stringify(liftedItem)}`,
    )

    // 9g. Unit 30B: Tab and Shift+Tab keep their action in a table, in a
    // code block, and in the link picker.
    await importDocument(page, "Tab keys.md", "<details>\n<summary>Box</summary>\n\ninside\n\n</details>\n\n| a | b |\n| - | - |\n| 1 | 2 |\n\n```js\nx = 1\n```\n\nlink here\n")
    await editor(page).locator("td", { hasText: "1" }).click()
    await sleep(250)
    await press(page, "Tab")
    const nextCell = await caretFacts(page)
    await press(page, "Shift+Tab")
    const previousCell = await caretFacts(page)
    await editor(page).locator(".cm-line", { hasText: "x = 1" }).click()
    await page.keyboard.press("Home")
    await sleep(250)
    await press(page, "Tab")
    const codeIndented = await editor(page).locator(".cm-line").first().textContent()
    await press(page, "Shift+Tab")
    const codeBack = await editor(page).locator(".cm-line").first().textContent()
    await placeCaret(page, "link here")
    await page.keyboard.type(" [[")
    await sleep(400)
    const pickerOpen = await page.locator(".x-link-picker").isVisible()
    await press(page, "Tab")
    const pickerTab = await docShape(page)
    await press(page, "Escape")
    add(
      "Tab and Shift+Tab move between the cells of a table and indent a line of a code block, as before. In the link picker Tab adds four spaces, as before, and moves no block",
      nextCell.text === "2" && previousCell.text === "1" && codeIndented === "  x = 1" && codeBack === "x = 1" && pickerOpen && pickerTab?.endsWith("p:link here [[    "),
      `table ${JSON.stringify(nextCell)} then ${JSON.stringify(previousCell)}, code ${JSON.stringify(codeIndented)} then ${JSON.stringify(codeBack)}, picker open ${pickerOpen}, after Tab ${JSON.stringify(pickerTab)}`,
    )

    // 9h. Unit 30B: a drag with the block handle onto the title of a closed
    // toggle puts the block at the end of its body, with a clear target and
    // no drop line, and a drag into an open body puts it at the drop place.
    await importDocument(page, "Drag.md", "para A\n\n<details>\n<summary>Closed T</summary>\n\nbody one\n\n</details>\n\n<details>\n<summary>Open T</summary>\n\nopen body\n\n</details>\n\npara B\n\npara C\n")
    await placeCaret(page, "Open T")
    await press(page, `${MOD}+Enter`)
    const closedTitle = await editor(page).locator(".x-toggle-title", { hasText: "Closed T" }).boundingBox()
    const target = await dragBlock(page, "para C", { x: closedTitle.x + 60, y: closedTitle.y + closedTitle.height / 2 }, async () => {
      const facts = await page.evaluate(() => ({
        target: document.querySelector("#editor-root .x-toggle.x-toggle-drop-target .x-toggle-title")?.textContent ?? null,
        line: getComputedStyle(document.querySelector(".milkdown-drop-indicator") ?? document.body).display,
      }))
      await page.screenshot({ path: path.join(outDir, "blocks-drop-target-chromium.png") })
      return facts
    })
    const droppedClosed = { shape: await docShape(page), state: await toggleState(page, "Closed T") }
    const openBody = await editor(page).locator("p", { hasText: "open body" }).boundingBox()
    await dragBlock(page, "para B", { x: openBody.x + 60, y: openBody.y + 3 })
    const droppedOpen = { shape: await docShape(page), state: await toggleState(page, "Open T"), targets: await page.locator("#editor-root .x-toggle-drop-target").count() }
    add(
      "A drag with the block handle onto the title of a closed toggle marks the toggle as the target and hides the drop line, and the drop puts the block at the end of the body, with the toggle still closed. A drag into an open body puts the block at the drop place",
      target?.target === "Closed T" &&
        target?.line === "none" &&
        droppedClosed.shape === "p:para A toggle[title:Closed T p:body one p:para C] toggle[title:Open T p:open body] p:para B" &&
        droppedClosed.state === "closed" &&
        droppedOpen.shape === "p:para A toggle[title:Closed T p:body one p:para C] toggle[title:Open T p:para B p:open body]" &&
        droppedOpen.state === "open" &&
        droppedOpen.targets === 0,
      `while over the title ${JSON.stringify(target)}, after the drop ${JSON.stringify(droppedClosed)}, after the drop in the open body ${JSON.stringify(droppedOpen)}`,
    )

    // 9i. Unit 30B: a fold store of Unit 28C for a document that is empty at
    // the load moves to the new format at the load, so a toggle that the
    // user makes later starts closed (it showed open one time before).
    const emptyRoom = await newDocument(page, "Old store")
    await page.evaluate((room) => localStorage.setItem(`x-editor.folds.${room}`, '["h:Old#0"]'), emptyRoom)
    await page.reload()
    await editor(page).waitFor({ timeout: TIMEOUT_MS })
    await sleep(800)
    const storedAtLoad = await page.evaluate((room) => localStorage.getItem(`x-editor.folds.${room}`), emptyRoom)
    await editor(page).click()
    await page.keyboard.type(">> ")
    await page.keyboard.type("Made later")
    await sleep(500)
    const madeLater = { state: await toggleState(page, "Made later"), stored: await page.evaluate((room) => localStorage.getItem(`x-editor.folds.${room}`), emptyRoom) }
    add(
      "A fold store of Unit 28C for a document that is empty at the load moves to the new format at the load, and a toggle that the user makes later starts closed",
      storedAtLoad === '{"v":2,"keys":["h:Old#0"]}' && madeLater.state === "closed" && madeLater.stored === '{"v":2,"keys":["h:Old#0"]}',
      `stored after the load ${storedAtLoad}, the new toggle ${JSON.stringify(madeLater)}`,
    )

    // 10. The indent guides and their options.
    await importDocument(page, "Guides.md", "- level one\n    - level two\n        - level three\n    - level two b\n- level one b\n\n```js\nif (x) {\n    run()\n}\n```\n")
    const guidesOn = await guideFacts(page)
    const aligned = guidesOn.guides.every((guide, index) => guide.shown && guidesOn.parents[index] !== null && Math.abs(guide.x - guidesOn.parents[index]) <= 1)
    await page.screenshot({ path: path.join(outDir, "blocks-guides-chromium.png") })
    await openPageSetup(page)
    await page.locator(".x-guides-lists-row input").uncheck()
    const listsOff = await guideFacts(page)
    await page.locator(".x-guides-lists-row input").check()
    await page.locator(".x-guides-on-row input").uncheck()
    const allOff = await guideFacts(page)
    const storedGuides = await page.evaluate(() => localStorage.getItem("x-editor.indent-guides"))
    await page.locator(".x-guides-on-row input").check()
    await page.locator("#x-indent-guide-step").selectOption("2")
    await closeSettings(page)
    await page.getByRole("radio", { name: "Source" }).click()
    await sleep(800)
    const sourceGuides = await guideFacts(page)
    await page.getByRole("radio", { name: "Editor" }).click()
    await openPageSetup(page)
    await page.locator("#x-indent-guide-step").selectOption("4")
    await closeSettings(page)
    const textWithGuides = await editor(page).textContent()
    add(
      "The indent guides show in a nested list, each one within 1 px of the centre of the marker of its parent item, and in a code block. They take no pointer and add no text. Guides in nested lists Off removes the list guides only. Show indent guides Off removes all. A step of 2 spaces draws the guides of the source",
      guidesOn.guides.length === 2 &&
        aligned &&
        guidesOn.guides.every((guide) => guide.pointer === "none") &&
        guidesOn.code >= 1 &&
        listsOff.guides.every((guide) => !guide.shown) &&
        listsOff.code === guidesOn.code &&
        allOff.guides.every((guide) => !guide.shown) &&
        allOff.code === 0 &&
        storedGuides === '{"on":false,"step":4,"lists":true}' &&
        sourceGuides.source > guidesOn.code &&
        !textWithGuides?.includes("│"),
      `on ${JSON.stringify(guidesOn)}, lists off ${JSON.stringify(listsOff.guides)} code ${listsOff.code}, all off ${JSON.stringify(allOff.guides)} code ${allOff.code}, stored ${storedGuides}, source guides at a step of 2 ${sourceGuides.source}`,
    )

    // 11. The colours of the guides and of the fold arrows in all 15 themes.
    await importDocument(page, "Colours.md", "# Colour heading\n\ntext\n\n- one\n    - two\n")
    const themes = await listDocumentThemes(page)
    const colourRows = []
    for (const theme of themes) {
      await setDocumentTheme(page, theme)
      await sleep(250)
      const colours = await page.evaluate(() => {
        const list = document.querySelector("#editor-root .ProseMirror .content-dom > ul")
        const heading = document.querySelector("#editor-root .ProseMirror h1")
        return {
          guide: list ? getComputedStyle(list, "::before").borderLeftColor : null,
          arrow: heading ? getComputedStyle(heading, "::before").backgroundColor : null,
          background: getComputedStyle(document.querySelector("#editor-root .milkdown")).backgroundColor,
        }
      })
      colourRows.push({ theme, guide: Number(contrast(colours.guide, colours.background).toFixed(2)), arrow: Number(contrast(colours.arrow, colours.background).toFixed(2)) })
    }
    await setDocumentTheme(page, "default")
    const guideValues = colourRows.map((row) => row.guide)
    const arrowValues = colourRows.map((row) => row.arrow)
    console.log(`MEASURE contrast of the guides ${Math.min(...guideValues)} to ${Math.max(...guideValues)}, of the fold arrows ${Math.min(...arrowValues)} to ${Math.max(...arrowValues)}`)
    add(
      "In each of the 15 themes, the guides show at a soft contrast (1.2:1 to 2.5:1 on the page) and the fold arrows at least at 3:1, the WCAG rule for the parts of a control",
      themes.length === 15 && colourRows.every((row) => row.guide >= 1.2 && row.guide <= 2.5 && row.arrow >= 3),
      JSON.stringify(colourRows),
    )

    // 12. Page setup: the values change the page, a reload keeps them, Reset
    // all gives the start look back, and the toolbar keeps one row.
    const lookStart = await pageLook(page)
    await openPageSetup(page)
    await nudge(page, "fontSize", "ArrowRight", 4)
    await nudge(page, "lineSpacing", "ArrowRight", 10)
    await nudge(page, "paragraphSpacing", "ArrowRight", 6)
    await nudge(page, "letterSpacing", "ArrowRight", 2)
    await nudge(page, "pageWidth", "ArrowLeft", 5)
    await nudge(page, "sideMargin", "ArrowRight", 4)
    const values = await page.evaluate(() => [...document.querySelectorAll(".x-page-setup-row")].map((row) => `${row.querySelector("label")?.textContent}=${row.querySelector("output")?.textContent ?? row.querySelector("select")?.value}`))
    await page.screenshot({ path: path.join(outDir, "blocks-page-setup-chromium.png") })
    await closeSettings(page)
    const lookChanged = await pageLook(page)
    await page.reload()
    await editor(page).waitFor({ timeout: TIMEOUT_MS })
    await sleep(500)
    const lookReloaded = await pageLook(page)
    await page.setViewportSize({ width: 1200, height: 900 })
    await sleep(300)
    const toolbarTops = await page.evaluate(() => new Set([...document.querySelectorAll(".x-toolbar button")].filter((control) => control.getBoundingClientRect().width > 0).map((control) => Math.round(control.getBoundingClientRect().top))).size)
    await page.setViewportSize({ width: 1280, height: 900 })
    await openPageSetup(page)
    await page.locator(".x-page-setup-reset-all").click()
    await closeSettings(page)
    await sleep(300)
    const lookReset = await pageLook(page)
    const sameAsStart = ["fontSize", "lineHeight", "paddingTop", "letterSpacing", "maxWidth", "paddingLeft", "titleMaxWidth"].every((key) => lookReset[key] === lookStart[key])
    add(
      "Page setup changes the font size, the line spacing, the paragraph spacing, the letter spacing, the page width, and the side margins. A reload keeps them. The toolbar keeps one row at 1200 px. Reset all gives back the computed look of the start",
      lookChanged.fontSize !== lookStart.fontSize &&
        lookChanged.lineHeight !== lookStart.lineHeight &&
        lookChanged.paddingTop !== lookStart.paddingTop &&
        lookChanged.letterSpacing !== lookStart.letterSpacing &&
        lookChanged.maxWidth === "740px" &&
        lookChanged.paddingLeft === "32px" &&
        JSON.stringify({ ...lookReloaded, htmlStyle: "" }) === JSON.stringify({ ...lookChanged, htmlStyle: "" }) &&
        toolbarTops === 1 &&
        sameAsStart &&
        !lookReset.htmlStyle.includes("--x-font-size"),
      `values ${JSON.stringify(values)}, start ${JSON.stringify(lookStart)}, changed ${JSON.stringify(lookChanged)}, after the reload ${JSON.stringify(lookReloaded)}, toolbar rows at 1200 px ${toolbarTops}, after Reset all ${JSON.stringify(lookReset)}`,
    )

    // 13. The widest values in a narrow window: no sideways scroll.
    await page.evaluate(() => localStorage.setItem("x-editor.page-setup", JSON.stringify({ fullWidth: true, sideMargin: 96, fontSize: 24, lineSpacing: 2.4, paragraphSpacing: 24, letterSpacing: 0.2 })))
    await page.setViewportSize({ width: 700, height: 900 })
    await page.reload()
    await editor(page).waitFor({ timeout: TIMEOUT_MS })
    await sleep(500)
    const narrow = await pageLook(page)
    await page.evaluate(() => localStorage.removeItem("x-editor.page-setup"))
    await page.setViewportSize({ width: 1280, height: 900 })
    await page.reload()
    await editor(page).waitFor({ timeout: TIMEOUT_MS })
    add(
      "The widest Page setup in a window 700 px wide makes no sideways scroll",
      narrow.scrollWidth <= narrow.clientWidth && narrow.mainScrollWidth <= narrow.mainClientWidth,
      JSON.stringify(narrow),
    )

    // 14. Print shows every block and no arrow or guide.
    await openRoom(page, foldRoom)
    await runPalette(page, "Fold all headings")
    await page.emulateMedia({ media: "print" })
    const printBlocks = await visibleBlocks(page)
    const printArrow = await page.evaluate(() => getComputedStyle(document.querySelector("#editor-root .ProseMirror h1"), "::before").display)
    await page.emulateMedia({ media: "screen" })
    await runPalette(page, "Unfold all")
    add(
      "A print shows the folded blocks, and no fold arrow",
      printBlocks.length === startBlocks.length && printArrow === "none",
      `blocks in print ${printBlocks.length}/${startBlocks.length}, arrow display ${printArrow}`,
    )

    // Unit 30B: a document for the keys on the iPad, made here so the hub
    // holds it.
    const ipadNestRoom = await importDocument(page, "iPad nest.md", "<details>\n<summary>Pad box</summary>\n\npad inside\n\n</details>\n\npad below\n\n- pad a\n- pad b\n")

    add("No console error in the two Chromium pages", consoleErrors.length === 0, JSON.stringify(consoleErrors))
    await contextA.close()
    await contextB.close()

    // 15. The iPad web app over https in WebKit.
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
    await ipadPage.goto(`${webOrigin}/?room=${foldRoom}`, { timeout: TIMEOUT_MS })
    await ipadPage.waitForSelector(".milkdown .ProseMirror h1", { timeout: TIMEOUT_MS })
    await ipadPage.waitForFunction(() => document.querySelector(".x-connection-label")?.textContent === "Synced", undefined, { timeout: TIMEOUT_MS })
    await sleep(500)
    const touchArrow = await ipadPage.evaluate(() => getComputedStyle(document.querySelector("#editor-root .ProseMirror h1.x-foldable"), "::before").opacity)
    const ipadStart = await visibleBlocks(ipadPage)
    await pressArrow(ipadPage, ipadPage.locator("#editor-root .ProseMirror > h1", { hasText: "Gamma" }), { tap: true })
    const ipadFolded = await visibleBlocks(ipadPage)
    await ipadPage.screenshot({ path: path.join(outDir, "blocks-fold-ipad.png") })
    add(
      `WebKit, "${DEVICE}" over https: the fold arrows show with no pointer on a touch screen, and a tap on the arrow of a heading folds it`,
      touchArrow === "1" && JSON.stringify(ipadFolded) === JSON.stringify(ipadStart.slice(0, ipadStart.indexOf("Gamma") + 1)),
      `arrow opacity ${touchArrow}, before ${JSON.stringify(ipadStart)}, after the tap ${JSON.stringify(ipadFolded)}`,
    )

    await ipadPage.goto(`${webOrigin}/?room=${toggleRoom}`, { timeout: TIMEOUT_MS })
    await ipadPage.waitForSelector("#editor-root .x-toggle", { timeout: TIMEOUT_MS })
    await sleep(500)
    const ipadClosedFirst = await ipadPage.evaluate(() => document.querySelector("#editor-root .x-toggle")?.classList.contains("x-folded") ?? null)
    await pressArrow(ipadPage, ipadPage.locator("#editor-root .x-toggle").first(), { tap: true })
    const ipadOpen = await ipadPage.evaluate(() => document.querySelector("#editor-root .x-toggle")?.classList.contains("x-folded") === false)
    await ipadPage.getByRole("radio", { name: "Source" }).tap()
    const ipadSource = await waitUntil(async () => {
      const text = await sourceText(ipadPage)
      return text?.includes("<summary>Toggle title</summary>") ? text : null
    }, 8000)
    await ipadPage.getByRole("radio", { name: "Editor" }).tap()
    add(
      "WebKit iPad: a toggle from another client starts closed, a tap on its arrow opens it, and the Source view shows the toggle as <details> with its <summary>",
      ipadClosedFirst === true && ipadOpen && ipadSource !== null,
      `closed at the start ${ipadClosedFirst}, open after the tap ${ipadOpen}, source ${JSON.stringify(ipadSource)}`,
    )

    // Unit 30B: Tab, Shift+Tab, and Cmd+Enter with a hardware keyboard on
    // the iPad web app. A tap puts the caret in a block.
    await ipadPage.goto(`${webOrigin}/?room=${ipadNestRoom}`, { timeout: TIMEOUT_MS })
    await ipadPage.waitForSelector("#editor-root .x-toggle", { timeout: TIMEOUT_MS })
    await sleep(600)
    const tapCaret = async (text) => {
      await editor(ipadPage).locator("p, .x-toggle-title").filter({ hasText: new RegExp(`^${text}$`) }).first().tap()
      await ipadPage.keyboard.press("End")
      await sleep(300)
    }
    await tapCaret("pad below")
    await press(ipadPage, "Tab")
    const ipadIn = { shape: await docShape(ipadPage), state: await toggleState(ipadPage, "Pad box"), caret: await caretFacts(ipadPage) }
    await press(ipadPage, "Shift+Tab")
    const ipadOut = await docShape(ipadPage)
    await tapCaret("pad b")
    await press(ipadPage, "Tab")
    const ipadSunk = await docShape(ipadPage)
    await tapCaret("Pad box")
    await press(ipadPage, "Meta+Enter")
    const ipadClosed = { state: await toggleState(ipadPage, "Pad box"), caret: await caretFacts(ipadPage) }
    await ipadPage.screenshot({ path: path.join(outDir, "blocks-nest-ipad.png") })
    add(
      "WebKit iPad with a hardware keyboard: Tab moves a paragraph into the closed toggle above it and opens it, Shift+Tab moves it out, Tab sinks a list item, and Cmd+Enter closes the toggle. The focus stays in the editor",
      ipadIn.shape === "toggle[title:Pad box p:pad inside p:pad below] bullet_list[li[p:pad a] li[p:pad b]]" &&
        ipadIn.state === "open" &&
        ipadIn.caret.focus &&
        ipadOut === "toggle[title:Pad box p:pad inside] p:pad below bullet_list[li[p:pad a] li[p:pad b]]" &&
        ipadSunk === "toggle[title:Pad box p:pad inside] p:pad below bullet_list[li[p:pad a bullet_list[li[p:pad b]]]]" &&
        ipadClosed.state === "closed" &&
        ipadClosed.caret.focus,
      `Tab ${JSON.stringify(ipadIn)}, Shift+Tab ${JSON.stringify(ipadOut)}, Tab on an item ${JSON.stringify(ipadSunk)}, Cmd+Enter ${JSON.stringify(ipadClosed)}`,
    )

    await ipadPage.evaluate(() => localStorage.setItem("x-editor.page-setup", JSON.stringify({ fullWidth: true, sideMargin: 96, fontSize: 24, lineSpacing: 2.4, paragraphSpacing: 24, letterSpacing: 0.2 })))
    await ipadPage.reload()
    await ipadPage.waitForSelector(".milkdown .ProseMirror", { timeout: TIMEOUT_MS })
    await sleep(600)
    const ipadLook = await pageLook(ipadPage)
    await ipadPage.screenshot({ path: path.join(outDir, "blocks-page-setup-ipad.png") })
    await ipadPage.evaluate(() => localStorage.removeItem("x-editor.page-setup"))
    add(
      "WebKit iPad in portrait: the widest Page setup applies (24 px text) and makes no sideways scroll",
      ipadLook.fontSize === "24px" && ipadLook.scrollWidth <= ipadLook.clientWidth && ipadLook.mainScrollWidth <= ipadLook.mainClientWidth,
      JSON.stringify(ipadLook),
    )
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
