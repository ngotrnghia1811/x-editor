#!/usr/bin/env node
// Unit 32B: a real browser check of two things in the Markdown source and the
// view modes (Editor, Source, Side by side):
// 1. The source text is never rewritten while the caret is in it. A space that
//    the user typed stays, also when the user waits longer than the 600 ms
//    pause before the next word. The rewrite to the standard form runs when
//    the source loses the focus.
// 2. A switch between the modes keeps the caret and the scroll position, in
//    all six directions, with a long document, and in the hard cases (table,
//    toggle, coloured text, code fence, front matter, a folded block).
// It builds the hub and the editor, and starts in this process, on free
// ports, never 17017 or 17018: a test hub (`packages/hub/dist`) with Drive
// off, its TLS listener with a test certificate from openssl
// (`lib/test-tls.mjs`) for the iPad web app, and `vite preview` of the editor
// on a loopback origin for Chromium. The WebKit rows use the iPad Pro 11
// profile over https.
//
// WHY `ignoreHTTPSErrors` in WebKit: the same reason as
// `verify-ipad-browser.mjs`. Playwright WebKit on macOS trusts the system
// trust store only, and the test CA stays out of it.
//
// Usage: node scripts/verify-source-browser.mjs [--skip-build] [--out <dir>]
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

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const REPO_ROOT = path.resolve(__dirname, "..")
const EDITOR_DIR = path.join(REPO_ROOT, "packages/editor")
const HUB_DIR = path.join(REPO_ROOT, "packages/hub")
const TIMEOUT_MS = 20000
const REAL_PORTS = new Set([17017, 17018])
const DEVICE = "iPad Pro 11"
const MOD = process.platform === "darwin" ? "Meta" : "Control"
// A real wait that is longer than the pause of `view-mode/source-sync.ts`
// (SOURCE_APPLY_PAUSE_MS, 600 ms), the time of a slow typist.
const SLOW_MS = 800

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
    await sleep(100)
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

// A new document with a title. Returns its room. The view mode of the page
// stays as it is.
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

// The facts of the CodeMirror source. WHY the internal `cmTile` link of
// CodeMirror 6.43 (`EditorView.findFromDOM` reads the same link): the text
// of a CodeMirror editor is not the text of its DOM, which draws an empty
// line as a `<br>`. The lockfile pins the version.
function sourceFacts(page) {
  return page.evaluate(() => {
    const content = document.querySelector(".x-source .cm-content")
    const view = content?.cmTile?.root?.view ?? content?.cmView?.rootView?.view ?? null
    if (!view) return null
    const main = view.state.selection.main
    const head = main.head
    const scroller = view.scrollDOM
    const line = view.state.doc.lineAt(head)
    const coords = view.coordsAtPos(head)
    const top = view.lineBlockAtHeight(scroller.scrollTop - view.documentPadding.top)
    return {
      text: view.state.doc.toString(),
      head,
      anchor: main.anchor,
      headLine: line.text,
      headLineNumber: line.number,
      headColumn: head - line.from,
      focused: view.hasFocus,
      scrollTop: scroller.scrollTop,
      topLine: view.state.doc.lineAt(top.from).text,
      caretY: coords ? coords.top : null,
      atEnd: scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 1,
      applyCount: Number(document.querySelector(".x-source")?.getAttribute("data-apply-count") ?? "0"),
    }
  })
}

// The facts of the ProseMirror editor: the caret as the text around it, the
// scroll of the page, and the height of the caret line on the screen.
function editorFacts(page) {
  return page.evaluate(() => {
    const dom = document.querySelector("#editor-root .milkdown .ProseMirror")
    const main = document.querySelector("#main-root")
    const selection = getSelection()
    const rect = selection && selection.rangeCount > 0 ? selection.getRangeAt(0).getBoundingClientRect() : null
    const focusNode = selection?.focusNode ?? null
    const block = focusNode ? (focusNode.nodeType === 3 ? focusNode.parentElement : focusNode)?.closest("p, h1, h2, h3, h4, h5, h6, li, td, th, summary, pre, code") : null
    return {
      text: dom?.textContent ?? "",
      scrollTop: main?.scrollTop ?? 0,
      focused: document.activeElement === dom,
      caretText: focusNode ? (focusNode.textContent ?? "") : null,
      caretOffset: selection?.focusOffset ?? null,
      caretTag: block ? block.tagName : null,
      caretY: rect && (rect.top !== 0 || rect.bottom !== 0) ? rect.top : null,
      inside: selection && dom ? dom.contains(selection.focusNode) : false,
      selectedText: selection?.toString() ?? "",
    }
  })
}

function layoutFacts(page) {
  return page.evaluate(() => {
    const row = document.querySelector("#document-row")
    const source = document.querySelector("#source-root")
    const editorRoot = document.querySelector("#editor-root")
    const shown = (element) => element !== null && getComputedStyle(element).display !== "none" && element.getBoundingClientRect().height > 0
    return { mode: row?.getAttribute("data-view-mode") ?? null, stacked: row?.classList.contains("is-stacked") ?? false, sourceShown: shown(source), editorShown: shown(editorRoot) }
  })
}

async function waitForMode(page, mode) {
  return waitUntil(async () => {
    const facts = await layoutFacts(page)
    return facts.mode === mode ? facts : null
  }, 5000)
}

async function setMode(page, label) {
  await pressSwitch(page, label === "Source" ? "source" : label === "Editor" ? "editor" : "side")
  await waitForMode(page, label === "Source" ? "source" : label === "Editor" ? "editor" : "side")
  await sleep(250)
}

async function sourceTextWith(page, needle, timeoutMs = 8000) {
  return waitUntil(async () => {
    const facts = await sourceFacts(page)
    return facts && facts.text.includes(needle) ? facts : null
  }, timeoutMs)
}

const editorText = async (page) => (await editor(page).textContent().catch(() => "")) ?? ""

// Sets the text of the source in one step, as a paste does, and waits for the
// document to take it.
async function pasteIntoSource(page, text, expectInEditor) {
  await page.locator(".x-source .cm-content").click()
  await page.keyboard.press(`${MOD}+a`)
  await page.keyboard.insertText(text)
  await waitUntil(async () => ((await editorText(page)).includes(expectInEditor) ? true : null), 10000)
  await sleep(300)
}


// ---- Helpers for the caret and scroll rows (part 2) ----

// A long document with a unique word for each place: "w0001", "w0002", and
// so on, 80 words in each paragraph, two paragraphs under each heading.
function longMarkdown(sections = 60) {
  let n = 1
  const parts = []
  for (let section = 1; section <= sections; section += 1) {
    parts.push(`## H${String(section).padStart(4, "0")}`)
    for (let paragraph = 0; paragraph < 2; paragraph += 1) {
      const words = []
      for (let i = 0; i < 80; i += 1) words.push(`w${String(n++).padStart(4, "0")}`)
      parts.push(words.join(" "))
    }
  }
  return `${parts.join("\n\n")}\n`
}

// Imports a Markdown file as a new document. The mode of the page stays as it
// is. Returns its room.
async function importMarkdown(page, name, markdown, lastWord) {
  const before = await roomOf(page)
  await page.locator(".x-file-transfer-input").setInputFiles({ name, mimeType: "text/markdown", buffer: Buffer.from(markdown) })
  await page.waitForFunction((previous) => new URL(location.href).searchParams.get("room") !== previous, before, { timeout: TIMEOUT_MS })
  await waitUntil(async () => ((await editorText(page)).includes(lastWord) ? true : null), 30000)
  await sleep(500)
  return roomOf(page)
}

