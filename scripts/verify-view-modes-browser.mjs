#!/usr/bin/env node
// Unit 28B: a real browser check of the three view modes (Editor, Source,
// Side by side) and of the editable Markdown source, in the plain web build
// and in the iPad web app, with no Electron. It builds the hub and the
// editor, and starts in this process, on free ports, never 17017 or 17018:
// - a test hub (`packages/hub/dist`) with Drive off, and its TLS listener
//   with a test certificate from openssl (`lib/test-tls.mjs`) for the iPad
//   web app,
// - `vite preview` of the editor on a loopback origin for Chromium.
// Chromium rows, two pages on the same hub: the switch, its keys, the
// palette commands, the key that cycles the modes, the mode after a reload,
// typing in the source, no rewrite while the caret is in it, an editor
// edit in the source with the scroll kept, a remote edit during source
// typing, the undo of each side, the notice for dropped Markdown, the
// toolbar in Source mode, the search and Go to heading, the line numbers,
// the Copy button, the old pane gone, the narrow window, the colours of the
// source in all 15 themes, the time of a parse and apply at 1,000 and
// 10,000 lines, and no console error.
// WebKit rows, iPad Pro 11 profile over https: the three modes with taps,
// typing in the source, the layout in portrait, the mode after a reload,
// and no console error.
//
// WHY `ignoreHTTPSErrors` in WebKit: the same reason as
// `verify-ipad-browser.mjs`. Playwright WebKit on macOS trusts the system
// trust store only, and the test CA stays out of it.
//
// Usage: node scripts/verify-view-modes-browser.mjs [--skip-build] [--out <dir>]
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
import { listDocumentThemes, paletteLabels, setDocumentTheme } from "./lib/toolbar-controls.mjs"

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const REPO_ROOT = path.resolve(__dirname, "..")
const EDITOR_DIR = path.join(REPO_ROOT, "packages/editor")
const HUB_DIR = path.join(REPO_ROOT, "packages/hub")
const TIMEOUT_MS = 20000
const REAL_PORTS = new Set([17017, 17018])
const DEVICE = "iPad Pro 11"
const MOD = process.platform === "darwin" ? "Meta" : "Control"
// The pause of `view-mode/source-sync.ts` (SOURCE_APPLY_PAUSE_MS).
const PAUSE_MS = 600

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

