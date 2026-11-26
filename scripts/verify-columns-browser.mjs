#!/usr/bin/env node
// Unit 36A: a real browser check of the column layout, in the plain web build
// and in the iPad web app, with no Electron. It builds the hub and the editor,
// and starts in this process, on free ports, never 17017 or 17018:
// - a test hub (`packages/hub/dist`) with Drive off, and its TLS listener
//   with a test certificate from openssl (`lib/test-tls.mjs`) for the iPad
//   web app,
// - `vite preview` of the editor on a loopback origin for Chromium.
// Chromium rows (headless): a file in the canonical form shows two columns
// with the width of the marker, and Export writes the same bytes. The slash
// menu makes 2, 3, and 4 columns, and the palette makes one more. A drag of
// the gap writes the width in the marker, and a drag back to the middle writes
// no number. A drag of a block by its handle to the left or the right strip of
// another block shows a vertical line, and makes a layout, a column in a
// layout, and no fifth column. A drag out of a column is a normal move, and
// the last column turns back into plain blocks. Below 600 px the columns
// stack, and the print media keeps them side by side. The Markdown source
// shows the markers and takes an edit in both ways. A second client sees the
// layout and the width. A column with no block goes away on Backspace. A
// marker with no layout stays HTML. Screenshots in a light and a dark theme.
// WebKit rows, iPad Pro 11 profile over https with touch: the layout of the
// first client shows side by side with the width, and no console error.
//
// WHY `ignoreHTTPSErrors` in WebKit: the same reason as
// `verify-ipad-browser.mjs`. Playwright WebKit on macOS trusts the system
// trust store only, and the test CA stays out of it.
//
// Usage: node scripts/verify-columns-browser.mjs [--skip-build] [--out <dir>]
// Prints one line per check and a RESULT line. Exit code 1 on a failure.
import { spawn, spawnSync } from "node:child_process"
import { mkdir, mkdtemp, readFile, rm } from "node:fs/promises"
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
// Unit 37C: the 14 document themes, for the row of the separation line.
const THEME_NAMES = ["default", "serif-large", "mono-compact", "high-contrast-dark", "warm-reading", "technical-wide", "compact-dense", "generous-legible", "solarized-light", "solarized-dark", "nord", "gruvbox-dark", "high-contrast", "sepia-paper"]
// The key that moves the caret to the end of the document.
const END_OF_DOC = process.platform === "darwin" ? "Meta+ArrowDown" : "Control+End"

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

async function newDocument(page, title) {
  const before = await roomOf(page)
  await page.getByRole("button", { name: "New document", exact: true }).click()
  await page.waitForFunction((previous) => new URL(location.href).searchParams.get("room") !== previous, before, { timeout: TIMEOUT_MS })
  await page.locator("#editor-root .milkdown").first().waitFor({ state: "attached", timeout: TIMEOUT_MS })
  await page.locator(".x-title-input").fill(title)
  await page.locator(".x-title-input").press("Enter")
  return roomOf(page)
}

async function openRoom(page, room) {
  await page.locator(`.x-sidebar-item[data-document-id="${room}"] .x-sidebar-item-title`).first().click()
  await page.waitForFunction((want) => new URL(location.href).searchParams.get("room") === want, room, { timeout: TIMEOUT_MS })
  await editor(page).waitFor({ timeout: TIMEOUT_MS })
  await sleep(500)
}

async function exportMarkdown(page) {
  const download = page.waitForEvent("download", { timeout: TIMEOUT_MS })
  await page.locator('.x-file-transfer-controls button[aria-label^="Export Markdown"]').click()
  const file = await download
  return readFile(await file.path(), "utf-8")
}

function paletteRows(page) {
  return page.evaluate(() => [...document.querySelectorAll(".x-palette-option")].map((row) => row.querySelector(".x-palette-option-label")?.textContent ?? ""))
}

async function runPalette(page, text) {
  await page.keyboard.press(`${MOD}+Shift+p`)
  await page.locator(".x-palette-backdrop:not([hidden])").waitFor({ timeout: 5000 })
  await page.locator(".x-palette-input").fill(`>${text}`)
  await sleep(250)
  const rows = await paletteRows(page)
  const index = rows.indexOf(text)
  if (index < 0) {
    await page.keyboard.press("Escape")
    return { ran: false, rows }
  }
  await page.locator(".x-palette-option").nth(index).click()
  await sleep(300)
  return { ran: true, rows }
}

// The text of the CodeMirror source (the same internal link as the other
// check scripts, CodeMirror 6.43, pinned by the lockfile).
function sourceText(page) {
  return page.evaluate(() => {
    const content = document.querySelector(".x-source .cm-content")
    const view = content?.cmTile?.root?.view ?? content?.cmView?.rootView?.view ?? null
    return view ? view.state.doc.toString() : null
  })
}

const MODE_LABEL = { editor: "Editor", source: "Source" }

function viewMode(page) {
  return page.evaluate(() => document.querySelector("#document-row")?.getAttribute("data-view-mode") ?? null)
}

