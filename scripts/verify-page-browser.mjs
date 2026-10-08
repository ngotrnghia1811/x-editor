#!/usr/bin/env node
// Unit 30A: a real browser check of the list markers, the "-" and "+"
// buttons of Page setup, and the options of the indent guides, in the plain
// web build, with no Electron and no hub. It builds the editor and serves
// the build with `vite preview` on a free loopback port (never 17017 or
// 17018).
// Chromium rows: the place of each marker (the dot, the number, the
// checkbox, the toggle arrow, and the fold arrows) on its first line and
// its gap to the text, at font sizes 12 to 24 px and line spacings 1.00 to
// 2.40, in all 14 themes; the guides below the parent markers; the "-" and
// "+" buttons of each slider (one step, off at the ends, the keyboard);
// each guide mode; each guide option in the editor, the code block, and
// the Markdown source; Reset all; a stored text of Unit 28C; and no
// console error.
// Unit 30C rows in Chromium: the Color theme, the Text font, and the Code
// font of Page setup (the three lists, the computed fonts and colours of
// the text, the heading, the title, the code block, the block numbers, and
// the Markdown source, the note in the place of the toolbar theme list, the
// hint of the theme picker, a reload, the fallback to the theme: line, the
// print sheet, and Reset all).
// WebKit rows, iPad Pro 11 profile: the markers at the default and at the
// largest setup, the grid mode, the three lists of Unit 30C, and no console
// error.
//
// The measures: the centre of a dot against the middle of the x-height of
// the first line (the baseline less half the x-height, from the metrics of
// the font), the baseline of a number against the baseline of the text,
// and the centre of a checkbox or an arrow against the middle of the line
// box. The gap is the space from the right end of the ink of the marker to
// the left edge of the first character.
//
// Usage: node scripts/verify-page-browser.mjs [--skip-build] [--out <dir>]
// Prints one line per check, MEASURE lines, and a RESULT line. Exit code 1
// on a failure.
import { spawn, spawnSync } from "node:child_process"
import { mkdir, mkdtemp } from "node:fs/promises"
import net from "node:net"
import os from "node:os"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { chromium, devices, webkit } from "playwright"

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const REPO_ROOT = path.resolve(__dirname, "..")
const EDITOR_DIR = path.join(REPO_ROOT, "packages/editor")
const TIMEOUT_MS = 20000
const REAL_PORTS = new Set([17017, 17018])
const MOD = process.platform === "darwin" ? "Meta" : "Control"
// The gap of `style.css` (`--x-marker-gap`), in em of the text font.
const GAP_EM = 0.3

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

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

const DOC_MD = [
  "# Heading one",
  "",
  "plain paragraph text here",
  "",
  "- bullet one text",
  "- bullet two",
  "    - nested bullet xx",
  "        - deep bullet",
  "",
  "1. ordered one",
  "2. ordered two",
  "    1. nested ordered",
  "",
  "- [ ] task open",
  "    - [x] task done",
  "",
  "<details>",
  "<summary>Toggle title</summary>",
  "",
  "body line",
  "",
  "</details>",
  "",
  "> quote line",
  "",
  "```js",
  "function a() {",
  "    if (x) {",
  "        y()",
  "    }",
  "}",
  "```",
  "",
].join("\n")

function editor(page) {
  return page.locator("#editor-root .milkdown .ProseMirror").first()
}

async function importDocument(page, name, markdown) {
  const before = await page.evaluate(() => new URL(location.href).searchParams.get("room"))
  await page.locator(".x-file-transfer-input").setInputFiles({ name, mimeType: "text/markdown", buffer: Buffer.from(markdown) })
  await page.waitForFunction((previous) => new URL(location.href).searchParams.get("room") !== previous, before, { timeout: TIMEOUT_MS })
  await editor(page).waitFor({ timeout: TIMEOUT_MS })
  await page.locator("#editor-root .x-toggle").waitFor({ timeout: TIMEOUT_MS })
  await sleep(500)
}

// Opens or closes the toggle with a press on its arrow.
async function setToggle(page, open) {
  const state = await page.locator("#editor-root .x-toggle").getAttribute("data-x-fold")
  if ((state === "open") === open) return
  const point = await page.locator("#editor-root .x-toggle-title").evaluate((title) => {
    const rect = title.getBoundingClientRect()
    return { x: rect.left - 10, y: rect.top + 12 }
  })
  await page.mouse.click(point.x, point.y)
  await sleep(300)
}

async function runPalette(page, text) {
  await editor(page).click({ position: { x: 300, y: 10 } }).catch(() => {})
  await page.keyboard.press(`${MOD}+Shift+p`)
  await page.locator(".x-palette-backdrop:not([hidden])").waitFor({ timeout: 5000 })
  await page.locator(".x-palette-input").fill(`>${text}`)
  await sleep(200)
  const rows = await page.evaluate(() => [...document.querySelectorAll(".x-palette-option")].map((row) => row.querySelector(".x-palette-option-label")?.textContent ?? ""))
  const index = rows.indexOf(text)
  if (index < 0) {
    await page.keyboard.press("Escape")
    return false
  }
  await page.locator(".x-palette-option").nth(index).click()
  await sleep(250)
  return true
}

async function openPageSetup(page) {
  await runPalette(page, "Open page setup")
  await page.locator(".x-settings-panel[data-section='page-setup']").waitFor({ state: "visible", timeout: 5000 })
}

async function closeSettings(page) {
  if (await page.locator(".x-settings-backdrop").isVisible()) await page.locator(".x-settings-close").click()
  await sleep(150)
}

// Runs in the page: one row for each marker of the open document.
function measureMarkers(gapEm) {
  const root = document.querySelector("#editor-root .ProseMirror")
  const canvas = document.createElement("canvas").getContext("2d")
  const round = (value) => Math.round(value * 100) / 100
  // The width of one space of the font of `element`, from the page itself.
  function spaceOf(element) {
    const style = getComputedStyle(element)
    const probe = document.createElement("span")
    probe.style.cssText = `position:fixed;visibility:hidden;white-space:pre;font:${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily};letter-spacing:${style.letterSpacing}`
    probe.textContent = " ".repeat(10)
    document.body.append(probe)
    const width = probe.getBoundingClientRect().width / 10
    probe.remove()
    return width
  }
  // The first line of a block: the left edge of the first character, the
  // baseline, the middle of the x-height, and the middle of the line box.
  function firstLine(block) {
    const walker = document.createTreeWalker(block, NodeFilter.SHOW_TEXT)
    let text = walker.nextNode()
    while (text && text.textContent.trim() === "") text = walker.nextNode()
    if (!text) return null
    const range = document.createRange()
    range.setStart(text, 0)
    range.setEnd(text, 1)
    const rect = range.getBoundingClientRect()
    const host = text.parentElement
    const hostStyle = getComputedStyle(host)
    canvas.font = `${hostStyle.fontStyle} ${hostStyle.fontWeight} ${hostStyle.fontSize} ${hostStyle.fontFamily}`
    const metrics = canvas.measureText("x")
    const scale = rect.height / (metrics.fontBoundingBoxAscent + metrics.fontBoundingBoxDescent)
    const baseline = rect.top + metrics.fontBoundingBoxAscent * scale
    const style = getComputedStyle(block)
    const top = block.getBoundingClientRect().top + Number.parseFloat(style.paddingTop) + Number.parseFloat(style.borderTopWidth)
    const lineHeight = style.lineHeight === "normal" ? rect.height : Number.parseFloat(style.lineHeight)
    return {
      left: rect.left,
      baseline,
      xMiddle: baseline - (metrics.actualBoundingBoxAscent * scale) / 2,
      lineMiddle: top + lineHeight / 2,
      fontSize: Number.parseFloat(hostStyle.fontSize),
      space: spaceOf(host),
    }
  }
  const rows = []
  const push = (row, line) => rows.push({ ...row, dy: round(row.dy), gap: row.gap === null ? null : round(row.gap), want: round(gapEm * line.fontSize), space: round(line.space) })
  for (const item of root.querySelectorAll(".milkdown-list-item-block > .list-item")) {
    if (item.getBoundingClientRect().height === 0) continue
    const label = item.querySelector(":scope > .label-wrapper > .label")
    const paragraph = item.querySelector(":scope > .children > .content-dom > p")
    const line = paragraph ? firstLine(paragraph) : null
    if (!label || !line) continue
    let depth = -1
    for (let node = item; node && node !== root; node = node.parentElement) if (node.matches(".milkdown-list-item-block")) depth += 1
    const svg = label.querySelector("svg")
    if (label.classList.contains("ordered")) {
      const marker = firstLine(label)
      const range = document.createRange()
      range.selectNodeContents(label)
      push({ kind: "number", depth, text: paragraph.textContent, dy: marker.baseline - line.baseline, gap: line.left - range.getBoundingClientRect().right }, line)
    } else if (svg) {
      const box = svg.getBoundingClientRect()
      const unit = box.width / 24
      const bullet = label.classList.contains("bullet")
      const centre = box.top + box.height / 2
      push({ kind: bullet ? "dot" : "checkbox", depth, text: paragraph.textContent, dy: centre - (bullet ? line.xMiddle : line.lineMiddle), gap: line.left - (box.left + (bullet ? 15 : 21) * unit) }, line)
    }
  }
  // An arrow is the `::before` of its owner: the centre of its box against
  // the middle of the first line box of the text.
  function arrow(kind, owner, textBlock, withGap) {
    const style = getComputedStyle(owner, "::before")
    if (style.content === "none") return
    const box = owner.getBoundingClientRect()
    const centre = box.top + Number.parseFloat(style.top) + Number.parseFloat(style.height) / 2
    const line = firstLine(textBlock)
    // The ink of the chevron ends 1.1 px inside the right edge of the box
    // (`folding.css`), open or closed.
    const inkRight = box.left + Number.parseFloat(style.left) + Number.parseFloat(style.width) - 1.1
    push({ kind, depth: 0, text: textBlock.textContent.slice(0, 20), dy: centre - line.lineMiddle, gap: withGap ? line.left - inkRight : null }, line)
  }
  const toggle = root.querySelector(".x-toggle")
  if (toggle) arrow(`toggle arrow (${toggle.getAttribute("data-x-fold")})`, toggle.querySelector(".x-toggle-title"), toggle.querySelector(".x-toggle-title"), true)
  const heading = root.querySelector("h1.x-foldable")
  if (heading) arrow("heading fold arrow", heading, heading, false)
  const foldItem = root.querySelector(".milkdown-list-item-block.x-foldable")
  if (foldItem) arrow("list item fold arrow", foldItem, foldItem.querySelector("p"), false)
  return rows
}

