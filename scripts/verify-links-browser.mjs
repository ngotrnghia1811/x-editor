#!/usr/bin/env node
// Unit 27C, W3: a real browser check of the links between documents in the
// plain web build and in the iPad web app, with no Electron. It builds the
// hub and the editor, and starts in this process, on free ports, never 17017
// or 17018:
// - a test hub (`packages/hub/dist`) with Drive off, and its TLS listener
//   with a test certificate from openssl (`lib/test-tls.mjs`) for the iPad
//   web app,
// - `vite preview` of the editor on a loopback origin for Chromium.
// Chromium rows: the "[[" picker with the keyboard, the stored link in the
// page, the Markdown source, and the hub, a plain click that edits the link text
// and a Cmd+click that opens the document in the same page (Unit 28A), the "Linked from" panel with a snippet, a rename and a reload,
// the hidden panel, the export text, the palette commands, a live update
// from a second browser, the broken style and the message of a deleted
// target, and a link after a trash restore and after the undo of a delete.
// WebKit rows, iPad Pro 11 profile over https: the picker with a hardware
// keyboard, a tap that puts the caret in the link and the "Open" button that
// opens the document (Unit 28A), the panel, and the broken link.
//
// WHY `ignoreHTTPSErrors` in WebKit: the same reason as
// `verify-ipad-browser.mjs`. Playwright WebKit on macOS trusts the system
// trust store only, and the test CA stays out of it.
//
// Usage: node scripts/verify-links-browser.mjs [--skip-build] [--out <dir>]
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
const REAL_PORTS = new Set([17017, 17018])
const DEVICE = "iPad Pro 11"
const LINK_PREFIX = "x-editor://doc/"
const MISSING_MESSAGE = "This link goes to a document that was deleted."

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


