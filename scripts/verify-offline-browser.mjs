#!/usr/bin/env node
// Unit 24C: a real browser check of the offline copy (S1) and of the
// full-text search of quick open (O1), in the plain web build with no
// Electron. It builds the editor, serves the build with `vite preview` on a
// loopback port, starts a test hub on a free port with Drive off, and drives
// headless Chromium through Playwright. A second client
// (`scripts/lib/remote-documents.mjs`) writes documents to the hub the way
// another machine does.
// 1. A document that the other client makes becomes available offline, and
//    its text is in the local IndexedDB copy, with no open.
// 2. Quick open finds a word that is only in the text of that document, and
//    Enter opens the document with the word selected.
// 3. While the page types, the queue opens no room. A document that the
//    other client deletes while it waits never opens a room, and the hub
//    does not get its room back.
// 4. Measure: 200 documents of mixed size (about 3 MB of text). The time of
//    the first pass, and the time of one quick open search.
// 5. With the hub stopped, a reload still finds a word of a document that
//    this page never opened.
//
// Usage: node scripts/verify-offline-browser.mjs [--skip-build] [--documents <n>]
// Prints one line per check and a RESULT line. Exit code 1 on a failure.
import { spawn, spawnSync } from "node:child_process"
import { existsSync } from "node:fs"
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises"
import net from "node:net"
import os from "node:os"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { chromium } from "playwright"
import { createRemoteDocuments, deleteRemoteDocument } from "./lib/remote-documents.mjs"

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const REPO_ROOT = path.resolve(__dirname, "..")
const HUB_DIR = path.join(REPO_ROOT, "packages/hub")
const EDITOR_DIR = path.join(REPO_ROOT, "packages/editor")
const TIMEOUT_MS = 15000
const MOD_KEY = process.platform === "darwin" ? "Meta" : "Control"
// `TYPING_IDLE_MS` in `packages/editor/src/offline/replication-queue.ts`.
const TYPING_IDLE_MS = 3000

function argValue(name, fallback) {
  const index = process.argv.indexOf(name)
  return index >= 0 ? (process.argv[index + 1] ?? fallback) : fallback
}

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

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

function roomOf(page) {
  return page.evaluate(() => new URL(location.href).searchParams.get("room"))
}

function offlineLine(page) {
  return page.evaluate(() => {
    const element = document.querySelector(".x-sidebar-offline")
    if (!element) return null
    const data = element.dataset
    return { text: element.textContent, hidden: element.hidden, state: data.state, available: Number(data.available), total: Number(data.total), pending: Number(data.pending) }
  })
}

// Resolves true when every document of the list is available offline and
// no job waits.
function waitForAllAvailable(page, minTotal, timeoutMs) {
  return page
    .waitForFunction(
      (min) => {
        const data = document.querySelector(".x-sidebar-offline")?.dataset
        return !!data && Number(data.total) >= min && data.available === data.total && data.pending === "0"
      },
      minTotal,
      { timeout: timeoutMs, polling: 50 },
    )
    .then(
      () => true,
      () => false,
    )
}

// Reads the rows of the local IndexedDB copy of `room` in the page, and
// tells whether one of them holds `word`. A Yjs update stores text as
// UTF-8, so an ASCII word is in the bytes as it is.
function localCopyHolds(page, room, word) {
  return page.evaluate(
    async ({ name, word }) => {
      const names = (await indexedDB.databases()).map((entry) => entry.name)
      if (!names.includes(name)) return { exists: false, holds: false, rows: 0 }
      const db = await new Promise((resolve, reject) => {
        const request = indexedDB.open(name)
        request.onsuccess = () => resolve(request.result)
        request.onerror = () => reject(request.error)
      })
      const rows = await new Promise((resolve, reject) => {
        const request = db.transaction(["updates"], "readonly").objectStore("updates").getAll()
        request.onsuccess = () => resolve(request.result)
        request.onerror = () => reject(request.error)
      })
      db.close()
      const decoder = new TextDecoder()
      return { exists: true, holds: rows.some((row) => decoder.decode(row).includes(word)), rows: rows.length }
    },
    { name: `x-editor:${room}`, word },
  )
}

function hasLocalDatabase(page, room) {
  return page.evaluate(async (name) => (await indexedDB.databases()).some((entry) => entry.name === name), `x-editor:${room}`)
}

async function hubTrashRooms(dataDir) {
  const dir = path.join(dataDir, "trash")
  if (!existsSync(dir)) return []
  const rooms = []
  for (const name of (await readdir(dir)).filter((entry) => entry.endsWith(".json"))) {
    try {
      rooms.push(JSON.parse(await readFile(path.join(dir, name), "utf-8")).room)
    } catch {
      // A file that the hub writes at this moment.
    }
  }
  return rooms
}