// The rows that break a rule: a centre more than 1 px off, or a gap more
// than 0.6 px off `--x-marker-gap`.
function badRows(rows) {
  return rows.filter((row) => Math.abs(row.dy) > 1 || (row.gap !== null && Math.abs(row.gap - row.want) > 0.6))
}

function maxOf(rows, key) {
  return Math.max(...rows.filter((row) => row[key] !== null).map((row) => Math.abs(row[key])))
}

// Sets the font size and the line spacing the way `page-setup.ts` does
// for these two fields: the two theme properties on `<html>`, with no
// class. Null takes the value of the theme.
async function setSize(page, fontSize, lineSpacing) {
  await page.evaluate(
    ([size, spacing]) => {
      const style = document.documentElement.style
      if (size === null) style.removeProperty("--x-font-size")
      else style.setProperty("--x-font-size", `${size}px`)
      if (spacing === null) style.removeProperty("--x-line-height")
      else style.setProperty("--x-line-height", String(spacing))
    },
    [fontSize, lineSpacing],
  )
  await sleep(120)
}

// Runs in the page: the place of each guide of the rich editor, and of the
// marker or the arrow above it.
function guideFacts() {
  const root = document.querySelector("#editor-root .ProseMirror")
  const rootStyle = getComputedStyle(root)
  const column = root.getBoundingClientRect().left + Number.parseFloat(rootStyle.paddingLeft)
  const round = (value) => Math.round(value * 100) / 100
  const lineOf = (element, pseudo) => {
    const style = getComputedStyle(element, pseudo)
    if (style.content === "none" || style.display === "none") return null
    const width = Number.parseFloat(style.borderLeftWidth)
    return {
      x: round(element.getBoundingClientRect().left + Number.parseFloat(style.left) + Number.parseFloat(style.marginLeft) + width / 2 - column),
      width,
      style: style.borderLeftStyle,
      color: style.borderLeftColor,
    }
  }
  const lists = [...root.querySelectorAll(".content-dom > :is(ul, ol)")].map((list) => {
    const label = list.closest(".milkdown-list-item-block")?.querySelector(":scope > .list-item > .label-wrapper > .label")
    const svg = label?.querySelector("svg")
    let marker = null
    if (svg) {
      const box = svg.getBoundingClientRect()
      marker = box.left + box.width / 2 - column
    } else if (label) {
      const range = document.createRange()
      range.selectNodeContents(label)
      const box = range.getBoundingClientRect()
      marker = box.left + box.width / 2 - column
    }
    let depth = 0
    for (let node = list.parentElement; node && node !== root; node = node.parentElement) if (node.matches(".content-dom > :is(ul, ol), .x-toggle")) depth += 1
    return { kind: label?.classList.contains("ordered") ? "number" : label?.classList.contains("bullet") ? "dot" : "checkbox", depth, guide: lineOf(list, "::before"), marker: marker === null ? null : round(marker) }
  })
  const toggle = root.querySelector(".x-toggle")
  const title = toggle?.querySelector(".x-toggle-title")
  let arrowCentre = null
  if (title) {
    const style = getComputedStyle(title, "::before")
    arrowCentre = round(title.getBoundingClientRect().left + Number.parseFloat(style.left) + Number.parseFloat(style.width) - 6 - column)
  }
  // The left edge of the text of each list level, of the toggle body, and
  // of the quote, from the left edge of the text column.
  const textLeft = (element) => {
    const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT)
    const text = walker.nextNode()
    if (!text) return null
    const range = document.createRange()
    range.setStart(text, 0)
    range.setEnd(text, 1)
    return round(range.getBoundingClientRect().left - column)
  }
  const items = [...root.querySelectorAll(".milkdown-list-item-block > .list-item > .children > .content-dom > p")].map((paragraph) => ({ text: paragraph.textContent, left: textLeft(paragraph) }))
  const markerRight = [...root.querySelectorAll(".label-wrapper")].map((wrapper) => round(wrapper.getBoundingClientRect().right - column))
  const html = document.documentElement
  const before = getComputedStyle(root, "::before")
  const codeLine = document.querySelector("#editor-root .cm-line")
  return {
    classes: html.className,
    htmlStyle: html.getAttribute("style") ?? "",
    unit: Number.parseFloat(getComputedStyle(html).getPropertyValue("--x-guide-unit")) || null,
    sheet: document.getElementById("x-indent-guides-sheet")?.textContent ?? null,
    probes: document.querySelectorAll(".x-guide-probe").length,
    lists,
    toggle: toggle && toggle.getAttribute("data-x-fold") === "open" ? { guide: lineOf(toggle, "::after"), arrow: arrowCentre, body: textLeft(toggle.querySelector(":scope > p")) } : null,
    quote: textLeft(root.querySelector("blockquote")),
    items,
    markerRight,
    rulers: before.content === "none" ? null : { layers: (before.backgroundImage.match(/conic-gradient/g) ?? []).length, positions: before.backgroundPositionX, size: before.backgroundSize, repeat: before.backgroundRepeat, left: round(Number.parseFloat(before.left) - Number.parseFloat(rootStyle.paddingLeft)), height: round(Number.parseFloat(before.height)), rootHeight: round(root.getBoundingClientRect().height) },
    codeMarks: [...document.querySelectorAll("#editor-root .cm-line")].map((line) => line.querySelectorAll(".cm-x-indent-guide").length),
    codeMark: (() => {
      const mark = document.querySelector("#editor-root .cm-x-indent-guide")
      if (!mark) return null
      const style = getComputedStyle(mark)
      return { shadow: style.boxShadow, background: style.backgroundImage }
    })(),
    codeRulers: codeLine ? { image: (getComputedStyle(codeLine).backgroundImage.match(/conic-gradient/g) ?? []).length, size: getComputedStyle(codeLine).backgroundSize } : null,
  }
}

// Unit 30B: the space from the chevron of the fold arrow of each nested
// list item to the nearest guide of a list around it, in px. The chevron
// is 12 px wide in the centre of the arrow box, and its ink is 9.8 px wide
// (`folding.css`). A negative value means that they meet.
function arrowGuideGaps() {
  const lineX = (element, pseudo) => {
    const style = getComputedStyle(element, pseudo)
    if (style.content === "none" || style.display === "none") return null
    return element.getBoundingClientRect().left + Number.parseFloat(style.left) + Number.parseFloat(style.marginLeft) + Number.parseFloat(style.borderLeftWidth) / 2
  }
  return [...document.querySelectorAll("#editor-root :is(.milkdown-list-item-block, .x-toggle) .milkdown-list-item-block.x-foldable")].map((item) => {
    const style = getComputedStyle(item, "::before")
    const centre = item.getBoundingClientRect().left + Number.parseFloat(style.left) + Number.parseFloat(style.width) / 2
    const guides = []
    // The guide of each nested list (`::before`) and of each open toggle
    // (`::after`) around the item.
    for (let owner = item.parentElement?.closest("#editor-root :is(.content-dom > ul, .content-dom > ol, .x-toggle)"); owner; owner = owner.parentElement?.closest("#editor-root :is(.content-dom > ul, .content-dom > ol, .x-toggle)")) {
      const x = lineX(owner, owner.matches(".x-toggle") ? "::after" : "::before")
      if (x !== null) guides.push(x)
    }
    const gaps = guides.map((x) => Math.max(x - (centre + 4.9), centre - 4.9 - x))
    return { text: item.querySelector("p")?.textContent ?? "", gap: gaps.length === 0 ? null : Math.round(Math.min(...gaps) * 100) / 100 }
  })
}