async function setMode(page, mode) {
  const box = await page.getByRole("radio", { name: MODE_LABEL[mode] }).boundingBox()
  if (!box) throw new Error(`no switch part for ${mode}`)
  for (let attempt = 0; attempt < 3; attempt += 1) {
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2)
    if (await waitUntil(async () => ((await viewMode(page)) === mode ? true : null), 1500)) break
  }
  await sleep(300)
  return viewMode(page)
}

// Sets the text of the source in one step, as a paste does.
async function pasteIntoSource(page, text, expectInEditor) {
  await page.locator(".x-source .cm-content").click()
  await page.keyboard.press(`${MOD}+a`)
  await page.keyboard.insertText(text)
  await waitUntil(async () => (((await editor(page).textContent().catch(() => "")) ?? "").includes(expectInEditor) ? true : null), 10000)
  await sleep(300)
}

// The facts of every layout: the box of each column, the computed display,
// the inline grid template, and the number of gap handles.
function layoutsOf(page) {
  return page.evaluate(() => {
    const root = document.querySelector("#editor-root .ProseMirror")
    return {
      narrow: root.classList.contains("x-columns-narrow"),
      editorWidth: Math.round(root.getBoundingClientRect().width),
      layouts: [...root.querySelectorAll(".x-columns")].map((row) => {
        const box = row.getBoundingClientRect()
        return {
          display: getComputedStyle(row).display,
          template: row.style.gridTemplateColumns,
          left: Math.round(box.left),
          top: Math.round(box.top),
          width: Math.round(box.width),
          gaps: row.querySelectorAll(":scope > .x-column-gap").length,
          columns: [...row.querySelectorAll(":scope > .x-column")].map((column) => {
            const rect = column.getBoundingClientRect()
            return { left: Math.round(rect.left), top: Math.round(rect.top), bottom: Math.round(rect.bottom), width: Math.round(rect.width), text: column.textContent.trim().replace(/\s+/g, " ") }
          }),
        }
      }),
    }
  })
}

// The top level blocks in order. A layout reads `cols[col(a,b)|col(c)]`.
function structureOf(page) {
  return page.evaluate(() => {
    const describe = (element) => {
      if (element.matches(".x-columns")) return `cols[${[...element.querySelectorAll(":scope > .x-column")].map((column) => `col(${[...column.children].map(describe).join(",")})`).join("|")}]`
      return element.textContent.trim().replace(/\s+/g, " ").slice(0, 20)
    }
    return [...document.querySelector("#editor-root .ProseMirror").children].filter((element) => element.getBoundingClientRect().height > 0 && !element.matches(".prosemirror-virtual-cursor, .x-column-gap")).map(describe)
  })
}

// Unit 37C: the facts of the separation line of the first gap. The line is
// the ::before of the gap. Unit 37D (Q-A 26.4): `themeMuted` is the colour of
// --x-chrome-muted-color (the muted text colour) as the page resolves it now,
// and `themeBorder` is --x-border-color, the colour of unit 37C. The line must
// equal the first and differ from the second.
function separatorLine(page) {
  return page.evaluate(() => {
    const gap = document.querySelector("#editor-root .ProseMirror .x-column-gap")
    if (!gap) return null
    const line = getComputedStyle(gap, "::before")
    const grip = gap.querySelector(".x-column-gap-grip")
    const box = gap.getBoundingClientRect()
    const colourOf = (property) => {
      const reference = document.createElement("div")
      reference.style.cssText = `border-left: 1px solid var(${property}); position: absolute; visibility: hidden`
      document.querySelector("#editor-root").append(reference)
      const colour = getComputedStyle(reference).borderLeftColor
      reference.remove()
      return colour
    }
    const themeBorder = colourOf("--x-border-color")
    const themeMuted = colourOf("--x-chrome-muted-color")
    return {
      gapDisplay: getComputedStyle(gap).display,
      content: line.content,
      width: line.borderLeftWidth,
      style: line.borderLeftStyle,
      color: line.borderLeftColor,
      themeBorder,
      themeMuted,
      gapWidth: Math.round(box.width),
      gapHeight: Math.round(box.height),
      lineHeight: Math.round(Number.parseFloat(line.height) || 0),
      pointerEvents: line.pointerEvents,
      cursor: getComputedStyle(gap).cursor,
      grip: grip ? { position: getComputedStyle(grip).position, width: Math.round(grip.getBoundingClientRect().width) } : null,
    }
  })
}

// The facts of the vertical drop line: shown or not, and its box.
function dropLine(page) {
  return page.evaluate(() => {
    const line = document.querySelector(".x-columns-drop-line")
    if (!line) return null
    const box = line.getBoundingClientRect()
    return { left: Math.round(box.left), top: Math.round(box.top), width: Math.round(box.width), height: Math.round(box.height), visible: getComputedStyle(line).display !== "none" }
  })
}

