#!/usr/bin/env node
// Unit 24B, S2: a real browser check of the hub trash in the plain web
// build, with no Electron. It builds the editor, serves the build with
// `vite preview` on a loopback port, starts a test hub on a free port with
// Drive off, and drives headless Chromium through Playwright:
// 1. connect the page to the hub through the connection panel,
// 2. make a document with a title and body text, and delete it,
// 3. open the sidebar Trash dialog and find the row,
// 4. press Restore, and check the new document, its title and text, and
//    the hub trash folder.
// Unit 25A adds:
// 5. Undo from the delete toast leaves no copy in the hub trash, and the old
//    room leaves the hub.
// 6. A delete while the page is disconnected waits in the queue. Another
//    client edits the room on the hub first. At the reconnect, the hub keeps
//    the room (409), and the document comes back to the list with the edit.
// Unit 34D adds:
// 7. The same flow, but the other client only removes text. The delete body
//    carries a Yjs snapshot, so the hub keeps the room (409) here too.
// 8. A document with a color tag goes to the hub Trash with its tag, and a
//    restore gives the tag back.
// The page origin is `http://localhost:<port>`, a loopback origin that the
// hub origin policy allows, so the browser `fetch` path runs, not the
// desktop main process path.
//
// Usage: node scripts/verify-trash-browser.mjs [--skip-build] [--screenshots <dir>]
// Prints one line per check and a RESULT line. Exit code 1 on a failure.
// `--screenshots <dir>` saves a picture of the restored tagged document.
import { spawn, spawnSync } from "node:child_process"
import { existsSync } from "node:fs"
import { mkdir, mkdtemp, readdir, readFile, rm } from "node:fs/promises"
import net from "node:net"
import os from "node:os"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { chromium } from "playwright"
import { editRoom } from "./lib/remote-documents.mjs"

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const REPO_ROOT = path.resolve(__dirname, "..")
const HUB_DIR = path.join(REPO_ROOT, "packages/hub")
const EDITOR_DIR = path.join(REPO_ROOT, "packages/editor")
const TIMEOUT_MS = 15000
const screenshotFlag = process.argv.indexOf("--screenshots")
const screenshotDir = screenshotFlag >= 0 ? (process.argv[screenshotFlag + 1] ?? null) : null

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

async function hubTrash(dataDir) {
  const dir = path.join(dataDir, "trash")
  if (!existsSync(dir)) return []
  const items = []
  for (const name of (await readdir(dir)).filter((entry) => entry.endsWith(".json"))) {
    try {
      items.push(JSON.parse(await readFile(path.join(dir, name), "utf-8")))
    } catch {
      // A file that the hub writes at this moment.
    }
  }
  return items
}

async function poll(check, timeoutMs) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (await check()) return true
    await new Promise((resolve) => setTimeout(resolve, 100))
  }
  return check()
}

function roomOf(page) {
  return page.evaluate(() => new URL(location.href).searchParams.get("room"))
}

// Unit 34B: the row buttons moved into the row menu. Open the menu of the
// open row with its "..." button, then press one item.
async function deleteOpenDocument(page) {
  await page.locator(".x-sidebar-item.is-current .x-sidebar-item-menu").click()
  await page.locator('.x-row-menu-item[data-action="delete"]').click()
}