// Unit 28B: the text of the editable Markdown source (CodeMirror). WHY the
// internal `cmTile` link of CodeMirror 6.43 (`EditorView.findFromDOM` reads
// the same link): the DOM of CodeMirror draws an empty line as a `<br>`, so
// its text is not the Markdown.
function readSourceText(page) {
  return page.evaluate(() => {
    const content = document.querySelector(".x-source .cm-content")
    const view = content?.cmTile?.root?.view ?? content?.cmView?.rootView?.view ?? null
    return view ? view.state.doc.toString() : ""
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

// The link addresses in a room on the hub, read from the Yjs text
// attributes, the form that the editor writes.
async function hubLinks(hubUrl, room) {
  const links = []
  await editRoom(hubUrl, room, (doc, Y) => {
    const walk = (node) => {
      if (node instanceof Y.XmlText) {
        for (const op of node.toDelta()) if (op.attributes?.link?.href) links.push({ text: op.insert, href: op.attributes.link.href })
        return
      }
      if (node instanceof Y.XmlHook) return
      for (const child of node.toArray()) walk(child)
    }
    walk(doc.getXmlFragment("prosemirror"))
  })
  return links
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

async function openRoom(page, room) {
  await page.locator(`.x-sidebar-item[data-document-id="${room}"] .x-sidebar-item-title`).first().click()
  await page.waitForFunction((want) => new URL(location.href).searchParams.get("room") === want, room, { timeout: TIMEOUT_MS })
  await editor(page).waitFor({ timeout: TIMEOUT_MS })
}

function pickerFacts(page) {
  return page.evaluate(() => {
    const picker = document.querySelector(".x-link-picker")
    const options = [...document.querySelectorAll(".x-link-picker-option")]
    const selection = window.getSelection()
    const caret = selection && selection.rangeCount > 0 ? selection.getRangeAt(0).getBoundingClientRect() : null
    const box = picker?.getBoundingClientRect()
    return {
      shown: picker !== null && !picker.hidden,
      options: options.map((option) => option.textContent),
      active: options.findIndex((option) => option.getAttribute("aria-selected") === "true"),
      activedescendant: document.querySelector("#editor-root .ProseMirror")?.getAttribute("aria-activedescendant") ?? null,
      gapBelowCaret: caret && box ? Math.round(box.top - caret.bottom) : null,
      leftOfCaret: caret && box ? Math.round(box.left - caret.left) : null,
    }
  })
}

function anchorFacts(page) {
  return page.evaluate(() =>
    [...document.querySelectorAll("#editor-root a.x-doc-link")].map((anchor) => ({
      text: anchor.textContent,
      href: anchor.getAttribute("href"),
      id: anchor.getAttribute("data-x-doc-id"),
      broken: anchor.querySelector(".x-doc-link-broken") !== null || anchor.closest(".x-doc-link-broken") !== null,
      decoration: getComputedStyle(anchor.querySelector(".x-doc-link-broken") ?? anchor).textDecorationLine,
    })),
  )
}

function panelFacts(page) {
  return page.evaluate(() => {
    const panel = document.querySelector(".x-backlinks")
    return {
      shown: panel !== null && !panel.hidden && panel.getBoundingClientRect().height > 0,
      heading: panel?.querySelector(".x-backlinks-title")?.textContent ?? null,
      insideColumn: panel?.closest("#editor-column") !== null,
      belowEditor: panel !== null && (document.querySelector("#editor-root")?.compareDocumentPosition(panel) ?? 0) & Node.DOCUMENT_POSITION_FOLLOWING ? true : false,
      rows: [...document.querySelectorAll(".x-backlinks-row")].map((row) => ({
        id: row.getAttribute("data-document-id"),
        title: row.querySelector(".x-backlinks-row-title")?.textContent ?? "",
        snippet: row.querySelector(".x-backlinks-row-snippet")?.textContent ?? "",
        match: row.querySelector(".x-backlinks-row-snippet mark")?.textContent ?? "",
      })),
    }
  })
}

async function runPalette(page, text, { tap = false, mod = "Meta" } = {}) {
  if (tap) await page.locator(".x-sidebar-palette-row").tap()
  else await page.keyboard.press(`${mod}+p`)
  await page.locator(".x-palette-backdrop:not([hidden])").waitFor({ timeout: 5000 })
  await page.locator(".x-palette-input").fill(text)
  const label = await page.locator(".x-palette-option-label").first().textContent({ timeout: 2000 }).catch(() => null)
  await page.keyboard.press("Enter")
  return label
}

// Puts the caret at the end of the last paragraph of the document.
async function caretToEnd(page) {
  await editor(page).click()
  await page.keyboard.press("Meta+ArrowDown")
  await page.keyboard.press("End")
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
  const outDir = outIndex >= 0 && process.argv[outIndex + 1] ? path.resolve(process.argv[outIndex + 1]) : await mkdtemp(path.join(os.tmpdir(), "x-editor-links-shots-"))
  await mkdir(outDir, { recursive: true })

  const { startHub } = hubRequire("./dist/lib.js")
  const work = await mkdtemp(path.join(os.tmpdir(), "x-editor-verify-links-"))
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
    const context = await chromiumBrowser.newContext({ viewport: { width: 1280, height: 860 }, acceptDownloads: true })
    await context.grantPermissions(["clipboard-read", "clipboard-write"], { origin: appOrigin })
    const page = await context.newPage()
    const consoleErrors = []
    // Unit 28C: the hub delete queue (`workspace/hub-delete-queue.ts`)
    // retries a delete that the hub answers with 412 (the copy room of an
    // undo has not reached the hub yet). That retry path is documented, and
    // Chromium logs the 412 of each try as a console error. One run failed
    // on it. The check counts only that 412, from `DELETE /rooms/<name>` of
    // the test hub, as known, and keeps every other console error a failure.
    const hubHttpOrigin = `http://127.0.0.1:${hubPort}`
    const knownDeleteRetries = []
    const isKnownDeleteRetry = (message) =>
      message.text().includes("status of 412") && new RegExp(`^${hubHttpOrigin.replace(/[.]/g, "\\.")}/rooms/[^/?#]+$`).test(message.location().url ?? "")
    page.on("console", (message) => {
      if (message.type() !== "error") return
      if (isKnownDeleteRetry(message)) knownDeleteRetries.push(message.location().url)
      else consoleErrors.push(message.text())
    })
    page.on("pageerror", (error) => consoleErrors.push(String(error)))
    const popups = []
    context.on("page", (opened) => {
      if (opened !== page) popups.push(opened.url())
    })
    const navigations = []
    page.on("framenavigated", (frame) => {
      if (frame === page.mainFrame()) navigations.push(frame.url())
    })
    await page.goto(`${appOrigin}/`)
    await page.locator("#editor-root .milkdown").first().waitFor({ timeout: TIMEOUT_MS })
    const synced = await connectPage(page, hubUrl)

    // The documents of the check.
    const target = await newDocument(page, "Links Target Alpha", "The target body words.")
    const targetTwo = await newDocument(page, "Links Target Alpha Two", "A second target.")
    const other = await newDocument(page, "Links Other Beta", "Nothing links here.")
    const source = await newDocument(page, "Links Source", "Before the link ")

    // 1. The picker: opens at the caret, lists the other documents, filters,
    // the arrow keys move, Escape closes and keeps the typed text.
    await page.keyboard.type("[[")
    const opened = await waitUntil(async () => {
      const facts = await pickerFacts(page)
      return facts.shown ? facts : null
    }, 5000)
    await page.keyboard.type("Bet")
    const filtered = await pickerFacts(page)
    await page.keyboard.press("Escape")
    const afterEscape = await pickerFacts(page)
    const textAfterEscape = (await editor(page).textContent()) ?? ""
    for (let index = 0; index < 5; index += 1) await page.keyboard.press("Backspace")
    await page.keyboard.type("[[Links Target")
    const twoRows = await pickerFacts(page)
    await page.keyboard.press("ArrowDown")
    const moved = await pickerFacts(page)
    await page.keyboard.press("ArrowUp")
    const movedBack = await pickerFacts(page)
    await page.screenshot({ path: path.join(outDir, "links-picker-chromium.png") })
    add(
      "Typing [[ opens the document picker at the caret, with every other document and no row for the open one; typing filters by title, the arrow keys move, and Escape closes and keeps the typed text",
      synced &&
        opened !== null &&
        opened.options.includes("Links Target Alpha") &&
        opened.options.includes("Links Other Beta") &&
        !opened.options.includes("Links Source") &&
        opened.gapBelowCaret !== null &&
        opened.gapBelowCaret >= 0 &&
        opened.gapBelowCaret <= 40 &&
        Math.abs(opened.leftOfCaret ?? 999) <= 40 &&
        JSON.stringify(filtered.options) === JSON.stringify(["Links Other Beta"]) &&
        !afterEscape.shown &&
        textAfterEscape.includes("Before the link [[Bet") &&
        twoRows.options.length === 2 &&
        moved.active === 1 &&
        movedBack.active === 0 &&
        moved.activedescendant !== null,
      `connected=${synced}, opened ${JSON.stringify(opened)}, filter "Bet" ${JSON.stringify(filtered.options)}, after Escape shown=${afterEscape.shown} text ${JSON.stringify(textAfterEscape)}, "Links Target" ${JSON.stringify(twoRows.options)}, ArrowDown active ${moved.active} (${moved.activedescendant}), ArrowUp active ${movedBack.active}`,
    )

    // 2. Enter inserts the link: the title as the text, the id address, in
    // the page, in the Markdown source, and on the hub.
    // "Links Target Alpha Two" is newer, so it is the first row. ArrowDown
    // picks "Links Target Alpha".
    await page.keyboard.press("ArrowDown")
    await page.keyboard.press("Enter")
    await page.keyboard.type("after the link.")
    const anchors = await anchorFacts(page)
    // Unit 28B: the Markdown source of Side by side.
    await runPalette(page, "View: Side by side")
    const paneText = await waitUntil(async () => {
      const text = await readSourceText(page)
      return text.includes("x-editor://doc/") ? text : null
    }, 5000)
    const onHub = await waitUntil(async () => {
      const links = await hubLinks(hubUrl, source)
      return links.length > 0 ? links : null
    })
    add(
      "Enter replaces [[ and the filter text with a link: the document title as its text and x-editor://doc/<id> as its address, in the page, in the Markdown source, and in the synced document on the hub",
      anchors.length === 1 &&
        anchors[0].text === "Links Target Alpha" &&
        anchors[0].href === `${LINK_PREFIX}${target}` &&
        (paneText ?? "").includes(`[Links Target Alpha](${LINK_PREFIX}${target}) after the link.`) &&
        onHub?.[0]?.href === `${LINK_PREFIX}${target}` &&
        onHub?.[0]?.text === "Links Target Alpha",
      `anchors ${JSON.stringify(anchors)}, pane ${JSON.stringify((paneText ?? "").trim().split("\n").slice(-1))}, hub ${JSON.stringify(onHub)}`,
    )

    // 3. The export text and the Copy button of the Markdown source: the title
    // as plain text.
    const downloadPromise = page.waitForEvent("download", { timeout: 5000 }).catch(() => null)
    await editor(page).click()
    await page.keyboard.press("Meta+s")
    const download = await downloadPromise
    const exported = download ? await readFile(await download.path(), "utf-8") : ""
    await page.locator(".x-source-copy").click()
    const copyStatus = await waitUntil(async () => (await page.locator(".x-source-status").textContent()) || null, 5000)
    const copied = await page.evaluate(() => navigator.clipboard.readText()).catch((error) => `clipboard error ${error}`)
    add(
      "Export Markdown and the Copy button of the Markdown source write the link as the title in plain text, while the source shows the stored link",
      exported.includes("Before the link Links Target Alpha after the link.") && !exported.includes("x-editor:") && copied.includes("Before the link Links Target Alpha after the link.") && !copied.includes("x-editor:") && (copyStatus ?? "").includes("plain titles"),
      `export ${JSON.stringify(exported.trim())}, copy ${JSON.stringify(copied.trim())}, status ${JSON.stringify(copyStatus)}`,
    )
    await runPalette(page, "View: Editor")

    // 4. Unit 28A: a plain click puts the caret in the link text and opens
    // nothing. Cmd+click opens the target in the same page.
    const pagesBefore = context.pages().length
    const navigationsBefore = navigations.length
    const linkAnchor = page.locator("#editor-root a.x-doc-link").first()
    const hint = await linkAnchor.getAttribute("title")
    await linkAnchor.click()
    await sleep(500)
    const roomAfterPlainClick = await roomOf(page)
    const caretInLink = await page.evaluate(() => {
      const selection = window.getSelection()
      return selection !== null && selection.isCollapsed && selection.anchorNode !== null && selection.anchorNode.parentElement?.closest("a.x-doc-link") !== null
    })
    const openButton = await waitUntil(async () => {
      const facts = await page.evaluate(() => {
        const button = document.querySelector(".x-link-open")
        return button && !button.hidden ? { text: button.textContent, name: button.getAttribute("aria-label") } : null
      })
      return facts
    }, 3000)
    await page.keyboard.type("X")
    const editedText = (await linkAnchor.textContent()) ?? ""
    await page.keyboard.press("Backspace")
    await linkAnchor.click({ modifiers: ["Meta"] })
    const openedRoom = await waitUntil(async () => ((await roomOf(page)) === target ? target : null), 5000)
    const titleAfterClick = await page.locator(".x-title-input").inputValue()
    const navigatedAway = navigations.slice(navigationsBefore).some((url) => !url.startsWith(appOrigin))
    add(
      'A plain click on the link puts the caret in the link text, opens nothing, and shows the "Open" button; typed text goes into the link; the tooltip says "Cmd+click to open"; Cmd+click opens the linked document in the same page, with no new page, no popup, and no navigation away',
      roomAfterPlainClick === source &&
        caretInLink &&
        openButton?.text === "Open" &&
        openButton?.name === "Open the linked document Links Target Alpha" &&
        editedText.includes("X") &&
        hint === "Cmd+click to open" &&
        openedRoom === target &&
        titleAfterClick === "Links Target Alpha" &&
        context.pages().length === pagesBefore &&
        popups.length === 0 &&
        !navigatedAway,
      `room after the plain click ${JSON.stringify(roomAfterPlainClick)} (want ${source}), caret in the link=${caretInLink}, Open button ${JSON.stringify(openButton)}, link text after typing ${JSON.stringify(editedText)}, tooltip ${JSON.stringify(hint)}, room after Cmd+click ${JSON.stringify(await roomOf(page))} (want ${target}), title ${JSON.stringify(titleAfterClick)}, pages ${pagesBefore} -> ${context.pages().length}, popups ${JSON.stringify(popups)}, page addresses ${JSON.stringify(navigations.slice(navigationsBefore))}`,
    )

    // 5. The "Linked from" panel of the target.
    const panel = await waitUntil(async () => {
      const facts = await panelFacts(page)
      return facts.shown && facts.rows.length > 0 ? facts : null
    }, 5000)
    await page.screenshot({ path: path.join(outDir, "links-panel-chromium.png") })
    await page.locator(".x-backlinks-row").first().click()
    const backAtSource = await waitUntil(async () => ((await roomOf(page)) === source ? source : null), 5000)
    const selected = await waitUntil(async () => {
      const text = await page.evaluate(() => window.getSelection()?.toString() ?? "")
      return text === "Links Target Alpha" ? text : null
    }, 5000)
    add(
      'The target shows a "Linked from" panel below the document text, in the document column, with the title of the linking document and the text around the link; a click on the row opens that document and selects the link',
      panel !== null &&
        panel.heading === "Linked from" &&
        panel.insideColumn &&
        panel.belowEditor &&
        panel.rows.length === 1 &&
        panel.rows[0].title === "Links Source" &&
        panel.rows[0].snippet.includes("Before the link Links Target Alpha after the link.") &&
        panel.rows[0].match === "Links Target Alpha" &&
        backAtSource === source &&
        selected === "Links Target Alpha",
      `panel ${JSON.stringify(panel)}, back at the source=${backAtSource === source}, selection ${JSON.stringify(selected)}`,
    )

    // 6. A rename of the target and a reload.
    await openRoom(page, target)
    await page.locator(".x-title-input").fill("Renamed Target")
    await page.locator(".x-title-input").press("Enter")
    await openRoom(page, source)
    const keptText = await anchorFacts(page)
    await page.reload()
    await editor(page).waitFor({ timeout: TIMEOUT_MS })
    const afterReload = await waitUntil(async () => {
      const facts = await anchorFacts(page)
      return facts.length > 0 ? facts : null
    })
    await page.locator("#editor-root a.x-doc-link").first().click({ modifiers: ["Meta"] })
    const openedAfterReload = await waitUntil(async () => ((await roomOf(page)) === target ? target : null), 5000)
    const renamedTitle = await page.locator(".x-title-input").inputValue()
    add(
      "The link survives a rename of the target and a page reload: it keeps its text as typed, and still opens the renamed document",
      keptText[0]?.text === "Links Target Alpha" && keptText[0]?.href === `${LINK_PREFIX}${target}` && afterReload?.[0]?.href === `${LINK_PREFIX}${target}` && openedAfterReload === target && renamedTitle === "Renamed Target",
      `before the reload ${JSON.stringify(keptText)}, after the reload ${JSON.stringify(afterReload)}, opened ${JSON.stringify(openedAfterReload)} with title ${JSON.stringify(renamedTitle)}`,
    )

    // 7. The panel hides with no link.
    await openRoom(page, other)
    await sleep(300)
    const hidden = await panelFacts(page)
    add('The "Linked from" panel hides on a document that no document links to', !hidden.shown && hidden.rows.length === 0, JSON.stringify(hidden))

    // 8. The palette commands.
    await openRoom(page, source)
    await page.locator("#editor-root a.x-doc-link").first().evaluate((anchor) => {
      const range = document.createRange()
      range.setStart(anchor.firstChild, 3)
      range.collapse(true)
      const selection = window.getSelection()
      selection.removeAllRanges()
      selection.addRange(range)
    })
    await sleep(100)
    const openLabel = await runPalette(page, "Open the linked document")
    const openedByCommand = await waitUntil(async () => ((await roomOf(page)) === target ? target : null), 5000)
    await editor(page).click()
    const showLabel = await runPalette(page, "Show linked documents")
    const focusedRow = await page.evaluate(() => document.activeElement?.classList.contains("x-backlinks-row") ?? false)
    await caretToEnd(page)
    const insertLabel = await runPalette(page, "Insert link to a document")
    const pickerByCommand = await waitUntil(async () => {
      const facts = await pickerFacts(page)
      return facts.shown ? facts : null
    }, 5000)
    const textWithTrigger = (await editor(page).textContent()) ?? ""
    await page.keyboard.press("Escape")
    const textAfterCommandEscape = (await editor(page).textContent()) ?? ""
    add(
      'The palette has "Open the linked document at the cursor", "Show linked documents" (focus on the first panel row), and "Insert link to a document" (types [[ and opens the picker; Escape with no filter text removes the [[)',
      openLabel === "Open the linked document at the cursor" &&
        openedByCommand === target &&
        showLabel === "Show linked documents" &&
        focusedRow &&
        insertLabel === "Insert link to a document" &&
        pickerByCommand !== null &&
        textWithTrigger.endsWith("[[") &&
        !textAfterCommandEscape.includes("[["),
      `labels ${JSON.stringify([openLabel, showLabel, insertLabel])}, opened ${JSON.stringify(openedByCommand)}, focus on a panel row=${focusedRow}, picker ${JSON.stringify(pickerByCommand?.options ?? null)}, text with [[ ${JSON.stringify(textWithTrigger.slice(-30))}, after Escape ${JSON.stringify(textAfterCommandEscape.slice(-30))}`,
    )

    // 9. A live update from a second browser: a new link, then its removal.
    await openRoom(page, other)
    const second = await chromiumBrowser.newContext({ viewport: { width: 1280, height: 860 } })
    const secondPage = await second.newPage()
    await secondPage.goto(`${appOrigin}/`)
    await secondPage.locator("#editor-root .milkdown").first().waitFor({ timeout: TIMEOUT_MS })
    await connectPage(secondPage, hubUrl)
    await secondPage.goto(`${appOrigin}/?room=${targetTwo}`)
    await editor(secondPage).waitFor({ timeout: TIMEOUT_MS })
    await waitUntil(async () => ((await editor(secondPage).textContent()) ?? "").includes("A second target."))
    await caretToEnd(secondPage)
    await secondPage.keyboard.type(" See [[Links Other")
    await waitUntil(async () => (await pickerFacts(secondPage)).options.includes("Links Other Beta"), 5000)
    await secondPage.keyboard.press("Enter")
    const liveAdded = await waitUntil(async () => {
      const facts = await panelFacts(page)
      return facts.rows.some((row) => row.id === targetTwo) ? facts : null
    }, 30000)
    await editor(secondPage).click()
    await secondPage.keyboard.press("Meta+a")
    await secondPage.keyboard.type("No link any more.")
    const liveRemoved = await waitUntil(async () => {
      const facts = await panelFacts(page)
      return !facts.shown ? facts : null
    }, 30000)
    await second.close()
    add(
      'The "Linked from" panel updates live: a link that a second browser adds shows up, and its removal hides the panel again',
      liveAdded !== null && liveRemoved !== null,
      `after the add ${JSON.stringify(liveAdded?.rows ?? null)}, after the removal ${JSON.stringify(liveRemoved)}`,
    )

    // 10. A deleted target: the broken style, and the message on a click.
    await openRoom(page, target)
    await runPalette(page, "Delete this document")
    await page.locator(".x-undo-toast-dismiss").click({ timeout: TIMEOUT_MS })
    await openRoom(page, source)
    const broken = await waitUntil(async () => {
      const facts = await anchorFacts(page)
      return facts[0]?.broken ? facts : null
    }, 5000)
    const roomBeforeBrokenClick = await roomOf(page)
    await page.locator("#editor-root a.x-doc-link").first().click({ modifiers: ["Meta"] })
    const alertText = await waitUntil(async () => {
      const text = await page.locator(".x-app-alert").textContent().catch(() => "")
      return text?.includes(MISSING_MESSAGE) ? text : null
    }, 5000)
    const alertButtons = await page.locator(".x-app-alert button").allTextContents()
    await page.screenshot({ path: path.join(outDir, "links-broken-chromium.png") })
    add(
      "A link to a deleted document shows the broken style (muted, dashed, line through), and a Cmd+click shows a message that the document was deleted, offers no destructive action, and stays on the page",
      broken !== null && broken[0].decoration.includes("line-through") && alertText !== null && (await roomOf(page)) === roomBeforeBrokenClick && !alertButtons.some((label) => /delete|remove/i.test(label)),
      `anchors ${JSON.stringify(broken)}, alert ${JSON.stringify(alertText)}, alert buttons ${JSON.stringify(alertButtons)}, room ${JSON.stringify(await roomOf(page))}`,
    )

    // 11. A trash restore gives the target a new id. The link opens it.
    const trashed = await waitUntil(async () => {
      const response = await fetch(`http://127.0.0.1:${hubPort}/trash`)
      const body = await response.json()
      return body.items.find((item) => item.title === "Renamed Target") ?? null
    })
    await page.locator(".x-sidebar-trash-button").click()
    const trashRow = page.locator(".x-trash-item", { hasText: "Renamed Target" }).first()
    await trashRow.waitFor({ timeout: TIMEOUT_MS })
    await trashRow.getByRole("button", { name: "Restore Renamed Target", exact: true }).click()
    const restoredRoom = await waitUntil(async () => {
      const room = await roomOf(page)
      return room !== source && room !== target ? room : null
    })
    await openRoom(page, source)
    const wholeAgain = await waitUntil(async () => {
      const facts = await anchorFacts(page)
      return facts[0] && !facts[0].broken ? facts : null
    }, 5000)
    await page.locator("#editor-root a.x-doc-link").first().click({ modifiers: ["Meta"] })
    const openedRestored = await waitUntil(async () => ((await roomOf(page)) === restoredRoom ? restoredRoom : null), 5000)
    const restoredPanel = await waitUntil(async () => {
      const facts = await panelFacts(page)
      return facts.rows.some((row) => row.id === source) ? facts : null
    }, 5000)
    add(
      "After a trash restore, which gives the document a new id, the old link is whole again, opens the restored document, and its panel lists the source",
      trashed !== null && restoredRoom !== null && restoredRoom !== target && wholeAgain !== null && openedRestored === restoredRoom && restoredPanel !== null,
      `trash item ${JSON.stringify(trashed?.id ?? null)}, restored room ${JSON.stringify(restoredRoom)} (old ${target}), link ${JSON.stringify(wholeAgain)}, opened ${JSON.stringify(openedRestored)}, panel rows ${JSON.stringify(restoredPanel?.rows ?? null)}`,
    )

    // 12. The undo of a delete gives the document a new id too.
    await runPalette(page, "Delete this document")
    await page.locator(".x-undo-toast-action").click({ timeout: TIMEOUT_MS })
    const undoneRoom = await waitUntil(async () => {
      const room = await roomOf(page)
      return room !== restoredRoom && room !== source && (await page.locator(".x-title-input").inputValue()) === "Renamed Target" ? room : null
    })
    await openRoom(page, source)
    await page.locator("#editor-root a.x-doc-link").first().click({ modifiers: ["Meta"] })
    const openedUndone = await waitUntil(async () => ((await roomOf(page)) === undoneRoom ? undoneRoom : null), 5000)
    add(
      "After the undo of a delete, which gives the document a new id, the old link still opens the document",
      undoneRoom !== null && openedUndone === undoneRoom,
      `room after the undo ${JSON.stringify(undoneRoom)}, opened ${JSON.stringify(openedUndone)}`,
    )
    add(
      "No console error in the Chromium page, except the known 412 of a retried hub delete (DELETE /rooms/<name>)",
      consoleErrors.length === 0,
      `${consoleErrors.length === 0 ? "none" : JSON.stringify(consoleErrors)}, known 412 retries of the delete queue: ${knownDeleteRetries.length} ${JSON.stringify(knownDeleteRetries)}`,
    )
    await context.close()

    // 13. The iPad web app over https in WebKit.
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
    const ipadPopups = []
    ipad.on("page", (opened) => {
      if (opened !== ipadPage) ipadPopups.push(opened.url())
    })
    await ipadPage.goto(`${webOrigin}/`, { timeout: TIMEOUT_MS })
    await ipadPage.waitForSelector(".milkdown .ProseMirror", { timeout: TIMEOUT_MS })
    await ipadPage.waitForFunction(() => document.querySelector(".x-connection-label")?.textContent === "Synced", undefined, { timeout: TIMEOUT_MS })
    const ipadTarget = await newDocument(ipadPage, "iPad Link Target", "Target on the iPad.", { tap: true })
    const ipadSource = await newDocument(ipadPage, "iPad Link Source", "From the iPad ", { tap: true })
    await ipadPage.keyboard.type("[[iPad Link")
    const ipadPicker = await waitUntil(async () => {
      const facts = await pickerFacts(ipadPage)
      return facts.shown && facts.options.length > 0 ? facts : null
    }, 5000)
    await ipadPage.keyboard.press("ArrowDown")
    const ipadMoved = await pickerFacts(ipadPage)
    await ipadPage.keyboard.press("ArrowUp")
    await ipadPage.keyboard.press("Enter")
    const ipadAnchors = await anchorFacts(ipadPage)
    await ipadPage.screenshot({ path: path.join(outDir, "links-ipad.png") })
    add(
      `WebKit, "${DEVICE}" over https: typing [[ with a hardware keyboard opens the picker, the arrow keys move, and Enter inserts the link`,
      ipadPicker !== null && JSON.stringify(ipadPicker.options) === JSON.stringify(["iPad Link Target"]) && ipadMoved.active === 0 && ipadAnchors[0]?.href === `${LINK_PREFIX}${ipadTarget}` && ipadAnchors[0]?.text === "iPad Link Target",
      `picker ${JSON.stringify(ipadPicker)}, after ArrowDown ${JSON.stringify(ipadMoved.active)}, anchors ${JSON.stringify(ipadAnchors)}`,
    )
    // Unit 28A: a tap puts the caret in the link and opens nothing. The
    // "Open" button above the link opens it.
    await ipadPage.locator("#editor-root a.x-doc-link").first().tap()
    await sleep(500)
    const ipadRoomAfterTap = await roomOf(ipadPage)
    const ipadOpenButton = ipadPage.locator(".x-link-open:not([hidden])")
    const ipadButtonShown = await ipadOpenButton.waitFor({ timeout: 5000 }).then(
      () => true,
      () => false,
    )
    const ipadButtonBox = ipadButtonShown ? await ipadOpenButton.boundingBox() : null
    await ipadPage.screenshot({ path: path.join(outDir, "links-open-button-ipad.png") })
    if (ipadButtonShown) await ipadOpenButton.tap()
    const ipadOpened = await waitUntil(async () => ((await roomOf(ipadPage)) === ipadTarget ? ipadTarget : null), 5000)
    const ipadPanel = await waitUntil(async () => {
      const facts = await panelFacts(ipadPage)
      return facts.rows.some((row) => row.id === ipadSource) ? facts : null
    }, 5000)
    await ipadPage.locator(".x-backlinks-row").first().tap()
    const ipadBack = await waitUntil(async () => ((await roomOf(ipadPage)) === ipadSource ? ipadSource : null), 5000)
    add(
      'WebKit iPad: a tap on the link puts the caret in it and opens nothing; a tap on the "Open" button (at least 28 px high) opens the document in the same page, its "Linked from" panel lists the source, and a tap on the row opens the source',
      ipadRoomAfterTap === ipadSource && ipadButtonShown && (ipadButtonBox?.height ?? 0) >= 28 && ipadOpened === ipadTarget && ipadPanel !== null && ipadBack === ipadSource && ipadPopups.length === 0,
      `room after the tap ${JSON.stringify(ipadRoomAfterTap)} (want ${ipadSource}), Open button shown=${ipadButtonShown} box ${JSON.stringify(ipadButtonBox)}, opened ${JSON.stringify(ipadOpened)}, panel ${JSON.stringify(ipadPanel?.rows ?? null)}, back ${JSON.stringify(ipadBack)}, popups ${JSON.stringify(ipadPopups)}`,
    )
    await openRoom(ipadPage, ipadTarget)
    await runPalette(ipadPage, "Delete this document", { tap: true })
    await ipadPage.locator(".x-undo-toast-dismiss").tap({ timeout: TIMEOUT_MS })
    await openRoom(ipadPage, ipadSource)
    const ipadBroken = await waitUntil(async () => {
      const facts = await anchorFacts(ipadPage)
      return facts[0]?.broken ? facts : null
    }, 5000)
    await ipadPage.locator("#editor-root a.x-doc-link").first().tap()
    await ipadPage.locator(".x-link-open:not([hidden])").tap({ timeout: 5000 })
    const ipadAlert = await waitUntil(async () => {
      const text = await ipadPage.locator(".x-app-alert").textContent().catch(() => "")
      return text?.includes(MISSING_MESSAGE) ? text : null
    }, 5000)
    add(
      "WebKit iPad: a link to a deleted document shows the broken style, and a tap on its Open button shows the message and stays on the page",
      ipadBroken !== null && ipadAlert !== null && (await roomOf(ipadPage)) === ipadSource,
      `anchors ${JSON.stringify(ipadBroken)}, alert ${JSON.stringify(ipadAlert)}`,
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
