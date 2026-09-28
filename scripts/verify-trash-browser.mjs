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
// The page origin is `http://localhost:<port>`, a loopback origin that the
// hub origin policy allows, so the browser `fetch` path runs, not the
// desktop main process path.
//
// Usage: node scripts/verify-trash-browser.mjs [--skip-build]
// Prints one line per check and a RESULT line. Exit code 1 on a failure.
import { spawn, spawnSync } from "node:child_process"
import { existsSync } from "node:fs"
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises"
import net from "node:net"
import os from "node:os"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { chromium } from "playwright"

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const REPO_ROOT = path.resolve(__dirname, "..")
const HUB_DIR = path.join(REPO_ROOT, "packages/hub")
const EDITOR_DIR = path.join(REPO_ROOT, "packages/editor")
const TIMEOUT_MS = 15000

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
    await page.locator(".x-sidebar-item.is-current .x-sidebar-item-delete").click()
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
