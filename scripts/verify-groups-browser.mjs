#!/usr/bin/env node
// Unit 27D, W2: a real browser check of the custom groups, the templates,
// and the daily note in the plain web build and in the iPad web app, with
// no Electron. It builds the hub and the editor, and starts in this
// process, on free ports, never 17017 or 17018:
// - a test hub (`packages/hub/dist`) with Drive off, and its TLS listener
//   with a test certificate from openssl (`lib/test-tls.mjs`) for the iPad
//   web app,
// - `vite preview` of the editor on a loopback origin for Chromium.
// Chromium rows, two pages on the same hub: a new group by the sidebar
// button with its name field, the group on the second page, a move by the
// row action and by a drag, a rename and a reorder with the keyboard, the
// collapse of this machine after a reload, a pin that hides the row in its
// group, the template mark and the Templates section, "New from template"
// with its placeholders and its formats, the daily note by its key and by
// the palette on the second page (one note, the same id), the "Daily"
// template text, Unit 28A: a drag of a group header with its drop line, the
// confirmation dialog of a group delete (Escape keeps the group, "Delete
// group" sends its documents to Trash), the same dialog from the palette,
// Unit 34A and 34B: the computed style of the five sidebar highlights
// (pinned bar, open row, folded group with the open document, drop ring,
// group drag line) in three themes, Unit 34B: the row menu by a right click
// and by the "..." button, the keys of the menu, the colour tag of a
// document and of a group, and no console error.
// WebKit rows, iPad Pro 11 profile over https: the groups of the hub, the
// group actions with no hover, a move by a tap on the row menu, the same
// daily note, a template fill, and no console error.
//
// WHY `ignoreHTTPSErrors` in WebKit: the same reason as
// `verify-ipad-browser.mjs`. Playwright WebKit on macOS trusts the system
// trust store only, and the test CA stays out of it.
//
// Usage: node scripts/verify-groups-browser.mjs [--skip-build] [--guide-only] [--out <dir>]
// Prints one line per check and a RESULT line. Exit code 1 on a failure.
import { spawn, spawnSync } from "node:child_process"
import { existsSync } from "node:fs"
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises"
import { createRequire } from "node:module"
import net from "node:net"
import os from "node:os"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { chromium, devices, webkit } from "playwright"
import { createTestTls } from "./lib/test-tls.mjs"
import { editRoom } from "./lib/remote-documents.mjs"
import { setDocumentTheme } from "./lib/toolbar-controls.mjs"

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const REPO_ROOT = path.resolve(__dirname, "..")
const EDITOR_DIR = path.join(REPO_ROOT, "packages/editor")
const HUB_DIR = path.join(REPO_ROOT, "packages/hub")
const TIMEOUT_MS = 20000
const REAL_PORTS = new Set([17017, 17018])
const DEVICE = "iPad Pro 11"
const MOD = process.platform === "darwin" ? "Meta" : "Control"
const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"]

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const hubRequire = createRequire(path.join(HUB_DIR, "package.json"))

// Unit 38H (Q-A 36.2, 36.3): the guide that the app makes by itself.
// The renderer seeds no guide under automation (`navigator.webdriver`), so
// every other row of this script sees the documents that it made. The rows of
// unit 38H turn the seed on with this localStorage key
// (`GUIDE_SEED_SWITCH_KEY` of `packages/editor/src/guide/guide-seed-logic.ts`).
const GUIDE_SEED_KEY = "x-editor.guide-seed"
const GUIDE_ID = "x-editor-format-guide"
const GUIDE_TITLE = "x-editor format guide"
const OLD_VERSION_HASH = "0000000000old01"

// A copy of `hashText` of `guide-seed-logic.ts`. The rows write the hash of a
// text into the index from Node, as an older build would have. The unit test
// `tests/guide-seed-logic.test.ts` pins the same vectors, and `main` checks
// them again below.
function hashText(text) {
  let h1 = 0xdeadbeef
  let h2 = 0x41c6ce57
  for (let index = 0; index < text.length; index++) {
    const code = text.charCodeAt(index)
    h1 = Math.imul(h1 ^ code, 2654435761)
    h2 = Math.imul(h2 ^ code, 1597334677)
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909)
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909)
  const high = (h2 >>> 0) & 0x1fffff
  return `${high.toString(16).padStart(6, "0")}${(h1 >>> 0).toString(16).padStart(8, "0")}`
}

// The same local date rules as `packages/editor/src/documents/daily-note.ts`.
const two = (value) => String(value).padStart(2, "0")
const dateKey = (date) => `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}`
const dailyTitle = (date) => `${dateKey(date)} ${WEEKDAYS[date.getDay()]}`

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

// Unit 34B: the titles in the trash folder of the test hub.
async function hubTrashTitles(dataDir) {
  const dir = path.join(dataDir, "trash")
  if (!existsSync(dir)) return []
  const titles = []
  for (const name of (await readdir(dir)).filter((entry) => entry.endsWith(".json"))) {
    try {
      const item = JSON.parse(await readFile(path.join(dir, name), "utf-8"))
      if (typeof item.title === "string") titles.push(item.title)
    } catch {
      // A file that the hub writes at this moment.
    }
  }
  return titles
}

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

// A new document with a title and a body. Returns its room.
async function newDocument(page, title, body, { tap = false } = {}) {
  const before = await roomOf(page)
  const button = page.getByRole("button", { name: "New document", exact: true })
  if (tap) await button.tap()
  else await button.click()
  await page.waitForFunction((previous) => new URL(location.href).searchParams.get("room") !== previous, before, { timeout: TIMEOUT_MS })
  await page.locator("#editor-root .milkdown").first().waitFor({ timeout: TIMEOUT_MS })
  await page.locator(".x-title-input").fill(title)
  await page.locator(".x-title-input").press("Enter")
  if (body) await page.keyboard.type(body)
  return roomOf(page)
}

// The sections of the sidebar, each with its rows, read from the page.
function sidebarFacts(page) {
  return page.evaluate(() => {
    const list = document.querySelector(".x-sidebar-list")
    const sections = [...document.querySelectorAll(".x-sidebar-section")].map((section) => {
      const toggle = section.querySelector(".x-sidebar-section-toggle")
      const ul = section.querySelector(".x-sidebar-section-list")
      return {
        key: section.getAttribute("data-section-key"),
        name: section.querySelector(".x-sidebar-section-name, .x-sidebar-section-title")?.textContent ?? "",
        expanded: toggle ? toggle.getAttribute("aria-expanded") : null,
        listHidden: ul?.hidden ?? null,
        rows: [...section.querySelectorAll(".x-sidebar-item")].map((row) => row.getAttribute("data-document-id")),
        titles: [...section.querySelectorAll(".x-sidebar-item-title")].map((row) => row.textContent),
      }
    })
    return { hasSections: list?.classList.contains("has-sections") ?? false, sections }
  })
}

function sectionByName(facts, name) {
  return facts.sections.find((section) => section.name === name) ?? null
}

function groupNames(facts) {
  return facts.sections.filter((section) => section.key?.startsWith("group:")).map((section) => section.name)
}

function rowLocator(page, room) {
  return page.locator(`.x-sidebar-item[data-document-id="${room}"]`)
}

// Unit 38J (Q-A 38.2): the file path on the status line, after the word
// count. `shown` is false when the path element has no button.
function statusPathFacts(page) {
  return page.evaluate(() => {
    const bar = document.querySelector(".x-word-count-bar")
    const area = bar?.querySelector(".x-status-path-area") ?? null
    const button = area?.querySelector(".x-status-path") ?? null
    if (!bar || !area) return { shown: false, area: false }
    if (!button) return { shown: false, area: true, areaChildren: area.children.length }
    const head = button.querySelector(".x-status-path-head")
    const tail = button.querySelector(".x-status-path-tail")
    const count = bar.querySelector(".x-word-count-text")
    const save = bar.querySelector(".x-save-indicator")
    const toggle = bar.querySelector(".x-connection-toggle")
    const barBox = bar.getBoundingClientRect()
    const buttonBox = button.getBoundingClientRect()
    return {
      shown: true,
      area: true,
      title: button.getAttribute("title"),
      label: button.getAttribute("aria-label"),
      head: head?.textContent ?? "",
      tail: tail?.textContent ?? "",
      text: button.textContent,
      separator: area.querySelector(".x-status-path-sep")?.textContent ?? null,
      headOverflow: head ? getComputedStyle(head).textOverflow : null,
      headClipped: head ? head.scrollWidth > head.clientWidth + 1 : null,
      tailWhole: tail ? tail.scrollWidth <= tail.clientWidth + 1 : null,
      tailInside: tail ? tail.getBoundingClientRect().right <= barBox.right + 0.5 : null,
      afterCount: count ? buttonBox.left >= count.getBoundingClientRect().right - 0.5 : null,
      beforeSave: save ? buttonBox.right <= save.getBoundingClientRect().left + 0.5 : null,
      beforeToggle: toggle ? buttonBox.right <= toggle.getBoundingClientRect().left + 0.5 : null,
      barOverflow: bar.scrollWidth > bar.clientWidth + 1,
      note: area.querySelector(".x-status-path-note")?.textContent ?? "",
    }
  })
}

function sectionLocator(page, name) {
  return page.locator(".x-sidebar-section", { has: page.locator(".x-sidebar-section-name", { hasText: name }) }).first()
}

// Unit 34B: the row buttons moved into the row menu. These helpers open the
// menu of a document row with its "..." button, press one item, and read the
// open menu. The menu leaves the page when it closes, so a count of 0 means
// closed.
const MENU = ".x-row-menu"

async function openRowMenu(page, room, { tap = false } = {}) {
  const button = rowLocator(page, room).locator(".x-sidebar-item-menu")
  if (tap) await button.tap()
  else await button.click()
  await page.locator(MENU).waitFor({ timeout: 5000 })
}

async function rowMenuAction(page, room, action, { tap = false } = {}) {
  await openRowMenu(page, room, { tap })
  const item = page.locator(`${MENU} .x-row-menu-item[data-action="${action}"]`)
  if (tap) await item.tap()
  else await item.click()
}

// The menu now: its role, its label, each item with its action or colour,
// its text, its state, and its box inside the window.
function menuFacts(page) {
  return page.evaluate(() => {
    const menu = document.querySelector(".x-row-menu")
    if (!menu) return null
    const box = menu.getBoundingClientRect()
    return {
      role: menu.getAttribute("role"),
      label: menu.getAttribute("aria-label"),
      items: [...menu.querySelectorAll(".x-row-menu-item")].map((item) => ({
        key: item.getAttribute("data-action") ?? item.getAttribute("data-color"),
        text: item.querySelector(".x-row-menu-label")?.textContent ?? "",
        disabled: item.disabled,
        checked: item.getAttribute("aria-checked"),
      })),
      inside: box.left >= 0 && box.top >= 0 && box.right <= innerWidth && box.bottom <= innerHeight,
    }
  })
}

async function menuCount(page) {
  return page.locator(MENU).count()
}

// Unit 38F: the icon of a row. `kind` is "emoji" for a chosen emoji and
// "page" for the page icon that every row shows by default.
function rowIconFacts(page, room) {
  return page.evaluate((id) => {
    const icon = document.querySelector(`.x-sidebar-item[data-document-id="${id}"] .x-sidebar-item-icon`)
    if (!icon) return null
    return {
      kind: icon.getAttribute("data-icon"),
      text: icon.textContent,
      svg: icon.querySelector("svg") !== null,
      color: getComputedStyle(icon).color,
      hidden: icon.getAttribute("aria-hidden"),
    }
  }, room)
}

// Unit 38F: the icon rail of the closed sidebar and the list that it hides.
function railFacts(page) {
  return page.evaluate(() => {
    const sidebar = document.querySelector(".x-sidebar")
    const rail = document.querySelector(".x-sidebar-rail")
    const list = document.querySelector(".x-sidebar-list")
    return {
      collapsed: sidebar?.classList.contains("is-collapsed") ?? false,
      width: sidebar ? sidebar.getBoundingClientRect().width : 0,
      railDisplay: rail ? getComputedStyle(rail).display : null,
      overflowY: rail ? getComputedStyle(rail).overflowY : null,
      scrollHeight: rail ? rail.scrollHeight : 0,
      clientHeight: rail ? rail.clientHeight : 0,
      listDisplay: list ? getComputedStyle(list).display : null,
      rows: [...document.querySelectorAll(".x-sidebar-list .x-sidebar-item")].map((row) => row.getAttribute("data-document-id")),
      items: [...document.querySelectorAll(".x-sidebar-rail-item")].map((item) => {
        const icon = item.querySelector(".x-sidebar-rail-icon")
        return {
          id: item.getAttribute("data-document-id"),
          title: item.getAttribute("title"),
          label: item.getAttribute("aria-label"),
          kind: icon?.getAttribute("data-icon") ?? null,
          text: icon?.textContent ?? "",
          start: item.classList.contains("is-section-start"),
          marginTop: parseFloat(getComputedStyle(item).marginTop),
          current: item.classList.contains("is-current"),
          ariaCurrent: item.getAttribute("aria-current"),
          width: item.getBoundingClientRect().width,
        }
      }),
    }
  })
}

// Unit 38F: the left edge of the icon of every section header, the left
// edge of its name, and the chevrons that must not exist any more.
function headerIconFacts(page) {
  return page.evaluate(() => ({
    chevrons: document.querySelectorAll(".x-sidebar-section-chevron").length,
    sections: [...document.querySelectorAll(".x-sidebar-section")].map((section) => {
      const toggle = section.querySelector(".x-sidebar-section-toggle")
      const header = section.querySelector(".x-sidebar-section-header")
      const icon = section.querySelector(".x-sidebar-section-icon")
      const name = section.querySelector(".x-sidebar-section-name")
      const box = (element) => (element ? element.getBoundingClientRect() : null)
      return {
        kind: [...section.classList].find((name) => name.startsWith("is-") && name !== "is-folded")?.slice(3) ?? "",
        name: name?.textContent ?? "",
        tag: toggle?.tagName ?? null,
        expanded: toggle?.getAttribute("aria-expanded") ?? null,
        icon: icon?.getAttribute("data-icon") ?? null,
        headerLeft: box(header)?.left ?? null,
        iconLeft: box(icon)?.left ?? null,
        iconRight: box(icon)?.right ?? null,
        nameLeft: box(name)?.left ?? null,
      }
    }),
  }))
}

// Unit 38F: the version text next to the connection word.
function versionFacts(page) {
  return page.evaluate(() => {
    const status = document.querySelector(".x-connection-status")
    const version = status?.querySelector(".x-connection-version")
    const toggle = status?.querySelector(".x-connection-toggle")
    // WHY two elements: `.x-connection-label` is the live region that holds
    // the word for a screen reader, and `.x-connection-summary` is the word
    // that the eye sees on the button.
    const label = status?.querySelector(".x-connection-label")
    const word = status?.querySelector(".x-connection-summary")
    if (!version || !toggle || !label || !word) return null
    const v = version.getBoundingClientRect()
    const l = word.getBoundingClientRect()
    const t = toggle.getBoundingClientRect()
    const probe = document.createElement("span")
    probe.style.color = "var(--x-chrome-muted-color, #666)"
    document.body.append(probe)
    const muted = getComputedStyle(probe).color
    probe.remove()
    return {
      text: version.textContent,
      title: version.getAttribute("title"),
      insideToggle: toggle.contains(version),
      label: label.textContent,
      versionLeft: v.left,
      toggleRight: t.right,
      labelRight: l.right,
      versionCenter: v.top + v.height / 2,
      labelCenter: l.top + l.height / 2,
      toggleCenter: t.top + t.height / 2,
      boxes: { version: [v.top, v.height], label: [l.top, l.height], toggle: [t.top, t.height], status: [status.getBoundingClientRect().top, status.getBoundingClientRect().height] },
      versionSize: parseFloat(getComputedStyle(version).fontSize),
      labelSize: parseFloat(getComputedStyle(word).fontSize),
      versionColor: getComputedStyle(version).color,
      labelColor: getComputedStyle(word).color,
      word: word.textContent,
      muted,
      visible: v.width > 0 && v.height > 0,
    }
  })
}

// Unit 38F: the stored Markdown of the open document, read from the Source
// view, and the same text of the live editor counted by feature.
async function storedMarkdown(page) {
  await page.getByRole("radio", { name: "Source" }).click()
  const text = await waitUntil(async () => {
    const value = await page.evaluate(() => {
      const content = document.querySelector(".x-source .cm-content")
      const view = content?.cmTile?.root?.view ?? content?.cmView?.rootView?.view ?? null
      return view ? view.state.doc.toString() : null
    })
    return value && value.length > 0 ? value : null
  }, 8000)
  await page.getByRole("radio", { name: "Editor" }).click()
  await page.locator("#editor-root .milkdown .ProseMirror").first().waitFor({ timeout: 5000 })
  return text
}

function guideLiveFacts(page) {
  return page.evaluate(() => {
    const q = (selector) => [...document.querySelectorAll(`#editor-root .ProseMirror ${selector}`)]
    const todo = q('span.x-background-color[data-background-color="pink"]').find((span) => span.textContent === "TODO:")
    const size = q("span.x-font-size").find((span) => span.getAttribute("style")?.includes("font-size: 8pt"))
    return {
      katex: q(".katex").length,
      columns: q(".x-columns").length,
      toggles: q(".x-toggle").length,
      mark: q("mark").length,
      docLinks: q("a.x-doc-link").length,
      // Unit 38I: the form of a document link is code, and the last link line is a linked picture.
      docForm: q("code").some((code) => code.textContent === "[Title](x-editor://doc/<id>)"),
      linkedPictures: q('.x-image a[href="https://example.com"] > img').length,
      todoBackground: todo ? getComputedStyle(todo).backgroundColor : null,
      sizeFont: size ? getComputedStyle(size).fontSize : null,
      images: q("img").length,
      tables: q("table").length,
    }
  })
}

// The computed colour of a CSS variable, as the browser writes it. One probe
// element gives the colour that a tinted row must show.
function variableColor(page, name) {
  return page.evaluate((variable) => {
    const probe = document.createElement("span")
    probe.style.backgroundColor = `var(${variable})`
    document.body.append(probe)
    const color = getComputedStyle(probe).backgroundColor
    probe.remove()
    return color
  }, name)
}

// The tint facts of a row or a header: its tag, its source, its computed
// background, and its box shadow.
function tintOf(page, selector) {
  return page.evaluate((query) => {
    const element = document.querySelector(query)
    if (!element) return null
    const style = getComputedStyle(element)
    return { tint: element.getAttribute("data-tint"), source: element.getAttribute("data-tint-source"), background: style.backgroundColor, shadow: style.boxShadow }
  }, selector)
}

// Unit 38J (Q-A 38.3): the strength of the row tint in the real page. It
// reads the computed background of one tagged element, the page tint of the
// same colour, and the contrast of the chrome text on the row over the
// surface, for the nine row colours too. `selector` may be null.
function rowTintLook(page, selector) {
  return page.evaluate((query) => {
    const colors = ["gray", "brown", "orange", "yellow", "green", "blue", "purple", "pink", "red"]
    const parse = (text) => {
      const match = /rgba?\(([\d.]+),\s*([\d.]+),\s*([\d.]+)(?:,\s*([\d.]+))?\)/.exec(text)
      if (!match) return null
      return [Number(match[1]), Number(match[2]), Number(match[3]), match[4] === undefined ? 1 : Number(match[4])]
    }
    const probe = (property, value) => {
      const element = document.createElement("span")
      element.style[property] = value
      document.body.append(element)
      const computed = getComputedStyle(element)[property]
      element.remove()
      return parse(computed)
    }
    const luminance = (rgb) => {
      const channel = (value) => {
        const srgb = value / 255
        return srgb <= 0.04045 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4
      }
      return 0.2126 * channel(rgb[0]) + 0.7152 * channel(rgb[1]) + 0.0722 * channel(rgb[2])
    }
    const contrast = (first, second) => {
      const [light, dark] = [luminance(first), luminance(second)].sort((a, b) => b - a)
      return (light + 0.05) / (dark + 0.05)
    }
    const text = probe("color", "var(--x-chrome-text-color)")
    const surface = probe("backgroundColor", "var(--x-surface-color)")
    const over = (top) => [0, 1, 2].map((index) => top[index] * top[3] + surface[index] * (1 - top[3]))
    const perColor = {}
    for (const name of colors) {
      const row = probe("backgroundColor", `var(--x-color-row-${name})`)
      const page = probe("backgroundColor", `var(--x-color-bg-${name})`)
      perColor[name] = { rowAlpha: row[3], pageAlpha: page[3], ratio: contrast(text, over(row)) }
    }
    const element = query ? document.querySelector(query) : null
    const own = element ? parse(getComputedStyle(element).backgroundColor) : null
    return {
      theme: document.documentElement.dataset.xTheme,
      perColor,
      element: own ? { alpha: own[3], ratio: contrast(text, over(own)) } : null,
    }
  }, selector)
}

async function focusDescription(page) {
  return page.evaluate(() => {
    const element = document.activeElement
    if (!element) return "none"
    return `${element.tagName.toLowerCase()}.${[...element.classList].join(".")} "${(element.getAttribute("aria-label") ?? element.textContent ?? "").slice(0, 80)}"`
  })
}

