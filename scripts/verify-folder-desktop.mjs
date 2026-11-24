#!/usr/bin/env node
// Unit 34C-1: a real Electron check of the linked folder. The desktop app
// writes every document as a .md file into one folder, each custom group as
// a subfolder, and never overwrites a file that another app changed.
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
// Usage: node scripts/verify-folder-desktop.mjs [--skip-build] [--out <dir>]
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
import { _electron } from "playwright"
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

    const richFile = path.join(filesDir, "Rich Note.md")
    await writeFile(richFile, RICH_FILE_TEXT)
    const inProcessHubPort = await freePort()
    const webAppPort = await freePort()
    app = await _electron.launch({
      executablePath: electronPath,
      args: [".", `--user-data-dir=${userDataDir}`, ...testKeyStoreArgs(), ...readExtraElectronArgs(), richFile],
      cwd: DESKTOP_DIR,
      env: {
        ...process.env,
        X_EDITOR_DRIVE: "0",
        X_EDITOR_TEST_SAFE_STORAGE: "1",
        X_EDITOR_TEST_CONTEXT_MENU: "1",
        X_EDITOR_HUB_PORT: String(inProcessHubPort),
        X_EDITOR_HUB_DATA_DIR: path.join(work, "in-process-hub"),
        X_EDITOR_WEBAPP_PORT: String(webAppPort),
        X_EDITOR_WEBAPP_TLS_DIR: path.join(work, "ipad-tls"),
        X_EDITOR_TEST_FOLDER_DIR: root,
      },
    })
    const page = await app.firstWindow()
    const consoleErrors = []
    page.on("console", (message) => {
      if (message.type() === "error") consoleErrors.push(message.text())
    })
    page.on("pageerror", (error) => consoleErrors.push(String(error)))
    await page.waitForSelector("#editor-root .milkdown", { timeout: TIMEOUT_MS })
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

    // 11. A file that another app changed.
    const outsidePath = path.join(root, "Outside.md")
    await writeFile(outsidePath, "Outside text from another app.\n")
    await appendParagraph(hubUrl, id.outside, "Hub line after the outside edit.")
    const skippedStatus = await waitUntil(async () => {
      const status = await folderStatus(page)
      return status?.skipped?.some((file) => file.path === "Outside.md") ? status : null
    })
    await sleep(500)
    const outsideText = await readText(outsidePath)
    await openFolderSettings(page)
    const panelSkipped = await folderPanelFacts(page)
    await page.locator(".x-settings-panel[data-section='folder']").screenshot({ path: path.join(shotDir, "settings-folder-skipped.png") })
    await page.screenshot({ path: path.join(shotDir, "settings-folder-skipped-window.png") })
    await closeSettings(page)
    add(
      "Changed by another app: the app skips a file that another app changed, keeps its text, and Settings > Folder lists it",
      skippedStatus !== null && outsideText === "Outside text from another app.\n" && panelSkipped.skipped.includes("Outside.md: Changed by another app"),
      `status skipped ${JSON.stringify(skippedStatus?.skipped)}, file ${JSON.stringify(outsideText)}, Settings list ${JSON.stringify(panelSkipped.skipped)}, path ${JSON.stringify(panelSkipped.path)}, buttons ${JSON.stringify([panelSkipped.change, panelSkipped.reveal])}`,
    )

    // 12. A user file at the target path.
    const userPath = path.join(root, "Later Note.md")
    await writeFile(userPath, "A file of the user.\n")
    const laterId = await newTitledDocument(page, "Later Note", "Body of the later note.")
    const laterText = await waitUntil(async () => {
      const text = await readText(path.join(root, "Later Note 2.md"))
      return text?.includes("Body of the later note.") ? text : null
    })
    add(
      'User file: a file at the target path that x-editor did not write stays as it is, and the document gets "Later Note 2.md"',
      laterText !== null && (await readText(userPath)) === "A file of the user.\n",
      `Later Note.md ${JSON.stringify(await readText(userPath))}, Later Note 2.md ${JSON.stringify(laterText)}, room ${laterId}`,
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
    const secondWant = ["Alpha Renamed.md", "Same.md", "Same 2.md", "Gamma.md", "Delete Me.md", "Rich Note.md", "Later Note.md"]
    const secondAll = await waitUntil(async () => secondWant.every((name) => existsSync(path.join(secondRoot, name))), 30000)
    const panelSecond = await folderPanelFacts(page)
    await closeSettings(page)
    await sleep(1000)
    const richSecond = await readText(path.join(secondRoot, "Rich Note.md"))
    const oldAfter = await snapshotTree(root)
    add(
      "Change...: the app writes every document into the new folder and leaves the old folder as it is",
      secondAll !== null && JSON.stringify(oldAfter) === JSON.stringify(oldBefore) && panelSecond.path === secondRoot && (await readText(path.join(secondRoot, "Outside.md"))) === "Outside body.\n\nHub line after the outside edit.\n",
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

    const folderErrors = consoleErrors.filter((text) => text.includes("folder"))
    add("Console: no error of the folder link in the page", folderErrors.length === 0, JSON.stringify(folderErrors.slice(0, 5)))

    const tree = [`Test folder ${root}`, ...(await listTree(root)), "", `Second folder ${secondRoot}`, ...(await listTree(secondRoot)), "", `Test trash bin ${binDir}`, ...(await listTree(binDir))]
    await writeFile(path.join(shotDir, "folder-tree.txt"), `${tree.join("\n")}\n`)
    console.log(`Folder tree written to ${path.join(shotDir, "folder-tree.txt")}`)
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
