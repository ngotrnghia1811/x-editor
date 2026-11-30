#!/usr/bin/env node
// Unit 35A: a real Electron check of the drop features of the desktop app.
// - A dropped image is copied into images/ of the sync folder, the hub keeps
//   a copy, and a second Mac writes it into its own images/ folder.
// - A resize writes `<img src alt width>`. Export Markdown, the folder file,
//   Source mode, and a reopen keep the width.
// - Hide image and Show images change this Mac only, never the file text.
// - A dropped file that is not an image becomes a link to the file where it
//   is. Cmd+click (Ctrl+click on Ubuntu) opens it in the default app.
// - Unit 35C: a document shows a picture from any folder of the sync folder
//   by its path relative to the document, for example
//   `![fig](blog-figures/fig.png)`. The hub keeps a copy of each referenced
//   picture, a file change shows within about 2 s, a second Mac with no local
//   file writes the hub copy to the same relative path, a differing file of
//   the user is never overwritten, and a path that leaves the sync folder
//   shows only the placeholder.
// - Unit 35D (Q-A 21.2, 22.2): a document in a group folder, for example
//   `BLOGPOST/Blog Post.md` with `![g](blog-figures/g.png)`, shows the file
//   of the top-level blog-figures/ when no file sits next to the document.
//   The second Mac writes the hub copy at the top path and makes no folder
//   for the group path.
// - Unit 35E (Q-A 28.4, 29.2): the pictures of every .md file of the sync
//   folder go to the hub, also for a document that no window opened. A closed
//   post with `<img src="blog-figures/f.png">` sends f.png to the hub, the
//   second Mac writes it, and an atomic rewrite of the file by another app
//   (a new picture line) sends the new picture too. A path that leaves the
//   folder, a link that points out, and a missing file never reach the hub.
// - Unit 38K (Q-A 19.5, 19.6, 41.4): x-pdf writes `<name> (ink).png` next to
//   `<name>.png` (a hidden temp file, then one rename). The app shows the copy
//   by itself in place of the original. The text never changes. A new write
//   redraws within about 1 s, the hub and the second Mac follow, and a copy
//   deleted on a Mac shows the original again (the hub then writes the copy
//   back, the known limit of unit 35C). A fake copy of two small PNGs.
// - Unit 36B (Q-A 24.6): the image menu of the desktop app. Copy image puts a
//   PNG on the system clipboard. Show in Finder reveals the real file (the
//   test run records the path and opens nothing). Replace takes a file from
//   `__xEditorImageNextPick` (the test hook of the Replace dialog) and places
//   it like a drop. Crop writes `<name> (crop).png` next to the source, never
//   overwrites, keeps the original, and refuses SVG and GIF.
//
// Safety rules of this script:
// - Each app gets a fresh temporary `--user-data-dir` and a temporary folder
//   in `X_EDITOR_TEST_FOLDER_DIR`. The script refuses to run when that folder
//   is empty or lies in the real ~/Documents/x-editor.
// - `X_EDITOR_TEST_OPEN_STUB=1` makes "open in the default app" record the
//   path and open nothing. The script never starts a real program.
// - A test hub on a free port, never 17017 or 17018. Drive is off.
// - The script fails a row when ~/Documents/x-editor exists after the run
//   and did not exist before it.
// - A drop is simulated with a real file of the disk. `setInputFiles` gives
//   an `<input type=file>` real files. Their `File` objects go into a
//   `DataTransfer` and a `drop` event, so `webUtils.getPathForFile` of the
//   preload returns the real path, as it does for a drop from Finder.
//
// Usage: node scripts/verify-drop-desktop.mjs [--skip-build] [--out <dir>]
// Prints one line per check and a RESULT line. Exit code 1 on a failure.
import { spawn, spawnSync } from "node:child_process"
import { createHash, randomUUID } from "node:crypto"
import { existsSync } from "node:fs"
import { chmod, mkdir, mkdtemp, readdir, readFile, realpath, rename, rm, stat, symlink, unlink, writeFile } from "node:fs/promises"
import { createRequire } from "node:module"
import net from "node:net"
import os from "node:os"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { deflateSync, crc32 } from "node:zlib"
import { _electron } from "playwright"
import { backgroundEnv } from "./lib/desktop-launch.mjs"
import { setDocumentTheme } from "./lib/toolbar-controls.mjs"

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const REPO_ROOT = path.resolve(__dirname, "..")
const HUB_DIR = path.join(REPO_ROOT, "packages/hub")
const DESKTOP_DIR = path.join(REPO_ROOT, "packages/desktop")
const HUB_ARGS = ["--import", "tsx", path.join(HUB_DIR, "src/index.ts")]
const REAL_PORTS = new Set([17017, 17018])
const TIMEOUT_MS = 20000
const MOD = process.platform === "darwin" ? "Meta" : "Control"
const REAL_FOLDER = path.join(os.homedir(), "Documents", "x-editor")
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

const args = process.argv.slice(2)
const skipBuild = args.includes("--skip-build")
const outIndex = args.indexOf("--out")
const OUT_DIR = outIndex >= 0 && args[outIndex + 1] ? path.resolve(args[outIndex + 1]) : null

// ---------------------------------------------------------------------------
// Guards
// ---------------------------------------------------------------------------

// True when `dir` is the real folder of the user, or lies inside it, or
// holds it. A test must never write there.
export function touchesRealFolder(dir) {
  const target = path.resolve(dir)
  const real = path.resolve(REAL_FOLDER)
  return target === real || target.startsWith(`${real}${path.sep}`) || real.startsWith(`${target}${path.sep}`)
}

function assertSafeTestFolder(dir) {
  if (typeof dir !== "string" || dir.trim() === "") throw new Error("Refused: X_EDITOR_TEST_FOLDER_DIR is missing. The app would link the real ~/Documents/x-editor.")
  if (touchesRealFolder(dir)) throw new Error(`Refused: X_EDITOR_TEST_FOLDER_DIR=${dir} points at the real ${REAL_FOLDER}.`)
}

function refuses(dir) {
  try {
    assertSafeTestFolder(dir)
    return false
  } catch {
    return true
  }
}

// ---------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------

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

function waitForOutput(child, needle, timeoutMs) {
  return new Promise((resolve, reject) => {
    let buffer = ""
    const onData = (chunk) => {
      buffer += chunk.toString()
      if (buffer.includes(needle)) {
        cleanup()
        resolve(buffer)
      }
    }
    const timer = setTimeout(() => {
      cleanup()
      reject(new Error(`Timed out after ${timeoutMs} ms waiting for "${needle}". Output so far:\n${buffer}`))
    }, timeoutMs)
    function cleanup() {
      clearTimeout(timer)
      child.stdout.off("data", onData)
    }
    child.stdout.on("data", onData)
  })
}

async function stopChild(child) {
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

function runBuildStep(label, command, commandArgs) {
  console.log(`Building: ${label}...`)
  const result = spawnSync(command, commandArgs, { cwd: REPO_ROOT, stdio: "inherit" })
  if (result.status !== 0) throw new Error(`Build step failed: ${label} (exit code ${result.status})`)
}

function testKeyStoreArgs() {
  return process.platform === "darwin" ? ["--use-mock-keychain"] : process.platform === "linux" ? ["--password-store=basic"] : []
}

function readExtraElectronArgs() {
  return (process.env["X_EDITOR_VERIFY_ELECTRON_ARGS"] ?? "").split(/\s+/).filter((arg) => arg.length > 0)
}

const sha256 = (data) => createHash("sha256").update(data).digest("hex")
const readText = (file) => readFile(file, "utf-8").catch(() => null)
const readBytes = (file) => readFile(file).catch(() => null)
const sameBytes = (a, b) => a !== null && b !== null && Buffer.compare(a, b) === 0

// A real PNG of one color, `width` by `height` pixels.
function makePng(width, height, [red, green, blue]) {
  const chunk = (type, data) => {
    const head = Buffer.alloc(4)
    head.writeUInt32BE(data.length)
    const body = Buffer.concat([Buffer.from(type, "ascii"), data])
    const tail = Buffer.alloc(4)
    tail.writeUInt32BE(crc32(body) >>> 0)
    return Buffer.concat([head, body, tail])
  }
  const header = Buffer.alloc(13)
  header.writeUInt32BE(width, 0)
  header.writeUInt32BE(height, 4)
  header[8] = 8
  header[9] = 2
  const row = Buffer.alloc(1 + width * 3)
  for (let x = 0; x < width; x += 1) {
    row[1 + x * 3] = red
    row[2 + x * 3] = green
    row[3 + x * 3] = blue
  }
  const raw = Buffer.concat(Array.from({ length: height }, () => row))
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", header), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))])
}

// ---------------------------------------------------------------------------
// Page helpers
// ---------------------------------------------------------------------------

const roomOf = (page) => page.evaluate(() => new URL(location.href).searchParams.get("room"))
const rowOfId = (page, id) => page.locator(`.x-sidebar-item[data-document-id="${id}"]`)

async function openDocument(page, id) {
  if ((await roomOf(page)) === id) return
  await rowOfId(page, id).locator(".x-sidebar-item-title").click()
  await page.waitForFunction((want) => new URL(location.href).searchParams.get("room") === want, id, { timeout: TIMEOUT_MS })
  await page.locator("#editor-root .milkdown").first().waitFor({ timeout: TIMEOUT_MS })
}

async function newTitledDocument(page, title, body) {
  const before = await roomOf(page)
  await page.getByRole("button", { name: "New document", exact: true }).click()
  await page.waitForFunction((previous) => new URL(location.href).searchParams.get("room") !== previous, before, { timeout: TIMEOUT_MS })
  await page.locator("#editor-root .milkdown").first().waitFor({ timeout: TIMEOUT_MS })
  await page.locator(".x-title-input").fill(title)
  await page.locator(".x-title-input").press("Enter")
  if (body !== "") await page.keyboard.type(body)
  return roomOf(page)
}

// A new empty paragraph at the end of the document.
async function newParagraphAtEnd(page) {
  await page.locator("#editor-root .ProseMirror").first().click()
  await page.keyboard.press(process.platform === "darwin" ? "Meta+ArrowDown" : "Control+End")
  await page.keyboard.press("Enter")
}

// The text of Export Markdown (Mod+s) of the open document. The download
// link and its Blob are caught, so no save dialog opens.
async function captureExport(page) {
  await page.evaluate(() => {
    window.__xVerifyExport = null
    window.__xVerifyOriginals = { createObjectURL: URL.createObjectURL, click: HTMLAnchorElement.prototype.click }
    const original = URL.createObjectURL.bind(URL)
    URL.createObjectURL = (blob) => {
      void blob.text().then((text) => (window.__xVerifyExport = text))
      return original(blob)
    }
    const click = HTMLAnchorElement.prototype.click
    HTMLAnchorElement.prototype.click = function () {
      if (this.hasAttribute("download")) return
      click.call(this)
    }
  })
  await page.locator("#editor-root .milkdown [contenteditable='true']").first().click()
  await page.keyboard.press(`${MOD}+s`)
  const text = await waitUntil(() => page.evaluate(() => window.__xVerifyExport), 5000)
  await page.evaluate(() => {
    URL.createObjectURL = window.__xVerifyOriginals.createObjectURL
    HTMLAnchorElement.prototype.click = window.__xVerifyOriginals.click
  })
  return text ?? ""
}

// Drops real files on the last paragraph of the open document. WHY an
// `<input type=file>`: its `File` objects are backed by real paths, so
// `webUtils.getPathForFile` of the preload works on them.
async function dropFiles(page, filePaths) {
  await page.evaluate(() => {
    document.getElementById("x-verify-drop-input")?.remove()
    const input = document.createElement("input")
    input.type = "file"
    input.multiple = true
    input.id = "x-verify-drop-input"
    input.style.display = "none"
    document.body.append(input)
  })
  await page.setInputFiles("#x-verify-drop-input", filePaths)
  await page.evaluate(() => {
    const input = document.getElementById("x-verify-drop-input")
    const transfer = new DataTransfer()
    for (const file of Array.from(input.files ?? [])) transfer.items.add(file)
    const blocks = Array.from(document.querySelectorAll("#editor-root .ProseMirror > p"))
    const last = blocks[blocks.length - 1]
    const rect = last.getBoundingClientRect()
    last.dispatchEvent(new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer: transfer, clientX: rect.right - 6, clientY: rect.top + rect.height / 2 }))
    input.remove()
  })
}

// Puts a PNG image on the real system clipboard of the test app.
// The same call as the paste row of `verify-desktop.mjs`.
const electronApp_writeImage = (app, base64) =>
  app.evaluate(({ clipboard, ClipboardItem }, data) => clipboard.write([new ClipboardItem({ "image/png": new Blob([Buffer.from(data, "base64")], { type: "image/png" }) })]), base64)

// The text of the app alert, or null when the alert is hidden. WHY the
// hidden check: a message that a person cannot see is no message.
const alertText = (page) =>
  page.evaluate(() => {
    const alert = document.querySelector(".x-app-alert")
    if (!(alert instanceof HTMLElement) || alert.hidden) return null
    return alert.querySelector(".x-app-alert-text")?.textContent ?? null
  })
const dismissAlert = (page) => page.locator(".x-app-alert-dismiss").click({ timeout: 1500 }).catch(() => {})

// The facts of every image in the open document.
function imageFacts(page) {
  return page.evaluate(() =>
    Array.from(document.querySelectorAll("#editor-root .x-image")).map((element) => {
      const picture = element.querySelector(".x-image-picture")
      const line = element.querySelector(".x-image-hidden")
      const shown = (node) => node instanceof HTMLElement && !node.hidden && node.getClientRects().length > 0
      return {
        src: element.getAttribute("data-image-src"),
        pictureShown: shown(picture),
        naturalWidth: picture?.naturalWidth ?? 0,
        renderedWidth: Math.round(picture?.getBoundingClientRect().width ?? 0),
        styleWidth: picture?.style.width ?? "",
        lineShown: shown(line),
        lineText: line?.textContent ?? "",
      }
    }),
  )
}

async function connectToHub(page, hubUrl) {
  await page.locator(".x-connection-toggle").click()
  await page.locator(".x-connection-input").fill(hubUrl)
  await page.getByRole("button", { name: "Connect", exact: true }).click()
  const synced = await page
    .waitForFunction(() => document.querySelector(".x-connection-label")?.textContent === "Synced", null, { timeout: TIMEOUT_MS })
    .then(
      () => true,
      () => false,
    )
  if (await page.locator(".x-settings-backdrop").isVisible()) await page.locator(".x-settings-close").click()
  return synced
}