// The caret of the editor pane: three characters before and after it, and the
// top of its line on the screen. `focus` puts the focus into the editor first,
// so ProseMirror draws its own selection.
async function editorCaret(page, focus = false) {
  // ProseMirror draws its selection into the page 20 ms after it gets the focus.
  if (focus) {
    await page.evaluate(() => {
      const dom = document.querySelector("#editor-root .milkdown .ProseMirror")
      if (dom && document.activeElement !== dom) dom.focus({ preventScroll: true })
    })
    await sleep(120)
  }
  return page.evaluate(() => {
    const dom = document.querySelector("#editor-root .milkdown .ProseMirror")
    if (!dom) return null
    const selection = getSelection()
    const node = selection?.focusNode ?? null
    if (!node || !dom.contains(node)) return null
    const offset = selection.focusOffset
    const element = node.nodeType === 3 ? node.parentElement : node
    const owner = element?.closest("p, h1, h2, h3, h4, h5, h6, td, th, summary, pre, .x-toggle-title, [data-toggle-title]") ?? element
    // The text of the block before and after the caret, so the split of a
    // block into text nodes (a colour span, a link) does not matter.
    let before = ""
    let total = ""
    if (owner) {
      const range = document.createRange()
      range.selectNodeContents(owner)
      range.setEnd(node, offset)
      before = range.toString()
      total = owner.textContent ?? ""
    }
    const text = node.nodeType === 3 ? (node.textContent ?? "") : ""
    let y = null
    if (node.nodeType === 3 && text.length > 0) {
      const range = document.createRange()
      if (offset < text.length) {
        range.setStart(node, offset)
        range.setEnd(node, offset + 1)
      } else {
        range.setStart(node, offset - 1)
        range.setEnd(node, offset)
      }
      y = range.getClientRects()[0]?.top ?? null
    } else if (element) {
      y = element.getBoundingClientRect().top
    }
    return {
      beforeTail: before.slice(Math.max(0, before.length - 3)),
      afterHead: total.slice(before.length, before.length + 3),
      y,
      tag: owner ? owner.tagName : null,
      ownerText: total.slice(0, 40),
      hidden: owner ? getComputedStyle(owner).display === "none" : false,
      collapsed: selection.isCollapsed,
      atEnd: (() => {
        const main = document.querySelector("#main-root")
        return main ? main.scrollTop + main.clientHeight >= main.scrollHeight - 1 : false
      })(),
      selected: selection.toString(),
    }
  })
}

async function sourceCaret(page) {
  const facts = await sourceFacts(page)
  if (!facts) return null
  return {
    beforeTail: facts.text.slice(Math.max(0, facts.head - 3), facts.head),
    afterHead: facts.text.slice(facts.head, facts.head + 3),
    y: facts.caretY,
    line: facts.headLine,
    head: facts.head,
    anchor: facts.anchor,
    atEnd: facts.atEnd,
    selected: facts.text.slice(Math.min(facts.head, facts.anchor), Math.max(facts.head, facts.anchor)),
  }
}

// Puts the caret into the editor in the word `word`, at `offset` characters
// from its start, and scrolls the word to the `align` of the pane.
async function placeInEditor(page, word, offset, align = "center") {
  let found = false
  for (let attempt = 0; attempt < 3; attempt += 1) {
    found = await page.evaluate(
      ({ word: wanted, offset: at, align: where }) => {
        const dom = document.querySelector("#editor-root .milkdown .ProseMirror")
        if (!dom) return false
        dom.focus({ preventScroll: true })
        const walker = document.createTreeWalker(dom, NodeFilter.SHOW_TEXT)
        while (walker.nextNode()) {
          const node = walker.currentNode
          const index = (node.textContent ?? "").indexOf(wanted)
          if (index < 0) continue
          node.parentElement?.scrollIntoView({ block: where })
          getSelection()?.collapse(node, index + at)
          return true
        }
        return false
      },
      { word, offset, align },
    )
    await sleep(350)
    const caret = await editorCaret(page)
    if (caret && caret.y !== null && caret.y > 0 && caret.y < 900) return found
  }
  return found
}

async function placeInSource(page, word, offset, align = "center") {
  const found = await page.evaluate(
    ({ word: wanted, offset: at, align: where }) => {
      const content = document.querySelector(".x-source .cm-content")
      const view = content?.cmTile?.root?.view ?? content?.cmView?.rootView?.view ?? null
      if (!view) return false
      const index = view.state.doc.toString().indexOf(wanted)
      if (index < 0) return false
      const scroller = view.scrollDOM
      const block = view.lineBlockAt(index)
      const visible = Math.min(scroller.getBoundingClientRect().bottom, window.innerHeight) - scroller.getBoundingClientRect().top
      scroller.scrollTop = where === "center" ? block.top - visible / 2 : block.top - visible + 160
      view.dispatch({ selection: { anchor: index + at } })
      view.focus()
      return true
    },
    { word, offset, align },
  )
  await sleep(450)
  return found
}

// Scrolls the pane under the mouse by `delta` pixels with the wheel.
async function wheelScroll(page, pane, delta) {
  const box = await page.locator(pane === "source" ? ".x-source .cm-scroller" : "#editor-root").first().boundingBox()
  if (!box) return
  await page.mouse.move(box.x + box.width / 2, 450)
  await page.mouse.wheel(0, delta)
  await sleep(450)
}

// The word at the top of the visible text of a pane and the top of its line.
function topWord(page, pane) {
  return page.evaluate((which) => {
    const wordAround = (text, wanted) => {
      let offset = wanted
      // The point can fall on a space: take the word before it.
      while (offset > 0 && !/\S/.test(text[offset] ?? "")) offset -= 1
      let start = offset
      while (start > 0 && /\S/.test(text[start - 1] ?? "")) start -= 1
      let end = offset
      while (end < text.length && /\S/.test(text[end] ?? "")) end += 1
      return text.slice(start, end)
    }
    if (which === "source") {
      const content = document.querySelector(".x-source .cm-content")
      const view = content?.cmTile?.root?.view ?? content?.cmView?.rootView?.view ?? null
      if (!view) return null
      const rect = view.scrollDOM.getBoundingClientRect()
      let pos = view.posAtCoords({ x: rect.left + rect.width / 2, y: rect.top + 12 }, false)
      // The same rule as the page: a blank line has no text, so the next line with text counts.
      const doc = view.state.doc
      let line = doc.lineAt(pos)
      const first = line
      while (line.text.trim() === "" && line.number < doc.lines) line = doc.line(line.number + 1)
      if (line.number !== first.number && line.text.trim() !== "") pos = line.from
      const text = doc.toString()
      const word = wordAround(text, pos)
      const start = text.indexOf(word)
      return { word, y: view.coordsAtPos(start)?.top ?? null }
    }
    const dom = document.querySelector("#editor-root .milkdown .ProseMirror")
    if (!dom) return null
    const toolbar = document.querySelector("#toolbar-root")?.getBoundingClientRect().bottom ?? 0
    const box = dom.getBoundingClientRect()
    const range = document.caretRangeFromPoint(box.left + box.width / 2, toolbar + 12)
    if (!range || range.startContainer.nodeType !== 3) return { word: null, y: null }
    const word = wordAround(range.startContainer.textContent ?? "", range.startOffset)
    return { word, y: wordY(dom, word) }
    function wordY(root, wanted) {
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
      while (walker.nextNode()) {
        const node = walker.currentNode
        const index = (node.textContent ?? "").indexOf(wanted)
        if (index < 0) continue
        const r = document.createRange()
        r.setStart(node, index)
        r.setEnd(node, index + 1)
        return r.getClientRects()[0]?.top ?? null
      }
      return null
    }
  }, pane)
}

