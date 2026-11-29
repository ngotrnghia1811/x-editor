#!/usr/bin/env node
// Unit 34C-1: a real Electron check of the linked folder. The desktop app
// writes every document as a .md file into one folder, each custom group as
// a subfolder, and never overwrites a file that another app changed.
// Unit 34C-2: changes in the folder come back into the app: new files and
// folders, renames, moves, deletes, outside edits (merged), and changes made
// while the app is closed.
// Unit 34G: two apps share one test hub, as two Macs do. A new folder with
// the name of a group joins that group. The same new folder on both apps at
// the same time ends as one group, and no folder gets a " 2" name.
// Unit 34H: the other app reads the TEXT of a file that one app added with
// no hub address, and of a file that it added while the hub was down. The
// script stops the test hub and starts it again on the same port and data
// folder for the second row.
// Unit 35D (Q-A 21.2, 22.2): a document that holds `![f](blog-figures/f.png)`
// shows the picture of the TOP blog-figures/ folder when it lives in a group
// folder. The rows move a document from the top into a group (in the app and
// in Finder), from a group to the top, and from a group to a group. A file of
// the same name next to the .md file wins. A path that leaves the sync
// folder stays refused.
//
// Safety rules of this script:
// - The app gets a fresh temporary `--user-data-dir` and a temporary folder
//   in `X_EDITOR_TEST_FOLDER_DIR`. The script refuses to run when that
//   folder is empty or lies in the real ~/Documents/x-editor.
// - With `X_EDITOR_TEST_FOLDER_DIR`, the app never calls the system trash,
//   Finder, or the native folder picker
//   (`packages/desktop/src/main/folder-link/folder-link-electron.ts`). A
//   trashed file moves into `<test folder>.trash/`.
// - A test hub on a free port, never 17017. Drive is off.
// - The script fails a row when ~/Documents/x-editor exists after the run
//   and did not exist before it.
//
// Unit 38H (Q-A 36.2, 36.3): the app makes the document "x-editor format
// guide" by itself, and the folder writer puts it at the top of the sync
// folder. A page that a test drives seeds nothing unless its key
// `x-editor.guide-seed` says `on`, so the other rows keep their counts.
//
// Usage: node scripts/verify-folder-desktop.mjs [--skip-build] [--two-macs-only] [--pictures-only] [--guide-only] [--out <dir>]
// Prints one line per check and a RESULT line. Exit code 1 on a failure.
import { spawn, spawnSync } from "node:child_process"
import { createHash, randomUUID } from "node:crypto"
import { existsSync } from "node:fs"
import { mkdir, mkdtemp, readdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises"
import { createRequire } from "node:module"
import net from "node:net"
import os from "node:os"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { crc32, deflateSync } from "node:zlib"
import { _electron } from "playwright"
import { backgroundEnv } from "./lib/desktop-launch.mjs"
import { createRemoteDocuments, editRoom } from "./lib/remote-documents.mjs"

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
// Unit 34G: runs only the two-Mac rows, for a short check of that part.
const twoMacsOnly = args.includes("--two-macs-only")
// Unit 35D: runs only the picture rows, for a short check of that part.
const picturesOnly = args.includes("--pictures-only")
// Unit 38H: runs only the guide rows, for a short check of that part.
const guideOnly = args.includes("--guide-only")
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

const sha256 = (text) => createHash("sha256").update(text).digest("hex")

async function readText(file) {
  return readFile(file, "utf-8").catch(() => null)
}

// Every entry under `dir`, one line each, with the size of each file.
async function listTree(dir, prefix = "") {
  if (!existsSync(dir)) return [`${prefix}(missing)`]
  const lines = []
  const entries = (await readdir(dir, { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name))
  for (const entry of entries) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      lines.push(`${prefix}${entry.name}/`)
      lines.push(...(await listTree(full, `${prefix}  `)))
    } else {
      lines.push(`${prefix}${entry.name} (${(await stat(full)).size} bytes)`)
    }
  }
  return lines
}

// The name and the text of each file in the tree, for a "nothing changed"
// compare.
async function snapshotTree(dir) {
  const result = {}
  if (!existsSync(dir)) return result
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      for (const [name, text] of Object.entries(await snapshotTree(full))) result[`${entry.name}/${name}`] = text
    } else result[entry.name] = await readFile(full, "utf-8")
  }
  return result
}

// ---------------------------------------------------------------------------
// Page helpers
// ---------------------------------------------------------------------------

const roomOf = (page) => page.evaluate(() => new URL(location.href).searchParams.get("room"))
const rowOfId = (page, id) => page.locator(`.x-sidebar-item[data-document-id="${id}"]`)
const sectionOf = (page, name) => page.locator(".x-sidebar-section", { has: page.locator(".x-sidebar-section-name", { hasText: name }) }).first()
const MENU = ".x-row-menu"

async function openRowMenu(page, id) {
  await rowOfId(page, id).locator(".x-sidebar-item-menu").click({ timeout: 10000 })
  await page.locator(MENU).waitFor({ state: "visible", timeout: 5000 })
}

async function rowMenuClick(page, id, action) {
  await openRowMenu(page, id)
  await page.locator(`${MENU} .x-row-menu-item[data-action="${action}"]`).click({ timeout: 5000 })
}

async function openGroupMenu(page, name) {
  await sectionOf(page, name).locator(".x-sidebar-group-menu").click({ timeout: 10000 })
  await page.locator(MENU).waitFor({ state: "visible", timeout: 5000 })
}

function menuActions(page) {
  return page.evaluate(() =>
    [...document.querySelectorAll(".x-row-menu .x-row-menu-item")].map((item) => ({
      action: item.getAttribute("data-action"),
      label: item.querySelector(".x-row-menu-label")?.textContent ?? "",
    })),
  )
}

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
  await page.keyboard.type(body)
  return roomOf(page)
}