async function openPaletteAndRun(page, text, { tap = false, pick } = {}) {
  if (tap) await page.locator(".x-sidebar-palette-row").tap()
  else await page.keyboard.press(`${MOD}+p`)
  await page.locator(".x-palette-backdrop:not([hidden])").waitFor({ timeout: 5000 })
  await page.locator(".x-palette-input").fill(text)
  const labels = await page.locator(".x-palette-option-label").allTextContents()
  const label = pick ?? labels[0] ?? null
  if (pick) {
    const option = page.locator(".x-palette-option", { has: page.locator(".x-palette-option-label", { hasText: pick }) }).first()
    if (tap) await option.tap()
    else await option.click()
  } else {
    await page.keyboard.press("Enter")
  }
  return { label, labels }
}

// Unit 34A: the box shadows of a computed style, as numbers. Chromium writes
// each one as "rgb(30, 111, 217) 5px 0px 0px 0px inset".
function parseShadows(text) {
  const pattern = /(rgba?\([^)]*\)|color\([^)]*\))\s+(-?[\d.]+)px\s+(-?[\d.]+)px\s+(-?[\d.]+)px\s+(-?[\d.]+)px(\s+inset)?/g
  return [...text.matchAll(pattern)].map((match) => ({ color: match[1], x: Number(match[2]), y: Number(match[3]), blur: Number(match[4]), spread: Number(match[5]), inset: match[6] !== undefined }))
}

// The alpha of a computed colour. `color-mix` gives "color(srgb 0.1 0.4 0.8 / 0.22)".
function alphaOf(color) {
  const slash = /\/\s*([\d.]+)(%?)\s*\)/.exec(color)
  if (slash) return Number(slash[1]) / (slash[2] === "%" ? 100 : 1)
  const comma = /^rgba\([^)]*,\s*([\d.]+)\)$/.exec(color)
  if (comma) return Number(comma[1])
  return color === "transparent" ? 0 : 1
}

// The look of the first element that matches: its shadows, its background
// alpha, its height, and the accent colour of the theme as a computed colour.
function lookOf(page, selector) {
  return page.evaluate((query) => {
    const element = document.querySelector(query)
    if (!element) return null
    const style = getComputedStyle(element)
    const probe = document.createElement("span")
    probe.style.color = "var(--x-accent-color)"
    document.body.append(probe)
    const accent = getComputedStyle(probe).color
    probe.remove()
    const sidebar = document.querySelector(".x-sidebar")
    return {
      shadow: style.boxShadow,
      background: style.backgroundColor,
      height: element.getBoundingClientRect().height,
      accent,
      surface: sidebar ? getComputedStyle(sidebar).backgroundColor : "",
    }
  }, selector)
}

