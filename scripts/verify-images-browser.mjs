#!/usr/bin/env node
// Unit 35A: a real browser check of the images in the plain web build and in
// the iPad web app, with no Electron. It builds the hub and the editor, and
// starts in this process, on free ports, never 17017 or 17018:
// - a test hub (`packages/hub/dist`) with Drive off, a temp data folder, and
//   its TLS listener with a test certificate from openssl
//   (`lib/test-tls.mjs`) for the iPad web app,
// - `vite preview` of the editor on a loopback origin for Chromium.
// The image file reaches the hub with a PUT of this script, as the desktop
// app does it. The web build has no folder, so the picture must come from
// the hub route `/images/<name>`.
// Chromium rows: the picture from the hub route, the plain form and the
// `<img width>` form, a resize by drag and by key, Export Markdown and the
// Markdown source, Hide image, the palette command Show images, no desktop
// bridge (a dropped image file inserts nothing, Cmd+click on a file link
// shows the desktop-only message), no Opened section, an old Crepe image
// block that still loads, and the origin rules of the hub routes.
// Unit 35C adds two Chromium rows: a picture of a sub folder by a relative
// path from the hub route `/pictures/<path>` (a new PUT shows with no reload,
// a path above the top shows the broken state), and the origin rules and the
// path rules of the `/pictures` routes.
// Unit 38K adds the ink copy rows: `<name> (ink).png` shows by itself in place
// of `<name>.png` (same bytes, size and colour as the copy), the text stays,
// a new write of the copy and a change of the original redraw the picture, an
// ink-only picture and an ink path show, a copy of the top folder and a copy
// next to a document in a group, a copy that leaves the hub list, and the same
// on the iPad profile.
// WebKit rows, iPad Pro 11 profile over https: the picture from the https
// hub route, a tap that shows the handle, a resize by key, Hide image by tap,
// Show images from the palette, no Opened section, and a tap on a file link.
//
// WHY `ignoreHTTPSErrors` in WebKit: the same reason as
// `verify-ipad-browser.mjs`. Playwright WebKit on macOS trusts the system
// trust store only, and the test CA stays out of it.
//
// Unit 38I (Q-A 37.2) adds the link rows: a link on a picture is an attribute
// of the image, so it survives a reload, a second Chromium client, an iPad
// client, and Export Markdown. The rows also cover Add, Edit, and Remove link,
// Cmd/Ctrl+click, the Web view, Export HTML, print, a paste or a copy of a
// linked picture, and no file chip on a picture. `--link-only` runs those rows
// alone.
//
// Usage: node scripts/verify-images-browser.mjs [--skip-build] [--link-only] [--out <dir>]
// Prints one line per check and a RESULT line. Exit code 1 on a failure.
import { spawn, spawnSync } from "node:child_process"
import { mkdir, mkdtemp, readFile, rm } from "node:fs/promises"
import http from "node:http"
import { createRequire } from "node:module"
import net from "node:net"
import os from "node:os"
import path from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"
import { crc32, deflateSync } from "node:zlib"
import { chromium, devices, webkit } from "playwright"
import { createRemoteDocuments, editRoom } from "./lib/remote-documents.mjs"
import { createTestTls } from "./lib/test-tls.mjs"

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const REPO_ROOT = path.resolve(__dirname, "..")
const EDITOR_DIR = path.join(REPO_ROOT, "packages/editor")
const HUB_DIR = path.join(REPO_ROOT, "packages/hub")
const TIMEOUT_MS = 20000
const REAL_PORTS = new Set([17017, 17018])
const DEVICE = "iPad Pro 11"
const MOD = process.platform === "darwin" ? "Meta" : "Control"
const DESKTOP_ONLY_MESSAGE = "A link to a file opens in the x-editor desktop app only."

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const hubRequire = createRequire(path.join(HUB_DIR, "package.json"))
await import(pathToFileURL(hubRequire.resolve("yjs")).href)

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

// The hub URL path of a picture key: one encoded part for each folder.
const encodeKey = (key) => key.split("/").map(encodeURIComponent).join("/")

// The colour of the middle pixel of what the browser draws for `locator`.
// A screenshot of the element is decoded in the page, so the pixel is the
// decoded picture that a person sees, not the address.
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

async function newDocument(page, title) {
  const before = await roomOf(page)
  await page.getByRole("button", { name: "New document", exact: true }).click()
  await page.waitForFunction((previous) => new URL(location.href).searchParams.get("room") !== previous, before, { timeout: TIMEOUT_MS })
  await editor(page).waitFor({ timeout: TIMEOUT_MS })
  await page.locator(".x-title-input").fill(title)
  await page.locator(".x-title-input").press("Enter")
  return roomOf(page)
}

async function openRoom(page, room, { tap = false } = {}) {
  const title = page.locator(`.x-sidebar-item[data-document-id="${room}"] .x-sidebar-item-title`).first()
  await title.waitFor({ timeout: TIMEOUT_MS })
  if (tap) await title.tap()
  else await title.click()
  await page.waitForFunction((want) => new URL(location.href).searchParams.get("room") === want, room, { timeout: TIMEOUT_MS })
  await editor(page).waitFor({ timeout: TIMEOUT_MS })
}

// Replaces the whole text of the Markdown source, as a person who pastes
// Markdown in Source mode. The editor applies it after a pause of 800 ms.
async function setSourceText(page, text) {
  await page.locator('.x-view-switch-option[data-mode="source"]').click()
  await page.locator(".x-source .cm-content").waitFor({ state: "visible", timeout: 5000 })
  await page.evaluate((next) => {
    const content = document.querySelector(".x-source .cm-content")
    const view = content?.cmTile?.root?.view ?? content?.cmView?.rootView?.view ?? null
    if (!view) throw new Error("no CodeMirror view")
    view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: next } })
  }, text)
  await sleep(1500)
  await page.locator('.x-view-switch-option[data-mode="editor"]').click()
  await editor(page).waitFor({ state: "visible", timeout: 5000 })
}

async function readSourceText(page) {
  await page.locator('.x-view-switch-option[data-mode="source"]').click()
  await page.locator(".x-source .cm-content").waitFor({ state: "visible", timeout: 5000 })
  await sleep(500)
  const text = await page.evaluate(() => {
    const content = document.querySelector(".x-source .cm-content")
    const view = content?.cmTile?.root?.view ?? content?.cmView?.rootView?.view ?? null
    return view ? view.state.doc.toString() : ""
  })
  await page.locator('.x-view-switch-option[data-mode="editor"]').click()
  await editor(page).waitFor({ state: "visible", timeout: 5000 })
  return text
}

function imageFacts(page) {
  return page.evaluate(() =>
    Array.from(document.querySelectorAll("#editor-root .x-image, #editor-root .x-image-block")).map((element) => {
      const picture = element.querySelector(".x-image-picture")
      const line = element.querySelector(".x-image-hidden")
      const handle = element.querySelector(".x-image-resize")
      const shown = (node) => node instanceof HTMLElement && !node.hidden && node.getClientRects().length > 0
      return {
        legacy: element.classList.contains("x-image-block"),
        srcAttr: picture?.getAttribute("src") ?? "",
        pictureShown: shown(picture),
        naturalWidth: picture?.naturalWidth ?? 0,
        renderedWidth: Math.round(picture?.getBoundingClientRect().width ?? 0),
        styleWidth: picture?.style.width ?? "",
        lineShown: shown(line),
        lineText: line?.textContent ?? "",
        handleBox: handle ? { w: Math.round(handle.getBoundingClientRect().width), h: Math.round(handle.getBoundingClientRect().height) } : null,
      }
    }),
  )
}

// The text of Export Markdown (Mod+s). The download link and its Blob are
// caught, so no save dialog opens.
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
  await editor(page).click()
  await page.keyboard.press(`${MOD}+s`)
  const text = await waitUntil(() => page.evaluate(() => window.__xVerifyExport), 5000)
  await page.evaluate(() => {
    URL.createObjectURL = window.__xVerifyOriginals.createObjectURL
    HTMLAnchorElement.prototype.click = window.__xVerifyOriginals.click
  })
  return text ?? ""
}

async function runPalette(page, text, { tap = false } = {}) {
  if (tap) await page.locator(".x-sidebar-palette-row").tap()
  else await page.keyboard.press(`${MOD}+p`)
  await page.locator(".x-palette-backdrop:not([hidden])").waitFor({ timeout: 5000 })
  await page.locator(".x-palette-input").fill(text)
  const label = await page.locator(".x-palette-option-label").first().textContent({ timeout: 2000 }).catch(() => null)
  if (tap) await page.locator(".x-palette-option").first().tap()
  else await page.keyboard.press("Enter")
  return label
}

// The address of the link of each picture box, and the state of its Link button.
// WHY both places: the old form put the `<a>` around the box (a mark), the new
// form puts it inside the box (an attribute).
function linkFacts(page) {
  return page.evaluate(() =>
    Array.from(document.querySelectorAll("#editor-root .x-image")).map((box) => {
      const anchor = box.closest("a[href]") ?? box.querySelector("a[href]")
      return { href: anchor ? anchor.getAttribute("href") : null, pressed: box.querySelector(".x-image-link")?.getAttribute("aria-pressed") ?? null }
    }),
  )
}