async function typeAtEnd(page, text) {
  await page.locator("#editor-root .ProseMirror").first().click()
  // WHY two keys: Cmd+Down goes to the end of the document on macOS, and
  // Ctrl+End on Ubuntu.
  await page.keyboard.press(process.platform === "darwin" ? "Meta+ArrowDown" : "Control+End")
  await page.keyboard.type(text)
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

function folderStatus(page) {
  return page.evaluate(() => window.xEditorHostFolder?.getStatus() ?? null)
}

async function openFolderSettings(page) {
  if (!(await page.locator(".x-settings-backdrop").isVisible())) await page.keyboard.press(`${MOD}+,`)
  await page.locator(".x-settings-backdrop").waitFor({ state: "visible", timeout: 5000 })
  await page.locator("#x-settings-nav-folder").click()
  await page.locator(".x-settings-panel[data-section='folder']").waitFor({ state: "visible", timeout: 5000 })
}

async function closeSettings(page) {
  if (await page.locator(".x-settings-backdrop").isVisible()) await page.locator(".x-settings-close").click()
}

function folderPanelFacts(page) {
  return page.evaluate(() => {
    const panel = document.querySelector(".x-settings-panel[data-section='folder']")
    const shown = (element) => element instanceof HTMLElement && !element.hidden && element.getClientRects().length > 0
    return {
      path: panel?.querySelector(".x-settings-folder-path")?.textContent ?? null,
      change: panel?.querySelector(".x-settings-folder-change")?.textContent ?? null,
      reveal: panel?.querySelector(".x-settings-folder-reveal")?.textContent ?? null,
      error: shown(panel?.querySelector(".x-settings-folder-error")) ? panel.querySelector(".x-settings-folder-error").textContent : null,
      skipped: [...(panel?.querySelectorAll(".x-settings-folder-skipped li") ?? [])].filter(shown).map((item) => item.textContent),
    }
  })
}

const hooks = (app) =>
  app.evaluate(() => ({
    trashed: globalThis.__xEditorFolderTrashed ?? [],
    reveals: globalThis.__xEditorFolderReveals ?? [],
  }))

// Unit 34C-2: every section of the sidebar with the id and the title of each
// row. A folded section keeps its rows in the page, so they count too. With
// no custom group the list has no sections: its rows go under the name "".
function sidebarFacts(page) {
  return page.evaluate(() => {
    const sections = new Map()
    for (const row of document.querySelectorAll("#sidebar-root .x-sidebar-item")) {
      const name = row.closest(".x-sidebar-section")?.querySelector(".x-sidebar-section-name")?.textContent?.trim() ?? ""
      if (!sections.has(name)) sections.set(name, [])
      sections.get(name).push({ id: row.getAttribute("data-document-id"), title: row.querySelector(".x-sidebar-item-title")?.textContent?.trim() ?? "" })
    }
    for (const section of document.querySelectorAll("#sidebar-root .x-sidebar-section")) {
      const name = section.querySelector(".x-sidebar-section-name")?.textContent?.trim() ?? ""
      if (!sections.has(name)) sections.set(name, [])
    }
    return [...sections].map(([name, rows]) => ({ name, rows }))
  })
}

// The first row with `title` (or with the id `id`), and the name of its
// section. Pinned and Templates sections are not used in this script.
function findRow(facts, { title, id }) {
  for (const section of facts) {
    const row = section.rows.find((item) => (title === undefined || item.title === title) && (id === undefined || item.id === id))
    if (row) return { section: section.name, ...row }
  }
  return null
}

async function waitForRow(page, query, timeoutMs = TIMEOUT_MS) {
  return waitUntil(async () => findRow(await sidebarFacts(page), query), timeoutMs)
}

async function waitForNoRow(page, query, timeoutMs = TIMEOUT_MS) {
  return waitUntil(async () => findRow(await sidebarFacts(page), query) === null, timeoutMs)
}

// The titles in the x-editor Trash dialog, after `wanted` all show or the
// wait ends. WHY the dismiss and the new open: a normal delete reaches the
// hub Trash only after its Undo toast closes, and the dialog reads the list
// once when it opens.
async function trashTitles(page, wanted, timeoutMs = TIMEOUT_MS) {
  const read = () => page.evaluate(() => [...document.querySelectorAll(".x-trash-item .x-trash-item-title")].map((item) => item.textContent?.trim() ?? ""))
  let titles = []
  const end = Date.now() + timeoutMs
  while (Date.now() < end) {
    await page.locator(".x-undo-toast-dismiss").click({ timeout: 500 }).catch(() => {})
    await page.locator(".x-sidebar-trash-button").click()
    await page.locator(".x-trash-backdrop").waitFor({ state: "visible", timeout: 5000 })
    await sleep(1000)
    titles = await read()
    await page.keyboard.press("Escape")
    await page.locator(".x-trash-backdrop").waitFor({ state: "hidden", timeout: 5000 }).catch(() => {})
    if (wanted.every((title) => titles.includes(title))) break
    await sleep(500)
  }
  return titles
}

// The XML text of a room on the hub, read as another machine.
async function readRoom(hubUrl, room) {
  let text = ""
  await editRoom(hubUrl, room, (doc) => {
    text = doc.getXmlFragment("prosemirror").toString()
  })
  return text
}

async function waitForRoomText(hubUrl, room, needles, timeoutMs = TIMEOUT_MS) {
  return waitUntil(async () => {
    const text = await readRoom(hubUrl, room)
    return needles.every((needle) => text.includes(needle)) ? text : null
  }, timeoutMs)
}

// ---------------------------------------------------------------------------
// The test data
// ---------------------------------------------------------------------------

// The rich document of the Export Markdown compare. It opens as a file at
// the start, so its text goes through the real import.
const RICH_FILE_TEXT = [
  "---",
  "author: Verify Folder",
  "tags:",
  "  - alpha",
  "  - beta",
  "---",
  "",
  "# Rich heading",
  "",
  "A paragraph with a [link](https://example.com/page) and a #project tag.",
  "",
  "## Lists",
  "",
  "- first item",
  "- second item",
  "  - nested item",
  "",
  "1. one",
  "2. two",
  "",
  '<span style="color: red">red words</span> and <span style="background-color: yellow">marked words</span>.',
  "",
  "<details>",
  "<summary>More detail</summary>",
  "",
  "Hidden text of the toggle.",
  "",
  "</details>",
  "",
  "| Name | Value |",
  "| --- | --- |",
  "| a | 1 |",
  "| b | 2 |",
  "",
  "```js",
  "const answer = 42",
  "```",
  "",
  "End line.",
  "",
].join("\n")

function seedDocuments() {
  const base = Date.now() - 100000
  const doc = (key, title, paragraph, offset) => ({ key, id: randomUUID(), title, paragraphs: [paragraph], updatedAt: base + offset })
  return [
    doc("alpha", "Alpha", "Alpha body.", 1000),
    doc("beta", "Beta", "Beta body.", 2000),
    doc("same1", "Same", "First same body.", 3000),
    doc("same2", "Same", "Second same body.", 4000),
    doc("gamma", "Gamma", "Gamma body.", 5000),
    doc("moving", "Moving", "Moving body.", 6000),
    doc("deleteMe", "Delete Me", "Delete me body.", 7000),
    doc("outside", "Outside", "Outside body.", 8000),
  ]
}

async function seedHub(hubUrl, documents, groupId) {
  await createRemoteDocuments(hubUrl, documents)
  await editRoom(hubUrl, "__index", (doc, Y) => {
    const group = new Y.Map()
    group.set("name", "Work")
    group.set("order", 0)
    group.set("createdAt", Date.now())
    doc.getMap("groups").set(groupId, group)
    const beta = documents.find((document) => document.key === "beta")
    doc.getMap("documents").get(beta.id)?.set("groupId", groupId)
  })
}

async function appendParagraph(hubUrl, room, text) {
  await editRoom(hubUrl, room, (doc, Y) => {
    const fragment = doc.getXmlFragment("prosemirror")
    const element = new Y.XmlElement("paragraph")
    element.insert(0, [new Y.XmlText(text)])
    fragment.insert(fragment.length, [element])
  })
  // The editor of another machine sets the edit time in the index after a
  // change. The replication of this machine reads the room again on it.
  await editRoom(hubUrl, "__index", (doc) => {
    doc.getMap("documents").get(room)?.set("updatedAt", Date.now())
  })
}

// Unit 34C-2: another machine changes the text of the first paragraph.
async function replaceFirstParagraph(hubUrl, room, text) {
  await editRoom(hubUrl, room, (doc, Y) => {
    const fragment = doc.getXmlFragment("prosemirror")
    const first = fragment.get(0)
    const inner = first instanceof Y.XmlElement ? first.get(0) : null
    if (!(inner instanceof Y.XmlText)) throw new Error(`room ${room} has no first paragraph text`)
    inner.delete(0, inner.length)
    inner.insert(0, text)
  })
  await editRoom(hubUrl, "__index", (doc) => {
    doc.getMap("documents").get(room)?.set("updatedAt", Date.now())
  })
}

// The Markdown of a file that a person writes in another app. It holds the
// forms of the fidelity contract that an import keeps byte for byte.
const FINDER_TEXT = ["# Finder heading", "", "Finder body with **bold** and *italic* words.", "", "- one", "- two", ""].join("\n")

// ---------------------------------------------------------------------------
// Unit 34G: two Macs
// ---------------------------------------------------------------------------

// The names of the top entries of `dir`, a folder with a "/" at the end.
async function topNames(dir) {
  if (!existsSync(dir)) return []
  return (await readdir(dir, { withFileTypes: true })).map((entry) => (entry.isDirectory() ? `${entry.name}/` : entry.name)).sort()
}

// The sections of the sidebar that carry `name`, with the ids of their rows.
async function sectionsNamed(page, name) {
  return (await sidebarFacts(page)).filter((section) => section.name === name).map((section) => section.rows.map((row) => row.id).sort())
}

// True when every file of `files` is in `folder` with its first bytes.
async function filesKept(folder, files) {
  for (const [name, bytes] of Object.entries(files)) {
    const now = await readFile(path.join(folder, name)).catch(() => null)
    if (now === null || !now.equals(Buffer.from(bytes))) return false
  }
  return true
}

// Unit 34G (Q-A 20.2): two apps with their own test folder and profile share
// one test hub, as two Macs do. Rows:
// - a folder with the name of a group on the hub joins that group;
// - the same new folder on both apps at the same time ends as ONE group, no
//   folder gets a " 2" name, and every file stays in its folder.
async function twoMacRows(add, { electronPath, work, shotDir }) {
  const base = path.join(work, "two-macs")
  const hubData = path.join(base, "hub-data")
  const macs = ["a", "b"].map((name) => ({ name, root: path.join(base, `mac-${name}`, "x-editor"), profile: path.join(base, `mac-${name}`, "profile"), app: null, page: null }))
  for (const mac of macs) assertSafeTestFolder(mac.root)
  await mkdir(hubData, { recursive: true })
  for (const mac of macs) await mkdir(mac.profile, { recursive: true })
  const [macA, macB] = macs
  let twoHub = null
  const consoleErrors = []
  try {
    const hubPort = await freePort()
    // Unit 34H: the hub-down row stops this hub and starts it again on the
    // same port and data folder.
    const startTwoHub = async () => {
      twoHub = spawn(process.execPath, HUB_ARGS, {
        cwd: HUB_DIR,
        env: { ...process.env, X_EDITOR_HUB_PORT: String(hubPort), X_EDITOR_HUB_DATA_DIR: hubData, X_EDITOR_DRIVE: "0" },
        stdio: ["ignore", "pipe", "pipe"],
      })
      await waitForOutput(twoHub, "x-editor hub is running", 10000)
    }
    await startTwoHub()
    const hubUrl = `ws://127.0.0.1:${hubPort}`
    // Another Mac made the group "Joined" a minute ago.
    const joinedId = randomUUID()
    await editRoom(hubUrl, "__index", (doc, Y) => {
      const group = new Y.Map()
      group.set("name", "Joined")
      group.set("order", 0)
      group.set("createdAt", Date.now() - 60000)
      doc.getMap("groups").set(joinedId, group)
    })
    // Mac B holds a folder "Joined" with a file before its first link.
    const insideFiles = { "Inside.md": "Inside body.\n" }
    await mkdir(path.join(macB.root, "Joined"), { recursive: true })
    await writeFile(path.join(macB.root, "Joined", "Inside.md"), insideFiles["Inside.md"])

    const launch = async (mac) => {
      const appEnv = backgroundEnv({
        ...process.env,
        X_EDITOR_DRIVE: "0",
        X_EDITOR_TEST_SAFE_STORAGE: "1",
        X_EDITOR_TEST_CONTEXT_MENU: "1",
        X_EDITOR_HUB_PORT: String(await freePort()),
        X_EDITOR_HUB_DATA_DIR: path.join(base, `in-process-hub-${mac.name}`),
        X_EDITOR_WEBAPP_PORT: String(await freePort()),
        X_EDITOR_WEBAPP_TLS_DIR: path.join(base, `ipad-tls-${mac.name}`),
        X_EDITOR_TEST_FOLDER_DIR: mac.root,
      })
      mac.app = await _electron.launch({
        executablePath: electronPath,
        args: [".", `--user-data-dir=${mac.profile}`, ...testKeyStoreArgs(), ...readExtraElectronArgs()],
        cwd: DESKTOP_DIR,
        env: appEnv,
      })
      mac.page = await mac.app.firstWindow()
      mac.page.on("console", (message) => {
        if (message.type() === "error") consoleErrors.push(`${mac.name}: ${message.text()}`)
      })
      mac.page.on("pageerror", (error) => consoleErrors.push(`${mac.name}: ${String(error)}`))
      await mac.page.waitForSelector("#editor-root .milkdown", { timeout: TIMEOUT_MS })
      await mac.page.locator(".x-app-alert-dismiss").click({ timeout: 1500 }).catch(() => {})
      await mac.page.locator(".x-connection-toggle").click()
      await mac.page.locator(".x-connection-input").fill(hubUrl)
      await mac.page.getByRole("button", { name: "Connect", exact: true }).click()
      mac.synced = await mac.page
        .waitForFunction(() => document.querySelector(".x-connection-label")?.textContent === "Synced", null, { timeout: TIMEOUT_MS })
        .then(
          () => true,
          () => false,
        )
      await closeSettings(mac.page)
    }
    await launch(macA)
    await launch(macB)

    // 1. The join: Mac B makes no second group "Joined", and no folder of
    //    either Mac gets the name "Joined 2".
    const joinState = async () => {
      const sections = await Promise.all(macs.map((mac) => sectionsNamed(mac.page, "Joined")))
      const tops = await Promise.all(macs.map((mac) => topNames(mac.root)))
      const inA = existsSync(path.join(macA.root, "Joined", "Inside.md"))
      return { sections, tops, inA, kept: await filesKept(path.join(macB.root, "Joined"), insideFiles) }
    }
    const joinGood = (state) =>
      state.sections.every((list) => list.length === 1 && list[0].length === 1) &&
      JSON.stringify(state.sections[0]) === JSON.stringify(state.sections[1]) &&
      state.tops.every((names) => names.includes("Joined/") && !names.some((name) => name.startsWith("Joined "))) &&
      state.inA &&
      state.kept
    await waitUntil(async () => joinGood(await joinState()), 40000)
    // WHY the wait: a rename loop shows only after a few more scans.
    await sleep(5000)
    const joined = await joinState()
    add(
      'Two Macs, join: a folder "Joined" with a file on Mac B before its first link joins the group "Joined" of the hub, one group on both Macs, and no "Joined 2" folder',
      macA.synced && macB.synced && joinGood(joined),
      `synced A=${macA.synced} B=${macB.synced}, "Joined" sections A ${JSON.stringify(joined.sections[0])} B ${JSON.stringify(joined.sections[1])}, top A ${JSON.stringify(joined.tops[0])}, top B ${JSON.stringify(joined.tops[1])}, Inside.md on A=${joined.inA}, Inside.md on B kept=${joined.kept}`,
    )

    // 1b. Unit 34H (Q-A 22.3): Mac B added Inside.md with no hub address,
    //     so its first send to the hub failed. Mac A must still get the
    //     text, not an empty file.
    const insideOnA = path.join(macA.root, "Joined", "Inside.md")
    const insideStarted = Date.now()
    const insideText = await waitUntil(async () => ((await readText(insideOnA)) === insideFiles["Inside.md"] ? insideFiles["Inside.md"] : null), 60000)
    const insideNow = await readText(insideOnA)
    add(
      "Two Macs, text: Mac A gets the text of Joined/Inside.md that Mac B added before it had a hub address, not an empty file",
      insideText !== null,
      `Mac A Joined/Inside.md ${insideNow === null ? "missing" : `${Buffer.byteLength(insideNow)} bytes ${JSON.stringify(insideNow)}`} after ${Date.now() - insideStarted} ms, Mac B ${JSON.stringify(insideFiles["Inside.md"])}`,
    )

    // 2. The same new folder on both Macs at the same time.
    const figureFiles = { "Fig One.md": "Fig one body.\n", "Fig Two.md": "Fig two body.\n", "fig.png": "\u0089PNG not a real picture" }
    await Promise.all(
      macs.map(async (mac) => {
        const folder = path.join(mac.root, "blog-figures")
        await mkdir(folder)
        for (const [name, text] of Object.entries(figureFiles)) await writeFile(path.join(folder, name), text)
      }),
    )
    const raceState = async () => {
      const sections = await Promise.all(macs.map((mac) => sectionsNamed(mac.page, "blog-figures")))
      const tops = await Promise.all(macs.map((mac) => topNames(mac.root)))
      const kept = await Promise.all(macs.map((mac) => filesKept(path.join(mac.root, "blog-figures"), figureFiles)))
      const titles = await Promise.all(
        macs.map(async (mac) => {
          const section = (await sidebarFacts(mac.page)).find((entry) => entry.name === "blog-figures")
          return (section?.rows ?? []).map((row) => row.title).sort()
        }),
      )
      return { sections, tops, kept, titles }
    }
    const raceGood = (state) =>
      state.sections.every((list) => list.length === 1) &&
      JSON.stringify(state.sections[0]) === JSON.stringify(state.sections[1]) &&
      state.titles.every((titles) => titles.includes("Fig One") && titles.includes("Fig Two")) &&
      state.tops.every((names) => names.includes("blog-figures/") && !names.some((name) => name.startsWith("blog-figures "))) &&
      state.kept.every(Boolean)
    const raceStarted = Date.now()
    await waitUntil(async () => raceGood(await raceState()), 60000)
    const raceMs = Date.now() - raceStarted
    await sleep(6000)
    const raced = await raceState()
    const trashed = await Promise.all(macs.map(async (mac) => (await hooks(mac.app)).trashed))
    await Promise.all(macs.map((mac) => mac.page.locator("#sidebar-root").screenshot({ path: path.join(shotDir, `two-macs-sidebar-${mac.name}.png`) }).catch(() => {})))
    add(
      'Two Macs, same new folder: "blog-figures" made on both Macs at once ends as one group on both Macs, no "blog-figures 2" folder, every file stays in its folder, and no file goes to the trash',
      raceGood(raced) && trashed.every((list) => list.length === 0),
      `settled in ${raceMs} ms, "blog-figures" sections A ${JSON.stringify(raced.sections[0])} B ${JSON.stringify(raced.sections[1])}, titles A ${JSON.stringify(raced.titles[0])} B ${JSON.stringify(raced.titles[1])}, top A ${JSON.stringify(raced.tops[0])}, top B ${JSON.stringify(raced.tops[1])}, files kept A=${raced.kept[0]} B=${raced.kept[1]}, trash calls ${JSON.stringify(trashed)}`,
    )

    // 3. Unit 34H (Q-A 22.3): Mac B adds a file while the hub is DOWN. When
    //    the hub comes back, Mac B sends the text, and Mac A writes it.
    const offlineName = "Offline Add.md"
    const offlineText = "Offline body.\n"
    await stopChild(twoHub)
    const labels = () => Promise.all(macs.map((mac) => mac.page.evaluate(() => document.querySelector(".x-connection-label")?.textContent ?? "")))
    const hubGone = await waitUntil(async () => (await labels()).every((label) => label !== "Synced"), 20000)
    await writeFile(path.join(macB.root, offlineName), offlineText)
    const offlineRowB = await waitForRow(macB.page, { title: "Offline Add" })
    // WHY the wait: the first send of the new document waits 10 s for the
    // hub (`SEED_HUB_WAIT_MS`). It must end while the hub is down.
    await sleep(12000)
    const offlineOnA = path.join(macA.root, offlineName)
    const beforeHub = await readText(offlineOnA)
    await startTwoHub()
    const hubBack = Date.now()
    const offlineGot = await waitUntil(async () => ((await readText(offlineOnA)) === offlineText ? offlineText : null), 120000)
    const offlineMs = Date.now() - hubBack
    const offlineNow = await readText(offlineOnA)
    const labelsAfter = await labels()
    add(
      'Two Macs, hub down: "Offline Add.md" that Mac B adds while the hub is down reaches Mac A with its text within 120 s after the hub comes back',
      hubGone !== null && offlineRowB !== null && beforeHub === null && offlineGot !== null,
      `labels while down ${hubGone === null ? "still Synced" : "not Synced"}, row on B=${offlineRowB !== null}, file on A before the hub came back ${beforeHub === null ? "missing" : JSON.stringify(beforeHub)}, file on A ${offlineNow === null ? "missing" : `${Buffer.byteLength(offlineNow)} bytes ${JSON.stringify(offlineNow)}`} ${offlineMs} ms after the hub came back, labels now ${JSON.stringify(labelsAfter)}`,
    )

    const folderErrors = consoleErrors.filter((text) => text.includes("folder"))
    add("Two Macs, console: no error of the folder link in either page", folderErrors.length === 0, JSON.stringify(folderErrors.slice(0, 5)))
    const listing = []
    for (const mac of macs) listing.push(`Mac ${mac.name.toUpperCase()} folder ${mac.root}`, ...(await listTree(mac.root)), "")
    await writeFile(path.join(shotDir, "folders.txt"), `${listing.join("\n")}\n`)
    console.log(`Two-Mac folder listing written to ${path.join(shotDir, "folders.txt")}`)
  } catch (error) {
    add("Two Macs: no FATAL error", false, error instanceof Error ? (error.stack ?? error.message) : String(error))
  } finally {
    for (const mac of macs) if (mac.app) await mac.app.close().catch(() => {})
    await stopChild(twoHub)
  }
}

// ---------------------------------------------------------------------------
// Unit 38H: the guide document that the app makes by itself
// ---------------------------------------------------------------------------

const GUIDE_SEED_KEY = "x-editor.guide-seed"
const GUIDE_FILE_NAME = "x-editor format guide.md"
const GUIDE_ROW = '.x-sidebar-item[data-document-id="x-editor-format-guide"]'

// A fresh app with an empty sync folder. The app makes the document "x-editor
// format guide" when its index is synced and holds no guide. The folder
// writer then puts `x-editor format guide.md` at the top of the folder. A
// second start of the app makes no second guide and writes no new text.
async function guideFileRows(add, { electronPath, work, shotDir }) {
  const base = path.join(work, "guide-mac")
  const root = path.join(base, "x-editor")
  const profile = path.join(base, "profile")
  assertSafeTestFolder(root)
  await mkdir(profile, { recursive: true })
  const guideFile = path.join(root, GUIDE_FILE_NAME)
  const bundled = await readFile(path.join(REPO_ROOT, "docs/x-editor-format-guide.md"), "utf-8")
  // WHY the plain text: Export Markdown writes a document link as its text
  // (unit 27C), and the folder writer writes the export.
  const expected = bundled.replace("[x-editor format guide](x-editor://doc/x-editor-format-guide)", "x-editor format guide")
  const consoleErrors = []
  const hubPort = await freePort()
  const hubUrl = `ws://127.0.0.1:${hubPort}`
  let hub = null
  let app = null
  const launch = async (label) => {
    app = await _electron.launch({
      executablePath: electronPath,
      args: [".", `--user-data-dir=${profile}`, ...testKeyStoreArgs(), ...readExtraElectronArgs()],
      cwd: DESKTOP_DIR,
      env: backgroundEnv({
        ...process.env,
        X_EDITOR_DRIVE: "0",
        X_EDITOR_TEST_SAFE_STORAGE: "1",
        X_EDITOR_TEST_CONTEXT_MENU: "1",
        X_EDITOR_HUB_PORT: String(await freePort()),
        X_EDITOR_HUB_DATA_DIR: path.join(base, "in-process-hub"),
        X_EDITOR_WEBAPP_PORT: String(await freePort()),
        X_EDITOR_WEBAPP_TLS_DIR: path.join(base, "ipad-tls"),
        X_EDITOR_TEST_FOLDER_DIR: root,
      }),
    })
    const page = await app.firstWindow()
    page.on("console", (message) => {
      if (message.type() === "error") consoleErrors.push(`${label}: ${message.text()}`)
    })
    page.on("pageerror", (error) => consoleErrors.push(`${label}: ${String(error)}`))
    await page.waitForSelector("#editor-root .milkdown", { timeout: TIMEOUT_MS })
    return page
  }
  // The page connects to the test hub, as the user does in Settings.
  const connect = async (page) => {
    await page.locator(".x-app-alert-dismiss").click({ timeout: 1500 }).catch(() => {})
    await page.locator(".x-connection-toggle").click()
    await page.locator(".x-connection-input").fill(hubUrl)
    await page.getByRole("button", { name: "Connect", exact: true }).click()
    const synced = await page
      .waitForFunction(() => document.querySelector(".x-connection-label")?.textContent === "Synced", null, { timeout: TIMEOUT_MS })
      .then(
        () => true,
        () => false,
      )
    await closeSettings(page)
    return synced
  }
  const guideFiles = async () => (existsSync(root) ? (await readdir(root)).filter((name) => name.startsWith("x-editor format guide")).sort() : [])
  const syncLabel = (page) => page.locator(".x-connection-label").first().textContent({ timeout: 2000 }).catch(() => null)
  try {
    hub = spawn(process.execPath, HUB_ARGS, {
      cwd: HUB_DIR,
      env: { ...process.env, X_EDITOR_HUB_PORT: String(hubPort), X_EDITOR_HUB_DATA_DIR: path.join(base, "hub-data"), X_EDITOR_DRIVE: "0" },
      stdio: ["ignore", "pipe", "pipe"],
    })
    await waitForOutput(hub, "x-editor hub is running", 10000)
    // 1. A fresh app. The key goes in before the app connects, because the
    //    app looks for a guide when its index is synced.
    let page = await launch("first start")
    await page.evaluate((key) => localStorage.setItem(key, "on"), GUIDE_SEED_KEY)
    const syncedFirst = await connect(page)
    const rowShown = await waitUntil(async () => ((await page.locator(GUIDE_ROW).count()) === 1 ? true : null), 40000)
    const written = await waitUntil(async () => {
      const text = await readText(guideFile)
      return text !== null && text.length > 0 ? text : null
    }, 40000)
    await sleep(3000)
    const writtenText = await readText(guideFile)
    const firstFiles = await guideFiles()
    await page.screenshot({ path: path.join(shotDir, "guide-38h-folder-app.png") })
    add(
      'Unit 38H: a fresh app with an empty sync folder makes the document "x-editor format guide" by itself (one row in the sidebar, no command), and the folder holds the file "x-editor format guide.md" with the bundled text',
      syncedFirst && rowShown !== null && written !== null && writtenText === expected && firstFiles.length === 1 && firstFiles[0] === GUIDE_FILE_NAME,
      `synced ${syncedFirst}, row ${rowShown}, label ${JSON.stringify(await syncLabel(page))}, files ${JSON.stringify(firstFiles)}, text equals the bundled text ${writtenText === expected} (${writtenText?.length ?? "none"} of ${expected.length} characters), top of the folder ${JSON.stringify(await topNames(root))}`,
    )
    const mtimeBefore = (await stat(guideFile)).mtimeMs

    // 2. A second start with the same profile and folder: no second guide,
    //    and the file stays as it is.
    await app.close().catch(() => {})
    app = null
    page = await launch("second start")
    const syncedSecond = (await syncLabel(page)) === "Synced" || (await connect(page))
    await page.waitForFunction(() => document.querySelectorAll(".x-sidebar-item").length > 0, null, { timeout: TIMEOUT_MS }).catch(() => {})
    // WHY the wait: a second seed and its file need a few seconds.
    await sleep(8000)
    const rowsAgain = await page.locator(GUIDE_ROW).count()
    const titleRows = await page.locator(".x-sidebar-item .x-sidebar-item-title", { hasText: /^x-editor format guide$/ }).count()
    const secondFiles = await guideFiles()
    const secondText = await readText(guideFile)
    const mtimeAfter = (await stat(guideFile)).mtimeMs
    add(
      "Unit 38H: a second start of the app makes no second guide (one row, one file) and leaves the file as it is",
      syncedSecond && rowsAgain === 1 && titleRows === 1 && secondFiles.length === 1 && secondText === expected && mtimeAfter === mtimeBefore,
      `synced ${syncedSecond}, rows by id ${rowsAgain}, rows by title ${titleRows}, files ${JSON.stringify(secondFiles)}, text equals ${secondText === expected}, mtime before ${mtimeBefore} after ${mtimeAfter}`,
    )
    add("Unit 38H: no console error in the guide app", consoleErrors.length === 0, JSON.stringify(consoleErrors.slice(0, 5)))
  } catch (error) {
    add("Unit 38H: the guide rows have no FATAL error", false, error instanceof Error ? (error.stack ?? error.message) : String(error))
  } finally {
    if (app) await app.close().catch(() => {})
    await stopChild(hub)
  }
}

// ---------------------------------------------------------------------------
// Unit 35D: pictures after a move
// ---------------------------------------------------------------------------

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

// The facts of every picture of the open document: the `src` attribute that
// the editor sets and the natural width. WHY the width: a placeholder is an
// image too, so only a distinct width tells a real picture from it.
function pictureFacts(page) {
  return page.evaluate(() =>
    Array.from(document.querySelectorAll("#editor-root .x-image")).map((element) => {
      const picture = element.querySelector(".x-image-picture")
      return { srcAttr: picture?.getAttribute("src") ?? "", naturalWidth: picture?.naturalWidth ?? 0 }
    }),
  )
}

// Moves the document `id` with the "Move" picker of its row menu.
async function moveDocumentTo(page, id, groupName) {
  await rowMenuClick(page, id, "move")
  await page.locator(".x-palette-backdrop:not([hidden])").waitFor({ timeout: 5000 })
  await page.locator(".x-palette-input").fill(groupName)
  await page.keyboard.press("Enter")
}

// Unit 35D (Q-A 21.2, 22.2): one app with its own test folder, profile and
// hub. The top folder `blog-figures/` holds `f.png` (31 px wide). Each
// document holds `![f](blog-figures/f.png)`. Rows:
// - a document at the top shows the picture;
// - a move in the app, a move in Finder, a move of a group document to the top,
//   and a move from a group to a group all keep the picture;
// - the text of the file never changes, and the hub holds the top-level file
//   and no copy under the group folder;
// - a file `blog-figures/f.png` next to the .md file (47 px wide) wins;
// - `../../outside.png` and an absolute path stay refused.
async function pictureMoveRows(add, { electronPath, work, shotDir }) {
  const base = path.join(work, "picture-moves")
  const root = path.join(base, "x-editor")
  const profile = path.join(base, "profile")
  const hubData = path.join(base, "hub-data")
  assertSafeTestFolder(root)
  await mkdir(hubData, { recursive: true })
  await mkdir(profile, { recursive: true })
  let hub = null
  let app = null
  const consoleErrors = []
  try {
    const outside = path.join(base, "outside.png")
    const pngTop = makePng(31, 20, [200, 40, 40])
    const pngNear = makePng(47, 20, [40, 160, 60])
    await writeFile(outside, makePng(77, 20, [40, 40, 200]))
    const text = "![f](blog-figures/f.png)\n"
    const files = {
      "Post Top.md": text,
      "Post App.md": text,
      "Post Finder.md": text,
      "Escape Top.md": "![up](../outside.png)\n",
      "BLOGPOST/Post Group.md": text,
      "BLOGPOST/Post Near.md": text,
      "BLOGPOST/Escape Group.md": `![up](../../outside.png)\n\n![abs](${outside})\n`,
      "Other/Seed Other.md": "Seed.\n",
    }
    await mkdir(path.join(root, "blog-figures"), { recursive: true })
    await writeFile(path.join(root, "blog-figures", "f.png"), pngTop)
    for (const [name, body] of Object.entries(files)) {
      await mkdir(path.dirname(path.join(root, name)), { recursive: true })
      await writeFile(path.join(root, name), body)
    }

    const hubPort = await freePort()
    hub = spawn(process.execPath, HUB_ARGS, {
      cwd: HUB_DIR,
      env: { ...process.env, X_EDITOR_HUB_PORT: String(hubPort), X_EDITOR_HUB_DATA_DIR: hubData, X_EDITOR_DRIVE: "0" },
      stdio: ["ignore", "pipe", "pipe"],
    })
    await waitForOutput(hub, "x-editor hub is running", 10000)
    const hubUrl = `ws://127.0.0.1:${hubPort}`
    const hubList = async () => {
      const response = await fetch(`http://127.0.0.1:${hubPort}/pictures`).catch(() => null)
      if (response === null || !response.ok) return null
      const body = await response.json().catch(() => null)
      return Array.isArray(body?.pictures) ? body.pictures.map((entry) => entry.path).sort() : null
    }

    app = await _electron.launch({
      executablePath: electronPath,
      args: [".", `--user-data-dir=${profile}`, ...testKeyStoreArgs(), ...readExtraElectronArgs()],
      cwd: DESKTOP_DIR,
      env: backgroundEnv({
        ...process.env,
        X_EDITOR_DRIVE: "0",
        X_EDITOR_TEST_SAFE_STORAGE: "1",
        X_EDITOR_TEST_CONTEXT_MENU: "1",
        X_EDITOR_HUB_PORT: String(await freePort()),
        X_EDITOR_HUB_DATA_DIR: path.join(base, "in-process-hub"),
        X_EDITOR_WEBAPP_PORT: String(await freePort()),
        X_EDITOR_WEBAPP_TLS_DIR: path.join(base, "ipad-tls"),
        X_EDITOR_TEST_FOLDER_DIR: root,
      }),
    })
    const page = await app.firstWindow()
    page.on("console", (message) => {
      if (message.type() === "error") consoleErrors.push(message.text())
    })
    page.on("pageerror", (error) => consoleErrors.push(String(error)))
    await page.waitForSelector("#editor-root .milkdown", { timeout: TIMEOUT_MS })
    await page.locator(".x-app-alert-dismiss").click({ timeout: 1500 }).catch(() => {})
    await page.locator(".x-connection-toggle").click()
    await page.locator(".x-connection-input").fill(hubUrl)
    await page.getByRole("button", { name: "Connect", exact: true }).click()
    const synced = await page
      .waitForFunction(() => document.querySelector(".x-connection-label")?.textContent === "Synced", null, { timeout: TIMEOUT_MS })
      .then(
        () => true,
        () => false,
      )
    await closeSettings(page)

    const titles = ["Post Top", "Post App", "Post Finder", "Post Group", "Post Near", "Escape Top", "Escape Group"]
    const ids = {}
    for (const title of titles) ids[title] = (await waitForRow(page, { title }, 60000))?.id ?? null

    // Waits until the open document shows exactly `count` pictures and the
    // first one is `width` px wide. Returns the milliseconds, or null.
    const showsWidth = async (width, timeoutMs = 20000, count = 1) => {
      const started = Date.now()
      const done = await waitUntil(async () => {
        const facts = await pictureFacts(page)
        return facts.length === count && facts[0].naturalWidth === width ? facts : null
      }, timeoutMs)
      return done === null ? null : Date.now() - started
    }
    const factsNow = async () => JSON.stringify(await pictureFacts(page))
    const sectionOfTitle = async (title) => findRow(await sidebarFacts(page), { title })?.section ?? null

    // 1. The control: a document at the top.
    await openDocument(page, ids["Post Top"])
    const topMs = await showsWidth(31)
    // WHY here: the hub copies the pictures of the open document only.
    const topOnHub = await waitUntil(async () => (((await hubList()) ?? []).includes("blog-figures/f.png") ? true : null), 30000)
    add(
      'Pictures at the top: "Post Top" with ![f](blog-figures/f.png) shows the 31 px picture of the top blog-figures/ folder, and the hub gets blog-figures/f.png',
      synced && topMs !== null && topOnHub !== null,
      `synced=${synced}, shown after ${topMs} ms, pictures ${await factsNow()}, hub ${JSON.stringify(await hubList())}`,
    )

    // 2. A move in the app, from the top into a group.
    await openDocument(page, ids["Post App"])
    const appBefore = await showsWidth(31)
    await moveDocumentTo(page, ids["Post App"], "BLOGPOST")
    const appMoved = await waitUntil(async () => existsSync(path.join(root, "BLOGPOST", "Post App.md")) && !existsSync(path.join(root, "Post App.md")), 30000)
    // WHY the wait: the page asks for the folder of the open document every
    // 5 s. Before that it still shows the picture of the old place.
    const appStarted = Date.now()
    await sleep(7000)
    const appMs = (await showsWidth(31, 18000)) === null ? null : Date.now() - appStarted
    const appFacts = await factsNow()
    await page.screenshot({ path: path.join(shotDir, "desktop-moved-document-in-group-shows-top-level-picture.png") }).catch(() => {})
    const appText = await readText(path.join(root, "BLOGPOST", "Post App.md"))
    add(
      'Move in the app: "Post App" moved from the top into BLOGPOST shows the 31 px picture of the top blog-figures/ folder within 25 s, and its text stays the same',
      appBefore !== null && appMoved !== null && appMs !== null && appText === text && !existsSync(path.join(root, "BLOGPOST", "blog-figures")),
      `shown before the move=${appBefore !== null}, file moved=${appMoved !== null}, shown ${appMs === null ? "never" : `${appMs} ms`} after the file moved, pictures ${appFacts}, text ${JSON.stringify(appText)}, BLOGPOST/blog-figures made=${existsSync(path.join(root, "BLOGPOST", "blog-figures"))}`,
    )

    // 3. A move in Finder, from the top into a group.
    await rename(path.join(root, "Post Finder.md"), path.join(root, "BLOGPOST", "Post Finder.md"))
    const finderRow = await waitUntil(async () => ((await sectionOfTitle("Post Finder")) === "BLOGPOST" ? true : null), 40000)
    await openDocument(page, ids["Post Finder"])
    const finderMs = await showsWidth(31, 25000)
    const finderText = await readText(path.join(root, "BLOGPOST", "Post Finder.md"))
    add(
      'Move in Finder: "Post Finder" moved from the top into BLOGPOST shows the 31 px picture of the top blog-figures/ folder within 25 s, and its text stays the same',
      finderRow !== null && finderMs !== null && finderText === text,
      `row in BLOGPOST=${finderRow !== null}, shown ${finderMs === null ? "never" : `${finderMs} ms`}, pictures ${await factsNow()}, text ${JSON.stringify(finderText)}`,
    )

    // 4. A document of a group, then a move to the top (Ungrouped).
    await openDocument(page, ids["Post Group"])
    const groupMs = await showsWidth(31, 25000)
    await moveDocumentTo(page, ids["Post Group"], "Ungrouped")
    const toTop = await waitUntil(async () => existsSync(path.join(root, "Post Group.md")) && !existsSync(path.join(root, "BLOGPOST", "Post Group.md")), 30000)
    await sleep(7000)
    const topAgainMs = await showsWidth(31, 18000)
    add(
      'Group to top: "Post Group" in BLOGPOST shows the picture of the top folder, and still shows it after a move to Ungrouped',
      groupMs !== null && toTop !== null && topAgainMs !== null && (await readText(path.join(root, "Post Group.md"))) === text,
      `in the group shown ${groupMs === null ? "never" : `${groupMs} ms`}, file at the top=${toTop !== null}, at the top shown ${topAgainMs === null ? "never" : `${topAgainMs} ms`}, pictures ${await factsNow()}`,
    )

    // 5. A move from a group to another group.
    await openDocument(page, ids["Post Finder"])
    await moveDocumentTo(page, ids["Post Finder"], "Other")
    const toOther = await waitUntil(async () => existsSync(path.join(root, "Other", "Post Finder.md")) && !existsSync(path.join(root, "BLOGPOST", "Post Finder.md")), 30000)
    await sleep(7000)
    const otherMs = await showsWidth(31, 18000)
    add(
      'Group to group: "Post Finder" moved from BLOGPOST to Other shows the 31 px picture of the top folder within 25 s',
      toOther !== null && otherMs !== null && !existsSync(path.join(root, "Other", "blog-figures")),
      `file in Other=${toOther !== null}, shown ${otherMs === null ? "never" : `${otherMs} ms`}, pictures ${await factsNow()}`,
    )

    // 6. The hub holds the top-level file and no copy under a group folder.
    const listed = await waitUntil(async () => ((await hubList()) ?? []).includes("blog-figures/f.png"), 30000)
    const hubPaths = (await hubList()) ?? []
    add(
      "Hub copy: the hub holds blog-figures/f.png of the top folder and no copy of it under BLOGPOST/ or Other/",
      listed !== null && !hubPaths.some((entry) => entry.startsWith("BLOGPOST/") || entry.startsWith("Other/")),
      `hub pictures ${JSON.stringify(hubPaths)}`,
    )

    // 7. A file of the same name next to the .md file wins.
    await openDocument(page, ids["Post Near"])
    const nearFirst = await showsWidth(31, 25000)
    await mkdir(path.join(root, "BLOGPOST", "blog-figures"), { recursive: true })
    await writeFile(path.join(root, "BLOGPOST", "blog-figures", "f.png"), pngNear)
    const nearMs = await showsWidth(47, 25000)
    await page.screenshot({ path: path.join(shotDir, "desktop-same-name-file-next-to-document-wins.png") }).catch(() => {})
    const topKept = await readFile(path.join(root, "blog-figures", "f.png")).catch(() => null)
    add(
      'Same name: "Post Near" in BLOGPOST first shows the 31 px top picture, then the 47 px file BLOGPOST/blog-figures/f.png within 25 s after it appears, and the top file is not changed',
      nearFirst !== null && nearMs !== null && topKept !== null && topKept.equals(pngTop),
      `first ${nearFirst === null ? "never" : `${nearFirst} ms`}, after the new file ${nearMs === null ? "never" : `${nearMs} ms`}, pictures ${await factsNow()}, top file kept=${topKept?.equals(pngTop) ?? false}`,
    )

    // 8. A path that leaves the sync folder stays refused.
    await openDocument(page, ids["Escape Group"])
    await sleep(3000)
    const escapeGroup = await pictureFacts(page)
    await openDocument(page, ids["Escape Top"])
    await sleep(3000)
    const escapeTop = await pictureFacts(page)
    const hubAfter = (await hubList()) ?? []
    const refusedOnly = (facts, count) => facts.length === count && facts.every((entry) => entry.naturalWidth !== 77 && entry.srcAttr.includes("/refused"))
    add(
      "Pictures escape: ../../outside.png from BLOGPOST, an absolute path, and ../outside.png at the top stay refused, never show the 77 px file outside the sync folder, and never reach the hub",
      refusedOnly(escapeGroup, 2) && refusedOnly(escapeTop, 1) && !hubAfter.some((entry) => entry.includes("outside")),
      `group ${JSON.stringify(escapeGroup)}, top ${JSON.stringify(escapeTop)}, hub ${JSON.stringify(hubAfter)}`,
    )

    const pictureErrors = consoleErrors.filter((entry) => entry.toLowerCase().includes("picture"))
    add("Pictures console: no error of the pictures in the page", pictureErrors.length === 0, JSON.stringify(pictureErrors.slice(0, 5)))
    await writeFile(path.join(shotDir, "picture-moves-folder.txt"), `${(await listTree(root)).join("\n")}\n`)
  } catch (error) {
    add("Picture moves: no FATAL error", false, error instanceof Error ? (error.stack ?? error.message) : String(error))
  } finally {
    if (app) await app.close().catch(() => {})
    await stopChild(hub)
  }
}

// ---------------------------------------------------------------------------
// The checks
// ---------------------------------------------------------------------------

// WHY at the top: `main` can end early with `--two-macs-only`, and the
// RESULT line below counts every row.
const rows = []

async function main() {
  const add = (label, passed, evidence) => {
    rows.push({ label, passed })
    console.log(`${passed ? "PASS" : "FAIL"} ${label}`)
    console.log(`     ${evidence}`)
  }
  if (process.env["X_EDITOR_DRIVE"] === "1") throw new Error("Refused: X_EDITOR_DRIVE=1. Run with `env -u X_EDITOR_DRIVE`.")
  const realFolderBefore = existsSync(REAL_FOLDER)

  if (!skipBuild) {
    runBuildStep("editor bundle", "pnpm", ["--filter", "@x-editor/editor", "build"])
    runBuildStep("desktop main/preload", "pnpm", ["--filter", "@x-editor/desktop", "build"])
  }
  const electronPath = createRequire(path.join(DESKTOP_DIR, "package.json"))("electron")

  const work = await mkdtemp(path.join(os.tmpdir(), "x-editor-verify-folder-"))
  const root = path.join(work, "x-editor")
  const secondRoot = path.join(work, "second-folder")
  const binDir = `${root}.trash`
  const userDataDir = path.join(work, "profile")
  const hubDataDir = path.join(work, "hub-data")
  const filesDir = path.join(work, "files")
  // WHY outside `work`: the run removes `work` at the end.
  const shotDir = OUT_DIR ?? path.join(os.tmpdir(), "x-editor-verify-folder-shots")
  assertSafeTestFolder(root)
  assertSafeTestFolder(secondRoot)
  await Promise.all([mkdir(userDataDir), mkdir(hubDataDir), mkdir(filesDir), mkdir(shotDir, { recursive: true })])
  console.log(`Test folder ${root}, profile ${userDataDir}, screenshots ${shotDir}`)

  let hub = null
  let app = null
  try {
    if (twoMacsOnly) {
      await twoMacRows(add, { electronPath, work, shotDir })
      return
    }
    if (picturesOnly) {
      await pictureMoveRows(add, { electronPath, work, shotDir })
      return
    }
    if (guideOnly) {
      await guideFileRows(add, { electronPath, work, shotDir })
      return
    }
    const hubPort = await freePort()
    hub = spawn(process.execPath, HUB_ARGS, {
      cwd: HUB_DIR,
      env: { ...process.env, X_EDITOR_HUB_PORT: String(hubPort), X_EDITOR_HUB_DATA_DIR: hubDataDir, X_EDITOR_DRIVE: "0" },
      stdio: ["ignore", "pipe", "pipe"],
    })
    await waitForOutput(hub, "x-editor hub is running", 10000)
    const hubUrl = `ws://127.0.0.1:${hubPort}`
    const documents = seedDocuments()
    const id = Object.fromEntries(documents.map((document) => [document.key, document.id]))
    const groupId = randomUUID()
    await seedHub(hubUrl, documents, groupId)
    console.log(`Seeded documents: ${documents.map((document) => `${document.title}=${document.id}`).join(", ")}`)

    // Unit 35B: a .md path in the command line now opens the file in the
    // Opened section. This run needs a rich SYNCED document, so it imports
    // the text through the Import file field, which makes a new document.
    // Unit 34C-2: a file of the user that waits in the folder before the
    // first link. The first link must take it and trash nothing.
    await mkdir(root)
    await writeFile(path.join(root, "Before Link.md"), "Before link body.\n")
    const inProcessHubPort = await freePort()
    const webAppPort = await freePort()
    const launchApp = (extraArgs) =>
      _electron.launch({
        executablePath: electronPath,
        args: [".", `--user-data-dir=${userDataDir}`, ...testKeyStoreArgs(), ...readExtraElectronArgs(), ...extraArgs],
        cwd: DESKTOP_DIR,
        // Unit 34F: `backgroundEnv` adds the test switch. The app has no Dock
        // icon and shows its windows without the focus of the user.
        env: backgroundEnv({
          ...process.env,
          X_EDITOR_DRIVE: "0",
          X_EDITOR_TEST_SAFE_STORAGE: "1",
          X_EDITOR_TEST_CONTEXT_MENU: "1",
          X_EDITOR_HUB_PORT: String(inProcessHubPort),
          X_EDITOR_HUB_DATA_DIR: path.join(work, "in-process-hub"),
          X_EDITOR_WEBAPP_PORT: String(webAppPort),
          X_EDITOR_WEBAPP_TLS_DIR: path.join(work, "ipad-tls"),
          X_EDITOR_TEST_FOLDER_DIR: root,
        }),
      })
    app = await launchApp([])
    let page = await app.firstWindow()
    const consoleErrors = []
    // Unit 34C-2: the log lines of the folder link, for the evidence of a
    // failed row.
    const folderLogs = []
    const watchConsole = (target) => {
      target.on("console", (message) => {
        if (message.type() === "error") consoleErrors.push(message.text())
        if (message.text().includes("folder link")) folderLogs.push(message.text())
      })
      target.on("pageerror", (error) => consoleErrors.push(String(error)))
    }
    watchConsole(page)
    const watchMain = (electronApp) => {
      for (const stream of [electronApp.process().stdout, electronApp.process().stderr]) {
        stream?.on("data", (chunk) => {
          for (const line of chunk.toString().split("\n")) if (line.includes("folder link")) folderLogs.push(`main: ${line}`)
        })
      }
    }
    watchMain(app)
    await page.waitForSelector("#editor-root .milkdown", { timeout: TIMEOUT_MS })
    await page.locator(".x-file-transfer-input").setInputFiles({ name: "Rich Note.md", mimeType: "text/markdown", buffer: Buffer.from(RICH_FILE_TEXT) })
    await page.waitForFunction(() => document.querySelector(".x-title-input")?.value === "Rich Note", null, { timeout: TIMEOUT_MS })
    const richId = await roomOf(page)
    await page.locator(".x-app-alert-dismiss").click({ timeout: 2000 }).catch(() => {})

    // Connect to the test hub. The seeded documents arrive as closed
    // documents, so their files come from the converter with no editor.
    await page.locator(".x-connection-toggle").click()
    await page.locator(".x-connection-input").fill(hubUrl)
    await page.getByRole("button", { name: "Connect", exact: true }).click()
    const synced = await page
      .waitForFunction(() => document.querySelector(".x-connection-label")?.textContent === "Synced", null, { timeout: TIMEOUT_MS })
      .then(
        () => true,
        () => false,
      )
    await closeSettings(page)

    // 1. The first link.
    const want = ["Alpha.md", "Same.md", "Same 2.md", "Gamma.md", "Moving.md", "Delete Me.md", "Outside.md", "Rich Note.md", "Work/Beta.md"]
    const allThere = await waitUntil(async () => want.every((name) => existsSync(path.join(root, name))), 30000)
    const topEntries = existsSync(root) ? (await readdir(root, { withFileTypes: true })).map((entry) => (entry.isDirectory() ? `${entry.name}/` : entry.name)).sort() : []
    const betaText = await readText(path.join(root, "Work", "Beta.md"))
    add(
      "First link: the app creates the test folder and writes every document, ungrouped at the top and the group Work as a subfolder",
      synced && allThere !== null && topEntries.includes("Work/") && topEntries.filter((entry) => entry.endsWith("/")).length === 1 && betaText === "Beta body.\n",
      `synced=${synced}, all files=${allThere !== null}, top entries ${JSON.stringify(topEntries)}, Work/Beta.md ${JSON.stringify(betaText)}`,
    )

    // 1b. Unit 34C-2: the first link of a folder that holds a file.
    const beforeRow = await waitForRow(page, { title: "Before Link" })
    await sleep(1500)
    const beforeText = await readText(path.join(root, "Before Link.md"))
    const beforeDouble = existsSync(path.join(root, "Before Link 2.md"))
    add(
      'First link: a .md file that waits in the folder becomes the document "Before Link", its file stays as it is, and nothing goes to the trash',
      beforeRow !== null && beforeText === "Before link body.\n" && !beforeDouble && (await hooks(app)).trashed.length === 0,
      `row ${JSON.stringify(beforeRow)}, file ${JSON.stringify(beforeText)}, second file=${beforeDouble}, trash calls ${JSON.stringify((await hooks(app)).trashed)}`,
    )

    // 2. Two documents with one title.
    const same1 = await readText(path.join(root, "Same.md"))
    const same2 = await readText(path.join(root, "Same 2.md"))
    add(
      'Same title: the older document gets "Same.md" and the newer one "Same 2.md"',
      same1 === "First same body.\n" && same2 === "Second same body.\n",
      `Same.md ${JSON.stringify(same1)}, Same 2.md ${JSON.stringify(same2)}`,
    )

    // 3. The text of the open document equals Export Markdown.
    const exportOpen = await captureExport(page)
    const richOnDisk = await waitUntil(async () => {
      const text = await readText(path.join(root, "Rich Note.md"))
      return text !== null && text === exportOpen ? text : null
    }, 8000)
    const richNow = await readText(path.join(root, "Rich Note.md"))
    add(
      "Export text: the file of the open rich document (headings, lists, toggle, colored spans, table, code, link, frontmatter, tag) equals Export Markdown byte for byte",
      exportOpen.length > 0 && richOnDisk !== null && exportOpen.includes("<details>") && exportOpen.includes("author: Verify Folder") && exportOpen.includes("| Name"),
      `export ${exportOpen.length} chars, file ${richNow?.length ?? "missing"} chars, equal=${richNow === exportOpen}${richNow !== exportOpen ? `, export ${JSON.stringify(exportOpen)}, file ${JSON.stringify(richNow)}` : ""}`,
    )

    // 4. Typing, then the pause of 2 s.
    await typeAtEnd(page, " Typed marker.")
    const typedAt = Date.now()
    await sleep(800)
    const early = await readText(path.join(root, "Rich Note.md"))
    const updated = await waitUntil(async () => ((await readText(path.join(root, "Rich Note.md")))?.includes("Typed marker.") ? Date.now() - typedAt : null), 8000)
    const richFileNow = (await readText(path.join(root, "Rich Note.md"))) ?? ""
    const list = JSON.parse((await readText(path.join(userDataDir, "folder-link.json"))) ?? "{}")
    const record = (list.documents ?? []).find((entry) => entry.id === richId)
    const info = await stat(path.join(root, "Rich Note.md")).catch(() => null)
    add(
      "Typing: the file changes about 2 s after typing stops, and the hidden list holds the path, the file number, and the hash of the written text",
      !(early ?? "").includes("Typed marker.") &&
        updated !== null &&
        updated >= 1800 &&
        record?.path === "Rich Note.md" &&
        info !== null &&
        record?.ino === info.ino &&
        record?.hash === sha256(richFileNow) &&
        !richFileNow.includes(richId),
      `marker in the file after 800 ms=${(early ?? "").includes("Typed marker.")}, written after ${updated} ms, record ${JSON.stringify(record)}, inode on disk ${info?.ino}, hash of the file ${sha256(richFileNow).slice(0, 12)}`,
    )
    const exportTyped = await captureExport(page)

    // 5. A closed document that changes through the hub.
    await appendParagraph(hubUrl, id.gamma, "Remote line from the hub.")
    const gammaText = await waitUntil(async () => {
      const text = await readText(path.join(root, "Gamma.md"))
      return text?.includes("Remote line from the hub.") ? text : null
    })
    add("Closed document: an edit from another machine through the hub updates its file", gammaText === "Gamma body.\n\nRemote line from the hub.\n", `Gamma.md ${JSON.stringify(gammaText)}`)

    // 6. Rename.
    const alphaIno = (await stat(path.join(root, "Alpha.md")).catch(() => null))?.ino
    await rowMenuClick(page, id.alpha, "rename")
    await page.locator(".x-sidebar-rename-input").waitFor({ timeout: 5000 })
    await page.keyboard.type("Alpha Renamed")
    await page.keyboard.press("Enter")
    const renamed = await waitUntil(async () => existsSync(path.join(root, "Alpha Renamed.md")) && !existsSync(path.join(root, "Alpha.md")))
    const renamedIno = (await stat(path.join(root, "Alpha Renamed.md")).catch(() => null))?.ino
    add(
      'Rename: "Alpha" renamed to "Alpha Renamed" renames its file, with the same file number',
      renamed !== null && alphaIno !== undefined && renamedIno === alphaIno && (await readText(path.join(root, "Alpha Renamed.md"))) === "Alpha body.\n",
      `renamed=${renamed !== null}, file number ${alphaIno} -> ${renamedIno}`,
    )

    // 7. Move to a group.
    await rowMenuClick(page, id.moving, "move")
    await page.locator(".x-palette-backdrop:not([hidden])").waitFor({ timeout: 5000 })
    await page.locator(".x-palette-input").fill("Work")
    await page.keyboard.press("Enter")
    const moved = await waitUntil(async () => existsSync(path.join(root, "Work", "Moving.md")) && !existsSync(path.join(root, "Moving.md")))
    add("Move to group: a move of Moving to the group Work moves its file into Work/", moved !== null, `Work/Moving.md=${existsSync(path.join(root, "Work", "Moving.md"))}, Moving.md=${existsSync(path.join(root, "Moving.md"))}`)

    // 8. Rename of the group.
    await openGroupMenu(page, "Work")
    await page.locator(`${MENU} .x-row-menu-item[data-action="rename"]`).click()
    const nameField = page.locator(".x-sidebar-section .x-sidebar-rename-input")
    await nameField.waitFor({ timeout: 5000 })
    await nameField.fill("Work Renamed")
    await nameField.press("Enter")
    const groupRenamed = await waitUntil(async () => existsSync(path.join(root, "Work Renamed", "Beta.md")) && existsSync(path.join(root, "Work Renamed", "Moving.md")) && !existsSync(path.join(root, "Work")))
    add("Group rename: a rename of Work to Work Renamed renames its subfolder, with both files in it", groupRenamed !== null, JSON.stringify(await listTree(root)))

    // 9. Show in Finder on a document and on a group.
    await openRowMenu(page, id.alpha)
    const documentMenu = await menuActions(page)
    await page.screenshot({ path: path.join(shotDir, "row-menu-document-show-in-finder.png") })
    await page.locator(`${MENU} .x-row-menu-item[data-action="reveal"]`).click()
    await openGroupMenu(page, "Work Renamed")
    const groupMenu = await menuActions(page)
    await page.screenshot({ path: path.join(shotDir, "row-menu-group-show-in-finder.png") })
    await page.locator(`${MENU} .x-row-menu-item[data-action="reveal"]`).click()
    const reveals = (await waitUntil(async () => ((await hooks(app)).reveals.length >= 2 ? (await hooks(app)).reveals : null), 5000)) ?? []
    const label = process.platform === "darwin" ? "Show in Finder" : "Show in folder"
    const actionsOf = (menu) => menu.map((item) => item.action)
    add(
      `Show in Finder: the row menu shows "${label}" before Delete; on a document it selects the .md file, on a group it opens the subfolder`,
      JSON.stringify(actionsOf(documentMenu).slice(-2)) === JSON.stringify(["reveal", "delete"]) &&
        documentMenu.find((item) => item.action === "reveal")?.label === label &&
        JSON.stringify(actionsOf(groupMenu).slice(-2)) === JSON.stringify(["reveal", "delete"]) &&
        reveals[0]?.kind === "file" &&
        reveals[0]?.path === path.join(root, "Alpha Renamed.md") &&
        reveals[1]?.kind === "folder" &&
        reveals[1]?.path === path.join(root, "Work Renamed"),
      `document menu ${JSON.stringify(documentMenu)}, group menu ${JSON.stringify(actionsOf(groupMenu))}, calls ${JSON.stringify(reveals)}`,
    )

    // 9a. Unit 38J: the status line shows the full path of the open file in
    // the sync folder, after the word count. A click copies it, a right click
    // offers Show in Finder, and the path follows a rename of the file.
    // WHY the main process stub: the click copies the path. The stub keeps
    // the text from the clipboard of the user and records it instead.
    {
      const previousRoom = await roomOf(page)
      const movedPath = path.join(root, "Work Renamed", "Moving.md")
      const renamedPath = path.join(root, "Work Renamed", "Moving Path.md")
      await app.evaluate(({ clipboard }) => {
        globalThis.__xStatusCopied = []
        globalThis.__xStatusOriginalWrite = clipboard.writeText
        clipboard.writeText = (text) => {
          globalThis.__xStatusCopied.push(text)
          return Promise.resolve()
        }
      })
      try {
        await openDocument(page, id.moving)
        const statusTitle = () => page.evaluate(() => document.querySelector(".x-word-count-bar .x-status-path")?.getAttribute("title") ?? null)
        const first = await waitUntil(async () => ((await statusTitle()) === movedPath ? movedPath : null), 10000)
        const pathFacts = await page.evaluate(() => {
          const bar = document.querySelector(".x-word-count-bar")
          const button = bar?.querySelector(".x-status-path") ?? null
          const count = bar?.querySelector(".x-word-count-text")?.getBoundingClientRect() ?? null
          const rect = button?.getBoundingClientRect() ?? null
          return {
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
        await page.screenshot({ path: path.join(shotDir, "status-path-desktop-folder.png") })
        await page.locator(".x-word-count-bar .x-status-path").click({ button: "right" })
        const menuLabel = await page.locator(`${MENU} .x-row-menu-item[data-action="reveal"]`).first().textContent({ timeout: 5000 }).catch(() => null)
        await page.locator(`${MENU} .x-row-menu-item[data-action="reveal"]`).first().click({ timeout: 5000 }).catch(() => {})
        const pathReveals = await waitUntil(async () => {
          const list = (await hooks(app)).reveals
          return list.some((entry) => entry.kind === "file" && entry.path === movedPath) ? list : null
        }, 8000)
        // The rename moves the file, and the status line follows.
        await rowMenuClick(page, id.moving, "rename")
        await page.locator(".x-sidebar-rename-input").waitFor({ timeout: 5000 })
        await page.keyboard.type("Moving Path")
        await page.keyboard.press("Enter")
        const followed = await waitUntil(async () => ((await statusTitle()) === renamedPath ? renamedPath : null), 15000)
        const afterRename = await statusTitle()
        const renamedExists = existsSync(renamedPath)
        // The name goes back, because the group delete row below expects Moving.md.
        await rowMenuClick(page, id.moving, "rename")
        await page.locator(".x-sidebar-rename-input").waitFor({ timeout: 5000 })
        await page.keyboard.type("Moving")
        await page.keyboard.press("Enter")
        const namedBack = await waitUntil(async () => (existsSync(movedPath) && !existsSync(renamedPath) ? true : null), 15000)
        add(
          "Unit 38J status path: the status line of a synced document shows the full path of its file in the sync folder, a click copies it, a right click offers Show in Finder, and a rename moves the path",
          first !== null &&
            pathFacts.label === `File path: ${movedPath}. Press to copy.` &&
            pathFacts.tail === "/Moving.md" &&
            pathFacts.afterCount &&
            noteShown &&
            JSON.stringify(copied) === JSON.stringify([movedPath]) &&
            (menuLabel ?? "").includes(label) &&
            pathReveals !== null &&
            followed !== null &&
            renamedExists &&
            namedBack !== null,
          `first title ${JSON.stringify(first)}, facts ${JSON.stringify(pathFacts)}, note shown=${noteShown}, copied ${JSON.stringify(copied)}, menu label ${JSON.stringify(menuLabel)}, reveals ${JSON.stringify(pathReveals)}, after the rename ${JSON.stringify(afterRename)}, renamed file exists=${renamedExists}, name back=${namedBack !== null}`,
        )
      } finally {
        await app.evaluate(({ clipboard }) => {
          if (globalThis.__xStatusOriginalWrite) clipboard.writeText = globalThis.__xStatusOriginalWrite
        })
        await page.keyboard.press("Escape").catch(() => {})
        await openDocument(page, previousRoom).catch(() => {})
      }
    }

    // 9b. Unit 38B: a sort, a Custom reorder and a change of the virtual
    // section Ungrouped live only in the synced index. They must not move,
    // rename, write or trash a file, and Ungrouped files stay at the top.
    {
      await sleep(2500)
      const filesBefore = await snapshotTree(root)
      const trashBefore = (await hooks(app)).trashed.length
      const ungrouped = page.locator(".x-sidebar-section.is-ungrouped")
      const ungroupedIds = () => ungrouped.locator(".x-sidebar-item").evaluateAll((items) => items.map((item) => item.getAttribute("data-document-id")))
      const idsBefore = await ungroupedIds()
      // A mouse drag of the last Ungrouped row onto the top half of the first.
      const fromBox = await ungrouped.locator(".x-sidebar-item").last().locator(".x-sidebar-item-title").boundingBox()
      const toBox = await ungrouped.locator(".x-sidebar-item").first().boundingBox()
      let dragged = false
      if (fromBox && toBox) {
        await page.mouse.move(fromBox.x + fromBox.width / 2, fromBox.y + fromBox.height / 2)
        await page.mouse.down()
        await page.mouse.move(toBox.x + toBox.width / 2, toBox.y + toBox.height / 4, { steps: 10 })
        await page.mouse.up()
        dragged = true
      }
      const sortLabel = await page.locator(".x-sidebar-sort-label").textContent()
      const idsAfter = await ungroupedIds()
      // Ungrouped one place up, a color tag on it, then the sort Name.
      await ungrouped.locator(".x-sidebar-section-up").click({ timeout: 5000 })
      await ungrouped.locator(".x-sidebar-section-menu").click({ timeout: 5000 })
      await page.locator(`${MENU} .x-row-menu-item[data-action="color"]`).click({ timeout: 5000 })
      await page.locator(`${MENU} [data-color="green"]`).click({ timeout: 5000 })
      await page.locator(".x-sidebar-sort-button").click()
      await page.locator(`${MENU} .x-row-menu-item[data-action="kind:name"]`).click({ timeout: 5000 })
      const sectionKeys = await page.locator(".x-sidebar-section").evaluateAll((items) => items.map((item) => item.getAttribute("data-section-key")))
      await sleep(3000)
      const filesAfter = await snapshotTree(root)
      const trashAfter = (await hooks(app)).trashed.length
      const top = (await readdir(root, { withFileTypes: true })).filter((entry) => entry.isFile() && entry.name.endsWith(".md")).map((entry) => entry.name)
      const sameFiles = JSON.stringify(filesBefore) === JSON.stringify(filesAfter)
      const lastGroupAt = sectionKeys.findLastIndex((key) => key?.startsWith("group:"))
      const movedUp = sectionKeys.indexOf("ungrouped") >= 0 && sectionKeys.indexOf("ungrouped") < lastGroupAt
      add(
        "Unit 38B: a Custom reorder of Ungrouped rows, a move and a color tag of Ungrouped, and the sort Name change no file in the folder and trash nothing, and Ungrouped files stay at the top",
        dragged && idsAfter[0] === idsBefore.at(-1) && sortLabel === "Sort: Custom" && movedUp && sameFiles && trashAfter === trashBefore && top.includes("Alpha Renamed.md") && top.includes("Gamma.md"),
        `rows ${JSON.stringify(idsBefore)} -> ${JSON.stringify(idsAfter)}, label ${JSON.stringify(sortLabel)}, sections ${JSON.stringify(sectionKeys)}, files same=${sameFiles} (${Object.keys(filesBefore).length} -> ${Object.keys(filesAfter).length}), trash ${trashBefore} -> ${trashAfter}, top files ${JSON.stringify(top)}`,
      )
      await page.screenshot({ path: path.join(shotDir, "folder-38b-reorder.png") })
      // Put the look back for the later rows: Ungrouped last, no tag, the
      // default sort.
      await ungrouped.locator(".x-sidebar-section-down").click({ timeout: 5000 }).catch(() => {})
      await ungrouped.locator(".x-sidebar-section-menu").click({ timeout: 5000 })
      await page.locator(`${MENU} .x-row-menu-item[data-action="color"]`).click({ timeout: 5000 })
      await page.locator(`${MENU} [data-color="none"]`).click({ timeout: 5000 })
      await page.locator(".x-sidebar-sort-button").click()
      await page.locator(`${MENU} .x-row-menu-item[data-action="kind:changed"]`).click({ timeout: 5000 })
    }

    // 10. Delete, then restore from Trash.
    const deletePath = path.join(root, "Delete Me.md")
    await rowMenuClick(page, id.deleteMe, "delete")
    await page.locator(".x-undo-toast-dismiss").click({ timeout: 5000 }).catch(() => {})
    const trashed = await waitUntil(async () => (await hooks(app)).trashed.includes(deletePath) && !existsSync(deletePath), 10000)
    const inBin = existsSync(binDir) ? (await readdir(binDir)).filter((name) => name.endsWith("-Delete Me.md")) : []
    add(
      "Delete: a deleted document moves its file to the system trash (a test bin in this run), and no other file goes",
      trashed !== null && inBin.length === 1 && (await hooks(app)).trashed.length === 1,
      `trash calls ${JSON.stringify((await hooks(app)).trashed)}, test bin ${JSON.stringify(inBin)}`,
    )
    await page.locator(".x-sidebar-trash-button").click()
    const trashRow = page.locator(".x-trash-item", { hasText: "Delete Me" }).first()
    await trashRow.waitFor({ timeout: TIMEOUT_MS })
    await trashRow.getByRole("button", { name: "Restore Delete Me", exact: true }).click()
    const restored = await waitUntil(async () => ((await readText(deletePath)) === "Delete me body.\n" ? true : null))
    if (await page.locator(".x-trash-backdrop").isVisible()) await page.keyboard.press("Escape")
    add("Restore: a restore from x-editor Trash writes the file again", restored !== null, `Delete Me.md ${JSON.stringify(await readText(deletePath))}`)

    // 11. A file that another app changed. Unit 34C-2: the edit merges into
    // the closed document. The hub line comes after the merge, so both lines
    // end up in the document and in the file, in this order.
    const outsidePath = path.join(root, "Outside.md")
    await writeFile(outsidePath, "Outside body.\n\nOutside line from another app.\n")
    const outsideMerged = await waitForRoomText(hubUrl, id.outside, ["Outside line from another app."])
    await appendParagraph(hubUrl, id.outside, "Hub line after the outside edit.")
    const outsideWant = "Outside body.\n\nOutside line from another app.\n\nHub line after the outside edit.\n"
    const outsideText = await waitUntil(async () => ((await readText(outsidePath)) === outsideWant ? outsideWant : null))
    const outsideStatus = await folderStatus(page)
    add(
      "Outside edit: a closed document takes the new line of a file that another app changed, and a later hub edit reaches the same file with no skip",
      outsideMerged !== null && outsideText !== null && !(outsideStatus?.skipped ?? []).some((file) => file.path === "Outside.md"),
      `hub room ${JSON.stringify(outsideMerged)}, file ${JSON.stringify(await readText(outsidePath))}, skipped ${JSON.stringify(outsideStatus?.skipped)}`,
    )

    // 12. A user file at the target path. Unit 34C-2: the file becomes a
    // document first. The wait for its row keeps the order of the names.
    const userPath = path.join(root, "Later Note.md")
    await writeFile(userPath, "A file of the user.\n")
    const userRow = await waitForRow(page, { title: "Later Note" })
    const laterId = await newTitledDocument(page, "Later Note", "Body of the later note.")
    const laterText = await waitUntil(async () => {
      const text = await readText(path.join(root, "Later Note 2.md"))
      return text?.includes("Body of the later note.") ? text : null
    })
    add(
      'User file: a file of the user becomes a document and stays as it is, and a new document "Later Note" gets "Later Note 2.md"',
      userRow !== null && userRow.id !== laterId && laterText !== null && (await readText(userPath)) === "A file of the user.\n",
      `row of the file ${JSON.stringify(userRow)}, Later Note.md ${JSON.stringify(await readText(userPath))}, Later Note 2.md ${JSON.stringify(laterText)}, room ${laterId}`,
    )

    // 13. Settings search finds the section.
    await page.keyboard.press(`${MOD}+,`)
    await page.locator(".x-settings-backdrop").waitFor({ state: "visible", timeout: 5000 })
    const found = {}
    for (const query of ["folder", "sync folder", "Finder", "files on disk"]) {
      await page.locator(".x-settings-search-input").fill(query)
      await sleep(200)
      found[query] = await page.evaluate(() => [...document.querySelectorAll(".x-settings-panel")].filter((panel) => !panel.hidden && panel.getClientRects().length > 0).map((panel) => panel.dataset.section))
    }
    await page.locator(".x-settings-search-input").fill("")
    await closeSettings(page)
    add(
      'Settings search: "folder", "sync folder", "Finder", and "files on disk" show the Folder section',
      Object.values(found).every((sections) => sections.includes("folder")),
      JSON.stringify(found),
    )

    // 14. Group delete: the files go to the trash, then the empty folder.
    await openGroupMenu(page, "Work Renamed")
    await page.locator(`${MENU} .x-row-menu-item[data-action="delete"]`).click()
    await page.locator(".x-confirm-backdrop").waitFor({ state: "visible", timeout: 5000 })
    await page.locator(".x-confirm").getByRole("button", { name: "Delete group", exact: true }).click()
    await page.locator(".x-undo-toast-dismiss").click({ timeout: 5000 }).catch(() => {})
    const groupGone = await waitUntil(async () => {
      const calls = (await hooks(app)).trashed
      return calls.includes(path.join(root, "Work Renamed", "Beta.md")) && calls.includes(path.join(root, "Work Renamed", "Moving.md")) && calls.includes(path.join(root, "Work Renamed")) && !existsSync(path.join(root, "Work Renamed"))
    })
    add("Group delete: each file of the group goes to the trash, then the empty subfolder", groupGone !== null, `trash calls ${JSON.stringify((await hooks(app)).trashed)}`)

    // 15. The folder is missing.
    const away = `${root}-away`
    await openDocument(page, laterId)
    await rename(root, away)
    await typeAtEnd(page, " Missing marker.")
    await sleep(3500)
    const missingStatus = await folderStatus(page)
    const recreated = existsSync(root)
    await openFolderSettings(page)
    const panelMissing = await folderPanelFacts(page)
    await page.locator(".x-settings-panel[data-section='folder']").screenshot({ path: path.join(shotDir, "settings-folder-missing.png") })
    await closeSettings(page)
    const awayText = await readText(path.join(away, "Later Note 2.md"))
    await rename(away, root)
    add(
      "Missing folder: the app writes nothing, does not create the folder again, and Settings > Folder shows the error",
      !recreated && missingStatus?.state === "missing" && (panelMissing.error ?? "").includes("is missing") && !(awayText ?? "").includes("Missing marker."),
      `folder made again=${recreated}, state ${missingStatus?.state}, error ${JSON.stringify(panelMissing.error)}, file in the moved folder has the marker=${(awayText ?? "").includes("Missing marker.")}`,
    )
    await typeAtEnd(page, " Back marker.")
    const back = await waitUntil(async () => {
      const text = await readText(path.join(root, "Later Note 2.md"))
      return text?.includes("Missing marker.") && text.includes("Back marker.") ? text : null
    }, 8000)
    add("Missing folder: when the folder is back, the next write puts the waiting text into the file", back !== null && (await folderStatus(page))?.state === "linked", `Later Note 2.md ${JSON.stringify(back)}`)

    // ----- Unit 34C-2: changes in Finder come back into the app -----
    const shotSidebar = (name) => page.locator("#sidebar-root").screenshot({ path: path.join(shotDir, name) })

    // 18. A new .md file at the top becomes a document with the text of the
    // import path.
    await writeFile(path.join(root, "Finder New.md"), FINDER_TEXT)
    const addStarted = Date.now()
    const finderRow = await waitForRow(page, { title: "Finder New" })
    const addMs = Date.now() - addStarted
    const finderId = finderRow?.id ?? ""
    if (finderRow === null) throw new Error(`no row "Finder New": status ${JSON.stringify(await folderStatus(page))}, folder logs ${JSON.stringify(folderLogs.slice(-10))}, tree ${JSON.stringify(await listTree(root))}`)
    await openDocument(page, finderId)
    await sleep(300)
    const finderExport = await captureExport(page)
    await sleep(2500)
    // WHY the bullet change: the serializer writes "*" for a bullet. An open
    // of the same file with "Open a Markdown file" gives the same export.
    const finderExpected = FINDER_TEXT.replace(/^- /gm, "* ")
    const finderFile = await readText(path.join(root, "Finder New.md"))
    add(
      'Finder add: a new file "Finder New.md" becomes the document "Finder New" in about 1 s, its export is the text of the file in the serializer form, and no second file appears',
      finderRow !== null && addMs < 5000 && finderExport === finderExpected && (finderFile === FINDER_TEXT || finderFile === finderExpected) && !existsSync(path.join(root, "Finder New 2.md")),
      `row ${JSON.stringify(finderRow)} after ${addMs} ms, export ${JSON.stringify(finderExport)}, file ${JSON.stringify(finderFile)}, second file=${existsSync(path.join(root, "Finder New 2.md"))}`,
    )

    // 19. A new folder with a file becomes a group with a document.
    await mkdir(path.join(root, "Finder Group"))
    await writeFile(path.join(root, "Finder Group", "Inside.md"), "Inside body.\n")
    const insideRow = await waitUntil(async () => {
      const row = findRow(await sidebarFacts(page), { title: "Inside" })
      return row?.section === "Finder Group" ? row : null
    })
    await sleep(1500)
    add(
      'Finder folder: a new folder "Finder Group" with "Inside.md" becomes the group "Finder Group" with the document "Inside", and no "Finder Group 2" folder appears',
      insideRow !== null && !existsSync(path.join(root, "Finder Group 2")) && (await readText(path.join(root, "Finder Group", "Inside.md"))) === "Inside body.\n",
      `row ${JSON.stringify(insideRow)}, tree ${JSON.stringify(await listTree(root))}`,
    )

    // 20. A Finder rename sets the title (Q-A 12.6 e).
    await rename(path.join(root, "Finder New.md"), path.join(root, "Finder Renamed.md"))
    const renamedRow = await waitUntil(async () => {
      const row = findRow(await sidebarFacts(page), { id: finderId })
      return row?.title === "Finder Renamed" ? row : null
    })
    await sleep(1500)
    add(
      'Finder rename: "Finder New.md" renamed to "Finder Renamed.md" renames the same document, and the app makes no other file',
      renamedRow !== null && !existsSync(path.join(root, "Finder New.md")) && !existsSync(path.join(root, "Finder Renamed 2.md")) && (await page.locator(".x-title-input").inputValue()) === "Finder Renamed",
      `row ${JSON.stringify(renamedRow)}, title field ${JSON.stringify(await page.locator(".x-title-input").inputValue())}, tree ${JSON.stringify(await listTree(root))}`,
    )

    // 21. A move into a folder sets the group and keeps the title.
    await rename(path.join(root, "Finder Renamed.md"), path.join(root, "Finder Group", "Finder Renamed.md"))
    const movedRow = await waitUntil(async () => {
      const row = findRow(await sidebarFacts(page), { id: finderId })
      return row?.section === "Finder Group" ? row : null
    })
    await sleep(1500)
    await shotSidebar("sidebar-after-finder-add-rename-move.png")
    add(
      "Finder move: a move of the file into Finder Group moves the document into that group, with the same title, and the file stays there",
      movedRow?.title === "Finder Renamed" && existsSync(path.join(root, "Finder Group", "Finder Renamed.md")) && !existsSync(path.join(root, "Finder Renamed.md")),
      `row ${JSON.stringify(movedRow)}, tree ${JSON.stringify(await listTree(root))}`,
    )

    // 22. A folder rename renames the group.
    await rename(path.join(root, "Finder Group"), path.join(root, "Finder Team"))
    const teamRows = await waitUntil(async () => {
      const facts = await sidebarFacts(page)
      const team = facts.find((section) => section.name === "Finder Team")
      return team && team.rows.length === 2 && !facts.some((section) => section.name === "Finder Group") ? team.rows : null
    })
    await sleep(1500)
    add(
      'Finder folder rename: "Finder Group" renamed to "Finder Team" renames the group, both documents stay in it, and the old folder does not come back',
      teamRows !== null && !existsSync(path.join(root, "Finder Group")) && existsSync(path.join(root, "Finder Team", "Inside.md")),
      `rows ${JSON.stringify(teamRows)}, tree ${JSON.stringify(await listTree(root))}`,
    )

    // 23. A file delete sends the document to the x-editor Trash.
    const trashCallsBefore = (await hooks(app)).trashed.length
    await rm(path.join(root, "Delete Me.md"))
    const deleteGone = await waitForNoRow(page, { id: id.deleteMe })
    // The normal delete shows its Undo toast. A dismiss ends the Undo time,
    // as in the Delete row above.
    await page.locator(".x-undo-toast-dismiss").click({ timeout: 5000 }).catch(() => {})
    await sleep(500)
    await shotSidebar("sidebar-after-finder-delete.png")
    // WHY 60 s: the queued hub delete of Unit 25A sends the Trash item some
    // time after the Undo toast. One run took 24 s.
    const trashStart = Date.now()
    const trashAfterDelete = await trashTitles(page, ["Delete Me"], 60000)
    const trashMs = Date.now() - trashStart
    add(
      'Finder delete: a deleted "Delete Me.md" sends the document to the x-editor Trash, and the app trashes no file',
      deleteGone !== null && trashAfterDelete.includes("Delete Me") && (await hooks(app)).trashed.length === trashCallsBefore,
      `row gone=${deleteGone !== null}, Trash ${JSON.stringify(trashAfterDelete)} after ${trashMs} ms, trash calls ${(await hooks(app)).trashed.length - trashCallsBefore}`,
    )

    // 24. A folder delete removes the group and sends its documents to the
    // Trash. The open document is in it.
    await openDocument(page, finderId)
    await rm(path.join(root, "Finder Team"), { recursive: true })
    const teamGone = await waitUntil(async () => {
      const facts = await sidebarFacts(page)
      return !facts.some((section) => section.name === "Finder Team") && findRow(facts, { id: finderId }) === null && findRow(facts, { title: "Inside" }) === null
    })
    await sleep(1500)
    const trashAfterGroup = await trashTitles(page, ["Inside", "Finder Renamed"])
    add(
      'Finder folder delete: a deleted folder "Finder Team" removes the group, its two documents go to the x-editor Trash, and the folder does not come back',
      teamGone !== null && trashAfterGroup.includes("Inside") && trashAfterGroup.includes("Finder Renamed") && !existsSync(path.join(root, "Finder Team")),
      `group gone=${teamGone !== null}, Trash ${JSON.stringify(trashAfterGroup)}, tree ${JSON.stringify(await listTree(root))}`,
    )

    // 25. An outside edit of the open document merges into the editor.
    await openDocument(page, laterId)
    await sleep(2500)
    const laterPath = path.join(root, "Later Note 2.md")
    const laterBefore = (await readText(laterPath)) ?? ""
    await writeFile(laterPath, `${laterBefore}\nOpen document line from TextEdit.\n`)
    const openMerged = await waitUntil(async () => ((await page.locator("#editor-root .ProseMirror").first().innerText()).includes("Open document line from TextEdit.") ? true : null))
    await sleep(2500)
    await page.screenshot({ path: path.join(shotDir, "merged-open-document.png") })
    const laterAfter = (await readText(laterPath)) ?? ""
    const laterExport = await captureExport(page)
    add(
      "Outside edit, open document: a line that another app adds to the file of the open document shows in the editor, and the file equals Export Markdown after the merge",
      openMerged !== null && laterAfter === laterExport && laterExport.includes("Missing marker.") && laterExport.includes("Open document line from TextEdit."),
      `editor has the line=${openMerged !== null}, file ${JSON.stringify(laterAfter)}, export ${JSON.stringify(laterExport)}`,
    )

    // 26. A file over 2 MB and a file that is not UTF-8 stay alone.
    await writeFile(path.join(root, "Big File.md"), Buffer.alloc(3 * 1024 * 1024, 0x61))
    await writeFile(path.join(root, "Binary File.md"), Buffer.from([0x48, 0x69, 0xff, 0xfe, 0x00, 0x0a]))
    const leftStatus = await waitUntil(async () => {
      const status = await folderStatus(page)
      const paths = (status?.skipped ?? []).map((file) => file.path)
      return paths.includes("Big File.md") && paths.includes("Binary File.md") ? status : null
    })
    await openFolderSettings(page)
    const panelLeft = await folderPanelFacts(page)
    const panelChanges = await page.evaluate(
      () =>
        new Promise((resolve) => {
          let count = 0
          const panel = document.querySelector(".x-settings-panel[data-section='folder']")
          const observer = new MutationObserver((records) => (count += records.length))
          if (panel) observer.observe(panel, { subtree: true, childList: true, characterData: true, attributes: true })
          setTimeout(() => {
            observer.disconnect()
            resolve(count)
          }, 2000)
        }),
    )
    await page.screenshot({ path: path.join(shotDir, "settings-folder-left-alone-window.png") })
    await page
      .locator(".x-settings-panel[data-section='folder']")
      .screenshot({ path: path.join(shotDir, "settings-folder-left-alone.png"), timeout: 5000 })
      .catch((error) => console.log(`     panel screenshot failed: ${error instanceof Error ? error.message.split("\n")[0] : String(error)}`))
    await closeSettings(page)
    const leftFacts = await sidebarFacts(page)
    add(
      "Left alone: a 3 MB file and a file that is not UTF-8 become no document, stay as they are, and Settings > Folder names each with its reason",
      leftStatus !== null &&
        panelLeft.skipped.includes("Big File.md: The file is 3.0 MB. The limit is 2 MB.") &&
        panelLeft.skipped.includes("Binary File.md: The file is not valid UTF-8 text.") &&
        findRow(leftFacts, { title: "Big File" }) === null &&
        findRow(leftFacts, { title: "Binary File" }) === null &&
        (await stat(path.join(root, "Big File.md"))).size === 3 * 1024 * 1024,
      `Settings list ${JSON.stringify(panelLeft.skipped)}, changes of the panel in 2 s ${panelChanges}`,
    )

    // 27. Other files, hidden files, and nested folders stay alone. A new
    // folder becomes a group, but its inner folder does not.
    await writeFile(path.join(root, "picture.png"), "not a picture")
    await writeFile(path.join(root, ".hidden.md"), "Hidden text.\n")
    await mkdir(path.join(root, "Nest Group", "Deep"), { recursive: true })
    await writeFile(path.join(root, "Nest Group", "Deep", "Nested.md"), "Nested text.\n")
    await writeFile(path.join(root, "Nest Group", "notes.txt"), "Plain text.\n")
    const nestSection = await waitUntil(async () => (await sidebarFacts(page)).find((section) => section.name === "Nest Group") ?? null)
    await sleep(2500)
    const nestFacts = await sidebarFacts(page)
    add(
      "Left alone: a .png file, a hidden .md file, a folder inside a group folder, and a .txt file make no document and stay as they are",
      nestSection !== null &&
        findRow(nestFacts, { title: "Nested" }) === null &&
        findRow(nestFacts, { title: ".hidden" }) === null &&
        findRow(nestFacts, { title: "hidden" }) === null &&
        (await readText(path.join(root, ".hidden.md"))) === "Hidden text.\n" &&
        (await readText(path.join(root, "Nest Group", "Deep", "Nested.md"))) === "Nested text.\n" &&
        (await readText(path.join(root, "picture.png"))) === "not a picture",
      `group Nest Group=${nestSection !== null}, sections ${JSON.stringify(nestFacts.map((section) => [section.name, section.rows.map((row) => row.title)]))}`,
    )

    // 28. An own write does not come back as a change.
    const countRows = (facts) => facts.reduce((sum, section) => sum + section.rows.length, 0)
    const rowsBefore = countRows(await sidebarFacts(page))
    await typeAtEnd(page, " Own write marker.")
    const ownWritten = await waitUntil(async () => ((await readText(laterPath))?.includes("Own write marker.") ? true : null), 8000)
    await sleep(3000)
    const ownFacts = await sidebarFacts(page)
    const ownStatus = await folderStatus(page)
    const ownText = (await readText(laterPath)) ?? ""
    add(
      "Own write: the file that the app writes after typing makes no new document, no rename, no merge, and no left-alone entry",
      ownWritten !== null &&
        countRows(ownFacts) === rowsBefore &&
        findRow(ownFacts, { id: laterId })?.title === "Later Note" &&
        ownText.split("Own write marker.").length === 2 &&
        (ownStatus?.skipped ?? []).every((file) => file.path === "Big File.md" || file.path === "Binary File.md"),
      `rows ${rowsBefore} -> ${countRows(ownFacts)}, skipped ${JSON.stringify(ownStatus?.skipped)}, file ${JSON.stringify(ownText)}`,
    )

    // 16. Change... to a new folder. The rich document is closed first, so
    // its file in the new folder comes from the converter with no editor.
    await openDocument(page, id.gamma)
    await sleep(500)
    const oldBefore = await snapshotTree(root)
    await mkdir(secondRoot)
    await app.evaluate((_electron, pick) => {
      globalThis.__xEditorFolderNextPick = pick
    }, secondRoot)
    await openFolderSettings(page)
    await page.locator(".x-settings-folder-change").click()
    // "Delete Me" is in the Trash since the Finder delete of unit 34C-2.
    const secondWant = ["Alpha Renamed.md", "Same.md", "Same 2.md", "Gamma.md", "Rich Note.md", "Later Note.md", "Later Note 2.md", "Before Link.md", "Outside.md"]
    const secondAll = await waitUntil(async () => secondWant.every((name) => existsSync(path.join(secondRoot, name))), 30000)
    const panelSecond = await folderPanelFacts(page)
    await closeSettings(page)
    await sleep(1000)
    const richSecond = await readText(path.join(secondRoot, "Rich Note.md"))
    const oldAfter = await snapshotTree(root)
    add(
      "Change...: the app writes every document into the new folder and leaves the old folder as it is",
      secondAll !== null && JSON.stringify(oldAfter) === JSON.stringify(oldBefore) && panelSecond.path === secondRoot && (await readText(path.join(secondRoot, "Outside.md"))) === outsideWant,
      `new folder ${JSON.stringify(await listTree(secondRoot))}, old folder unchanged=${JSON.stringify(oldAfter) === JSON.stringify(oldBefore)}, Settings path ${JSON.stringify(panelSecond.path)}`,
    )
    // WHY the export of the reopened document: the editor that made a
    // table keeps an empty column alignment, and Yjs does not store an
    // empty value. A reopened editor reads the stored document, as the
    // converter does, so both give `:---`.
    await openDocument(page, richId)
    await sleep(300)
    const exportReopened = await captureExport(page)
    add(
      "Export text: the file of the closed rich document, made with no editor, equals Export Markdown of the same document opened again in the live editor",
      richSecond !== null && richSecond === exportReopened && exportReopened.includes("Typed marker."),
      `export ${exportReopened.length} chars, file ${richSecond?.length ?? "missing"} chars, equal=${richSecond === exportReopened}, export of the first editor equal=${richSecond === exportTyped}${richSecond !== exportReopened ? `, export ${JSON.stringify(exportReopened)}, file ${JSON.stringify(richSecond)}` : ""}`,
    )
    await openDocument(page, id.gamma)

    // 17. Quit: the last typed text reaches the file.
    await typeAtEnd(page, " Quit marker.")
    await sleep(200)
    const child = app.process()
    const exited = new Promise((resolve) => child.once("exit", () => resolve(true)))
    // WHY a timer: the quit closes the link of Playwright, so the call must
    // return before the app goes.
    await app.evaluate(({ app: electronApp }) => {
      setTimeout(() => electronApp.quit(), 50)
    })
    const quitStarted = Date.now()
    const quitDone = await Promise.race([exited, sleep(10000).then(() => false)])
    const quitMs = Date.now() - quitStarted
    app = null
    const gammaAfterQuit = await readText(path.join(secondRoot, "Gamma.md"))
    add(
      "Quit: a change typed just before the quit is in the file, and the quit takes less than 5 s",
      quitDone === true && quitMs < 5000 && (gammaAfterQuit ?? "").includes("Quit marker."),
      `exited=${quitDone} after ${quitMs} ms, Gamma.md ${JSON.stringify(gammaAfterQuit)}`,
    )

    // ----- Unit 34C-2: changes while the app is closed -----
    // a) A same-part conflict: the file and another machine change the
    //    first line of "Alpha Renamed" in two ways.
    const alphaPath = path.join(secondRoot, "Alpha Renamed.md")
    const alphaClosedBefore = await readText(alphaPath)
    await writeFile(alphaPath, "Alpha body from TextEdit.\n")
    await replaceFirstParagraph(hubUrl, id.alpha, "Alpha body from the hub.")
    // b) A rename, a new file, and a delete.
    await rename(path.join(secondRoot, "Same.md"), path.join(secondRoot, "Same While Closed.md"))
    await writeFile(path.join(secondRoot, "Closed New.md"), "Closed new body.\n")
    await rm(path.join(secondRoot, "Rich Note.md"))
    // c) The state that a 34C-1 build leaves: a file that the app skipped as
    //    "Changed by another app", with no base text.
    const linkFile = path.join(userDataDir, "folder-link.json")
    const linkData = JSON.parse((await readText(linkFile)) ?? "{}")
    const gammaRecord = (linkData.documents ?? []).find((entry) => entry.id === id.gamma)
    if (gammaRecord) gammaRecord.skipped = "changed"
    await writeFile(linkFile, JSON.stringify(linkData))
    await rm(path.join(userDataDir, "folder-link-base", `${id.gamma}.md`), { force: true })
    const gammaClosedPath = path.join(secondRoot, "Gamma.md")
    await writeFile(gammaClosedPath, `${(await readText(gammaClosedPath)) ?? ""}\nGamma line from the 34C-1 days.\n`)

    // Start again with the same profile. No file to open this time.
    app = await launchApp([])
    page = await app.firstWindow()
    watchConsole(page)
    watchMain(app)
    await page.waitForSelector("#editor-root .milkdown", { timeout: TIMEOUT_MS })
    const resynced = await page
      .waitForFunction(() => document.querySelector(".x-connection-label")?.textContent === "Synced", null, { timeout: TIMEOUT_MS })
      .then(
        () => true,
        () => false,
      )
    const closedRows = await waitUntil(async () => {
      const facts = await sidebarFacts(page)
      const same = findRow(facts, { id: id.same1 })
      const added = findRow(facts, { title: "Closed New" })
      return same?.title === "Same While Closed" && added !== null && findRow(facts, { id: richId }) === null ? { same, added } : null
    }, 30000)
    await shotSidebar("sidebar-after-changes-while-closed.png").catch(() => {})
    const trashClosed = await trashTitles(page, ["Rich Note"])
    add(
      'Closed app: at the next start a rename, a new file, and a delete made while the app was closed show as "Same While Closed", "Closed New", and "Rich Note" in the Trash',
      resynced && closedRows !== null && trashClosed.includes("Rich Note") && existsSync(path.join(secondRoot, "Same While Closed.md")) && !existsSync(path.join(secondRoot, "Same While Closed 2.md")),
      `synced=${resynced}, rows ${JSON.stringify(closedRows)}, Trash ${JSON.stringify(trashClosed)}, tree ${JSON.stringify(await listTree(secondRoot))}`,
    )

    const alphaRoom = await waitForRoomText(hubUrl, id.alpha, ["Alpha body from the hub.", "Alpha body from TextEdit."], 30000)
    const alphaFile = await waitUntil(async () => {
      const text = await readText(alphaPath)
      return text?.includes("Alpha body from the hub.") && text.includes("Alpha body from TextEdit.") ? text : null
    })
    add(
      "Same-part conflict: when the file and another machine change the same line, the document keeps both texts, the document version first, and the file gets the same text",
      alphaClosedBefore === "Alpha body.\n" && alphaRoom !== null && alphaRoom.indexOf("Alpha body from the hub.") < alphaRoom.indexOf("Alpha body from TextEdit.") && alphaFile !== null,
      `file before ${JSON.stringify(alphaClosedBefore)}, hub room ${JSON.stringify(alphaRoom)}, file after ${JSON.stringify(await readText(alphaPath))}`,
    )

    const gammaRoom = await waitForRoomText(hubUrl, id.gamma, ["Gamma line from the 34C-1 days.", "Quit marker.", "Remote line from the hub."], 30000)
    const closedStatus = await folderStatus(page)
    add(
      'Skipped file of 34C-1: a file marked "Changed by another app" with no base text merges into its document, loses no line, and leaves the skipped list',
      gammaRecord !== undefined && gammaRoom !== null && !(closedStatus?.skipped ?? []).some((file) => file.path === "Gamma.md"),
      `hub room ${JSON.stringify(gammaRoom)}, skipped ${JSON.stringify(closedStatus?.skipped)}`,
    )

    const folderErrors = consoleErrors.filter((text) => text.includes("folder"))
    add("Console: no error of the folder link in the page", folderErrors.length === 0, JSON.stringify(folderErrors.slice(0, 5)))

    const tree = [`Test folder ${root}`, ...(await listTree(root)), "", `Second folder ${secondRoot}`, ...(await listTree(secondRoot)), "", `Test trash bin ${binDir}`, ...(await listTree(binDir))]
    await writeFile(path.join(shotDir, "folder-tree.txt"), `${tree.join("\n")}\n`)
    console.log(`Folder tree written to ${path.join(shotDir, "folder-tree.txt")}`)

    // Unit 34G: the two-Mac rows run with two new apps, so this app quits.
    await app.close().catch(() => {})
    app = null
    await twoMacRows(add, { electronPath, work, shotDir })
    await pictureMoveRows(add, { electronPath, work, shotDir })
    await guideFileRows(add, { electronPath, work, shotDir })
  } catch (error) {
    add("No FATAL error", false, error instanceof Error ? (error.stack ?? error.message) : String(error))
  } finally {
    if (app) await app.close().catch(() => {})
    await stopChild(hub)
    const realFolderAfter = existsSync(REAL_FOLDER)
    add(`Safety: the real ${REAL_FOLDER} is untouched by this run`, realFolderBefore || !realFolderAfter, `before=${realFolderBefore}, after=${realFolderAfter}`)
    await rm(work, { recursive: true, force: true }).catch(() => {})
  }
}

await main()
const passed = rows.filter((row) => row.passed).length
const failed = rows.length - passed
console.log(`RESULT: ${passed} passed, ${failed} failed`)
process.exitCode = failed > 0 ? 1 : 0
