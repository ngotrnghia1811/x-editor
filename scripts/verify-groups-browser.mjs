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
// group" keeps every document), the same dialog from the palette, Unit 34A:
// the computed style of the five sidebar highlights (pinned bar, open row,
// folded group with the open document, drop ring, group drag line) in three
// themes, and no console error.
// WebKit rows, iPad Pro 11 profile over https: the groups of the hub, the
// group actions with no hover, a move by a tap on the row action, the same
// daily note, a template fill, and no console error.
//
// WHY `ignoreHTTPSErrors` in WebKit: the same reason as
// `verify-ipad-browser.mjs`. Playwright WebKit on macOS trusts the system
// trust store only, and the test CA stays out of it.
//
// Usage: node scripts/verify-groups-browser.mjs [--skip-build] [--out <dir>]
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
const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"]

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const hubRequire = createRequire(path.join(HUB_DIR, "package.json"))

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

function sectionLocator(page, name) {
  return page.locator(".x-sidebar-section", { has: page.locator(".x-sidebar-section-name", { hasText: name }) }).first()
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

    // 2. A move with the row action and the picker, by the keyboard.
    await rowLocator(page, alpha).locator(".x-sidebar-item-move").focus()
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
      'The row action "Move" opens a picker of Ungrouped, each group, and Templates, with "Here now" on the place of now; Enter on a group moves the document, the focus goes back to the "Move" button, and the second page shows the move',
      pickerTitle === "Move Groups Alpha" &&
        JSON.stringify(pickerLabels) === JSON.stringify(["Ungrouped", "Work", "Home", "Templates"]) &&
        hereNow === "Here now" &&
        movedA === true &&
        movedB === true &&
        focusAfterMove.includes("x-sidebar-item-move") &&
        focusAfterMove.includes("Groups Alpha"),
      `title "${pickerTitle}", labels ${JSON.stringify(pickerLabels)}, detail "${hereNow}", moved A ${movedA}, moved B ${movedB}, focus "${focusAfterMove}"`,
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
    await rowLocator(page, alpha).locator(".x-sidebar-item-pin").click()
    const pinnedFacts = await sidebarFacts(page)
    const pinnedDetail = await rowLocator(page, alpha).locator(".x-sidebar-item-time").textContent()
    await rowLocator(page, alpha).locator(".x-sidebar-item-pin").click()
    const unpinnedFacts = await sidebarFacts(page)
    add(
      "A pin puts the row in Pinned on top only, with its group name on the row, and hides it in its group; Unpin returns the row to its group",
      sectionByName(pinnedFacts, "Pinned")?.rows.includes(alpha) === true &&
        pinnedFacts.sections[0]?.name === "Pinned" &&
        sectionByName(pinnedFacts, "Work")?.rows.includes(alpha) === false &&
        (pinnedDetail ?? "").startsWith("Work") &&
        sectionByName(unpinnedFacts, "Pinned") === null &&
        sectionByName(unpinnedFacts, "Work")?.rows.includes(alpha) === true,
      `pinned ${JSON.stringify(pinnedFacts.sections.map((section) => [section.name, section.rows.length]))}, row text "${pinnedDetail}", after unpin ${JSON.stringify(unpinnedFacts.sections.map((section) => [section.name, section.rows.length]))}`,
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
    await rowLocator(page, template).locator(".x-sidebar-item-template").click()
    const templateFacts = await sidebarFacts(page)
    const unmarkLabel = await rowLocator(page, template).locator(".x-sidebar-item-template").textContent()
    const templateOnB = await waitUntil(async () => (sectionByName(await sidebarFacts(pageB), "Templates")?.rows.includes(template) ? true : null))
    add(
      'The row action "Template" puts the document in the built-in Templates section, the button then reads "Unmark", and the second page shows it in Templates',
      sectionByName(templateFacts, "Templates")?.rows.includes(template) === true &&
        unmarkLabel === "Unmark" &&
        templateOnB === true &&
        templateFormats.h1 === "Meeting {{date}}" &&
        templateFormats.items[0] === "Notes for {{title}}" &&
        templateFormats.docLinks.length === 1 &&
        templateFormats.code[0] === "const day = '{{date}}'",
      `sections ${JSON.stringify(templateFacts.sections.map((section) => [section.name, section.titles]))}, button "${unmarkLabel}", page B ${templateOnB}, template formats ${JSON.stringify(templateFormats)}`,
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
      // draws each one. WHY an observer: Playwright sends the drag events
      // of Chromium together with the moves of the mouse.
      await page.evaluate(() => {
        window.__groupDropLines = []
        const list = document.querySelector(".x-sidebar")
        const observer = new MutationObserver(() => {
          for (const element of document.querySelectorAll(".x-sidebar-section.is-group-drop-before, .x-sidebar-section.is-group-drop-after")) {
            const fact = {
              name: element.querySelector(".x-sidebar-section-name")?.textContent ?? "",
              before: element.classList.contains("is-group-drop-before"),
              shadow: getComputedStyle(element).boxShadow,
            }
            if (!window.__groupDropLines.some((seen) => seen.name === fact.name && seen.before === fact.before)) window.__groupDropLines.push(fact)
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
        return window.__groupDropLines ?? []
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
        dropLine.length === 1 &&
        dropLine[0].name === "Personal" &&
        dropLine[0].before &&
        dropLine[0].shadow !== "none" &&
        // Unit 34A: the line is 5 px thick.
        parseShadows(dropLine[0].shadow)[0]?.y === 5 &&
        JSON.stringify(afterDrag) === JSON.stringify(["Later", "Personal", "Work"]) &&
        linesAfterDrop === 0 &&
        dragOnB !== null &&
        JSON.stringify(afterDragReload) === JSON.stringify(["Later", "Personal", "Work"]) &&
        JSON.stringify(afterSecondDrag) === JSON.stringify(["Personal", "Work", "Later"]) &&
        sectionKinds.at(-1) === "Ungrouped",
      `before ${JSON.stringify(orderBeforeDrag)}, drop line ${JSON.stringify(dropLine)}, after the drop ${JSON.stringify(afterDrag)} (lines left ${linesAfterDrop}), page B ${JSON.stringify(dragOnB)}, after the reload ${JSON.stringify(afterDragReload)}, after the drag to the end ${JSON.stringify(afterSecondDrag)}, sections ${JSON.stringify(sectionKinds)}`,
    )

    // 12. Unit 28A: a group delete asks first. Escape keeps the group, and
    // Delete group keeps every document.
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
    const countBefore = await page.locator(".x-sidebar-item").count()
    const workSection = sectionLocator(page, "Work")
    await workSection.locator(".x-sidebar-section-header").hover()
    await workSection.locator(".x-sidebar-group-delete").click()
    const asked = await dialogFacts()
    await page.screenshot({ path: path.join(outDir, "groups-delete-dialog-chromium.png") })
    await page.keyboard.press("Escape")
    const afterEscape = await dialogFacts()
    const focusAfterEscape = await focusDescription(page)
    const keptWork = groupNames(await sidebarFacts(page)).includes("Work")
    await workSection.locator(".x-sidebar-section-header").hover()
    await workSection.locator(".x-sidebar-group-delete").click()
    await page.keyboard.press("Tab")
    const focusOnDelete = await focusDescription(page)
    await page.keyboard.press("Enter")
    const afterDelete = await sidebarFacts(page)
    const countAfter = await page.locator(".x-sidebar-item").count()
    const ungroupedNow = sectionByName(afterDelete, "Ungrouped")?.rows ?? []
    const deletedOnB = await waitUntil(async () => {
      const facts = await sidebarFacts(pageB)
      return !groupNames(facts).includes("Work") && sectionByName(facts, "Ungrouped")?.rows.includes(alpha) ? true : null
    })
    await page.screenshot({ path: path.join(outDir, "groups-chromium.png") })
    add(
      'Unit 28A: Delete on a group header opens a dialog that names the group and the number of documents that move to Ungrouped, with the focus on Cancel; Escape closes it, keeps the group, and puts the focus back on Delete; "Delete group" removes the group, moves its documents to Ungrouped, deletes no document, and the second page shows the same',
      asked.shown &&
        asked.role === "alertdialog" &&
        asked.title === 'Delete the group "Work"?' &&
        asked.message === '2 documents move from "Work" to Ungrouped. No document is deleted.' &&
        asked.focus === "Cancel" &&
        !afterEscape.shown &&
        keptWork &&
        focusAfterEscape.includes("x-sidebar-group-delete") &&
        focusOnDelete.includes("Delete group") &&
        !groupNames(afterDelete).includes("Work") &&
        ungroupedNow.includes(alpha) &&
        ungroupedNow.includes(beta) &&
        countAfter === countBefore &&
        deletedOnB === true,
      `dialog ${JSON.stringify(asked)}, after Escape ${JSON.stringify(afterEscape)} with Work kept=${keptWork} and focus "${focusAfterEscape}", Tab to "${focusOnDelete}", groups ${JSON.stringify(groupNames(afterDelete))}, ungrouped ${JSON.stringify(ungroupedNow)}, rows ${countBefore} -> ${countAfter}, page B ${deletedOnB}`,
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
    const bar5 = (look) => {
      const shadows = look ? parseShadows(look.shadow) : []
      return shadows.length === 1 && shadows[0].inset && shadows[0].x === 5 && shadows[0].y === 0 && shadows[0].blur === 0 && shadows[0].spread === 0
    }
    const noShadow = (look) => look !== null && parseShadows(look.shadow).length === 0
    const setTheme = async (theme) => {
      await page.locator('.x-toolbar-select[aria-label="Document theme"]').selectOption(theme)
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
    await rowLocator(page, alpha).locator(".x-sidebar-item-pin").click()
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
      "Unit 34A: in the default theme the pinned row has an inset accent bar of 5 px, the open row has the same bar and a tint of about 22 percent, a row that is open and pinned has one bar of 5 px and not two, a plain row has none, and the drop ring of a group during a row drag is 4 px with a tint of about 24 percent",
      bar5(lightLook.pinned) &&
        alphaOf(lightLook.pinned.background) === 0 &&
        bar5(lightLook.open) &&
        Math.abs(alphaOf(lightLook.open.background) - 0.22) < 0.02 &&
        bar5(openAndPinned) &&
        Math.abs(alphaOf(openAndPinned.background) - 0.22) < 0.02 &&
        noShadow(plainRow) &&
        alphaOf(plainRow.background) === 0 &&
        lightLook.ring !== null &&
        parseShadows(lightLook.ring.shadow).length === 1 &&
        JSON.stringify(parseShadows(lightLook.ring.shadow).map((s) => [s.inset, s.x, s.y, s.blur, s.spread])) === JSON.stringify([[true, 0, 0, 0, 4]]) &&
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
    await rowLocator(page, alpha).locator(".x-sidebar-item-pin").click()
    const lightFolded = foldedLooks["light"]
    add(
      "Unit 34A: a folded group that holds the open document has an inset accent bar of 5 px on its header, an open group and a folded group with no open document have none, and the header keeps its height",
      bar5(lightFolded) &&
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
        ok: Boolean(accent) && bars.every((color) => color === accent) && ringColor === accent && accent !== set.pinned?.surface && alphaOf(set.open?.background ?? "") > 0.15 && alphaOf(set.ring?.background ?? "") > 0.18,
      }
    })
    add(
      "Unit 34A: in the default, Solarized dark, and High contrast themes the bars and the ring use the accent colour of the theme, which differs from the colour of the sidebar, and the tint of the open row shows",
      themeFacts.every((fact) => fact.ok),
      JSON.stringify(themeFacts),
    )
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
    await rowLocator(ipadPage, gamma).locator(".x-sidebar-item-move").tap()
    await ipadPage.locator(".x-palette-backdrop:not([hidden])").waitFor({ timeout: 5000 })
    await ipadPage.locator(".x-palette-option", { has: ipadPage.locator(".x-palette-option-label", { hasText: "Later" }) }).first().tap()
    const ipadMoved = await waitUntil(async () => (sectionByName(await sidebarFacts(ipadPage), "Later")?.rows.includes(gamma) ? true : null), 5000)
    await ipadPage.screenshot({ path: path.join(outDir, "groups-ipad.png") })
    add(
      `WebKit, "${DEVICE}" over https: the groups of the hub show, the group actions show with no hover, and a tap on the row action "Move" and a tap on a group moves the document`,
      ipadGroups !== null && actionOpacity === "1" && ipadMoved === true,
      `groups ${JSON.stringify(ipadGroups)}, Rename opacity ${actionOpacity}, moved ${ipadMoved}`,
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