// The top of the first character of `word` on the screen, in a pane.
function wordTop(page, pane, word) {
  return page.evaluate(
    ({ which, wanted }) => {
      if (which === "source") {
        const content = document.querySelector(".x-source .cm-content")
        const view = content?.cmTile?.root?.view ?? content?.cmView?.rootView?.view ?? null
        if (!view) return null
        const index = view.state.doc.toString().indexOf(wanted)
        return index < 0 ? null : (view.coordsAtPos(index)?.top ?? null)
      }
      const dom = document.querySelector("#editor-root .milkdown .ProseMirror")
      if (!dom) return null
      const walker = document.createTreeWalker(dom, NodeFilter.SHOW_TEXT)
      while (walker.nextNode()) {
        const node = walker.currentNode
        const index = (node.textContent ?? "").indexOf(wanted)
        if (index < 0) continue
        const range = document.createRange()
        range.setStart(node, index)
        range.setEnd(node, index + 1)
        return range.getClientRects()[0]?.top ?? null
      }
      return null
    },
    { which: pane, wanted: word },
  )
}

const MODE_LABEL = { editor: "Editor", source: "Source", side: "Side by side" }

// Waits until the page and the source stop moving: two reads 300 ms apart
// give the same scroll positions. WHY: a tap on a touch device while the page
// still moves only stops the movement, and the switch gets no tap.
async function waitScrollIdle(page) {
  let previous = null
  for (let read = 0; read < 30; read += 1) {
    const now = await page.evaluate(() => {
      const content = document.querySelector(".x-source .cm-content")
      const view = content?.cmTile?.root?.view ?? content?.cmView?.rootView?.view ?? null
      return [document.querySelector("#main-root")?.scrollTop ?? 0, view?.scrollDOM.scrollTop ?? 0]
    })
    if (previous && previous[0] === now[0] && previous[1] === now[1]) return true
    previous = now
    await sleep(300)
  }
  return false
}

// A click or a tap on the switch at the middle of the part. WHY not the
// locator click: Playwright scrolls the part into view first, and WebKit then
// scrolls the page, so the check would start from another scroll position
// than the one that it measured.
async function pressSwitch(page, mode) {
  const box = await page.getByRole("radio", { name: MODE_LABEL[mode] }).boundingBox()
  if (!box) throw new Error(`no switch part for ${mode}`)
  // A touch device gets a tap, the same as a finger. WebKit with the iPad
  // profile treats a mouse press near the top edge as a tap on the status
  // bar and scrolls the page to the top.
  const touch = await page.evaluate(() => navigator.maxTouchPoints > 0)
  const wanted = { editor: "editor", source: "source", side: "side" }[mode]
  for (let attempt = 0; attempt < 3; attempt += 1) {
    if (touch) await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2)
    else await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2)
    if (await waitUntil(async () => ((await layoutFacts(page)).mode === wanted ? true : null), 1500)) return true
    // The tap only stopped a movement of the page: wait for rest and tap again.
    await waitScrollIdle(page)
  }
  return false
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
    return false
  }
  await page.locator(".x-palette-option").nth(index).click()
  await sleep(300)
  return true
}

// Puts the caret into the source at an offset of its text.
async function placeInSourceAt(page, offsetOf) {
  const placed = await page.evaluate((spec) => {
    const content = document.querySelector(".x-source .cm-content")
    const view = content?.cmTile?.root?.view ?? content?.cmView?.rootView?.view ?? null
    if (!view) return false
    const text = view.state.doc.toString()
    const base = spec.after ? text.indexOf(spec.after) + spec.after.length : text.indexOf(spec.needle)
    if (base < 0 || (spec.needle && !spec.after && base < 0)) return false
    const at = base + spec.offset
    view.dispatch({ selection: { anchor: at }, scrollIntoView: true })
    view.focus()
    return true
  }, offsetOf)
  await sleep(350)
  return placed
}

// The code block of the editor is a CodeMirror editor of its own inside the
// page of ProseMirror. These two put the caret into it and read it.
async function placeInEditorCode(page, needle, offset) {
  const placed = await page.evaluate(
    ({ wanted, at }) => {
      for (const content of document.querySelectorAll("#editor-root .cm-content")) {
        const view = content.cmTile?.root?.view ?? content.cmView?.rootView?.view ?? null
        if (!view) continue
        const index = view.state.doc.toString().indexOf(wanted)
        if (index < 0) continue
        view.focus()
        view.dispatch({ selection: { anchor: index + at } })
        return true
      }
      return false
    },
    { wanted: needle, at: offset },
  )
  await sleep(450)
  return placed
}

async function editorCodeCaret(page) {
  return page.evaluate(() => {
    for (const content of document.querySelectorAll("#editor-root .cm-content")) {
      const view = content.cmTile?.root?.view ?? content.cmView?.rootView?.view ?? null
      if (!view) continue
      const text = view.state.doc.toString()
      const head = view.state.selection.main.head
      return { beforeTail: text.slice(Math.max(0, head - 3), head), afterHead: text.slice(head, head + 3), tag: "CODE", focused: view.hasFocus, hidden: false }
    }
    return null
  })
}

const sameAround = (left, right) => left !== null && right !== null && left.beforeTail === right.beforeTail && left.afterHead === right.afterHead

// A clean click on a mode of the switch, then a pause for the settle.
async function clickMode(page, mode) {
  await pressSwitch(page, mode)
  await waitForMode(page, mode)
  await sleep(500)
}

// One switch. Puts the caret into `pane` of `from` (in Side by side, `pane` is
// the pane of the caret), at the word, switches by a click on the toolbar
// switch, and measures every pane that `to` shows. `where` is the part of the
// document: "mid" or "end". `offscreen` scrolls the pane by 900 px first, so
// the caret is out of sight and the top line is the place to keep.
async function switchCase(page, { from, to, pane, word, offset, align = "center", offscreen = false }) {
  await setMode(page, MODE_LABEL[from])
  const origin = from === "side" ? pane : from
  if (origin === "editor") await placeInEditor(page, word, offset, align)
  else await placeInSource(page, word, offset, align)
  if (offscreen) await wheelScroll(page, origin, 900)
  await waitScrollIdle(page)
  const before = origin === "editor" ? await editorCaret(page) : await sourceCaret(page)
  const top = await topWord(page, origin)
  const clicked = Date.now()
  const switched = await pressSwitch(page, to)
  await waitForMode(page, to)
  // The page puts the line back in a few passes (`view-mode/switch-position.ts`).
  // The check waits until two reads of the heights agree, at most 3 seconds.
  let previous = null
  let settledAfter = null
  for (let read = 0; read < 20; read += 1) {
    await sleep(150)
    const signature = [
      to !== "source" && top?.word ? await wordTop(page, "editor", top.word) : null,
      to !== "editor" && top?.word ? await wordTop(page, "source", top.word) : null,
      to !== "editor" ? (await sourceFacts(page))?.caretY ?? null : null,
    ]
    const wanted = [to !== "source" && top?.word, to !== "editor" && top?.word, to !== "editor"]
    if (previous && signature.every((value, index) => (value === null && previous[index] === null && !wanted[index]) || (value !== null && previous[index] !== null && Math.abs(value - previous[index]) < 0.5))) {
      settledAfter = Date.now() - clicked
      break
    }
    previous = signature
  }
  const result = { from, to, origin, offscreen, before, top, after: {}, regions: {}, settledAfter, switched }
  // The heights of the line first. WHY: the focus that the probe gives to the
  // editor can scroll the page to the caret.
  const wordYs = {}
  if (to !== "source") wordYs.editor = top?.word ? await wordTop(page, "editor", top.word) : null
  if (to !== "editor") wordYs.source = top?.word ? await wordTop(page, "source", top.word) : null
  result.regions = await page.evaluate(() => {
    let toolbar = document.querySelector("#toolbar-root")?.getBoundingClientRect().bottom ?? 0
    const row = document.querySelector("#document-row")
    // A stacked Side by side puts the source above the editor, and it sticks
    // under the toolbar, so the editor text shows below it.
    if (row?.dataset.viewMode === "side" && row.classList.contains("is-stacked")) toolbar = Math.max(toolbar, document.querySelector("#source-root").getBoundingClientRect().bottom)
    const scroller = document.querySelector(".x-source .cm-scroller")?.getBoundingClientRect()
    return { editor: { top: toolbar, bottom: window.innerHeight }, source: scroller ? { top: Math.max(scroller.top, 0), bottom: Math.min(scroller.bottom, window.innerHeight) } : null }
  })
  if (to !== "source") result.after.editor = { caret: await editorCaret(page, true), wordY: wordYs.editor ?? null }
  if (to !== "editor") result.after.source = { caret: await sourceCaret(page), wordY: wordYs.source ?? null }
  if (process.env.X32B_DEBUG && top?.word) {
    await sleep(1200)
    result.late = { editor: to !== "source" ? await wordTop(page, "editor", top.word) : null, source: to !== "editor" ? await wordTop(page, "source", top.word) : null }
    console.log(`  LATE ${result.from}->${result.to} word ${top.word} wanted ${top.y} late ${JSON.stringify(result.late)} soon ${JSON.stringify({ e: result.after.editor?.wordY, s: result.after.source?.wordY })}`)
  }
  return result
}

