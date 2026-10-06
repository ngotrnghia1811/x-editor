#!/usr/bin/env node
// Unit 26B: a real browser check of the Files table in the plain web build,
// with no Electron. It builds the editor, serves the build with
// `vite preview` on a loopback port, starts a test hub on a free port with
// Drive off, and drives headless Chromium through Playwright:
// 1. the pinned "Files" row opens the Files table in place of the document,
// 2. rows that another machine wrote to the hub show, newest first,
// 3. an upload (a drop and the file picker), Download, and Remove name the
//    desktop app, and add or remove no row,
// 4. Insert adds a link chip and an image with the Drive view address, the
//    image shows a note that names the desktop app, and the export text
//    keeps the Drive links,
// 5. Open in browser, a click on a chip, and Copy link,
// 6. Settings, File storage, names the desktop app,
// 7. Escape goes back to the document, every theme, and the console,
// 8. unit 26B-fix, F11: an upload of another machine with no progress for
//    more than 15 minutes shows as stalled, and a fresh one does not.
//
// No request reaches Google: every request to drive.google.com gets a local
// answer from a Playwright route.
//
// Usage: node scripts/verify-files-browser.mjs [--skip-build]
// Prints one line per check and a RESULT line. Exit code 1 on a failure.
import { spawn, spawnSync } from "node:child_process"
import { mkdtemp, rm, writeFile } from "node:fs/promises"
import net from "node:net"
import os from "node:os"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { chromium } from "playwright"
import { addRemoteFileRows } from "./lib/remote-documents.mjs"

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const REPO_ROOT = path.resolve(__dirname, "..")
const HUB_DIR = path.join(REPO_ROOT, "packages/hub")
const EDITOR_DIR = path.join(REPO_ROOT, "packages/editor")
const TIMEOUT_MS = 15000
const DESKTOP_TEXT = "needs the x-editor desktop app"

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
  await Promise.race([new Promise((resolve) => child.once("exit", resolve)), new Promise((resolve) => setTimeout(resolve, 5000))])
  if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL")
}

function settled(promise) {
  return promise.then(
    () => true,
    () => false,
  )
}

function describeFocus(page) {
  return page.evaluate(() => {
    const active = document.activeElement
    if (!active || active === document.body) return "(body)"
    return `${active.tagName.toLowerCase()}.${[...active.classList].join(".")}${active.getAttribute("aria-label") ? ` "${active.getAttribute("aria-label")}"` : ""}`
  })
}

