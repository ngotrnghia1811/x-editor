#!/usr/bin/env node
// Unit 35B: a real Electron check of the Opened section of the desktop app.
// - A .md file that a person opens from Finder shows in the sidebar section
//   "Opened" on this Mac only. It is not a synced document, and the hub never
//   gets its room.
// - Edits save back to the ORIGINAL file 2 s after typing stops. The list and
//   the text stay after a restart.
// - An outside edit of the original file merges into the open entry. An
//   outside edit and an app edit of the same part keep both.
// - A file that is gone or moved gets no write and no new file. The row shows
//   a message and the text stays.
// - Close removes the row and leaves the file. Show in Finder records the path.
// - A second open of the same file opens the same entry, with no duplicate.
// - A drag into a group makes a synced document that keeps the two-way link.
// - A file over 2 MB or not UTF-8 is refused with the old message.
// - Unit 34D: the first save keeps one exact copy of the original file in
//   `opened-backup` of the user data, a later save adds none, and Settings,
//   Folder names the folder with Show in Finder.
//
// Safety rules of this script:
// - This script writes files OUTSIDE the sync folder, so every file lives in a
//   temporary folder of its own. It never opens or writes a real user file.
// - Each app gets a fresh temporary `--user-data-dir` and a temporary folder
//   in `X_EDITOR_TEST_FOLDER_DIR`. The script refuses to run when that folder
//   is empty or lies in the real ~/Documents/x-editor.
// - The second start with a path (the way Finder opens a file) uses the same
//   environment as the first app, so it can never bind the real hub ports.
// - A test hub on a free port, never 17017 or 17018. Drive is off.
// - Show in Finder opens nothing. The test hook records the path.
// - The script fails a row when ~/Documents/x-editor exists after the run
//   and did not exist before it.
//
// Usage: node scripts/verify-opened-desktop.mjs [--skip-build] [--out <dir>]
// Prints one line per check and a RESULT line. Exit code 1 on a failure.
import { spawn, spawnSync } from "node:child_process"
import { existsSync } from "node:fs"
import { mkdir, mkdtemp, readdir, readFile, realpath, rename, rm, stat, unlink, writeFile } from "node:fs/promises"
import { createRequire } from "node:module"
import net from "node:net"
import os from "node:os"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { _electron } from "playwright"
import { backgroundEnv } from "./lib/desktop-launch.mjs"

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const REPO_ROOT = path.resolve(__dirname, "..")
const HUB_DIR = path.join(REPO_ROOT, "packages/hub")
const DESKTOP_DIR = path.join(REPO_ROOT, "packages/desktop")
const HUB_ARGS = ["--import", "tsx", path.join(HUB_DIR, "src/index.ts")]
const REAL_PORTS = new Set([17017, 17018])
const TIMEOUT_MS = 20000
const REAL_FOLDER = path.join(os.homedir(), "Documents", "x-editor")
const REVEAL_LABEL = process.platform === "darwin" ? "Show in Finder" : "Show in folder"
const GONE_MESSAGE = "The file is not there any more."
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

const readText = (file) => readFile(file, "utf-8").catch(() => null)
const readBytes = (file) => readFile(file).catch(() => null)
const sameBytes = (a, b) => a !== null && b !== null && Buffer.compare(a, b) === 0

// ---------------------------------------------------------------------------
// Page helpers
// ---------------------------------------------------------------------------

const roomOf = (page) => page.evaluate(() => new URL(location.href).searchParams.get("room"))
const openedRow = (page, name) => page.locator("section.x-sidebar-opened li.x-opened-item", { has: page.locator(".x-sidebar-item-title", { hasText: name }) })
const openedRowCount = (page) => page.locator("section.x-sidebar-opened li.x-opened-item").count()
const editorText = (page) => page.evaluate(() => document.querySelector("#editor-root .ProseMirror")?.innerText ?? "")
const titleFieldValue = (page) => page.locator(".x-title-input").inputValue().catch(() => null)
const sectionLocator = (page, name) => page.locator(".x-sidebar-section", { has: page.locator(".x-sidebar-section-name", { hasText: name }) }).first()

// The synced documents of the sidebar. An Opened row has no data-document-id.
const sidebarDocuments = (page) =>
  page.evaluate(() => Array.from(document.querySelectorAll(".x-sidebar-item[data-document-id]")).map((item) => ({ id: item.dataset.documentId ?? "", title: item.querySelector(".x-sidebar-item-title")?.textContent ?? "" })))

const groupRows = (page, groupName) =>
  page.evaluate((name) => {
    const section = Array.from(document.querySelectorAll(".x-sidebar-section")).find((element) => (element.querySelector(".x-sidebar-section-name")?.textContent ?? "").includes(name))
    if (!section) return []
    return Array.from(section.querySelectorAll(".x-sidebar-item[data-document-id]")).map((item) => ({ id: item.dataset.documentId ?? "", title: item.querySelector(".x-sidebar-item-title")?.textContent ?? "" }))
  }, groupName)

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

// Types at the end of the last block of the open document.
async function typeAtEnd(page, text) {
  await page.locator("#editor-root .ProseMirror").first().click()
  await page.keyboard.press(process.platform === "darwin" ? "Meta+ArrowDown" : "Control+End")
  await page.keyboard.type(text)
}

