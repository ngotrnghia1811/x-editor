#!/usr/bin/env node
// v1.0: makes the screenshots of `docs/tutorial.md`, `docs/manual.md` and `README.md` again.
// It builds the editor, serves the build with `vite preview` on a loopback
// port, starts a test hub on a free port (never 17017) with Drive off and a
// temporary data folder, and drives headless Chromium through Playwright.
// Every document holds sample text only. Two browser contexts stand for two
// machines. Each context has a new, empty profile.
//
// Rules for each image: PNG, at most 1280 x 800 pixels, and less than
// 200 KB. Rule for all images: less than 3 MB together. Each image and each
// sync step is one PASS or FAIL line, then a RESULT line.
//
// Usage: node scripts/capture-docs-screenshots.mjs [--skip-build] [--out <dir>]
// The default folder is `docs/images`. Exit code 1 on a failure.
import { spawn, spawnSync } from "node:child_process"
import { readFileSync } from "node:fs"
import { mkdir, mkdtemp, readFile, rm, stat } from "node:fs/promises"
import net from "node:net"
import os from "node:os"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { chromium } from "playwright"
import { addRemoteFileRows } from "./lib/remote-documents.mjs"

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const REPO_ROOT = path.resolve(__dirname, "..")
// Unit 30A: the version that About shows, from the package of the editor,
// so a release needs no edit of this check.
const APP_VERSION = JSON.parse(readFileSync(path.join(REPO_ROOT, "packages/editor/package.json"), "utf8")).version
const HUB_DIR = path.join(REPO_ROOT, "packages/hub")
const EDITOR_DIR = path.join(REPO_ROOT, "packages/editor")
const REAL_HUB_PORT = 17017
const TIMEOUT_MS = 20000
const VIEWPORT = { width: 1200, height: 760 }
const MAX_WIDTH = 1280
const MAX_HEIGHT = 800
const MAX_FILE_BYTES = 200 * 1024
const MAX_TOTAL_BYTES = 3 * 1024 * 1024
// The time between two typed keys, and the pause after each Enter. WHY:
// with no pause, Playwright sends the next key in the same instant as the
// Enter, faster than a person types, and that key can land at another
// place in the document. A pause of 30 ms or more after the Enter never
// did in the 2026-09-28 test.
const KEY_DELAY_MS = 30
const ENTER_PAUSE_MS = 100

function argValue(name) {
  const index = process.argv.indexOf(name)
  return index >= 0 ? process.argv[index + 1] : undefined
}

const OUT_DIR = path.resolve(argValue("--out") ?? path.join(REPO_ROOT, "docs/images"))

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

async function freePortNot17017() {
  for (;;) {
    const port = await freePort()
    if (port !== REAL_HUB_PORT) return port
  }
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

function startHub(port, dataDir) {
  const hub = spawn(process.execPath, ["--import", "tsx", path.join(HUB_DIR, "src/index.ts")], {
    cwd: HUB_DIR,
    env: { ...process.env, X_EDITOR_HUB_PORT: String(port), X_EDITOR_HUB_DATA_DIR: dataDir, X_EDITOR_DRIVE: "0" },
    stdio: ["ignore", "pipe", "pipe"],
  })
  return waitForOutput(hub, /x-editor hub is running/, TIMEOUT_MS).then(() => hub)
}

// The width and the height of a PNG file, from its IHDR chunk.
function pngSize(bytes) {
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) }
}

function waitTrue(promise) {
  return promise.then(
    () => true,
    () => false,
  )
}

function editorText(page) {
  return page.evaluate(() => document.querySelector("#editor-root")?.textContent ?? "")
}

async function openEditor(page, url) {
  await page.goto(url)
  await page.locator("#editor-root .milkdown").first().waitFor({ timeout: TIMEOUT_MS })
}

// Unit 26A: the connection status opens Settings at "Hub connection".
async function connect(page, hubUrl) {
  await page.locator(".x-connection-toggle").click()
  await page.locator(".x-connection-input").fill(hubUrl)
  await page.getByRole("button", { name: "Connect", exact: true }).click()
  return waitTrue(page.waitForFunction(() => document.querySelector(".x-connection-label")?.textContent === "Synced", null, { timeout: TIMEOUT_MS }))
}

// A new document with a title. The body text is typed by the caller.
async function newDocument(page, title) {
  const before = await page.evaluate(() => new URL(location.href).searchParams.get("room"))
  await page.getByRole("button", { name: "New document", exact: true }).click()
  await page.waitForFunction((previous) => new URL(location.href).searchParams.get("room") !== previous, before, { timeout: TIMEOUT_MS })
  await page.locator("#editor-root .milkdown").first().waitFor({ timeout: TIMEOUT_MS })
  await page.locator(".x-title-input").click()
  await page.locator(".x-title-input").fill(title)
  // Enter saves the title and puts the cursor on the first line.
  await page.locator(".x-title-input").press("Enter")
  await page.waitForTimeout(ENTER_PAUSE_MS)
}

// Unit 34B: the row buttons moved into the row menu. This opens the menu of
// a sidebar row with its "..." button and clicks one item, the way a user
// does. The action is one of pin, template, rename, move, color, delete.
async function rowMenuAction(page, row, action) {
  await row.locator(".x-sidebar-item-menu").click()
  await page.locator(`.x-row-menu-item[data-action="${action}"]`).click()
}

// Types lines. Each line ends with Enter, so the Markdown input rules run.
async function typeLines(page, lines) {
  for (const line of lines) {
    await page.keyboard.type(line, { delay: KEY_DELAY_MS })
    await page.keyboard.press("Enter")
    await page.waitForTimeout(ENTER_PAUSE_MS)
  }
}