async function quickOpen(page, query) {
  await page.keyboard.press(`${MOD_KEY}+p`)
  await page.locator(".x-palette-backdrop:not([hidden])").waitFor({ timeout: 5000 })
  await page.keyboard.type(query)
  return page.locator(".x-palette-option").evaluateAll((rows) =>
    rows.map((row) => ({
      label: row.querySelector(".x-palette-option-label")?.textContent ?? "",
      snippet: row.querySelector(".x-palette-option-snippet")?.textContent ?? null,
      mark: row.querySelector(".x-palette-option-snippet mark")?.textContent ?? null,
    })),
  )
}

async function closePalette(page) {
  if (await page.locator(".x-palette-backdrop").isVisible()) await page.keyboard.press("Escape")
}

const VOCABULARY = "river stone paper window garden letter orange silver meadow harbor lantern velvet copper pepper thunder marble".split(" ")

// Paragraphs of about 500 characters each, up to `size` characters, with a
// word that only this document holds in the middle.
function paragraphsOf(size, uniqueWord, seed) {
  const paragraphs = []
  let length = 0
  let counter = seed
  while (length < size) {
    const words = []
    while (words.join(" ").length < 500) {
      counter = (counter * 1103515245 + 12345) % 2147483648
      words.push(VOCABULARY[(counter >>> 16) % VOCABULARY.length])
    }
    const text = words.join(" ")
    paragraphs.push(text)
    length += text.length
  }
  const middle = Math.floor(paragraphs.length / 2)
  paragraphs[middle] = `${paragraphs[middle]} ${uniqueWord}`
  return paragraphs
}

function median(values) {
  const sorted = [...values].sort((a, b) => a - b)
  return sorted[Math.floor(sorted.length / 2)] ?? 0
}