// The formats of the open document, read from the editor DOM.
function formatFacts(page) {
  return page.evaluate(() => {
    const root = document.querySelector("#editor-root .ProseMirror")
    return {
      h1: root?.querySelector("h1")?.textContent ?? null,
      strong: [...(root?.querySelectorAll("strong") ?? [])].map((node) => node.textContent),
      items: [...(root?.querySelectorAll("li") ?? [])].map((node) => node.textContent?.trim()),
      docLinks: [...(root?.querySelectorAll("a.x-doc-link") ?? [])].map((node) => node.getAttribute("href")),
      code: [...(root?.querySelectorAll(".cm-content") ?? [])].map((node) => node.textContent),
      text: (root?.textContent ?? "").replace(/\s+/g, " ").slice(0, 120),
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
  const outDir = outIndex >= 0 && process.argv[outIndex + 1] ? path.resolve(process.argv[outIndex + 1]) : await mkdtemp(path.join(os.tmpdir(), "x-editor-groups-shots-"))
  await mkdir(outDir, { recursive: true })

  const { startHub } = hubRequire("./dist/lib.js")
  const work = await mkdtemp(path.join(os.tmpdir(), "x-editor-verify-groups-"))
  const hubDataDir = path.join(work, "hub-data")
  const tls = createTestTls({ names: ["localhost", "127.0.0.1"] })
  let hub = null
  let preview = null
  const browsers = []
  const extraHubs = []
  try {
    const hubPort = await freePort()
    const webPort = await freePort()
    const previewPort = await freePort()
    hub = await startHub({ host: "127.0.0.1", port: hubPort, dataDir: hubDataDir, drive: null, allowedOrigins: [] })
    const webOrigin = `https://localhost:${webPort}`
    await hub.startWebApp({ port: webPort, host: "127.0.0.1", key: tls.keyPem, cert: tls.certPem, staticDir: path.join(EDITOR_DIR, "dist"), origins: [webOrigin] })
    const hubUrl = `ws://127.0.0.1:${hubPort}`
    preview = spawn(path.join(EDITOR_DIR, "node_modules/.bin/vite"), ["preview", "--host", "localhost", "--port", String(previewPort), "--strictPort"], { cwd: EDITOR_DIR, env: process.env, stdio: ["ignore", "pipe", "pipe"] })
    await waitForOutput(preview, new RegExp(`localhost:${previewPort}`), TIMEOUT_MS)
    const appOrigin = `http://localhost:${previewPort}`
    console.log(`Test hub ${hubUrl} and ${webOrigin} (X_EDITOR_DRIVE=0), data in ${work}. Preview ${appOrigin}/. Screenshots in ${outDir}`)

    const chromiumBrowser = await chromium.launch()
    browsers.push(chromiumBrowser)
    // Unit 38H: a short loop for the guide rows only. The full run stays the check.
    if (process.argv.includes("--guide-only")) {
      await runGuideRows({ add, browser: chromiumBrowser, appOrigin, startHub, work, outDir, extraHubs })
      const guidePassed = rows.filter((row) => row.passed).length
      console.log(`RESULT: ${guidePassed} passed, ${rows.length - guidePassed} failed`)
      return guidePassed === rows.length ? 0 : 1
    }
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
      target.on("pageerror", (error) => consoleErrors.push(`${name}: ${String(error)}`))
    }
    await page.goto(`${appOrigin}/`)
    await page.locator("#editor-root .milkdown").first().waitFor({ timeout: TIMEOUT_MS })
    const syncedA = await connectPage(page, hubUrl)
    await pageB.goto(`${appOrigin}/`)
    await pageB.locator("#editor-root .milkdown").first().waitFor({ timeout: TIMEOUT_MS })
    const syncedB = await connectPage(pageB, hubUrl)

    // The documents of the check.
    const alpha = await newDocument(page, "Groups Alpha", "Alpha body.")
    const beta = await newDocument(page, "Groups Beta", "Beta body.")
    const gamma = await newDocument(page, "Groups Gamma", "Gamma body.")
    const plainLayout = await sidebarFacts(page)

    // 1. A new group with the sidebar button: a name field at once, and the
    // group on the second page.
    await page.locator(".x-sidebar-new-group").click()
    const nameField = page.locator(".x-sidebar-section .x-sidebar-rename-input")
    const fieldShown = await nameField.isVisible().catch(() => false)
    await nameField.fill("Work")
    await nameField.press("Enter")
    const focusAfterName = await focusDescription(page)
    await page.locator(".x-sidebar-new-group").click()
    await nameField.fill("Home")
    await nameField.press("Enter")
    const groupsA = groupNames(await sidebarFacts(page))
    const groupsB = await waitUntil(async () => {
      const names = groupNames(await sidebarFacts(pageB))
      return names.length === 2 ? names : null
    })
    add(
      'The "New group" button adds a group with a name field at once, Enter saves the name and keeps the focus on the group, and the second page shows the same groups in the same order',
      syncedA && syncedB && !plainLayout.hasSections && fieldShown && JSON.stringify(groupsA) === JSON.stringify(["Work", "Home"]) && JSON.stringify(groupsB) === JSON.stringify(["Work", "Home"]) && focusAfterName.includes("x-sidebar-group-rename"),
      `synced ${syncedA}/${syncedB}, sections before ${plainLayout.hasSections}, field ${fieldShown}, page A ${JSON.stringify(groupsA)}, page B ${JSON.stringify(groupsB)}, focus "${focusAfterName}"`,
    )

    // 2. A move with the row menu and the picker, by the keyboard. Unit 34B:
    // Enter on the "..." button opens the menu with the focus on Pin, three
    // Down keys reach "Move to group", and Enter opens the picker.
    await rowLocator(page, alpha).locator(".x-sidebar-item-menu").focus()
    await page.keyboard.press("Enter")
    await page.locator(MENU).waitFor({ timeout: 5000 })
    const menuFirstFocus = await focusDescription(page)
    for (let step = 0; step < 3; step += 1) await page.keyboard.press("ArrowDown")
    const moveItemFocus = await focusDescription(page)
    await page.keyboard.press("Enter")
    await page.locator(".x-palette-backdrop:not([hidden])").waitFor({ timeout: 5000 })
    const pickerTitle = await page.locator(".x-palette-title").textContent()
    const pickerLabels = await page.locator(".x-palette-option-label").allTextContents()
    const hereNow = await page.locator(".x-palette-option", { hasText: "Ungrouped" }).locator(".x-palette-option-detail").textContent().catch(() => null)
    await page.locator(".x-palette-input").fill("Work")
    await page.keyboard.press("Enter")
    const focusAfterMove = await focusDescription(page)
    const movedA = await waitUntil(async () => (sectionByName(await sidebarFacts(page), "Work")?.rows.includes(alpha) ? true : null), 5000)
    const movedB = await waitUntil(async () => (sectionByName(await sidebarFacts(pageB), "Work")?.rows.includes(alpha) ? true : null))
    add(
      'The row menu item "Move to group" opens a picker of Ungrouped, each group, and Templates, with "Here now" on the place of now; Enter on a group moves the document, the focus goes back to the "..." button of the row, and the second page shows the move',
      menuFirstFocus.includes("x-row-menu-item") &&
        menuFirstFocus.includes("Pin") &&
        moveItemFocus.includes("Move to group") &&
        pickerTitle === "Move Groups Alpha" &&
        JSON.stringify(pickerLabels) === JSON.stringify(["Ungrouped", "Work", "Home", "Templates"]) &&
        hereNow === "Here now" &&
        movedA === true &&
        movedB === true &&
        focusAfterMove.includes("x-sidebar-item-menu") &&
        focusAfterMove.includes("Groups Alpha"),
      `first focus "${menuFirstFocus}", after 3 Down "${moveItemFocus}", title "${pickerTitle}", labels ${JSON.stringify(pickerLabels)}, detail "${hereNow}", moved A ${movedA}, moved B ${movedB}, focus "${focusAfterMove}"`,
    )

    // 3. A drag of a row onto a group.
    await rowLocator(page, beta).dragTo(sectionLocator(page, "Home").locator(".x-sidebar-section-header"))
    const draggedA = await waitUntil(async () => (sectionByName(await sidebarFacts(page), "Home")?.rows.includes(beta) ? true : null), 5000)
    const draggedB = await waitUntil(async () => (sectionByName(await sidebarFacts(pageB), "Home")?.rows.includes(beta) ? true : null))
    await rowLocator(page, beta).dragTo(sectionLocator(page, "Work").locator(".x-sidebar-section-header"))
    const draggedAgain = await waitUntil(async () => {
      const facts = await sidebarFacts(page)
      return sectionByName(facts, "Work")?.rows.includes(beta) && !sectionByName(facts, "Home")?.rows.includes(beta) ? true : null
    }, 5000)
    add(
      "A drag of a document row onto a group header moves the document into that group, out of its old group, and the second page shows it",
      draggedA === true && draggedB === true && draggedAgain === true,
      `into Home ${draggedA}, on page B ${draggedB}, then into Work ${draggedAgain}`,
    )

    // 4. A rename and a reorder of a group, with the keyboard only.
    await sectionLocator(page, "Home").locator(".x-sidebar-section-toggle").focus()
    await page.keyboard.press("Tab")
    const tabToRename = await focusDescription(page)
    await page.keyboard.press("Enter")
    await page.keyboard.press(`${MOD}+a`)
    await page.keyboard.type("Personal")
    await page.keyboard.press("Enter")
    const focusAfterRename = await focusDescription(page)
    await page.keyboard.press("Tab")
    const tabToUp = await focusDescription(page)
    await page.keyboard.press("Enter")
    const orderA = groupNames(await sidebarFacts(page))
    // At the first place the up button is off, so the focus goes to the
    // down button of the same group.
    const focusAfterUp = await focusDescription(page)
    const orderB = await waitUntil(async () => {
      const names = groupNames(await sidebarFacts(pageB))
      return JSON.stringify(names) === JSON.stringify(["Personal", "Work"]) ? names : null
    })
    add(
      "With the keyboard only: Tab from a group toggle reaches Rename, Enter opens the name field, Enter saves the new name with the focus back on Rename; Tab reaches the up button, Enter moves the group to the top, and the focus goes to its down button, because up is off there; the second page shows the name and the order",
      tabToRename.includes("x-sidebar-group-rename") &&
        focusAfterRename.includes("x-sidebar-group-rename") &&
        tabToUp.includes("x-sidebar-group-up") &&
        JSON.stringify(orderA) === JSON.stringify(["Personal", "Work"]) &&
        focusAfterUp.includes("x-sidebar-group-down") &&
        focusAfterUp.includes("Personal") &&
        orderB !== null,
      `tab "${tabToRename}", after rename "${focusAfterRename}", tab "${tabToUp}", order A ${JSON.stringify(orderA)}, focus "${focusAfterUp}", order B ${JSON.stringify(orderB)}`,
    )

    // 5. The collapse of this machine survives a reload, and the second page
    // keeps its own state.
    await sectionLocator(page, "Work").locator(".x-sidebar-section-toggle").focus()
    await page.keyboard.press("Enter")
    const collapsed = sectionByName(await sidebarFacts(page), "Work")
    const focusAfterCollapse = await focusDescription(page)
    await page.reload()
    await page.locator("#editor-root .milkdown").first().waitFor({ timeout: TIMEOUT_MS })
    const afterReload = await waitUntil(async () => sectionByName(await sidebarFacts(page), "Work"), 5000)
    const onB = sectionByName(await sidebarFacts(pageB), "Work")
    add(
      "A group toggle collapses its group with Enter (aria-expanded false, rows hidden), the collapse of this machine survives a reload, and the second page keeps its group open",
      collapsed?.expanded === "false" && collapsed.listHidden === true && focusAfterCollapse.includes("x-sidebar-section-toggle") && afterReload?.expanded === "false" && afterReload.listHidden === true && onB?.expanded === "true",
      `after Enter ${JSON.stringify(collapsed)}, focus "${focusAfterCollapse}", after reload ${JSON.stringify(afterReload)}, page B ${JSON.stringify(onB)}`,
    )
    await sectionLocator(page, "Work").locator(".x-sidebar-section-toggle").click()

    // 6. A pin hides the row in its group, and Unpin returns it.
    await openRowMenu(page, alpha)
    const pinLabelBefore = await page.locator(`${MENU} .x-row-menu-item[data-action="pin"] .x-row-menu-label`).textContent()
    await page.locator(`${MENU} .x-row-menu-item[data-action="pin"]`).click()
    const pinnedFacts = await sidebarFacts(page)
    const pinnedDetail = await rowLocator(page, alpha).locator(".x-sidebar-item-time").textContent()
    await openRowMenu(page, alpha)
    const pinLabelAfter = await page.locator(`${MENU} .x-row-menu-item[data-action="pin"] .x-row-menu-label`).textContent()
    await page.locator(`${MENU} .x-row-menu-item[data-action="pin"]`).click()
    const unpinnedFacts = await sidebarFacts(page)
    add(
      'The row menu item "Pin" puts the row in Pinned on top only, with its group name on the row, and hides it in its group, the item then reads "Unpin"; Unpin returns the row to its group',
      pinLabelBefore === "Pin" &&
        pinLabelAfter === "Unpin" &&
        sectionByName(pinnedFacts, "Pinned")?.rows.includes(alpha) === true &&
        pinnedFacts.sections[0]?.name === "Pinned" &&
        sectionByName(pinnedFacts, "Work")?.rows.includes(alpha) === false &&
        (pinnedDetail ?? "").startsWith("Work") &&
        sectionByName(unpinnedFacts, "Pinned") === null &&
        sectionByName(unpinnedFacts, "Work")?.rows.includes(alpha) === true,
      `labels "${pinLabelBefore}" then "${pinLabelAfter}", pinned ${JSON.stringify(pinnedFacts.sections.map((section) => [section.name, section.rows.length]))}, row text "${pinnedDetail}", after unpin ${JSON.stringify(unpinnedFacts.sections.map((section) => [section.name, section.rows.length]))}`,
    )

    // 7. Templates: the mark puts a document in Templates.
    // WHY a wait after each input rule: Crepe draws a new list item or code
    // block on the next frame, and keys typed before that land in the wrong
    // place (the same cause as the 27B select bug).
    const template = await newDocument(page, "Meeting", "")
    const typeAndWait = async (text, check) => {
      await page.keyboard.type(text, { delay: 15 })
      await waitUntil(async () => check(await formatFacts(page)), 5000)
      await sleep(150)
    }
    await typeAndWait("# Meeting {{date}}", (facts) => facts.h1 === "Meeting {{date}}")
    await page.keyboard.press("Enter")
    await typeAndWait("Start **{{time}}** now", (facts) => facts.strong.includes("{{time}}") && facts.text.includes("now"))
    await page.keyboard.press("Enter")
    await typeAndWait("- ", (facts) => facts.items.length === 1)
    await typeAndWait("Notes for {{title}}", (facts) => facts.items[0] === "Notes for {{title}}")
    await page.keyboard.press("Enter")
    await typeAndWait("See [[Groups Gamma", async () => (await page.locator(".x-link-picker-option").count()) > 0)
    await page.keyboard.press("Enter")
    await waitUntil(async () => (await formatFacts(page)).docLinks.length === 1, 5000)
    await page.keyboard.press("Enter")
    await sleep(150)
    await page.keyboard.press("Enter")
    await sleep(150)
    await typeAndWait("```ts ", (facts) => facts.code.length === 1)
    await typeAndWait("const day = '{{date}}'", (facts) => facts.code[0] === "const day = '{{date}}'")
    const templateFormats = await formatFacts(page)
    await sleep(300)
    await openRowMenu(page, template)
    const markLabel = await page.locator(`${MENU} .x-row-menu-item[data-action="template"] .x-row-menu-label`).textContent()
    await page.locator(`${MENU} .x-row-menu-item[data-action="template"]`).click()
    const templateFacts = await sidebarFacts(page)
    await openRowMenu(page, template)
    const unmarkLabel = await page.locator(`${MENU} .x-row-menu-item[data-action="template"] .x-row-menu-label`).textContent()
    await page.keyboard.press("Escape")
    const templateOnB = await waitUntil(async () => (sectionByName(await sidebarFacts(pageB), "Templates")?.rows.includes(template) ? true : null))
    add(
      'The row menu item "Mark as template" puts the document in the built-in Templates section, the item then reads "Unmark as template", and the second page shows it in Templates',
      markLabel === "Mark as template" &&
        sectionByName(templateFacts, "Templates")?.rows.includes(template) === true &&
        unmarkLabel === "Unmark as template" &&
        templateOnB === true &&
        templateFormats.h1 === "Meeting {{date}}" &&
        templateFormats.items[0] === "Notes for {{title}}" &&
        templateFormats.docLinks.length === 1 &&
        templateFormats.code[0] === "const day = '{{date}}'",
      `sections ${JSON.stringify(templateFacts.sections.map((section) => [section.name, section.titles]))}, items "${markLabel}" then "${unmarkLabel}", page B ${templateOnB}, template formats ${JSON.stringify(templateFormats)}`,
    )

    // 8. New from template: placeholders filled, formats kept.
    const today = new Date()
    const { labels: templateLabels } = await openPaletteAndRun(page, "New from template")
    await page.locator(".x-palette-backdrop:not([hidden])").waitFor({ timeout: 5000 })
    const pickerRows = await page.locator(".x-palette-option-label").allTextContents()
    await page.keyboard.press("Enter")
    const copyRoom = await waitUntil(async () => {
      const room = await roomOf(page)
      return room !== template && (await page.locator(".x-title-input").inputValue()) === `Meeting ${dateKey(today)}` ? room : null
    })
    let lastCopyFacts = null
    const copyFormats = await waitUntil(async () => {
      lastCopyFacts = await formatFacts(page)
      return lastCopyFacts.h1 && lastCopyFacts.code.length > 0 ? lastCopyFacts : null
    }, 10000)
    const timePattern = /^\d{2}:\d{2}$/
    await page.screenshot({ path: path.join(outDir, "groups-template-copy-chromium.png") })
    add(
      '"New from template" lists the templates, and Enter makes a new document "<template title> <date>" with {{date}}, {{time}}, and {{title}} filled, and the heading, the bold text, the list, the document link, and the code block of the template',
      templateLabels.includes("New from template") &&
        JSON.stringify(pickerRows) === JSON.stringify(["Meeting"]) &&
        copyRoom !== null &&
        copyFormats !== null &&
        copyFormats.h1 === `Meeting ${dateKey(today)}` &&
        timePattern.test(copyFormats.strong[0] ?? "") &&
        copyFormats.items.some((item) => item === `Notes for Meeting ${dateKey(today)}`) &&
        copyFormats.docLinks.includes(`x-editor://doc/${gamma}`) &&
        copyFormats.code.some((code) => code.includes(`const day = '${dateKey(today)}'`)),
      `palette ${JSON.stringify(templateLabels)}, picker ${JSON.stringify(pickerRows)}, room ${copyRoom}, formats ${JSON.stringify(copyFormats ?? lastCopyFacts)}`,
    )

    // 9. The daily note: the "Daily" template first, then the key, then the
    // palette of the second page, then a reload.
    const dailyTemplate = await newDocument(page, "Daily", "Plan of {{title}} on {{date}}")
    await sleep(300)
    await runPaletteCommand(page, "Mark as template")
    const marked = await waitUntil(async () => (sectionByName(await sidebarFacts(page), "Templates")?.rows.includes(dailyTemplate) ? true : null), 5000)
    await editor(page).click()
    await page.keyboard.press(`${MOD}+Shift+d`)
    const dailyRoom = await waitUntil(async () => {
      const room = await roomOf(page)
      return room !== dailyTemplate && (await page.locator(".x-title-input").inputValue()) === dailyTitle(today) ? room : null
    })
    const dailyText = await waitUntil(async () => {
      const text = (await editor(page).textContent()) ?? ""
      return text.includes("Plan of") ? text : null
    }, 10000)
    await openRoomFromSidebar(page, alpha)
    await page.keyboard.press(`${MOD}+Shift+d`)
    const secondCall = await waitUntil(async () => ((await roomOf(page)) === dailyRoom ? dailyRoom : null), 5000)
    await openRoomFromSidebar(pageB, beta)
    await openPaletteAndRun(pageB, "Open today's note")
    const onSecondPage = await waitUntil(async () => ((await roomOf(pageB)) === dailyRoom ? dailyRoom : null))
    await page.goto(`${appOrigin}/?room=${alpha}`)
    await editor(page).waitFor({ timeout: TIMEOUT_MS })
    await page.keyboard.press(`${MOD}+Shift+d`)
    const afterReloadDaily = await waitUntil(async () => ((await roomOf(page)) === dailyRoom ? dailyRoom : null))
    const dailyCount = await page.evaluate((title) => [...document.querySelectorAll(".x-sidebar-item-title")].filter((node) => node.textContent === title).length, dailyTitle(today))
    add(
      `The key ${MOD}+Shift+D makes one daily note "${dailyTitle(today)}" with the text of the "Daily" template ({{title}} and {{date}} filled); a second press, the palette command on the second page, and a press after a reload open the same note`,
      marked === true &&
        dailyRoom !== null &&
        dailyText !== null &&
        dailyText.includes(`Plan of ${dailyTitle(today)} on ${dateKey(today)}`) &&
        secondCall === dailyRoom &&
        onSecondPage === dailyRoom &&
        afterReloadDaily === dailyRoom &&
        dailyCount === 1,
      `template marked ${marked}, room ${dailyRoom}, text ${JSON.stringify(dailyText)}, second press ${secondCall}, page B ${onSecondPage}, after reload ${afterReloadDaily}, rows with the title ${dailyCount}`,
    )

    // 10. The palette commands of the groups.
    const { labels: groupLabels } = await openPaletteAndRun(page, ">group")
    await page.keyboard.press("Escape").catch(() => {})
    await openRoomFromSidebar(page, gamma)
    await openPaletteAndRun(page, "Move to group: Personal")
    const movedByPalette = await waitUntil(async () => (sectionByName(await sidebarFacts(page), "Personal")?.rows.includes(gamma) ? true : null), 5000)
    await openPaletteAndRun(page, "Move out of group")
    const outByPalette = await waitUntil(async () => (sectionByName(await sidebarFacts(page), "Ungrouped")?.rows.includes(gamma) ? true : null), 5000)
    await openPaletteAndRun(page, "Collapse all groups")
    const allCollapsed = (await sidebarFacts(page)).sections.filter((section) => section.expanded !== null).every((section) => section.expanded === "false")
    await openPaletteAndRun(page, "Expand all groups")
    const allExpanded = (await sidebarFacts(page)).sections.filter((section) => section.expanded !== null).every((section) => section.expanded === "true")
    await openPaletteAndRun(page, "New group")
    await page.locator(".x-palette-input").fill("Later")
    const createLabel = await page.locator(".x-palette-option-label").first().textContent()
    await page.keyboard.press("Enter")
    const createdByPalette = await waitUntil(async () => (groupNames(await sidebarFacts(page)).includes("Later") ? true : null), 5000)
    add(
      'The palette reaches every group action: "Move to group: <name>", "Move out of group" (shown only for a document in a group), "Collapse all groups", "Expand all groups", "New group" with a name step, and one Rename, Delete, and move row for each group',
      ["New group", "Move to group...", "Collapse all groups", "Expand all groups", "Rename group: Work", "Delete group: Work", "Move group up: Work", "Move group down: Personal"].every((label) => groupLabels.includes(label)) &&
        movedByPalette === true &&
        outByPalette === true &&
        allCollapsed &&
        allExpanded &&
        createLabel === 'Create the group "Later"' &&
        createdByPalette === true,
      `labels ${JSON.stringify(groupLabels)}, moved ${movedByPalette}, out ${outByPalette}, collapsed ${allCollapsed}, expanded ${allExpanded}, create row "${createLabel}", created ${createdByPalette}`,
    )

    // 11. Unit 28A: a drag of a group header above another group header,
    // with the drop line, and the order on the second page and after a
    // reload.
    const dragHeader = async (fromName, toName, place) => {
      const from = await sectionLocator(page, fromName).locator(".x-sidebar-section-name").boundingBox()
      const to = await sectionLocator(page, toName).boundingBox()
      // The drop lines that show during the drag, with the shadow that
      // draws each one. WHY the last line and the most lines at once: since
      // Unit 38B the pointer drag shows the line live, so the line passes
      // over the headers on the way. Only one line shows at a time, and the
      // last one is the place of the drop.
      await page.evaluate(() => {
        window.__groupDropLines = { last: null, most: 0 }
        const list = document.querySelector(".x-sidebar")
        const observer = new MutationObserver(() => {
          const shown = [...document.querySelectorAll(".x-sidebar-section.is-group-drop-before, .x-sidebar-section.is-group-drop-after")]
          window.__groupDropLines.most = Math.max(window.__groupDropLines.most, shown.length)
          for (const element of shown) {
            window.__groupDropLines.last = {
              name: element.querySelector(".x-sidebar-section-name")?.textContent ?? "",
              before: element.classList.contains("is-group-drop-before"),
              shadow: getComputedStyle(element).boxShadow,
            }
          }
        })
        observer.observe(list, { subtree: true, attributes: true, attributeFilter: ["class"] })
        window.__groupDropObserver = observer
      })
      await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2)
      await page.mouse.down()
      const y = place === "before" ? to.y + 3 : to.y + to.height - 3
      await page.mouse.move(to.x + to.width / 2, y, { steps: 10 })
      await sleep(150)
      await page.mouse.up()
      await sleep(150)
      return page.evaluate(() => {
        window.__groupDropObserver?.disconnect()
        return window.__groupDropLines ?? { last: null, most: 0 }
      })
    }
    const orderBeforeDrag = groupNames(await sidebarFacts(page))
    const dropLine = await dragHeader("Later", "Personal", "before")
    const afterDrag = groupNames(await sidebarFacts(page))
    const linesAfterDrop = await page.locator(".is-group-drop-before, .is-group-drop-after").count()
    const dragOnB = await waitUntil(async () => {
      const names = groupNames(await sidebarFacts(pageB))
      return JSON.stringify(names) === JSON.stringify(["Later", "Personal", "Work"]) ? names : null
    })
    await page.reload()
    await page.locator("#editor-root .milkdown").first().waitFor({ timeout: TIMEOUT_MS })
    const afterDragReload = await waitUntil(async () => {
      const names = groupNames(await sidebarFacts(page))
      return names.length === 3 ? names : null
    }, 5000)
    await dragHeader("Later", "Work", "after")
    const afterSecondDrag = groupNames(await sidebarFacts(page))
    const sectionKinds = (await sidebarFacts(page)).sections.map((section) => section.name)
    add(
      "Unit 28A: a drag of a group header above another group header shows a drop line in the accent colour there, moves the group, and the order shows on the second page and survives a reload; a drag below the last group moves it to the end, and Pinned, Templates, and Ungrouped keep their places",
      JSON.stringify(orderBeforeDrag) === JSON.stringify(["Personal", "Work", "Later"]) &&
        dropLine.most === 1 &&
        dropLine.last?.name === "Personal" &&
        dropLine.last.before &&
        dropLine.last.shadow !== "none" &&
        // Unit 34B: the line is 8 px thick (5 px in Unit 34A).
        parseShadows(dropLine.last.shadow)[0]?.y === 8 &&
        JSON.stringify(afterDrag) === JSON.stringify(["Later", "Personal", "Work"]) &&
        linesAfterDrop === 0 &&
        dragOnB !== null &&
        JSON.stringify(afterDragReload) === JSON.stringify(["Later", "Personal", "Work"]) &&
        JSON.stringify(afterSecondDrag) === JSON.stringify(["Personal", "Work", "Later"]) &&
        sectionKinds.at(-1) === "Ungrouped",
      `before ${JSON.stringify(orderBeforeDrag)}, drop line ${JSON.stringify(dropLine)}, after the drop ${JSON.stringify(afterDrag)} (lines left ${linesAfterDrop}), page B ${JSON.stringify(dragOnB)}, after the reload ${JSON.stringify(afterDragReload)}, after the drag to the end ${JSON.stringify(afterSecondDrag)}, sections ${JSON.stringify(sectionKinds)}`,
    )

    // 12. Unit 28A and Unit 34B: a group delete asks first. Escape keeps the
    // group. "Delete group" sends every document of the group to Trash for 30
    // days (Q-A 6.4), then removes the group. WHY a new group "Scratch" with
    // two new documents: the later rows use the documents of "Work".
    const dialogFacts = () =>
      page.evaluate(() => {
        const backdrop = document.querySelector(".x-confirm-backdrop")
        return {
          shown: backdrop !== null && !backdrop.hidden,
          role: document.querySelector(".x-confirm")?.getAttribute("role") ?? null,
          title: document.querySelector(".x-confirm-title")?.textContent ?? "",
          message: document.querySelector(".x-confirm-message")?.textContent ?? "",
          focus: document.activeElement?.textContent ?? "",
        }
      })
    await page.locator(".x-sidebar-new-group").click()
    await nameField.fill("Scratch")
    await nameField.press("Enter")
    const delta = await newDocument(page, "Groups Delta", "Delta body.")
    const epsilon = await newDocument(page, "Groups Epsilon", "Epsilon body.")
    for (const room of [delta, epsilon]) {
      await rowMenuAction(page, room, "move")
      await page.locator(".x-palette-backdrop:not([hidden])").waitFor({ timeout: 5000 })
      await page.locator(".x-palette-input").fill("Scratch")
      await page.keyboard.press("Enter")
      await waitUntil(async () => (sectionByName(await sidebarFacts(page), "Scratch")?.rows.includes(room) ? true : null), 5000)
    }
    // A pinned document of the group goes to Trash too.
    await rowMenuAction(page, delta, "pin")
    await waitUntil(async () => (sectionByName(await sidebarFacts(page), "Pinned")?.rows.includes(delta) ? true : null), 5000)
    // The hub keeps both documents in its index before the delete.
    await waitUntil(async () => (sectionByName(await sidebarFacts(pageB), "Scratch")?.rows.includes(epsilon) ? true : null))
    const countBefore = await page.locator(".x-sidebar-item").count()
    const scratchSection = sectionLocator(page, "Scratch")
    await scratchSection.locator(".x-sidebar-section-header").hover()
    await scratchSection.locator(".x-sidebar-group-delete").click()
    const asked = await dialogFacts()
    await page.screenshot({ path: path.join(outDir, "groups-delete-dialog-chromium.png") })
    await page.keyboard.press("Escape")
    const afterEscape = await dialogFacts()
    const focusAfterEscape = await focusDescription(page)
    const keptScratch = groupNames(await sidebarFacts(page)).includes("Scratch")
    await scratchSection.locator(".x-sidebar-section-header").hover()
    await scratchSection.locator(".x-sidebar-group-delete").click()
    await page.keyboard.press("Tab")
    const focusOnDelete = await focusDescription(page)
    await page.keyboard.press("Enter")
    const goneFromList = await waitUntil(async () => {
      const facts = await sidebarFacts(page)
      return !groupNames(facts).includes("Scratch") && !facts.sections.some((section) => section.rows.includes(delta) || section.rows.includes(epsilon)) ? facts : null
    }, 10000)
    const countAfter = await page.locator(".x-sidebar-item").count()
    const toastText = (await page.locator(".x-undo-toast-text").textContent().catch(() => "")) ?? ""
    const inHubTrash = await waitUntil(async () => {
      const titles = await hubTrashTitles(hubDataDir)
      return titles.includes("Groups Delta") && titles.includes("Groups Epsilon") ? titles : null
    }, 10000)
    const deletedOnB = await waitUntil(async () => {
      const facts = await sidebarFacts(pageB)
      return !groupNames(facts).includes("Scratch") && !facts.sections.some((section) => section.rows.includes(delta) || section.rows.includes(epsilon)) ? true : null
    })
    const workStill = sectionByName(await sidebarFacts(page), "Work")?.rows ?? []
    await page.screenshot({ path: path.join(outDir, "groups-chromium.png") })
    add(
      'Unit 34B: Delete on a group header opens a dialog that names the group and the number of documents that go to Trash, with the focus on Cancel; Escape closes it, keeps the group, and puts the focus back on Delete; "Delete group" removes the group and sends every document of it, the pinned one too, to the hub trash, a notice names the count, the rows leave the list, and the second page shows the same',
      asked.shown &&
        asked.role === "alertdialog" &&
        asked.title === 'Delete the group "Scratch" and its 2 documents?' &&
        asked.message === "The documents go to Trash for 30 days. You can restore them from Trash." &&
        asked.focus === "Cancel" &&
        !afterEscape.shown &&
        keptScratch &&
        focusAfterEscape.includes("x-sidebar-group-delete") &&
        focusOnDelete.includes("Delete group") &&
        goneFromList !== null &&
        countAfter === countBefore - 2 &&
        toastText === 'Deleted the group "Scratch" and 2 documents. They are in Trash.' &&
        inHubTrash !== null &&
        workStill.includes(alpha) &&
        workStill.includes(beta) &&
        deletedOnB === true,
      `dialog ${JSON.stringify(asked)}, after Escape ${JSON.stringify(afterEscape)} with Scratch kept=${keptScratch} and focus "${focusAfterEscape}", Tab to "${focusOnDelete}", gone from the list ${goneFromList !== null}, rows ${countBefore} -> ${countAfter}, notice "${toastText}", hub trash ${JSON.stringify(inHubTrash)}, Work rows ${JSON.stringify(workStill)}, page B ${deletedOnB}`,
    )

    // 12b. Unit 34B: a document restored from Trash after its group is gone
    // shows in Ungrouped, with no group header for it.
    await page.getByRole("button", { name: "Trash", exact: true }).click()
    const trashRow = page.locator(".x-trash-item", { hasText: "Groups Epsilon" }).first()
    const trashListed = await trashRow.waitFor({ timeout: TIMEOUT_MS }).then(
      () => true,
      () => false,
    )
    const roomBeforeRestore = await roomOf(page)
    if (trashListed) await trashRow.getByRole("button", { name: "Restore Groups Epsilon", exact: true }).click()
    const restoredRoom = await waitUntil(async () => {
      const room = await roomOf(page)
      return room !== roomBeforeRestore ? room : null
    }, 10000)
    const restoredFacts = restoredRoom ? await waitUntil(async () => {
      const facts = await sidebarFacts(page)
      return sectionByName(facts, "Ungrouped")?.rows.includes(restoredRoom) ? facts : null
    }, 10000) : null
    add(
      "Unit 34B: a document restored from Trash after its group was deleted shows in Ungrouped, and the group does not come back",
      trashListed && restoredRoom !== null && restoredFacts !== null && !groupNames(restoredFacts).includes("Scratch"),
      `trash row listed ${trashListed}, restored room ${restoredRoom}, in Ungrouped ${restoredFacts !== null}, groups ${JSON.stringify(restoredFacts ? groupNames(restoredFacts) : null)}`,
    )

    // 13. Unit 28A: the palette command "Delete group" opens the same dialog.
    await openPaletteAndRun(page, "Delete group: Later")
    const fromPalette = await dialogFacts()
    await page.locator(".x-confirm-cancel").click()
    const laterKept = groupNames(await sidebarFacts(page)).includes("Later")
    const focusAfterCancel = await focusDescription(page)
    add(
      'Unit 28A: the palette command "Delete group: <name>" opens the same dialog, and Cancel keeps the group and puts the focus back in the document',
      fromPalette.shown && fromPalette.title === 'Delete the group "Later"?' && fromPalette.focus === "Cancel" && laterKept && focusAfterCancel.includes("ProseMirror"),
      `dialog ${JSON.stringify(fromPalette)}, Later kept=${laterKept}, focus "${focusAfterCancel}"`,
    )
    // 14. Unit 34A: the highlights of the sidebar are thicker. Each state
    // reads its computed style from the real page, so a CSS change that
    // brings a thin bar back fails here. The three themes are the default
    // (light), Solarized dark, and High contrast. The screenshots go to
    // `outDir`: the pinned row, the open row, and the ring of a drag in one,
    // and the folded group that holds the open document in the other.
    const bar8 = (look) => {
      const shadows = look ? parseShadows(look.shadow) : []
      return shadows.length === 1 && shadows[0].inset && shadows[0].x === 8 && shadows[0].y === 0 && shadows[0].blur === 0 && shadows[0].spread === 0
    }
    const noShadow = (look) => look !== null && parseShadows(look.shadow).length === 0
    const setTheme = async (theme) => {
      await setDocumentTheme(page, theme)
      await page.waitForFunction((want) => document.documentElement.dataset.xTheme === want, theme, { timeout: 5000 })
    }
    const sidebarShot = (name) => page.locator(".x-sidebar").screenshot({ path: path.join(outDir, name) })
    // Hold a drag of a row over the group "Later" to read its ring, and
    // drop the row on Ungrouped, where it is already, so nothing moves.
    // WHY a second move to the same point: Playwright sends `dragenter` on
    // the first move onto an element and `dragover` only on the next move,
    // and the class `is-drop-target` comes from `dragover`.
    const holdRing = async (shotName) => {
      await rowLocator(page, gamma).scrollIntoViewIfNeeded()
      // WHY the centre of the row, as `dragTo` does: a drag that starts on
      // the title button does not start in Chromium.
      const from = await rowLocator(page, gamma).boundingBox()
      const to = await sectionLocator(page, "Later").locator(".x-sidebar-section-header").boundingBox()
      const home = await page.locator(".x-sidebar-section.is-ungrouped > .x-sidebar-section-header").boundingBox()
      await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2)
      await page.mouse.down()
      await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 10 })
      await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2)
      const ring = await waitUntil(() => lookOf(page, ".x-sidebar-section.is-drop-target"), 3000)
      await sidebarShot(shotName)
      await page.mouse.move(home.x + home.width / 2, home.y + home.height / 2, { steps: 10 })
      await page.mouse.move(home.x + home.width / 2, home.y + home.height / 2)
      await page.mouse.up()
      await sleep(150)
      return ring
    }
    const themes34a = [
      ["light", "default"],
      ["dark", "solarized-dark"],
      ["high-contrast", "high-contrast"],
    ]
    await openRoomFromSidebar(page, alpha)
    await rowMenuAction(page, alpha, "pin")
    const openAndPinned = await lookOf(page, `.x-sidebar-item.is-current.is-pinned[data-document-id="${alpha}"]`)
    await openRoomFromSidebar(page, beta)
    const plainRow = await lookOf(page, ".x-sidebar-item:not(.is-current):not(.is-pinned)")
    const looks = {}
    for (const [name, theme] of themes34a) {
      await setTheme(theme)
      looks[name] = {
        pinned: await lookOf(page, `.x-sidebar-item.is-pinned:not(.is-current)[data-document-id="${alpha}"]`),
        open: await lookOf(page, `.x-sidebar-item.is-current:not(.is-pinned)[data-document-id="${beta}"]`),
        ring: await holdRing(`sidebar-${name}.png`),
      }
    }
    await setTheme("default")
    const lightLook = looks["light"]
    add(
      "Unit 34B: in the default theme the pinned row has an inset accent bar of 8 px, the open row has the same bar and a tint of about 33 percent, a row that is open and pinned has one bar of 8 px and not two, a plain row has none, and the drop ring of a group during a row drag is 6 px with a tint of about 24 percent",
      bar8(lightLook.pinned) &&
        alphaOf(lightLook.pinned.background) === 0 &&
        bar8(lightLook.open) &&
        Math.abs(alphaOf(lightLook.open.background) - 0.33) < 0.02 &&
        bar8(openAndPinned) &&
        Math.abs(alphaOf(openAndPinned.background) - 0.33) < 0.02 &&
        noShadow(plainRow) &&
        alphaOf(plainRow.background) === 0 &&
        lightLook.ring !== null &&
        parseShadows(lightLook.ring.shadow).length === 1 &&
        JSON.stringify(parseShadows(lightLook.ring.shadow).map((s) => [s.inset, s.x, s.y, s.blur, s.spread])) === JSON.stringify([[true, 0, 0, 0, 6]]) &&
        Math.abs(alphaOf(lightLook.ring.background) - 0.24) < 0.02,
      `pinned ${JSON.stringify(lightLook.pinned)}, open ${JSON.stringify(lightLook.open)}, open and pinned ${JSON.stringify(openAndPinned)}, plain ${JSON.stringify(plainRow)}, ring ${JSON.stringify(lightLook.ring)}`,
    )

    // The folded group that holds the open document gets the bar, an open
    // group and a folded group with no open document do not, and the header
    // keeps its height.
    await openPaletteAndRun(page, "Move to group: Personal")
    await waitUntil(async () => (sectionByName(await sidebarFacts(page), "Personal")?.rows.includes(beta) ? true : null), 5000)
    const personalToggle = sectionLocator(page, "Personal").locator(".x-sidebar-section-toggle")
    const laterToggle = sectionLocator(page, "Later").locator(".x-sidebar-section-toggle")
    const openGroupHolds = await lookOf(page, ".x-sidebar-section.is-group:not(.is-folded) > .x-sidebar-section-header")
    await personalToggle.click()
    await laterToggle.click()
    const foldedLooks = {}
    for (const [name, theme] of [...themes34a].reverse()) {
      await setTheme(theme)
      foldedLooks[name] = await lookOf(page, ".x-sidebar-section.is-folded.has-current > .x-sidebar-section-header")
      await sidebarShot(`sidebar-${name}-folded.png`)
    }
    const foldedNoDoc = await lookOf(page, ".x-sidebar-section.is-folded:not(.has-current) > .x-sidebar-section-header")
    await personalToggle.click()
    await laterToggle.click()
    const openGroupAfter = await lookOf(page, ".x-sidebar-section.is-group:not(.is-folded) > .x-sidebar-section-header")
    await openPaletteAndRun(page, "Move out of group")
    await rowMenuAction(page, alpha, "pin")
    const lightFolded = foldedLooks["light"]
    add(
      "Unit 34B: a folded group that holds the open document has an inset accent bar of 8 px on its header, an open group and a folded group with no open document have none, and the header keeps its height",
      bar8(lightFolded) &&
        noShadow(openGroupHolds) &&
        noShadow(openGroupAfter) &&
        noShadow(foldedNoDoc) &&
        lightFolded.height === foldedNoDoc.height,
      `folded ${JSON.stringify(lightFolded)}, folded with no document ${JSON.stringify(foldedNoDoc)}, open group ${JSON.stringify(openGroupHolds)}`,
    )
    // In each theme the bar and the ring use the accent colour, which is
    // not the colour of the sidebar, and the tint shows.
    const themeFacts = themes34a.map(([name]) => {
      const set = looks[name]
      const bars = [set.pinned, set.open, foldedLooks[name]].map((look) => parseShadows(look?.shadow ?? "")[0]?.color)
      const ringColor = parseShadows(set.ring?.shadow ?? "")[0]?.color
      const accent = set.pinned?.accent
      return {
        name,
        accent,
        surface: set.pinned?.surface,
        bars,
        ringColor,
        tint: alphaOf(set.open?.background ?? ""),
        ok: Boolean(accent) && bars.every((color) => color === accent) && ringColor === accent && accent !== set.pinned?.surface && alphaOf(set.open?.background ?? "") > 0.25 && alphaOf(set.ring?.background ?? "") > 0.18,
      }
    })
    add(
      "Unit 34B: in the default, Solarized dark, and High contrast themes the bars and the ring use the accent colour of the theme, which differs from the colour of the sidebar, and the tint of the open row shows",
      themeFacts.every((fact) => fact.ok),
      JSON.stringify(themeFacts),
    )
    // 15. Unit 34B: a right click on a document row opens the row menu. The
    // contextmenu event is prevented, so the page shows its own menu only
    // (the Electron menu of the main process does not come: the page stops
    // the event first). Each row is one line, and the "..." button sits at
    // the right end.
    await page.mouse.move(900, 600)
    await page.evaluate(() => {
      window.__contextPrevented = []
      window.addEventListener("contextmenu", (event) => window.__contextPrevented.push(event.defaultPrevented))
    })
    await rowLocator(page, alpha).click({ button: "right" })
    await page.locator(MENU).waitFor({ timeout: 5000 })
    const rightFacts = await menuFacts(page)
    const prevented = await page.evaluate(() => window.__contextPrevented.at(-1) ?? null)
    await page.screenshot({ path: path.join(outDir, "menu-document-light.png"), clip: { x: 0, y: 0, width: 760, height: 900 } })
    await page.keyboard.press("Escape")
    const closedByEscape = (await menuCount(page)) === 0
    const lineFacts = await page.evaluate((id) => {
      const row = document.querySelector(`.x-sidebar-item[data-document-id="${id}"]`)
      const center = (element) => {
        const box = element.getBoundingClientRect()
        return (box.top + box.bottom) / 2
      }
      const rowBox = row.getBoundingClientRect()
      const button = row.querySelector(".x-sidebar-item-menu").getBoundingClientRect()
      return {
        oldButtons: row.querySelectorAll(".x-sidebar-item-pin, .x-sidebar-item-rename, .x-sidebar-item-delete, .x-sidebar-item-move, .x-sidebar-item-template, .x-sidebar-item-actions").length,
        titleDelta: Math.abs(center(row.querySelector(".x-sidebar-item-title")) - center(row.querySelector(".x-sidebar-item-menu"))),
        timeDelta: Math.abs(center(row.querySelector(".x-sidebar-item-time")) - center(row.querySelector(".x-sidebar-item-menu"))),
        rowHeight: rowBox.height,
        buttonHeight: button.height,
        gapRight: rowBox.right - button.right,
      }
    }, alpha)
    const documentKeys = (rightFacts?.items ?? []).map((item) => item.key)
    add(
      'Unit 34B: a right click on a document row opens the row menu (role "menu", label "Actions for <title>") with Pin, Mark as template, Rename, Move to group, Color tag, Choose icon, Open in split view, Delete in this order (Unit 38F adds Choose icon and Open in split view), the contextmenu event is prevented, Escape closes it, and each row is one line with no old row buttons and the "..." button at its right end',
      rightFacts !== null &&
        rightFacts.role === "menu" &&
        rightFacts.label === "Actions for Groups Alpha" &&
        JSON.stringify(documentKeys) === JSON.stringify(["pin", "template", "rename", "move", "color", "icon", "split", "delete"]) &&
        JSON.stringify(rightFacts.items.map((item) => item.text)) === JSON.stringify(["Pin", "Mark as template", "Rename", "Move to group", "Color tag", "Choose icon", "Open in split view", "Delete"]) &&
        rightFacts.inside &&
        prevented === true &&
        closedByEscape &&
        lineFacts.oldButtons === 0 &&
        lineFacts.titleDelta < 6 &&
        lineFacts.timeDelta < 6 &&
        lineFacts.rowHeight < lineFacts.buttonHeight * 2 &&
        lineFacts.gapRight < 16,
      `menu ${JSON.stringify(rightFacts)}, contextmenu prevented ${prevented}, closed by Escape ${closedByEscape}, row ${JSON.stringify(lineFacts)}`,
    )

    // 16. Unit 34B: the "..." button. Space and Enter open the menu, the
    // arrow keys move through the items, Escape closes it and puts the focus
    // back on the button, a click outside and a scroll of the sidebar close it,
    // and the menu stays inside a short window.
    const menuButton = rowLocator(page, alpha).locator(".x-sidebar-item-menu")
    const buttonFacts = await menuButton.evaluate((element) => ({ label: element.getAttribute("aria-label"), popup: element.getAttribute("aria-haspopup"), expanded: element.getAttribute("aria-expanded"), opacity: getComputedStyle(element).opacity, text: element.textContent }))
    await menuButton.focus()
    await page.keyboard.press("Space")
    await page.locator(MENU).waitFor({ timeout: 5000 })
    const expandedOpen = await menuButton.getAttribute("aria-expanded")
    await page.keyboard.press("Escape")
    const focusAfterSpace = await focusDescription(page)
    const expandedClosed = await menuButton.getAttribute("aria-expanded")
    await page.keyboard.press("Enter")
    await page.locator(MENU).waitFor({ timeout: 5000 })
    await page.keyboard.press("ArrowDown")
    const secondFocus = await focusDescription(page)
    await page.keyboard.press("End")
    const lastFocus = await focusDescription(page)
    await page.keyboard.press("Home")
    const firstFocus = await focusDescription(page)
    await page.keyboard.press("Escape")
    const focusAfterEscapeMenu = await focusDescription(page)
    await menuButton.click()
    await page.locator(MENU).waitFor({ timeout: 5000 })
    await page.mouse.click(900, 500)
    const closedByOutside = (await menuCount(page)) === 0
    // Unit 34B fix: a scroll closes the menu when it moves the "..." button.
    // This is a real scroll of the list (an `Event("scroll")` that moves
    // nothing does not close the menu any more, see row 16b). The window is
    // 420 px high, so that the list has room to scroll.
    await page.setViewportSize({ width: 1280, height: 420 })
    await menuButton.click()
    await page.locator(MENU).waitFor({ timeout: 5000 })
    const listScroll = await page.locator(".x-sidebar-list").evaluate((element) => {
      const before = element.scrollTop
      element.scrollTop = before > 60 ? before - 60 : before + 60
      return { before, after: element.scrollTop, room: element.scrollHeight - element.clientHeight }
    })
    const closedByScroll = (await waitUntil(async () => ((await menuCount(page)) === 0 ? true : null), 3000)) === true
    // Unit 38F: the menu has two more items. In a 420 px window a menu of
    // 8 items covers the "..." button, so Playwright scrolls the list to
    // find the button, and that scroll closes the menu. WHY a tall window
    // here: the button stays free, and the second click tests only what the
    // row says. The next block uses the 420 px window again.
    await page.setViewportSize({ width: 1280, height: 900 })
    await page.locator(".x-sidebar-list").evaluate((element) => element.scrollTo(0, 0))
    await menuButton.click()
    await page.locator(MENU).waitFor({ timeout: 5000 })
    const scrollBeforeSecond = await page.locator(".x-sidebar-list").evaluate((element) => element.scrollTop)
    await menuButton.click()
    const scrollAfterSecond = await page.locator(".x-sidebar-list").evaluate((element) => element.scrollTop)
    const closedByButton = (await menuCount(page)) === 0
    await page.setViewportSize({ width: 1280, height: 420 })
    await page.locator(".x-sidebar-list").evaluate((element) => element.scrollTo(0, element.scrollHeight))
    const lastRow = page.locator(".x-sidebar-item").last()
    await lastRow.click({ button: "right" })
    await page.locator(MENU).waitFor({ timeout: 5000 })
    const shortWindow = await menuFacts(page)
    await page.keyboard.press("Escape")
    await page.setViewportSize({ width: 1280, height: 900 })
    await page.locator(".x-sidebar-list").evaluate((element) => element.scrollTo(0, 0))
    add(
      'Unit 34B: the "..." button of a row has the label "Actions for <title>", aria-haspopup "menu", and aria-expanded; Space and Enter open the menu with the focus on Pin; Down, End, and Home move the focus; Escape closes the menu and puts the focus back on the button; a click outside, a scroll of the sidebar list that moves the button, and a second click on the button close it; the menu stays inside a window that is 420 px high',
      buttonFacts.label === "Actions for Groups Alpha" &&
        buttonFacts.popup === "menu" &&
        buttonFacts.expanded === "false" &&
        buttonFacts.opacity === "1" &&
        expandedOpen === "true" &&
        expandedClosed === "false" &&
        focusAfterSpace.includes("x-sidebar-item-menu") &&
        secondFocus.includes("Mark as template") &&
        lastFocus.includes("Delete") &&
        firstFocus.includes("Pin") &&
        focusAfterEscapeMenu.includes("x-sidebar-item-menu") &&
        focusAfterEscapeMenu.includes("Groups Alpha") &&
        closedByOutside &&
        listScroll.after !== listScroll.before &&
        closedByScroll &&
        closedByButton &&
        shortWindow?.inside === true,
      `button ${JSON.stringify(buttonFacts)}, expanded ${expandedOpen}/${expandedClosed}, focus after Space+Escape "${focusAfterSpace}", Down "${secondFocus}", End "${lastFocus}", Home "${firstFocus}", after Escape "${focusAfterEscapeMenu}", closed by outside ${closedByOutside}, list scroll ${JSON.stringify(listScroll)} closed ${closedByScroll}, button ${closedByButton} (list scroll ${scrollBeforeSecond} to ${scrollAfterSecond}), short window ${JSON.stringify(shortWindow)}`,
    )

    // 16b. Unit 34B fix, the full run of verify-desktop: the menu closed 2 ms
    // after it opened, because a `scroll` event came for a scroll before the
    // open (the list scrolled the open row into view for a click). A scroll
    // closes the menu only when it moves the "..." button. This row proves:
    //  (a) a scroll event that comes after the open, for a scroll before it,
    //      keeps the menu;
    //  (b) a scroll of a box that does not hold the button keeps it (a plain
    //      box with its own scroll, and the editor when it scrolls);
    //  (c) a scroll of the list that moves the button closes it;
    //  (d) a resize closes it, and so does the loss of focus of the window.
    await page.setViewportSize({ width: 1280, height: 420 })
    const sidebarList = page.locator(".x-sidebar-list")
    await sidebarList.evaluate((element) => element.scrollTo(0, 0))
    await page.waitForTimeout(150)
    // (a) The scroll and the open happen in one task, so the event of the
    // scroll comes one frame after the menu opened, as in the desktop run.
    const lateFacts = await page.evaluate((room) => {
      const list = document.querySelector(".x-sidebar-list")
      const button = document.querySelector(`.x-sidebar-item[data-document-id="${room}"] .x-sidebar-item-menu`)
      if (!(list instanceof HTMLElement) || !(button instanceof HTMLElement)) return { error: "no list or button" }
      const before = list.scrollTop
      list.scrollTop = before + 50
      button.click()
      return { before, after: list.scrollTop, openedAtOnce: document.querySelector(".x-row-menu") !== null }
    }, alpha)
    await page.waitForTimeout(500)
    const lateStays = (await menuCount(page)) === 1
    // (b) Boxes that do not hold the button.
    const plainBox = await page.evaluate(() => {
      const box = document.createElement("div")
      box.id = "x-verify-unrelated-scroller"
      box.style.cssText = "position:fixed;right:8px;bottom:8px;width:120px;height:60px;overflow:auto;z-index:1"
      box.innerHTML = '<div style="height:600px">other box</div>'
      document.body.appendChild(box)
      box.scrollTop = 200
      return { scrolled: box.scrollTop }
    })
    await page.waitForTimeout(400)
    const plainBoxStays = (await menuCount(page)) === 1
    await page.evaluate(() => document.getElementById("x-verify-unrelated-scroller")?.remove())
    // The editor box gets a height of 20 px for this check, so that its text
    // has room to scroll. The editor itself scrolls, and its `scroll` event
    // reaches the capture listener of the menu.
    const editorScroll = await page.evaluate(() => {
      const root = document.querySelector("#editor-root")
      if (!(root instanceof HTMLElement)) return null
      root.dataset["verifyStyle"] = root.getAttribute("style") ?? ""
      root.style.maxHeight = "20px"
      root.style.overflowY = "auto"
      const before = root.scrollTop
      root.scrollTop = before + 10
      return { room: root.scrollHeight - root.clientHeight, moved: root.scrollTop - before }
    })
    await page.waitForTimeout(400)
    const editorStays = (await menuCount(page)) === 1
    await page.evaluate(() => {
      const root = document.querySelector("#editor-root")
      if (!(root instanceof HTMLElement)) return
      const saved = root.dataset["verifyStyle"] ?? ""
      if (saved === "") root.removeAttribute("style")
      else root.setAttribute("style", saved)
      delete root.dataset["verifyStyle"]
    })
    // (c) The list scrolls back to the top, so the button moves.
    await sidebarList.evaluate((element) => {
      element.scrollTop = 0
    })
    const closedByMove = (await waitUntil(async () => ((await menuCount(page)) === 0 ? true : null), 3000)) === true
    // (d) A resize, and the loss of focus of the window.
    await menuButton.click()
    await page.locator(MENU).waitFor({ timeout: 5000 })
    await page.setViewportSize({ width: 1280, height: 430 })
    const closedByResize = (await waitUntil(async () => ((await menuCount(page)) === 0 ? true : null), 3000)) === true
    await menuButton.click()
    await page.locator(MENU).waitFor({ timeout: 5000 })
    await page.evaluate(() => window.dispatchEvent(new Event("blur")))
    const closedByBlur = (await waitUntil(async () => ((await menuCount(page)) === 0 ? true : null), 3000)) === true
    await page.setViewportSize({ width: 1280, height: 900 })
    await sidebarList.evaluate((element) => element.scrollTo(0, 0))
    add(
      "Unit 34B fix: a scroll closes the row menu only when it moves the \"...\" button: a scroll event that comes after the open for an earlier scroll keeps the menu, so does a scroll of a box that does not hold the button, a scroll of the list that moves the button closes it, and so do a resize and the loss of focus of the window",
      !("error" in lateFacts) &&
        lateFacts.openedAtOnce === true &&
        lateFacts.after !== lateFacts.before &&
        lateStays &&
        plainBox.scrolled > 0 &&
        plainBoxStays &&
        editorScroll !== null &&
        editorScroll.moved > 0 &&
        editorStays &&
        closedByMove &&
        closedByResize &&
        closedByBlur,
      `late scroll ${JSON.stringify(lateFacts)} menu stays ${lateStays}, plain box ${JSON.stringify(plainBox)} stays ${plainBoxStays}, editor scroll ${JSON.stringify(editorScroll)} stays ${editorStays}, closed by a list scroll that moves the button ${closedByMove}, by a resize ${closedByResize}, by blur ${closedByBlur}`,
    )

    // 17. Unit 34B: the group menu. A right click on the header of a custom
    // group, and its "..." button, open it. The four icons stay. Move up is
    // off on the first group, and Move down on the last. Move up and Move
    // down from the menu reorder the groups. Since Unit 38B, Pinned and
    // Ungrouped are virtual sections with their own section menu (Move up,
    // Move down, Color tag), and Templates has no menu. Move up and Move down
    // count the places among the sections that move, so the last group has
    // Move down on when Ungrouped is below it.
    const headerOf = (name) => sectionLocator(page, name).locator(".x-sidebar-section-header")
    await headerOf("Work").click({ button: "right" })
    await page.locator(MENU).waitFor({ timeout: 5000 })
    const workMenu = await menuFacts(page)
    await page.screenshot({ path: path.join(outDir, "menu-group-light.png"), clip: { x: 0, y: 0, width: 760, height: 900 } })
    await page.keyboard.press("Escape")
    await headerOf("Personal").click({ button: "right" })
    await page.locator(MENU).waitFor({ timeout: 5000 })
    const firstMenu = await menuFacts(page)
    await page.keyboard.press("Escape")
    await headerOf("Later").click({ button: "right" })
    await page.locator(MENU).waitFor({ timeout: 5000 })
    const lastMenu = await menuFacts(page)
    await page.keyboard.press("Escape")
    await page.locator(".x-sidebar-section.is-ungrouped > .x-sidebar-section-header").click({ button: "right" })
    await page.locator(MENU).waitFor({ timeout: 5000 })
    const ungroupedMenu = await menuFacts(page)
    await page.keyboard.press("Escape")
    const templatesHeader = page.locator(".x-sidebar-section.is-templates > .x-sidebar-section-header")
    let templatesMenus = 0
    if ((await templatesHeader.count()) > 0) {
      await templatesHeader.first().click({ button: "right" })
      await sleep(150)
      templatesMenus = await menuCount(page)
      await page.keyboard.press("Escape")
    }
    const movableNames = (await sidebarFacts(page)).sections.map((section) => section.name).filter((name) => name !== "Templates")
    const plainGroupButtons = await page.locator(".x-sidebar-section.is-ungrouped .x-sidebar-group-menu, .x-sidebar-section.is-pinned .x-sidebar-group-menu, .x-sidebar-section.is-templates .x-sidebar-group-menu").count()
    const workIcons = await sectionLocator(page, "Work").locator(".x-sidebar-group-rename, .x-sidebar-group-up, .x-sidebar-group-down, .x-sidebar-group-delete").count()
    await sectionLocator(page, "Work").locator(".x-sidebar-group-menu").click()
    await page.locator(MENU).waitFor({ timeout: 5000 })
    const buttonMenu = await menuFacts(page)
    await page.locator(`${MENU} .x-row-menu-item[data-action="up"]`).click()
    const afterUp = await waitUntil(async () => {
      const names = groupNames(await sidebarFacts(page))
      return JSON.stringify(names) === JSON.stringify(["Work", "Personal", "Later"]) ? names : null
    }, 5000)
    const focusAfterUpMenu = await focusDescription(page)
    await sectionLocator(page, "Work").locator(".x-sidebar-group-menu").click()
    await page.locator(MENU).waitFor({ timeout: 5000 })
    const nowFirst = await menuFacts(page)
    await page.locator(`${MENU} .x-row-menu-item[data-action="down"]`).click()
    const afterDown = await waitUntil(async () => {
      const names = groupNames(await sidebarFacts(page))
      return JSON.stringify(names) === JSON.stringify(["Personal", "Work", "Later"]) ? names : null
    }, 5000)
    const disabledOf = (facts, key) => facts?.items.find((item) => item.key === key)?.disabled
    add(
      'Unit 34B and Unit 38B: a right click on the header of a custom group opens the group menu with Rename, Move up, Move down, Color tag, Delete in this order; Move up is off on the first section that moves and Move down on the last; Ungrouped opens its section menu with Move up, Move down, Color tag; Templates has no menu; the "..." button opens the same menu; the four header icons stay; Move up and Move down from the menu reorder the groups and keep the focus on the "..." button',
      JSON.stringify((workMenu?.items ?? []).map((item) => item.key)) === JSON.stringify(["rename", "up", "down", "color", "delete"]) &&
        workMenu?.label === "Actions for the group Work" &&
        disabledOf(workMenu, "up") === false &&
        disabledOf(workMenu, "down") === false &&
        disabledOf(firstMenu, "up") === (movableNames[0] === "Personal") &&
        disabledOf(firstMenu, "down") === false &&
        disabledOf(lastMenu, "up") === false &&
        disabledOf(lastMenu, "down") === (movableNames.at(-1) === "Later") &&
        movableNames.at(-1) === "Ungrouped" &&
        ungroupedMenu?.label === "Actions for the section Ungrouped" &&
        JSON.stringify((ungroupedMenu?.items ?? []).map((item) => item.key)) === JSON.stringify(["up", "down", "color"]) &&
        disabledOf(ungroupedMenu, "down") === true &&
        templatesMenus === 0 &&
        plainGroupButtons === 0 &&
        workIcons === 4 &&
        JSON.stringify((buttonMenu?.items ?? []).map((item) => item.key)) === JSON.stringify(["rename", "up", "down", "color", "delete"]) &&
        afterUp !== null &&
        focusAfterUpMenu.includes("x-sidebar-group-menu") &&
        disabledOf(nowFirst, "up") === true &&
        afterDown !== null,
      `Work ${JSON.stringify(workMenu)}, first ${JSON.stringify(firstMenu?.items.map((item) => [item.key, item.disabled]))}, last ${JSON.stringify(lastMenu?.items.map((item) => [item.key, item.disabled]))}, sections ${JSON.stringify(movableNames)}, Ungrouped menu ${JSON.stringify(ungroupedMenu)}, menus on Templates ${templatesMenus}, menu buttons on plain sections ${plainGroupButtons}, icons ${workIcons}, after Up ${JSON.stringify(afterUp)} with focus "${focusAfterUpMenu}", Work first ${JSON.stringify(nowFirst?.items.map((item) => [item.key, item.disabled]))}, after Down ${JSON.stringify(afterDown)}`,
    )

    // 17b. Unit 34C-1: the folder link lives in the desktop app only. The
    // browser has no folder bridge, so neither menu offers Show in Finder.
    const revealTexts = /Show in (Finder|folder)/
    const menuTexts = [...(rightFacts?.items ?? []), ...(workMenu?.items ?? []), ...(buttonMenu?.items ?? [])].map((item) => item.text)
    const hasFolderBridge = await page.evaluate(() => window.xEditorHostFolder !== undefined)
    add(
      'Unit 34C-1: in the browser the document menu and the group menu have no "Show in Finder" or "Show in folder" item and no "reveal" action, because the page has no folder bridge',
      menuTexts.length > 0 &&
        !menuTexts.some((text) => revealTexts.test(text)) &&
        ![...(rightFacts?.items ?? []), ...(workMenu?.items ?? [])].some((item) => item.key === "reveal") &&
        hasFolderBridge === false,
      `menu texts ${JSON.stringify(menuTexts)}, folder bridge ${hasFolderBridge}`,
    )

    // 18. Unit 34B: the colour tag. A document gets a tag from the sub-list of
    // the menu. A group tag tints its header and its rows. The tag of a
    // document wins over the tag of its group. The open row keeps its 8 px
    // bar. The tags reach the second page through the hub and survive a
    // reload. "No color" removes a tag.
    await openRowMenu(page, beta)
    await page.locator(`${MENU} .x-row-menu-item[data-action="move"]`).click()
    await page.locator(".x-palette-backdrop:not([hidden])").waitFor({ timeout: 5000 })
    await page.locator(".x-palette-input").fill("Work")
    await page.keyboard.press("Enter")
    await waitUntil(async () => (sectionByName(await sidebarFacts(page), "Work")?.rows.includes(beta) ? true : null), 5000)
    await openRowMenu(page, alpha)
    await page.locator(`${MENU} .x-row-menu-item[data-action="color"]`).click()
    const colorList = await menuFacts(page)
    await page.locator(`${MENU} .x-row-menu-item[data-color="blue"]`).click()
    await headerOf("Work").click({ button: "right" })
    await page.locator(MENU).waitFor({ timeout: 5000 })
    await page.locator(`${MENU} .x-row-menu-item[data-action="color"]`).click()
    await page.locator(`${MENU} .x-row-menu-item[data-color="red"]`).click()
    await page.mouse.move(900, 600)
    // Unit 38J: the row colours are about twice as strong as the page tints.
    const blueBg = await variableColor(page, "--x-color-row-blue")
    const redBg = await variableColor(page, "--x-color-row-red")
    const blueOld = await variableColor(page, "--x-color-bg-blue")
    const rowSelector = (room) => `.x-sidebar-item[data-document-id="${room}"]`
    const tagsNow = await waitUntil(async () => {
      const own = await tintOf(page, rowSelector(alpha))
      const group = await tintOf(page, rowSelector(beta))
      const header = await tintOf(page, ".x-sidebar-section:not(.is-ungrouped) > .x-sidebar-section-header[data-tint]")
      return own?.tint === "blue" && group?.tint === "red" && header?.tint === "red" ? { own, group, header } : null
    }, 5000)
    const tagsOnB = await waitUntil(async () => {
      const own = await tintOf(pageB, rowSelector(alpha))
      const group = await tintOf(pageB, rowSelector(beta))
      return own?.tint === "blue" && group?.tint === "red" ? { own: own.tint, group: group.tint } : null
    })
    await openRoomFromSidebar(page, beta)
    await page.mouse.move(900, 600)
    const openTinted = await tintOf(page, rowSelector(beta))
    await openRowMenu(page, gamma)
    await page.locator(`${MENU} .x-row-menu-item[data-action="pin"]`).click()
    await page.mouse.move(900, 600)
    const themeShots = [
      ["light", "default"],
      ["dark", "solarized-dark"],
      ["high-contrast", "high-contrast"],
    ]
    const tagShadows = {}
    for (const [name, theme] of themeShots) {
      await setTheme(theme)
      // Unit 38J: a boost of 1 gives the tint of Unit 34B, so this picture is the "before".
      await page.evaluate(() => document.documentElement.style.setProperty("--x-row-tint-boost", "1"))
      await sidebarShot(`tags-${name}-before-38j.png`)
      await page.evaluate(() => document.documentElement.style.removeProperty("--x-row-tint-boost"))
      await sidebarShot(`tags-${name}.png`)
      tagShadows[name] = (await tintOf(page, rowSelector(beta)))?.shadow ?? ""
      await openRowMenu(page, alpha)
      await page.screenshot({ path: path.join(outDir, `menu-document-${name}.png`), clip: { x: 0, y: 0, width: 760, height: 900 } })
      await page.locator(`${MENU} .x-row-menu-item[data-action="color"]`).click()
      await page.screenshot({ path: path.join(outDir, `menu-colors-${name}.png`), clip: { x: 0, y: 0, width: 760, height: 900 } })
      await page.keyboard.press("Escape")
      await headerOf("Work").click({ button: "right" })
      await page.locator(MENU).waitFor({ timeout: 5000 })
      await page.screenshot({ path: path.join(outDir, `menu-group-${name}.png`), clip: { x: 0, y: 0, width: 760, height: 900 } })
      await page.keyboard.press("Escape")
    }
    // Unit 38J (Q-A 38.3): the strength of the tint in the real page, in
    // the themes of the pictures and in the four capped dark themes.
    const tintThemes = ["default", "solarized-dark", "high-contrast", "nord", "gruvbox-dark", "high-contrast-dark", "master"]
    const tintLooks = {}
    for (const theme of tintThemes) {
      await setTheme(theme)
      await page.mouse.move(900, 600)
      tintLooks[theme] = await rowTintLook(page, rowSelector(alpha))
    }
    await setTheme("default")
    await openRowMenu(page, gamma)
    await page.locator(`${MENU} .x-row-menu-item[data-action="pin"]`).click()
    await page.reload()
    await page.locator("#editor-root .milkdown").first().waitFor({ timeout: TIMEOUT_MS })
    const afterTagReload = await waitUntil(async () => {
      const own = await tintOf(page, rowSelector(alpha))
      const group = await tintOf(page, rowSelector(beta))
      return own?.tint === "blue" && group?.tint === "red" ? { own: own.tint, group: group.tint } : null
    }, 8000)
    await openRowMenu(page, alpha)
    await page.locator(`${MENU} .x-row-menu-item[data-action="color"]`).click()
    const checkedBlue = (await menuFacts(page))?.items.find((item) => item.key === "blue")?.checked
    await page.locator(`${MENU} .x-row-menu-item[data-color="none"]`).click()
    await headerOf("Work").click({ button: "right" })
    await page.locator(MENU).waitFor({ timeout: 5000 })
    await page.locator(`${MENU} .x-row-menu-item[data-action="color"]`).click()
    await page.locator(`${MENU} .x-row-menu-item[data-color="none"]`).click()
    await page.mouse.move(900, 600)
    const cleared = await waitUntil(async () => {
      const own = await tintOf(page, rowSelector(alpha))
      const group = await tintOf(page, rowSelector(beta))
      return own?.tint === null && group?.tint === null ? { own, group } : null
    }, 5000)
    const colorKeys = (colorList?.items ?? []).map((item) => item.key)
    add(
      'Unit 34B: "Color tag" opens a list of "No color" and the nine colours with a check on the current one; a tag tints the row with --x-color-row-<name> (Unit 38J, twice the page tint); a group tag tints its header and its rows; the tag of a document wins over the tag of its group; the open row keeps its 8 px bar on a tinted row; both tags show on the second page, survive a reload, and "No color" removes them',
      JSON.stringify(colorKeys) === JSON.stringify(["back", "none", "gray", "brown", "orange", "yellow", "green", "blue", "purple", "pink", "red"]) &&
        tagsNow !== null &&
        tagsNow.own.source === "own" &&
        tagsNow.own.background === blueBg &&
        tagsNow.group.source === "group" &&
        tagsNow.group.background === redBg &&
        tagsNow.header.source === "own" &&
        tagsNow.header.background === redBg &&
        tagsOnB !== null &&
        openTinted?.tint === "red" &&
        parseShadows(openTinted.shadow).some((shadow) => shadow.inset && shadow.x === 8 && shadow.y === 0) &&
        Object.values(tagShadows).every((shadow) => parseShadows(shadow).some((entry) => entry.inset && entry.x === 8 && entry.y === 0)) &&
        afterTagReload !== null &&
        checkedBlue === "true" &&
        cleared !== null,
      `list ${JSON.stringify(colorKeys)}, now ${JSON.stringify(tagsNow)}, expected blue ${blueBg} and red ${redBg}, page B ${JSON.stringify(tagsOnB)}, open tinted row ${JSON.stringify(openTinted)}, bars in themes ${JSON.stringify(tagShadows)}, after a reload ${JSON.stringify(afterTagReload)}, blue checked ${checkedBlue}, cleared ${JSON.stringify(cleared)}`,
    )

    // 18b. Unit 38J (Q-A 38.3 "About twice as strong"): the tint of a tagged
    // row and of a tagged group is twice the page tint in the themes that
    // keep 4.5:1 text, and a lower boost in the four capped dark themes.
    // The pictures `tags-<light|dark|high-contrast>-before-38j.png` use a
    // boost of 1, which is the tint of Unit 34B, and `tags-<name>.png` the
    // new one.
    const expectedBoost = { default: 2, "solarized-dark": 2, "high-contrast": 2, nord: 1.1, "gruvbox-dark": 1.1, "high-contrast-dark": 1.7, master: 1.7 }
    const boostFacts = tintThemes.map((theme) => {
      const look = tintLooks[theme]
      const blue = look?.perColor?.blue
      const ratios = Object.values(look?.perColor ?? {}).map((entry) => entry.rowAlpha / entry.pageAlpha)
      const worstContrast = Math.min(...Object.values(look?.perColor ?? { none: { ratio: 0 } }).map((entry) => entry.ratio))
      return {
        theme,
        rowAlpha: blue?.rowAlpha,
        pageAlpha: blue?.pageAlpha,
        boost: Math.min(...ratios),
        worstContrast,
        elementAlpha: look?.element?.alpha,
        elementContrast: look?.element?.ratio,
      }
    })
    const defaultFact = boostFacts.find((fact) => fact.theme === "default")
    add(
      "Unit 38J: the row tint of a tagged document and of a tagged group is about twice as strong as the page tint of the same colour (a boost of 2 in the default theme, Solarized dark and High contrast, 1.7 in High contrast dark and Master, 1.1 in Nord and Gruvbox dark), the tagged row shows that stronger colour, and the text of the chrome keeps 4.5:1 on all nine colours in each of the seven themes",
      boostFacts.every(
        (fact) =>
          Math.abs(fact.boost - expectedBoost[fact.theme]) < 0.03 &&
          fact.worstContrast >= 4.5 &&
          fact.elementAlpha !== undefined &&
          Math.abs(fact.elementAlpha - fact.rowAlpha) < 0.005 &&
          fact.elementContrast >= 4.5,
      ) &&
        defaultFact !== undefined &&
        tagsNow !== null &&
        tagsNow.own.background === blueBg &&
        blueBg !== blueOld &&
        tagsNow.group.background === redBg,
      `boost, contrast and row alpha per theme ${JSON.stringify(boostFacts)}, blue row now ${tagsNow?.own?.background}, old page tint ${blueOld}`,
    )

    // 19. Unit 38B (Q-A 31.5): each group header has a folder icon in the
    // colour of its tag, Pinned a pin, Ungrouped a tray, and Templates none.
    // The rows of a section sit 2.75rem in, with a thin guide line, after
    // the 8 px bar of the open row.
    const sortTitles = ["Sort A", "Sort B", "Sort C"]
    const sortC = await newDocument(page, "Sort C", "C body.")
    const sortA = await newDocument(page, "Sort A", "A body.")
    const sortB = await newDocument(page, "Sort B", "B body.")
    const sortOrder = (facts, name) => (sectionByName(facts, name)?.titles ?? []).filter((title) => sortTitles.includes(title))
    await headerOf("Later").click({ button: "right" })
    await page.locator(MENU).waitFor({ timeout: 5000 })
    await page.locator(`${MENU} .x-row-menu-item[data-action="color"]`).click()
    await page.locator(`${MENU} .x-row-menu-item[data-color="purple"]`).click()
    await page.mouse.move(900, 600)
    const purpleText = await variableColor(page, "--x-color-text-purple")
    const lookFacts = await waitUntil(
      () =>
        page.evaluate(() => {
          const sections = [...document.querySelectorAll(".x-sidebar-section")].map((section) => {
            const icon = section.querySelector(".x-sidebar-section-header .x-sidebar-section-icon")
            const indents = [...section.querySelectorAll(".x-sidebar-item .x-sidebar-item-indent")]
            return {
              key: section.getAttribute("data-section-key"),
              icon: icon?.getAttribute("data-icon") ?? null,
              expanded: section.querySelector(".x-sidebar-section-toggle")?.getAttribute("aria-expanded") ?? null,
              chevrons: section.querySelectorAll(".x-sidebar-section-chevron").length,
              svg: icon?.querySelector("svg") !== null && icon?.querySelector("svg") !== undefined,
              color: icon ? getComputedStyle(icon).color : null,
              rows: section.querySelectorAll(".x-sidebar-item").length,
              indents: indents.map((indent) => indent.getBoundingClientRect().width),
              guide: indents[0] ? getComputedStyle(indents[0]).backgroundImage : null,
            }
          })
          const current = document.querySelector(".x-sidebar-item.is-current")
          const indent = current?.querySelector(".x-sidebar-item-indent")
          const rootSize = Number.parseFloat(getComputedStyle(document.documentElement).fontSize)
          const facts = {
            sections,
            rootSize,
            barOffset: current && indent ? Math.round(indent.getBoundingClientRect().left - current.getBoundingClientRect().left) : null,
            shadow: current ? getComputedStyle(current).boxShadow : "",
          }
          return sections.find((section) => section.key?.startsWith("group:") && section.color !== null) ? facts : null
        }),
      5000,
    )
    const laterKey = (await sidebarFacts(page)).sections.find((section) => section.name === "Later")?.key
    const sectionLook = (key) => lookFacts?.sections.find((section) => section.key === key) ?? null
    const groupLooks = (lookFacts?.sections ?? []).filter((section) => section.key?.startsWith("group:"))
    // Unit 38F: the chevron is gone, so the rows sit 1.25rem in (the width of
    // the header icon box plus its gap) and the icon shows the fold state.
    const indentWidth = (lookFacts?.rootSize ?? 16) * 1.25
    await sidebarShot("sidebar-38b-light.png")
    await setTheme("solarized-dark")
    await sidebarShot("sidebar-38b-dark.png")
    await setTheme("default")
    add(
      "Unit 38B and Unit 38F: each group header shows a folder icon in the colour of its first tag (an open folder when it is open, a closed folder when it is folded), Pinned a pin, Ungrouped a tray, Templates a folder; no header has a fold chevron; the rows of each section sit 1.25rem in with a thin guide line, and the open row keeps its 8 px bar before the indent",
      lookFacts !== null &&
        groupLooks.length >= 3 &&
        groupLooks.every((section) => section.icon === (section.expanded === "true" ? "folder-open" : "folder") && section.svg) &&
        sectionLook(laterKey)?.color === purpleText &&
        sectionLook("ungrouped")?.icon === "tray" &&
        (sectionLook("templates") === null || ["folder", "folder-open"].includes(sectionLook("templates").icon)) &&
        lookFacts.sections.every((section) => section.chevrons === 0) &&
        lookFacts.sections.every((section) => section.indents.length === section.rows && section.indents.every((width) => Math.abs(width - indentWidth) < 0.6)) &&
        (sectionLook("ungrouped")?.guide ?? "").includes("gradient") &&
        lookFacts.barOffset === 8 &&
        parseShadows(lookFacts.shadow).some((shadow) => shadow.inset && shadow.x === 8 && shadow.y === 0),
      `looks ${JSON.stringify(lookFacts)}, purple ${purpleText}, indent ${indentWidth}`,
    )

    // 20. Unit 38B (Q-A 31.6): Pinned and Ungrouped are virtual sections.
    // Each folds (saved on this machine), takes a colour tag, opens a menu
    // with Move up, Move down, Color tag, and moves among the groups by its
    // arrows and by a drag of its header. The tag and the place reach the
    // second page. No rename and no delete.
    await rowMenuAction(page, sortA, "pin")
    await waitUntil(async () => (sectionByName(await sidebarFacts(page), "Pinned")?.rows.includes(sortA) ? true : null), 5000)
    const pinnedIcon = await page.locator(".x-sidebar-section.is-pinned .x-sidebar-section-icon").getAttribute("data-icon")
    await headerOf("Pinned").click({ button: "right" })
    await page.locator(MENU).waitFor({ timeout: 5000 })
    const pinnedMenu = await menuFacts(page)
    await page.keyboard.press("Escape")
    const virtualButtons = await page.locator(".x-sidebar-section.is-pinned .x-sidebar-group-rename, .x-sidebar-section.is-pinned .x-sidebar-group-delete, .x-sidebar-section.is-ungrouped .x-sidebar-group-rename, .x-sidebar-section.is-ungrouped .x-sidebar-group-delete").count()
    await headerOf("Pinned").locator(".x-sidebar-section-toggle").click()
    const pinnedFolded = await waitUntil(async () => (sectionByName(await sidebarFacts(page), "Pinned")?.listHidden === true ? true : null), 5000)
    await page.reload()
    await page.locator("#editor-root .milkdown").first().waitFor({ timeout: TIMEOUT_MS })
    const pinnedFoldedAfterReload = await waitUntil(async () => {
      const pinned = sectionByName(await sidebarFacts(page), "Pinned")
      return pinned?.listHidden === true && pinned.expanded === "false" ? true : null
    }, 8000)
    await sidebarShot("virtual-folded.png")
    await headerOf("Pinned").locator(".x-sidebar-section-toggle").click()
    await rowMenuAction(page, sortA, "pin")
    await waitUntil(async () => (sectionByName(await sidebarFacts(page), "Ungrouped")?.rows.includes(sortA) ? true : null), 5000)
    await headerOf("Ungrouped").click({ button: "right" })
    await page.locator(MENU).waitFor({ timeout: 5000 })
    await page.locator(`${MENU} .x-row-menu-item[data-action="color"]`).click()
    await page.locator(`${MENU} .x-row-menu-item[data-color="green"]`).click()
    await page.mouse.move(900, 600)
    const greenBg = await variableColor(page, "--x-color-row-green")
    const ungroupedTint = await waitUntil(async () => {
      const head = await tintOf(page, ".x-sidebar-section.is-ungrouped > .x-sidebar-section-header")
      const row = await tintOf(page, `.x-sidebar-item[data-document-id="${sortC}"]`)
      return head?.tint === "green" && row?.tint === "green" ? { head, row } : null
    }, 5000)
    const ungroupedTintOnB = await waitUntil(async () => ((await tintOf(pageB, ".x-sidebar-section.is-ungrouped > .x-sidebar-section-header"))?.tint === "green" ? true : null))
    const movableNow = async (target) => (await sidebarFacts(target)).sections.map((section) => section.name).filter((name) => name !== "Templates")
    const beforeUp = await movableNow(page)
    await page.locator(".x-sidebar-section.is-ungrouped .x-sidebar-section-up").click()
    const expectedUp = [...beforeUp.slice(0, -2), "Ungrouped", beforeUp.at(-2)]
    const afterVirtualUp = await waitUntil(async () => {
      const names = await movableNow(page)
      return JSON.stringify(names) === JSON.stringify(expectedUp) ? names : null
    }, 5000)
    const virtualUpOnB = await waitUntil(async () => {
      const names = await movableNow(pageB)
      return JSON.stringify(names) === JSON.stringify(expectedUp) ? names : null
    })
    const lastGroup = expectedUp.at(-1)
    await dragHeader("Ungrouped", lastGroup, "after")
    const afterVirtualDrag = await waitUntil(async () => {
      const names = (await sidebarFacts(page)).sections.map((section) => section.name)
      return names.at(-1) === "Ungrouped" && JSON.stringify(names.filter((name) => name !== "Templates")) === JSON.stringify(beforeUp) ? names : null
    }, 5000)
    await headerOf("Ungrouped").locator(".x-sidebar-section-toggle").click()
    const ungroupedFolded = await waitUntil(async () => (sectionByName(await sidebarFacts(page), "Ungrouped")?.listHidden === true ? true : null), 5000)
    const ungroupedOpenOnB = sectionByName(await sidebarFacts(pageB), "Ungrouped")?.listHidden === false
    await headerOf("Ungrouped").locator(".x-sidebar-section-toggle").click()
    add(
      "Unit 38B: Pinned shows a pin and Ungrouped a tray; each opens a menu with Move up, Move down, Color tag and has no rename or delete; Pinned folds and stays folded after a reload; Ungrouped takes a tag that tints its header and rows on both pages, moves up by its arrow and back down by a drag of its header on both pages, and folds on this page only",
      pinnedIcon === "pin" &&
        pinnedMenu?.label === "Actions for the section Pinned" &&
        JSON.stringify((pinnedMenu?.items ?? []).map((item) => item.key)) === JSON.stringify(["up", "down", "color"]) &&
        virtualButtons === 0 &&
        pinnedFolded === true &&
        pinnedFoldedAfterReload === true &&
        ungroupedTint !== null &&
        ungroupedTint.head.background === greenBg &&
        ungroupedTint.row.source === "group" &&
        ungroupedTintOnB === true &&
        beforeUp.at(-1) === "Ungrouped" &&
        afterVirtualUp !== null &&
        virtualUpOnB !== null &&
        afterVirtualDrag !== null &&
        ungroupedFolded === true &&
        ungroupedOpenOnB,
      `pin icon ${pinnedIcon}, Pinned menu ${JSON.stringify(pinnedMenu)}, rename or delete ${virtualButtons}, folded ${pinnedFolded} after a reload ${pinnedFoldedAfterReload}, tint ${JSON.stringify(ungroupedTint)} (green ${greenBg}) page B ${ungroupedTintOnB}, before ${JSON.stringify(beforeUp)}, after the arrow ${JSON.stringify(afterVirtualUp)} page B ${JSON.stringify(virtualUpOnB)}, after the drag ${JSON.stringify(afterVirtualDrag)}, Ungrouped folded ${ungroupedFolded} open on B ${ungroupedOpenOnB}`,
    )

    // 21. Unit 38B (Q-A 31.7): the sort button above the list. Its menu has
    // Name, Date changed, Date created, Custom, and Reverse order. The kind
    // is saved on this machine only. Reverse order is off in Custom.
    const sortLabel = (target) => target.locator(".x-sidebar-sort-label").textContent()
    const pickSort = async (target, action) => {
      await target.locator(".x-sidebar-sort-button").click()
      await target.locator(MENU).waitFor({ timeout: 5000 })
      const facts = await menuFacts(target)
      await target.locator(`${MENU} .x-row-menu-item[data-action="${action}"]`).click()
      return facts
    }
    const ungroupedOrder = async (target, want) =>
      waitUntil(async () => {
        const order = sortOrder(await sidebarFacts(target), "Ungrouped")
        return JSON.stringify(order) === JSON.stringify(want) ? order : null
      }, 5000)
    const defaultLabel = await sortLabel(page)
    await page.locator(".x-sidebar-sort-button").click()
    await page.locator(MENU).waitFor({ timeout: 5000 })
    const sortMenu = await menuFacts(page)
    await page.screenshot({ path: path.join(outDir, "sort-menu.png"), clip: { x: 0, y: 0, width: 760, height: 900 } })
    await page.keyboard.press("Escape")
    const changedOrder = await ungroupedOrder(page, ["Sort B", "Sort A", "Sort C"])
    await pickSort(page, "kind:name")
    const nameOrder = await ungroupedOrder(page, ["Sort A", "Sort B", "Sort C"])
    const nameLabel = await sortLabel(page)
    await pickSort(page, "reverse")
    const reversedOrder = await ungroupedOrder(page, ["Sort C", "Sort B", "Sort A"])
    const reversedLabel = await sortLabel(page)
    await pickSort(page, "reverse")
    await pickSort(page, "kind:created")
    const createdOrder = await ungroupedOrder(page, ["Sort B", "Sort A", "Sort C"])
    const customMenuFacts = await pickSort(page, "kind:custom").then(() => pickSort(page, "kind:name"))
    await page.reload()
    await page.locator("#editor-root .milkdown").first().waitFor({ timeout: TIMEOUT_MS })
    const labelAfterReload = await sortLabel(page)
    const labelOnB = await sortLabel(pageB)
    const keysOf = (facts) => (facts?.items ?? []).map((item) => item.key)
    add(
      'Unit 38B: the sort button shows "Sort: Date changed" first; its menu lists Name, Date changed, Date created, Custom, Reverse order with a check on the kind; Name sorts A to Z, Reverse order flips it, Date created puts the newest first, Reverse order is off in Custom, and the kind survives a reload on this page only',
      defaultLabel === "Sort: Date changed" &&
        JSON.stringify(keysOf(sortMenu)) === JSON.stringify(["kind:name", "kind:changed", "kind:created", "kind:custom", "reverse"]) &&
        sortMenu?.items.find((item) => item.key === "kind:changed")?.checked === "true" &&
        changedOrder !== null &&
        nameOrder !== null &&
        nameLabel === "Sort: Name" &&
        reversedOrder !== null &&
        reversedLabel === "Sort: Name, reversed" &&
        createdOrder !== null &&
        customMenuFacts?.items.find((item) => item.key === "reverse")?.disabled === true &&
        labelAfterReload === "Sort: Name" &&
        labelOnB === "Sort: Date changed",
      `default "${defaultLabel}", menu ${JSON.stringify(sortMenu?.items.map((item) => [item.key, item.checked, item.disabled]))}, changed ${JSON.stringify(changedOrder)}, name ${JSON.stringify(nameOrder)} "${nameLabel}", reversed ${JSON.stringify(reversedOrder)} "${reversedLabel}", created ${JSON.stringify(createdOrder)}, menu in Custom ${JSON.stringify(customMenuFacts?.items.map((item) => [item.key, item.checked, item.disabled]))}, after a reload "${labelAfterReload}", page B "${labelOnB}"`,
    )

    // 22. Unit 38B (Q-A 31.7): a drag of a row between two rows shows a drop
    // line, places the row there, and switches the sort to Custom with the
    // message "Sort: Custom". The order reaches the second page in Custom. A
    // drop on a line in another section moves the document there too.
    const rowLine = () =>
      page.evaluate(() => {
        const lines = [...document.querySelectorAll(".x-sidebar-item.is-row-drop-before, .x-sidebar-item.is-row-drop-after")]
        const line = lines[0]
        if (!line) return { count: 0 }
        const before = line.classList.contains("is-row-drop-before")
        return { count: lines.length, id: line.getAttribute("data-document-id"), before, height: getComputedStyle(line, before ? "::before" : "::after").height }
      })
    const dragRow = async (fromRoom, toRoom, place, shot) => {
      const from = await rowLocator(page, fromRoom).locator(".x-sidebar-item-title").boundingBox()
      const to = await rowLocator(page, toRoom).boundingBox()
      await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2)
      await page.mouse.down()
      await page.mouse.move(to.x + to.width / 2, place === "before" ? to.y + 3 : to.y + to.height - 3, { steps: 8 })
      await sleep(120)
      const line = await rowLine()
      if (shot) await page.screenshot({ path: path.join(outDir, shot), clip: { x: 0, y: 0, width: 760, height: 900 } })
      await page.mouse.up()
      await sleep(150)
      return line
    }
    const nameBeforeDrag = await ungroupedOrder(page, ["Sort A", "Sort B", "Sort C"])
    const lineBetween = await dragRow(sortC, sortA, "before", "drop-line-rows.png")
    const customOrder = await ungroupedOrder(page, ["Sort C", "Sort A", "Sort B"])
    const labelAfterDrop = await sortLabel(page)
    const statusAfterDrop = await page.locator(".x-sidebar-sort-status").textContent()
    const linesLeft = await page.locator(".is-row-drop-before, .is-row-drop-after").count()
    const openedByDrop = await roomOf(page)
    await pickSort(pageB, "kind:custom")
    const customOnB = await ungroupedOrder(pageB, ["Sort C", "Sort A", "Sort B"])
    const workFacts = sectionByName(await sidebarFacts(page), "Work")
    if (workFacts?.expanded === "false") await headerOf("Work").locator(".x-sidebar-section-toggle").click()
    const lineInWork = await dragRow(sortB, beta, "after", null)
    const movedByLine = await waitUntil(async () => {
      const facts = await sidebarFacts(page)
      const work = sectionByName(facts, "Work")?.rows ?? []
      return work.indexOf(sortB) === work.indexOf(beta) + 1 && !sectionByName(facts, "Ungrouped")?.rows.includes(sortB) ? work : null
    }, 5000)
    const workOnB = await waitUntil(async () => {
      const work = sectionByName(await sidebarFacts(pageB), "Work")?.rows ?? []
      return work.indexOf(sortB) === work.indexOf(beta) + 1 ? work : null
    })
    add(
      'Unit 38B: a mouse drag of a row onto the top half of another row shows one 4 px drop line there, places the row before it, switches the sort to "Sort: Custom" with the message "Sort: Custom", opens nothing, and the second page in Custom shows the same order; a drop on the line after a row of the group Work moves the document into Work at that place on both pages',
      nameBeforeDrag !== null &&
        lineBetween.count === 1 &&
        lineBetween.id === sortA &&
        lineBetween.before === true &&
        lineBetween.height === "4px" &&
        customOrder !== null &&
        labelAfterDrop === "Sort: Custom" &&
        statusAfterDrop === "Sort: Custom" &&
        linesLeft === 0 &&
        openedByDrop === sortB &&
        customOnB !== null &&
        lineInWork.count === 1 &&
        lineInWork.height === "4px" &&
        movedByLine !== null &&
        workOnB !== null,
      `name ${JSON.stringify(nameBeforeDrag)}, line ${JSON.stringify(lineBetween)}, custom ${JSON.stringify(customOrder)}, label "${labelAfterDrop}", status "${statusAfterDrop}", lines left ${linesLeft}, open room ${openedByDrop} (want ${sortB}), page B ${JSON.stringify(customOnB)}, line in Work ${JSON.stringify(lineInWork)}, Work ${JSON.stringify(movedByLine)}, Work on B ${JSON.stringify(workOnB)}`,
    )
    await headerOf("Ungrouped").click({ button: "right" })
    await page.locator(MENU).waitFor({ timeout: 5000 })
    await page.locator(`${MENU} .x-row-menu-item[data-action="color"]`).click()
    await page.locator(`${MENU} .x-row-menu-item[data-color="none"]`).click()

    // 20. Unit 38F (Q-A 34.3, 34.4, 34.5): file icons, the emoji picker,
    // the icon rail, the fold icon, the version text, and the format guide.
    const f38Version = JSON.parse(await readFile(path.join(EDITOR_DIR, "package.json"), "utf-8")).version
    // 20a. Every row shows a page icon, tinted by the colour tag of the row.
    await rowMenuAction(page, sortC, "color")
    await page.locator(`${MENU} .x-row-menu-item[data-color="blue"]`).click()
    const blueText = await variableColor(page, "--x-color-text-blue")
    const tintedIcon = await waitUntil(async () => {
      const facts = await rowIconFacts(page, sortC)
      return facts && facts.kind === "page" && facts.color === blueText ? facts : null
    }, 5000)
    const iconCounts = await page.evaluate(() => ({
      rows: document.querySelectorAll(".x-sidebar-list .x-sidebar-item").length,
      icons: document.querySelectorAll(".x-sidebar-list .x-sidebar-item .x-sidebar-item-icon").length,
      pages: document.querySelectorAll(".x-sidebar-list .x-sidebar-item .x-sidebar-item-icon[data-icon='page'] svg").length,
    }))
    const untintedIcon = await rowIconFacts(page, alpha)
    await sidebarShot("icons-38f-light.png")
    add(
      "Unit 38F: every row shows a page icon (an svg that the screen reader skips), and the page icon takes the colour of the colour tag of its row",
      tintedIcon !== null && iconCounts.rows > 5 && iconCounts.rows === iconCounts.icons && iconCounts.pages === iconCounts.icons && tintedIcon.hidden === "true" && untintedIcon?.color !== blueText,
      `rows ${JSON.stringify(iconCounts)}, tinted ${JSON.stringify(tintedIcon)}, want ${blueText}, untinted ${JSON.stringify(untintedIcon)}`,
    )
    // 20b. "Choose icon" opens a small picker. A text of two emoji is
    // refused. One click on an emoji sets it. A second page sees it.
    await rowMenuAction(page, sortC, "icon")
    const picker = page.locator(".x-icon-picker")
    await picker.waitFor({ timeout: 5000 })
    const pickerFacts = await page.evaluate(() => {
      const element = document.querySelector(".x-icon-picker")
      const box = element.getBoundingClientRect()
      return {
        role: element.getAttribute("role"),
        label: element.getAttribute("aria-label"),
        emoji: element.querySelectorAll(".x-icon-picker-emoji").length,
        groups: element.querySelectorAll(".x-icon-picker-grid").length,
        input: element.querySelectorAll("input.x-icon-picker-input").length,
        apply: element.querySelector("button.x-icon-picker-apply")?.textContent ?? null,
        inside: box.left >= 0 && box.top >= 0 && box.right <= innerWidth && box.bottom <= innerHeight,
      }
    })
    await page.locator(".x-icon-picker-input").fill("ab")
    await page.keyboard.press("Enter")
    const refused = await page.evaluate(() => ({
      open: document.querySelector(".x-icon-picker") !== null,
      hint: document.querySelector(".x-icon-picker-hint")?.textContent ?? null,
      invalid: document.querySelector(".x-icon-picker-input")?.getAttribute("aria-invalid") ?? null,
    }))
    const pickedBefore = await rowIconFacts(page, sortC)
    await page.locator('.x-icon-picker-emoji[data-icon="\u{1F4DD}"]').click()
    const memoOnA = await waitUntil(async () => {
      const facts = await rowIconFacts(page, sortC)
      return facts?.kind === "emoji" && facts.text === "\u{1F4DD}" ? facts : null
    }, 5000)
    const memoOnB = await waitUntil(async () => {
      const facts = await rowIconFacts(pageB, sortC)
      return facts?.kind === "emoji" && facts.text === "\u{1F4DD}" ? facts : null
    }, 8000)
    const pickerGone = await page.locator(".x-icon-picker").count()
    const focusAfterPick = await focusDescription(page)
    // Any emoji can be typed. A fox is not in the grid.
    await rowMenuAction(page, sortC, "icon")
    await page.locator(".x-icon-picker").waitFor({ timeout: 5000 })
    await page.locator(".x-icon-picker-input").fill("\u{1F98A}")
    await page.keyboard.press("Enter")
    const foxOnA = await waitUntil(async () => ((await rowIconFacts(page, sortC))?.text === "\u{1F98A}" ? true : null), 5000)
    const foxOnB = await waitUntil(async () => ((await rowIconFacts(pageB, sortC))?.text === "\u{1F98A}" ? true : null), 8000)
    await sidebarShot("icons-emoji-38f-light.png")
    await setTheme("solarized-dark")
    await sidebarShot("icons-emoji-38f-dark.png")
    await setTheme("default")
    await openRowMenu(page, sortC)
    const menuWithIcon = await menuFacts(page)
    await page.keyboard.press("Escape")
    await page.locator(MENU).waitFor({ state: "detached", timeout: 5000 }).catch(() => {})
    add(
      'Unit 38F: "Choose icon" opens a dialog inside the window with 4 groups of 48 emoji, a text field, and a "Use" button; two letters show "Type or paste one emoji." and keep it open; a click on an emoji sets it, closes the picker, returns the focus to the "..." button, and the second page shows it; a typed emoji that is not in the grid works too; the row menu then lists "Remove icon"',
      pickerFacts.role === "dialog" &&
        pickerFacts.label === "Choose icon for Sort C" &&
        pickerFacts.emoji === 48 &&
        pickerFacts.groups === 4 &&
        pickerFacts.input === 1 &&
        pickerFacts.apply === "Use" &&
        pickerFacts.inside &&
        refused.open &&
        refused.hint === "Type or paste one emoji." &&
        refused.invalid === "true" &&
        pickedBefore?.kind === "page" &&
        memoOnA !== null &&
        memoOnB !== null &&
        pickerGone === 0 &&
        focusAfterPick.includes("x-sidebar-item-menu") &&
        foxOnA !== null &&
        foxOnB !== null &&
        menuWithIcon !== null &&
        JSON.stringify(menuWithIcon.items.map((item) => item.key)) === JSON.stringify(["pin", "template", "rename", "move", "color", "icon", "removeIcon", "split", "delete"]),
      `picker ${JSON.stringify(pickerFacts)}, refused ${JSON.stringify(refused)}, before ${JSON.stringify(pickedBefore)}, A ${JSON.stringify(memoOnA)}, B ${JSON.stringify(memoOnB)}, picker count ${pickerGone}, focus ${focusAfterPick}, fox A ${foxOnA} B ${foxOnB}, menu ${JSON.stringify(menuWithIcon?.items.map((item) => item.key))}`,
    )
    // 20c. The icon rail. With the sidebar closed, a 44 px strip shows one
    // icon for each file in the order of the sidebar.
    await page.locator(".x-sidebar-collapse-button").click()
    const railClosed = await waitUntil(async () => {
      const facts = await railFacts(page)
      return facts.collapsed && facts.items.length > 0 && Math.abs(facts.width - 44) < 0.6 ? facts : null
    }, 5000)
    const openRoom = await roomOf(page)
    const foxItem = railClosed?.items.find((item) => item.id === sortC) ?? null
    const betaItem = railClosed?.items.find((item) => item.id === beta) ?? null
    await sidebarShot("rail-38f-light.png")
    const railLight = path.join(outDir, "rail-38f-light.png")
    await setTheme("solarized-dark")
    await sidebarShot("rail-38f-dark.png")
    await setTheme("default")
    await page.locator(`.x-sidebar-rail-item[data-document-id="${beta}"]`).click()
    await page.waitForFunction((want) => new URL(location.href).searchParams.get("room") === want, beta, { timeout: TIMEOUT_MS })
    const railAfterClick = await waitUntil(async () => {
      const facts = await railFacts(page)
      return facts.items.filter((item) => item.current).map((item) => item.id).join() === beta ? facts : null
    }, 5000)
    const viewportBefore = page.viewportSize()
    await page.setViewportSize({ width: 1280, height: 300 })
    const railScroll = await waitUntil(async () => {
      const facts = await railFacts(page)
      return facts.scrollHeight > facts.clientHeight ? facts : null
    }, 5000)
    await page.setViewportSize(viewportBefore ?? { width: 1280, height: 900 })
    await page.emulateMedia({ media: "print" })
    const printDisplay = await page.evaluate(() => getComputedStyle(document.querySelector("#sidebar-root")).display)
    await page.emulateMedia({ media: null })
    await page.locator(".x-sidebar-collapse-button").click()
    const railOpen = await waitUntil(async () => {
      const facts = await railFacts(page)
      return !facts.collapsed && facts.width > 100 && facts.items.length === 0 ? facts : null
    }, 5000)
    add(
      "Unit 38F: a closed sidebar is a 44 px rail that shows one button for each file in the order of the sidebar (the folded ones too), with the title as title and aria-label, the emoji or the page icon, a gap before each section, and a mark on the open file; a click opens the file and moves the mark; the rail scrolls in a short window; print hides it; an open sidebar has no rail buttons",
      railClosed !== null &&
        railClosed.railDisplay === "flex" &&
        railClosed.overflowY === "auto" &&
        railClosed.listDisplay === "none" &&
        JSON.stringify(railClosed.items.map((item) => item.id)) === JSON.stringify(railClosed.rows) &&
        railClosed.items.every((item) => item.title && item.title === item.label && item.width >= 30) &&
        railClosed.items.some((item) => item.start && item.marginTop > 0) &&
        railClosed.items.filter((item) => item.current).map((item) => item.id).join() === openRoom &&
        railClosed.items.find((item) => item.current)?.ariaCurrent === "true" &&
        foxItem?.kind === "emoji" &&
        foxItem.text === "\u{1F98A}" &&
        betaItem?.kind === "page" &&
        betaItem.title === "Groups Beta" &&
        railAfterClick !== null &&
        railScroll !== null &&
        printDisplay === "none" &&
        railOpen !== null,
      `closed ${JSON.stringify(railClosed && { ...railClosed, items: railClosed.items.length, rows: railClosed.rows.length })}, same order ${railClosed ? JSON.stringify(railClosed.items.map((item) => item.id)) === JSON.stringify(railClosed.rows) : null}, fox ${JSON.stringify(foxItem)}, beta ${JSON.stringify(betaItem)}, current ${JSON.stringify(railClosed?.items.filter((item) => item.current).map((item) => item.id))} (open ${openRoom}), after click ${JSON.stringify(railAfterClick?.items.filter((item) => item.current).map((item) => item.id))}, scroll ${railScroll?.scrollHeight}/${railScroll?.clientHeight}, print ${printDisplay}, open again ${JSON.stringify(railOpen && { width: railOpen.width, items: railOpen.items.length })}, picture ${railLight}`,
    )
    // 20d. "Remove icon" goes back to the page icon on both pages.
    await rowMenuAction(page, sortC, "removeIcon")
    const pageAgainA = await waitUntil(async () => ((await rowIconFacts(page, sortC))?.kind === "page" ? true : null), 5000)
    const pageAgainB = await waitUntil(async () => ((await rowIconFacts(pageB, sortC))?.kind === "page" ? true : null), 8000)
    await rowMenuAction(page, sortC, "color")
    await page.locator(`${MENU} .x-row-menu-item[data-color="none"]`).click()
    add(
      'Unit 38F: "Remove icon" goes back to the page icon on both pages',
      pageAgainA !== null && pageAgainB !== null,
      `A ${pageAgainA}, B ${pageAgainB}`,
    )
    // 20e. A group folds by a click on its icon or its name. No chevron,
    // and the icons of a group, Pinned, and Ungrouped start at the same x.
    const workHeader = headerOf("Work")
    const workBefore = sectionByName(await sidebarFacts(page), "Work")
    if (workBefore?.expanded === "false") await workHeader.locator(".x-sidebar-section-toggle").click()
    const workOpen = await waitUntil(async () => {
      const facts = await headerIconFacts(page)
      const work = facts.sections.find((section) => section.name === "Work")
      return work?.expanded === "true" && work.icon === "folder-open" ? facts : null
    }, 5000)
    await workHeader.locator(".x-sidebar-section-icon").click()
    const workFolded = await waitUntil(async () => {
      const facts = await headerIconFacts(page)
      const work = facts.sections.find((section) => section.name === "Work")
      return work?.expanded === "false" && work.icon === "folder" ? facts : null
    }, 5000)
    const listHiddenWhenFolded = (sectionByName(await sidebarFacts(page), "Work")?.listHidden ?? false) === true
    await sidebarShot("folders-38f-light.png")
    await setTheme("solarized-dark")
    await sidebarShot("folders-38f-dark.png")
    await setTheme("default")
    await headerOf("Work").locator(".x-sidebar-section-name").click()
    const workUnfolded = await waitUntil(async () => {
      const facts = await headerIconFacts(page)
      const work = facts.sections.find((section) => section.name === "Work")
      return work?.expanded === "true" && work.icon === "folder-open" ? facts : null
    }, 5000)
    await rowMenuAction(page, sortC, "pin")
    const aligned = await waitUntil(async () => {
      const facts = await headerIconFacts(page)
      return facts.sections.some((section) => section.kind === "pinned") ? facts : null
    }, 5000)
    await sidebarShot("folders-38f-pinned-light.png")
    const lefts = aligned ? aligned.sections.map((section) => ({ kind: section.kind, left: section.iconLeft, indent: (section.iconLeft ?? 0) - (section.headerLeft ?? 0), gap: (section.nameLeft ?? 0) - (section.iconRight ?? 0), icon: section.icon, tag: section.tag })) : []
    const sameLeft = lefts.length > 2 && lefts.every((entry) => entry.left !== null && Math.abs(entry.left - lefts[0].left) < 0.6)
    await rowMenuAction(page, sortC, "pin")
    await waitUntil(async () => ((await headerIconFacts(page)).sections.some((section) => section.kind === "pinned") ? null : true), 5000)
    add(
      "Unit 38F: a group shows a closed folder icon when folded and an open folder icon when open, a click on the icon or on the name folds it, the header is a button with aria-expanded, no chevron element exists, the icons of every header (group, Pinned, Ungrouped) start at the same x, no more than 16 px from the header edge, with a gap of 0 to 8 px to the name",
      workOpen !== null &&
        workOpen.chevrons === 0 &&
        workFolded !== null &&
        listHiddenWhenFolded &&
        workUnfolded !== null &&
        aligned !== null &&
        aligned.chevrons === 0 &&
        sameLeft &&
        lefts.every((entry) => entry.tag === "BUTTON" && entry.indent >= 0 && entry.indent <= 16 && entry.gap >= 0 && entry.gap <= 8),
      `open ${JSON.stringify(workOpen?.sections.find((section) => section.name === "Work"))}, folded ${JSON.stringify(workFolded?.sections.find((section) => section.name === "Work"))}, list hidden ${listHiddenWhenFolded}, chevrons ${aligned?.chevrons}, lefts ${JSON.stringify(lefts)}`,
    )
    // 20f. The version text sits right of the word "Synced", outside the
    // button that opens the settings, small and grey.
    const versionA = await versionFacts(page)
    await page.locator(".x-word-count-bar").screenshot({ path: path.join(outDir, "version-38f-light.png") })
    await setTheme("solarized-dark")
    await page.locator(".x-word-count-bar").screenshot({ path: path.join(outDir, "version-38f-dark.png") })
    await setTheme("default")
    add(
      'Unit 38F: the status row shows "v<version>" right of the word "Synced", outside the connection button, smaller than that word, in the muted colour, with the title "x-editor <version>"',
      versionA !== null &&
        versionA.text === `v${f38Version}` &&
        versionA.title === `x-editor ${f38Version}` &&
        versionA.insideToggle === false &&
        versionA.label === "Synced" &&
        versionA.visible &&
        versionA.versionLeft >= versionA.toggleRight - 0.5 &&
        versionA.versionLeft >= versionA.labelRight &&
        Math.abs(versionA.versionCenter - versionA.labelCenter) <= 6 &&
        versionA.versionSize < versionA.labelSize &&
        versionA.versionColor === versionA.muted,
      JSON.stringify(versionA),
    )
    // 20h. Unit 38J (Q-A 38.2 "Left, after the word count"): the status line
    // shows the file path after the word count. In the browser it is the
    // sync folder path from the group name and the title. A long path gets a
    // middle ellipsis (the start and the file name stay). A click copies the
    // path. The path follows a rename and a move.
    const longGroup = "Quarterly planning notes and meeting minutes for the whole product team across every region of the year"
    await page.locator(".x-sidebar-new-group").click()
    await nameField.fill(longGroup)
    await nameField.press("Enter")
    await waitUntil(async () => (groupNames(await sidebarFacts(page)).includes(longGroup) ? true : null), 8000)
    const pathRoom = await newDocument(page, "Path check", "Path body.")
    const ungroupedPath = await waitUntil(async () => {
      const facts = await statusPathFacts(page)
      return facts.shown && facts.title === "Path check.md" ? facts : null
    }, 8000)
    await rowMenuAction(page, pathRoom, "move")
    await page.locator(".x-palette-backdrop:not([hidden])").waitFor({ timeout: 5000 })
    await page.locator(".x-palette-input").fill("Quarterly planning")
    await page.keyboard.press("Enter")
    await waitUntil(async () => (sectionByName(await sidebarFacts(page), longGroup)?.rows.includes(pathRoom) ? true : null), 5000)
    const inGroup = await waitUntil(async () => {
      const facts = await statusPathFacts(page)
      return facts.shown && facts.title === `${longGroup}/Path check.md` ? facts : null
    }, 8000)
    await page.screenshot({ path: path.join(outDir, "status-path-long-browser.png") })
    await page.locator(".x-word-count-bar").screenshot({ path: path.join(outDir, "status-path-bar-light.png") })
    await page.evaluate(() => {
      window.__xCopied = null
      Object.defineProperty(navigator.clipboard, "writeText", {
        configurable: true,
        value: async (text) => {
          window.__xCopied = text
        },
      })
    })
    await page.locator(".x-status-path").click()
    const copied = await waitUntil(async () => ((await page.evaluate(() => window.__xCopied)) !== null ? true : null), 3000)
    const copiedText = await page.evaluate(() => window.__xCopied)
    const copiedNote = (await waitUntil(async () => ((await statusPathFacts(page)).note !== "" ? (await statusPathFacts(page)).note : null), 3000)) ?? ""
    await page.mouse.move(900, 600)
    await page.locator(".x-status-path").click({ button: "right" })
    const menuAfterRight = await page.locator(MENU).count()
    await page.keyboard.press("Escape")
    // A rename follows: the title is the file name.
    await page.locator(".x-title-input").fill("Path renamed")
    await page.locator(".x-title-input").press("Enter")
    const afterRename = await waitUntil(async () => {
      const facts = await statusPathFacts(page)
      return facts.shown && facts.title === `${longGroup}/Path renamed.md` ? facts : null
    }, 8000)
    // A move to another group follows.
    await rowMenuAction(page, pathRoom, "move")
    await page.locator(".x-palette-backdrop:not([hidden])").waitFor({ timeout: 5000 })
    await page.locator(".x-palette-input").fill("Work")
    await page.keyboard.press("Enter")
    const afterMove = await waitUntil(async () => {
      const facts = await statusPathFacts(page)
      return facts.shown && facts.title === "Work/Path renamed.md" ? facts : null
    }, 8000)
    // A name with a bad character changes by the name rule of the sync folder.
    await page.locator(".x-title-input").fill("Plan: A/B?")
    await page.locator(".x-title-input").press("Enter")
    const afterBadName = await waitUntil(async () => {
      const facts = await statusPathFacts(page)
      return facts.shown && facts.title === "Work/Plan- A-B-.md" ? facts : null
    }, 8000)
    add(
      "Unit 38J: the status line shows the file path after the word count and before the save indicator and the connection control. In the browser it is the group name and the title with .md (no group: the file name only). A long path keeps its start and its file name, with an ellipsis in the middle, and the line does not grow sideways. A click copies the full path and shows Path copied. A rename, a move, and a bad character in the title change the path",
      ungroupedPath !== null &&
        ungroupedPath.head === "" &&
        ungroupedPath.tail === "Path check.md" &&
        ungroupedPath.separator === "\u00B7" &&
        ungroupedPath.afterCount === true &&
        inGroup !== null &&
        inGroup.head === longGroup &&
        inGroup.tail === "/Path check.md" &&
        inGroup.text === `${longGroup}/Path check.md` &&
        inGroup.label === `File path: ${longGroup}/Path check.md. Press to copy.` &&
        inGroup.headOverflow === "ellipsis" &&
        inGroup.headClipped === true &&
        inGroup.tailWhole === true &&
        inGroup.tailInside === true &&
        inGroup.afterCount === true &&
        inGroup.beforeSave === true &&
        inGroup.beforeToggle === true &&
        inGroup.barOverflow === false &&
        copied !== null &&
        copiedText === `${longGroup}/Path check.md` &&
        copiedNote === "Path copied" &&
        menuAfterRight === 0 &&
        afterRename !== null &&
        afterMove !== null &&
        afterBadName !== null,
      `no group ${JSON.stringify(ungroupedPath)}, in the long group ${JSON.stringify(inGroup)}, copied ${JSON.stringify(copiedText)} note ${JSON.stringify(copiedNote)}, menu after a right click ${menuAfterRight}, renamed ${JSON.stringify(afterRename?.title)}, moved ${JSON.stringify(afterMove?.title)}, bad name ${JSON.stringify(afterBadName?.title)}`,
    )
    await setTheme("solarized-dark")
    await page.locator(".x-word-count-bar").screenshot({ path: path.join(outDir, "status-path-bar-dark.png") })
    await setTheme("default")

    // 20g. Unit 38H: the guide that the app makes by itself, on fresh hubs.
    await runGuideRows({ add, browser: chromiumBrowser, appOrigin, startHub, work, outDir, extraHubs })

    add("No console error in the two Chromium pages", consoleErrors.length === 0, consoleErrors.length === 0 ? "none" : JSON.stringify(consoleErrors))
    await contextA.close()
    await contextB.close()

    // 12. The iPad web app over https in WebKit.
    const webkitBrowser = await webkit.launch()
    browsers.push(webkitBrowser)
    const ipad = await webkitBrowser.newContext({ ...devices[DEVICE], ignoreHTTPSErrors: true })
    const ipadPage = await ipad.newPage()
    const ipadErrors = []
    ipadPage.on("console", (message) => {
      if (message.type() === "error") ipadErrors.push(message.text())
    })
    const ipadFailed = []
    ipadPage.on("response", (response) => {
      if (response.status() >= 400) ipadFailed.push(`${response.status()} ${new URL(response.url()).pathname}`)
    })
    await ipadPage.goto(`${webOrigin}/`, { timeout: TIMEOUT_MS })
    await ipadPage.waitForSelector(".milkdown .ProseMirror", { timeout: TIMEOUT_MS })
    await ipadPage.waitForFunction(() => document.querySelector(".x-connection-label")?.textContent === "Synced", undefined, { timeout: TIMEOUT_MS })
    const ipadGroups = await waitUntil(async () => {
      const names = groupNames(await sidebarFacts(ipadPage))
      return names.includes("Personal") && names.includes("Later") ? names : null
    })
    const actionOpacity = await ipadPage.evaluate(() => {
      const actions = document.querySelector(".x-sidebar-group-actions")
      return actions ? getComputedStyle(actions).opacity : null
    })
    await rowMenuAction(ipadPage, gamma, "move", { tap: true })
    await ipadPage.locator(".x-palette-backdrop:not([hidden])").waitFor({ timeout: 5000 })
    await ipadPage.locator(".x-palette-option", { has: ipadPage.locator(".x-palette-option-label", { hasText: "Later" }) }).first().tap()
    const ipadMoved = await waitUntil(async () => (sectionByName(await sidebarFacts(ipadPage), "Later")?.rows.includes(gamma) ? true : null), 5000)
    await ipadPage.screenshot({ path: path.join(outDir, "groups-ipad.png") })
    add(
      `WebKit, "${DEVICE}" over https: the groups of the hub show, the group actions show with no hover, and a tap on the "..." button, a tap on "Move to group", and a tap on a group moves the document`,
      ipadGroups !== null && actionOpacity === "1" && ipadMoved === true,
      `groups ${JSON.stringify(ipadGroups)}, Rename opacity ${actionOpacity}, moved ${ipadMoved}`,
    )
    // Unit 38F: the iPad web app shows the version of the build that it runs.
    const ipadVersion = await versionFacts(ipadPage)
    add(
      `Unit 38F, WebKit "${DEVICE}": the status row shows "v<version>" right of "Synced", outside the connection button, so an old build of the iPad web app is easy to see`,
      ipadVersion !== null &&
        ipadVersion.text === `v${f38Version}` &&
        ipadVersion.insideToggle === false &&
        ipadVersion.label === "Synced" &&
        ipadVersion.visible &&
        ipadVersion.versionLeft >= ipadVersion.toggleRight - 0.5 &&
        Math.abs(ipadVersion.versionCenter - ipadVersion.labelCenter) <= 6,
      JSON.stringify(ipadVersion),
    )
    await openPaletteAndRun(ipadPage, "Open today's note", { tap: true, pick: "Open today's note" })
    const ipadDaily = await waitUntil(async () => ((await roomOf(ipadPage)) === dailyRoom ? dailyRoom : null))
    await openPaletteAndRun(ipadPage, "New from template", { tap: true, pick: "New from template: Meeting" })
    let lastIpadFacts = null
    const ipadCopy = await waitUntil(async () => {
      lastIpadFacts = await formatFacts(ipadPage)
      return lastIpadFacts.h1 === `Meeting ${dateKey(new Date())}` && lastIpadFacts.code.length > 0 ? lastIpadFacts : null
    }, 15000)
    add(
      'WebKit iPad: "Open today\'s note" from the palette row opens the same daily note as Chromium, and "New from template: Meeting" fills the placeholders and keeps the formats',
      ipadDaily === dailyRoom && ipadCopy !== null && ipadCopy.docLinks.length === 1,
      `daily ${ipadDaily} (Chromium ${dailyRoom}), copy ${JSON.stringify(ipadCopy ?? lastIpadFacts)}, room ${await roomOf(ipadPage)}, title "${await ipadPage.locator(".x-title-input").inputValue()}"`,
    )
    // Unit 38B (Q-A 31.7): a drag by finger. A short touch that moves at
    // once scrolls and drags nothing. A hold of 500 ms arms the drag, a
    // move shows the drop line, and the lift places the row and switches
    // the sort to Custom. WHY synthetic pointer events: Playwright has no
    // touch move in WebKit, the same way as the long-press row of
    // `verify-ipad-browser.mjs`.
    const touchDrag = (target, fromRoom, toRoom, { holdMs, earlyMovePx = 0 }) =>
      target.evaluate(
        async ({ fromRoom, toRoom, holdMs, earlyMovePx }) => {
          const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
          const title = document.querySelector(`.x-sidebar-item[data-document-id="${fromRoom}"] .x-sidebar-item-title`)
          const to = document.querySelector(`.x-sidebar-item[data-document-id="${toRoom}"]`)
          if (!title || !to) return { error: "no row" }
          const start = title.getBoundingClientRect()
          const box = to.getBoundingClientRect()
          const x = start.left + start.width / 2
          const y = start.top + start.height / 2
          const fire = (type, px, py) => {
            const element = type === "pointerdown" ? title : (document.elementFromPoint(px, py) ?? document.body)
            element.dispatchEvent(new PointerEvent(type, { pointerType: "touch", pointerId: 42, isPrimary: true, bubbles: true, cancelable: true, composed: true, clientX: px, clientY: py, button: 0, buttons: type === "pointerup" ? 0 : 1 }))
          }
          const facts = { armed: false, dragging: false, line: null, menuAfter: 0 }
          fire("pointerdown", x, y)
          if (earlyMovePx > 0) {
            await wait(100)
            fire("pointermove", x, y + earlyMovePx)
          }
          await wait(holdMs)
          facts.armed = document.querySelector(".x-sidebar-item.is-drag-armed") !== null
          const endY = box.bottom - 3
          for (let step = 1; step <= 6; step += 1) {
            fire("pointermove", x, y + ((endY - y) * step) / 6)
            await wait(30)
          }
          facts.dragging = document.querySelector(".x-sidebar-list.is-pointer-dragging") !== null
          const line = document.querySelector(".x-sidebar-item.is-row-drop-before, .x-sidebar-item.is-row-drop-after")
          facts.line = line ? { id: line.getAttribute("data-document-id"), after: line.classList.contains("is-row-drop-after") } : null
          fire("pointerup", x, endY)
          await wait(200)
          facts.menuAfter = document.querySelectorAll(".x-row-menu").length
          return facts
        },
        { fromRoom, toRoom, holdMs, earlyMovePx },
      )
    const ipadOrder = async () => (sectionByName(await sidebarFacts(ipadPage), "Ungrouped")?.titles ?? []).filter((title) => title === "Sort A" || title === "Sort C")
    const ipadBefore = await waitUntil(async () => {
      const order = await ipadOrder()
      return order.length === 2 ? order : null
    }, 5000)
    const ipadLabelBefore = await ipadPage.locator(".x-sidebar-sort-label").textContent()
    const scrollTouch = await touchDrag(ipadPage, sortA, sortC, { holdMs: 600, earlyMovePx: 20 })
    const afterScrollTouch = await ipadOrder()
    const holdTouch = await touchDrag(ipadPage, sortA, sortC, { holdMs: 600 })
    const ipadAfter = await waitUntil(async () => {
      const order = await ipadOrder()
      return JSON.stringify(order) === JSON.stringify(["Sort C", "Sort A"]) ? order : null
    }, 5000)
    const ipadLabelAfter = await ipadPage.locator(".x-sidebar-sort-label").textContent()
    const ipadStatus = await ipadPage.locator(".x-sidebar-sort-status").textContent()
    await ipadPage.screenshot({ path: path.join(outDir, "sidebar-ipad-38b.png") })
    add(
      `Unit 38B, WebKit "${DEVICE}": a touch that moves 20 px before the hold drags nothing; a 500 ms hold arms the drag of a row, a move shows the drop line, the lift places the row there, closes the long-press menu, and switches the sort to "Sort: Custom"`,
      ipadBefore !== null &&
        ipadLabelBefore === "Sort: Date changed" &&
        !("error" in scrollTouch) &&
        scrollTouch.armed === false &&
        scrollTouch.dragging === false &&
        JSON.stringify(afterScrollTouch) === JSON.stringify(ipadBefore) &&
        !("error" in holdTouch) &&
        holdTouch.armed === true &&
        holdTouch.dragging === true &&
        holdTouch.line !== null &&
        holdTouch.menuAfter === 0 &&
        ipadAfter !== null &&
        ipadLabelAfter === "Sort: Custom" &&
        ipadStatus === "Sort: Custom",
      `before ${JSON.stringify(ipadBefore)} "${ipadLabelBefore}", early move ${JSON.stringify(scrollTouch)} order ${JSON.stringify(afterScrollTouch)}, hold ${JSON.stringify(holdTouch)}, after ${JSON.stringify(ipadAfter)}, label "${ipadLabelAfter}", status "${ipadStatus}"`,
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
    for (const extra of extraHubs) await extra.close().catch(() => {})
    tls.remove()
    await rm(work, { recursive: true, force: true })
  }
  const passed = rows.filter((row) => row.passed).length
  const failed = rows.length - passed
  console.log(`RESULT: ${passed} passed, ${failed} failed`)
  return failed === 0 ? 0 : 1
}

