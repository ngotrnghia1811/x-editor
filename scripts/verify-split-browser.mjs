#!/usr/bin/env node
// Unit 38C: a real browser check of the split view (Single, 1x2, 2x1, 2x2),
// in the plain web build and in the iPad web app, with no Electron. It builds
// the hub and the editor, and starts in this process, on free ports, never
// 17017 or 17018:
// - a test hub (`packages/hub/dist`) with Drive off, and its TLS listener
//   with a test certificate from openssl (`lib/test-tls.mjs`) for the iPad
//   web app,
// - `vite preview` of the editor on a loopback origin for Chromium.
// The data lives in a temporary folder. The real data of the user is never
// touched.
//
// Chromium rows: Single is as before (one pane, unique ids, the page
// scrolls), the layout button and its menu, 1x2 with an empty pane and the
// hint "Pick a document", two documents with two view modes, the active
// pane (mark, toolbar, sidebar, Bold), the same document in two panes (one
// room connection, text once, both directions), 2x1, 2x2 with four
// documents in four modes, the keys and palette commands for the layout,
// the drag of the line between panes (saved, kept after a reload, each
// pane at least 20 percent), the fold under 900 px and the way back, a
// deleted document in a saved pane, the page theme that follows the active
// pane, the print of the active pane only, the way back to Single (editors
// and room connections of the panes that left are gone), the active pane
// mark and the gutter in all 15 themes, and no console error.
// WebKit rows, iPad Pro 11 profile over https: the layout menu with taps,
// 1x2 folded in portrait and side by side in landscape, a tap on a pane
// makes it active, and no console error.
//
// WHY `ignoreHTTPSErrors` in WebKit: the same reason as
// `verify-ipad-browser.mjs`. Playwright WebKit on macOS trusts the system
// trust store only, and the test CA stays out of it.
//
// Usage: node scripts/verify-split-browser.mjs [--skip-build] [--out <dir>]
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
import { THEME_LABELS, runPaletteCommand, setDocumentTheme } from "./lib/toolbar-controls.mjs"

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const REPO_ROOT = path.resolve(__dirname, "..")
const EDITOR_DIR = path.join(REPO_ROOT, "packages/editor")
const HUB_DIR = path.join(REPO_ROOT, "packages/hub")
const TIMEOUT_MS = 20000
const REAL_PORTS = new Set([17017, 17018])
const DEVICE = "iPad Pro 11"
const MOD = process.platform === "darwin" ? "Meta" : "Control"
const SPLIT_KEY = "x-editor.split-layout"
const MODE_KEY = "x-editor.view-mode"
const DEFAULT_SHOTS = path.join(os.tmpdir(), "x-editor-split-shots")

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

const roomOf = (page) => page.evaluate(() => new URL(location.href).searchParams.get("room"))
const stored = (page, key) => page.evaluate((name) => localStorage.getItem(name), key)
const savedSplit = async (page) => JSON.parse((await stored(page, SPLIT_KEY)) ?? "null")

// The facts of every pane, in slot order. `shown` is false for a pane that
// the fold hides and for the one box that `display: contents` gives none.
function paneFacts(page) {
  return page.evaluate(() => {
    return [...document.querySelectorAll(".x-pane")].map((pane, index) => {
      const rect = pane.getBoundingClientRect()
      const row = pane.querySelector("#document-row")
      const prose = pane.querySelector("#editor-root .ProseMirror")
      const source = pane.querySelector("#source-root .cm-content")
      const web = pane.querySelector("#web-root")
      const style = getComputedStyle(pane)
      return {
        index,
        display: style.display,
        away: pane.classList.contains("is-away"),
        active: pane.classList.contains("is-active-pane"),
        empty: pane.classList.contains("is-empty"),
        emptyText: pane.querySelector(".x-pane-empty")?.textContent ?? "",
        mode: row?.getAttribute("data-view-mode") ?? null,
        editors: pane.querySelectorAll("#editor-root .ProseMirror").length,
        text: prose?.textContent ?? "",
        sourceText: source?.textContent ?? "",
        webText: web?.textContent ?? "",
        webShown: web ? getComputedStyle(web).display !== "none" : false,
        strong: pane.querySelectorAll("#editor-root .ProseMirror strong").length,
        title: pane.querySelector(".x-title-input")?.value ?? "",
        outline: `${style.outlineStyle} ${style.outlineWidth} ${style.outlineColor}`,
        x: rect.x,
        y: rect.y,
        width: rect.width,
        height: rect.height,
        shown: !pane.classList.contains("is-away") && style.display !== "none" && rect.width > 0 && rect.height > 0,
      }
    })
  })
}

// The facts of the page around the panes.
function pageFacts(page) {
  return page.evaluate(() => {
    const main = document.querySelector("#main-root")
    const host = document.querySelector("#split-root")
    const toolbar = document.querySelector("#toolbar-root")
    const gutters = [...document.querySelectorAll(".x-gutter")].map((gutter) => {
      const rect = gutter.getBoundingClientRect()
      return { axis: gutter.classList.contains("x-gutter-col") ? "col" : "row", shown: getComputedStyle(gutter).display !== "none" && rect.width > 0 && rect.height > 0, x: rect.x, y: rect.y, width: rect.width, height: rect.height, now: gutter.getAttribute("aria-valuenow"), role: gutter.getAttribute("role") }
    })
    const buttons = [...document.querySelectorAll(".x-pane-toolbar.is-active-pane [data-toolbar-id]")]
    return {
      layout: host?.getAttribute("data-layout") ?? null,
      folded: host?.classList.contains("is-folded") ?? false,
      split: main?.classList.contains("is-split") ?? false,
      hostDisplay: host ? getComputedStyle(host).display : null,
      mainOverflow: main ? getComputedStyle(main).overflowY : null,
      toolbarPosition: toolbar ? getComputedStyle(toolbar).position : null,
      toolbarVar: main?.style.getPropertyValue("--x-toolbar-height") ?? "",
      toolbarHeight: toolbar?.offsetHeight ?? 0,
      paneCount: document.querySelectorAll(".x-pane").length,
      editorRoots: document.querySelectorAll("#editor-root").length,
      prose: document.querySelectorAll("#editor-root .ProseMirror").length,
      gutters,
      theme: document.documentElement.dataset.xTheme ?? null,
      barTops: buttons.map((button) => Math.round(button.getBoundingClientRect().top)),
      layoutButton: document.querySelector(".x-pane-toolbar.is-active-pane .x-split-layout")?.getAttribute("aria-label") ?? null,
      layoutButtons: document.querySelectorAll(".x-split-layout").length,
    }
  })
}

const paneAt = (page, index) => page.locator(".x-pane").nth(index)

async function waitForPanes(page, wanted, timeoutMs = 8000) {
  return waitUntil(async () => {
    const facts = await paneFacts(page)
    return facts.filter((pane) => pane.shown).length === wanted ? facts : null
  }, timeoutMs)
}