const openedPaths = (app) => app.evaluate(() => globalThis.__xEditorOpenedPaths ?? [])

// The View menu item "Show images" of the native menu.
const showImagesMenu = (app) =>
  app.evaluate(({ Menu }) => {
    const menu = Menu.getApplicationMenu()
    const view = menu?.items.find((item) => item.label === "View")
    const item = menu?.getMenuItemById("show-images") ?? null
    return { inViewMenu: Boolean(view?.submenu?.items.some((entry) => entry.id === "show-images")), checked: item?.checked ?? null, label: item?.label ?? null }
  })

const clickShowImagesMenu = (app) =>
  app.evaluate(({ Menu }) => {
    Menu.getApplicationMenu()?.getMenuItemById("show-images")?.click()
  })

// The text of the Source mode of the open document.
async function sourceText(page) {
  await page.locator('.x-view-switch-option[data-mode="source"]').click()
  await page.locator(".x-source .cm-content").waitFor({ state: "visible", timeout: 5000 })
  await sleep(400)
  const text = await page.evaluate(() => {
    const content = document.querySelector(".x-source .cm-content")
    const view = content?.cmTile?.root?.view ?? content?.cmView?.rootView?.view ?? null
    return view ? view.state.doc.toString() : (content?.innerText ?? "")
  })
  await page.locator('.x-view-switch-option[data-mode="editor"]').click()
  await page.locator("#editor-root .milkdown").first().waitFor({ state: "visible", timeout: 5000 })
  return text
}

// Replaces the Markdown of the open document in Source mode. WHY a
// CodeMirror dispatch: it is the same change as a person typing the text.
async function setSourceText(page, text) {
  await page.locator('.x-view-switch-option[data-mode="source"]').click()
  await page.locator(".x-source .cm-content").waitFor({ state: "visible", timeout: 5000 })
  await sleep(300)
  await page.evaluate((next) => {
    const content = document.querySelector(".x-source .cm-content")
    const view = content?.cmTile?.root?.view ?? content?.cmView?.rootView?.view ?? null
    if (!view) throw new Error("no CodeMirror view")
    view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: next } })
  }, text)
  await sleep(1200)
  await page.locator('.x-view-switch-option[data-mode="editor"]').click()
  await page.locator("#editor-root .milkdown").first().waitFor({ state: "visible", timeout: 5000 })
}

// The facts of every picture of the open document: the `src` attribute that
// the editor sets, the natural width, and the broken state of the wrapper.
function pictureFacts(page) {
  return page.evaluate(() =>
    Array.from(document.querySelectorAll("#editor-root .x-image")).map((element) => {
      const picture = element.querySelector(".x-image-picture")
      return { srcAttr: picture?.getAttribute("src") ?? "", naturalWidth: picture?.naturalWidth ?? 0, broken: element.classList.contains("x-image-broken"), alt: picture?.getAttribute("alt") ?? "" }
    }),
  )
}

// Unit 38K helpers. The colour of the middle pixel of what the page draws for
// `locator`. WHY a screenshot of the element: it is the decoded picture that a
// person sees, not the address.
async function pixelOfElement(page, locator) {
  const shot = await locator.screenshot()
  return page.evaluate(async (base64) => {
    const bytes = Uint8Array.from(atob(base64), (char) => char.charCodeAt(0))
    const bitmap = await createImageBitmap(new Blob([bytes], { type: "image/png" }))
    const canvas = document.createElement("canvas")
    canvas.width = bitmap.width
    canvas.height = bitmap.height
    const context = canvas.getContext("2d")
    context.drawImage(bitmap, 0, 0)
    const data = context.getImageData(Math.floor(bitmap.width / 2), Math.floor(bitmap.height / 2), 1, 1).data
    return [data[0], data[1], data[2]]
  }, shot.toString("base64"))
}
const nearColor = (pixel, want, tolerance = 14) => pixel !== null && want.every((channel, index) => Math.abs(pixel[index] - channel) <= tolerance)

// The bytes that the scheme handler of the app answers for an address of a
// picture. WHY the main process: the page CSP (`connect-src`) blocks a fetch
// of `x-editor-image:` from the page.
const servedBytes = (app, address) =>
  app
    .evaluate(async ({ net }, url) => {
      const response = await net.fetch(url)
      return response.ok ? Buffer.from(await response.arrayBuffer()).toString("base64") : ""
    }, address)
    .then(
      (base64) => (base64 ? Buffer.from(base64, "base64") : null),
      () => null,
    )

// x-pdf writes a copy as a hidden temp file in the same folder, then ONE
// rename onto the copy name. This is the same pattern.
async function writeInkCopy(dir, name, bytes) {
  const temp = path.join(dir, `.x-pdf-${randomUUID().replaceAll("-", "").slice(0, 12)}.tmp`)
  await writeFile(temp, bytes)
  await rename(temp, path.join(dir, name))
}

const folderStatus = (page) => page.evaluate(() => window.xEditorHostFolder?.getStatus() ?? null)

async function openFolderSettings(page) {
  if (!(await page.locator(".x-settings-backdrop").isVisible())) await page.keyboard.press(`${MOD}+,`)
  await page.locator(".x-settings-backdrop").waitFor({ state: "visible", timeout: 5000 })
  await page.locator("#x-settings-nav-folder").click()
  await page.locator(".x-settings-panel[data-section='folder']").waitFor({ state: "visible", timeout: 5000 })
}

const skippedLines = (page) =>
  page.evaluate(() =>
    Array.from(document.querySelectorAll(".x-settings-folder-skipped li"))
      .filter((item) => item instanceof HTMLElement && item.getClientRects().length > 0)
      .map((item) => item.textContent ?? ""),
  )

// ---------------------------------------------------------------------------
// The checks
// ---------------------------------------------------------------------------