// A switch case is right when the caret has the same text around it in every
// pane that shows it, and the line that the user looked at has the same height.
function judgeSwitch(result, tolerance = 5) {
  const problems = []
  const wanted = result.before
  if (result.switched === false) problems.push("the switch did not change the mode")
  const panes = Object.entries(result.after)
  if (panes.length === 0) problems.push("no pane after the switch")
  // The height that a line can have in a pane: inside the visible part of it.
  const expected = (name, y) => {
    const region = result.regions[name]
    return region ? Math.max(region.top, Math.min(region.bottom - 24, y)) : y
  }
  for (const [name, facts] of panes) {
    const caret = facts.caret
    if (!result.offscreen) {
      if (!caret || caret.beforeTail !== wanted?.beforeTail || caret.afterHead !== wanted?.afterHead) {
        problems.push(`${name}: caret around ${JSON.stringify(caret && [caret.beforeTail, caret.afterHead])} wanted ${JSON.stringify(wanted && [wanted.beforeTail, wanted.afterHead])}`)
      }
      if (caret && wanted && wanted.y !== null && caret.y !== null) {
        const error = caret.y - expected(name, wanted.y)
        // A pane that is scrolled to its end cannot move the line higher.
        const limited = caret.atEnd === true && error > 0
        if (Math.abs(error) > tolerance && !limited) problems.push(`${name}: caret height moved ${error.toFixed(1)} px from ${expected(name, wanted.y).toFixed(1)}`)
      }
    } else if (wanted && wanted.y !== null && wanted.y > 130 && wanted.y < 840) {
      problems.push(`the caret is still on the screen at ${wanted.y.toFixed(0)} px, so the check has no off-screen case`)
    } else if (result.top?.word && result.top.y !== null) {
      if (facts.wordY === null) problems.push(`${name}: the top word ${result.top.word} is not on the screen`)
      else {
        const error = facts.wordY - expected(name, result.top.y)
        if (Math.abs(error) > tolerance) problems.push(`${name}: the top word ${result.top.word} moved ${error.toFixed(1)} px from ${expected(name, result.top.y).toFixed(1)}`)
      }
    }
  }
  return problems
}