// Drags a block by the block handle of Crepe to a point, the way a user does
// with the mouse. `during` runs while the pointer is over the point, before
// the drop. `from` is the box of the block to grab.
async function dragBlock(page, text, point, during) {
  const block = editor(page).locator("p").filter({ hasText: new RegExp(`^${text}$`) }).first()
  const box = await block.boundingBox()
  // WHY the point is a third of the way into the block: the handle of the next
  // column floats 16 px left of that column, over the last 50 px of this one.
  await page.mouse.move(box.x + Math.max(30, box.width * 0.35), box.y + box.height / 2)
  await sleep(450)
  const handle = await page.locator(".milkdown-block-handle .operation-item").last().boundingBox()
  await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2)
  await page.mouse.down()
  await page.mouse.move(handle.x + 6, handle.y + 6, { steps: 3 })
  await page.mouse.move(point.x, point.y, { steps: 12 })
  await sleep(250)
  const seen = during ? await during() : null
  await page.mouse.up()
  await sleep(500)
  return seen
}

async function boxOf(page, text) {
  return editor(page).locator("p").filter({ hasText: new RegExp(`^${text}$`) }).first().boundingBox()
}

// The point on the left or the right strip of the block with `text`.
async function stripPoint(page, text, side) {
  const box = await boxOf(page, text)
  return { x: side === "left" ? box.x + 8 : box.x + box.width - 8, y: box.y + box.height / 2 }
}

const percentsOf = (markdown) => [...markdown.matchAll(/<!-- column(?:s)?(?: (\d+)%)? -->/g)].map((match) => (match[1] ? Number(match[1]) : null))
const count = (text, needle) => text.split(needle).length - 1

const rows = []

