#!/usr/bin/env node
// Unit 34E: a real browser check of the visual issue tool (Q-A 9.9, 10.4 to
// 10.6). It builds the editor, serves the build with `vite preview`, starts a
// test hub on a free port with Drive off and a TEMP data folder, and drives
// headless Chromium and WebKit (the iPad Pro 11 profile) through Playwright:
// 1. the round button: its box, its place at the bottom right, and no
//    overlap with the status row or the connection status,
// 2. Focus mode and print hide the button,
// 3. the selection: the hint, Esc drops a drag and then stops, and an area
//    under 16 x 16 pixels takes no picture,
// 4. the pen editor: pen, Undo, Clear, the comment rule, Send issue, the
//    toast, and the report folder in the data folder of the hub,
// 5. the picture leaves the tool out, holds the page, and a broken image does
//    not stop the capture,
// 6. an offline send shows the error and keeps the drawing and the comment,
// 7. the section "Visual issues" of Settings: the search, the open count,
//    Mark resolved, and the order of the list,
// 8. the write guard (a foreign Origin gets 403) and the size limits.
//
// The script refuses to run when the data folder is missing, is not empty,
// is outside the temp folder, or is a real data folder of x-editor.
//
// Usage: node scripts/verify-visual-issues-browser.mjs [--skip-build] [--out <dir>] [--data-dir <temp dir>]
// Prints one line per check and a RESULT line. Exit code 1 on a failure.
import { spawn, spawnSync } from "node:child_process"
import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from "node:fs"
import { mkdir, mkdtemp, rm } from "node:fs/promises"
import http from "node:http"
import net from "node:net"
import os from "node:os"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { chromium, devices, webkit } from "playwright"
import { listDocumentThemes, setDocumentTheme } from "./lib/toolbar-controls.mjs"

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const REPO_ROOT = path.resolve(__dirname, "..")
const HUB_DIR = path.join(REPO_ROOT, "packages/hub")
const EDITOR_DIR = path.join(REPO_ROOT, "packages/editor")
const TIMEOUT_MS = 15000
// The capture draws the whole page into an SVG picture, which takes longer in
// WebKit.
const CAPTURE_TIMEOUT_MS = 40000

const BUTTON = ".x-visual-issue-button"
const LAYER = ".x-visual-issue-layer"
const DIALOG = ".x-visual-issue-dialog"
const TOAST = ".x-visual-issue-toast"
const SENT_MESSAGE = "Issue sent. Thank you."
const PEN = { red: 239, green: 68, blue: 68 }

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

function freePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer()
    server.unref()
    server.on("error", reject)
    server.listen(0, "127.0.0.1", () => {
      const address = server.address()
      const port = typeof address === "object" && address !== null ? address.port : null
      server.close(() => (port ? resolve(port) : reject(new Error("no free port"))))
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
  await Promise.race([new Promise((resolve) => child.once("exit", resolve)), new Promise((resolve) => setTimeout(resolve, 5000))])
  if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL")
}

function settled(promise) {
  return promise.then(
    () => true,
    () => false,
  )
}

async function poll(check, timeoutMs = TIMEOUT_MS) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (await check()) return true
    await sleep(100)
  }
  return false
}

// ---------------------------------------------------------------------------
// The data folder guard. WHY: the hub of this check writes reports. A real
// data folder must never hold test reports.
// ---------------------------------------------------------------------------

function realDataFolders() {
  return [
    path.join(REPO_ROOT, ".x-editor-data"),
    path.join(os.homedir(), "Library", "Application Support", "x-editor", "hub-data"),
    path.join(os.homedir(), ".config", "x-editor", "hub-data"),
    path.join(os.homedir(), ".local", "share", "x-editor", "hub-data"),
  ]
}

// Returns the real path of the folder, or throws a sentence that says why the
// check must not run.
function guardDataDir(dir) {
  if (typeof dir !== "string" || dir.length === 0) throw new Error("Refusing to run: no test data folder is set.")
  if (!existsSync(dir) || !statSync(dir).isDirectory()) throw new Error(`Refusing to run: the test data folder "${dir}" is missing.`)
  const real = realpathSync(dir)
  const temp = realpathSync(os.tmpdir())
  if (!real.startsWith(temp + path.sep)) throw new Error(`Refusing to run: the test data folder "${real}" is not inside the temp folder "${temp}".`)
  for (const folder of realDataFolders()) {
    const resolved = existsSync(folder) ? realpathSync(folder) : path.resolve(folder)
    if (real === resolved || real.startsWith(resolved + path.sep)) throw new Error(`Refusing to run: "${real}" is a real data folder of x-editor.`)
  }
  if (readdirSync(real).length > 0) throw new Error(`Refusing to run: the test data folder "${real}" is not empty.`)
  return real
}

// ---------------------------------------------------------------------------
// The report folder of the hub.
// ---------------------------------------------------------------------------

function issuesDir(dataDir) {
  return path.join(dataDir, "visual-issues")
}

// The folders that a client can see: no hidden temp folder.
function reportIds(dataDir) {
  if (!existsSync(issuesDir(dataDir))) return []
  return readdirSync(issuesDir(dataDir)).filter((name) => !name.startsWith("."))
}

function hiddenEntries(dataDir) {
  if (!existsSync(issuesDir(dataDir))) return []
  return readdirSync(issuesDir(dataDir)).filter((name) => name.startsWith("."))
}

function readReport(dataDir, id) {
  const folder = path.join(issuesDir(dataDir), id)
  const reportFile = path.join(folder, "report.json")
  const pictureFile = path.join(folder, "picture.png")
  return {
    id,
    folderFiles: existsSync(folder) ? readdirSync(folder).sort() : [],
    report: existsSync(reportFile) ? JSON.parse(readFileSync(reportFile, "utf8")) : null,
    pictureFile,
    pictureBytes: existsSync(pictureFile) ? statSync(pictureFile).size : 0,
  }
}

function newReportIds(dataDir, before) {
  return reportIds(dataDir).filter((id) => !before.includes(id))
}

// ---------------------------------------------------------------------------
// HTTP to the hub with a chosen Origin. WHY node:http: `fetch` of the page
// cannot send a foreign Origin.
// ---------------------------------------------------------------------------

function hubRequest(port, method, urlPath, { origin, body, headers } = {}) {
  return new Promise((resolve, reject) => {
    const payload = body === undefined ? null : typeof body === "string" || Buffer.isBuffer(body) ? body : JSON.stringify(body)
    const request = http.request(
      {
        host: "127.0.0.1",
        port,
        method,
        path: urlPath,
        headers: {
          ...(origin ? { origin } : {}),
          ...(payload === null ? {} : { "content-type": "application/json", "content-length": Buffer.byteLength(payload) }),
          ...(headers ?? {}),
        },
      },
      (response) => {
        const chunks = []
        response.on("data", (chunk) => chunks.push(chunk))
        response.on("end", () => {
          const text = Buffer.concat(chunks).toString("utf8")
          let json = null
          try {
            json = JSON.parse(text)
          } catch {
            json = null
          }
          resolve({ status: response.statusCode ?? 0, text, json })
        })
      },
    )
    request.on("error", reject)
    if (payload !== null) request.write(payload)
    request.end()
  })
}

// ---------------------------------------------------------------------------
// Page helpers.
// ---------------------------------------------------------------------------

async function connectAndPrepare(page, previewPort, hubPort) {
  await page.addInitScript((url) => localStorage.setItem("x-editor.hub-url", url), `ws://127.0.0.1:${hubPort}`)
  await page.goto(`http://localhost:${previewPort}/`)
  await page.locator("#editor-root .milkdown").first().waitFor({ timeout: TIMEOUT_MS })
  const synced = await settled(page.waitForFunction(() => document.querySelector(".x-connection-label")?.textContent === "Synced", null, { timeout: TIMEOUT_MS }))
  return synced
}