// Clicks an Opened row and waits until it is the open entry.
async function openRow(page, name) {
  await openedRow(page, name).locator(".x-sidebar-item-title").click()
  await page.locator("section.x-sidebar-opened li.x-opened-item.is-current", { has: page.locator(".x-sidebar-item-title", { hasText: name }) }).waitFor({ timeout: TIMEOUT_MS })
  await page.locator("#editor-root .milkdown").first().waitFor({ timeout: TIMEOUT_MS })
}

async function openRowMenu(page, name) {
  await openedRow(page, name).locator(".x-sidebar-item-menu").click()
  await page.locator(".x-row-menu-item").first().waitFor({ timeout: 5000 })
}

const clickMenuItem = (page, label) => page.locator(".x-row-menu-item", { hasText: label }).first().click()

// The text of the app alert, or null when the alert is hidden.
const alertText = (page) =>
  page.evaluate(() => {
    const alert = document.querySelector(".x-app-alert")
    if (!(alert instanceof HTMLElement) || alert.hidden) return null
    return alert.querySelector(".x-app-alert-text")?.textContent ?? null
  })
const dismissAlert = (page) => page.locator(".x-app-alert-dismiss").click({ timeout: 1500 }).catch(() => {})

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
  const outsideFolder = process.env["X_EDITOR_TEST_FOLDER_DIR"]
  if (outsideFolder !== undefined && outsideFolder !== "") assertSafeTestFolder(outsideFolder)
  const realFolderBefore = existsSync(REAL_FOLDER)

  // Guard rows. They run before any app starts.
  add(
    "Guard: the script refuses a missing folder variable, the real ~/Documents/x-editor, and a folder inside it",
    refuses("") && refuses(undefined) && refuses(REAL_FOLDER) && refuses(path.join(REAL_FOLDER, "sub")) && !refuses(path.join(os.tmpdir(), "x-editor-verify-opened-guard")),
    `empty=${refuses("")}, real=${refuses(REAL_FOLDER)}, inside=${refuses(path.join(REAL_FOLDER, "sub"))}, temp=${!refuses(path.join(os.tmpdir(), "x-editor-verify-opened-guard"))}`,
  )
  add("Guard: the script never takes a real hub port (17017 and 17018)", REAL_PORTS.has(17017) && REAL_PORTS.has(17018) && (await freePort()) > 0, `real ports ${JSON.stringify([...REAL_PORTS])}`)

  if (!skipBuild) {
    runBuildStep("editor bundle", "pnpm", ["--filter", "@x-editor/editor", "build"])
    runBuildStep("desktop main/preload", "pnpm", ["--filter", "@x-editor/desktop", "build"])
  }
  const electronPath = createRequire(path.join(DESKTOP_DIR, "package.json"))("electron")

  const work = await mkdtemp(path.join(os.tmpdir(), "x-editor-verify-opened-"))
  const rootA = path.join(work, "mac-a", "x-editor")
  const profileA = path.join(work, "mac-a", "profile")
  const hubDataDir = path.join(work, "hub-data")
  const inProcessHubDir = path.join(work, "in-process-hub-a")
  const filesDir = path.join(work, "files")
  // WHY outside `work`: the run removes `work` at the end.
  const shotDir = OUT_DIR ?? path.join(os.tmpdir(), "x-editor-verify-opened-shots")
  assertSafeTestFolder(rootA)
  await Promise.all([mkdir(profileA, { recursive: true }), mkdir(hubDataDir), mkdir(filesDir), mkdir(shotDir, { recursive: true })])
  console.log(`Test folder ${rootA}, opened files in ${filesDir}, screenshots ${shotDir}`)

  const hubFiles = async () => [...(await readdir(hubDataDir).catch(() => [])), ...(await readdir(inProcessHubDir).catch(() => []))]
  const leakedRooms = async () => (await hubFiles()).filter((name) => name.includes("__opened-"))
  const shot = async (page, name) => {
    if (OUT_DIR) await page.screenshot({ path: path.join(shotDir, name) })
  }

  let hub = null
  let app = null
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

    let appEnv = {}
    const launchApp = async () => {
      // WHY always a root: with no folder variable, the app would link nothing,
      // but a test must also never depend on that. The root is a temp folder.
      assertSafeTestFolder(rootA)
      appEnv = {
        ...process.env,
        X_EDITOR_DRIVE: "0",
        X_EDITOR_TEST_SAFE_STORAGE: "1",
        X_EDITOR_TEST_CONTEXT_MENU: "1",
        X_EDITOR_TEST_OPEN_STUB: "1",
        X_EDITOR_TEST_FOLDER_DIR: rootA,
        X_EDITOR_HUB_PORT: String(await freePort()),
        X_EDITOR_HUB_DATA_DIR: inProcessHubDir,
        X_EDITOR_WEBAPP_PORT: String(await freePort()),
        X_EDITOR_WEBAPP_TLS_DIR: path.join(work, "ipad-tls-a"),
      }
      const launched = await _electron.launch({
        executablePath: electronPath,
        args: [".", `--user-data-dir=${profileA}`, ...testKeyStoreArgs(), ...readExtraElectronArgs()],
        cwd: DESKTOP_DIR,
        // Unit 34F: `backgroundEnv` adds the test switch. The app has no Dock
        // icon and shows its windows without the focus of the user.
        env: backgroundEnv(appEnv),
      })
      const launchedPage = await launched.firstWindow()
      launchedPage.on("console", (message) => {
        if (message.type() === "error") consoleErrors.push(message.text())
      })
      launchedPage.on("pageerror", (error) => consoleErrors.push(String(error)))
      await launchedPage.waitForSelector("#editor-root .milkdown", { timeout: TIMEOUT_MS })
      await launchedPage.locator(".x-app-alert-dismiss").click({ timeout: 1500 }).catch(() => {})
      return { launched, launchedPage }
    }

    // A second start with file paths: the way Finder opens a file. The
    // single-instance lock gives the paths to the first app, and the second
    // one quits. It uses the environment of the first app, so it never binds
    // the real hub ports even when the lock is not held.
    const second = (files) =>
      new Promise((resolve) => {
        const started = Date.now()
        const child = spawn(electronPath, [".", `--user-data-dir=${profileA}`, ...testKeyStoreArgs(), ...readExtraElectronArgs(), ...files], {
          cwd: DESKTOP_DIR,
          env: backgroundEnv({ ...appEnv, ELECTRON_RUN_AS_NODE: "" }),
          stdio: ["ignore", "pipe", "pipe"],
        })
        let output = ""
        child.stdout.on("data", (chunk) => (output += chunk.toString()))
        child.stderr.on("data", (chunk) => (output += chunk.toString()))
        const timer = setTimeout(() => child.kill("SIGKILL"), 20000)
        child.on("exit", (code, signal) => {
          clearTimeout(timer)
          resolve({ code, signal, ms: Date.now() - started, output: output.slice(0, 300) })
        })
      })

    const first = await launchApp()
    app = first.launched
    let page = first.launchedPage
    const syncedA = await connectToHub(page, hubUrl)

    // ---- Control: a normal document reaches the hub -------------------
    const plainId = await newTitledDocument(page, "Plain Control", "plain control text")
    const plainInHub = await waitUntil(async () => ((await hubFiles()).includes(`${plainId}.ybin`) ? true : null), 12000)
    add(
      "Control: a normal document reaches the test hub, so the hub rows below can see a leak",
      syncedA && plainInHub === true,
      `synced=${syncedA}, hub files ${JSON.stringify(await hubFiles())}`,
    )

    // ---- Open a file --------------------------------------------------
    const alphaFile = path.join(filesDir, "Alpha Note.md")
    await writeFile(alphaFile, "# Alpha Note\n\nFirst line.\n")
    const docsBefore = await sidebarDocuments(page)
    const openRun = await second([alphaFile])
    const alphaShown = await waitUntil(async () => ((await openedRowCount(page)) === 1 ? true : null), 15000)
    const alphaText = await waitUntil(async () => ((await editorText(page)).includes("First line.") ? await editorText(page) : null), 15000)
    const docsAfter = await sidebarDocuments(page)
    const sectionVisible = await page.locator("section.x-sidebar-opened").isVisible()
    const sectionTitle = await page.locator("section.x-sidebar-opened .x-sidebar-section-title").first().textContent().catch(() => null)
    const fieldTitle = await titleFieldValue(page)
    add(
      "Open a .md file: the file shows in the sidebar section Opened, the editor holds its text, and no synced document is made",
      openRun.code === 0 &&
        alphaShown === true &&
        sectionVisible &&
        sectionTitle === "Opened" &&
        alphaText !== null &&
        fieldTitle === "Alpha Note.md" &&
        docsAfter.length === docsBefore.length &&
        !docsAfter.some((entry) => entry.title.includes("Alpha")),
      `second app exit ${openRun.code} after ${openRun.ms} ms, section visible=${sectionVisible} title=${JSON.stringify(sectionTitle)}, title field=${JSON.stringify(fieldTitle)}, text=${JSON.stringify((alphaText ?? "").slice(0, 60))}, synced documents ${docsBefore.length} -> ${docsAfter.length}`,
    )

    // ---- Unit 38J: the status line shows the real path of the file -----
    // WHY the main process stub: a click on the path copies it. The stub keeps
    // the text from the clipboard of the user and records it instead.
    {
      const expectedPath = await realpath(alphaFile)
      await app.evaluate(({ clipboard }) => {
        globalThis.__xStatusCopied = []
        globalThis.__xStatusOriginalWrite = clipboard.writeText
        clipboard.writeText = (text) => {
          globalThis.__xStatusCopied.push(text)
          return Promise.resolve()
        }
      })
      try {
        await page.waitForFunction((want) => document.querySelector(".x-word-count-bar .x-status-path")?.getAttribute("title") === want, expectedPath, { timeout: 10000 }).catch(() => {})
        const pathFacts = await page.evaluate(() => {
          const bar = document.querySelector(".x-word-count-bar")
          const button = bar?.querySelector(".x-status-path") ?? null
          const count = bar?.querySelector(".x-word-count-text")?.getBoundingClientRect() ?? null
          const rect = button?.getBoundingClientRect() ?? null
          return {
            title: button?.getAttribute("title") ?? null,
            label: button?.getAttribute("aria-label") ?? null,
            tail: bar?.querySelector(".x-status-path-tail")?.textContent ?? null,
            afterCount: count !== null && rect !== null ? rect.left >= count.right - 1 : false,
          }
        })
        await page.locator(".x-word-count-bar .x-status-path").click()
        const noteShown = await page
          .waitForFunction(() => document.querySelector(".x-word-count-bar .x-status-path-note")?.textContent === "Path copied", null, { timeout: 5000 })
          .then(
            () => true,
            () => false,
          )
        const copied = await app.evaluate(() => globalThis.__xStatusCopied ?? [])
        await shot(page, "status-path-desktop-opened.png")
        await page.locator(".x-word-count-bar .x-status-path").click({ button: "right" })
        const menuLabel = await page.locator(".x-row-menu .x-row-menu-item[data-action='reveal']").first().textContent({ timeout: 5000 }).catch(() => null)
        await page.locator(".x-row-menu .x-row-menu-item[data-action='reveal']").first().click({ timeout: 5000 }).catch(() => {})
        const pathRevealed = await waitUntil(async () => {
          const list = await app.evaluate(() => globalThis.__xEditorFolderReveals ?? [])
          return list.some((entry) => entry.path === expectedPath) ? list : null
        }, 8000)
        add(
          "Unit 38J status path: the status line of an Opened file shows its real path after the word count, a click copies it, and a right click offers Show in Finder for that file",
          pathFacts.title === expectedPath &&
            pathFacts.label === `File path: ${expectedPath}. Press to copy.` &&
            pathFacts.tail === "/Alpha Note.md" &&
            pathFacts.afterCount &&
            noteShown &&
            JSON.stringify(copied) === JSON.stringify([expectedPath]) &&
            (menuLabel ?? "").includes(REVEAL_LABEL) &&
            pathRevealed !== null,
          `facts ${JSON.stringify(pathFacts)}, note shown=${noteShown}, copied ${JSON.stringify(copied)}, menu label ${JSON.stringify(menuLabel)}, recorded ${JSON.stringify(pathRevealed)}, want ${expectedPath}`,
        )
      } finally {
        await app.evaluate(({ clipboard }) => {
          if (globalThis.__xStatusOriginalWrite) clipboard.writeText = globalThis.__xStatusOriginalWrite
        })
        await page.keyboard.press("Escape").catch(() => {})
      }
    }

    // ---- The hub never gets the room ----------------------------------
    // WHY the wait: the hub writes a room file 1 s after an update. A leak
    // would show here, and the control row proves that the check can see it.
    await sleep(3500)
    const leaks = await leakedRooms()
    add(
      "Local only: the hub never gets the room of an Opened file, not the test hub and not the hub of the app",
      leaks.length === 0 && (await hubFiles()).includes(`${plainId}.ybin`),
      `rooms named __opened- in the hub folders: ${JSON.stringify(leaks)}, all hub files ${JSON.stringify(await hubFiles())}`,
    )

    // ---- Typing saves to the original file after 2 s -------------------
    await typeAtEnd(page, " Typed in x-editor.")
    const typedAt = Date.now()
    await sleep(700)
    const early = (await readText(alphaFile)) ?? ""
    const savedText = await waitUntil(async () => {
      const text = await readText(alphaFile)
      return text !== null && text.includes("Typed in x-editor.") ? text : null
    }, 10000)
    const savedAfterMs = Date.now() - typedAt
    const tempLeft = (await readdir(filesDir)).filter((name) => name.startsWith(".x-editor-"))
    add(
      "Save back: 2 s after typing stops, the ORIGINAL file holds the new text, with no temp file left next to it",
      !early.includes("Typed in x-editor.") && savedText !== null && savedAfterMs >= 1500 && savedAfterMs <= 9000 && tempLeft.length === 0,
      `file after 0.7 s has the text=${early.includes("Typed in x-editor.")}, saved after ${savedAfterMs} ms, file ${JSON.stringify(savedText)}, temp files ${JSON.stringify(tempLeft)}`,
    )

    // ---- Unit 34D: the first save keeps a backup of the original -------
    // The original bytes of Alpha Note.md, as the row "Open a .md file" wrote them.
    const alphaOriginal = Buffer.from("# Alpha Note\n\nFirst line.\n", "utf8")
    const backupDir = path.join(profileA, "opened-backup")
    const backupFacts = async () => {
      const names = (await readdir(backupDir).catch(() => [])).filter((name) => name.endsWith("-Alpha Note.md"))
      const bytes = names.length === 1 ? await readFile(path.join(backupDir, names[0])).catch(() => null) : null
      return { names, same: bytes !== null && bytes.equals(alphaOriginal) }
    }
    const firstBackup = await backupFacts()
    add(
      "Unit 34D backup: before the first save, the folder opened-backup of the user data gets one exact copy of the original file",
      firstBackup.names.length === 1 && firstBackup.names[0].endsWith("-Alpha Note.md") && firstBackup.same,
      `after the first save ${JSON.stringify(firstBackup)}, folder ${backupDir}`,
    )

    // ---- Quit and start: the list and the text stay --------------------
    await app.close().catch(() => {})
    app = null
    const again = await launchApp()
    app = again.launched
    page = again.launchedPage
    const listBack = await waitUntil(async () => ((await openedRowCount(page)) === 1 ? true : null), 15000)
    await openRow(page, "Alpha Note.md")
    const textBack = await waitUntil(async () => ((await editorText(page)).includes("Typed in x-editor.") ? await editorText(page) : null), 15000)
    const firstLineCount = ((textBack ?? "").match(/First line\./g) ?? []).length
    const fileAfterRestart = await readText(alphaFile)
    add(
      "Restart: after a quit and a start, the Opened list and the text stay, the file is not seeded twice, and the file is unchanged",
      listBack === true && textBack !== null && firstLineCount === 1 && fileAfterRestart === savedText,
      `rows ${await openedRowCount(page)}, text=${JSON.stringify((textBack ?? "").slice(0, 80))}, "First line." count ${firstLineCount}, file unchanged=${fileAfterRestart === savedText}`,
    )
    await shot(page, "01-opened-section.png")

    // ---- An outside edit merges into the open entry --------------------
    const outsideText = `${savedText.replace(/\n*$/, "")}\n\nOutside line.\n`
    await writeFile(alphaFile, outsideText)
    const mergedText = await waitUntil(async () => ((await editorText(page)).includes("Outside line.") ? await editorText(page) : null), 15000)
    await sleep(3500)
    const fileAfterMerge = await readText(alphaFile)
    add(
      "Outside edit: a change of the original file merges into the open entry, keeps the typed text, and the file is not rewritten",
      mergedText !== null && mergedText.includes("Typed in x-editor.") && fileAfterMerge === outsideText,
      `editor has outside line=${mergedText !== null}, typed text kept=${(mergedText ?? "").includes("Typed in x-editor.")}, file still the outside text=${fileAfterMerge === outsideText}`,
    )

    // ---- An outside edit and an app edit of the same part --------------
    const conflictFile = path.join(filesDir, "Conflict Note.md")
    await writeFile(conflictFile, "# Conflict Note\n\nShared line: base.\n")
    await second([conflictFile])
    await waitUntil(async () => ((await openedRow(page, "Conflict Note.md").count()) === 1 ? true : null), 15000)
    await waitUntil(async () => ((await editorText(page)).includes("Shared line: base.") ? true : null), 15000)
    await typeAtEnd(page, " app edit")
    // The outside edit comes before the 2 s timer of the page writes.
    await writeFile(conflictFile, "# Conflict Note\n\nShared line: base. outside edit\n")
    const bothInEditor = await waitUntil(async () => {
      const text = await editorText(page)
      return text.includes("app edit") && text.includes("outside edit") ? text : null
    }, 15000)
    const bothInFile = await waitUntil(async () => {
      const text = await readText(conflictFile)
      return text !== null && text.includes("app edit") && text.includes("outside edit") ? text : null
    }, 15000)
    add(
      "Conflict: an outside edit and an app edit of the same part keep both, in the editor and in the file",
      bothInEditor !== null && bothInFile !== null,
      `editor ${JSON.stringify(bothInEditor)}, file ${JSON.stringify(bothInFile)}`,
    )

    // ---- Unchanged open never rewrites a file --------------------------
    const formatFile = path.join(filesDir, "Plain Format.md")
    await writeFile(formatFile, "* star item\r\n* second item\r\n")
    const formatBefore = await stat(formatFile)
    const formatBytes = await readBytes(formatFile)
    await second([formatFile])
    await waitUntil(async () => ((await openedRow(page, "Plain Format.md").count()) === 1 ? true : null), 15000)
    await waitUntil(async () => ((await editorText(page)).includes("star item") ? true : null), 15000)
    await sleep(5000)
    const formatWaited = await stat(formatFile)
    // WHY Close: Close writes the text of the open row at once, so it is the
    // path that reaches the rule "a text that was not edited is never written".
    await openRowMenu(page, "Plain Format.md")
    await clickMenuItem(page, "Close")
    const formatClosed = await waitUntil(async () => ((await openedRow(page, "Plain Format.md").count()) === 0 ? true : null), 10000)
    await sleep(1500)
    const formatAfter = await stat(formatFile)
    add(
      "No rewrite: a file that is opened and not edited keeps its bytes, its time and its inode, after a wait and after Close, even when x-editor would write the list marks and line ends in another way",
      formatClosed === true &&
        sameBytes(await readBytes(formatFile), formatBytes) &&
        formatWaited.mtimeMs === formatBefore.mtimeMs &&
        formatAfter.mtimeMs === formatBefore.mtimeMs &&
        formatAfter.ino === formatBefore.ino,
      `closed=${formatClosed}, bytes equal=${sameBytes(await readBytes(formatFile), formatBytes)}, mtime ${formatBefore.mtimeMs} -> ${formatWaited.mtimeMs} -> ${formatAfter.mtimeMs}, inode ${formatBefore.ino} -> ${formatAfter.ino}`,
    )

    // ---- The file is moved, the file is deleted ------------------------
    const movedFile = path.join(filesDir, "Moved Note.md")
    const movedTo = path.join(filesDir, "Moved Note.md.moved")
    const deletedFile = path.join(filesDir, "Deleted Note.md")
    await writeFile(movedFile, "# Moved Note\n\nText of the moved file.\n")
    await writeFile(deletedFile, "# Deleted Note\n\nText of the deleted file.\n")
    await second([movedFile, deletedFile])
    await waitUntil(async () => ((await openedRow(page, "Moved Note.md").count()) === 1 && (await openedRow(page, "Deleted Note.md").count()) === 1 ? true : null), 15000)
    await openRow(page, "Moved Note.md")
    await waitUntil(async () => ((await editorText(page)).includes("Text of the moved file.") ? true : null), 15000)
    const movedBytes = await readBytes(movedFile)
    await rename(movedFile, movedTo)
    await unlink(deletedFile)
    const messageOf = (name) => openedRow(page, name).locator(".x-opened-message").textContent({ timeout: 500 }).catch(() => null)
    const movedMessage = await waitUntil(async () => ((await messageOf("Moved Note.md")) === GONE_MESSAGE ? GONE_MESSAGE : null), 20000)
    const deletedMessage = await waitUntil(async () => ((await messageOf("Deleted Note.md")) === GONE_MESSAGE ? GONE_MESSAGE : null), 20000)
    await typeAtEnd(page, " Still here.")
    await sleep(4000)
    const textKept = (await editorText(page)).includes("Still here.")
    await shot(page, "03-gone-file-message.png")
    add(
      "Gone file: a moved file and a deleted file get a message on the row, no write, no new file at the old path, and the text stays in x-editor",
      movedMessage === GONE_MESSAGE &&
        deletedMessage === GONE_MESSAGE &&
        !existsSync(movedFile) &&
        !existsSync(deletedFile) &&
        sameBytes(await readBytes(movedTo), movedBytes) &&
        textKept,
      `moved row message ${JSON.stringify(movedMessage)}, deleted row message ${JSON.stringify(deletedMessage)}, old paths exist ${existsSync(movedFile)}/${existsSync(deletedFile)}, moved file unchanged=${sameBytes(await readBytes(movedTo), movedBytes)}, text kept in editor=${textKept}`,
    )

    // ---- Show in Finder ------------------------------------------------
    await openRowMenu(page, "Alpha Note.md")
    await shot(page, "02-row-menu.png")
    const menuLabels = await page.locator(".x-row-menu-item").allTextContents()
    await clickMenuItem(page, REVEAL_LABEL)
    const realAlpha = await realpath(alphaFile)
    const revealed = await waitUntil(async () => {
      const list = await app.evaluate(() => globalThis.__xEditorFolderReveals ?? [])
      return list.some((entry) => entry.path === realAlpha) ? list : null
    }, 8000)
    add(
      "Show in Finder: the row menu holds Show in Finder and Close, and Show in Finder records the path of the original file",
      menuLabels.some((label) => label.includes(REVEAL_LABEL)) && menuLabels.some((label) => label.includes("Close")) && revealed !== null,
      `menu items ${JSON.stringify(menuLabels)}, recorded ${JSON.stringify(revealed)}, want ${realAlpha}`,
    )

    // ---- A second open of the same file --------------------------------
    await openRow(page, "Conflict Note.md")
    const rowsBeforeSecond = await openedRowCount(page)
    const docsBeforeSecond = await sidebarDocuments(page)
    const secondRun = await second([alphaFile])
    const alphaCurrent = await waitUntil(
      async () => ((await page.locator("section.x-sidebar-opened li.x-opened-item.is-current", { has: page.locator(".x-sidebar-item-title", { hasText: "Alpha Note.md" }) }).count()) === 1 ? true : null),
      15000,
    )
    const rowsAfterSecond = await openedRowCount(page)
    const docsAfterSecond = await sidebarDocuments(page)
    add(
      "Second open: the same file opened again opens the same entry, with no duplicate row and no document",
      secondRun.code === 0 && alphaCurrent === true && rowsAfterSecond === rowsBeforeSecond && (await openedRow(page, "Alpha Note.md").count()) === 1 && docsAfterSecond.length === docsBeforeSecond.length,
      `second app exit ${secondRun.code}, Opened rows ${rowsBeforeSecond} -> ${rowsAfterSecond}, Alpha rows ${await openedRow(page, "Alpha Note.md").count()}, current=${alphaCurrent}, documents ${docsBeforeSecond.length} -> ${docsAfterSecond.length}`,
    )

    // ---- Unit 34D: a later save adds no backup, and Settings names the folder
    await typeAtEnd(page, " Second save.")
    const secondSaved = await waitUntil(async () => ((await readText(alphaFile))?.includes("Second save.") ? true : null), 10000)
    const afterSecond = await backupFacts()
    // WHY the real path: on macOS the temp folder /var is a link to
    // /private/var, and Electron gives the user data folder as a real path.
    const backupDirReal = path.join(await realpath(profileA), "opened-backup")
    await page.keyboard.press(`${process.platform === "darwin" ? "Meta" : "Control"}+,`)
    await page.locator(".x-settings-backdrop").waitFor({ state: "visible", timeout: 5000 })
    await page.locator("#x-settings-nav-folder").click()
    const folderPanel = page.locator(".x-settings-panel[data-section='folder']")
    await folderPanel.waitFor({ state: "visible", timeout: 5000 })
    const backupPath = await waitUntil(async () => {
      const text = await folderPanel.locator(".x-settings-folder-backup-path").textContent()
      return text !== null && text.startsWith("/") ? text : null
    }, 5000)
    const backupButton = folderPanel.locator(".x-settings-folder-backup-reveal")
    const backupLabel = await backupButton.textContent()
    await backupButton.scrollIntoViewIfNeeded()
    await shot(page, "backup-line.png")
    await backupButton.click()
    const backupRevealed = await waitUntil(async () => {
      const list = await app.evaluate(() => globalThis.__xEditorFolderReveals ?? [])
      return list.some((entry) => entry.kind === "folder" && entry.path === backupDirReal) ? list : null
    }, 8000)
    await page.locator(".x-settings-close").click()
    add(
      "Unit 34D backup: a later save of the same file adds no copy and keeps the first one, and Settings, Folder names the backup folder with Show in Finder",
      secondSaved === true && afterSecond.names.length === 1 && afterSecond.same && backupPath === backupDirReal && backupLabel === REVEAL_LABEL && backupRevealed !== null,
      `second save in the file=${secondSaved === true}, Alpha copies ${JSON.stringify(afterSecond)}, Settings path ${JSON.stringify(backupPath)}, button ${JSON.stringify(backupLabel)}, recorded ${JSON.stringify(backupRevealed)}`,
    )

    // ---- Refused files -------------------------------------------------
    const bigFile = path.join(filesDir, "big.md")
    const badFile = path.join(filesDir, "bad.md")
    const bigBytes = Buffer.alloc(2 * 1024 * 1024 + 150 * 1024, "a")
    const badBytes = Buffer.from([0x23, 0x20, 0x62, 0x61, 0x64, 0x0a, 0xff, 0xfe, 0xfd, 0x0a])
    await writeFile(bigFile, bigBytes)
    await writeFile(badFile, badBytes)
    const rowsBeforeRefuse = await openedRowCount(page)
    await dismissAlert(page)
    await second([bigFile])
    const bigMessage = await waitUntil(() => alertText(page), 12000)
    await shot(page, "05-refused-big-file.png")
    await dismissAlert(page)
    await second([badFile])
    const badMessage = await waitUntil(async () => {
      const text = await alertText(page)
      return text !== null && text.includes("bad.md") ? text : null
    }, 12000)
    await dismissAlert(page)
    const wantBig = `The file "big.md" is ${(bigBytes.byteLength / (1024 * 1024)).toFixed(2)} MB. The import limit is 2 MB.`
    const wantBad = 'The file "bad.md" is not valid UTF-8 text. x-editor cannot import a binary file.'
    add(
      "Refused files: a file over 2 MB and a file that is not UTF-8 get the old message, make no row, and keep their bytes",
      bigMessage === wantBig && badMessage === wantBad && (await openedRowCount(page)) === rowsBeforeRefuse && sameBytes(await readBytes(bigFile), bigBytes) && sameBytes(await readBytes(badFile), badBytes),
      `big message ${JSON.stringify(bigMessage)}, bad message ${JSON.stringify(badMessage)}, rows ${rowsBeforeRefuse} -> ${await openedRowCount(page)}`,
    )

    // ---- Close ---------------------------------------------------------
    const closeFile = path.join(filesDir, "Closer Note.md")
    await writeFile(closeFile, "# Closer Note\n\nA file that x-editor closes.\n")
    const closeBytes = await readBytes(closeFile)
    await second([closeFile])
    await waitUntil(async () => ((await openedRow(page, "Closer Note.md").count()) === 1 ? true : null), 15000)
    await waitUntil(async () => ((await editorText(page)).includes("A file that x-editor closes.") ? true : null), 15000)
    await openRowMenu(page, "Closer Note.md")
    await clickMenuItem(page, "Close")
    const closed = await waitUntil(async () => ((await openedRow(page, "Closer Note.md").count()) === 0 ? true : null), 10000)
    const listFile = await readText(path.join(profileA, "opened-files.json"))
    add(
      "Close: Close removes the row and the record, and never touches the file",
      closed === true && sameBytes(await readBytes(closeFile), closeBytes) && listFile !== null && !listFile.includes("Closer Note.md"),
      `row gone=${closed}, file unchanged=${sameBytes(await readBytes(closeFile), closeBytes)}, record list holds the name=${listFile?.includes("Closer Note.md")}`,
    )

    // ---- Drag into a group --------------------------------------------
    await newTitledDocument(page, "Group Anchor", "anchor")
    await page.locator(".x-sidebar-new-group").click()
    const nameField = page.locator(".x-sidebar-section .x-sidebar-rename-input")
    await nameField.fill("Work")
    await nameField.press("Enter")
    const dragFile = path.join(filesDir, "Drag Note.md")
    await writeFile(dragFile, "# Drag Note\n\nBody of drag.\n")
    await second([dragFile])
    await waitUntil(async () => ((await openedRow(page, "Drag Note.md").count()) === 1 ? true : null), 15000)
    await waitUntil(async () => ((await editorText(page)).includes("Body of drag.") ? true : null), 15000)
    const openedRowsBeforeDrag = await openedRowCount(page)
    await openedRow(page, "Drag Note.md").dragTo(sectionLocator(page, "Work").locator(".x-sidebar-section-header"))
    const linkedRow = await waitUntil(async () => {
      const list = await groupRows(page, "Work")
      return list.find((entry) => entry.title.includes("Drag Note")) ?? null
    }, 20000)
    const leftOpened = await waitUntil(async () => ((await openedRow(page, "Drag Note.md").count()) === 0 ? true : null), 10000)
    const linkedId = linkedRow?.id ?? null
    const linkedInHub = linkedId === null ? null : await waitUntil(async () => ((await hubFiles()).includes(`${linkedId}.ybin`) ? true : null), 15000)
    const leaksAfterDrag = await leakedRooms()
    await shot(page, "04-group-after-drag.png")
    add(
      "Drag into a group: the file becomes a synced document in the group, the row leaves Opened, and the hub gets the room of the new document",
      linkedRow !== null && leftOpened === true && linkedInHub === true && (await openedRowCount(page)) === openedRowsBeforeDrag - 1 && leaksAfterDrag.length === 0,
      `row in Work ${JSON.stringify(linkedRow)}, left Opened=${leftOpened}, hub has the room=${linkedInHub}, Opened rows ${openedRowsBeforeDrag} -> ${await openedRowCount(page)}, __opened- rooms in the hub ${JSON.stringify(leaksAfterDrag)}`,
    )

    // ---- The link stays two-way after the drag --------------------------
    const dragText = await waitUntil(async () => ((await editorText(page)).includes("Body of drag.") ? true : null), 15000)
    const dragBefore = (await readText(dragFile)) ?? ""
    await typeAtEnd(page, " Edited after drag.")
    const savedAfterDrag = await waitUntil(async () => {
      const text = await readText(dragFile)
      return text !== null && text.includes("Edited after drag.") ? text : null
    }, 12000)
    const outsideDrag = `${(savedAfterDrag ?? dragBefore).replace(/\n*$/, "")}\n\nOutside after drag.\n`
    await writeFile(dragFile, outsideDrag)
    const mergedDrag = await waitUntil(async () => ((await editorText(page)).includes("Outside after drag.") ? await editorText(page) : null), 20000)
    add(
      "Link after drag: an app edit of the synced document reaches the original file, and an outside edit of the file merges into the synced document",
      dragText === true && savedAfterDrag !== null && mergedDrag !== null && mergedDrag.includes("Edited after drag."),
      `file after app edit ${JSON.stringify(savedAfterDrag)}, editor after outside edit ${JSON.stringify(mergedDrag)}`,
    )

    // ---- A second open of a dragged file --------------------------------
    const docsBeforeLinked = await sidebarDocuments(page)
    const rowsBeforeLinked = await openedRowCount(page)
    await openRow(page, "Alpha Note.md")
    const linkedRun = await second([dragFile])
    const linkedOpen = await waitUntil(async () => ((await roomOf(page)) === linkedId ? true : null), 15000)
    const docsAfterLinked = await sidebarDocuments(page)
    add(
      "Second open of a dragged file: it opens the synced document, with no new Opened row and no duplicate document",
      linkedRun.code === 0 && linkedOpen === true && (await openedRowCount(page)) === rowsBeforeLinked && docsAfterLinked.length === docsBeforeLinked.length,
      `second app exit ${linkedRun.code}, room is the linked document=${linkedOpen}, Opened rows ${rowsBeforeLinked} -> ${await openedRowCount(page)}, documents ${docsBeforeLinked.length} -> ${docsAfterLinked.length}`,
    )

    // ---- The first start with a path -------------------------------------
    // A file that Finder opens while x-editor is not running: the path is in
    // the command line of the first start. A profile of its own, so no lock.
    const startFile = path.join(filesDir, "Start Note.md")
    const startBytes = "# Start Note\n\nBody of the first start file.\n"
    await writeFile(startFile, startBytes)
    const rootB = path.join(work, "mac-b", "x-editor")
    const profileB = path.join(work, "mac-b", "profile")
    assertSafeTestFolder(rootB)
    await Promise.all([mkdir(rootB, { recursive: true }), mkdir(profileB, { recursive: true })])
    let startApp = null
    try {
      startApp = await _electron.launch({
        executablePath: electronPath,
        args: [".", `--user-data-dir=${profileB}`, ...testKeyStoreArgs(), ...readExtraElectronArgs(), startFile],
        cwd: DESKTOP_DIR,
        env: backgroundEnv({
          ...process.env,
          X_EDITOR_DRIVE: "0",
          X_EDITOR_TEST_SAFE_STORAGE: "1",
          X_EDITOR_TEST_OPEN_STUB: "1",
          X_EDITOR_TEST_FOLDER_DIR: rootB,
          X_EDITOR_HUB_PORT: String(await freePort()),
          X_EDITOR_HUB_DATA_DIR: path.join(work, "in-process-hub-b"),
          X_EDITOR_WEBAPP_PORT: String(await freePort()),
          X_EDITOR_WEBAPP_TLS_DIR: path.join(work, "ipad-tls-b"),
        }),
      })
      const startPage = await startApp.firstWindow()
      startPage.on("pageerror", (error) => consoleErrors.push(String(error)))
      await startPage.waitForSelector("#editor-root .milkdown", { timeout: TIMEOUT_MS })
      const startRowShown = await waitUntil(async () => ((await openedRowCount(startPage)) === 1 ? true : null), 20000)
      const startText = await waitUntil(async () => ((await editorText(startPage)).includes("Body of the first start file.") ? true : null), 15000)
      const startTitle = await titleFieldValue(startPage)
      const startDocs = await sidebarDocuments(startPage)
      add(
        "First start with a path: the file shows in Opened, and the editor holds its text, without a new synced document",
        startRowShown === true && startText === true && startTitle === "Start Note.md" && !startDocs.some((entry) => entry.title.includes("Start Note")) && (await readText(startFile)) === startBytes,
        `row shown=${startRowShown}, text=${startText}, title field=${JSON.stringify(startTitle)}, documents ${JSON.stringify(startDocs.map((entry) => entry.title))}, file unchanged=${(await readText(startFile)) === startBytes}`,
      )
    } finally {
      if (startApp) await startApp.close().catch(() => {})
    }

    add("No page errors: the console shows no error", consoleErrors.length === 0, `errors ${JSON.stringify(consoleErrors.slice(0, 5))}`)
  } catch (error) {
    add("No FATAL error", false, error instanceof Error ? (error.stack ?? error.message) : String(error))
  } finally {
    if (app) await app.close().catch(() => {})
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