const median = (values) => {
  const sorted = [...values].sort((a, b) => a - b)
  return sorted.length === 0 ? null : sorted[Math.floor(sorted.length / 2)]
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

// A new document with a title and a body, typed in the editor. Returns its
// room. The mode of the page stays as it is.
async function newDocument(page, title, { tap = false } = {}) {
  const before = await roomOf(page)
  const button = page.getByRole("button", { name: "New document", exact: true })
  if (tap) await button.tap()
  else await button.click()
  await page.waitForFunction((previous) => new URL(location.href).searchParams.get("room") !== previous, before, { timeout: TIMEOUT_MS })
  await page.locator("#editor-root .milkdown").first().waitFor({ state: "attached", timeout: TIMEOUT_MS })
  await page.locator(".x-title-input").fill(title)
  await page.locator(".x-title-input").press("Enter")
  return roomOf(page)
}

async function openRoom(page, room) {
  await page.locator(`.x-sidebar-item[data-document-id="${room}"] .x-sidebar-item-title`).first().click()
  await page.waitForFunction((want) => new URL(location.href).searchParams.get("room") === want, room, { timeout: TIMEOUT_MS })
  await page.locator("#editor-root .milkdown").first().waitFor({ state: "attached", timeout: TIMEOUT_MS })
}

// The facts of the CodeMirror source. WHY the internal `cmTile` link of
// CodeMirror 6.43 (`EditorView.findFromDOM` reads the same link): the text
// of a CodeMirror editor is not the text of its DOM, which draws an empty
// line as a `<br>`. The lockfile pins the version.
function sourceFacts(page) {
  return page.evaluate(() => {
    const content = document.querySelector(".x-source .cm-content")
    const view = content?.cmTile?.root?.view ?? content?.cmView?.rootView?.view ?? null
    if (!view) return null
    const head = view.state.selection.main.head
    const scroller = view.scrollDOM
    const top = view.lineBlockAtHeight(scroller.scrollTop)
    return {
      text: view.state.doc.toString(),
      head,
      headLine: view.state.doc.lineAt(head).text,
      headColumn: head - view.state.doc.lineAt(head).from,
      focused: view.hasFocus,
      scrollTop: scroller.scrollTop,
      topLine: view.state.doc.lineAt(top.from).text,
      // The distance of the top line from the top of the visible text, in pixels.
      topLineOffset: view.lineBlockAt(top.from).top - scroller.scrollTop,
      applyMs: Number(document.querySelector(".x-source")?.getAttribute("data-apply-ms") ?? "NaN"),
      applyCount: Number(document.querySelector(".x-source")?.getAttribute("data-apply-count") ?? "0"),
    }
  })
}

function layoutFacts(page) {
  return page.evaluate(() => {
    const row = document.querySelector("#document-row")
    const source = document.querySelector("#source-root")
    const column = document.querySelector("#editor-column")
    const editorRoot = document.querySelector("#editor-root")
    const shown = (element) => element !== null && getComputedStyle(element).display !== "none" && element.getBoundingClientRect().height > 0
    const radios = [...document.querySelectorAll(".x-view-switch [role=radio]")]
    return {
      mode: row?.getAttribute("data-view-mode") ?? null,
      stacked: row?.classList.contains("is-stacked") ?? false,
      sourceShown: shown(source),
      editorShown: shown(editorRoot),
      source: source?.getBoundingClientRect().toJSON() ?? null,
      column: column?.getBoundingClientRect().toJSON() ?? null,
      checked: radios.filter((radio) => radio.getAttribute("aria-checked") === "true").map((radio) => radio.getAttribute("aria-label")),
      tabStops: radios.filter((radio) => radio.tabIndex === 0).map((radio) => radio.getAttribute("aria-label")),
    }
  })
}

async function waitForMode(page, mode) {
  return waitUntil(async () => {
    const facts = await layoutFacts(page)
    return facts.mode === mode ? facts : null
  }, 5000)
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
  await sleep(200)
  return { ran: true, rows }
}

async function sourceTextWith(page, needle, timeoutMs = 8000) {
  return waitUntil(async () => {
    const facts = await sourceFacts(page)
    return facts && facts.text.includes(needle) ? facts : null
  }, timeoutMs)
}

async function editorText(page) {
  return (await editor(page).textContent().catch(() => "")) ?? ""
}

// The relative luminance and the contrast ratio of WCAG 2.
function luminance(rgb) {
  const [r, g, b] = rgb.map((value) => {
    const channel = value / 255
    return channel <= 0.03928 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

function parseColor(text) {
  const match = /rgba?\(([\d.]+),\s*([\d.]+),\s*([\d.]+)/.exec(text ?? "")
  return match ? [Number(match[1]), Number(match[2]), Number(match[3])] : null
}

function contrast(foreground, background) {
  const a = parseColor(foreground)
  const b = parseColor(background)
  if (!a || !b) return 0
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x)
  return (light + 0.05) / (dark + 0.05)
}

// The colours of the source text, a heading, and a Markdown mark.
function sourceColors(page) {
  return page.evaluate(() => {
    const editorElement = document.querySelector(".x-source .cm-editor")
    const lines = [...document.querySelectorAll(".x-source .cm-line")]
    const spans = lines.flatMap((line) => [...line.querySelectorAll("span")])
    const headingSpan = spans.find((span) => span.textContent === "Colour heading" || span.textContent?.includes("Colour heading"))
    const markSpan = spans.find((span) => span.textContent === "#")
    const plainLine = lines.find((line) => line.textContent === "Plain colour text.")
    const style = (element) => (element ? getComputedStyle(element) : null)
    return {
      background: style(editorElement)?.backgroundColor ?? null,
      text: style(plainLine)?.color ?? null,
      heading: style(headingSpan)?.color ?? null,
      mark: style(markSpan)?.color ?? null,
    }
  })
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
  const outDir = outIndex >= 0 && process.argv[outIndex + 1] ? path.resolve(process.argv[outIndex + 1]) : await mkdtemp(path.join(os.tmpdir(), "x-editor-view-modes-shots-"))
  await mkdir(outDir, { recursive: true })

  const { startHub } = hubRequire("./dist/lib.js")
  const work = await mkdtemp(path.join(os.tmpdir(), "x-editor-verify-view-modes-"))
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
    await contextA.grantPermissions(["clipboard-read", "clipboard-write"], { origin: appOrigin })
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
      target.on("pageerror", (error) => consoleErrors.push(`${name}: ${String(error)}`))
    }
    await page.goto(`${appOrigin}/`)
    await editor(page).waitFor({ timeout: TIMEOUT_MS })
    const syncedA = await connectPage(page, hubUrl)
    await pageB.goto(`${appOrigin}/`)
    await editor(pageB).waitFor({ timeout: TIMEOUT_MS })
    const syncedB = await connectPage(pageB, hubUrl)

    // 1. The switch and the default mode.
    const first = await newDocument(page, "View Modes One")
    await page.keyboard.type("First paragraph.")
    await page.keyboard.press("Enter")
    await page.keyboard.type("Second paragraph.")
    const startFacts = await layoutFacts(page)
    const switchBox = await page.locator(".x-view-switch").boundingBox()
    const toolbarBox = await page.locator(".x-toolbar").first().boundingBox()
    const groupFacts = await page.locator(".x-view-switch").evaluate((element) => ({ role: element.getAttribute("role"), name: element.getAttribute("aria-label"), labels: [...element.children].map((child) => `${child.getAttribute("role")}:${child.getAttribute("aria-label")}`), glyphs: [...element.children].map((child) => child.textContent), tooltips: [...element.children].map((child) => child.title) }))
    add(
      "The toolbar has a four-part switch (a radio group with the names Editor, Source, Side by side, and Web, a glyph and a tooltip for each) at its right end; Editor is on by default, and the source does not show",
      syncedA &&
        syncedB &&
        groupFacts.role === "radiogroup" &&
        JSON.stringify(groupFacts.labels) === JSON.stringify(["radio:Editor", "radio:Source", "radio:Side by side", "radio:Web"]) &&
        groupFacts.tooltips.every((tooltip, index) => tooltip.startsWith(["Editor", "Source", "Side by side", "Web"][index])) &&
        startFacts.mode === "editor" &&
        JSON.stringify(startFacts.checked) === '["Editor"]' &&
        !startFacts.sourceShown &&
        startFacts.editorShown &&
        switchBox !== null &&
        toolbarBox !== null &&
        toolbarBox.x + toolbarBox.width - (switchBox.x + switchBox.width) < 24,
      `synced ${syncedA}/${syncedB}, group ${JSON.stringify(groupFacts)}, facts ${JSON.stringify(startFacts)}, switch right ${switchBox ? switchBox.x + switchBox.width : null}, toolbar right ${toolbarBox ? toolbarBox.x + toolbarBox.width : null}`,
    )

    // 2. The toolbar switch with the pointer.
    await page.getByRole("radio", { name: "Source" }).click()
    const sourceMode = await waitForMode(page, "source")
    const sourceAfterClick = await sourceTextWith(page, "Second paragraph.")
    await page.screenshot({ path: path.join(outDir, "view-modes-source-chromium.png") })
    await page.getByRole("radio", { name: "Side by side" }).click()
    const sideMode = await waitForMode(page, "side")
    await page.screenshot({ path: path.join(outDir, "view-modes-side-chromium.png") })
    await page.getByRole("radio", { name: "Editor" }).click()
    const editorMode = await waitForMode(page, "editor")
    add(
      "A click on Source shows the editable source alone, with the Markdown of the document and the focus in it; Side by side shows the source on the left of the editor; Editor hides the source",
      sourceMode !== null &&
        sourceMode.sourceShown &&
        !sourceMode.editorShown &&
        sourceAfterClick?.text.includes("First paragraph.\n\nSecond paragraph.") === true &&
        sourceAfterClick?.focused === true &&
        sideMode !== null &&
        sideMode.sourceShown &&
        sideMode.editorShown &&
        !sideMode.stacked &&
        (sideMode.source?.right ?? 1e9) <= (sideMode.column?.left ?? 0) + 1 &&
        editorMode !== null &&
        !editorMode.sourceShown,
      `source ${JSON.stringify(sourceMode)}, text ${JSON.stringify(sourceAfterClick?.text)}, focused ${sourceAfterClick?.focused}, side ${JSON.stringify(sideMode)}, editor ${JSON.stringify(editorMode)}`,
    )

    // 3. The keys of the switch.
    await page.locator('.x-view-switch [role=radio][aria-checked="true"]').focus()
    await page.keyboard.press("ArrowRight")
    const afterRight = await waitForMode(page, "source")
    const focusRing = await page.evaluate(() => {
      const active = document.activeElement
      return active ? { text: active.getAttribute("aria-label"), outline: getComputedStyle(active).outlineStyle, width: getComputedStyle(active).outlineWidth } : null
    })
    await page.keyboard.press("End")
    // Unit 37A: the last mode is Web now, so End and the wrap start from it.
    const afterEnd = await waitForMode(page, "web")
    await page.keyboard.press("ArrowRight")
    const afterWrap = await waitForMode(page, "editor")
    add(
      "The switch is one Tab stop; ArrowRight, End, and the wrap from the last mode move and choose the mode, and the focused option shows a focus ring",
      JSON.stringify(startFacts.tabStops) === '["Editor"]' &&
        afterRight !== null &&
        JSON.stringify(afterRight.tabStops) === '["Source"]' &&
        focusRing?.text === "Source" &&
        focusRing?.outline !== "none" &&
        afterEnd !== null &&
        afterWrap !== null,
      `tab stops at the start ${JSON.stringify(startFacts.tabStops)}, after ArrowRight ${JSON.stringify(afterRight)}, focus ${JSON.stringify(focusRing)}, End ${afterEnd?.mode}, wrap ${afterWrap?.mode}`,
    )

    // 4. The palette commands.
    const toSource = await runPalette(page, "View: Source")
    const paletteSource = await waitForMode(page, "source")
    const toSide = await runPalette(page, "View: Side by side")
    const paletteSide = await waitForMode(page, "side")
    const listInSide = await (async () => {
      await page.keyboard.press(`${MOD}+Shift+p`)
      await page.locator(".x-palette-input").fill(">View:")
      await sleep(200)
      const listed = await paletteRows(page)
      await page.keyboard.press("Escape")
      return listed
    })()
    const toEditor = await runPalette(page, "View: Editor")
    const paletteEditor = await waitForMode(page, "editor")
    const oldCommand = await (async () => {
      await page.keyboard.press(`${MOD}+Shift+p`)
      await page.locator(".x-palette-input").fill(">Toggle Markdown source")
      await sleep(200)
      const listed = await paletteRows(page)
      await page.keyboard.press("Escape")
      return listed
    })()
    const oldButton = await page.locator('.x-toolbar-button[aria-label^="Toggle Markdown source"]').count()
    add(
      'The palette commands "View: Editor", "View: Source", and "View: Side by side" switch the mode, the command of the mode of now stays out, and "View: Next mode" shows its key; the old "Toggle Markdown source" command and its M↓ button are gone',
      toSource.ran &&
        paletteSource !== null &&
        toSide.ran &&
        paletteSide !== null &&
        toEditor.ran &&
        paletteEditor !== null &&
        !listInSide.includes("View: Side by side") &&
        listInSide.includes("View: Editor") &&
        listInSide.includes("View: Next mode") &&
        !oldCommand.includes("Toggle Markdown source") &&
        oldButton === 0 &&
        (await page.locator(".x-source-pane").count()) === 0,
      `ran ${toSource.ran}/${toSide.ran}/${toEditor.ran}, list in Side by side ${JSON.stringify(listInSide)}, old command rows ${JSON.stringify(oldCommand)}, old button ${oldButton}`,
    )

    // 5. The key cycles the modes, also from inside the source.
    await editor(page).click()
    await page.keyboard.press(`${MOD}+Shift+E`)
    const keySource = await waitForMode(page, "source")
    const keyFocus = await sourceFacts(page)
    await page.keyboard.press(`${MOD}+Shift+E`)
    const keySide = await waitForMode(page, "side")
    // Unit 37A: the fourth mode, Web, comes after Side by side.
    await page.keyboard.press(`${MOD}+Shift+E`)
    const keyWeb = await waitForMode(page, "web")
    await page.keyboard.press(`${MOD}+Shift+E`)
    const keyEditor = await waitForMode(page, "editor")
    add(
      `${MOD}+Shift+E cycles Editor, Source, Side by side, Web, and Editor again, also with the focus in the source`,
      keySource !== null && keyFocus?.focused === true && keySide !== null && keyWeb !== null && keyEditor !== null,
      `source ${keySource?.mode} (focus in the source ${keyFocus?.focused}), side ${keySide?.mode}, web ${keyWeb?.mode}, editor ${keyEditor?.mode}`,
    )

    // 6. The mode stays after a reload.
    await page.getByRole("radio", { name: "Side by side" }).click()
    await waitForMode(page, "side")
    await page.reload()
    await page.locator("#editor-root .milkdown").first().waitFor({ state: "attached", timeout: TIMEOUT_MS })
    const afterReload = await waitForMode(page, "side")
    const storedMode = await page.evaluate(() => localStorage.getItem("x-editor.view-mode"))
    const reloadText = await sourceTextWith(page, "Second paragraph.")
    add(
      "The mode is a setting of the machine: Side by side stays after a reload, in localStorage x-editor.view-mode, with the source of the open document",
      afterReload !== null && storedMode === "side" && reloadText !== null,
      `mode ${afterReload?.mode}, stored ${JSON.stringify(storedMode)}, source ${JSON.stringify(reloadText?.text ?? null)}`,
    )
    await waitUntil(async () => ((await page.locator(".x-connection-label").textContent()) === "Synced" ? true : null))

    // 7. Typing in the source changes the document after the pause.
    await page.locator(".x-source .cm-content").click()
    await page.keyboard.press(`${MOD}+End`)
    await page.keyboard.press("Enter")
    await page.keyboard.press("Enter")
    await page.keyboard.type("## Typed heading")
    const typedAt = Date.now()
    await sleep(150)
    const h2Early = await page.locator("#editor-root .ProseMirror h2").count()
    const h2 = await waitUntil(async () => ((await page.locator("#editor-root .ProseMirror h2", { hasText: "Typed heading" }).count()) > 0 ? Date.now() - typedAt : null), 8000)
    add(
      `Markdown typed in the source goes into the document after the pause (${PAUSE_MS} ms), not while the user types, and the editor on the right shows it`,
      h2Early === 0 && h2 !== null && h2 >= PAUSE_MS - 50,
      `h2 after 150 ms ${h2Early}, h2 shown after ${h2} ms`,
    )

    // 8. Unit 32B: no rewrite while the caret is in the source. The document
    // takes the typed text after the pause, the source keeps it as typed, and
    // the standard form goes into the source when the focus leaves it.
    await page.keyboard.press("Enter")
    await page.keyboard.press("Enter")
    await page.keyboard.type("+   plus item")
    const listItemEarly = await waitUntil(async () => ((await page.locator("#editor-root .ProseMirror li", { hasText: "plus item" }).count()) > 0 ? true : null), 8000)
    await sleep(PAUSE_MS + 400)
    const held = await sourceFacts(page)
    await page.keyboard.type(" and more")
    const afterMore = await sourceTextWith(page, "and more")
    const listItem = await waitUntil(async () => ((await page.locator("#editor-root .ProseMirror li", { hasText: "plus item and more" }).count()) > 0 ? true : null), 8000)
    const typedHead = await sourceFacts(page)
    await editor(page).locator("p", { hasText: "First paragraph." }).click()
    const rewritten = await waitUntil(async () => {
      const facts = await sourceFacts(page)
      return facts && facts.text.includes("* plus item and more") && !facts.text.includes("+   plus item") ? facts : null
    }, 8000)
    add(
      'While the caret is in the source, the source keeps what the user typed ("+   plus item" stays after the pause, and typing goes on), the editor shows the list item, and the source takes the standard form ("* plus item and more") when the focus leaves it',
      listItemEarly === true &&
        held?.headLine === "+   plus item" &&
        held?.focused === true &&
        afterMore?.text.includes("+   plus item and more") === true &&
        listItem === true &&
        typedHead?.headLine === "+   plus item and more" &&
        rewritten !== null,
      `held ${JSON.stringify(held && { headLine: held.headLine, focused: held.focused })}, after typing ${JSON.stringify(afterMore?.headLine)}, list item in the editor ${listItem}, after the blur ${JSON.stringify(rewritten && rewritten.text.split("\n").filter((line) => line.includes("plus item")))}`,
    )

    // 9. An editor edit shows in the source, and the source keeps its scroll
    // and its caret. The caret goes back into the source first, because row 8
    // ended with a click in the editor.
    await page.locator(".x-source .cm-content").click()
    const longLines = Array.from({ length: 160 }, (_, index) => `Long line ${index + 1} of the document.`).join("\n\n")
    await page.keyboard.press(`${MOD}+End`)
    await page.keyboard.press("Enter")
    await page.keyboard.press("Enter")
    await page.keyboard.insertText(longLines)
    await waitUntil(async () => ((await editorText(page)).includes("Long line 160") ? true : null), 10000)
    // The caret goes to the end of line 120, and the source scrolls there.
    // CodeMirror draws only the lines near the view, so the check sets the
    // caret through the editor of the page.
    await page.evaluate(() => {
      const content = document.querySelector(".x-source .cm-content")
      const view = content?.cmTile?.root?.view ?? content?.cmView?.rootView?.view
      if (!view) return
      const at = view.state.doc.toString().indexOf("Long line 120 of the document.") + "Long line 120 of the document.".length
      view.dispatch({ selection: { anchor: at }, scrollIntoView: true })
      view.focus()
    })
    await sleep(PAUSE_MS + 400)
    const beforeEdit = await sourceFacts(page)
    // An edit at the top of the document, in the editor.
    await editor(page).locator("p", { hasText: "First paragraph." }).click()
    await page.keyboard.press("End")
    await page.keyboard.type(" EditorEdit")
    const afterEdit = await sourceTextWith(page, "First paragraph. EditorEdit")
    const afterEditFacts = await sourceFacts(page)
    add(
      "In Side by side, an edit in the editor shows in the source, and the source keeps its scroll position and its caret when the edit is above them",
      afterEdit !== null &&
        beforeEdit !== null &&
        afterEditFacts !== null &&
        // Unit 32B: the standard form can remove a line above, when the focus
        // leaves the source, so the check compares the place of the top line
        // on the screen and not the raw scroll offset.
        Math.abs(afterEditFacts.topLineOffset - beforeEdit.topLineOffset) <= 2 &&
        afterEditFacts.topLine === beforeEdit.topLine &&
        afterEditFacts.headLine === "Long line 120 of the document." &&
        afterEditFacts.headColumn === beforeEdit.headColumn,
      `before ${JSON.stringify(beforeEdit && { scrollTop: beforeEdit.scrollTop, topLineOffset: beforeEdit.topLineOffset, topLine: beforeEdit.topLine, headLine: beforeEdit.headLine })}, after ${JSON.stringify(afterEditFacts && { scrollTop: afterEditFacts.scrollTop, topLineOffset: afterEditFacts.topLineOffset, topLine: afterEditFacts.topLine, headLine: afterEditFacts.headLine, headColumn: afterEditFacts.headColumn })}`,
    )

    // 10. A remote edit during source typing keeps both texts.
    const shared = await newDocument(page, "View Modes Shared")
    await page.locator(".x-source .cm-content").click()
    await page.keyboard.insertText("Alpha paragraph.\n\nBeta paragraph.\n\nGamma paragraph.")
    await waitUntil(async () => ((await editorText(page)).includes("Gamma paragraph.") ? true : null), 8000)
    await pageB.goto(`${appOrigin}/?room=${shared}`)
    await editor(pageB).waitFor({ timeout: TIMEOUT_MS })
    await waitUntil(async () => ((await editorText(pageB)).includes("Gamma paragraph.") ? true : null))
    await page.locator(".x-source .cm-line", { hasText: "Alpha paragraph." }).click()
    await page.keyboard.press("End")
    await editor(pageB).locator("p", { hasText: "Gamma paragraph." }).click()
    await pageB.keyboard.press("End")
    // A types with no pause of 600 ms, while B types in another paragraph.
    const typeA = (async () => {
      for (const character of " typed on A") {
        await page.keyboard.type(character)
        await sleep(120)
      }
    })()
    const typeB = (async () => {
      await sleep(200)
      await pageB.keyboard.type(" typed on B", { delay: 40 })
    })()
    await Promise.all([typeA, typeB])
    const midSource = await sourceFacts(page)
    const bothA = await waitUntil(async () => {
      const text = await editorText(page)
      return text.includes("Alpha paragraph. typed on A") && text.includes("Gamma paragraph. typed on B") ? text : null
    }, 10000)
    const bothB = await waitUntil(async () => {
      const text = await editorText(pageB)
      return text.includes("Alpha paragraph. typed on A") && text.includes("Gamma paragraph. typed on B") ? text : null
    }, 10000)
    const finalSource = await sourceFacts(page)
    add(
      "Two pages: page A types in its source with no pause while page B types in its editor; the source of A shows the text of B before the pause, and after it both pages and the source hold both texts",
      midSource?.text.includes("typed on B") === true && bothA !== null && bothB !== null && finalSource?.text.includes("Alpha paragraph. typed on A") === true && finalSource?.text.includes("Gamma paragraph. typed on B") === true,
      `source of A during the typing ${JSON.stringify(midSource?.text)}, A ${JSON.stringify(bothA)}, B ${JSON.stringify(bothB)}, source ${JSON.stringify(finalSource?.text)}`,
    )
    await page.screenshot({ path: path.join(outDir, "view-modes-two-pages-chromium.png") })

    // 11. The undo of each side.
    const undoRoom = await newDocument(page, "View Modes Undo")
    await page.locator(".x-source .cm-content").click()
    await page.keyboard.type("SourceWords here.")
    await waitUntil(async () => ((await editorText(page)).includes("SourceWords") ? true : null), 8000)
    await editor(page).locator("p", { hasText: "SourceWords" }).click()
    await page.keyboard.press("End")
    await page.keyboard.type(" EditorWords")
    await sourceTextWith(page, "EditorWords")
    await page.keyboard.press(`${MOD}+z`)
    const afterEditorUndo = await waitUntil(async () => {
      const text = await editorText(page)
      return !text.includes("EditorWords") ? text : null
    }, 5000)
    await sleep(400)
    const sourceAfterEditorUndo = await sourceFacts(page)
    await page.locator(".x-source .cm-content").click()
    const focusBeforeSourceUndo = await page.evaluate(() => document.activeElement?.className ?? null)
    await page.keyboard.press(`${MOD}+z`)
    const sourceRightAfterUndo = await sourceFacts(page)
    const undoneAt = Date.now()
    const afterSourceUndo = await waitUntil(async () => {
      const text = await editorText(page)
      return !text.includes("SourceWords") ? `${text} (after ${Date.now() - undoneAt} ms)` : null
    }, 15000)
    add(
      "Undo of each side: Cmd+Z in the editor removes the editor words and keeps the words typed in the source; Cmd+Z in the source then removes the source words",
      afterEditorUndo !== null && afterEditorUndo.includes("SourceWords") && sourceAfterEditorUndo?.text.includes("SourceWords here.") === true && afterSourceUndo !== null,
      `room ${undoRoom}, editor after the editor undo ${JSON.stringify(afterEditorUndo)}, source ${JSON.stringify(sourceAfterEditorUndo?.text)}, focus ${JSON.stringify(focusBeforeSourceUndo)}, source right after its undo ${JSON.stringify(sourceRightAfterUndo?.text)}, editor after the source undo ${JSON.stringify(afterSourceUndo)}, source now ${JSON.stringify((await sourceFacts(page))?.text)}, status ${JSON.stringify(await page.locator(".x-source-status").textContent())}, blocks ${JSON.stringify(await editor(page).evaluate((element) => [...element.children].map((child) => child.tagName + ":" + child.textContent)))}`,
    )

    // 12. A notice for Markdown that the editor has no place for.
    await page.keyboard.press(`${MOD}+End`)
    await page.keyboard.press("Enter")
    await page.keyboard.press("Enter")
    await page.keyboard.type("[ref]: https://example.com/target")
    const notice = await waitUntil(async () => {
      const text = (await page.locator(".x-source-status").textContent()) ?? ""
      return text.includes("no place") ? text : null
    }, 8000)
    const keptInSource = await sourceFacts(page)
    const definitionInEditor = (await editorText(page)).includes("example.com/target")
    add(
      "Markdown that the editor has no place for (a link reference definition) does not vanish without a word: a notice above the source names its words, the source keeps the text, and the document leaves it out",
      notice !== null && notice.includes("ref") && notice.includes("example") && keptInSource?.text.includes("[ref]: https://example.com/target") === true && !definitionInEditor,
      `notice ${JSON.stringify(notice)}, source ${JSON.stringify(keptInSource?.text)}, in the editor ${definitionInEditor}`,
    )

    // 13. The toolbar in Source mode. A typed word gives the source undo
    // history one step.
    await page.getByRole("radio", { name: "Source" }).click()
    await waitForMode(page, "source")
    await page.locator(".x-source .cm-content").click()
    await page.keyboard.press(`${MOD}+End`)
    await page.keyboard.type(" word")
    await sleep(100)
    const toolbarInSource = await page.evaluate(() => {
      const button = (label) => document.querySelector(`.x-toolbar-button[aria-label^="${label}"]`)
      return {
        bold: button("Bold")?.disabled ?? null,
        undo: button("Undo")?.disabled ?? null,
        lineNumbers: button("Toggle line numbers")?.disabled ?? null,
        style: document.querySelector('.x-toolbar-button[data-toolbar-id="heading"]')?.disabled ?? null,
        history: (() => {
          const content = document.querySelector(".x-source .cm-content")
          const view = content?.cmTile?.root?.view
          const field = view?.state.values.find((value) => value && Array.isArray(value.done) && Array.isArray(value.undone))
          return field ? { done: field.done.length, undone: field.undone.length, first: field.done.map((event) => Boolean(event.changes)) } : null
        })(),
      }
    })
    // Unit 38A: the toolbar has no theme list. The palette keeps it, and it
    // stays on in Source mode.
    const themeRowsInSource = (await paletteLabels(page, "Document theme:")).length
    await page.getByRole("radio", { name: "Side by side" }).click()
    await waitForMode(page, "side")
    const boldInSide = await page.locator('.x-toolbar-button[aria-label^="Bold"]').isDisabled()
    add(
      "Source mode disables the formatting buttons and the paragraph style, and keeps Undo, the theme list of the palette, and the line numbers; Side by side keeps every button on",
      toolbarInSource.bold === true && toolbarInSource.style === true && toolbarInSource.undo === false && toolbarInSource.lineNumbers === false && themeRowsInSource === 15 && boldInSide === false,
      `source ${JSON.stringify(toolbarInSource)}, theme rows in the palette ${themeRowsInSource}, Bold disabled in Side by side ${boldInSide}`,
    )

    // 14. The search and Go to heading in Source mode.
    await openRoom(page, first)
    await page.getByRole("radio", { name: "Source" }).click()
    await waitForMode(page, "source")
    await page.locator(".x-source .cm-content").click()
    await page.keyboard.press(`${MOD}+f`)
    const search = await waitUntil(async () => {
      const facts = await page.evaluate(() => ({ cm: document.querySelector(".x-source .cm-search") !== null, app: document.querySelector(".x-find-replace")?.classList.contains("is-open") ?? false, appHidden: (() => { const panel = document.querySelector(".x-find-replace"); return panel ? getComputedStyle(panel).display === "none" || panel.hidden : true })() }))
      return facts.cm ? facts : null
    }, 5000)
    await page.keyboard.press("Escape")
    const jump = await runPalette(page, "Go to heading: Typed heading")
    const jumped = await waitUntil(async () => {
      const facts = await sourceFacts(page)
      return facts && facts.headLine === "## Typed heading" ? facts : null
    }, 5000)
    add(
      `In Source mode, ${MOD}+F opens the search of the source (not the panel of the editor), and "Go to heading" puts the caret on the heading line of the source`,
      search !== null && search.appHidden && jump.ran && jumped !== null,
      `search ${JSON.stringify(search)}, jump ran ${jump.ran}, caret line ${JSON.stringify(jumped?.headLine ?? null)}`,
    )

    // 15. The line numbers of the source follow the toggle.
    const gutterOff = await page.locator(".x-source .cm-lineNumbers").count()
    await page.locator('.x-toolbar-button[aria-label^="Toggle line numbers"]').click()
    const gutterOn = await waitUntil(async () => ((await page.locator(".x-source .cm-lineNumbers .cm-gutterElement").count()) > 1 ? true : null), 5000)
    await page.locator('.x-toolbar-button[aria-label^="Toggle line numbers"]').click()
    const gutterOffAgain = await waitUntil(async () => ((await page.locator(".x-source .cm-lineNumbers").count()) === 0 ? true : null), 5000)
    add("The source shows a number for each line while the line numbers toggle is on, and none while it is off", gutterOff === 0 && gutterOn === true && gutterOffAgain === true, `off ${gutterOff}, on ${gutterOn}, off again ${gutterOffAgain}`)

    // 16. The Copy button writes the export text.
    const linkTarget = first
    await page.locator(".x-source .cm-content").click()
    await page.keyboard.press(`${MOD}+End`)
    await page.keyboard.press("Enter")
    await page.keyboard.press("Enter")
    await page.keyboard.type(`See [the first](x-editor://doc/${linkTarget}) here.`)
    await waitUntil(async () => ((await page.locator("#editor-root a.x-doc-link").count()) > 0 ? true : null), 8000)
    await page.locator(".x-source-copy").click()
    const copyStatus = await waitUntil(async () => (await page.locator(".x-source-status").textContent()) || null, 5000)
    const clipboard = await page.evaluate(() => navigator.clipboard.readText()).catch((error) => `read failed: ${error}`)
    const shownSource = await sourceFacts(page)
    add(
      "The Copy button of the source copies the export text: a document link becomes its title, while the source shows the stored x-editor://doc link",
      copyStatus === "Copied. Links to documents became plain titles." && clipboard.includes("See the first here.") && !clipboard.includes("x-editor://") && shownSource?.text.includes(`(x-editor://doc/${linkTarget})`) === true,
      `status ${JSON.stringify(copyStatus)}, clipboard ${JSON.stringify(clipboard.slice(-80))}`,
    )

    // 17. The narrow window: Side by side puts the source above the editor.
    await page.getByRole("radio", { name: "Side by side" }).click()
    await waitForMode(page, "side")
    // Unit 32B: the switch keeps the scroll position for about 2 seconds
    // (`view-mode/switch-position.ts`), also when the window changes size. The
    // check waits for that to end before it moves the page by itself.
    await sleep(2500)
    await page.setViewportSize({ width: 860, height: 900 })
    await waitUntil(async () => ((await layoutFacts(page)).stacked ? true : null), 5000)
    await sleep(1000)
    // The source sticks below the toolbar while the page scrolls, so the
    // check reads the places at the top of the page.
    await page.evaluate(() => {
      const main = document.querySelector("#main-root")
      if (main) main.scrollTop = 0
    })
    await sleep(200)
    const narrow = await waitUntil(async () => {
      const facts = await layoutFacts(page)
      return facts.stacked ? facts : null
    }, 5000)
    await editor(page).locator("p", { hasText: "First paragraph." }).click()
    await page.keyboard.press("End")
    await page.keyboard.type(" NarrowEdit")
    const narrowSource = await sourceTextWith(page, "NarrowEdit")
    await page.screenshot({ path: path.join(outDir, "view-modes-narrow-chromium.png") })
    await page.setViewportSize({ width: 1280, height: 900 })
    const wide = await waitUntil(async () => {
      const facts = await layoutFacts(page)
      return !facts.stacked ? facts : null
    }, 5000)
    add(
      "In a main column under 680 px, Side by side puts the source above the editor (40% of the window height), both stay editable, and a wide window gives two columns again",
      narrow !== null && narrow.sourceShown && narrow.editorShown && (narrow.source?.bottom ?? 1e9) <= (narrow.column?.top ?? 0) + 1 && narrow.source !== null && Math.abs(narrow.source.height - 360) <= 2 && narrowSource !== null && wide !== null,
      `narrow ${JSON.stringify(narrow && { source: narrow.source, column: narrow.column })}, source follows ${narrowSource !== null}, wide ${wide !== null}`,
    )

    // 18. The colours of the source in all 15 themes.
    const themeRoom = await newDocument(page, "View Modes Colours")
    await page.locator(".x-source .cm-content").click()
    await page.keyboard.insertText("# Colour heading\n\nPlain colour text.\n")
    await waitUntil(async () => ((await page.locator("#editor-root .ProseMirror h1").count()) > 0 ? true : null), 8000)
    const themes = await listDocumentThemes(page)
    const colourRows = []
    for (const theme of themes) {
      await setDocumentTheme(page, theme)
      await sleep(250)
      const colors = await sourceColors(page)
      colourRows.push({
        theme,
        text: Number(contrast(colors.text, colors.background).toFixed(2)),
        heading: Number(contrast(colors.heading, colors.background).toFixed(2)),
        mark: Number(contrast(colors.mark, colors.background).toFixed(2)),
        background: colors.background,
      })
      if (theme === "nord") await page.screenshot({ path: path.join(outDir, "view-modes-nord-chromium.png") })
    }
    await setDocumentTheme(page, "default")
    const backgrounds = new Set(colourRows.map((row) => row.background))
    add(
      "The source takes the colours of each of the 15 themes, with readable contrast: text at least 4.5:1, the heading colour and the Markdown marks at least 3:1",
      themes.length === 15 && colourRows.every((row) => row.text >= 4.5 && row.heading >= 3 && row.mark >= 3) && backgrounds.size >= 4,
      `room ${themeRoom}, ${JSON.stringify(colourRows)}`,
    )

    // 19. The time of a parse and apply at 1,000 and 10,000 lines.
    const measures = {}
    for (const lines of [1000, 10000]) {
      const body = Array.from({ length: lines / 2 }, (_, index) => (index % 25 === 0 ? `## Section ${index}` : `Line ${index} has some **bold** words and a [link](https://example.com/${index}).`)).join("\n\n")
      const before = await roomOf(page)
      await page.locator(".x-file-transfer-input").setInputFiles({ name: `lines-${lines}.md`, mimeType: "text/markdown", buffer: Buffer.from(`${body}\n`) })
      await page.waitForFunction((previous) => new URL(location.href).searchParams.get("room") !== previous, before, { timeout: TIMEOUT_MS })
      await sourceTextWith(page, `Line ${lines / 2 - 1} has`, 30000)
      const samples = []
      for (let round = 0; round < 5; round += 1) {
        await page.locator(".x-source .cm-content").click()
        await page.keyboard.press(`${MOD}+End`)
        const previous = (await sourceFacts(page))?.applyCount ?? 0
        await page.keyboard.type(` m${round}`)
        const facts = await waitUntil(async () => {
          const current = await sourceFacts(page)
          return current && current.applyCount > previous ? current : null
        }, 30000)
        if (facts) samples.push(facts.applyMs)
        await sleep(300)
      }
      measures[lines] = { samples, median: median(samples), sourceLength: ((await sourceFacts(page))?.text.split("\n").length ?? 0) }
    }
    console.log(`MEASURE parse plus apply: ${JSON.stringify(measures)}`)
    add(
      "The parse and apply of one pause takes a median under 500 ms at 1,000 lines and under 5,000 ms at 10,000 lines (5 samples each, on a loaded machine)",
      (measures[1000]?.samples.length ?? 0) === 5 && (measures[10000]?.samples.length ?? 0) === 5 && (measures[1000]?.median ?? 1e9) < 500 && (measures[10000]?.median ?? 1e9) < 5000,
      JSON.stringify(measures),
    )
    await page.getByRole("radio", { name: "Editor" }).click()

    add("No console error in the two Chromium pages", consoleErrors.length === 0, JSON.stringify(consoleErrors))
    await contextA.close()
    await contextB.close()

    // 20. The iPad web app over https in WebKit.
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
    await ipadPage.goto(`${webOrigin}/?room=${first}`, { timeout: TIMEOUT_MS })
    await ipadPage.waitForSelector(".milkdown .ProseMirror", { timeout: TIMEOUT_MS })
    await ipadPage.waitForFunction(() => document.querySelector(".x-connection-label")?.textContent === "Synced", undefined, { timeout: TIMEOUT_MS })
    const ipadStart = await layoutFacts(ipadPage)
    await ipadPage.getByRole("radio", { name: "Source" }).tap()
    const ipadSource = await waitForMode(ipadPage, "source")
    const ipadSourceText = await sourceTextWith(ipadPage, "First paragraph.")
    await ipadPage.locator(".x-source .cm-line", { hasText: "Second paragraph." }).first().tap()
    await ipadPage.keyboard.press("End")
    await ipadPage.keyboard.type(" iPadTyped")
    const ipadApplied = await waitUntil(async () => {
      const text = await ipadPage.locator("#editor-root .ProseMirror").textContent()
      return text?.includes("Second paragraph. iPadTyped") ? true : null
    }, 8000)
    await ipadPage.screenshot({ path: path.join(outDir, "view-modes-source-ipad.png") })
    add(
      `WebKit, "${DEVICE}" over https: Editor by default, a tap on Source shows the source of the document, and text typed with a hardware keyboard goes into the document after the pause`,
      ipadStart.mode === "editor" && ipadSource !== null && ipadSource.sourceShown && !ipadSource.editorShown && ipadSourceText !== null && ipadApplied === true,
      `start ${ipadStart.mode}, source ${JSON.stringify(ipadSource && { sourceShown: ipadSource.sourceShown, editorShown: ipadSource.editorShown })}, applied ${ipadApplied}`,
    )
    await ipadPage.getByRole("radio", { name: "Side by side" }).tap()
    const ipadSide = await waitForMode(ipadPage, "side")
    // Unit 32B: the switch keeps the scroll position. The source sticks below the
    // toolbar, so the check reads the places at the top of the page, after the
    // switch stopped moving the page.
    await sleep(2500)
    await ipadPage.evaluate(() => {
      const main = document.querySelector("#main-root")
      if (main) main.scrollTop = 0
    })
    await sleep(300)
    const ipadSideTop = await layoutFacts(ipadPage)
    const ipadMainWidth = await ipadPage.evaluate(() => document.querySelector("#main-root")?.clientWidth ?? 0)
    await ipadPage.screenshot({ path: path.join(outDir, "view-modes-side-ipad.png") })
    const ipadExpectStacked = ipadMainWidth < 680
    const ipadLayoutRight = ipadSide !== null && ipadSide.sourceShown && ipadSide.editorShown && ipadSideTop.stacked === ipadExpectStacked && (ipadExpectStacked ? (ipadSideTop.source?.bottom ?? 1e9) <= (ipadSideTop.column?.top ?? 0) + 1 : (ipadSideTop.source?.right ?? 1e9) <= (ipadSideTop.column?.left ?? 0) + 1)
    await ipadPage.reload()
    await ipadPage.waitForSelector(".milkdown .ProseMirror", { state: "attached", timeout: TIMEOUT_MS })
    const ipadReload = await waitForMode(ipadPage, "side")
    add(
      `WebKit iPad in portrait: Side by side with a main column of ${ipadMainWidth} px puts the source ${ipadExpectStacked ? "above" : "beside"} the editor, and the mode stays after a reload`,
      ipadLayoutRight && ipadReload !== null,
      `side ${JSON.stringify(ipadSideTop && { stacked: ipadSideTop.stacked, source: ipadSideTop.source, column: ipadSideTop.column })}, after the reload ${ipadReload?.mode}`,
    )
    // The same rule as `verify-links-browser.mjs`: this listener has no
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