function boxes(page) {
  return page.evaluate(() => {
    const rect = (selector) => {
      const element = document.querySelector(selector)
      if (!element) return null
      const box = element.getBoundingClientRect()
      return { left: box.left, top: box.top, right: box.right, bottom: box.bottom, width: box.width, height: box.height }
    }
    const button = document.querySelector(".x-visual-issue-button")
    const style = button ? getComputedStyle(button) : null
    return {
      button: rect(".x-visual-issue-button"),
      statusRow: rect(".x-word-count-bar"),
      connection: rect(".x-connection-status"),
      viewport: { width: window.innerWidth, height: window.innerHeight },
      count: document.querySelectorAll(".x-visual-issue-button").length,
      label: button?.getAttribute("aria-label") ?? null,
      title: button?.getAttribute("title") ?? null,
      radius: style?.borderTopLeftRadius ?? null,
      display: style?.display ?? null,
    }
  })
}

function overlaps(a, b) {
  if (!a || !b) return false
  return a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top
}

async function drag(page, from, to, { release = true } = {}) {
  await page.mouse.move(from.x, from.y)
  await page.mouse.down()
  await page.mouse.move((from.x + to.x) / 2, (from.y + to.y) / 2, { steps: 4 })
  await page.mouse.move(to.x, to.y, { steps: 4 })
  if (release) await page.mouse.up()
}

// The area of a drag that ends 4 pixels from the bottom right corner, so the
// round button sits inside it.
async function cornerArea(page, width = 400, height = 300) {
  const viewport = await page.evaluate(() => ({ width: window.innerWidth, height: window.innerHeight }))
  return {
    from: { x: viewport.width - width - 4, y: viewport.height - height - 4 },
    to: { x: viewport.width - 4, y: viewport.height - 4 },
    viewport,
  }
}

async function startSelection(page) {
  await page.locator(BUTTON).click()
  await page.locator(LAYER).waitFor({ state: "visible", timeout: 5000 })
}

async function dialogOpen(page) {
  return settled(page.locator(DIALOG).waitFor({ state: "visible", timeout: CAPTURE_TIMEOUT_MS }))
}

// Draws one stroke on the canvas of the pen editor. The points are fractions
// of the canvas box.
async function stroke(page, points) {
  const box = await page.locator(".x-visual-issue-canvas").boundingBox()
  if (!box) throw new Error("the pen editor has no canvas")
  const at = (point) => ({ x: box.x + box.width * point[0], y: box.y + box.height * point[1] })
  const first = at(points[0])
  await page.mouse.move(first.x, first.y)
  await page.mouse.down()
  for (const point of points.slice(1)) {
    const next = at(point)
    await page.mouse.move(next.x, next.y, { steps: 5 })
  }
  await page.mouse.up()
}

// Counts the pixels of the pen colour on the canvas of the pen editor.
function canvasPenPixels(page) {
  return page.evaluate((pen) => {
    const canvas = document.querySelector(".x-visual-issue-canvas")
    if (!canvas) return -1
    const context = canvas.getContext("2d")
    const data = context.getImageData(0, 0, canvas.width, canvas.height).data
    let count = 0
    for (let index = 0; index < data.length; index += 4) {
      if (Math.abs(data[index] - pen.red) < 40 && Math.abs(data[index + 1] - pen.green) < 40 && Math.abs(data[index + 2] - pen.blue) < 40) count += 1
    }
    return count
  }, PEN)
}

async function toolState(page) {
  return page.evaluate(() => ({
    undoDisabled: [...document.querySelectorAll(".x-visual-issue-tool")].find((button) => button.textContent === "Undo")?.disabled ?? null,
    clearDisabled: [...document.querySelectorAll(".x-visual-issue-tool")].find((button) => button.textContent === "Clear")?.disabled ?? null,
    sendDisabled: document.querySelector(".x-visual-issue-send")?.disabled ?? null,
    counter: document.querySelector(".x-visual-issue-counter")?.textContent ?? null,
    error: document.querySelector(".x-visual-issue-error")?.textContent ?? "",
    comment: document.querySelector(".x-visual-issue-comment")?.value ?? null,
  }))
}

// Decodes a picture in the page and counts pixels by rule. `region` is in
// picture pixels. `blank` is the colour at the point (10, 10).
function analysePicture(page, file, region) {
  const dataUrl = `data:image/png;base64,${readFileSync(file).toString("base64")}`
  return page.evaluate(
    async ({ dataUrl: url, region: box, pen }) => {
      const image = new Image()
      image.src = url
      await image.decode()
      const canvas = document.createElement("canvas")
      canvas.width = image.naturalWidth
      canvas.height = image.naturalHeight
      const context = canvas.getContext("2d")
      context.drawImage(image, 0, 0)
      const read = (x, y, w, h) => context.getImageData(Math.max(0, Math.round(x)), Math.max(0, Math.round(y)), Math.max(1, Math.round(w)), Math.max(1, Math.round(h))).data
      const whole = read(0, 0, canvas.width, canvas.height)
      let red = 0
      for (let index = 0; index < whole.length; index += 4) {
        if (Math.abs(whole[index] - pen.red) < 40 && Math.abs(whole[index + 1] - pen.green) < 40 && Math.abs(whole[index + 2] - pen.blue) < 40) red += 1
      }
      let magenta = 0
      let green = 0
      if (box) {
        const part = read(box.x, box.y, box.w, box.h)
        for (let index = 0; index < part.length; index += 4) {
          if (part[index] > 200 && part[index + 1] < 80 && part[index + 2] > 200) magenta += 1
        }
      }
      for (let index = 0; index < whole.length; index += 4) {
        if (whole[index] < 60 && whole[index + 1] > 160 && whole[index + 2] < 60) green += 1
      }
      const corner = read(10, 10, 1, 1)
      return { width: canvas.width, height: canvas.height, red, magenta, green, blank: [corner[0], corner[1], corner[2]] }
    },
    { dataUrl, region, pen: PEN },
  )
}

