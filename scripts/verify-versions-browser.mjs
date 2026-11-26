#!/usr/bin/env node
// Unit 27B, S4: a real browser check of the version history in the plain
// web build and in the iPad web app, with no Electron. It builds the hub and
// the editor, and starts in this process, on free ports, never 17017 or
// 17018:
// - a test hub (`packages/hub/dist`) with Drive off, a save gap of 1.5 s
//   instead of 10 minutes, and its TLS listener with a test certificate from
//   openssl (`lib/test-tls.mjs`) for the iPad web app,
// - `vite preview` of the editor on a loopback origin for Chromium.
// Chromium rows: a version appears after an edit, the History dialog lists
// it from Cmd+P, the preview marks added text green and removed text red
// with readable contrast in all 15 themes, Restore puts the old text back
// for a second browser too, the version from before the restore undoes it,
// Escape closes the dialog, and a page with no hub or an unreachable hub
// shows a clear message. WebKit rows, iPad Pro 11 profile over https: the
// same list, preview, and restore through the hub of the page origin.
//
// WHY `ignoreHTTPSErrors` in WebKit: the same reason as
// `verify-ipad-browser.mjs`. Playwright WebKit on macOS trusts the system
// trust store only, and the test CA stays out of it.
//
// Usage: node scripts/verify-versions-browser.mjs [--skip-build] [--out <dir>]
// Prints one line per check and a RESULT line. Exit code 1 on a failure.
import { spawn, spawnSync } from "node:child_process"
import { mkdir, mkdtemp, readFile, rm } from "node:fs/promises"
import { createRequire } from "node:module"
import net from "node:net"
import os from "node:os"
import path from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"
import { chromium, devices, webkit } from "playwright"
import { editRoom } from "./lib/remote-documents.mjs"
import { createTestTls } from "./lib/test-tls.mjs"

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const REPO_ROOT = path.resolve(__dirname, "..")
const EDITOR_DIR = path.join(REPO_ROOT, "packages/editor")
const HUB_DIR = path.join(REPO_ROOT, "packages/hub")
const TIMEOUT_MS = 20000
const GAP_MS = 1500
const REAL_PORTS = new Set([17017, 17018])
const DEVICE = "iPad Pro 11"
const MIN_CONTRAST = 4.5

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const hubRequire = createRequire(path.join(HUB_DIR, "package.json"))
const Y = await import(pathToFileURL(hubRequire.resolve("yjs")).href)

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

function stateText(base64) {
  const doc = new Y.Doc()
  Y.applyUpdate(doc, new Uint8Array(Buffer.from(base64, "base64")))
  const text = doc.getXmlFragment("prosemirror").toString()
  doc.destroy()
  return text
}

async function hubText(hubUrl, room) {
  let text = ""
  await editRoom(hubUrl, room, (doc) => {
    text = doc.getXmlFragment("prosemirror").toString()
  })
  return text
}

// The versions of a room, read from the hub the way the desktop main
// process reads them: with no Origin header.
async function hubVersions(httpBase, room) {
  const response = await fetch(`${httpBase}/versions/${room}`)
  if (response.status !== 200) return []
  return (await response.json()).items
}

async function hubVersionText(httpBase, room, id) {
  const response = await fetch(`${httpBase}/versions/${room}/${id}`)
  return response.status === 200 ? stateText((await response.json()).state) : ""
}