// A new document with a title and body text. Resolves its room name.
async function makeDocument(page, title, body) {
  const before = await roomOf(page)
  await page.getByRole("button", { name: "New document", exact: true }).click()
  await page.waitForFunction((previous) => new URL(location.href).searchParams.get("room") !== previous, before, { timeout: TIMEOUT_MS })
  await page.locator("#editor-root .milkdown").first().waitFor({ timeout: TIMEOUT_MS })
  await page.locator(".x-title-input").click()
  await page.locator(".x-title-input").fill(title)
  await page.locator(".x-title-input").press("Enter")
  await page.keyboard.type(body)
  return roomOf(page)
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
  const dataDir = await mkdtemp(path.join(os.tmpdir(), "x-editor-trash-browser-hub-"))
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
    console.log(`Test hub ws://127.0.0.1:${hubPort} (X_EDITOR_DRIVE=0), data dir ${dataDir}. Preview http://localhost:${previewPort}/`)

    browser = await chromium.launch()
    const page = await browser.newPage()
    const consoleErrors = []
    page.on("console", (message) => {
      if (message.type() === "error") consoleErrors.push(message.text())
    })
    page.on("pageerror", (error) => consoleErrors.push(String(error)))
    await page.goto(`http://localhost:${previewPort}/`)
    await page.locator("#editor-root .milkdown").first().waitFor({ timeout: TIMEOUT_MS })

    // 1. Connect through the connection panel, the way a user does.
    await page.locator(".x-connection-toggle").click()
    await page.locator(".x-connection-input").fill(`ws://127.0.0.1:${hubPort}`)
    await page.getByRole("button", { name: "Connect", exact: true }).click()
    const synced = await page
      .waitForFunction(() => document.querySelector(".x-connection-label")?.textContent === "Synced", null, { timeout: TIMEOUT_MS })
      .then(
        () => true,
        () => false,
      )
    await page.keyboard.press("Escape")
    record("Browser page connects to the test hub", synced, `connection label Synced=${synced}`)

    // 2. A document with a title and text, then a delete.
    const title = "Browser Trash Target"
    const body = "Browser trash body text"
    const before = await roomOf(page)
    await page.getByRole("button", { name: "New document", exact: true }).click()
    await page.waitForFunction((previous) => new URL(location.href).searchParams.get("room") !== previous, before, { timeout: TIMEOUT_MS })
    const room = await roomOf(page)
    await page.locator("#editor-root .milkdown").first().waitFor({ timeout: TIMEOUT_MS })
    await page.locator(".x-title-input").click()
    await page.locator(".x-title-input").fill(title)
    await page.locator(".x-title-input").press("Enter")
    await page.keyboard.type(body)
    const roomFile = path.join(dataDir, `${room}.ybin`)
    const saved = await poll(() => existsSync(roomFile), TIMEOUT_MS)
    await deleteOpenDocument(page)
    // Unit 25A: the hub delete waits until the undo ends. Dismiss ends it.
    await page.locator(".x-undo-toast-dismiss").click({ timeout: TIMEOUT_MS })
    const trashed = await poll(async () => (await hubTrash(dataDir)).some((item) => item.title === title && item.room === room), TIMEOUT_MS)
    record("Delete moves the document into the hub trash with its title", saved && trashed && !existsSync(roomFile), `room=${room}, hub room file saved=${saved}, in hub trash=${trashed}, room file gone=${!existsSync(roomFile)}`)

    // 3. The Trash dialog lists it.
    await page.getByRole("button", { name: "Trash", exact: true }).click()
    const row = page.locator(".x-trash-item", { hasText: title }).first()
    const listed = await row.waitFor({ timeout: TIMEOUT_MS }).then(
      () => true,
      () => false,
    )
    const date = listed ? ((await row.locator(".x-trash-item-date").textContent()) ?? "") : ""
    const status = (await page.locator(".x-trash-status").textContent()) ?? ""
    record("Trash dialog lists the item with its title and delete date", listed && date.startsWith("Deleted "), `row shown=${listed}, date="${date}", status="${status}"`)

    // 4. Restore makes a new document.
    let restored = null
    if (listed) {
      await row.getByRole("button", { name: `Restore ${title}`, exact: true }).click()
      restored = await page
        .waitForFunction(
          (skip) => {
            const current = new URL(location.href).searchParams.get("room")
            return current !== null && !skip.includes(current) ? current : null
          },
          [before, room],
          { timeout: TIMEOUT_MS },
        )
        .then(
          (handle) => handle.jsonValue(),
          () => null,
        )
    }
    const textBack = await page
      .waitForFunction((text) => (document.querySelector("#editor-root")?.textContent ?? "").includes(text), body, { timeout: TIMEOUT_MS })
      .then(
        () => true,
        () => false,
      )
    const currentTitle = (await page.locator(".x-sidebar-item.is-current .x-sidebar-item-title").textContent().catch(() => "")) ?? ""
    const leftTrash = await poll(async () => !(await hubTrash(dataDir)).some((item) => item.title === title), TIMEOUT_MS)
    const newFile = restored !== null && existsSync(path.join(dataDir, `${restored}.ybin`))
    record(
      "Restore opens a new document with the old title and text, and the item leaves the hub trash",
      restored !== null && restored !== room && textBack && currentTitle === title && leftTrash && newFile,
      `new room=${restored} (deleted ${room}), text back=${textBack}, title="${currentTitle}", left the hub trash=${leftTrash}, hub room file of the new room=${newFile}`,
    )

    // A reload keeps the restored document in the list.
    await page.reload()
    await page.locator("#editor-root .milkdown").first().waitFor({ timeout: TIMEOUT_MS })
    const afterReload = await page.locator(".x-sidebar-item-title", { hasText: title }).count()
    record("The restored document stays in the list after a reload", afterReload === 1, `rows with the title after reload=${afterReload}`)
    record("No console error in the page", consoleErrors.length === 0, consoleErrors.length === 0 ? "no console errors" : JSON.stringify(consoleErrors))
    const errorsBeforeQueue = consoleErrors.length

    // 5. Unit 25A: Undo leaves no copy in the hub trash.
    const undoTitle = "Browser Undo Target"
    const undoRoom = await makeDocument(page, undoTitle, "Browser undo body text")
    const undoFile = path.join(dataDir, `${undoRoom}.ybin`)
    const undoSaved = await poll(() => existsSync(undoFile), TIMEOUT_MS)
    await deleteOpenDocument(page)
    await page.locator(".x-undo-toast-action").click({ timeout: TIMEOUT_MS })
    const restoredRows = await page
      .waitForFunction((want) => [...document.querySelectorAll(".x-sidebar-item-title")].filter((element) => element.textContent === want).length === 1, undoTitle, { timeout: TIMEOUT_MS })
      .then(
        () => true,
        () => false,
      )
    // The drop of the old room waits until the restored room is on the hub.
    const oldGone = await poll(() => !existsSync(undoFile), 3 * TIMEOUT_MS)
    const undoTrash = (await hubTrash(dataDir)).filter((item) => item.room === undoRoom || item.title === undoTitle).length
    await page.getByRole("button", { name: "Trash", exact: true }).click()
    await page
      .waitForFunction(() => document.querySelector(".x-trash-item") !== null || !["", "Loading the trash."].includes(document.querySelector(".x-trash-status")?.textContent ?? ""), null, { timeout: TIMEOUT_MS })
      .catch(() => {})
    const undoListed = await page.locator(".x-trash-item", { hasText: undoTitle }).count()
    await page.keyboard.press("Escape")
    record(
      "Undo restores the document once, and leaves no copy in the hub trash, and the old room leaves the hub",
      undoSaved && restoredRows && oldGone && undoTrash === 0 && undoListed === 0,
      `old room=${undoRoom}, hub room file saved=${undoSaved}, one row with the title after the undo=${restoredRows}, old room file gone=${oldGone}, hub trash items for it=${undoTrash}, Trash dialog rows for it=${undoListed}`,
    )

    // 6. Unit 25A: a queued delete does not remove a room that another
    // client changed after the delete.
    const keptTitle = "Browser Kept Target"
    const keptRoom = await makeDocument(page, keptTitle, "Browser kept first text")
    const keptFile = path.join(dataDir, `${keptRoom}.ybin`)
    const keptSaved = await poll(() => existsSync(keptFile), TIMEOUT_MS)
    // The index holds the title on the hub before the page goes offline.
    await new Promise((resolve) => setTimeout(resolve, 1500))
    await page.locator(".x-connection-toggle").click()
    await page.getByRole("button", { name: "Disconnect", exact: true }).click()
    await page.keyboard.press("Escape")
    await deleteOpenDocument(page)
    await page.locator(".x-undo-toast-dismiss").click({ timeout: TIMEOUT_MS })
    const queued = await page.evaluate((room) => localStorage.getItem(`x-editor.hub-delete.${room}`) !== null, keptRoom)
    const leftList = (await page.locator(".x-sidebar-item-title", { hasText: keptTitle }).count()) === 0
    const laterEdit = "later edit from another machine"
    await editRoom(`ws://127.0.0.1:${hubPort}`, keptRoom, (doc, Y) => {
      const element = new Y.XmlElement("paragraph")
      element.insert(0, [new Y.XmlText(laterEdit)])
      const fragment = doc.getXmlFragment("prosemirror")
      fragment.insert(fragment.length, [element])
    })
    await page.locator(".x-connection-toggle").click()
    await page.getByRole("button", { name: "Connect", exact: true }).click()
    await page.keyboard.press("Escape")
    const back = await page
      .waitForFunction((id) => document.querySelector(`.x-sidebar-item[data-document-id="${id}"]`) !== null, keptRoom, { timeout: TIMEOUT_MS })
      .then(
        () => true,
        () => false,
      )
    const alertText = (await page.locator(".x-app-alert").textContent().catch(() => "")) ?? ""
    const queueEmpty = await poll(() => page.evaluate((room) => localStorage.getItem(`x-editor.hub-delete.${room}`) === null, keptRoom), TIMEOUT_MS)
    if (back) await page.locator(`.x-sidebar-item[data-document-id="${keptRoom}"] .x-sidebar-item-title`).click()
    const showsEdit = await page
      .waitForFunction((text) => (document.querySelector("#editor-root")?.textContent ?? "").includes(text), laterEdit, { timeout: TIMEOUT_MS })
      .then(
        () => true,
        () => false,
      )
    const keptTrash = (await hubTrash(dataDir)).filter((item) => item.room === keptRoom).length
    record(
      "A delete while disconnected waits in the queue, and does not remove a room that another client changed after it: the document comes back with the change",
      keptSaved && queued && leftList && back && queueEmpty && showsEdit && existsSync(keptFile) && keptTrash === 0,
      `room=${keptRoom}, saved=${keptSaved}, queued while disconnected=${queued}, left the list=${leftList}, back in the list after the reconnect=${back}, alert="${alertText}", queue empty=${queueEmpty}, shows the later edit=${showsEdit}, hub room file kept=${existsSync(keptFile)}, hub trash items for it=${keptTrash}`,
    )

    // 7. Unit 34D (sync gap 2): the same flow, but the other client only
    // removes text. A removal adds no Yjs item, so only the snapshot in the
    // delete body (vector plus delete set) lets the hub see it.
    const gapTitle = "Browser Gap Two Target"
    const gapKeep = "Gap two keeps this"
    const gapRemove = ", and the other machine removes this"
    const gapRoom = await makeDocument(page, gapTitle, `${gapKeep}${gapRemove}`)
    const gapFile = path.join(dataDir, `${gapRoom}.ybin`)
    const gapSaved = await poll(() => existsSync(gapFile), TIMEOUT_MS)
    await new Promise((resolve) => setTimeout(resolve, 1500))
    await page.locator(".x-connection-toggle").click()
    await page.getByRole("button", { name: "Disconnect", exact: true }).click()
    await page.keyboard.press("Escape")
    await deleteOpenDocument(page)
    await page.locator(".x-undo-toast-dismiss").click({ timeout: TIMEOUT_MS })
    const gapQueued = await page.evaluate((room) => {
      const text = localStorage.getItem(`x-editor.hub-delete.${room}`)
      const body = text === null ? null : JSON.parse(text).body
      return { queued: text !== null, vector: typeof body?.seenStateVector === "string", snapshot: typeof body?.seenSnapshot === "string" }
    }, gapRoom)
    let removed = false
    await editRoom(`ws://127.0.0.1:${hubPort}`, gapRoom, (doc, Y) => {
      // Walk the body to the text node that holds the words, and remove them.
      const visit = (node) => {
        if (removed) return
        if (node instanceof Y.XmlText) {
          const text = node.toString()
          const at = text.indexOf(gapRemove)
          if (at >= 0) {
            node.delete(at, gapRemove.length)
            removed = true
          }
          return
        }
        for (const child of node.toArray()) visit(child)
      }
      visit(doc.getXmlFragment("prosemirror"))
    })
    await page.locator(".x-connection-toggle").click()
    await page.getByRole("button", { name: "Connect", exact: true }).click()
    await page.keyboard.press("Escape")
    const gapBack = await page
      .waitForFunction((id) => document.querySelector(`.x-sidebar-item[data-document-id="${id}"]`) !== null, gapRoom, { timeout: TIMEOUT_MS })
      .then(
        () => true,
        () => false,
      )
    const gapAlert = gapBack
      ? await page
          .waitForFunction((want) => (document.querySelector(".x-app-alert")?.textContent ?? "").includes(want), `"${gapTitle}" is back in the list`, { timeout: TIMEOUT_MS })
          .then(
            () => true,
            () => false,
          )
      : false
    const gapAlertText = (await page.locator(".x-app-alert").textContent().catch(() => "")) ?? ""
    const gapQueueEmpty = await poll(() => page.evaluate((room) => localStorage.getItem(`x-editor.hub-delete.${room}`) === null, gapRoom), TIMEOUT_MS)
    if (gapBack) await page.locator(`.x-sidebar-item[data-document-id="${gapRoom}"] .x-sidebar-item-title`).click()
    const showsRemoval = gapBack
      ? await page
          .waitForFunction(
            ([keep, gone]) => {
              const text = document.querySelector("#editor-root")?.textContent ?? ""
              return text.includes(keep) && !text.includes(gone)
            },
            [gapKeep, gapRemove.slice(2)],
            { timeout: TIMEOUT_MS },
          )
          .then(
            () => true,
            () => false,
          )
      : false
    const gapTrash = (await hubTrash(dataDir)).filter((item) => item.room === gapRoom).length
    record(
      "Unit 34D: a queued delete does not remove a room where another client only removed text after it: the hub keeps the room, and the document comes back with the removal and the message",
      gapSaved && gapQueued.queued && gapQueued.vector && gapQueued.snapshot && removed && gapBack && gapAlert && gapQueueEmpty && showsRemoval && existsSync(gapFile) && gapTrash === 0,
      `room=${gapRoom}, saved=${gapSaved}, queued=${JSON.stringify(gapQueued)}, remote removal done=${removed}, back in the list=${gapBack}, alert="${gapAlertText}", queue empty=${gapQueueEmpty}, shows the text without the removed words=${showsRemoval}, hub room file kept=${existsSync(gapFile)}, hub trash items for it=${gapTrash}`,
    )

    // 8. Unit 34D (Q-A 9.7): a restore from the hub Trash keeps the color tag.
    const tagTitle = "Browser Tagged Target"
    const tagRoom = await makeDocument(page, tagTitle, "Browser tagged body text")
    const tagFile = path.join(dataDir, `${tagRoom}.ybin`)
    const tagSaved = await poll(() => existsSync(tagFile), TIMEOUT_MS)
    await page.locator(".x-sidebar-item.is-current .x-sidebar-item-menu").click()
    await page.locator('.x-row-menu-item[data-action="color"]').click()
    await page.locator('.x-row-menu-item[data-color="green"]').click()
    const tagRow = (id) => `.x-sidebar-item[data-document-id="${id}"]`
    const tinted = await poll(() => page.evaluate((selector) => document.querySelector(selector)?.getAttribute("data-tint") === "green", tagRow(tagRoom)), TIMEOUT_MS)
    // The index holds the tag on the hub before the delete.
    await new Promise((resolve) => setTimeout(resolve, 1500))
    await deleteOpenDocument(page)
    await page.locator(".x-undo-toast-dismiss").click({ timeout: TIMEOUT_MS })
    const tagTrashed = await poll(async () => (await hubTrash(dataDir)).some((item) => item.room === tagRoom && item.colorTag === "green"), TIMEOUT_MS)
    await page.getByRole("button", { name: "Trash", exact: true }).click()
    const tagItem = page.locator(".x-trash-item", { hasText: tagTitle }).first()
    const tagListed = await tagItem.waitFor({ timeout: TIMEOUT_MS }).then(
      () => true,
      () => false,
    )
    let tagRestored = null
    if (tagListed) {
      const openBefore = await roomOf(page)
      await tagItem.getByRole("button", { name: `Restore ${tagTitle}`, exact: true }).click()
      tagRestored = await page
        .waitForFunction(
          (skip) => {
            const current = new URL(location.href).searchParams.get("room")
            return current !== null && !skip.includes(current) ? current : null
          },
          [tagRoom, openBefore],
          { timeout: TIMEOUT_MS },
        )
        .then(
          (handle) => handle.jsonValue(),
          () => null,
        )
    }
    await page.mouse.move(900, 600)
    const restoredTint =
      tagRestored === null ? null : await poll(() => page.evaluate((selector) => document.querySelector(selector)?.getAttribute("data-tint") === "green", tagRow(tagRestored)), TIMEOUT_MS)
    if (screenshotDir) {
      await mkdir(screenshotDir, { recursive: true })
      await page.screenshot({ path: path.join(screenshotDir, "trash-restore-color-tag.png") })
    }
    await page.reload()
    await page.locator("#editor-root .milkdown").first().waitFor({ timeout: TIMEOUT_MS })
    const tintAfterReload =
      tagRestored === null ? null : await poll(() => page.evaluate((selector) => document.querySelector(selector)?.getAttribute("data-tint") === "green", tagRow(tagRestored)), TIMEOUT_MS)
    record(
      "Unit 34D: a restore from the hub Trash keeps the color tag of the document, also after a reload",
      tagSaved && tinted && tagTrashed && tagListed && tagRestored !== null && restoredTint === true && tintAfterReload === true,
      `room=${tagRoom}, saved=${tagSaved}, row tinted green before the delete=${tinted}, hub trash item colorTag green=${tagTrashed}, listed in Trash=${tagListed}, new room=${tagRestored}, restored row tinted green=${restoredTint}, after reload=${tintAfterReload}`,
    )

    // The browser logs each 4xx answer of a fetch as a console error. The
    // hub answers 409 for the kept room, and can answer 412 for the undo
    // drop before the restored room reaches it. Every other error fails.
    const unexpected = consoleErrors.slice(errorsBeforeQueue).filter((text) => !/the server responded with a status of (409|412)/.test(text))
    record("No other console error during the queue checks", unexpected.length === 0, `errors=${JSON.stringify(consoleErrors.slice(errorsBeforeQueue))}`)
  } finally {
    await browser?.close().catch(() => {})
    await stop(preview)
    await stop(hub)
    await rm(dataDir, { recursive: true, force: true })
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