// Unit 30B: the space from the left edge of the first letter of each line
// of text to the nearest page ruler, in px, in the rich editor and in the
// code block. A negative value means that a ruler touches the letter.
function rulerTextGaps() {
  const root = document.querySelector("#editor-root .ProseMirror")
  const before = getComputedStyle(root, "::before")
  const unit = Number.parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--x-guide-unit"))
  const lineWidth = Number.parseFloat(before.backgroundImage.match(/at ([\d.]+)px/)?.[1] ?? "1")
  const firstRuler = root.getBoundingClientRect().left + Number.parseFloat(before.left)
  const gapTo = (x, start, step, width) => {
    const index = Math.round((x - start) / step)
    let best = Infinity
    for (const k of [index - 1, index, index + 1]) {
      if (k < 0) continue
      const left = start + k * step
      best = Math.min(best, x >= left + width ? x - (left + width) : left >= x ? left - x : -1)
    }
    return Math.round(best * 100) / 100
  }
  const letterLeft = (element) => {
    const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT)
    for (let text = walker.nextNode(); text; text = walker.nextNode()) {
      const at = text.textContent.search(/\S/)
      if (at < 0) continue
      const range = document.createRange()
      range.setStart(text, at)
      range.setEnd(text, at + 1)
      return range.getBoundingClientRect().left
    }
    return null
  }
  const rows = []
  for (const block of root.querySelectorAll("p, h1, h2, h3, .x-toggle-title")) {
    if (block.closest(".x-fold-hidden") || block.getBoundingClientRect().height === 0) continue
    const x = letterLeft(block)
    if (x !== null) rows.push({ text: block.textContent.slice(0, 16), gap: gapTo(x, firstRuler, unit, lineWidth) })
  }
  for (const line of document.querySelectorAll("#editor-root .cm-line")) {
    const x = letterLeft(line)
    if (x === null) continue
    const style = getComputedStyle(line)
    const ch = (() => {
      const probe = document.createElement("span")
      probe.textContent = "0"
      line.appendChild(probe)
      const width = probe.getBoundingClientRect().width
      probe.remove()
      return width
    })()
    const step = Number.parseFloat(style.backgroundSize)
    const start = line.getBoundingClientRect().left + Number.parseFloat(style.paddingLeft) + Number.parseFloat(style.borderLeftWidth) - ch / 2
    rows.push({ text: line.textContent.slice(0, 16), gap: gapTo(x, start, step, lineWidth) })
  }
  return rows
}

const near = (a, b, tolerance = 1) => a !== null && b !== null && Math.abs(a - b) <= tolerance

// Unit 30C: the document of the Color theme, Text font, and Code font rows.
const FONTS_MD = ["---", "theme: default", "---", "", "# Fonts heading", "", "fonts paragraph text", "", "- fonts item", "", "```js", "const fonts = 1", "```", "", "<details>", "<summary>Fonts toggle</summary>", "", "fonts body", "", "</details>", ""].join("\n")

// Runs in the page: the computed fonts and colours of the parts that the
// Color theme, the Text font, and the Code font of Page setup reach, and the
// state of the theme list of the toolbar.
function themeChoiceFacts() {
  const facts = (selector) => {
    const element = document.querySelector(selector)
    if (!element) return null
    const style = getComputedStyle(element)
    return { font: style.fontFamily, color: style.color, background: style.backgroundColor }
  }
  const root = document.documentElement
  const select = document.querySelector(".x-toolbar-select[aria-label='Document theme']")
  const note = document.querySelector(".x-toolbar-note")
  return {
    theme: root.dataset.xTheme ?? null,
    colors: root.dataset.xColors ?? null,
    htmlFont: root.style.getPropertyValue("--x-font-family"),
    htmlCode: root.style.getPropertyValue("--x-font-family-code"),
    scheme: getComputedStyle(root).colorScheme,
    body: facts("body"),
    text: facts("#editor-root .milkdown .ProseMirror > p"),
    heading: facts("#editor-root .milkdown .ProseMirror > h1"),
    item: facts("#editor-root .milkdown .ProseMirror li p"),
    title: facts(".x-title-input"),
    code: facts("#editor-root .milkdown-code-block .cm-content"),
    codeNumbers: facts("#editor-root .milkdown-code-block .cm-lineNumbers"),
    gutter: facts(".x-block-gutter"),
    source: facts(".x-source .cm-content"),
    toolbar: facts(".x-toolbar"),
    select: select ? { disabled: select.disabled, hidden: select.hidden, title: select.title, value: select.value } : null,
    note: note ? { hidden: note.hidden, text: note.textContent, title: note.title } : null,
  }
}