async function main() {
  const rows = []
  const add = (label, passed, evidence) => {
    rows.push({ label, passed })
    console.log(`${passed ? "PASS" : "FAIL"} ${label}`)
    console.log(`     ${evidence}`)
  }
  if (process.env["X_EDITOR_DRIVE"] === "1") throw new Error("Refused: X_EDITOR_DRIVE=1. Run with `env -u X_EDITOR_DRIVE`.")
  const realFolderBefore = existsSync(REAL_FOLDER)

  // Guard rows. They run before any app starts.
  add(
    "Guard: the script refuses a missing folder variable, the real ~/Documents/x-editor, and a folder inside it",
    refuses("") && refuses(undefined) && refuses(REAL_FOLDER) && refuses(path.join(REAL_FOLDER, "sub")) && !refuses(path.join(os.tmpdir(), "x-editor-verify-drop-guard")),
    `empty=${refuses("")}, real=${refuses(REAL_FOLDER)}, inside=${refuses(path.join(REAL_FOLDER, "sub"))}, temp=${!refuses(path.join(os.tmpdir(), "x-editor-verify-drop-guard"))}`,
  )

  if (!skipBuild) {
    runBuildStep("editor bundle", "pnpm", ["--filter", "@x-editor/editor", "build"])
    runBuildStep("desktop main/preload", "pnpm", ["--filter", "@x-editor/desktop", "build"])
  }
  const electronPath = createRequire(path.join(DESKTOP_DIR, "package.json"))("electron")

  const work = await mkdtemp(path.join(os.tmpdir(), "x-editor-verify-drop-"))
  const rootA = path.join(work, "mac-a", "x-editor")
  const rootB = path.join(work, "mac-b", "x-editor")
  const profileA = path.join(work, "mac-a", "profile")
  const profileB = path.join(work, "mac-b", "profile")
  const hubDataDir = path.join(work, "hub-data")
  const filesDir = path.join(work, "files")
  const filesDir2 = path.join(work, "files-2")
  // WHY outside `work`: the run removes `work` at the end.
  const shotDir = OUT_DIR ?? path.join(os.tmpdir(), "x-editor-verify-drop-shots")
  assertSafeTestFolder(rootA)
  assertSafeTestFolder(rootB)
  await Promise.all([mkdir(profileA, { recursive: true }), mkdir(profileB, { recursive: true }), mkdir(hubDataDir), mkdir(filesDir), mkdir(filesDir2), mkdir(shotDir, { recursive: true })])
  console.log(`Test folders ${rootA} and ${rootB}, screenshots ${shotDir}`)

  let hub = null
  let appA = null
  let appB = null
  let appC = null
  const consoleErrors = []
  try {
    const hubPort = await freePort()
    hub = spawn(process.execPath, HUB_ARGS, {
      cwd: HUB_DIR,
      env: { ...process.env, X_EDITOR_HUB_PORT: String(hubPort), X_EDITOR_HUB_DATA_DIR: hubDataDir, X_EDITOR_DRIVE: "0" },
      stdio: ["ignore", "pipe", "pipe"],
    })
    await waitForOutput(hub, "x-editor hub is running", 10000)
    const hubUrl = `ws://127.0.0.1:${hubPort}`
    const hubHttp = `http://127.0.0.1:${hubPort}`

    const launchApp = async (name, userDataDir, root) => {
      const inProcessHubPort = await freePort()
      const webAppPort = await freePort()
      // WHY the delete: a root of null starts an app with no linked folder.
      // With `--user-data-dir` and no `X_EDITOR_TEST_FOLDER_DIR`, the app
      // links no folder at all, so it never reaches the real folder.
      const appEnv = {
        ...process.env,
        X_EDITOR_DRIVE: "0",
        X_EDITOR_TEST_SAFE_STORAGE: "1",
        X_EDITOR_TEST_CONTEXT_MENU: "1",
        X_EDITOR_TEST_OPEN_STUB: "1",
        X_EDITOR_HUB_PORT: String(inProcessHubPort),
        X_EDITOR_HUB_DATA_DIR: path.join(work, `in-process-hub-${name}`),
        X_EDITOR_WEBAPP_PORT: String(webAppPort),
        X_EDITOR_WEBAPP_TLS_DIR: path.join(work, `ipad-tls-${name}`),
      }
      if (root === null) delete appEnv["X_EDITOR_TEST_FOLDER_DIR"]
      else appEnv["X_EDITOR_TEST_FOLDER_DIR"] = root
      const app = await _electron.launch({
        executablePath: electronPath,
        args: [".", `--user-data-dir=${userDataDir}`, ...testKeyStoreArgs(), ...readExtraElectronArgs()],
        cwd: DESKTOP_DIR,
        // Unit 34F: `backgroundEnv` adds the test switch. The app has no Dock
        // icon and shows its windows without the focus of the user.
        env: backgroundEnv(appEnv),
      })
      const page = await app.firstWindow()
      page.on("console", (message) => {
        if (message.type() === "error") consoleErrors.push(`${name}: ${message.text()}`)
      })
      page.on("pageerror", (error) => consoleErrors.push(`${name}: ${String(error)}`))
      await page.waitForSelector("#editor-root .milkdown", { timeout: TIMEOUT_MS })
      await page.locator(".x-app-alert-dismiss").click({ timeout: 1500 }).catch(() => {})
      return { app, page }
    }

    const a = await launchApp("a", profileA, rootA)
    appA = a.app
    const pageA = a.page
    const syncedA = await connectToHub(pageA, hubUrl)

    // ---- Image drop (A) ----------------------------------------------
    const pngRed = makePng(200, 120, [200, 40, 40])
    const photoFile = path.join(filesDir, "photo.png")
    await writeFile(photoFile, pngRed)
    const dropId = await newTitledDocument(pageA, "Drop", "")
    await dropFiles(pageA, [photoFile])
    const imageDir = path.join(rootA, "images")
    const copied = await waitUntil(async () => (sameBytes(await readBytes(path.join(imageDir, "photo.png")), pngRed) ? true : null), 10000)
    const dropFile = path.join(rootA, "Drop.md")
    const firstMarkdown = await waitUntil(async () => ((await readText(dropFile)) ?? "").includes("![photo](images/photo.png)") ? await readText(dropFile) : null, 12000)
    await pageA.locator("#editor-root .x-image-picture").first().waitFor({ timeout: 5000 }).catch(() => {})
    await sleep(600)
    const factsA = await imageFacts(pageA)
    add(
      "Image drop: the file is copied to <sync folder>/images/photo.png with the same bytes, the document file holds ![photo](images/photo.png), and the picture loads in the page",
      syncedA && copied !== null && firstMarkdown !== null && factsA.length === 1 && factsA[0].naturalWidth === 200 && factsA[0].pictureShown,
      `synced=${syncedA}, bytes equal=${copied !== null}, Drop.md ${JSON.stringify(firstMarkdown)}, images in page ${JSON.stringify(factsA)}`,
    )
    if (OUT_DIR) await pageA.screenshot({ path: path.join(shotDir, "01-dropped-image.png") })

    // ---- The images folder is not a group ----------------------------
    const sidebarNames = await pageA.evaluate(() => Array.from(document.querySelectorAll("#sidebar-root .x-sidebar-section-name")).map((node) => node.textContent?.trim() ?? ""))
    const imagesRows = await pageA.evaluate(() => Array.from(document.querySelectorAll("#sidebar-root .x-sidebar-item-title")).map((node) => node.textContent?.trim() ?? ""))
    add(
      "Images folder: images/ is not a group, it adds no sidebar section and no row",
      !sidebarNames.some((name) => name.toLowerCase().includes("images")) && !imagesRows.some((title) => title.toLowerCase().includes("images")) && existsSync(imageDir),
      `sections ${JSON.stringify(sidebarNames)}, rows ${JSON.stringify(imagesRows)}`,
    )

    // ---- The hub copy -------------------------------------------------
    const hubCopy = await waitUntil(async () => {
      const response = await fetch(`${hubHttp}/images/photo.png`).catch(() => null)
      if (!response || response.status !== 200) return null
      return Buffer.from(await response.arrayBuffer())
    }, 10000)
    const hubStored = await readBytes(path.join(hubDataDir, "images", "photo.png"))
    add(
      "Hub copy: the hub serves /images/photo.png with the same bytes and keeps it in its data folder, not in the repo",
      sameBytes(hubCopy, pngRed) && sameBytes(hubStored, pngRed),
      `GET bytes=${hubCopy?.length ?? "none"}, stored=${hubStored?.length ?? "none"}`,
    )

    // ---- The second Mac (B) ------------------------------------------
    const b = await launchApp("b", profileB, rootB)
    appB = b.app
    const pageB = b.page
    const syncedB = await connectToHub(pageB, hubUrl)
    const copiedB = await waitUntil(async () => (sameBytes(await readBytes(path.join(rootB, "images", "photo.png")), pngRed) ? true : null), 30000)
    const dropFileB = path.join(rootB, "Drop.md")
    const textB = await waitUntil(async () => ((await readText(dropFileB)) ?? "").includes("![photo](images/photo.png)") ? await readText(dropFileB) : null, 30000)
    await openDocument(pageB, dropId).catch(() => {})
    await sleep(800)
    const factsB = await imageFacts(pageB)
    add(
      "Second Mac: a second app with its own profile and folder on the same hub writes images/photo.png with the same bytes, gets the file text, and shows the picture",
      syncedB && copiedB !== null && textB !== null && factsB.length === 1 && factsB[0].naturalWidth === 200 && factsB[0].pictureShown,
      `synced=${syncedB}, bytes equal=${copiedB !== null}, Drop.md ${JSON.stringify(textB)}, images in page ${JSON.stringify(factsB)}`,
    )
    if (OUT_DIR) await pageB.screenshot({ path: path.join(shotDir, "02-second-mac-image.png") })

    // ---- A name clash ------------------------------------------------
    const pngBlue = makePng(160, 90, [40, 60, 200])
    const photoClash = path.join(filesDir2, "photo.png")
    await writeFile(photoClash, pngBlue)
    await newParagraphAtEnd(pageA)
    await dropFiles(pageA, [photoClash])
    const clashCopied = await waitUntil(async () => (sameBytes(await readBytes(path.join(imageDir, "photo 2.png")), pngBlue) ? true : null), 10000)
    const clashText = await waitUntil(async () => ((await readText(dropFile)) ?? "").includes("](images/photo%202.png)") ? await readText(dropFile) : null, 12000)
    const keptFirst = sameBytes(await readBytes(path.join(imageDir, "photo.png")), pngRed)
    add(
      'Name clash: a second image named photo.png becomes images/photo 2.png, the first image stays, and the Markdown path is encoded',
      clashCopied !== null && clashText !== null && keptFirst,
      `photo 2.png equal=${clashCopied !== null}, first kept=${keptFirst}, Drop.md ${JSON.stringify(clashText)}`,
    )

    // ---- Too big ------------------------------------------------------
    const bigFile = path.join(filesDir, "big.png")
    await writeFile(bigFile, Buffer.alloc(21 * 1024 * 1024, 1))
    await dismissAlert(pageA)
    await newParagraphAtEnd(pageA)
    const imagesBefore = (await imageFacts(pageA)).length
    await dropFiles(pageA, [bigFile])
    const bigMessage = await waitUntil(() => alertText(pageA), 8000)
    await sleep(500)
    add(
      "Size cap: an image over 20 MB shows a clear message, inserts nothing, and writes no file",
      bigMessage === "The image is larger than 20 MB. Nothing was inserted." && (await imageFacts(pageA)).length === imagesBefore && !existsSync(path.join(imageDir, "big.png")),
      `message ${JSON.stringify(bigMessage)}, images ${imagesBefore} -> ${(await imageFacts(pageA)).length}, big.png in folder=${existsSync(path.join(imageDir, "big.png"))}`,
    )
    await dismissAlert(pageA)
    await unlink(bigFile)

    // ---- Resize -------------------------------------------------------
    const image = pageA.locator("#editor-root .x-image").first()
    await image.hover()
    const handle = image.locator(".x-image-resize")
    const handleBox = await handle.boundingBox()
    if (!handleBox) throw new Error("the resize handle has no box")
    const startX = handleBox.x + handleBox.width / 2
    const startY = handleBox.y + handleBox.height / 2
    await pageA.mouse.move(startX, startY)
    await pageA.mouse.down()
    await pageA.mouse.move(startX - 60, startY, { steps: 6 })
    if (OUT_DIR) await pageA.screenshot({ path: path.join(shotDir, "03-resize-in-use.png") })
    await pageA.mouse.up()
    await sleep(500)
    const resizedFacts = (await imageFacts(pageA))[0]
    const width = Number.parseInt(resizedFacts?.styleWidth ?? "", 10)
    const wantTag = `<img src="images/photo.png" alt="photo" width="${width}">`
    const exportResized = await captureExport(pageA)
    const resizedFile = await waitUntil(async () => ((await readText(dropFile)) ?? "").includes(wantTag) ? await readText(dropFile) : null, 12000)
    const source = await sourceText(pageA)
    add(
      'Resize: a drag of the handle writes <img src="images/photo.png" alt="photo" width="N"> in Export Markdown, in the sync folder file, and in Source mode, and a second image keeps the plain form',
      Number.isInteger(width) && width >= 100 && width < 200 && exportResized.includes(wantTag) && resizedFile !== null && source.includes(wantTag) && resizedFile.includes("](images/photo%202.png)") && resizedFile === exportResized,
      `width=${width}, in export=${exportResized.includes(wantTag)}, in file=${resizedFile !== null}, in source=${source.includes(wantTag)}, file equals export=${resizedFile === exportResized}, file ${JSON.stringify(resizedFile)}`,
    )

    // ---- Reopen -------------------------------------------------------
    await newTitledDocument(pageA, "Other", "Other body.")
    await openDocument(pageA, dropId)
    await sleep(600)
    const reopened = (await imageFacts(pageA))[0]
    add(
      "Reopen: after a switch to another document and back, the image keeps its width",
      reopened?.styleWidth === `${width}px` && reopened.renderedWidth === width,
      `style width ${reopened?.styleWidth}, rendered ${reopened?.renderedWidth}, wanted ${width}`,
    )

    // ---- Outside edit of the width ------------------------------------
    const edited = (resizedFile ?? "").replace(`width="${width}"`, 'width="150"')
    await writeFile(dropFile, edited)
    const outsideWidth = await waitUntil(async () => ((await imageFacts(pageA))[0]?.styleWidth === "150px" ? true : null), 15000)
    add(
      'Outside edit: a change of width="150" in the folder file comes back and sizes the image to 150 px',
      outsideWidth !== null,
      `style width ${(await imageFacts(pageA))[0]?.styleWidth}`,
    )

    // ---- Original size ------------------------------------------------
    await pageA.locator("#editor-root .x-image").first().hover()
    await pageA.locator("#editor-root .x-image-reset").first().click({ timeout: 5000 })
    const plainAgain = await waitUntil(async () => {
      const text = (await readText(dropFile)) ?? ""
      return text.includes("![photo](images/photo.png)") && !text.includes("<img") ? text : null
    }, 12000)
    add(
      'Original size: the button "Original size" brings back the plain ![photo](images/photo.png)',
      plainAgain !== null,
      `Drop.md ${JSON.stringify(await readText(dropFile))}`,
    )

    // ---- Hide one image ------------------------------------------------
    const textBeforeHide = (await readText(dropFile)) ?? ""
    await pageA.locator("#editor-root .x-image").first().hover()
    await pageA.locator("#editor-root .x-image-hide").first().click({ timeout: 5000 })
    await sleep(600)
    const hiddenFacts = await imageFacts(pageA)
    if (OUT_DIR) await pageA.screenshot({ path: path.join(shotDir, "04-hidden-image-line.png") })
    await sleep(3500)
    const textAfterHide = (await readText(dropFile)) ?? ""
    const storedState = await pageA.evaluate(() => localStorage.getItem("x-editor.images-visibility"))
    add(
      'Hide image: one image shows the line "photo.png (hidden)", the other image stays, and the file text does not change',
      hiddenFacts.length === 2 && hiddenFacts[0].lineShown && hiddenFacts[0].lineText === "photo.png (hidden)" && !hiddenFacts[0].pictureShown && hiddenFacts[1].pictureShown && textAfterHide === textBeforeHide,
      `images ${JSON.stringify(hiddenFacts)}, file unchanged=${textAfterHide === textBeforeHide}, state ${storedState}`,
    )
    // The second Mac keeps its own state.
    const factsBAfter = await imageFacts(pageB)
    add("Hide image: the state is per Mac, the second app still shows its image", factsBAfter.every((entry) => entry.pictureShown && !entry.lineShown), `second app images ${JSON.stringify(factsBAfter)}`)
    await pageA.locator("#editor-root .x-image-hidden").first().click()
    await sleep(500)
    const shownAgain = await imageFacts(pageA)
    add("Hide image: a click on the line shows the image again", shownAgain.every((entry) => entry.pictureShown && !entry.lineShown), `images ${JSON.stringify(shownAgain)}`)

    // ---- Show images: the View menu and the palette -------------------
    const menuBefore = await showImagesMenu(appA)
    await clickShowImagesMenu(appA)
    await sleep(700)
    const allHidden = await imageFacts(pageA)
    const menuOff = await showImagesMenu(appA)
    if (OUT_DIR) await pageA.screenshot({ path: path.join(shotDir, "05-show-images-off.png") })
    await sleep(3500)
    const textAfterOff = (await readText(dropFile)) ?? ""
    await clickShowImagesMenu(appA)
    await sleep(700)
    const allShown = await imageFacts(pageA)
    const menuOn = await showImagesMenu(appA)
    add(
      'View menu: "Show images" is in the View menu, checked at the start. Off hides every image as a line, on shows them again, and the file text stays the same',
      menuBefore.inViewMenu && menuBefore.checked === true && menuBefore.label === "Show images" && menuOff.checked === false && menuOn.checked === true &&
        allHidden.length === 2 && allHidden.every((entry) => entry.lineShown && !entry.pictureShown) && allShown.every((entry) => entry.pictureShown && !entry.lineShown) && textAfterOff === textBeforeHide,
      `menu ${JSON.stringify([menuBefore, menuOff, menuOn])}, hidden lines ${JSON.stringify(allHidden.map((entry) => entry.lineText))}, file unchanged=${textAfterOff === textBeforeHide}`,
    )
    await pageA.keyboard.press(`${MOD}+p`)
    await pageA.locator(".x-palette-input").waitFor({ state: "visible", timeout: 5000 })
    await pageA.locator(".x-palette-input").fill("Show images")
    await sleep(400)
    if (OUT_DIR) await pageA.screenshot({ path: path.join(shotDir, "06-palette-show-images.png") })
    await pageA.keyboard.press("Enter")
    await sleep(700)
    const paletteOff = await imageFacts(pageA)
    await pageA.keyboard.press(`${MOD}+p`)
    await pageA.locator(".x-palette-input").waitFor({ state: "visible", timeout: 5000 })
    await pageA.locator(".x-palette-input").fill("Show images")
    await sleep(400)
    await pageA.keyboard.press("Enter")
    await sleep(700)
    const paletteOn = await imageFacts(pageA)
    add(
      'Palette: the command "Show images" turns all images off and on, and the menu item follows',
      paletteOff.every((entry) => entry.lineShown) && paletteOn.every((entry) => entry.pictureShown) && (await showImagesMenu(appA)).checked === true,
      `off ${JSON.stringify(paletteOff.map((entry) => entry.lineShown))}, on ${JSON.stringify(paletteOn.map((entry) => entry.pictureShown))}`,
    )

    // ---- A dropped file that is not an image --------------------------
    const pdfFile = path.join(filesDir, "Report Q1 (final).pdf")
    await writeFile(pdfFile, "%PDF-1.4 test\n")
    const realPdf = await realpath(pdfFile)
    await newParagraphAtEnd(pageA)
    await dropFiles(pageA, [pdfFile])
    const linkText = await waitUntil(async () => {
      const text = (await readText(dropFile)) ?? ""
      return text.includes("[Report Q1 (final).pdf](") ? text : null
    }, 12000)
    const hrefMatch = /\[Report Q1 \(final\)\.pdf\]\(([^)\s]+)\)/.exec(linkText ?? "")
    const hrefPath = hrefMatch ? hrefMatch[1].split("/").map((part) => decodeURIComponent(part)).join("/") : null
    const linkCopies = (await readdir(rootA)).filter((name) => name.includes("Report"))
    add(
      "File link: a dropped PDF becomes [Report Q1 (final).pdf](/absolute/path), the path round-trips with spaces and brackets encoded, and nothing is copied",
      hrefPath !== null && (hrefPath === pdfFile || hrefPath === realPdf) && hrefMatch[1].includes("%20") && linkCopies.length === 0,
      `link ${JSON.stringify(hrefMatch?.[0] ?? null)}, decoded ${hrefPath}, copies in folder ${JSON.stringify(linkCopies)}`,
    )
    const link = pageA.locator("#editor-root a.x-file-link", { hasText: "Report Q1 (final).pdf" }).first()
    const linkTitle = await link.getAttribute("title")
    add(
      "File link: hover shows the full path as the tooltip of the link",
      linkTitle !== null && (linkTitle.startsWith(`${pdfFile}\n`) || linkTitle.startsWith(`${realPdf}\n`)),
      `title ${JSON.stringify(linkTitle)}`,
    )
    await link.hover()
    await sleep(500)
    if (OUT_DIR) await pageA.screenshot({ path: path.join(shotDir, "07-file-link-hover.png") })

    // A plain click opens nothing. Cmd+click opens the file.
    await link.click()
    await sleep(500)
    const afterPlain = await openedPaths(appA)
    await link.click({ modifiers: [MOD] })
    const opened = await waitUntil(async () => ((await openedPaths(appA)).length > 0 ? await openedPaths(appA) : null), 5000)
    add(
      "Open: a plain click on the link opens nothing, and Cmd+click (Ctrl+click on Ubuntu) asks the default app to open the real path",
      afterPlain.length === 0 && opened !== null && opened.length === 1 && opened[0] === realPdf,
      `after plain click ${JSON.stringify(afterPlain)}, after Cmd+click ${JSON.stringify(opened)}, wanted ${realPdf}`,
    )

    // The second Mac gets the same link text through the hub.
    const linkOnB = await waitUntil(async () => (((await readText(dropFileB)) ?? "").includes("[Report Q1 (final).pdf](") ? true : null), 30000)
    add("File link: the second Mac gets the link text through the hub", linkOnB !== null, `Drop.md on the second Mac has the link=${linkOnB !== null}`)

    // A path that is not on this machine.
    const goneFile = path.join(filesDir, "gone.txt")
    await writeFile(goneFile, "gone\n")
    await newParagraphAtEnd(pageA)
    await dropFiles(pageA, [goneFile])
    const goneLink = pageA.locator("#editor-root a.x-file-link", { hasText: "gone.txt" }).first()
    await goneLink.waitFor({ timeout: 8000 })
    await unlink(goneFile)
    await dismissAlert(pageA)
    const before = (await openedPaths(appA)).length
    await goneLink.click({ modifiers: [MOD] })
    const goneMessage = await waitUntil(() => alertText(pageA), 5000)
    add(
      'Missing path: Cmd+click on a link to a file that does not exist shows "This file is not on this machine." and opens nothing',
      goneMessage === "This file is not on this machine." && (await openedPaths(appA)).length === before,
      `message ${JSON.stringify(goneMessage)}, open calls ${before} -> ${(await openedPaths(appA)).length}`,
    )
    await dismissAlert(pageA)

    // A program or script is never opened.
    const scriptFile = path.join(filesDir, "run-me.sh")
    const commandFile = path.join(filesDir, "Tool.command")
    for (const file of [scriptFile, commandFile]) {
      await writeFile(file, "#!/bin/sh\necho hi\n")
      await chmod(file, 0o755)
    }
    await newParagraphAtEnd(pageA)
    await dropFiles(pageA, [scriptFile])
    await newParagraphAtEnd(pageA)
    await dropFiles(pageA, [commandFile])
    const scriptLink = pageA.locator("#editor-root a.x-file-link", { hasText: "run-me.sh" }).first()
    const commandLink = pageA.locator("#editor-root a.x-file-link", { hasText: "Tool.command" }).first()
    await scriptLink.waitFor({ timeout: 8000 })
    await commandLink.waitFor({ timeout: 8000 })
    const countBefore = (await openedPaths(appA)).length
    await scriptLink.click({ modifiers: [MOD] })
    const scriptMessage = await waitUntil(() => alertText(pageA), 5000)
    await dismissAlert(pageA)
    await commandLink.click({ modifiers: [MOD] })
    const commandMessage = await waitUntil(() => alertText(pageA), 5000)
    const wantProgram = "x-editor does not open programs or scripts. Open the file in Finder or the file manager."
    add(
      "Program refusal: Cmd+click on a .sh script and on a .command file shows a message and opens nothing",
      scriptMessage === wantProgram && commandMessage === wantProgram && (await openedPaths(appA)).length === countBefore,
      `messages ${JSON.stringify([scriptMessage, commandMessage])}, open calls ${countBefore} -> ${(await openedPaths(appA)).length}`,
    )
    await dismissAlert(pageA)

    // ---- Unit 35C: pictures from any folder of the sync folder --------
    // WHY the order of the rows: the first Mac that shows a picture puts it on
    // the hub. So app B leaves the document before app A adds the
    // `user.png` reference. Then app B meets a hub copy that differs from its
    // own file, and it must keep its file.
    const figDirA = path.join(rootA, "blog-figures")
    const figDirB = path.join(rootB, "blog-figures")
    const outsideA = path.join(work, "mac-a", "outside.png")
    const outsideB = path.join(work, "mac-b", "outside.png")
    const pngFig = makePng(200, 120, [40, 170, 60])
    const pngV2 = makePng(160, 90, [40, 60, 200])
    const pngFigNew = makePng(120, 80, [220, 140, 20])
    const pngUserA = makePng(50, 40, [10, 10, 10])
    const pngUserB = makePng(64, 48, [250, 250, 0])
    const pngOutside = makePng(77, 33, [9, 9, 9])
    await mkdir(figDirA, { recursive: true })
    await writeFile(path.join(figDirA, "fig.png"), pngFig)
    // WHY "(v2)" and not "(ink)": since unit 38K a file `fig (ink).png` shows in
    // place of fig.png. This file only tests a name with a space and brackets.
    await writeFile(path.join(figDirA, "fig (v2).png"), pngV2)
    await writeFile(path.join(figDirA, "unused.png"), makePng(30, 30, [1, 2, 3]))
    await writeFile(outsideA, pngOutside)
    // A link inside the sync folder that points outside it.
    await symlink(outsideA, path.join(figDirA, "link.png"))

    const hubPicture = async (key) => {
      const response = await fetch(`${hubHttp}/pictures/${key.split("/").map(encodeURIComponent).join("/")}`).catch(() => null)
      if (!response || response.status !== 200) return null
      return Buffer.from(await response.arrayBuffer())
    }
    const hubPictureList = async () => {
      const response = await fetch(`${hubHttp}/pictures`).catch(() => null)
      if (!response || response.status !== 200) return []
      const body = await response.json()
      return (body.pictures ?? []).map((entry) => entry.path).sort()
    }
    const listNames = async (dir) => ((await readdir(dir).catch(() => [])).slice().sort())

    const figuresMarkdown = ["![fig](blog-figures/fig.png)", "", "![v2](<blog-figures/fig (v2).png>)", "", "![out](../outside.png)", "", "![link](blog-figures/link.png)", ""].join("\n")
    const figuresId = await newTitledDocument(pageA, "Figures", "")
    await setSourceText(pageA, figuresMarkdown)
    let figuresFacts = []
    await waitUntil(async () => {
      figuresFacts = await pictureFacts(pageA)
      return figuresFacts.length === 4 && figuresFacts[0].naturalWidth === 200 && figuresFacts[1].naturalWidth === 160
    }, 15000)
    await sleep(600)
    figuresFacts = await pictureFacts(pageA)
    const figuresFile = path.join(rootA, "Figures.md")
    const figuresText = await waitUntil(async () => {
      const text = (await readText(figuresFile)) ?? ""
      return text.includes("![v2](<blog-figures/fig (v2).png>)") && text.includes("![link](blog-figures/link.png)") ? text : null
    }, 15000)
    add(
      "Pictures: a document at the top shows ![fig](blog-figures/fig.png) and ![v2](<blog-figures/fig (v2).png>) from a sub folder, and Figures.md keeps all four paths as typed",
      figuresFacts.length === 4 &&
        figuresFacts[0].naturalWidth === 200 &&
        figuresFacts[0].srcAttr.startsWith("x-editor-image://picture/blog-figures/fig.png") &&
        figuresFacts[1].naturalWidth === 160 &&
        figuresFacts[1].srcAttr.includes("blog-figures/fig%20(v2).png") &&
        figuresText !== null &&
        figuresText.includes("![fig](blog-figures/fig.png)") &&
        figuresText.includes("![out](../outside.png)") &&
        !figuresText.includes("\\("),
      `pictures in page ${JSON.stringify(figuresFacts)}, Figures.md ${JSON.stringify(figuresText)}, folder on A ${JSON.stringify(await listNames(figDirA))}`,
    )
    if (OUT_DIR) await pageA.screenshot({ path: path.join(shotDir, "35c-01-subfolder-pictures.png") })

    // The hub copy: only the referenced pictures that stay inside the folder.
    const hubFig = await waitUntil(async () => (sameBytes(await hubPicture("blog-figures/fig.png"), pngFig) ? true : null), 20000)
    const hubV2 = await waitUntil(async () => (sameBytes(await hubPicture("blog-figures/fig (v2).png"), pngV2) ? true : null), 20000)
    const hubListed = await hubPictureList()
    const hubFolderNames = await listNames(path.join(hubDataDir, "pictures", "blog-figures"))
    add(
      "Pictures hub copy: the hub keeps blog-figures/fig.png and blog-figures/fig (v2).png with the same bytes in its data folder, and no unused, outside, or linked file",
      hubFig !== null && hubV2 !== null && JSON.stringify(hubListed) === JSON.stringify(["blog-figures/fig (v2).png", "blog-figures/fig.png"]) && JSON.stringify(hubFolderNames) === JSON.stringify(["fig (v2).png", "fig.png"]),
      `fig equal=${hubFig !== null}, ink equal=${hubV2 !== null}, list ${JSON.stringify(hubListed)}, hub folder ${JSON.stringify(hubFolderNames)}`,
    )

    // A change of the file shows in the open document with no reload.
    const changeStart = Date.now()
    await writeFile(path.join(figDirA, "fig.png"), pngFigNew)
    const shownAfterMs = await waitUntil(async () => ((await pictureFacts(pageA))[0]?.naturalWidth === 120 ? Date.now() - changeStart : null), 8000)
    const afterChange = await pictureFacts(pageA)
    const hubFigNew = await waitUntil(async () => (sameBytes(await hubPicture("blog-figures/fig.png"), pngFigNew) ? true : null), 20000)
    add(
      "Pictures live update: a new fig.png on disk shows in the open document within 3 s with no reload, the URL carries a version, and the hub copy gets the new bytes",
      shownAfterMs !== null && shownAfterMs <= 3000 && afterChange[0].srcAttr.includes("?v=") && hubFigNew !== null,
      `shown after ${shownAfterMs} ms, src ${afterChange[0]?.srcAttr}, hub copy new=${hubFigNew !== null}`,
    )
    if (OUT_DIR) await pageA.screenshot({ path: path.join(shotDir, "35c-02-after-change.png") })

    // The second Mac has no local file: it shows the hub copy and writes it to
    // the same relative path.
    await waitUntil(async () => ((await rowOfId(pageB, figuresId).count()) > 0 ? true : null), 30000)
    // WHY the wait: app B makes the folder blog-figures itself, because the
    // group of app A reaches it through the hub. Then the user file lands in it.
    // WHY not a mkdir by this script: a folder that two running apps both see
    // as new makes two groups with one name. The numbered folder names that
    // follow move the files. This is a limit of unit 34C-2, not of pictures.
    const folderOnB = await waitUntil(() => (existsSync(figDirB) ? true : null), 40000)
    if (folderOnB !== null) await writeFile(path.join(figDirB, "user.png"), pngUserB)
    await openDocument(pageB, figuresId)
    let factsFigB = []
    await waitUntil(async () => {
      factsFigB = await pictureFacts(pageB)
      return factsFigB.length === 4 && factsFigB[0].naturalWidth === 120 && factsFigB[1].naturalWidth === 160
    }, 30000)
    await sleep(600)
    factsFigB = await pictureFacts(pageB)
    const figB = await waitUntil(async () => (sameBytes(await readBytes(path.join(figDirB, "fig.png")), pngFigNew) ? true : null), 20000)
    const v2B = await waitUntil(async () => (sameBytes(await readBytes(path.join(figDirB, "fig (v2).png")), pngV2) ? true : null), 20000)
    const namesB = await listNames(figDirB)
    add(
      "Pictures second Mac: with no local file, app B shows the hub copy and writes it to the same relative path blog-figures/fig.png, and writes no unused, outside, or linked file",
      figB !== null && v2B !== null && factsFigB[0]?.naturalWidth === 120 && factsFigB[1]?.naturalWidth === 160 && JSON.stringify(namesB) === JSON.stringify(["fig (v2).png", "fig.png", "user.png"]) && !existsSync(outsideB),
      `fig equal=${figB !== null}, ink equal=${v2B !== null}, pictures on B ${JSON.stringify(factsFigB.map((entry) => entry.naturalWidth))}, folder on B ${JSON.stringify(namesB)}, outside on B ${existsSync(outsideB)}`,
    )
    if (OUT_DIR) await pageB.screenshot({ path: path.join(shotDir, "35c-03-second-app-hub-copy.png") })

    // A path that leaves the sync folder, and a link that leaves it, show
    // only the placeholder. They never reach the hub.
    const factsEscape = await pictureFacts(pageA)
    const hubAfterEscape = await hubPictureList()
    const outsideBytes = await readBytes(outsideA)
    add(
      "Pictures escape: ../outside.png and a link inside the folder that points outside show only the placeholder, the hub never gets them, and nothing is written outside the sync folder",
      factsEscape.length === 4 &&
        factsEscape[2].srcAttr === "x-editor-image://picture/refused" &&
        factsEscape[2].naturalWidth !== 77 &&
        factsEscape[3].naturalWidth !== 77 &&
        !hubAfterEscape.some((entry) => entry.includes("outside") || entry.includes("link") || entry.includes("unused")) &&
        sameBytes(outsideBytes, pngOutside) &&
        !existsSync(path.join(figDirB, "link.png")) &&
        !existsSync(outsideB),
      `pictures 3 and 4 on A ${JSON.stringify(factsEscape.slice(2))}, hub list ${JSON.stringify(hubAfterEscape)}, outside file unchanged=${sameBytes(outsideBytes, pngOutside)}`,
    )

    // A file of the user on the second Mac that differs from the hub copy is
    // never overwritten. Only an open document counts, so app B leaves the
    // document first and returns after app A put its user.png on the hub.
    await openDocument(pageB, dropId)
    await writeFile(path.join(figDirA, "user.png"), pngUserA)
    await setSourceText(pageA, `${(await sourceText(pageA)).trimEnd()}\n\n![user](blog-figures/user.png)\n`)
    const hubUser = await waitUntil(async () => (sameBytes(await hubPicture("blog-figures/user.png"), pngUserA) ? true : null), 25000)
    await openDocument(pageB, figuresId)
    let factsUserB = []
    await waitUntil(async () => {
      factsUserB = await pictureFacts(pageB)
      return factsUserB.length === 5 ? true : null
    }, 30000)
    const skipOnB = await waitUntil(async () => ((await folderStatus(pageB))?.skipped ?? []).find((entry) => entry.path === "blog-figures/user.png") ?? null, 20000)
    await sleep(2500)
    const userOnB = await readBytes(path.join(figDirB, "user.png"))
    const hubUserAfter = await hubPicture("blog-figures/user.png")
    await openFolderSettings(pageB)
    const settingsLines = await skippedLines(pageB)
    if (OUT_DIR) await pageB.screenshot({ path: path.join(shotDir, "35c-04-settings-folder-skip.png") })
    await pageB.locator(".x-settings-close").click().catch(() => {})
    add(
      "Pictures skip rule: a user.png on the second Mac that differs from the hub copy stays as it is, the hub copy stays, and Settings, Folder names the file",
      hubUser !== null &&
        sameBytes(userOnB, pngUserB) &&
        sameBytes(hubUserAfter, pngUserA) &&
        skipOnB !== null &&
        skipOnB.reason === "Differs from the hub copy. x-editor changed neither." &&
        settingsLines.some((line) => line.includes("blog-figures/user.png") && line.includes("Differs from the hub copy")) &&
        factsUserB[4]?.naturalWidth === 64,
      `hub got A copy=${hubUser !== null}, file on B kept=${sameBytes(userOnB, pngUserB)}, hub kept=${sameBytes(hubUserAfter, pngUserA)}, skip ${JSON.stringify(skipOnB)}, Settings lines ${JSON.stringify(settingsLines)}, user picture on B ${factsUserB[4]?.naturalWidth}`,
    )

    // ---- Unit 35D: the root fallback (Q-A 21.2, 22.2) ------------------
    // The real case: BLOGPOST/Blog Post.md holds ![g](blog-figures/g.png) and
    // the file is in the top-level blog-figures/. A document in a group shows
    // the top file when no file sits next to it. Both Macs must write the file
    // at the same relative path, and no Mac makes BLOGPOST/blog-figures.
    const pngGroup = makePng(90, 60, [200, 30, 120])
    const groupDirA = path.join(rootA, "BLOGPOST")
    const blogText = "![g](blog-figures/g.png)\n"
    await writeFile(path.join(figDirA, "g.png"), pngGroup)
    await mkdir(groupDirA, { recursive: true })
    await writeFile(path.join(groupDirA, "Blog Post.md"), blogText)
    const blogRowA = pageA.locator(".x-sidebar-item", { has: pageA.locator(".x-sidebar-item-title", { hasText: "Blog Post" }) })
    const blogId = await waitUntil(async () => ((await blogRowA.count()) > 0 ? await blogRowA.first().getAttribute("data-document-id") : null), 40000)
    if (blogId !== null) await openDocument(pageA, blogId)
    let factsBlogA = []
    await waitUntil(async () => {
      factsBlogA = await pictureFacts(pageA)
      return factsBlogA.length === 1 && factsBlogA[0].naturalWidth === 90 ? true : null
    }, 25000)
    const blogFileText = await readText(path.join(groupDirA, "Blog Post.md"))
    const hubBlog = await waitUntil(async () => (sameBytes(await hubPicture("blog-figures/g.png"), pngGroup) ? true : null), 25000)
    add(
      "Pictures root fallback: a document in the group folder BLOGPOST with ![g](blog-figures/g.png) shows the top-level blog-figures/g.png, its text stays as typed, the hub gets the top key, and no BLOGPOST/blog-figures folder is made",
      blogId !== null &&
        factsBlogA.length === 1 &&
        factsBlogA[0].naturalWidth === 90 &&
        factsBlogA[0].srcAttr.includes("x-editor-image://picture/blog-figures/g.png") &&
        !factsBlogA[0].srcAttr.includes("BLOGPOST") &&
        blogFileText === blogText &&
        hubBlog !== null &&
        !(await hubPictureList()).some((entry) => entry.startsWith("BLOGPOST/")) &&
        !existsSync(path.join(groupDirA, "blog-figures")),
      `row id ${blogId}, pictures on A ${JSON.stringify(factsBlogA)}, text ${JSON.stringify(blogFileText)}, hub got g.png=${hubBlog !== null}, hub list ${JSON.stringify(await hubPictureList())}, folder BLOGPOST ${JSON.stringify(await listNames(groupDirA))}`,
    )
    if (OUT_DIR) await pageA.screenshot({ path: path.join(shotDir, "35d-01-first-app-group-document-top-picture.png") })

    // The second Mac has no file at all: it fetches the hub copy at the top
    // key and never makes the group folder for the picture.
    const blogRowReady = blogId === null ? null : await waitUntil(async () => ((await rowOfId(pageB, blogId).count()) > 0 ? true : null), 40000)
    if (blogId !== null && blogRowReady !== null) await openDocument(pageB, blogId)
    let factsBlogB = []
    await waitUntil(async () => {
      factsBlogB = await pictureFacts(pageB)
      return factsBlogB.length === 1 && factsBlogB[0].naturalWidth === 90 ? true : null
    }, 40000)
    const blogOnB = await waitUntil(async () => (sameBytes(await readBytes(path.join(figDirB, "g.png")), pngGroup) ? true : null), 20000)
    const groupDirB = path.join(rootB, "BLOGPOST")
    add(
      "Pictures root fallback, second Mac: app B with no local file shows the top-level g.png from the hub copy in a document of BLOGPOST, writes it to blog-figures/g.png with the same bytes, and makes no BLOGPOST/blog-figures folder",
      blogId !== null &&
        blogRowReady !== null &&
        factsBlogB.length === 1 &&
        factsBlogB[0].naturalWidth === 90 &&
        factsBlogB[0].srcAttr.includes("x-editor-image://picture/blog-figures/g.png") &&
        blogOnB !== null &&
        !existsSync(path.join(groupDirB, "blog-figures")),
      `pictures on B ${JSON.stringify(factsBlogB)}, g.png on B equal=${blogOnB !== null}, folder blog-figures on B ${JSON.stringify(await listNames(figDirB))}, folder BLOGPOST on B ${JSON.stringify(await listNames(groupDirB))}`,
    )
    if (OUT_DIR) await pageB.screenshot({ path: path.join(shotDir, "35d-02-second-app-group-document-top-picture.png") })

    // ---- Unit 35E: the pictures of a CLOSED document (Q-A 28.4, 29.2) ----
    // The real case: three posts in BLOGPOST/ are edited in Finder, in x-pdf,
    // or on the iPad, and no window of the Mac opens them. The page never names
    // their pictures, so before unit 35E the hub never got them. This script
    // writes the post as another app does, and it never opens it in a window.
    const CLOSED_HUB_LIMIT_MS = 30000
    const CLOSED_MAC_LIMIT_MS = 60000
    const pngClosed = makePng(110, 70, [30, 200, 160])
    const pngLater = makePng(70, 110, [200, 120, 30])
    const closedFile = path.join(groupDirA, "Closed Post.md")
    const closedText = [
      '<img src="blog-figures/f.png" alt="1.00" width="876">',
      "",
      "![out](../../outside.png)",
      "",
      "![link](blog-figures/link.png)",
      "",
      "![gone](blog-figures/missing.png)",
      "",
    ].join("\n")
    await writeFile(path.join(figDirA, "f.png"), pngClosed)
    await writeFile(closedFile, closedText)
    const closedRowA = pageA.locator(".x-sidebar-item", { has: pageA.locator(".x-sidebar-item-title", { hasText: "Closed Post" }) })
    const closedId = await waitUntil(async () => ((await closedRowA.count()) > 0 ? await closedRowA.first().getAttribute("data-document-id") : null), 40000)
    const closedStart = Date.now()
    const closedHub = await waitUntil(async () => (sameBytes(await hubPicture("blog-figures/f.png"), pngClosed) ? Date.now() - closedStart : null), CLOSED_HUB_LIMIT_MS)
    const closedOnB = await waitUntil(async () => (sameBytes(await readBytes(path.join(figDirB, "f.png")), pngClosed) ? Date.now() - closedStart : null), CLOSED_MAC_LIMIT_MS)
    const closedListA = await hubPictureList()
    add(
      `Pictures of a closed document: BLOGPOST/Closed Post.md was never opened in a window, and its <img src="blog-figures/f.png"> reaches the hub within ${CLOSED_HUB_LIMIT_MS / 1000} s and the second Mac writes blog-figures/f.png with the same bytes within ${CLOSED_MAC_LIMIT_MS / 1000} s`,
      closedId !== null && closedHub !== null && closedOnB !== null && (await readText(closedFile)) === closedText,
      `row id ${closedId}, hub got f.png after ${closedHub} ms, app B wrote f.png after ${closedOnB} ms, file text unchanged=${(await readText(closedFile)) === closedText}, hub list ${JSON.stringify(closedListA)}`,
    )

    // The refused paths of the same post never reach the hub, and no Mac makes
    // a folder for the group path.
    const closedBytesOutside = await readBytes(outsideA)
    add(
      "Pictures of a closed document, refused paths: ../../outside.png (leaves the sync folder), blog-figures/link.png (a link that points out) and blog-figures/missing.png (no file) never reach the hub, nothing is written outside the sync folder, and no BLOGPOST/blog-figures folder is made on either Mac",
      !closedListA.some((entry) => entry.includes("outside") || entry.includes("link") || entry.includes("missing") || entry.startsWith("BLOGPOST/")) &&
        sameBytes(closedBytesOutside, pngOutside) &&
        !existsSync(path.join(figDirB, "link.png")) &&
        !existsSync(path.join(figDirB, "missing.png")) &&
        !existsSync(outsideB) &&
        !existsSync(path.join(groupDirA, "blog-figures")) &&
        !existsSync(path.join(rootB, "BLOGPOST", "blog-figures")),
      `hub list ${JSON.stringify(closedListA)}, outside file unchanged=${sameBytes(closedBytesOutside, pngOutside)}, folder blog-figures on B ${JSON.stringify(await listNames(figDirB))}, folder BLOGPOST on A ${JSON.stringify(await listNames(groupDirA))}`,
    )

    // Another app rewrites the post in one atomic step (a temp file, then a
    // rename), and adds a picture line. The scan sees the new file and sends
    // the new picture. The post is still closed.
    await writeFile(path.join(figDirA, "n.png"), pngLater)
    const rewrittenText = `${closedText}\n![later](blog-figures/n.png)\n`
    const rewriteTemp = path.join(groupDirA, ".Closed Post.md.rewrite")
    await writeFile(rewriteTemp, rewrittenText)
    await rename(rewriteTemp, closedFile)
    const rewriteStart = Date.now()
    const laterHub = await waitUntil(async () => (sameBytes(await hubPicture("blog-figures/n.png"), pngLater) ? Date.now() - rewriteStart : null), CLOSED_HUB_LIMIT_MS)
    // The second Mac learns about n.png only from its own copy of the post.
    // The new line reaches that copy through the offline copy queue, which
    // revisits a closed document every 10 minutes (`REVISIT_INTERVAL_MS`), so
    // this row does not wait for it. It only reports what B holds now. The
    // fetch of a picture that a closed post names on B is the first row.
    const closedFileB = path.join(rootB, "BLOGPOST", "Closed Post.md")
    const postOnBHasNewLine = (await readText(closedFileB).catch(() => "")).includes("blog-figures/n.png")
    const pictureOnB = existsSync(path.join(figDirB, "n.png"))
    add(
      `Pictures of a changed file: an atomic rewrite of the closed post that adds ![later](blog-figures/n.png) sends n.png to the hub within ${CLOSED_HUB_LIMIT_MS / 1000} s, and the text of the post on this Mac keeps the new line`,
      laterHub !== null && (await readText(closedFile)).includes("![later](blog-figures/n.png)"),
      `hub got n.png after ${laterHub} ms, the post on A keeps the new line=${(await readText(closedFile)).includes("![later](blog-figures/n.png)")}, for information: the post on B has the new line=${postOnBHasNewLine}, n.png on B=${pictureOnB}, hub list ${JSON.stringify(await hubPictureList())}`,
    )
    if (OUT_DIR) await pageA.screenshot({ path: path.join(shotDir, "35e-01-closed-document-pictures.png") })

    // ---- Unit 38K: the ink copy of x-pdf (Q-A 19.5, 19.6, 41.4) ----------
    // x-pdf writes `<name> (ink).png` next to `<name>.png` (a hidden temp file,
    // then ONE rename). x-editor shows the copy by itself, the text of the
    // document never changes, and the original stays on disk. A FAKE folder
    // only: two small different PNGs, never the real blog-figures folder.
    {
      const INK_SHOWN_LIMIT_MS = 4000
      const INK_HUB_LIMIT_MS = 30000
      const INK_MAC_LIMIT_MS = 40000
      const inkName = "inkfig (ink).png"
      const pngInkOriginal = makePng(140, 100, [90, 90, 90])
      const pngInkOriginalNew = makePng(140, 100, [95, 95, 95])
      const pngInkCopy = makePng(100, 140, [220, 40, 80])
      const pngInkCopyNew = makePng(130, 90, [30, 200, 220])
      const pngInkSolo = makePng(60, 80, [20, 120, 20])
      const pngInkDirect = makePng(70, 50, [200, 200, 20])
      const pngInkGroup = makePng(50, 90, [140, 30, 200])
      const pngInkTrap = makePng(33, 44, [1, 1, 1])
      await writeFile(path.join(figDirA, "inkfig.png"), pngInkOriginal)
      // An ink copy with no original, and a path that is already a copy.
      await writeFile(path.join(figDirA, "inksolo (ink).png"), pngInkSolo)
      await writeFile(path.join(figDirA, "inkdirect (ink).png"), pngInkDirect)
      // A copy OUTSIDE the sync folder, and a hidden temp file of x-pdf that never got its rename.
      const trapPath = path.join(work, "mac-a", "inkfig (ink).png")
      await writeFile(trapPath, pngInkTrap)
      const strayTemp = path.join(figDirA, ".x-pdf-0123456789ab.tmp")
      await writeFile(strayTemp, pngInkCopy)

      const inkText = ["![fig](blog-figures/inkfig.png)", "", "![solo](blog-figures/inksolo.png)", "", "![direct](<blog-figures/inkdirect (ink).png>)", "", "![up](../inkfig.png)", ""].join("\n")
      const inkId = await newTitledDocument(pageA, "Ink figures", "")
      await setSourceText(pageA, inkText)
      const inkFile = path.join(rootA, "Ink figures.md")
      const inkFileBefore = await waitUntil(async () => {
        const text = (await readText(inkFile)) ?? ""
        return text.includes("![direct](<blog-figures/inkdirect (ink).png>)") && text.includes("![up](../inkfig.png)") ? text : null
      }, 15000)
      let inkFactsBefore = []
      await waitUntil(async () => {
        inkFactsBefore = await pictureFacts(pageA)
        return inkFactsBefore.length === 4 && inkFactsBefore[0].naturalWidth === 140 && inkFactsBefore[1].naturalWidth === 60 && inkFactsBefore[2].naturalWidth === 70 ? true : null
      }, 25000)
      await sleep(600)
      inkFactsBefore = await pictureFacts(pageA)
      const firstPicture = pageA.locator("#editor-root .x-image-picture").first()
      const markOf = () =>
        pageA.evaluate(() => {
          const element = document.querySelector("#editor-root .x-image")
          return element ? { className: element.className, text: element.textContent ?? "", elements: element.querySelectorAll("*").length } : null
        })
      const markBefore = await markOf()
      const pixelBefore = await pixelOfElement(pageA, firstPicture)
      add(
        "Ink copy, before a copy exists: ![fig](blog-figures/inkfig.png) shows the original, a picture that has only a copy shows the copy, a path that already is a copy shows as itself, and ../inkfig.png stays a placeholder",
        inkFileBefore !== null &&
          inkFactsBefore.length === 4 &&
          inkFactsBefore[0].naturalWidth === 140 &&
          inkFactsBefore[0].srcAttr.startsWith("x-editor-image://picture/blog-figures/inkfig.png") &&
          nearColor(pixelBefore, [90, 90, 90]) &&
          inkFactsBefore[1].naturalWidth === 60 &&
          inkFactsBefore[1].srcAttr.includes("blog-figures/inksolo%20(ink).png") &&
          inkFactsBefore[2].naturalWidth === 70 &&
          inkFactsBefore[2].srcAttr.includes("blog-figures/inkdirect%20(ink).png") &&
          !inkFactsBefore[2].srcAttr.includes("(ink)%20(ink)") &&
          inkFactsBefore[3].srcAttr === "x-editor-image://picture/refused",
        `pictures ${JSON.stringify(inkFactsBefore)}, pixel of the first ${JSON.stringify(pixelBefore)}, file text kept=${inkFileBefore !== null}`,
      )
      if (OUT_DIR) await pageA.screenshot({ path: path.join(shotDir, "38k-desktop-before-ink-copy.png") })

      // The copy arrives the way x-pdf writes it.
      const inkStart = Date.now()
      await writeInkCopy(figDirA, inkName, pngInkCopy)
      const inoFirst = (await stat(path.join(figDirA, inkName))).ino
      const inkShownMs = await waitUntil(async () => ((await pictureFacts(pageA))[0]?.naturalWidth === 100 ? Date.now() - inkStart : null), 12000)
      await sleep(400)
      const inkFacts = await pictureFacts(pageA)
      const markAfter = await markOf()
      const pixelAfter = await pixelOfElement(pageA, firstPicture)
      const servedInk = inkFacts[0] ? await servedBytes(appA, inkFacts[0].srcAttr) : null
      const exportInk = await captureExport(pageA)
      await sleep(2500)
      const inkFileAfter = await readText(inkFile)
      add(
        `Ink copy, shown by itself: a temp file and a rename of "${inkName}" shows the copy within ${INK_SHOWN_LIMIT_MS / 1000} s with the same bytes and pixels, no mark, a version in the address, the text and Export Markdown keep the original path, and the original file stays`,
        inkShownMs !== null &&
          inkShownMs <= INK_SHOWN_LIMIT_MS &&
          inkFacts[0].naturalWidth === 100 &&
          inkFacts[0].srcAttr.startsWith("x-editor-image://picture/blog-figures/inkfig%20(ink).png") &&
          inkFacts[0].srcAttr.includes("?v=") &&
          nearColor(pixelAfter, [220, 40, 80]) &&
          sameBytes(servedInk, pngInkCopy) &&
          JSON.stringify(markBefore) === JSON.stringify(markAfter) &&
          inkFileAfter === inkFileBefore &&
          exportInk.includes("![fig](blog-figures/inkfig.png)") &&
          !exportInk.includes("inkfig (ink)") &&
          !exportInk.includes("inkfig%20(ink)") &&
          sameBytes(await readBytes(path.join(figDirA, "inkfig.png")), pngInkOriginal),
        `shown after ${inkShownMs} ms, src ${inkFacts[0]?.srcAttr}, pixel ${JSON.stringify(pixelAfter)}, served equal=${sameBytes(servedInk, pngInkCopy)}, mark before ${JSON.stringify(markBefore)}, mark after ${JSON.stringify(markAfter)}, text kept=${inkFileAfter === inkFileBefore}, export has the original path=${exportInk.includes("![fig](blog-figures/inkfig.png)")}`,
      )
      if (OUT_DIR) await pageA.screenshot({ path: path.join(shotDir, "38k-desktop-after-ink-copy.png") })

      // The hub keeps the copy, so a second Mac and the iPad can load it.
      const hubInk = await waitUntil(async () => (sameBytes(await hubPicture(`blog-figures/${inkName}`), pngInkCopy) ? true : null), INK_HUB_LIMIT_MS)
      const hubInkOriginal = await waitUntil(async () => (sameBytes(await hubPicture("blog-figures/inkfig.png"), pngInkOriginal) ? true : null), INK_HUB_LIMIT_MS)
      const hubInkSolo = await waitUntil(async () => (sameBytes(await hubPicture("blog-figures/inksolo (ink).png"), pngInkSolo) ? true : null), INK_HUB_LIMIT_MS)
      const hubInkDirect = await waitUntil(async () => (sameBytes(await hubPicture("blog-figures/inkdirect (ink).png"), pngInkDirect) ? true : null), INK_HUB_LIMIT_MS)
      const hubInkList = await hubPictureList()
      add(
        "Ink copy on the hub: the hub keeps inkfig (ink).png, inkfig.png, inksolo (ink).png and inkdirect (ink).png with the same bytes, and never a hidden temp file, a second copy of a copy, a missing original, or the copy outside the folder",
        hubInk !== null &&
          hubInkOriginal !== null &&
          hubInkSolo !== null &&
          hubInkDirect !== null &&
          !hubInkList.some((entry) => entry.includes(".x-pdf") || entry.includes(".tmp") || entry.includes("(ink) (ink)") || entry === "blog-figures/inksolo.png" || entry === "blog-figures/inkdirect.png" || entry === "inkfig (ink).png" || entry.startsWith("..")) &&
          sameBytes(await readBytes(trapPath), pngInkTrap),
        `hub list ${JSON.stringify(hubInkList)}, copy=${hubInk !== null}, original=${hubInkOriginal !== null}, solo=${hubInkSolo !== null}, direct=${hubInkDirect !== null}`,
      )

      // The second Mac has no local file at all. It loads the copy from the hub.
      await waitUntil(async () => ((await rowOfId(pageB, inkId).count()) > 0 ? true : null), INK_MAC_LIMIT_MS)
      await openDocument(pageB, inkId)
      let inkFactsB = []
      await waitUntil(async () => {
        inkFactsB = await pictureFacts(pageB)
        return inkFactsB.length === 4 && inkFactsB[0].naturalWidth === 100 && inkFactsB[1].naturalWidth === 60 && inkFactsB[2].naturalWidth === 70 ? true : null
      }, INK_MAC_LIMIT_MS)
      await sleep(600)
      inkFactsB = await pictureFacts(pageB)
      const copyOnB = await waitUntil(async () => (sameBytes(await readBytes(path.join(figDirB, inkName)), pngInkCopy) ? true : null), INK_MAC_LIMIT_MS)
      const originalOnB = await waitUntil(async () => (sameBytes(await readBytes(path.join(figDirB, "inkfig.png")), pngInkOriginal) ? true : null), INK_MAC_LIMIT_MS)
      const textOnB = await waitUntil(async () => ((await readText(path.join(rootB, "Ink figures.md"))) === inkFileBefore ? true : null), INK_MAC_LIMIT_MS)
      const pixelB = await pixelOfElement(pageB, pageB.locator("#editor-root .x-image-picture").first())
      add(
        "Ink copy, second Mac: app B with no local file shows the copy from the hub, writes inkfig (ink).png and inkfig.png with the same bytes, and the text of the document is the same on both Macs",
        inkFactsB.length === 4 && inkFactsB[0].naturalWidth === 100 && inkFactsB[0].srcAttr.includes("blog-figures/inkfig%20(ink).png") && nearColor(pixelB, [220, 40, 80]) && inkFactsB[1].naturalWidth === 60 && inkFactsB[2].naturalWidth === 70 && copyOnB !== null && originalOnB !== null && textOnB !== null,
        `pictures on B ${JSON.stringify(inkFactsB)}, pixel ${JSON.stringify(pixelB)}, copy equal=${copyOnB !== null}, original equal=${originalOnB !== null}, text equal=${textOnB !== null}, folder on B ${JSON.stringify(await listNames(figDirB))}`,
      )
      if (OUT_DIR) await pageB.screenshot({ path: path.join(shotDir, "38k-second-app-shows-ink-from-hub.png") })

      // A NEW write of the copy. The rename gives a new inode, and the page
      // redraws on both Macs with no reload.
      await openDocument(pageA, inkId)
      const addressBefore = (await pictureFacts(pageA))[0]?.srcAttr ?? ""
      const redrawStart = Date.now()
      await writeInkCopy(figDirA, inkName, pngInkCopyNew)
      const inoSecond = (await stat(path.join(figDirA, inkName))).ino
      const redrawMs = await waitUntil(async () => ((await pictureFacts(pageA))[0]?.naturalWidth === 130 ? Date.now() - redrawStart : null), 12000)
      await sleep(300)
      const redrawFacts = await pictureFacts(pageA)
      const servedNew = redrawFacts[0] ? await servedBytes(appA, redrawFacts[0].srcAttr) : null
      const pixelNew = await pixelOfElement(pageA, firstPicture)
      const hubInkNew = await waitUntil(async () => (sameBytes(await hubPicture(`blog-figures/${inkName}`), pngInkCopyNew) ? true : null), INK_HUB_LIMIT_MS)
      const redrawStartB = Date.now()
      const redrawB = await waitUntil(async () => ((await pictureFacts(pageB))[0]?.naturalWidth === 130 ? Date.now() - redrawStartB : null), INK_MAC_LIMIT_MS)
      add(
        `Ink copy, a new write: a second temp file and rename (a new inode) redraws the picture within ${INK_SHOWN_LIMIT_MS / 1000} s with a new address, the same pixels as the bytes, and the hub and the second Mac follow`,
        redrawMs !== null &&
          redrawMs <= INK_SHOWN_LIMIT_MS &&
          inoSecond !== inoFirst &&
          redrawFacts[0].srcAttr !== addressBefore &&
          sameBytes(servedNew, pngInkCopyNew) &&
          nearColor(pixelNew, [30, 200, 220]) &&
          hubInkNew !== null &&
          redrawB !== null,
        `redrawn after ${redrawMs} ms, inode ${inoFirst} -> ${inoSecond}, address changed=${redrawFacts[0]?.srcAttr !== addressBefore}, served equal=${sameBytes(servedNew, pngInkCopyNew)}, pixel ${JSON.stringify(pixelNew)}, hub new=${hubInkNew !== null}, app B redrawn after ${redrawB} ms`,
      )

      // The token uses BOTH files: a new original changes the address while the copy still wins.
      const addressWithCopy = redrawFacts[0]?.srcAttr ?? ""
      const originalStart = Date.now()
      await writeFile(path.join(figDirA, "inkfig.png"), pngInkOriginalNew)
      const addressChangedMs = await waitUntil(async () => (((await pictureFacts(pageA))[0]?.srcAttr ?? "") !== addressWithCopy ? Date.now() - originalStart : null), 12000)
      await sleep(300)
      const afterOriginal = await pictureFacts(pageA)
      add(
        "Ink copy, token of both files: a new inkfig.png changes the address of the picture within 4 s while the copy still shows",
        addressChangedMs !== null && addressChangedMs <= INK_SHOWN_LIMIT_MS && afterOriginal[0].naturalWidth === 130 && afterOriginal[0].srcAttr.startsWith("x-editor-image://picture/blog-figures/inkfig%20(ink).png"),
        `address changed after ${addressChangedMs} ms, ${addressWithCopy} -> ${afterOriginal[0]?.srcAttr}, width ${afterOriginal[0]?.naturalWidth}`,
      )

      // A copy deleted on a Mac that is connected to a hub. The hub keeps its
      // copy and has no delete route (the known limit of unit 35C), so the next
      // pass writes the copy back from the cached hub list. This row proves
      // that the page and the file agree again. The row with app D shows the
      // original again when no hub holds the copy.
      await sleep(1500)
      const deleteStart = Date.now()
      let sawOriginal = false
      await unlink(path.join(figDirA, inkName))
      const backMs = await waitUntil(async () => {
        const width = (await pictureFacts(pageA))[0]?.naturalWidth
        if (width === 140) sawOriginal = true
        return width === 130 && sameBytes(await readBytes(path.join(figDirA, inkName)), pngInkCopyNew) ? Date.now() - deleteStart : null
      }, 30000)
      add(
        "Ink copy, deleted on a Mac with a hub: the hub writes the copy back (known limit of unit 35C, no hub delete route) and the page shows the copy again with the same bytes",
        backMs !== null,
        `copy back and shown after ${backMs} ms, for information: the original showed in between=${sawOriginal}`,
      )

      // The same rule in a group folder: the top-level copy of g.png.
      if (blogId !== null) {
        await openDocument(pageA, blogId)
        await writeInkCopy(figDirA, "g (ink).png", pngInkGroup)
        const groupStart = Date.now()
        const groupShownMs = await waitUntil(async () => ((await pictureFacts(pageA))[0]?.naturalWidth === 50 ? Date.now() - groupStart : null), 12000)
        const groupFacts = await pictureFacts(pageA)
        const hubGroupInk = await waitUntil(async () => (sameBytes(await hubPicture("blog-figures/g (ink).png"), pngInkGroup) ? true : null), INK_HUB_LIMIT_MS)
        await openDocument(pageB, blogId)
        let groupFactsB = []
        await waitUntil(async () => {
          groupFactsB = await pictureFacts(pageB)
          return groupFactsB.length === 1 && groupFactsB[0].naturalWidth === 50 ? true : null
        }, INK_MAC_LIMIT_MS)
        const groupInkOnB = await waitUntil(async () => (sameBytes(await readBytes(path.join(figDirB, "g (ink).png")), pngInkGroup) ? true : null), INK_MAC_LIMIT_MS)
        add(
          "Ink copy in a group folder: a document of BLOGPOST with ![g](blog-figures/g.png) shows the top-level g (ink).png, its text stays as typed, the hub gets the top key, and no BLOGPOST/blog-figures folder is made on either Mac",
          groupShownMs !== null &&
            groupShownMs <= INK_SHOWN_LIMIT_MS &&
            groupFacts[0].srcAttr.includes("blog-figures/g%20(ink).png") &&
            !groupFacts[0].srcAttr.includes("BLOGPOST") &&
            (await readText(path.join(groupDirA, "Blog Post.md"))) === blogText &&
            hubGroupInk !== null &&
            !(await hubPictureList()).some((entry) => entry.startsWith("BLOGPOST/")) &&
            groupFactsB[0]?.naturalWidth === 50 &&
            groupInkOnB !== null &&
            !existsSync(path.join(groupDirA, "blog-figures")) &&
            !existsSync(path.join(groupDirB, "blog-figures")),
          `shown after ${groupShownMs} ms, pictures on A ${JSON.stringify(groupFacts)}, hub top copy=${hubGroupInk !== null}, pictures on B ${JSON.stringify(groupFactsB)}, copy on B=${groupInkOnB !== null}`,
        )
        if (OUT_DIR) await pageA.screenshot({ path: path.join(shotDir, "38k-desktop-group-document-ink-copy.png") })
      }

      // A CLOSED post (unit 35E): no window opens it, and its copy still goes
      // to the hub and to the second Mac. The text names only the original.
      const pngInkClosed = makePng(80, 60, [10, 100, 160])
      const pngInkClosedCopy = makePng(60, 80, [250, 120, 10])
      await writeFile(path.join(figDirA, "inkclosed.png"), pngInkClosed)
      await writeInkCopy(figDirA, "inkclosed (ink).png", pngInkClosedCopy)
      const inkClosedText = '<img src="blog-figures/inkclosed.png" alt="1.00" width="500">\n'
      const inkClosedFile = path.join(groupDirA, "Ink Post.md")
      await writeFile(inkClosedFile, inkClosedText)
      const inkClosedStart = Date.now()
      const hubClosedCopy = await waitUntil(async () => (sameBytes(await hubPicture("blog-figures/inkclosed (ink).png"), pngInkClosedCopy) ? Date.now() - inkClosedStart : null), INK_HUB_LIMIT_MS)
      const hubClosedOriginal = await waitUntil(async () => (sameBytes(await hubPicture("blog-figures/inkclosed.png"), pngInkClosed) ? true : null), INK_HUB_LIMIT_MS)
      const closedCopyOnB = await waitUntil(async () => (sameBytes(await readBytes(path.join(figDirB, "inkclosed (ink).png")), pngInkClosedCopy) ? Date.now() - inkClosedStart : null), 60000)
      add(
        `Ink copy of a closed document: BLOGPOST/Ink Post.md names only blog-figures/inkclosed.png and no window opens it, yet the hub gets "inkclosed (ink).png" within ${INK_HUB_LIMIT_MS / 1000} s and the second Mac writes it within 60 s, and the text of the post is unchanged`,
        hubClosedCopy !== null && hubClosedOriginal !== null && closedCopyOnB !== null && (await readText(inkClosedFile)) === inkClosedText,
        `hub got the copy after ${hubClosedCopy} ms, app B wrote the copy after ${closedCopyOnB} ms, original on hub=${hubClosedOriginal !== null}, text unchanged=${(await readText(inkClosedFile)) === inkClosedText}`,
      )

      // The hidden temp file of x-pdf never shows, never goes to the hub, and never reaches the second Mac.
      const finalHubList = await hubPictureList()
      const hubFolderInk = await listNames(path.join(hubDataDir, "pictures", "blog-figures"))
      const namesOnB = await listNames(figDirB)
      add(
        "Ink copy, hidden temp file: .x-pdf-<12>.tmp (left in the folder of app A) never reaches the hub or the second Mac",
        existsSync(strayTemp) &&
          !finalHubList.some((entry) => entry.includes(".x-pdf") || entry.includes(".tmp")) &&
          !hubFolderInk.some((name) => name.startsWith(".") || name.endsWith(".tmp")) &&
          !namesOnB.some((name) => name.startsWith(".x-pdf") || name.endsWith(".tmp")),
        `hub list ${JSON.stringify(finalHubList)}, hub folder ${JSON.stringify(hubFolderInk)}, folder on B ${JSON.stringify(namesOnB)}`,
      )
      await unlink(strayTemp).catch(() => {})

      // A Mac with no hub: a copy that goes away shows the original again.
      // App D never connects to a hub, so nothing writes the copy back.
      const rootD = path.join(work, "mac-d", "x-editor")
      assertSafeTestFolder(rootD)
      const figDirD = path.join(rootD, "blog-figures")
      await mkdir(figDirD, { recursive: true })
      const profileD = path.join(work, "mac-d", "profile")
      await mkdir(profileD, { recursive: true })
      await writeFile(path.join(figDirD, "dfig.png"), pngInkOriginal)
      const d = await launchApp("d", profileD, rootD)
      const pageD = d.page
      try {
        await newTitledDocument(pageD, "Ink alone", "")
        await setSourceText(pageD, "![fig](blog-figures/dfig.png)\n")
        let dBefore = []
        await waitUntil(async () => {
          dBefore = await pictureFacts(pageD)
          return dBefore.length === 1 && dBefore[0].naturalWidth === 140 ? true : null
        }, 25000)
        await sleep(800)
        await writeInkCopy(figDirD, "dfig (ink).png", pngInkCopy)
        const dShown = await waitUntil(async () => ((await pictureFacts(pageD))[0]?.naturalWidth === 100 ? true : null), 12000)
        await sleep(1500)
        const dDeleteStart = Date.now()
        await unlink(path.join(figDirD, "dfig (ink).png"))
        const dOriginalMs = await waitUntil(async () => ((await pictureFacts(pageD))[0]?.naturalWidth === 140 ? Date.now() - dDeleteStart : null), 12000)
        const pixelD = await pixelOfElement(pageD, pageD.locator("#editor-root .x-image-picture").first())
        if (OUT_DIR) await pageD.screenshot({ path: path.join(shotDir, "38k-desktop-no-hub-copy-deleted-shows-original.png") })
        await sleep(6000)
        const dStays = (await pictureFacts(pageD))[0]?.naturalWidth === 140
        // The copy comes back by a temp file and a rename: the page switches to it again.
        await writeInkCopy(figDirD, "dfig (ink).png", pngInkCopyNew)
        const dBack = await waitUntil(async () => ((await pictureFacts(pageD))[0]?.naturalWidth === 130 ? true : null), 12000)
        add(
          "Ink copy, deleted on a Mac with no hub: the page shows the original again within 4 s and keeps it, and a new temp file and rename of the copy shows the copy again",
          dShown !== null && dOriginalMs !== null && dOriginalMs <= INK_SHOWN_LIMIT_MS && nearColor(pixelD, [90, 90, 90]) && dStays && dBack !== null && existsSync(path.join(figDirD, "dfig (ink).png")),
          `copy shown=${dShown !== null}, original again after ${dOriginalMs} ms, pixel ${JSON.stringify(pixelD)}, still the original 6 s later=${dStays}, copy shown again=${dBack !== null}`,
        )
      } finally {
        await d.app.close().catch(() => {})
      }
    }

    // ---- Unit 36B: the image menu of the desktop app (Q-A 24.6) --------
    // Copy image, Show in Finder, Replace and Crop need the desktop app. The
    // test hooks of the main process (`X_EDITOR_TEST_FOLDER_DIR` is set): the
    // reveal is recorded and opens nothing, the Replace dialog takes its file
    // from `__xEditorImageNextPick`.
    const menuDir = path.join(rootA, "menu-figures")
    const pngMenuFig = makePng(300, 200, [30, 120, 200])
    const svgShape = '<svg xmlns="http://www.w3.org/2000/svg" width="80" height="60"><rect width="80" height="60" fill="green"/></svg>'
    const gifDot = Buffer.from("R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7", "base64")
    await mkdir(menuDir, { recursive: true })
    await writeFile(path.join(menuDir, "fig.png"), pngMenuFig)
    await writeFile(path.join(menuDir, "shape.svg"), svgShape)
    await writeFile(path.join(menuDir, "anim.gif"), gifDot)
    await newTitledDocument(pageA, "Menu", "")
    const menuText = [
      '![fig](menu-figures/fig.png "Cap one")',
      "",
      '[<img src="menu-figures/fig.png" alt="wide" width="150" title="Wide cap" align="center">](https://example.com/page)',
      "",
      "![shape](menu-figures/shape.svg)",
      "",
      "![anim](menu-figures/anim.gif)",
      "",
    ].join("\n")
    await setSourceText(pageA, menuText)
    let factsMenu = []
    await waitUntil(async () => {
      factsMenu = await pictureFacts(pageA)
      return factsMenu.length === 4 && factsMenu[0].naturalWidth === 300 && factsMenu[1].naturalWidth === 300 ? true : null
    }, 25000)

    const imageAt = (index) => pageA.locator("#editor-root .x-image").nth(index)
    const openImageMenu = async (index) => {
      const image = imageAt(index)
      await image.scrollIntoViewIfNeeded()
      await image.hover()
      await image.locator(".x-image-more").click()
      await image.locator(".x-image-menu-item").first().waitFor({ state: "visible", timeout: 5000 })
      return image
    }
    const menuItemsOf = (index) =>
      imageAt(index)
        .locator(".x-image-menu-item")
        .evaluateAll((nodes) => nodes.filter((node) => node.getClientRects().length > 0).map((node) => ({ action: node.getAttribute("data-action"), label: (node.textContent ?? "").trim() })))
    const pngSize = (bytes) => (bytes && bytes.length > 24 ? { w: bytes.readUInt32BE(16), h: bytes.readUInt32BE(20) } : { w: 0, h: 0 })
    const revealsOf = () => appA.evaluate(() => (globalThis.__xEditorFolderReveals ?? []).filter((entry) => entry.kind === "picture"))
    const showLabel = process.platform === "darwin" ? "Show in Finder" : "Show in folder"

    await openImageMenu(0)
    const menuItems = await menuItemsOf(0)
    if (OUT_DIR) await pageA.screenshot({ path: path.join(shotDir, "36b-01-desktop-image-menu.png") })
    add(
      "Image menu (unit 36B): a local picture lists Copy image, the Show row, Replace image and Crop image, and the Show row reads Show in Finder on a Mac",
      factsMenu.length === 4 &&
        menuItems.map((item) => item.action).join(",") === "copy,show,replace,crop" &&
        menuItems[0].label === "Copy image" &&
        menuItems[1].label === showLabel &&
        menuItems[2].label === "Replace image…" &&
        menuItems[3].label === "Crop image…",
      `pictures ${JSON.stringify(factsMenu.map((entry) => entry.naturalWidth))}, items ${JSON.stringify(menuItems)}`,
    )

    // Copy image: the clipboard of the main process holds the PNG.
    await appA.evaluate(({ clipboard }) => clipboard.clear())
    await dismissAlert(pageA)
    await imageAt(0).locator('.x-image-menu-item[data-action="copy"]').click()
    const copiedNotice = await waitUntil(() => alertText(pageA), 8000)
    const clipboardPng = await waitUntil(
      async () =>
        (await appA.evaluate(async ({ clipboard }) => {
          for (const item of await clipboard.read()) {
            if (item.types.includes("image/png")) return Buffer.from(await (await item.getType("image/png")).arrayBuffer()).toString("base64")
          }
          return ""
        })) || null,
      8000,
    )
    const clipboardSize = pngSize(clipboardPng === null ? null : Buffer.from(clipboardPng, "base64"))
    add(
      "Copy image (unit 36B): the item puts a PNG of the same size on the system clipboard and shows one notice",
      copiedNotice === "Copied the image." && clipboardSize.w === 300 && clipboardSize.h === 200,
      `notice ${JSON.stringify(copiedNotice)}, clipboard PNG ${JSON.stringify(clipboardSize)}`,
    )
    await dismissAlert(pageA)

    // Show in Finder: the real path of the file inside the sync folder.
    const revealsBefore = (await revealsOf()).length
    await openImageMenu(0)
    await imageAt(0).locator('.x-image-menu-item[data-action="show"]').click()
    const revealed = await waitUntil(async () => ((await revealsOf()).length > revealsBefore ? (await revealsOf()).at(-1) : null), 8000)
    const wantReveal = await realpath(path.join(menuDir, "fig.png"))
    add(
      "Show in Finder (unit 36B): the item reveals the real path of the picture file inside the sync folder, and the test run opens no Finder window",
      revealed !== null && revealed.path === wantReveal,
      `revealed ${JSON.stringify(revealed)}, want ${wantReveal}`,
    )

    // Crop: drag two handles, apply, and the new file sits next to the source.
    const cropPicture = async (index, drags, shot) => {
      await openImageMenu(index)
      await imageAt(index).locator('.x-image-menu-item[data-action="crop"]').click()
      const overlay = pageA.locator(".x-image-crop")
      await overlay.waitFor({ state: "visible", timeout: 8000 }).catch(async () => {
        throw new Error(`the crop box did not open, alert ${JSON.stringify(await alertText(pageA))}, console ${JSON.stringify(consoleErrors.slice(-3))}`)
      })
      const picture = overlay.locator(".x-image-crop-picture")
      await waitUntil(async () => ((await picture.evaluate((img) => img.complete && img.naturalWidth > 0)) ? true : null), 8000)
      await sleep(300)
      for (const [handle, dx, dy] of drags) {
        const grip = await overlay.locator(`.x-image-crop-handle[data-handle="${handle}"]`).boundingBox()
        if (grip === null) throw new Error(`no crop handle ${handle}`)
        const x = grip.x + grip.width / 2
        const y = grip.y + grip.height / 2
        await pageA.mouse.move(x, y)
        await pageA.mouse.down()
        await pageA.mouse.move(x + dx, y + dy, { steps: 6 })
        await pageA.mouse.up()
      }
      const geometry = await overlay.evaluate((node) => {
        const box = node.querySelector(".x-image-crop-box").getBoundingClientRect()
        const picture = node.querySelector(".x-image-crop-picture").getBoundingClientRect()
        return { boxW: box.width, boxH: box.height, pictureW: picture.width, pictureH: picture.height }
      })
      const want = { w: Math.round((geometry.boxW / geometry.pictureW) * 300), h: Math.round((geometry.boxH / geometry.pictureH) * 200) }
      if (OUT_DIR && shot) await pageA.screenshot({ path: path.join(shotDir, shot) })
      return { overlay, want }
    }
    const applyCrop = async (overlay) => {
      await overlay.locator(".x-image-crop-apply").click()
      await overlay.waitFor({ state: "detached", timeout: 10000 }).catch(() => {})
      await sleep(600)
    }

    const cropOne = path.join(menuDir, "fig (crop).png")
    const first = await cropPicture(0, [["se", -60, -30], ["nw", 20, 10]], "36b-02-crop-box.png")
    await applyCrop(first.overlay)
    const croppedBytes = await waitUntil(async () => (await readBytes(cropOne)) ?? null, 8000)
    const croppedSize = pngSize(croppedBytes)
    const originalAfter = await readBytes(path.join(menuDir, "fig.png"))
    const textAfterCrop = await sourceText(pageA)
    await pageA.locator("#editor-root .x-image").first().scrollIntoViewIfNeeded()
    await waitUntil(async () => ((await pictureFacts(pageA))[0]?.naturalWidth === croppedSize.w ? true : null), 8000)
    const factsAfterCrop = await pictureFacts(pageA)
    if (OUT_DIR) await pageA.screenshot({ path: path.join(shotDir, "36b-03-crop-result.png") })
    add(
      "Crop (unit 36B): Apply writes fig (crop).png next to the source with the size of the crop box, the original file stays byte for byte, and the text points at the new file with the caption kept",
      croppedBytes !== null &&
        croppedSize.w > 0 &&
        croppedSize.w < 300 &&
        croppedSize.h < 200 &&
        Math.abs(croppedSize.w - first.want.w) <= 2 &&
        Math.abs(croppedSize.h - first.want.h) <= 2 &&
        sameBytes(originalAfter, pngMenuFig) &&
        textAfterCrop.includes('![fig](menu-figures/fig%20%28crop%29.png "Cap one")') &&
        factsAfterCrop[0]?.naturalWidth === croppedSize.w,
      `crop file ${JSON.stringify(croppedSize)}, want ${JSON.stringify(first.want)}, original equal=${sameBytes(originalAfter, pngMenuFig)}, first line ${JSON.stringify(textAfterCrop.split("\n")[0])}, picture ${factsAfterCrop[0]?.naturalWidth}, folder ${JSON.stringify(await listNames(menuDir))}`,
    )

    // A second crop of the same source never overwrites: it writes (crop 2).
    // The linked, aligned picture keeps width, caption, alignment and link.
    const cropOneHash = sha256(croppedBytes ?? Buffer.alloc(0))
    const cropTwo = path.join(menuDir, "fig (crop 2).png")
    const second = await cropPicture(1, [["e", -90, 0]], null)
    await applyCrop(second.overlay)
    const croppedTwoBytes = await waitUntil(async () => (await readBytes(cropTwo)) ?? null, 8000)
    const croppedTwoSize = pngSize(croppedTwoBytes)
    const textAfterSecond = await sourceText(pageA)
    add(
      "Crop (unit 36B): a second crop of the same source writes fig (crop 2).png, the first crop file stays, and the linked picture keeps width, caption, alignment and link",
      croppedTwoBytes !== null &&
        croppedTwoSize.w < 300 &&
        Math.abs(croppedTwoSize.w - second.want.w) <= 2 &&
        sha256((await readBytes(cropOne)) ?? Buffer.alloc(0)) === cropOneHash &&
        sameBytes(await readBytes(path.join(menuDir, "fig.png")), pngMenuFig) &&
        textAfterSecond.includes(
          '[<img src="menu-figures/fig%20%28crop%202%29.png" alt="wide" width="150" title="Wide cap" align="center">](https://example.com/page)',
        ),
      `crop 2 file ${JSON.stringify(croppedTwoSize)}, want ${JSON.stringify(second.want)}, second block ${JSON.stringify(textAfterSecond.split("\n")[2])}, folder ${JSON.stringify(await listNames(menuDir))}`,
    )

    // Cancel and Esc write nothing.
    const folderBeforeCancel = await listNames(menuDir)
    const cancelled = await cropPicture(0, [["se", -40, -20]], null)
    await cancelled.overlay.locator(".x-image-crop-cancel").click()
    await sleep(500)
    const overlayAfterCancel = await pageA.locator(".x-image-crop").count()
    const escaped = await cropPicture(0, [], null)
    await pageA.keyboard.press("Escape")
    await sleep(500)
    const overlayAfterEscape = await pageA.locator(".x-image-crop").count()
    const folderAfterCancel = await listNames(menuDir)
    add(
      "Crop (unit 36B): Cancel and Esc close the crop box and write no file",
      overlayAfterCancel === 0 && overlayAfterEscape === 0 && JSON.stringify(folderBeforeCancel) === JSON.stringify(folderAfterCancel) && escaped.want.w > 0,
      `overlays ${overlayAfterCancel}, ${overlayAfterEscape}, folder before ${JSON.stringify(folderBeforeCancel)}, after ${JSON.stringify(folderAfterCancel)}`,
    )

    // SVG and GIF pictures refuse a crop with one message and no new file.
    const folderBeforeRefusal = await listNames(menuDir)
    const refusals = []
    for (const index of [2, 3]) {
      await dismissAlert(pageA)
      await openImageMenu(index)
      await imageAt(index).locator('.x-image-menu-item[data-action="crop"]').click()
      refusals.push({ alert: await waitUntil(() => alertText(pageA), 6000), overlays: await pageA.locator(".x-image-crop").count() })
    }
    await dismissAlert(pageA)
    add(
      "Crop (unit 36B): a crop of an SVG or a GIF picture shows one message, opens no crop box, and writes no file",
      refusals.every((entry) => entry.alert === "x-editor cannot crop an SVG or a GIF picture." && entry.overlays === 0) &&
        JSON.stringify(folderBeforeRefusal) === JSON.stringify(await listNames(menuDir)),
      `refusals ${JSON.stringify(refusals)}, folder ${JSON.stringify(await listNames(menuDir))}`,
    )

    // Replace: the picked file is placed like a drop, and only the src changes.
    const pngReplace = makePng(120, 80, [200, 160, 20])
    const replaceFile = path.join(filesDir, "replacement.png")
    await writeFile(replaceFile, pngReplace)
    const textBeforeCancelReplace = await sourceText(pageA)
    await appA.evaluate((_electron, pick) => {
      globalThis.__xEditorImageNextPick = pick
    }, null)
    await openImageMenu(1)
    await imageAt(1).locator('.x-image-menu-item[data-action="replace"]').click()
    await sleep(800)
    const textAfterCancelReplace = await sourceText(pageA)
    await appA.evaluate((_electron, pick) => {
      globalThis.__xEditorImageNextPick = pick
    }, replaceFile)
    await openImageMenu(1)
    await imageAt(1).locator('.x-image-menu-item[data-action="replace"]').click()
    const replacedBytes = await waitUntil(async () => (sameBytes(await readBytes(path.join(rootA, "images", "replacement.png")), pngReplace) ? true : null), 10000)
    const textAfterReplace = await waitUntil(async () => {
      const text = await sourceText(pageA)
      return text.includes("images/replacement.png") ? text : null
    }, 10000)
    const hubReplace = await waitUntil(async () => {
      const response = await fetch(`${hubHttp}/images/replacement.png`).catch(() => null)
      return response && response.status === 200 ? Buffer.from(await response.arrayBuffer()) : null
    }, 10000)
    await waitUntil(async () => ((await pictureFacts(pageA))[1]?.naturalWidth === 120 ? true : null), 8000)
    const factsAfterReplace = await pictureFacts(pageA)
    if (OUT_DIR) await pageA.screenshot({ path: path.join(shotDir, "36b-04-replace-result.png") })
    add(
      "Replace (unit 36B): a cancelled dialog changes nothing, a picked file becomes images/replacement.png with a hub copy, and the picture keeps width, caption, alignment and link",
      textBeforeCancelReplace === textAfterCancelReplace &&
        replacedBytes !== null &&
        sameBytes(hubReplace, pngReplace) &&
        textAfterReplace !== null &&
        textAfterReplace.includes('[<img src="images/replacement.png" alt="wide" width="150" title="Wide cap" align="center">](https://example.com/page)') &&
        factsAfterReplace[1]?.naturalWidth === 120,
      `cancel kept text=${textBeforeCancelReplace === textAfterCancelReplace}, file equal=${replacedBytes !== null}, hub equal=${sameBytes(hubReplace, pngReplace)}, second block ${JSON.stringify((textAfterReplace ?? "").split("\n")[2])}, picture ${factsAfterReplace[1]?.naturalWidth}`,
    )

    // ---- No folder linked (app C) -------------------------------------
    // A drop or a paste of an image that cannot be added must show one
    // message and add nothing, not even a `blob:` picture. WHY app C: it has
    // no linked sync folder, so the images folder does not exist.
    const profileC = path.join(work, "mac-c", "profile")
    await mkdir(profileC, { recursive: true })
    const c = await launchApp("c", profileC, null)
    appC = c.app
    const pageC = c.page
    await newTitledDocument(pageC, "No folder", "")
    const wantNoFolder = "Link a sync folder in Settings before you drop or paste images."
    const pageImages = (page) => page.evaluate(() => Array.from(document.querySelectorAll("#editor-root img")).map((img) => img.getAttribute("src") ?? ""))
    const statusLine = (page) => page.evaluate(() => document.querySelector(".x-file-transfer-status")?.textContent ?? "")
    // A `File` made by the page has bytes and a type, but no path on disk.
    const dropMadeFile = (page, name, type, base64) =>
      page.evaluate(
        ({ fileName, fileType, data }) => {
          const bytes = Uint8Array.from(atob(data), (character) => character.charCodeAt(0))
          const transfer = new DataTransfer()
          transfer.items.add(new File([bytes], fileName, { type: fileType }))
          const target = document.querySelector("#editor-root .ProseMirror")
          const rect = target.getBoundingClientRect()
          const point = { clientX: rect.x + 40, clientY: rect.y + 10 }
          target.dispatchEvent(new DragEvent("dragover", { dataTransfer: transfer, bubbles: true, cancelable: true, ...point }))
          target.dispatchEvent(new DragEvent("drop", { dataTransfer: transfer, bubbles: true, cancelable: true, ...point }))
        },
        { fileName: name, fileType: type, data: base64 },
      )
    const redBase64 = pngRed.toString("base64")

    const noFolderPng = path.join(filesDir, "no-folder.png")
    await writeFile(noFolderPng, pngRed)
    await newParagraphAtEnd(pageC)
    await dropFiles(pageC, [noFolderPng])
    const noFolderDrop = await waitUntil(() => alertText(pageC), 8000)
    await sleep(400)
    const noFolderDropImages = await pageImages(pageC)
    add(
      "No folder, a drop of an image file with a path: one message, no picture",
      noFolderDrop === wantNoFolder && noFolderDropImages.length === 0,
      `alert ${JSON.stringify(noFolderDrop)}, status line ${JSON.stringify(await statusLine(pageC))}, <img> srcs ${JSON.stringify(noFolderDropImages)}`,
    )
    await dismissAlert(pageC)

    await dropMadeFile(pageC, "from-page.png", "image/png", redBase64)
    const madeDrop = await waitUntil(() => alertText(pageC), 8000)
    await sleep(400)
    const madeDropImages = await pageImages(pageC)
    add(
      "No folder, a drop of an image file made by a page (no path on disk): one message, no picture, no blob: image",
      madeDrop === wantNoFolder && madeDropImages.length === 0,
      `alert ${JSON.stringify(madeDrop)}, status line ${JSON.stringify(await statusLine(pageC))}, <img> srcs ${JSON.stringify(madeDropImages)}`,
    )
    await dismissAlert(pageC)

    await pageC.locator("#editor-root .milkdown [contenteditable='true']").first().click()
    await electronApp_writeImage(appC, redBase64)
    await pageC.keyboard.press(`${MOD}+v`)
    const noFolderPaste = await waitUntil(() => alertText(pageC), 8000)
    await sleep(400)
    const noFolderPasteImages = await pageImages(pageC)
    add(
      "No folder, a paste of an image: one message, no picture, no blob: image",
      noFolderPaste === wantNoFolder && noFolderPasteImages.length === 0,
      `alert ${JSON.stringify(noFolderPaste)}, <img> srcs ${JSON.stringify(noFolderPasteImages)}`,
    )
    await dismissAlert(pageC)

    // A file that is not an image and has no path: no link and one message.
    await dropMadeFile(pageC, "from-web.pdf", "application/pdf", Buffer.from("%PDF-1.4\n").toString("base64"))
    const noPathMessage = await waitUntil(() => alertText(pageC), 8000)
    await sleep(400)
    const noPathLinks = await pageC.evaluate(() => document.querySelectorAll("#editor-root a.x-file-link").length)
    add(
      "A dropped file with no path on disk (not an image): one message and no link",
      noPathMessage === "x-editor cannot read the path of this file, so it added no link." && noPathLinks === 0,
      `alert ${JSON.stringify(noPathMessage)}, file links ${noPathLinks}`,
    )
    await dismissAlert(pageC)

    // A drop that lists "Files" and holds none. WHY the override: a page
    // cannot make a `DataTransfer` that lists "Files" with no file.
    await pageC.evaluate(() => {
      const transfer = new DataTransfer()
      Object.defineProperty(transfer, "types", { value: ["Files"] })
      const target = document.querySelector("#editor-root .ProseMirror")
      const rect = target.getBoundingClientRect()
      const point = { clientX: rect.x + 40, clientY: rect.y + 10 }
      target.dispatchEvent(new DragEvent("dragover", { dataTransfer: transfer, bubbles: true, cancelable: true, ...point }))
      target.dispatchEvent(new DragEvent("drop", { dataTransfer: transfer, bubbles: true, cancelable: true, ...point }))
    })
    const emptyDropMessage = await waitUntil(() => alertText(pageC), 8000)
    add(
      "A drop that lists Files but holds no file: one message and nothing inserted",
      emptyDropMessage === "x-editor found no file in this drop. Nothing was inserted." && (await pageImages(pageC)).length === 0,
      `alert ${JSON.stringify(emptyDropMessage)}, <img> srcs ${JSON.stringify(await pageImages(pageC))}`,
    )
    await dismissAlert(pageC)
    if (OUT_DIR) await pageC.screenshot({ path: path.join(shotDir, "10-no-folder-message.png") })

    // ---- Screenshots in two themes ------------------------------------
    if (OUT_DIR) {
      for (const [theme, name] of [["default", "08-light.png"], ["solarized-dark", "09-dark.png"]]) {
        await setDocumentTheme(pageA, theme)
        await sleep(500)
        await pageA.screenshot({ path: path.join(shotDir, name) })
      }
      await setDocumentTheme(pageA, "default")
    }

    add("No page errors: the console of both apps shows no error", consoleErrors.length === 0, `errors ${JSON.stringify(consoleErrors.slice(0, 5))}`)
  } catch (error) {
    add("No FATAL error", false, error instanceof Error ? (error.stack ?? error.message) : String(error))
  } finally {
    if (appA) await appA.close().catch(() => {})
    if (appB) await appB.close().catch(() => {})
    if (appC) await appC.close().catch(() => {})
    await stopChild(hub)
    const realFolderAfter = existsSync(REAL_FOLDER)
    add(`Safety: the real ${REAL_FOLDER} is untouched by this run`, realFolderBefore || !realFolderAfter, `before=${realFolderBefore}, after=${realFolderAfter}`)
    await rm(work, { recursive: true, force: true }).catch(() => {})
  }

  const passed = rows.filter((row) => row.passed).length
  const failed = rows.length - passed
  console.log(`RESULT: ${passed} passed, ${failed} failed`)
  process.exitCode = failed > 0 ? 1 : 0
}

await main()