// The theme names of `style.css`, so the check follows the list of themes.
async function themeNames() {
  const css = await readFile(path.join(EDITOR_DIR, "src/style.css"), "utf-8")
  return [...new Set([...css.matchAll(/\[data-x-theme="([a-z-]+)"\]/g)].map((match) => match[1]))]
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

// Opens the palette with the key or with the sidebar row, and runs "Show
// version history".
async function openHistory(page, { tap = false, mod = "Meta" } = {}) {
  if (tap) await page.locator(".x-sidebar-palette-row").tap()
  else {
    await page.locator("#editor-root .milkdown [contenteditable='true']").first().click()
    await page.keyboard.press(`${mod}+p`)
  }
  await page.locator(".x-palette-backdrop:not([hidden])").waitFor({ timeout: 5000 })
  await page.locator(".x-palette-input").fill("version history")
  const label = await page.locator(".x-palette-option-label").first().textContent()
  await page.keyboard.press("Enter")
  await page.locator(".x-history-backdrop:not([hidden])").waitFor({ timeout: 5000 })
  return label
}

async function historyRows(page) {
  return page.locator(".x-history-item").evaluateAll((items) =>
    items.map((item) => ({ time: item.querySelector(".x-history-item-time")?.textContent ?? "", detail: item.querySelector(".x-history-item-detail")?.textContent ?? "" })),
  )
}

// The status of the end of a restore, with the Restore button on again, or
// null.
function restoreEnded(page) {
  return waitUntil(async () => {
    const text = (await page.locator(".x-history-status").textContent()) ?? ""
    return text.startsWith("Restored") && !(await page.locator(".x-history-restore").isDisabled()) ? text : null
  })
}

async function previewMarks(page) {
  return page.evaluate(() => ({
    added: [...document.querySelectorAll(".x-history-preview ins.x-history-added")].map((element) => element.textContent),
    removed: [...document.querySelectorAll(".x-history-preview del.x-history-removed")].map((element) => element.textContent),
    summary: document.querySelector(".x-history-summary")?.textContent ?? "",
  }))
}

// The colours of the two marks in the theme now: the text colour, the tint
// over the surface of the dialog, and the contrast between the two.
function measureMarks(page) {
  return page.evaluate(() => {
    const parse = (value) => {
      const numbers = (value.match(/[\d.]+/g) ?? []).map(Number)
      if (value.startsWith("color(")) return { r: numbers[0] * 255, g: numbers[1] * 255, b: numbers[2] * 255, a: numbers[3] ?? 1 }
      return { r: numbers[0], g: numbers[1], b: numbers[2], a: numbers[3] ?? 1 }
    }
    const blend = (top, bottom) => ({ r: top.r * top.a + bottom.r * (1 - top.a), g: top.g * top.a + bottom.g * (1 - top.a), b: top.b * top.a + bottom.b * (1 - top.a) })
    const luminance = ({ r, g, b }) => {
      const channel = (value) => {
        const c = value / 255
        return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
      }
      return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b)
    }
    const contrast = (a, b) => {
      const [high, low] = [luminance(a), luminance(b)].sort((x, y) => y - x)
      return (high + 0.05) / (low + 0.05)
    }
    const surface = parse(getComputedStyle(document.querySelector(".x-history")).backgroundColor)
    const result = {}
    for (const [name, selector] of [
      ["added", ".x-history-preview ins.x-history-added"],
      ["removed", ".x-history-preview del.x-history-removed"],
    ]) {
      const element = document.querySelector(selector)
      const style = getComputedStyle(element)
      const back = blend(parse(style.backgroundColor), surface)
      const text = parse(style.color)
      result[name] = {
        contrast: Math.round(contrast(text, back) * 100) / 100,
        tint: [Math.round(back.r), Math.round(back.g), Math.round(back.b)],
        green: back.g > back.r && back.g > back.b,
        red: back.r > back.g && back.r > back.b,
        decoration: style.textDecorationLine,
      }
    }
    return result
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
  const outDir = outIndex >= 0 && process.argv[outIndex + 1] ? path.resolve(process.argv[outIndex + 1]) : await mkdtemp(path.join(os.tmpdir(), "x-editor-versions-shots-"))
  await mkdir(outDir, { recursive: true })

  const { startHub } = hubRequire("./dist/lib.js")
  const work = await mkdtemp(path.join(os.tmpdir(), "x-editor-verify-versions-"))
  const tls = createTestTls({ names: ["localhost", "127.0.0.1"] })
  let hub = null
  let preview = null
  const browsers = []
  try {
    const hubPort = await freePort()
    const webPort = await freePort()
    const previewPort = await freePort()
    hub = await startHub({ host: "127.0.0.1", port: hubPort, dataDir: path.join(work, "hub-data"), drive: null, allowedOrigins: [], versionGapMs: GAP_MS })
    const webOrigin = `https://localhost:${webPort}`
    await hub.startWebApp({ port: webPort, host: "127.0.0.1", key: tls.keyPem, cert: tls.certPem, staticDir: path.join(EDITOR_DIR, "dist"), origins: [webOrigin] })
    const hubUrl = `ws://127.0.0.1:${hubPort}`
    const httpBase = `http://127.0.0.1:${hubPort}`
    preview = spawn(path.join(EDITOR_DIR, "node_modules/.bin/vite"), ["preview", "--host", "localhost", "--port", String(previewPort), "--strictPort"], { cwd: EDITOR_DIR, env: process.env, stdio: ["ignore", "pipe", "pipe"] })
    await waitForOutput(preview, new RegExp(`localhost:${previewPort}`), TIMEOUT_MS)
    console.log(`Test hub ${hubUrl} and ${webOrigin} (X_EDITOR_DRIVE=0, save gap ${GAP_MS} ms), data in ${work}. Preview http://localhost:${previewPort}/. Screenshots in ${outDir}`)

    const chromiumBrowser = await chromium.launch()
    browsers.push(chromiumBrowser)
    const context = await chromiumBrowser.newContext({ viewport: { width: 1280, height: 860 } })
    const page = await context.newPage()
    const consoleErrors = []
    page.on("console", (message) => {
      if (message.type() === "error") consoleErrors.push(message.text())
    })
    page.on("pageerror", (error) => consoleErrors.push(String(error)))
    await page.goto(`http://localhost:${previewPort}/`)
    await page.locator("#editor-root .milkdown").first().waitFor({ timeout: TIMEOUT_MS })
    const synced = await connectPage(page, hubUrl)

    // 1. A version after an edit.
    const original = "The original text of the version check."
    const badText = "A bad edit replaced everything."
    const before = await page.evaluate(() => new URL(location.href).searchParams.get("room"))
    await page.getByRole("button", { name: "New document", exact: true }).click()
    await page.waitForFunction((previous) => new URL(location.href).searchParams.get("room") !== previous, before, { timeout: TIMEOUT_MS })
    const room = await page.evaluate(() => new URL(location.href).searchParams.get("room"))
    await page.locator("#editor-root .milkdown").first().waitFor({ timeout: TIMEOUT_MS })
    await page.locator(".x-title-input").fill("Versions Browser Target")
    await page.locator(".x-title-input").press("Enter")
    await page.keyboard.type(original)
    const firstVersion = await waitUntil(async () => {
      const items = await hubVersions(httpBase, room)
      for (const item of items) if ((await hubVersionText(httpBase, room, item.id)).includes(original)) return item
      return null
    })
    add(
      `A version appears on the hub after an edit, one save gap (${GAP_MS} ms) after the first change`,
      synced && firstVersion !== null && firstVersion.reason === "edit",
      `connected=${synced}, room ${room}, version ${JSON.stringify(firstVersion)}`,
    )

    // 2. A bad edit, then the History dialog from Cmd+P.
    await page.locator("#editor-root .milkdown [contenteditable='true']").first().click()
    await page.keyboard.press("Meta+a")
    await page.keyboard.type(badText)
    const badOnHub = await waitUntil(async () => (await hubText(hubUrl, room)).includes(badText))
    await waitUntil(async () => (await hubVersions(httpBase, room)).length >= 2)
    const paletteLabel = await openHistory(page)
    await page.locator(".x-history-item").first().waitFor({ timeout: TIMEOUT_MS })
    const listed = await historyRows(page)
    const titleText = await page.locator(".x-history-title").textContent()
    add(
      "Cmd+P lists Show version history, and the History dialog lists the versions newest first with the time, the reason, and the size",
      paletteLabel === "Show version history" && listed.length >= 2 && listed.every((row) => row.time.length > 0 && /characters/.test(row.detail)) && titleText === "Version history of Versions Browser Target",
      `palette row ${JSON.stringify(paletteLabel)}, title ${JSON.stringify(titleText)}, rows ${JSON.stringify(listed)}, bad edit on the hub=${Boolean(badOnHub)}`,
    )

    // 3. The preview of the oldest version: green and red marks.
    await page.locator(".x-history-item").last().click()
    const marks = await waitUntil(async () => {
      const found = await previewMarks(page)
      return found.added.length > 0 && found.removed.length > 0 ? found : null
    }, 5000)
    await page.screenshot({ path: path.join(outDir, "history-chromium-default.png") })
    add(
      "The preview of the old version marks the text added since the version and the text removed since it",
      marks !== null && marks.added.join(" ").includes("bad edit") && marks.removed.join(" ").includes("original"),
      JSON.stringify(marks),
    )

    // 4. The colours in every theme.
    const themes = await themeNames()
    const measured = []
    for (const theme of themes) {
      await page.evaluate((name) => document.documentElement.setAttribute("data-x-theme", name), theme)
      await sleep(50)
      measured.push({ theme, ...(await measureMarks(page)) })
      if (theme === "nord" || theme === "solarized-dark") await page.screenshot({ path: path.join(outDir, `history-chromium-${theme}.png`) })
    }
    await page.evaluate(() => document.documentElement.setAttribute("data-x-theme", "default"))
    const lowest = Math.min(...measured.flatMap((entry) => [entry.added.contrast, entry.removed.contrast]))
    add(
      `Added text shows on a green tint with an underline and removed text on a red tint with a line through, with a contrast of at least ${MIN_CONTRAST} in all ${themes.length} themes`,
      themes.length === 15 &&
        measured.every((entry) => entry.added.green && entry.removed.red && entry.added.contrast >= MIN_CONTRAST && entry.removed.contrast >= MIN_CONTRAST) &&
        measured.every((entry) => entry.added.decoration.includes("underline") && entry.removed.decoration.includes("line-through")),
      `lowest contrast ${lowest}, ${measured.map((entry) => `${entry.theme}: added ${entry.added.contrast} ${JSON.stringify(entry.added.tint)}, removed ${entry.removed.contrast} ${JSON.stringify(entry.removed.tint)}`).join("; ")}`,
    )

    // 5. Restore, and a second browser.
    const versionsBefore = (await hubVersions(httpBase, room)).length
    await page.locator(".x-history-restore").click()
    const restoredInEditor = await waitUntil(async () => {
      const text = (await page.locator("#editor-root .ProseMirror").textContent()) ?? ""
      return text.includes(original) && !text.includes(badText)
    })
    const status = await restoreEnded(page)
    const restoredOnHub = await waitUntil(async () => {
      const text = await hubText(hubUrl, room)
      return text.includes(original) && !text.includes(badText)
    })
    const versionsAfter = await hubVersions(httpBase, room)
    const saved = versionsAfter.find((item) => item.reason === "restore")
    const savedText = saved ? await hubVersionText(httpBase, room, saved.id) : ""
    const topRow = (await historyRows(page))[0]
    const second = await chromiumBrowser.newContext({ viewport: { width: 1280, height: 860 } })
    const secondPage = await second.newPage()
    await secondPage.goto(`http://localhost:${previewPort}/`)
    await secondPage.locator("#editor-root .milkdown").first().waitFor({ timeout: TIMEOUT_MS })
    await connectPage(secondPage, hubUrl)
    await secondPage.goto(`http://localhost:${previewPort}/?room=${room}`)
    const secondSees = await secondPage
      .waitForFunction(
        ([want, bad]) => {
          const text = document.querySelector("#editor-root .ProseMirror")?.textContent ?? ""
          return text.includes(want) && !text.includes(bad)
        },
        [original, badText],
        { timeout: TIMEOUT_MS },
      )
      .then(
        () => true,
        () => false,
      )
    await second.close()
    add(
      "Restore saves the document as a version first, then the old text replaces the text in this window, on the hub, and in a second browser",
      Boolean(restoredInEditor) && Boolean(restoredOnHub) && status !== null && secondSees && saved !== undefined && savedText.includes(badText) && versionsAfter.length >= versionsBefore + 1 && topRow?.detail.startsWith("Before a restore"),
      `editor restored=${Boolean(restoredInEditor)}, hub restored=${Boolean(restoredOnHub)}, second browser sees the old text=${secondSees}, versions ${versionsBefore} -> ${versionsAfter.length}, saved version ${JSON.stringify(saved ?? null)} holds the bad edit=${savedText.includes(badText)}, top row ${JSON.stringify(topRow)}, status after the restore with Restore on again ${JSON.stringify(status)}`,
    )

    // 6. The version from before the restore undoes it.
    await page.locator(".x-history-item").first().click()
    await waitUntil(async () => !(await page.locator(".x-history-restore").isDisabled()), 5000)
    await page.locator(".x-history-restore").click()
    const undone = await waitUntil(async () => ((await page.locator("#editor-root .ProseMirror").textContent()) ?? "").includes(badText))
    await restoreEnded(page)
    add("A restore of the version from before the restore brings the replaced text back", Boolean(undone), `editor shows the bad edit again=${Boolean(undone)}`)

    // 7. Escape closes the dialog, also while a restore runs, and the focus
    // goes back to the document. WHY during a restore: the Restore button is
    // off then, and a button that turns off drops the focus out of the
    // dialog.
    await page.locator(".x-history-item").last().click()
    await waitUntil(async () => !(await page.locator(".x-history-restore").isDisabled()), 5000)
    await page.locator(".x-history-restore").click()
    await page.keyboard.press("Escape")
    const closed = await page.locator(".x-history-backdrop").isHidden()
    const focusInEditor = await page.evaluate(() => document.activeElement?.closest(".milkdown") !== null)
    const finished = await waitUntil(async () => {
      const text = (await page.locator("#editor-root .ProseMirror").textContent()) ?? ""
      return text.includes(original) && !text.includes(badText)
    })
    add(
      "Escape closes the History dialog, also while a restore runs, the focus goes back to the document, and the restore still ends",
      closed && focusInEditor && Boolean(finished),
      `closed=${closed}, focus in the editor=${focusInEditor}, restore ended=${Boolean(finished)}`,
    )
    add("No console error in the page", consoleErrors.length === 0, consoleErrors.length === 0 ? "none" : JSON.stringify(consoleErrors))

    // 8. No hub address, and a hub that does not answer.
    const away = []
    for (const [label, address] of [
      ["no hub address", null],
      ["a hub that does not answer", `ws://127.0.0.1:${await freePort()}`],
    ]) {
      const awayContext = await chromiumBrowser.newContext({ viewport: { width: 1280, height: 860 } })
      const awayPage = await awayContext.newPage()
      await awayPage.goto(`http://localhost:${previewPort}/`)
      if (address) {
        await awayPage.evaluate((url) => localStorage.setItem("x-editor.hub-url", url), address)
        await awayPage.reload()
      }
      await awayPage.locator("#editor-root .milkdown").first().waitFor({ timeout: TIMEOUT_MS })
      await openHistory(awayPage)
      const message = await waitUntil(async () => {
        const text = (await awayPage.locator(".x-history-status").textContent()) ?? ""
        return text.length > 0 && !text.startsWith("Loading") ? text : null
      })
      away.push({ label, message, rows: await awayPage.locator(".x-history-item").count(), restoreDisabled: await awayPage.locator(".x-history-restore").isDisabled() })
      await awayContext.close()
    }
    add(
      "With no hub address or a hub that does not answer, the History dialog shows a clear message, no row, and a disabled Restore",
      away[0]?.message?.startsWith("Connect to a hub to see the version history") && away[1]?.message?.startsWith("The hub did not answer") && away.every((entry) => entry.rows === 0 && entry.restoreDisabled),
      JSON.stringify(away),
    )
    await context.close()

    // 9. The iPad web app over https in WebKit.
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
    // A new document of its own. WHY: the first page can open the newest
    // document of the list, which the Chromium rows wrote, when the list
    // reaches the page before the start.
    const ipadStart = await ipadPage.evaluate(() => new URL(location.href).searchParams.get("room"))
    await ipadPage.getByRole("button", { name: "New document", exact: true }).tap()
    await ipadPage.waitForFunction((previous) => new URL(location.href).searchParams.get("room") !== previous, ipadStart, { timeout: TIMEOUT_MS })
    await ipadPage.waitForSelector(".milkdown .ProseMirror", { timeout: TIMEOUT_MS })
    const ipadRoom = await ipadPage.evaluate(() => new URL(location.href).searchParams.get("room"))
    const ipadOriginal = "Written on the iPad before a change."
    await ipadPage.locator(".milkdown .ProseMirror").click()
    await ipadPage.keyboard.type(ipadOriginal)
    const ipadVersion = await waitUntil(async () => {
      const items = await hubVersions(httpBase, ipadRoom)
      for (const item of items) if ((await hubVersionText(httpBase, ipadRoom, item.id)).includes(ipadOriginal)) return item
      return null
    })
    await ipadPage.keyboard.type(" Then more words on the iPad.")
    await waitUntil(async () => (await hubText(hubUrl, ipadRoom)).includes("more words"))
    const ipadLabel = await openHistory(ipadPage, { tap: true })
    await ipadPage.locator(".x-history-item").first().waitFor({ timeout: TIMEOUT_MS })
    await ipadPage.locator(".x-history-item").last().tap()
    const ipadMarks = await waitUntil(async () => {
      const found = await previewMarks(ipadPage)
      return found.added.length > 0 ? found : null
    }, 5000)
    await ipadPage.screenshot({ path: path.join(outDir, "history-ipad.png") })
    add(
      `WebKit, "${DEVICE}" over https: the Search and commands row opens Show version history, the dialog lists the version, and the preview marks the added words`,
      ipadVersion !== null && ipadLabel === "Show version history" && ipadMarks !== null && ipadMarks.added.join(" ").includes("more words"),
      `version ${JSON.stringify(ipadVersion)}, palette row ${JSON.stringify(ipadLabel)}, marks ${JSON.stringify(ipadMarks)}`,
    )
    await ipadPage.locator(".x-history-restore").tap()
    const ipadRestored = await waitUntil(async () => {
      const text = await hubText(hubUrl, ipadRoom)
      return text.includes(ipadOriginal) && !text.includes("more words")
    })
    const ipadEditor = (await ipadPage.locator(".milkdown .ProseMirror").textContent()) ?? ""
    add(
      "WebKit iPad: Restore puts the old text back in the page and on the hub",
      Boolean(ipadRestored) && ipadEditor.includes(ipadOriginal) && !ipadEditor.includes("more words"),
      `hub restored=${Boolean(ipadRestored)}, editor ${JSON.stringify(ipadEditor.slice(0, 120))}`,
    )
    // This check starts the TLS listener with no Files routes, so the Files
    // status of the web app answers 404, and WebKit logs one console error
    // for each. Every other error fails.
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