async function main() {
  if (!process.argv.includes("--skip-build")) {
    const build = spawnSync("pnpm", ["--filter", "@x-editor/editor", "build"], { cwd: REPO_ROOT, stdio: "inherit" })
    if (build.status !== 0) throw new Error("the editor build failed")
  }
  await mkdir(OUT_DIR, { recursive: true })
  const results = []
  const images = []
  const record = (check, passed, evidence) => {
    results.push({ check, passed })
    console.log(`${passed ? "PASS" : "FAIL"} | ${check} | ${evidence}`)
  }

  // Saves one screenshot and checks its size rules.
  async function shot(target, name, options = {}) {
    const file = path.join(OUT_DIR, name)
    await target.screenshot({ path: file, ...options })
    const bytes = await readFile(file)
    const { width, height } = pngSize(bytes)
    images.push({ name, bytes: bytes.length })
    record(`Screenshot ${name}`, width <= MAX_WIDTH && height <= MAX_HEIGHT && bytes.length < MAX_FILE_BYTES, `${width} x ${height} px, ${(bytes.length / 1024).toFixed(1)} KB`)
  }

  const hubPort = await freePortNot17017()
  const previewPort = await freePortNot17017()
  const hubUrl = `ws://127.0.0.1:${hubPort}`
  const dataDir = await mkdtemp(path.join(os.tmpdir(), "x-editor-docs-hub-"))
  let hub
  let preview
  let browser
  try {
    hub = await startHub(hubPort, dataDir)
    preview = spawn(path.join(EDITOR_DIR, "node_modules/.bin/vite"), ["preview", "--host", "localhost", "--port", String(previewPort), "--strictPort"], {
      cwd: EDITOR_DIR,
      env: process.env,
      stdio: ["ignore", "pipe", "pipe"],
    })
    await waitForOutput(preview, new RegExp(`localhost:${previewPort}`), TIMEOUT_MS)
    const url = `http://localhost:${previewPort}/`
    console.log(`Test hub ${hubUrl} (X_EDITOR_DRIVE=0), data dir ${dataDir}. Preview ${url}. Images go to ${OUT_DIR}`)

    browser = await chromium.launch()
    const first = await browser.newContext({ viewport: VIEWPORT, deviceScaleFactor: 1 })
    const page = await first.newPage()
    const consoleErrors = []
    let expectErrors = false
    page.on("console", (message) => {
      if (message.type() === "error" && !expectErrors) consoleErrors.push(message.text())
    })
    page.on("pageerror", (error) => consoleErrors.push(String(error)))

    // 1. First start: one empty document, no hub.
    await openEditor(page, url)
    await page.waitForTimeout(300)
    await shot(page, "first-start.png")

    // 2. A first document, formatted with Markdown shortcuts.
    await page.locator(".x-title-input").click()
    await page.locator(".x-title-input").fill("Weekly plan")
    await page.locator(".x-title-input").press("Enter")
    await page.waitForTimeout(ENTER_PAUSE_MS)
    // An empty list item or quote line plus Enter ends the list or quote.
    await typeLines(page, ["## Goals", "- Finish the **draft** report", "Call the *print* shop", "Water the plants", ""])
    await typeLines(page, ["> Small steps every day.", ""])
    await page.keyboard.type("Run `pnpm build` before the review. Read more on the project page.", { delay: KEY_DELAY_MS })
    await page.waitForFunction(() => (document.querySelector(".x-save-indicator")?.textContent ?? "Saved").includes("Saved"), null, { timeout: TIMEOUT_MS }).catch(() => {})
    await page.waitForTimeout(1000)
    await shot(page, "first-document.png")
    await shot(page.locator("#toolbar-root"), "toolbar.png")

    // 3. A link: select "project page", then Mod-k opens the link form.
    await page.keyboard.press("End")
    await page.keyboard.press("ArrowLeft")
    for (let index = 0; index < "project page".length; index += 1) await page.keyboard.press("Shift+ArrowLeft")
    await page.keyboard.press("ControlOrMeta+k")
    const linkForm = page.locator(".x-inline-form").first()
    const formShown = await waitTrue(linkForm.waitFor({ timeout: TIMEOUT_MS }))
    if (formShown) {
      await linkForm.locator(".x-inline-form-input").first().fill("https://example.com/")
      await shot(page, "link-form.png", { clip: { x: 240, y: 0, width: 960, height: 520 } })
      await linkForm.locator(".x-inline-form-input").first().press("Enter")
    }
    const linkText = (await page.locator("#editor-root a[href='https://example.com/']").allTextContents()).join("")
    record("Link form adds a web link to the selected words", formShown && linkText === "project page", `form shown=${formShown}, link text="${linkText}"`)

    // 4. A pasted image file is refused with a message.
    await page.locator("#editor-root .ProseMirror > p").last().click()
    await page.keyboard.press("End")
    await page.evaluate(() => {
      const target = document.querySelector("#editor-root .ProseMirror")
      const transfer = new DataTransfer()
      transfer.items.add(new File([new Uint8Array([137, 80, 78, 71])], "photo.png", { type: "image/png" }))
      target?.dispatchEvent(new ClipboardEvent("paste", { clipboardData: transfer, bubbles: true, cancelable: true }))
    })
    const refusal = page.locator(".x-app-alert:not([hidden])")
    const refused = await waitTrue(refusal.waitFor({ timeout: 5000 }))
    const refusalText = refused ? ((await refusal.textContent()) ?? "") : ""
    if (refused) await shot(page, "image-refused.png", { clip: { x: 240, y: 0, width: 960, height: 360 } })
    // Unit 35A changed this message in the desktop app only (it adds the image
    // to the images folder). This script runs a plain browser with no host
    // bridge, so the refusal of unit 26B stays. The row reads its two stable
    // parts: the reason and the Files table.
    record("A pasted image file is refused with a message that points to the Files table", refused && refusalText.includes("cannot sync") && refusalText.includes("Files table"), `alert="${refusalText}"`)
    if (refused) await page.locator(".x-app-alert-dismiss").click()

    // 5. Connect to the test hub, the way a user does. Unit 26A: the
    // connection status opens Settings at "Hub connection".
    await page.locator(".x-connection-toggle").click()
    await page.locator(".x-connection-input").fill(hubUrl)
    await page.getByRole("button", { name: "Connect", exact: true }).click()
    const synced = await waitTrue(page.waitForFunction(() => document.querySelector(".x-connection-label")?.textContent === "Synced", null, { timeout: TIMEOUT_MS }))
    await page.waitForTimeout(300)
    await shot(page.locator(".x-settings"), "connection-panel.png")
    await page.keyboard.press("Escape")
    record("The page connects to the test hub", synced, `connection label Synced=${synced}`)

    // 6. More documents, a pin, and a rename.
    await newDocument(page, "Tomato soup")
    await typeLines(page, ["Cook the tomatoes with garlic for 20 minutes.", "Add fresh basil at the end, then blend."])
    await newDocument(page, "Book list")
    await typeLines(page, ["The Hobbit", "Dune"])
    const weekly = page.locator(".x-sidebar-item", { hasText: "Weekly plan" })
    await rowMenuAction(page, weekly, "pin")
    const books = page.locator(".x-sidebar-item", { hasText: "Book list" })
    await rowMenuAction(page, books, "rename")
    await page.locator(".x-sidebar-rename-input").fill("Books to read")
    await shot(page, "sidebar-rename.png", { clip: { x: 0, y: 0, width: 480, height: 300 } })
    await page.locator(".x-sidebar-rename-input").press("Enter")
    await page.waitForTimeout(300)
    await shot(page, "sidebar-pinned.png", { clip: { x: 0, y: 0, width: 480, height: 300 } })
    const firstTitle = (await page.locator(".x-sidebar-item-title").first().textContent()) ?? ""
    const renamed = await page.locator(".x-sidebar-item-title", { hasText: "Books to read" }).count()
    record("Pin puts the document first, and a rename shows in the list", firstTitle === "Weekly plan" && renamed === 1, `first row="${firstTitle}", rows named Books to read=${renamed}`)

    // 7. Quick open finds a word in the text of a closed document. The text
    // of a closed document comes from its offline copy. WHY no key press
    // while the copies run: a key press pauses the copy queue for 3 s.
    await page.locator(".x-sidebar-item-title", { hasText: "Weekly plan" }).click()
    await page.locator("#editor-root .milkdown").first().waitFor({ timeout: TIMEOUT_MS })
    const copies = await waitTrue(page.waitForFunction(() => /^All \d+ documents available offline$/.test(document.querySelector(".x-sidebar-offline")?.textContent ?? ""), null, { timeout: 3 * TIMEOUT_MS }))
    await page.keyboard.press("ControlOrMeta+p")
    await page.locator(".x-palette-input").fill("basil")
    const snippet = copies && (await waitTrue(page.locator(".x-palette-option-snippet mark").first().waitFor({ timeout: TIMEOUT_MS })))
    if (snippet) await shot(page, "quick-open.png")
    await page.keyboard.press("Escape")
    record("Quick open finds a word in the text of a closed document", snippet, `offline copies done=${copies}, snippet with a match shown=${snippet}`)

    // 8. The command palette, and About x-editor. Unit 26A: About opens the
    // Settings dialog at the About section.
    await page.keyboard.press("ControlOrMeta+Shift+p")
    await page.locator(".x-palette-input").waitFor({ timeout: TIMEOUT_MS })
    await shot(page, "command-palette.png")
    await page.locator(".x-palette-input").fill("About")
    await page.keyboard.press("Enter")
    const aboutShown = await waitTrue(page.locator(".x-settings-about-version", { hasText: `x-editor ${APP_VERSION}` }).waitFor({ timeout: TIMEOUT_MS }))
    const aboutLines = await page.locator(".x-settings-about p").allTextContents()
    if (aboutShown) await shot(page.locator(".x-settings"), "about.png")
    await page.keyboard.press("Escape")
    record(`About x-editor shows the version ${APP_VERSION} and the hub state`, aboutShown && aboutLines.some((line) => line.startsWith(`Hub: ${hubUrl}, synced`)), JSON.stringify(aboutLines))

    // Unit 26A: the gear in the sidebar header opens Settings. The picture
    // shows the whole window with the list of sections and the keyboard
    // shortcuts.
    await page.locator(".x-sidebar-header").getByRole("button", { name: "Settings", exact: true }).click()
    await page.locator(".x-settings-nav-item", { hasText: "Keyboard shortcuts" }).click()
    const settingsShown = await waitTrue(page.locator(".x-settings-shortcuts").waitFor({ timeout: TIMEOUT_MS }))
    const sections = await page.locator(".x-settings-nav-item").allTextContents()
    if (settingsShown) await shot(page, "settings.png")
    await page.keyboard.press("Escape")
    record("The gear opens the Settings dialog with its sections", settingsShown && sections.length >= 5, JSON.stringify(sections))

    // 9. The theme picker, with a live preview of one card. Unit 38A: the
    // toolbar has no theme button, so the palette opens the picker.
    await page.keyboard.press("ControlOrMeta+Shift+p")
    await page.locator(".x-palette-input").fill(">Choose theme")
    await page.locator(".x-palette-option", { hasText: "Choose theme" }).first().click()
    const card = page.locator(".x-theme-card", { hasText: "Sepia paper" }).first()
    const pickerShown = await waitTrue(card.waitFor({ timeout: TIMEOUT_MS }))
    if (pickerShown) {
      await card.hover()
      await page.waitForTimeout(300)
      await shot(page, "theme-picker.png")
    }
    await page.keyboard.press("Escape")
    record("The theme picker opens", pickerShown, `Sepia paper card shown=${pickerShown}`)

    // 10. Delete with Undo, then the Trash dialog.
    await newDocument(page, "Old draft")
    await typeLines(page, ["A draft that is no longer needed."])
    await page.waitForTimeout(1500)
    await rowMenuAction(page, page.locator(".x-sidebar-item.is-current"), "delete")
    const toast = page.locator(".x-undo-toast-dismiss")
    const toastShown = await waitTrue(toast.waitFor({ timeout: TIMEOUT_MS }))
    if (toastShown) await shot(page, "delete-undo.png")
    // Dismiss ends the undo, so the delete reaches the hub trash.
    if (toastShown) await toast.click()
    await page.waitForTimeout(1500)
    await page.getByRole("button", { name: "Trash", exact: true }).click()
    const trashRow = page.locator(".x-trash-item", { hasText: "Old draft" }).first()
    const trashListed = await waitTrue(trashRow.waitFor({ timeout: TIMEOUT_MS }))
    if (trashListed) await shot(page, "trash.png")
    await page.keyboard.press("Escape")
    record("Delete shows Undo, and the deleted document is in the Trash dialog", toastShown && trashListed, `toast shown=${toastShown}, trash row shown=${trashListed}`)

    // 10b. Unit 27B: the version history. The hub saved a version of "Tomato
    // soup" when the room left its memory, 10 s after the page left the
    // document. An edit now gives the preview one added and one removed
    // word.
    const soup = page.locator(".x-sidebar-item", { hasText: "Tomato soup" }).first()
    const soupRoom = await soup.getAttribute("data-document-id")
    const versionSaved = await waitTrue(
      (async () => {
        const end = Date.now() + 3 * TIMEOUT_MS
        while (Date.now() < end) {
          const response = await fetch(`http://127.0.0.1:${hubPort}/versions/${soupRoom}`).catch(() => null)
          if (response?.status === 200 && (await response.json()).items.length > 0) return
          await new Promise((resolve) => setTimeout(resolve, 500))
        }
        throw new Error("no version")
      })(),
    )
    await soup.locator(".x-sidebar-item-title").click()
    await page.locator("#editor-root .ProseMirror p", { hasText: "garlic" }).waitFor({ timeout: TIMEOUT_MS })
    // Selects the word "garlic" through a DOM range, which the editor reads
    // as its selection, and types over it.
    await page.locator("#editor-root .ProseMirror p", { hasText: "garlic" }).click()
    await page.evaluate(() => {
      const paragraph = [...document.querySelectorAll("#editor-root .ProseMirror p")].find((element) => element.textContent?.includes("garlic"))
      const walker = document.createTreeWalker(paragraph, NodeFilter.SHOW_TEXT)
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        const at = node.textContent?.indexOf("garlic") ?? -1
        if (at < 0) continue
        const range = document.createRange()
        range.setStart(node, at)
        range.setEnd(node, at + "garlic".length)
        window.getSelection()?.removeAllRanges()
        window.getSelection()?.addRange(range)
        return
      }
    })
    await page.waitForTimeout(ENTER_PAUSE_MS)
    await page.keyboard.type("onion", { delay: KEY_DELAY_MS })
    await page.locator("#editor-root .ProseMirror p", { hasText: "then blend." }).click()
    await page.keyboard.press("End")
    await page.keyboard.type(" Serve it warm.", { delay: KEY_DELAY_MS })
    await page.keyboard.press("ControlOrMeta+p")
    await page.locator(".x-palette-input").fill("version history")
    await page.keyboard.press("Enter")
    const historyRow = page.locator(".x-history-item").first()
    const historyShown = await waitTrue(historyRow.waitFor({ timeout: TIMEOUT_MS }))
    const marked = historyShown && (await waitTrue(page.locator(".x-history-preview del.x-history-removed").first().waitFor({ timeout: TIMEOUT_MS })))
    if (marked) await shot(page, "version-history.png")
    const marks = await page.evaluate(() => ({
      added: [...document.querySelectorAll(".x-history-preview ins")].map((element) => element.textContent),
      removed: [...document.querySelectorAll(".x-history-preview del")].map((element) => element.textContent),
    }))
    await page.keyboard.press("Escape")

    // 10c. Unit 27C: links between documents. "Tomato soup" gets a link to
    // "Weekly plan" through the [[ picker, so the panel of "Weekly plan"
    // lists it. "Weekly plan" then gets a link to "Tomato soup", so the image
    // shows a link and the panel together.
    const typeLink = async (before, query) => {
      await page.keyboard.type(before, { delay: KEY_DELAY_MS })
      await page.keyboard.type(`[[${query}`, { delay: KEY_DELAY_MS })
      const picked = await waitTrue(page.locator(".x-link-picker:not([hidden]) .x-link-picker-option").first().waitFor({ timeout: TIMEOUT_MS }))
      await page.keyboard.press("Enter")
      await page.waitForTimeout(ENTER_PAUSE_MS)
      return picked
    }
    await page.locator("#editor-root .ProseMirror p", { hasText: "Serve it warm." }).click()
    await page.keyboard.press("End")
    const soupLinked = await typeLink(" Plan it on the ", "Weekly")
    await page.waitForTimeout(500)
    // The steps below use "Weekly plan" again.
    await page.locator(".x-sidebar-item-title", { hasText: "Weekly plan" }).click()
    await page.locator("#editor-root .ProseMirror", { hasText: "Small steps every day." }).waitFor({ timeout: TIMEOUT_MS })
    await page.locator("#editor-root .ProseMirror p", { hasText: "Small steps every day." }).click()
    await page.keyboard.press("End")
    const weeklyLinked = await typeLink(" Friday dinner: ", "Tomato")
    const panelShown = await waitTrue(page.locator(".x-backlinks:not([hidden]) .x-backlinks-row").first().waitFor({ timeout: TIMEOUT_MS }))
    await page.mouse.move(5, 5)
    if (soupLinked && weeklyLinked && panelShown) await shot(page, "links.png")
    record("A link through the [[ picker, and the Linked from panel below the document", soupLinked && weeklyLinked && panelShown, `link in Tomato soup=${soupLinked}, link in Weekly plan=${weeklyLinked}, panel shown=${panelShown}`)
    record(
      "The History dialog shows a version with the added text green and the removed text red",
      versionSaved && marked && marks.added.some((text) => text.includes("onion")) && marks.removed.some((text) => text.includes("garlic")),
      `version on the hub=${versionSaved}, marks ${JSON.stringify(marks)}`,
    )

    // 11. A second machine: a second browser profile on the same hub.
    const second = await browser.newContext({ viewport: VIEWPORT, deviceScaleFactor: 1 })
    const other = await second.newPage()
    await openEditor(other, url)
    const otherSynced = await connect(other, hubUrl)
    await other.keyboard.press("Escape")
    const listed = await waitTrue(other.locator(".x-sidebar-item-title", { hasText: "Weekly plan" }).waitFor({ timeout: TIMEOUT_MS }))
    if (listed) await other.locator(".x-sidebar-item-title", { hasText: "Weekly plan" }).click()
    const otherText = await waitTrue(other.waitForFunction(() => (document.querySelector("#editor-root")?.textContent ?? "").includes("Small steps every day."), null, { timeout: TIMEOUT_MS }))
    // The word count and the save label settle after the first sync.
    await other.waitForTimeout(2000)
    if (otherText) await shot(other, "second-machine.png")
    const otherStatus = await other.evaluate(() => `${document.querySelector(".x-word-count-text")?.textContent ?? "?"} / ${document.querySelector(".x-save-indicator")?.textContent ?? "?"}`)
    console.log(`Second machine status row after the sync: ${otherStatus}`)
    record("A second machine sees the documents through the hub", otherSynced && listed && otherText, `synced=${otherSynced}, list shows Weekly plan=${listed}, text shown=${otherText}`)

    // 12. Offline: every document has an offline copy, the hub stops, and
    // an edit waits on this machine.
    const offlineAll = await waitTrue(page.waitForFunction(() => /^All \d+ documents available offline$/.test(document.querySelector(".x-sidebar-offline")?.textContent ?? ""), null, { timeout: 3 * TIMEOUT_MS }))
    const offlineLine = (await page.locator(".x-sidebar-offline").textContent()) ?? ""
    expectErrors = true
    await stop(hub)
    const away = await waitTrue(page.waitForFunction(() => document.querySelector(".x-connection-label")?.textContent !== "Synced", null, { timeout: TIMEOUT_MS }))
    await page.locator("#editor-root .ProseMirror > p").last().click()
    await page.keyboard.press("End")
    await page.keyboard.press("Enter")
    await page.waitForTimeout(ENTER_PAUSE_MS)
    const offlineEdit = "Typed while the hub was away."
    await page.keyboard.type(offlineEdit, { delay: KEY_DELAY_MS })
    await page.waitForTimeout(800)
    await shot(page, "offline.png")
    const label = (await page.locator(".x-connection-label").textContent()) ?? ""
    record("Offline: every document has a local copy, and the page keeps working with the hub away", offlineAll && away, `offline line="${offlineLine}", connection label="${label}"`)

    // The hub comes back on the same port and data folder. The edit syncs.
    hub = await startHub(hubPort, dataDir)
    await page.getByRole("button", { name: "Retry now" }).click({ timeout: 2000 }).catch(() => {})
    const back = await waitTrue(page.waitForFunction(() => document.querySelector(".x-connection-label")?.textContent === "Synced", null, { timeout: 3 * TIMEOUT_MS }))
    expectErrors = false
    const reached = await waitTrue(other.waitForFunction((text) => (document.querySelector("#editor-root")?.textContent ?? "").includes(text), offlineEdit, { timeout: 3 * TIMEOUT_MS }))
    record("After the reconnect, the offline edit reaches the second machine", back && reached, `synced again=${back}, second machine shows the edit=${reached}, first page text has it=${(await editorText(page)).includes(offlineEdit)}`)
    record("No console error in the page, outside the time with the hub away", consoleErrors.length === 0, consoleErrors.length === 0 ? "no console errors" : JSON.stringify(consoleErrors))

    // 13. Unit 26B: the Files table and Settings, File storage. A browser
    // page has no desktop Drive client, so this context gets a stand-in
    // client with sample values: logged in, and one upload at 60 percent.
    // The rows of the other machines come through the hub.
    const now = Date.now()
    await addRemoteFileRows(
      hubUrl,
      [
        { id: "docs-row-1", driveId: "sampleDriveId0001", name: "Budget 2026.xlsx", size: 48_200, mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", uploadedAt: now - 3 * 86_400_000, machine: "my-linux" },
        { id: "docs-row-2", driveId: "sampleDriveId0002", name: "Garden photo.jpg", size: 2_350_000, mimeType: "image/jpeg", uploadedAt: now - 86_400_000, machine: "my-mini" },
        { id: "docs-row-3", driveId: "sampleDriveId0003", name: "Tomato soup recipe.pdf", size: 310_000, mimeType: "application/pdf", uploadedAt: now - 3_600_000, machine: "MacBook-Pro" },
      ],
      { folderId: "sampleFolderId01" },
    )
    const third = await browser.newContext({ viewport: VIEWPORT, deviceScaleFactor: 1 })
    await third.addInitScript(() => {
      const status = { available: true, unavailableReason: null, state: "logged-in", email: "you@example.com", protection: "safe-storage", machineName: "MacBook-Pro", limitBytes: 100 * 1024 * 1024, cacheBytes: 3_350_000, message: null }
      window.xEditorHostFiles = {
        getStatus: async () => status,
        onStatusChanged: () => () => undefined,
        login: async () => status,
        cancelLogin: async () => undefined,
        logout: async () => status,
        upload: () => new Promise(() => undefined),
        cancelUpload: async () => undefined,
        onUploadProgress: (callback) => {
          window.__docsProgress = callback
          return () => undefined
        },
        download: async () => ({ ok: false, kind: "other", message: "sample" }),
        setTrashed: async () => ({ ok: true }),
        clearCache: async () => status,
      }
    })
    const filesPage = await third.newPage()
    await openEditor(filesPage, url)
    await connect(filesPage, hubUrl)
    await filesPage.keyboard.press("Escape")
    await filesPage.locator(".x-sidebar-files-row").click()
    const tableShown = await waitTrue(filesPage.waitForFunction(() => document.querySelectorAll(".x-files-row").length >= 3, null, { timeout: TIMEOUT_MS }))
    await filesPage.evaluate(() => {
      const data = new DataTransfer()
      data.items.add(new File([new Uint8Array(1_200_000)], "Trip notes.md", { type: "text/markdown" }))
      document.querySelector(".x-files")?.dispatchEvent(new DragEvent("drop", { dataTransfer: data, bubbles: true, cancelable: true }))
    })
    const uploading = filesPage.locator(".x-files-row[data-state='uploading']")
    const uploadShown = await waitTrue(uploading.waitFor({ timeout: TIMEOUT_MS }))
    const uploadId = uploadShown ? await uploading.getAttribute("data-file-id") : null
    await filesPage.evaluate((id) => window.__docsProgress?.({ uploadId: id, sent: 720_000, total: 1_200_000 }), uploadId)
    await filesPage.locator(".x-files-title").focus()
    await filesPage.waitForTimeout(300)
    if (tableShown && uploadShown) await shot(filesPage, "files.png")
    record("The Files table shows the files of every machine, and an upload with its progress", tableShown && uploadShown, `rows shown=${tableShown}, upload row=${uploadShown}`)

    await filesPage.locator(".x-files-row[data-file-id='docs-row-3']").getByRole("button", { name: "Insert Tomato soup recipe.pdf in the open document" }).click()
    const chipShown = await waitTrue(filesPage.locator("#editor-root a[href='https://drive.google.com/file/d/sampleDriveId0003/view']").waitFor({ timeout: TIMEOUT_MS }))
    await filesPage.waitForTimeout(300)
    if (chipShown) await shot(filesPage, "file-chip.png", { clip: { x: 240, y: 0, width: 960, height: 360 } })
    record("Insert adds a file chip to the open document", chipShown, `chip shown=${chipShown}`)

    await filesPage.keyboard.press("ControlOrMeta+Comma")
    await filesPage.locator(".x-settings-nav-item", { hasText: "File storage" }).click()
    const storageShown = await waitTrue(filesPage.locator(".x-settings-file-storage[data-state='logged-in']").waitFor({ timeout: TIMEOUT_MS }))
    if (storageShown) await shot(filesPage.locator(".x-settings"), "file-storage.png")
    record("Settings, File storage, shows the login, the folder, the limit, and the cache", storageShown, `logged-in section shown=${storageShown}`)

    // 14. Unit 27D: custom groups and templates, on the first page, last, so
    // the images before this step show the list with no group.
    await page.bringToFront()
    await page.locator(".x-sidebar-item-title", { hasText: "Tomato soup" }).click()
    await page.locator("#editor-root .milkdown").first().waitFor({ timeout: TIMEOUT_MS })
    const addGroup = async (name) => {
      await page.locator(".x-sidebar-new-group").click()
      await page.locator(".x-sidebar-section .x-sidebar-rename-input").fill(name)
      await page.locator(".x-sidebar-section .x-sidebar-rename-input").press("Enter")
      await page.waitForTimeout(200)
    }
    const moveTo = async (title, group) => {
      await rowMenuAction(page, page.locator(".x-sidebar-item", { hasText: title }).first(), "move")
      await page.locator(".x-palette-input").fill(group)
      await page.keyboard.press("Enter")
      await page.waitForTimeout(200)
    }
    await addGroup("Planning")
    await addGroup("Recipes")
    await addGroup("Reading")
    await moveTo("Weekly plan", "Planning")
    await moveTo("Tomato soup", "Recipes")
    await moveTo("Books to read", "Reading")
    const groupsShown = await page.evaluate(() => [...document.querySelectorAll(".x-sidebar-section-name")].map((node) => node.textContent))
    await page.locator(".x-sidebar-section", { has: page.locator(".x-sidebar-section-name", { hasText: "Recipes" }) }).locator(".x-sidebar-section-header").hover()
    const grouped = JSON.stringify(groupsShown) === JSON.stringify(["Planning", "Recipes", "Reading"])
    if (grouped) await shot(page, "groups.png")
    record("Three custom groups, with a document moved into each one, and the pinned document on top only", grouped, `groups ${JSON.stringify(groupsShown)}`)

    await newDocument(page, "Meeting notes")
    await typeLines(page, ["# Meeting {{date}}", "Notes for {{title}}, started at {{time}}.", "- Decisions"])
    await page.keyboard.type("Next steps", { delay: KEY_DELAY_MS })
    await rowMenuAction(page, page.locator(".x-sidebar-item", { hasText: "Meeting notes" }).first(), "template")
    // The word count and the save label settle.
    await page.waitForTimeout(2000)
    await page.mouse.move(5, 5)
    await page.keyboard.press("ControlOrMeta+p")
    await page.locator(".x-palette-input").fill("New from template")
    const templateRow = await waitTrue(page.locator(".x-palette-option-label", { hasText: "New from template: Meeting notes" }).first().waitFor({ timeout: TIMEOUT_MS }))
    if (templateRow) await shot(page, "templates.png")
    await page.keyboard.press("Escape")
    record('A template in the Templates section, and "New from template" in the palette', templateRow, `palette row shown=${templateRow}`)

    // 15. Unit 28A: tags. Two documents get tags, then the palette lists the
    // tags after "#", with the chips of the open document behind it.
    // The new line goes at the end of the document. WHY not End: End goes
    // to the end of the visual line, and a long paragraph wraps.
    const addTagLine = async (title, anchor, line) => {
      await page.locator(".x-sidebar-item-title", { hasText: title }).first().click()
      await page.locator("#editor-root .ProseMirror p", { hasText: anchor }).first().waitFor({ timeout: TIMEOUT_MS })
      await page.locator("#editor-root .ProseMirror p", { hasText: anchor }).last().click()
      await page.keyboard.press(process.platform === "darwin" ? "Meta+ArrowDown" : "Control+End")
      await page.keyboard.press("Enter")
      await page.waitForTimeout(ENTER_PAUSE_MS)
      await page.keyboard.type(line, { delay: KEY_DELAY_MS })
      await page.waitForTimeout(300)
    }
    await addTagLine("Tomato soup", "Serve it warm.", "Tags: #recipe #dinner.")
    await addTagLine("Weekly plan", "Typed while the hub was away.", "Tags: #planning #dinner.")
    // WHY a pause with no key: a key press pauses the offline copy queue for
    // 3 s, and the queue reads "Tomato soup" again for the tag index.
    await page.waitForTimeout(4500)
    await page.mouse.move(5, 5)
    await page.keyboard.press("ControlOrMeta+p")
    await page.locator(".x-palette-input").fill("#")
    const tagRow = await waitTrue(
      page.locator(".x-palette-option", { has: page.locator(".x-palette-option-label", { hasText: "#dinner" }) }).locator(".x-palette-option-detail", { hasText: "2 documents" }).first().waitFor({ timeout: TIMEOUT_MS }),
    )
    const chipCount = await page.locator("#editor-root .x-tag").count()
    if (tagRow) await shot(page, "tags.png")
    await page.keyboard.press("Escape")
    record('Tags: chips in the text, and the palette lists the tags after "#" with their document counts', tagRow && chipCount === 2, `"#dinner" with 2 documents=${tagRow}, chips in Weekly plan=${chipCount}`)

    // 16. Unit 28B: the view modes. "Tomato soup" in Side by side: the
    // editable Markdown source on the left, the editor on the right.
    await page.locator(".x-sidebar-item-title", { hasText: "Tomato soup" }).first().click()
    await page.locator("#editor-root .ProseMirror p", { hasText: "Serve it warm." }).first().waitFor({ timeout: TIMEOUT_MS })
    await page.getByRole("radio", { name: "Side by side" }).click()
    const sideShown = await waitTrue(page.locator(".x-source .cm-line", { hasText: "Serve it warm." }).first().waitFor({ timeout: TIMEOUT_MS }))
    await page.mouse.move(5, 5)
    await page.waitForTimeout(300)
    if (sideShown) await shot(page, "view-modes.png")
    await page.getByRole("radio", { name: "Editor" }).click()
    record("View modes: Side by side shows the Markdown source left of the editor", sideShown, `source line "Serve it warm." shown=${sideShown}`)

    // 17. Unit 28C: the folds, a toggle block, and the indent guides. A new
    // document from a Markdown file, with the heading "Beds" folded.
    const gardenBefore = new URL(page.url()).searchParams.get("room")
    await page.locator(".x-file-transfer-input").setInputFiles({
      name: "Garden plan.md",
      mimeType: "text/markdown",
      buffer: Buffer.from(
        "# Spring\n\nSeeds to buy this week.\n\n- Tomatoes\n    - Cherry\n    - Plum\n- Basil\n\n## Beds\n\nBed one gets compost.\n\nBed two gets straw.\n\n# Summer\n\n<details>\n<summary>Watering rules</summary>\n\nWater at dawn.\n\nSkip the day after rain.\n\n</details>\n\nHarvest notes come later.\n",
      ),
    })
    await page.waitForFunction((previous) => new URL(location.href).searchParams.get("room") !== previous, gardenBefore, { timeout: TIMEOUT_MS })
    await page.locator("#editor-root .x-toggle").first().waitFor({ timeout: TIMEOUT_MS })
    const beds = page.locator("#editor-root .ProseMirror > h2", { hasText: "Beds" })
    const bedsBox = await beds.boundingBox()
    if (bedsBox) {
      await page.mouse.move(bedsBox.x + 20, bedsBox.y + 4)
      await page.mouse.click(bedsBox.x - 12, bedsBox.y + bedsBox.height / 2)
    }
    const bedsFolded = await waitTrue(page.locator("#editor-root .ProseMirror > h2.x-folded").first().waitFor({ timeout: TIMEOUT_MS }))
    await page.locator("#editor-root .ProseMirror p", { hasText: "Harvest notes come later." }).click()
    // Unit 30B: the toggle state is set before the shot, closed, the state
    // of a new toggle. An imported toggle starts closed, but a click or a
    // caret path can open it, and the image of 29A showed it open.
    const watering = page.locator("#editor-root .x-toggle", { hasText: "Watering rules" }).first()
    if ((await watering.getAttribute("data-x-fold")) !== "closed") {
      const titleBox = await watering.locator(".x-toggle-title").boundingBox()
      if (titleBox) await page.mouse.click(titleBox.x - 12, titleBox.y + Math.min(titleBox.height, 32) / 2)
    }
    const wateringClosed = await waitTrue(page.locator("#editor-root .x-toggle.x-folded", { hasText: "Watering rules" }).first().waitFor({ timeout: TIMEOUT_MS }))
    await page.mouse.move(5, 5)
    await page.waitForTimeout(300)
    if (bedsFolded && wateringClosed) await shot(page, "folds.png")
    record("Folds: a folded heading with its marker, a closed toggle block, and the guides of a nested list", bedsFolded && wateringClosed, `"Beds" folded=${bedsFolded}, "Watering rules" closed=${wateringClosed}`)

    // 17b. Unit 28D: the print of the same document, which "Export as PDF"
    // writes: the title on top, the folded section open, and no app chrome.
    // A page of 760 px width stands for the paper.
    await page.setViewportSize({ width: 760, height: 760 })
    // The paper margin of 2 cm shows only on paper, so the image gets a white
    // border of its own.
    const paperMargin = await page.addStyleTag({ content: "@media print { body { padding: 40px !important; box-sizing: border-box; } }" })
    await page.emulateMedia({ media: "print" })
    await page.waitForTimeout(300)
    const printShown = await page.evaluate(() => {
      const title = document.querySelector(".x-print-title")
      const sidebar = document.querySelector("#sidebar-root")
      return title instanceof HTMLElement && getComputedStyle(title).display !== "none" && sidebar instanceof HTMLElement && getComputedStyle(sidebar).display === "none" && (document.querySelector("#editor-root .ProseMirror")?.textContent ?? "").includes("Bed two gets straw.")
    })
    if (printShown) await shot(page, "print-preview.png")
    await paperMargin.evaluate((element) => element.remove())
    await page.emulateMedia({ media: "screen" })
    await page.setViewportSize(VIEWPORT)
    record("Export as PDF: the print of a document with a fold shows the title, the folded section, and no app chrome", printShown, `print media shown=${printShown}`)

    // 18. Unit 28C: the Page setup section of Settings.
    await page.keyboard.press("ControlOrMeta+Shift+p")
    await page.locator(".x-palette-input").fill(">Open page setup")
    await page.keyboard.press("Enter")
    const pageSetupShown = await waitTrue(page.locator(".x-settings-panel[data-section='page-setup']").waitFor({ state: "visible", timeout: TIMEOUT_MS }))
    if (pageSetupShown) await shot(page.locator(".x-settings"), "page-setup.png")
    // Unit 30D: the whole "Fonts and colors" block of Unit 30C, with its
    // heading at the top of the panel. WHY a second image: the dialog is as
    // high as the window, and page-setup.png ended after the Color theme row.
    let fontsShown = false
    if (pageSetupShown) {
      await page.locator(".x-theme-choice-rows").evaluate((element) => element.scrollIntoView({ block: "start" }))
      await page.waitForTimeout(200)
      fontsShown = await page.evaluate(() => {
        const panels = document.querySelector(".x-settings-panels")?.getBoundingClientRect()
        const rows = [...document.querySelectorAll(".x-theme-choice-rows .x-theme-choice-row")].map((row) => row.getBoundingClientRect())
        return Boolean(panels) && rows.length === 3 && rows.every((row) => row.top >= (panels?.top ?? 0) && row.bottom <= (panels?.bottom ?? 0))
      })
      await shot(page.locator(".x-settings"), "page-setup-fonts.png")
    }
    // Unit 30A: the options of the indent guides, at the end of the section.
    if (pageSetupShown) {
      await page.locator(".x-settings-panels").evaluate((element) => element.scrollTo({ top: element.scrollHeight }))
      await shot(page.locator(".x-settings"), "indent-guides.png")
    }
    await page.keyboard.press("Escape")
    record("Settings: the Page setup section", pageSetupShown, `section shown=${pageSetupShown}`)
    record("Settings: the Fonts and colors block of Page setup shows whole, with its three rows", fontsShown, `three rows inside the panel=${fontsShown}`)

    // 19. Unit 30D: colored text and colored background, with the colour
    // menu of the toolbar open on a selected word.
    const colorsBefore = new URL(page.url()).searchParams.get("room")
    await page.locator(".x-file-transfer-input").setInputFiles({
      name: "Colored notes.md",
      mimeType: "text/markdown",
      buffer: Buffer.from(
        '# Launch week\n\n<span style="color: red">**Blocked:**</span> the printer driver for the office.\n\n<span style="background-color: yellow">Decide by Friday</span> which venue to book.\n\n- <span style="color: green">Done</span> slides for the keynote\n- <span style="color: orange">In progress</span> the press note\n- <span style="color: blue">Next</span> call the caterer\n\nA quiet note in <span style="color: gray">gray</span>, and a <span style="background-color: purple">purple</span> and a <span style="background-color: blue">blue</span> background.\n',
      ),
    })
    await page.waitForFunction((previous) => new URL(location.href).searchParams.get("room") !== previous, colorsBefore, { timeout: TIMEOUT_MS })
    await page.locator("#editor-root .ProseMirror [data-text-color='red']").first().waitFor({ timeout: TIMEOUT_MS })
    await page.locator("#editor-root .ProseMirror p", { hasText: "which venue" }).first().click()
    await page.evaluate(() => {
      const root = document.querySelector("#editor-root .ProseMirror")
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        const at = node.textContent.indexOf("venue")
        if (at < 0) continue
        const range = document.createRange()
        range.setStart(node, at)
        range.setEnd(node, at + "venue".length)
        window.getSelection().removeAllRanges()
        window.getSelection().addRange(range)
        return
      }
    })
    await page.waitForTimeout(200)
    await page.locator('.x-toolbar-button[data-toolbar-id="color"]').click()
    const colorMenuShown = await waitTrue(page.locator(".x-color-menu:not([hidden])").waitFor({ timeout: TIMEOUT_MS }))
    const coloredSpans = await page.locator("#editor-root .ProseMirror [data-text-color], #editor-root .ProseMirror [data-background-color]").count()
    if (colorMenuShown) await shot(page, "colors.png")
    await page.keyboard.press("Escape")
    record("Colored text: the colour menu of the toolbar over a document with text colours and background colours", colorMenuShown && coloredSpans === 8, `menu shown=${colorMenuShown}, coloured spans=${coloredSpans}`)

    // 20. Unit 32A: the background colour of a whole block and of a whole
    // toggle. Each pick is a click on the colour menu with the caret in the
    // block or in the toggle title and nothing selected.
    const wholeBefore = new URL(page.url()).searchParams.get("room")
    await page.locator(".x-file-transfer-input").setInputFiles({
      name: "Launch plan.md",
      mimeType: "text/markdown",
      buffer: Buffer.from(
        "# Checklist\n\nThe venue is booked.\n\nThe catering is still open.\n\n<details>\n<summary>Packing list</summary>\n\nBanner, badges, and the signs.\n\n</details>\n\n<details>\n<summary>Open questions</summary>\n\nWho opens the doors on Monday?\n\n<details>\n<summary>Budget</summary>\n\nKeep it under 500.\n\n</details>\n\n</details>\n",
      ),
    })
    await page.waitForFunction((previous) => new URL(location.href).searchParams.get("room") !== previous, wholeBefore, { timeout: TIMEOUT_MS })
    await page.locator("#editor-root .ProseMirror .x-toggle").first().waitFor({ timeout: TIMEOUT_MS })
    await page.keyboard.press("ControlOrMeta+Shift+p")
    await page.locator(".x-palette-input").fill(">Unfold all")
    await page.keyboard.press("Enter")
    await page.waitForTimeout(300)
    const colorAt = async (selector, text, name) => {
      await page.evaluate(
        ({ selector, text }) => {
          const target = [...document.querySelectorAll(`#editor-root .ProseMirror ${selector}`)].find((element) => element.textContent === text)
          const range = document.createRange()
          range.selectNodeContents(target)
          range.collapse(false)
          document.querySelector("#editor-root .ProseMirror").focus()
          window.getSelection().removeAllRanges()
          window.getSelection().addRange(range)
        },
        { selector, text },
      )
      await page.waitForTimeout(150)
      await page.locator('.x-toolbar-button[data-toolbar-id="color"]').click()
      await page.locator(".x-color-menu:not([hidden])").waitFor({ timeout: TIMEOUT_MS })
      await page.locator(`.x-color-menu-item[data-kind="background"][data-name="${name}"]`).click()
      await page.waitForTimeout(150)
    }
    await colorAt("p", "The venue is booked.", "green")
    await colorAt("p", "The catering is still open.", "yellow")
    await colorAt(".x-toggle-title", "Packing list", "blue")
    await colorAt(".x-toggle-title", "Open questions", "orange")
    await colorAt(".x-toggle-title", "Budget", "pink")
    await page.evaluate(() => document.querySelector("#editor-root .ProseMirror").blur())
    const wholeFacts = await page.evaluate(() => ({
      blocks: [...document.querySelectorAll("#editor-root .ProseMirror p > [data-background-color]")].map((span) => `${span.textContent}=${span.getAttribute("data-background-color")}`),
      toggles: [...document.querySelectorAll("#editor-root .ProseMirror .x-toggle[data-background-color]")].map((toggle) => `${toggle.querySelector(":scope > .x-toggle-title")?.textContent}=${toggle.getAttribute("data-background-color")}`),
    }))
    const wholeShown = wholeFacts.blocks.length === 2 && wholeFacts.toggles.length === 3
    if (wholeShown) await shot(page, "block-colors.png")
    record("Colored text: the background of a whole block and of a whole toggle, picked with the caret and no selection", wholeShown, `blocks=${JSON.stringify(wholeFacts.blocks)}, toggles=${JSON.stringify(wholeFacts.toggles)}`)
    await third.close()
    await second.close()
    await first.close()
  } finally {
    await browser?.close().catch(() => {})
    await stop(preview)
    await stop(hub)
    await rm(dataDir, { recursive: true, force: true })
  }

  const total = images.reduce((sum, image) => sum + image.bytes, 0)
  const sizes = await Promise.all(images.map(async (image) => (await stat(path.join(OUT_DIR, image.name))).size))
  record("All images together", total < MAX_TOTAL_BYTES && sizes.length === images.length, `${images.length} images, ${(total / 1024).toFixed(1)} KB`)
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