// The canonical file form (Q-A 24.2): a blank line around every marker.
const CANONICAL = ["<!-- columns -->", "", "## Left", "", "Text A", "", "<!-- column 40% -->", "", "## Right", "", "Text B", "", "<!-- /columns -->", ""].join("\n")
const CANON_DOC = ["# Columns canon", "", "Before the columns.", "", CANONICAL, "After the columns.", ""].join("\n")
const SIDE_DOC = ["# Side drag", "", "Alpha", "", "Bravo", "", "Charlie", "", "Delta", "", "Echo", "", "Last line", ""].join("\n")
const STRAY_DOC = ["# Stray", "", "<!-- column -->", "", "Only text", "", "<!-- /columns -->", "", "<!-- columns 5% -->", ""].join("\n")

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
  const outDir = outIndex >= 0 && process.argv[outIndex + 1] ? path.resolve(process.argv[outIndex + 1]) : await mkdtemp(path.join(os.tmpdir(), "x-editor-columns-shots-"))
  await mkdir(outDir, { recursive: true })
  const shot = (page, name) => page.screenshot({ path: path.join(outDir, `${name}.png`) })

  const { startHub } = hubRequire("./dist/lib.js")
  const work = await mkdtemp(path.join(os.tmpdir(), "x-editor-verify-columns-"))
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
    // The count of the rows so far names the step where the error came.
    page.on("pageerror", (error) => consoleErrors.push(`${String(error)} (after row ${rows.length}) ${(error.stack ?? "").split("\n").slice(1, 4).join(" | ")}`))
    await page.goto(`${appOrigin}/`)
    await editor(page).waitFor({ timeout: TIMEOUT_MS })
    const synced = await connectPage(page, hubUrl)

    // A. The canonical file.
    const canonRoom = await importDocument(page, "Columns canon.md", CANON_DOC)
    const canon = await layoutsOf(page)
    const canonLayout = canon.layouts[0]
    const ratio = canonLayout ? canonLayout.columns[1].width / (canonLayout.columns[0].width + canonLayout.columns[1].width) : 0
    await shot(page, "columns-two-light")
    add(
      "A file in the canonical form shows one layout with two columns side by side, the second column 40 percent wide (the width in its marker), one gap handle, and the heading of each column inside it",
      synced && canon.layouts.length === 1 && canonLayout.columns.length === 2 && canonLayout.display === "grid" && canonLayout.columns[0].top === canonLayout.columns[1].top && Math.abs(ratio - 0.4) < 0.03 && canonLayout.gaps === 1 && canonLayout.columns[0].text.startsWith("Left") && canonLayout.columns[1].text.startsWith("Right"),
      JSON.stringify({ synced, canon }),
    )
    const canonExport = await exportMarkdown(page)
    add("Export writes the canonical form again, byte for byte, with the marker lines and a blank line around each", canonExport.includes(CANONICAL), JSON.stringify(canonExport))

    // A2. Unit 37C (Q-A 25.2 note): a thin line between the columns.
    const lineRest = await separatorLine(page)
    await shot(page, "columns-line-light")
    add(
      "A thin line shows in the middle of the gap between two columns: 1 px, solid, in the muted text colour of the theme (rgb 102, 102, 102 in the default theme, darker than the border colour of unit 37C), over the whole height of the row, with no pointer event, and the gap handle (the grip and the resize cursor) stays",
      lineRest !== null && lineRest.content !== "none" && lineRest.width === "1px" && lineRest.style === "solid" && lineRest.color === lineRest.themeMuted && lineRest.color === "rgb(102, 102, 102)" && lineRest.color !== lineRest.themeBorder && lineRest.color !== "rgba(0, 0, 0, 0)" && lineRest.gapWidth === 16 && lineRest.gapHeight > 20 && lineRest.pointerEvents === "none" && lineRest.cursor === "col-resize" && lineRest.grip !== null && lineRest.grip.position === "absolute" && lineRest.grip.width === 2,
      JSON.stringify(lineRest),
    )
    const lineGapBox = await page.locator(".x-columns .x-column-gap").first().boundingBox()
    await page.mouse.move(lineGapBox.x + lineGapBox.width / 2, lineGapBox.y + 20)
    await sleep(350)
    const lineHover = await separatorLine(page)
    await page.mouse.move(5, 5)
    await sleep(350)
    add(
      "The line gets stronger when the pointer is on the gap (its colour moves toward the text colour), and goes back to the muted text colour when the pointer leaves",
      lineHover !== null && lineHover.color !== lineRest?.color && lineHover.themeMuted === lineRest?.themeMuted && (await separatorLine(page))?.color === lineRest?.color,
      JSON.stringify({ rest: lineRest?.color, hover: lineHover?.color }),
    )
    const lineThemes = []
    for (const theme of THEME_NAMES) {
      await page.locator('.x-toolbar-select[aria-label="Document theme"]').selectOption(theme)
      await sleep(150)
      const facts = await separatorLine(page)
      lineThemes.push({ theme, width: facts?.width, style: facts?.style, color: facts?.color, themeMuted: facts?.themeMuted })
      // Unit 37D: the screenshot of the line in a dark theme (the light one is `columns-line-light`).
      if (theme === "high-contrast-dark") await shot(page, "columns-line-dark")
    }
    await page.locator('.x-toolbar-select[aria-label="Document theme"]').selectOption("default")
    add(
      "In all 14 themes the line is 1 px, solid, in the muted text colour of the theme, and not transparent",
      lineThemes.length === 14 && lineThemes.every((entry) => entry.width === "1px" && entry.style === "solid" && entry.color === entry.themeMuted && entry.color !== "rgba(0, 0, 0, 0)"),
      JSON.stringify(lineThemes.map((entry) => `${entry.theme} ${entry.color}`)),
    )

    // B. A second client opens the same room.
    const second = await chromiumBrowser.newContext({ viewport: { width: 1280, height: 900 } })
    const pageB = await second.newPage()
    const errorsB = []
    pageB.on("console", (message) => {
      if (message.type() === "error") errorsB.push(message.text())
    })
    pageB.on("pageerror", (error) => errorsB.push(String(error)))
    await pageB.goto(`${appOrigin}/`)
    await editor(pageB).waitFor({ timeout: TIMEOUT_MS })
    await connectPage(pageB, hubUrl)
    await openRoom(pageB, canonRoom)
    const seenB = await waitUntil(async () => {
      const facts = await layoutsOf(pageB)
      return facts.layouts.length === 1 ? facts : null
    })
    const ratioB = seenB ? seenB.layouts[0].columns[1].width / (seenB.layouts[0].columns[0].width + seenB.layouts[0].columns[1].width) : 0
    add("A second client sees the same layout with the same width (second column 40 percent)", seenB !== null && seenB.layouts[0].columns.length === 2 && Math.abs(ratioB - 0.4) < 0.03, JSON.stringify(seenB))

    // C. The gap handle: a drag writes the width, a drag to the middle
    // writes no number.
    const gap = await page.locator(".x-columns .x-column-gap").first().boundingBox()
    await page.mouse.move(gap.x + gap.width / 2, gap.y + 20)
    await page.mouse.down()
    await page.mouse.move(gap.x + gap.width / 2 + 40, gap.y + 20, { steps: 6 })
    await page.mouse.move(gap.x + gap.width / 2 + 90, gap.y + 20, { steps: 6 })
    await sleep(200)
    const duringResize = await layoutsOf(page)
    await shot(page, "columns-gap-resize")
    await page.mouse.up()
    await sleep(600)
    const resized = await layoutsOf(page)
    const resizedExport = await exportMarkdown(page)
    const resizedPercents = percentsOf(resizedExport)
    add(
      "A drag of the gap handle moves the width while the mouse is down, and on release Export writes both widths in the markers (they add up to 100 and the first is wider than 60)",
      duringResize.layouts[0].columns[0].width > canonLayout.columns[0].width + 40 &&
        resizedPercents.length === 2 &&
        resizedPercents[0] !== null &&
        resizedPercents[1] !== null &&
        resizedPercents[0] + resizedPercents[1] === 100 &&
        resizedPercents[0] > 60 &&
        Math.abs(resized.layouts[0].columns[0].width / resized.layouts[0].width - resizedPercents[0] / 100) < 0.04,
      JSON.stringify({ duringWidth: duringResize.layouts[0].columns[0].width, before: canonLayout.columns[0].width, resizedPercents }),
    )
    const seenResizeB = await waitUntil(async () => {
      const facts = await layoutsOf(pageB)
      const first = facts.layouts[0]?.columns[0]
      return first && first.width > canonLayout.columns[0].width + 40 ? facts : null
    })
    add("The second client shows the new width after the drag", seenResizeB !== null, JSON.stringify(seenResizeB?.layouts[0]?.columns ?? null))
    const gapNow = await page.locator(".x-columns .x-column-gap").first().boundingBox()
    const rowNow = (await layoutsOf(page)).layouts[0]
    await page.mouse.move(gapNow.x + gapNow.width / 2, gapNow.y + 20)
    await page.mouse.down()
    await page.mouse.move(rowNow.left + rowNow.width / 2, gapNow.y + 20, { steps: 10 })
    await page.mouse.up()
    await sleep(600)
    const equalExport = await exportMarkdown(page)
    add("A drag of the gap to the middle gives equal columns, and Export writes the markers with no number", equalExport.includes("<!-- columns -->") && equalExport.includes("<!-- column -->") && !equalExport.includes("%"), JSON.stringify(percentsOf(equalExport)))

    // D. The slash menu and the palette.
    const slashRoom = await newDocument(page, "Columns slash")
    await page.keyboard.type("First line")
    await page.keyboard.press("Enter")
    await page.keyboard.type("/columns")
    await sleep(500)
    const slashItems = await page.evaluate(() => [...document.querySelectorAll(".milkdown-slash-menu li")].map((item) => item.textContent?.trim()))
    await page.keyboard.press("Escape")
    await page.keyboard.press("Backspace")
    await page.keyboard.press("Backspace")
    await page.keyboard.press("Backspace")
    await page.keyboard.press("Backspace")
    await page.keyboard.press("Backspace")
    await page.keyboard.press("Backspace")
    await page.keyboard.press("Backspace")
    await page.keyboard.press("Backspace")
    await page.keyboard.type("/2 columns")
    await sleep(400)
    await page.keyboard.press("Enter")
    await sleep(400)
    await page.keyboard.type("in column one")
    await sleep(300)
    const two = await layoutsOf(page)
    await shot(page, "columns-slash-two")
    add(
      'The slash menu lists "2 columns", "3 columns", and "4 columns", and the item "2 columns" makes two empty columns with the caret in the first',
      ["2 columns", "3 columns", "4 columns"].every((label) => slashItems.some((item) => item?.includes(label))) && two.layouts.length === 1 && two.layouts[0].columns.length === 2 && two.layouts[0].columns[0].text === "in column one" && two.layouts[0].columns[1].text === "",
      JSON.stringify({ slashItems, two }),
    )
    // After the layout there is a paragraph (the trailing line of Crepe).
    await page.keyboard.press("ArrowDown")
    await page.keyboard.press("ArrowDown")
    await page.keyboard.press("ArrowDown")
    await page.keyboard.type("/3 columns")
    await sleep(400)
    await page.keyboard.press("Enter")
    await sleep(400)
    await page.keyboard.press("ArrowDown")
    await page.keyboard.press("ArrowDown")
    await page.keyboard.press("ArrowDown")
    await page.keyboard.press("ArrowDown")
    await page.keyboard.type("/4 columns")
    await sleep(400)
    await page.keyboard.press("Enter")
    await sleep(500)
    const slashStructure = await layoutsOf(page)
    await shot(page, "columns-slash-three-four")
    add(
      "The items \"3 columns\" and \"4 columns\" make layouts of three and four columns, after the two columns",
      slashStructure.layouts.map((layout) => layout.columns.length).join(",") === "2,3,4",
      JSON.stringify(slashStructure.layouts.map((layout) => layout.columns.length)),
    )
    const slashExport = await exportMarkdown(page)
    add(
      "Export of the three layouts holds 3 opening markers, 6 next markers (1 + 2 + 3), and 3 closing markers",
      count(slashExport, "<!-- columns -->") === 3 && count(slashExport, "<!-- column -->") === 6 && count(slashExport, "<!-- /columns -->") === 3,
      JSON.stringify(slashExport),
    )
    // The palette command.
    await page.locator("#editor-root .ProseMirror > p").last().click()
    await page.keyboard.press(END_OF_DOC)
    await page.keyboard.press("Enter")
    const beforePalette = await structureOf(page)
    const palette = await runPalette(page, "Insert 2 columns")
    const afterPalette = await layoutsOf(page)
    add(
      "The palette command \"Insert 2 columns\" makes a fourth layout",
      palette.ran && afterPalette.layouts.length === 4 && afterPalette.layouts[3].columns.length === 2,
      JSON.stringify({ palette: palette.ran, counts: afterPalette.layouts.map((layout) => layout.columns.length), beforePalette, afterStructure: await structureOf(page) }),
    )

    // E. Backspace in an empty column takes the column away.
    const firstEmpty = page.locator("#editor-root .ProseMirror .x-columns").first().locator(".x-column").nth(1).locator("p").first()
    await firstEmpty.click()
    // WHY a pause: ProseMirror reads the new caret from the page on the next
    // "selectionchange". A key that comes at once still sees the old caret.
    await sleep(400)
    const caretInSecond = await page.evaluate(() => {
      const anchor = getSelection()?.anchorNode
      const element = anchor instanceof Element ? anchor : anchor?.parentElement
      const columns = [...(document.querySelector("#editor-root .ProseMirror .x-columns")?.querySelectorAll(":scope > .x-column") ?? [])]
      return columns.findIndex((column) => element && column.contains(element))
    })
    await page.keyboard.press("Backspace")
    await sleep(500)
    const afterBackspace = await layoutsOf(page)
    const backspaceStructure = await structureOf(page)
    add(
      "Backspace in the only empty line of the second column takes the column away, and the layout with one column left turns back into a plain block",
      caretInSecond === 1 && afterBackspace.layouts.length === 3 && backspaceStructure.includes("in column one") && !backspaceStructure.some((block) => block === "cols[col(in column one)]"),
      JSON.stringify({ caretInSecond, backspaceStructure }),
    )

    // F. A drag of a block by its handle to the side of another block.
    const sideRoom = await importDocument(page, "Side drag.md", SIDE_DOC)
    const strip = await stripPoint(page, "Alpha", "left")
    const seenLine = await dragBlock(page, "Bravo", strip, async () => {
      const line = await dropLine(page)
      await shot(page, "columns-drop-line")
      return line
    })
    const sideOne = await layoutsOf(page)
    const sideOneBlocks = await structureOf(page)
    await shot(page, "columns-side-result-two")
    add(
      "A drag of the block \"Bravo\" by its handle to the left strip of \"Alpha\" shows a vertical blue line 3 px wide on the left edge of \"Alpha\" while the mouse is down",
      seenLine !== null && seenLine.visible && seenLine.width <= 4 && seenLine.height > 10 && Math.abs(seenLine.left - (strip.x - 8)) <= 6,
      JSON.stringify({ seenLine, strip }),
    )
    add("The drop makes a layout of two columns, with Bravo on the left and Alpha on the right, and the other blocks stay", sideOneBlocks.join("|").startsWith("Side drag|cols[col(Bravo)|col(Alpha)]|Charlie|Delta|Echo|Last line"), JSON.stringify(sideOneBlocks))
    const sideExport = await exportMarkdown(page)
    add("Export of the new layout is the canonical form", sideExport.includes("<!-- columns -->\n\nBravo\n\n<!-- column -->\n\nAlpha\n\n<!-- /columns -->\n\nCharlie"), JSON.stringify(sideExport))
    // A drop on the right strip of Alpha, in the column, adds a column.
    const rightStrip = await stripPoint(page, "Alpha", "right")
    const rightLine = await dragBlock(page, "Charlie", rightStrip, () => dropLine(page))
    const sideTwo = await structureOf(page)
    add(
      "A drag of \"Charlie\" to the right strip of \"Alpha\" inside the layout shows the line at the right edge of that column and adds a third column after it",
      rightLine !== null && rightLine.visible && sideTwo.join("|").startsWith("Side drag|cols[col(Bravo)|col(Alpha)|col(Charlie)]|Delta"),
      JSON.stringify({ rightLine, sideTwo }),
    )
    const rightStripTwo = await stripPoint(page, "Charlie", "right")
    await dragBlock(page, "Delta", rightStripTwo)
    const sideThree = await structureOf(page)
    await shot(page, "columns-side-result-four")
    add("A third drag of \"Delta\" makes the fourth column", sideThree.join("|").startsWith("Side drag|cols[col(Bravo)|col(Alpha)|col(Charlie)|col(Delta)]|Echo"), JSON.stringify(sideThree))
    const fifthStrip = await stripPoint(page, "Delta", "right")
    const fifthLine = await dragBlock(page, "Echo", fifthStrip, () => dropLine(page))
    const sideFour = await structureOf(page)
    add(
      "A layout with four columns takes no fifth column: no line shows over the right strip, the drop is a normal move, and the layout keeps four columns",
      fifthLine === null && sideFour.some((block) => block === "cols[col(Bravo)|col(Alpha)|col(Charlie)|col(Delta)]"),
      JSON.stringify({ fifthLine, sideFour }),
    )
    // The undo of the move puts "Echo" back, so the next rows start from the same order.
    await page.keyboard.press(`${MOD}+z`)
    await sleep(500)
    const afterUndo = await structureOf(page)
    add("One undo takes the normal move of \"Echo\" back", afterUndo.join("|") === sideThree.join("|"), JSON.stringify({ afterUndo, sideThree }))

    // G. A drag out of a column is a normal move.
    const belowEcho = await boxOf(page, "Last line")
    await dragBlock(page, "Delta", { x: belowEcho.x + 80, y: belowEcho.y + belowEcho.height * 0.85 })
    const outOne = await structureOf(page)
    add("A drag of \"Delta\" out of its column to below \"Last line\" is a normal move, and the layout keeps three columns", outOne.join("|").startsWith("Side drag|cols[col(Bravo)|col(Alpha)|col(Charlie)]|Echo|Last line|Delta"), JSON.stringify(outOne))
    const belowDelta = await boxOf(page, "Delta")
    await dragBlock(page, "Charlie", { x: belowDelta.x + 80, y: belowDelta.y + belowDelta.height * 0.85 })
    const outTwo = await structureOf(page)
    await dragBlock(page, "Alpha", { x: belowDelta.x + 80, y: (await boxOf(page, "Delta")).y + 30 })
    const outThree = await structureOf(page)
    add(
      "A second and a third drag out of the layout leave one column, and the layout turns back into the plain block \"Bravo\" (rule d)",
      outTwo.join("|").startsWith("Side drag|cols[col(Bravo)|col(Alpha)]") && !outThree.some((block) => block.startsWith("cols[")) && outThree.includes("Bravo"),
      JSON.stringify({ outTwo, outThree }),
    )

    // H. The narrow stack and the print media (the room of the canonical file).
    await openRoom(page, canonRoom)
    await page.setViewportSize({ width: 500, height: 900 })
    await sleep(600)
    const narrow = await layoutsOf(page)
    const narrowRow = narrow.layouts[0]
    await shot(page, "columns-narrow-stacked")
    add(
      "In a window 500 px wide the editor is under 600 px, the columns stack with the first column on top, and the gap handle is hidden",
      narrow.narrow && narrow.editorWidth < 600 && narrowRow.columns[1].top >= narrowRow.columns[0].bottom - 1 && Math.abs(narrowRow.columns[0].left - narrowRow.columns[1].left) < 2,
      JSON.stringify(narrow),
    )
    const lineNarrow = await separatorLine(page)
    add(
      "When the columns stack in a narrow window there is no line: the gap, with its line, is not drawn (display none)",
      lineNarrow !== null && lineNarrow.gapDisplay === "none" && lineNarrow.gapHeight === 0 && lineNarrow.gapWidth === 0,
      JSON.stringify(lineNarrow),
    )
    await page.emulateMedia({ media: "print" })
    await sleep(300)
    const printNarrow = await layoutsOf(page)
    const linePrint = await separatorLine(page)
    await page.emulateMedia({ media: "screen" })
    add(
      "The print media shows a mid-grey line (1 px, solid, rgb 136, 136, 136) between the columns, also when the screen is narrow, and no grip",
      linePrint !== null && linePrint.gapDisplay === "block" && linePrint.width === "1px" && linePrint.style === "solid" && linePrint.color === "rgb(136, 136, 136)" && linePrint.gapHeight > 20 && linePrint.grip?.width === 0,
      JSON.stringify(linePrint),
    )
    add(
      "The print media keeps the columns side by side, also when the screen is narrow",
      printNarrow.layouts[0].display === "grid" && printNarrow.layouts[0].columns[0].top === printNarrow.layouts[0].columns[1].top && printNarrow.layouts[0].columns[1].left > printNarrow.layouts[0].columns[0].left,
      JSON.stringify(printNarrow.layouts[0]),
    )
    await page.setViewportSize({ width: 1280, height: 900 })
    await sleep(600)
    const wide = await layoutsOf(page)
    add("Back at 1280 px the columns sit side by side again", !wide.narrow && wide.layouts[0].columns[0].top === wide.layouts[0].columns[1].top, JSON.stringify({ narrow: wide.narrow, editorWidth: wide.editorWidth }))
    await page.setViewportSize({ width: 794, height: 1123 })
    await page.emulateMedia({ media: "print" })
    await sleep(400)
    await shot(page, "columns-print-preview")
    const printPdf = await page.pdf({ format: "A4", printBackground: true })
    await page.emulateMedia({ media: "screen" })
    await page.setViewportSize({ width: 1280, height: 900 })
    await sleep(400)
    add("The print media makes a PDF of the document with the columns", printPdf.length > 2000, `PDF ${printPdf.length} bytes`)

    // I. The Markdown source shows the markers and edits both ways.
    const modeSource = await setMode(page, "source")
    const sourceShown = await waitUntil(async () => {
      const text = await sourceText(page)
      return text && text.includes("<!-- columns") ? text : null
    }, 5000)
    await shot(page, "columns-source-markers")
    // The gap drag to the middle (section C) made the widths equal, so the markers hold no number.
    add(
      "Source mode shows the markers as text, with no number after the drag of the gap to the middle",
      modeSource === "source" && sourceShown !== null && sourceShown.includes(CANONICAL.trim().replace("<!-- column 40% -->", "<!-- column -->")),
      JSON.stringify(sourceShown),
    )
    await pasteIntoSource(page, CANON_DOC.replace("<!-- column 40% -->", "<!-- column 70% -->"), "Text B")
    const modeEditor = await setMode(page, "editor")
    const edited = await layoutsOf(page)
    const editedRatio = edited.layouts[0] ? edited.layouts[0].columns[1].width / (edited.layouts[0].columns[0].width + edited.layouts[0].columns[1].width) : 0
    add("An edit of the marker in Source mode changes the width in the editor (second column 70 percent)", modeEditor === "editor" && edited.layouts.length === 1 && Math.abs(editedRatio - 0.7) < 0.04, JSON.stringify(edited.layouts[0]?.columns ?? null))

    // J. Markers that make no layout stay HTML.
    await importDocument(page, "Stray.md", STRAY_DOC)
    const stray = await layoutsOf(page)
    const strayExport = await exportMarkdown(page)
    // An editor with no columns code (an old build) shows such a marker the same
    // way, so this text tells what the user sees there.
    const strayShown = await page.locator("#editor-root .ProseMirror").innerText()
    add(
      "A closing marker with no opening marker, and a marker with a width of 5 percent, make no layout and Export keeps them",
      stray.layouts.length === 0 && strayExport.includes("<!-- column -->") && strayExport.includes("<!-- /columns -->") && strayExport.includes("<!-- columns 5% -->"),
      JSON.stringify({ strayExport, shownInEditor: strayShown }),
    )

    // K. A dark theme, and a layout with three columns for the screenshots.
    await openRoom(page, slashRoom)
    await page.locator('.x-toolbar-select[aria-label="Document theme"]').selectOption("high-contrast-dark")
    await sleep(400)
    await shot(page, "columns-dark-theme")
    await page.locator('.x-toolbar-select[aria-label="Document theme"]').selectOption("default")
    await sleep(300)
    // WHY the same document for the theme and the shot: the document theme is a
    // setting of each document, so another document would show the default one.
    await openRoom(page, canonRoom)
    await page.locator('.x-toolbar-select[aria-label="Document theme"]').selectOption("high-contrast-dark")
    await sleep(400)
    await page.locator("#editor-root .x-columns").first().hover()
    await sleep(200)
    await shot(page, "columns-two-dark")
    const darkFacts = await layoutsOf(page)
    const darkText = await page.evaluate(() => {
      const paragraph = document.querySelector("#editor-root .x-column p")
      const rgb = (paragraph ? getComputedStyle(paragraph).color : "").match(/\d+/g) ?? []
      return { color: rgb.slice(0, 3).join(","), light: rgb.length >= 3 && Number(rgb[0]) + Number(rgb[1]) + Number(rgb[2]) > 450 }
    })
    await page.locator('.x-toolbar-select[aria-label="Document theme"]').selectOption("default")
    await sleep(300)
    add(
      "The layout shows in the dark theme High contrast dark with the columns side by side and light text",
      darkFacts.layouts.length === 1 && darkFacts.layouts[0].columns.length === 2 && darkText.light,
      JSON.stringify({ columns: darkFacts.layouts[0]?.columns ?? null, darkText }),
    )
    add("No console error in the two Chromium pages", consoleErrors.length === 0 && errorsB.length === 0, JSON.stringify({ consoleErrors, errorsB }))
    await context.close()
    await second.close()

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
    await ipadPage.goto(`${webOrigin}/?room=${canonRoom}`, { timeout: TIMEOUT_MS })
    await ipadPage.waitForSelector(".milkdown .ProseMirror h1", { timeout: TIMEOUT_MS })
    await ipadPage.waitForFunction(() => document.querySelector(".x-connection-label")?.textContent === "Synced", undefined, { timeout: TIMEOUT_MS })
    const ipadLayout = await waitUntil(async () => {
      const facts = await layoutsOf(ipadPage)
      return facts.layouts.length === 1 ? facts : null
    })
    await shot(ipadPage, "columns-ipad")
    const ipadRow = ipadLayout?.layouts[0]
    add(
      `WebKit, "${DEVICE}" over https: the layout of the first client shows with two columns side by side (a window of 834 px keeps the columns, also with the sidebar open and an editor under 600 px), with the width of the marker (the second column is 70 percent after the edit in Source mode)`,
      ipadLayout !== null && !ipadLayout.narrow && ipadRow.columns.length === 2 && ipadRow.columns[0].top === ipadRow.columns[1].top && ipadRow.columns[0].width > 0 && ipadRow.columns[1].width / ipadRow.width > 0.6 && ipadRow.columns[1].width / ipadRow.width < 0.78,
      JSON.stringify(ipadLayout),
    )
    const filesStatus = ipadFailed.filter((entry) => entry === "404 /files/status").length
    const otherFailed = ipadFailed.filter((entry) => entry !== "404 /files/status")
    const otherErrors = ipadErrors.filter((text) => !text.includes("status of 404")).length + Math.max(0, ipadErrors.filter((text) => text.includes("status of 404")).length - filesStatus)
    add("No console error and no failed request in the iPad page, except the 404 of /files/status of a listener with no Files routes", otherFailed.length === 0 && otherErrors === 0, JSON.stringify({ errors: ipadErrors, failed: ipadFailed, sideRoom }))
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