// The first family of a computed font stack, with no quotes.
const leadFamily = (stack) => (stack ?? "").split(",")[0].trim().replace(/"/g, "")

// A computed colour as [r, g, b] from 0 to 255. A `color-mix()` computes to
// "color(srgb r g b)" with parts from 0 to 1.
function rgbOf(text) {
  const srgb = /color\(srgb\s+([\d.]+)\s+([\d.]+)\s+([\d.]+)/.exec(text ?? "")
  if (srgb) return srgb.slice(1, 4).map((part) => Math.round(Number(part) * 255))
  const match = /rgba?\(([\d.]+),\s*([\d.]+),\s*([\d.]+)/.exec(text ?? "")
  return match ? match.slice(1, 4).map(Number) : null
}

async function main() {
  const rows = []
  const add = (check, passed, evidence) => {
    rows.push({ check, passed })
    console.log(`${passed ? "PASS" : "FAIL"} | ${check} | ${evidence}`)
  }
  if (process.env.X_EDITOR_DRIVE === "1") throw new Error("X_EDITOR_DRIVE=1 is set. This check runs with Drive off only.")
  process.env.X_EDITOR_DRIVE = "0"
  if (!process.argv.includes("--skip-build")) {
    const build = spawnSync("pnpm", ["--filter", "@x-editor/editor", "build"], { cwd: REPO_ROOT, stdio: "inherit" })
    if (build.status !== 0) throw new Error("the editor build failed")
  }
  const outIndex = process.argv.indexOf("--out")
  const outDir = outIndex >= 0 && process.argv[outIndex + 1] ? path.resolve(process.argv[outIndex + 1]) : await mkdtemp(path.join(os.tmpdir(), "x-editor-page-shots-"))
  await mkdir(outDir, { recursive: true })

  let preview = null
  const browsers = []
  try {
    const previewPort = await freePort()
    preview = spawn(path.join(EDITOR_DIR, "node_modules/.bin/vite"), ["preview", "--host", "localhost", "--port", String(previewPort), "--strictPort"], { cwd: EDITOR_DIR, env: process.env, stdio: ["ignore", "pipe", "pipe"] })
    await waitForOutput(preview, new RegExp(`localhost:${previewPort}`), TIMEOUT_MS)
    const appOrigin = `http://localhost:${previewPort}`
    console.log(`Preview ${appOrigin}/ (X_EDITOR_DRIVE=0, no hub). Screenshots in ${outDir}`)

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
    await importDocument(page, "Page check.md", DOC_MD)
    const docShot = async (name) => {
      const box = await page.locator("#editor-root").boundingBox()
      await page.screenshot({ path: path.join(outDir, name), clip: { x: box.x, y: box.y, width: Math.min(box.width, 760), height: Math.min(box.height, 720) } })
    }

    // 1. The markers at the defaults, the toggle closed and open.
    const closedRows = await page.evaluate(measureMarkers, GAP_EM)
    await setToggle(page, true)
    const openRows = await page.evaluate(measureMarkers, GAP_EM)
    const atDefault = [...openRows, ...closedRows.filter((row) => row.kind.startsWith("toggle"))]
    await docShot("markers-default.png")
    for (const row of atDefault) console.log(`MEASURE default theme 16 px | ${row.kind} depth ${row.depth} "${row.text}" | centre off ${row.dy} px | gap ${row.gap} px (want ${row.want}, one space ${row.space})`)
    const kinds = new Set(atDefault.map((row) => row.kind))
    add(
      "At the defaults, each marker sits on its first line within 1 px (the dot on the middle of the x-height, the number on the baseline, the checkbox and the arrows on the middle of the line box), and each marker ends 0.3em (4.8 px) left of its text, near one space",
      ["dot", "number", "checkbox", "toggle arrow (closed)", "toggle arrow (open)", "heading fold arrow", "list item fold arrow"].every((kind) => kinds.has(kind)) &&
        atDefault.filter((row) => row.kind === "dot").length === 4 &&
        badRows(atDefault).length === 0 &&
        atDefault.every((row) => row.gap === null || (row.gap >= 0.45 * row.space && row.gap <= 1.6 * row.space)),
      `markers ${atDefault.length}, kinds ${JSON.stringify([...kinds])}, largest centre offset ${maxOf(atDefault, "dy")} px, gaps ${JSON.stringify([...new Set(atDefault.map((row) => row.gap))])}, off ${JSON.stringify(badRows(atDefault))}`,
    )

    // 2. Font sizes 12 to 24 px and line spacings 1.00 to 2.40.
    const sweep = []
    for (const size of [12, 16, 20, 24]) {
      for (const spacing of [null, 1, 1.6, 2.4]) {
        await setSize(page, size, spacing)
        for (const row of await page.evaluate(measureMarkers, GAP_EM)) sweep.push({ size, spacing: spacing ?? "theme", ...row })
      }
    }
    await setSize(page, 24, 2.4)
    await docShot("markers-24px-2.40.png")
    await setSize(page, null, null)
    const sweepBad = badRows(sweep)
    console.log(`MEASURE font sizes 12 to 24 px, line spacings theme to 2.40 | ${sweep.length} markers | largest centre offset ${maxOf(sweep, "dy")} px | gaps ${Math.min(...sweep.filter((row) => row.gap !== null).map((row) => row.gap))} to ${Math.max(...sweep.filter((row) => row.gap !== null).map((row) => row.gap))} px`)
    add(
      "At font sizes 12, 16, 20, and 24 px and line spacings of the theme, 1.00, 1.60, and 2.40, every marker stays within 1 px of its line and keeps a gap of 0.3em",
      sweep.length >= 16 * 12 && sweepBad.length === 0,
      `markers ${sweep.length}, largest centre offset ${maxOf(sweep, "dy")} px, off ${JSON.stringify(sweepBad.slice(0, 6))}`,
    )

    // 3. The 14 themes, at their own size and at 24 px with 2.40.
    const themes = await page.locator(".x-toolbar select[aria-label='Document theme'] option").evaluateAll((options) => options.map((option) => option.value))
    const themeRows = []
    for (const theme of themes) {
      await page.evaluate((name) => document.documentElement.setAttribute("data-x-theme", name), theme)
      for (const [size, spacing] of [
        [null, null],
        [24, 2.4],
        [12, 1],
      ]) {
        await setSize(page, size, spacing)
        for (const row of await page.evaluate(measureMarkers, GAP_EM)) themeRows.push({ theme, size: size ?? "theme", ...row })
      }
    }
    await setSize(page, null, null)
    await page.evaluate(() => document.documentElement.setAttribute("data-x-theme", "default"))
    const themeBad = badRows(themeRows)
    const spaceRatios = themeRows.filter((row) => row.gap !== null && row.size === "theme").map((row) => row.gap / row.space)
    console.log(`MEASURE 14 themes | ${themeRows.length} markers | largest centre offset ${maxOf(themeRows, "dy")} px | gap to one space ${Math.min(...spaceRatios).toFixed(2)} to ${Math.max(...spaceRatios).toFixed(2)}`)
    add(
      "In each of the 14 themes, at the size of the theme, at 24 px with 2.40, and at 12 px with 1.00, every marker stays within 1 px of its line and keeps a gap of 0.3em",
      themes.length === 14 && themeBad.length === 0,
      `themes ${themes.length}, markers ${themeRows.length}, largest centre offset ${maxOf(themeRows, "dy")} px, off ${JSON.stringify(themeBad.slice(0, 6))}`,
    )

    // 4. The guides below the parent markers (the default mode).
    const markersMode = await page.evaluate(guideFacts)
    await docShot("guides-markers.png")
    const markerGuides = markersMode.lists.filter((list) => list.guide !== null)
    add(
      "Under parent markers (the default): the guide of each nested list stands within 1 px of the centre of the marker of its parent item (a dot, a number, a checkbox), and the guide of an open toggle below the centre of its arrow",
      markerGuides.length === 4 &&
        markerGuides.every((list) => near(list.guide.x, list.marker)) &&
        markersMode.toggle !== null &&
        near(markersMode.toggle.guide?.x ?? null, markersMode.toggle.arrow) &&
        markersMode.sheet === null &&
        markersMode.probes === 0 &&
        markersMode.htmlStyle === "",
      `lists ${JSON.stringify(markersMode.lists)}, toggle ${JSON.stringify(markersMode.toggle)}, sheet ${markersMode.sheet}, probes ${markersMode.probes}, html style "${markersMode.htmlStyle}"`,
    )
    // 4b. Unit 30B: the fold arrow of a nested list item keeps clear of the
    // guides around it (it met the guide of its parent in WebKit).
    const arrowGaps = await page.evaluate(arrowGuideGaps)
    add(
      "The fold arrow of each nested list item with sub-items keeps at least 2 px from every guide of the lists around it",
      arrowGaps.length >= 1 && arrowGaps.every((row) => row.gap !== null && row.gap >= 2),
      JSON.stringify(arrowGaps),
    )

    // 5. The "-" and "+" buttons of Page setup.
    await openPageSetup(page)
    const sliderFields = [
      ["pageWidth", "page width"],
      ["sideMargin", "side margins"],
      ["fontSize", "font size"],
      ["lineSpacing", "line spacing"],
      ["paragraphSpacing", "paragraph spacing"],
      ["letterSpacing", "letter spacing"],
    ]
    const buttonFacts = []
    for (const [field, label] of sliderFields) {
      const slider = page.locator(`#x-page-setup-${field}`)
      const decrease = page.getByRole("button", { name: `Decrease ${label}`, exact: true })
      const increase = page.getByRole("button", { name: `Increase ${label}`, exact: true })
      const step = Number(await slider.getAttribute("step"))
      const start = Number(await slider.inputValue())
      await increase.click()
      const up = Number(await slider.inputValue())
      await decrease.click()
      const down = Number(await slider.inputValue())
      await slider.focus()
      await page.keyboard.press("End")
      const atMax = { increase: await increase.isDisabled(), decrease: await decrease.isDisabled() }
      await page.keyboard.press("Home")
      const atMin = { increase: await increase.isDisabled(), decrease: await decrease.isDisabled() }
      buttonFacts.push({ field, step, start, up: Math.round((up - start) / step), down: Math.round((down - start) / step), atMax, atMin })
    }
    await page.locator(".x-page-setup-reset-all").click()
    await sleep(200)
    // The keyboard: Tab reaches the buttons, Enter and Space press them,
    // and a button that turns off gives the focus to its slider.
    const fontIncrease = page.getByRole("button", { name: "Increase font size", exact: true })
    await page.getByRole("button", { name: "Decrease font size", exact: true }).focus()
    await page.keyboard.press("Tab")
    await page.keyboard.press("Tab")
    const tabbed = await page.evaluate(() => document.activeElement?.getAttribute("aria-label"))
    await page.locator("#x-page-setup-fontSize").focus()
    await page.keyboard.press("End")
    await page.keyboard.press("ArrowLeft")
    await fontIncrease.focus()
    await page.keyboard.press("Enter")
    await sleep(100)
    const afterEnter = { value: await page.locator("#x-page-setup-fontSize").inputValue(), disabled: await fontIncrease.isDisabled(), focus: await page.evaluate(() => document.activeElement?.id ?? "") }
    const fontDecrease = page.getByRole("button", { name: "Decrease font size", exact: true })
    await fontDecrease.focus()
    await page.keyboard.press("Space")
    await sleep(100)
    const afterSpace = await page.locator("#x-page-setup-fontSize").inputValue()
    const lookAfterButtons = await page.evaluate(() => getComputedStyle(document.querySelector("#editor-root .ProseMirror p")).fontSize)
    await page.locator(".x-settings").screenshot({ path: path.join(outDir, "page-setup-buttons.png") })
    await page.locator(".x-page-setup-reset-all").click()
    await sleep(200)
    const opacitySlider = page.locator("#x-indent-guide-opacity")
    await page.getByRole("button", { name: "Increase guide opacity", exact: true }).click()
    const opacityUp = await opacitySlider.inputValue()
    await page.getByRole("button", { name: "Decrease guide opacity", exact: true }).click()
    const opacityDown = await opacitySlider.inputValue()
    add(
      'Each slider of Page setup (the six fields and the guide opacity) has a "-" and a "+" button with a name, one press moves one step, the "+" is off at the max and the "-" at the min',
      buttonFacts.length === 6 && buttonFacts.every((fact) => fact.up === 1 && fact.down === 0 && fact.atMax.increase && !fact.atMax.decrease && fact.atMin.decrease && !fact.atMin.increase) && opacityUp === "26" && opacityDown === "24",
      `${JSON.stringify(buttonFacts)}, opacity ${opacityUp} then ${opacityDown}`,
    )
    add(
      "The buttons work from the keyboard: Tab reaches them, Enter and Space press them, and a button that turns off at the end gives the focus to its slider",
      tabbed === "Increase font size" && afterEnter.value === "24" && afterEnter.disabled && afterEnter.focus === "x-page-setup-fontSize" && afterSpace === "23" && lookAfterButtons === "23px",
      `Tab from Decrease font size twice reached "${tabbed}", after Enter ${JSON.stringify(afterEnter)}, after Space ${afterSpace}, text size ${lookAfterButtons}`,
    )

    // 6. "Grid inside indents".
    await page.locator("#x-indent-guide-mode").selectOption("grid")
    await closeSettings(page)
    await sleep(200)
    const grid = await page.evaluate(guideFacts)
    const space = await page.evaluate(() => {
      const probe = document.querySelector(".x-guide-probe")
      return probe ? probe.getBoundingClientRect().width / 8 : null
    })
    await docShot("guides-grid.png")
    const level = (text) => grid.items.find((item) => item.text === text)?.left ?? null
    const gridGuides = grid.lists.filter((list) => list.guide !== null)
    const unit = grid.unit
    add(
      "Grid inside indents: one step is 4 spaces of the text font, the text of each list level, the toggle body, and the quote starts on a step, and each guide stands on a step, so the guides make straight columns",
      unit !== null &&
        space !== null &&
        near(unit, 4 * space, 0.05) &&
        near(level("bullet one text"), unit) &&
        near(level("nested bullet xx"), 2 * unit) &&
        near(level("deep bullet"), 3 * unit) &&
        near(level("nested ordered"), 2 * unit) &&
        near(level("task done"), 2 * unit) &&
        near(grid.toggle?.body ?? null, unit) &&
        near(grid.quote, unit) &&
        gridGuides.length === 4 &&
        gridGuides.every((list) => near(list.guide.x, list.depth * unit)) &&
        near(grid.toggle?.guide?.x ?? null, 0) &&
        grid.probes === 1,
      `unit ${unit} px, one space ${space} px, text lefts ${JSON.stringify(grid.items)}, toggle ${JSON.stringify(grid.toggle)}, quote ${grid.quote}, guides ${JSON.stringify(gridGuides.map((list) => [list.depth, list.guide.x]))}`,
    )
    // The markers keep their place on the lines in the grid.
    const gridMarkers = await page.evaluate(measureMarkers, GAP_EM)
    const gridArrowGaps = await page.evaluate(arrowGuideGaps)
    add(
      "Grid inside indents: every marker stays within 1 px of its line and keeps a gap of 0.3em, and the fold arrow of a nested list item keeps at least 2 px from every guide (Unit 30B)",
      badRows(gridMarkers).length === 0 && gridArrowGaps.length >= 1 && gridArrowGaps.every((row) => row.gap !== null && row.gap >= 2),
      `markers ${gridMarkers.length}, off ${JSON.stringify(badRows(gridMarkers))}, arrows ${JSON.stringify(gridArrowGaps)}`,
    )

    // 7. "Page rulers", all, then 3 of them.
    await openPageSetup(page)
    await page.locator("#x-indent-guide-mode").selectOption("rulers")
    await closeSettings(page)
    await sleep(200)
    const rulersAll = await page.evaluate(guideFacts)
    await docShot("guides-rulers.png")
    // Unit 30B: the ruler at the text edge touched the first letter of each
    // paragraph.
    const rulerGaps = await page.evaluate(rulerTextGaps)
    const rulerLeast = Math.min(...rulerGaps.map((row) => row.gap))
    console.log(`MEASURE page rulers | ${rulerGaps.length} lines | least space from a ruler to a first letter ${rulerLeast} px`)
    add(
      "Page rulers: no ruler touches the first letter of a line, in the rich editor and in the code block (at least 1 px of space)",
      rulerGaps.length >= 10 && rulerLeast >= 1,
      JSON.stringify(rulerGaps),
    )
    await openPageSetup(page)
    await page.locator("#x-indent-guide-max").selectOption("3")
    await closeSettings(page)
    await sleep(200)
    const rulersThree = await page.evaluate(guideFacts)
    const positions = rulersThree.rulers?.positions.split(",").map((entry) => Number.parseFloat(entry)) ?? []
    add(
      "Page rulers: lines at every step from the left edge of the text, the middle of the marker gap before the step (Unit 30B), down the whole page behind the text, in the code block too, and with Max number of lines 3 only the first 3. The guides of the lists and the toggle give way",
      rulersAll.rulers !== null &&
        rulersAll.rulers.repeat === "repeat" &&
        near(rulersAll.rulers.left, -(GAP_EM * 16 + 1) / 2, 0.05) &&
        near(rulersAll.rulers.height, rulersAll.rulers.rootHeight) &&
        rulersAll.lists.every((list) => list.guide === null) &&
        rulersAll.toggle?.guide === null &&
        rulersAll.codeRulers?.image === 1 &&
        rulersAll.codeMarks.every((count) => count === 0) &&
        rulersThree.rulers?.layers === 3 &&
        positions.length === 3 &&
        positions.every((x, index) => near(x, index * rulersThree.unit, 0.05)) &&
        rulersThree.codeRulers?.image === 3,
      `all ${JSON.stringify(rulersAll.rulers)} code ${JSON.stringify(rulersAll.codeRulers)}, three ${JSON.stringify(rulersThree.rulers)} code ${JSON.stringify(rulersThree.codeRulers)}, unit ${rulersThree.unit}`,
    )

    // 8. The other options, back in the default mode, through Settings.
    await openPageSetup(page)
    await page.locator("#x-indent-guide-mode").selectOption("markers")
    await page.locator("#x-indent-guide-max").selectOption("1")
    await page.locator("#x-indent-guide-color").selectOption("custom")
    await page.locator(".x-indent-guide-picker").fill("#d03030")
    await page.locator("#x-indent-guide-width").selectOption("3")
    await page.locator("#x-indent-guide-style").selectOption("dashed")
    const opacity = page.locator("#x-indent-guide-opacity")
    await opacity.focus()
    await page.keyboard.press("End")
    const stored = await page.evaluate(() => localStorage.getItem("x-editor.indent-guides"))
    await closeSettings(page)
    await sleep(200)
    const styled = await page.evaluate(guideFacts)
    await docShot("guides-options.png")
    const shown = styled.lists.filter((list) => list.guide !== null)
    add(
      "The options apply to the editor and the code block: a picked colour at 100 percent, a 3 px dashed line that keeps its centre, and Max number of lines 1 keeps only the guides of the first level",
      shown.length === 3 &&
        shown.every((list) => list.depth === 0 && list.guide.width === 3 && list.guide.style === "dashed" && JSON.stringify(rgbOf(list.guide.color)) === "[208,48,48]" && near(list.guide.x, list.marker)) &&
        styled.codeMarks.every((count) => count <= 1) &&
        styled.codeMarks.some((count) => count === 1) &&
        (styled.codeMark?.background ?? "").includes("repeating-linear-gradient") &&
        stored === '{"on":true,"step":4,"lists":true,"color":"#d03030","opacity":100,"max":1,"width":3,"style":"dashed"}',
      `guides ${JSON.stringify(styled.lists)}, code marks per line ${JSON.stringify(styled.codeMarks)}, code mark ${JSON.stringify(styled.codeMark)}, stored ${stored}`,
    )

    // 9. The Markdown source follows the options.
    await page.getByRole("radio", { name: "Side by side" }).click()
    await page.locator(".x-source .cm-content").waitFor({ timeout: 5000 })
    await sleep(400)
    const sourceMarks = await page.evaluate(() => [...document.querySelectorAll(".x-source .cm-line")].map((line) => line.querySelectorAll(".cm-x-indent-guide").length))
    await openPageSetup(page)
    await page.locator("#x-indent-guide-mode").selectOption("rulers")
    await closeSettings(page)
    await sleep(300)
    const sourceRulers = await page.evaluate(() => {
      const line = document.querySelector(".x-source .cm-line")
      return line ? { layers: (getComputedStyle(line).backgroundImage.match(/conic-gradient/g) ?? []).length, marks: document.querySelectorAll(".x-source .cm-x-indent-guide").length } : null
    })
    await page.screenshot({ path: path.join(outDir, "guides-source-rulers.png") })
    await page.getByRole("radio", { name: "Editor" }).click()
    add(
      "In Side by side, the Markdown source takes the options: one guide at most on a line with Max number of lines 1, and the rulers on every line in Page rulers",
      sourceMarks.length > 0 && sourceMarks.every((count) => count <= 1) && sourceMarks.some((count) => count === 1) && sourceRulers?.layers === 1 && sourceRulers.marks === 0,
      `marks per line ${JSON.stringify(sourceMarks)}, rulers ${JSON.stringify(sourceRulers)}`,
    )

    // 10. Reset all.
    await openPageSetup(page)
    await page.locator(".x-page-setup-reset-all").click()
    await sleep(200)
    const resetControls = await page.evaluate(() => ({
      mode: document.querySelector("#x-indent-guide-mode")?.value,
      color: document.querySelector("#x-indent-guide-color")?.value,
      opacity: document.querySelector("#x-indent-guide-opacity")?.value,
      max: document.querySelector("#x-indent-guide-max")?.value,
      width: document.querySelector("#x-indent-guide-width")?.value,
      style: document.querySelector("#x-indent-guide-style")?.value,
      resetAll: document.querySelector(".x-page-setup-reset-all")?.disabled,
    }))
    await closeSettings(page)
    await sleep(200)
    const afterReset = await page.evaluate(guideFacts)
    const storedAfter = await page.evaluate(() => [localStorage.getItem("x-editor.indent-guides"), localStorage.getItem("x-editor.page-setup")])
    add(
      "Reset all gives back every default: the controls, no stored options, no style sheet, no probe, no property on the page, and the guides of the start",
      JSON.stringify(resetControls) === JSON.stringify({ mode: "markers", color: "theme", opacity: "24", max: "all", width: "1", style: "solid", resetAll: true }) &&
        storedAfter[0] === null &&
        storedAfter[1] === null &&
        afterReset.sheet === null &&
        afterReset.probes === 0 &&
        afterReset.htmlStyle === "" &&
        afterReset.classes === markersMode.classes &&
        JSON.stringify(afterReset.lists) === JSON.stringify(markersMode.lists),
      `controls ${JSON.stringify(resetControls)}, stored ${JSON.stringify(storedAfter)}, sheet ${afterReset.sheet}, probes ${afterReset.probes}, html style "${afterReset.htmlStyle}", classes "${afterReset.classes}"`,
    )

    // 11. A stored text of Unit 28C keeps working.
    await page.evaluate(() => localStorage.setItem("x-editor.indent-guides", '{"on":true,"step":2,"lists":false}'))
    await page.reload()
    await editor(page).waitFor({ timeout: TIMEOUT_MS })
    await sleep(500)
    await openPageSetup(page)
    const oldStored = await page.evaluate(() => ({
      step: document.querySelector("#x-indent-guide-step")?.value,
      lists: document.querySelector(".x-guides-lists-row input")?.checked,
      mode: document.querySelector("#x-indent-guide-mode")?.value,
      classes: document.documentElement.className,
    }))
    await page.locator(".x-page-setup-reset-all").click()
    await closeSettings(page)
    add(
      "A stored text of Unit 28C keeps working: the step and the lists option come back, and the new options take their defaults",
      oldStored.step === "2" && oldStored.lists === false && oldStored.mode === "markers" && oldStored.classes.split(" ").includes("x-indent-guides") && !oldStored.classes.includes("x-indent-guides-lists"),
      JSON.stringify(oldStored),
    )
    // 11b. Unit 30B: the fold arrow of a list item in an open toggle body
    // keeps clear of the guide of the toggle.
    await importDocument(page, "Arrow check.md", "<details>\n<summary>Arrow box</summary>\n\n- in the toggle\n    - sub item\n        - deep item\n\n</details>\n")
    await setToggle(page, true)
    const toggleArrowGaps = await page.evaluate(arrowGuideGaps)
    await docShot("arrows-in-toggle.png")
    add(
      "The fold arrow of a list item in an open toggle body, and of its nested item, keeps at least 2 px from the guide of the toggle and of each list around it",
      toggleArrowGaps.length === 2 && toggleArrowGaps.every((row) => row.gap !== null && row.gap >= 2),
      JSON.stringify(toggleArrowGaps),
    )

    // 13. Unit 30C: the Color theme, the Text font, and the Code font of
    // Page setup. Every list starts with "Document theme", and at that value
    // the page gets no attribute and no property.
    await importDocument(page, "Fonts check.md", FONTS_MD)
    await page.getByRole("radio", { name: "Side by side" }).click()
    await page.locator(".x-source .cm-content").waitFor({ timeout: 5000 })
    await sleep(400)
    const choiceStart = await page.evaluate(themeChoiceFacts)
    await openPageSetup(page)
    const choiceLists = await page.evaluate(() =>
      ["colors", "textFont", "codeFont"].map((field) => {
        const select = document.querySelector(`#x-theme-choice-${field}`)
        const options = [...(select?.options ?? [])]
        return {
          field,
          value: select?.value,
          first: options[0]?.textContent,
          count: options.length,
          fonts: options.slice(1).filter((option) => option.style.fontFamily !== "").length,
          sample: getComputedStyle(document.querySelector(`.x-theme-choice-sample[data-field="${field}"]`)).fontFamily,
        }
      }),
    )
    const settingsPanel = page.locator(".x-settings").first()
    await page.locator(".x-theme-choice-rows").scrollIntoViewIfNeeded()
    await settingsPanel.screenshot({ path: path.join(outDir, "theme-choice-settings-default.png") })
    add(
      "Page setup has a Color theme list (Document theme and the 14 themes), a Text font list (Document theme and 14 fonts), and a Code font list (Document theme and 6 fonts), each at Document theme, each font option in its own font, and at Document theme the page has no data-x-colors and no font property",
      JSON.stringify(choiceLists.map((list) => [list.field, list.value, list.first, list.count])) ===
        JSON.stringify([
          ["colors", "document", "Document theme", 15],
          ["textFont", "document", "Document theme", 15],
          ["codeFont", "document", "Document theme", 7],
        ]) &&
        choiceLists[1].fonts === 14 &&
        choiceLists[2].fonts === 6 &&
        choiceStart.colors === null &&
        choiceStart.htmlFont === "" &&
        choiceStart.htmlCode === "" &&
        choiceStart.select?.disabled === false &&
        choiceStart.note?.hidden === true,
      `lists ${JSON.stringify(choiceLists)}, start ${JSON.stringify({ colors: choiceStart.colors, htmlFont: choiceStart.htmlFont, htmlCode: choiceStart.htmlCode, select: choiceStart.select, note: choiceStart.note })}`,
    )

    // 14. A picked Color theme sets the colours only, live, on the text,
    // the title, the code block, the source, and the chrome. The theme list
    // of the toolbar turns off and its note says that Page setup sets the
    // colours.
    await page.locator("#x-theme-choice-colors").selectOption("nord")
    await sleep(200)
    const colorSample = await page.evaluate(() => {
      const sample = document.querySelector('.x-theme-choice-sample[data-field="colors"]')
      return { theme: sample?.dataset.xTheme ?? null, background: sample ? getComputedStyle(sample).backgroundColor : null }
    })
    await closeSettings(page)
    await sleep(200)
    const nordColors = await page.evaluate(themeChoiceFacts)
    await page.screenshot({ path: path.join(outDir, "theme-choice-nord-colors.png") })
    const nordText = "rgb(216, 222, 233)"
    const nordBg = "rgb(46, 52, 64)"
    add(
      "Color theme Nord on a document with theme default: the text, the heading, the list, the title, and the Markdown source take the Nord text colour, the page the Nord background, color-scheme is dark, and every font stays the font of the document theme",
      nordColors.colors === "nord" &&
        nordColors.theme === "default" &&
        nordColors.scheme === "dark" &&
        [nordColors.text, nordColors.heading, nordColors.item, nordColors.title].every((part) => part?.color === nordText) &&
        nordColors.body?.background === nordBg &&
        nordColors.source?.color !== choiceStart.source?.color &&
        nordColors.toolbar?.background === "rgb(59, 66, 82)" &&
        colorSample.theme === "nord" &&
        colorSample.background === nordBg &&
        ["text", "heading", "item", "title", "code", "source", "gutter"].every((part) => nordColors[part]?.font === choiceStart[part]?.font),
      `facts ${JSON.stringify({ text: nordColors.text, heading: nordColors.heading, title: nordColors.title, body: nordColors.body, source: nordColors.source, toolbar: nordColors.toolbar, scheme: nordColors.scheme })}, sample ${JSON.stringify(colorSample)}`,
    )
    const pickerNote = await (async () => {
      await page.locator(".x-toolbar-button[aria-label='Choose theme']").click()
      await page.locator(".x-theme-picker-backdrop:not([hidden])").waitFor({ timeout: 5000 })
      const facts = await page.evaluate(() => {
        const note = document.querySelector(".x-theme-picker-machine")
        const card = document.querySelector('.x-theme-card-preview[data-x-theme="sepia-paper"]')
        return { hidden: note?.hidden, text: note?.textContent, card: card ? getComputedStyle(card).backgroundColor : null }
      })
      await page.screenshot({ path: path.join(outDir, "theme-choice-picker-note.png") })
      await page.keyboard.press("Escape")
      await sleep(200)
      return facts
    })()
    await page.locator(".x-toolbar").screenshot({ path: path.join(outDir, "theme-choice-toolbar-note.png") })
    // The toolbar keeps one row when the tops of all its controls are
    // within 16 px of each other.
    const toolbarRows = await page.evaluate(() => {
      const tops = [...document.querySelectorAll(".x-toolbar > button, .x-toolbar > select, .x-toolbar > .x-toolbar-note, .x-toolbar > :last-child")]
        .filter((element) => element.getBoundingClientRect().height > 0)
        .map((element) => element.getBoundingClientRect().top)
      return Math.max(...tops) - Math.min(...tops) < 16 ? 1 : 2
    })
    add(
      "While Page setup sets the colours, the theme list of the toolbar is off, and the note \"Page setup: Nord\" with a tooltip takes its place, so the toolbar keeps one row. The theme picker shows the same hint, and its cards keep the colours of each theme",
      nordColors.select?.disabled === true &&
        nordColors.select.hidden === true &&
        nordColors.select.value === "default" &&
        nordColors.select.title.includes("Nord") &&
        nordColors.note?.hidden === false &&
        nordColors.note.text === "Page setup: Nord" &&
        toolbarRows === 1 &&
        nordColors.note.title.includes("Nord") &&
        pickerNote.hidden === false &&
        (pickerNote.text ?? "").includes("Nord") &&
        pickerNote.card === "rgb(248, 241, 227)",
      `select ${JSON.stringify(nordColors.select)}, note ${JSON.stringify(nordColors.note)}, toolbar rows ${toolbarRows}, picker ${JSON.stringify(pickerNote)}`,
    )

    // 15. A picked Text font and Code font set the fonts only, live.
    await openPageSetup(page)
    await page.locator("#x-theme-choice-textFont").selectOption("palatino")
    await page.locator("#x-theme-choice-codeFont").selectOption("ubuntu-mono")
    await sleep(200)
    const fontSamples = await page.evaluate(() => ["textFont", "codeFont"].map((field) => getComputedStyle(document.querySelector(`.x-theme-choice-sample[data-field="${field}"]`)).fontFamily))
    await page.locator(".x-theme-choice-rows").scrollIntoViewIfNeeded()
    await settingsPanel.screenshot({ path: path.join(outDir, "theme-choice-settings-picked.png") })
    await closeSettings(page)
    await sleep(300)
    const picked = await page.evaluate(themeChoiceFacts)
    await page.screenshot({ path: path.join(outDir, "theme-choice-fonts.png") })
    add(
      "Text font Palatino and Code font Ubuntu Mono: the text, the heading, the list, the title, and the block numbers take Palatino, the code block, its numbers, and the Markdown source take Ubuntu Mono, the samples show both, and the Nord colours stay",
      ["text", "heading", "item", "title", "gutter"].every((part) => leadFamily(picked[part]?.font) === "Palatino") &&
        ["code", "codeNumbers", "source"].every((part) => leadFamily(picked[part]?.font) === "Ubuntu Mono") &&
        leadFamily(fontSamples[0]) === "Palatino" &&
        leadFamily(fontSamples[1]) === "Ubuntu Mono" &&
        picked.text?.color === nordText &&
        picked.colors === "nord",
      `fonts ${JSON.stringify(Object.fromEntries(["text", "heading", "item", "title", "gutter", "code", "codeNumbers", "source"].map((part) => [part, leadFamily(picked[part]?.font)])))}, samples ${JSON.stringify(fontSamples.map(leadFamily))}, text colour ${picked.text?.color}`,
    )

    // 16. A reload keeps the three choices, from `localStorage`.
    const storedChoice = await page.evaluate(() => localStorage.getItem("x-editor.theme-choice"))
    await page.reload()
    await editor(page).waitFor({ timeout: TIMEOUT_MS })
    await page.locator(".x-source .cm-content").waitFor({ timeout: TIMEOUT_MS })
    await sleep(600)
    const reloaded = await page.evaluate(themeChoiceFacts)
    await openPageSetup(page)
    const reloadedLists = await page.evaluate(() => ["colors", "textFont", "codeFont"].map((field) => document.querySelector(`#x-theme-choice-${field}`)?.value))
    await closeSettings(page)
    add(
      "After a reload, the stored choice comes back: the three lists show Nord, Palatino, and Ubuntu Mono, and the page shows the same fonts and colours",
      storedChoice === '{"colors":"nord","textFont":"palatino","codeFont":"ubuntu-mono"}' &&
        JSON.stringify(reloadedLists) === JSON.stringify(["nord", "palatino", "ubuntu-mono"]) &&
        ["text", "title", "code", "source", "body"].every((part) => JSON.stringify(reloaded[part]) === JSON.stringify(picked[part])),
      `stored ${storedChoice}, lists ${JSON.stringify(reloadedLists)}, text ${JSON.stringify(reloaded.text)}, code ${JSON.stringify(reloaded.code)}`,
    )

    // 17. "Document theme" falls back to the theme: line of the document,
    // also after a change of that line. The Color theme stays the machine
    // value while the document theme changes, and the file keeps its line.
    await openPageSetup(page)
    await page.locator("#x-theme-choice-textFont").selectOption("document")
    await page.locator("#x-theme-choice-colors").selectOption("solarized-light")
    await closeSettings(page)
    await runPalette(page, "Open settings")
    await page.locator(".x-settings-nav-item", { hasText: "Theme" }).first().click()
    await page.locator("#x-settings-theme-select").selectOption("nord")
    const themeNote = await page.evaluate(() => document.querySelector(".x-settings-theme .x-settings-note")?.textContent ?? "")
    await closeSettings(page)
    await sleep(300)
    const machineColorsDocNord = await page.evaluate(themeChoiceFacts)
    const sourceLine = await page.evaluate(() => document.querySelector(".x-source .cm-content")?.textContent ?? "")
    await openPageSetup(page)
    await page.locator("#x-theme-choice-colors").selectOption("document")
    await closeSettings(page)
    await sleep(300)
    const documentNord = await page.evaluate(themeChoiceFacts)
    await page.locator(".x-toolbar-select[aria-label='Document theme']").selectOption("gruvbox-dark")
    await sleep(300)
    const documentGruvbox = await page.evaluate(themeChoiceFacts)
    await page.screenshot({ path: path.join(outDir, "theme-choice-document-fallback.png") })
    add(
      "Document theme falls back to the theme: line: with Color theme Solarized light and the document changed to nord, the colours stay Solarized light and the text font follows nord (Gill Sans). Back at Document theme, the page shows the nord colours, and a change to gruvbox-dark shows its colours and Optima, while the Code font of the machine stays. The file keeps theme: nord",
      machineColorsDocNord.theme === "nord" &&
        machineColorsDocNord.text?.color === "rgb(88, 110, 117)" &&
        leadFamily(machineColorsDocNord.text?.font) === "Gill Sans" &&
        themeNote.includes("Solarized light") &&
        sourceLine.includes("theme: nord") &&
        documentNord.colors === null &&
        documentNord.text?.color === nordText &&
        documentNord.select?.disabled === false &&
        documentNord.note?.hidden === true &&
        documentGruvbox.theme === "gruvbox-dark" &&
        documentGruvbox.text?.color === "rgb(235, 219, 178)" &&
        leadFamily(documentGruvbox.text?.font) === "Optima" &&
        leadFamily(documentGruvbox.code?.font) === "Ubuntu Mono",
      `machine colours ${JSON.stringify({ theme: machineColorsDocNord.theme, color: machineColorsDocNord.text?.color, font: leadFamily(machineColorsDocNord.text?.font) })}, note "${themeNote}", source has theme: nord ${sourceLine.includes("theme: nord")}, document nord ${JSON.stringify({ color: documentNord.text?.color, select: documentNord.select })}, document gruvbox ${JSON.stringify({ color: documentGruvbox.text?.color, font: leadFamily(documentGruvbox.text?.font), code: leadFamily(documentGruvbox.code?.font) })}`,
    )

    // 18. Print and PDF export: the fonts of the machine print, and the
    // colours stay the dark ink on white paper of Unit 28D.
    await openPageSetup(page)
    await page.locator("#x-theme-choice-colors").selectOption("nord")
    await page.locator("#x-theme-choice-textFont").selectOption("verdana")
    await closeSettings(page)
    await page.emulateMedia({ media: "print" })
    await sleep(200)
    const printed = await page.evaluate(themeChoiceFacts)
    await page.emulateMedia({ media: "screen" })
    add(
      "In the print sheet of Export as PDF, the text prints in the Text font of the machine (Verdana) and the code in its Code font (Ubuntu Mono), with dark text on white paper under the Nord Color theme",
      leadFamily(printed.text?.font) === "Verdana" && leadFamily(printed.code?.font) === "Ubuntu Mono" && printed.text?.color === "rgb(17, 17, 17)" && printed.body?.background === "rgb(255, 255, 255)",
      JSON.stringify({ text: printed.text, code: printed.code?.font, body: printed.body }),
    )

    // 19. Reset all takes the three choices away with the rest.
    await openPageSetup(page)
    await page.locator(".x-page-setup-reset-all").click()
    await sleep(200)
    const afterChoiceReset = await page.evaluate(() => ({
      lists: ["colors", "textFont", "codeFont"].map((field) => document.querySelector(`#x-theme-choice-${field}`)?.value),
      stored: localStorage.getItem("x-editor.theme-choice"),
      colors: document.documentElement.dataset.xColors ?? null,
      style: document.documentElement.getAttribute("style") ?? "",
      codeClass: document.documentElement.classList.contains("x-theme-code-font"),
    }))
    await closeSettings(page)
    await page.getByRole("radio", { name: "Editor" }).click()
    add(
      "Reset all sets the three lists back to Document theme, takes the stored choice, data-x-colors, and the class of the Code font away, and leaves no property on the page",
      JSON.stringify(afterChoiceReset.lists) === JSON.stringify(["document", "document", "document"]) && afterChoiceReset.stored === null && afterChoiceReset.colors === null && afterChoiceReset.style === "" && !afterChoiceReset.codeClass,
      JSON.stringify(afterChoiceReset),
    )
    add("No console error in Chromium", consoleErrors.length === 0, consoleErrors.length === 0 ? "no console errors" : JSON.stringify(consoleErrors.slice(0, 5)))

    // 12. WebKit, the iPad Pro 11 profile.
    const webkitBrowser = await webkit.launch()
    browsers.push(webkitBrowser)
    const ipad = await webkitBrowser.newContext({ ...devices["iPad Pro 11"] })
    const tablet = await ipad.newPage()
    const tabletErrors = []
    tablet.on("console", (message) => {
      if (message.type() === "error") tabletErrors.push(message.text())
    })
    tablet.on("pageerror", (error) => tabletErrors.push(String(error)))
    await tablet.goto(`${appOrigin}/`)
    await editor(tablet).waitFor({ timeout: TIMEOUT_MS })
    await importDocument(tablet, "Page check.md", DOC_MD)
    const tabletRows = await tablet.evaluate(measureMarkers, GAP_EM)
    await setSize(tablet, 24, 2.4)
    const tabletLarge = await tablet.evaluate(measureMarkers, GAP_EM)
    await tablet.screenshot({ path: path.join(outDir, "markers-webkit-ipad-24px-2.40.png") })
    await setSize(tablet, null, null)
    const tabletArrowGaps = await tablet.evaluate(arrowGuideGaps)
    const tabletAll = [...tabletRows, ...tabletLarge]
    console.log(`MEASURE WebKit iPad | ${tabletAll.length} markers | largest centre offset ${maxOf(tabletAll, "dy")} px`)
    add(
      "WebKit (iPad Pro 11): at the defaults and at 24 px with 2.40, every marker stays within 1 px of its line and keeps a gap of 0.3em",
      tabletRows.length >= 10 && badRows(tabletAll).length === 0,
      `markers ${tabletAll.length}, largest centre offset ${maxOf(tabletAll, "dy")} px, off ${JSON.stringify(badRows(tabletAll).slice(0, 6))}`,
    )
    add(
      "WebKit (iPad Pro 11), where the fold arrows always show: the arrow of each nested list item with sub-items keeps at least 2 px from every guide around it",
      tabletArrowGaps.length >= 1 && tabletArrowGaps.every((row) => row.gap !== null && row.gap >= 2),
      JSON.stringify(tabletArrowGaps),
    )
    await tablet.evaluate(() => localStorage.setItem("x-editor.indent-guides", '{"on":true,"step":4,"lists":true,"mode":"grid"}'))
    await tablet.reload()
    await editor(tablet).waitFor({ timeout: TIMEOUT_MS })
    await tablet.locator("#editor-root .x-toggle").waitFor({ timeout: TIMEOUT_MS })
    await sleep(500)
    const tabletGrid = await tablet.evaluate(guideFacts)
    const tabletGuides = tabletGrid.lists.filter((list) => list.guide !== null)
    await tablet.screenshot({ path: path.join(outDir, "guides-grid-webkit-ipad.png") })
    await tablet.evaluate(() => localStorage.removeItem("x-editor.indent-guides"))
    add(
      "WebKit (iPad Pro 11): Grid inside indents puts each guide on a step, and the page has no console error",
      tabletGrid.unit !== null && tabletGuides.length === 4 && tabletGuides.every((list) => near(list.guide.x, list.depth * tabletGrid.unit)) && tabletErrors.length === 0,
      `unit ${tabletGrid.unit}, guides ${JSON.stringify(tabletGuides.map((list) => [list.depth, list.guide.x]))}, console errors ${JSON.stringify(tabletErrors.slice(0, 5))}`,
    )

    // 13. WebKit (iPad Pro 11): the same three lists of Page setup work,
    // live and after a reload.
    await importDocument(tablet, "Fonts check.md", FONTS_MD)
    await tablet.getByRole("radio", { name: "Side by side" }).click()
    await tablet.locator(".x-source .cm-content").waitFor({ timeout: 5000 })
    await sleep(400)
    const tabletStart = await tablet.evaluate(themeChoiceFacts)
    await openPageSetup(tablet)
    await tablet.locator("#x-theme-choice-colors").selectOption("sepia-paper")
    await tablet.locator("#x-theme-choice-textFont").selectOption("georgia")
    await tablet.locator("#x-theme-choice-codeFont").selectOption("menlo")
    await sleep(200)
    await tablet.locator(".x-theme-choice-rows").scrollIntoViewIfNeeded()
    await tablet.screenshot({ path: path.join(outDir, "theme-choice-settings-webkit-ipad.png") })
    await closeSettings(tablet)
    await sleep(300)
    const tabletPicked = await tablet.evaluate(themeChoiceFacts)
    await tablet.screenshot({ path: path.join(outDir, "theme-choice-webkit-ipad.png") })
    await tablet.reload()
    await editor(tablet).waitFor({ timeout: TIMEOUT_MS })
    await tablet.locator(".x-source .cm-content").waitFor({ timeout: TIMEOUT_MS })
    await sleep(600)
    const tabletReloaded = await tablet.evaluate(themeChoiceFacts)
    await openPageSetup(tablet)
    await tablet.locator(".x-page-setup-reset-all").click()
    await sleep(200)
    await closeSettings(tablet)
    const tabletReset = await tablet.evaluate(themeChoiceFacts)
    const sepiaText = "rgb(62, 47, 28)"
    add(
      "WebKit (iPad Pro 11): Color theme Sepia paper, Text font Georgia, and Code font Menlo apply live to the text, the title, the code block, and the Markdown source, the toolbar theme list turns off with its note, the choice stays after a reload, Reset all gives the document theme back, and the page has no console error",
      tabletStart.colors === null &&
        tabletPicked.colors === "sepia-paper" &&
        [tabletPicked.text, tabletPicked.title].every((part) => part?.color === sepiaText && leadFamily(part.font) === "Georgia") &&
        tabletPicked.body?.background === "rgb(248, 241, 227)" &&
        ["code", "source"].every((part) => leadFamily(tabletPicked[part]?.font) === "Menlo") &&
        tabletPicked.select?.disabled === true &&
        tabletPicked.select.hidden === true &&
        tabletPicked.note?.hidden === false &&
        ["text", "title", "code", "source", "body"].every((part) => JSON.stringify(tabletReloaded[part]) === JSON.stringify(tabletPicked[part])) &&
        ["text", "title", "code", "source", "body"].every((part) => JSON.stringify(tabletReset[part]) === JSON.stringify(tabletStart[part])) &&
        tabletErrors.length === 0,
      `picked ${JSON.stringify({ text: tabletPicked.text, title: tabletPicked.title, code: tabletPicked.code?.font, source: tabletPicked.source?.font, body: tabletPicked.body?.background, select: tabletPicked.select?.disabled })}, reload same ${["text", "title", "code", "source", "body"].every((part) => JSON.stringify(tabletReloaded[part]) === JSON.stringify(tabletPicked[part]))}, reset same as start ${["text", "title", "code", "source", "body"].every((part) => JSON.stringify(tabletReset[part]) === JSON.stringify(tabletStart[part]))}, console errors ${JSON.stringify(tabletErrors.slice(0, 5))}`,
    )
  } finally {
    for (const browser of browsers) await browser.close().catch(() => {})
    await stop(preview)
  }
  const passed = rows.filter((row) => row.passed).length
  const failed = rows.length - passed
  console.log(`RESULT: ${passed} passed, ${failed} failed`)
  process.exitCode = failed > 0 ? 1 : 0
}

main().catch((error) => {
  console.error(`FATAL: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}`)
  console.log("RESULT: 0 passed, 1 failed")
  process.exitCode = 1
})