// The background colour of the page, as three numbers.
function pageBackground(page) {
  return page.evaluate(() => {
    for (const selector of ["#main-root", "body", "html"]) {
      const value = getComputedStyle(document.querySelector(selector)).backgroundColor
      const match = /rgba?\(\s*(\d+)[,\s]+(\d+)[,\s]+(\d+)(?:[,\s/]+([\d.]+))?/.exec(value)
      if (match && (match[4] === undefined || Number(match[4]) > 0.99)) return [Number(match[1]), Number(match[2]), Number(match[3])]
    }
    return [255, 255, 255]
  })
}

function near(a, b, tolerance = 8) {
  return a.length === b.length && a.every((value, index) => Math.abs(value - b[index]) <= tolerance)
}

// Sends one report through the whole interface. Returns the facts.
async function sendReport(page, { comment, strokes = [[[0.15, 0.55], [0.5, 0.65]]], area, shot, outDir }) {
  await startSelection(page)
  await drag(page, area.from, area.to, { release: false })
  if (shot) await page.screenshot({ path: path.join(outDir, `${shot}-selection.png`) })
  await page.mouse.up()
  const opened = await dialogOpen(page)
  if (!opened) return { opened: false }
  for (const points of strokes) await stroke(page, points)
  await page.locator(".x-visual-issue-comment").fill(comment)
  if (shot) await page.screenshot({ path: path.join(outDir, `${shot}-pen-editor.png`) })
  await page.locator(".x-visual-issue-send").click()
  const toast = await settled(page.locator(`${TOAST}:not([hidden])`).waitFor({ timeout: 15000 }))
  const toastText = toast ? ((await page.locator(TOAST).textContent()) ?? "").trim() : ""
  if (shot) await page.screenshot({ path: path.join(outDir, `${shot}-toast.png`) })
  return { opened: true, toast, toastText }
}

async function openSettingsAt(page, mod, query) {
  await page.keyboard.press(`${mod}+Comma`)
  await page.getByRole("dialog", { name: "Settings" }).waitFor({ state: "visible", timeout: 5000 })
  if (query !== undefined) {
    await page.locator(".x-settings-search-input").fill(query)
    await sleep(300)
  }
}

function settingsFacts(page) {
  return page.evaluate(() => {
    const vis = (element) => element.getClientRects().length > 0
    return {
      panels: [...document.querySelectorAll(".x-settings-panel")].filter((panel) => !panel.hidden && vis(panel)).map((panel) => panel.dataset.section),
      nav: [...document.querySelectorAll(".x-settings-nav-item")].filter(vis).map((button) => button.dataset.section),
      summary: document.querySelector(".x-visual-issues-summary")?.textContent ?? null,
      items: [...document.querySelectorAll(".x-visual-issues-item")].map((item) => ({ id: item.dataset.id, status: item.dataset.status, text: item.textContent ?? "" })),
    }
  })
}

function validReportFields(entry, expected) {
  const report = entry.report
  if (!report) return { ok: false, why: "no report.json" }
  const problems = []
  if (report.version !== 1) problems.push(`version=${report.version}`)
  if (report.id !== entry.id || !/^\d{8}T\d{6}Z-[0-9a-f]{6}$/.test(report.id)) problems.push(`id=${report.id}`)
  if (report.status !== "Open") problems.push(`status=${report.status}`)
  if (report.comment !== expected.comment) problems.push(`comment=${JSON.stringify(report.comment)}`)
  if (report.screen !== "editor") problems.push(`screen=${report.screen}`)
  if (report.document !== expected.document) problems.push(`document=${JSON.stringify(report.document)}`)
  if (report.viewMode !== "Editor") problems.push(`viewMode=${report.viewMode}`)
  if (!report.window || report.window.width !== expected.viewport.width || report.window.height !== expected.viewport.height) problems.push(`window=${JSON.stringify(report.window)}`)
  if (report.theme !== expected.theme) problems.push(`theme=${report.theme}`)
  if (typeof report.createdAt !== "string" || Number.isNaN(Date.parse(report.createdAt))) problems.push(`createdAt=${report.createdAt}`)
  if (!report.picture || report.picture.file !== "picture.png" || report.picture.bytes !== entry.pictureBytes || !(report.picture.width > 0) || !(report.picture.height > 0)) problems.push(`picture=${JSON.stringify(report.picture)}`)
  if (report.resolution !== null) problems.push(`resolution=${JSON.stringify(report.resolution)}`)
  if (JSON.stringify(entry.folderFiles) !== JSON.stringify(["picture.png", "report.json"])) problems.push(`files=${JSON.stringify(entry.folderFiles)}`)
  return { ok: problems.length === 0, why: problems.join(", ") }
}

async function main() {
  // The guard comes first: a bad data folder stops the check before a build.
  const dirIndex = process.argv.indexOf("--data-dir")
  const givenDir = dirIndex >= 0 ? process.argv[dirIndex + 1] : undefined
  const dataDir = givenDir ? path.resolve(givenDir) : await mkdtemp(path.join(os.tmpdir(), "x-editor-visual-issues-hub-"))
  const ownsDataDir = !givenDir
  const realDataDir = guardDataDir(dataDir)

  if (!process.argv.includes("--skip-build")) {
    const build = spawnSync("pnpm", ["--filter", "@x-editor/editor", "build"], { cwd: REPO_ROOT, stdio: "inherit" })
    if (build.status !== 0) throw new Error("the editor build failed")
  }
  const outIndex = process.argv.indexOf("--out")
  const outDir = outIndex >= 0 && process.argv[outIndex + 1] ? path.resolve(process.argv[outIndex + 1]) : await mkdtemp(path.join(os.tmpdir(), "x-editor-visual-issues-shots-"))
  await mkdir(outDir, { recursive: true })
  const results = []
  const record = (check, passed, evidence) => {
    results.push({ check, passed })
    console.log(`${passed ? "PASS" : "FAIL"} | ${check} | ${evidence}`)
  }

  // The guard itself: a missing folder, a real folder, and a folder outside
  // the temp folder are refused.
  const refusals = []
  for (const bad of [path.join(realDataDir, "does-not-exist"), path.join(REPO_ROOT, ".x-editor-data"), REPO_ROOT, os.homedir()]) {
    try {
      guardDataDir(bad)
      refusals.push(`${bad}: accepted`)
    } catch (error) {
      refusals.push(`${path.basename(bad) || bad}: refused`)
      if (!/Refusing to run/.test(String(error))) refusals.push(`wrong message ${String(error)}`)
    }
  }
  record("The script refuses a missing folder, the real data folder, a folder outside the temp folder, and the home folder", refusals.every((line) => line.endsWith("refused")), refusals.join("; "))

  const hubPort = await freePort()
  const previewPort = await freePort()
  const previewOrigin = `http://localhost:${previewPort}`
  const webkitBrowsers = []
  let hub
  let preview
  let browser
  try {
    hub = spawn(process.execPath, ["--import", "tsx", path.join(HUB_DIR, "src/index.ts")], {
      cwd: HUB_DIR,
      env: { ...process.env, X_EDITOR_HUB_PORT: String(hubPort), X_EDITOR_HUB_DATA_DIR: realDataDir, X_EDITOR_DRIVE: "0" },
      stdio: ["ignore", "pipe", "pipe"],
    })
    await waitForOutput(hub, /x-editor hub is running/, TIMEOUT_MS)
    preview = spawn(path.join(EDITOR_DIR, "node_modules/.bin/vite"), ["preview", "--host", "localhost", "--port", String(previewPort), "--strictPort"], {
      cwd: EDITOR_DIR,
      env: process.env,
      stdio: ["ignore", "pipe", "pipe"],
    })
    await waitForOutput(preview, new RegExp(`localhost:${previewPort}`), TIMEOUT_MS)
    console.log(`Test hub ws://127.0.0.1:${hubPort} (X_EDITOR_DRIVE=0), data dir ${realDataDir}. Preview ${previewOrigin}/. Screenshots in ${outDir}`)

    browser = await chromium.launch()
    const context = await browser.newContext({ viewport: { width: 1280, height: 860 } })
    const page = await context.newPage()
    const consoleErrors = []
    const offlineLogs = []
    page.on("console", (message) => {
      // A broken image and a refused request log "Failed to load resource" on
      // purpose, in the rows that test them. The offline row also logs the
      // failed request of the client, once.
      if (message.type() !== "error") return
      if (/Failed to load resource/.test(message.text())) return
      if (/the hub visual issue request failed/.test(message.text())) {
        offlineLogs.push(message.text())
        return
      }
      consoleErrors.push(message.text())
    })
    page.on("pageerror", (error) => consoleErrors.push(String(error)))

    const synced = await connectAndPrepare(page, previewPort, hubPort)
    record("The page connects to the test hub", synced, `connection label Synced=${synced}`)
    const isMac = await page.evaluate(() => /Mac|iP(hone|[oa]d)/.test(navigator.platform))
    const mod = isMac ? "Meta" : "Control"

    // A title for the open document, so the report can name it.
    const documentTitle = "Visual issue target"
    await page.locator(".x-title-input").click()
    await page.locator(".x-title-input").fill(documentTitle)
    await page.locator(".x-title-input").press("Enter")
    await sleep(800)

    // 1. The button: its box and its place.
    const placed = await boxes(page)
    const gapRight = placed.button ? Math.round(placed.viewport.width - placed.button.right) : -1
    const gapBottom = placed.button ? Math.round(placed.viewport.height - placed.button.bottom) : -1
    record(
      "The round button has 40 x 40 pixels, the label Report a visual issue, and sits 16 pixels from the right and the bottom edge of the window",
      placed.count === 1 &&
        placed.label === "Report a visual issue" &&
        placed.title === "Report a visual issue" &&
        Math.round(placed.button?.width ?? 0) === 40 &&
        Math.round(placed.button?.height ?? 0) === 40 &&
        (placed.radius === "50%" || Number.parseFloat(placed.radius ?? "0") >= 20) &&
        gapRight === 16 &&
        gapBottom === 16,
      `count=${placed.count}, label="${placed.label}", title="${placed.title}", box=${Math.round(placed.button?.width ?? 0)}x${Math.round(placed.button?.height ?? 0)}, radius=${placed.radius}, gap right=${gapRight}, gap bottom=${gapBottom}`,
    )
    record(
      "The button does not overlap the status row or the connection status at its right end",
      Boolean(placed.statusRow) && Boolean(placed.connection) && !overlaps(placed.button, placed.statusRow) && !overlaps(placed.button, placed.connection),
      `status row=${JSON.stringify(placed.statusRow)}, connection=${JSON.stringify(placed.connection)}, button=${JSON.stringify(placed.button)}`,
    )
    await page.screenshot({ path: path.join(outDir, "button-light-theme.png") })
    const themeValues = await listDocumentThemes(page)
    const darkTheme = themeValues.includes("high-contrast-dark") ? "high-contrast-dark" : (themeValues.find((value) => /dark/.test(value)) ?? null)
    if (darkTheme) {
      await setDocumentTheme(page, darkTheme)
      await sleep(400)
      await page.screenshot({ path: path.join(outDir, "button-dark-theme.png") })
      const darkBox = await boxes(page)
      record(
        "In a dark theme the button keeps its place and does not overlap the status row",
        darkBox.count === 1 && !overlaps(darkBox.button, darkBox.statusRow) && !overlaps(darkBox.button, darkBox.connection) && Math.round(darkBox.button?.width ?? 0) === 40,
        `theme=${darkTheme}, button=${JSON.stringify(darkBox.button)}`,
      )
      await setDocumentTheme(page, "default")
      await sleep(300)
    }

    // 2. Focus mode and print.
    const paletteCommand = async (label) => {
      await page.locator("#editor-root .milkdown [contenteditable='true']").first().click()
      await page.keyboard.press(`${mod}+Shift+P`)
      await page.locator(".x-palette-input").fill(label)
      await sleep(150)
      await page.keyboard.press("Enter")
      await sleep(300)
    }
    await paletteCommand("Enter focus mode")
    const inFocus = await page.evaluate(() => ({ focus: document.body.classList.contains("x-focus-mode"), display: getComputedStyle(document.querySelector(".x-visual-issue-button")).display, visible: document.querySelector(".x-visual-issue-button").getClientRects().length > 0 }))
    await page.locator(".x-focus-mode-exit").click()
    await sleep(300)
    const afterFocus = await page.evaluate(() => ({ focus: document.body.classList.contains("x-focus-mode"), visible: document.querySelector(".x-visual-issue-button").getClientRects().length > 0 }))
    record(
      "Focus mode hides the button, and leaving Focus mode shows it again",
      inFocus.focus && inFocus.display === "none" && !inFocus.visible && !afterFocus.focus && afterFocus.visible,
      `in focus: class=${inFocus.focus}, display=${inFocus.display}, shown=${inFocus.visible}. After Exit: class=${afterFocus.focus}, shown=${afterFocus.visible}`,
    )
    await page.emulateMedia({ media: "print" })
    const printed = await page.evaluate(() => {
      const make = (className) => {
        const element = document.createElement("div")
        element.className = className
        document.body.append(element)
        const display = getComputedStyle(element).display
        element.remove()
        return display
      }
      return {
        button: getComputedStyle(document.querySelector(".x-visual-issue-button")).display,
        layer: make("x-visual-issue-layer"),
        backdrop: make("x-visual-issue-backdrop"),
        toast: make("x-visual-issue-toast"),
      }
    })
    await page.emulateMedia({ media: "screen" })
    const shownAgain = await page.evaluate(() => getComputedStyle(document.querySelector(".x-visual-issue-button")).display)
    record(
      "Print and Export as PDF hide the button, the dim layer, the editor, and the toast",
      printed.button === "none" && printed.layer === "none" && printed.backdrop === "none" && printed.toast === "none" && shownAgain !== "none",
      `print display: button=${printed.button}, layer=${printed.layer}, editor=${printed.backdrop}, toast=${printed.toast}. On screen again: button=${shownAgain}`,
    )

    // 3. The selection: Esc, and the small area.
    const area = await cornerArea(page)
    const idsBefore = reportIds(realDataDir)
    await startSelection(page)
    const hint = ((await page.locator(".x-visual-issue-hint").textContent()) ?? "").trim()
    await drag(page, { x: 300, y: 300 }, { x: 500, y: 450 }, { release: false })
    const dragging = await page.evaluate(() => ({ phase: document.querySelector(".x-visual-issue-button").dataset.phase, selection: !document.querySelector(".x-visual-issue-selection").hidden }))
    await page.keyboard.press("Escape")
    const afterFirstEscape = await page.evaluate(() => ({ phase: document.querySelector(".x-visual-issue-button").dataset.phase, layer: document.querySelector(".x-visual-issue-layer").getClientRects().length > 0, selection: !document.querySelector(".x-visual-issue-selection").hidden }))
    await page.mouse.up()
    await page.keyboard.press("Escape")
    const afterSecondEscape = await page.evaluate(() => ({ phase: document.querySelector(".x-visual-issue-button").dataset.phase, layer: document.querySelector(".x-visual-issue-layer").getClientRects().length > 0 }))
    record(
      "Esc drops a drag and keeps the selection, a second Esc stops it, and the hint tells both",
      hint.startsWith("Drag over the part of the screen with the issue. Press Esc to stop.") &&
        dragging.phase === "selecting" &&
        dragging.selection &&
        afterFirstEscape.layer &&
        afterFirstEscape.phase === "selecting" &&
        !afterFirstEscape.selection &&
        !afterSecondEscape.layer &&
        afterSecondEscape.phase === "idle" &&
        reportIds(realDataDir).length === idsBefore.length,
      `hint="${hint}", dragging=${JSON.stringify(dragging)}, after the first Esc=${JSON.stringify(afterFirstEscape)}, after the second=${JSON.stringify(afterSecondEscape)}`,
    )
    await startSelection(page)
    await drag(page, { x: 300, y: 300 }, { x: 310, y: 310 })
    await sleep(300)
    const afterSmall = await page.evaluate(() => ({ phase: document.querySelector(".x-visual-issue-button").dataset.phase, dialog: document.querySelectorAll(".x-visual-issue-dialog").length }))
    await drag(page, { x: 300, y: 300 }, { x: 420, y: 306 })
    await sleep(300)
    const afterFlat = await page.evaluate(() => ({ phase: document.querySelector(".x-visual-issue-button").dataset.phase, dialog: document.querySelectorAll(".x-visual-issue-dialog").length }))
    await page.keyboard.press("Escape")
    const smallPhase = await page.evaluate(() => document.querySelector(".x-visual-issue-button").dataset.phase)
    record(
      "An area under 16 x 16 pixels takes no picture: a 10 x 10 drag and a 120 x 6 drag open no editor and save no report",
      afterSmall.phase === "selecting" && afterSmall.dialog === 0 && afterFlat.phase === "selecting" && afterFlat.dialog === 0 && smallPhase === "idle" && reportIds(realDataDir).length === idsBefore.length,
      `10x10: ${JSON.stringify(afterSmall)}, 120x6: ${JSON.stringify(afterFlat)}, after Esc: ${smallPhase}, reports=${reportIds(realDataDir).length}`,
    )

    // 4. The full flow with the pen editor (report 1).
    const background = await pageBackground(page)
    const before1 = reportIds(realDataDir)
    await startSelection(page)
    await drag(page, area.from, area.to, { release: false })
    await page.screenshot({ path: path.join(outDir, "selection-drag.png") })
    await page.mouse.up()
    const opened1 = await dialogOpen(page)
    const initial = opened1 ? await toolState(page) : null
    record(
      "After the drag the editor shows the title, the picture, Undo and Clear off, Send issue off, and the comment counter",
      opened1 &&
        initial.undoDisabled === true &&
        initial.clearDisabled === true &&
        initial.sendDisabled === true &&
        initial.counter === "0 of 5000 characters" &&
        (await page.locator(".x-visual-issue-title").textContent()) === "Report a visual issue" &&
        (await page.getByRole("button", { name: "Cancel", exact: true }).count()) === 1 &&
        (await page.getByRole("button", { name: "Send issue", exact: true }).count()) === 1,
      `opened=${opened1}, ${JSON.stringify(initial)}`,
    )
    await stroke(page, [[0.1, 0.5], [0.4, 0.6]])
    const penOne = await canvasPenPixels(page)
    await stroke(page, [[0.1, 0.7], [0.5, 0.8], [0.6, 0.7]])
    const penTwo = await canvasPenPixels(page)
    const afterStrokes = await toolState(page)
    await page.getByRole("button", { name: "Undo", exact: true }).click()
    const penUndo = await canvasPenPixels(page)
    const afterUndo = await toolState(page)
    await page.getByRole("button", { name: "Clear", exact: true }).click()
    const penClear = await canvasPenPixels(page)
    const afterClear = await toolState(page)
    record(
      "The red pen draws, Undo removes the last stroke, and Clear removes all strokes",
      penOne > 20 && penTwo > penOne && Math.abs(penUndo - penOne) <= 4 && penClear === 0 && afterStrokes.undoDisabled === false && afterUndo.undoDisabled === false && afterClear.undoDisabled === true && afterClear.clearDisabled === true,
      `pen pixels: one stroke=${penOne}, two=${penTwo}, after Undo=${penUndo}, after Clear=${penClear}. Undo disabled after strokes/undo/clear=${afterStrokes.undoDisabled}/${afterUndo.undoDisabled}/${afterClear.undoDisabled}`,
    )
    await stroke(page, [[0.15, 0.55], [0.5, 0.65]])
    const comment1 = "The save indicator overlaps the title on a narrow window."
    await page.locator(".x-visual-issue-comment").fill("   ")
    const blankState = await toolState(page)
    await page.locator(".x-visual-issue-comment").fill(comment1)
    const filledState = await toolState(page)
    await page.locator(".x-visual-issue-comment").fill("x".repeat(5200))
    const longState = await toolState(page)
    await page.locator(".x-visual-issue-comment").fill(comment1)
    record(
      "The comment is required (blank gives a disabled Send issue), shows its counter, and stops at 5000 characters",
      blankState.sendDisabled === true && filledState.sendDisabled === false && filledState.counter === `${comment1.length} of 5000 characters` && longState.comment.length === 5000 && longState.counter === "5000 of 5000 characters",
      `blank: send disabled=${blankState.sendDisabled}, filled: ${JSON.stringify({ disabled: filledState.sendDisabled, counter: filledState.counter })}, long: length=${longState.comment.length}`,
    )
    await page.screenshot({ path: path.join(outDir, "pen-editor-with-stroke-and-comment.png") })
    await page.locator(".x-visual-issue-send").click()
    const toastShown = await settled(page.locator(`${TOAST}:not([hidden])`).waitFor({ timeout: 15000 }))
    const toastText = toastShown ? ((await page.locator(TOAST).textContent()) ?? "").trim() : ""
    await page.screenshot({ path: path.join(outDir, "toast-issue-sent.png") })
    const afterSend = await page.evaluate(() => ({ editors: document.querySelectorAll(".x-visual-issue-dialog").length, layer: document.querySelector(".x-visual-issue-layer").getClientRects().length > 0, focus: document.activeElement?.className ?? "" }))
    const added1 = await poll(() => newReportIds(realDataDir, before1).length === 1, 10000)
    record(
      `Send issue shows the toast "${SENT_MESSAGE}", closes the editor, and returns the focus to the button`,
      toastShown && toastText === SENT_MESSAGE && afterSend.editors === 0 && !afterSend.layer && String(afterSend.focus).includes("x-visual-issue-button"),
      `toast shown=${toastShown}, text="${toastText}", after: ${JSON.stringify(afterSend)}`,
    )
    const [id1] = newReportIds(realDataDir, before1)
    const entry1 = id1 ? readReport(realDataDir, id1) : null
    const theme1 = await page.evaluate(() => (/dark/.test(getComputedStyle(document.documentElement).colorScheme) ? "dark" : "light"))
    const fields1 = entry1 ? validReportFields(entry1, { comment: comment1, document: documentTitle, viewport: area.viewport, theme: theme1 }) : { ok: false, why: "no folder" }
    record(
      "The hub data folder holds one folder with report.json and picture.png, and the fields are right",
      added1 && fields1.ok,
      `folder=${id1}, files=${JSON.stringify(entry1?.folderFiles)}, ${fields1.ok ? `status=${entry1.report.status}, screen=${entry1.report.screen}, document="${entry1.report.document}", view=${entry1.report.viewMode}, window=${JSON.stringify(entry1.report.window)}, theme=${entry1.report.theme}, picture=${JSON.stringify(entry1.report.picture)}` : fields1.why}`,
    )
    const pictureInfo1 = entry1 ? await analysePicture(page, entry1.pictureFile, null) : null
    record(
      "The pen stroke is merged into the stored PNG, and the PNG has the size of the area",
      Boolean(pictureInfo1) && pictureInfo1.red > 20 && Math.abs(pictureInfo1.width - 400) <= 2 && Math.abs(pictureInfo1.height - 300) <= 2 && entry1.report.picture.width === pictureInfo1.width && entry1.report.picture.height === pictureInfo1.height,
      `png=${pictureInfo1?.width}x${pictureInfo1?.height}, red pen pixels=${pictureInfo1?.red}, report picture=${JSON.stringify(entry1?.report.picture)}`,
    )
    await sleep(4300)

    // 4b. A report sent from the Web view mode is saved with viewMode "Web".
    // WHY: unit 37A added the Web mode, and the hub refused every report
    // from it with 'The report field "viewMode" is not valid.' (Q-A 35.1).
    const modeOf = () => page.evaluate(() => document.querySelector("#document-row")?.getAttribute("data-view-mode") ?? null)
    const setModeTo = async (label, mode) => {
      const box = await page.getByRole("radio", { name: label, exact: true }).boundingBox()
      if (!box) return null
      for (let attempt = 0; attempt < 3; attempt += 1) {
        await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2)
        if (await poll(async () => (await modeOf()) === mode, 1500)) break
      }
      await sleep(400)
      return modeOf()
    }
    const webMode = await setModeTo("Web", "web")
    const beforeWeb = reportIds(realDataDir)
    const commentWeb = "This report comes from the Web view."
    const flowWeb = webMode === "web" ? await sendReport(page, { comment: commentWeb, area, shot: null, outDir }) : { opened: false }
    const addedWeb = await poll(() => newReportIds(realDataDir, beforeWeb).length === 1, 10000)
    const [idWeb] = newReportIds(realDataDir, beforeWeb)
    const entryWeb = idWeb ? readReport(realDataDir, idWeb) : null
    record(
      'In the Web view mode, Send issue saves the report with viewMode "Web" and shows the toast',
      webMode === "web" && flowWeb.opened && flowWeb.toastText === SENT_MESSAGE && addedWeb && entryWeb?.report.viewMode === "Web" && entryWeb?.report.comment === commentWeb,
      `mode=${webMode}, opened=${flowWeb.opened}, toast="${flowWeb.toastText ?? ""}", folder=${idWeb}, viewMode=${entryWeb?.report.viewMode}`,
    )
    const backMode = await setModeTo("Editor", "editor")
    if (backMode !== "editor") throw new Error(`the view mode did not return to Editor: ${backMode}`)
    await sleep(4300)

    // 5. The picture leaves the tool out, holds the page, and a broken image
    //    does not stop the capture (report 2).
    // WHY a vivid colour: the stored PNG must show no pixel of it, because the
    // button sits inside the area. The style goes away after this flow, so the
    // screenshots show the real button.
    const magentaStyle = await page.addStyleTag({ content: `${BUTTON} { background: #ff00ff !important; }` })
    await page.evaluate(() => {
      const marker = document.createElement("div")
      marker.id = "visual-issue-test-marker"
      marker.style.cssText = `position:fixed;left:${window.innerWidth - 380}px;top:${window.innerHeight - 280}px;width:60px;height:30px;background:rgb(0,200,0);z-index:5`
      document.body.append(marker)
      const sources = ["/missing-picture-of-the-visual-issue-check.png", "data:image/png;base64,AAAA"]
      for (const src of sources) {
        const image = document.createElement("img")
        image.className = "visual-issue-test-broken"
        image.src = src
        image.width = 30
        image.height = 30
        image.style.cssText = `position:fixed;left:${window.innerWidth - 300 + sources.indexOf(src) * 40}px;top:${window.innerHeight - 200}px;z-index:5`
        document.body.append(image)
      }
    })
    const brokenSettled = () => page.evaluate(() => [...document.querySelectorAll(".visual-issue-test-broken")].filter((image) => image.complete && image.naturalWidth === 0).length)
    await poll(async () => (await brokenSettled()) === 2, 8000)
    const brokenCount = await brokenSettled()
    const buttonBox = (await boxes(page)).button
    const before2 = reportIds(realDataDir)
    const comment2 = "Broken images and the magenta button sit in this area."
    const flow2 = await sendReport(page, { comment: comment2, strokes: [[[0.1, 0.3], [0.4, 0.4]]], area, shot: null, outDir })
    const added2 = await poll(() => newReportIds(realDataDir, before2).length === 1, 10000)
    const [id2] = newReportIds(realDataDir, before2)
    const entry2 = id2 ? readReport(realDataDir, id2) : null
    const ratio = await page.evaluate(() => Math.max(1, window.devicePixelRatio))
    const region = { x: (buttonBox.left - area.from.x) * ratio, y: (buttonBox.top - area.from.y) * ratio, w: buttonBox.width * ratio, h: buttonBox.height * ratio }
    const picture2 = entry2 ? await analysePicture(page, entry2.pictureFile, region) : null
    await page.evaluate(() => document.querySelectorAll(".visual-issue-test-broken, #visual-issue-test-marker").forEach((element) => element.remove()))
    await magentaStyle.evaluate((element) => element.remove())
    record(
      "The picture leaves the tool out: the magenta button inside the area is not in the PNG, and the dim layer is not in it",
      Boolean(picture2) && picture2.magenta === 0 && near(picture2.blank, background, 10),
      `button region=${JSON.stringify(region)}, magenta pixels in it=${picture2?.magenta}, pixel at (10,10)=${JSON.stringify(picture2?.blank)}, page background=${JSON.stringify(background)}`,
    )
    record(
      "The picture holds the page: the green marker of 60 x 30 pixels shows in the PNG",
      Boolean(picture2) && picture2.green >= 0.8 * 60 * 30 * ratio * ratio && picture2.green <= 1.3 * 60 * 30 * ratio * ratio,
      `green pixels=${picture2?.green}, expected about ${60 * 30 * ratio * ratio}`,
    )
    record(
      "A broken image on the page (a missing file and a bad data URL) does not stop the capture",
      brokenCount === 2 && flow2.opened && flow2.toast && flow2.toastText === SENT_MESSAGE && added2,
      `broken images on the page=${brokenCount}, editor opened=${flow2.opened}, toast="${flow2.toastText}", report saved=${added2}`,
    )
    await sleep(4300)

    // 6. An offline send keeps the drawing and the comment (report 3).
    const before3 = reportIds(realDataDir)
    await startSelection(page)
    await drag(page, area.from, area.to)
    const opened3 = await dialogOpen(page)
    await stroke(page, [[0.2, 0.4], [0.6, 0.5]])
    const comment3 = "This report waits for the network."
    await page.locator(".x-visual-issue-comment").fill(comment3)
    const penBefore = await canvasPenPixels(page)
    await page.route(
      (url) => url.pathname.startsWith("/visual-issues"),
      (route) => (route.request().method() === "POST" ? route.abort("failed") : route.continue()),
    )
    await page.locator(".x-visual-issue-send").click()
    const errorShown = await settled(page.waitForFunction(() => (document.querySelector(".x-visual-issue-error")?.textContent ?? "").length > 0, null, { timeout: 15000 }))
    const failed = await toolState(page)
    const penAfterFailure = await canvasPenPixels(page)
    await page.screenshot({ path: path.join(outDir, "offline-send-error.png") })
    const stillOpen = (await page.locator(DIALOG).count()) === 1
    const noneAdded = newReportIds(realDataDir, before3).length === 0
    await page.unrouteAll({ behavior: "ignoreErrors" })
    await page.locator(".x-visual-issue-send").click()
    const sentAgain = await settled(page.locator(`${TOAST}:not([hidden])`).waitFor({ timeout: 15000 }))
    const added3 = await poll(() => newReportIds(realDataDir, before3).length === 1, 10000)
    record(
      "An offline send shows the error, keeps the editor open with the drawing and the comment, and a second send works",
      opened3 && errorShown && failed.error.startsWith("The issue was not sent.") && stillOpen && failed.comment === comment3 && penBefore > 20 && Math.abs(penAfterFailure - penBefore) <= 4 && noneAdded && sentAgain && added3,
      `error="${failed.error}", editor open=${stillOpen}, comment kept=${failed.comment === comment3}, pen pixels before/after=${penBefore}/${penAfterFailure}, report added while offline=${!noneAdded}, second send toast=${sentAgain}, report saved=${added3}, console lines of the failed request=${offlineLogs.length}`,
    )
    await sleep(4300)

    // 6b. A page with no hub: a fresh context has no hub address.
    const bareContext = await browser.newContext({ viewport: { width: 1280, height: 860 } })
    const bare = await bareContext.newPage()
    await bare.goto(`${previewOrigin}/`)
    await bare.locator("#editor-root .milkdown").first().waitFor({ timeout: TIMEOUT_MS })
    const before4 = reportIds(realDataDir)
    await startSelection(bare)
    await drag(bare, area.from, area.to)
    const opened4 = await dialogOpen(bare)
    await stroke(bare, [[0.2, 0.4], [0.6, 0.5]])
    await bare.locator(".x-visual-issue-comment").fill("No hub is connected.")
    await bare.locator(".x-visual-issue-send").click()
    const bareFailed = await settled(bare.waitForFunction(() => (document.querySelector(".x-visual-issue-error")?.textContent ?? "").length > 0, null, { timeout: 15000 }))
    const bareState = await toolState(bare)
    const barePen = await canvasPenPixels(bare)
    record(
      "With no hub address, Send issue shows a clear error and keeps the drawing and the comment",
      opened4 && bareFailed && bareState.error.startsWith("The issue was not sent") && bareState.comment === "No hub is connected." && barePen > 20 && newReportIds(realDataDir, before4).length === 0,
      `error="${bareState.error}", comment kept=${bareState.comment === "No hub is connected."}, pen pixels=${barePen}`,
    )
    await bare.keyboard.press("Escape")
    const bareClosed = await settled(bare.locator(DIALOG).waitFor({ state: "detached", timeout: 5000 }))
    const bareFocus = await bare.evaluate(() => document.activeElement?.className ?? "")
    record("Esc closes the editor and the focus returns to the round button", bareClosed && String(bareFocus).includes("x-visual-issue-button"), `closed=${bareClosed}, focus="${bareFocus}"`)
    await bareContext.close()

    // 7. The Visual issues section of Settings.
    const openCount = reportIds(realDataDir).length
    await openSettingsAt(page, mod, "visual issues")
    const found = await settingsFacts(page)
    await page.locator(".x-settings-search-input").fill("")
    await sleep(200)
    await page.locator(".x-settings-nav-item", { hasText: "Visual issues" }).click()
    const listed = await poll(async () => (await settingsFacts(page)).items.length === openCount, 10000)
    await sleep(800)
    const before = await settingsFacts(page)
    const expectedSummary = openCount === 1 ? "1 open report." : `${openCount} open reports.`
    record(
      "Settings search finds Visual issues, and the section shows the open count and every report, open first",
      JSON.stringify(found.panels) === '["visual-issues"]' && found.nav.includes("visual-issues") && listed && before.summary === expectedSummary && before.items.every((item) => item.status === "Open"),
      `search sections=${JSON.stringify(found.panels)}, list=${JSON.stringify(found.nav)}, summary="${before.summary}", expected="${expectedSummary}", items=${before.items.length}`,
    )
    const pictureLoaded = await poll(() => page.evaluate(() => [...document.querySelectorAll(".x-visual-issues-picture img")].every((image) => image.complete && image.naturalWidth > 0) && document.querySelectorAll(".x-visual-issues-picture:not([hidden])").length > 0), 10000)
    const targetId = before.items[before.items.length - 1]?.id
    const note = "Fixed in the status row."
    const target = page.locator(`.x-visual-issues-item[data-id="${targetId}"]`)
    await target.locator("input").fill(note)
    await target.locator(".x-visual-issue-resolve").click()
    const moved = await poll(async () => (await settingsFacts(page)).items.find((item) => item.id === targetId)?.status === "Resolved", 10000)
    const after = await settingsFacts(page)
    const statuses = after.items.map((item) => item.status)
    const firstResolved = statuses.indexOf("Resolved")
    const openFirst = firstResolved === statuses.length - 1 && statuses.slice(0, firstResolved).every((status) => status === "Open")
    const resolvedEntry = targetId ? readReport(realDataDir, targetId) : null
    const resolvedText = after.items.find((item) => item.id === targetId)?.text ?? ""
    const downSummary = openCount - 1 === 1 ? "1 open report." : `${openCount - 1} open reports.`
    await page.screenshot({ path: path.join(outDir, "settings-visual-issues-list.png") })
    await page.locator(`.x-visual-issues-item[data-id="${targetId}"]`).scrollIntoViewIfNeeded()
    await sleep(200)
    await page.screenshot({ path: path.join(outDir, "settings-visual-issues-list-resolved.png") })
    record(
      "Mark resolved with a note moves the report to Resolved at the end of the list, lowers the open count, and the hub folder holds the note",
      pictureLoaded && moved && after.summary === downSummary && openFirst && resolvedText.includes(`Note: ${note}`) && resolvedEntry?.report.status === "Resolved" && resolvedEntry.report.resolution?.note === note && typeof resolvedEntry.report.resolution?.at === "string" && !Number.isNaN(Date.parse(resolvedEntry.report.resolution.at)),
      `pictures loaded=${pictureLoaded}, summary="${after.summary}" (expected "${downSummary}"), statuses=${JSON.stringify(statuses)}, resolution=${JSON.stringify(resolvedEntry?.report.resolution)}`,
    )
    await page.keyboard.press("Escape")
    await page.keyboard.press("Escape")

    // The second resolve and the missing routes, as the hub answers them.
    const originOk = previewOrigin
    const again = await hubRequest(hubPort, "POST", `/visual-issues/${targetId}/resolve`, { origin: originOk, body: { note: "again" } })
    const list = await hubRequest(hubPort, "GET", "/visual-issues?status=open", { origin: originOk })
    const one = await hubRequest(hubPort, "GET", `/visual-issues/${targetId}`, { origin: originOk })
    const gone = await hubRequest(hubPort, "GET", "/visual-issues/20000101T000000Z-000000", { origin: originOk })
    const png = await hubRequest(hubPort, "GET", `/visual-issues/${targetId}/picture.png`, { origin: originOk })
    record(
      "The hub answers a second resolve with 409, lists the open reports, returns one report, and returns 404 for a report that does not exist",
      again.status === 409 && list.status === 200 && list.json?.open === openCount - 1 && Array.isArray(list.json?.reports) && one.status === 200 && one.json?.id === targetId && gone.status === 404 && png.status === 200,
      `second resolve=${again.status}, list=${list.status} open=${list.json?.open}, resolved=${list.json?.resolved}, one=${one.status}, missing=${gone.status}, picture=${png.status}`,
    )

    // 8. The write guard and the size limits.
    const foreignBefore = reportIds(realDataDir)
    const foreignPicture = `data:image/png;base64,${readFileSync(entry1.pictureFile).toString("base64")}`
    const foreignOrigin = "https://evil.example"
    const sendBody = (picture, comment) => ({ picture, comment, screen: "editor", document: null, viewMode: "Editor", width: 1280, height: 860, theme: "light" })
    const foreignPost = await hubRequest(hubPort, "POST", "/visual-issues", { origin: foreignOrigin, body: sendBody(foreignPicture, "from a foreign origin") })
    const foreignList = await hubRequest(hubPort, "GET", "/visual-issues", { origin: foreignOrigin })
    const openId = list.json?.reports?.[0]?.id
    const foreignResolve = openId ? await hubRequest(hubPort, "POST", `/visual-issues/${openId}/resolve`, { origin: foreignOrigin, body: { note: "x" } }) : { status: 0 }
    const stillOpenReport = openId ? readReport(realDataDir, openId).report.status === "Open" : false
    record(
      "A write from a foreign Origin gets 403, a read from a foreign Origin gets 403, and nothing is written",
      foreignPost.status === 403 && foreignList.status === 403 && foreignResolve.status === 403 && stillOpenReport && reportIds(realDataDir).length === foreignBefore.length,
      `POST=${foreignPost.status}, GET=${foreignList.status}, resolve=${foreignResolve.status}, report still open=${stillOpenReport}, reports=${reportIds(realDataDir).length}`,
    )
    const bigPicture = Buffer.concat([Buffer.from("89504e470d0a1a0a", "hex"), Buffer.alloc(4 * 1024 * 1024 + 1)]).toString("base64")
    const tooBig = await hubRequest(hubPort, "POST", "/visual-issues", { origin: originOk, body: sendBody(`data:image/png;base64,${bigPicture}`, "too big") })
    const goodPost = await hubRequest(hubPort, "POST", "/visual-issues", { origin: originOk, body: sendBody(foreignPicture, "a valid report from the check") })
    const goodId = goodPost.json?.id
    const emptyComment = await hubRequest(hubPort, "POST", "/visual-issues", { origin: originOk, body: sendBody(foreignPicture, "   ") })
    const longComment = await hubRequest(hubPort, "POST", "/visual-issues", { origin: originOk, body: sendBody(foreignPicture, "x".repeat(5001)) })
    const onlyGoodAdded = reportIds(realDataDir).length === foreignBefore.length + 1 && newReportIds(realDataDir, foreignBefore)[0] === goodId
    record(
      "A valid post from an allowed Origin gets 201, a picture over 4 MB gets 413, an empty comment and a comment over 5000 characters get 400, and only the valid report is written",
      goodPost.status === 201 && tooBig.status === 413 && emptyComment.status === 400 && longComment.status === 400 && onlyGoodAdded && hiddenEntries(realDataDir).length === 0,
      `valid=${goodPost.status}, 4 MB + 1 byte=${tooBig.status}, empty comment=${emptyComment.status}, 5001 characters=${longComment.status}, reports=${reportIds(realDataDir).length}, hidden temp entries=${hiddenEntries(realDataDir).length}`,
    )
    record("The data folder of the check is a temp folder, and the repo holds no report", realDataDir.startsWith(realpathSync(os.tmpdir())) && !existsSync(path.join(REPO_ROOT, ".x-editor-data", "visual-issues")), `data dir=${realDataDir}`)
    record("No console error in the Chromium page", consoleErrors.length === 0, consoleErrors.length === 0 ? "no console errors" : JSON.stringify(consoleErrors.slice(0, 5)))

    // 9. The same tool in WebKit with the iPad Pro 11 profile.
    const webkitBrowser = await webkit.launch()
    webkitBrowsers.push(webkitBrowser)
    const tabletContext = await webkitBrowser.newContext({ ...devices["iPad Pro 11"] })
    const tablet = await tabletContext.newPage()
    const tabletErrors = []
    tablet.on("console", (message) => {
      if (message.type() === "error" && !/Failed to load resource/.test(message.text())) tabletErrors.push(message.text())
    })
    tablet.on("pageerror", (error) => tabletErrors.push(String(error)))
    const tabletSynced = await connectAndPrepare(tablet, previewPort, hubPort)
    const tabletBoxes = await boxes(tablet)
    await tablet.screenshot({ path: path.join(outDir, "webkit-ipad-button.png") })
    record(
      "WebKit (iPad Pro 11): the button has 40 x 40 pixels, sits 16 pixels from the right and the bottom edge, and does not overlap the status row or the connection status",
      tabletSynced &&
        tabletBoxes.count === 1 &&
        Math.round(tabletBoxes.button?.width ?? 0) === 40 &&
        Math.round(tabletBoxes.viewport.width - (tabletBoxes.button?.right ?? 0)) === 16 &&
        Math.round(tabletBoxes.viewport.height - (tabletBoxes.button?.bottom ?? 0)) === 16 &&
        !overlaps(tabletBoxes.button, tabletBoxes.statusRow) &&
        !overlaps(tabletBoxes.button, tabletBoxes.connection),
      `synced=${tabletSynced}, viewport=${JSON.stringify(tabletBoxes.viewport)}, button=${JSON.stringify(tabletBoxes.button)}, status row=${JSON.stringify(tabletBoxes.statusRow)}, connection=${JSON.stringify(tabletBoxes.connection)}`,
    )
    const tabletArea = await cornerArea(tablet)
    await tablet.evaluate(() => {
      const marker = document.createElement("div")
      marker.id = "visual-issue-test-marker"
      marker.style.cssText = `position:fixed;left:${window.innerWidth - 380}px;top:${window.innerHeight - 280}px;width:60px;height:30px;background:rgb(0,200,0);z-index:5`
      document.body.append(marker)
    })
    const tabletBefore = reportIds(realDataDir)
    const tabletComment = "The status text wraps on the iPad."
    const tabletFlow = await sendReport(tablet, { comment: tabletComment, strokes: [[[0.15, 0.55], [0.5, 0.65]]], area: tabletArea, shot: "webkit-ipad", outDir })
    const tabletAdded = await poll(() => newReportIds(realDataDir, tabletBefore).length === 1, 15000)
    const [tabletId] = newReportIds(realDataDir, tabletBefore)
    const tabletEntry = tabletId ? readReport(realDataDir, tabletId) : null
    const tabletRatio = await tablet.evaluate(() => Math.max(1, window.devicePixelRatio))
    const tabletPicture = tabletEntry ? await analysePicture(tablet, tabletEntry.pictureFile, null) : null
    record(
      "WebKit (iPad Pro 11): drag an area, draw, write a comment, and Send issue saves the report, with the toast, the PNG at the pixel ratio, the pen stroke, and the page marker in it",
      tabletFlow.opened &&
        tabletFlow.toastText === SENT_MESSAGE &&
        tabletAdded &&
        tabletEntry?.report.comment === tabletComment &&
        tabletEntry.report.window.width === tabletArea.viewport.width &&
        Boolean(tabletPicture) &&
        Math.abs(tabletPicture.width - 400 * tabletRatio) <= 3 &&
        tabletPicture.red > 20 &&
        tabletPicture.green >= 0.7 * 60 * 30 * tabletRatio * tabletRatio,
      `opened=${tabletFlow.opened}, toast="${tabletFlow.toastText}", saved=${tabletAdded}, window=${JSON.stringify(tabletEntry?.report.window)}, png=${tabletPicture?.width}x${tabletPicture?.height} (ratio ${tabletRatio}), pen pixels=${tabletPicture?.red}, green pixels=${tabletPicture?.green}, errors=${JSON.stringify(tabletErrors.slice(0, 3))}`,
    )
    await tablet.evaluate(() => document.getElementById("visual-issue-test-marker")?.remove())
    await sleep(4300)
    await tablet.evaluate(() => document.querySelector(".x-visual-issue-button")?.blur())
    await openSettingsAt(tablet, "Meta", "visual issues")
    const tabletFound = await settingsFacts(tablet)
    await tablet.locator(".x-settings-search-input").fill("")
    await sleep(200)
    await tablet.locator(".x-settings-nav-item", { hasText: "Visual issues" }).tap().catch(async () => tablet.locator(".x-settings-nav-item", { hasText: "Visual issues" }).click())
    const tabletCount = reportIds(realDataDir).length
    const tabletListed = await poll(async () => (await settingsFacts(tablet)).items.length === tabletCount, 10000)
    const tabletPictures = await poll(() => tablet.evaluate(() => document.querySelectorAll(".x-visual-issues-picture:not([hidden])").length > 0 && [...document.querySelectorAll(".x-visual-issues-picture img")].every((image) => image.complete && image.naturalWidth > 0)), 10000)
    const tabletSettings = await settingsFacts(tablet)
    await tablet.screenshot({ path: path.join(outDir, "webkit-ipad-settings-visual-issues.png") })
    const tabletOverflow = await tablet.evaluate(() => {
      const body = document.querySelector(".x-settings-body")
      const box = document.querySelector(".x-settings")?.getBoundingClientRect()
      return { overflow: body ? body.scrollWidth > body.clientWidth + 1 : true, fits: box ? box.left >= 0 && box.right <= window.innerWidth : false }
    })
    record(
      "WebKit (iPad Pro 11): Settings search finds Visual issues, the list shows every report with its picture, and the dialog does not overflow",
      JSON.stringify(tabletFound.panels) === '["visual-issues"]' && tabletListed && tabletPictures && tabletSettings.items.length === tabletCount && !tabletOverflow.overflow && tabletOverflow.fits,
      `search sections=${JSON.stringify(tabletFound.panels)}, items=${tabletSettings.items.length}/${tabletCount}, summary="${tabletSettings.summary}", pictures loaded=${tabletPictures}, ${JSON.stringify(tabletOverflow)}`,
    )
    await tablet.keyboard.press("Escape")
    await tablet.keyboard.press("Escape")
    record("WebKit (iPad Pro 11): no console error in the page", tabletErrors.length === 0, tabletErrors.length === 0 ? "no console errors" : JSON.stringify(tabletErrors.slice(0, 5)))
  } finally {
    for (const extra of webkitBrowsers) await extra.close().catch(() => {})
    await browser?.close().catch(() => {})
    await stop(preview)
    await stop(hub)
    if (ownsDataDir) await rm(realDataDir, { recursive: true, force: true })
  }
  const passed = results.filter((entry) => entry.passed).length
  const failed = results.length - passed
  console.log(`RESULT: ${passed} passed, ${failed} failed`)
  process.exitCode = failed > 0 ? 1 : 0
}

main().catch((error) => {
  console.error(`FATAL: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}`)
  console.log("RESULT: 0 passed, 1 failed")
  process.exitCode = 1
})