async function main() {
  if (!process.argv.includes("--skip-build")) {
    const build = spawnSync("pnpm", ["--filter", "@x-editor/editor", "build"], { cwd: REPO_ROOT, stdio: "inherit" })
    if (build.status !== 0) throw new Error("the editor build failed")
  }
  const results = []
  const record = (check, passed, evidence) => {
    results.push({ check, passed })
    console.log(`${passed ? "PASS" : "FAIL"} | ${check} | ${evidence}`)
  }

  const hubPort = await freePort()
  const previewPort = await freePort()
  const hubUrl = `ws://127.0.0.1:${hubPort}`
  const dataDir = await mkdtemp(path.join(os.tmpdir(), "x-editor-files-browser-hub-"))
  const filesDir = await mkdtemp(path.join(os.tmpdir(), "x-editor-files-browser-files-"))
  let hub
  let preview
  let browser
  try {
    hub = spawn(process.execPath, ["--import", "tsx", path.join(HUB_DIR, "src/index.ts")], {
      cwd: HUB_DIR,
      env: { ...process.env, X_EDITOR_HUB_PORT: String(hubPort), X_EDITOR_HUB_DATA_DIR: dataDir, X_EDITOR_DRIVE: "0" },
      stdio: ["ignore", "pipe", "pipe"],
    })
    await waitForOutput(hub, /x-editor hub is running/, TIMEOUT_MS)
    preview = spawn(path.join(EDITOR_DIR, "node_modules/.bin/vite"), ["preview", "--host", "localhost", "--port", String(previewPort), "--strictPort"], {
      cwd: EDITOR_DIR,
      env: process.env,
      stdio: ["ignore", "pipe", "pipe"],
    })
    await waitForOutput(preview, new RegExp(`localhost:${previewPort}`), TIMEOUT_MS)
    console.log(`Test hub ${hubUrl} (X_EDITOR_DRIVE=0), data dir ${dataDir}. Preview http://localhost:${previewPort}/`)

    // Two rows from "another machine", before the page loads.
    const now = Date.now()
    await addRemoteFileRows(hubUrl, [
      { id: "row-older", driveId: "fakeDriveReport01", name: "report [draft].pdf", size: 2_400_000, mimeType: "application/pdf", uploadedAt: now - 60_000, machine: "my-linux" },
      { id: "row-newer", driveId: "fakeDrivePhoto02", name: "photo.png", size: 70, mimeType: "image/png", uploadedAt: now, machine: "my-mini" },
    ])

    browser = await chromium.launch()
    const context = await browser.newContext({ viewport: { width: 1280, height: 860 } })
    await context.grantPermissions(["clipboard-read", "clipboard-write"], { origin: `http://localhost:${previewPort}` })
    // No request leaves this machine: a Drive page gets a local answer.
    const drivePages = []
    await context.route(/^https:\/\/drive\.google\.com\//, (route) => {
      drivePages.push(route.request().url())
      return route.fulfill({ status: 200, contentType: "text/html", body: "<title>Fake Drive page</title><p>Fake Drive page</p>" })
    })
    const page = await context.newPage()
    const consoleErrors = []
    page.on("console", (message) => {
      if (message.type() === "error") consoleErrors.push(message.text())
    })
    page.on("pageerror", (error) => consoleErrors.push(String(error)))
    await page.goto(`http://localhost:${previewPort}/`)
    await page.locator("#editor-root .milkdown").first().waitFor({ timeout: TIMEOUT_MS })
    const isMac = await page.evaluate(() => /Mac|iP(hone|[oa]d)/.test(navigator.platform))
    const mod = isMac ? "Meta" : "Control"

    // Connect to the test hub through Settings, the way a user does.
    await page.locator(".x-connection-toggle").click()
    await page.getByRole("textbox", { name: "Hub address" }).fill(hubUrl)
    await page.getByRole("button", { name: "Connect", exact: true }).click()
    await settled(page.waitForFunction(() => document.querySelector(".x-connection-label")?.textContent === "Synced", null, { timeout: TIMEOUT_MS }))
    await page.keyboard.press("Escape")
    await page.locator("#editor-root .milkdown [contenteditable='true']").first().click()
    await page.keyboard.type("Files check. ")

    // 1. The Files row.
    const filesRow = page.locator(".x-sidebar-files-row")
    const firstInSidebar = await page.evaluate(() => {
      const row = document.querySelector(".x-sidebar-files-row")
      const list = document.querySelector(".x-sidebar-list")
      return Boolean(row && list && row.compareDocumentPosition(list) & Node.DOCUMENT_POSITION_FOLLOWING)
    })
    const countShown = await settled(page.waitForFunction(() => document.querySelector(".x-sidebar-files-count")?.textContent === "2", null, { timeout: TIMEOUT_MS }))
    const rowLabel = await filesRow.getAttribute("aria-label")
    await filesRow.click()
    const view = page.locator(".x-files")
    const viewShown = await settled(view.waitFor({ state: "visible", timeout: 5000 }))
    const editorHidden = await page.locator("#document-row").isHidden()
    const toolbarHidden = await page.locator("#toolbar-root").isHidden()
    const focusOnOpen = await describeFocus(page)
    const current = await filesRow.getAttribute("aria-current")
    record(
      'The pinned "Files" row sits above the documents, shows the count, and opens the Files table in place of the document',
      firstInSidebar && countShown && rowLabel === "Files, 2 files" && viewShown && editorHidden && toolbarHidden && focusOnOpen.includes("x-files-title") && current === "page",
      `above the list=${firstInSidebar}, count shown=${countShown}, label="${rowLabel}", view shown=${viewShown}, document hidden=${editorHidden}, toolbar hidden=${toolbarHidden}, focus="${focusOnOpen}", aria-current="${current}"`,
    )

    // 2. Rows from another machine.
    const headers = await page.locator(".x-files-table thead th").allTextContents()
    const rows = await page.locator(".x-files-row").evaluateAll((elements) =>
      elements.map((row) => [...row.querySelectorAll("td")].slice(0, 5).map((cell) => cell.querySelector(".x-files-name")?.textContent ?? cell.textContent)),
    )
    record(
      "Rows that another machine wrote to the hub show newest first, with name, type, size, date, and machine",
      JSON.stringify(headers) === JSON.stringify(["Name", "Type", "Size", "Date", "Machine", "Actions"]) &&
        rows.length === 2 &&
        rows[0]?.[0] === "photo.png" &&
        rows[0]?.[1] === "Image" &&
        rows[0]?.[2] === "70 bytes" &&
        rows[0]?.[4] === "my-mini" &&
        rows[1]?.[0] === "report [draft].pdf" &&
        rows[1]?.[1] === "PDF" &&
        rows[1]?.[2] === "2.3 MB" &&
        (rows[1]?.[3] ?? "").length > 0,
      `headers=${JSON.stringify(headers)}, rows=${JSON.stringify(rows)}`,
    )

    // 3. Upload, Download, and Remove need the desktop app.
    const messageText = () => page.locator(".x-files-message-text").textContent()
    const sourceFile = path.join(filesDir, "browser-upload.txt")
    await writeFile(sourceFile, "hello from the browser check\n")
    await page.evaluate(() => {
      const data = new DataTransfer()
      data.items.add(new File(["dropped"], "dropped.txt", { type: "text/plain" }))
      const target = document.querySelector(".x-files")
      target?.dispatchEvent(new DragEvent("dragenter", { dataTransfer: data, bubbles: true, cancelable: true }))
      target?.dispatchEvent(new DragEvent("dragover", { dataTransfer: data, bubbles: true, cancelable: true }))
      target?.dispatchEvent(new DragEvent("drop", { dataTransfer: data, bubbles: true, cancelable: true }))
    })
    const dropMessage = (await messageText()) ?? ""
    await page.locator(".x-files-picker").setInputFiles(sourceFile)
    await page.waitForTimeout(200)
    const pickMessage = (await messageText()) ?? ""
    const rowsAfterUpload = await page.locator(".x-files-row").count()
    record(
      "A drop and the file picker show a message that names the desktop app, and add no row",
      dropMessage.includes(DESKTOP_TEXT) && pickMessage.includes(DESKTOP_TEXT) && rowsAfterUpload === 2,
      `drop message=${JSON.stringify(dropMessage)}, picker message=${JSON.stringify(pickMessage)}, rows=${rowsAfterUpload}`,
    )

    const reportRow = page.locator(".x-files-row[data-file-id='row-older']")
    await page.locator(".x-files-message-dismiss").click()
    await reportRow.getByRole("button", { name: "Download report [draft].pdf" }).click()
    const downloadMessage = (await messageText()) ?? ""
    await page.locator(".x-files-message-dismiss").click()
    await reportRow.getByRole("button", { name: "Remove report [draft].pdf" }).click()
    const removeMessage = (await messageText()) ?? ""
    const rowsAfterRemove = await page.locator(".x-files-row").count()
    record(
      "Download and Remove show a message that names the desktop app, and the row stays",
      downloadMessage.includes(DESKTOP_TEXT) && removeMessage.includes(DESKTOP_TEXT) && rowsAfterRemove === 2,
      `download message=${JSON.stringify(downloadMessage)}, remove message=${JSON.stringify(removeMessage)}, rows=${rowsAfterRemove}`,
    )

    // 4. Insert: a chip and an image, with the Drive view address.
    await reportRow.getByRole("button", { name: "Insert report [draft].pdf in the open document" }).click()
    const backToDocument = await settled(page.locator("#document-row").waitFor({ state: "visible", timeout: 5000 }))
    const focusAfterInsert = await describeFocus(page)
    const chip = page.locator("#editor-root .milkdown a[href='https://drive.google.com/file/d/fakeDriveReport01/view']:not(.link-display)")
    const chipText = ((await chip.textContent().catch(() => "")) ?? "").trim()
    const chipStyle = await chip.evaluate((element) => ({ radius: getComputedStyle(element).borderRadius, display: getComputedStyle(element).display })).catch(() => null)
    await filesRow.click()
    await page.locator(".x-files-row[data-file-id='row-newer']").getByRole("button", { name: "Insert photo.png in the open document" }).click()
    const image = page.locator("#editor-root img[alt='photo.png'], #editor-root .milkdown-image-block img").first()
    const imageShown = await settled(image.waitFor({ state: "attached", timeout: 5000 }))
    const imageSrc = (await image.getAttribute("src").catch(() => "")) ?? ""
    record(
      "Insert adds a link chip for a file and an image for an image file, and the image shows a note that names the desktop app",
      backToDocument && focusAfterInsert.includes("ProseMirror") && chipText === "report [draft].pdf" && chipStyle?.radius === "999px" && imageShown && decodeURIComponent(imageSrc).includes("desktop app"),
      `back to the document=${backToDocument}, focus="${focusAfterInsert}", chip text=${JSON.stringify(chipText)}, chip style=${JSON.stringify(chipStyle)}, image shown=${imageShown}, image src starts=${JSON.stringify(decodeURIComponent(imageSrc).slice(0, 60))}`,
    )

    // The export text keeps the Drive links. Unit 28B: the Markdown source
    // of Side by side shows it.
    await page.getByRole("radio", { name: "Side by side" }).click()
    await settled(page.locator(".x-source .cm-content").waitFor({ state: "visible", timeout: 5000 }))
    await page.waitForTimeout(500)
    const exported = await readSourceText(page)
    await page.getByRole("radio", { name: "Editor" }).click()
    record(
      "The Markdown export keeps the Drive view address of the chip and of the image",
      (exported ?? "").includes("[report \\[draft\\].pdf](https://drive.google.com/file/d/fakeDriveReport01/view)") &&
        (exported ?? "").includes("![photo.png](https://drive.google.com/file/d/fakeDrivePhoto02/view)"),
      `export text=${JSON.stringify((exported ?? "").slice(0, 300))}`,
    )

    // 5. Open in browser, a click on a chip, and Copy link. Unit 28A: a plain
    // click on a chip edits its text and opens nothing. Cmd+click (Ctrl+click)
    // opens the Drive page.
    const [plainPopup] = await Promise.all([context.waitForEvent("page", { timeout: 1500 }).catch(() => null), chip.click()])
    await plainPopup?.close()
    const [chipPopup] = await Promise.all([context.waitForEvent("page", { timeout: 5000 }).catch(() => null), chip.click({ modifiers: [mod === "Meta" ? "Meta" : "Control"] })])
    const chipPopupUrl = chipPopup?.url() ?? ""
    await chipPopup?.close()
    await filesRow.click()
    const [openPopup] = await Promise.all([
      context.waitForEvent("page", { timeout: 5000 }).catch(() => null),
      reportRow.getByRole("button", { name: "Open report [draft].pdf in the browser" }).click(),
    ])
    const openPopupUrl = openPopup?.url() ?? ""
    await openPopup?.close()
    await reportRow.getByRole("button", { name: "Copy the link of report [draft].pdf" }).click()
    await page.waitForTimeout(300)
    const copyMessage = (await messageText()) ?? ""
    const clipboard = await page.evaluate(() => navigator.clipboard.readText()).catch((error) => `unreadable: ${error}`)
    const viewUrl = "https://drive.google.com/file/d/fakeDriveReport01/view"
    record(
      "A plain click on a chip opens nothing, Cmd+click on a chip and Open in browser open the Drive page, and Copy link copies the view address",
      plainPopup === null &&
        chipPopupUrl === viewUrl && openPopupUrl === viewUrl && copyMessage.startsWith("Copied the link") && clipboard === viewUrl,
      `plain click opened=${JSON.stringify(plainPopup?.url() ?? null)}, chip opened=${JSON.stringify(chipPopupUrl)}, Open in browser opened=${JSON.stringify(openPopupUrl)}, message=${JSON.stringify(copyMessage)}, clipboard=${JSON.stringify(clipboard)}, local Drive answers=${drivePages.length}`,
    )

    // 6. Settings, File storage.
    await page.keyboard.press("Escape")
    await page.keyboard.press(`${mod}+Comma`)
    await page.locator(".x-settings-nav-item", { hasText: "File storage" }).click()
    const storage = page.locator(".x-settings-file-storage")
    const storageState = await storage.getAttribute("data-state")
    const storageText = ((await page.locator(".x-settings-file-storage-summary").textContent()) ?? "").trim()
    const loginVisible = await page.locator(".x-settings-file-storage-login").isVisible()
    const limitText = ((await page.locator(".x-settings-file-storage-limit").textContent()) ?? "").trim()
    record(
      "Settings, File storage, names the desktop app in a browser, with no Log in button, and shows the limit of 100 MB",
      storageState === "browser" && storageText.includes("desktop app") && !loginVisible && limitText.includes("100 MB"),
      `state="${storageState}", summary=${JSON.stringify(storageText)}, Log in visible=${loginVisible}, limit=${JSON.stringify(limitText)}`,
    )
    await page.keyboard.press("Escape")

    // 7. Escape in the Files view goes back to the document.
    await filesRow.click()
    await page.locator(".x-files-title").focus()
    await page.keyboard.press("Escape")
    const afterEscape = await describeFocus(page)
    const viewHidden = await view.isHidden()
    record("Escape in the Files view goes back to the document, with the focus in the editor", viewHidden && afterEscape.includes("ProseMirror"), `view hidden=${viewHidden}, focus="${afterEscape}"`)

    // 8. Unit 26B-fix, F11: two uploads of other machines, one with no
    // progress for 20 minutes and one with progress now.
    const stalledAt = Date.now()
    await addRemoteFileRows(hubUrl, [
      { id: "row-stalled", name: "stalled.zip", size: 5_000_000, mimeType: "application/zip", uploadedAt: stalledAt - 25 * 60_000, updatedAt: stalledAt - 20 * 60_000, machine: "my-linux", state: "uploading" },
      { id: "row-live", name: "live.zip", size: 5_000_000, mimeType: "application/zip", uploadedAt: stalledAt - 25 * 60_000, updatedAt: stalledAt, machine: "my-mini", state: "uploading" },
    ])
    await filesRow.click()
    const stalledRow = page.locator(".x-files-row[data-file-id='row-stalled']")
    const liveRow = page.locator(".x-files-row[data-file-id='row-live']")
    const bothShown = await settled(Promise.all([stalledRow.waitFor({ timeout: TIMEOUT_MS }), liveRow.waitFor({ timeout: TIMEOUT_MS })]))
    const readStalled = (row) =>
      row.evaluate((element) => ({
        stalled: element.getAttribute("data-stalled"),
        status: element.querySelector(".x-files-row-status")?.textContent ?? "",
        colour: getComputedStyle(element.querySelector(".x-files-row-status")).color,
        actions: [...element.querySelectorAll(".x-files-action")].map((button) => button.textContent),
      }))
    const stalledFacts = bothShown ? await readStalled(stalledRow) : null
    const liveFacts = bothShown ? await readStalled(liveRow) : null
    record(
      "An upload of another machine with no progress for more than 15 minutes shows as stalled in the warning colour, with Remove, and a fresh upload shows Uploading on that machine",
      stalledFacts?.stalled === "true" &&
        stalledFacts.status.startsWith("Stalled on my-linux: no progress for more than 15 minutes.") &&
        JSON.stringify(stalledFacts.actions) === JSON.stringify(["Remove"]) &&
        liveFacts?.stalled === "false" &&
        liveFacts.status === "Uploading on my-mini" &&
        stalledFacts.colour !== liveFacts.colour,
      `stalled row=${JSON.stringify(stalledFacts)}, fresh row=${JSON.stringify(liveFacts)}`,
    )

    // Every theme: the table takes the chrome colours of the theme.
    if (await view.isHidden()) await filesRow.click()
    const themes = await page.evaluate(() => {
      const select = document.querySelector(".x-toolbar select[aria-label='Document theme']")
      return select ? [...select.querySelectorAll("option")].map((option) => option.value) : []
    })
    const unreadable = []
    for (const theme of themes) {
      await page.evaluate((name) => document.documentElement.setAttribute("data-x-theme", name), theme)
      const colours = await page.evaluate(() => {
        const root = document.querySelector("#files-root")
        const cell = document.querySelector(".x-files-row td")
        const style = root ? getComputedStyle(root) : null
        return { background: style?.backgroundColor, color: cell ? getComputedStyle(cell).color : null, surface: getComputedStyle(document.documentElement).getPropertyValue("--x-surface-color").trim() }
      })
      if (!colours.background || colours.background === "rgba(0, 0, 0, 0)" || colours.background === colours.color) unreadable.push({ theme, ...colours })
    }
    await page.evaluate(() => document.documentElement.setAttribute("data-x-theme", "default"))
    record("The Files table has a solid background and a different text colour in every theme", themes.length === 14 && unreadable.length === 0, `themes=${themes.length}, unreadable=${JSON.stringify(unreadable)}`)

    // A narrow window: the table scrolls inside its box, and the page does not.
    await page.setViewportSize({ width: 700, height: 760 })
    const narrow = await page.evaluate(() => ({ pageOverflow: document.documentElement.scrollWidth > window.innerWidth + 1, wrap: getComputedStyle(document.querySelector(".x-files-table-wrap")).overflowX }))
    await page.setViewportSize({ width: 1280, height: 860 })
    record("In a 700 pixel window, the page has no side scroll and the table scrolls in its box", !narrow.pageOverflow && narrow.wrap === "auto", JSON.stringify(narrow))

    record("No console error in the page", consoleErrors.length === 0, consoleErrors.length === 0 ? "no console errors" : JSON.stringify(consoleErrors))
  } finally {
    await browser?.close().catch(() => {})
    await stop(preview)
    await stop(hub)
    await rm(dataDir, { recursive: true, force: true })
    await rm(filesDir, { recursive: true, force: true })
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