const alertText = (page) => page.evaluate(() => document.querySelector(".x-app-alert-text")?.textContent ?? null)
const sectionNames = (page) => page.evaluate(() => Array.from(document.querySelectorAll("#sidebar-root .x-sidebar-section-name")).map((node) => node.textContent?.trim() ?? ""))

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
  const outDir = outIndex >= 0 && process.argv[outIndex + 1] ? path.resolve(process.argv[outIndex + 1]) : await mkdtemp(path.join(os.tmpdir(), "x-editor-images-shots-"))
  await mkdir(outDir, { recursive: true })

  const { startHub } = hubRequire("./dist/lib.js")
  const work = await mkdtemp(path.join(os.tmpdir(), "x-editor-verify-images-"))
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
    const hubHttp = `http://127.0.0.1:${hubPort}`
    preview = spawn(path.join(EDITOR_DIR, "node_modules/.bin/vite"), ["preview", "--host", "localhost", "--port", String(previewPort), "--strictPort"], { cwd: EDITOR_DIR, env: process.env, stdio: ["ignore", "pipe", "pipe"] })
    await waitForOutput(preview, new RegExp(`localhost:${previewPort}`), TIMEOUT_MS)
    const appOrigin = `http://localhost:${previewPort}`
    console.log(`Test hub ${hubUrl} and ${webOrigin} (X_EDITOR_DRIVE=0), data in ${work}. Preview ${appOrigin}/. Screenshots in ${outDir}`)

    // The image file, as the desktop app sends it to the hub.
    const png = makePng(200, 120, [200, 40, 40])
    const put = await fetch(`${hubHttp}/images/photo.png`, { method: "PUT", body: png })
    console.log(`PUT /images/photo.png -> ${put.status}`)
    // WHY a second file: Hide image keys on the document and the src, so two
    // pictures of one file hide together.
    const pngTwo = makePng(160, 90, [40, 60, 200])
    const putTwo = await fetch(`${hubHttp}/images/photo-two.png`, { method: "PUT", body: pngTwo })
    console.log(`PUT /images/photo-two.png -> ${putTwo.status}`)

    const chromiumBrowser = await chromium.launch()
    browsers.push(chromiumBrowser)
    const context = await chromiumBrowser.newContext({ viewport: { width: 1280, height: 860 }, acceptDownloads: true })
    const page = await context.newPage()
    const consoleErrors = []
    page.on("console", (message) => {
      if (message.type() === "error") consoleErrors.push(message.text())
    })
    page.on("pageerror", (error) => consoleErrors.push(String(error)))
    await page.goto(`${appOrigin}/`)
    await editor(page).waitFor({ timeout: TIMEOUT_MS })
    const synced = await connectPage(page, hubUrl)

    // Unit 38I (Q-A 37.2): the link rows. A link on a picture is an attribute of
    // the image node, so a reload, a second client, and the hub keep it.
    const runLinkRows = async () => {
      const linkLines = [
        "Intro line",
        "![alpha](images/photo.png)",
        "[![beta](images/photo-two.png)](https://example.com/beta)",
        '[<img src="images/photo.png" alt="gamma" width="150">](https://example.com/gamma)',
        "Mixed [text ![delta](images/photo-two.png)](https://example.com/delta) end",
      ]
      const linkText = `${linkLines.join("\n\n")}\n`
      const alphaLinked = "[![alpha](images/photo.png)](https://example.com/alpha)"
      const betaLinked = "[![beta](images/photo-two.png)](https://example.com/beta)"
      const gammaLinked = '[<img src="images/photo.png" alt="gamma" width="150">](https://example.com/gamma)'
      const loaded = (facts) => facts.length === 4 && facts.every((entry) => entry.pictureShown && entry.naturalWidth > 0)
      const linkRoom = await newDocument(page, "Linked pictures")
      await setSourceText(page, linkText)
      await waitUntil(async () => loaded(await imageFacts(page)), 12000)
      const openedAddresses = (target) =>
        target.evaluate(() => {
          window.__opened = []
          window.open = (...args) => {
            window.__opened.push(String(args[0]))
            return null
          }
        })
      const reloadPage = async (target) => {
        await target.reload()
        await editor(target).waitFor({ timeout: TIMEOUT_MS })
        await target.waitForFunction(() => document.querySelector(".x-connection-label")?.textContent === "Synced", undefined, { timeout: TIMEOUT_MS }).catch(() => {})
        return waitUntil(async () => {
          const found = await imageFacts(target)
          return loaded(found) ? found : null
        }, 15000)
      }
      const hrefsOf = (facts) => facts.slice(0, 3).map((entry) => entry.href)

      // 1. The file text of the parse is the same text back, byte for byte.
      const sourceBefore = await readSourceText(page)
      add(
        "Chromium: a document with a plain picture, a linked picture, a linked <img> tag, and a link with text and a picture keeps its Markdown text byte for byte",
        sourceBefore.trimEnd() === linkText.trimEnd(),
        `source ${JSON.stringify(sourceBefore)}`,
      )

      // 2. Add a link with the Link button of the bar.
      await page.locator("#editor-root .x-image").nth(0).locator(".x-image-picture").hover()
      await page.locator("#editor-root .x-image").nth(0).locator(".x-image-link").click()
      await page.locator("#editor-root .x-image").nth(0).locator(".x-image-panel-input").fill("example.com/alpha")
      await page.locator("#editor-root .x-image").nth(0).locator(".x-image-panel-input").press("Enter")
      await sleep(600)
      const sourceAdded = await readSourceText(page)
      add(
        "Chromium: the Link button on the first picture writes [![alpha](images/photo.png)](https://example.com/alpha) and the other forms stay as they were",
        sourceAdded.includes(alphaLinked) && sourceAdded.includes(betaLinked) && sourceAdded.includes(gammaLinked),
        `source ${JSON.stringify(sourceAdded)}`,
      )

      // 3. A reload of the page keeps the three links.
      const afterReload = await reloadPage(page)
      const reloadedLinks = await linkFacts(page)
      const reloadedSource = await readSourceText(page)
      await page.screenshot({ path: path.join(outDir, "38i-linked-picture-after-reload.png") })
      add(
        "Chromium: after a reload of the page the three linked pictures keep their links (the Link button is pressed) and the Markdown text holds the three forms",
        afterReload !== null &&
          JSON.stringify(hrefsOf(reloadedLinks)) === JSON.stringify(["https://example.com/alpha", "https://example.com/beta", "https://example.com/gamma"]) &&
          reloadedLinks.slice(0, 3).every((entry) => entry.pressed === "true") &&
          reloadedSource.includes(alphaLinked) &&
          reloadedSource.includes(betaLinked) &&
          reloadedSource.includes(gammaLinked),
        `links ${JSON.stringify(reloadedLinks)}, source ${JSON.stringify(reloadedSource)}`,
      )

      // 4. After the reload, a plain click selects and Cmd/Ctrl+click opens.
      await openedAddresses(page)
      const betaPicture = page.locator("#editor-root .x-image").nth(1).locator(".x-image-picture")
      await betaPicture.click()
      await sleep(200)
      const plainOpenedAfterReload = await page.evaluate(() => window.__opened.length)
      await betaPicture.click({ modifiers: [MOD] })
      await sleep(300)
      const commandOpenedAfterReload = await page.evaluate(() => window.__opened.slice())
      add(
        "Chromium: after a reload a plain click on a linked picture opens nothing and Cmd/Ctrl+click opens its address",
        plainOpenedAfterReload === 0 && JSON.stringify(commandOpenedAfterReload) === JSON.stringify(["https://example.com/beta"]) && page.url().startsWith(appOrigin),
        `plain ${plainOpenedAfterReload}, command ${JSON.stringify(commandOpenedAfterReload)}, url ${page.url()}`,
      )

      // 5. Edit link: the panel shows the address, and a new one replaces it.
      const alphaBox = page.locator("#editor-root .x-image").nth(0)
      const alphaEdited = "[![alpha](images/photo.png)](https://example.com/alpha-two)"
      const linkAddresses = ["https://example.com/alpha-two", "https://example.com/beta", "https://example.com/gamma"]
      await alphaBox.locator(".x-image-picture").hover()
      const linkButtonName = await alphaBox.locator(".x-image-link").getAttribute("aria-label")
      await alphaBox.locator(".x-image-link").click()
      const addressBefore = await alphaBox.locator(".x-image-panel-input").inputValue()
      await alphaBox.locator(".x-image-panel-input").fill("https://example.com/alpha-two")
      await alphaBox.locator(".x-image-panel-input").press("Enter")
      await sleep(600)
      const afterEdit = await reloadPage(page)
      const editedLinks = await linkFacts(page)
      const editedSource = await readSourceText(page)
      add(
        "Chromium: Edit link shows the address of the picture, a new address replaces it, and a reload keeps the new one",
        linkButtonName === "Edit the link" &&
          addressBefore === "https://example.com/alpha" &&
          afterEdit !== null &&
          JSON.stringify(hrefsOf(editedLinks)) === JSON.stringify(linkAddresses) &&
          editedSource.includes(alphaEdited) &&
          !editedSource.includes(alphaLinked),
        `button ${JSON.stringify(linkButtonName)}, field ${JSON.stringify(addressBefore)}, links ${JSON.stringify(editedLinks)}, source ${JSON.stringify(editedSource)}`,
      )

      // 6. The Web view and Export HTML put each linked picture inside its link.
      // WHY three links: the link with text and a picture is a `link` mark, and
      // a reload drops it from the picture (a known limit, unit 38I).
      await page.locator('.x-view-switch-option[data-mode="web"]').click()
      const webAnchors = () => page.evaluate(() => Array.from(document.querySelectorAll("#web-root .x-web-page a > img")).map((picture) => picture.parentElement?.getAttribute("href") ?? null))
      const webLinks = await waitUntil(async () => {
        const found = await webAnchors()
        return found.length >= 3 ? found : null
      }, 10000)
      await page.screenshot({ path: path.join(outDir, "38i-linked-picture-web-view.png") })
      const downloading = page.waitForEvent("download", { timeout: 15000 })
      await page.locator("#web-root .x-web-export").click()
      const exportedFile = path.join(work, "linked-pictures.html")
      await (await downloading).saveAs(exportedFile)
      const exportedHtml = await readFile(exportedFile, "utf-8")
      await page.locator('.x-view-switch-option[data-mode="editor"]').click()
      await editor(page).waitFor({ state: "visible", timeout: 5000 })
      const exportedLinks = linkAddresses.filter((address) => exportedHtml.includes(`<a href="${address}"><img `))
      add(
        "Chromium: the Web view and Export HTML put each linked picture inside its link",
        JSON.stringify(webLinks) === JSON.stringify(linkAddresses) && exportedLinks.length === 3,
        `web view ${JSON.stringify(webLinks)}, export HTML holds ${JSON.stringify(exportedLinks)}`,
      )

      // The print of the editor keeps the link of each picture. A PDF writes a
      // link as `/URI (address)`.
      const printed = (await page.pdf({ printBackground: true })).toString("latin1")
      const printedLinks = linkAddresses.filter((address) => printed.includes(`/URI (${address})`))
      add(
        "Chromium: the print of the document (PDF) holds a link for each linked picture",
        printedLinks.length === 3,
        `the PDF of ${printed.length} bytes holds ${JSON.stringify(printedLinks)}`,
      )

      // 7. A second client in a new browser context sees the links and exports them.
      const secondContext = await chromiumBrowser.newContext({ viewport: { width: 1280, height: 860 }, acceptDownloads: true })
      const secondPage = await secondContext.newPage()
      await secondPage.goto(`${appOrigin}/`)
      await editor(secondPage).waitFor({ timeout: TIMEOUT_MS })
      const secondSynced = await connectPage(secondPage, hubUrl)
      await openRoom(secondPage, linkRoom)
      const secondFacts = await waitUntil(async () => {
        const found = await imageFacts(secondPage)
        return loaded(found) ? found : null
      }, 15000)
      const secondLinks = await linkFacts(secondPage)
      const secondExport = await captureExport(secondPage)
      await secondPage.screenshot({ path: path.join(outDir, "38i-linked-picture-second-client.png") })
      add(
        "Chromium, second client: the same document shows the three links and Export Markdown holds the three linked forms",
        secondSynced &&
          secondFacts !== null &&
          JSON.stringify(hrefsOf(secondLinks)) === JSON.stringify(linkAddresses) &&
          secondExport.includes(alphaEdited) &&
          secondExport.includes(betaLinked) &&
          secondExport.includes(gammaLinked),
        `links ${JSON.stringify(secondLinks)}, export ${JSON.stringify(secondExport)}`,
      )

      // 8. Remove link, then a reload and the second client agree.
      await page.locator("#editor-root .x-image").nth(0).locator(".x-image-picture").hover()
      await page.locator("#editor-root .x-image").nth(0).locator(".x-image-link").click()
      const editValue = await page.locator("#editor-root .x-image").nth(0).locator(".x-image-panel-input").inputValue()
      await page.locator("#editor-root .x-image").nth(0).locator(".x-image-panel-remove").click()
      await sleep(600)
      const afterRemove = await reloadPage(page)
      const removedLinks = await linkFacts(page)
      const removedSource = await readSourceText(page)
      const secondRemoved = await waitUntil(async () => {
        const found = await linkFacts(secondPage)
        return found[0]?.href === null ? found : null
      }, 12000)
      add(
        "Chromium: Remove link on the first picture, then a reload and the second client show it plain again, and the other two links stay",
        editValue === "https://example.com/alpha-two" &&
          afterRemove !== null &&
          removedLinks[0]?.href === null &&
          removedLinks[0]?.pressed === "false" &&
          hrefsOf(removedLinks).slice(1).join(",") === "https://example.com/beta,https://example.com/gamma" &&
          removedSource.includes("![alpha](images/photo.png)") &&
          !removedSource.includes("https://example.com/alpha") &&
          secondRemoved !== null,
        `field ${JSON.stringify(editValue)}, links ${JSON.stringify(removedLinks)}, second ${JSON.stringify(secondRemoved)}, source ${JSON.stringify(removedSource)}`,
      )
      await secondContext.close()

      // 9. The iPad profile in WebKit loads the same links from the hub.
      const padBrowser = await webkit.launch()
      browsers.push(padBrowser)
      const padContext = await padBrowser.newContext({ ...devices[DEVICE], ignoreHTTPSErrors: true })
      const padPage = await padContext.newPage()
      await padPage.goto(`${webOrigin}/`, { timeout: TIMEOUT_MS })
      await padPage.waitForSelector(".milkdown .ProseMirror", { timeout: TIMEOUT_MS })
      await padPage.waitForFunction(() => document.querySelector(".x-connection-label")?.textContent === "Synced", undefined, { timeout: TIMEOUT_MS })
      await openRoom(padPage, linkRoom, { tap: true })
      const padFacts = await waitUntil(async () => {
        const found = await imageFacts(padPage)
        return loaded(found) ? found : null
      }, 15000)
      const padLinks = await linkFacts(padPage)
      await openedAddresses(padPage)
      await padPage.locator("#editor-root .x-image").nth(1).locator(".x-image-picture").tap()
      await sleep(300)
      const padOpened = await padPage.evaluate(() => window.__opened.length)
      const padSelected = await padPage.evaluate(() => document.querySelectorAll("#editor-root .x-image.ProseMirror-selectednode").length)
      const padSource = await readSourceText(padPage)
      await padPage.screenshot({ path: path.join(outDir, "38i-linked-picture-ipad.png") })
      add(
        "WebKit, \"iPad Pro 11\": the same document shows the two links that remain, a tap on a linked picture selects it and opens nothing, and the text holds the linked forms",
        padFacts !== null &&
          padLinks[0]?.href === null &&
          padLinks[1]?.href === "https://example.com/beta" &&
          padLinks[2]?.href === "https://example.com/gamma" &&
          padOpened === 0 &&
          padSelected === 1 &&
          padSource.includes(betaLinked) &&
          padSource.includes(gammaLinked),
        `links ${JSON.stringify(padLinks)}, opened ${padOpened}, selected ${padSelected}, source ${JSON.stringify(padSource)}`,
      )
      await padContext.close()

      // 10. A paste of Markdown text, a paste of `<a><img>` from a web page, and
      // a copy of a linked picture all give a link that a reload keeps. WHY
      // events with their own `DataTransfer`: the system clipboard stays as it is.
      await newDocument(page, "Pasted linked pictures")
      await setSourceText(page, "Paste here\n")
      const newLine = async () => {
        await page.keyboard.press("End")
        await page.keyboard.press("Enter")
      }
      const paste = async (type, value) => {
        await page.evaluate(
          ([dataType, dataValue]) => {
            const data = new DataTransfer()
            data.setData(dataType, dataValue)
            document.querySelector("#editor-root .milkdown .ProseMirror").dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }))
          },
          [type, value],
        )
        await sleep(500)
      }
      const pastedMarkdown = "[![pasted](images/photo.png)](notes.md)"
      const pastedHtml = "[![web](images/photo-two.png)](https://example.com/web)"
      await editor(page).locator("p").first().click()
      await newLine()
      await paste("text/plain", pastedMarkdown)
      await newLine()
      await paste("text/html", '<p><a href="https://example.com/web"><img src="images/photo-two.png" alt="web"></a></p>')
      await newLine()
      await page.locator("#editor-root .x-image").nth(0).locator(".x-image-picture").click()
      const copied = await page.evaluate(() => {
        const data = new DataTransfer()
        document.querySelector("#editor-root .milkdown .ProseMirror").dispatchEvent(new ClipboardEvent("copy", { clipboardData: data, bubbles: true, cancelable: true }))
        return data.getData("text/html")
      })
      await editor(page).locator("p").last().click()
      await page.keyboard.press("End")
      await paste("text/html", copied)
      await sleep(600)
      await page.reload()
      await editor(page).waitFor({ timeout: TIMEOUT_MS })
      const pastedFacts = await waitUntil(async () => {
        const found = await imageFacts(page)
        return found.length === 3 && found.every((entry) => entry.pictureShown && entry.naturalWidth > 0) ? found : null
      }, 15000)
      const pastedSource = await readSourceText(page)
      const countOf = (text, part) => text.split(part).length - 1
      add(
        "Chromium: a pasted Markdown link, a pasted <a><img> of a web page, and a copy of a linked picture keep their links after a reload",
        pastedFacts !== null && copied.includes('data-x-image-href="notes.md"') && countOf(pastedSource, pastedMarkdown) === 2 && countOf(pastedSource, pastedHtml) === 1,
        `images ${pastedFacts?.length}, copied ${JSON.stringify(copied)}, source ${JSON.stringify(pastedSource)}`,
      )

      // 11. A text link to a Drive file is a chip (unit 26B). The link of a
      // picture is not, although both are an `<a>` with the same address.
      const driveAddress = "https://drive.google.com/file/d/x-verify/view"
      await newDocument(page, "Drive linked picture")
      await setSourceText(page, `[report](${driveAddress})\n\n[![drive](images/photo.png)](${driveAddress})\n`)
      await waitUntil(async () => {
        const found = await imageFacts(page)
        return found.length === 1 && found[0].pictureShown && found[0].naturalWidth > 0
      }, 12000)
      const chips = await page.evaluate((address) => {
        const widthOf = (element) => Math.round(element.getBoundingClientRect().width)
        return Array.from(document.querySelectorAll(`#editor-root .milkdown a[href="${address}"]`)).map((anchor) => ({
          picture: anchor.querySelector("img") !== null,
          border: getComputedStyle(anchor).borderTopWidth,
          padding: getComputedStyle(anchor).paddingLeft,
          mark: getComputedStyle(anchor, "::before").content,
          extraWidth: anchor.querySelector("img") ? widthOf(anchor) - widthOf(anchor.querySelector("img")) : null,
        }))
      }, driveAddress)
      const textChip = chips.find((chip) => !chip.picture)
      const pictureChip = chips.find((chip) => chip.picture)
      add(
        "Chromium: a picture with a link to a Drive file has no border, padding, or mark of a file chip, and a text link to the same file stays a chip",
        chips.length === 2 &&
          textChip?.border === "1px" &&
          textChip.mark !== "none" &&
          pictureChip?.border === "0px" &&
          pictureChip.padding === "0px" &&
          pictureChip.mark === "none" &&
          pictureChip.extraWidth === 0,
        `anchors ${JSON.stringify(chips)}`,
      )
    }
    if (process.argv.includes("--link-only")) {
      await runLinkRows()
      await context.close()
      return report()
    }

    const imagesRoom = await newDocument(page, "Images")
    const markdown = ["![photo](images/photo.png)", "", '<img src="images/photo-two.png" alt="photo two" width="150">', "", "[report.pdf](/tmp/x-verify/report%20one.pdf)", ""].join("\n")
    await setSourceText(page, markdown)
    await page.locator("#editor-root .x-image-picture").nth(1).waitFor({ timeout: 10000 }).catch(() => {})
    await sleep(800)

    // 1. The picture comes from the hub route.
    const facts = await imageFacts(page)
    add(
      "Chromium: an image document shows the picture from the hub route /images/photo.png (no folder in the web build)",
      synced && put.status === 201 && facts.length === 2 && facts.every((entry) => entry.pictureShown) && facts[0].naturalWidth === 200 && facts[1].naturalWidth === 160 && facts[0].srcAttr === `${hubHttp}/images/photo.png` && facts[1].srcAttr === `${hubHttp}/images/photo-two.png`,
      `synced=${synced}, PUT ${put.status}, images ${JSON.stringify(facts)}`,
    )
    await page.screenshot({ path: path.join(outDir, "browser-images.png") })

    // 2. The two forms.
    const exported = await captureExport(page)
    add(
      "Chromium: the plain form stays ![photo](images/photo.png), the <img width=\"150\"> form shows 150 px and is written back in the same form",
      exported.includes("![photo](images/photo.png)") && exported.includes('<img src="images/photo-two.png" alt="photo two" width="150">') && facts[0].styleWidth === "" && facts[1].styleWidth === "150px" && facts[1].renderedWidth === 150,
      `export ${JSON.stringify(exported)}, widths ${JSON.stringify(facts.map((entry) => entry.styleWidth))}`,
    )

    // 3. Resize by drag.
    const second = page.locator("#editor-root .x-image").nth(1)
    await second.hover()
    const handleBox = await second.locator(".x-image-resize").boundingBox()
    if (!handleBox) throw new Error("no resize handle box")
    const startX = handleBox.x + handleBox.width / 2
    const startY = handleBox.y + handleBox.height / 2
    await page.mouse.move(startX, startY)
    await page.mouse.down()
    await page.mouse.move(startX + 50, startY, { steps: 5 })
    await page.mouse.up()
    await sleep(600)
    const afterDrag = (await imageFacts(page))[1]
    const exportDrag = await captureExport(page)
    const dragWidth = Number.parseInt(afterDrag.styleWidth, 10)
    const sourceDrag = await readSourceText(page)
    add(
      "Chromium: a drag of the corner handle sets the width, and Export Markdown and the Markdown source hold <img ... width=\"N\">",
      dragWidth > 170 && dragWidth <= 200 + 0 && exportDrag.includes(`width="${dragWidth}"`) && sourceDrag.includes(`width="${dragWidth}"`),
      `width ${dragWidth}, in export=${exportDrag.includes(`width="${dragWidth}"`)}, in source=${sourceDrag.includes(`width="${dragWidth}"`)}`,
    )

    // 4. Resize of the first image by the keyboard writes the HTML form.
    const first = page.locator("#editor-root .x-image").first()
    await first.locator(".x-image-resize").focus()
    await page.keyboard.press("ArrowLeft")
    await sleep(500)
    const exportKey = await captureExport(page)
    add(
      "Chromium: an arrow key on the handle of the plain image shrinks it by 10 px and writes <img ... width=\"190\">",
      exportKey.includes('<img src="images/photo.png" alt="photo" width="190">'),
      `export ${JSON.stringify(exportKey)}`,
    )

    // 5. Hide image and show again, file text unchanged.
    await first.hover()
    await first.locator(".x-image-hide").click({ timeout: 5000 })
    await sleep(500)
    const hiddenFacts = await imageFacts(page)
    const exportHidden = await captureExport(page)
    await page.locator("#editor-root .x-image-hidden").first().click()
    await sleep(500)
    const shownFacts = await imageFacts(page)
    add(
      'Chromium: Hide image shows the line "photo.png (hidden)" for that image only, the Markdown does not change, and a click on the line shows the picture',
      hiddenFacts[0].lineShown && hiddenFacts[0].lineText === "photo.png (hidden)" && !hiddenFacts[0].pictureShown && hiddenFacts[1].pictureShown && exportHidden === exportKey && shownFacts.every((entry) => entry.pictureShown && !entry.lineShown),
      `hidden ${JSON.stringify(hiddenFacts.map((entry) => entry.lineShown))}, export unchanged=${exportHidden === exportKey}, shown again ${JSON.stringify(shownFacts.map((entry) => entry.pictureShown))}`,
    )

    // 6. Show images from the palette.
    const labelOff = await runPalette(page, "Show images")
    await sleep(500)
    const offFacts = await imageFacts(page)
    const exportOff = await captureExport(page)
    const labelOn = await runPalette(page, "Show images")
    await sleep(500)
    const onFacts = await imageFacts(page)
    add(
      "Chromium: the palette command Show images hides every image as a line and shows them again, and the Markdown does not change",
      offFacts.every((entry) => entry.lineShown && !entry.pictureShown) && onFacts.every((entry) => entry.pictureShown && !entry.lineShown) && exportOff === exportKey,
      `palette labels ${JSON.stringify([labelOff, labelOn])}, off ${JSON.stringify(offFacts.map((entry) => entry.lineShown))}, on ${JSON.stringify(onFacts.map((entry) => entry.pictureShown))}`,
    )

    // 7. No desktop bridge.
    const bridge = await page.evaluate(() => typeof window.xEditorHostImages)
    const imagesBeforeDrop = (await imageFacts(page)).length
    await page.evaluate(() => {
      const transfer = new DataTransfer()
      transfer.items.add(new File([new Uint8Array([137, 80, 78, 71])], "dropped.png", { type: "image/png" }))
      const blocks = Array.from(document.querySelectorAll("#editor-root .ProseMirror > p"))
      const last = blocks[blocks.length - 1]
      const rect = last.getBoundingClientRect()
      last.dispatchEvent(new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer: transfer, clientX: rect.right - 6, clientY: rect.top + rect.height / 2 }))
    })
    await sleep(800)
    const dropMessage = await page.evaluate(() => document.querySelector(".x-file-transfer-status")?.textContent ?? null)
    add(
      "Chromium: the web build has no desktop bridge, so a dropped image file inserts nothing and shows a message",
      bridge === "undefined" && (await imageFacts(page)).length === imagesBeforeDrop && typeof dropMessage === "string" && dropMessage.includes("dropped.png") && dropMessage.includes("not a Markdown file"),
      `bridge type ${bridge}, images ${imagesBeforeDrop} -> ${(await imageFacts(page)).length}, message ${JSON.stringify(dropMessage)}`,
    )
    await page.locator(".x-app-alert-dismiss").click({ timeout: 1500 }).catch(() => {})

    // 8. A file link: the desktop-only message.
    const fileLink = page.locator("#editor-root a.x-file-link", { hasText: "report.pdf" }).first()
    const linkTitle = await fileLink.getAttribute("title")
    await fileLink.click({ modifiers: [MOD] })
    const linkMessage = await waitUntil(() => alertText(page), 5000)
    const urlAfter = page.url()
    add(
      "Chromium: Cmd+click on a link to a file shows that the desktop app opens it, and the page does not move",
      linkMessage === DESKTOP_ONLY_MESSAGE && linkTitle !== null && linkTitle.startsWith("/tmp/x-verify/report one.pdf") && urlAfter.includes(`room=${imagesRoom}`),
      `message ${JSON.stringify(linkMessage)}, title ${JSON.stringify(linkTitle)}, url ${urlAfter}`,
    )

    // 9. No Opened section.
    const sections = await sectionNames(page)
    add("Chromium: the sidebar has no Opened section", !sections.some((name) => name.toLowerCase().includes("opened")), `sections ${JSON.stringify(sections)}`)

    // 10. An old Crepe image block still loads.
    const legacyId = "legacy-image-doc"
    await createRemoteDocuments(hubUrl, [{ key: "legacy", id: legacyId, title: "Legacy Image", paragraphs: ["Before."], updatedAt: Date.now() }])
    await editRoom(hubUrl, legacyId, (doc, Y) => {
      const fragment = doc.getXmlFragment("prosemirror")
      const block = new Y.XmlElement("image-block")
      block.setAttribute("src", "images/photo.png")
      block.setAttribute("caption", "Old caption")
      block.setAttribute("ratio", 1)
      fragment.insert(fragment.length, [block])
    })
    await openRoom(page, legacyId)
    const legacyFacts = await waitUntil(async () => {
      const found = (await imageFacts(page)).filter((entry) => entry.legacy)
      return found.length > 0 && found[0].naturalWidth > 0 ? found : null
    }, 10000)
    add(
      "Chromium: a document with an old Crepe image block (src, caption, ratio) still shows its picture from the hub route",
      legacyFacts !== null && legacyFacts[0].srcAttr === `${hubHttp}/images/photo.png`,
      `legacy images ${JSON.stringify(legacyFacts)}`,
    )

    // 11. The origin rules of the hub routes.
    const foreignPut = await fetch(`${hubHttp}/images/evil.png`, { method: "PUT", body: png, headers: { origin: "https://evil.example" } })
    const foreignGet = await fetch(`${hubHttp}/images/photo.png`, { headers: { origin: "https://evil.example" } })
    const missing = await fetch(`${hubHttp}/images/none.png`)
    const list = await (await fetch(`${hubHttp}/images`)).json()
    add(
      "Hub routes: a foreign Origin gets 403 on PUT and GET, a missing image gets 404, and the list holds the two stored images",
      foreignPut.status === 403 && foreignGet.status === 403 && missing.status === 404 && JSON.stringify(list.images?.map((entry) => entry.name).sort()) === JSON.stringify(["photo-two.png", "photo.png"]),
      `PUT ${foreignPut.status}, GET ${foreignGet.status}, missing ${missing.status}, list ${JSON.stringify(list)}`,
    )
    // 11b. Unit 35C: a picture of a sub folder, by a relative path, from the
    // hub route `/pictures/<path>`. A later PUT of other bytes to the same
    // path shows in the open page with no reload (the page polls the hub list
    // and adds `?v=<version>` to the URL). The web build has no folder, so it
    // never reads a file of this Mac.
    const errorsBeforePictures = consoleErrors.length
    const figOne = makePng(200, 120, [30, 140, 60])
    const figTwo = makePng(120, 80, [140, 30, 120])
    const putFig = await fetch(`${hubHttp}/pictures/blog-figures/fig.png`, { method: "PUT", body: figOne })
    await newDocument(page, "Figures")
    await setSourceText(page, "![fig](blog-figures/fig.png)\n\n![out](../../outside.png)\n")
    const figFacts = await waitUntil(async () => {
      const found = await imageFacts(page)
      return found.length === 2 && found[0].naturalWidth === 200 ? found : null
    }, 12000)
    const figSrcFirst = figFacts?.[0]?.srcAttr ?? ""
    const changedAt = Date.now()
    const putFigTwo = await fetch(`${hubHttp}/pictures/blog-figures/fig.png`, { method: "PUT", body: figTwo })
    const figChanged = await waitUntil(async () => {
      const found = await imageFacts(page)
      return found.length === 2 && found[0].naturalWidth === 120 ? found : null
    }, 15000)
    const changeTook = Date.now() - changedAt
    const brokenBox = await page.evaluate(() => {
      const boxes = Array.from(document.querySelectorAll("#editor-root .x-image"))
      return boxes.map((box) => ({ broken: box.classList.contains("x-image-broken"), alt: box.querySelector(".x-image-picture")?.getAttribute("alt") ?? "" }))
    })
    const figExport = await captureExport(page)
    await page.screenshot({ path: path.join(outDir, "browser-subfolder-picture.png") })
    add(
      "Chromium: ![fig](blog-figures/fig.png) shows the picture from /pictures/blog-figures/fig.png, a new PUT to that path shows in the open page with no reload, ../../outside.png shows the broken state, and the Markdown keeps both paths",
      putFig.status === 201 &&
        putFigTwo.status === 200 &&
        figFacts !== null &&
        figSrcFirst.split("?")[0] === `${hubHttp}/pictures/blog-figures/fig.png` &&
        figChanged !== null &&
        figChanged[0].srcAttr.includes("?v=") &&
        brokenBox.length === 2 &&
        !brokenBox[0].broken &&
        brokenBox[1].broken &&
        brokenBox[1].alt.includes("../../outside.png") &&
        figExport.includes("![fig](blog-figures/fig.png)") &&
        figExport.includes("![out](../../outside.png)"),
      `PUT ${putFig.status} then ${putFigTwo.status}, first ${JSON.stringify(figFacts)}, after the change (${changeTook} ms) ${JSON.stringify(figChanged)}, boxes ${JSON.stringify(brokenBox)}, export ${JSON.stringify(figExport)}`,
    )
    const pictureForeignPut = await fetch(`${hubHttp}/pictures/blog-figures/evil.png`, { method: "PUT", body: figOne, headers: { origin: "https://evil.example" } })
    const pictureForeignGet = await fetch(`${hubHttp}/pictures/blog-figures/fig.png`, { headers: { origin: "https://evil.example" } })
    const pictureForeignList = await fetch(`${hubHttp}/pictures`, { headers: { origin: "https://evil.example" } })
    const pictureMissing = await fetch(`${hubHttp}/pictures/blog-figures/none.png`)
    // WHY a raw request: `fetch` cleans `%2e%2e` into `..` and drops the segment before the request leaves.
    const pictureEscape = await new Promise((resolve) => {
      const request = http.request({ host: "127.0.0.1", port: hubPort, method: "GET", path: "/pictures/%2e%2e/fig.png" }, (response) => {
        response.resume()
        resolve(response.statusCode ?? 0)
      })
      request.on("error", () => resolve(0))
      request.end()
    })
    const pictureList = await (await fetch(`${hubHttp}/pictures`)).json()
    add(
      "Hub routes of pictures: a foreign Origin gets 403 on PUT, GET and the list, a missing picture gets 404, a path with %2e%2e gets 404, and the list holds the one stored picture with its sha256",
      pictureForeignPut.status === 403 &&
        pictureForeignGet.status === 403 &&
        pictureForeignList.status === 403 &&
        pictureMissing.status === 404 &&
        pictureEscape === 404 &&
        pictureList.pictures?.length === 1 &&
        pictureList.pictures[0].path === "blog-figures/fig.png" &&
        /^[0-9a-f]{64}$/.test(pictureList.pictures[0].sha256),
      `PUT ${pictureForeignPut.status}, GET ${pictureForeignGet.status}, list ${pictureForeignList.status}, missing ${pictureMissing.status}, escape ${pictureEscape}, list ${JSON.stringify(pictureList)}`,
    )
    // 11c. Unit 35D (Q-A 21.2, 22.2): the root fallback. A document in a group
    // shows a picture of the top-level blog-figures/ when no file sits next to
    // the document. The real case is BLOGPOST/BlogPost-OComp.md with
    // ![](blog-figures/<name>.png). A file with the same name next to the
    // document wins, and one that appears later wins at the next poll.
    const widths = { top: 31, near: 63, nearTop: 47, laterTop: 52, laterGroup: 71 }
    const putPicture = (key, bytes) => fetch(`${hubHttp}/pictures/${key}`, { method: "PUT", body: bytes })
    const fallbackPuts = await Promise.all([
      putPicture("blog-figures/f.png", makePng(widths.top, 20, [220, 30, 30])),
      putPicture("blog-figures/near.png", makePng(widths.nearTop, 20, [30, 30, 220])),
      putPicture("Work/blog-figures/near.png", makePng(widths.near, 20, [30, 200, 30])),
      putPicture("blog-figures/later.png", makePng(widths.laterTop, 20, [200, 200, 30])),
    ])
    await runPalette(page, "New group")
    await page.locator(".x-palette-input").fill("Work")
    await page.keyboard.press("Enter")
    await sleep(500)
    await newDocument(page, "Group Post")
    const groupMarkdown = ["![f](blog-figures/f.png)", "", "![near](blog-figures/near.png)", "", "![later](blog-figures/later.png)", "", "![up](../../outside.png)", "", "![abs](/etc/leak.png)", ""].join("\n")
    await setSourceText(page, groupMarkdown)
    const widthsOf = (found) => found.slice(0, 3).map((entry) => entry.naturalWidth)
    const atTop = await waitUntil(async () => {
      const found = await imageFacts(page)
      return found.length === 5 && JSON.stringify(widthsOf(found)) === JSON.stringify([widths.top, widths.nearTop, widths.laterTop]) ? found : null
    }, 12000)
    await runPalette(page, "Move to group: Work")
    const movedAt = Date.now()
    const inGroup = await waitUntil(async () => {
      const found = await imageFacts(page)
      return found.length === 5 && JSON.stringify(widthsOf(found)) === JSON.stringify([widths.top, widths.near, widths.laterTop]) ? found : null
    }, 15000)
    const movedTook = Date.now() - movedAt
    const groupExport = await captureExport(page)
    await page.screenshot({ path: path.join(outDir, "browser-group-document-top-picture.png") })
    add(
      "Chromium: a document that moves into the group Work keeps showing the top-level f.png (from /pictures/blog-figures/f.png) within 6 s, near.png shows the file of Work/blog-figures/ because it sits next to the document, and the Markdown keeps every path as typed",
      fallbackPuts.every((response) => response.status === 201) &&
        atTop !== null &&
        inGroup !== null &&
        movedTook <= 6000 &&
        inGroup[0].srcAttr.split("?")[0] === `${hubHttp}/pictures/blog-figures/f.png` &&
        inGroup[1].srcAttr.split("?")[0] === `${hubHttp}/pictures/Work/blog-figures/near.png` &&
        inGroup[2].srcAttr.split("?")[0] === `${hubHttp}/pictures/blog-figures/later.png` &&
        groupExport.includes("![f](blog-figures/f.png)") &&
        groupExport.includes("![near](blog-figures/near.png)") &&
        groupExport.includes("![later](blog-figures/later.png)"),
      `PUT ${JSON.stringify(fallbackPuts.map((response) => response.status))}, at the top ${JSON.stringify(atTop?.map((entry) => [entry.naturalWidth, entry.srcAttr]))}, in the group after ${movedTook} ms ${JSON.stringify(inGroup?.map((entry) => [entry.naturalWidth, entry.srcAttr]))}, export ${JSON.stringify(groupExport)}`,
    )
    // A file that appears next to the document later wins at the next poll.
    const laterAt = Date.now()
    const putLaterGroup = await putPicture("Work/blog-figures/later.png", makePng(widths.laterGroup, 20, [30, 200, 200]))
    const laterWins = await waitUntil(async () => {
      const found = await imageFacts(page)
      return found.length === 5 && found[2].naturalWidth === widths.laterGroup ? found : null
    }, 15000)
    const laterTook = Date.now() - laterAt
    const brokenAfterMove = await page.evaluate(() =>
      Array.from(document.querySelectorAll("#editor-root .x-image")).map((box) => ({ broken: box.classList.contains("x-image-broken"), alt: box.querySelector(".x-image-picture")?.getAttribute("alt") ?? "" })),
    )
    add(
      "Chromium: a file that appears next to the document later wins within 8 s (later.png 52 px -> 71 px), the top files stay, and ../../outside.png and /etc/leak.png in the group stay refused with the broken state",
      putLaterGroup.status === 201 &&
        laterWins !== null &&
        laterTook <= 8000 &&
        laterWins[0].naturalWidth === widths.top &&
        laterWins[1].naturalWidth === widths.near &&
        laterWins[3].srcAttr === `${hubHttp}/pictures/refused` &&
        laterWins[4].srcAttr === `${hubHttp}/pictures/refused` &&
        brokenAfterMove.length === 5 &&
        brokenAfterMove[3].broken &&
        brokenAfterMove[4].broken &&
        !brokenAfterMove[0].broken &&
        !brokenAfterMove[2].broken,
      `PUT ${putLaterGroup.status}, shown after ${laterTook} ms ${JSON.stringify(laterWins?.map((entry) => [entry.naturalWidth, entry.srcAttr]))}, boxes ${JSON.stringify(brokenAfterMove)}`,
    )
    // 11d. Unit 38K (Q-A 19.5, 19.6, 41.4): x-pdf writes `<name> (ink).png`
    // next to `<name>.png`. x-editor shows the copy by itself in place of the
    // original, when it exists. The text of the document never changes. The
    // page learns of the copy from the 5 s poll of the hub list. The hub has no
    // delete route (35C limit), so this script removes a copy from the hub data
    // folder to prove that the picture goes back to the original.
    const inkPut = (key, bytes) => fetch(`${hubHttp}/pictures/${encodeKey(key)}`, { method: "PUT", body: bytes })
    const inkStore = path.join(work, "hub-data", "pictures")
    // E. A document in the group Work: the top-level copy shows (35D fallback),
    // and a copy next to the document wins over it.
    const giTopInk = makePng(37, 20, [200, 30, 200])
    const giNearInk = makePng(41, 20, [30, 200, 200])
    const giPuts = await Promise.all([inkPut("blog-figures/gi.png", makePng(33, 20, [30, 200, 30])), inkPut("blog-figures/gi (ink).png", giTopInk)])
    await setSourceText(page, `${groupMarkdown}![gi](blog-figures/gi.png)\n`)
    const giTopShown = await waitUntil(async () => {
      const found = await imageFacts(page)
      return found.length === 6 && found[5].naturalWidth === 37 ? found : null
    }, 12000)
    const giNearAt = Date.now()
    const giNearPut = await inkPut("Work/blog-figures/gi (ink).png", giNearInk)
    const giNearShown = await waitUntil(async () => {
      const found = await imageFacts(page)
      return found.length === 6 && found[5].naturalWidth === 41 ? found : null
    }, 15000)
    const giNearTook = Date.now() - giNearAt
    const giExport = await captureExport(page)
    add(
      "Chromium: a document in the group Work with ![gi](blog-figures/gi.png) shows the top-level ink copy (blog-figures/gi (ink).png), a copy next to the document (Work/blog-figures/gi (ink).png) wins within 8 s, and the Markdown keeps the path as typed",
      giPuts.every((response) => response.status === 201) &&
        giNearPut.status === 201 &&
        giTopShown !== null &&
        giTopShown[5].srcAttr.split("?")[0] === `${hubHttp}/pictures/blog-figures/gi%20(ink).png` &&
        giNearShown !== null &&
        giNearTook <= 8000 &&
        giNearShown[5].srcAttr.split("?")[0] === `${hubHttp}/pictures/Work/blog-figures/gi%20(ink).png` &&
        giExport.includes("![gi](blog-figures/gi.png)") &&
        !giExport.includes("(ink)"),
      `PUT ${JSON.stringify(giPuts.map((response) => response.status))} ${giNearPut.status}, top ${JSON.stringify(giTopShown?.[5])}, near after ${giNearTook} ms ${JSON.stringify(giNearShown?.[5])}, export has ink text ${giExport.includes("(ink)")}`,
    )
    // A to D. A top-level document with four pictures.
    const inkRoom = await newDocument(page, "Ink figures")
    const inkPng = {
      orig: makePng(64, 40, [200, 40, 40]),
      solo: makePng(72, 44, [40, 200, 40]),
      direct: makePng(80, 48, [200, 200, 40]),
      first: makePng(88, 56, [40, 60, 220]),
      second: makePng(96, 60, [220, 40, 200]),
      changed: makePng(50, 30, [120, 120, 120]),
    }
    const inkBase = await Promise.all([inkPut("ink-figures/fig.png", inkPng.orig), inkPut("ink-figures/solo (ink).png", inkPng.solo), inkPut("ink-figures/direct (ink).png", inkPng.direct)])
    await setSourceText(page, ["![fig](ink-figures/fig.png)", "", "![solo](ink-figures/solo.png)", "", "![direct](<ink-figures/direct (ink).png>)", ""].join("\n"))
    const inkBefore = await waitUntil(async () => {
      const found = await imageFacts(page)
      return found.length === 3 && found[0].naturalWidth === 64 && found[1].naturalWidth === 72 && found[2].naturalWidth === 80 ? found : null
    }, 12000)
    const inkSourceBefore = await readSourceText(page)
    const inkFigure = page.locator("#editor-root .x-image").nth(0)
    const inkClassBefore = await inkFigure.evaluate((node) => node.className)
    await page.screenshot({ path: path.join(outDir, "browser-ink-before-copy.png") })
    const inkAt = Date.now()
    const inkFirstPut = await inkPut("ink-figures/fig (ink).png", inkPng.first)
    const inkShown = await waitUntil(async () => {
      const found = await imageFacts(page)
      return found.length === 3 && found[0].naturalWidth === 88 ? found : null
    }, 15000)
    const inkTook = Date.now() - inkAt
    const inkSrc = inkShown?.[0]?.srcAttr ?? ""
    const inkServed = inkSrc ? Buffer.from(await (await fetch(inkSrc)).arrayBuffer()) : Buffer.alloc(0)
    const inkPixel = inkShown ? await pixelOfElement(page, inkFigure.locator(".x-image-picture")) : null
    const inkSourceAfter = await readSourceText(page)
    const inkClassAfter = await inkFigure.evaluate((node) => node.className)
    const inkExport = await captureExport(page)
    await page.screenshot({ path: path.join(outDir, "browser-ink-after-copy.png") })
    const closeTo = (pixel, color) => pixel !== null && pixel.every((value, index) => Math.abs(value - color[index]) <= 3)
    add(
      "Chromium: ![fig](ink-figures/fig.png) shows the original until the copy fig (ink).png reaches the hub, then shows the copy by itself within 8 s (same bytes, size and colour as the copy), with no mark, an ink-only picture shows, an ink path shows as itself, and the Markdown source and the export keep every path",
      inkBase.every((response) => response.status === 201) &&
        inkFirstPut.status === 201 &&
        inkBefore !== null &&
        inkBefore[0].srcAttr.split("?")[0] === `${hubHttp}/pictures/ink-figures/fig.png` &&
        inkShown !== null &&
        inkTook <= 8000 &&
        inkSrc.split("?")[0] === `${hubHttp}/pictures/ink-figures/fig%20(ink).png` &&
        /\?v=[0-9a-f]{12}_[0-9a-f]{12}$/.test(inkSrc) &&
        inkServed.equals(inkPng.first) &&
        closeTo(inkPixel, [40, 60, 220]) &&
        inkClassBefore === inkClassAfter &&
        inkShown[1].srcAttr.split("?")[0] === `${hubHttp}/pictures/ink-figures/solo%20(ink).png` &&
        inkShown[2].srcAttr.split("?")[0] === `${hubHttp}/pictures/ink-figures/direct%20(ink).png` &&
        inkSourceAfter === inkSourceBefore &&
        inkSourceAfter.includes("![fig](ink-figures/fig.png)") &&
        inkSourceAfter.includes("![solo](ink-figures/solo.png)") &&
        inkExport.includes("![fig](ink-figures/fig.png)") &&
        inkExport.includes("![solo](ink-figures/solo.png)"),
      `PUT ${JSON.stringify(inkBase.map((response) => response.status))} ${inkFirstPut.status}, before ${JSON.stringify(inkBefore?.map((entry) => [entry.naturalWidth, entry.srcAttr]))}, copy shown after ${inkTook} ms ${JSON.stringify(inkShown?.map((entry) => [entry.naturalWidth, entry.srcAttr]))}, served bytes equal the copy ${inkServed.equals(inkPng.first)}, pixel ${JSON.stringify(inkPixel)}, class same ${inkClassBefore === inkClassAfter}, source same ${inkSourceAfter === inkSourceBefore}, export ${JSON.stringify(inkExport)}`,
    )
    // A new write of the copy redraws the picture with no reload. A change of
    // the original changes the address too, and the copy keeps winning.
    const inkSecondAt = Date.now()
    const inkSecondPut = await inkPut("ink-figures/fig (ink).png", inkPng.second)
    const inkRedrawn = await waitUntil(async () => {
      const found = await imageFacts(page)
      return found.length === 3 && found[0].naturalWidth === 96 ? found : null
    }, 15000)
    const inkSecondTook = Date.now() - inkSecondAt
    const inkSecondSrc = inkRedrawn?.[0]?.srcAttr ?? ""
    const inkSecondPixel = inkRedrawn ? await pixelOfElement(page, inkFigure.locator(".x-image-picture")) : null
    const inkOriginalPut = await inkPut("ink-figures/fig.png", inkPng.changed)
    const inkTokenMoved = await waitUntil(async () => {
      const found = await imageFacts(page)
      return found.length === 3 && found[0].srcAttr !== inkSecondSrc ? found : null
    }, 15000)
    add(
      "Chromium: a new write of the copy redraws the picture within 8 s with no reload, and a change of the original changes the address (the token holds both files) while the copy keeps winning",
      inkSecondPut.status === 200 &&
        inkRedrawn !== null &&
        inkSecondTook <= 8000 &&
        inkSecondSrc !== inkSrc &&
        closeTo(inkSecondPixel, [220, 40, 200]) &&
        inkOriginalPut.status === 200 &&
        inkTokenMoved !== null &&
        inkTokenMoved[0].srcAttr.split("?")[0] === `${hubHttp}/pictures/ink-figures/fig%20(ink).png` &&
        inkTokenMoved[0].naturalWidth === 96,
      `copy PUT ${inkSecondPut.status}, redrawn after ${inkSecondTook} ms ${JSON.stringify(inkRedrawn?.[0])}, pixel ${JSON.stringify(inkSecondPixel)}, original PUT ${inkOriginalPut.status}, address then ${JSON.stringify(inkTokenMoved?.[0])}`,
    )
    // The copy goes from the hub: the picture goes back to the original. The
    // product has no delete route, so the script removes the file.
    await rm(path.join(inkStore, "ink-figures", "fig (ink).png"), { force: true })
    const inkGone = await waitUntil(async () => {
      const found = await imageFacts(page)
      return found.length === 3 && found[0].naturalWidth === 50 ? found : null
    }, 15000)
    const inkGonePixel = inkGone ? await pixelOfElement(page, inkFigure.locator(".x-image-picture")) : null
    await page.screenshot({ path: path.join(outDir, "browser-ink-copy-gone.png") })
    add(
      "Chromium: when the copy leaves the hub list, the picture shows the original again within 8 s (address, size and colour of the original)",
      inkGone !== null && inkGone[0].srcAttr.split("?")[0] === `${hubHttp}/pictures/ink-figures/fig.png` && closeTo(inkGonePixel, [120, 120, 120]),
      `after ${JSON.stringify(inkGone?.[0])}, pixel ${JSON.stringify(inkGonePixel)}`,
    )

    // Unit 36B: caption, alt text, full screen, alignment, link and the image menu.
    await newDocument(page, "Image menu")
    const menuLines = [
      "Intro line",
      '![photo](images/photo.png "My caption")',
      '<img src="images/photo-two.png" alt="photo two" width="150" title="Two caption">',
      "![plain](images/photo.png)",
      "![third](images/photo.png)",
      "![fourth](images/photo-two.png)",
    ]
    await setSourceText(page, `${menuLines.join("\n\n")}\n`)
    const boxOf = (index) => page.locator("#editor-root .x-image").nth(index)
    const pictureOf = (index) => boxOf(index).locator(".x-image-picture")
    const hoverImage = (index) => pictureOf(index).hover()
    const menuShown = await waitUntil(async () => {
      const found = await imageFacts(page)
      return found.length === 5 && found.every((entry) => entry.pictureShown && entry.naturalWidth > 0) ? found : null
    }, 12000)
    const captionFacts = () =>
      page.evaluate(() =>
        Array.from(document.querySelectorAll("#editor-root .x-image")).map((box) => {
          const picture = box.querySelector(".x-image-picture").getBoundingClientRect()
          const caption = box.querySelector(".x-image-caption")
          const field = caption.getBoundingClientRect()
          return {
            value: caption.value,
            emptyClass: caption.classList.contains("x-image-caption-empty"),
            below: field.top >= picture.bottom - 1 && field.width > 0,
            pictureWidth: Math.round(picture.width),
          }
        }),
      )
    const firstCaptions = await captionFacts()
    await page.screenshot({ path: path.join(outDir, "browser-caption.png") })
    add(
      "Chromium: a title in the Markdown shows as a caption under the picture, in the plain form and in the <img width> form, and a picture with no title has an empty caption",
      menuShown !== null &&
        firstCaptions.length === 5 &&
        firstCaptions[0].value === "My caption" &&
        firstCaptions[0].below &&
        firstCaptions[1].value === "Two caption" &&
        firstCaptions[1].below &&
        firstCaptions[1].pictureWidth === 150 &&
        firstCaptions.slice(2).every((entry) => entry.value === "" && entry.emptyClass),
      `captions ${JSON.stringify(firstCaptions)}`,
    )

    // Edit the captions: click under a picture, type, Enter.
    await hoverImage(2)
    const plainBox = await pictureOf(2).boundingBox()
    await page.mouse.click(plainBox.x + plainBox.width / 2, plainBox.y + plainBox.height + 8)
    const captionFocused = await page.evaluate(() => document.activeElement?.classList.contains("x-image-caption") ?? false)
    await page.keyboard.type("New cap")
    await page.keyboard.press("Enter")
    await sleep(300)
    // WHY the move: the bar of the hovered picture sits above it and covers the
    // caption of the picture before it, so the mouse leaves the hovered picture first.
    await page.mouse.move(2, 2)
    await boxOf(1).locator(".x-image-caption").click()
    await page.keyboard.press(`${MOD}+a`)
    await page.keyboard.type("Edited")
    await page.keyboard.press("Enter")
    await sleep(300)
    await page.mouse.move(2, 2)
    await boxOf(0).locator(".x-image-caption").click()
    await page.keyboard.press(`${MOD}+a`)
    await page.keyboard.press("Backspace")
    await page.keyboard.press("Enter")
    await sleep(300)
    const captionSource = await readSourceText(page)
    const expectedCaptionLines = [...menuLines]
    expectedCaptionLines[1] = "![photo](images/photo.png)"
    expectedCaptionLines[2] = '<img src="images/photo-two.png" alt="photo two" width="150" title="Edited">'
    expectedCaptionLines[3] = '![plain](images/photo.png "New cap")'
    add(
      "Chromium: a click under a picture edits the caption (Enter saves) and writes it as the title in both forms, an empty caption removes the title, and no other line changes",
      captionFocused && captionSource.trim() === expectedCaptionLines.join("\n\n"),
      `focused ${captionFocused}, source ${JSON.stringify(captionSource)}`,
    )

    // Alt text from the image bar.
    await hoverImage(3)
    await boxOf(3).locator(".x-image-alt").click()
    const altBefore = await boxOf(3).locator(".x-image-panel-input").inputValue()
    await boxOf(3).locator(".x-image-panel-input").fill("Third picture")
    await page.screenshot({ path: path.join(outDir, "browser-alt-panel.png") })
    await boxOf(3).locator(".x-image-panel-save").click()
    await sleep(300)
    await hoverImage(3)
    await boxOf(3).locator(".x-image-alt").click()
    await boxOf(3).locator(".x-image-panel-input").fill("zzz")
    await boxOf(3).locator(".x-image-panel-input").press("Escape")
    await sleep(200)
    const panelOpenAfterEscape = await boxOf(3).locator(".x-image-panel").isVisible()
    const altSource = await readSourceText(page)
    add(
      "Chromium: the Alt button opens a field with the current alt text, Save writes the new alt text, and Esc closes the field with no change",
      altBefore === "third" && !panelOpenAfterEscape && altSource.includes("![Third picture](images/photo.png)") && !altSource.includes("zzz"),
      `alt before ${JSON.stringify(altBefore)}, panel open after Esc ${panelOpenAfterEscape}, source ${JSON.stringify(altSource)}`,
    )

    // Full screen: a double click opens it, Esc and a click close it.
    const viewerFacts = () =>
      page.evaluate(() => {
        const viewer = document.querySelector(".x-image-viewer")
        if (!viewer) return null
        const picture = viewer.querySelector(".x-image-viewer-picture")
        const rect = picture.getBoundingClientRect()
        return {
          role: viewer.getAttribute("role"),
          modal: viewer.getAttribute("aria-modal"),
          src: picture.getAttribute("src"),
          caption: viewer.querySelector(".x-image-viewer-caption")?.textContent ?? "",
          width: Math.round(rect.width),
        }
      })
    const pictureSrc = (index) => pictureOf(index).getAttribute("src")
    await pictureOf(1).dblclick()
    await page.locator(".x-image-viewer").waitFor({ timeout: 3000 })
    const viewerDouble = await viewerFacts()
    await page.screenshot({ path: path.join(outDir, "browser-full-screen.png") })
    await page.keyboard.press("Escape")
    await sleep(200)
    const closedByEscape = (await page.locator(".x-image-viewer").count()) === 0
    await hoverImage(4)
    await boxOf(4).locator(".x-image-full").click()
    await page.locator(".x-image-viewer").waitFor({ timeout: 3000 })
    const viewerButton = await viewerFacts()
    await page.mouse.click(8, 8)
    await sleep(200)
    const closedByClick = (await page.locator(".x-image-viewer").count()) === 0
    add(
      "Chromium: a double click on a picture and the Full screen button open the picture large with its caption, Esc and a click close it, and the Markdown does not change",
      viewerDouble !== null &&
        viewerDouble.role === "dialog" &&
        viewerDouble.modal === "true" &&
        viewerDouble.src === (await pictureSrc(1)) &&
        viewerDouble.caption === "Edited" &&
        viewerDouble.width > 150 &&
        closedByEscape &&
        viewerButton !== null &&
        viewerButton.src === (await pictureSrc(4)) &&
        closedByClick &&
        (await readSourceText(page)) === altSource,
      `double click ${JSON.stringify(viewerDouble)}, closed by Esc ${closedByEscape}, button ${JSON.stringify(viewerButton)}, closed by click ${closedByClick}`,
    )

    // Alignment: left, center, right, and a second press clears it.
    const alignFacts = (index) =>
      page.evaluate((at) => {
        const box = document.querySelectorAll("#editor-root .x-image")[at]
        const holder = box.parentElement.getBoundingClientRect()
        const picture = box.querySelector(".x-image-picture").getBoundingClientRect()
        return {
          attr: box.getAttribute("data-align") ?? "",
          leftGap: Math.round(picture.left - holder.left),
          rightGap: Math.round(holder.right - picture.right),
          pressed: Array.from(box.querySelectorAll(".x-image-align")).filter((button) => button.getAttribute("aria-pressed") === "true").map((button) => button.getAttribute("aria-label")),
        }
      }, index)
    const pressAlign = async (index, side) => {
      await hoverImage(index)
      await boxOf(index).locator(`.x-image-align-${side}`).click()
      await sleep(300)
    }
    await pressAlign(4, "center")
    const centered = await alignFacts(4)
    const centerSource = await readSourceText(page)
    await page.screenshot({ path: path.join(outDir, "browser-align-center.png") })
    await pressAlign(4, "right")
    const rightAligned = await alignFacts(4)
    await pressAlign(4, "left")
    const leftAligned = await alignFacts(4)
    await pressAlign(4, "left")
    const cleared = await alignFacts(4)
    await pressAlign(1, "center")
    const alignedCaption = await alignFacts(1)
    const alignedSource = await readSourceText(page)
    add(
      "Chromium: alignment buttons write <img src alt width title align=\"left|center|right\"> in this order, place the picture, and a second press on the same button goes back to the plain form",
      centered.attr === "center" &&
        Math.abs(centered.leftGap - centered.rightGap) <= 2 &&
        centered.pressed.length === 1 &&
        centerSource.includes('<img src="images/photo-two.png" alt="fourth" align="center">') &&
        rightAligned.attr === "right" &&
        rightAligned.rightGap <= 1 &&
        leftAligned.attr === "left" &&
        leftAligned.leftGap <= 1 &&
        cleared.attr === "" &&
        cleared.pressed.length === 0 &&
        alignedCaption.attr === "center" &&
        alignedSource.includes('<img src="images/photo-two.png" alt="photo two" width="150" title="Edited" align="center">') &&
        alignedSource.includes("![fourth](images/photo-two.png)"),
      `center ${JSON.stringify(centered)}, right ${JSON.stringify(rightAligned)}, left ${JSON.stringify(leftAligned)}, cleared ${JSON.stringify(cleared)}, caption image ${JSON.stringify(alignedCaption)}, source ${JSON.stringify(alignedSource)}`,
    )

    // Link on a picture: add, plain click selects, Cmd+click opens, remove.
    await page.evaluate(() => {
      window.__opened = []
      window.open = (...args) => {
        window.__opened.push(String(args[0]))
        return null
      }
    })
    await hoverImage(4)
    await boxOf(4).locator(".x-image-link").click()
    await boxOf(4).locator(".x-image-panel-input").fill("example.com/page")
    await boxOf(4).locator(".x-image-panel-input").press("Enter")
    await sleep(500)
    const linkSource = await readSourceText(page)
    await pictureOf(4).click()
    await sleep(200)
    const plainOpened = await page.evaluate(() => window.__opened.length)
    const selectedByClick = await page.evaluate(() => document.querySelectorAll("#editor-root .x-image.ProseMirror-selectednode").length)
    await pictureOf(4).click({ modifiers: [MOD] })
    await sleep(300)
    const commandOpened = await page.evaluate(() => window.__opened.slice())
    await page.screenshot({ path: path.join(outDir, "browser-link.png") })
    await hoverImage(4)
    await boxOf(4).locator(".x-image-link").click()
    const linkValue = await boxOf(4).locator(".x-image-panel-input").inputValue()
    await boxOf(4).locator(".x-image-panel-remove").click()
    await sleep(500)
    const urlAfterBar = page.url()
    const unlinkedSource = await readSourceText(page)
    add(
      "Chromium: Link on a picture writes [![alt](src)](url), a plain click only selects, Cmd/Ctrl+click opens the address, Edit shows it, and Remove link restores the plain image",
      linkSource.includes("[![fourth](images/photo-two.png)](https://example.com/page)") &&
        plainOpened === 0 &&
        selectedByClick === 1 &&
        JSON.stringify(commandOpened) === JSON.stringify(["https://example.com/page"]) &&
        linkValue === "https://example.com/page" &&
        urlAfterBar.startsWith(appOrigin) &&
        unlinkedSource.includes("![fourth](images/photo-two.png)") &&
        !unlinkedSource.includes("example.com"),
      `page url ${urlAfterBar}, link source ${JSON.stringify(linkSource)}, plain click opened ${plainOpened}, selected ${selectedByClick}, Cmd click opened ${JSON.stringify(commandOpened)}, field ${JSON.stringify(linkValue)}, after remove ${JSON.stringify(unlinkedSource)}`,
    )

    // The More menu in a browser has no row that needs the desktop app.
    await hoverImage(3)
    await boxOf(3).locator(".x-image-more").click()
    const menuActions = await boxOf(3).locator(".x-image-menu-item").evaluateAll((items) => items.map((item) => item.getAttribute("data-action")))
    await page.screenshot({ path: path.join(outDir, "browser-image-menu.png") })
    await page.keyboard.press("Escape")
    add(
      "Chromium: the More menu of a browser lists no Show in Finder, Replace or Crop row (they need the desktop app)",
      !menuActions.includes("show") && !menuActions.includes("replace") && !menuActions.includes("crop"),
      `menu rows ${JSON.stringify(menuActions)}`,
    )

    // Print: the bar and the full screen layer never print, the caption and the alignment do.
    await pictureOf(1).dblclick()
    await page.locator(".x-image-viewer").waitFor({ timeout: 3000 })
    await page.emulateMedia({ media: "print" })
    const printFacts = await page.evaluate(() => {
      const display = (selector) => {
        const element = document.querySelector(selector)
        return element ? getComputedStyle(element).display : "missing"
      }
      const box = document.querySelectorAll("#editor-root .x-image")[1]
      const caption = box.querySelector(".x-image-caption")
      return {
        bar: display("#editor-root .x-image-bar"),
        handle: display("#editor-root .x-image-resize"),
        viewer: display(".x-image-viewer"),
        caption: getComputedStyle(caption).display,
        captionValue: caption.value,
        captionOpacity: getComputedStyle(caption).opacity,
        align: box.getAttribute("data-align"),
        margin: getComputedStyle(box).marginLeft,
      }
    })
    await page.emulateMedia({ media: "screen" })
    await page.keyboard.press("Escape")
    add(
      "Chromium print media: the image bar, the resize handle and the full screen layer are hidden, the caption stays visible, and the alignment holds",
      printFacts.bar === "none" &&
        printFacts.handle === "none" &&
        printFacts.viewer === "none" &&
        printFacts.caption !== "none" &&
        printFacts.captionValue === "Edited" &&
        printFacts.captionOpacity === "1" &&
        printFacts.align === "center" &&
        printFacts.margin !== "0px",
      `print ${JSON.stringify(printFacts)}`,
    )

    // WHY the split: the refused path asks the hub for /pictures/refused, and
    // the 404 of that image is the one console error that this unit expects.
    const knownPictureErrors = consoleErrors.slice(errorsBeforePictures).filter((text) => text.includes("404"))
    const otherConsoleErrors = [...consoleErrors.slice(0, errorsBeforePictures), ...consoleErrors.slice(errorsBeforePictures).filter((text) => !text.includes("404"))]
    add(
      "Chromium: no console error, except the 404 of the picture that the page refuses to resolve",
      otherConsoleErrors.length === 0,
      `errors ${JSON.stringify(otherConsoleErrors.slice(0, 5))}, known picture 404 entries ${knownPictureErrors.length}`,
    )
    // WHY after the console row: the reloads of the link rows close sockets.
    await runLinkRows()
    await context.close()

    // 12. The iPad web app over https in WebKit.
    const webkitBrowser = await webkit.launch()
    browsers.push(webkitBrowser)
    const ipad = await webkitBrowser.newContext({ ...devices[DEVICE], ignoreHTTPSErrors: true })
    const ipadPage = await ipad.newPage()
    const ipadErrors = []
    ipadPage.on("console", (message) => {
      if (message.type() === "error") ipadErrors.push(`${message.text()} ${message.location().url ?? ""}`)
    })
    ipadPage.on("response", (response) => {
      if (response.status() >= 400) ipadErrors.push(`${response.status()} ${response.url()}`)
    })
    const ipadPopups = []
    ipad.on("page", (opened) => {
      if (opened !== ipadPage) ipadPopups.push(opened.url())
    })
    await ipadPage.goto(`${webOrigin}/`, { timeout: TIMEOUT_MS })
    await ipadPage.waitForSelector(".milkdown .ProseMirror", { timeout: TIMEOUT_MS })
    await ipadPage.waitForFunction(() => document.querySelector(".x-connection-label")?.textContent === "Synced", undefined, { timeout: TIMEOUT_MS })
    await openRoom(ipadPage, imagesRoom, { tap: true })
    const ipadFacts = await waitUntil(async () => {
      const found = await imageFacts(ipadPage)
      return found.length === 2 && found[0].naturalWidth === 200 && found[1].naturalWidth === 160 ? found : null
    }, 12000)
    add(
      "WebKit, \"iPad Pro 11\" over https: the image document loads both pictures from the https hub route of the page",
      ipadFacts !== null && ipadFacts[0].srcAttr === `${webOrigin}/images/photo.png` && ipadFacts[1].srcAttr === `${webOrigin}/images/photo-two.png`,
      `images ${JSON.stringify(ipadFacts)}`,
    )
    await ipadPage.screenshot({ path: path.join(outDir, "ipad-webkit-images.png") })

    // A tap on the image selects it and shows the handle.
    await ipadPage.locator("#editor-root .x-image-picture").first().tap()
    await sleep(500)
    const handleOpacity = await ipadPage.evaluate(() => {
      const handle = document.querySelector("#editor-root .x-image .x-image-resize")
      return handle ? { opacity: getComputedStyle(handle).opacity, touchAction: getComputedStyle(handle).touchAction, w: Math.round(handle.getBoundingClientRect().width), h: Math.round(handle.getBoundingClientRect().height) } : null
    })
    await ipadPage.screenshot({ path: path.join(outDir, "ipad-webkit-handle.png") })
    add(
      "WebKit: a tap on an image shows the resize handle (24 px square, touch-action none)",
      handleOpacity !== null && handleOpacity.opacity === "1" && handleOpacity.touchAction === "none" && handleOpacity.w >= 24 && handleOpacity.h >= 24,
      `handle ${JSON.stringify(handleOpacity)}`,
    )

    // Resize by key, then read the source.
    await ipadPage.locator("#editor-root .x-image-resize").first().focus()
    await ipadPage.keyboard.press("ArrowLeft")
    await sleep(500)
    const ipadSource = await readSourceText(ipadPage)
    add(
      "WebKit: an arrow key on the handle of the first image (190 px from the Chromium step) writes <img ... width=\"180\"> in the Markdown source",
      ipadSource.includes('<img src="images/photo.png" alt="photo" width="180">'),
      `source ${JSON.stringify(ipadSource)}`,
    )

    // Hide image by tap.
    await ipadPage.locator("#editor-root .x-image-picture").first().tap()
    await sleep(300)
    await ipadPage.locator("#editor-root .x-image-hide").first().tap({ timeout: 5000 })
    await sleep(500)
    const ipadHidden = await imageFacts(ipadPage)
    await ipadPage.screenshot({ path: path.join(outDir, "ipad-webkit-hidden.png") })
    await ipadPage.locator("#editor-root .x-image-hidden").first().tap()
    await sleep(500)
    const ipadShown = await imageFacts(ipadPage)
    add(
      "WebKit: Hide image by tap shows the line, and a tap on the line shows the picture",
      ipadHidden[0].lineShown && ipadHidden[0].lineText === "photo.png (hidden)" && ipadShown.every((entry) => entry.pictureShown),
      `hidden ${JSON.stringify(ipadHidden.map((entry) => entry.lineShown))}, shown ${JSON.stringify(ipadShown.map((entry) => entry.pictureShown))}`,
    )

    // Show images from the palette row with a tap.
    const ipadLabel = await runPalette(ipadPage, "Show images", { tap: true })
    await sleep(500)
    const ipadOff = await imageFacts(ipadPage)
    await runPalette(ipadPage, "Show images", { tap: true })
    await sleep(500)
    const ipadOn = await imageFacts(ipadPage)
    add(
      "WebKit: the palette command Show images (from the palette row, by tap) turns all images off and on",
      ipadOff.every((entry) => entry.lineShown) && ipadOn.every((entry) => entry.pictureShown),
      `label ${JSON.stringify(ipadLabel)}, off ${JSON.stringify(ipadOff.map((entry) => entry.lineShown))}, on ${JSON.stringify(ipadOn.map((entry) => entry.pictureShown))}`,
    )

    // No Opened section, no bridge, a tap on a file link leaves the page where it is.
    const ipadSections = await sectionNames(ipadPage)
    const ipadBridge = await ipadPage.evaluate(() => typeof window.xEditorHostImages)
    const ipadUrlBefore = ipadPage.url()
    await ipadPage.locator("#editor-root a.x-file-link").first().tap()
    await sleep(800)
    add(
      "WebKit: no Opened section, no desktop bridge, and a tap on a file link opens no page and no tab",
      !ipadSections.some((name) => name.toLowerCase().includes("opened")) && ipadBridge === "undefined" && ipadPage.url() === ipadUrlBefore && ipadPopups.length === 0,
      `sections ${JSON.stringify(ipadSections)}, bridge ${ipadBridge}, url same=${ipadPage.url() === ipadUrlBefore}, popups ${JSON.stringify(ipadPopups)}`,
    )
    // Unit 36B on the iPad: tap the picture, then use the bar with taps only.
    const ipadBox = ipadPage.locator("#editor-root .x-image").first()
    await ipadBox.locator(".x-image-picture").tap()
    await sleep(400)
    const ipadBar = await ipadPage.evaluate(() => {
      const bar = document.querySelector("#editor-root .x-image .x-image-bar")
      const full = bar?.querySelector(".x-image-full")
      const rect = full?.getBoundingClientRect()
      return bar && rect ? { opacity: getComputedStyle(bar).opacity, pointer: getComputedStyle(bar).pointerEvents, fullHeight: Math.round(rect.height), fullWidth: Math.round(rect.width) } : null
    })
    await ipadBox.locator(".x-image-full").tap()
    await ipadPage.locator(".x-image-viewer").waitFor({ timeout: 3000 })
    const ipadViewer = await ipadPage.evaluate(() => {
      const picture = document.querySelector(".x-image-viewer-picture")
      return picture ? { src: picture.getAttribute("src"), width: Math.round(picture.getBoundingClientRect().width) } : null
    })
    await ipadPage.screenshot({ path: path.join(outDir, "ipad-webkit-full-screen.png") })
    await ipadPage.locator(".x-image-viewer").tap({ position: { x: 6, y: 6 } })
    await sleep(300)
    const ipadViewerClosed = (await ipadPage.locator(".x-image-viewer").count()) === 0
    add(
      "WebKit: a tap on a picture shows the image bar (buttons at least 24 px high), the Full screen button opens the picture large, and a tap closes it",
      ipadBar !== null &&
        ipadBar.opacity === "1" &&
        ipadBar.pointer === "auto" &&
        ipadBar.fullHeight >= 24 &&
        ipadViewer !== null &&
        ipadViewer.src === `${webOrigin}/images/photo.png` &&
        ipadViewerClosed,
      `bar ${JSON.stringify(ipadBar)}, viewer ${JSON.stringify(ipadViewer)}, closed ${ipadViewerClosed}`,
    )

    // Copy image: the page writes one image/png item to the clipboard of the browser.
    await ipadPage.evaluate(() => {
      window.__clipboardWrites = []
      const record = async (items) => {
        const item = items[0]
        const blob = await item.getType("image/png")
        window.__clipboardWrites.push({ types: Array.from(item.types), size: blob.size, type: blob.type })
      }
      Object.defineProperty(navigator.clipboard, "write", { configurable: true, value: record })
    })
    await ipadBox.locator(".x-image-picture").tap()
    await ipadBox.locator(".x-image-more").tap()
    const ipadMenuActions = await ipadBox.locator(".x-image-menu-item").evaluateAll((items) => items.map((item) => item.getAttribute("data-action")))
    await ipadPage.screenshot({ path: path.join(outDir, "ipad-webkit-image-menu.png") })
    await ipadBox.locator('.x-image-menu-item[data-action="copy"]').tap()
    const copied = await waitUntil(() => ipadPage.evaluate(() => (window.__clipboardWrites.length > 0 ? window.__clipboardWrites : null)), 6000)
    const copyNotice = await waitUntil(() => alertText(ipadPage).then((text) => (text && text.includes("Copied the image") ? text : null)), 4000)
    add(
      "WebKit: the More menu has only Copy image (no Show in Finder, Replace or Crop), and Copy image writes one image/png item with bytes and says Copied the image",
      JSON.stringify(ipadMenuActions) === JSON.stringify(["copy"]) &&
        copied !== null &&
        copied.length === 1 &&
        copied[0].types.length === 1 &&
        copied[0].types[0] === "image/png" &&
        copied[0].size > 0 &&
        copyNotice !== null,
      `menu rows ${JSON.stringify(ipadMenuActions)}, clipboard ${JSON.stringify(copied)}, notice ${JSON.stringify(copyNotice)}`,
    )

    // Alignment and caption with taps, then the Markdown.
    await ipadBox.locator(".x-image-picture").tap()
    await ipadBox.locator(".x-image-align-center").tap()
    await sleep(400)
    const ipadAligned = await readSourceText(ipadPage)
    await ipadBox.locator(".x-image-picture").tap()
    await ipadBox.locator(".x-image-align-center").tap()
    await sleep(400)
    const ipadCleared = await readSourceText(ipadPage)
    // WHY the first tap: an empty caption takes taps only while its picture is selected.
    await ipadBox.locator(".x-image-picture").tap()
    await ipadBox.locator(".x-image-caption").tap()
    await ipadPage.keyboard.type("iPad caption")
    await ipadPage.keyboard.press("Enter")
    await sleep(400)
    const ipadCaptioned = await readSourceText(ipadPage)
    await ipadPage.screenshot({ path: path.join(outDir, "ipad-webkit-caption.png") })
    add(
      "WebKit: a tap on Align center writes align=\"center\" in the <img> tag, a second tap clears it, and a caption typed under the picture is written as title=\"iPad caption\"",
      ipadAligned.includes('<img src="images/photo.png" alt="photo" width="180" align="center">') &&
        ipadCleared.includes('<img src="images/photo.png" alt="photo" width="180">') &&
        ipadCaptioned.includes('<img src="images/photo.png" alt="photo" width="180" title="iPad caption">'),
      `aligned ${JSON.stringify(ipadAligned)}, cleared ${JSON.stringify(ipadCleared)}, captioned ${JSON.stringify(ipadCaptioned)}`,
    )

    // Unit 38K: the iPad loads the ink copy from the https hub route, and a new
    // write of the copy redraws within the 5 s hub poll. The page bytes are
    // read in the page, because the test certificate stays out of Node.
    const ipadInkPut = await inkPut("ink-figures/fig (ink).png", inkPng.first)
    await openRoom(ipadPage, inkRoom, { tap: true })
    const ipadInk = await waitUntil(async () => {
      const found = await imageFacts(ipadPage)
      return found.length === 3 && found[0].naturalWidth === 88 ? found : null
    }, 15000)
    await ipadPage.screenshot({ path: path.join(outDir, "ipad-webkit-ink-copy.png") })
    const ipadInkAt = Date.now()
    const ipadInkSecondPut = await inkPut("ink-figures/fig (ink).png", inkPng.second)
    const ipadInkRedrawn = await waitUntil(async () => {
      const found = await imageFacts(ipadPage)
      return found.length === 3 && found[0].naturalWidth === 96 ? found : null
    }, 15000)
    const ipadInkTook = Date.now() - ipadInkAt
    const ipadInkSrc = ipadInkRedrawn?.[0]?.srcAttr ?? ""
    const ipadInkBytes = ipadInkSrc
      ? await ipadPage.evaluate(async (url) => {
          const bytes = new Uint8Array(await (await fetch(url)).arrayBuffer())
          let text = ""
          for (const value of bytes) text += String.fromCharCode(value)
          return btoa(text)
        }, ipadInkSrc)
      : ""
    await ipadPage.screenshot({ path: path.join(outDir, "ipad-webkit-ink-copy-redrawn.png") })
    add(
      "WebKit, \"iPad Pro 11\" over https: the document with ![fig](ink-figures/fig.png) shows the ink copy from the https hub route, a new write of the copy redraws within 8 s (same bytes as the copy), and the ink-only and ink-path pictures show",
      ipadInkPut.status === 201 &&
        ipadInkSecondPut.status === 200 &&
        ipadInk !== null &&
        ipadInk[0].srcAttr.split("?")[0] === `${webOrigin}/pictures/ink-figures/fig%20(ink).png` &&
        ipadInk[1].naturalWidth === 72 &&
        ipadInk[2].naturalWidth === 80 &&
        ipadInkRedrawn !== null &&
        ipadInkTook <= 8000 &&
        ipadInkBytes === inkPng.second.toString("base64"),
      `PUT ${ipadInkPut.status} ${ipadInkSecondPut.status}, first ${JSON.stringify(ipadInk?.map((entry) => [entry.naturalWidth, entry.srcAttr]))}, redrawn after ${ipadInkTook} ms ${JSON.stringify(ipadInkRedrawn?.[0])}, bytes equal the copy ${ipadInkBytes === inkPng.second.toString("base64")}`,
    )

    // WHY the filter: a hub listener that has no Files routes answers 404 to
    // `/files/status`, as in `verify-links-browser.mjs`. Nothing else may fail.
    // Unit 35C: the page starts on the newest document, "Figures". Its refused
    // path ../../outside.png asks for /pictures/refused, and the hub answers 404.
    // Unit 38K: the ink-only picture solo.png has no original on the hub. The
    // page asks for the original once, until the first answer of the hub list
    // tells that only the copy exists, and then it shows the copy.
    const otherIpadErrors = ipadErrors.filter((text) => !text.includes("/files/status") && !text.includes("/pictures/refused") && !text.includes("/pictures/ink-figures/solo.png"))
    add("WebKit: no console error and no failed request, except the known 404 of /files/status of a listener with no Files routes, the 404 of the refused picture path, and the one 404 of the original of the ink-only picture before the hub list answers", otherIpadErrors.length === 0, `errors ${JSON.stringify(otherIpadErrors.slice(0, 5))}, known 404 entries ${ipadErrors.length - otherIpadErrors.length}`)
  } finally {
    for (const browser of browsers) await browser.close().catch(() => {})
    await stop(preview)
    await hub?.close().catch(() => {})
    tls.remove()
    await rm(work, { recursive: true, force: true })
  }
  return report()
}

function report() {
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