const describeSwitch = (result) => {
  const delta = (facts, key) => (facts?.[key] !== null && facts?.[key] !== undefined && result.before?.y !== null && result.before?.y !== undefined ? Number((facts[key] - result.before.y).toFixed(1)) : null)
  return JSON.stringify({
    case: `${result.from}->${result.to} (caret in ${result.origin}${result.offscreen ? ", off screen" : ""})`,
    settledMs: result.settledAfter,
    before: result.before && { around: [result.before.beforeTail, result.before.afterHead], y: result.before.y },
    top: result.top,
    after: Object.fromEntries(Object.entries(result.after).map(([name, facts]) => [name, { around: facts.caret && [facts.caret.beforeTail, facts.caret.afterHead], dCaretY: delta(facts.caret, "y"), dWordY: result.top?.y != null && facts.wordY != null ? Number((facts.wordY - result.top.y).toFixed(1)) : null }])),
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
  const outDir = outIndex >= 0 && process.argv[outIndex + 1] ? path.resolve(process.argv[outIndex + 1]) : await mkdtemp(path.join(os.tmpdir(), "x-editor-source-shots-"))
  await mkdir(outDir, { recursive: true })

  const { startHub } = hubRequire("./dist/lib.js")
  const work = await mkdtemp(path.join(os.tmpdir(), "x-editor-verify-source-"))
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
    const context = await chromiumBrowser.newContext({ viewport: { width: 1280, height: 900 } })
    const page = await context.newPage()
    const consoleErrors = []
    page.on("console", (message) => {
      if (message.type() === "error") consoleErrors.push(message.text())
    })
    page.on("pageerror", (error) => consoleErrors.push(String(error)))
    await page.goto(`${appOrigin}/`)
    await editor(page).waitFor({ timeout: TIMEOUT_MS })
    const synced = await connectPage(page, hubUrl)
    console.log(`Connected to the test hub: ${synced}`)

    // ---- Part 1: no rewrite while the caret is in the source ----

    // 1. The reported case: a slow typist in Source mode.
    await newDocument(page, "Slow Space One")
    await setMode(page, "Source")
    await page.locator(".x-source .cm-content").click()
    await page.keyboard.type("hello ")
    await sleep(SLOW_MS)
    const afterPause = await sourceFacts(page)
    await page.keyboard.type("world")
    await sleep(SLOW_MS)
    const afterWord = await sourceFacts(page)
    const editorHello = await waitUntil(async () => ((await editorText(page)).includes("hello world") ? true : null), 5000)
    await page.screenshot({ path: path.join(outDir, "source-slow-space-chromium.png") })
    add(
      "Source mode: type \"hello \", wait 800 ms (longer than the 600 ms pause), type \"world\": the source reads \"hello world\" and the space stays at the pause",
      afterPause?.text === "hello " && afterWord?.text === "hello world" && editorHello === true,
      `after the pause ${JSON.stringify(afterPause?.text)}, after the word ${JSON.stringify(afterWord?.text)}, editor has \"hello world\" ${editorHello}`,
    )

    // 2. The shapes that lost a space: list item, task item, heading, a
    // space in the middle of a line, and a continuation line.
    const shapes = [
      { name: "a list item", first: "- item ", second: "two", want: "- item two" },
      { name: "a task item", first: "- [ ] task ", second: "two", want: "- [ ] task two" },
      { name: "a heading", first: "# Head ", second: "line", want: "# Head line" },
      { name: "a paragraph with two words", first: "alpha beta ", second: "gamma", want: "alpha beta gamma" },
      { name: "an ordered list item", first: "1. one ", second: "more", want: "1. one more" },
      { name: "a quote line", first: "> quoted ", second: "text", want: "> quoted text" },
    ]
    const shapeResults = []
    for (const shape of shapes) {
      await newDocument(page, `Shape ${shape.name}`)
      await page.locator(".x-source .cm-content").click()
      await page.keyboard.type(shape.first)
      await sleep(SLOW_MS)
      await page.keyboard.type(shape.second)
      await sleep(SLOW_MS)
      const facts = await sourceFacts(page)
      shapeResults.push({ name: shape.name, text: facts?.text ?? null, ok: facts?.text === shape.want })
    }
    add(
      "Source mode keeps a typed space after a pause of 800 ms in a list item, a task item, a heading, a paragraph, an ordered item, and a quote",
      shapeResults.every((entry) => entry.ok),
      JSON.stringify(shapeResults),
    )

    // 3. A space typed in the middle of a line, after a pause, with the
    // caret not at the end.
    await newDocument(page, "Slow Space Middle")
    await page.locator(".x-source .cm-content").click()
    await page.keyboard.insertText("first line\n\nsecond line")
    await sleep(SLOW_MS)
    await page.keyboard.press(`${MOD}+ArrowUp`)
    await page.keyboard.press("End")
    await page.keyboard.type(" ")
    await sleep(SLOW_MS)
    await page.keyboard.type("end")
    await sleep(SLOW_MS)
    const middle = await sourceFacts(page)
    add(
      "A space typed at the end of the first line, with text below it, stays after a pause of 800 ms",
      middle?.text === "first line end\n\nsecond line",
      `source ${JSON.stringify(middle?.text)}, caret line ${JSON.stringify(middle?.headLine)}`,
    )

    // 4. The document side follows the source while the caret is in it, and
    // the source text stays as typed (Side by side).
    await newDocument(page, "Slow Space Side")
    await setMode(page, "Side by side")
    await page.locator(".x-source .cm-content").click()
    await page.keyboard.type("live text ")
    const liveAt = Date.now()
    const liveInEditor = await waitUntil(async () => ((await editorText(page)).includes("live text") ? Date.now() - liveAt : null), 5000)
    await sleep(SLOW_MS)
    const liveSource = await sourceFacts(page)
    add(
      "Side by side: the editor pane shows the typed text after the pause while the caret is in the source, and the source keeps the typed trailing space",
      liveInEditor !== null && liveSource?.text === "live text " && liveSource.focused === true,
      `editor showed it after ${liveInEditor} ms, source ${JSON.stringify(liveSource?.text)}, focus in the source ${liveSource?.focused}`,
    )

    // 5. The rewrite runs once when the source loses the focus, and the
    // caret and the scroll of the editor stay.
    await newDocument(page, "Blur Rewrite")
    await setMode(page, "Side by side")
    await page.locator(".x-source .cm-content").click()
    await page.keyboard.type("+   plus item")
    await sleep(SLOW_MS)
    const heldText = await sourceFacts(page)
    const heldInEditor = await waitUntil(async () => ((await page.locator("#editor-root .ProseMirror li", { hasText: "plus item" }).count()) > 0 ? true : null), 5000)
    await editor(page).click()
    const rewrittenOnBlur = await waitUntil(async () => {
      const facts = await sourceFacts(page)
      return facts && facts.text === "* plus item\n" ? facts : facts && facts.text === "* plus item" ? facts : null
    }, 5000)
    add(
      "Side by side: the source keeps \"+   plus item\" while the caret is in it, the editor shows the list item, and the source takes the standard form \"* plus item\" when the focus leaves it",
      heldText?.text === "+   plus item" && heldInEditor === true && rewrittenOnBlur !== null,
      `held ${JSON.stringify(heldText?.text)}, list item in the editor ${heldInEditor}, after the blur ${JSON.stringify(rewrittenOnBlur?.text ?? (await sourceFacts(page))?.text)}`,
    )

    // 6. Type in the source, then edit in the editor pane: nothing is lost.
    await newDocument(page, "Both Sides")
    await setMode(page, "Side by side")
    await page.locator(".x-source .cm-content").click()
    await page.keyboard.insertText("Alpha line.\n\nBeta line.\n\nGamma line.")
    await waitUntil(async () => ((await editorText(page)).includes("Gamma line.") ? true : null), 8000)
    await sleep(300)
    await page.keyboard.press(`${MOD}+End`)
    await page.keyboard.type(" typed ")
    await sleep(SLOW_MS)
    const beforeEditorEdit = await sourceFacts(page)
    await editor(page).locator("p", { hasText: "Alpha line." }).click()
    await page.keyboard.press("End")
    // A key every 40 ms, so the focus change of the source falls between two keys.
    await page.keyboard.type(" from editor", { delay: 40 })
    const both = await waitUntil(async () => {
      const facts = await sourceFacts(page)
      return facts && facts.text.includes("Alpha line. from editor") && facts.text.includes("Gamma line. typed") ? facts : null
    }, 8000)
    await sleep(SLOW_MS)
    const bothEditor = await editorText(page)
    const bothSource = await sourceFacts(page)
    add(
      "Side by side: text typed in the source (with a trailing space), then an edit in the editor pane: the source and the editor hold both edits, and nothing is lost",
      beforeEditorEdit?.text.endsWith("Gamma line. typed ") === true &&
        both !== null &&
        bothEditor.includes("Alpha line. from editor") &&
        bothEditor.includes("Gamma line. typed") &&
        bothSource?.text.includes("Alpha line. from editor") === true &&
        bothSource.text.includes("Gamma line. typed"),
      `before ${JSON.stringify(beforeEditorEdit?.text)}, source ${JSON.stringify(bothSource?.text)}, editor ${JSON.stringify(bothEditor)}`,
    )

    // 7. A mode switch rewrites: the standard form shows in the source after
    // Editor and back.
    await newDocument(page, "Switch Rewrite")
    await setMode(page, "Source")
    await page.locator(".x-source .cm-content").click()
    await page.keyboard.type("+   plus item")
    await sleep(SLOW_MS)
    await setMode(page, "Editor")
    const itemInEditor = await waitUntil(async () => ((await page.locator("#editor-root .ProseMirror li", { hasText: "plus item" }).count()) > 0 ? true : null), 5000)
    await setMode(page, "Source")
    const standard = await sourceFacts(page)
    add(
      "A switch to Editor and back to Source shows the standard form \"* plus item\"",
      itemInEditor === true && standard?.text.trimEnd() === "* plus item",
      `item in the editor ${itemInEditor}, source ${JSON.stringify(standard?.text)}`,
    )


    // ---- Part 2: the caret and the scroll stay when the mode changes ----

    const longDoc = longMarkdown(60)
    await importMarkdown(page, "long-document.md", longDoc, "w4800")
    const directions = [
      { from: "editor", to: "source", pane: "editor" },
      { from: "source", to: "editor", pane: "source" },
      { from: "editor", to: "side", pane: "editor" },
      { from: "side", to: "editor", pane: "editor" },
      { from: "side", to: "editor", pane: "source" },
      { from: "source", to: "side", pane: "source" },
      { from: "side", to: "source", pane: "source" },
      { from: "side", to: "source", pane: "editor" },
    ]
    const places = [
      { name: "the middle", word: "w4801", offset: 3, align: "center" },
      { name: "near the end", word: "w9561", offset: 2, align: "end" },
    ]
    const directionResults = []
    for (const place of places) {
      for (const direction of directions) {
        const result = await switchCase(page, { ...direction, word: place.word, offset: place.offset, align: place.align })
        result.place = place.name
        result.problems = judgeSwitch(result)
        directionResults.push(result)
        console.log(`  ${result.problems.length === 0 ? "ok  " : "BAD "} ${place.name}: ${describeSwitch(result)}${result.problems.length ? ` PROBLEMS ${JSON.stringify(result.problems)}` : ""}`)
      }
    }
    await page.screenshot({ path: path.join(outDir, "switch-last-chromium.png") })
    const summary = (from, to) => directionResults.filter((entry) => entry.from === from && entry.to === to)
    for (const [from, to, label] of [
      ["editor", "source", "Editor to Source"],
      ["source", "editor", "Source to Editor"],
      ["editor", "side", "Editor to Side by side"],
      ["side", "editor", "Side by side to Editor (the caret in the editor pane or in the source pane)"],
      ["source", "side", "Source to Side by side"],
      ["side", "source", "Side by side to Source (the caret in the source pane or in the editor pane)"],
    ]) {
      const entries = summary(from, to)
      const worst = Math.max(0, ...entries.flatMap((entry) => Object.entries(entry.after).map(([name, facts]) => Math.abs((facts.caret?.y ?? 0) - Math.max(entry.regions[name]?.top ?? 0, Math.min((entry.regions[name]?.bottom ?? 1e9) - 24, entry.before?.y ?? 0))))))
      add(
        `${label}: with the caret in the middle and near the end of a long document, the caret keeps the text around it and its height on the screen (within 5 px) in every pane that shows it`,
        entries.length >= 2 && entries.every((entry) => entry.problems.length === 0),
        `${entries.length} cases, largest caret height change ${worst.toFixed(1)} px, problems ${JSON.stringify(entries.flatMap((entry) => entry.problems))}`,
      )
    }

    // The caret is out of sight: the line at the top stays at its height.
    const offscreen = []
    for (const direction of [
      { from: "editor", to: "source", pane: "editor" },
      { from: "source", to: "editor", pane: "source" },
      { from: "editor", to: "side", pane: "editor" },
      { from: "source", to: "side", pane: "source" },
    ]) {
      const result = await switchCase(page, { ...direction, word: "w4801", offset: 3, offscreen: true })
      result.problems = judgeSwitch(result)
      offscreen.push(result)
      console.log(`  ${result.problems.length === 0 ? "ok  " : "BAD "} ${describeSwitch(result)}${result.problems.length ? ` PROBLEMS ${JSON.stringify(result.problems)}` : ""}`)
    }
    add(
      "With the caret out of sight, a switch keeps the word at the top of the screen at its height (within 5 px): Editor to Source, Source to Editor, Editor to Side by side, Source to Side by side",
      offscreen.every((entry) => entry.problems.length === 0),
      JSON.stringify(offscreen.map((entry) => ({ case: `${entry.from}->${entry.to}`, word: entry.top?.word, y: entry.top?.y, problems: entry.problems }))),
    )

    // A selection stays a selection.
    await setMode(page, "Editor")
    await placeInEditor(page, "w4801", 0)
    await page.keyboard.down("Shift")
    for (let i = 0; i < 11; i += 1) await page.keyboard.press("ArrowRight")
    await page.keyboard.up("Shift")
    await sleep(200)
    const selectedBefore = await editorCaret(page)
    await setMode(page, "Source")
    const selectedInSource = await sourceCaret(page)
    await setMode(page, "Editor")
    const selectedAfter = await editorCaret(page, true)
    add(
      "A selection of two words stays a selection of the same text through Editor, Source, and Editor",
      selectedBefore?.selected === "w4801 w4802" && selectedInSource?.selected === "w4801 w4802" && selectedAfter?.selected === "w4801 w4802",
      `editor ${JSON.stringify(selectedBefore?.selected)}, source ${JSON.stringify(selectedInSource?.selected)}, editor again ${JSON.stringify(selectedAfter?.selected)}`,
    )

    // The time of one switch at 1,000, 5,000, and 10,000 lines. Above
    // 150,000 characters of source (`PARSE_LIMIT_CHARS`), Source to Editor
    // uses the ratio of the places in the text, so the 10,000 lines (about
    // 184,000 characters) show the fallback and how near it lands.
    const switchMeasures = {}
    for (const lines of [1000, 5000, 10000]) {
      const sections = Math.round(lines / 4)
      let n = 1
      const body = Array.from({ length: sections }, (_, section) => `## Section ${section + 1}\n\n${Array.from({ length: 8 }, () => `w${String(n++).padStart(5, "0")}`).join(" ")}`).join("\n\n")
      const lastWord = `w${String(n - 1).padStart(5, "0")}`
      const wordCount = n - 1
      await setMode(page, "Editor")
      await importMarkdown(page, `switch-${lines}.md`, `${body}\n`, lastWord)
      const middle = Math.round(wordCount / 2)
      const middleWord = `w${String(middle).padStart(5, "0")}`
      const samples = { toSource: [], toEditor: [] }
      let landedDistance = null
      let sourceChars = 0
      for (let round = 0; round < 3; round += 1) {
        await setMode(page, "Editor")
        await placeInEditor(page, middleWord, 2)
        const toSource = await page.evaluate(() => {
          const started = performance.now()
          document.querySelector('.x-view-switch [aria-label="Source"]').click()
          return { total: performance.now() - started, map: Number(document.querySelector("#source-root").dataset["switchMs"]) }
        })
        await sleep(700)
        sourceChars = (await sourceFacts(page)).text.length
        const toEditor = await page.evaluate(() => {
          const started = performance.now()
          document.querySelector('.x-view-switch [aria-label="Editor"]').click()
          return { total: performance.now() - started, map: Number(document.querySelector("#source-root").dataset["switchMs"]) }
        })
        await sleep(700)
        samples.toSource.push(toSource)
        samples.toEditor.push(toEditor)
        const landed = await page.evaluate(() => {
          const selection = getSelection()
          const text = selection?.focusNode?.textContent ?? ""
          const offset = selection?.focusOffset ?? 0
          // The word that holds the caret, or the word before it.
          for (const match of text.matchAll(/w(\d{5})/g)) {
            if (match.index !== undefined && match.index <= offset && offset <= match.index + 6) return Number(match[1])
          }
          return null
        })
        landedDistance = landed === null ? null : Math.abs(landed - middle)
      }
      switchMeasures[lines] = {
        sourceChars,
        toSourceMapMs: median(samples.toSource.map((entry) => entry.map)),
        toSourceTotalMs: median(samples.toSource.map((entry) => entry.total)),
        toEditorMapMs: median(samples.toEditor.map((entry) => entry.map)),
        toEditorTotalMs: median(samples.toEditor.map((entry) => entry.total)),
        landedWordsAway: landedDistance,
        words: wordCount,
      }
    }
    console.log(`MEASURE switch of the mode: ${JSON.stringify(switchMeasures)}`)
    add(
      "One switch of the mode costs a median under 300 ms for the map and under 1,500 ms in all, at 1,000, 5,000, and 10,000 lines (3 samples in each direction). At 10,000 lines (over the 150,000 characters of the parse limit), Source to Editor lands within 1% of the words of the document",
      Object.values(switchMeasures).every((entry) => entry.toSourceTotalMs !== null) &&
        Object.values(switchMeasures).every((entry) => entry.toSourceMapMs < 300 && entry.toEditorMapMs < 300 && entry.toSourceTotalMs < 1500 && entry.toEditorTotalMs < 1500) &&
        (switchMeasures[10000]?.landedWordsAway ?? 1e9) <= (switchMeasures[10000]?.words ?? 0) * 0.01 &&
        (switchMeasures[5000]?.landedWordsAway ?? 1e9) <= 1,
      JSON.stringify(switchMeasures),
    )

    // ---- Part 3: the hard cases ----

    const HARD = [
      "---",
      "title: Hard Cases",
      "tags: alpha, beta",
      "---",
      "",
      "# Hard cases",
      "",
      "Intro paragraph alpha beta.",
      "",
      "| Name | Value |",
      "| --- | --- |",
      "| first cell | second cell |",
      "| third cell | fourth cell |",
      "",
      "<details open>",
      "<summary>Toggle title here</summary>",
      "",
      "Toggle body words here.",
      "",
      "</details>",
      "",
      'Colored <span style="color: red">red words</span> and plain tail.',
      "",
      "```js",
      "const first = 1;",
      "const second = 2;",
      "```",
      "",
      "* tight one",
      "* tight two",
      "* tight three",
      "",
      "* [ ] task alpha",
      "* [x] task beta",
      "",
      "after everything",
      "",
    ].join("\n")
    await setMode(page, "Editor")
    await importMarkdown(page, "hard-cases.md", HARD, "after everything")
    // A toggle opens closed on load. Cmd+Enter in its title opens it.
    await placeInEditor(page, "Toggle title here", 3)
    await page.keyboard.press(`${MOD}+Enter`)
    await sleep(300)
    const toggleBodyShown = await page.evaluate(() => {
      const walker = document.createTreeWalker(document.querySelector("#editor-root .ProseMirror"), NodeFilter.SHOW_TEXT)
      while (walker.nextNode()) {
        const node = walker.currentNode
        if ((node.textContent ?? "").includes("Toggle body words here.")) return node.parentElement.getBoundingClientRect().height > 0
      }
      return false
    })
    console.log(`Toggle body shown after Cmd+Enter: ${toggleBodyShown}`)
    await setMode(page, "Source")
    const hardSourceStart = (await sourceFacts(page))?.text ?? ""
    await setMode(page, "Editor")

    // Editor to Source and back, with the caret in each hard place.
    const editorCases = [
      { name: "a heading", needle: "Hard cases", offset: 4, srcBefore: "# Hard", srcAfter: " ca" },
      { name: "a table header cell", needle: "Value", offset: 2, srcBefore: "| Va", srcAfter: "lue" },
      { name: "a table body cell", needle: "second cell", offset: 3, srcBefore: "| first cell | sec", srcAfter: "ond" },
      { name: "the title of a toggle", needle: "Toggle title here", offset: 7, srcBefore: "<summary>Toggle ", srcAfter: "tit" },
      { name: "the body of a toggle", needle: "Toggle body words here.", offset: 7, srcBefore: "Toggle ", srcAfter: "bod" },
      { name: "coloured text", needle: "red words", offset: 3, srcBefore: '<span style="color: red">red', srcAfter: " wo" },
      { name: "text after a colour span", needle: " and plain tail.", offset: 6, srcBefore: "</span> and p", srcAfter: "lai" },
      { name: "a tight list item", needle: "tight two", offset: 6, srcBefore: "* tight ", srcAfter: "two" },
      { name: "a task item", needle: "task beta", offset: 5, srcBefore: "* [x] task ", srcAfter: "bet" },
      { name: "a code line", needle: "const second = 2;", offset: 6, srcBefore: "const ", srcAfter: "sec", code: true },
    ]
    const editorCaseResults = []
    for (const entry of editorCases) {
      await setMode(page, "Editor")
      if (entry.code) await placeInEditorCode(page, entry.needle, entry.offset)
      else await placeInEditor(page, entry.needle, entry.offset)
      const before = entry.code ? await editorCodeCaret(page) : await editorCaret(page)
      await clickMode(page, "source")
      const inSource = await sourceCaret(page)
      const sourceOk = inSource !== null && (await sourceFacts(page))?.text.slice(0, inSource.head).endsWith(entry.srcBefore) === true && (await sourceFacts(page))?.text.slice(inSource.head).startsWith(entry.srcAfter) === true
      await clickMode(page, "editor")
      const back = entry.code ? await editorCodeCaret(page) : await editorCaret(page, true)
      editorCaseResults.push({ name: entry.name, sourceOk, sourceLine: inSource?.line, roundTrip: sameAround(before, back), before: before && [before.beforeTail, before.afterHead], back: back && [back.beforeTail, back.afterHead] })
    }
    await setMode(page, "Source")
    const hardSourceEnd = (await sourceFacts(page))?.text ?? ""
    await setMode(page, "Editor")
    add(
      `Editor to Source and back keeps the caret in ${editorCases.map((entry) => entry.name).join(", ")}, and the source text does not change`,
      editorCaseResults.every((entry) => entry.sourceOk && entry.roundTrip) && hardSourceEnd === hardSourceStart,
      JSON.stringify({ sourceSame: hardSourceEnd === hardSourceStart, cases: editorCaseResults.filter((entry) => !entry.sourceOk || !entry.roundTrip) }),
    )

    // Source to Editor, with the caret in places that have no text of their own.
    const sourceCases = [
      { name: "a table cell", at: { needle: "second cell", offset: 3 }, around: ["sec", "ond"] },
      { name: "a table row start (before the first pipe)", at: { needle: "| first cell", offset: 0 }, around: ["", "fir"] },
      { name: "the delimiter row of the table", at: { needle: "| -", offset: 3 }, around: ["lue", ""] },
      { name: "the start of a bullet line", at: { needle: "* tight one", offset: 0 }, around: ["", "tig"] },
      { name: "the bullet mark of a bullet line", at: { needle: "* tight one", offset: 1 }, around: ["", "tig"] },
      { name: "inside the open tag of a colour span", at: { needle: 'style="color', offset: 3 }, around: ["ed ", "red"] },
      { name: "inside the closing tag of a colour span", at: { needle: "</span>", offset: 3 }, around: ["rds", " an"] },
      { name: "a blank line between blocks", at: { after: "Intro paragraph alpha beta.\n", offset: 0 }, around: ["", "Nam"] },
      { name: "the front matter", at: { needle: "title: Hard Cases", offset: 8 }, around: ["", "Har"] },
      { name: "the front matter fence line", at: { needle: "tags: alpha", offset: 0 }, around: ["", "Har"] },
      { name: "an opening fence line", at: { needle: "```js", offset: 2 }, around: ["", "con"], code: true },
      { name: "a line of code", at: { needle: "const second", offset: 5 }, around: ["nst", " se"], code: true },
    ]
    const sourceCaseResults = []
    for (const entry of sourceCases) {
      await setMode(page, "Source")
      const placed = await placeInSourceAt(page, entry.at)
      await clickMode(page, "editor")
      const caret = entry.code ? await editorCodeCaret(page) : await editorCaret(page, true)
      const aroundOk = !entry.around || (caret !== null && caret.beforeTail === entry.around[0] && caret.afterHead === entry.around[1])
      const tagOk = !entry.tag || (caret !== null && entry.tag.includes(caret.tag ?? ""))
      sourceCaseResults.push({ name: entry.name, placed, ok: placed && aroundOk && tagOk, caret: caret && [caret.beforeTail, caret.afterHead, caret.tag] })
    }
    add(
      `Source to Editor puts the caret on the nearest text for ${sourceCases.map((entry) => entry.name).join(", ")}`,
      sourceCaseResults.every((entry) => entry.ok),
      JSON.stringify(sourceCaseResults.filter((entry) => !entry.ok).concat([{ count: sourceCaseResults.length }])),
    )

    // A caret on the first line of the toggle in the source.
    await setMode(page, "Source")
    const toggleCases = [
      { name: "inside the <details> tag", at: { needle: "<details>", offset: 3 }, around: ["", "Tog"] },
      { name: "at the start of the <details> line", at: { needle: "<details>", offset: 0 }, around: ["", "Tog"] },
      { name: "inside the <summary> tag", at: { needle: "<summary>", offset: 4 }, around: ["", "Tog"] },
      { name: "inside the </summary> tag", at: { needle: "</summary>", offset: 3 }, around: ["ere", ""] },
      { name: "inside the </details> tag", at: { needle: "</details>", offset: 3 }, around: ["re.", ""] },
    ]
    const toggleResults = []
    for (const entry of toggleCases) {
      await setMode(page, "Source")
      const placed = await placeInSourceAt(page, entry.at)
      await clickMode(page, "editor")
      const caret = await editorCaret(page, true)
      toggleResults.push({ name: entry.name, placed, ok: placed && caret !== null && caret.beforeTail === entry.around[0] && caret.afterHead === entry.around[1], caret: caret && [caret.beforeTail, caret.afterHead, caret.ownerText] })
    }
    add(
      "Source to Editor with the caret on a tag of a toggle (<details>, <summary>, </summary>, </details>) puts the caret on the nearest text of the toggle: the start of the title or the end of the title or the body",
      toggleResults.every((entry) => entry.ok),
      JSON.stringify(toggleResults),
    )

    // Side by side with the hard cases: the caret in both panes.
    const sideResults = []
    for (const entry of [editorCases[2], editorCases[3], editorCases[5], editorCases[7]]) {
      await setMode(page, "Editor")
      await placeInEditor(page, entry.needle, entry.offset)
      const before = await editorCaret(page)
      await clickMode(page, "side")
      const sourceSide = await sourceFacts(page)
      const sourceOk = sourceSide !== null && sourceSide.text.slice(0, sourceSide.head).endsWith(entry.srcBefore) && sourceSide.text.slice(sourceSide.head).startsWith(entry.srcAfter)
      const editorSide = await editorCaret(page, true)
      await clickMode(page, "editor")
      const back = await editorCaret(page, true)
      sideResults.push({ name: entry.name, sourceOk, editorSame: sameAround(before, editorSide), backSame: sameAround(before, back) })
    }
    add(
      "Editor to Side by side shows the caret in both panes (the editor pane keeps it, the source pane gets it), and Editor again keeps it: a table cell, a toggle title, coloured text, a list item",
      sideResults.every((entry) => entry.sourceOk && entry.editorSame && entry.backSame),
      JSON.stringify(sideResults),
    )

    // The empty paragraphs that only the editor has.
    await setMode(page, "Editor")
    await placeInEditor(page, "Intro paragraph alpha beta.", 27)
    await page.keyboard.press("Enter")
    await page.keyboard.press("Enter")
    await sleep(300)
    const emptyBefore = await editor(page).evaluate((dom) => [...dom.querySelectorAll(":scope > p")].filter((p) => (p.textContent ?? "").replace(/\u200b/g, "").trim() === "").length)
    const emptyCaret = await editorCaret(page)
    await clickMode(page, "source")
    const emptySource = await sourceCaret(page)
    await clickMode(page, "editor")
    const emptyBack = await editorCaret(page, true)
    const emptyAfter = await editor(page).evaluate((dom) => [...dom.querySelectorAll(":scope > p")].filter((p) => (p.textContent ?? "").replace(/\u200b/g, "").trim() === "").length)
    add(
      "With empty paragraphs that only the editor has, Editor to Source puts the caret on the text next to them, Source to Editor puts it on the next block, and the empty paragraphs stay",
      emptyBefore >= 2 && emptyAfter === emptyBefore && emptySource !== null && /Intro paragraph alpha beta\.|^\s*$|^\|/.test(emptySource.line ?? "x") && emptyBack !== null && emptyBack.hidden === false,
      JSON.stringify({ emptyBefore, emptyAfter, emptyCaret: emptyCaret && [emptyCaret.beforeTail, emptyCaret.afterHead, emptyCaret.tag], sourceLine: emptySource?.line, back: emptyBack && [emptyBack.beforeTail, emptyBack.afterHead, emptyBack.tag, emptyBack.ownerText] }),
    )

    // A folded block.
    await newDocument(page, "Fold Switch")
    await setMode(page, "Source")
    await page.locator(".x-source .cm-content").click()
    await page.keyboard.press(`${MOD}+a`)
    await page.keyboard.insertText("# Big\n\nbody under big here\n\n# Next\n\nnext body here\n")
    await waitUntil(async () => ((await editorText(page)).includes("next body here") ? true : null), 8000)
    await setMode(page, "Editor")
    const folded = await runPalette(page, "Fold all headings")
    const hiddenBefore = await page.evaluate(() => [...document.querySelectorAll("#editor-root .ProseMirror .x-fold-hidden")].map((element) => element.textContent))
    await setMode(page, "Source")
    await placeInSourceAt(page, { needle: "body under big here", offset: 5 })
    await clickMode(page, "editor")
    const foldCaret = await editorCaret(page, true)
    const hiddenAfter = await page.evaluate(() => [...document.querySelectorAll("#editor-root .ProseMirror .x-fold-hidden")].map((element) => element.textContent))
    add(
      "Source to Editor with the caret in a block that a fold hides opens the fold, and the caret is in that block",
      folded && hiddenBefore.some((text) => text?.includes("body under big here")) && !hiddenAfter.some((text) => text?.includes("body under big here")) && foldCaret?.beforeTail === "dy " && foldCaret?.afterHead === "und" && foldCaret?.hidden === false,
      JSON.stringify({ folded, hiddenBefore, hiddenAfter, caret: foldCaret && [foldCaret.beforeTail, foldCaret.afterHead, foldCaret.hidden] }),
    )

    add("No console error in the Chromium page", consoleErrors.length === 0, JSON.stringify(consoleErrors))
    await context.close()

    // ---- Part 4: the iPad web app over https in WebKit ----

    const webkitBrowser = await webkit.launch()
    browsers.push(webkitBrowser)
    const ipad = await webkitBrowser.newContext({ ...devices[DEVICE], ignoreHTTPSErrors: true })
    const ipadPage = await ipad.newPage()
    const ipadErrors = []
    const ipadFailed = []
    ipadPage.on("console", (message) => {
      if (message.type() === "error") ipadErrors.push(message.text())
    })
    ipadPage.on("pageerror", (error) => ipadErrors.push(String(error)))
    ipadPage.on("response", (response) => {
      if (response.status() >= 400) ipadFailed.push(`${response.status()} ${new URL(response.url()).pathname}`)
    })
    await ipadPage.goto(`${webOrigin}/`, { timeout: TIMEOUT_MS })
    await ipadPage.waitForSelector(".milkdown .ProseMirror", { timeout: TIMEOUT_MS })
    await ipadPage.waitForFunction(() => document.querySelector(".x-connection-label")?.textContent === "Synced", undefined, { timeout: TIMEOUT_MS })
    await newDocument(ipadPage, "iPad Slow Space", { tap: true })
    await ipadPage.getByRole("radio", { name: "Source" }).tap()
    await waitForMode(ipadPage, "source")
    await ipadPage.locator(".x-source .cm-content").tap()
    await ipadPage.keyboard.type("ipad hello ")
    await sleep(SLOW_MS)
    const ipadAfterPause = await sourceFacts(ipadPage)
    await ipadPage.keyboard.type("world")
    await sleep(SLOW_MS)
    const ipadAfterWord = await sourceFacts(ipadPage)
    await ipadPage.screenshot({ path: path.join(outDir, "source-slow-space-ipad.png") })
    add(
      `WebKit, "${DEVICE}" over https: type "ipad hello ", wait 800 ms, type "world": the source reads "ipad hello world" and the space stays at the pause`,
      ipadAfterPause?.text === "ipad hello " && ipadAfterWord?.text === "ipad hello world",
      `after the pause ${JSON.stringify(ipadAfterPause?.text)}, after the word ${JSON.stringify(ipadAfterWord?.text)}`,
    )

    await ipadPage.getByRole("radio", { name: "Editor" }).tap()
    await waitForMode(ipadPage, "editor")
    await importMarkdown(ipadPage, "ipad-long.md", longMarkdown(40), "w3200")
    const ipadResults = []
    for (const direction of [
      { from: "editor", to: "source", pane: "editor" },
      { from: "source", to: "editor", pane: "source" },
      { from: "editor", to: "side", pane: "editor" },
      { from: "side", to: "editor", pane: "source" },
    ]) {
      const result = await switchCase(ipadPage, { ...direction, word: "w1601", offset: 3, align: "center" })
      result.problems = judgeSwitch(result)
      ipadResults.push(result)
      console.log(`  ${result.problems.length === 0 ? "ok  " : "BAD "} iPad: ${describeSwitch(result)}${result.problems.length ? ` PROBLEMS ${JSON.stringify(result.problems)}` : ""}`)
    }
    await ipadPage.screenshot({ path: path.join(outDir, "switch-last-ipad.png") })
    add(
      `WebKit, "${DEVICE}": Editor to Source, Source to Editor, Editor to Side by side, and Side by side to Editor keep the caret text and its height (within 5 px) in a long document`,
      ipadResults.every((entry) => entry.problems.length === 0),
      JSON.stringify(ipadResults.map((entry) => ({ case: `${entry.from}->${entry.to}`, problems: entry.problems }))),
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