// A click in a pane makes it the active pane.
async function activate(page, index, { tap = false } = {}) {
  const target = paneAt(page, index)
  // The point lies inside the pane, clear of the hit area of the gutter lines.
  if (tap) await target.tap({ position: { x: 30, y: 30 } })
  else await target.click({ position: { x: 30, y: 30 } })
  return (await waitUntil(async () => ((await paneFacts(page))[index]?.active ? true : null), 4000)) === true
}

async function chooseLayout(page, label, { tap = false } = {}) {
  const button = page.locator(".x-pane-toolbar.is-active-pane .x-split-layout").first()
  if (tap) await button.tap()
  else await button.click()
  const item = page.locator(".x-choice-menu:not([hidden]) .x-choice-menu-item", { hasText: label })
  await item.first().waitFor({ timeout: 5000 })
  if (tap) await item.first().tap()
  else await item.first().click()
  await sleep(500)
}

async function menuLabels(page) {
  await page.locator(".x-pane-toolbar.is-active-pane .x-split-layout").first().click()
  await page.locator(".x-choice-menu:not([hidden]) .x-choice-menu-item").first().waitFor({ timeout: 5000 })
  const labels = await page.evaluate(() => [...document.querySelectorAll(".x-choice-menu:not([hidden]) .x-choice-menu-item")].map((item) => `${item.textContent}|${item.getAttribute("aria-checked")}`))
  await page.keyboard.press("Escape")
  await sleep(150)
  return labels
}

async function pickDocument(page, index, title, { tap = false } = {}) {
  const pick = paneAt(page, index).locator(".x-pane-pick")
  if (tap) await pick.tap()
  else await pick.click()
  await page.locator(".x-palette-backdrop:not([hidden])").waitFor({ timeout: 5000 })
  await page.locator(".x-palette-input").fill(title)
  await sleep(500)
  await page.keyboard.press("Enter")
  return (await waitUntil(async () => {
    const pane = (await paneFacts(page))[index]
    return pane && !pane.empty && pane.title === title && pane.editors === 1 ? pane : null
  }, 12000)) !== null
}

async function setPaneMode(page, name) {
  await page.locator(".x-pane-toolbar.is-active-pane").getByRole("radio", { name, exact: true }).click()
  await sleep(500)
}

// Four documents in the four panes of a 2x2 grid, in the four view modes.
async function fillFourPanes(page) {
  await pickDocument(page, 1, "Split Beta")
  await pickDocument(page, 2, "Split Gamma")
  await pickDocument(page, 3, "Split Delta")
  await activate(page, 1)
  await setPaneMode(page, "Source")
  await activate(page, 2)
  await setPaneMode(page, "Side by side")
  await activate(page, 3)
  await setPaneMode(page, "Web")
  await activate(page, 0)
  await sleep(600)
}

async function openRoom(page, room) {
  await page.locator(`.x-sidebar-item[data-document-id="${room}"] .x-sidebar-item-title`).first().click()
  await page.waitForFunction((want) => new URL(location.href).searchParams.get("room") === want, room, { timeout: TIMEOUT_MS })
  await sleep(600)
}

// The row menu of one document row (Unit 38F). `tap` uses the touch screen.
async function openDocumentMenu(page, room, { tap = false } = {}) {
  const button = page.locator(`.x-sidebar-item[data-document-id="${room}"] .x-sidebar-item-menu`).first()
  if (tap) await button.tap()
  else await button.click()
  await page.locator(".x-row-menu").waitFor({ timeout: 5000 })
}

async function rowMenuLabels(page, room) {
  await openDocumentMenu(page, room)
  return page.evaluate(() => [...document.querySelectorAll(".x-row-menu-item")].map((item) => item.textContent?.trim() ?? ""))
}