async function main() {
  if (!process.argv.includes("--skip-build")) {
    const build = spawnSync("pnpm", ["--filter", "@x-editor/editor", "build"], { cwd: REPO_ROOT, stdio: "inherit" })
    if (build.status !== 0) throw new Error("the editor build failed")
  }
  const documentCount = Number.parseInt(argValue("--documents", "200"), 10)
  const results = []
  const record = (check, passed, evidence) => {
    results.push({ check, passed })
    console.log(`${passed ? "PASS" : "FAIL"} | ${check} | ${evidence}`)
  }
  const measures = []
  const measure = (line) => {
    measures.push(line)
    console.log(`MEASURE | ${line}`)
  }

  const hubPort = await freePort()
  const previewPort = await freePort()
  const dataDir = await mkdtemp(path.join(os.tmpdir(), "x-editor-offline-browser-hub-"))
  const hubUrl = `ws://127.0.0.1:${hubPort}`
  const startHub = async () => {
    const child = spawn(process.execPath, ["--import", "tsx", path.join(HUB_DIR, "src/index.ts")], {
      cwd: HUB_DIR,
      env: { ...process.env, X_EDITOR_HUB_PORT: String(hubPort), X_EDITOR_HUB_DATA_DIR: dataDir, X_EDITOR_DRIVE: "0" },
      stdio: ["ignore", "pipe", "pipe"],
    })
    await waitForOutput(child, /x-editor hub is running/, TIMEOUT_MS)
    return child
  }
  let hub
  let preview
  let browser
  try {
    hub = await startHub()
    preview = spawn(path.join(EDITOR_DIR, "node_modules/.bin/vite"), ["preview", "--host", "localhost", "--port", String(previewPort), "--strictPort"], {
      cwd: EDITOR_DIR,
      env: process.env,
      stdio: ["ignore", "pipe", "pipe"],
    })
    await waitForOutput(preview, new RegExp(`localhost:${previewPort}`), TIMEOUT_MS)
    console.log(`Test hub ${hubUrl} (X_EDITOR_DRIVE=0), data dir ${dataDir}. Preview http://localhost:${previewPort}/`)

    // WHY the flags: the heap measure below needs an exact heap size and a
    // garbage collection before each reading.
    browser = await chromium.launch({ args: ["--enable-precise-memory-info", "--js-flags=--expose-gc"] })
    const page = await browser.newPage()
    const consoleErrors = []
    let collectErrors = true
    page.on("console", (message) => {
      if (collectErrors && message.type() === "error") consoleErrors.push(message.text())
    })
    page.on("pageerror", (error) => consoleErrors.push(String(error)))
    // Every WebSocket that the page opens, with the room in its address.
    const sockets = []
    page.on("websocket", (socket) => sockets.push({ room: decodeURIComponent(new URL(socket.url()).pathname.slice(1)), at: Date.now() }))
    const socketsTo = (room) => sockets.filter((entry) => entry.room === room)

    await page.goto(`http://localhost:${previewPort}/`)
    await page.locator("#editor-root .milkdown").first().waitFor({ timeout: TIMEOUT_MS })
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
    record("Browser page connects to the test hub", synced, `connection label Synced=${synced}`)
    const startRoom = await roomOf(page)

    // 1. Offline copy of a document that another client made.
    const suffix = Math.random().toString(36).slice(2, 8)
    const target = { id: crypto.randomUUID(), title: `Offline Target ${suffix}`, word: `zephyrquartz${suffix}` }
    await createRemoteDocuments(hubUrl, [{ id: target.id, title: target.title, paragraphs: ["The first paragraph.", `The hidden word is ${target.word} in this text.`] }])
    const available = await waitForAllAvailable(page, 2, TIMEOUT_MS)
    const line = await offlineLine(page)
    const local = await localCopyHolds(page, target.id, target.word)
    record(
      "Offline copy: a document that another client made becomes available offline, with no open",
      available && local.holds && (await roomOf(page)) === startRoom && socketsTo(target.id).length >= 1,
      `line="${line?.text}" (${line?.available}/${line?.total}, pending ${line?.pending}), local copy exists=${local.exists}, holds the word=${local.holds}, rows=${local.rows}, open room unchanged=${(await roomOf(page)) === startRoom}, sockets to the room=${socketsTo(target.id).length}`,
    )

    // 2. Quick open finds the word in the text, and opens the document with
    //    the word selected.
    const rows = await quickOpen(page, target.word)
    await page.keyboard.press("Enter")
    const opened = await page
      .waitForFunction((room) => new URL(location.href).searchParams.get("room") === room, target.id, { timeout: TIMEOUT_MS })
      .then(
        () => true,
        () => false,
      )
    const selected = await page
      .waitForFunction((word) => window.getSelection()?.toString() === word, target.word, { timeout: 5000 })
      .then(
        () => true,
        () => false,
      )
    await closePalette(page)
    record(
      "Quick open: finds a word that is only in the text of a document that this page never opened, and selects it",
      rows.length === 1 && rows[0]?.label === target.title && rows[0]?.mark === target.word && opened && selected,
      `rows=${JSON.stringify(rows)}, opened the document=${opened}, selection is the word=${selected}`,
    )

    // 3. The queue pauses while the page types. A document that another
    //    client deletes while it waits never opens a room.
    await page.getByRole("button", { name: "New document", exact: true }).click()
    await page.locator("#editor-root .milkdown [contenteditable='true']").first().click()
    const kept = { id: crypto.randomUUID(), title: `Kept While Typing ${suffix}` }
    const removed = { id: crypto.randomUUID(), title: `Removed While Waiting ${suffix}` }
    const typing = page.keyboard.type("typing keeps the queue paused ".repeat(2), { delay: 100 })
    await sleep(800)
    await createRemoteDocuments(hubUrl, [
      { id: kept.id, title: kept.title, paragraphs: ["kept text"] },
      { id: removed.id, title: removed.title, paragraphs: ["removed text"] },
    ])
    const listed = await page
      .waitForFunction((ids) => ids.every((id) => document.querySelector(`.x-sidebar-item[data-document-id="${id}"]`)), [kept.id, removed.id], { timeout: TIMEOUT_MS })
      .then(
        () => true,
        () => false,
      )
    const whileTyping = await offlineLine(page)
    const socketsWhileTyping = socketsTo(kept.id).length + socketsTo(removed.id).length
    await deleteRemoteDocument(hubUrl, removed.id, removed.title)
    const removedFromList = await page
      .waitForFunction((id) => !document.querySelector(`.x-sidebar-item[data-document-id="${id}"]`), removed.id, { timeout: TIMEOUT_MS })
      .then(
        () => true,
        () => false,
      )
    await typing
    const typingEnd = Date.now()
    const drained = await waitForAllAvailable(page, 3, TYPING_IDLE_MS + TIMEOUT_MS)
    const keptSocket = socketsTo(kept.id)[0]
    const resumeDelay = keptSocket ? keptSocket.at - typingEnd : null
    record(
      "Offline copy: the queue opens no room while the page types, and goes on after the idle time",
      listed && whileTyping?.state === "paused" && whileTyping.pending >= 1 && socketsWhileTyping === 0 && drained && resumeDelay !== null && resumeDelay >= TYPING_IDLE_MS - 1000,
      `both rows listed=${listed}, line while typing=${JSON.stringify(whileTyping)}, room sockets while typing=${socketsWhileTyping}, all available after=${drained}, first socket of the kept document ${resumeDelay} ms after the last key (idle time ${TYPING_IDLE_MS} ms)`,
    )
    await sleep(1500)
    const trash = await hubTrashRooms(dataDir)
    const removedFile = existsSync(path.join(dataDir, `${removed.id}.ybin`))
    const removedLocal = await hasLocalDatabase(page, removed.id)
    record(
      "Offline copy: a document deleted while it waited never opens a room, and the hub does not get its room back",
      removedFromList && socketsTo(removed.id).length === 0 && !removedFile && !removedLocal && trash.filter((room) => room === removed.id).length === 1,
      `left the list=${removedFromList}, sockets to its room=${socketsTo(removed.id).length}, hub room file after 1.5 s=${removedFile}, local copy=${removedLocal}, hub trash items of the room=${trash.filter((room) => room === removed.id).length}`,
    )
    record("No console error in the page while the hub runs", consoleErrors.length === 0, consoleErrors.length === 0 ? "no console errors" : JSON.stringify(consoleErrors))

    // 4. Measure: many documents of mixed size.
    const sizes = Array.from({ length: documentCount }, (_, index) => (index % 20 === 19 ? 200_000 : index % 5 === 4 ? 20_000 : 1_000))
    const many = sizes.map((size, index) => ({
      id: crypto.randomUUID(),
      title: `Measure ${String(index).padStart(3, "0")}`,
      word: `measure${index}word${suffix}`,
      paragraphs: paragraphsOf(size, `measure${index}word${suffix}`, index + 1),
      updatedAt: Date.now() - index * 1000,
    }))
    const totalChars = many.reduce((sum, document) => sum + document.paragraphs.join("").length, 0)
    const readHeap = () =>
      page.evaluate(() => {
        window.gc?.()
        return performance.memory?.usedJSHeapSize ?? null
      })
    const heapBefore = await readHeap()
    const writeStart = Date.now()
    await createRemoteDocuments(hubUrl, many)
    const passStart = Date.now()
    const allCopied = await waitForAllAvailable(page, documentCount + 4, 180_000)
    const passMs = Date.now() - passStart
    const heapAfter = await readHeap()
    measure(`${documentCount} documents, ${totalChars} characters of text, written to the hub in ${passStart - writeStart} ms`)
    measure(`first pass with the hub: every document available offline ${passMs} ms after the index entries (all copied=${allCopied})`)
    if (heapBefore !== null && heapAfter !== null) measure(`JS heap of the page: ${(heapBefore / 1e6).toFixed(1)} MB before, ${(heapAfter / 1e6).toFixed(1)} MB after the pass`)

    const probe = many[Math.floor(documentCount * 0.75)]
    await page.keyboard.press(`${MOD_KEY}+p`)
    await page.locator(".x-palette-backdrop:not([hidden])").waitFor({ timeout: 5000 })
    const queries = []
    for (let length = 1; length <= probe.word.length; length += 1) queries.push(probe.word.slice(0, length))
    queries.push("river stone", "no such text anywhere")
    const timings = await page.evaluate((list) => {
      const input = document.querySelector(".x-palette-input")
      const values = []
      for (let round = 0; round < 3; round += 1) {
        for (const query of list) {
          input.value = query
          const start = performance.now()
          input.dispatchEvent(new Event("input"))
          values.push(performance.now() - start)
        }
      }
      return values
    }, queries)
    const probeRows = await page.locator(".x-palette-option-label").allTextContents()
    await closePalette(page)
    measure(`quick open search and list render, ${timings.length} key presses: median ${median(timings).toFixed(2)} ms, worst ${Math.max(...timings).toFixed(2)} ms`)
    record(
      `Measure: ${documentCount} documents become available offline, and a quick open search takes under 50 ms`,
      allCopied && Math.max(...timings) < 50 && probeRows.length === 0,
      `pass ${passMs} ms, search median ${median(timings).toFixed(2)} ms, worst ${Math.max(...timings).toFixed(2)} ms, rows for the last query "no such text anywhere"=${probeRows.length}`,
    )

    // 5. No hub: a reload still searches the local copies.
    collectErrors = false
    await stop(hub)
    const reloadStart = Date.now()
    await page.reload()
    await page.locator("#editor-root .milkdown").first().waitFor({ timeout: TIMEOUT_MS })
    const localPass = await waitForAllAvailable(page, documentCount + 4, 180_000)
    const localPassMs = Date.now() - reloadStart
    measure(`reload with no hub: the local pass read ${documentCount + 4} documents in ${localPassMs} ms after the reload`)
    const offlineProbe = many[Math.floor(documentCount / 3)]
    const offlineRows = await quickOpen(page, offlineProbe.word)
    await closePalette(page)
    const label = (await page.locator(".x-connection-label").textContent()) ?? ""
    record(
      "Offline search: with the hub stopped, a reload still finds a word of a document that this page never opened",
      localPass && label !== "Synced" && offlineRows.length === 1 && offlineRows[0]?.label === offlineProbe.title && offlineRows[0]?.mark === offlineProbe.word,
      `connection label="${label}", local pass done=${localPass}, rows=${JSON.stringify(offlineRows)}`,
    )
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