// Unit 38H (Q-A 35.3, 36.2, 36.3): the rows of the format guide that the app
// makes by itself. Each group of rows runs on its own fresh test hub and its
// own Chromium contexts, with the seed switched on (`GUIDE_SEED_KEY`), so the
// documents of the other rows of this script stay as they were.
async function runGuideRows({ add, browser, appOrigin, startHub, work, outDir, extraHubs }) {
  const guideFile = await readFile(path.join(REPO_ROOT, "docs/x-editor-format-guide.md"), "utf-8")
  const bundledHash = hashText(guideFile)
  const errors = []
  const guideRows = (page, id = GUIDE_ID) => page.locator(`.x-sidebar-item[data-document-id="${id}"]`)
  const titleRows = (page) => page.locator(".x-sidebar-item-title", { hasText: new RegExp(`^${GUIDE_TITLE}$`) })

  const openContext = async (name) => {
    const context = await browser.newContext({ viewport: { width: 1280, height: 900 } })
    await context.addInitScript((key) => {
      try {
        localStorage.setItem(key, "on")
      } catch {
        // A page with no storage seeds nothing.
      }
    }, GUIDE_SEED_KEY)
    const page = await context.newPage()
    page.on("console", (message) => {
      if (message.type() === "error") errors.push(`${name}: ${message.text()}`)
    })
    page.on("pageerror", (error) => errors.push(`${name}: ${String(error)}`))
    return { context, page }
  }
  const startGuideHub = async (name) => {
    const port = await freePort()
    const hub = await startHub({ host: "127.0.0.1", port, dataDir: path.join(work, name), drive: null, allowedOrigins: [] })
    extraHubs.push(hub)
    return `ws://127.0.0.1:${port}`
  }
  const waitSynced = (page) =>
    page
      .waitForFunction(() => document.querySelector(".x-connection-label")?.textContent === "Synced", null, { timeout: TIMEOUT_MS })
      .then(
        () => true,
        () => false,
      )
  const connected = async (page, hubUrl) => {
    await page.goto(`${appOrigin}/`)
    await page.locator("#editor-root .milkdown").first().waitFor({ timeout: TIMEOUT_MS })
    return connectPage(page, hubUrl)
  }
  const reload = async (page) => {
    await page.reload()
    await page.locator("#editor-root .milkdown").first().waitFor({ timeout: TIMEOUT_MS })
    return waitSynced(page)
  }
  // What the hub holds in the index: the guide map, and the entries.
  const readIndex = async (hubUrl) => {
    let state = null
    await editRoom(hubUrl, "__index", (doc) => {
      const documents = doc.getMap("documents")
      state = {
        guide: doc.getMap("guide").toJSON(),
        entries: [...documents.entries()].map(([id, entry]) => ({ id, title: entry.get("title"), formerIds: entry.get("formerIds") ?? null })),
      }
    })
    return state
  }
  const setFlags = (hubUrl, values) =>
    editRoom(hubUrl, "__index", (doc) => {
      const guide = doc.getMap("guide")
      for (const [key, value] of Object.entries(values)) guide.set(key, value)
    })
  const guideEntries = (state) => state.entries.filter((entry) => entry.title === GUIDE_TITLE)
  const runCommand = async (target, label) => {
    await target.keyboard.press(`${MOD}+p`)
    await target.locator(".x-palette-backdrop:not([hidden])").waitFor({ timeout: 5000 })
    await target.locator(".x-palette-input").fill(`>${label}`)
    const option = target.locator(".x-palette-option", { has: target.locator(".x-palette-option-label", { hasText: new RegExp(`^${label}$`) }) }).first()
    await option.click()
  }
  const openRow = async (page, id) => {
    await openRoomFromSidebar(page, id)
    await sleep(1500)
  }
  const guideSource = async (page, id) => {
    await openRow(page, id)
    return storedMarkdown(page)
  }
  // The text of Export Markdown of the open document. The index keeps the
  // hash of this text, not the hash of the stored text, because the export
  // writes a document link as plain text (Unit 27C).
  const exportOf = async (page) => {
    const download = page.waitForEvent("download", { timeout: TIMEOUT_MS })
    await page.locator('.x-toolbar button[aria-label^="Export Markdown"]').click()
    const file = await download
    return readFile(await file.path(), "utf-8")
  }

  add(
    "Unit 38H: the copy of the hash in this script gives the vectors that the unit test pins",
    hashText("abc") === "11f9f91ac18c8d" && hashText("x-editor format guide") === "0166256e6273f1" && /^[0-9a-f]{14}$/.test(bundledHash),
    `abc ${hashText("abc")}, title ${hashText("x-editor format guide")}, guide file ${bundledHash}`,
  )

  // Group 1: a fresh hub and a fresh client.
  const hubUrl = await startGuideHub("hub-guide")
  const first = await openContext("G1")
  const g1 = first.page
  const syncedG1 = await connected(g1, hubUrl)
  const rowShown = await waitUntil(async () => ((await guideRows(g1).count()) === 1 ? true : null), 20000)
  const sectionKey = rowShown ? await guideRows(g1).evaluate((row) => row.closest(".x-sidebar-section")?.getAttribute("data-section-key") ?? "none") : null
  await g1.screenshot({ path: path.join(outDir, "guide-38h-sidebar.png"), clip: { x: 0, y: 0, width: 380, height: 640 } })
  await openRow(g1, GUIDE_ID)
  const guideTitle = await g1.locator(".x-title-input").inputValue()
  // WHY a scroll: the preview of a block of math draws when the block is in view.
  await g1.locator("#editor-root .milkdown-code-block").last().scrollIntoViewIfNeeded()
  const guideLive = await waitUntil(async () => {
    const facts = await guideLiveFacts(g1)
    // Unit 38J: the guide holds three toggles (plain, colored, and a heading title).
    return facts.katex >= 2 && facts.columns === 2 && facts.toggles === 3 ? facts : null
  }, 10000)
  const guideLiveNow = guideLive ?? (await guideLiveFacts(g1))
  // WHY the scroll back: the screenshots show the top of the guide.
  await g1.locator("#editor-root .ProseMirror h1").first().scrollIntoViewIfNeeded()
  await sleep(300)
  await g1.screenshot({ path: path.join(outDir, "guide-38h-editor.png") })
  // Unit 38I: the two new link lines of "Pictures and links".
  await g1.evaluate(() => [...document.querySelectorAll("#editor-root .ProseMirror p")].find((line) => line.textContent?.startsWith("To add a picture:"))?.scrollIntoView({ block: "center", behavior: "instant" }))
  await sleep(1000)
  await g1.screenshot({ path: path.join(outDir, "38i-guide-link-lines.png") })
  await g1.locator("#editor-root .ProseMirror h1").first().scrollIntoViewIfNeeded()
  const sourceRadio = g1.getByRole("radio", { name: "Source" })
  await sourceRadio.click()
  await g1.locator(".x-source .cm-content").waitFor({ timeout: 8000 })
  await g1.evaluate(() => {
    const scroller = document.querySelector(".x-source .cm-scroller")
    if (scroller) scroller.scrollTop = 0
  })
  await sleep(500)
  await g1.screenshot({ path: path.join(outDir, "guide-38h-source.png") })
  await g1.getByRole("radio", { name: "Editor" }).click()
  await g1.locator("#editor-root .milkdown .ProseMirror").first().waitFor({ timeout: 5000 })
  const stored1 = await storedMarkdown(g1)
  await writeFile(path.join(outDir, "guide-38h-source-text.md"), stored1 ?? "")
  const seedExportHash = hashText(await exportOf(g1))
  const index1 = await readIndex(hubUrl)
  add(
    'Unit 38H: a fresh client on a fresh hub gets the document "x-editor format guide" in the sidebar with no command, with the exact text of docs/x-editor-format-guide.md (Source view), the live forms render, and the index holds the flag, the text hash and the export hash',
    syncedG1 &&
      rowShown !== null &&
      sectionKey !== null &&
      !String(sectionKey).startsWith("group:") &&
      guideTitle === GUIDE_TITLE &&
      stored1 === guideFile &&
      guideLive !== null &&
      guideLive.mark === 1 &&
      guideLive.docLinks === 0 &&
      guideLive.docForm &&
      guideLive.linkedPictures === 1 &&
      guideLive.todoBackground !== null &&
      guideLive.todoBackground !== "rgba(0, 0, 0, 0)" &&
      guideLive.sizeFont !== null &&
      Math.abs(parseFloat(guideLive.sizeFont) - (8 * 4) / 3) < 0.05 &&
      guideLive.images >= 3 &&
      guideLive.tables >= 1 &&
      index1.guide.seeded === true &&
      index1.guide.textHash === bundledHash &&
      index1.guide.exportHash === seedExportHash &&
      guideEntries(index1).length === 1,
    `synced ${syncedG1}, row ${rowShown}, section ${sectionKey}, title "${guideTitle}", stored equals file ${stored1 === guideFile} (${stored1?.length} of ${guideFile.length} bytes), live ${JSON.stringify(guideLiveNow)}, index ${JSON.stringify(index1.guide)}, entries ${guideEntries(index1).length}`,
  )

  // Group 2: a second client of the same hub gets no second guide.
  const second = await openContext("G2")
  const g2 = second.page
  const syncedG2 = await connected(g2, hubUrl)
  const rowOnG2 = await waitUntil(async () => ((await titleRows(g2).count()) === 1 ? true : null), 20000)
  // WHY a wait: a second seed would show up in this time.
  await sleep(4000)
  const countsG = [await titleRows(g1).count(), await titleRows(g2).count()]
  const stored2 = await guideSource(g2, GUIDE_ID)
  const index2 = await readIndex(hubUrl)
  add(
    "Unit 38H: a second client of the same hub finds the guide of the first one, seeds no second guide (one row on each page, one entry in the index), and reads the same text with nothing doubled",
    syncedG2 &&
      rowOnG2 !== null &&
      countsG[0] === 1 &&
      countsG[1] === 1 &&
      stored2 === guideFile &&
      guideEntries(index2).length === 1 &&
      index2.guide.textHash === bundledHash,
    `synced ${syncedG2}, rows on the two pages ${JSON.stringify(countsG)}, stored equals file ${stored2 === guideFile} (${stored2?.length} bytes), entries ${guideEntries(index2).length}`,
  )

  // Group 3: two clients that meet an empty index at the same moment.
  // WHY a gate: the page runs `seed` when its index is "synced". The gate
  // holds the answers of the hub to both pages until both pages asked, so
  // both pages see an empty index, and both seed. The fixed Yjs client id of
  // the seed must make the two copies one text.
  const raceUrl = await startGuideHub("hub-race")
  const race = [await openContext("R1"), await openContext("R2")]
  let release = () => {}
  const released = new Promise((resolve) => {
    release = resolve
  })
  const gateTimer = setTimeout(() => release(), 15000)
  let asked = 0
  const sentBytes = [0, 0]
  const bytesOf = (message) => (typeof message === "string" ? message.length : message.length)
  for (const [index, { page }] of race.entries()) {
    await page.routeWebSocket(
      (url) => url.pathname.endsWith("/__index"),
      (ws) => {
        const server = ws.connectToServer()
        asked += 1
        if (asked >= 2) release()
        const queue = []
        let open = false
        server.onMessage((message) => (open ? ws.send(message) : queue.push(message)))
        ws.onMessage((message) => server.send(message))
        ws.onClose(() => server.close())
        server.onClose(() => ws.close())
        void released.then(() => {
          open = true
          for (const message of queue) ws.send(message)
          queue.length = 0
        })
      },
    )
    await page.routeWebSocket(
      (url) => url.pathname.endsWith(`/${GUIDE_ID}`),
      (ws) => {
        const server = ws.connectToServer()
        ws.onMessage((message) => {
          sentBytes[index] = Math.max(sentBytes[index], bytesOf(message))
          server.send(message)
        })
        server.onMessage((message) => ws.send(message))
        ws.onClose(() => server.close())
        server.onClose(() => ws.close())
      },
    )
  }
  const raceSynced = await Promise.all(race.map(({ page }) => connected(page, raceUrl)))
  clearTimeout(gateTimer)
  const raceRows = await waitUntil(async () => {
    const counts = await Promise.all(race.map(({ page }) => titleRows(page).count()))
    return counts[0] === 1 && counts[1] === 1 ? counts : null
  }, 20000)
  await sleep(4000)
  const raceCounts = await Promise.all(race.map(({ page }) => titleRows(page).count()))
  const raceTexts = []
  for (const { page } of race) raceTexts.push(await guideSource(page, GUIDE_ID))
  const raceIndex = await readIndex(raceUrl)
  add(
    "Unit 38H: two clients that meet an empty index at the same moment both seed the guide (each sent its own copy to the room), and the sync still gives one row on each page, one entry in the index, and one text with nothing doubled",
    raceSynced.every(Boolean) &&
      asked >= 2 &&
      sentBytes[0] > 2000 &&
      sentBytes[1] > 2000 &&
      raceRows !== null &&
      raceCounts[0] === 1 &&
      raceCounts[1] === 1 &&
      raceTexts[0] === guideFile &&
      raceTexts[1] === guideFile &&
      guideEntries(raceIndex).length === 1,
    `index sockets held ${asked}, largest message to the guide room per page ${JSON.stringify(sentBytes)}, rows ${JSON.stringify(raceCounts)}, texts equal the file ${raceTexts[0] === guideFile}/${raceTexts[1] === guideFile} (${raceTexts[0]?.length}/${raceTexts[1]?.length} of ${guideFile.length} bytes), entries ${guideEntries(raceIndex).length}`,
  )
  for (const { context } of race) await context.close()

  // Group 4: a guide that the user deleted does not come back.
  await openRow(g1, GUIDE_ID)
  await runCommand(g1, "Delete this document")
  const goneOnG1 = await waitUntil(async () => ((await guideRows(g1).count()) === 0 ? true : null), 10000)
  const goneOnG2 = await waitUntil(async () => ((await guideRows(g2).count()) === 0 ? true : null), 10000)
  await reload(g1)
  await reload(g2)
  const third = await openContext("G3")
  const g3 = third.page
  await connected(g3, hubUrl)
  // WHY a wait: a seed after the reload or the new client would show up in this time.
  await sleep(5000)
  const afterDelete = [await guideRows(g1).count(), await guideRows(g2).count(), await guideRows(g3).count()]
  const index3 = await readIndex(hubUrl)
  add(
    "Unit 38H: a guide that the user deleted does not come back, on the page that deleted it after a reload, on the second page, or on a new client (the flag stays in the synced index, the entry is gone)",
    goneOnG1 !== null &&
      goneOnG2 !== null &&
      afterDelete.every((count) => count === 0) &&
      index3.guide.seeded === true &&
      guideEntries(index3).length === 0,
    `gone ${goneOnG1}/${goneOnG2}, rows after the reload and the new client ${JSON.stringify(afterDelete)}, index ${JSON.stringify(index3.guide)}, entries ${guideEntries(index3).length}`,
  )

  // The command still works: it makes the guide again, with a new id that
  // keeps the old id, so the link of the guide to itself still resolves.
  await runCommand(g1, "Open the format guide")
  await g1.waitForFunction((title) => document.querySelector(".x-title-input")?.value === title, GUIDE_TITLE, { timeout: TIMEOUT_MS })
  await g1.locator("#editor-root .milkdown .ProseMirror").first().waitFor({ timeout: TIMEOUT_MS })
  await sleep(1500)
  const guideId = await roomOf(g1)
  const againStored = await storedMarkdown(g1)
  await runCommand(g1, "Open the format guide")
  await sleep(1000)
  const againRows = await titleRows(g1).count()
  const againRoom = await roomOf(g1)
  const index4 = await readIndex(hubUrl)
  const again = guideEntries(index4)
  add(
    'Unit 38H: the palette command "Open the format guide" still works after a delete: it makes the guide with a new id that lists the old id as a former id, with the exact text, and a second run opens the same document and makes no copy',
    guideId !== null &&
      guideId !== GUIDE_ID &&
      againStored === guideFile &&
      againRows === 1 &&
      againRoom === guideId &&
      again.length === 1 &&
      Array.isArray(again[0].formerIds) &&
      again[0].formerIds.includes(GUIDE_ID),
    `room ${guideId}, stored equals file ${againStored === guideFile}, rows after the second run ${againRows}, same room ${againRoom === guideId}, entry ${JSON.stringify(again)}`,
  )

  // Group 5: a guide that the user edited is not replaced by a new bundled
  // text. The index is set to a smaller version of the text, as an older build
  // of the app would have left it.
  const introLine = g1.locator("#editor-root .ProseMirror p", { hasText: "This file shows how to write each form" }).first()
  const introBox = await introLine.boundingBox()
  if (introBox) await g1.mouse.click(introBox.x + introBox.width - 3, introBox.y + introBox.height - 4)
  await g1.keyboard.press("End")
  await g1.keyboard.type(" USER EDIT")
  await sleep(2000)
  const edited = await storedMarkdown(g1)
  const editedExportHash = hashText(await exportOf(g1))
  const flagsBeforeEdit = (await readIndex(hubUrl)).guide
  await setFlags(hubUrl, { textHash: OLD_VERSION_HASH })
  await reload(g1)
  const versionRecorded = await waitUntil(async () => ((await readIndex(hubUrl)).guide.textHash === bundledHash ? true : null), 20000)
  await sleep(1000)
  const afterEdit = await storedMarkdown(g1)
  const flagsAfterEdit = (await readIndex(hubUrl)).guide
  add(
    "Unit 38H: a guide that the user edited keeps the edit when the bundled text has a new version, and the index records the new version once (the export hash stays the one of the last seed)",
    edited !== null &&
      edited.includes("USER EDIT") &&
      edited !== guideFile &&
      versionRecorded !== null &&
      afterEdit === edited &&
      flagsAfterEdit.exportHash === flagsBeforeEdit.exportHash,
    `edited has the mark ${edited?.includes("USER EDIT")}, the text after the new version equals the edit ${afterEdit === edited}, version recorded ${versionRecorded}, export hash before ${flagsBeforeEdit.exportHash} after ${flagsAfterEdit.exportHash}`,
  )

  // Group 6: a guide that the user did not edit takes the new text, with the
  // document closed. The text of the edit stands for "the text of the last
  // seed": the index holds its export hash.
  await setFlags(hubUrl, { textHash: OLD_VERSION_HASH, exportHash: editedExportHash })
  await g1.getByRole("button", { name: "New document", exact: true }).click()
  await g1.waitForFunction((previous) => new URL(location.href).searchParams.get("room") !== previous, guideId, { timeout: TIMEOUT_MS })
  await reload(g1)
  const replaced = await waitUntil(async () => ((await readIndex(hubUrl)).guide.exportHash === seedExportHash ? true : null), 20000)
  const afterReplace = await guideSource(g1, guideId)
  const flagsAfterReplace = (await readIndex(hubUrl)).guide
  add(
    "Unit 38H: a guide that the user did not edit (its export is the export of the last seed) takes the new bundled text with the document closed, the text is the bundled text again, and the index records the new version and the new export hash",
    replaced !== null && afterReplace === guideFile && flagsAfterReplace.textHash === bundledHash && flagsAfterReplace.exportHash === seedExportHash,
    `replaced ${replaced}, text equals the file ${afterReplace === guideFile} (${afterReplace?.length} of ${guideFile.length} bytes), flags ${JSON.stringify(flagsAfterReplace)}`,
  )

  add("Unit 38H: no console error in the guide pages", errors.length === 0, errors.length === 0 ? "none" : JSON.stringify(errors.slice(0, 5)))
  for (const entry of [first, second, third]) await entry.context.close()
}

async function runPaletteCommand(page, text) {
  await page.keyboard.press(`${MOD}+p`)
  await page.locator(".x-palette-backdrop:not([hidden])").waitFor({ timeout: 5000 })
  await page.locator(".x-palette-input").fill(`>${text}`)
  await page.keyboard.press("Enter")
}

async function openRoomFromSidebar(page, room) {
  await page.locator(`.x-sidebar-item[data-document-id="${room}"] .x-sidebar-item-title`).first().click()
  await page.waitForFunction((want) => new URL(location.href).searchParams.get("room") === want, room, { timeout: TIMEOUT_MS })
  await editor(page).waitFor({ timeout: TIMEOUT_MS })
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