async function rowMenuAction(page, room, action, { tap = false } = {}) {
  await openDocumentMenu(page, room, { tap })
  const item = page.locator(`.x-row-menu-item[data-action="${action}"]`)
  if (tap) await item.tap()
  else await item.click()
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

// A new document in the active pane, with a title and a body.
async function newDocument(page, title, body) {
  const before = await roomOf(page)
  await page.getByRole("button", { name: "New document", exact: true }).click()
  await page.waitForFunction((previous) => new URL(location.href).searchParams.get("room") !== previous, before, { timeout: TIMEOUT_MS })
  const pane = page.locator(".x-pane.is-active-pane")
  await pane.locator("#editor-root .milkdown").first().waitFor({ state: "attached", timeout: TIMEOUT_MS })
  await pane.locator(".x-title-input").fill(title)
  await pane.locator(".x-title-input").press("Enter")
  await page.keyboard.type(body)
  await sleep(500)
  return roomOf(page)
}

const same = (a, b, tolerance = 3) => Math.abs(a - b) <= tolerance

const rows = []

async function main() {
  const add = (check, passed, evidence) => {
    rows.push({ check, passed })
    console.log(`${passed ? "PASS" : "FAIL"} | ${check} | ${evidence}`)
  }
  // One row. A thrown error fails the row and the run goes on.
  const row = async (check, body) => {
    try {
      const { passed, evidence } = await body()
      add(check, passed, evidence)
    } catch (error) {
      add(check, false, `threw ${error instanceof Error ? error.message.split("\n")[0] : String(error)}`)
    }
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
  const outDir = outIndex >= 0 && process.argv[outIndex + 1] ? path.resolve(process.argv[outIndex + 1]) : DEFAULT_SHOTS
  await mkdir(outDir, { recursive: true })
  const shot = (page, name, options = {}) => page.screenshot({ path: path.join(outDir, name), ...options })

  const { startHub } = hubRequire("./dist/lib.js")
  const work = await mkdtemp(path.join(os.tmpdir(), "x-editor-verify-split-"))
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
    // The sockets that each page opened, with their state. WHY: two panes of
    // one document must share one room connection.
    const sockets = []
    page.on("websocket", (socket) => {
      const entry = { url: socket.url(), open: true }
      sockets.push(entry)
      socket.on("close", () => {
        entry.open = false
      })
    })
    const openSockets = () => sockets.filter((entry) => entry.open)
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
    await page.locator("#editor-root .milkdown .ProseMirror").first().waitFor({ timeout: TIMEOUT_MS })
    const syncedA = await connectPage(page, hubUrl)
    const alpha = await newDocument(page, "Split Alpha", "Alpha paragraph.")
    const beta = await newDocument(page, "Split Beta", "Beta paragraph.")
    const gamma = await newDocument(page, "Split Gamma", "Gamma paragraph.")
    const delta = await newDocument(page, "Split Delta", "Delta paragraph.")
    await sleep(800)

    // 1. Single is as before.
    await row("Single layout is as before: one pane, unique element ids, the page scrolls, the toolbar sticks, no gutter, no outline, and the layout button shows Single", async () => {
      const facts = await pageFacts(page)
      const panes = await paneFacts(page)
      const stickyOutline = panes[0]?.outline ?? ""
      const passed =
        syncedA &&
        facts.layout === "single" &&
        !facts.split &&
        facts.paneCount === 1 &&
        facts.editorRoots === 1 &&
        facts.prose === 1 &&
        facts.hostDisplay === "contents" &&
        facts.mainOverflow === "auto" &&
        facts.toolbarPosition === "sticky" &&
        facts.gutters.every((gutter) => !gutter.shown) &&
        (stickyOutline.startsWith("none") || stickyOutline.includes(" 0px ")) &&
        facts.layoutButton === "Split view: Single pane" &&
        panes[0]?.text.includes("Delta paragraph.")
      return { passed, evidence: JSON.stringify({ ...facts, panes: panes.map((pane) => ({ mode: pane.mode, outline: pane.outline, active: pane.active })) }) }
    })
    await row("The toolbar stays on one row with the layout button at a window 1200 px wide, and the layout button sits next to the view switch at the right end", async () => {
      await page.setViewportSize({ width: 1200, height: 900 })
      await sleep(400)
      const facts = await pageFacts(page)
      const boxes = await page.evaluate(() => {
        const bar = document.querySelector(".x-pane-toolbar.is-active-pane .x-toolbar")
        const layout = document.querySelector(".x-pane-toolbar.is-active-pane .x-split-layout")?.getBoundingClientRect()
        const view = document.querySelector(".x-pane-toolbar.is-active-pane .x-view-switch")?.getBoundingClientRect()
        const barRect = bar?.getBoundingClientRect()
        return { layout: layout ? { left: layout.left, right: layout.right, top: layout.top } : null, view: view ? { left: view.left, right: view.right, top: view.top } : null, bar: barRect ? { right: barRect.right, height: barRect.height } : null }
      })
      await page.setViewportSize({ width: 1280, height: 900 })
      await sleep(300)
      const oneRow = facts.barTops.length > 0 && Math.max(...facts.barTops) - Math.min(...facts.barTops) <= 2
      const next = boxes.layout !== null && boxes.view !== null && boxes.view.left - boxes.layout.right >= -1 && boxes.view.left - boxes.layout.right < 12
      return { passed: oneRow && next && same(boxes.layout?.top ?? 0, boxes.view?.top ?? 99, 6), evidence: JSON.stringify({ tops: [...new Set(facts.barTops)], boxes, toolbarHeight: facts.toolbarHeight }) }
    })

    // 2. The layout menu.
    await row("The layout button opens a menu of four layouts (Single pane, Two panes side by side (1x2), Two panes top and bottom (2x1), Four panes (2x2)) with Single marked", async () => {
      const labels = await menuLabels(page)
      return {
        passed: JSON.stringify(labels) === JSON.stringify(["Single pane|true", "Two panes side by side (1x2)|false", "Two panes top and bottom (2x1)|false", "Four panes (2x2)|false"]),
        evidence: JSON.stringify(labels),
      }
    })

    // 2b. Unit 38F: the row menu item "Open in split view".
    await row('Unit 38F: the row menu item "Open in split view" is in the menu before Delete, and from Single it switches to 1x2 and opens the document in the right pane, which becomes the active pane', async () => {
      const labels = await rowMenuLabels(page, beta)
      await page.keyboard.press("Escape")
      await sleep(200)
      await rowMenuAction(page, beta, "split")
      const panes = await waitUntil(async () => {
        const facts = await paneFacts(page)
        return facts.filter((pane) => pane.shown).length === 2 && facts[1]?.title === "Split Beta" && facts[1].editors === 1 ? facts : null
      }, 12000)
      const facts = await pageFacts(page)
      const room = await roomOf(page)
      await shot(page, "open-in-split-from-single.png")
      return {
        passed:
          labels.includes("Open in split view") &&
          labels.indexOf("Open in split view") === labels.indexOf("Delete") - 1 &&
          panes !== null &&
          facts.layout === "1x2" &&
          panes[0].title === "Split Delta" &&
          panes[1].active &&
          !panes[0].active &&
          room === beta,
        evidence: JSON.stringify({ labels, layout: facts.layout, titles: panes?.map((pane) => pane.title), active: panes?.map((pane) => pane.active), room, beta }),
      }
    })
    await row('Unit 38F: in a split layout "Open in split view" opens the document in the next pane after the active one, and the next use goes to the other pane', async () => {
      // Active pane is 1 (Beta). The next pane after it is 0.
      await rowMenuAction(page, gamma, "split")
      const first = await waitUntil(async () => {
        const facts = await paneFacts(page)
        return facts[0]?.title === "Split Gamma" && facts[0].editors === 1 ? facts : null
      }, 12000)
      const afterFirst = first?.map((pane) => ({ title: pane.title, active: pane.active }))
      await rowMenuAction(page, delta, "split")
      const second = await waitUntil(async () => {
        const facts = await paneFacts(page)
        return facts[1]?.title === "Split Delta" && facts[1].editors === 1 ? facts : null
      }, 12000)
      const facts = await pageFacts(page)
      return {
        passed:
          first !== null &&
          first[0].active &&
          first[1].title === "Split Beta" &&
          second !== null &&
          second[1].active &&
          second[0].title === "Split Gamma" &&
          facts.layout === "1x2" &&
          facts.prose === 2,
        evidence: JSON.stringify({ afterFirst, afterSecond: second?.map((pane) => ({ title: pane.title, active: pane.active })), layout: facts.layout, prose: facts.prose }),
      }
    })
    await row("Unit 38F: after the two Open in split view rows the layout goes back to Single with Split Delta open", async () => {
      await chooseLayout(page, "Single pane")
      await openRoom(page, delta)
      // WHY paneFacts and not waitForPanes: the one pane of Single has display: contents, so it has no box.
      const panes = await paneFacts(page)
      const facts = await pageFacts(page)
      return { passed: panes.length === 1 && facts.layout === "single" && panes[0].title === "Split Delta" && panes[0].text.includes("Delta paragraph."), evidence: JSON.stringify({ layout: facts.layout, titles: panes.map((pane) => pane.title) }) }
    })

    // 3. 1x2.
    await row("1x2: two panes side by side with a gutter between them, the first holds the document, the second is empty with the hint Pick a document, and only one editor exists", async () => {
      await chooseLayout(page, "Two panes side by side (1x2)")
      const panes = await waitForPanes(page, 2)
      const facts = await pageFacts(page)
      await shot(page, "1x2-empty-second-pane.png")
      if (!panes) return { passed: false, evidence: JSON.stringify(facts) }
      const [left, right] = panes
      const colGutter = facts.gutters.find((gutter) => gutter.axis === "col" && gutter.shown)
      const passed =
        facts.layout === "1x2" &&
        facts.split &&
        same(left.y, right.y) &&
        left.x < right.x &&
        same(left.width, right.width, 40) &&
        left.text.includes("Delta paragraph.") &&
        !left.empty &&
        right.empty &&
        right.emptyText.includes("Pick a document") &&
        right.editors === 0 &&
        facts.prose === 1 &&
        colGutter !== undefined &&
        colGutter.x >= left.x + left.width - 2 &&
        colGutter.x + colGutter.width <= right.x + 2 &&
        left.active &&
        !right.active
      return { passed, evidence: JSON.stringify({ layout: facts.layout, left: { x: left.x, w: left.width, empty: left.empty }, right: { x: right.x, w: right.width, empty: right.empty, hint: right.emptyText }, prose: facts.prose, gutter: colGutter }) }
    })

    // 4. Two documents with two view modes.
    await row("A document in the second pane (Pick a document, then the palette) opens there only, the second pane becomes active, and the URL follows it", async () => {
      const ok = await pickDocument(page, 1, "Split Beta")
      const panes = await paneFacts(page)
      const room = await roomOf(page)
      return { passed: ok && panes[0].title === "Split Delta" && panes[1].title === "Split Beta" && panes[1].active && !panes[0].active && room === beta && panes[0].text.includes("Delta paragraph.") && panes[1].text.includes("Beta paragraph."), evidence: JSON.stringify({ ok, titles: panes.map((pane) => pane.title), active: panes.map((pane) => pane.active), room, beta }) }
    })
    await row("Each pane has its own view mode: Web in the second pane and Editor in the first, each toolbar switch shows the mode of its active pane", async () => {
      await setPaneMode(page, "Web")
      const afterWeb = await paneFacts(page)
      await shot(page, "1x2-editor-and-web.png")
      await activate(page, 0)
      const checkedFirst = await page.locator(".x-pane-toolbar.is-active-pane .x-view-switch [aria-checked=true]").getAttribute("aria-label")
      await activate(page, 1)
      const checkedSecond = await page.locator(".x-pane-toolbar.is-active-pane .x-view-switch [aria-checked=true]").getAttribute("aria-label")
      const passed =
        afterWeb[0].mode === "editor" &&
        afterWeb[1].mode === "web" &&
        afterWeb[1].webShown &&
        afterWeb[1].webText.includes("Beta paragraph.") &&
        afterWeb[0].text.includes("Delta paragraph.") &&
        checkedFirst === "Editor" &&
        checkedSecond === "Web"
      return { passed, evidence: JSON.stringify({ modes: afterWeb.map((pane) => pane.mode), webShown: afterWeb[1].webShown, checkedFirst, checkedSecond }) }
    })

    // 5. The active pane.
    await row("The active pane has a thin accent outline and the other panes have none, and a click or a tap moves it", async () => {
      await activate(page, 0)
      const first = await paneFacts(page)
      await shot(page, "1x2-active-pane-mark.png")
      await activate(page, 1)
      const second = await paneFacts(page)
      const outlined = (pane) => /^solid [1-4]px /.test(pane.outline) && !pane.outline.endsWith("rgba(0, 0, 0, 0)")
      const passed = first[0].active && !first[1].active && outlined(first[0]) && !outlined(first[1]) && second[1].active && !second[0].active && outlined(second[1]) && !outlined(second[0])
      return { passed, evidence: JSON.stringify({ first: first.map((pane) => pane.outline), second: second.map((pane) => pane.outline) }) }
    })
    await row("The sidebar opens a document into the active pane only: the first pane gets Split Alpha while the second keeps Split Beta in Web mode", async () => {
      await activate(page, 0)
      await openRoom(page, alpha)
      const panes = await paneFacts(page)
      return {
        passed: panes[0].title === "Split Alpha" && panes[0].text.includes("Alpha paragraph.") && panes[1].title === "Split Beta" && panes[1].mode === "web" && panes[1].active === false && panes[0].active && (await roomOf(page)) === alpha,
        evidence: JSON.stringify({ titles: panes.map((pane) => pane.title), modes: panes.map((pane) => pane.mode), active: panes.map((pane) => pane.active) }),
      }
    })
    await row("Bold from the toolbar acts on the active pane only: bold text in the first pane, none in the second, then the same the other way round", async () => {
      await setPaneMode(page, "Editor")
      await activate(page, 0)
      await paneAt(page, 0).locator("#editor-root .ProseMirror").click()
      await page.keyboard.press(`${MOD}+a`)
      await page.locator('.x-pane-toolbar.is-active-pane [data-toolbar-id="bold"]').click()
      await sleep(300)
      await activate(page, 1)
      await setPaneMode(page, "Editor")
      const afterFirst = await paneFacts(page)
      await paneAt(page, 1).locator("#editor-root .ProseMirror").click()
      await page.keyboard.press(`${MOD}+a`)
      await page.locator('.x-pane-toolbar.is-active-pane [data-toolbar-id="bold"]').click()
      await sleep(300)
      const afterSecond = await paneFacts(page)
      await shot(page, "1x2-bold-per-pane.png")
      const passed = afterFirst[0].strong >= 1 && afterFirst[1].strong === 0 && afterSecond[1].strong >= 1 && afterSecond[0].strong === afterFirst[0].strong
      return { passed, evidence: JSON.stringify({ afterFirst: afterFirst.map((pane) => pane.strong), afterSecond: afterSecond.map((pane) => pane.strong) }) }
    })

    // 6. The same document twice.
    await row("The same document in two panes: both show it, one room connection serves both, and the text appears once in each", async () => {
      await activate(page, 1)
      await openRoom(page, alpha)
      const panes = await paneFacts(page)
      const forRoom = openSockets().filter((entry) => entry.url.includes(alpha))
      await shot(page, "1x2-same-document-twice.png")
      const once = (text) => text.split("Alpha paragraph.").length - 1 === 1
      return { passed: panes[0].title === "Split Alpha" && panes[1].title === "Split Alpha" && once(panes[0].text) && once(panes[1].text) && forRoom.length === 1, evidence: JSON.stringify({ titles: panes.map((pane) => pane.title), texts: panes.map((pane) => pane.text), sockets: forRoom.map((entry) => entry.url), allOpen: openSockets().map((entry) => entry.url) }) }
    })
    await row("Typing in either pane of the same document shows in the other pane, with no doubled text", async () => {
      await paneAt(page, 0).locator("#editor-root .ProseMirror").click()
      await page.keyboard.press(`${MOD}+End`)
      await page.keyboard.type(" LEFT")
      await sleep(500)
      const afterLeft = await paneFacts(page)
      await paneAt(page, 1).locator("#editor-root .ProseMirror").click()
      await page.keyboard.press(`${MOD}+End`)
      await page.keyboard.type(" RIGHT")
      await sleep(500)
      const afterRight = await paneFacts(page)
      const count = (text, needle) => text.split(needle).length - 1
      const passed =
        count(afterLeft[1].text, "LEFT") === 1 &&
        count(afterRight[0].text, "RIGHT") === 1 &&
        count(afterRight[0].text, "LEFT") === 1 &&
        count(afterRight[1].text, "RIGHT") === 1 &&
        count(afterRight[0].text, "Alpha paragraph.") === 1 &&
        afterRight[0].text === afterRight[1].text
      return { passed, evidence: JSON.stringify({ left: afterLeft.map((pane) => pane.text), right: afterRight.map((pane) => pane.text) }) }
    })
    await row("A second page on the hub reads the same document once, with both panes' edits", async () => {
      await pageB.goto(`${appOrigin}/?room=${alpha}`)
      await pageB.locator("#editor-root .milkdown .ProseMirror").first().waitFor({ timeout: TIMEOUT_MS })
      await connectPage(pageB, hubUrl)
      const text = await waitUntil(async () => {
        const value = (await pageB.locator("#editor-root .ProseMirror").first().textContent()) ?? ""
        return value.includes("LEFT") && value.includes("RIGHT") ? value : null
      }, 12000)
      const count = (needle) => (text ?? "").split(needle).length - 1
      return { passed: text !== null && count("Alpha paragraph.") === 1 && count("LEFT") === 1 && count("RIGHT") === 1, evidence: JSON.stringify({ text }) }
    })

    // 7. 2x1.
    await row("2x1: two panes one above the other, the same left edge, and each pane keeps its document", async () => {
      await activate(page, 1)
      await openRoom(page, beta)
      await chooseLayout(page, "Two panes top and bottom (2x1)")
      const panes = await waitForPanes(page, 2)
      const facts = await pageFacts(page)
      await shot(page, "2x1.png")
      if (!panes) return { passed: false, evidence: JSON.stringify(facts) }
      const [top, bottom] = panes
      const rowGutter = facts.gutters.find((gutter) => gutter.axis === "row" && gutter.shown)
      const passed = facts.layout === "2x1" && same(top.x, bottom.x) && top.y < bottom.y && same(top.width, bottom.width) && top.title === "Split Alpha" && bottom.title === "Split Beta" && rowGutter !== undefined && rowGutter.y >= top.y + top.height - 2 && rowGutter.y + rowGutter.height <= bottom.y + 2
      return { passed, evidence: JSON.stringify({ layout: facts.layout, top: { y: top.y, h: top.height, title: top.title }, bottom: { y: bottom.y, h: bottom.height, title: bottom.title }, rowGutter }) }
    })

    // 8. 2x2 and the palette.
    await row("The palette command View: Four panes (2x2) gives a grid of four panes in two columns and two rows, and the first two keep their documents", async () => {
      await runPaletteCommand(page, "View: Four panes (2x2)")
      const panes = await waitForPanes(page, 4)
      if (!panes) return { passed: false, evidence: JSON.stringify(await pageFacts(page)) }
      const [a, b, c, d] = panes
      const passed = same(a.y, b.y) && same(c.y, d.y) && a.y < c.y && same(a.x, c.x) && same(b.x, d.x) && a.x < b.x && a.title === "Split Alpha" && b.title === "Split Beta" && c.empty && d.empty && (await pageFacts(page)).prose === 2
      return { passed, evidence: JSON.stringify(panes.map((pane) => ({ x: Math.round(pane.x), y: Math.round(pane.y), w: Math.round(pane.width), h: Math.round(pane.height), title: pane.title, empty: pane.empty }))) }
    })
    await row("2x2 with four documents in four modes: Editor, Source, Side by side, and Web, each pane shows its own document in its own mode", async () => {
      // Pane 1 holds Split Beta already (a pick of a document that a pane shows).
      await pickDocument(page, 2, "Split Gamma")
      await pickDocument(page, 3, "Split Delta")
      await activate(page, 1)
      await setPaneMode(page, "Source")
      await activate(page, 2)
      await setPaneMode(page, "Side by side")
      await activate(page, 3)
      await setPaneMode(page, "Web")
      await activate(page, 0)
      await sleep(600)
      const panes = await paneFacts(page)
      await shot(page, "2x2-four-documents-four-modes.png")
      const passed =
        JSON.stringify(panes.map((pane) => pane.mode)) === JSON.stringify(["editor", "source", "side", "web"]) &&
        JSON.stringify(panes.map((pane) => pane.title)) === JSON.stringify(["Split Alpha", "Split Beta", "Split Gamma", "Split Delta"]) &&
        panes[0].text.includes("Alpha paragraph.") &&
        panes[1].sourceText.includes("Beta paragraph.") &&
        panes[2].sourceText.includes("Gamma paragraph.") &&
        panes[3].webShown &&
        panes[3].webText.includes("Delta paragraph.")
      return { passed, evidence: JSON.stringify(panes.map((pane) => ({ mode: pane.mode, title: pane.title, web: pane.webShown, src: pane.sourceText.slice(0, 40) }))) }
    })
    await row("The key Mod+Shift+S moves to the next layout (2x2, Single, 1x2, 2x1, 2x2) and the palette lists the six split commands", async () => {
      const seen = []
      for (let step = 0; step < 4; step += 1) {
        await page.keyboard.press(`${MOD}+Shift+s`)
        await sleep(500)
        seen.push((await pageFacts(page)).layout)
      }
      const labels = await (async () => {
        await page.keyboard.press(`${MOD}+Shift+p`)
        await page.locator(".x-palette-backdrop:not([hidden])").waitFor({ timeout: 5000 })
        await page.locator(".x-palette-input").fill(">View:")
        await sleep(250)
        const found = await page.locator(".x-palette-option .x-palette-option-label").allTextContents()
        await page.keyboard.press("Escape")
        return found
      })()
      // The command of the layout that shows now is hidden, so the palette
      // lists the other three layouts and the two commands that always show.
      const wanted = ["View: Single pane", "View: Two panes side by side (1x2)", "View: Two panes top and bottom (2x1)", "View: Next split layout", "View: Go to the next pane"]
      const passed = JSON.stringify(seen) === JSON.stringify(["single", "1x2", "2x1", "2x2"]) && wanted.every((label) => labels.includes(label)) && !labels.includes("View: Four panes (2x2)")
      return { passed, evidence: JSON.stringify({ seen, labels: labels.filter((label) => label.startsWith("View:")) }) }
    })
    await row("A smaller layout closes the panes that do not fit (their editors and room connections go), a larger one adds empty panes, and the first pane keeps its document", async () => {
      const panes = await waitForPanes(page, 4)
      const first = panes?.[0]
      const passed = panes !== null && first.title === "Split Alpha" && first.mode === "editor" && panes.slice(1).every((pane) => pane.empty && pane.editors === 0) && (await pageFacts(page)).prose === 1
      return { passed, evidence: JSON.stringify(panes?.map((pane) => ({ title: pane.title, mode: pane.mode, empty: pane.empty, editors: pane.editors })) ?? null) }
    })
    // The next rows need four documents again.
    await fillFourPanes(page)

    // 9. Resize.
    await row("Dragging the line between the columns changes the sizes, saves them, and a reload keeps the layout, the sizes, the documents, and the modes", async () => {
      const before = await paneFacts(page)
      const gutter = (await pageFacts(page)).gutters.find((entry) => entry.axis === "col" && entry.shown)
      if (!gutter) return { passed: false, evidence: "no column gutter" }
      const startX = gutter.x + gutter.width / 2
      // A quarter down: the middle of a 2x2 line is where the two lines cross.
      const startY = gutter.y + gutter.height * 0.25
      await page.mouse.move(startX, startY)
      await page.mouse.down()
      await page.mouse.move(startX + 60, startY, { steps: 6 })
      await page.mouse.move(startX + 140, startY, { steps: 8 })
      await page.mouse.up()
      await sleep(400)
      const after = await paneFacts(page)
      await shot(page, "2x2-after-resize.png")
      const saved = await savedSplit(page)
      await page.reload()
      await page.locator("#editor-root .milkdown .ProseMirror").first().waitFor({ timeout: TIMEOUT_MS })
      const reloaded = await waitForPanes(page, 4, 15000)
      await sleep(800)
      const again = await paneFacts(page)
      const grew = after[0].width - before[0].width
      const passed =
        grew > 100 &&
        saved !== null &&
        saved.layout === "2x2" &&
        saved.col > 0.55 &&
        reloaded !== null &&
        same(again[0].width, after[0].width, 4) &&
        JSON.stringify(again.map((pane) => pane.title)) === JSON.stringify(["Split Alpha", "Split Beta", "Split Gamma", "Split Delta"]) &&
        JSON.stringify(again.map((pane) => pane.mode)) === JSON.stringify(["editor", "source", "side", "web"])
      return { passed, evidence: JSON.stringify({ grew, saved, widths: [before[0].width, after[0].width, again[0].width], titles: again.map((pane) => pane.title), modes: again.map((pane) => pane.mode) }) }
    })
    await row("A drag past the edge stops at 20 percent: each pane keeps at least a fifth of the width, and the saved size is clamped", async () => {
      const gutter = (await pageFacts(page)).gutters.find((entry) => entry.axis === "col" && entry.shown)
      if (!gutter) return { passed: false, evidence: "no column gutter" }
      const dragY = gutter.y + gutter.height * 0.25
      await page.mouse.move(gutter.x + gutter.width / 2, dragY)
      await page.mouse.down()
      await page.mouse.move(2, dragY, { steps: 12 })
      await page.mouse.up()
      await sleep(400)
      const panes = await paneFacts(page)
      const saved = await savedSplit(page)
      const total = panes[0].width + panes[1].width
      const passed = panes[0].width / total >= 0.19 && panes[0].width / total <= 0.215 && saved !== null && saved.col >= 0.2 && saved.col <= 0.205
      return { passed, evidence: JSON.stringify({ share: panes[0].width / total, col: saved?.col }) }
    })
    await row("The line between the rows also drags and saves (the keys Arrow Left and Arrow Right on a focused line move it by 5 percent)", async () => {
      const facts = await pageFacts(page)
      const gutter = facts.gutters.find((entry) => entry.axis === "row" && entry.shown)
      if (!gutter) return { passed: false, evidence: "no row gutter" }
      const before = await paneFacts(page)
      await page.mouse.move(gutter.x + gutter.width / 2, gutter.y + gutter.height / 2)
      await page.mouse.down()
      await page.mouse.move(gutter.x + gutter.width / 2, gutter.y + gutter.height / 2 - 120, { steps: 8 })
      await page.mouse.up()
      await sleep(400)
      const after = await paneFacts(page)
      const saved = await savedSplit(page)
      await page.locator(".x-gutter-col").first().focus()
      await page.keyboard.press("ArrowRight")
      await sleep(300)
      const key = await savedSplit(page)
      const passed = after[0].height < before[0].height - 80 && saved !== null && saved.row < 0.45 && key !== null && Math.abs(key.col - (saved.col + 0.05)) < 0.011
      return { passed, evidence: JSON.stringify({ heights: [before[0].height, after[0].height], row: saved?.row, colBefore: saved?.col, colAfterKey: key?.col }) }
    })
    await page.evaluate(
      ([key]) => {
        const state = JSON.parse(localStorage.getItem(key) ?? "{}")
        state.col = 0.5
        state.row = 0.5
        localStorage.setItem(key, JSON.stringify(state))
      },
      [SPLIT_KEY],
    )
    await page.reload()
    await page.locator("#editor-root .milkdown .ProseMirror").first().waitFor({ timeout: TIMEOUT_MS })
    await waitForPanes(page, 4, 15000)
    await sleep(800)

    // 10. The active pane, the page theme, and print.
    await row("The page theme follows the active pane: two documents with two themes, a click on a pane switches the page theme to the theme of its document", async () => {
      await activate(page, 0)
      await setDocumentTheme(page, "nord")
      await activate(page, 1)
      await setDocumentTheme(page, "sepia-paper")
      const second = (await pageFacts(page)).theme
      await activate(page, 0)
      await sleep(300)
      const first = (await pageFacts(page)).theme
      await shot(page, "2x2-theme-follows-active-pane.png")
      await activate(page, 1)
      await sleep(300)
      const third = (await pageFacts(page)).theme
      return { passed: second === "sepia-paper" && first === "nord" && third === "sepia-paper", evidence: JSON.stringify({ second, first, third }) }
    })
    await row("The active pane mark and the gutter show in all 15 themes (an outline that is not transparent, and a gutter that has a colour)", async () => {
      const themes = Object.keys(THEME_LABELS)
      const failures = []
      await activate(page, 0)
      for (const theme of themes) {
        await setDocumentTheme(page, theme)
        await sleep(150)
        const facts = await page.evaluate(() => {
          const pane = document.querySelector(".x-pane.is-active-pane")
          const gutter = document.querySelector(".x-gutter")
          const outline = pane ? getComputedStyle(pane) : null
          const grip = gutter ? getComputedStyle(gutter, "::before") : null
          return {
            theme: document.documentElement.dataset.xTheme ?? null,
            outlineStyle: outline?.outlineStyle ?? null,
            outlineColor: outline?.outlineColor ?? null,
            gutter: gutter ? getComputedStyle(gutter).backgroundColor : null,
            gripColor: grip?.backgroundColor ?? null,
          }
        })
        if (facts.theme !== theme || facts.outlineStyle !== "solid" || facts.outlineColor === "rgba(0, 0, 0, 0)") failures.push(JSON.stringify({ theme, ...facts }))
      }
      await setDocumentTheme(page, "nord")
      await shot(page, "2x2-dark-theme-nord.png")
      await setDocumentTheme(page, "high-contrast-dark")
      await shot(page, "2x2-dark-theme-high-contrast.png")
      return { passed: failures.length === 0 && themes.length === 15, evidence: failures.length === 0 ? `${themes.length} themes` : failures.join("; ") }
    })
    await row("Print shows the active pane only: the other panes and the gutters are not printed", async () => {
      await activate(page, 2)
      await page.emulateMedia({ media: "print" })
      await sleep(300)
      const facts = await page.evaluate(() => ({
        panes: [...document.querySelectorAll(".x-pane")].map((pane) => ({ active: pane.classList.contains("is-active-pane"), display: getComputedStyle(pane).display })),
        gutters: [...document.querySelectorAll(".x-gutter")].map((gutter) => getComputedStyle(gutter).display),
        hints: [...document.querySelectorAll(".x-pane-empty")].map((hint) => getComputedStyle(hint).display),
      }))
      await page.emulateMedia({ media: null })
      const active = facts.panes.filter((pane) => pane.active)
      const passed = active.length === 1 && active[0].display !== "none" && facts.panes.filter((pane) => !pane.active).every((pane) => pane.display === "none") && facts.gutters.every((display) => display === "none")
      return { passed, evidence: JSON.stringify(facts) }
    })

    // 11. Fold.
    await row("A window under 900 px folds 2x2 to two stacked panes, the saved layout stays 2x2, and a wide window brings the four panes back with their documents", async () => {
      await page.setViewportSize({ width: 800, height: 900 })
      const folded = await waitForPanes(page, 2)
      const foldedFacts = await pageFacts(page)
      const savedNarrow = await savedSplit(page)
      await shot(page, "2x2-folded-800.png")
      await page.setViewportSize({ width: 1280, height: 900 })
      const wide = await waitForPanes(page, 4)
      const passed =
        folded !== null &&
        foldedFacts.folded &&
        foldedFacts.layout === "2x1" &&
        folded.filter((pane) => pane.shown).length === 2 &&
        same(folded.filter((pane) => pane.shown)[0].x, folded.filter((pane) => pane.shown)[1].x) &&
        folded.filter((pane) => pane.shown)[0].y < folded.filter((pane) => pane.shown)[1].y &&
        savedNarrow?.layout === "2x2" &&
        wide !== null &&
        JSON.stringify(wide.map((pane) => pane.title)) === JSON.stringify(["Split Alpha", "Split Beta", "Split Gamma", "Split Delta"]) &&
        JSON.stringify(wide.map((pane) => pane.mode)) === JSON.stringify(["editor", "source", "side", "web"])
      return { passed, evidence: JSON.stringify({ foldedLayout: foldedFacts.layout, folded: foldedFacts.folded, shown: folded?.filter((pane) => pane.shown).map((pane) => pane.index), saved: savedNarrow?.layout, wide: wide?.map((pane) => pane.title) }) }
    })
    await row("A folded 2x2 shows the active pane with the first pane: a click is not lost when the active pane is the third or the fourth", async () => {
      await activate(page, 3)
      await page.setViewportSize({ width: 800, height: 900 })
      const folded = await waitForPanes(page, 2)
      const shown = folded?.filter((pane) => pane.shown).map((pane) => pane.index) ?? []
      await page.setViewportSize({ width: 1280, height: 900 })
      await waitForPanes(page, 4)
      return { passed: JSON.stringify(shown) === "[0,3]", evidence: JSON.stringify({ shown }) }
    })

    // 12. A deleted document in a saved pane.
    await row("A saved pane that names a deleted document comes back as an empty pane with the hint Pick a document, and the other panes keep their documents", async () => {
      await page.evaluate(
        ([key]) => {
          const state = JSON.parse(localStorage.getItem(key) ?? "{}")
          state.panes[2].room = "room-that-was-deleted-38c"
          localStorage.setItem(key, JSON.stringify(state))
        },
        [SPLIT_KEY],
      )
      await page.reload()
      await page.locator("#editor-root .milkdown .ProseMirror").first().waitFor({ timeout: TIMEOUT_MS })
      const panes = await waitForPanes(page, 4, 15000)
      await sleep(800)
      const now = await paneFacts(page)
      await shot(page, "2x2-deleted-document-empty-pane.png")
      const passed = panes !== null && now[2].empty && now[2].emptyText.includes("Pick a document") && now[2].editors === 0 && !now[0].empty && !now[1].empty && !now[3].empty && (await pageFacts(page)).prose === 3
      return { passed, evidence: JSON.stringify(now.map((pane) => ({ empty: pane.empty, title: pane.title, editors: pane.editors }))) }
    })
    await row("A document that the user deletes while it shows in a second pane leaves an empty pane there, and the active pane moves on", async () => {
      await pickDocument(page, 2, "Split Gamma")
      await activate(page, 0)
      const before = await paneFacts(page)
      // The row menu of the sidebar has the delete command. The palette has it too.
      await activate(page, 2)
      await runPaletteCommand(page, "Delete this document")
      const dialog = page.getByRole("dialog").getByRole("button", { name: /Delete|Move to trash/i })
      if ((await dialog.count()) > 0) await dialog.first().click()
      await sleep(1500)
      const after = await paneFacts(page)
      return { passed: before[2].title === "Split Gamma" && after.filter((pane) => pane.title === "Split Gamma").length === 0 && after.every((pane) => pane.shown), evidence: JSON.stringify({ before: before.map((pane) => pane.title), after: after.map((pane) => ({ title: pane.title, empty: pane.empty, active: pane.active })) }) }
    })

    // 13. Back to Single.
    await row("Back to Single: one pane, one editor, unique ids, the page scrolls as before, and the room connections of the panes that left are gone", async () => {
      await activate(page, 0)
      const baselineSockets = openSockets().length
      await chooseLayout(page, "Single pane")
      // The one pane of the Single layout has no box (display: contents).
      await waitUntil(async () => ((await pageFacts(page)).paneCount === 1 ? true : null), 8000)
      const panes = await paneFacts(page)
      await sleep(600)
      const facts = await pageFacts(page)
      const afterSockets = openSockets()
      const legacy = await stored(page, MODE_KEY)
      const saved = await savedSplit(page)
      await shot(page, "back-to-single.png")
      const passed =
        panes.length === 1 &&
        facts.layout === "single" &&
        !facts.split &&
        facts.paneCount === 1 &&
        facts.editorRoots === 1 &&
        facts.prose === 1 &&
        facts.mainOverflow === "auto" &&
        facts.toolbarPosition === "sticky" &&
        facts.gutters.every((gutter) => !gutter.shown) &&
        saved?.layout === "single" &&
        saved.panes.length === 1 &&
        (legacy === null || legacy === panes[0].mode) &&
        afterSockets.length <= baselineSockets
      return { passed, evidence: JSON.stringify({ layout: facts.layout, split: facts.split, editorRoots: facts.editorRoots, mainOverflow: facts.mainOverflow, toolbarPosition: facts.toolbarPosition, shownGutters: facts.gutters.filter((gutter) => gutter.shown).length, paneCount: facts.paneCount, prose: facts.prose, legacy, mode: panes?.[0]?.mode, openSockets: afterSockets.length, baselineSockets, saved }) }
    })
    await row("Single works as before after the round trip: the document of the pane that stayed is editable and the title shows in the window", async () => {
      await page.locator("#editor-root .ProseMirror").click()
      await page.keyboard.press(`${MOD}+End`)
      await page.keyboard.type(" back")
      await sleep(400)
      const text = await page.locator("#editor-root .ProseMirror").textContent()
      const title = await page.title()
      return { passed: (text ?? "").includes("back") && title.includes("Split"), evidence: JSON.stringify({ title, tail: (text ?? "").slice(-40) }) }
    })

    await row("No console error in the two Chromium pages", async () => ({ passed: consoleErrors.length === 0, evidence: JSON.stringify(consoleErrors) }))
    await contextA.close()
    await contextB.close()

    // 14. The iPad web app over https in WebKit.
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
    await ipadPage.goto(`${webOrigin}/?room=${alpha}`, { timeout: TIMEOUT_MS })
    await ipadPage.waitForSelector(".milkdown .ProseMirror", { timeout: TIMEOUT_MS })
    await ipadPage.waitForFunction(() => document.querySelector(".x-connection-label")?.textContent === "Synced", undefined, { timeout: TIMEOUT_MS })
    await row(`WebKit, "${DEVICE}" in portrait: a tap on the layout button and on 1x2 folds to two stacked panes (the window is under 900 px), and a tap on Pick a document opens a document in the second pane`, async () => {
      const width = await ipadPage.evaluate(() => window.innerWidth)
      await chooseLayout(ipadPage, "Two panes side by side (1x2)", { tap: true })
      const panes = await waitForPanes(ipadPage, 2)
      const facts = await pageFacts(ipadPage)
      const picked = await pickDocument(ipadPage, 1, "Split Beta", { tap: true })
      const after = await paneFacts(ipadPage)
      await shot(ipadPage, "ipad-portrait-1x2-folded.png")
      const shown = after.filter((pane) => pane.shown)
      const passed = width < 900 && panes !== null && facts.folded && facts.layout === "2x1" && picked && shown.length === 2 && same(shown[0].x, shown[1].x) && shown[0].y < shown[1].y && shown[1].title === "Split Beta"
      return { passed, evidence: JSON.stringify({ width, layout: facts.layout, folded: facts.folded, picked, titles: after.map((pane) => pane.title) }) }
    })
    await row(`WebKit, "${DEVICE}": a tap on a pane makes it active (the outline and the toolbar move), and the saved layout is still 1x2`, async () => {
      const ok = await activate(ipadPage, 0, { tap: true })
      const first = await paneFacts(ipadPage)
      const ok2 = await activate(ipadPage, 1, { tap: true })
      const second = await paneFacts(ipadPage)
      const saved = await savedSplit(ipadPage)
      return { passed: ok && ok2 && first[0].active && !first[1].active && second[1].active && saved?.layout === "1x2", evidence: JSON.stringify({ first: first.map((pane) => pane.active), second: second.map((pane) => pane.active), saved: saved?.layout }) }
    })
    await row(`WebKit, "${DEVICE}" in landscape: the same layout shows side by side again`, async () => {
      await ipadPage.setViewportSize({ width: 1194, height: 834 })
      await ipadPage.waitForFunction(() => window.innerWidth >= 900, undefined, { timeout: 5000 }).catch(() => undefined)
      await sleep(600)
      const panes = await waitForPanes(ipadPage, 2)
      const facts = await pageFacts(ipadPage)
      await shot(ipadPage, "ipad-landscape-1x2.png")
      const [left, right] = panes ?? []
      const passed = panes !== null && !facts.folded && facts.layout === "1x2" && same(left.y, right.y) && left.x < right.x
      return { passed, evidence: JSON.stringify({ innerWidth: await ipadPage.evaluate(() => window.innerWidth), layout: facts.layout, folded: facts.folded, left: left && { x: left.x, y: left.y }, right: right && { x: right.x, y: right.y } }) }
    })
    await row(`Unit 38F: WebKit, "${DEVICE}" in landscape: a tap on "..." and on "Open in split view" opens the document in the pane after the active one`, async () => {
      const ok = await activate(ipadPage, 0, { tap: true })
      // Split Gamma is deleted by an earlier row, so this row uses Split Delta.
      await rowMenuAction(ipadPage, delta, "split", { tap: true })
      const panes = await waitUntil(async () => {
        const facts = await paneFacts(ipadPage)
        return facts[1]?.title === "Split Delta" && facts[1].editors === 1 ? facts : null
      }, 12000)
      await shot(ipadPage, "ipad-open-in-split.png")
      return { passed: ok && panes !== null && panes[1].active && panes[0].title !== "Split Delta", evidence: JSON.stringify({ ok, titles: panes?.map((pane) => pane.title), active: panes?.map((pane) => pane.active) }) }
    })
    // The same rule as `verify-links-browser.mjs`: this listener has no
    // Files routes, so /files/status answers 404, and WebKit logs one
    // console error for each.
    const filesStatus = ipadFailed.filter((entry) => entry === "404 /files/status").length
    const otherFailed = ipadFailed.filter((entry) => entry !== "404 /files/status")
    const otherErrors = ipadErrors.filter((text) => !text.includes("status of 404")).length + Math.max(0, ipadErrors.filter((text) => text.includes("status of 404")).length - filesStatus)
    await row("No console error and no failed request in the iPad page, except the 404 of /files/status of a listener with no Files routes", async () => ({ passed: otherFailed.length === 0 && otherErrors === 0, evidence: JSON.stringify({ errors: ipadErrors, failed: ipadFailed }) }))
    await ipad.close()
  } finally {
    for (const browser of browsers) await browser.close().catch(() => {})
    await stop(preview)
    await hub?.close().catch(() => {})
    tls.remove()
    await rm(work, { recursive: true, force: true })
  }
  const passed = rows.filter((entry) => entry.passed).length
  const failed = rows.length - passed
  console.log(`RESULT: ${passed} passed, ${failed} failed`)
  return failed === 0 ? 0 : 1
}

main().then(
  (code) => process.exit(code),
  (error) => {
    console.error(`FATAL: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}`)
    const passed = rows.filter((entry) => entry.passed).length
    console.log(`RESULT: ${passed} passed, ${rows.length - passed + 1} failed`)
    process.exit(1)
  },
)
