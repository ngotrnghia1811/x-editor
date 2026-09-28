#!/usr/bin/env node
// Unit 24B diagnostic: does typed text survive a reload or a quit that comes
// at once after the last key? No hub is connected, so the local IndexedDB
// copy is the only copy of the text.
//
// Each try of the reload case makes a new document, types a unique line,
// and reloads the page with no wait. Each try of the quit case makes a new
// document, types a unique line, quits the app with no wait, and starts it
// again with the same profile. A try keeps the text when the whole line is
// in the editor after the reload or the restart.
//
// Usage: node scripts/diagnose-text-reload.mjs [--tries 8] [--skip-build]
// Prints one RESULT line per case and one summary line.
import { spawnSync } from "node:child_process"
import { mkdtemp, rm } from "node:fs/promises"
import { createRequire } from "node:module"
import os from "node:os"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { _electron } from "playwright"

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const REPO_ROOT = path.resolve(__dirname, "..")
const DESKTOP_DIR = path.join(REPO_ROOT, "packages/desktop")
const READY_TIMEOUT_MS = 15000
const TEXT_WAIT_MS = 3000

function readArgs() {
  const args = process.argv.slice(2)
  const triesIndex = args.indexOf("--tries")
  const tries = triesIndex >= 0 ? Number.parseInt(args[triesIndex + 1] ?? "8", 10) : 8
  return { tries: Number.isNaN(tries) ? 8 : tries, skipBuild: args.includes("--skip-build") }
}

function build(label, args) {
  console.log(`Building: ${label}...`)
  const result = spawnSync("pnpm", args, { cwd: REPO_ROOT, stdio: "inherit" })
  if (result.status !== 0) throw new Error(`Build step failed: ${label}`)
}

function extraElectronArgs() {
  return (process.env["X_EDITOR_VERIFY_ELECTRON_ARGS"] ?? "").split(/\s+/).filter((arg) => arg.length > 0)
}

async function launch(executablePath, userDataDir, hubDataDir) {
  const app = await _electron.launch({
    executablePath,
    args: [".", `--user-data-dir=${userDataDir}`, ...extraElectronArgs()],
    cwd: DESKTOP_DIR,
    env: {
      ...process.env,
      // A port that nothing listens on, and a data folder of this run. The
      // "Act as hub" toggle stays off, so no hub starts at all.
      X_EDITOR_HUB_PORT: "1",
      X_EDITOR_HUB_DATA_DIR: hubDataDir,
      X_EDITOR_DRIVE: "0",
    },
  })
  const page = await app.firstWindow()
  await page.waitForSelector("#editor-root .milkdown", { timeout: READY_TIMEOUT_MS })
  return { app, page }
}

function room(page) {
  return page.evaluate(() => new URL(location.href).searchParams.get("room"))
}

async function newDocumentAndType(page, text) {
  const before = await room(page)
  await page.getByRole("button", { name: "New document", exact: true }).click()
  await page.waitForFunction((previous) => new URL(location.href).searchParams.get("room") !== previous, before, { timeout: READY_TIMEOUT_MS })
  await page.locator("#editor-root .milkdown [contenteditable='true']").first().waitFor({ timeout: READY_TIMEOUT_MS })
  const id = await room(page)
  await page.locator("#editor-root .milkdown [contenteditable='true']").first().click()
  await page.keyboard.type(text)
  return id
}

function waitForText(page, text) {
  return page
    .waitForFunction((want) => (document.querySelector("#editor-root")?.textContent ?? "").includes(want), text, { timeout: TEXT_WAIT_MS })
    .then(
      () => true,
      () => false,
    )
}

async function reloadCase(executablePath, tries, tmp) {
  const profile = await mkdtemp(path.join(tmp, "profile-reload-"))
  const { app, page } = await launch(executablePath, profile, path.join(tmp, "hub-reload"))
  const results = []
  try {
    for (let index = 1; index <= tries; index += 1) {
      const text = `Reload try ${index} ${Math.random().toString(36).slice(2, 10)}`
      const id = await newDocumentAndType(page, text)
      // No wait here. This is the case under test.
      await page.reload()
      await page.waitForSelector("#editor-root .milkdown", { timeout: READY_TIMEOUT_MS })
      const sameRoom = (await room(page)) === id
      const kept = sameRoom && (await waitForText(page, text))
      const shown = ((await page.locator("#editor-root .ProseMirror").first().textContent()) ?? "").slice(0, 60)
      results.push({ index, kept, detail: `room kept=${sameRoom}, editor text=${JSON.stringify(shown)}` })
      console.log(`reload try ${index}: ${kept ? "kept" : "LOST"} (${results.at(-1).detail})`)
    }
  } finally {
    await app.close().catch(() => {})
  }
  return results
}

async function quitCase(executablePath, tries, tmp) {
  const profile = await mkdtemp(path.join(tmp, "profile-quit-"))
  const hubDir = path.join(tmp, "hub-quit")
  const results = []
  for (let index = 1; index <= tries; index += 1) {
    const text = `Quit try ${index} ${Math.random().toString(36).slice(2, 10)}`
    let { app, page } = await launch(executablePath, profile, hubDir)
    let id
    try {
      id = await newDocumentAndType(page, text)
    } catch (error) {
      await app.close().catch(() => {})
      throw error
    }
    // No wait here. `close()` asks the app to quit, the same path as Cmd+Q.
    await app.close()
    ;({ app, page } = await launch(executablePath, profile, hubDir))
    try {
      if ((await room(page)) !== id) {
        await page.locator(`.x-sidebar-item[data-document-id="${id}"] .x-sidebar-item-title`).click({ timeout: 5000 })
        await page.waitForFunction((want) => new URL(location.href).searchParams.get("room") === want, id, { timeout: READY_TIMEOUT_MS })
        await page.waitForSelector("#editor-root .milkdown", { timeout: READY_TIMEOUT_MS })
      }
      const kept = await waitForText(page, text)
      const shown = ((await page.locator("#editor-root .ProseMirror").first().textContent()) ?? "").slice(0, 60)
      results.push({ index, kept, detail: `editor text=${JSON.stringify(shown)}` })
      console.log(`quit try ${index}: ${kept ? "kept" : "LOST"} (${results.at(-1).detail})`)
    } finally {
      await app.close().catch(() => {})
    }
  }
  return results
}

async function main() {
  const { tries, skipBuild } = readArgs()
  if (!skipBuild) {
    build("editor bundle", ["--filter", "@x-editor/editor", "build"])
    build("desktop main/preload", ["--filter", "@x-editor/desktop", "build"])
  }
  const executablePath = createRequire(path.join(DESKTOP_DIR, "package.json"))("electron")
  const tmp = await mkdtemp(path.join(os.tmpdir(), "x-editor-text-reload-"))
  try {
    const reload = await reloadCase(executablePath, tries, tmp)
    const quit = await quitCase(executablePath, tries, tmp)
    const count = (list) => list.filter((entry) => entry.kept).length
    console.log(`RESULT reload: ${count(reload)} of ${reload.length} kept the text`)
    console.log(`RESULT quit: ${count(quit)} of ${quit.length} kept the text`)
    console.log(`RESULT: platform=${process.platform}, reload ${count(reload)}/${reload.length}, quit ${count(quit)}/${quit.length}`)
  } finally {
    await rm(tmp, { recursive: true, force: true })
  }
}

main().catch((error) => {
  console.error(`FATAL: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}`)
  process.exitCode = 1
})
