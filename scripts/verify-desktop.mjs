#!/usr/bin/env node
// End-to-end verification for the Electron desktop shell (Part 3 of the
// brief). Runs unchanged on macOS and on Ubuntu 24.04: every path below
// is built from `import.meta.url`, and the only binaries it shells out to
// are the ones `pnpm install` already placed under each package's own
// `node_modules/.bin`.
//
// The user's standing rule, given 2026-09-21: "From now on if you want me
// to test some. Write an end-to-end script to automatic test it and I
// will run it." This script is that contract: it drives the real,
// packaged-shape app through Playwright's Electron support, not a mock.
import { spawn, spawnSync } from "node:child_process"
import { createDecipheriv, pbkdf2Sync } from "node:crypto"
import { existsSync, readFileSync } from "node:fs"
import { mkdir, mkdtemp, readdir, readFile, rm, stat, truncate, writeFile } from "node:fs/promises"
import { createRequire } from "node:module"
import net from "node:net"
import os from "node:os"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { _electron } from "playwright"
import { request as httpsRequest } from "node:https"
import { backgroundEnv } from "./lib/desktop-launch.mjs"
import { startFakeDriveServer } from "./lib/fake-drive-server.mjs"
import { createRemoteDocuments, deleteRemoteDocument, editRoom, readRemoteFileRows } from "./lib/remote-documents.mjs"
import { createTestTls } from "./lib/test-tls.mjs"
import { listDocumentThemes, setDocumentTheme, setHeading } from "./lib/toolbar-controls.mjs"

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const REPO_ROOT = path.resolve(__dirname, "..")
// Unit 30A: the version that About shows, from the package of the editor,
// so a release needs no edit of this check.
const APP_VERSION = JSON.parse(readFileSync(path.join(REPO_ROOT, "packages/editor/package.json"), "utf8")).version
const HUB_DIR = path.join(REPO_ROOT, "packages/hub")
const DESKTOP_DIR = path.join(REPO_ROOT, "packages/desktop")
const EDITOR_DIR = path.join(REPO_ROOT, "packages/editor")
const HUB_ENTRY = path.join(HUB_DIR, "src/index.ts")
// The same command as `pnpm hub`: `node --import tsx src/index.ts`. WHY not
// the `tsx` command: it runs the hub in a second Node process and relays
// each signal to it, then sends SIGKILL 30 ms later if the hub has not
// confirmed. Under CPU load that killed the hub before its SIGTERM
// shutdown finished. `--import tsx` resolves `tsx` from `HUB_DIR`.
const HUB_ARGS = ["--import", "tsx", HUB_ENTRY]

const HUB_START_TIMEOUT_MS = 10000
const WINDOW_READY_TIMEOUT_MS = 15000
const SYNC_TIMEOUT_MS = 10000
const DISCOVERY_TIMEOUT_MS = 35000
// Unit 27B: the save gap of the versions of the test hub.
const VERSION_GAP_MS = 1500

// Round 17 checks 12-14 (find and replace, word count, outline) send
// `Mod-f` and `Mod-Alt-0` through Playwright's keyboard API, which needs
// the OS-correct modifier name spelled out: "Meta" is the Mac Command
// key, and every other `process.platform` here uses "Control", matching
// the same `Mod` convention Milkdown's own keymaps already use.
const MOD_KEY = process.platform === "darwin" ? "Meta" : "Control"

// Round 20, C2: extra Electron command-line arguments for this test run
// only, read from `X_EDITOR_VERIFY_ELECTRON_ARGS` and split on spaces.
// `scripts/verify-fleet.mjs` sets `--no-sandbox` on an Ubuntu 24.04 host,
// where AppArmor blocks the Chromium sandbox of an unpacked Electron build
// (`apparmor_restrict_unprivileged_userns=1`, and `chrome-sandbox` is not
// SUID root). WHY only here: the application code never turns the sandbox
// off. A user launch never reads this variable.
function readExtraElectronArgs() {
  const raw = process.env["X_EDITOR_VERIFY_ELECTRON_ARGS"] ?? ""
  return raw.split(/\s+/).filter((arg) => arg.length > 0)
}

function getFreePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer()
    server.unref()
    server.on("error", reject)
    server.listen(0, "127.0.0.1", () => {
      const address = server.address()
      const port = typeof address === "object" && address !== null ? address.port : null
      server.close(() => (port ? resolve(port) : reject(new Error("could not read an ephemeral port"))))
    })
  })
}

// Part 4, check 9 of the brief (round 16): "Assert the port is free
// afterward." A raw bind-then-close is the only way to prove a port
// really is free, as opposed to merely believing the code that was
// supposed to release it.
function isPortFree(port) {
  return new Promise((resolve) => {
    const probe = net.createServer()
    probe.once("error", () => resolve(false))
    probe.listen(port, "0.0.0.0", () => {
      probe.close(() => resolve(true))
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
      reject(new Error(`Timed out after ${timeoutMs}ms waiting for "${needle}". Output so far:\n${buffer}`))
    }, timeoutMs)
    function cleanup() {
      clearTimeout(timer)
      child.stdout.off("data", onData)
    }
    child.stdout.on("data", onData)
  })
}

// Runs a required build step synchronously, so `pnpm verify-desktop` is a
// single command with no separate "remember to build first" step, on
// either platform.
function runBuildStep(label, command, args, cwd) {
  console.log(`Building: ${label}...`)
  const result = spawnSync(command, args, { cwd, stdio: "inherit" })
  if (result.status !== 0) {
    throw new Error(`Build step failed: ${label} (exit code ${result.status})`)
  }
}

function spawnHubProcess(port, dataDir) {
  return spawn(process.execPath, HUB_ARGS, {
    cwd: HUB_DIR,
    env: {
      ...process.env,
      X_EDITOR_HUB_PORT: String(port),
      X_EDITOR_HUB_DATA_DIR: dataDir,
      // NEVER the user's real Google Drive. Part 6 of the brief requires
      // this for every hub this script starts.
      X_EDITOR_DRIVE: "0",
      // Unit 27B: a version comes 1.5 s after the first change, not after
      // 10 real minutes (`packages/hub/src/hub-config.ts`).
      X_EDITOR_VERSION_GAP_MS: String(VERSION_GAP_MS),
    },
    stdio: ["ignore", "pipe", "pipe"],
  })
}

async function startTestHub() {
  const port = await getFreePort()
  const dataDir = await mkdtemp(path.join(os.tmpdir(), "x-editor-verify-desktop-hub-"))
  const child = spawnHubProcess(port, dataDir)
  await waitForOutput(child, "x-editor hub is running", HUB_START_TIMEOUT_MS)
  return { child, port, dataDir, hubUrl: `ws://127.0.0.1:${port}` }
}

async function stopHubProcess(child) {
  if (child.exitCode !== null || child.signalCode !== null) return
  child.kill("SIGTERM")
  await Promise.race([
    new Promise((resolve) => child.once("exit", resolve)),
    new Promise((resolve) => setTimeout(resolve, 5000)),
  ])
  if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL")
}

// Round 19: the "Retry now" check stops the hub and starts it again on
// the same port and the same data directory, the way a sleeping hub
// machine comes back.
async function restartTestHub(hub) {
  await stopHubProcess(hub.child)
  hub.child = spawnHubProcess(hub.port, hub.dataDir)
  await waitForOutput(hub.child, "x-editor hub is running", HUB_START_TIMEOUT_MS)
}

async function stopTestHub(hub) {
  if (!hub) return
  await stopHubProcess(hub.child)
  await rm(hub.dataDir, { recursive: true, force: true })
}

async function waitForCondition(check, timeoutMs) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (check()) return true
    await new Promise((resolve) => setTimeout(resolve, 100))
  }
  return check()
}

function currentRoom(page) {
  return page.evaluate(() => new URL(location.href).searchParams.get("room"))
}

function waitForConnectionLabel(page, text, timeoutMs) {
  return page
    .waitForFunction((want) => document.querySelector(".x-connection-label")?.textContent === want, text, { timeout: timeoutMs })
    .then(
      () => true,
      () => false,
    )
}

// Unit 26A: the hub controls moved from the popover of round 22 into the
// "Hub connection" section of the Settings dialog. The connection status
// in the status row opens Settings at that section. The checks that type a
// hub address, press Connect, Retry now, or Disconnect, or use the "Act as
// hub" checkbox open Settings first, the way a user does, and close it
// after, because the modal dialog takes every click outside it.
const HUB_SETTINGS_PANEL = ".x-settings-panel[data-section='hub']"

async function openConnectionSettings(page) {
  if (!(await page.locator(HUB_SETTINGS_PANEL).isVisible())) await page.locator(".x-connection-toggle").click()
  await page.locator(HUB_SETTINGS_PANEL).waitFor({ state: "visible", timeout: 5000 })
}

async function closeSettings(page) {
  if (await page.locator(".x-settings-backdrop").isVisible()) await page.locator(".x-settings-close").click()
}

function addResult(rows, check, passed, evidence) {
  rows.push({ check, result: passed ? "PASS" : "FAIL", evidence })
}

async function runChecks(rows, page, consoleErrors) {
  // 1. The Electron window opens and the editor renders.
  await page.waitForSelector("#editor-root .milkdown", { timeout: WINDOW_READY_TIMEOUT_MS })
  const toolbarCount = await page.locator("#toolbar-root .x-toolbar").count()
  const editorCount = await page.locator("#editor-root .milkdown").count()
  const sidebarCount = await page.locator("#sidebar-root").getByRole("button", { name: "New document" }).count()
  addResult(
    rows,
    "Window opens and editor renders",
    toolbarCount > 0 && editorCount > 0 && sidebarCount > 0,
    `toolbar elements=${toolbarCount}, editor elements=${editorCount}, sidebar "New document" button=${sidebarCount}`,
  )

  // 2. No console error other than a favicon.ico 404.
  const nonFaviconErrors = consoleErrors.filter((text) => !text.toLowerCase().includes("favicon"))
  addResult(
    rows,
    "No console error other than favicon.ico 404",
    nonFaviconErrors.length === 0,
    consoleErrors.length === 0 ? "no console errors" : JSON.stringify(consoleErrors),
  )

  // 3. Typing works: type "hello", backspace 3 times, text reads "he".
  // The exact check tauri#14772 describes (typed characters cannot be
  // deleted on Ubuntu WebKitGTK), now run against Electron's Chromium.
  const editable = page.locator("#editor-root .milkdown [contenteditable='true']").first()
  await editable.click()
  await page.keyboard.type("hello")
  await page.keyboard.press("Backspace")
  await page.keyboard.press("Backspace")
  await page.keyboard.press("Backspace")
  // Unit 28B: one run of 28A read "hel" right after the third Backspace,
  // before the editor painted it. The check waits for the expected text,
  // with a short limit, and reads the text again at the end.
  let typedText = ""
  await waitForAsync(async () => {
    typedText = ((await editable.textContent()) ?? "").trim()
    return typedText === "he"
  }, 2000)
  addResult(rows, "Typing and backspace work (tauri#14772 check)", typedText === "he", `text after 3 backspaces="${typedText}" (want "he")`)

  // 4. The native clipboard bridge is present and tier 1 succeeds.
  const clipboardButton = page.getByRole("button", { name: "Test clipboard" })
  await clipboardButton.click()
  await page
    .waitForFunction(() => {
      const rowEls = Array.from(document.querySelectorAll(".x-diagnostics-row"))
      const row = rowEls.find((candidate) => candidate.querySelector(".x-diagnostics-label")?.textContent === "Clipboard test")
      return row?.querySelector(".x-diagnostics-value")?.textContent?.includes("result:") ?? false
    }, { timeout: 5000 })
    .catch(() => {})
  const clipboardRowText = await page.evaluate(() => {
    const rowEls = Array.from(document.querySelectorAll(".x-diagnostics-row"))
    const row = rowEls.find((candidate) => candidate.querySelector(".x-diagnostics-label")?.textContent === "Clipboard test")
    return row?.querySelector(".x-diagnostics-value")?.textContent ?? "(row not found)"
  })
  const tierMatch = /tier:\s*([a-z-]+)/.exec(clipboardRowText)
  const resultMatch = /result:\s*(true|false)/.exec(clipboardRowText)
  const tier = tierMatch?.[1] ?? "unknown"
  const succeeded = resultMatch?.[1] === "true"
  addResult(
    rows,
    "Native clipboard bridge present, tier 1 succeeds",
    tier === "host-bridge" && succeeded,
    `tier="${tier}", copyText() returned=${resultMatch?.[1] ?? "unknown"} (raw: "${clipboardRowText}")`,
  )

  // 5. The code block copy button works.
  await page.getByRole("button", { name: "Fenced code block" }).click()
  const codeContent = page.locator(".milkdown-code-block .cm-content").first()
  await codeContent.click()
  await page.keyboard.type("const answer = 42;")
  const copyButton = page.locator(".milkdown-code-block .x-code-copy-button").first()
  await copyButton.click()
  await page.waitForTimeout(200)
  const copyButtonText = ((await copyButton.textContent()) ?? "").trim()
  addResult(rows, "Code block copy button works", copyButtonText === "Copied", `button text after click="${copyButtonText}" (want "Copied")`)

  return { tier, succeeded }
}

// Round 22 (Unit 22D, Unit 22E): with the sidebar at its default width,
// every toolbar control sits on one row, Export and Import too, in a window
// 1200 pixels wide (the default width of the Electron window,
// `packages/desktop/src/main/create-window.ts`) and in one 1280 pixels
// wide. The check reads the top edge of each visible control, and the
// space left at the right end of the row (`slack`). The window goes back
// to its size from before the check.
async function runToolbarOneRowCheck(rows, page, electronApp) {
  const label = "Toolbar: every control, Export and Import too, sits on one row in a window 1200 pixels wide (the Electron default) and 1280 pixels wide"
  const setContentSize = (size) =>
    electronApp.evaluate(({ BrowserWindow }, next) => {
      const window = BrowserWindow.getAllWindows()[0]
      const before = window.getContentSize()
      window.setContentSize(next[0], next[1])
      return before
    }, size)
  const readLayout = () =>
    page.evaluate(() => {
      const tops = new Set()
      let right = 0
      for (const control of document.querySelectorAll(".x-toolbar button")) {
        const box = control.getBoundingClientRect()
        if (box.width > 0) {
          tops.add(Math.round(box.top))
          right = Math.max(right, box.right)
        }
      }
      const top = (name) => {
        const control = [...document.querySelectorAll(".x-toolbar button")].find((button) => button.getAttribute("aria-label")?.startsWith(name))
        return control ? Math.round(control.getBoundingClientRect().top) : null
      }
      const bar = document.querySelector(".x-toolbar")?.getBoundingClientRect()
      return {
        viewport: window.innerWidth,
        rows: tops.size,
        slack: bar ? Math.round(bar.right - right) : null,
        undo: top("Undo"),
        exportTop: top("Export Markdown"),
        importTop: top("Import Markdown"),
      }
    })
  const layouts = []
  let before = null
  for (const width of [1200, 1280]) {
    const previous = await setContentSize([width, 800])
    before ??= previous
    await page.waitForFunction((want) => window.innerWidth === want, width, { timeout: 5000 }).catch(() => {})
    await page.waitForTimeout(300)
    layouts.push({ width, ...(await readLayout()) })
  }
  await setContentSize(before)
  addResult(
    rows,
    label,
    layouts.every((layout) => layout.viewport === layout.width && layout.rows === 1 && layout.exportTop === layout.undo && layout.importTop === layout.undo),
    `${JSON.stringify(layouts)}, window content size before the check=${JSON.stringify(before)}`,
  )
}

// Round 17 checks 12-14 share one starting move: reach a fresh, plain
// paragraph to type into. Two real attempts at this, kept in this
// comment because both failures are informative, ran before this third
// one:
//
// 1. A `Mod-a` (select all) then `Mod-Alt-0` (Milkdown's "TurnIntoText"
//    shortcut), to normalise wherever the cursor happened to land after
//    `runChecks`'s own code block check. This failed: `runChecks`
//    leaves focus inside the code block's CodeMirror 6 node view, which
//    captures every keystroke itself and never forwards `Mod-Alt-0` to
//    Milkdown, so `End`/`Enter` typed a newline INSIDE the code block
//    instead of opening a new paragraph.
// 2. `page.getByText("he", { exact: true })`, anchoring to the exact
//    text `runChecks`'s own typing check leaves behind. This ALSO
//    failed, and a real `innerHTML` dump at the failure site (this
//    file's own git history carries that debug line and its output)
//    showed why: the "Fenced code block" toolbar button runs
//    `setBlockType`, which converts whatever block currently holds the
//    cursor into a code block. The cursor was still inside the "he"
//    paragraph at that point, so "he" became the code block's OWN
//    starting content, and the typed "const answer = 42;" landed right
//    after it inside the SAME code block. "he" was never a separate
//    paragraph by the time this function ran; it stopped existing as
//    plain-paragraph text at all.
//
// What real, observed DOM structure both failures pointed to: Milkdown
// always keeps one trailing, empty `<p>` (`<br
// class="ProseMirror-trailingBreak">` inside it) after a non-text block
// like a code block, so the user always has a normal place to keep
// typing. That paragraph is what this function reaches for, located
// structurally rather than by text content, which sidesteps both
// failure modes above at once.
async function clickTrailingEmptyParagraph(page) {
  const paragraph = page.locator("#editor-root .milkdown [contenteditable='true'] > p").last()
  await paragraph.click()
}

// Once inside a normal paragraph, `End` then `Enter` reliably opens a
// new one right after it: unlike a code block, a plain paragraph DOES
// split into two on Enter, the ordinary ProseMirror behaviour. Anchored
// by text this time is safe here, because every call site below only
// ever anchors to text ONE of these checks itself just typed into a
// plain paragraph, never to text that might have been absorbed into a
// code block the way "he" was.
async function openFreshParagraphAfter(page, anchorText) {
  const anchor = page.getByText(anchorText, { exact: true }).first()
  await anchor.click()
  await page.keyboard.press("End")
  await page.keyboard.press("Enter")
}

// Part 4, check 12 of the brief (round 17): "Find and replace. Open it
// with Mod-f, search for a word, replace it, and assert the document
// text changed and the match count read correctly." The marker text is
// a word unlikely to occur anywhere else in this run's accumulated
// document, so the "1 of 1" assertion holds regardless of what earlier
// checks already typed.
async function runFindReplaceCheck(rows, page) {
  const editable = page.locator("#editor-root .milkdown [contenteditable='true']").first()
  await clickTrailingEmptyParagraph(page)
  await page.keyboard.type("a zebraMarkerXYZ word")

  await page.keyboard.press(`${MOD_KEY}+f`)
  const panel = page.locator(".x-find-replace")
  await panel.waitFor({ state: "visible", timeout: 5000 })

  await page.locator('.x-find-replace-input[aria-label="Find"]').fill("zebraMarkerXYZ")
  await page
    .waitForFunction(() => document.querySelector(".x-find-replace-count")?.textContent === "1 of 1", { timeout: 5000 })
    .catch(() => {})
  const countText = (await page.locator(".x-find-replace-count").textContent()) ?? ""

  await page.locator('.x-find-replace-input[aria-label="Replace with"]').fill("gorillaMarkerXYZ")
  await page.getByRole("button", { name: "Replace this match" }).click()

  const documentText = (await editable.textContent()) ?? ""
  const replaced = documentText.includes("gorillaMarkerXYZ") && !documentText.includes("zebraMarkerXYZ")

  addResult(
    rows,
    "Find and replace: Mod-f opens the panel, search reads the match count, replace changes the document",
    countText === "1 of 1" && replaced,
    `match count read "${countText}" (want "1 of 1"); after Replace, document contains "gorillaMarkerXYZ"=${documentText.includes("gorillaMarkerXYZ")}, still contains "zebraMarkerXYZ"=${documentText.includes("zebraMarkerXYZ")}`,
  )

  await page.keyboard.press("Escape")
}

// Part 4, check 13 of the brief (round 17): "Word count. Type a known
// sentence and assert the displayed word count matches." Selects the
// freshly typed sentence first, so the assertion reads the
// selection-scoped count (section 2.2) and is immune to whatever word
// count the rest of the accumulated document already carries.
async function runWordCountCheck(rows, page) {
  // Anchored after the text `runFindReplaceCheck` just left in the
  // document (the word "zebraMarkerXYZ" was replaced with this one).
  await openFreshParagraphAfter(page, "a gorillaMarkerXYZ word")
  const sentence = "The quick brown fox jumps over the lazy dog"
  await page.keyboard.type(sentence)

  // `Shift+Home`, tried first (kept in this comment because the real
  // failure it caused is informative), does not stay scoped to "the
  // start of THIS line" here: a real run's own `window.getSelection()`
  // dump showed the browser's NATIVE selection extending all the way
  // back to the very start of the outer contenteditable region,
  // through the code block's own nested CodeMirror content ("Text",
  // "1", "heconst answer = 42;", "Copied") and into this paragraph.
  // ProseMirror's own base keymap does not override plain Home/Shift+Home,
  // so the browser's default contenteditable handling runs instead, and
  // that default evidently does not treat a NESTED, separately
  // `contenteditable="true"` region (the code block's CodeMirror node
  // view, sitting earlier in the same document) as a normal line
  // boundary. A triple click is the standard, well-supported browser
  // gesture for "select the whole paragraph under the pointer" instead,
  // and it never depends on Home's own line-boundary computation.
  const sentenceParagraph = page.getByText(sentence, { exact: true }).first()
  await sentenceParagraph.click({ clickCount: 3 })

  // `WORD_COUNT_DEBOUNCE_MS` in `word-count-bar.ts` debounces the
  // repaint, so this polls instead of reading immediately. Round 19 reads
  // `.x-word-count-text`, because the row now also holds the local save
  // indicator.
  await page
    .waitForFunction(() => (document.querySelector(".x-word-count-text")?.textContent ?? "").includes("9 words"), {
      timeout: 3000,
    })
    .catch(() => {})
  const barText = (await page.locator(".x-word-count-text").textContent()) ?? ""

  addResult(
    rows,
    "Word count: a known typed sentence shows the correct selection-scoped count",
    barText.includes("9 words") && barText.startsWith("Selection:"),
    `word count bar reads "${barText}" (want it to start with "Selection:" and include "9 words" for "${sentence}")`,
  )
}

// Part 4, check 14 of the brief (round 17): "Outline. Insert two
// headings and assert both appear in the outline panel." Sets each
// block's type through the SAME toolbar menu a real user clicks (Unit 38A:
// the square "Text style" button and its menu), not a keyboard
// shortcut, because heading level has none of its own beyond `Mod-Alt-{1-6}`
// on the already-selected block, and going through the menu once
// here also exercises that control end to end.
async function runOutlineCheck(rows, page) {
  // Anchored after the sentence `runWordCountCheck` just typed.
  await openFreshParagraphAfter(page, "The quick brown fox jumps over the lazy dog")

  await setHeading(page, "1")
  await page.keyboard.type("Outline Check Heading One")
  await page.keyboard.press("End")
  await page.keyboard.press("Enter")
  await setHeading(page, "2")
  await page.keyboard.type("Outline Check Heading Two")

  // The outline panel repaints synchronously on every `updated()` call
  // (`document-session.ts`), with no debounce of its own, but that
  // repaint is still a separate listener callback from the keystroke
  // that triggered it. A real run without this wait caught the panel
  // one keystroke behind, reading "Outline Check Heading Tw" (missing
  // the final "o"), so this polls for the complete text before reading
  // the full list, the same defensive pattern the find-replace and
  // word-count checks above already use for their own repaints.
  await page
    .waitForFunction(
      () => Array.from(document.querySelectorAll(".x-outline-item-button")).some((el) => el.textContent === "Outline Check Heading Two"),
      { timeout: 3000 },
    )
    .catch(() => {})
  const itemTexts = await page.locator(".x-outline-item-button").allTextContents()

  const hasBoth = itemTexts.includes("Outline Check Heading One") && itemTexts.includes("Outline Check Heading Two")
  addResult(
    rows,
    "Document outline lists two newly inserted headings",
    hasBoth,
    `outline panel items=${JSON.stringify(itemTexts)} (want it to include both "Outline Check Heading One" and "Outline Check Heading Two")`,
  )
}

// Round 21: Crepe's common stylesheet made the headings 42px at weight 400.
// `packages/editor/src/style.css` restores the headings measured at commit
// fa382e8: bold, with h1 at 2em and h2 at 1.5em of the theme size. It keeps
// the 88px left padding of the text column, the gutter where Crepe draws
// the block handle. This reads the computed values of the two headings
// that `runOutlineCheck` just typed, under `default` and `serif-large`
// (19px text), through the real theme dropdown.
async function runHeadingStyleCheck(rows, page) {
  const check = "Headings are bold at 2em and 1.5em of the theme size, with the 88px handle gutter"
  const read = () =>
    page.evaluate(() => {
      const milkdown = document.querySelector("#editor-root .milkdown")
      const prose = document.querySelector("#editor-root .milkdown .ProseMirror")
      const byText = (tag, text) => Array.from(prose?.querySelectorAll(tag) ?? []).find((element) => element.textContent === text)
      const h1 = byText("h1", "Outline Check Heading One")
      const h2 = byText("h2", "Outline Check Heading Two")
      if (!milkdown || !prose || !h1 || !h2) return { error: `missing: milkdown=${Boolean(milkdown)}, ProseMirror=${Boolean(prose)}, h1=${Boolean(h1)}, h2=${Boolean(h2)}` }
      const px = (element, property) => Number.parseFloat(getComputedStyle(element)[property])
      return {
        text: px(milkdown, "fontSize"),
        h1Size: px(h1, "fontSize"),
        h1Weight: Number(getComputedStyle(h1).fontWeight),
        h2Size: px(h2, "fontSize"),
        h2Weight: Number(getComputedStyle(h2).fontWeight),
        gutter: px(prose, "paddingLeft"),
      }
    })
  const measured = {}
  for (const theme of ["default", "serif-large"]) {
    await setDocumentTheme(page, theme)
    measured[theme] = await read()
  }
  await setDocumentTheme(page, "default")

  const near = (actual, expected) => Math.abs(actual - expected) < 0.01
  const matches = (m) =>
    m.error === undefined && m.h1Weight >= 700 && m.h2Weight >= 700 && near(m.h1Size, 2 * m.text) && near(m.h2Size, 1.5 * m.text) && near(m.gutter, 88)
  addResult(
    rows,
    check,
    matches(measured.default) && matches(measured["serif-large"]) && measured["serif-large"].text !== measured.default.text,
    `default=${JSON.stringify(measured.default)}, serif-large=${JSON.stringify(measured["serif-large"])} (sizes and gutter in px)`,
  )
}

// Round 21: the heading spacing of commit fa382e8, chosen by the user on
// 2026-09-24. A heading takes the theme's line height (`normal` under
// `default`, 1.75 under `serif-large`) and the browser default margins,
// 0.67em above and below h1 and 0.83em for h2. So h1 is 32px with 21.44px
// margins under `default`. The gutter of the block handle stays 88px.
// Round 22: the headings also have padding 0, not the Crepe `2px 0`.
async function runHeadingSpacingCheck(rows, page) {
  const check = "Headings use the theme line height, the fa382e8 margins (default h1 21.44px), and padding 0, gutter 88px"
  const read = () =>
    page.evaluate(() => {
      const milkdown = document.querySelector("#editor-root .milkdown")
      const prose = document.querySelector("#editor-root .milkdown .ProseMirror")
      const byText = (tag, text) => Array.from(prose?.querySelectorAll(tag) ?? []).find((element) => element.textContent === text)
      const h1 = byText("h1", "Outline Check Heading One")
      const h2 = byText("h2", "Outline Check Heading Two")
      if (!milkdown || !prose || !h1 || !h2) return { error: `missing: milkdown=${Boolean(milkdown)}, ProseMirror=${Boolean(prose)}, h1=${Boolean(h1)}, h2=${Boolean(h2)}` }
      const style = (element) => getComputedStyle(element)
      const px = (value) => Number.parseFloat(value)
      return {
        themeLineHeight: style(milkdown).getPropertyValue("--x-line-height").trim(),
        h1Size: px(style(h1).fontSize),
        h1LineHeight: style(h1).lineHeight,
        h1MarginTop: px(style(h1).marginTop),
        h1MarginBottom: px(style(h1).marginBottom),
        h2Size: px(style(h2).fontSize),
        h2LineHeight: style(h2).lineHeight,
        h2MarginTop: px(style(h2).marginTop),
        h2MarginBottom: px(style(h2).marginBottom),
        h1Padding: ["Top", "Right", "Bottom", "Left"].map((side) => px(style(h1)[`padding${side}`])),
        h2Padding: ["Top", "Right", "Bottom", "Left"].map((side) => px(style(h2)[`padding${side}`])),
        gutter: px(style(prose).paddingLeft),
      }
    })
  const measured = {}
  for (const theme of ["default", "serif-large"]) {
    await setDocumentTheme(page, theme)
    measured[theme] = await read()
  }
  await setDocumentTheme(page, "default")

  const near = (actual, expected) => Math.abs(actual - expected) < 0.01
  // `normal` stays the keyword. A number is a factor of the heading size.
  const lineHeightMatches = (computed, themeValue, size) =>
    themeValue === "normal" ? computed === "normal" : near(Number.parseFloat(computed), Number(themeValue) * size)
  const matches = (m) =>
    m.error === undefined &&
    lineHeightMatches(m.h1LineHeight, m.themeLineHeight, m.h1Size) &&
    lineHeightMatches(m.h2LineHeight, m.themeLineHeight, m.h2Size) &&
    near(m.h1MarginTop, 0.67 * m.h1Size) &&
    near(m.h1MarginBottom, 0.67 * m.h1Size) &&
    near(m.h2MarginTop, 0.83 * m.h2Size) &&
    near(m.h2MarginBottom, 0.83 * m.h2Size) &&
    m.h1Padding.every((value) => value === 0) &&
    m.h2Padding.every((value) => value === 0) &&
    near(m.gutter, 88)
  const d = measured.default
  const defaultExact = d.error === undefined && near(d.h1Size, 32) && d.h1LineHeight === "normal" && near(d.h1MarginTop, 21.44) && near(d.h1MarginBottom, 21.44)
  addResult(
    rows,
    check,
    defaultExact && matches(measured.default) && matches(measured["serif-large"]),
    `default=${JSON.stringify(measured.default)}, serif-large=${JSON.stringify(measured["serif-large"])} (sizes, margins, padding, and gutter in px)`,
  )
}

async function runHubConnectCheck(rows, page, hubUrl) {
  await openConnectionSettings(page)
  const input = page.locator(".x-connection-input")
  await input.fill(hubUrl)
  // `exact: true` matters here: "Disconnect" contains "Connect" as a
  // substring, and Playwright's accessible-name match is substring-based
  // by default, so an inexact match resolves to both buttons at once.
  await page.getByRole("button", { name: "Connect", exact: true }).click()
  let finalLabel = "(never reached Synced)"
  let reachedSynced = false
  try {
    await page.waitForFunction(
      () => document.querySelector(".x-connection-label")?.textContent === "Synced",
      { timeout: SYNC_TIMEOUT_MS },
    )
    reachedSynced = true
    finalLabel = "Synced"
  } catch {
    finalLabel = (await page.locator(".x-connection-label").textContent()) ?? "(no label found)"
  }
  await closeSettings(page)
  addResult(rows, "Hub connects (connection panel reads Synced)", reachedSynced, `connection label="${finalLabel}", hub URL="${hubUrl}"`)
}

// Round 18 (audit Major 1): the hub now refuses a browser origin that
// `packages/hub/src/origin-policy.ts` does not allow. This check records
// the real `Origin` header that this app's `file://` page sends on a
// WebSocket upgrade, through a probe server this script owns. It then
// checks that exact value against the hub's own compiled
// `isAllowedOrigin`, loaded through the same `@x-editor/hub` entry the
// Electron main process loads. The "Hub connects" check above already
// proves that the real hub accepts this page.
async function runOriginProbeCheck(rows, page) {
  const desktopRequire = createRequire(path.join(DESKTOP_DIR, "package.json"))
  const hubRequire = createRequire(path.join(HUB_DIR, "package.json"))
  const { isAllowedOrigin } = desktopRequire("@x-editor/hub")
  const { WebSocketServer } = hubRequire("ws")

  const recorded = []
  const probe = new WebSocketServer({
    host: "127.0.0.1",
    port: 0,
    verifyClient: (info) => {
      recorded.push(info.req.headers.origin ?? "(no Origin header)")
      return true
    },
  })
  await new Promise((resolve) => probe.once("listening", resolve))
  probe.on("connection", (socket) => socket.close(1000, "origin probe done"))
  const probePort = probe.address().port

  await page.evaluate(
    (port) =>
      new Promise((resolve) => {
        const socket = new WebSocket(`ws://127.0.0.1:${port}/origin-probe`)
        socket.onclose = () => resolve()
        socket.onerror = () => resolve()
        setTimeout(resolve, 3000)
      }),
    probePort,
  )
  await new Promise((resolve) => probe.close(() => resolve()))

  const origin = recorded[0]
  const allowed = typeof origin === "string" && isAllowedOrigin(origin, [])
  addResult(
    rows,
    "Origin probe: the file:// page's WebSocket Origin header passes the hub origin policy",
    recorded.length === 1 && allowed,
    `recorded Origin header(s)=${JSON.stringify(recorded)}, isAllowedOrigin(recorded, [])=${allowed}`,
  )
}

// Round 18 (audit Major 1): the "Act as hub" toggle starts the hub through
// the same `startHub` the CLI uses, so it must apply the same origin
// policy. This check opens two raw Node WebSockets against the in-process
// hub: one that claims an unrelated web origin, and one with no `Origin`
// header, the way a non-browser client connects.
async function runInProcessHubOriginCheck(rows, hubUrl) {
  const label = "In-process hub refuses a WebSocket from http://evil.example and accepts one with no Origin header"
  if (!hubUrl) {
    addResult(rows, label, false, "no in-process hub address, because the toggle check above failed")
    return
  }
  const hubRequire = createRequire(path.join(HUB_DIR, "package.json"))
  const WS = hubRequire("ws")
  const attempt = (origin) =>
    new Promise((resolve) => {
      const url = `${hubUrl}/verify-desktop-origin-check`
      const socket = origin === undefined ? new WS(url) : new WS(url, { origin })
      const timer = setTimeout(() => {
        socket.terminate()
        resolve("timed out after 5000ms")
      }, 5000)
      socket.on("open", () => {
        clearTimeout(timer)
        socket.close()
        resolve("open")
      })
      socket.on("error", (error) => {
        clearTimeout(timer)
        resolve(error.message)
      })
    })

  const evilResult = await attempt("http://evil.example")
  const noOriginResult = await attempt(undefined)
  addResult(
    rows,
    label,
    evilResult === "Unexpected server response: 403" && noOriginResult === "open",
    `Origin http://evil.example result="${evilResult}", no Origin header result="${noOriginResult}", hub URL="${hubUrl}"`,
  )
}

async function runDiscoveryCheck(rows, page) {
  let discovered = []
  let sawAtLeastOne = false
  const deadline = Date.now() + DISCOVERY_TIMEOUT_MS
  while (Date.now() < deadline) {
    discovered = await page.evaluate(() => window.xEditorHostDiscovery?.listDiscoveredHubs() ?? Promise.resolve([]))
    if (Array.isArray(discovered) && discovered.length > 0) {
      sawAtLeastOne = true
      break
    }
    await new Promise((resolve) => setTimeout(resolve, 1000))
  }
  const optionCount = await page.locator(".x-discovered-hubs option").count()
  addResult(
    rows,
    "Discovery: discovered-hub list shows at least one entry within 35s",
    sawAtLeastOne && optionCount > 1,
    sawAtLeastOne
      ? `saw ${discovered.length} hub(s), real packet(s): ${JSON.stringify(discovered)}, dropdown option count=${optionCount}`
      : `no hub discovered within ${DISCOVERY_TIMEOUT_MS}ms, dropdown option count=${optionCount}`,
  )
}

// Part 4, check 8 of the brief (round 16): "The 'Act as hub' toggle
// turns on, the hub starts in-process, and the connection panel reaches
// Synced against the in-process hub." Checks the checkbox on, reads the
// address the toggle itself displays (the same text a real user would
// read), then reuses the exact "type an address and press Connect" flow
// `runHubConnectCheck` already drives for the standalone test hub,
// against this in-process one instead. Returns the hub URL so
// `runHubToggleOffCheck` can report it, or `null` if the check failed.
async function runHubToggleOnCheck(rows, page, expectedPort) {
  const checkbox = page.getByRole("checkbox", { name: "Act as hub" })
  await openConnectionSettings(page)
  if ((await checkbox.count()) === 0) {
    addResult(rows, "Act as hub toggles from the Settings dialog: the checkbox sits in Hub connection, and the warning shows while it is on", false, 'no checkbox with accessible name "Act as hub" was found')
    addResult(rows, "Act as hub toggle turns on and reaches Synced", false, 'no checkbox with accessible name "Act as hub" was found')
    await closeSettings(page)
    return null
  }

  await checkbox.check()
  await page
    .waitForFunction(() => {
      const box = document.querySelector(".x-hub-toggle-checkbox")
      return box instanceof HTMLInputElement && box.checked
    }, { timeout: 5000 })
    .catch(() => {})
  // Unit 26A: the toggle lives in the Settings dialog now.
  const inSettings = await page.locator(`${HUB_SETTINGS_PANEL} .x-hub-toggle-checkbox`).count()
  const dialogShown = await page.getByRole("dialog", { name: "Settings" }).isVisible()
  const warningShown = await page.locator(`${HUB_SETTINGS_PANEL} .x-hub-toggle-warning`).isVisible()
  addResult(
    rows,
    "Act as hub toggles from the Settings dialog: the checkbox sits in Hub connection, and the warning shows while it is on",
    inSettings === 1 && dialogShown && warningShown && (await checkbox.isChecked()),
    `checkboxes in the Hub connection section=${inSettings}, dialog shown=${dialogShown}, checked=${await checkbox.isChecked()}, warning shown=${warningShown}`,
  )

  const addressText = (await page.locator(".x-hub-toggle-address").first().textContent().catch(() => null)) ?? ""
  const match = /ws:\/\/[^\s,]+/.exec(addressText)
  const hubUrl = match?.[0] ?? null
  const errorText = (await page.locator(".x-hub-toggle-error").first().textContent().catch(() => "")) ?? ""

  if (!hubUrl) {
    addResult(
      rows,
      "Act as hub toggle turns on and reaches Synced",
      false,
      `checkbox checked=${await checkbox.isChecked()}, address text="${addressText}", error text="${errorText}"`,
    )
    await closeSettings(page)
    return null
  }

  const portMatch = /:(\d+)$/.exec(hubUrl)
  const actualPort = portMatch ? Number.parseInt(portMatch[1], 10) : null

  await openConnectionSettings(page)
  const input = page.locator(".x-connection-input")
  await input.fill(hubUrl)
  await page.getByRole("button", { name: "Connect", exact: true }).click()
  let reachedSynced = false
  let finalLabel = "(never reached Synced)"
  try {
    await page.waitForFunction(() => document.querySelector(".x-connection-label")?.textContent === "Synced", {
      timeout: SYNC_TIMEOUT_MS,
    })
    reachedSynced = true
    finalLabel = "Synced"
  } catch {
    finalLabel = (await page.locator(".x-connection-label").textContent()) ?? "(no label found)"
  }
  await closeSettings(page)

  addResult(
    rows,
    "Act as hub toggle turns on and reaches Synced",
    reachedSynced && actualPort === expectedPort,
    `hub address from toggle="${hubUrl}" (expected port ${expectedPort}, got ${actualPort}), connection label="${finalLabel}"`,
  )
  return hubUrl
}

// Part 4, check 9 of the brief (round 16): "The toggle turns off and the
// in-process hub stops. Assert the port is free afterward." Disconnects
// the client first, matching the order a real user would click in
// (Disconnect, then flip the toggle off), so the toggle-off request is
// never racing a socket this same window still holds open.
async function runHubToggleOffCheck(rows, page, port) {
  const checkbox = page.getByRole("checkbox", { name: "Act as hub" })
  await openConnectionSettings(page)
  if ((await checkbox.count()) === 0) {
    addResult(rows, "Act as hub toggle turns off and frees the port", false, 'no checkbox with accessible name "Act as hub" was found')
    await closeSettings(page)
    return
  }

  await page
    .getByRole("button", { name: "Disconnect", exact: true })
    .click()
    .catch(() => {})
  await checkbox.uncheck()
  await page
    .waitForFunction(() => {
      const box = document.querySelector(".x-hub-toggle-checkbox")
      return !(box instanceof HTMLInputElement) || !box.checked
    }, { timeout: 5000 })
    .catch(() => {})

  // `hub.close()` awaits every room flush and every socket release
  // before it resolves (`packages/hub/src/server.ts`), and the renderer
  // learns "off" through one more IPC round trip on top of that. This
  // margin covers that round trip; it does not paper over a real leak,
  // because `isPortFree` below still does a real bind.
  await new Promise((resolve) => setTimeout(resolve, 500))
  await closeSettings(page)

  const free = await isPortFree(port)
  addResult(rows, "Act as hub toggle turns off and frees the port", free, `bound port ${port} again successfully = ${free}`)
}

// Unit 26C-1: the iPad web app of "Act as hub". The app runs with
// `X_EDITOR_WEBAPP_PORT` (a free port, never 17018) and
// `X_EDITOR_WEBAPP_TLS_DIR` (a temporary folder). The folder is empty for
// the first toggle, then holds a test certificate from a test CA in another
// temporary folder (`lib/test-tls.mjs`).
function httpsCall(url, ca, { method = "GET", headers = {}, body } = {}) {
  return new Promise((resolve) => {
    const request = httpsRequest(new URL(url), { method, headers, ca }, (response) => {
      const chunks = []
      response.on("data", (chunk) => chunks.push(chunk))
      response.on("end", () => resolve({ status: response.statusCode ?? 0, headers: response.headers, body: Buffer.concat(chunks) }))
      response.on("error", (error) => resolve({ status: 0, headers: {}, body: Buffer.from(String(error)) }))
    })
    request.on("error", (error) => resolve({ status: 0, headers: {}, body: Buffer.from(`${error.code ?? ""} ${error.message}`) }))
    request.end(body)
  })
}

async function readWebAppLines(page, status) {
  await page
    .waitForFunction((wanted) => document.querySelector(".x-hub-webapp-state")?.getAttribute("data-status") === wanted, status, { timeout: 15000 })
    .catch(() => {})
  return page.locator(".x-hub-webapp-line").allTextContents()
}

async function setActAsHub(page, on) {
  const checkbox = page.getByRole("checkbox", { name: "Act as hub" })
  await openConnectionSettings(page)
  if (on) await checkbox.check()
  else await checkbox.uncheck()
  await page
    .waitForFunction((wanted) => {
      const box = document.querySelector(".x-hub-toggle-checkbox")
      return box instanceof HTMLInputElement && box.checked === wanted
    }, on, { timeout: 10000 })
    .catch(() => {})
}

async function runIpadWebAppChecks(rows, page, { webAppPort, webAppTlsDir, hubPort, fakeDrive }) {
  const labels = {
    off: "iPad web app: with no certificate, Act as hub keeps the TLS listener off, Settings names the reason, and the port stays free",
    page: "iPad web app: the TLS listener serves the page over https on a free port with a test certificate, and Settings shows the address, the setup page, and the end of the certificate",
    sync: "iPad web app: a wss client of the TLS listener and a ws client of the hub port (17017 style) share one room",
    upload: "iPad web app: an upload on the web-app path reaches the fake Drive through the hub, and another origin gets 403",
    stop: "iPad web app: Act as hub off stops the TLS listener and frees its port",
  }
  const testTls = createTestTls({ names: ["localhost", "127.0.0.1"] })
  try {
    // 1. No certificate.
    await setActAsHub(page, true)
    const offLines = await readWebAppLines(page, "off")
    const offFree = await isPortFree(webAppPort)
    const setupOff = await fetch(`http://127.0.0.1:${hubPort}/ipad-setup`).then((response) => response.text()).catch((error) => String(error))
    addResult(
      rows,
      labels.off,
      offLines.some((line) => line.startsWith("iPad web app: off. No certificate for the iPad web app")) && offFree && setupOff.includes("The iPad web app is off."),
      `Settings lines=${JSON.stringify(offLines)}, port ${webAppPort} free=${offFree}, setup page says off=${setupOff.includes("The iPad web app is off.")}`,
    )
    await setActAsHub(page, false)
    await closeSettings(page)

    // 2. A test certificate, then Act as hub again.
    await mkdir(webAppTlsDir, { recursive: true, mode: 0o700 })
    await writeFile(path.join(webAppTlsDir, "cert.pem"), testTls.certPem, { mode: 0o600 })
    await writeFile(path.join(webAppTlsDir, "key.pem"), testTls.keyPem, { mode: 0o600 })
    await writeFile(path.join(webAppTlsDir, "ca.pem"), testTls.caPem, { mode: 0o600 })
    await setActAsHub(page, true)
    const onLines = await readWebAppLines(page, "on")
    await closeSettings(page)
    const origin = `https://localhost:${webAppPort}`
    const pageAnswer = await httpsCall(`${origin}/`, testTls.caPem)
    const worker = await httpsCall(`${origin}/sw.js`, testTls.caPem)
    const untrusted = await httpsCall(`${origin}/`, undefined)
    const setup = await fetch(`http://127.0.0.1:${hubPort}/ipad-setup`).then((response) => response.text()).catch((error) => String(error))
    const caDownload = await fetch(`http://127.0.0.1:${hubPort}/ipad-setup/x-editor-ca.crt`).then(async (response) => ({ status: response.status, type: response.headers.get("content-type"), bytes: Buffer.from(await response.arrayBuffer()) }))
    const { X509Certificate } = await import("node:crypto")
    const caMatches = caDownload.status === 200 && new X509Certificate(caDownload.bytes).fingerprint256 === new X509Certificate(testTls.caPem).fingerprint256
    addResult(
      rows,
      labels.page,
      pageAnswer.status === 200 &&
        pageAnswer.body.toString().includes('name="x-editor-web-app"') &&
        worker.status === 200 &&
        untrusted.status === 0 &&
        onLines.includes(`iPad web app: on at ${origin}`) &&
        onLines.includes(`Setup page for the iPad: http://localhost:${hubPort}/ipad-setup`) &&
        onLines.some((line) => /^Certificate valid until \d{4}-\d{2}-\d{2}\.$/.test(line)) &&
        setup.includes("Certificate Trust Settings") &&
        caMatches,
      `page ${pageAnswer.status} with marker=${pageAnswer.body.toString().includes('name="x-editor-web-app"')}, sw.js ${worker.status}, with no test CA: ${untrusted.body.toString().trim().slice(0, 80)}, Settings lines=${JSON.stringify(onLines)}, setup page steps=${setup.includes("Certificate Trust Settings")}, CA download ${caDownload.status} ${caDownload.type} same CA=${caMatches}`,
    )

    // 3. One room, two listeners.
    const hubRequire = createRequire(path.join(HUB_DIR, "package.json"))
    const WS = hubRequire("ws")
    const Y = hubRequire("yjs")
    const encoding = hubRequire("lib0/encoding")
    const syncProtocol = hubRequire("y-protocols/sync")
    const room = `verify-desktop-ipad-${Date.now().toString(36)}`
    const word = `wsswrite${Date.now().toString(36)}`
    const pushed = await new Promise((resolve) => {
      const socket = new WS(`wss://localhost:${webAppPort}/${room}`, { ca: testTls.caPem, headers: { origin } })
      const timer = setTimeout(() => {
        socket.terminate()
        resolve("timed out")
      }, 10000)
      socket.on("error", (error) => {
        clearTimeout(timer)
        resolve(error.message)
      })
      socket.on("open", () => {
        const doc = new Y.Doc()
        doc.getXmlFragment("prosemirror").insert(0, [new Y.XmlText(word)])
        const encoder = encoding.createEncoder()
        encoding.writeVarUint(encoder, 0)
        syncProtocol.writeUpdate(encoder, Y.encodeStateAsUpdate(doc))
        socket.send(encoding.toUint8Array(encoder), () => {
          setTimeout(() => {
            clearTimeout(timer)
            socket.close()
            resolve("sent")
          }, 300)
        })
      })
    })
    let plainText = ""
    await editRoom(`ws://127.0.0.1:${hubPort}`, room, (doc) => {
      plainText = doc.getXmlFragment("prosemirror").toString()
    }).catch((error) => {
      plainText = `read failed: ${error instanceof Error ? error.message : String(error)}`
    })
    addResult(rows, labels.sync, pushed === "sent" && plainText.includes(word), `wss write=${pushed}, room ${room} on ws://127.0.0.1:${hubPort} holds ${JSON.stringify(plainText.slice(0, 120))}`)

    // 4. The upload path of the web app, with the Drive client of the app.
    const bytes = Buffer.alloc(200 * 1024)
    for (let index = 0; index < bytes.length; index += 1) bytes[index] = (index * 7 + 3) % 251
    const upload = await httpsCall(`${origin}/files/upload?uploadId=verify-ipad-1&name=verify-ipad.bin&type=application%2Foctet-stream`, testTls.caPem, {
      method: "POST",
      headers: { origin, "content-type": "application/octet-stream", "content-length": String(bytes.length) },
      body: bytes,
    })
    const lines = upload.body.toString().split("\n").filter((line) => line.length > 0)
    let answer = null
    try {
      answer = JSON.parse(lines.at(-1) ?? "null")?.answer ?? null
    } catch {
      answer = null
    }
    const stored = answer?.ok ? fakeDrive.file(answer.file.driveId) : null
    const folder = stored ? fakeDrive.file(stored.parents[0]) : null
    const foreign = await httpsCall(`${origin}/files/upload?uploadId=verify-ipad-2&name=x.bin`, testTls.caPem, { method: "POST", headers: { origin: "https://evil.example", "content-length": "1" }, body: Buffer.from("x") })
    addResult(
      rows,
      labels.upload,
      upload.status === 200 && answer?.ok === true && Boolean(stored?.bytes?.equals(bytes)) && folder?.name === "x-editor files" && foreign.status === 403,
      `status ${upload.status}, ${lines.length - 1} progress lines, answer ${JSON.stringify(answer)}, Drive bytes equal=${Boolean(stored?.bytes?.equals(bytes))}, folder ${JSON.stringify(folder?.name ?? null)}, another origin ${foreign.status}`,
    )

    // 5. Off again.
    await setActAsHub(page, false)
    await closeSettings(page)
    await new Promise((resolve) => setTimeout(resolve, 500))
    const freeAfter = await isPortFree(webAppPort)
    addResult(rows, labels.stop, freeAfter, `bound port ${webAppPort} again successfully = ${freeAfter}`)
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    for (const label of Object.values(labels)) {
      if (!rows.some((row) => row.check === label)) addResult(rows, label, false, `the check stopped: ${message}`)
    }
  } finally {
    testTls.remove()
  }
}

// Part 4, check 10 of the brief (round 16): "Theme switching. Switch to
// each of the 8 themes and assert the computed font-family changes."
// Reads the option list from the real toolbar `<select>` instead of
// hard-coding a count, so this check fails loudly if the palette list and
// `THEME_NAMES` (`packages/editor/src/themes.ts`) ever drift apart. Round
// 22 (Unit 22C) grows the list from 8 to 14. Unit 38A adds Master (15) and
// moves the list from the toolbar to the palette.
const THEME_COUNT = 15

async function runThemeSwitchCheck(rows, page) {
  const label = `Theme switching changes the computed font-family across all ${THEME_COUNT} themes`
  const optionValues = await listDocumentThemes(page)
  const seenFontFamilies = []
  for (const value of optionValues) {
    await setDocumentTheme(page, value)
    const fontFamily = await page
      .locator("#editor-root .milkdown")
      .first()
      .evaluate((element) => getComputedStyle(element).fontFamily)
    seenFontFamilies.push({ value, fontFamily })
  }

  const distinctCount = new Set(seenFontFamilies.map((entry) => entry.fontFamily)).size
  addResult(
    rows,
    label,
    optionValues.length === THEME_COUNT && distinctCount === optionValues.length,
    `theme count=${optionValues.length}, distinct computed font-family values=${distinctCount}, detail=${JSON.stringify(seenFontFamilies)}`,
  )
}

// Round 22 (Unit 22C): each theme, applied through the real dropdown, sets
// every theme variable on the page and logs no console error. The names
// are the `REQUIRED_THEME_CSS_PROPERTIES` of `themes.ts`.
const THEME_VARIABLES = [
  "--x-font-family",
  "--x-font-family-code",
  "--x-font-size",
  "--x-line-height",
  "--x-text-color",
  "--x-bg-color",
  "--x-accent-color",
  "--x-surface-color",
  "--x-border-color",
  "--x-chrome-text-color",
  "--x-chrome-muted-color",
  "--x-chrome-hover-color",
  "--x-chrome-selected-color",
  "--x-danger-color",
  "--x-warning-color",
  "--x-success-color",
  "--x-color-tint",
]

async function runEveryThemeAppliesCheck(rows, page, consoleErrors) {
  const label = `Every one of the ${THEME_COUNT} themes applies, sets all ${THEME_VARIABLES.length} theme variables, and logs no console error`
  const errorsBefore = consoleErrors.length
  const optionValues = await listDocumentThemes(page)
  const problems = []
  const backgrounds = new Set()
  for (const value of optionValues) {
    await setDocumentTheme(page, value)
    const state = await page.evaluate((names) => {
      const style = getComputedStyle(document.documentElement)
      return {
        theme: document.documentElement.dataset.xTheme,
        missing: names.filter((name) => style.getPropertyValue(name).trim() === ""),
        background: style.getPropertyValue("--x-bg-color").trim(),
        colorScheme: style.colorScheme,
      }
    }, THEME_VARIABLES)
    backgrounds.add(`${state.background} ${state.colorScheme}`)
    if (state.theme !== value || state.missing.length > 0) problems.push({ value, ...state })
  }
  await setDocumentTheme(page, "default")
  const newErrors = consoleErrors.slice(errorsBefore)
  addResult(
    rows,
    label,
    optionValues.length === THEME_COUNT && problems.length === 0 && newErrors.length === 0,
    `themes=${optionValues.length}, problems=${JSON.stringify(problems)}, distinct background and color-scheme pairs=${backgrounds.size}, new console errors=${JSON.stringify(newErrors)}`,
  )
}

// Round 22 (Unit 22C): the theme picker previews with no write. ArrowRight
// moves to the next card and the page shows that theme with no write.
// Escape shows the stored theme again and the focus leaves the cards.
// Unit 38A: the palette opens the picker, because the toolbar has no
// "Choose theme" button.
async function runThemePickerCheck(rows, page) {
  const label = "Theme picker: ArrowRight previews the next theme with no write, Escape reverts and returns the focus"
  await setDocumentTheme(page, "default")
  await runPaletteCommand(page, ">Choose theme")
  const readState = () =>
    page.evaluate(() => ({
      pageTheme: document.documentElement.dataset.xTheme,
      focusInPicker: document.querySelector(".x-theme-picker-backdrop")?.contains(document.activeElement) ?? false,
      open: !(document.querySelector(".x-theme-picker-backdrop")?.hidden ?? true),
      focus: document.activeElement?.getAttribute("aria-label") ?? document.activeElement?.tagName,
      selected: document.querySelector('.x-theme-card[aria-selected="true"]')?.getAttribute("aria-label"),
    }))
  const opened = await readState()
  await page.keyboard.press("ArrowRight")
  const previewing = await readState()
  await page.keyboard.press("Escape")
  const reverted = await readState()
  addResult(
    rows,
    label,
    opened.open &&
      opened.focus === "Default" &&
      opened.selected === "Default" &&
      previewing.pageTheme === "serif-large" &&
      !reverted.open &&
      reverted.pageTheme === "default" &&
      !reverted.focusInPicker,
    `opened=${JSON.stringify(opened)}, after ArrowRight=${JSON.stringify(previewing)}, after Escape=${JSON.stringify(reverted)}`,
  )
}

// Round 22 (Unit 22C): the "Toggle line numbers" button shows a number for
// each top-level block in the document gutter, and a code block shows its
// CodeMirror line numbers. A second click hides both again.
async function runLineNumbersCheck(rows, page) {
  const label = "Line numbers: the toggle shows a number for each block in the document gutter, and a code block shows line numbers"
  // The checks before this one leave a document with no code block, so this
  // adds one with two lines at the end.
  if ((await page.locator("#editor-root .milkdown-code-block").count()) === 0) {
    await page.locator("#editor-root .milkdown [contenteditable='true']").first().click()
    await page.keyboard.press(process.platform === "darwin" ? "Meta+ArrowDown" : "Control+End")
    await page.keyboard.press("Enter")
    await page.getByRole("button", { name: "Fenced code block" }).click()
    await page.locator(".milkdown-code-block .cm-content").first().click()
    await page.keyboard.type("first code line")
    await page.keyboard.press("Enter")
    await page.keyboard.type("second code line")
  }
  const button = page.getByRole("button", { name: "Toggle line numbers" })
  await button.click()
  await page.waitForTimeout(300)
  const on = await page.evaluate(() => {
    const view = document.querySelector("#editor-root .ProseMirror")
    const blocks = [...(view?.children ?? [])].filter(
      (child) => !child.matches(".prosemirror-virtual-cursor, .ProseMirror-widget, .ProseMirror-gapcursor"),
    )
    const numbers = [...document.querySelectorAll(".x-block-gutter .x-block-number")]
    const firstBlock = blocks[0]?.getBoundingClientRect()
    const firstNumber = numbers[0]?.getBoundingClientRect()
    const codeNumbers = [...document.querySelectorAll(".milkdown-code-block .cm-lineNumbers .cm-gutterElement")].filter(
      (element) => element.getBoundingClientRect().height > 0,
    )
    return {
      pressed: document.querySelector('.x-toolbar-button[aria-label="Toggle line numbers"]')?.getAttribute("aria-pressed"),
      stored: localStorage.getItem("x-editor.line-numbers"),
      blocks: blocks.length,
      numbers: numbers.length,
      numberText: numbers.slice(0, 3).map((element) => element.textContent),
      firstAligned: firstBlock && firstNumber ? Math.abs(firstBlock.top - firstNumber.top) <= 1 : false,
      gutterHidden: document.querySelector(".x-block-gutter")?.getAttribute("aria-hidden"),
      codeNumbers: codeNumbers.map((element) => element.textContent),
    }
  })
  await button.click()
  const off = await page.evaluate(() => ({
    numbers: document.querySelectorAll(".x-block-gutter .x-block-number").length,
    stored: localStorage.getItem("x-editor.line-numbers"),
  }))
  addResult(
    rows,
    label,
    on.pressed === "true" &&
      on.stored === "1" &&
      on.blocks > 0 &&
      on.numbers === on.blocks &&
      on.numberText[0] === "1" &&
      on.firstAligned &&
      on.gutterHidden === "true" &&
      on.codeNumbers.includes("1") &&
      off.numbers === 0 &&
      off.stored === null,
    `on=${JSON.stringify(on)}, off=${JSON.stringify(off)}`,
  )
}

// Round 22 (Unit 22D): the one toggle also controls the CodeMirror line
// numbers of a code block. Off: no number shows and the gutter column
// takes no space. On: the numbers show. The block keeps its height, so only
// the code moves sideways. `runLineNumbersCheck` leaves the toggle off and
// a code block in the document.
async function runCodeBlockNumbersCheck(rows, page) {
  const label = "Line numbers: the toggle shows and hides the code block numbers too, with no empty gutter strip and no change of block height"
  const read = () =>
    page.evaluate(() => {
      const block = document.querySelector("#editor-root .milkdown-code-block")
      const gutters = block?.querySelector(".cm-gutters")
      return {
        numbers: [...(block?.querySelectorAll(".cm-lineNumbers .cm-gutterElement") ?? [])]
          .filter((element) => element.getBoundingClientRect().height > 0)
          .map((element) => element.textContent),
        gutterWidth: Math.round(gutters?.getBoundingClientRect().width ?? 0),
        // The distance from the left edge of the CodeMirror editor to the
        // code. The document gutter moves the whole column, so the check
        // reads the code position inside the editor.
        codeOffset: Math.round((block?.querySelector(".cm-content")?.getBoundingClientRect().left ?? 0) - (block?.querySelector(".cm-editor")?.getBoundingClientRect().left ?? 0)),
        blockHeight: Math.round(block?.getBoundingClientRect().height ?? 0),
      }
    })
  const button = page.getByRole("button", { name: "Toggle line numbers" })
  const off = await read()
  await button.click()
  await page.waitForTimeout(300)
  const on = await read()
  await button.click()
  await page.waitForTimeout(300)
  const offAgain = await read()
  addResult(
    rows,
    label,
    off.numbers.length === 0 &&
      off.gutterWidth === 0 &&
      on.numbers.includes("1") &&
      on.gutterWidth > 0 &&
      off.codeOffset === 0 &&
      Math.abs(on.codeOffset - on.gutterWidth) <= 1 &&
      Math.abs(on.blockHeight - off.blockHeight) <= 1 &&
      offAgain.numbers.length === 0 &&
      offAgain.codeOffset === 0,
    `off=${JSON.stringify(off)}, on=${JSON.stringify(on)}, off again=${JSON.stringify(offAgain)}`,
  )
}

// Round 22 (Unit 22D): the Copy button of a code block. It is hidden at
// rest and shows on hover and on keyboard focus (Escape, then Tab, from the
// code). A click copies only the code through the native clipboard bridge,
// with the line numbers on, and shows and announces "Copied" for about
// 1.5 seconds.
async function runCodeCopyButtonCheck(rows, page, electronApp) {
  const label = "Code block Copy button: hidden at rest, shown on hover and on keyboard focus, copies only the code, and shows and announces Copied"
  const toggle = page.getByRole("button", { name: "Toggle line numbers" })
  await toggle.click()
  const block = page.locator("#editor-root .milkdown-code-block").first()
  const button = block.getByRole("button", { name: "Copy code" })
  const opacity = () => button.evaluate((element) => Number(getComputedStyle(element).opacity))
  await page.evaluate(() => (document.activeElement instanceof HTMLElement ? document.activeElement.blur() : undefined))
  await page.mouse.move(2, 2)
  await page.waitForTimeout(400)
  const atRest = await opacity()
  await block.locator(".cm-line").first().click()
  await page.keyboard.press("Escape")
  await page.keyboard.press("Tab")
  const focused = await page.evaluate(() => document.activeElement?.getAttribute("aria-label"))
  await page.waitForTimeout(400)
  const onFocus = await opacity()
  await page.mouse.move(2, 2)
  await block.hover()
  await page.waitForTimeout(400)
  const onHover = await opacity()
  // Crepe's own copy button, which skips the native bridge, stays hidden.
  const crepeCopyShown = await block.evaluate((element) => [...element.querySelectorAll(".copy-button")].filter((button) => button.getBoundingClientRect().width > 0).length)
  await electronApp.evaluate(({ clipboard }) => clipboard.writeText(""))
  const code = await block.evaluate((element) => [...element.querySelectorAll(".cm-content > .cm-line")].map((line) => line.textContent).join("\n"))
  await button.click()
  await page.waitForTimeout(300)
  const copied = await electronApp.evaluate(({ clipboard }) => clipboard.readText())
  const shown = { text: (await button.textContent())?.trim(), live: await page.evaluate(() => document.querySelector(".x-code-copy-status")?.textContent) }
  await page.waitForTimeout(1600)
  const reset = (await button.textContent())?.trim()
  await toggle.click()
  addResult(
    rows,
    label,
    atRest === 0 &&
      focused === "Copy code" &&
      onFocus === 1 &&
      onHover === 1 &&
      crepeCopyShown === 0 &&
      code.length > 0 &&
      copied === code &&
      !/^\s*\d/.test(copied) &&
      shown.text === "Copied" &&
      shown.live === "Copied" &&
      reset === "Copy",
    `opacity at rest=${atRest}, focus after Escape and Tab="${focused}", opacity on focus=${onFocus}, on hover=${onHover}, Crepe copy buttons shown on hover=${crepeCopyShown}, code=${JSON.stringify(code)}, native clipboard=${JSON.stringify(copied)}, after the click=${JSON.stringify(shown)}, after 1.6 s="${reset}"`,
  )
}

// Unit 27A: the facts of the line numbers of the open document. The gap
// is from the right edge of each number to the first letter of a paragraph
// or a heading, or to the left edge of any other block.
function readNumberLayout(page) {
  return page.evaluate(() => {
    const view = document.querySelector("#editor-root .ProseMirror")
    const blocks = [...(view?.children ?? [])].filter((child) => !child.matches(".ProseMirror-widget, .ProseMirror-gapcursor, .prosemirror-virtual-cursor"))
    const rows = [...document.querySelectorAll(".x-block-gutter .x-block-number")]
    const gaps = []
    blocks.forEach((block, index) => {
      const label = rows[index]?.querySelector("span")
      if (!label || block.getBoundingClientRect().height === 0) return
      const tag = block.tagName.toLowerCase()
      let left = block.getBoundingClientRect().left
      if (/^(p|h[1-6])$/.test(tag)) {
        const text = document.createTreeWalker(block, NodeFilter.SHOW_TEXT).nextNode()
        if (!text) return
        const range = document.createRange()
        range.setStart(text, 0)
        range.setEnd(text, 1)
        left = range.getBoundingClientRect().left
      }
      gaps.push(Math.round((left - label.getBoundingClientRect().right) * 10) / 10)
    })
    const style = view ? getComputedStyle(view) : null
    const title = document.querySelector(".x-title-input")
    const current = rows.filter((row) => row.classList.contains("is-current"))
    const other = rows.find((row) => !row.classList.contains("is-current"))
    const handle = document.querySelector('.milkdown-block-handle[data-show="true"]')?.getBoundingClientRect()
    return {
      numbers: rows.length,
      gaps,
      paddingLeft: style?.paddingLeft ?? "",
      textLeft: view ? Math.round((view.getBoundingClientRect().left + Number.parseFloat(style.paddingLeft)) * 10) / 10 : 0,
      titleLeft: title ? Math.round((title.getBoundingClientRect().left + Number.parseFloat(getComputedStyle(title).paddingLeft)) * 10) / 10 : 0,
      size: rows[0]?.querySelector("span") ? getComputedStyle(rows[0].querySelector("span")).fontSize : "",
      current: current.length,
      currentColour: current[0] ? getComputedStyle(current[0]).color : "",
      otherColour: other ? getComputedStyle(other).color : "",
      textColour: style?.color ?? "",
      handle: handle ? { left: Math.round(handle.left), right: Math.round(handle.right), width: Math.round(handle.width), height: Math.round(handle.height) } : null,
    }
  })
}

// Unit 27A: the user found the numbers too far from their text (about
// 98 px). Each number now sits about 8 px left of its text, the text keeps
// its place when the numbers turn on, the cursor block number shows in the
// text colour, and Settings, Theme, has "Left margin: Normal or Minimal".
// The checks before this one leave the numbers off.
async function runLineNumberPlacementChecks(rows, page) {
  const toggle = page.getByRole("button", { name: "Toggle line numbers" })
  const paragraph = page.locator("#editor-root .ProseMirror > :is(p, h1, h2, h3, h4, h5, h6)").filter({ hasText: /\S/ }).first()
  const off = await readNumberLayout(page)
  await toggle.click()
  await paragraph.click()
  await page.waitForTimeout(400)
  const on = await readNumberLayout(page)
  addResult(
    rows,
    "Line numbers: each number sits about 8 px left of the first letter of its block at 0.8rem, and the text and the title keep their place when the numbers turn on",
    on.gaps.length >= 2 && on.gaps.every((gap) => Math.abs(gap - 8) <= 3) && on.paddingLeft === "88px" && Math.abs(on.textLeft - off.textLeft) <= 0.5 && Math.abs(on.titleLeft - on.textLeft) <= 0.5 && on.size === "12.8px",
    `gaps=${JSON.stringify(on.gaps)}, padding=${on.paddingLeft}, text left off=${off.textLeft} on=${on.textLeft}, title left=${on.titleLeft}, number size=${on.size}`,
  )
  addResult(
    rows,
    "Line numbers: the number of the block with the cursor shows in the text colour, the others in a dimmer colour",
    on.current === 1 && on.currentColour === on.textColour && on.otherColour !== on.currentColour,
    `current rows=${on.current}, current=${on.currentColour}, text=${on.textColour}, other=${on.otherColour}`,
  )

  await page.locator(".x-sidebar-settings-button").click()
  const dialog = page.getByRole("dialog", { name: "Settings" })
  await dialog.waitFor({ state: "visible", timeout: 5000 })
  await page.locator(".x-settings-nav-item", { hasText: "Theme" }).click()
  await page.getByRole("combobox", { name: "Left margin" }).selectOption("minimal")
  await page.locator(".x-settings-close").click()
  await dialog.waitFor({ state: "hidden", timeout: 5000 })
  await page.waitForTimeout(400)
  await paragraph.hover({ position: { x: 20, y: 6 } })
  await page.waitForTimeout(600)
  const minimal = await readNumberLayout(page)
  const stored = await page.evaluate(() => localStorage.getItem("x-editor.left-margin"))
  // Back to Normal through the palette, the other way to the setting.
  await page.keyboard.press(`${MOD_KEY}+Shift+p`)
  await page.keyboard.type("left margin: normal")
  await page.keyboard.press("Enter")
  await page.waitForTimeout(300)
  const normalAgain = await readNumberLayout(page)
  await toggle.click()
  const padding = Number.parseFloat(minimal.paddingLeft)
  addResult(
    rows,
    "Left margin Minimal (Settings, Theme): the strip is only as wide as the numbers, the title keeps the text edge, and the block handle shows stacked over the numbers; the palette sets Normal again",
    stored === "minimal" &&
      padding >= 24 &&
      padding <= 32 &&
      minimal.gaps.every((gap) => Math.abs(gap - 8) <= 3) &&
      Math.abs(minimal.titleLeft - minimal.textLeft) <= 0.5 &&
      minimal.textLeft < on.textLeft - 50 &&
      minimal.handle !== null &&
      minimal.handle.width <= 34 &&
      minimal.handle.right <= minimal.textLeft &&
      normalAgain.paddingLeft === "88px",
    `stored=${stored}, padding=${minimal.paddingLeft}, gaps=${JSON.stringify(minimal.gaps)}, text left=${minimal.textLeft} (Normal ${on.textLeft}), title left=${minimal.titleLeft}, handle=${JSON.stringify(minimal.handle)}, padding after the palette command=${normalAgain.paddingLeft}`,
  )
}

// Round 19, A1: the toolbar's roving tabindex used to take ArrowRight
// inside the hub address field and move focus to Undo. This puts the
// caret at the start of the field, presses ArrowRight, and reads where
// focus and the caret are.
async function runArrowKeyInHubFieldCheck(rows, page) {
  await openConnectionSettings(page)
  await page.locator(".x-connection-input").click()
  await page.evaluate(() => {
    const field = document.querySelector(".x-connection-input")
    if (field instanceof HTMLInputElement) field.setSelectionRange(0, 0)
  })
  await page.keyboard.press("ArrowRight")
  const after = await page.evaluate(() => {
    const field = document.querySelector(".x-connection-input")
    const active = document.activeElement
    return {
      focusStayed: active === field,
      caret: field instanceof HTMLInputElement ? field.selectionStart : null,
      focused: active?.getAttribute("aria-label") ?? active?.tagName ?? "(none)",
    }
  })
  await closeSettings(page)
  addResult(
    rows,
    "ArrowRight inside the hub address field keeps focus in the field",
    after.focusStayed && after.caret === 1,
    `focus after ArrowRight is on "${after.focused}", caret position=${after.caret} (want the "Hub address" field, caret 1)`,
  )
}

// Round 19, L1: a document delete in the desktop window must remove the
// hub's room file. The renderer's `fetch` did not reach the hub (the
// window's Content-Security-Policy blocks `http:`), so the delete now runs
// in the main process. This creates a document, types into it until the
// hub writes its room file, deletes it through the sidebar, and watches the
// file on disk.
// Round 22: the delete runs at once, with no native dialog, and shows a
// toast with Undo. The Undo row then restores the document under a new room
// and checks its text, its title, and its new room file on the hub.
async function runDesktopDeleteCheck(rows, page, hub) {
  // Unit 25A: the hub delete waits until the undo is no longer possible, so
  // the hub room file stays while the toast shows.
  const label = "Desktop delete: no dialog, a toast, and the hub room file stays while the undo is possible"
  const roomBefore = await currentRoom(page)
  await page.getByRole("button", { name: "New document", exact: true }).click()
  await page
    .waitForFunction((previous) => new URL(location.href).searchParams.get("room") !== previous, roomBefore, { timeout: SYNC_TIMEOUT_MS })
    .catch(() => {})
  const room = await currentRoom(page)
  const synced = await waitForConnectionLabel(page, "Synced", SYNC_TIMEOUT_MS)
  const body = "Desktop delete check body"
  await page.locator("#editor-root .milkdown [contenteditable='true']").first().click()
  await page.keyboard.type(body)

  const roomFile = path.join(hub.dataDir, `${encodeURIComponent(room ?? "")}.ybin`)
  const fileCreated = await waitForCondition(() => existsSync(roomFile), SYNC_TIMEOUT_MS)
  const title = (await page.locator(".x-sidebar-item.is-current .x-sidebar-item-title").textContent()) ?? ""
  const rowCount = await page.locator(".x-sidebar-item").count()

  const dialogs = []
  const onDialog = (dialog) => {
    dialogs.push(dialog.type())
    void dialog.dismiss()
  }
  page.on("dialog", onDialog)
  await rowMenuClick(page, openRow(page), "delete")
  const toastShown = await page
    .locator(".x-undo-toast.is-visible")
    .waitFor({ timeout: 5000 })
    .then(
      () => true,
      () => false,
    )
  const toastText = (await page.locator(".x-undo-toast-text").textContent().catch(() => "")) ?? ""
  const rowsAfterDelete = await page.locator(".x-sidebar-item").count()
  // Longer than the save debounce of the hub (1000 ms).
  await new Promise((resolve) => setTimeout(resolve, 1500))
  const fileKept = existsSync(roomFile)
  const queued = await readQueuedHubDeletes(page)
  const roomAfter = await currentRoom(page)
  page.off("dialog", onDialog)

  addResult(
    rows,
    label,
    room !== roomBefore && synced && fileCreated && dialogs.length === 0 && toastShown && toastText === `Deleted ${title}` && rowsAfterDelete === rowCount - 1 && fileKept && queued.includes(room),
    `new room="${room}", synced before delete=${synced}, room file existed=${fileCreated}, native dialogs=${JSON.stringify(dialogs)}, toast="${toastText}", rows ${rowCount} -> ${rowsAfterDelete}, hub room file still there 1.5 s after the delete=${fileKept}, queued hub deletes=${JSON.stringify(queued)}, open room after delete="${roomAfter}"`,
  )

  // Undo: the toast button restores the open document under a new room.
  const undoLabel = "Undo delete: the toast restores the text and the title under a new room, and the hub gets its room file"
  if (!toastShown) {
    addResult(rows, undoLabel, false, "no toast, so no Undo button")
    return
  }
  await page.locator(".x-undo-toast-action").click()
  const restoredRoom = await page
    .waitForFunction((previous) => {
      const current = new URL(location.href).searchParams.get("room")
      return current !== previous ? current : null
    }, roomAfter, { timeout: SYNC_TIMEOUT_MS })
    .then(
      (handle) => handle.jsonValue(),
      () => null,
    )
  const textBack = await page
    .waitForFunction((text) => (document.querySelector("#editor-root")?.textContent ?? "").includes(text), body, { timeout: SYNC_TIMEOUT_MS })
    .then(
      () => true,
      () => false,
    )
  const currentTitle = (await page.locator(".x-sidebar-item.is-current .x-sidebar-item-title").textContent().catch(() => "")) ?? ""
  const rowsAfterUndo = await page.locator(".x-sidebar-item").count()
  const restoredFile = path.join(hub.dataDir, `${encodeURIComponent(restoredRoom ?? "")}.ybin`)
  const restoredFileCreated = restoredRoom !== null && (await waitForCondition(() => existsSync(restoredFile), SYNC_TIMEOUT_MS))
  const toastGone = (await page.locator(".x-undo-toast.is-visible").count()) === 0
  addResult(
    rows,
    undoLabel,
    restoredRoom !== null && restoredRoom !== room && textBack && currentTitle === title && rowsAfterUndo === rowCount && restoredFileCreated && toastGone,
    `restored room="${restoredRoom}" (deleted room="${room}"), text back=${textBack}, title="${currentTitle}" (want "${title}"), rows=${rowsAfterUndo} (want ${rowCount}), hub room file of the restored room=${restoredFileCreated}, toast closed=${toastGone}`,
  )

  // Unit 25A, the undo toast trash copy: after an undo, the old room leaves
  // the hub with no trash item, so a later restore from the trash cannot
  // make a second document. The drop waits until the restored room is on
  // the hub (`seedRoomState` waits up to 10 s for it).
  const noCopyLabel = "Undo delete: the old room leaves the hub with no trash item, and the Trash dialog does not list it"
  const oldRoomGone = await waitForCondition(() => !existsSync(roomFile), 3 * SYNC_TIMEOUT_MS)
  const trashOfOldRoom = (await readHubTrash(hub)).filter((item) => item.room === room).length
  const deletedNames = await readFile(path.join(hub.dataDir, "deleted-rooms.jsonl"), "utf-8").catch(() => "")
  const queueEmpty = await waitForAsync(async () => !(await readQueuedHubDeletes(page)).includes(room), SYNC_TIMEOUT_MS)
  await page.locator(".x-sidebar-trash-button").click()
  await page.locator(".x-trash-backdrop:not([hidden])").waitFor({ timeout: 5000 }).catch(() => {})
  // The list loaded: it shows rows, or a status other than the load text.
  await page
    .waitForFunction(() => document.querySelector(".x-trash-item") !== null || !["", "Loading the trash."].includes(document.querySelector(".x-trash-status")?.textContent ?? ""), null, { timeout: SYNC_TIMEOUT_MS })
    .catch(() => {})
  const listedTitles = await page.locator(".x-trash-item-title").allTextContents()
  if (await page.locator(".x-trash-backdrop").isVisible()) await page.keyboard.press("Escape")
  addResult(
    rows,
    noCopyLabel,
    oldRoomGone && trashOfOldRoom === 0 && deletedNames.includes(`"room":"${room}"`) && queueEmpty && !listedTitles.includes(title),
    `old room file gone=${oldRoomGone}, hub trash items of the old room=${trashOfOldRoom}, old room in deleted-rooms.jsonl=${deletedNames.includes(`"room":"${room}"`)}, queued hub delete gone=${queueEmpty}, Trash dialog titles=${JSON.stringify(listedTitles)}`,
  )

  // The later checks type after text in the document that the delete
  // opened, so this opens that document again.
  if (roomAfter && (await currentRoom(page)) !== roomAfter) {
    await page.locator(`.x-sidebar-item[data-document-id="${roomAfter}"] .x-sidebar-item-title`).click()
    await page
      .waitForFunction((want) => new URL(location.href).searchParams.get("room") === want, roomAfter, { timeout: SYNC_TIMEOUT_MS })
      .catch(() => {})
    await page.locator("#editor-root .milkdown").first().waitFor({ timeout: WINDOW_READY_TIMEOUT_MS })
  }
}

// Unit 25A: the rooms of the queued hub deletes of the page
// (`packages/editor/src/workspace/hub-delete-queue.ts`).
function readQueuedHubDeletes(page) {
  return page.evaluate(() =>
    Object.keys(localStorage)
      .filter((key) => key.startsWith("x-editor.hub-delete."))
      .map((key) => key.slice("x-editor.hub-delete.".length)),
  )
}

// Unit 24B, S2: the items of the hub trash, read from the JSON files of
// the test hub (`packages/hub/src/trash.ts`).
async function readHubTrash(hub) {
  const dir = path.join(hub.dataDir, "trash")
  if (!existsSync(dir)) return []
  const names = (await readdir(dir)).filter((name) => name.endsWith(".json"))
  const items = []
  for (const name of names) {
    try {
      items.push({ id: name.slice(0, -".json".length), ...JSON.parse(await readFile(path.join(dir, name), "utf-8")) })
    } catch {
      // A file that a delete writes at this moment. The next poll reads it.
    }
  }
  return items
}

async function waitForAsync(check, timeoutMs) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (await check()) return true
    await new Promise((resolve) => setTimeout(resolve, 100))
  }
  return check()
}

// Unit 24B, S2: a deleted document goes to the hub trash. The sidebar
// "Trash" button lists it with its title and delete date, and Restore makes
// a new document with the old title and text. The item then leaves the hub
// trash. The list and the restore run through the main process, because
// the window's Content-Security-Policy blocks a renderer `fetch` to the hub.
async function runTrashCheck(rows, page, hub) {
  const listLabel = "Trash list: a deleted document shows in the Trash dialog with its title and delete date"
  const restoreLabel = "Trash restore: Restore makes a new document with the old title and text, and the item leaves the hub trash"
  const title = "Verify Trash Target"
  const body = "Verify trash body text"
  const synced = await waitForConnectionLabel(page, "Synced", SYNC_TIMEOUT_MS)
  const startRoom = await currentRoom(page)
  await page.getByRole("button", { name: "New document", exact: true }).click()
  await waitForRoomChange(page, startRoom)
  const room = await currentRoom(page)
  await page.locator("#editor-root .milkdown").first().waitFor({ timeout: WINDOW_READY_TIMEOUT_MS })
  const field = page.locator(".x-title-input")
  await field.click()
  await field.fill(title)
  // Enter saves the title and moves the caret into the body.
  await field.press("Enter")
  await page.keyboard.type(body)
  const roomFile = path.join(hub.dataDir, `${encodeURIComponent(room ?? "")}.ybin`)
  const fileCreated = await waitForCondition(() => existsSync(roomFile), SYNC_TIMEOUT_MS)

  await rowMenuClick(page, openRow(page), "delete")
  // Unit 25A: Dismiss ends the undo, so the queue sends the hub delete now.
  await page.locator(".x-undo-toast-dismiss").click({ timeout: 5000 }).catch(() => {})
  const inHubTrash = await waitForAsync(async () => (await readHubTrash(hub)).some((item) => item.title === title && item.room === room), SYNC_TIMEOUT_MS)
  // Unit 30B: the hub writes the trash item first and removes the room file
  // after it (`deleteRoomLocked` in `packages/hub/src/server.ts`), so the
  // check waits for the file. One run read the file in the gap between the
  // two steps and failed.
  const roomFileGone = await waitForCondition(() => !existsSync(roomFile), SYNC_TIMEOUT_MS)

  await page.locator(".x-sidebar-trash-button").click()
  const dialogShown = await page
    .locator(".x-trash-backdrop:not([hidden])")
    .waitFor({ timeout: 5000 })
    .then(
      () => true,
      () => false,
    )
  const row = page.locator(".x-trash-item", { hasText: title })
  const rowShown = await row
    .first()
    .waitFor({ timeout: SYNC_TIMEOUT_MS })
    .then(
      () => true,
      () => false,
    )
  const dateText = rowShown ? ((await row.first().locator(".x-trash-item-date").textContent()) ?? "") : ""
  const restoreButtons = rowShown ? await row.first().getByRole("button", { name: `Restore ${title}`, exact: true }).count() : 0
  const dangerButtons = await page.locator(".x-trash").getByRole("button", { name: /empty|forever/i }).count()
  const statusText = (await page.locator(".x-trash-status").textContent().catch(() => "")) ?? ""
  addResult(
    rows,
    listLabel,
    synced && fileCreated && inHubTrash && roomFileGone && dialogShown && rowShown && dateText.startsWith("Deleted ") && restoreButtons === 1 && dangerButtons === 0,
    `synced=${synced}, deleted room="${room}", hub room file existed=${fileCreated}, hub trash has the title=${inHubTrash}, hub room file gone=${roomFileGone}, dialog shown=${dialogShown}, row shown=${rowShown}, date="${dateText}", Restore buttons on the row=${restoreButtons}, Empty or Delete forever buttons=${dangerButtons}, status="${statusText}"`,
  )

  if (!rowShown) {
    addResult(rows, restoreLabel, false, "no trash row, so no Restore button")
    if (await page.locator(".x-trash-backdrop").isVisible()) await page.keyboard.press("Escape")
    await reopenRoom(page, startRoom)
    return
  }
  const roomBeforeRestore = await currentRoom(page)
  await row.first().getByRole("button", { name: `Restore ${title}`, exact: true }).click()
  const restoredRoom = await page
    .waitForFunction(
      (skip) => {
        const current = new URL(location.href).searchParams.get("room")
        return current !== null && !skip.includes(current) ? current : null
      },
      [roomBeforeRestore, room],
      { timeout: SYNC_TIMEOUT_MS },
    )
    .then(
      (handle) => handle.jsonValue(),
      () => null,
    )
  const textBack = await page
    .waitForFunction((text) => (document.querySelector("#editor-root")?.textContent ?? "").includes(text), body, { timeout: SYNC_TIMEOUT_MS })
    .then(
      () => true,
      () => false,
    )
  const currentTitle = (await page.locator(".x-sidebar-item.is-current .x-sidebar-item-title").textContent().catch(() => "")) ?? ""
  const dialogClosed = (await page.locator(".x-trash-backdrop:not([hidden])").count()) === 0
  const leftTrash = await waitForAsync(async () => !(await readHubTrash(hub)).some((item) => item.title === title), SYNC_TIMEOUT_MS)
  const restoredFile = path.join(hub.dataDir, `${encodeURIComponent(restoredRoom ?? "")}.ybin`)
  const restoredFileExists = restoredRoom !== null && existsSync(restoredFile)
  addResult(
    rows,
    restoreLabel,
    restoredRoom !== null && restoredRoom !== room && textBack && currentTitle === title && dialogClosed && leftTrash && restoredFileExists,
    `restored room="${restoredRoom}" (deleted room="${room}"), text back=${textBack}, title="${currentTitle}" (want "${title}"), dialog closed=${dialogClosed}, item left the hub trash=${leftTrash}, hub room file of the new room=${restoredFileExists}`,
  )
  if (await page.locator(".x-trash-backdrop").isVisible()) await page.keyboard.press("Escape")
  await reopenRoom(page, startRoom)
}

// Unit 27B, S4: the version history against the test hub, which saves a
// version 1.5 s after the first change (`X_EDITOR_VERSION_GAP_MS`). The list,
// the read, and the save before a restore run through the main process,
// because the window's Content-Security-Policy blocks a renderer `fetch` to
// the hub. A second client reads the room from the hub after the restore.
async function hubVersionList(hub, room) {
  try {
    const response = await fetch(`http://127.0.0.1:${hub.port}/versions/${encodeURIComponent(room)}`)
    return response.status === 200 ? (await response.json()).items : []
  } catch {
    return []
  }
}

async function runVersionHistoryChecks(rows, page, hub) {
  const original = "Verify history original text"
  const badText = "Verify history bad edit"
  const synced = await waitForConnectionLabel(page, "Synced", SYNC_TIMEOUT_MS)
  const startRoom = await currentRoom(page)
  await page.getByRole("button", { name: "New document", exact: true }).click()
  await waitForRoomChange(page, startRoom)
  const room = (await currentRoom(page)) ?? ""
  await page.locator("#editor-root .milkdown").first().waitFor({ timeout: WINDOW_READY_TIMEOUT_MS })
  await page.locator(".x-title-input").fill("Verify History Target")
  await page.locator(".x-title-input").press("Enter")
  await page.keyboard.type(original)
  // One paragraph: its characters and one line break.
  const firstSeen = await waitForAsync(async () => (await hubVersionList(hub, room)).some((item) => item.chars === original.length + 1), SYNC_TIMEOUT_MS)
  const versionFiles = existsSync(path.join(hub.dataDir, "versions", encodeURIComponent(room))) ? (await readdir(path.join(hub.dataDir, "versions", encodeURIComponent(room)))).sort() : []
  addResult(
    rows,
    `Version history: the hub saves a version of a document after an edit, one save gap (${VERSION_GAP_MS} ms, X_EDITOR_VERSION_GAP_MS) after the first change`,
    synced && firstSeen && versionFiles.some((name) => name.endsWith(".ybin.gz")) && versionFiles.some((name) => name.endsWith(".json")),
    `synced=${synced}, room="${room}", version with the whole text=${firstSeen}, files in the versions folder of the room=${JSON.stringify(versionFiles)}`,
  )

  await page.locator("#editor-root .milkdown [contenteditable='true']").first().click()
  await page.keyboard.press(`${MOD_KEY}+a`)
  await page.keyboard.type(badText)
  const badSeen = await waitForAsync(async () => (await hubVersionList(hub, room)).some((item) => item.chars === badText.length + 1), SYNC_TIMEOUT_MS)
  await page.keyboard.press(`${MOD_KEY}+p`)
  await page.locator(".x-palette-backdrop:not([hidden])").waitFor({ timeout: 5000 }).catch(() => {})
  await page.locator(".x-palette-input").fill("version history")
  const paletteRow = await page.locator(".x-palette-option-label").first().textContent().catch(() => null)
  await page.keyboard.press("Enter")
  const dialogShown = await page.locator(".x-history-backdrop:not([hidden])").waitFor({ timeout: 5000 }).then(() => true, () => false)
  const listed = await page.locator(".x-history-item").nth(1).waitFor({ timeout: SYNC_TIMEOUT_MS }).then(() => true, () => false)
  const details = await page.locator(".x-history-item-detail").allTextContents()
  addResult(
    rows,
    "Version history: Show version history in Cmd+P opens the History dialog, which lists the versions newest first through the main process",
    badSeen && paletteRow === "Show version history" && dialogShown && listed && details.length >= 2,
    `version of the bad edit on the hub=${badSeen}, palette row=${JSON.stringify(paletteRow)}, dialog shown=${dialogShown}, rows=${JSON.stringify(details)}`,
  )

  await page.locator(".x-history-item").last().click()
  const marks = await page
    .waitForFunction(
      () => {
        const added = document.querySelector(".x-history-preview ins.x-history-added")
        const removed = document.querySelector(".x-history-preview del.x-history-removed")
        if (!added || !removed) return null
        const rgb = (element) => (getComputedStyle(element).backgroundColor.match(/[\d.]+/g) ?? []).map(Number)
        return { added: added.textContent, removed: removed.textContent, addedTint: rgb(added), removedTint: rgb(removed) }
      },
      undefined,
      { timeout: SYNC_TIMEOUT_MS },
    )
    .then(
      (handle) => handle.jsonValue(),
      () => null,
    )
  const green = marks !== null && marks.addedTint[1] > marks.addedTint[0]
  const red = marks !== null && marks.removedTint[0] > marks.removedTint[1]
  addResult(
    rows,
    "Version history: the preview of the old version marks the added text green and the removed text red",
    marks !== null && green && red && (marks.added ?? "").includes("bad edit") && (marks.removed ?? "").includes("original"),
    `marks=${JSON.stringify(marks)}, green tint=${green}, red tint=${red}`,
  )

  const countBefore = (await hubVersionList(hub, room)).length
  await page.locator(".x-history-restore").click()
  const restoredHere = await page
    .waitForFunction(
      ([want, bad]) => {
        const text = document.querySelector("#editor-root .ProseMirror")?.textContent ?? ""
        return text.includes(want) && !text.includes(bad)
      },
      [original, badText],
      { timeout: SYNC_TIMEOUT_MS },
    )
    .then(
      () => true,
      () => false,
    )
  let hubText = ""
  const restoredOnHub = await waitForAsync(async () => {
    await editRoom(hub.hubUrl, room, (doc) => {
      hubText = doc.getXmlFragment("prosemirror").toString()
    })
    return hubText.includes(original) && !hubText.includes(badText)
  }, SYNC_TIMEOUT_MS)
  const after = await hubVersionList(hub, room)
  const savedBefore = after.find((item) => item.reason === "restore")
  // The dialog lists the versions again at the end of a restore, and turns
  // Restore on again.
  let status = ""
  const ended = await waitForAsync(async () => {
    status = (await page.locator(".x-history-status").textContent().catch(() => "")) ?? ""
    return status.startsWith("Restored") && !(await page.locator(".x-history-restore").isDisabled())
  }, SYNC_TIMEOUT_MS)
  addResult(
    rows,
    "Version history: Restore saves the document as a version first, then the old text replaces the text, and a second client reads the old text from the hub",
    restoredHere && restoredOnHub && ended && savedBefore !== undefined && savedBefore.chars === badText.length + 1 && after.length >= countBefore + 1,
    `window shows the old text=${restoredHere}, second client reads=${JSON.stringify(hubText.slice(0, 160))}, versions ${countBefore} -> ${after.length}, version saved before the restore=${JSON.stringify(savedBefore ?? null)}, restore ended with Restore on again=${ended}, status=${JSON.stringify(status)}`,
  )
  if (await page.locator(".x-history-backdrop").isVisible()) await page.keyboard.press("Escape")
  // A failed row must not leave the dialog over the page for the next rows.
  if (await page.locator(".x-history-backdrop").isVisible()) await page.locator(".x-history-close").click()
  await reopenRoom(page, startRoom)
}

// Unit 27C, W3: the links between documents in the desktop app, against the
// test hub. A link is a Markdown link with the address
// `x-editor://doc/<id>`. A click opens the document in this window, and the
// window never navigates (`navigation-policy.ts` refuses the address). The
// trash restore runs through the main process, as in `runTrashCheck`.
async function readDocumentLinks(page) {
  return page.evaluate(() =>
    [...document.querySelectorAll("#editor-root a.x-doc-link")].map((anchor) => ({
      text: anchor.textContent,
      href: anchor.getAttribute("href"),
      broken: anchor.querySelector(".x-doc-link-broken") !== null,
      decoration: getComputedStyle(anchor.querySelector(".x-doc-link-broken") ?? anchor).textDecorationLine,
    })),
  )
}

async function readLinkedFromPanel(page) {
  return page.evaluate(() => {
    const panel = document.querySelector(".x-backlinks")
    return {
      shown: panel instanceof HTMLElement && !panel.hidden,
      rows: [...document.querySelectorAll(".x-backlinks-row")].map((row) => ({
        title: row.querySelector(".x-backlinks-row-title")?.textContent ?? "",
        snippet: row.querySelector(".x-backlinks-row-snippet")?.textContent ?? "",
      })),
    }
  })
}

async function newTitledDocument(page, title, body) {
  const before = await currentRoom(page)
  await page.getByRole("button", { name: "New document", exact: true }).click()
  await waitForRoomChange(page, before)
  await page.locator("#editor-root .milkdown").first().waitFor({ timeout: WINDOW_READY_TIMEOUT_MS })
  await page.locator(".x-title-input").fill(title)
  await page.locator(".x-title-input").press("Enter")
  await page.keyboard.type(body)
  return currentRoom(page)
}

// Unit 34B: the row buttons (Pin, Template, Rename, Move, Delete) moved into
// the row menu. These helpers open the menu of a row with its "..." button
// and press one item. `row` is a Playwright locator of one `.x-sidebar-item`.
const openRow = (page) => page.locator(".x-sidebar-item.is-current")
const rowOfId = (page, id) => page.locator(`.x-sidebar-item[data-document-id="${id}"]`)
const rowOfTitle = (page, title) => page.locator(".x-sidebar-item").filter({ has: page.locator(".x-sidebar-item-title", { hasText: title }) }).first()

async function openRowMenu(page, row) {
  await row.locator(".x-sidebar-item-menu").click({ timeout: 10000 })
  await page.locator(".x-row-menu").waitFor({ state: "visible", timeout: 5000 })
}

async function rowMenuClick(page, row, action) {
  await openRowMenu(page, row)
  await page.locator(`.x-row-menu .x-row-menu-item[data-action="${action}"]`).click({ timeout: 5000 })
}

// The text of one item of the open row menu, with the menu closed again.
async function rowMenuLabel(page, row, action) {
  await openRowMenu(page, row)
  const text = await page.locator(`.x-row-menu .x-row-menu-item[data-action="${action}"] .x-row-menu-label`).textContent()
  await page.keyboard.press("Escape")
  return text
}

async function runPaletteCommand(page, text) {
  await page.keyboard.press(`${MOD_KEY}+p`)
  await page.locator(".x-palette-backdrop:not([hidden])").waitFor({ timeout: 5000 })
  await page.locator(".x-palette-input").fill(text)
  await page.keyboard.press("Enter")
}

// Unit 28A: a link opens with Cmd+click (Ctrl+click on Linux) only.
async function clickFirstDocumentLink(page, wantRoom) {
  await page.locator("#editor-root a.x-doc-link").first().click({ modifiers: [MOD_KEY] })
  return waitForAsync(async () => (await currentRoom(page)) === wantRoom, 5000)
}

async function runDocumentLinkChecks(rows, page, hub) {
  const startRoom = await currentRoom(page)
  const navigations = []
  const onNavigate = (frame) => {
    if (frame === page.mainFrame()) navigations.push(frame.url())
  }
  page.on("framenavigated", onNavigate)
  const target = await newTitledDocument(page, "Verify Link Target", "Target text.")
  const lonely = await newTitledDocument(page, "Verify Link Lonely", "No link here.")
  const source = await newTitledDocument(page, "Verify Link Source", "See ")

  // 1. "[[" opens the picker, and Enter inserts the link.
  await page.keyboard.type("[[Verify Link Tar")
  const options = await page
    .waitForFunction(() => {
      const picker = document.querySelector(".x-link-picker")
      const found = [...document.querySelectorAll(".x-link-picker-option")].map((option) => option.textContent)
      return picker instanceof HTMLElement && !picker.hidden && found.length > 0 ? found : null
    }, null, { timeout: 5000 })
    .then(
      (handle) => handle.jsonValue(),
      () => null,
    )
  await page.keyboard.press("Enter")
  await page.keyboard.type("for the plan.")
  const inserted = await readDocumentLinks(page)
  addResult(
    rows,
    "Document links: typing [[ opens the document picker, and Enter inserts a link with the title as its text and x-editor://doc/<id> as its address",
    JSON.stringify(options) === JSON.stringify(["Verify Link Target"]) && inserted.length === 1 && inserted[0].text === "Verify Link Target" && inserted[0].href === `x-editor://doc/${target}`,
    `picker rows=${JSON.stringify(options)}, links=${JSON.stringify(inserted)}, target room="${target}"`,
  )

  // 2. Unit 28A: a plain click puts the caret in the link text and opens
  // nothing. Cmd+click (Ctrl+click) opens the document in this window.
  await page.locator("#editor-root a.x-doc-link").first().click()
  await new Promise((resolve) => setTimeout(resolve, 500))
  const roomAfterPlainClick = await currentRoom(page)
  const caretInLink = await page.evaluate(() => {
    const selection = window.getSelection()
    return selection !== null && selection.isCollapsed && selection.anchorNode?.parentElement?.closest("a.x-doc-link") !== null
  })
  const openButton = await page.evaluate(() => {
    const button = document.querySelector(".x-link-open")
    return button instanceof HTMLElement && !button.hidden ? button.textContent : null
  })
  // An older build opened the link on a plain click. The row then fails,
  // and the next rows start from the source again.
  if (roomAfterPlainClick !== source) await reopenRoom(page, source)
  const hint = await page.locator("#editor-root a.x-doc-link").first().getAttribute("title", { timeout: 5000 }).catch(() => null)
  addResult(
    rows,
    `Document links: a plain click on a link puts the caret in the link text, opens nothing, and shows an Open button; the tooltip says "${MOD_KEY === "Meta" ? "Cmd" : "Ctrl"}+click to open"`,
    roomAfterPlainClick === source && caretInLink && openButton === "Open" && hint === `${MOD_KEY === "Meta" ? "Cmd" : "Ctrl"}+click to open`,
    `room after the click="${roomAfterPlainClick}" (source "${source}"), caret in the link=${caretInLink}, button=${JSON.stringify(openButton)}, tooltip=${JSON.stringify(hint)}`,
  )
  const navigationsBefore = navigations.length
  const opened = await clickFirstDocumentLink(page, target)
  const windows = page.context().pages().length
  const leftPage = navigations.slice(navigationsBefore).some((url) => !url.includes("index.html") && !url.startsWith("http://localhost"))
  addResult(
    rows,
    `Document links: ${MOD_KEY === "Meta" ? "Cmd" : "Ctrl"}+click on the link opens the linked document in the same window, with no navigation and no new window`,
    opened && !leftPage && windows === 1,
    `opened the target=${opened}, room="${await currentRoom(page)}", page addresses=${JSON.stringify(navigations.slice(navigationsBefore))}, windows=${windows}`,
  )

  // 3. The "Linked from" panel of the target.
  const panel = await page
    .waitForFunction(() => {
      const rows = [...document.querySelectorAll(".x-backlinks-row")]
      const shown = !document.querySelector(".x-backlinks")?.hidden
      return shown && rows.length > 0 ? rows.map((row) => row.textContent) : null
    }, null, { timeout: 5000 })
    .then(
      () => readLinkedFromPanel(page),
      () => readLinkedFromPanel(page),
    )
  addResult(
    rows,
    'Document links: the target shows the "Linked from" panel with the title of the linking document and the text around the link',
    panel.shown && panel.rows.length === 1 && panel.rows[0].title === "Verify Link Source" && panel.rows[0].snippet.includes("See Verify Link Target for the plan."),
    JSON.stringify(panel),
  )

  // 4. A rename of the target and a reload.
  await page.locator(".x-title-input").fill("Verify Link Renamed")
  await page.locator(".x-title-input").press("Enter")
  await reopenRoom(page, source)
  await page.reload()
  await page.locator("#editor-root .milkdown").first().waitFor({ timeout: WINDOW_READY_TIMEOUT_MS })
  await waitForAsync(async () => (await readDocumentLinks(page)).length > 0, SYNC_TIMEOUT_MS)
  const afterReload = await readDocumentLinks(page)
  const openedAfterReload = await clickFirstDocumentLink(page, target)
  const renamedTitle = await page.locator(".x-title-input").inputValue()
  addResult(
    rows,
    "Document links: the link survives a rename of the target and a reload of the window, and still opens the renamed document",
    afterReload[0]?.href === `x-editor://doc/${target}` && afterReload[0]?.text === "Verify Link Target" && openedAfterReload && renamedTitle === "Verify Link Renamed",
    `links after the reload=${JSON.stringify(afterReload)}, opened=${openedAfterReload}, title="${renamedTitle}"`,
  )

  // 5. The panel hides on a document with no link to it.
  await reopenRoom(page, lonely)
  await new Promise((resolve) => setTimeout(resolve, 300))
  const hiddenPanel = await readLinkedFromPanel(page)
  addResult(rows, 'Document links: the "Linked from" panel hides on a document that no document links to', !hiddenPanel.shown && hiddenPanel.rows.length === 0, JSON.stringify(hiddenPanel))

  // 6. Export Markdown writes the title as plain text. The check reads the
  // file from the Blob of the download, and stops the click of the download
  // link, so no save dialog opens.
  await reopenRoom(page, source)
  await page.evaluate(() => {
    const original = URL.createObjectURL.bind(URL)
    window.__xVerifyExport = null
    window.__xVerifyOriginals = { createObjectURL: URL.createObjectURL, click: HTMLAnchorElement.prototype.click }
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
  await page.keyboard.press(`${MOD_KEY}+s`)
  let exported = ""
  await waitForAsync(async () => {
    exported = (await page.evaluate(() => window.__xVerifyExport)) ?? ""
    return exported.length > 0
  }, 5000)
  await page.evaluate(() => {
    URL.createObjectURL = window.__xVerifyOriginals.createObjectURL
    HTMLAnchorElement.prototype.click = window.__xVerifyOriginals.click
  })
  addResult(
    rows,
    "Document links: Export Markdown writes the link as the title in plain text, with no x-editor:// address",
    exported.includes("See Verify Link Target for the plan.") && !exported.includes("x-editor:"),
    `export=${JSON.stringify(exported.trim())}`,
  )

  // 7. A deleted target: the broken style, and the message on a click.
  await reopenRoom(page, target)
  await runPaletteCommand(page, "Delete this document")
  await page.locator(".x-undo-toast-dismiss").click({ timeout: 5000 }).catch(() => {})
  await reopenRoom(page, source)
  await waitForAsync(async () => (await readDocumentLinks(page))[0]?.broken === true, 5000)
  const broken = await readDocumentLinks(page)
  const roomBefore = await currentRoom(page)
  await page.locator("#editor-root a.x-doc-link").first().click({ modifiers: [MOD_KEY] })
  let alertText = ""
  await waitForAsync(async () => {
    alertText = await page.evaluate(() => {
      const alert = document.querySelector(".x-app-alert")
      return alert instanceof HTMLElement && !alert.hidden ? (alert.querySelector(".x-app-alert-text")?.textContent ?? "") : ""
    })
    return alertText.length > 0
  }, 5000)
  addResult(
    rows,
    "Document links: a link to a deleted document shows the broken style, and a Cmd+click (Ctrl+click) shows that the document was deleted and stays on the page",
    broken[0]?.broken === true && broken[0].decoration.includes("line-through") && alertText.startsWith("This link goes to a document that was deleted.") && (await currentRoom(page)) === roomBefore,
    `links=${JSON.stringify(broken)}, alert="${alertText}", room="${await currentRoom(page)}"`,
  )
  await page.locator(".x-app-alert-dismiss").click().catch(() => {})

  // 8. A trash restore makes a new id, and the old link opens it.
  const inHubTrash = await waitForAsync(async () => (await readHubTrash(hub)).some((item) => item.room === target), SYNC_TIMEOUT_MS)
  await page.locator(".x-sidebar-trash-button").click()
  const row = page.locator(".x-trash-item", { hasText: "Verify Link Renamed" }).first()
  let restoredRoom = null
  if (await row.waitFor({ timeout: SYNC_TIMEOUT_MS }).then(() => true, () => false)) {
    await row.getByRole("button", { name: "Restore Verify Link Renamed", exact: true }).click()
    await waitForAsync(async () => {
      const room = await currentRoom(page)
      if (room !== source && room !== target) restoredRoom = room
      return restoredRoom !== null
    }, SYNC_TIMEOUT_MS)
  }
  if (await page.locator(".x-trash-backdrop").isVisible()) await page.keyboard.press("Escape")
  await reopenRoom(page, source)
  await waitForAsync(async () => (await readDocumentLinks(page))[0]?.broken === false, 5000)
  const whole = await readDocumentLinks(page)
  const openedRestored = restoredRoom !== null && (await clickFirstDocumentLink(page, restoredRoom))
  addResult(
    rows,
    "Document links: after a trash restore, which gives the document a new id, the old link is whole again and opens the restored document",
    inHubTrash && restoredRoom !== null && whole[0]?.broken === false && openedRestored,
    `in the hub trash=${inHubTrash}, restored room="${restoredRoom}" (old "${target}"), links=${JSON.stringify(whole)}, opened=${openedRestored}`,
  )
  page.off("framenavigated", onNavigate)
  await reopenRoom(page, startRoom)
}

// Unit 25A: a delete while the hub is away waits in the queue of the page,
// stays there across a reload, and reaches the hub trash when the hub is
// back. The row stops the test hub, deletes, reloads the window, and starts
// the hub again on the same port and data folder.
async function runOfflineDeleteCheck(rows, page, hub) {
  const label = "Delete while the hub is away: the queued delete survives a reload, and the room reaches the hub trash when the hub is back"
  const title = "Verify Offline Delete"
  const synced = await waitForConnectionLabel(page, "Synced", SYNC_TIMEOUT_MS)
  const startRoom = await currentRoom(page)
  await page.getByRole("button", { name: "New document", exact: true }).click()
  await waitForRoomChange(page, startRoom)
  const room = await currentRoom(page)
  await page.locator("#editor-root .milkdown").first().waitFor({ timeout: WINDOW_READY_TIMEOUT_MS })
  const field = page.locator(".x-title-input")
  await field.click()
  await field.fill(title)
  await field.press("Enter")
  await page.keyboard.type("Text of a document deleted while the hub is away")
  const roomFile = path.join(hub.dataDir, `${encodeURIComponent(room ?? "")}.ybin`)
  const fileCreated = await waitForCondition(() => existsSync(roomFile), SYNC_TIMEOUT_MS)
  // The index must hold the title on the hub before it stops.
  await new Promise((resolve) => setTimeout(resolve, 1500))

  await stopHubProcess(hub.child)
  await rowMenuClick(page, openRow(page), "delete")
  await page.locator(".x-undo-toast-dismiss").click({ timeout: 5000 }).catch(() => {})
  await new Promise((resolve) => setTimeout(resolve, 500))
  const queuedBefore = (await readQueuedHubDeletes(page)).includes(room)
  await page.reload()
  await page.locator("#editor-root .milkdown").first().waitFor({ timeout: WINDOW_READY_TIMEOUT_MS })
  const queuedAfterReload = (await readQueuedHubDeletes(page)).includes(room)
  const fileWhileAway = existsSync(roomFile)

  await restartTestHub(hub)
  let syncedAgain = await waitForConnectionLabel(page, "Synced", SYNC_TIMEOUT_MS)
  if (!syncedAgain) {
    await openConnectionSettings(page)
    await page.getByRole("button", { name: "Retry now", exact: true }).click({ timeout: 5000 }).catch(() => {})
    syncedAgain = await waitForConnectionLabel(page, "Synced", SYNC_TIMEOUT_MS)
    await closeSettings(page)
  }
  const inTrash = await waitForAsync(async () => (await readHubTrash(hub)).some((item) => item.room === room && item.title === title), SYNC_TIMEOUT_MS)
  const fileGone = await waitForCondition(() => !existsSync(roomFile), SYNC_TIMEOUT_MS)
  const queueEmpty = await waitForAsync(async () => !(await readQueuedHubDeletes(page)).includes(room), SYNC_TIMEOUT_MS)
  addResult(
    rows,
    label,
    synced && fileCreated && queuedBefore && queuedAfterReload && fileWhileAway && syncedAgain && inTrash && fileGone && queueEmpty,
    `synced=${synced}, room="${room}", hub room file existed=${fileCreated}, queued while the hub was away=${queuedBefore}, still queued after a reload=${queuedAfterReload}, hub room file kept while away=${fileWhileAway}, synced after the hub came back=${syncedAgain}, hub trash has the room with its title=${inTrash}, hub room file gone=${fileGone}, queue empty after=${queueEmpty}`,
  )
  await reopenRoom(page, startRoom)
}

// Unit 24C, S1: `TYPING_IDLE_MS` in
// `packages/editor/src/offline/replication-queue.ts`.
const TYPING_IDLE_MS = 3000

// Unit 24C, S1: the offline line below the document list
// (`packages/editor/src/offline/offline-status.ts`).
function readOfflineLine(page) {
  return page.evaluate(() => {
    const element = document.querySelector(".x-sidebar-offline")
    if (!element) return null
    const data = element.dataset
    return { text: element.textContent, state: data.state, available: Number(data.available), total: Number(data.total), pending: Number(data.pending) }
  })
}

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

// Tells whether a row of the local IndexedDB copy of `room` holds `word`.
// A Yjs update stores text as UTF-8, so an ASCII word is in the bytes.
function localCopyHolds(page, room, word) {
  return page.evaluate(
    async ({ name, word }) => {
      const names = (await indexedDB.databases()).map((entry) => entry.name)
      if (!names.includes(name)) return { exists: false, holds: false }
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
      return { exists: true, holds: rows.some((row) => decoder.decode(row).includes(word)) }
    },
    { name: `x-editor:${room}`, word },
  )
}

// Unit 24C, S1 and O1: the offline copy of every document, and the
// full-text search of quick open. A second client
// (`scripts/lib/remote-documents.mjs`) writes documents to the test hub, the
// way another machine does. The page records each WebSocket it opens, so a
// row can prove which rooms the queue opened, and when.
async function runOfflineCopyChecks(rows, page, hub) {
  const createdLabel = "Offline copy: a document that another client created on the hub becomes available offline here, with no open"
  const searchLabel = "Quick open: finds a word that is only in the text of a document that this machine never opened, and selects it"
  const pauseLabel = "Offline copy: the queue opens no room while the user types, and goes on after 3 s with no key"
  const removedLabel = "Offline copy: a removed document is not replicated, and its room is not recreated on the hub"
  const sockets = []
  const onSocket = (socket) => sockets.push({ room: decodeURIComponent(new URL(socket.url()).pathname.slice(1)), at: Date.now() })
  page.on("websocket", onSocket)
  const socketsTo = (room) => sockets.filter((entry) => entry.room === room)
  const startRoom = await currentRoom(page)
  try {
    const synced = await waitForConnectionLabel(page, "Synced", SYNC_TIMEOUT_MS)
    const suffix = Math.random().toString(36).slice(2, 8)
    const target = { id: crypto.randomUUID(), title: `Verify Offline Target ${suffix}`, word: `zephyrquartz${suffix}` }
    await createRemoteDocuments(hub.hubUrl, [{ id: target.id, title: target.title, paragraphs: ["First paragraph.", `The hidden word is ${target.word} here.`] }])
    const available = await waitForAllAvailable(page, 2, SYNC_TIMEOUT_MS)
    const line = await readOfflineLine(page)
    const local = await localCopyHolds(page, target.id, target.word)
    const roomUnchanged = (await currentRoom(page)) === startRoom
    addResult(
      rows,
      createdLabel,
      synced && available && local.holds && roomUnchanged && socketsTo(target.id).length >= 1,
      `synced=${synced}, line="${line?.text}" (${line?.available}/${line?.total}, pending ${line?.pending}), local copy exists=${local.exists}, holds the word=${local.holds}, open room unchanged=${roomUnchanged}, room sockets of the queue=${socketsTo(target.id).length}`,
    )

    await page.keyboard.press(`${MOD_KEY}+p`)
    await page.locator(".x-palette-backdrop:not([hidden])").waitFor({ timeout: 5000 }).catch(() => {})
    await page.keyboard.type(target.word)
    const found = await page.locator(".x-palette-option").evaluateAll((options) =>
      options.map((option) => ({
        label: option.querySelector(".x-palette-option-label")?.textContent ?? "",
        mark: option.querySelector(".x-palette-option-snippet mark")?.textContent ?? null,
      })),
    )
    await page.keyboard.press("Enter")
    const opened = await page
      .waitForFunction((room) => new URL(location.href).searchParams.get("room") === room, target.id, { timeout: SYNC_TIMEOUT_MS })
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
    if (await page.locator(".x-palette-backdrop").isVisible()) await page.keyboard.press("Escape")
    addResult(
      rows,
      searchLabel,
      found.length === 1 && found[0]?.label === target.title && found[0]?.mark === target.word && opened && selected,
      `rows for "${target.word}"=${JSON.stringify(found)}, opened the document=${opened}, selection is the word=${selected}`,
    )

    // Typing in a new document. Two documents arrive while the keys go on,
    // and the other client deletes one of them while it waits.
    const beforeNew = await currentRoom(page)
    await page.getByRole("button", { name: "New document", exact: true }).click()
    await waitForRoomChange(page, beforeNew)
    await page.locator("#editor-root .milkdown [contenteditable='true']").first().click()
    const kept = { id: crypto.randomUUID(), title: `Verify Kept While Typing ${suffix}` }
    const removed = { id: crypto.randomUUID(), title: `Verify Removed While Waiting ${suffix}` }
    const typing = page.keyboard.type("typing keeps the queue paused ".repeat(2), { delay: 100 })
    await new Promise((resolve) => setTimeout(resolve, 800))
    await createRemoteDocuments(hub.hubUrl, [
      { id: kept.id, title: kept.title, paragraphs: ["kept text"] },
      { id: removed.id, title: removed.title, paragraphs: ["removed text"] },
    ])
    const listed = await page
      .waitForFunction((ids) => ids.every((id) => document.querySelector(`.x-sidebar-item[data-document-id="${id}"]`)), [kept.id, removed.id], { timeout: SYNC_TIMEOUT_MS })
      .then(
        () => true,
        () => false,
      )
    const whileTyping = await readOfflineLine(page)
    const socketsWhileTyping = socketsTo(kept.id).length + socketsTo(removed.id).length
    await deleteRemoteDocument(hub.hubUrl, removed.id, removed.title)
    const leftList = await page
      .waitForFunction((id) => !document.querySelector(`.x-sidebar-item[data-document-id="${id}"]`), removed.id, { timeout: SYNC_TIMEOUT_MS })
      .then(
        () => true,
        () => false,
      )
    await typing
    const typingEnd = Date.now()
    const drained = await waitForAllAvailable(page, 3, TYPING_IDLE_MS + SYNC_TIMEOUT_MS)
    const keptSocket = socketsTo(kept.id)[0]
    const resumeDelay = keptSocket ? keptSocket.at - typingEnd : null
    addResult(
      rows,
      pauseLabel,
      listed && whileTyping?.state === "paused" && whileTyping.pending >= 1 && socketsWhileTyping === 0 && drained && resumeDelay !== null && resumeDelay >= TYPING_IDLE_MS - 1000,
      `both rows listed=${listed}, line while typing=${JSON.stringify(whileTyping)}, room sockets while typing=${socketsWhileTyping}, all available after=${drained}, first socket of the kept document ${resumeDelay} ms after the last key (idle time ${TYPING_IDLE_MS} ms)`,
    )

    // Longer than the save debounce of the hub (1000 ms).
    await new Promise((resolve) => setTimeout(resolve, 1500))
    const trashItems = (await readHubTrash(hub)).filter((item) => item.room === removed.id).length
    const roomFile = existsSync(path.join(hub.dataDir, `${encodeURIComponent(removed.id)}.ybin`))
    const localCopy = await page.evaluate(async (name) => (await indexedDB.databases()).some((entry) => entry.name === name), `x-editor:${removed.id}`)
    addResult(
      rows,
      removedLabel,
      leftList && socketsTo(removed.id).length === 0 && !roomFile && !localCopy && trashItems === 1,
      `left the list=${leftList}, room sockets=${socketsTo(removed.id).length}, hub room file after 1.5 s=${roomFile}, local copy=${localCopy}, hub trash items of the room=${trashItems}`,
    )
  } finally {
    page.off("websocket", onSocket)
    if (await page.locator(".x-palette-backdrop").isVisible()) await page.keyboard.press("Escape")
    await reopenRoom(page, startRoom)
  }
}

// The later checks type after text in the document that was open before
// the trash check, so this opens that document again.
// Unit 30D: the life of the Electron processes of this run: an exit of a
// main process with its code or signal, a close or a crash of the page, and
// the last lines of the main process output before an exit. Run 4 of 7 in
// 30C stopped with "Target page, context or browser has been closed" at the
// end of the open file rows, and the report could not tell an app that
// quit or crashed from a window that closed.
const appLife = []
function noteAppLife(text) {
  appLife.push(`${new Date().toISOString()} ${text}`)
}

// Unit 34A: the main process also reports its own events, and the log prints
// them with the rest only after a FATAL, so a run that passes stays quiet.
// The main process writes one tagged line for each event, and the app
// `console` event of Playwright gives the line here. The same line goes to
// the output of the main process, which the exit event above keeps.
const APP_LIFE_TAG = "[verify-app-life] "

function watchAppLife(electronApp, name) {
  const child = electronApp.process()
  const tail = []
  const keep = (chunk) => {
    tail.push(...String(chunk).split("\n").filter((line) => line.trim().length > 0))
    tail.splice(0, Math.max(0, tail.length - 8))
  }
  child.stdout?.on("data", keep)
  child.stderr?.on("data", keep)
  child.on("exit", (code, signal) => noteAppLife(`${name}: the main process exited, code ${code}, signal ${signal}, last output ${JSON.stringify(tail.join(" / ").slice(-600))}`))
  electronApp.on("close", () => noteAppLife(`${name}: the Electron app closed`))
  electronApp.on("console", (message) => {
    const text = message.text()
    if (text.startsWith(APP_LIFE_TAG)) noteAppLife(`${name}: main process: ${text.slice(APP_LIFE_TAG.length)}`)
  })
  electronApp
    .evaluate(({ app, BrowserWindow }, tag) => {
      const watchWindow = (win) => {
        const id = win.id
        win.on("closed", () => console.log(`${tag}window ${id} closed`))
      }
      app.on("render-process-gone", (_event, contents, details) => console.log(`${tag}render process gone, reason ${details.reason}, exit code ${details.exitCode}, url ${contents.getURL()}`))
      app.on("browser-window-created", (_event, win) => watchWindow(win))
      for (const win of BrowserWindow.getAllWindows()) watchWindow(win)
    }, APP_LIFE_TAG)
    .catch((error) => noteAppLife(`${name}: the events of the main process are not watched: ${String(error).split("\n")[0]}`))
}

// Unit 34A: when the page closes during the click or the wait, the app life
// log gets the room, the address of the page, and the error, before the
// error goes on. The log prints after a FATAL only.
// Unit 34C-2: once in 2 runs the click waited 30 s because the row was "not
// visible". The step now waits 5 s for a visible row. If the row stays
// hidden, the app life log gets one line with the page state at that moment.
// Unit 38D: the cause of the hidden row is not proved, and no log with the
// evidence line of unit 34C-2 exists. The step now does what a user does
// when a row is not on the screen, at most 3 times: it opens a sidebar that
// is collapsed, and it unfolds the group section that holds the row. It
// clicks the row only when the row is visible. Then it waits until the page
// shows the wanted room, and clicks the row again when the room did not
// change (the list builds its rows again on each change of the index, so a
// click can hit a row that left the page). A row that stays hidden, or a
// room that does not open, fails the step with the evidence.
const REOPEN_ROW_VISIBLE_MS = 5000
const REOPEN_TRIES = 3
const REOPEN_ROOM_MS = 5000

async function hiddenRowEvidence(page, room) {
  return page
    .evaluate((id) => {
      const row = document.querySelector(`.x-sidebar-item[data-document-id="${id}"]`)
      let hiddenParent = "none"
      for (let node = row; node instanceof HTMLElement; node = node.parentElement) {
        if (node.hidden || getComputedStyle(node).display === "none") {
          const group = node.closest("[data-group-id]")?.getAttribute("data-group-id") ?? ""
          hiddenParent = `${node.tagName.toLowerCase()}.${[...node.classList].join(".")} hidden=${node.hidden} group=${group}`
          break
        }
      }
      const box = row?.getBoundingClientRect()
      return [
        `row ${row ? "found" : "missing"}`,
        `hidden parent ${hiddenParent}`,
        `sidebar collapsed ${document.querySelector("#sidebar-root")?.classList.contains("is-collapsed") ?? "no sidebar"}`,
        `focus mode ${document.body.classList.contains("x-focus-mode")}`,
        `row box ${box ? `${Math.round(box.x)},${Math.round(box.y)} ${Math.round(box.width)}x${Math.round(box.height)}` : "none"}`,
        `innerWidth ${window.innerWidth}`,
        `visibility ${document.visibilityState}`,
        `window bounds ${window.screenX},${window.screenY} ${window.outerWidth}x${window.outerHeight}`,
      ].join(", ")
    }, room)
    .catch((error) => `no page state: ${String(error).split("\n")[0]}`)
}

// Unit 38D: the clicks of a user that bring a hidden row back. It returns
// the list of what it did, and an empty list when nothing hides the row.
async function revealRow(page, room) {
  return page
    .evaluate((id) => {
      const did = []
      if (document.body.classList.contains("x-focus-mode")) {
        document.querySelector(".x-focus-mode-exit")?.click()
        did.push("left focus mode")
      }
      const sidebar = document.querySelector(".x-sidebar") ?? document.querySelector("#sidebar-root")
      if (sidebar?.classList.contains("is-collapsed")) {
        sidebar.querySelector(".x-sidebar-collapse-button")?.click()
        did.push("opened the collapsed sidebar")
      }
      const row = document.querySelector(`.x-sidebar-item[data-document-id="${id}"]`)
      const section = row?.closest(".x-sidebar-section.is-folded")
      if (section) {
        section.querySelector(".x-sidebar-section-toggle")?.click()
        did.push(`unfolded the section ${section.getAttribute("data-section-key") ?? "?"}`)
      }
      return did
    }, room)
    .catch((error) => [`no page state: ${String(error).split("\n")[0]}`])
}

async function reopenRoom(page, room) {
  if (!room || (await currentRoom(page)) === room) return
  try {
    const title = page.locator(`.x-sidebar-item[data-document-id="${room}"] .x-sidebar-item-title`)
    for (let attempt = 1; ; attempt += 1) {
      const visible = await title.waitFor({ state: "visible", timeout: REOPEN_ROW_VISIBLE_MS }).then(
        () => true,
        () => false,
      )
      if (!visible) {
        noteAppLife(`reopenRoom(${room}): the row is not visible after ${REOPEN_ROW_VISIBLE_MS} ms (try ${attempt} of ${REOPEN_TRIES}): ${await hiddenRowEvidence(page, room)}`)
        const did = await revealRow(page, room)
        noteAppLife(`reopenRoom(${room}): clicks to show the row: ${did.length > 0 ? did.join(", ") : "none needed"}`)
        if (attempt >= REOPEN_TRIES) throw new Error(`reopenRoom: the row of room ${room} stayed hidden after ${REOPEN_TRIES} tries`)
        continue
      }
      await title.click({ timeout: REOPEN_ROW_VISIBLE_MS }).catch((error) => noteAppLife(`reopenRoom(${room}): click ${attempt} failed: ${String(error).split("\n")[0]}`))
      const opened = await page
        .waitForFunction((want) => new URL(location.href).searchParams.get("room") === want, room, { timeout: REOPEN_ROOM_MS })
        .then(
          () => true,
          () => false,
        )
      if (opened) break
      noteAppLife(`reopenRoom(${room}): the page still shows room ${await currentRoom(page)} after click ${attempt} of ${REOPEN_TRIES}`)
      if (attempt >= REOPEN_TRIES) throw new Error(`reopenRoom: the page did not open room ${room} after ${REOPEN_TRIES} clicks`)
    }
    await page.locator("#editor-root .milkdown").first().waitFor({ timeout: WINDOW_READY_TIMEOUT_MS })
  } catch (error) {
    noteAppLife(`reopenRoom(${room}) failed, page url ${page.url()}, page closed ${page.isClosed()}: ${String(error).split("\n")[0]}`)
    throw error
  }
}

// Round 19, I1: `Mod-Shift-p` opens the palette, a typed filter narrows
// it, and Enter runs a formatting command against the editor. The check
// types a marker after the command and looks for it inside `<strong>`.
async function runCommandPaletteCheck(rows, page) {
  await openFreshParagraphAfter(page, "Outline Check Heading Two")
  await page.keyboard.press(`${MOD_KEY}+Shift+p`)
  const opened = await page
    .locator(".x-palette-backdrop:not([hidden])")
    .waitFor({ timeout: 5000 })
    .then(
      () => true,
      () => false,
    )
  await page.keyboard.type("bold")
  const filteredRows = await page.locator(".x-palette-option-label").allTextContents()
  await page.keyboard.press("Enter")
  const closed = await page.locator(".x-palette-backdrop").isHidden()
  const focusInEditor = await page.evaluate(() => document.activeElement?.classList.contains("ProseMirror") ?? false)
  await page.keyboard.type("PaletteBoldMarker")
  const boldTexts = await page.locator("#editor-root .ProseMirror strong").allTextContents()

  addResult(
    rows,
    "Command palette: Mod-Shift-p opens it, the filter finds Bold, Enter runs it",
    opened && filteredRows.length === 1 && filteredRows[0] === "Bold" && closed && focusInEditor && boldTexts.includes("PaletteBoldMarker"),
    `opened=${opened}, rows for "bold"=${JSON.stringify(filteredRows)}, closed after Enter=${closed}, focus back in editor=${focusInEditor}, <strong> texts=${JSON.stringify(boldTexts)}`,
  )
}

function describeActiveElement(page) {
  return page.evaluate(() => {
    const active = document.activeElement
    return active ? `${active.tagName.toLowerCase()}.${String(active.className).trim().split(/\s+/).join(".")}` : "(none)"
  })
}

// Round 20, C1 item 1: the Electron renderer throws "prompt() is not
// supported." for `window.prompt`, so rename edits the title in place.
// This renames the open document through the inline field and Enter, and
// fails if any native dialog opens on the way.
async function runInlineRenameCheck(rows, page) {
  const newTitle = "Verify Desktop Rename"
  const dialogs = []
  const onDialog = (dialog) => {
    dialogs.push(dialog.type())
    void dialog.dismiss()
  }
  page.on("dialog", onDialog)
  const titleBefore = (await page.locator(".x-sidebar-item.is-current .x-sidebar-item-title").textContent()) ?? ""
  await rowMenuClick(page, openRow(page), "rename")
  const field = page.locator(".x-sidebar-rename-input")
  const fieldShown = await field.waitFor({ timeout: 5000 }).then(
    () => true,
    () => false,
  )
  const focusInField = (await describeActiveElement(page)).includes("x-sidebar-rename-input")
  // The field opens with the old title selected, so typing replaces it.
  await page.keyboard.type(newTitle)
  await page.keyboard.press("Enter")
  const renamed = await page
    .waitForFunction((title) => document.querySelector(".x-sidebar-item.is-current .x-sidebar-item-title")?.textContent === title, newTitle, {
      timeout: 5000,
    })
    .then(
      () => true,
      () => false,
    )
  page.off("dialog", onDialog)
  addResult(
    rows,
    "Inline rename: the sidebar field saves a new title on Enter, with no native dialog",
    fieldShown && focusInField && renamed && dialogs.length === 0,
    `title before="${titleBefore}", field shown=${fieldShown}, focus in field=${focusInField}, renamed to "${newTitle}"=${renamed}, native dialogs=${JSON.stringify(dialogs)}`,
  )
}

// Round 22, title above the editor. The sidebar rename that
// `runInlineRenameCheck` just saved must show in the title field. A new
// title typed in the field and saved with Enter must show in the sidebar and
// in the window title, and Enter must move the caret into the document.
async function runTitleFieldCheck(rows, page, electronApp) {
  const label = "Title field: a sidebar rename shows in the field, and a field edit updates the sidebar and the window title"
  const field = page.locator(".x-title-input")
  const fromSidebar = await page
    .waitForFunction(() => document.querySelector(".x-title-input")?.value === "Verify Desktop Rename", null, { timeout: 5000 })
    .then(
      () => true,
      () => false,
    )
  const newTitle = "Verify Desktop Title Field"
  // Round 22 (Unit 22D): the top-level blocks of the document, to see what
  // Enter in the title adds.
  const readBlocks = () =>
    page.evaluate(() =>
      [...(document.querySelector("#editor-root .ProseMirror")?.children ?? [])]
        .filter((child) => !child.matches(".prosemirror-virtual-cursor, .ProseMirror-widget, .ProseMirror-gapcursor"))
        .map((child) => (child.matches(".milkdown-code-block") ? "code" : `${child.tagName.toLowerCase()}${child.textContent === "" ? ":empty" : ""}`)),
    )
  const blocksBefore = await readBlocks()
  await field.click()
  await page.keyboard.press(`${MOD_KEY}+a`)
  await page.keyboard.type(newTitle)
  const sidebarBeforeEnter = (await page.locator(".x-sidebar-item.is-current .x-sidebar-item-title").textContent()) ?? ""
  await page.keyboard.press("Enter")
  const sidebarUpdated = await page
    .waitForFunction((title) => document.querySelector(".x-sidebar-item.is-current .x-sidebar-item-title")?.textContent === title, newTitle, {
      timeout: 5000,
    })
    .then(
      () => true,
      () => false,
    )
  const focusAfter = await describeActiveElement(page)
  // The first block of this document is the code block of `runChecks`.
  // Round 22 (Unit 22D): Enter adds an empty paragraph before it and puts
  // the caret there, not into the CodeMirror editor of the code block.
  const focusInDocument = await page.evaluate(() => document.activeElement?.closest("#editor-root") !== null && document.activeElement !== null)
  const caret = await page.evaluate(() => {
    const selection = window.getSelection()
    const anchor = selection?.anchorNode instanceof Element ? selection.anchorNode : selection?.anchorNode?.parentElement
    const view = document.querySelector("#editor-root .ProseMirror")
    return {
      focusIsDocument: document.activeElement === view,
      inCodeBlock: document.activeElement?.closest(".milkdown-code-block") !== null,
      caretInFirstBlock: anchor !== null && anchor !== undefined && view?.firstElementChild !== null && (anchor.closest("#editor-root .ProseMirror > *") === [...view.children].find((child) => !child.matches(".prosemirror-virtual-cursor, .ProseMirror-widget, .ProseMirror-gapcursor"))),
    }
  })
  const blocksAfter = await readBlocks()
  // A second Enter in the title adds nothing, because the document now
  // starts with a paragraph.
  await field.click()
  await page.keyboard.press("Enter")
  const blocksAfterSecond = await readBlocks()
  addResult(
    rows,
    "Title field: Enter with a leading code block puts the caret in one new empty paragraph before the code block, and a second Enter adds nothing",
    blocksBefore[0] === "code" &&
      blocksAfter.length === blocksBefore.length + 1 &&
      blocksAfter[0] === "p:empty" &&
      blocksAfter[1] === "code" &&
      caret.focusIsDocument &&
      !caret.inCodeBlock &&
      caret.caretInFirstBlock &&
      blocksAfterSecond.length === blocksAfter.length,
    `blocks before=${JSON.stringify(blocksBefore.slice(0, 4))} (${blocksBefore.length}), after Enter=${JSON.stringify(blocksAfter.slice(0, 4))} (${blocksAfter.length}), after a second Enter=${blocksAfterSecond.length}, caret=${JSON.stringify(caret)}`,
  )
  const pageTitle = await page.title()
  const windowTitle = await electronApp.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.getTitle() ?? "(no window)")
  addResult(
    rows,
    label,
    fromSidebar && sidebarBeforeEnter !== newTitle && sidebarUpdated && focusInDocument && windowTitle === `${newTitle} - x-editor`,
    `field showed the sidebar rename=${fromSidebar}, sidebar before Enter="${sidebarBeforeEnter}" (no save per key), sidebar after Enter="${newTitle}"=${sidebarUpdated}, focus after Enter="${focusAfter}", document.title="${pageTitle}", window title="${windowTitle}"`,
  )
}

// Unit 23A, the my-mini flake of the inline rename check. A focus loss of
// the web page while the rename field was open saved the text typed so far
// and closed the field. Chromium then moved the focus to a sidebar button,
// and the next typed space clicked it. `BrowserWindow.blur()` makes the same
// focus loss at a known moment. The field must take the focus back, keep
// the text, and save the whole title on Enter.
async function runRenameFocusLossCheck(rows, page, electronApp) {
  const label = "Inline rename: a focus loss of the window in the middle of typing keeps the field, its text, and its focus"
  const firstPart = "Focus Loss"
  const newTitle = `${firstPart} Rename Check`
  await rowMenuClick(page, openRow(page), "rename")
  const field = page.locator(".x-sidebar-rename-input")
  const fieldShown = await field.waitFor({ timeout: 5000 }).then(
    () => true,
    () => false,
  )
  await page.keyboard.type(firstPart)
  await electronApp.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.blur())
  // The field takes the focus back in the task after the blur.
  const focusBack = await page
    .waitForFunction(() => document.activeElement?.classList.contains("x-sidebar-rename-input") ?? false, null, { timeout: 5000 })
    .then(
      () => true,
      () => false,
    )
  const textKept = (await field.inputValue().catch(() => "(no field)")) === firstPart
  await electronApp.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.focus())
  await page.keyboard.type(newTitle.slice(firstPart.length))
  await page.keyboard.press("Enter")
  const renamed = await page
    .waitForFunction((title) => document.querySelector(".x-sidebar-item.is-current .x-sidebar-item-title")?.textContent === title, newTitle, {
      timeout: 5000,
    })
    .then(
      () => true,
      () => false,
    )
  const sidebarCollapsed = await page.evaluate(() => document.querySelector("#sidebar-root")?.classList.contains("is-collapsed") ?? false)
  const titleNow = (await page.locator(".x-sidebar-item.is-current .x-sidebar-item-title").textContent().catch(() => "(no title)")) ?? ""
  addResult(
    rows,
    label,
    fieldShown && focusBack && textKept && renamed && !sidebarCollapsed,
    `field shown=${fieldShown}, focus back in the field=${focusBack}, text kept="${firstPart}"=${textKept}, renamed to "${newTitle}"=${renamed} (title now "${titleNow}"), sidebar collapsed by a typed key=${sidebarCollapsed}`,
  )
}

// Unit 28B: the facts of the editable Markdown source (CodeMirror). WHY the
// internal `cmTile` link of CodeMirror 6.43 (`EditorView.findFromDOM` reads
// the same link): the DOM of CodeMirror draws an empty line as a `<br>`, so
// its text is not the Markdown. The lockfile pins the version.
function readSourceFacts(page) {
  return page.evaluate(() => {
    const content = document.querySelector(".x-source .cm-content")
    const view = content?.cmTile?.root?.view ?? content?.cmView?.rootView?.view ?? null
    if (!view) return null
    const head = view.state.selection.main.head
    const line = view.state.doc.lineAt(head)
    return { text: view.state.doc.toString(), headLine: line.text, headColumn: head - line.from, focused: view.hasFocus }
  })
}

// Unit 28B: the view mode of the page and what shows.
function readViewMode(page) {
  return page.evaluate(() => {
    const shown = (selector) => {
      const element = document.querySelector(selector)
      return element instanceof HTMLElement && getComputedStyle(element).display !== "none" && element.getBoundingClientRect().height > 0
    }
    const source = document.querySelector("#source-root")?.getBoundingClientRect()
    const column = document.querySelector("#editor-column")?.getBoundingClientRect()
    return {
      mode: document.querySelector("#document-row")?.getAttribute("data-view-mode") ?? null,
      checked: [...document.querySelectorAll(".x-view-switch [role=radio]")].filter((radio) => radio.getAttribute("aria-checked") === "true").map((radio) => radio.getAttribute("aria-label")),
      source: shown("#source-root"),
      editor: shown("#editor-root"),
      sourceLeftOfEditor: source !== undefined && column !== undefined && source.width > 0 && source.right <= column.left + 1,
    }
  })
}

// Unit 32B: the three characters before and after the caret of the editor.
function readEditorCaretAround(page) {
  return page.evaluate(() => {
    const dom = document.querySelector("#editor-root .ProseMirror")
    const selection = getSelection()
    const node = selection?.focusNode ?? null
    if (!dom || !node || !dom.contains(node)) return null
    const element = node.nodeType === Node.TEXT_NODE ? node.parentElement : node
    const owner = element?.closest("p, h1, h2, h3, li, td, th") ?? element
    const range = document.createRange()
    range.selectNodeContents(owner)
    range.setEnd(node, selection.focusOffset)
    const before = range.toString()
    const total = owner.textContent ?? ""
    return { beforeTail: before.slice(Math.max(0, before.length - 3)), afterHead: total.slice(before.length, before.length + 3) }
  })
}

async function waitForViewMode(page, mode) {
  let facts = null
  await waitForAsync(async () => {
    facts = await readViewMode(page)
    return facts.mode === mode
  }, 5000)
  return facts
}

async function waitForSourceText(page, check, timeoutMs = 8000) {
  let facts = null
  await waitForAsync(async () => {
    facts = await readSourceFacts(page)
    return facts !== null && check(facts.text)
  }, timeoutMs)
  return facts
}

// Unit 28B: the three view modes and the editable Markdown source, in the
// desktop app. The read-only source pane of round 22 is gone.
async function runViewModeChecks(rows, page, hub) {
  const room = await newTitledDocument(page, "Verify View Modes", "Alpha paragraph.")
  await page.keyboard.press("Enter")
  await page.keyboard.type("Beta paragraph.")
  await page.keyboard.press("Enter")
  await page.keyboard.type("Gamma paragraph.")
  const want = "Alpha paragraph.\n\nBeta paragraph.\n\nGamma paragraph."

  // 1. The toolbar switch.
  const start = await readViewMode(page)
  await page.getByRole("radio", { name: "Source" }).click()
  const source = await waitForViewMode(page, "source")
  const sourceText = await waitForSourceText(page, (text) => text.includes(want))
  await page.getByRole("radio", { name: "Side by side" }).click()
  const side = await waitForViewMode(page, "side")
  await page.getByRole("radio", { name: "Editor" }).click()
  const editorOnly = await waitForViewMode(page, "editor")
  addResult(
    rows,
    "View modes: the toolbar switch shows the editable source alone (Source), the source left of the editor (Side by side), and the editor alone (Editor)",
    start.mode === "editor" &&
      source?.source === true &&
      source?.editor === false &&
      JSON.stringify(source?.checked) === '["Source"]' &&
      sourceText?.text.includes(want) === true &&
      sourceText?.focused === true &&
      side?.source === true &&
      side?.editor === true &&
      side?.sourceLeftOfEditor === true &&
      editorOnly?.source === false &&
      editorOnly?.editor === true,
    `start=${JSON.stringify(start)}, source=${JSON.stringify(source)}, source text=${JSON.stringify(sourceText?.text ?? null)}, focus in the source=${sourceText?.focused}, side=${JSON.stringify(side)}, editor=${JSON.stringify(editorOnly)}`,
  )

  // 2. The palette commands.
  await runPaletteCommand(page, ">View: Source")
  const paletteSource = await waitForViewMode(page, "source")
  await runPaletteCommand(page, ">View: Side by side")
  const paletteSide = await waitForViewMode(page, "side")
  await runPaletteCommand(page, ">View: Editor")
  const paletteEditor = await waitForViewMode(page, "editor")
  addResult(
    rows,
    'View modes: the palette commands "View: Source", "View: Side by side", and "View: Editor" switch the mode',
    paletteSource?.mode === "source" && paletteSide?.mode === "side" && paletteEditor?.mode === "editor",
    `after each command: ${paletteSource?.mode}, ${paletteSide?.mode}, ${paletteEditor?.mode}`,
  )

  // 3. The key cycles the modes.
  await page.locator("#editor-root .milkdown [contenteditable='true']").first().click()
  await page.keyboard.press(`${MOD_KEY}+Shift+e`)
  const keySource = await waitForViewMode(page, "source")
  const keyFocus = await readSourceFacts(page)
  await page.keyboard.press(`${MOD_KEY}+Shift+e`)
  const keySide = await waitForViewMode(page, "side")
  // Unit 37A: the fourth mode, Web, comes after Side by side.
  await page.keyboard.press(`${MOD_KEY}+Shift+e`)
  const keyWeb = await waitForViewMode(page, "web")
  await page.keyboard.press(`${MOD_KEY}+Shift+e`)
  const keyEditor = await waitForViewMode(page, "editor")
  addResult(
    rows,
    "View modes: Mod-Shift-e cycles Editor, Source, Side by side, Web, and Editor again, and Source puts the focus in the source",
    keySource?.mode === "source" && keyFocus?.focused === true && keySide?.mode === "side" && keyWeb?.mode === "web" && keyEditor?.mode === "editor",
    `modes ${keySource?.mode}, ${keySide?.mode}, ${keyWeb?.mode}, ${keyEditor?.mode}, focus in the source=${keyFocus?.focused}`,
  )

  // 4. Typing Markdown in Source changes the document after the pause.
  await page.getByRole("radio", { name: "Source" }).click()
  await waitForViewMode(page, "source")
  await page.locator(".x-source .cm-content").click()
  await page.keyboard.press(`${MOD_KEY}+End`)
  await page.keyboard.press("Enter")
  await page.keyboard.press("Enter")
  await page.keyboard.type("## Desktop heading")
  const typedAt = Date.now()
  await new Promise((resolve) => setTimeout(resolve, 150))
  const earlyHeading = await page.locator("#editor-root .ProseMirror h2").count()
  let headingAfter = null
  await waitForAsync(async () => {
    if ((await page.locator("#editor-root .ProseMirror h2", { hasText: "Desktop heading" }).count()) === 0) return false
    headingAfter = Date.now() - typedAt
    return true
  }, 8000)
  addResult(
    rows,
    "View modes: Markdown typed in Source goes into the document after the pause (600 ms), not while the user types",
    earlyHeading === 0 && headingAfter !== null && headingAfter >= 550,
    `level-2 headings after 150 ms=${earlyHeading}, the heading in the document after ${headingAfter} ms`,
  )

  // 5. Unit 32B: no rewrite while the caret is in the source. The document
  // takes the typed text after the pause, and the source keeps it as typed.
  await page.keyboard.press("Enter")
  await page.keyboard.press("Enter")
  await page.keyboard.type("+   desktop item")
  const listedEarly = await waitForAsync(async () => (await page.locator("#editor-root .ProseMirror li", { hasText: "desktop item" }).count()) > 0, 8000)
  await new Promise((resolve) => setTimeout(resolve, 900))
  const held = await readSourceFacts(page)
  await page.keyboard.type(" more")
  const continued = await waitForSourceText(page, (text) => text.includes("+   desktop item more"))
  const listed = await waitForAsync(async () => (await page.locator("#editor-root .ProseMirror li", { hasText: "desktop item more" }).count()) > 0, 8000)
  addResult(
    rows,
    'View modes: while the caret is in the source, the source keeps what the user typed ("+   desktop item" stays after the pause, and typing goes on) and the document shows the list item',
    listedEarly && held?.headLine === "+   desktop item" && held?.focused === true && continued?.headLine === "+   desktop item more" && listed,
    `list item before the rewrite=${listedEarly}, caret line after 900 ms=${JSON.stringify(held?.headLine)}, focus in the source=${held?.focused}, after typing=${JSON.stringify(continued?.headLine)}, list item in the document=${listed}`,
  )

  // 6. The standard form comes when the focus leaves the source, and an edit
  // in the editor shows in the source, in Side by side.
  await page.getByRole("radio", { name: "Side by side" }).click()
  await waitForViewMode(page, "side")
  await page.locator("#editor-root .ProseMirror p", { hasText: "Alpha paragraph." }).first().click()
  await page.keyboard.press("End")
  await page.keyboard.type(" EditorDesk", { delay: 40 })
  const followed = await waitForSourceText(page, (text) => text.includes("Alpha paragraph. EditorDesk") && text.includes("* desktop item more") && !text.includes("+   desktop item"))
  addResult(
    rows,
    "View modes: when the focus leaves the source, it takes the standard form (* desktop item more), and in Side by side an edit in the editor shows in the source with no text lost",
    followed?.text.includes("Alpha paragraph. EditorDesk") === true && followed?.text.includes("* desktop item more") === true && followed?.text.includes("Beta paragraph.") === true && followed?.text.includes("Gamma paragraph.") === true,
    `source=${JSON.stringify(followed?.text ?? null)}`,
  )

  // 7. A remote edit while the user types in the source: both texts stay.
  const synced = (await page.locator(".x-connection-label").textContent().catch(() => "")) === "Synced"
  await page.locator(".x-source .cm-line", { hasText: "Beta paragraph." }).first().click()
  await page.keyboard.press("End")
  let remoteSent = false
  const typing = (async () => {
    for (const character of " typed in the source") {
      await page.keyboard.type(character)
      await new Promise((resolve) => setTimeout(resolve, 100))
    }
  })()
  const remote = (async () => {
    await new Promise((resolve) => setTimeout(resolve, 400))
    await editRoom(hub.hubUrl, room, (doc) => {
      for (const block of doc.getXmlFragment("prosemirror").toArray()) {
        const text = block.get?.(0)
        if (block.toString().includes("Gamma paragraph.") && text && typeof text.insert === "function") {
          text.insert(text.length, " from another machine")
          remoteSent = true
        }
      }
    })
  })()
  await Promise.all([typing, remote])
  const midType = await readSourceFacts(page)
  let documentText = ""
  const both = await waitForAsync(async () => {
    documentText = (await page.locator("#editor-root .ProseMirror").textContent()) ?? ""
    return documentText.includes("Beta paragraph. typed in the source") && documentText.includes("Gamma paragraph. from another machine")
  }, 10000)
  let hubText = ""
  const onHub = await waitForAsync(async () => {
    await editRoom(hub.hubUrl, room, (doc) => {
      hubText = doc.getXmlFragment("prosemirror").toString()
    })
    return hubText.includes("typed in the source") && hubText.includes("from another machine")
  }, 10000)
  const sourceBoth = await readSourceFacts(page)
  addResult(
    rows,
    "View modes: a remote edit that arrives while the user types in the source keeps both texts, in the source, in the document, and on the hub",
    synced && remoteSent && midType?.text.includes("from another machine") === true && both && onHub && sourceBoth?.text.includes("Beta paragraph. typed in the source") === true && sourceBoth?.text.includes("Gamma paragraph. from another machine") === true,
    `synced=${synced}, remote edit sent=${remoteSent}, source during the typing=${JSON.stringify(midType?.text ?? null)}, document=${JSON.stringify(documentText.slice(0, 200))}, hub=${JSON.stringify(hubText.slice(0, 260))}`,
  )

  // 7b. Unit 32B: a slow typist keeps the space, and a change of the mode
  // keeps the caret.
  await page.getByRole("radio", { name: "Source" }).click()
  await waitForViewMode(page, "source")
  await page.locator(".x-source .cm-content").click()
  await page.keyboard.press(`${MOD_KEY}+End`)
  await page.keyboard.press("Enter")
  await page.keyboard.press("Enter")
  await page.keyboard.type("slow ")
  await new Promise((resolve) => setTimeout(resolve, 900))
  await page.keyboard.type("word")
  await new Promise((resolve) => setTimeout(resolve, 900))
  const slow = await readSourceFacts(page)
  addResult(
    rows,
    'View modes: in Source, typing "slow ", a real pause of 900 ms, and "word" gives "slow word" (the space stays)',
    slow?.headLine === "slow word",
    `caret line=${JSON.stringify(slow?.headLine)}`,
  )

  await page.getByRole("radio", { name: "Editor" }).click()
  await waitForViewMode(page, "editor")
  await page.evaluate(() => {
    const dom = document.querySelector("#editor-root .ProseMirror")
    dom.focus({ preventScroll: true })
    const walker = document.createTreeWalker(dom, NodeFilter.SHOW_TEXT)
    while (walker.nextNode()) {
      const node = walker.currentNode
      const index = (node.textContent ?? "").indexOf("Gamma paragraph.")
      if (index < 0) continue
      getSelection().collapse(node, index + 3)
      return
    }
  })
  await new Promise((resolve) => setTimeout(resolve, 300))
  const editorBefore = await readEditorCaretAround(page)
  await page.getByRole("radio", { name: "Source" }).click()
  await waitForViewMode(page, "source")
  await new Promise((resolve) => setTimeout(resolve, 500))
  const inSource = await page.evaluate(() => {
    const content = document.querySelector(".x-source .cm-content")
    const view = content?.cmTile?.root?.view ?? content?.cmView?.rootView?.view ?? null
    if (!view) return null
    const head = view.state.selection.main.head
    const text = view.state.doc.toString()
    return { beforeTail: text.slice(head - 3, head), afterHead: text.slice(head, head + 3), focused: view.hasFocus }
  })
  await page.getByRole("radio", { name: "Editor" }).click()
  await waitForViewMode(page, "editor")
  await new Promise((resolve) => setTimeout(resolve, 500))
  const editorAfter = await readEditorCaretAround(page)
  addResult(
    rows,
    "View modes: Editor to Source and back keeps the caret on the same text (in Gamma paragraph.)",
    editorBefore?.beforeTail === "Gam" &&
      editorBefore?.afterHead === "ma " &&
      inSource?.beforeTail === "Gam" &&
      inSource?.afterHead === "ma " &&
      editorAfter?.beforeTail === "Gam" &&
      editorAfter?.afterHead === "ma ",
    `editor before=${JSON.stringify(editorBefore)}, source=${JSON.stringify(inSource)}, editor after=${JSON.stringify(editorAfter)}`,
  )

  // 8. The read-only source pane is gone, and the palette coverage test of
  // the editor package still passes.
  await page.getByRole("radio", { name: "Editor" }).click()
  await waitForViewMode(page, "editor")
  await page.keyboard.press(`${MOD_KEY}+p`)
  await page.locator(".x-palette-backdrop:not([hidden])").waitFor({ timeout: 5000 })
  await page.locator(".x-palette-input").fill(">Toggle Markdown source")
  await new Promise((resolve) => setTimeout(resolve, 200))
  const oldRows = await page.evaluate(() => [...document.querySelectorAll(".x-palette-option-label")].map((label) => label.textContent))
  await page.keyboard.press("Escape")
  const oldButton = await page.locator('.x-toolbar-button[aria-label^="Toggle Markdown source"]').count()
  const oldPane = await page.locator("#source-pane-root, .x-source-pane").count()
  const coverage = spawnSync("pnpm", ["--filter", "@x-editor/editor", "exec", "vitest", "run", "tests/palette-coverage.test.ts"], { cwd: REPO_ROOT, encoding: "utf-8" })
  const coverageLine = `${coverage.stdout ?? ""}${coverage.stderr ?? ""}`.split("\n").find((line) => line.includes("Tests ")) ?? ""
  addResult(
    rows,
    'View modes: the old "Toggle Markdown source" command, its M↓ button, and the read-only pane are gone, and the palette coverage test passes',
    !oldRows.includes("Toggle Markdown source") && oldButton === 0 && oldPane === 0 && coverage.status === 0,
    `palette rows for the old command=${JSON.stringify(oldRows)}, old buttons=${oldButton}, old pane elements=${oldPane}, coverage test exit=${coverage.status} (${coverageLine.trim()})`,
  )
}

// Unit 28C: the text of each top-level block that shows, in order. A toggle
// block reads "toggle:<title>".
function readVisibleBlocks(page) {
  return page.evaluate(() =>
    [...document.querySelectorAll("#editor-root .ProseMirror > :not(.prosemirror-virtual-cursor)")]
      .filter((element) => element.getBoundingClientRect().height > 0)
      .map((element) => (element.matches(".x-toggle") ? `toggle:${element.querySelector(".x-toggle-title")?.textContent ?? ""}` : element.textContent.trim().replace(/\s+/g, " ").slice(0, 40))),
  )
}

// Unit 29A: the state of the first toggle block ("open" or "closed", from
// the decoration of the fold plugin) and the place of the caret ("title",
// "body", or "outside").
function readToggleFacts(page) {
  return page.evaluate(() => {
    const toggle = document.querySelector("#editor-root .x-toggle")
    const anchor = window.getSelection()?.anchorNode ?? null
    const element = anchor ? (anchor.nodeType === Node.ELEMENT_NODE ? anchor : anchor.parentElement) : null
    const caret = element?.closest(".x-toggle-title") ? "title" : element?.closest(".x-toggle") ? "body" : "outside"
    return { state: toggle?.getAttribute("data-x-fold") ?? null, caret }
  })
}

// Unit 28C: a click on the arrow of a block, left of its first line.
async function clickFoldArrow(page, locator) {
  const point = await locator.evaluate((element) => {
    const owner = element.matches(".x-toggle") ? element.querySelector(".x-toggle-title") : element
    const box = owner.getBoundingClientRect()
    return { x: box.left - 12, y: box.top + Math.min(box.height, 32) / 2, inside: box.left + 20 }
  })
  await page.mouse.move(point.inside, point.y)
  await page.mouse.click(point.x, point.y)
  await new Promise((resolve) => setTimeout(resolve, 300))
}

// Unit 28C: the computed look of the first paragraph of the open document.
function readParagraphLook(page) {
  return page.evaluate(() => {
    const paragraph = document.querySelector("#editor-root .ProseMirror > p")
    const style = paragraph ? getComputedStyle(paragraph) : null
    const root = getComputedStyle(document.querySelector("#editor-root"))
    return { fontSize: style?.fontSize ?? null, lineHeight: style?.lineHeight ?? null, paddingTop: style?.paddingTop ?? null, letterSpacing: style?.letterSpacing ?? null, maxWidth: root.maxWidth, paddingLeft: root.paddingLeft }
  })
}

// Unit 28C: the folds, the toggle block, the indent guides, and Page setup,
// in the desktop app with the test hub.
async function runBlocksChecks(rows, page, hub) {
  const startRoom = await currentRoom(page)
  // 1. A fold by a click, with the line numbers on.
  const room = await newTitledDocument(page, "Verify Folds", "")
  await page.keyboard.type("# Alpha section")
  await page.keyboard.press("Enter")
  await page.keyboard.type("alpha one")
  await page.keyboard.press("Enter")
  await page.keyboard.type("alpha two")
  await page.keyboard.press("Enter")
  await page.keyboard.type("# Gamma section")
  await page.keyboard.press("Enter")
  await page.keyboard.type("gamma one with needle")
  await new Promise((resolve) => setTimeout(resolve, 400))
  await page.getByRole("button", { name: "Toggle line numbers" }).click()
  await new Promise((resolve) => setTimeout(resolve, 400))
  const readNumbers = () =>
    page.evaluate(() => [...document.querySelectorAll(".x-block-number")].map((row) => (row.hidden ? `(${row.textContent})` : `${row.textContent}@${Math.round(Number.parseFloat(row.style.top))}`)))
  const numbersBefore = await readNumbers()
  const blocksBefore = await readVisibleBlocks(page)
  await clickFoldArrow(page, page.locator("#editor-root .ProseMirror > h1", { hasText: "Alpha section" }))
  const blocksFolded = await readVisibleBlocks(page)
  const numbersFolded = await readNumbers()
  const gammaBefore = numbersBefore.find((row) => row.startsWith("4@"))
  const gammaAfter = numbersFolded.find((row) => row.startsWith("4@"))
  addResult(
    rows,
    "Folds: a click on the arrow of a heading hides its section and shows a marker, and the line numbers hide the rows of the hidden blocks and keep the numbers of the blocks after them",
    JSON.stringify(blocksFolded) === JSON.stringify(["Alpha section", "Gamma section", "gamma one with needle"]) &&
      numbersFolded[1] === "(2)" &&
      numbersFolded[2] === "(3)" &&
      gammaBefore !== undefined &&
      gammaAfter !== undefined &&
      Number(gammaAfter.split("@")[1]) < Number(gammaBefore.split("@")[1]) &&
      (await page.locator("#editor-root .ProseMirror > h1").first().getAttribute("data-x-fold-marker")) === "2 blocks",
    `blocks before=${JSON.stringify(blocksBefore)}, folded=${JSON.stringify(blocksFolded)}, numbers before=${JSON.stringify(numbersBefore)}, folded=${JSON.stringify(numbersFolded)}`,
  )

  // 2. The fold stays after a reload, and never reaches the hub.
  await page.reload()
  await page.locator("#editor-root .milkdown").first().waitFor({ timeout: WINDOW_READY_TIMEOUT_MS })
  let reloaded = []
  await waitForAsync(async () => {
    reloaded = await readVisibleBlocks(page)
    return reloaded.includes("Gamma section") && !reloaded.includes("alpha one")
  }, 8000)
  let hubText = ""
  await waitForAsync(async () => {
    await editRoom(hub.hubUrl, room, (doc) => {
      hubText = doc.getXmlFragment("prosemirror").toString()
    })
    return hubText.includes("gamma one with needle")
  }, 10000)
  addResult(
    rows,
    "Folds: the fold stays after a reload of the window, and the hub copy of the document (the second client) holds every block and no fold",
    JSON.stringify(reloaded) === JSON.stringify(blocksFolded) && hubText.includes("alpha one") && hubText.includes("alpha two") && !/fold/i.test(hubText),
    `after the reload=${JSON.stringify(reloaded)}, hub fragment=${JSON.stringify(hubText.slice(0, 300))}`,
  )

  // 3. A find match inside the fold opens it.
  await page.locator("#editor-root .ProseMirror > h1", { hasText: "Gamma section" }).click()
  await clickFoldArrow(page, page.locator("#editor-root .ProseMirror > h1", { hasText: "Gamma section" }))
  const bothFolded = await readVisibleBlocks(page)
  await page.keyboard.press(`${MOD_KEY}+f`)
  await page.locator(".x-find-replace-input").first().fill("needle")
  await page.keyboard.press("Enter")
  await new Promise((resolve) => setTimeout(resolve, 400))
  const afterFind = await readVisibleBlocks(page)
  await page.keyboard.press("Escape")
  addResult(
    rows,
    "Folds: a find match inside a folded section opens that fold, and the other fold stays",
    JSON.stringify(bothFolded) === JSON.stringify(["Alpha section", "Gamma section"]) && JSON.stringify(afterFind) === JSON.stringify(["Alpha section", "Gamma section", "gamma one with needle"]),
    `both folded=${JSON.stringify(bothFolded)}, after the find=${JSON.stringify(afterFind)}`,
  )
  await page.getByRole("button", { name: "Toggle line numbers" }).click()

  // 4. The toggle block: Insert toggle block, the sync to the hub, Export,
  // and the import of the export.
  const toggleRoom = await newTitledDocument(page, "Verify Toggle", "Before")
  await page.keyboard.press("Enter")
  await runPaletteCommand(page, ">Insert toggle block")
  await new Promise((resolve) => setTimeout(resolve, 300))
  const toggleNew = await readToggleFacts(page)
  await page.keyboard.type("Toggle title")
  // Unit 30B: Cmd+Enter (Ctrl+Enter) opens the toggle, and ArrowDown goes
  // into its body. Enter in the title goes into its body (row 4b).
  await new Promise((resolve) => setTimeout(resolve, 250))
  await page.keyboard.press(`${MOD_KEY}+Enter`)
  await new Promise((resolve) => setTimeout(resolve, 200))
  await page.keyboard.press("ArrowDown")
  await new Promise((resolve) => setTimeout(resolve, 250))
  const toggleEntered = await readToggleFacts(page)
  await page.keyboard.type("Toggle body")
  let toggleHub = ""
  await waitForAsync(async () => {
    await editRoom(hub.hubUrl, toggleRoom, (doc) => {
      toggleHub = doc.getXmlFragment("prosemirror").toString()
    })
    // Unit 38J: the title has a level attribute (0 is a plain title).
    return /<toggle_block><toggle_title level="0">Toggle title<\/toggle_title><paragraph>Toggle body<\/paragraph><\/toggle_block>/.test(toggleHub)
  }, 10000)
  const toggleExport = await captureExport(page)
  const beforeImport = await currentRoom(page)
  await page.locator(".x-file-transfer-input").setInputFiles({ name: "Verify Toggle Import.md", mimeType: "text/markdown", buffer: Buffer.from(toggleExport) })
  await waitForRoomChange(page, beforeImport)
  await new Promise((resolve) => setTimeout(resolve, 800))
  const imported = await readVisibleBlocks(page)
  addResult(
    rows,
    "Toggle block: Insert toggle block makes a toggle that starts closed with the caret in its title, Cmd+Enter (Ctrl+Enter) opens it, and ArrowDown goes into the body",
    toggleNew.state === "closed" && toggleNew.caret === "title" && toggleEntered.state === "open" && toggleEntered.caret === "body",
    `after Insert toggle block=${JSON.stringify(toggleNew)}, after Cmd+Enter and ArrowDown=${JSON.stringify(toggleEntered)}`,
  )
  addResult(
    rows,
    "Toggle block: Insert toggle block makes a toggle, its title and body reach the hub (the second client), Export writes <details><summary>, and the import of that file gives a toggle again",
    toggleHub.includes('<toggle_title level="0">Toggle title</toggle_title>') &&
      toggleExport === "Before\n\n<details>\n<summary>Toggle title</summary>\n\nToggle body\n\n</details>\n" &&
      JSON.stringify(imported.filter((text, index) => text !== "" || index < imported.length - 1)) === JSON.stringify(["Before", "toggle:Toggle title"]),
    `hub fragment=${JSON.stringify(toggleHub.slice(0, 300))}, export=${JSON.stringify(toggleExport)}, imported blocks=${JSON.stringify(imported)}`,
  )

  // 4b. Unit 29A: the typed rule ">> " makes a toggle that starts closed
  // with the caret in its title. Unit 32A (user choice "Go to existing first
  // line"): Enter in the title opens the toggle and puts the caret in its
  // body. Unit 30B made a line after the whole toggle, and the toggle stayed
  // closed.
  await newTitledDocument(page, "Verify Typed Toggle", "")
  await page.keyboard.type(">> ")
  await new Promise((resolve) => setTimeout(resolve, 200))
  const typedNew = await readToggleFacts(page)
  await page.keyboard.type("Typed title")
  await new Promise((resolve) => setTimeout(resolve, 250))
  await page.keyboard.press("Enter")
  await new Promise((resolve) => setTimeout(resolve, 200))
  const typedEntered = await readToggleFacts(page)
  await page.keyboard.type("inside the toggle")
  await new Promise((resolve) => setTimeout(resolve, 300))
  const typedBlocks = await readVisibleBlocks(page)
  const typedBody = await page.evaluate(() => {
    const toggle = document.querySelector("#editor-root .x-toggle")
    return toggle ? [...toggle.children].slice(1).map((child) => child.textContent) : null
  })
  addResult(
    rows,
    'Toggle block: the typed rule ">> " makes a toggle that starts closed with the caret in its title, and Enter in the title opens it and puts the caret in its body, with no line after the toggle (Unit 32A)',
    typedNew.state === "closed" &&
      typedNew.caret === "title" &&
      typedEntered.state === "open" &&
      typedEntered.caret === "body" &&
      JSON.stringify(typedBody) === '["inside the toggle"]' &&
      JSON.stringify(typedBlocks.filter((text) => text !== "")) === JSON.stringify(["toggle:Typed title"]),
    `after ">> "=${JSON.stringify(typedNew)}, after Enter=${JSON.stringify(typedEntered)}, body=${JSON.stringify(typedBody)}, blocks=${JSON.stringify(typedBlocks)}`,
  )

  // 4c. Unit 30B: Cmd+Enter (Ctrl+Enter on Ubuntu) in the desktop app: it
  // opens and closes a toggle, ticks a task, and keeps ExitTable in a table.
  const keysBefore = await currentRoom(page)
  await page.locator(".x-file-transfer-input").setInputFiles({
    name: "Verify Keys.md",
    mimeType: "text/markdown",
    buffer: Buffer.from("<details>\n<summary>Key box</summary>\n\nkey body\n\n</details>\n\n- [ ] key task\n\n| a | b |\n| - | - |\n| 1 | 2 |\n\nlast line\n"),
  })
  await waitForRoomChange(page, keysBefore)
  await new Promise((resolve) => setTimeout(resolve, 800))
  const caretInto = async (selector, text) => {
    await page.locator(`#editor-root ${selector}`, { hasText: text }).first().click()
    await page.keyboard.press("End")
    await new Promise((resolve) => setTimeout(resolve, 250))
  }
  const pressKey = async (key) => {
    await page.keyboard.press(key)
    await new Promise((resolve) => setTimeout(resolve, 300))
  }
  await caretInto(".x-toggle-title", "Key box")
  await pressKey(`${MOD_KEY}+Enter`)
  const keyOpened = await readToggleFacts(page)
  await caretInto("p", "key body")
  await pressKey(`${MOD_KEY}+Enter`)
  const keyClosed = await readToggleFacts(page)
  await caretInto("li p", "key task")
  await pressKey(`${MOD_KEY}+Enter`)
  // The tick from the ProseMirror node of the editor.
  const taskTicked = await page.evaluate(() => {
    let checked = null
    document.querySelector("#editor-root .ProseMirror")?.pmViewDesc?.node.descendants((node) => {
      if (node.type.name === "list_item" && node.textContent === "key task") checked = node.attrs.checked
    })
    return checked
  })
  await caretInto("td", "1")
  await pressKey(`${MOD_KEY}+Enter`)
  const afterTable = await page.evaluate(() => {
    const anchor = window.getSelection()?.anchorNode ?? null
    const element = anchor ? (anchor.nodeType === Node.ELEMENT_NODE ? anchor : anchor.parentElement) : null
    const table = document.querySelector("#editor-root .ProseMirror table")?.closest(".ProseMirror > *")
    return { inTable: Boolean(element?.closest("table")), next: table?.nextElementSibling?.textContent ?? null }
  })
  addResult(
    rows,
    "Cmd+Enter (Ctrl+Enter on Ubuntu) opens a toggle from its title, closes it from its body with the caret back in the title, ticks a task item, and keeps its own action in a table (a new line after the table)",
    keyOpened.state === "open" && keyClosed.state === "closed" && keyClosed.caret === "title" && taskTicked === true && !afterTable.inTable && afterTable.next === "",
    `opened=${JSON.stringify(keyOpened)}, closed=${JSON.stringify(keyClosed)}, task checked=${taskTicked}, after the table=${JSON.stringify(afterTable)}`,
  )

  // 4d. Unit 30B: Tab and Shift+Tab in the desktop app move a block into the
  // toggle above it and out again, and the focus stays in the editor.
  await caretInto("p", "last line")
  await pressKey("Tab")
  const underParagraph = { blocks: await readVisibleBlocks(page), focus: await page.evaluate(() => document.activeElement?.classList.contains("ProseMirror") ?? false) }
  await caretInto("li p", "key task")
  await pressKey("Tab")
  const tabbedIn = await page.evaluate(() => ({
    body: [...(document.querySelector("#editor-root .x-toggle")?.children ?? [])].slice(1).map((child) => child.textContent.trim()),
    state: document.querySelector("#editor-root .x-toggle")?.getAttribute("data-x-fold") ?? null,
    focus: document.activeElement?.classList.contains("ProseMirror") ?? false,
  }))
  await pressKey("Shift+Tab")
  const tabbedOut = await readVisibleBlocks(page)
  addResult(
    rows,
    "Tab moves a list item below a closed toggle into its body and opens it, Shift+Tab moves it out again, and Tab under a plain paragraph does nothing, with the focus kept in the editor",
    underParagraph.focus &&
      underParagraph.blocks.includes("last line") &&
      JSON.stringify(tabbedIn.body) === JSON.stringify(["key body", "key task"]) &&
      tabbedIn.state === "open" &&
      tabbedIn.focus &&
      tabbedOut[0] === "toggle:Key box" &&
      tabbedOut[1] === "key task",
    `under a paragraph=${JSON.stringify(underParagraph)}, after Tab=${JSON.stringify(tabbedIn)}, after Shift+Tab=${JSON.stringify(tabbedOut)}`,
  )

  // 5. The indent guides in a nested list, and the Off option.
  await newTitledDocument(page, "Verify Guides", "")
  await page.keyboard.type("- level one")
  await page.keyboard.press("Enter")
  await page.keyboard.press("Tab")
  await page.keyboard.type("level two")
  await new Promise((resolve) => setTimeout(resolve, 300))
  const readGuide = () =>
    page.evaluate(() => {
      const list = document.querySelector("#editor-root .ProseMirror .content-dom > :is(ul, ol)")
      // Unit 30A: the centre of the marker itself (the SVG of a dot), not of
      // its column, because the marker ends at the right edge of the column.
      const label = list?.closest(".milkdown-list-item-block")?.querySelector(":scope > .list-item > .label-wrapper > .label")
      const marker = (label?.querySelector("svg") ?? label)?.getBoundingClientRect()
      const style = list ? getComputedStyle(list, "::before") : null
      return { shown: style !== null && style.content !== "none", x: list && style ? list.getBoundingClientRect().left + Number.parseFloat(style.left) + 0.5 : null, marker: marker ? marker.left + marker.width / 2 : null }
    })
  const guideOn = await readGuide()
  await runPaletteCommand(page, ">Hide indent guides")
  await new Promise((resolve) => setTimeout(resolve, 300))
  const guideOff = await readGuide()
  await runPaletteCommand(page, ">Show indent guides")
  addResult(
    rows,
    "Indent guides: a nested list shows a guide below the marker of its parent item, and Hide indent guides removes it",
    guideOn.shown && guideOn.x !== null && guideOn.marker !== null && Math.abs(guideOn.x - guideOn.marker) <= 1 && !guideOff.shown,
    `on=${JSON.stringify(guideOn)}, off=${JSON.stringify(guideOff)}`,
  )

  // 6. Page setup: the font size and the line spacing change the computed
  // style, and Reset all gives the start back.
  const lookStart = await readParagraphLook(page)
  await runPaletteCommand(page, ">Open page setup")
  await page.locator(".x-settings-panel[data-section='page-setup']").waitFor({ state: "visible", timeout: 5000 })
  const slider = async (field, presses) => {
    await page.locator(`#x-page-setup-${field}`).focus()
    for (let index = 0; index < presses; index += 1) await page.keyboard.press("ArrowRight")
  }
  await slider("fontSize", 3)
  await slider("lineSpacing", 8)
  const lookChanged = await readParagraphLook(page)
  // Unit 30A: the "+" button of the font size, and the dots of the list on
  // their lines with the larger text and line spacing.
  await page.getByRole("button", { name: "Increase font size", exact: true }).click()
  const sizeAfterButton = await page.locator("#x-page-setup-fontSize").inputValue()
  const dots = await page.evaluate(() => {
    const canvas = document.createElement("canvas").getContext("2d")
    return [...document.querySelectorAll("#editor-root .ProseMirror .list-item")].map((item) => {
      const svg = item.querySelector(":scope > .label-wrapper > .label.bullet svg")
      const text = item.querySelector(":scope > .children p")?.firstChild
      if (!svg || !text) return null
      const range = document.createRange()
      range.setStart(text, 0)
      range.setEnd(text, 1)
      const rect = range.getBoundingClientRect()
      const style = getComputedStyle(text.parentElement)
      canvas.font = `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`
      const metrics = canvas.measureText("x")
      const scale = rect.height / (metrics.fontBoundingBoxAscent + metrics.fontBoundingBoxDescent)
      const xMiddle = rect.top + (metrics.fontBoundingBoxAscent - metrics.actualBoundingBoxAscent / 2) * scale
      const box = svg.getBoundingClientRect()
      const gap = rect.left - (box.left + (15 * box.width) / 24)
      return { dy: Math.round((box.top + box.height / 2 - xMiddle) * 100) / 100, gap: Math.round(gap * 100) / 100, want: Math.round(0.3 * Number.parseFloat(style.fontSize) * 100) / 100 }
    })
  })
  await page.locator(".x-page-setup-reset-all").click()
  const lookReset = await readParagraphLook(page)
  await closeSettings(page)
  addResult(
    rows,
    "Page setup: the font size and the line spacing change the computed style of the text, and Reset all gives back the computed style of the start",
    lookChanged.fontSize === `${Number.parseFloat(lookStart.fontSize ?? "16") + 3}px` && lookChanged.lineHeight !== lookStart.lineHeight && JSON.stringify(lookReset) === JSON.stringify(lookStart),
    `start=${JSON.stringify(lookStart)}, changed=${JSON.stringify(lookChanged)}, after Reset all=${JSON.stringify(lookReset)}`,
  )
  addResult(
    rows,
    "List markers: the + button of the font size moves one step, and with the larger text and line spacing each dot of the list stays within 1 px of the middle of the x-height of its line, 0.3em left of the text",
    sizeAfterButton === String(Number.parseFloat(lookStart.fontSize ?? "16") + 4) && dots.length === 2 && dots.every((dot) => dot !== null && Math.abs(dot.dy) <= 1 && Math.abs(dot.gap - dot.want) <= 0.6),
    `font size after the button=${sizeAfterButton}, dots=${JSON.stringify(dots)}`,
  )

  // 7. Unit 30C: the Color theme, the Text font, and the Code font of Page
  // setup, in the desktop app. A pick wins over the theme of the document,
  // the toolbar keeps no theme list and no note (Unit 38A), and Reset all
  // gives the look of the start back.
  const choiceLook = () =>
    page.evaluate(() => {
      const paragraph = document.querySelector("#editor-root .ProseMirror > p")
      const style = paragraph ? getComputedStyle(paragraph) : null
      const themeControls = document.querySelectorAll(
        ".x-toolbar-select, .x-toolbar-note, .x-toolbar [data-toolbar-id='theme'], .x-toolbar [data-toolbar-id='theme-picker']",
      ).length
      return {
        color: style?.color ?? null,
        font: (style?.fontFamily ?? "").split(",")[0].trim().replace(/"/g, ""),
        background: getComputedStyle(document.body).backgroundColor,
        code: getComputedStyle(document.documentElement).getPropertyValue("--x-font-family-code").split(",")[0].trim().replace(/"/g, ""),
        colors: document.documentElement.dataset.xColors ?? null,
        themeControls,
      }
    })
  const choiceStart = await choiceLook()
  await runPaletteCommand(page, ">Open page setup")
  await page.locator(".x-settings-panel[data-section='page-setup']").waitFor({ state: "visible", timeout: 5000 })
  const firstOptions = await page.evaluate(() => ["colors", "textFont", "codeFont"].map((field) => document.querySelector(`#x-theme-choice-${field}`)?.options[0]?.textContent ?? null))
  await page.locator("#x-theme-choice-colors").selectOption("nord")
  await page.locator("#x-theme-choice-textFont").selectOption("palatino")
  await page.locator("#x-theme-choice-codeFont").selectOption("menlo")
  await closeSettings(page)
  const choicePicked = await choiceLook()
  const choiceStored = await page.evaluate(() => localStorage.getItem("x-editor.theme-choice"))
  await runPaletteCommand(page, ">Open page setup")
  await page.locator(".x-settings-panel[data-section='page-setup']").waitFor({ state: "visible", timeout: 5000 })
  await page.locator(".x-page-setup-reset-all").click()
  await closeSettings(page)
  const choiceReset = await choiceLook()
  addResult(
    rows,
    "Page setup: Color theme Nord, Text font Palatino, and Code font Menlo apply to the text of the desktop app over the theme of the document, the toolbar has no theme list and no note, and Reset all gives the look of the start back (Unit 30C)",
    JSON.stringify(firstOptions) === JSON.stringify(["Document theme", "Document theme", "Document theme"]) &&
      choiceStart.colors === null &&
      choicePicked.colors === "nord" &&
      choicePicked.color === "rgb(216, 222, 233)" &&
      choicePicked.background === "rgb(46, 52, 64)" &&
      choicePicked.font === "Palatino" &&
      choicePicked.code === "Menlo" &&
      choicePicked.themeControls === 0 &&
      choiceStored === '{"colors":"nord","textFont":"palatino","codeFont":"menlo"}' &&
      JSON.stringify(choiceReset) === JSON.stringify(choiceStart),
    `first options=${JSON.stringify(firstOptions)}, start=${JSON.stringify(choiceStart)}, picked=${JSON.stringify(choicePicked)}, stored=${choiceStored}, after Reset all=${JSON.stringify(choiceReset)}`,
  )
  await reopenRoom(page, startRoom)
}

// Unit 28C: Page setup is a setting of the machine. This runs before the
// restart of the window size check, and the check after the restart reads it.
async function setPageSetupBeforeRestart(page) {
  await runPaletteCommand(page, ">Open page setup")
  await page.locator(".x-settings-panel[data-section='page-setup']").waitFor({ state: "visible", timeout: 5000 })
  await page.locator("#x-page-setup-fontSize").focus()
  for (let index = 0; index < 2; index += 1) await page.keyboard.press("ArrowRight")
  await closeSettings(page)
  return page.evaluate(() => localStorage.getItem("x-editor.page-setup"))
}

// Unit 30D: colored text and colored background in the desktop app. The
// toolbar menu colours one word blue and another word with a yellow
// background, the key applies the last colour again, and Export writes the
// spans. The selection is a DOM range on the word, the same as a double
// click.
// Unit 34A: the helper waits until the selection of the page is the word and
// stays the word for 300 ms, for at most 5 seconds. Unit 34B: after that it
// returns the facts with `ok: false` and does not throw, so that only the row
// of the caller fails, with the expected word and the actual selection, and
// the run goes on (a throw ended the whole run as a FATAL). The caller adds
// the facts to its evidence and to its pass condition.
// WHY: ProseMirror reads a selection that a script sets on
// the next `selectionchange` event. After a cold restart that event can come
// later than the old fixed wait of 150 ms, and the key `Mod+Shift+H` then saw
// a caret and coloured the whole block (the flaky row "Colored text:
// last colour"). The row of the Spelling check waits the same way.
// Unit 38D: the selection set once was lost for the whole 5 s in 2 runs
// (logs of units 34C-2 and 34A: the selection stayed a caret, "colorone").
// Inference: right after the typing of a new document, ProseMirror or a
// plugin writes its own caret to the page once more, after the script set
// the range, and nothing set the range again. The wait now sets the range
// again each time that the selection is not the word or the focus is not in
// the editor, and counts the sets in `placed`. The pass rule stays: the word
// stays the selection for 300 ms within 5 s.
async function selectWordInEditor(page, word) {
  await page.locator("#editor-root .ProseMirror").first().focus()
  const place = () =>
    page.evaluate((needle) => {
      const root = document.querySelector("#editor-root .ProseMirror")
      if (!root.contains(document.activeElement)) root.focus()
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        const at = node.textContent.indexOf(needle)
        if (at < 0) continue
        const range = document.createRange()
        range.setStart(node, at)
        range.setEnd(node, at + needle.length)
        window.getSelection().removeAllRanges()
        window.getSelection().addRange(range)
        return true
      }
      return false
    }, word)
  const state = () =>
    page.evaluate(() => ({
      selected: window.getSelection()?.toString() ?? null,
      focused: document.querySelector("#editor-root .ProseMirror")?.contains(document.activeElement) ?? false,
    }))
  let found = await place()
  let placed = 1
  const started = Date.now()
  let stableSince = null
  let selected = null
  while (Date.now() - started < 5000) {
    const now = await state()
    selected = now.selected
    if (selected === word && now.focused) stableSince ??= Date.now()
    else {
      stableSince = null
      found = await place()
      placed += 1
    }
    if (stableSince !== null && Date.now() - stableSince >= 300) return { ok: true, word, found, selected, placed }
    await new Promise((resolve) => setTimeout(resolve, 50))
  }
  return { ok: false, word, found, selected, placed, focus: await describeActiveElement(page).catch(() => null), note: `the selection did not stay "${word}" for 300 ms within 5 s` }
}

async function runColorChecks(rows, page) {
  const startRoom = await currentRoom(page)
  await newTitledDocument(page, "Verify Colors", "colorone colortwo colorthree end")
  const selectionFailures = []
  const selectionSets = []
  const select = async (word) => {
    const result = await selectWordInEditor(page, word)
    selectionSets.push(`${word}:${result.placed}`)
    if (!result.ok) selectionFailures.push(result)
    return result
  }
  const pick = async (word, kind, name) => {
    await select(word)
    await page.locator('.x-toolbar-button[data-toolbar-id="color"]').click()
    await page.locator(".x-color-menu:not([hidden])").waitFor({ timeout: 5000 })
    await page.locator(`.x-color-menu-item[data-kind="${kind}"][data-name="${name}"]`).click()
    await new Promise((resolve) => setTimeout(resolve, 200))
  }
  await pick("colorone", "text", "blue")
  const selectionAfter = await page.evaluate(() => window.getSelection()?.toString() ?? "")
  await pick("colortwo", "background", "yellow")
  await select("colorthree")
  await page.keyboard.press(`${MOD_KEY}+Shift+h`)
  await new Promise((resolve) => setTimeout(resolve, 200))
  const spans = await page.evaluate(() =>
    [...document.querySelectorAll("#editor-root .ProseMirror [data-text-color], #editor-root .ProseMirror [data-background-color]")].map((span) => ({
      text: span.textContent,
      name: span.getAttribute("data-text-color") ?? span.getAttribute("data-background-color"),
      color: getComputedStyle(span).color,
      background: getComputedStyle(span).backgroundColor,
    })),
  )
  const exported = await captureExport(page)
  const want = '<span style="color: blue">colorone</span> <span style="background-color: yellow">colortwo</span> <span style="background-color: yellow">colorthree</span> end'
  addResult(
    rows,
    `Colored text: the colour menu of the toolbar colours a word blue (rgb(45, 111, 149)) and another word with a yellow background, the selection stays, ${MOD_KEY === "Meta" ? "Cmd" : "Ctrl"}+Shift+H applies the last colour again, and Export writes <span style="..."> (Unit 30D)`,
    selectionFailures.length === 0 &&
      selectionAfter === "colorone" &&
      spans.length === 3 &&
      spans[0]?.name === "blue" &&
      spans[0]?.color === "rgb(45, 111, 149)" &&
      spans[1]?.background === "rgba(240, 190, 20, 0.18)" &&
      spans[2]?.text === "colorthree" &&
      spans[2]?.name === "yellow" &&
      exported.includes(want),
    `selection failures=${JSON.stringify(selectionFailures)}, selection sets (word:times)=${selectionSets.join(" ")}, selection after the pick=${JSON.stringify(selectionAfter)}, spans=${JSON.stringify(spans)}, export=${JSON.stringify(exported.slice(-220))}`,
  )

  // Unit 32A (user choice "No selection means whole block"): with a caret
  // and nothing selected, the yellow background of the menu colours the
  // whole paragraph, and in a toggle title the whole toggle. A word that is
  // selected still gets its own span. The yellow background stays the last
  // colour, which the rows of Unit 31A read after a restart.
  await newTitledDocument(page, "Verify Block Colors", "whole paragraph here")
  const caretAtEndOf = async (selector, text) => {
    await page.evaluate(
      ({ selector, text }) => {
        const target = [...document.querySelectorAll(`#editor-root .ProseMirror ${selector}`)].find((element) => element.textContent === text)
        const range = document.createRange()
        range.selectNodeContents(target)
        range.collapse(false)
        window.getSelection().removeAllRanges()
        window.getSelection().addRange(range)
      },
      { selector, text },
    )
    await new Promise((resolve) => setTimeout(resolve, 200))
  }
  const pickBackground = async (name) => {
    await page.locator('.x-toolbar-button[data-toolbar-id="color"]').click()
    await page.locator(".x-color-menu:not([hidden])").waitFor({ timeout: 5000 })
    await page.locator(`.x-color-menu-item[data-kind="background"][data-name="${name}"]`).click()
    await new Promise((resolve) => setTimeout(resolve, 250))
  }
  await page.locator("#editor-root .ProseMirror").first().focus()
  await caretAtEndOf("p", "whole paragraph here")
  await pickBackground("yellow")
  const wholeSpans = await page.evaluate(() => [...document.querySelectorAll("#editor-root .ProseMirror p [data-background-color]")].map((span) => ({ text: span.textContent, name: span.getAttribute("data-background-color"), background: getComputedStyle(span).backgroundColor })))
  await page.keyboard.press("Enter")
  await page.keyboard.type("second line")
  await new Promise((resolve) => setTimeout(resolve, 200))
  const lineSelection = await select("line")
  await pickBackground("yellow")
  await runPaletteCommand(page, ">Insert toggle block")
  await new Promise((resolve) => setTimeout(resolve, 300))
  await page.keyboard.type("Colored box")
  await new Promise((resolve) => setTimeout(resolve, 250))
  await pickBackground("yellow")
  const boxFacts = await page.evaluate(() => {
    const toggle = document.querySelector("#editor-root .x-toggle")
    const head = toggle?.querySelector(":scope > .x-toggle-title")
    const box = toggle?.getBoundingClientRect()
    const titleRect = head?.getBoundingClientRect()
    return toggle ? { color: toggle.getAttribute("data-background-color"), background: getComputedStyle(toggle).backgroundColor, contains: box.top <= titleRect.top && box.bottom >= titleRect.bottom && box.left <= titleRect.left && box.right >= titleRect.right } : null
  })
  const blockExport = await captureExport(page)
  addResult(
    rows,
    'Colored text: with the caret in a paragraph and nothing selected, the yellow background of the menu colours the whole paragraph, a selected word gets its own span, and in a toggle title it colours the whole toggle, and Export writes one <span style="background-color: yellow"> around the paragraph and <details style="background-color: yellow"> (Unit 32A)',
    lineSelection.ok &&
      wholeSpans.length === 1 &&
      wholeSpans[0]?.text === "whole paragraph here" &&
      wholeSpans[0]?.background === "rgba(240, 190, 20, 0.18)" &&
      boxFacts?.color === "yellow" &&
      boxFacts.background === "rgba(240, 190, 20, 0.18)" &&
      boxFacts.contains &&
      blockExport.includes('<span style="background-color: yellow">whole paragraph here</span>') &&
      blockExport.includes('second <span style="background-color: yellow">line</span>') &&
      blockExport.includes('<details style="background-color: yellow">\n<summary>Colored box</summary>'),
    `selection of "line"=${JSON.stringify(lineSelection)}, spans after the pick with a caret=${JSON.stringify(wholeSpans)}, toggle=${JSON.stringify(boxFacts)}, export=${JSON.stringify(blockExport.slice(-330))}`,
  )
  await reopenRoom(page, startRoom)
}

async function runPageSetupAfterRestartCheck(rows, electronApp, before) {
  const page = await electronApp.firstWindow()
  await page.waitForSelector("#editor-root .milkdown", { state: "attached", timeout: WINDOW_READY_TIMEOUT_MS })
  const after = await page.evaluate(() => ({ stored: localStorage.getItem("x-editor.page-setup"), property: document.documentElement.style.getPropertyValue("--x-font-size") }))
  const fontSize = await page.evaluate(() => getComputedStyle(document.querySelector("#editor-root .milkdown")).fontSize)
  addResult(
    rows,
    "Page setup: the font size stays after a restart of the app",
    before !== null && after.stored === before && after.property !== "" && fontSize === after.property,
    `stored before the restart=${before}, after=${JSON.stringify(after)}, font size of the text=${fontSize}`,
  )
  await page.evaluate(() => localStorage.removeItem("x-editor.page-setup"))
}

// Unit 31A: the last colour of Mod+Shift+H is a value of this machine.
// The colour rows of Unit 30D picked the yellow background last. After the
// restarts of the window size check, the key applies it to a word of a new
// document, and the stored value is the same.
async function readLastColorBeforeRestart(page) {
  return page.evaluate(() => localStorage.getItem("x-editor.last-color"))
}

async function runLastColorAfterRestartCheck(rows, electronApp, before) {
  const page = await electronApp.firstWindow()
  await page.waitForSelector("#editor-root .milkdown", { state: "attached", timeout: WINDOW_READY_TIMEOUT_MS })
  const stored = await page.evaluate(() => localStorage.getItem("x-editor.last-color"))
  await newTitledDocument(page, "Verify Last Color", "lastone lasttwo end")
  const lastSelection = await selectWordInEditor(page, "lasttwo")
  await page.keyboard.press(`${MOD_KEY}+Shift+h`)
  await new Promise((resolve) => setTimeout(resolve, 300))
  const spans = await page.evaluate(() =>
    [...document.querySelectorAll("#editor-root .ProseMirror [data-text-color], #editor-root .ProseMirror [data-background-color]")].map((span) => ({
      text: span.textContent,
      kind: span.hasAttribute("data-text-color") ? "text" : "background",
      name: span.getAttribute("data-text-color") ?? span.getAttribute("data-background-color"),
    })),
  )
  addResult(
    rows,
    `Colored text: the last colour stays after a restart of the app, and ${MOD_KEY === "Meta" ? "Cmd" : "Ctrl"}+Shift+H applies the yellow background to a word of a new document (Unit 31A)`,
    lastSelection.ok && before === '{"kind":"background","name":"yellow"}' && stored === before && spans.length === 1 && spans[0]?.text === "lasttwo" && spans[0]?.kind === "background" && spans[0]?.name === "yellow",
    `selection of "lasttwo"=${JSON.stringify(lastSelection)}, stored before the restart=${before}, after=${stored}, spans=${JSON.stringify(spans)}`,
  )
}

// Unit 28B: the mode is a setting of the machine. This runs before the
// restart of the window size check.
async function setViewModeBeforeRestart(page) {
  await page.getByRole("radio", { name: "Side by side" }).click()
  return waitForViewMode(page, "side")
}

// Unit 28B: after the restarts of the window size check, the app opens in
// Side by side again.
async function runViewModeAfterRestartCheck(rows, electronApp, before) {
  const page = await electronApp.firstWindow()
  await page.waitForSelector("#editor-root .milkdown", { state: "attached", timeout: WINDOW_READY_TIMEOUT_MS })
  const after = await waitForViewMode(page, "side")
  const source = await waitForSourceText(page, (text) => typeof text === "string")
  addResult(
    rows,
    "View modes: Side by side stays after a restart of the app, with the source of the open document",
    before?.mode === "side" && after?.mode === "side" && after?.source === true && after?.editor === true && source !== null,
    `before the restart=${before?.mode}, after=${JSON.stringify(after)}, source text length=${source?.text.length ?? null}`,
  )
}

// Round 22: the connection panel left the toolbar. Unit 26A: the
// connection status in the status row opens Settings at "Hub connection",
// and Escape closes it and puts the focus back on the status.
async function runConnectionPopoverCheck(rows, page) {
  const label = "Connection status: opens Settings at Hub connection with the hub controls, Escape closes it, focus returns; the toolbar has none"
  const toggle = page.locator(".x-connection-toggle")
  const inToolbar = await page.locator(".x-toolbar :is(.x-connection-input, .x-connection-button, .x-hub-toggle, .x-connection-toggle)").count()
  const inStatusRow = await page.locator(".x-word-count-bar .x-connection-toggle").count()
  await closeSettings(page)
  await toggle.click()
  const popup = await toggle.getAttribute("aria-haspopup")
  const section = await page.locator(".x-settings-backdrop").getAttribute("data-section")
  const visible = {
    dialog: await page.getByRole("dialog", { name: "Settings" }).isVisible(),
    address: await page.getByRole("textbox", { name: "Hub address" }).isVisible(),
    connect: await page.getByRole("button", { name: "Connect", exact: true }).isVisible(),
    actAsHub: await page.getByRole("checkbox", { name: "Act as hub" }).isVisible(),
    diagnostics: await page.locator(".x-connection-diagnostics").isVisible(),
  }
  await page.getByRole("textbox", { name: "Hub address" }).focus()
  await page.keyboard.press("Escape")
  const closed = await page.locator(".x-settings-backdrop").isHidden()
  const focusAfter = await describeActiveElement(page)
  addResult(
    rows,
    label,
    inToolbar === 0 && inStatusRow === 1 && popup === "dialog" && section === "hub" && Object.values(visible).every(Boolean) && closed && focusAfter.includes("x-connection-toggle"),
    `connection controls in the toolbar=${inToolbar}, status in the status row=${inStatusRow}, aria-haspopup="${popup}", section="${section}", shown=${JSON.stringify(visible)}, hidden after Escape=${closed}, focus after="${focusAfter}"`,
  )
  await page.locator("#editor-root .milkdown [contenteditable='true']").first().click()
}

// Unit 26A: the gear in the sidebar header opens Settings. Escape closes it,
// and the focus goes back to the gear.
async function runSettingsGearCheck(rows, page) {
  const label = "Settings: the gear in the sidebar header opens the dialog, Escape closes it, and the focus goes back to the gear"
  await closeSettings(page)
  const gear = page.locator(".x-sidebar-header").getByRole("button", { name: "Settings", exact: true })
  const count = await gear.count()
  const tooltip = (await gear.getAttribute("title").catch(() => null)) ?? ""
  await gear.click()
  const shown = await page
    .getByRole("dialog", { name: "Settings" })
    .waitFor({ state: "visible", timeout: 5000 })
    .then(
      () => true,
      () => false,
    )
  const sections = await page.locator(".x-settings-nav-item").allTextContents()
  await page.keyboard.press("Escape")
  const closed = await page.locator(".x-settings-backdrop").isHidden()
  const focusAfter = await describeActiveElement(page)
  const wantTooltip = `Settings (${process.platform === "darwin" ? "Cmd" : "Ctrl"}+,)`
  addResult(
    rows,
    label,
    count === 1 && tooltip === wantTooltip && shown && sections.length >= 5 && closed && focusAfter.includes("x-sidebar-settings-button"),
    `gear buttons=${count}, tooltip="${tooltip}" (want "${wantTooltip}"), shown=${shown}, sections=${JSON.stringify(sections)}, hidden after Escape=${closed}, focus after="${focusAfter}"`,
  )
}

// Unit 26A: Cmd+, on macOS and Ctrl+, on Linux opens Settings from the
// document text. The key goes through Playwright to the page.
async function runSettingsKeyCheck(rows, page) {
  const keyName = process.platform === "darwin" ? "Cmd+," : "Ctrl+,"
  const label = `Settings: ${keyName} opens the dialog from the document text, and Escape puts the focus back into the document`
  await closeSettings(page)
  await page.locator("#editor-root .milkdown [contenteditable='true']").first().click()
  await page.keyboard.press(`${MOD_KEY}+Comma`)
  const shown = await page
    .getByRole("dialog", { name: "Settings" })
    .waitFor({ state: "visible", timeout: 5000 })
    .then(
      () => true,
      () => false,
    )
  const focusInside = await page.evaluate(() => document.querySelector(".x-settings")?.contains(document.activeElement) ?? false)
  await page.keyboard.press("Escape")
  const closed = await page.locator(".x-settings-backdrop").isHidden()
  const focusAfter = await describeActiveElement(page)
  addResult(rows, label, shown && focusInside && closed && focusAfter.includes("ProseMirror"), `shown=${shown}, focus inside=${focusInside}, hidden after Escape=${closed}, focus after="${focusAfter}"`)
}

// Unit 26A: the app menu item "Settings…" (`packages/desktop/src/main/
// app-menu.ts`) carries the key and opens Settings through the preload
// bridge. A key press that Playwright sends goes to the page, not to the
// menu, so this check clicks the menu item in the main process.
async function runSettingsMenuCheck(rows, page, electronApp) {
  const label = "Settings: the app menu item Settings… names the key and opens the dialog"
  await closeSettings(page)
  const item = await electronApp.evaluate(({ Menu }) => {
    const found = Menu.getApplicationMenu()?.getMenuItemById("settings") ?? null
    if (!found) return null
    const parent = Menu.getApplicationMenu()?.items.find((top) => top.submenu?.items.includes(found))
    found.click()
    return { label: found.label, accelerator: found.accelerator ?? null, menu: parent?.label ?? null }
  })
  const shown = await page
    .getByRole("dialog", { name: "Settings" })
    .waitFor({ state: "visible", timeout: 5000 })
    .then(
      () => true,
      () => false,
    )
  await page.keyboard.press("Escape")
  const wantAccelerator = process.platform === "darwin" ? "Command+," : "Control+,"
  addResult(
    rows,
    label,
    item !== null && item.label === "Settings\u2026" && item.accelerator === wantAccelerator && shown,
    `menu item=${JSON.stringify(item)} (want accelerator "${wantAccelerator}"), dialog shown after the click=${shown}`,
  )
}

// Unit 26A: the palette command "About x-editor" opens Settings at About.
async function runSettingsAboutCheck(rows, page, hubUrl) {
  const label = "Settings: the palette command About x-editor opens the dialog at About, with the version and the hub state"
  await closeSettings(page)
  await page.locator("#editor-root .milkdown [contenteditable='true']").first().click()
  await page.keyboard.press(`${MOD_KEY}+Shift+P`)
  await page.locator(".x-palette-input").fill("About x-editor")
  await page.keyboard.press("Enter")
  const shown = await page
    .getByRole("dialog", { name: "Settings" })
    .waitFor({ state: "visible", timeout: 5000 })
    .then(
      () => true,
      () => false,
    )
  const section = await page.locator(".x-settings-backdrop").getAttribute("data-section")
  const lines = await page.locator(".x-settings-about p").allTextContents()
  await page.keyboard.press("Escape")
  if (await page.locator(".x-palette-backdrop").isVisible()) await page.keyboard.press("Escape")
  addResult(
    rows,
    label,
    shown && section === "about" && lines[0] === `x-editor ${APP_VERSION}` && lines[1] === `Hub: ${hubUrl}, synced`,
    `shown=${shown}, section="${section}", lines=${JSON.stringify(lines)} (want the hub "${hubUrl}")`,
  )
}

// Unit 32C: the search box of Settings in the Electron app. The desktop app
// has the Spelling section, and on macOS its Language row is hidden on
// purpose. The search must show the section, leave that row hidden, and
// give Cmd+F (Ctrl+F on Linux) to its box and not to the find of the editor.
async function runSettingsSearchCheck(rows, page) {
  const label = "Settings: the search box filters the sections of the desktop app, keeps a row that the app hides on purpose hidden, takes Cmd+F or Ctrl+F, and Escape clears it and then closes the dialog"
  await closeSettings(page)
  await page.locator(".x-sidebar-header").getByRole("button", { name: "Settings", exact: true }).click()
  await page.getByRole("dialog", { name: "Settings" }).waitFor({ state: "visible", timeout: 5000 })
  const box = page.getByRole("searchbox", { name: "Search settings" })
  // A build with no search box (before unit 32C) fails this row, and the run goes on.
  if ((await page.locator(".x-settings-search-input").count()) === 0) {
    addResult(rows, label, false, "the Settings dialog has no search box in this build")
    await page.keyboard.press("Escape")
    return
  }
  const facts = () =>
    page.evaluate(() => {
      const vis = (element) => element !== null && element.getClientRects().length > 0
      const empty = document.querySelector(".x-settings-search-empty")
      return {
        box: document.querySelector(".x-settings-search-input")?.value ?? null,
        sections: [...document.querySelectorAll(".x-settings-panel")].filter((panel) => !panel.hidden && vis(panel)).map((panel) => panel.dataset.section),
        nav: [...document.querySelectorAll(".x-settings-nav-item")].filter(vis).map((button) => button.dataset.section),
        languageRow: vis(document.querySelector(".x-settings-spelling-language-row")),
        languageRowHiddenAttr: document.querySelector(".x-settings-spelling-language-row")?.hidden ?? null,
        empty: empty && !empty.hidden ? empty.textContent : null,
      }
    })
  const query = async (text) => {
    await box.fill(text)
    await new Promise((resolve) => setTimeout(resolve, 150))
    return facts()
  }
  const start = await facts()
  const spelling = await query("spelling")
  const language = await query("language")
  const none = await query("zzzz")
  const storage = await query("google")
  await query("")
  const afterClear = await facts()
  await page.locator(".x-settings-close").focus()
  await page.keyboard.press(`${MOD_KEY}+f`)
  const findKey = await page.evaluate(() => ({ inBox: document.activeElement?.classList.contains("x-settings-search-input") ?? false, find: !(document.querySelector(".x-find-replace")?.hidden ?? true) }))
  await box.fill("spelling")
  await page.keyboard.press("Escape")
  const afterEscape = { facts: await facts(), open: await page.locator(".x-settings-backdrop").isVisible() }
  await page.keyboard.press("Escape")
  const closed = await page.locator(".x-settings-backdrop").isHidden()
  const mac = process.platform === "darwin"
  addResult(
    rows,
    label,
    start.nav.length >= 7 &&
      start.nav.includes("spelling") &&
      spelling.sections.includes("spelling") &&
      language.sections.includes("spelling") &&
      spelling.languageRow === !mac &&
      language.languageRow === !mac &&
      (!mac || (spelling.languageRowHiddenAttr === true && language.languageRowHiddenAttr === true)) &&
      none.empty === 'No setting matches "zzzz".' &&
      none.sections.length === 0 &&
      storage.sections.includes("file-storage") &&
      afterClear.sections.length === 1 &&
      afterClear.languageRowHiddenAttr === start.languageRowHiddenAttr &&
      afterClear.languageRow === start.languageRow &&
      findKey.inBox &&
      !findKey.find &&
      afterEscape.facts.box === "" &&
      afterEscape.open &&
      closed,
    `sections in the list=${JSON.stringify(start.nav)}, "spelling" shows ${JSON.stringify(spelling.sections)} with the Language row shown=${spelling.languageRow}, "language" shows ${JSON.stringify(language.sections)} with the Language row shown=${language.languageRow} (want ${!mac}), the app sets hidden on the row=${spelling.languageRowHiddenAttr}, "zzzz" line="${none.empty}", "google" shows ${JSON.stringify(storage.sections)}, after the clear the sections=${JSON.stringify(afterClear.sections)}, ${MOD_KEY}+F puts the caret in the box=${findKey.inBox} with the find panel open=${findKey.find}, first Escape: box="${afterEscape.facts.box}", dialog open=${afterEscape.open}, second Escape closed it=${closed}`,
  )
}

// Round 20, C1 item 1: `Mod-k` opens the inline link form in place of
// `window.prompt`. This selects a typed word, adds a link through the form,
// and checks that focus returns to the editor.
async function runInlineLinkCheck(rows, page) {
  const word = "desktoplinkword"
  const href = "https://example.com/verify-desktop"
  await openFreshParagraphAfter(page, "PaletteBoldMarker")
  await page.keyboard.type(word)
  for (let index = 0; index < word.length; index += 1) await page.keyboard.press("Shift+ArrowLeft")
  const selected = await page.evaluate(() => String(window.getSelection()))
  await page.keyboard.press(`${MOD_KEY}+k`)
  const formShown = await page
    .locator(".x-inline-form")
    .waitFor({ timeout: 5000 })
    .then(
      () => true,
      () => false,
    )
  const focusInForm = (await describeActiveElement(page)).includes("x-inline-form-input")
  await page.keyboard.type(href)
  await page.keyboard.press("Enter")
  const linkTexts = await page.locator(`#editor-root .ProseMirror a[href="${href}"]`).allTextContents()
  const focusAfter = await describeActiveElement(page)
  const formGone = (await page.locator(".x-inline-form").count()) === 0
  addResult(
    rows,
    "Inline link: Mod-k opens the form, Enter adds the link, focus returns to the editor",
    selected === word && formShown && focusInForm && linkTexts.join("") === word && formGone && focusAfter.includes("ProseMirror"),
    `selected="${selected}", form shown=${formShown}, focus in form=${focusInForm}, <a> texts=${JSON.stringify(linkTexts)}, form closed=${formGone}, focus after="${focusAfter}"`,
  )
}

// Round 22, paste as plain text. The main process writes HTML with bold
// text and a plain-text version to the real system clipboard. Mod-v must
// keep the bold, and Mod-Shift-v must paste the text with no formatting.
// The plain paste reads the clipboard through the native bridge
// (`clipboard:read-text`), so the check also reads which bridge methods the
// page has.
async function runPastePlainTextCheck(rows, page, electronApp) {
  const label = "Paste as plain text: Mod-Shift-v drops the formatting through the native bridge, Mod-v keeps it"
  // Electron 44 `clipboard.write` takes an array of `ClipboardItem`.
  const writeClipboard = (html, text) =>
    electronApp.evaluate(
      ({ clipboard, ClipboardItem }, value) => clipboard.write([new ClipboardItem({ "text/html": value.html, "text/plain": value.text })]),
      { html, text },
    )
  const startRoom = await currentRoom(page)
  await page.getByRole("button", { name: "New document", exact: true }).click()
  await waitForRoomChange(page, startRoom)
  await page.locator("#editor-root .milkdown").first().waitFor({ timeout: WINDOW_READY_TIMEOUT_MS })
  await page.locator("#editor-root .milkdown [contenteditable='true']").first().click()
  await page.keyboard.type("paste check ")

  await writeClipboard("<p><strong>DesktopRichWord</strong> rich</p>", "DesktopRichWord rich")
  await page.keyboard.press(`${MOD_KEY}+v`)
  const normalBold = await page
    .waitForFunction(() => Array.from(document.querySelectorAll("#editor-root .ProseMirror strong")).some((el) => el.textContent === "DesktopRichWord"), null, { timeout: 5000 })
    .then(
      () => true,
      () => false,
    )

  await page.keyboard.press("Enter")
  await writeClipboard("<p><strong>DesktopPlainWord</strong> **md**</p>", "DesktopPlainWord **md**")
  await page.keyboard.press(`${MOD_KEY}+Shift+v`)
  const plainPasted = await page
    .waitForFunction(() => (document.querySelector("#editor-root .ProseMirror")?.textContent ?? "").includes("DesktopPlainWord **md**"), null, { timeout: 5000 })
    .then(
      () => true,
      () => false,
    )
  const formatted = await page.evaluate(() =>
    Array.from(document.querySelectorAll("#editor-root .ProseMirror :is(strong, em, b, i)")).map((el) => el.textContent ?? ""),
  )
  const bridge = await page.evaluate(() => Object.keys(window.xEditorHostClipboard ?? {}).sort())
  addResult(
    rows,
    label,
    normalBold && plainPasted && !formatted.some((text) => text.includes("DesktopPlainWord")) && bridge.includes("readText"),
    `Mod-v kept <strong>=${normalBold}, Mod-Shift-v pasted the text=${plainPasted}, formatted texts=${JSON.stringify(formatted)}, bridge methods=${JSON.stringify(bridge)}`,
  )
}

// Unit 24A, W1: a 1 x 1 red PNG.
const RED_PIXEL_PNG_BASE64 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg=="

// Unit 24A, W1 phase 1, and unit 35A. Crepe gave a pasted image file a
// `blob:` link, which does not sync. The main process puts a PNG image on the
// real system clipboard, and Mod-v pastes it. This run links no sync folder,
// so the desktop app cannot add the image. A paste and a drop of an image
// file made by the page (no path on disk) must each add no image, not even a
// `blob:` one, and must each show the message of
// `packages/desktop/src/main/images/image-sync.ts` in the app alert. Before
// 35A the row expected the messages of the Files table and of the Markdown
// import.
async function runImageRefusalCheck(rows, page, electronApp) {
  const label = "Image file: a paste and a drop add no blob: image, and each shows a message"
  const wantMessage = "Link a sync folder in Settings before you drop or paste images."
  const visibleAlert = () =>
    page
      .waitForFunction(() => {
        const alert = document.querySelector(".x-app-alert")
        return alert instanceof HTMLElement && !alert.hidden ? (alert.querySelector(".x-app-alert-text")?.textContent ?? "") : ""
      }, null, { timeout: 5000 })
      .then(
        (handle) => handle.jsonValue(),
        () => "",
      )
  const startRoom = await currentRoom(page)
  await page.getByRole("button", { name: "New document", exact: true }).click()
  await waitForRoomChange(page, startRoom)
  await page.locator("#editor-root .milkdown").first().waitFor({ timeout: WINDOW_READY_TIMEOUT_MS })
  await page.locator("#editor-root .milkdown [contenteditable='true']").first().click()
  await page.keyboard.type("image check ")
  await electronApp.evaluate(({ clipboard, ClipboardItem }, base64) => clipboard.write([new ClipboardItem({ "image/png": new Blob([Buffer.from(base64, "base64")], { type: "image/png" }) })]), RED_PIXEL_PNG_BASE64)
  await page.keyboard.press(`${MOD_KEY}+v`)
  const pasteMessage = await visibleAlert()
  await page.locator(".x-app-alert-dismiss").click().catch(() => {})
  const readImages = () => page.evaluate(() => Array.from(document.querySelectorAll("#editor-root img")).map((img) => img.getAttribute("src") ?? ""))
  const afterPaste = await readImages()

  const box = await page.locator("#editor-root .ProseMirror").boundingBox()
  await page.evaluate(
    ({ base64, x, y }) => {
      const bytes = Uint8Array.from(atob(base64), (character) => character.charCodeAt(0))
      const data = new DataTransfer()
      data.items.add(new File([bytes], "dropped.png", { type: "image/png" }))
      const target = document.querySelector("#editor-root .ProseMirror")
      target?.dispatchEvent(new DragEvent("dragover", { dataTransfer: data, clientX: x, clientY: y, bubbles: true, cancelable: true }))
      target?.dispatchEvent(new DragEvent("drop", { dataTransfer: data, clientX: x, clientY: y, bubbles: true, cancelable: true }))
    },
    { base64: RED_PIXEL_PNG_BASE64, x: (box?.x ?? 0) + 40, y: (box?.y ?? 0) + 10 },
  )
  const dropMessage = await visibleAlert()
  await page.waitForTimeout(500)
  const afterDrop = await readImages()
  await page.locator(".x-app-alert-dismiss").click().catch(() => {})
  addResult(
    rows,
    label,
    pasteMessage === wantMessage && dropMessage === wantMessage && afterPaste.length === 0 && afterDrop.length === 0,
    `paste message=${JSON.stringify(pasteMessage)}, <img> srcs after paste=${JSON.stringify(afterPaste)}, drop message=${JSON.stringify(dropMessage)}, <img> srcs after drop=${JSON.stringify(afterDrop)}`,
  )
}

// ---------------------------------------------------------------------------
// Unit 26B: the Files table and the desktop Drive client, against a fake
// Drive server on a loopback port (`lib/fake-drive-server.mjs`). The app
// reaches it through `X_EDITOR_TEST_DRIVE_BASE_URL`, so no request goes to
// Google. The test files live in a temporary folder, the Downloads folder
// of the app points at another one, and the token file is in the temporary
// profile.
// ---------------------------------------------------------------------------

const FILES_ROW = ".x-sidebar-files-row"
const FILE_STORAGE_PANEL = ".x-settings-panel[data-section='file-storage']"

async function openFileStorageSettings(page) {
  await page.keyboard.press(`${MOD_KEY}+Comma`)
  await page.locator(".x-settings-backdrop").waitFor({ state: "visible", timeout: 5000 })
  await page.locator(".x-settings-nav-item", { hasText: "File storage" }).click()
  await page.locator(FILE_STORAGE_PANEL).waitFor({ state: "visible", timeout: 5000 })
}

function fileStorageState(page) {
  return page.locator(".x-settings-file-storage").getAttribute("data-state")
}

async function openFilesView(page) {
  await closeSettings(page)
  if (!(await page.locator(".x-files").isVisible())) await page.locator(FILES_ROW).click()
  await page.locator(".x-files").waitFor({ state: "visible", timeout: 5000 })
}

function readyRowFor(page, name) {
  return page.locator(".x-files-row[data-state='ready']", { has: page.locator(".x-files-name", { hasText: name }) })
}

// A drop of real files from the disk: a hidden file input gets the files
// (so each `File` has its path), and the page drops them on the table.
async function dropFilesOnTable(page, paths) {
  await page.evaluate(() => {
    const input = document.createElement("input")
    input.type = "file"
    input.multiple = true
    input.id = "verify-drag-source"
    input.hidden = true
    document.body.appendChild(input)
  })
  await page.locator("#verify-drag-source").setInputFiles(paths)
  await page.evaluate(() => {
    const input = document.getElementById("verify-drag-source")
    const data = new DataTransfer()
    for (const file of Array.from(input.files ?? [])) data.items.add(file)
    const target = document.querySelector(".x-files")
    target?.dispatchEvent(new DragEvent("dragenter", { dataTransfer: data, bubbles: true, cancelable: true }))
    target?.dispatchEvent(new DragEvent("dragover", { dataTransfer: data, bubbles: true, cancelable: true }))
    target?.dispatchEvent(new DragEvent("drop", { dataTransfer: data, bubbles: true, cancelable: true }))
    input.remove()
  })
}

// Unit 26B-fix, F9: each answer of the x-editor-file scheme carries a
// Content-Security-Policy with sandbox and nosniff. The main process asks
// the scheme with `net.fetch`, the image and the placeholder of a bad id.
async function runSchemeHeaderCheck(rows, electronApp, pixelId) {
  const answers = await electronApp
    .evaluate(async ({ net }, urls) => {
      const read = async (url) => {
        const response = await net.fetch(url)
        await response.arrayBuffer()
        return { status: response.status, headers: Object.fromEntries(response.headers.entries()) }
      }
      return { image: await read(urls[0]), placeholder: await read(urls[1]) }
    }, [`x-editor-file://drive/${pixelId}`, "x-editor-file://drive/not*valid"])
    .catch((error) => ({ error: String(error) }))
  const good = (answer, type) =>
    answer?.status === 200 &&
    answer.headers["content-type"] === type &&
    answer.headers["content-security-policy"] === "default-src 'none'; sandbox" &&
    answer.headers["x-content-type-options"] === "nosniff"
  addResult(
    rows,
    "Files: each answer of the x-editor-file scheme, the image and the placeholder, has the headers content-security-policy: default-src 'none'; sandbox and x-content-type-options: nosniff",
    good(answers.image, "image/png") && good(answers.placeholder, "image/svg+xml"),
    JSON.stringify(answers),
  )
}

// Unit 26B-fix, F10: the Files channels answer only the top frame of the
// main window on the app page. A second hidden window with the same
// preload script and a data: page asks for the status, and the main
// process refuses it. Every other Files row proves that the app page
// still gets its answers.
async function runFilesSenderCheck(rows, electronApp) {
  const preloadPath = path.join(DESKTOP_DIR, "dist", "preload", "index.js")
  const result = await electronApp
    .evaluate(async ({ BrowserWindow }, preload) => {
      const other = new BrowserWindow({ show: false, webPreferences: { preload, contextIsolation: true, sandbox: true, nodeIntegration: false } })
      try {
        await other.loadURL("data:text/html,<p>not the app page</p>")
        return await other.webContents.executeJavaScript(
          "typeof window.xEditorHostFiles === 'object' ? window.xEditorHostFiles.getStatus().then(() => 'answered', (error) => 'refused: ' + String(error && error.message)) : 'no bridge'",
        )
      } finally {
        other.destroy()
      }
    }, preloadPath)
    .catch((error) => `evaluate failed: ${String(error)}`)
  addResult(
    rows,
    "Files: a window that is not the app page gets no answer from the File storage channels, even with the preload script",
    typeof result === "string" && result.startsWith("refused: ") && result.includes("x-editor refused a File storage request from a frame that is not the app page."),
    `answer to the data: page=${JSON.stringify(result)}`,
  )
}

async function runFilesChecks(rows, page, electronApp, context) {
  const { fakeDrive, filesDir, downloadsDir, userDataDir, hub } = context
  const notes = path.join(filesDir, "verify-notes.txt")
  const pixel = path.join(filesDir, "verify-pixel.png")
  const large = path.join(filesDir, "verify-progress.bin")
  const tooLarge = path.join(filesDir, "verify-too-large.bin")
  const notesBytes = Buffer.from(`x-editor verify-desktop ${new Date().toISOString()}\n`)
  await writeFile(notes, notesBytes)
  await writeFile(pixel, Buffer.from(RED_PIXEL_PNG_BASE64, "base64"))
  await writeFile(large, Buffer.alloc(9 * 1024 * 1024, 7))
  await writeFile(tooLarge, "")
  await truncate(tooLarge, 100 * 1024 * 1024 + 1)
  await electronApp.evaluate(({ app }, dir) => app.setPath("downloads", dir), downloadsDir)

  // A new, empty document, so Insert has a clean place.
  const startRoom = await currentRoom(page)
  await page.getByRole("button", { name: "New document", exact: true }).click()
  await waitForRoomChange(page, startRoom)
  await page.locator("#editor-root .milkdown [contenteditable='true']").first().click()
  await page.keyboard.type("Files check ")

  // 1. The Files row and the table.
  await page.locator(FILES_ROW).click()
  const viewShown = await page.locator(".x-files").waitFor({ state: "visible", timeout: 5000 }).then(() => true, () => false)
  const documentHidden = await page.locator("#document-row").isHidden()
  const focus = await describeActiveElement(page)
  const emptyText = ((await page.locator(".x-files-empty").textContent()) ?? "").trim()
  addResult(
    rows,
    'Files: the pinned "Files" row opens the Files table in place of the document, with the focus on its heading',
    viewShown && documentHidden && focus.includes("x-files-title") && emptyText.startsWith("No files yet"),
    `view shown=${viewShown}, document hidden=${documentHidden}, focus=${focus}, empty text=${JSON.stringify(emptyText)}`,
  )

  // 2. Settings, File storage: the login through the fake Google login.
  await openFileStorageSettings(page)
  const before = await fileStorageState(page)
  await page.locator(".x-settings-file-storage-login").click()
  const loggedIn = await page.waitForFunction(() => document.querySelector(".x-settings-file-storage")?.getAttribute("data-state") === "logged-in", null, { timeout: 15000 }).then(() => true, () => false)
  const summary = ((await page.locator(".x-settings-file-storage-summary").textContent()) ?? "").trim()
  const protection = ((await page.locator(".x-settings-file-storage-protection").textContent()) ?? "").trim()
  const tokenFile = path.join(userDataDir, "google-drive-token.json")
  let tokenMode = "missing"
  try {
    tokenMode = ((await stat(tokenFile)).mode & 0o777).toString(8)
  } catch {
    tokenMode = "missing"
  }
  // The main process reads the fake address, so no request goes to Google.
  const mainBaseUrl = await electronApp.evaluate(() => process.env["X_EDITOR_TEST_DRIVE_BASE_URL"] ?? null)
  const fakeLine = mainBaseUrl === fakeDrive.baseUrl
  addResult(
    rows,
    "Settings, File storage: Log in runs the loopback login against the fake Google, shows the account, and keeps the token in a mode-600 file",
    before === "logged-out" && loggedIn && summary === `Logged in to Google as ${fakeDrive.state.email}.` && tokenMode === "600" && fakeDrive.state.consentCount === 1 && fakeLine,
    `state before=${before}, logged in=${loggedIn}, summary=${JSON.stringify(summary)}, protection=${JSON.stringify(protection)}, token file mode=${tokenMode}, consent requests=${fakeDrive.state.consentCount}, Drive address of the main process=${mainBaseUrl}`,
  )

  // 3. A drag of two files onto the table.
  await openFilesView(page)
  await dropFilesOnTable(page, [notes, pixel])
  const bothReady = await page.waitForFunction(() => document.querySelectorAll(".x-files-row[data-state='ready']").length >= 2, null, { timeout: 20000 }).then(() => true, () => false)
  const tableRows = await page.locator(".x-files-row").evaluateAll((elements) => elements.map((row) => [row.querySelector(".x-files-name")?.textContent, row.dataset.state, row.querySelector(".x-files-col-machine")?.textContent]))
  const stored = fakeDrive.files().filter((file) => file.name.startsWith("verify-"))
  const folder = fakeDrive.files().find((file) => file.name === "x-editor files")
  const storedNotes = stored.find((file) => file.name === "verify-notes.txt")
  let onHub = null
  await waitForAsync(async () => {
    const remote = await readRemoteFileRows(hub.hubUrl)
    if (remote.rows.filter((row) => row.state === "ready" && typeof row.driveId === "string").length >= 2 && remote.folderId === folder?.id) onHub = remote
    return onHub !== null
  }, SYNC_TIMEOUT_MS)
  addResult(
    rows,
    "Files: a drag of a text file and a PNG onto the table uploads both into the folder \"x-editor files\" of the fake Drive, and the rows and the folder id reach the hub",
    bothReady && stored.length === 2 && storedNotes?.parents?.[0] === folder?.id && Buffer.compare(storedNotes?.bytes ?? Buffer.alloc(0), notesBytes) === 0 && Boolean(onHub),
    `ready rows=${bothReady}, rows=${JSON.stringify(tableRows)}, fake Drive files=${JSON.stringify(stored.map((file) => [file.name, file.mimeType, file.bytes?.length]))}, folder=${folder?.id}, hub rows=${onHub ? onHub.rows.length : "not synced"}, hub folder id=${onHub ? onHub.folderId : "none"}`,
  )

  // 4. Progress of a 9 MB upload, in 4 MiB chunks, each slowed down.
  fakeDrive.setPutDelay(900)
  await page.locator(".x-files-picker").setInputFiles(large)
  const progressSeen = await page
    .waitForFunction(() => {
      const bar = document.querySelector(".x-files-row[data-state='uploading'] .x-files-progress")
      return bar instanceof HTMLProgressElement && !bar.hidden && bar.value > 0 && bar.value < 100 ? { value: bar.value, label: bar.getAttribute("aria-label"), status: bar.parentElement?.querySelector(".x-files-row-status")?.textContent } : null
    }, null, { timeout: 15000, polling: 50 })
    .then((handle) => handle.jsonValue(), () => null)
  const largeReady = await readyRowFor(page, "verify-progress.bin").waitFor({ timeout: 20000 }).then(() => true, () => false)
  fakeDrive.setPutDelay(0)
  const largeStored = fakeDrive.files().find((file) => file.name === "verify-progress.bin")
  addResult(
    rows,
    "Files: a 9 MB upload shows a progress bar between 0 and 100 percent, then the row is ready",
    progressSeen !== null && largeReady && largeStored?.bytes?.length === 9 * 1024 * 1024 && (largeStored?.chunkCount ?? 0) >= 3,
    `progress seen=${JSON.stringify(progressSeen)}, ready=${largeReady}, stored bytes=${largeStored?.bytes?.length}, chunks=${largeStored?.chunkCount}`,
  )

  // 5. The 100 MB limit.
  const sessionsBefore = fakeDrive.state.requests.filter((request) => request.method === "POST" && request.path.startsWith("/upload/")).length
  const rowsBefore = await page.locator(".x-files-row").count()
  await page.locator(".x-files-picker").setInputFiles(tooLarge)
  const limitMessage = await page.waitForFunction(() => document.querySelector(".x-files-message-text")?.textContent ?? "", null, { timeout: 5000 }).then((handle) => handle.jsonValue(), () => "")
  await page.waitForTimeout(300)
  const sessionsAfter = fakeDrive.state.requests.filter((request) => request.method === "POST" && request.path.startsWith("/upload/")).length
  const rowsAfter = await page.locator(".x-files-row").count()
  addResult(
    rows,
    "Files: a file over 100 MB is refused before the upload starts, with a message that names the limit",
    limitMessage.includes("verify-too-large.bin") && limitMessage.includes("limit of 100 MB") && sessionsAfter === sessionsBefore && rowsAfter === rowsBefore,
    `message=${JSON.stringify(limitMessage)}, upload sessions before=${sessionsBefore}, after=${sessionsAfter}, rows before=${rowsBefore}, after=${rowsAfter}`,
  )
  await page.locator(".x-files-message-dismiss").click()

  // 6. Insert: a chip for the text file, an inline image for the PNG.
  const notesId = storedNotes?.id ?? ""
  const pixelId = stored.find((file) => file.name === "verify-pixel.png")?.id ?? ""
  await readyRowFor(page, "verify-notes.txt").getByRole("button", { name: "Insert verify-notes.txt in the open document" }).click()
  const chip = page.locator(`#editor-root a[href='https://drive.google.com/file/d/${notesId}/view']`)
  const chipShown = await chip.waitFor({ timeout: 5000 }).then(() => true, () => false)
  const chipLook = await chip.evaluate((element) => ({ text: element.textContent, radius: getComputedStyle(element).borderRadius })).catch(() => null)
  const afterInsertFocus = await describeActiveElement(page)
  addResult(
    rows,
    "Files: Insert adds a link chip with the Drive view address to the open document, and the focus goes back to the editor",
    chipShown && chipLook?.text === "verify-notes.txt" && chipLook?.radius === "999px" && afterInsertFocus.includes("ProseMirror"),
    `chip shown=${chipShown}, chip=${JSON.stringify(chipLook)}, focus=${afterInsertFocus}`,
  )

  await openFilesView(page)
  await readyRowFor(page, "verify-pixel.png").getByRole("button", { name: "Insert verify-pixel.png in the open document" }).click()
  const image = await page
    .waitForFunction((id) => {
      const img = [...document.querySelectorAll("#editor-root img")].find((candidate) => candidate.getAttribute("src") === `x-editor-file://drive/${id}`)
      return img && img.complete && img.naturalWidth > 0 ? { src: img.getAttribute("src"), width: img.naturalWidth, height: img.naturalHeight } : null
    }, pixelId, { timeout: 10000 })
    .then((handle) => handle.jsonValue(), () => null)
  // Unit 28B: the Markdown source of Side by side shows the stored form.
  await page.getByRole("radio", { name: "Side by side" }).click()
  const exported = (await waitForSourceText(page, (text) => text.includes("verify-pixel.png"), 5000))?.text ?? ""
  await page.getByRole("radio", { name: "Editor" }).click()
  addResult(
    rows,
    "Files: Insert of the PNG shows the image inline through the x-editor-file scheme, and the Markdown keeps the Drive view addresses",
    image !== null && image.width === 1 && exported.includes(`![verify-pixel.png](https://drive.google.com/file/d/${pixelId}/view)`) && exported.includes(`[verify-notes.txt](https://drive.google.com/file/d/${notesId}/view)`),
    `image=${JSON.stringify(image)}, export text=${JSON.stringify(exported.slice(0, 260))}`,
  )

  // Unit 26B-fix, F9 and F10.
  await runSchemeHeaderCheck(rows, electronApp, pixelId)
  await runFilesSenderCheck(rows, electronApp)

  // 7. Download.
  await openFilesView(page)
  await readyRowFor(page, "verify-notes.txt").getByRole("button", { name: "Download verify-notes.txt" }).click()
  const savedMessage = await page.waitForFunction(() => {
    const text = document.querySelector(".x-files-message-text")?.textContent ?? ""
    return text.startsWith("Saved") ? text : null
  }, null, { timeout: 10000 }).then((handle) => handle.jsonValue(), () => "")
  const savedPath = path.join(downloadsDir, "verify-notes.txt")
  const savedBytes = await readFile(savedPath).catch(() => null)
  addResult(
    rows,
    "Files: Download saves the file in the Downloads folder of the app with the same bytes",
    savedMessage.includes(savedPath) && savedBytes !== null && Buffer.compare(savedBytes, notesBytes) === 0,
    `message=${JSON.stringify(savedMessage)}, file=${savedPath}, same bytes=${savedBytes !== null && Buffer.compare(savedBytes, notesBytes) === 0}`,
  )

  // 8. Remove with Undo.
  const notesRow = readyRowFor(page, "verify-notes.txt")
  await notesRow.getByRole("button", { name: "Remove verify-notes.txt" }).focus()
  await page.keyboard.press("Enter")
  const removedFromTable = await notesRow.waitFor({ state: "detached", timeout: 5000 }).then(() => true, () => false)
  const trashed = await waitForCondition(() => fakeDrive.file(notesId)?.trashed === true, 5000)
  const toast = ((await page.locator(".x-undo-toast-text").textContent()) ?? "").trim()
  const undoFocused = await page.evaluate(() => document.activeElement?.classList.contains("x-undo-toast-action") ?? false)
  await page.locator(".x-undo-toast-action").click()
  const back = await readyRowFor(page, "verify-notes.txt").waitFor({ timeout: 5000 }).then(() => true, () => false)
  const untrashed = await waitForCondition(() => fakeDrive.file(notesId)?.trashed === false, 5000)
  const focusAfterUndo = await describeActiveElement(page)
  addResult(
    rows,
    "Files: Remove moves the Drive file to the Drive trash and removes the row, and Undo brings both back",
    removedFromTable && trashed && toast === "Removed verify-notes.txt" && undoFocused && back && untrashed,
    `row removed=${removedFromTable}, Drive trash=${trashed}, toast=${JSON.stringify(toast)}, Undo focused after a keyboard Remove=${undoFocused}, row back=${back}, out of the Drive trash=${untrashed}, focus after Undo=${focusAfterUndo}`,
  )

  // 9. invalid_grant shows "Log in again".
  await openFileStorageSettings(page)
  await page.locator(".x-settings-file-storage-clear").click()
  const cacheText = await page.waitForFunction(() => {
    const text = document.querySelector(".x-settings-file-storage-cache-size")?.textContent ?? ""
    return text.includes(": 0 bytes") ? text : null
  }, null, { timeout: 5000 }).then((handle) => handle.jsonValue(), () => "")
  await closeSettings(page)
  fakeDrive.expireAccessTokens()
  fakeDrive.setInvalidGrant(true)
  await openFilesView(page)
  await readyRowFor(page, "verify-pixel.png").getByRole("button", { name: "Download verify-pixel.png" }).click()
  const expiredMessage = await page.waitForFunction(() => {
    const text = document.querySelector(".x-files-message-text")?.textContent ?? ""
    return text.includes("did not download") ? text : null
  }, null, { timeout: 10000 }).then((handle) => handle.jsonValue(), () => "")
  const settingsButton = await page.locator(".x-files-settings").isVisible()
  await page.locator(".x-files-settings").click().catch(() => {})
  await page.locator(FILE_STORAGE_PANEL).waitFor({ state: "visible", timeout: 5000 }).catch(() => {})
  const expiredState = await fileStorageState(page)
  const againLabel = ((await page.locator(".x-settings-file-storage-login").textContent()) ?? "").trim()
  fakeDrive.setInvalidGrant(false)
  await page.locator(".x-settings-file-storage-login").click()
  const loggedInAgain = await page.waitForFunction(() => document.querySelector(".x-settings-file-storage")?.getAttribute("data-state") === "logged-in", null, { timeout: 15000 }).then(() => true, () => false)
  addResult(
    rows,
    "Settings, File storage: a refresh token that Google refuses (invalid_grant) shows Log in again, and Log in again works; Clear cache empties the image cache",
    expiredMessage.includes("log in again") && settingsButton && expiredState === "login-expired" && againLabel === "Log in again" && loggedInAgain && cacheText.includes("0 bytes"),
    `message=${JSON.stringify(expiredMessage)}, settings button=${settingsButton}, state=${expiredState}, button=${JSON.stringify(againLabel)}, logged in again=${loggedInAgain}, cache after Clear cache=${JSON.stringify(cacheText)}`,
  )

  // 10. Log out. Unit 26B-logout: Log out deletes the token of this machine
  // only and sends no revoke to Google, because a revoke can end the login
  // of the other machines too.
  const revokedBefore = fakeDrive.state.revokedCount
  const logoutNote = ((await page.locator(".x-settings-file-storage-logout-note").textContent()) ?? "").trim()
  const logoutNoteOk = logoutNote.includes("this machine only") && logoutNote.includes("https://myaccount.google.com/connections")
  await page.locator(".x-settings-file-storage-logout").click()
  const loggedOut = await page.waitForFunction(() => document.querySelector(".x-settings-file-storage")?.getAttribute("data-state") === "logged-out", null, { timeout: 10000 }).then(() => true, () => false)
  const tokenGone = !existsSync(tokenFile)
  await closeSettings(page)
  await openFilesView(page)
  await page.locator(".x-files-picker").setInputFiles(notes)
  const loginMessage = await page.waitForFunction(() => {
    const text = document.querySelector(".x-files-message-text")?.textContent ?? ""
    return text.includes("Log in to Google first") ? text : null
  }, null, { timeout: 5000 }).then((handle) => handle.jsonValue(), () => "")
  addResult(
    rows,
    "Settings, File storage: Log out deletes the token file of this machine only, sends no revoke to the fake Google, says so next to the button, and an upload then asks for a login",
    loggedOut && tokenGone && fakeDrive.state.revokedCount === revokedBefore && logoutNoteOk && loginMessage.length > 0,
    `logged out=${loggedOut}, token file gone=${tokenGone}, revoke calls=${fakeDrive.state.revokedCount - revokedBefore}, note=${JSON.stringify(logoutNote)}, message=${JSON.stringify(loginMessage)}`,
  )
  await page.keyboard.press("Escape")

  // 11. Unit 26B-fix, F2: Log in again, with the safe-storage cipher.
  await runSafeStorageLoginCheck(rows, page, { fakeDrive, userDataDir })
}

// ---------------------------------------------------------------------------
// Unit 26B-fix, F2: the safe-storage cipher and the login status file.
// The app runs with X_EDITOR_TEST_SAFE_STORAGE=1 and the test key store of
// Chromium (`--use-mock-keychain` on macOS, `--password-store=basic` on
// Linux), so `safeStorage` encrypts the token and the Keychain or keyring
// of the user stays untouched. The proof: the token file decrypts with the
// fixed key of the test key store, and with no other key.
// ---------------------------------------------------------------------------

const LOGIN_STATUS_FILE = "drive-login-status.json"

function testKeyStoreArgs() {
  return process.platform === "darwin" ? ["--use-mock-keychain"] : process.platform === "linux" ? ["--password-store=basic"] : []
}

// Decrypts a "v10" value of Chromium OSCrypt with the fixed key of the test
// key store: the mock Keychain password on macOS, the "basic" password on
// Linux. Null when the key does not fit, for example for a value that the
// real Keychain encrypted.
function decryptWithTestKey(base64) {
  const data = Buffer.from(base64, "base64")
  if (data.subarray(0, 3).toString("latin1") !== "v10") return null
  const [password, iterations] = process.platform === "darwin" ? ["mock_password", 1003] : ["peanuts", 1]
  try {
    const decipher = createDecipheriv("aes-128-cbc", pbkdf2Sync(password, "saltysalt", iterations, 16, "sha1"), Buffer.alloc(16, " "))
    return Buffer.concat([decipher.update(data.subarray(3)), decipher.final()]).toString("utf8")
  } catch {
    return null
  }
}

async function readJsonFile(file) {
  try {
    return JSON.parse(await readFile(file, "utf-8"))
  } catch {
    return null
  }
}

// The facts of the token file, with no token text: the protection, whether
// the data holds token text in the clear, and whether it decrypts with the
// test key to a token with a refresh token.
async function tokenFileFacts(userDataDir) {
  const file = await readJsonFile(path.join(userDataDir, "google-drive-token.json"))
  if (!file) return { exists: false }
  const data = typeof file.data === "string" ? file.data : ""
  const clear = decryptWithTestKey(data)
  let decryptsToToken = false
  try {
    decryptsToToken = clear !== null && typeof JSON.parse(clear).refreshToken === "string"
  } catch {
    decryptsToToken = false
  }
  return { exists: true, protection: file.protection, plainTokenText: data.includes("refreshToken"), decryptsWithTestKey: decryptsToToken }
}

async function runSafeStorageLoginCheck(rows, page, { fakeDrive, userDataDir }) {
  await openFileStorageSettings(page)
  await page.locator(".x-settings-file-storage-login").click()
  const loggedIn = await page.waitForFunction(() => document.querySelector(".x-settings-file-storage")?.getAttribute("data-state") === "logged-in", null, { timeout: 15000 }).then(() => true, () => false)
  const protectionText = ((await page.locator(".x-settings-file-storage-protection").textContent()) ?? "").trim()
  await closeSettings(page)
  let status = null
  await waitForAsync(async () => {
    status = await readJsonFile(path.join(userDataDir, LOGIN_STATUS_FILE))
    return status?.login?.state === "logged-in"
  }, 5000)
  const token = await tokenFileFacts(userDataDir)
  const statusText = await readFile(path.join(userDataDir, LOGIN_STATUS_FILE), "utf-8").catch(() => "")
  const backend = process.platform === "darwin" ? "keychain" : "basic_text"
  addResult(
    rows,
    "File storage: with the safe-storage cipher and the test key store, the token file holds no token text and decrypts with the test key only, and the login status file names the login, the account, and the protection, with no secret",
    loggedIn &&
      token.exists &&
      token.protection === "safe-storage" &&
      !token.plainTokenText &&
      token.decryptsWithTestKey &&
      status?.login?.state === "logged-in" &&
      status.login.email === fakeDrive.state.email &&
      status.login.protection === "safe-storage" &&
      status.login.storageBackend === backend &&
      status.login.tokenFileMode === "600" &&
      status.client?.source === "environment" &&
      !statusText.includes("fake-access-") &&
      !statusText.includes("fake-refresh-") &&
      !statusText.includes("fake-verify-desktop-secret"),
    `logged in=${loggedIn}, Settings protection=${JSON.stringify(protectionText)}, token file=${JSON.stringify(token)}, status login=${JSON.stringify(status?.login ?? null)}, client=${JSON.stringify(status?.client ?? null)}, status file has a token or the secret=${statusText.includes("fake-access-") || statusText.includes("fake-refresh-") || statusText.includes("fake-verify-desktop-secret")}`,
  )
}

// After the restart of the window size check: the new app process read the
// encrypted token, and its token check at the start made one authorized
// Drive call.
async function runLoginAfterRestartCheck(rows, { fakeDrive, userDataDir, aboutBefore }) {
  let status = null
  await waitForAsync(async () => {
    status = await readJsonFile(path.join(userDataDir, LOGIN_STATUS_FILE))
    return status?.startupCheck?.result !== undefined && status.startupCheck.result !== "running"
  }, 10000)
  const aboutAfter = fakeDrive.state.requests.filter((request) => request.path === "/drive/v3/about").length
  addResult(
    rows,
    "File storage: after a restart of the app, the token check at the start decrypts the safe-storage token, makes one authorized Drive call, and the login status file says ok and logged in",
    status?.startupCheck?.result === "ok" && status.login?.state === "logged-in" && status.login.protection === "safe-storage" && aboutAfter > aboutBefore,
    `startup check=${JSON.stringify(status?.startupCheck ?? null)}, login state=${status?.login?.state}, protection=${status?.login?.protection}, about calls before the restart=${aboutBefore}, after=${aboutAfter}`,
  )
}

// Unit 24A, O2: Pin in the sidebar moves an older document to the top of
// the list, the pin survives a reload, and Unpin puts the document back.
async function runPinCheck(rows, page) {
  const label = "Pin: the sidebar Pin button moves a document to the top, and the order survives a reload"
  const titles = () => page.locator(".x-sidebar-item-title").allTextContents()
  const names = ["Verify Order Older", "Verify Order Newer"]
  for (const name of names) {
    const before = await currentRoom(page)
    await page.getByRole("button", { name: "New document", exact: true }).click()
    await waitForRoomChange(page, before)
    await page.locator("#editor-root .milkdown").first().waitFor({ timeout: WINDOW_READY_TIMEOUT_MS })
    const field = page.locator(".x-title-input")
    await field.click()
    await field.fill(name)
    await field.press("Enter")
    await page.waitForFunction((title) => document.querySelector(".x-sidebar-item.is-current .x-sidebar-item-title")?.textContent === title, name, { timeout: 5000 }).catch(() => {})
  }
  const before = await titles()
  const olderRow = rowOfTitle(page, "Verify Order Older")
  await rowMenuClick(page, olderRow, "pin")
  const afterPin = await titles()
  const focusAfterPin = await describeActiveElement(page)
  // WHY no wait before the reload: the reload comes a few milliseconds after
  // the click, before IndexedDB commits the pin. On my-mini that lost the
  // pin until the unload journal of `@x-editor/sync` existed. This row
  // checks that journal. Do not add a wait here.
  await page.reload()
  await page.locator("#editor-root .milkdown").first().waitFor({ timeout: WINDOW_READY_TIMEOUT_MS })
  await page.waitForFunction(() => document.querySelectorAll(".x-sidebar-item").length > 1, null, { timeout: 5000 }).catch(() => {})
  const afterReload = await titles()
  const unpinShown = (await rowMenuLabel(page, olderRow, "pin")) === "Unpin" ? 1 : 0
  const pinnedRows = await page.locator(".x-sidebar-item.is-pinned").count()
  // Leaves no pin behind for the checks that follow.
  await rowMenuClick(page, olderRow, "pin").catch(() => {})
  const afterUnpin = await titles()
  addResult(
    rows,
    label,
    before[0] === names[1] &&
      afterPin[0] === names[0] &&
      afterReload[0] === names[0] &&
      unpinShown === 1 &&
      pinnedRows === 1 &&
      focusAfterPin.includes("x-sidebar-item-menu") &&
      afterUnpin[0] === names[1],
    `before=${JSON.stringify(before.slice(0, 3))}, after Pin=${JSON.stringify(afterPin.slice(0, 3))}, focus after Pin="${focusAfterPin}", after reload=${JSON.stringify(afterReload.slice(0, 3))}, Unpin menu items=${unpinShown}, pinned rows=${pinnedRows}, after Unpin=${JSON.stringify(afterUnpin.slice(0, 3))}`,
  )
}

// Unit 24B: typed text survives a reload that comes at once after the last
// key. The hub address at this point names the in-process hub, which the
// toggle check stopped, so the local IndexedDB copy is the only copy.
// Before the unload journal of the open document, my-mini lost the text
// in 8 of 8 tries (`scripts/diagnose-text-reload.mjs`). Three tries, each
// in a new document. Do not add a wait before the reload.
async function runTextReloadCheck(rows, page) {
  const label = "Text reload: typed text survives a reload at once after the last key, with no hub (3 tries)"
  const tries = []
  for (let index = 1; index <= 3; index += 1) {
    const text = `Verify reload text ${index} ${Math.random().toString(36).slice(2, 8)}`
    const before = await currentRoom(page)
    await page.getByRole("button", { name: "New document", exact: true }).click()
    await waitForRoomChange(page, before)
    const room = await currentRoom(page)
    await page.locator("#editor-root .milkdown [contenteditable='true']").first().click()
    await page.keyboard.type(text)
    await page.reload()
    await page.locator("#editor-root .milkdown").first().waitFor({ timeout: WINDOW_READY_TIMEOUT_MS })
    const sameRoom = (await currentRoom(page)) === room
    const kept = await page
      .waitForFunction((want) => (document.querySelector("#editor-root")?.textContent ?? "").includes(want), text, { timeout: 3000 })
      .then(
        () => true,
        () => false,
      )
    tries.push({ index, sameRoom, kept })
  }
  const connection = (await page.locator(".x-connection-label").textContent().catch(() => "")) ?? ""
  addResult(
    rows,
    label,
    tries.every((entry) => entry.sameRoom && entry.kept) && connection !== "Synced",
    `${tries.map((entry) => `try ${entry.index}: room kept=${entry.sameRoom}, text kept=${entry.kept}`).join("; ")}, connection label="${connection}" (must not be Synced)`,
  )
}

// Unit 24B: a pinned document opens at start. The check pins the second
// row of the list, then loads the page with no `?room=` in the address,
// which is how the app starts. The first row is the pinned one, and that
// document opens (`startDocumentId` in `packages/editor/src/workspace/
// start-document.ts`). Unpin then leaves no pin for the checks after this.
async function runPinnedStartCheck(rows, page) {
  const label = "Start document: with no room in the address, the pinned document opens first"
  const ids = await page.locator(".x-sidebar-item").evaluateAll((items) => items.map((item) => item.dataset.documentId ?? ""))
  const target = ids[1] ?? null
  if (target === null) {
    addResult(rows, label, false, `the list has ${ids.length} rows, and the check needs 2`)
    return
  }
  const targetTitle = (await page.locator(`.x-sidebar-item[data-document-id="${target}"] .x-sidebar-item-title`).textContent()) ?? ""
  const newest = ids[0]
  await rowMenuClick(page, rowOfId(page, target), "pin")
  await page.evaluate(() => {
    const url = new URL(location.href)
    url.searchParams.delete("room")
    location.replace(url.toString())
  })
  await page.waitForFunction(() => new URL(location.href).searchParams.get("room") !== null, null, { timeout: WINDOW_READY_TIMEOUT_MS }).catch(() => {})
  await page.locator("#editor-root .milkdown").first().waitFor({ timeout: WINDOW_READY_TIMEOUT_MS })
  const opened = await currentRoom(page)
  const currentRow = await page.locator(".x-sidebar-item.is-current").getAttribute("data-document-id").catch(() => null)
  const firstRowPinned = await page.locator(".x-sidebar-item").first().evaluate((item) => item.classList.contains("is-pinned")).catch(() => false)
  await rowMenuClick(page, rowOfId(page, target), "pin").catch(() => {})
  const pinsLeft = await page.locator(".x-sidebar-item.is-pinned").count()
  addResult(
    rows,
    label,
    target !== newest && opened === target && currentRow === target && firstRowPinned && pinsLeft === 0,
    `pinned row 2 "${targetTitle}" (${target}), newest row was ${newest}, opened at start=${opened}, current row=${currentRow}, first row pinned=${firstRowPinned}, pins left after Unpin=${pinsLeft}`,
  )
}

function waitForRoomChange(page, previousRoom) {
  return page
    .waitForFunction((previous) => new URL(location.href).searchParams.get("room") !== previous, previousRoom, { timeout: SYNC_TIMEOUT_MS })
    .catch(() => {})
}

// Round 19, I2: `Mod-p` opens quick open, and Enter switches documents
// through the same switch queue the sidebar uses. The check needs a
// document with a unique title. It starts a new document with a level-1
// heading, which section 2.6 turns into the title after its 5-second
// debounce, so this check also covers the derived title. It then opens a
// second new document and quick-opens the first one by that title.
async function runQuickOpenCheck(rows, page) {
  const targetTitle = "Verify Quick Open Target"
  const startRoom = await currentRoom(page)
  await page.getByRole("button", { name: "New document", exact: true }).click()
  await waitForRoomChange(page, startRoom)
  const targetRoom = await currentRoom(page)
  await page.locator("#editor-root .milkdown [contenteditable='true']").first().click()
  await setHeading(page, "1")
  await page.keyboard.type(targetTitle)
  const titled = await page
    .waitForFunction((title) => Array.from(document.querySelectorAll(".x-sidebar-item-title")).some((el) => el.textContent === title), targetTitle, {
      timeout: 15000,
    })
    .then(
      () => true,
      () => false,
    )

  await page.getByRole("button", { name: "New document", exact: true }).click()
  await waitForRoomChange(page, targetRoom)
  const otherRoom = await currentRoom(page)
  await page.locator("#editor-root .milkdown").first().waitFor({ timeout: WINDOW_READY_TIMEOUT_MS })

  await page.keyboard.press(`${MOD_KEY}+p`)
  await page.locator(".x-palette-backdrop:not([hidden])").waitFor({ timeout: 5000 }).catch(() => {})
  await page.keyboard.type("quick open target")
  const filteredRows = await page.locator(".x-palette-option-label").allTextContents()
  await page.keyboard.press("Enter")
  const switched = await page
    .waitForFunction((room) => new URL(location.href).searchParams.get("room") === room, targetRoom, { timeout: SYNC_TIMEOUT_MS })
    .then(
      () => true,
      () => false,
    )
  // A failed run must not leave the palette open over the page, or every
  // later check fails on a click the backdrop takes.
  if (await page.locator(".x-palette-backdrop").isVisible()) await page.keyboard.press("Escape")
  await page.locator("#editor-root .milkdown").first().waitFor({ timeout: WINDOW_READY_TIMEOUT_MS })
  const editorText = (await page.locator("#editor-root").textContent()) ?? ""

  addResult(
    rows,
    "Quick open: Mod-p finds a document by title, and Enter switches to it",
    titled && otherRoom !== targetRoom && filteredRows.length === 1 && switched && editorText.includes(targetTitle),
    `title derived=${titled}, target room="${targetRoom}", other room="${otherRoom}", rows for "quick open target"=${JSON.stringify(filteredRows)}, switched to the target=${switched}, editor shows the target heading=${editorText.includes(targetTitle)}`,
  )
}

// Unit 27B: a query that matches the title of a document lists the
// documents first. A query with no title match keeps the commands first.
async function runPaletteRankingCheck(rows, page) {
  const suffix = Math.random().toString(36).slice(2, 8)
  const title = `Theme Ranking ${suffix}`
  const startRoom = await currentRoom(page)
  await page.getByRole("button", { name: "New document", exact: true }).click()
  await waitForRoomChange(page, startRoom)
  await page.locator(".x-title-input").fill(title)
  await page.keyboard.press("Enter")
  await page.keyboard.type("Ranking body.")
  const groupsFor = async (query) => {
    await page.locator(".x-palette-input").fill(query)
    return page.locator(".x-palette-list > li").evaluateAll((items) =>
      items.slice(0, 2).map((item) => (item.classList.contains("x-palette-group") ? `group:${item.textContent}` : (item.querySelector(".x-palette-option-label")?.textContent ?? ""))),
    )
  }
  await page.keyboard.press(`${MOD_KEY}+p`)
  await page.locator(".x-palette-backdrop:not([hidden])").waitFor({ timeout: 5000 }).catch(() => {})
  const theme = await groupsFor("theme")
  const bold = await groupsFor("bold")
  await page.keyboard.press("Escape")
  addResult(
    rows,
    "Command palette ranking: a query that matches a document title lists Documents first, and a query with no title match keeps Commands first",
    theme[0] === "group:Documents" && theme[1]?.startsWith("Theme Ranking") && bold[0] === "group:Commands" && bold[1] === "Bold",
    `first rows for "theme"=${JSON.stringify(theme)}, first rows for "bold"=${JSON.stringify(bold)}`,
  )
  await reopenRoom(page, startRoom)
}

// Unit 27A: `Mod-p` opens one list of commands, documents, and text
// matches, and a leading ">" keeps the commands. `Mod-Shift-p` opens the
// same list with ">" typed. `runQuickOpenCheck` leaves the document
// "Verify Quick Open Target" open, and the offline copy check made a
// document with a word that only its text holds.
async function runOneListPaletteChecks(rows, page) {
  const suffix = Math.random().toString(36).slice(2, 8)
  const word = `onelistword${suffix}`
  const startRoom = await currentRoom(page)
  await page.getByRole("button", { name: "New document", exact: true }).click()
  await waitForRoomChange(page, startRoom)
  const wordRoom = await currentRoom(page)
  await page.locator(".x-title-input").fill(`Verify One List ${suffix}`)
  await page.keyboard.press("Enter")
  await page.keyboard.type(`The word ${word} is here.`)
  await page.getByRole("button", { name: "New document", exact: true }).click()
  await waitForRoomChange(page, wordRoom)
  const rowsOf = () =>
    page.locator(".x-palette-list > li").evaluateAll((items) =>
      items.map((item) => ({
        group: item.classList.contains("x-palette-group"),
        label: item.querySelector(".x-palette-option-label")?.textContent ?? item.textContent,
        shortcut: item.querySelector(".x-palette-option-shortcut")?.textContent ?? null,
        mark: item.querySelector("mark")?.textContent ?? null,
      })),
    )
  // WHY an input event and not a fill: a key press pauses the offline copy
  // queue for 3 s, and the queue gives the search the text of the closed
  // document.
  const setQuery = (value) =>
    page.locator(".x-palette-input").evaluate((input, text) => {
      input.value = text
      input.dispatchEvent(new Event("input"))
    }, value)
  await page.keyboard.press(`${MOD_KEY}+p`)
  const opened = await page.locator(".x-palette-backdrop:not([hidden])").waitFor({ timeout: 5000 }).then(() => true, () => false)
  let textRows = []
  for (let attempt = 0; attempt < 40 && !textRows.some((row) => row.mark === word); attempt += 1) {
    await setQuery(word)
    textRows = await rowsOf()
    if (!textRows.some((row) => row.mark === word)) await new Promise((resolve) => setTimeout(resolve, 500))
  }
  await setQuery("quick open target")
  const titleRows = await rowsOf()
  await setQuery("open the trash")
  const commandRows = await rowsOf()
  await setQuery(">quick open target")
  const filtered = await rowsOf()
  await setQuery(`Verify One List ${suffix}`)
  await page.keyboard.press("Enter")
  const switched = await page.waitForFunction((room) => new URL(location.href).searchParams.get("room") === room, wordRoom, { timeout: SYNC_TIMEOUT_MS }).then(() => true, () => false)
  if (await page.locator(".x-palette-backdrop").isVisible()) await page.keyboard.press("Escape")
  addResult(
    rows,
    "Command palette one list: Mod-p lists commands, then documents by title, then text matches, a leading > keeps commands only, and Enter on a document opens it",
    opened &&
      textRows.some((row) => row.group && row.label === "Text matches") &&
      textRows.some((row) => row.mark === word) &&
      titleRows.some((row) => row.group && row.label === "Documents") &&
      titleRows.some((row) => !row.group && row.label === "Verify Quick Open Target") &&
      commandRows[0]?.label === "Commands" &&
      commandRows.some((row) => row.label === "Open the Trash") &&
      filtered.length === 0 &&
      switched,
    `opened=${opened}, rows for the word=${JSON.stringify(textRows)}, rows for the title=${JSON.stringify(titleRows)}, rows for "open the trash"=${JSON.stringify(commandRows)}, rows for ">quick open target"=${JSON.stringify(filtered)}, Enter opened the document=${switched}`,
  )

  await page.locator("#editor-root .milkdown [contenteditable='true']").first().click()
  await page.keyboard.press(`${MOD_KEY}+Shift+p`)
  const commandMode = await page.locator(".x-palette-backdrop:not([hidden])").waitFor({ timeout: 5000 }).then(() => true, () => false)
  const typed = await page.locator(".x-palette-input").inputValue()
  const all = await rowsOf()
  await page.keyboard.type("export")
  const exportRows = await rowsOf()
  await page.keyboard.press("Escape")
  const keyText = process.platform === "darwin" ? "Cmd+S" : "Ctrl+S"
  addResult(
    rows,
    "Command palette: Mod-Shift-p opens the same list in command mode, with > typed, only commands, and the key on each row that has one",
    commandMode &&
      typed === ">" &&
      all.filter((row) => row.group).map((row) => row.label).join() === "Commands" &&
      all.length > 40 &&
      exportRows.some((row) => row.label === "Export Markdown" && row.shortcut === keyText),
    `opened=${commandMode}, field="${typed}", groups=${JSON.stringify(all.filter((row) => row.group).map((row) => row.label))}, rows=${all.length}, rows for "export"=${JSON.stringify(exportRows)}`,
  )
  // The later checks expect the document that `runQuickOpenCheck` left
  // open, with its heading first.
  await reopenRoom(page, startRoom)
}

// Round 19, I4: while the hub is away, the panel explains the state and
// shows "Retry now". This stops the test hub, reads the panel, starts the
// hub again on the same port, and presses "Retry now".
async function runRetryNowCheck(rows, page, hub) {
  const label = "Retry now: shown while the hub is unreachable, and it reconnects after the hub returns"
  const syncedBefore = await waitForConnectionLabel(page, "Synced", SYNC_TIMEOUT_MS)
  // Unit 23A: y-websocket waits 100 ms x 2^n after the n-th failed attempt.
  // The hub now restarts in about 0.2 s, because it no longer loads the
  // Google libraries at startup, so an automatic attempt often reconnected
  // before the click and hid the button. The check counts the failed
  // attempts, and restarts the hub only when the next one is 6.4 s away.
  // Unit 34A: one automatic attempt can still land between the restart and
  // the read of the label. Then the label is "Connected" or "Synced" and the
  // button is hidden, and no click on "Retry now" is possible. That is a race
  // of the check, not a fault of the app. A round is the stop of the hub,
  // the count of the failed attempts, the restart, and the read of the label
  // and the button. A round that raced runs again, at most 3 rounds in all.
  // The check opens Settings before the hub stops, so the time between the
  // 6th failed attempt and the restart holds no UI step.
  const RETRY_ATTEMPTS_BEFORE_RESTART = 6
  const MAX_ROUNDS = 3
  let failedAttempts = 0
  const onWebSocket = (socket) => {
    if (socket.url().includes(`:${hub.port}`)) socket.on("close", () => (failedAttempts += 1))
  }
  const runRound = async () => {
    failedAttempts = 0
    await openConnectionSettings(page)
    await stopHubProcess(hub.child)
    page.on("websocket", onWebSocket)
    const shown = await page
      .waitForFunction(
        () => {
          const button = document.querySelector(".x-connection-retry")
          return button instanceof HTMLElement && !button.hidden
        },
        null,
        { timeout: SYNC_TIMEOUT_MS },
      )
      .then(
        () => true,
        () => false,
      )
    const stateLabel = (await page.locator(".x-connection-label").textContent()) ?? ""
    const detail = (await page.locator(".x-connection-detail").textContent()) ?? ""
    const attemptsSeen = await waitForCondition(() => failedAttempts >= RETRY_ATTEMPTS_BEFORE_RESTART, 3 * SYNC_TIMEOUT_MS)
    page.off("websocket", onWebSocket)
    const failedBeforeRestart = failedAttempts
    await restartTestHub(hub)
    const labelAfterRestart = (await page.locator(".x-connection-label").textContent()) ?? ""
    const buttonHidden = await page.locator(".x-connection-retry").isHidden()
    // Any label other than "Connecting" and any hidden button is a race: an
    // automatic attempt reached the new hub first.
    return { shown, stateLabel, detail, attemptsSeen, failedBeforeRestart, labelAfterRestart, buttonHidden, raced: labelAfterRestart !== "Connecting" || buttonHidden }
  }
  // Unit 28C: one run on this Mac failed the click with "<select
  // class="x-discovered-hubs"> intercepts pointer events", after the hub
  // discovery found the real hub. The check now scrolls the button into
  // view and waits, for at most 5 seconds, until the button keeps its place
  // for 200 ms and is the top element at its centre. It reads the boxes of
  // the button and of the list each time. A list box that covers the button
  // is a real layout bug, so the row fails then and names both boxes.
  const retryButton = page.getByRole("button", { name: "Retry now", exact: true })
  const readRetryLayout = () =>
    page.evaluate(() => {
      const button = document.querySelector(".x-settings-panel[data-section='hub'] .x-connection-retry")
      const select = document.querySelector(".x-settings-panel[data-section='hub'] .x-discovered-hubs")
      const box = (element) => (element ? element.getBoundingClientRect().toJSON() : null)
      const buttonBox = box(button)
      const selectBox = box(select)
      const center = buttonBox ? document.elementFromPoint(buttonBox.x + buttonBox.width / 2, buttonBox.y + buttonBox.height / 2) : null
      const overlap =
        buttonBox !== null && selectBox !== null && selectBox.width > 0 && buttonBox.left < selectBox.right && selectBox.left < buttonBox.right && buttonBox.top < selectBox.bottom && selectBox.top < buttonBox.bottom
      return {
        button: buttonBox,
        select: selectBox,
        overlap,
        topAtCenter: center ? `${center.tagName.toLowerCase()}.${[...center.classList].join(".")}` : null,
        clear: button !== null && center !== null && (center === button || button.contains(center)),
      }
    })
  const layoutSamples = []
  // One try of the click: the wait for a clear button, then the click.
  // Unit 28C, the 28C run on this Mac: the layout was clear (the list of
  // found hubs sat 9 px below the button), and the click still failed. An
  // automatic attempt reached the restarted hub first and hid the button, so
  // the list moved up under the place of the click. That is a race of the
  // check, not a layout bug. The check then runs another round. Any other
  // failure of the click fails the row.
  const tryClick = async () => {
    await retryButton.scrollIntoViewIfNeeded({ timeout: 5000 }).catch(() => {})
    const start = Date.now()
    let ready = false
    while (Date.now() - start < 5000) {
      const first = await readRetryLayout()
      await new Promise((resolve) => setTimeout(resolve, 200))
      const second = await readRetryLayout()
      layoutSamples.push(second)
      if (first.clear && second.clear && JSON.stringify(first.button) === JSON.stringify(second.button)) {
        ready = true
        break
      }
    }
    // Unit 34A: a hidden button or a label other than "Connecting" is a race
    // here too, whatever the reason that the button was not clear.
    const hiddenNow = await page.locator(".x-connection-retry").isHidden()
    const labelNow = (await page.locator(".x-connection-label").textContent()) ?? ""
    const racedNow = hiddenNow || labelNow !== "Connecting"
    if (!ready) return { clicked: false, reason: "the button was not the top element at its centre for 5 seconds", raced: racedNow, labelNow, hiddenNow }
    try {
      await retryButton.click({ timeout: 3000 })
      return { clicked: true, reason: "", raced: false, labelNow, hiddenNow }
    } catch (error) {
      const text = String(error)
      const why = text.split("\n").filter((line) => /intercepts|visible|hidden|detached|stable/.test(line)).slice(0, 2).join(" / ")
      const hiddenAfterError = await page.locator(".x-connection-retry").isHidden()
      const labelAfterError = (await page.locator(".x-connection-label").textContent()) ?? ""
      return { clicked: false, reason: `${text.split("\n")[0]} ${why}`.trim(), raced: hiddenAfterError || labelAfterError !== "Connecting", labelNow: labelAfterError, hiddenNow: hiddenAfterError }
    }
  }
  const rounds = []
  const tries = []
  for (let roundNumber = 0; roundNumber < MAX_ROUNDS; roundNumber += 1) {
    const round = await runRound()
    rounds.push(round)
    if (round.raced) continue
    const tried = await tryClick()
    tries.push(tried)
    if (tried.clicked || !tried.raced) break
  }
  const finalRound = rounds.at(-1)
  const { shown: retryShown, stateLabel, detail, attemptsSeen, labelAfterRestart: labelBeforeClick } = finalRound
  failedAttempts = finalRound.failedBeforeRestart
  const layoutReady = layoutSamples.some((sample) => sample.clear)
  const lastLayout = layoutSamples.at(-1) ?? null
  const coveredBySelect = layoutSamples.some((sample) => sample.overlap)
  const lastTry = tries.at(-1) ?? null
  const clickError = lastTry === null ? `no round reached the click, every one of ${rounds.length} rounds raced` : lastTry.clicked ? "" : lastTry.reason
  const syncedAfter = await waitForConnectionLabel(page, "Synced", SYNC_TIMEOUT_MS)
  const retryHiddenAfter = await page.locator(".x-connection-retry").isHidden()
  // Unit 26A: the hidden "Retry now" button gives the focus to Connect, in
  // the same dialog.
  const focusAfterRetry = await describeActiveElement(page)
  await closeSettings(page)

  addResult(
    rows,
    label,
    syncedBefore &&
      retryShown &&
      stateLabel === "Connecting" &&
      detail.length > 0 &&
      attemptsSeen &&
      labelBeforeClick === "Connecting" &&
      layoutReady &&
      !coveredBySelect &&
      clickError === "" &&
      syncedAfter &&
      retryHiddenAfter &&
      focusAfterRetry.includes("x-connection-button"),
    `synced before=${syncedBefore}, "Retry now" shown after the hub stopped=${retryShown}, label="${stateLabel}", explanation="${detail}", failed automatic attempts before the restart=${failedAttempts} (want ${RETRY_ATTEMPTS_BEFORE_RESTART}), label before the click="${labelBeforeClick}", button clear for the click=${layoutReady} after ${layoutSamples.length} reads, list box over the button=${coveredBySelect}, last layout=${JSON.stringify(lastLayout)}, rounds=${JSON.stringify(rounds.map((round) => ({ shown: round.shown, failed: round.failedBeforeRestart, labelAfterRestart: round.labelAfterRestart, buttonHidden: round.buttonHidden, raced: round.raced })))}, tries of the click=${JSON.stringify(tries)}, click error="${clickError}", synced after restart and click=${syncedAfter}, "Retry now" hidden again=${retryHiddenAfter}, focus after="${focusAfterRetry}"`,
  )
}

// Round 19, V1: the toolbar and the sidebar take the theme's
// `--x-surface-color`. A probe element with that background gives the
// computed colour to compare against.
async function runChromeThemeCheck(rows, page) {
  const readChrome = () =>
    page.evaluate(() => {
      const probe = document.createElement("div")
      probe.style.backgroundColor = "var(--x-surface-color)"
      document.body.appendChild(probe)
      const surface = getComputedStyle(probe).backgroundColor
      probe.remove()
      const toolbar = document.querySelector(".x-toolbar")
      const sidebar = document.querySelector(".x-sidebar")
      return {
        surface,
        toolbar: toolbar ? getComputedStyle(toolbar).backgroundColor : "(no toolbar)",
        sidebar: sidebar ? getComputedStyle(sidebar).backgroundColor : "(no sidebar)",
      }
    })
  await setDocumentTheme(page, "default")
  const light = await readChrome()
  await setDocumentTheme(page, "high-contrast-dark")
  const dark = await readChrome()
  await setDocumentTheme(page, "default")

  const matches = (chrome) => chrome.toolbar === chrome.surface && chrome.sidebar === chrome.surface
  addResult(
    rows,
    "Chrome colours follow the theme: toolbar and sidebar turn dark under high-contrast-dark",
    matches(light) && matches(dark) && dark.toolbar !== light.toolbar,
    `default=${JSON.stringify(light)}, high-contrast-dark=${JSON.stringify(dark)}`,
  )
}

function readSidebarWidth(page) {
  // The CSS width, not the box width, which adds the 1px right border.
  return page.evaluate(() => {
    const sidebar = document.querySelector(".x-sidebar")
    return sidebar ? Math.round(Number.parseFloat(getComputedStyle(sidebar).width)) : -1
  })
}

// Round 22, resizable sidebar. The keyboard and a pointer drag both change
// the width, and the width stays after a reload. A double click then puts
// back the default width for the checks that follow.
async function runSidebarResizeCheck(rows, page) {
  const label = "Sidebar resize: ArrowRight and a drag change the width, and the width stays after a reload"
  const handle = page.locator(".x-sidebar-resizer")
  const start = await readSidebarWidth(page)
  await handle.focus()
  await page.keyboard.press("ArrowRight")
  const afterKey = await readSidebarWidth(page)
  const box = await handle.boundingBox()
  let afterDrag = -1
  if (box) {
    const x = box.x + box.width / 2
    const y = box.y + box.height / 2
    await page.mouse.move(x, y)
    await page.mouse.down()
    await page.mouse.move(x + 20, y, { steps: 2 })
    await page.mouse.move(x + 40, y, { steps: 2 })
    await page.mouse.up()
    afterDrag = await readSidebarWidth(page)
  }
  const stored = await page.evaluate(() => localStorage.getItem("x-editor.sidebar-width"))
  await page.reload()
  await page.locator("#editor-root .milkdown").first().waitFor({ timeout: WINDOW_READY_TIMEOUT_MS })
  const afterReload = await readSidebarWidth(page)
  const valueNow = await handle.getAttribute("aria-valuenow")
  await handle.dblclick()
  const reset = await readSidebarWidth(page)
  addResult(
    rows,
    label,
    afterKey === start + 16 && afterDrag === afterKey + 40 && stored === String(afterDrag) && afterReload === afterDrag && valueNow === String(afterDrag) && reset === 240,
    `width start=${start}, after ArrowRight=${afterKey} (want +16), after a 40px drag=${afterDrag}, stored="${stored}", after reload=${afterReload}, aria-valuenow="${valueNow}", after double click=${reset} (want 240)`,
  )
}

// Round 22, focus mode. `Mod-Shift-Enter` hides the sidebar and the toolbar
// with its status rows. The title field stays. Escape in the document
// leaves focus mode and brings back the chrome. Unit 28B: the view mode
// stays in focus mode, so Side by side keeps the source beside the editor.
async function runFocusModeCheck(rows, page) {
  const label = "Focus mode: Mod-Shift-Enter hides the chrome, keeps the title and the source of Side by side, Escape exits"
  const read = () =>
    page.evaluate(() => {
      const shown = (selector) => {
        const element = document.querySelector(selector)
        return element instanceof HTMLElement && element.offsetParent !== null
      }
      return {
        focusMode: document.body.classList.contains("x-focus-mode"),
        sidebar: shown("#sidebar-root"),
        toolbar: shown("#toolbar-root"),
        source: shown("#source-root"),
        title: shown(".x-title-input"),
      }
    })
  await page.getByRole("radio", { name: "Side by side" }).click()
  await waitForViewMode(page, "side")
  await page.locator("#editor-root .milkdown [contenteditable='true']").first().click()
  const before = await read()
  await page.keyboard.press(`${MOD_KEY}+Shift+Enter`)
  const during = await read()
  await page.keyboard.press("Escape")
  const after = await read()
  // Editor again for the checks that follow.
  await page.getByRole("radio", { name: "Editor" }).click()
  await waitForViewMode(page, "editor")
  const hidden = (state) => !state.sidebar && !state.toolbar
  addResult(
    rows,
    label,
    before.source && !before.focusMode && during.focusMode && hidden(during) && during.source && during.title && !after.focusMode && after.sidebar && after.toolbar && after.source && after.title,
    `before=${JSON.stringify(before)}, in focus mode=${JSON.stringify(during)}, after Escape=${JSON.stringify(after)}`,
  )
}

// Round 21: the collab connect left a second, empty `.milkdown-block-handle`
// on every editor (see `packages/editor/src/editor/orphan-block-handle.ts`).
// This runs last, after the checks that open and switch documents, so each
// new editor had its chance to leave one. The one handle left must hold
// Crepe's two buttons and must still show when the mouse is over a block.
async function runBlockHandleCheck(rows, page) {
  const check = "Exactly one block handle, and it shows over a block"
  const block = page.locator("#editor-root .ProseMirror > :is(p, h1, h2, h3, h4, h5, h6)").first()
  if ((await block.count()) === 0) {
    addResult(rows, check, false, "no paragraph or heading in the editor to hover")
    return
  }
  await block.hover()
  const shown = await page
    .waitForFunction(() => document.querySelector('.milkdown-block-handle[data-show="true"]') !== null, null, { timeout: 5000 })
    .then(
      () => true,
      () => false,
    )
  const handles = await page.evaluate(() =>
    Array.from(document.querySelectorAll(".milkdown-block-handle")).map((handle) => ({ children: handle.childElementCount, show: handle.dataset.show })),
  )
  addResult(
    rows,
    check,
    handles.length === 1 && handles[0].children === 2 && shown,
    `handles=${JSON.stringify(handles)}, shown on hover=${shown}`,
  )
}

// Unit 24A, D1: the window keeps its size and position between launches
// (`packages/desktop/src/main/window-bounds.ts`). The check moves and sizes
// the window, quits the app, starts it again with the same profile, and
// reads the bounds. Then it writes a saved position that is off every
// screen, starts the app a third time, and the window must be centered on
// the primary display. On Wayland the app cannot place its window, so the
// check reads the size only there. Returns the app that runs at the end.
async function runWindowBoundsCheck(rows, electronApp, launchApp, userDataDir) {
  // WHY a holder: a failure after a relaunch must still close the app that
  // runs then, and the caller only knows the first one.
  const holder = { app: electronApp }
  try {
    return await windowBoundsSteps(rows, holder, launchApp, userDataDir)
  } catch (error) {
    await holder.app.close().catch(() => {})
    throw error
  }
}

async function windowBoundsSteps(rows, holder, launchApp, userDataDir) {
  const electronApp = holder.app
  const readWindow = (app) =>
    app.evaluate(({ BrowserWindow, screen }) => {
      const window = BrowserWindow.getAllWindows()[0]
      return { bounds: window?.getBounds() ?? null, workArea: screen.getPrimaryDisplay().workArea, platform: process.platform, wayland: Boolean(process.env.WAYLAND_DISPLAY || process.env.XDG_SESSION_TYPE === "wayland") }
    })
  const boundsFile = path.join(userDataDir, "window-bounds.json")
  const first = await readWindow(electronApp)
  const positionSettable = !(first.platform === "linux" && first.wayland)
  const target = { x: first.workArea.x + 60, y: first.workArea.y + 50, width: 1010, height: 690 }
  await electronApp.evaluate(({ BrowserWindow }, bounds) => BrowserWindow.getAllWindows()[0]?.setBounds(bounds), target)
  await new Promise((resolve) => setTimeout(resolve, 500))
  const beforeQuit = await readWindow(electronApp)
  await electronApp.close()
  const saved = existsSync(boundsFile) ? JSON.parse(await readFile(boundsFile, "utf-8")) : null
  let app = await launchApp()
  holder.app = app
  await (await app.firstWindow()).waitForSelector("#editor-root .milkdown", { timeout: WINDOW_READY_TIMEOUT_MS })
  const restored = await readWindow(app)
  const sizeKept = restored.bounds?.width === beforeQuit.bounds?.width && restored.bounds?.height === beforeQuit.bounds?.height
  const positionKept = !positionSettable || (restored.bounds?.x === beforeQuit.bounds?.x && restored.bounds?.y === beforeQuit.bounds?.y)
  const savedMatches = saved !== null && saved.width === beforeQuit.bounds?.width && saved.height === beforeQuit.bounds?.height && (positionSettable ? saved.x === beforeQuit.bounds?.x : saved.x === undefined)
  addResult(
    rows,
    "Window size and position: restored after a restart (the size only on Wayland)",
    sizeKept && positionKept && savedMatches,
    `position can be set=${positionSettable}, bounds before quit=${JSON.stringify(beforeQuit.bounds)}, saved file=${JSON.stringify(saved)}, bounds after restart=${JSON.stringify(restored.bounds)}`,
  )

  await app.close()
  await writeFile(boundsFile, `${JSON.stringify({ width: 900, height: 600, x: -30000, y: -30000 })}\n`, "utf-8")
  app = await launchApp()
  holder.app = app
  await (await app.firstWindow()).waitForSelector("#editor-root .milkdown", { timeout: WINDOW_READY_TIMEOUT_MS })
  const offScreen = await readWindow(app)
  const area = offScreen.workArea
  const bounds = offScreen.bounds
  const centerX = area.x + Math.round((area.width - 900) / 2)
  const centerY = area.y + Math.round((area.height - 600) / 2)
  // A window manager can move a new window by a few pixels.
  const centered = bounds !== null && Math.abs(bounds.x - centerX) <= 30 && Math.abs(bounds.y - centerY) <= 30
  addResult(
    rows,
    "Window position: a saved position off every screen opens the window centered, with the saved size",
    bounds !== null && bounds.width === 900 && bounds.height === 600 && (centered || !positionSettable),
    `saved {x:-30000,y:-30000,width:900,height:600}, primary work area=${JSON.stringify(area)}, bounds=${JSON.stringify(bounds)}, centered position=(${centerX}, ${centerY})${positionSettable ? "" : ", position not checked on Wayland"}`,
  )
  return app
}

function formatTable(rows) {
  const headers = ["Check", "Result", "Evidence"]
  const widths = headers.map((header, index) => {
    const key = ["check", "result", "evidence"][index]
    return Math.max(header.length, ...rows.map((row) => String(row[key]).length))
  })
  const formatRow = (cells) => `| ${cells.map((cell, index) => String(cell).padEnd(widths[index])).join(" | ")} |`
  const separator = `| ${widths.map((width) => "-".repeat(width)).join(" | ")} |`
  return [formatRow(headers), separator, ...rows.map((row) => formatRow([row.check, row.result, row.evidence]))].join("\n")
}

async function writeReport(lines) {
  const timestamp = new Date().toISOString().replace(/[:.]/g, "-")
  const reportPath = path.join(os.tmpdir(), `verify-desktop-${timestamp}.txt`)
  await writeFile(reportPath, lines.join("\n") + "\n", "utf-8")
  return reportPath
}

// Unit 27D, W2: the custom groups, the templates, and the daily note in the
// desktop app. The local date and the English weekday follow the rules of
// `packages/editor/src/documents/daily-note.ts`.
const GROUP_WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"]
const pad2 = (value) => String(value).padStart(2, "0")
const localDateKey = (date) => `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`

function readSidebarSections(page) {
  return page.evaluate(() =>
    [...document.querySelectorAll(".x-sidebar-section")].map((section) => ({
      key: section.getAttribute("data-section-key") ?? "",
      name: section.querySelector(".x-sidebar-section-name, .x-sidebar-section-title")?.textContent ?? "",
      expanded: section.querySelector(".x-sidebar-section-toggle")?.getAttribute("aria-expanded") ?? null,
      hidden: section.querySelector(".x-sidebar-section-list")?.hidden ?? null,
      rows: [...section.querySelectorAll(".x-sidebar-item")].map((row) => row.getAttribute("data-document-id")),
    })),
  )
}

const groupSection = (sections, name) => sections.find((section) => section.name === name) ?? null
const customGroupNames = (sections) => sections.filter((section) => section.key.startsWith("group:")).map((section) => section.name)

function groupHeader(page, name) {
  return page.locator(".x-sidebar-section", { has: page.locator(".x-sidebar-section-name", { hasText: name }) }).first()
}

function readEditorFormats(page) {
  return page.evaluate(() => {
    const root = document.querySelector("#editor-root .ProseMirror")
    return {
      h1: root?.querySelector("h1")?.textContent ?? null,
      strong: [...(root?.querySelectorAll("strong") ?? [])].map((node) => node.textContent),
      items: [...(root?.querySelectorAll("li") ?? [])].map((node) => node.textContent?.trim()),
      code: [...(root?.querySelectorAll(".cm-content") ?? [])].map((node) => node.textContent),
      text: (root?.textContent ?? "").replace(/\s+/g, " ").slice(0, 120),
    }
  })
}

async function runGroupsChecks(rows, page) {
  const startRoom = await currentRoom(page)
  const one = await newTitledDocument(page, "Verify Group One", "First.")
  const two = await newTitledDocument(page, "Verify Group Two", "Second.")

  // 1. Create a group with the sidebar button and its name field.
  await page.locator(".x-sidebar-new-group").click()
  const nameField = page.locator(".x-sidebar-section .x-sidebar-rename-input")
  const fieldShown = await nameField.isVisible().catch(() => false)
  await nameField.fill("Verify Work")
  await nameField.press("Enter")
  await page.locator(".x-sidebar-new-group").click()
  await nameField.fill("Verify Home")
  await nameField.press("Enter")
  const created = customGroupNames(await readSidebarSections(page))
  addResult(
    rows,
    'Groups: "New group" adds a group with a name field at once, and Enter saves the name',
    fieldShown && created.includes("Verify Work") && created.includes("Verify Home"),
    `field shown=${fieldShown}, groups=${JSON.stringify(created)}`,
  )

  // 2. Rename with the header button.
  await groupHeader(page, "Verify Home").locator(".x-sidebar-section-header").hover()
  await groupHeader(page, "Verify Home").locator(".x-sidebar-group-rename").click()
  await page.keyboard.press(`${MOD_KEY}+a`)
  await page.keyboard.type("Verify Personal")
  await page.keyboard.press("Enter")
  const renamed = customGroupNames(await readSidebarSections(page))
  const focusAfterRename = await describeActiveElement(page)
  addResult(
    rows,
    "Groups: Rename on a group header renames the group in place, and the focus goes back to Rename",
    renamed.includes("Verify Personal") && !renamed.includes("Verify Home") && focusAfterRename.includes("x-sidebar-group-rename"),
    `groups=${JSON.stringify(renamed)}, focus="${focusAfterRename}"`,
  )

  // 3. Reorder with the header buttons.
  const orderBefore = customGroupNames(await readSidebarSections(page))
  await groupHeader(page, "Verify Personal").locator(".x-sidebar-group-up").click()
  const orderUp = customGroupNames(await readSidebarSections(page))
  await groupHeader(page, "Verify Personal").locator(".x-sidebar-group-down").click()
  const orderDown = customGroupNames(await readSidebarSections(page))
  addResult(
    rows,
    "Groups: the up and down buttons of a group header reorder the groups",
    JSON.stringify(orderBefore.slice(-2)) === JSON.stringify(["Verify Work", "Verify Personal"]) &&
      JSON.stringify(orderUp.slice(-2)) === JSON.stringify(["Verify Personal", "Verify Work"]) &&
      JSON.stringify(orderDown.slice(-2)) === JSON.stringify(["Verify Work", "Verify Personal"]),
    `before=${JSON.stringify(orderBefore)}, after up=${JSON.stringify(orderUp)}, after down=${JSON.stringify(orderDown)}`,
  )

  // 4. Move with the row menu and its picker.
  await rowMenuClick(page, rowOfId(page, one), "move")
  await page.locator(".x-palette-backdrop:not([hidden])").waitFor({ timeout: 5000 })
  const pickerLabels = await page.locator(".x-palette-option-label").allTextContents()
  await page.locator(".x-palette-input").fill("Verify Work")
  await page.keyboard.press("Enter")
  const afterMove = await readSidebarSections(page)
  const focusAfterMove = await describeActiveElement(page)
  addResult(
    rows,
    'Groups: the row menu item "Move to group" opens a picker of the places, Enter on a group moves the document there, and the focus goes back to the "..." button of the row',
    pickerLabels.includes("Ungrouped") && pickerLabels.includes("Verify Work") && pickerLabels.includes("Templates") && groupSection(afterMove, "Verify Work")?.rows.includes(one) === true && focusAfterMove.includes("x-sidebar-item-menu"),
    `picker=${JSON.stringify(pickerLabels)}, Verify Work rows=${JSON.stringify(groupSection(afterMove, "Verify Work")?.rows ?? null)}, focus="${focusAfterMove}"`,
  )

  // 5. Move with a drag.
  await page.locator(`.x-sidebar-item[data-document-id="${two}"]`).dragTo(groupHeader(page, "Verify Personal").locator(".x-sidebar-section-header"))
  const dragged = await waitForAsync(async () => groupSection(await readSidebarSections(page), "Verify Personal")?.rows.includes(two) === true, 5000)
  addResult(rows, "Groups: a drag of a document row onto a group header moves the document into that group", dragged, `Verify Personal has the row=${dragged}`)

  // 6. The collapse of this machine survives a reload.
  await groupHeader(page, "Verify Work").locator(".x-sidebar-section-toggle").click()
  const folded = groupSection(await readSidebarSections(page), "Verify Work")
  await page.reload()
  await page.locator("#editor-root .milkdown").first().waitFor({ timeout: WINDOW_READY_TIMEOUT_MS })
  await waitForAsync(async () => groupSection(await readSidebarSections(page), "Verify Work") !== null, 5000)
  const afterReload = groupSection(await readSidebarSections(page), "Verify Work")
  await groupHeader(page, "Verify Work").locator(".x-sidebar-section-toggle").click()
  const unfolded = groupSection(await readSidebarSections(page), "Verify Work")
  addResult(
    rows,
    "Groups: a collapsed group stays collapsed after a reload (the collapse belongs to this machine), and a click opens it again",
    folded?.expanded === "false" && folded.hidden === true && afterReload?.expanded === "false" && afterReload.hidden === true && unfolded?.expanded === "true",
    `after click=${JSON.stringify(folded)}, after reload=${JSON.stringify(afterReload)}, after second click=${JSON.stringify(unfolded)}`,
  )

  // 7. Pin hides the row in its group, and Unpin returns it.
  await rowMenuClick(page, rowOfId(page, one), "pin")
  const pinned = await readSidebarSections(page)
  await rowMenuClick(page, rowOfId(page, one), "pin")
  const unpinned = await readSidebarSections(page)
  addResult(
    rows,
    "Groups: a pinned document shows in Pinned on top only and not in its group, and Unpin returns it to its group",
    pinned[0]?.name === "Pinned" && pinned[0].rows.includes(one) && groupSection(pinned, "Verify Work")?.rows.includes(one) === false && groupSection(unpinned, "Pinned") === null && groupSection(unpinned, "Verify Work")?.rows.includes(one) === true,
    `pinned=${JSON.stringify(pinned.map((section) => [section.name, section.rows.length]))}, unpinned=${JSON.stringify(unpinned.map((section) => [section.name, section.rows.length]))}`,
  )

  // 8. Mark as template.
  const template = await newTitledDocument(page, "Verify Meeting", "")
  const typeAndWait = async (text, check) => {
    await page.keyboard.type(text, { delay: 15 })
    await waitForAsync(async () => check(await readEditorFormats(page)), 5000)
    await new Promise((resolve) => setTimeout(resolve, 150))
  }
  await typeAndWait("# Agenda {{date}}", (facts) => facts.h1 === "Agenda {{date}}")
  await page.keyboard.press("Enter")
  await typeAndWait("At **{{time}}** today", (facts) => facts.strong.includes("{{time}}") && facts.text.includes("today"))
  await page.keyboard.press("Enter")
  await typeAndWait("- ", (facts) => facts.items.length === 1)
  await typeAndWait("For {{title}}", (facts) => facts.items[0] === "For {{title}}")
  await page.keyboard.press("Enter")
  await new Promise((resolve) => setTimeout(resolve, 150))
  await page.keyboard.press("Enter")
  await new Promise((resolve) => setTimeout(resolve, 150))
  await typeAndWait("```js ", (facts) => facts.code.length === 1)
  await typeAndWait("let d = '{{date}}'", (facts) => facts.code[0] === "let d = '{{date}}'")
  await rowMenuClick(page, rowOfId(page, template), "template")
  const templates = groupSection(await readSidebarSections(page), "Templates")
  addResult(rows, 'Templates: the row menu item "Mark as template" puts the document in the built-in Templates section', templates?.rows.includes(template) === true, `Templates rows=${JSON.stringify(templates?.rows ?? null)}, template=${template}`)

  // 9. New from template.
  const today = new Date()
  await runPaletteCommand(page, "New from template: Verify Meeting")
  const copyRoom = await waitForAsync(async () => (await currentRoom(page)) !== template && (await page.locator(".x-title-input").inputValue()) === `Verify Meeting ${localDateKey(today)}`, SYNC_TIMEOUT_MS)
  let copy = null
  await waitForAsync(async () => {
    copy = await readEditorFormats(page)
    return copy.h1 !== null && copy.code.length > 0
  }, 10000)
  addResult(
    rows,
    'Templates: "New from template" makes "<title> <date>" with {{date}}, {{time}}, and {{title}} filled, and keeps the heading, the bold text, the list, and the code block',
    copyRoom &&
      copy?.h1 === `Agenda ${localDateKey(today)}` &&
      /^\d{2}:\d{2}$/.test(copy.strong[0] ?? "") &&
      copy.items[0] === `For Verify Meeting ${localDateKey(today)}` &&
      copy.code[0] === `let d = '${localDateKey(today)}'`,
    `title ok=${copyRoom}, formats=${JSON.stringify(copy)}`,
  )

  // 10. The daily note: the "Daily" template, then the key.
  const daily = await newTitledDocument(page, "Daily", "Today is {{title}}")
  await new Promise((resolve) => setTimeout(resolve, 300))
  await runPaletteCommand(page, ">Mark as template")
  await waitForAsync(async () => groupSection(await readSidebarSections(page), "Templates")?.rows.includes(daily) === true, 5000)
  const dailyTitle = `${localDateKey(today)} ${GROUP_WEEKDAYS[today.getDay()]}`
  await page.locator("#editor-root .milkdown .ProseMirror").first().click()
  await page.keyboard.press(`${MOD_KEY}+Shift+d`)
  await waitForAsync(async () => (await page.locator(".x-title-input").inputValue()) === dailyTitle, SYNC_TIMEOUT_MS)
  const dailyRoom = await currentRoom(page)
  const titleRows = () => page.evaluate((title) => [...document.querySelectorAll(".x-sidebar-item-title")].filter((node) => node.textContent === title).length, dailyTitle)
  addResult(
    rows,
    `Daily note: ${MOD_KEY}+Shift+D makes one note with the title "${dailyTitle}"`,
    (await page.locator(".x-title-input").inputValue()) === dailyTitle && (await titleRows()) === 1 && dailyRoom !== daily,
    `title="${await page.locator(".x-title-input").inputValue()}", rows with the title=${await titleRows()}, room=${dailyRoom}`,
  )
  let dailyText = ""
  await waitForAsync(async () => {
    dailyText = (await page.locator("#editor-root .milkdown .ProseMirror").first().textContent()) ?? ""
    return dailyText.includes("Today is")
  }, 10000)
  addResult(rows, 'Daily note: the text of the template "Daily" starts the note, with {{title}} filled', dailyText.includes(`Today is ${dailyTitle}`), `text=${JSON.stringify(dailyText.slice(0, 80))}`)

  // 11. The same note on a second call, from the palette, and after a reload.
  await reopenRoom(page, one)
  await runPaletteCommand(page, "Open today's note")
  const secondCall = await waitForAsync(async () => (await currentRoom(page)) === dailyRoom, 5000)
  await reopenRoom(page, two)
  await page.reload()
  await page.locator("#editor-root .milkdown").first().waitFor({ timeout: WINDOW_READY_TIMEOUT_MS })
  await page.locator("#editor-root .milkdown .ProseMirror").first().click()
  await page.keyboard.press(`${MOD_KEY}+Shift+d`)
  const afterReloadCall = await waitForAsync(async () => (await currentRoom(page)) === dailyRoom, 5000)
  addResult(
    rows,
    `Daily note: "Open today's note" in the palette and ${MOD_KEY}+Shift+D after a reload open the same note, and no second note exists`,
    secondCall && afterReloadCall && (await titleRows()) === 1,
    `palette=${secondCall}, after reload=${afterReloadCall}, rows with the title=${await titleRows()}`,
  )

  // 12. Unit 28A: a drag of a group header above another group header
  // reorders the groups, and the order survives a reload.
  const dragOrderBefore = customGroupNames(await readSidebarSections(page))
  const fromBox = await groupHeader(page, "Verify Personal").locator(".x-sidebar-section-name").boundingBox()
  const toBox = await groupHeader(page, "Verify Work").boundingBox()
  if (fromBox && toBox) {
    await page.mouse.move(fromBox.x + fromBox.width / 2, fromBox.y + fromBox.height / 2)
    await page.mouse.down()
    await page.mouse.move(toBox.x + toBox.width / 2, toBox.y + 3, { steps: 10 })
    await new Promise((resolve) => setTimeout(resolve, 150))
    await page.mouse.up()
  }
  const dragOrderAfter = customGroupNames(await readSidebarSections(page))
  await page.reload()
  await page.locator("#editor-root .milkdown").first().waitFor({ timeout: WINDOW_READY_TIMEOUT_MS })
  await waitForAsync(async () => customGroupNames(await readSidebarSections(page)).length >= 2, 5000)
  const dragOrderReload = customGroupNames(await readSidebarSections(page))
  addResult(
    rows,
    "Groups: a drag of a group header above another group header reorders the groups, and the order survives a reload",
    JSON.stringify(dragOrderBefore.slice(-2)) === JSON.stringify(["Verify Work", "Verify Personal"]) &&
      JSON.stringify(dragOrderAfter.slice(-2)) === JSON.stringify(["Verify Personal", "Verify Work"]) &&
      JSON.stringify(dragOrderReload.slice(-2)) === JSON.stringify(["Verify Personal", "Verify Work"]),
    `before=${JSON.stringify(dragOrderBefore)}, after the drag=${JSON.stringify(dragOrderAfter)}, after the reload=${JSON.stringify(dragOrderReload)}`,
  )

  // 13. Delete a group: Unit 28A, a dialog asks first, and Escape keeps the
  // group. Unit 34B (Q-A 6.4): "Delete group" sends its documents to Trash,
  // then removes the group.
  const readDialog = () =>
    page.evaluate(() => {
      const backdrop = document.querySelector(".x-confirm-backdrop")
      return {
        shown: backdrop instanceof HTMLElement && !backdrop.hidden,
        title: document.querySelector(".x-confirm-title")?.textContent ?? "",
        message: document.querySelector(".x-confirm-message")?.textContent ?? "",
        focus: document.activeElement?.textContent ?? "",
      }
    })
  const countBefore = await page.locator(".x-sidebar-item").count()
  const workCount = groupSection(await readSidebarSections(page), "Verify Work")?.rows.length ?? 0
  const workTitle = `Delete the group "Verify Work" and its ${workCount} ${workCount === 1 ? "document" : "documents"}?`
  await groupHeader(page, "Verify Work").locator(".x-sidebar-section-header").hover()
  await groupHeader(page, "Verify Work").locator(".x-sidebar-group-delete").click()
  const asked = await readDialog()
  await page.keyboard.press("Escape")
  const afterEscape = await readDialog()
  const keptAfterEscape = customGroupNames(await readSidebarSections(page)).includes("Verify Work")
  addResult(
    rows,
    'Groups: Delete on a group header opens a dialog that names the group and the number of documents that go to Trash, with the focus on Cancel, and Escape closes it and keeps the group',
    workCount > 0 && asked.shown && asked.title === workTitle && asked.message.includes("Trash for 30 days") && asked.focus === "Cancel" && !afterEscape.shown && keptAfterEscape,
    `expected title=${JSON.stringify(workTitle)}, dialog=${JSON.stringify(asked)}, after Escape=${JSON.stringify(afterEscape)}, group kept=${keptAfterEscape}`,
  )
  // An older build deleted the group at once, with no dialog. The rows then
  // fail, and the checks after them still run.
  await groupHeader(page, "Verify Work").locator(".x-sidebar-section-header").hover({ timeout: 5000 }).catch(() => {})
  await groupHeader(page, "Verify Work").locator(".x-sidebar-group-delete").click({ timeout: 5000 }).catch(() => {})
  await page.locator(".x-confirm-action").click({ timeout: 5000 }).catch(() => {})
  const afterDelete = await readSidebarSections(page)
  const countAfter = await page.locator(".x-sidebar-item").count()
  addResult(
    rows,
    'Groups: "Delete group" in the dialog removes the group and sends every document of it to Trash, so that the rows leave the list (Unit 34B)',
    !customGroupNames(afterDelete).includes("Verify Work") && !afterDelete.some((section) => section.rows.includes(one)) && countAfter === countBefore - workCount,
    `groups=${JSON.stringify(customGroupNames(afterDelete))}, rows ${countBefore} -> ${countAfter} (the group held ${workCount})`,
  )

  // Leaves no group and no template for the checks that follow, which read
  // a flat list.
  for (const id of [template, daily]) await rowMenuClick(page, rowOfId(page, id), "template").catch(() => {})
  await groupHeader(page, "Verify Personal").locator(".x-sidebar-section-header").hover().catch(() => {})
  await groupHeader(page, "Verify Personal").locator(".x-sidebar-group-delete").click().catch(() => {})
  await page.locator(".x-confirm-action").click({ timeout: 5000 }).catch(() => {})
  await reopenRoom(page, startRoom)
}

// Unit 28A: the Export text of the open document. The check reads the file
// from the Blob of the download, and stops the click of the download link,
// so no save dialog opens (the same way as `runDocumentLinkChecks`).
async function captureExport(page) {
  await page.evaluate(() => {
    const original = URL.createObjectURL.bind(URL)
    window.__xVerifyExport = null
    window.__xVerifyOriginals = { createObjectURL: URL.createObjectURL, click: HTMLAnchorElement.prototype.click }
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
  await page.keyboard.press(`${MOD_KEY}+s`)
  let exported = ""
  await waitForAsync(async () => {
    exported = (await page.evaluate(() => window.__xVerifyExport)) ?? ""
    return exported.length > 0
  }, 5000)
  await page.evaluate(() => {
    URL.createObjectURL = window.__xVerifyOriginals.createObjectURL
    HTMLAnchorElement.prototype.click = window.__xVerifyOriginals.click
  })
  return exported
}

// The blocks of the open document as short strings: "q[...]" for a quote,
// "p:text" for a paragraph. The last empty paragraph stays out.
function readBlockShape(page) {
  return page.evaluate(() => {
    const walk = (element) =>
      [...element.children].flatMap((child) => {
        const tag = child.tagName.toLowerCase()
        if (tag === "blockquote") return [`q[${walk(child).join(" ")}]`]
        if (tag === "ul" || tag === "ol") return [`${tag}[${walk(child).join(" ")}]`]
        if (tag === "li") return walk(child)
        if (/^(p|h[1-6])$/.test(tag)) return [`${tag}:${child.textContent}`]
        if (child.children.length > 0) return walk(child)
        return []
      })
    const blocks = walk(document.querySelector("#editor-root .ProseMirror"))
    while (blocks.length > 0 && blocks[blocks.length - 1] === "p:") blocks.pop()
    return blocks.join(" ")
  })
}

// Unit 28A: the bug "Cant delete the `>` block". Each path failed before the
// fix in Chromium and WebKit (`scripts/verify-tags-browser.mjs` has the same
// paths). Backspace at the start of a quote line must lift the line out of
// the quote.
async function runQuoteDeleteChecks(rows, page) {
  const startRoom = await currentRoom(page)
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
  const docStart = process.platform === "darwin" ? "Meta+ArrowUp" : "Control+Home"
  const paths = [
    {
      name: "a quote at the top of a document",
      type: async () => {
        await page.keyboard.type("> top")
        await page.keyboard.press("Enter")
        await page.keyboard.press("Enter")
        await page.keyboard.type("after")
      },
      caret: async () => page.keyboard.press(docStart),
      presses: 1,
      want: "p:top p:after",
    },
    { name: "an empty quote at the top of a document", type: async () => page.keyboard.type("> "), caret: async () => {}, presses: 1, want: "" },
    {
      name: "a nested quote, one level per press",
      type: async () => {
        await page.keyboard.type("> outer")
        await page.keyboard.press("Enter")
        await page.keyboard.type("> inner")
      },
      caret: async () => {
        for (let index = 0; index < "inner".length; index += 1) await page.keyboard.press("ArrowLeft")
      },
      presses: 2,
      want: "q[p:outer] p:inner",
    },
    {
      name: "a quote that holds a list, the list item first",
      type: async () => {
        await page.keyboard.type("> ")
        await page.keyboard.type("- ")
        await sleep(300)
        await page.keyboard.type("item")
      },
      caret: async () => {
        for (let index = 0; index < "item".length; index += 1) await page.keyboard.press("ArrowLeft")
      },
      presses: 2,
      want: "p:item",
    },
    {
      name: "a quote as the last block, with no join into the line before",
      type: async () => {
        await page.keyboard.type("before")
        await page.keyboard.press("Enter")
        await page.keyboard.type("> last")
      },
      caret: async () => {
        for (let index = 0; index < "last".length; index += 1) await page.keyboard.press("ArrowLeft")
      },
      presses: 1,
      want: "p:before p:last",
    },
  ]
  for (const path of paths) {
    await newTitledDocument(page, `Verify Quote ${path.name}`, "")
    await path.type()
    await sleep(200)
    const before = await readBlockShape(page)
    await path.caret()
    await sleep(150)
    const steps = []
    for (let index = 0; index < path.presses; index += 1) {
      await page.keyboard.press("Backspace")
      await sleep(150)
      steps.push(await readBlockShape(page))
    }
    addResult(rows, `Quote delete: Backspace at the start of the line of ${path.name} lifts the line out of the quote`, steps.at(-1) === path.want, `before=${JSON.stringify(before)}, after each Backspace=${JSON.stringify(steps)}, want=${JSON.stringify(path.want)}`)
  }
  await reopenRoom(page, startRoom)
}

// Unit 28A: Export writes a plain empty line, not "<br />", and a run of
// empty lines becomes one blank line. And O3: a typed #tag shows as a chip,
// and the palette lists its documents.
async function runEmptyLineAndTagChecks(rows, page) {
  const startRoom = await currentRoom(page)
  await newTitledDocument(page, "Verify Empty Lines", "one")
  for (let index = 0; index < 4; index += 1) await page.keyboard.press("Enter")
  await page.keyboard.type("two")
  await page.keyboard.press("Enter")
  await page.keyboard.press("Enter")
  await page.keyboard.type("three")
  const exported = await captureExport(page)
  addResult(
    rows,
    'Export: a document with empty lines exports with no "<br />", and a run of empty lines becomes one blank line',
    exported === "one\n\ntwo\n\nthree\n",
    `export=${JSON.stringify(exported)}`,
  )

  const tagged = await newTitledDocument(page, "Verify Tag One", "Plan #verifytag and more.")
  await newTitledDocument(page, "Verify Tag Two", "Also #VerifyTag here.")
  await reopenRoom(page, tagged)
  const chips = await waitForAsync(async () => (await page.locator("#editor-root .x-tag").count()) === 1, 5000)
  const chipText = await page.locator("#editor-root .x-tag").first().textContent().catch(() => null)
  // WHY a pause: a key press pauses the replication queue for 3 seconds,
  // and the queue reads the second document for the tag index.
  await new Promise((resolve) => setTimeout(resolve, TYPING_IDLE_MS + 1500))
  // Unit 28C: the list of the palette is fixed when it opens. On a loaded
  // machine (my-mini, 28B fleet run), the replication queue read the
  // second document after the click, so the list showed "Verify Tag One"
  // only. The check now waits for the tag index of the second document:
  // it opens the list again until it holds both documents, for at most
  // 25 seconds, and then fails with each list that it saw.
  const readList = () =>
    page.evaluate(() => {
      const backdrop = document.querySelector(".x-palette-backdrop")
      return backdrop instanceof HTMLElement && !backdrop.hidden
        ? { title: document.querySelector(".x-palette-title")?.textContent ?? "", rows: [...document.querySelectorAll(".x-palette-option-label")].map((row) => row.textContent) }
        : null
    })
  let listed = null
  const seen = []
  const listStart = Date.now()
  while (Date.now() - listStart < 25000) {
    await page.locator("#editor-root .x-tag").first().click({ modifiers: [MOD_KEY] })
    await waitForAsync(async () => {
      listed = await readList()
      return listed !== null && listed.rows.length === 2
    }, 2000)
    await page.keyboard.press("Escape")
    seen.push(listed?.rows.length ?? null)
    if (listed !== null && listed.rows.length === 2) break
    await new Promise((resolve) => setTimeout(resolve, 1500))
  }
  addResult(
    rows,
    "Tags: a typed #tag shows as a chip, and Cmd+click (Ctrl+click) on the chip lists the documents with the tag, #VerifyTag on another document too",
    chips && chipText === "#verifytag" && listed?.title === "Documents with #verifytag" && listed.rows.includes("Verify Tag One") && listed.rows.includes("Verify Tag Two"),
    `chip=${JSON.stringify(chipText)}, list=${JSON.stringify(listed)}, rows in each opened list=${JSON.stringify(seen)}, waited ${Date.now() - listStart} ms`,
  )
  await reopenRoom(page, startRoom)
}

// ---------------------------------------------------------------------------
// Unit 28D: open a Markdown file from Finder or the file manager (D3), Export
// as PDF (D4), and the spellchecker with its right-click menu (D2).
// ---------------------------------------------------------------------------

// Unit 35B: a .md file that Finder opens goes to the Opened section of the
// sidebar. It is not a synced document, and the page shows no notice.
// The rows of the Opened section: `data-opened-id`, not `data-document-id`.
function openedItems(page) {
  return page.evaluate(() =>
    [...document.querySelectorAll("section.x-sidebar-opened li.x-opened-item")].map((item) => ({
      id: item.dataset.openedId ?? "",
      title: item.querySelector(".x-sidebar-item-title")?.textContent ?? "",
      current: item.classList.contains("is-current"),
    })),
  )
}

// WHY a helper: an Opened row does not change the address of the page, so
// `reopenRoom` sees the old room and does nothing. The click on the row of
// the start document leaves the Opened row.
async function leaveOpenedRows(page, room) {
  if (!room) return
  await page.locator(`.x-sidebar-item[data-document-id="${room}"] .x-sidebar-item-title`).click()
  await waitForAsync(async () => !(await openedItems(page)).some((item) => item.current), 10000)
  await page.locator("#editor-root .milkdown").first().waitFor({ timeout: WINDOW_READY_TIMEOUT_MS })
}

// Closes every row of the Opened section through its row menu. The file stays
// on disk. The later rows then see the sidebar of the old runs.
async function closeAllOpenedRows(page) {
  for (let guard = 0; guard < 20; guard += 1) {
    const rows = page.locator("section.x-sidebar-opened li.x-opened-item")
    const before = await rows.count()
    if (before === 0) return
    await rows.first().locator(".x-sidebar-item-menu").click()
    await page.locator(".x-row-menu-item", { hasText: "Close" }).first().click()
    await waitForAsync(async () => (await rows.count()) < before, 5000)
  }
}

function readAlertText(page) {
  return page.evaluate(() => {
    const alert = document.querySelector(".x-app-alert")
    return alert instanceof HTMLElement && !alert.hidden ? (alert.querySelector(".x-app-alert-text")?.textContent ?? "") : ""
  })
}

function sidebarDocuments(page) {
  return page.evaluate(() => [...document.querySelectorAll(".x-sidebar-item[data-document-id]")].map((item) => ({ id: item.dataset.documentId, title: item.querySelector(".x-sidebar-item-title")?.textContent ?? "" })))
}

// Starts a second app with the same profile and the given arguments, the way
// a double-click in the file manager of Ubuntu starts one. The single-instance
// lock gives the arguments to the first app, and the second one quits.
function runSecondInstance({ electronExecutablePath, userDataDir, extraElectronArgs, files }) {
  return new Promise((resolve) => {
    const started = Date.now()
    const child = spawn(electronExecutablePath, [".", `--user-data-dir=${userDataDir}`, ...extraElectronArgs, ...files], {
      cwd: DESKTOP_DIR,
      // Unit 34F: the second start is a test run too. The switch keeps its
      // short life out of the Dock and out of the front.
      env: backgroundEnv({ ...process.env, X_EDITOR_DRIVE: "0", ELECTRON_RUN_AS_NODE: "" }),
      stdio: ["ignore", "pipe", "pipe"],
    })
    let output = ""
    child.stdout.on("data", (chunk) => (output += chunk.toString()))
    child.stderr.on("data", (chunk) => (output += chunk.toString()))
    const timer = setTimeout(() => child.kill("SIGKILL"), 20000)
    child.on("exit", (code, signal) => {
      clearTimeout(timer)
      resolve({ code, signal, ms: Date.now() - started, output: output.slice(0, 400) })
    })
  })
}

// A .md path in the command line of the first start, with a profile of its
// own (so a lock of its own).
async function runOpenFileAtStartCheck(rows, { electronExecutablePath, extraElectronArgs, filesDir }) {
  const label = "Open a Markdown file: a .md path in the command line of the first start shows the file in the Opened section with the file name as the title, and makes no synced document"
  const profile = await mkdtemp(path.join(os.tmpdir(), "x-editor-verify-desktop-open-start-"))
  const file = path.join(filesDir, "First Start Note.md")
  await writeFile(file, "# Start heading\n\nThe body of the first start file.\n")
  let app = null
  try {
    app = await _electron.launch({
      executablePath: electronExecutablePath,
      args: [".", `--user-data-dir=${profile}`, ...testKeyStoreArgs(), ...extraElectronArgs, file],
      cwd: DESKTOP_DIR,
      env: backgroundEnv({ ...process.env, X_EDITOR_DRIVE: "0", X_EDITOR_TEST_SAFE_STORAGE: "1" }),
    })
    const page = await app.firstWindow()
    await page.locator("#editor-root .milkdown").first().waitFor({ timeout: WINDOW_READY_TIMEOUT_MS })
    const opened = await waitForAsync(async () => (await openedItems(page)).some((item) => item.title === "First Start Note.md" && item.current), 15000)
    const title = await page.locator(".x-title-input").inputValue().catch(() => null)
    const text = await waitForAsync(async () => ((await page.locator("#editor-root .ProseMirror").first().textContent().catch(() => "")) ?? "").includes("The body of the first start file."), 15000)
    const titles = (await sidebarDocuments(page)).map((entry) => entry.title)
    addResult(rows, label, opened && title === "First Start Note.md" && text && !titles.includes("First Start Note"), `Opened row current=${opened}, title field=${JSON.stringify(title)}, text found=${text}, synced documents=${JSON.stringify(titles)}`)
  } catch (error) {
    addResult(rows, label, false, `error: ${error instanceof Error ? error.message : String(error)}`)
  } finally {
    await app?.close().catch(() => {})
    await rm(profile, { recursive: true, force: true })
  }
}

async function runOpenFileChecks(rows, page, electronApp, { electronExecutablePath, userDataDir, extraElectronArgs, filesDir }) {
  const startRoom = await currentRoom(page)
  const second = (files) => runSecondInstance({ electronExecutablePath, userDataDir, extraElectronArgs, files })
  const note = path.join(filesDir, "Second Instance Note.md")
  await writeFile(note, "# Second heading\n\nA line of the second instance file.\n")
  await page.locator(".x-app-alert-dismiss").click().catch(() => {})

  // 1. A second start with a file: the first window comes back and shows the
  // file in the Opened section.
  await electronApp.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.minimize())
  await new Promise((resolve) => setTimeout(resolve, 500))
  const minimizedBefore = await electronApp.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.isMinimized() ?? null)
  const countBefore = (await sidebarDocuments(page)).length
  const presentsBefore = await electronApp.evaluate(() => globalThis.__xEditorBackground?.presents.length ?? null)
  const run = await second([note])
  const notice = await waitForAsync(async () => (await openedItems(page)).some((item) => item.title === "Second Instance Note.md" && item.current), 15000)
  const window = await electronApp.evaluate(({ BrowserWindow }) => {
    const found = BrowserWindow.getAllWindows()[0]
    return found ? { minimized: found.isMinimized(), visible: found.isVisible(), count: BrowserWindow.getAllWindows().length } : null
  })
  // Unit 34F: the test app runs in the background, so the OS never gives it
  // the focus. This row reads what the app ASKED for: one request to show the
  // main window with focus and restore, made while the window was minimized.
  const asked = await electronApp.evaluate((_electron, from) => {
    const hooks = globalThis.__xEditorBackground
    return hooks && typeof from === "number" ? hooks.presents.slice(from).filter((entry) => entry.reason === "show-main-window") : null
  }, presentsBefore)
  // WHY at least one: the second-instance event and the open-file import each
  // ask once. Every request asks for focus and restore.
  const askedToFront = Array.isArray(asked) && asked.length >= 1 && asked.every((entry) => entry.focus === true && entry.restore === true) && asked[0].minimizedBefore === true
  const title = await page.locator(".x-title-input").inputValue().catch(() => null)
  const docsAfter = await sidebarDocuments(page)
  addResult(
    rows,
    "Open a Markdown file: a second start with a .md path gives the path to the first app and quits, and the first window comes back and shows the file in the Opened section, with no synced document",
    run.code === 0 && notice && window !== null && !window.minimized && window.visible && window.count === 1 && askedToFront && title === "Second Instance Note.md" && docsAfter.length === countBefore,
    `second app exit ${run.code} after ${run.ms} ms, Opened row current=${notice}, minimized before=${minimizedBefore}, window after=${JSON.stringify(window)}, app asked to show and focus=${JSON.stringify(asked)}, title=${JSON.stringify(title)}, documents ${countBefore} -> ${docsAfter.length}${run.code === 0 ? "" : `, output ${JSON.stringify(run.output)}`}`,
  )

  // 2. The same file again: the same Opened entry, no copy. The click on the
  // start document leaves the Opened row first, so the second start must open
  // the entry again.
  await leaveOpenedRows(page, startRoom)
  const again = await second([note])
  const reopened = await waitForAsync(async () => (await openedItems(page)).some((item) => item.title === "Second Instance Note.md" && item.current), 15000)
  const itemsAgain = await openedItems(page)
  const docsAgain = await sidebarDocuments(page)
  addResult(
    rows,
    "Open a Markdown file: the same file opened again opens the same Opened entry, and makes no copy and no synced document",
    again.code === 0 && reopened && itemsAgain.filter((item) => item.title === "Second Instance Note.md").length === 1 && docsAgain.length === docsAfter.length,
    `second app exit ${again.code}, Opened rows ${JSON.stringify(itemsAgain.map((item) => item.title))}, current=${reopened}, documents ${docsAfter.length} -> ${docsAgain.length}`,
  )
  // The path stays in the main process. The page list holds no path, and the
  // old page key of unit 28D is not used any more.
  const stored = await page.evaluate(() => localStorage.getItem("x-editor.opened-files"))
  const pageList = await page.evaluate(() => window.xEditorHostOpened?.list() ?? null)
  const listText = JSON.stringify(pageList)
  addResult(
    rows,
    "Open a Markdown file: the main process keeps the path, the page gets only the id, the kind, the name and the message, and the page keeps no list in localStorage",
    stored === null && Array.isArray(pageList) && pageList.length > 0 && !listText.includes(filesDir) && !listText.includes("/"),
    `localStorage x-editor.opened-files=${JSON.stringify(stored)}, list from the main process=${listText.slice(0, 200)}`,
  )

  // 3. A path that is not Markdown: refused with a message, no document.
  const text = path.join(filesDir, "list.txt")
  await writeFile(text, "not markdown")
  await page.locator(".x-app-alert-dismiss").click().catch(() => {})
  const refusedRun = await second([text])
  const refused = await waitForAsync(async () => (await readAlertText(page)).startsWith('x-editor did not open "list.txt".'), 15000)
  const docsRefused = await sidebarDocuments(page)
  const itemsRefused = await openedItems(page)
  addResult(
    rows,
    "Open a Markdown file: a path that is not Markdown is refused with a message, and makes no document and no Opened row",
    refusedRun.code === 0 && refused && docsRefused.length === docsAgain.length && itemsRefused.length === itemsAgain.length,
    `second app exit ${refusedRun.code}, message ${JSON.stringify(await readAlertText(page))}, documents ${docsAgain.length} -> ${docsRefused.length}, Opened rows ${itemsAgain.length} -> ${itemsRefused.length}`,
  )
  await page.locator(".x-app-alert-dismiss").click().catch(() => {})
  await leaveOpenedRows(page, startRoom)
}

async function readPdf(file) {
  const bytes = await readFile(file)
  const { extractPdfText, compactText } = await import("./lib/pdf-text.mjs")
  const text = extractPdfText(bytes)
  return {
    header: bytes.subarray(0, 5).toString("latin1"),
    bytes: bytes.length,
    pages: (bytes.toString("latin1").match(/\/Type\s*\/Page(?![s\w])/g) ?? []).length,
    text,
    compact: compactText(text),
  }
}

// Replaces the Save dialog of the main process for this run, so no native
// dialog waits for a click. `print-electron.ts` calls `dialog.showSaveDialog`
// at call time for this reason.
function stubSaveDialog(electronApp, filePath) {
  return electronApp.evaluate(({ dialog }, target) => {
    globalThis.__xEditorSaveDialogCalls = []
    dialog.showSaveDialog = async (_window, options) => {
      globalThis.__xEditorSaveDialogCalls.push(options?.defaultPath ?? null)
      return { canceled: false, filePath: target }
    }
  }, filePath)
}

async function waitForFile(file, timeoutMs) {
  return waitForAsync(async () => {
    try {
      return (await stat(file)).size > 0
    } catch {
      return false
    }
  }, timeoutMs)
}

async function runPdfExportChecks(rows, page, electronApp, { electronExecutablePath, userDataDir, extraElectronArgs, filesDir }) {
  const startRoom = await currentRoom(page)
  const pdfDir = await mkdtemp(path.join(os.tmpdir(), "x-editor-verify-desktop-pdf-"))
  try {
    // 1. The palette command, with a fold, in Source mode.
    await newTitledDocument(page, "Verify PDF Title", "")
    await page.keyboard.type("A body line of the PDF check.")
    await page.keyboard.press("Enter")
    const first = path.join(pdfDir, "first.pdf")
    await stubSaveDialog(electronApp, first)
    await runPaletteCommand(page, ">Export as PDF")
    const written = await waitForFile(first, 20000)
    const pdf = written ? await readPdf(first) : null
    const defaultPath = await electronApp.evaluate(() => globalThis.__xEditorSaveDialogCalls?.[0] ?? null)
    const notice = await waitForAsync(async () => (await readAlertText(page)).startsWith("Saved first.pdf"), 5000)
    addResult(
      rows,
      'Export as PDF: the palette command shows the Save dialog with "<title>.pdf" and writes a PDF (%PDF header, pages) with the title and a body line, and no sidebar text and no hint of an empty line',
      written && pdf.header === "%PDF-" && pdf.pages >= 1 && pdf.compact.includes("VerifyPDFTitle") && pdf.compact.includes("AbodylineofthePDFcheck.") && !pdf.compact.includes("Pleaseenter") && !pdf.compact.includes("Searchandcommands") && !pdf.compact.includes("Newdocument") && String(defaultPath).endsWith(`${path.sep}Verify PDF Title.pdf`) && notice,
      written ? `default path ${JSON.stringify(defaultPath)}, header ${JSON.stringify(pdf.header)}, ${pdf.pages} pages, ${pdf.bytes} bytes, text ${JSON.stringify(pdf.text.replace(/\n/g, "").slice(0, 120))}, notice ${JSON.stringify(await readAlertText(page))}` : "no PDF file",
    )
    await page.locator(".x-app-alert-dismiss").click().catch(() => {})

    // 2. The File menu item.
    const viaMenu = path.join(pdfDir, "menu.pdf")
    await stubSaveDialog(electronApp, viaMenu)
    const item = await electronApp.evaluate(({ Menu }) => {
      const found = Menu.getApplicationMenu()?.getMenuItemById("export-pdf") ?? null
      if (!found) return null
      const parent = Menu.getApplicationMenu()?.items.find((top) => top.submenu?.items.includes(found))
      found.click()
      return { label: found.label, accelerator: found.accelerator ?? null, menu: parent?.label ?? null }
    })
    const menuWritten = await waitForFile(viaMenu, 20000)
    addResult(
      rows,
      "Export as PDF: the File menu item Export as PDF… (no key) writes the same PDF",
      item !== null && item.menu === "File" && item.label === "Export as PDF\u2026" && item.accelerator === null && menuWritten,
      `menu item ${JSON.stringify(item)}, file written=${menuWritten}`,
    )
    await page.locator(".x-app-alert-dismiss").click().catch(() => {})

    // 3. A document of 1,000 lines, opened through a second start: page
    // count, file size, and time.
    const lines = []
    for (let index = 1; index <= 1000; index += 1) lines.push(index % 50 === 1 ? `## Section ${Math.ceil(index / 50)}` : `Line ${index} of the long document, with a few words to wrap.`)
    const longFile = path.join(filesDir, "Thousand Lines.md")
    await writeFile(longFile, `${lines.join("\n\n")}\n`)
    await runSecondInstance({ electronExecutablePath, userDataDir, extraElectronArgs, files: [longFile] })
    const longOpen = await waitForAsync(async () => (await openedItems(page)).some((item) => item.title === "Thousand Lines.md" && item.current), 30000)
    await new Promise((resolve) => setTimeout(resolve, 1500))
    const long = path.join(pdfDir, "long.pdf")
    await stubSaveDialog(electronApp, long)
    const started = Date.now()
    await runPaletteCommand(page, ">Export as PDF")
    const longWritten = await waitForFile(long, 60000)
    const longMs = Date.now() - started
    const longPdf = longWritten ? await readPdf(long) : null
    const answer = await readAlertText(page)
    addResult(
      rows,
      "Export as PDF of a 1,000-line document: every line is in the PDF, with its page count, file size, and time",
      longOpen && longWritten && longPdf.pages > 10 && longPdf.compact.includes(compactLine("Line 1000 of the long document")) && longMs < 60000,
      longWritten ? `${longPdf.pages} pages, ${longPdf.bytes} bytes, ${longMs} ms from the command to the file (${answer}), last line found=${longPdf.compact.includes(compactLine("Line 1000 of the long document"))}` : `opened=${longOpen}, no PDF file`,
    )
    await page.locator(".x-app-alert-dismiss").click().catch(() => {})
  } finally {
    await rm(pdfDir, { recursive: true, force: true })
    // Unit 35B: leave the Opened row, close the rows, and come back to the
    // start document. The later rows then see the sidebar of the old runs.
    await leaveOpenedRows(page, startRoom).catch(() => {})
    await closeAllOpenedRows(page).catch(() => {})
    await reopenRoom(page, startRoom)
  }
}

const compactLine = (text) => text.replace(/\s+/g, "")

// The last right-click menu of the main process (`X_EDITOR_TEST_CONTEXT_MENU=1`).
function lastContextMenu(electronApp) {
  return electronApp.evaluate(() => {
    const last = globalThis.__xEditorLastContextMenu
    return last ? { labels: last.labels, word: last.facts.misspelledWord, suggestions: last.facts.dictionarySuggestions.length, editable: last.facts.isEditable } : null
  })
}

// Unit 38D: wait until the selection of the page is exactly `text` and stays
// so for `stableMs`, for at most `timeoutMs`. It returns the facts and never
// throws, so that the caller decides what a missing selection means.
const SPELLING_SELECT_TRIES = 3

async function waitForSelectionText(page, text, timeoutMs, stableMs = 300) {
  const started = Date.now()
  let stableSince = null
  let selected = null
  while (Date.now() - started < timeoutMs) {
    selected = await page.evaluate(() => window.getSelection()?.toString() ?? null)
    if (selected === text) stableSince ??= Date.now()
    else stableSince = null
    if (stableSince !== null && Date.now() - stableSince >= stableMs) return { ok: true, selected, waitedMs: Date.now() - started }
    await new Promise((resolve) => setTimeout(resolve, 50))
  }
  return { ok: false, selected, waitedMs: Date.now() - started }
}

async function rightClickWord(page, electronApp, locator, word) {
  await electronApp.evaluate(() => {
    globalThis.__xEditorLastContextMenu = null
  })
  const box = await locator.evaluate((element, target) => {
    const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT)
    let node = walker.nextNode()
    while (node) {
      const at = node.textContent.indexOf(target)
      if (at >= 0) {
        const range = document.createRange()
        range.setStart(node, at + 1)
        range.setEnd(node, at + target.length - 1)
        const rect = range.getBoundingClientRect()
        return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 }
      }
      node = walker.nextNode()
    }
    return null
  }, word)
  if (!box) return null
  await page.mouse.click(box.x, box.y, { button: "right" })
  return waitForAsync(async () => (await lastContextMenu(electronApp)) !== null, 3000).then(() => lastContextMenu(electronApp))
}

// Unit 34B: a right click on a sidebar row opens the row menu of the page and
// no native menu. The main process builds a template for each `context-menu`
// event of Chromium (`spelling-electron.ts`). The row calls preventDefault on
// the DOM `contextmenu` event, so Chromium raises no such event, and the hook
// of the test mode stays empty. The check right-clicks the first row and reads
// the hook after 500 ms.
async function runSidebarRowMenuCheck(rows, page, electronApp) {
  const label = "Row menu: a right click on a sidebar row opens the menu of the page with Pin, Template, Rename, Color tag, and Delete, and no native menu of the main process comes (Unit 34B)"
  await electronApp.evaluate(() => {
    globalThis.__xEditorLastContextMenu = null
  })
  await page.locator(".x-sidebar-item").first().click({ button: "right" })
  const shown = await page.locator(".x-row-menu").waitFor({ state: "visible", timeout: 5000 }).then(
    () => true,
    () => false,
  )
  const actions = shown ? await page.locator(".x-row-menu .x-row-menu-item").evaluateAll((items) => items.map((item) => item.getAttribute("data-action"))) : []
  await new Promise((resolve) => setTimeout(resolve, 500))
  const native = await lastContextMenu(electronApp)
  await page.keyboard.press("Escape")
  const closed = (await page.locator(".x-row-menu").count()) === 0
  addResult(
    rows,
    label,
    shown && ["pin", "template", "rename", "color", "delete"].every((action) => actions.includes(action)) && native === null && closed,
    `menu shown=${shown}, actions=${JSON.stringify(actions)}, native menu template of the main process=${JSON.stringify(native)}, closed by Escape=${closed}`,
  )
}

async function runSpellcheckChecks(rows, page, electronApp) {
  const startRoom = await currentRoom(page)
  await newTitledDocument(page, "Verify Spelling", "")
  await page.keyboard.type("Thiss sentence has a wrongg word. ")
  await page.keyboard.press("Enter")
  await page.keyboard.type("Inline `codde wrongg` here ")
  await page.keyboard.press("Enter")
  await page.keyboard.type("```")
  await page.keyboard.press("Enter")
  await page.keyboard.type("wrongg inn codde")
  await page.locator("#editor-root .ProseMirror > p").first().click()
  const paragraph = page.locator("#editor-root .ProseMirror > p").first()
  // Linux: the first use of the language downloads its dictionary, so the
  // check asks again for up to 30 seconds.
  let menu = null
  const tries = []
  const end = Date.now() + 30000
  while (Date.now() < end) {
    menu = await rightClickWord(page, electronApp, paragraph, "wrongg")
    tries.push(menu?.word ?? null)
    if (menu?.word === "wrongg" && menu.suggestions > 0) break
    await new Promise((resolve) => setTimeout(resolve, 1500))
  }
  const wantEdit = ["Cut", "Copy", "Paste", "Paste as plain text", "-", "Select all"]
  const labelsOk = menu !== null && menu.labels.includes("Add to dictionary") && JSON.stringify(menu.labels.slice(-6)) === JSON.stringify(wantEdit) && menu.labels.indexOf("Add to dictionary") <= 5
  addResult(
    rows,
    "Spelling: a right-click on a word with a red line shows up to 5 suggestions, Add to dictionary, then Cut, Copy, Paste, Paste as plain text, and Select all (the real menu template of a real right-click)",
    menu?.word === "wrongg" && menu.suggestions > 0 && labelsOk,
    `menu ${JSON.stringify(menu)}, misspelled word of each try ${JSON.stringify(tries)}`,
  )
  let replaced = false
  // Unit 30B: the selection of the page right before the click, for the
  // evidence. One run on this Mac kept the word, and the cause is open.
  // Unit 30C: `replaceMisspelling` acts on the selection of the page at the
  // time of the click. The click came a few milliseconds after the
  // right-click, while the page could still handle the new selection
  // (ProseMirror reads it on `selectionchange`), and a user never clicks a
  // menu item that fast. So the check now waits until the selection is the
  // word and stays the word for 300 ms, as with a menu on the screen, and
  // logs the wait and the selection after the click. Three runs of Unit 30C
  // passed before this change, so the cause of the one failure of Unit 30B
  // stays unproved.
  let selectedBefore = null
  let settleMs = null
  let selectedAfter = null
  let first = null
  // Unit 34A: when the word is still there after 3 seconds, the evidence
  // shows the paragraph, the selection, and the focus at that time.
  let lateFacts = ""
  // Unit 38D: one run (log of unit 38C) kept the caret at the end of the
  // paragraph, 3 s after a right-click that gave the right menu. The page
  // never selected the word, so `replaceMisspelling` had nothing to replace.
  // Inference: the page restored its own caret after the right-click.
  // A user who sees no selected word right-clicks the word again. So the
  // step now does the same, at most 3 times, and each try waits until the
  // selection is the word for 300 ms. The step then clicks the first
  // suggestion of the LAST menu. The pass rule is unchanged: the word is
  // replaced. The evidence lists every try, so a right-click that never
  // selects the word still fails the row.
  const selectTries = []
  let clickable = menu?.word === "wrongg" && menu.suggestions > 0
  if (clickable) {
    first = menu.labels[0]
    const started = Date.now()
    for (let attempt = 1; attempt <= SPELLING_SELECT_TRIES; attempt += 1) {
      const waited = await waitForSelectionText(page, "wrongg", attempt === 1 ? 3000 : 1500)
      selectTries.push(`try ${attempt}: selection ${JSON.stringify(waited.selected)} after ${waited.waitedMs} ms, ok=${waited.ok}`)
      if (waited.ok || attempt === SPELLING_SELECT_TRIES) break
      const again = await rightClickWord(page, electronApp, paragraph, "wrongg")
      clickable = again?.word === "wrongg" && again.suggestions > 0
      selectTries.push(`right-click ${attempt + 1}: menu word ${JSON.stringify(again?.word ?? null)}, ${again?.suggestions ?? 0} suggestions`)
      if (clickable) first = again.labels[0]
    }
    settleMs = Date.now() - started
    selectedBefore = await page.evaluate(() => window.getSelection()?.toString() ?? null)
  }
  if (clickable) {
    await electronApp.evaluate(() => globalThis.__xEditorLastContextMenu.template[0].click())
    replaced = await waitForAsync(async () => {
      const text = (await paragraph.textContent()) ?? ""
      return !text.includes("wrongg") && text.includes(first)
    }, 3000)
    selectedAfter = await page.evaluate(() => window.getSelection()?.toString() ?? null)
    if (!replaced) {
      const late = await page.evaluate(() => {
        const selection = window.getSelection()
        const range = selection && selection.rangeCount > 0 ? selection.getRangeAt(0) : null
        const active = document.activeElement
        return {
          paragraph: document.querySelector("#editor-root .ProseMirror > p")?.textContent ?? null,
          selection: selection?.toString() ?? null,
          collapsed: selection?.isCollapsed ?? null,
          anchorText: range?.startContainer.textContent?.slice(0, 80) ?? null,
          offsets: range ? [range.startOffset, range.endOffset] : null,
          focus: active ? `${active.tagName.toLowerCase()}.${String(active.className).trim().split(/\s+/).join(".")}` : "(none)",
        }
      })
      lateFacts = `, STILL "wrongg" after 3 s, clicked item ${JSON.stringify(first)}, page state then ${JSON.stringify(late)}`
    }
  }
  addResult(
    rows,
    "Spelling: a click on the first suggestion replaces the word in the document",
    replaced,
    `paragraph ${JSON.stringify(await paragraph.textContent())}, selection before the click ${JSON.stringify(selectedBefore)} after ${settleMs} ms of wait, selection after the click ${JSON.stringify(selectedAfter)}, selection tries ${JSON.stringify(selectTries)}${lateFacts}`,
  )

  const codeLine = page.locator("#editor-root .ProseMirror .cm-content").first()
  const inCode = await rightClickWord(page, electronApp, codeLine, "wrongg")
  const inline = await rightClickWord(page, electronApp, page.locator("#editor-root .ProseMirror code").first(), "codde")
  const inlineAttr = await page.evaluate(() => document.querySelector("#editor-root .ProseMirror code")?.getAttribute("spellcheck") ?? null)
  addResult(
    rows,
    "Spelling: a right-click on a wrong word in a code block or in inline code shows no suggestion, only the edit items",
    inCode !== null && inCode.word === "" && JSON.stringify(inCode.labels) === JSON.stringify(wantEdit) && inline !== null && inline.word === "" && JSON.stringify(inline.labels) === JSON.stringify(wantEdit) && inlineAttr === "false",
    `code block ${JSON.stringify(inCode)}, inline code ${JSON.stringify(inline)}, inline code spellcheck attribute ${JSON.stringify(inlineAttr)}`,
  )

  // Settings and the palette command: Spelling Off reaches the session.
  await runPaletteCommand(page, ">Turn spellcheck off")
  const off = await waitForAsync(() => electronApp.evaluate(({ session }) => !session.defaultSession.isSpellCheckerEnabled()), 5000)
  const saved = await readFile(path.join(await electronApp.evaluate(({ app }) => app.getPath("userData")), "spelling-settings.json"), "utf-8").catch(() => "")
  await page.keyboard.press(`${MOD_KEY}+,`)
  await page.locator("#x-settings-nav-spelling").click().catch(() => {})
  const select = await page.locator("#x-settings-spelling-enabled").inputValue().catch(() => null)
  await page.locator("#x-settings-spelling-enabled").selectOption("on").catch(() => {})
  const on = await waitForAsync(() => electronApp.evaluate(({ session }) => session.defaultSession.isSpellCheckerEnabled()), 5000)
  const languageRow = await page.locator(".x-settings-spelling-language-row").isVisible().catch(() => null)
  await page.keyboard.press("Escape")
  addResult(
    rows,
    `Spelling: the palette command "Turn spellcheck off" turns the spellchecker off and saves it, and the Spelling row of Settings shows Off and turns it on again${process.platform === "linux" ? ", with the language row on Linux" : ", with no language row on macOS"}`,
    off && saved.includes('"enabled": false') && select === "off" && on && languageRow === (process.platform === "linux"),
    `off=${off}, saved ${JSON.stringify(saved.replace(/\s+/g, " "))}, Settings row ${JSON.stringify(select)}, on again=${on}, language row visible=${languageRow}`,
  )
  await reopenRoom(page, startRoom)
}

async function main() {
  const outputLines = []
  const print = (text = "") => {
    console.log(text)
    outputLines.push(text)
  }

  print(`x-editor desktop end-to-end verification. Run started: ${new Date().toISOString()}`)
  print(`Platform: ${process.platform} ${process.arch}`)
  print("")

  // Unit 38D: two flags for a fast loop on one flaky row. `--only a,b` runs
  // the check functions with these names (`runColorChecks`) and `runChecks`.
  // `--skip-build` skips the two builds. A run with `--only` skips the
  // restart rows at the end, so it is a probe and not a full check.
  const onlyFlag = process.argv.find((arg) => arg.startsWith("--only="))
  const onlySteps = onlyFlag ? new Set(onlyFlag.slice("--only=".length).split(",").filter(Boolean)) : null
  const step = (fn, ...args) => (onlySteps === null || onlySteps.has(fn.name) ? fn(...args) : undefined)
  if (onlySteps !== null) print(`Only these steps run (plus runChecks, no restart rows): ${[...onlySteps].join(", ")}`)

  if (!process.argv.includes("--skip-build")) {
    runBuildStep("editor bundle", "pnpm", ["--filter", "@x-editor/editor", "build"], REPO_ROOT)
    runBuildStep("desktop main/preload", "pnpm", ["--filter", "@x-editor/desktop", "build"], REPO_ROOT)
  }

  const desktopRequire = createRequire(path.join(DESKTOP_DIR, "package.json"))
  const electronExecutablePath = desktopRequire("electron")
  const extraElectronArgs = readExtraElectronArgs()
  if (extraElectronArgs.length > 0) {
    print(`Extra Electron arguments for this test run only: ${extraElectronArgs.join(" ")} (from X_EDITOR_VERIFY_ELECTRON_ARGS).`)
    if (extraElectronArgs.includes("--no-sandbox")) {
      print("The Chromium sandbox is OFF for this test run. The application code never sets --no-sandbox.")
    }
  }

  let hub
  let electronApp
  // Unit 34A: the first window, for the log of a FATAL.
  let firstPage = null
  let electronUserDataDir
  let inProcessHubDataDir
  let webAppTlsParent
  // Unit 26B: the fake Drive server, the test files, and the Downloads
  // folder of the File storage checks.
  let fakeDrive
  let filesDir
  let downloadsDir
  const rows = []

  // Part 4, check 11 of the brief (round 16): "The platform is reported
  // in the output, read from process.platform, so the user's Ubuntu run
  // is distinguishable from the macOS run in the pasted output." This
  // row makes that value part of the same PASS/FAIL table the rest of
  // this script already produces, alongside the plain info line above.
  addResult(
    rows,
    "Platform reported",
    true,
    `process.platform="${process.platform}", process.arch="${process.arch}", extra Electron args=${JSON.stringify(extraElectronArgs)}`,
  )

  try {
    hub = await startTestHub()
    print(`Test hub listening at ${hub.hubUrl}, data dir ${hub.dataDir} (X_EDITOR_DRIVE=0)`)

    // A second, free, non-17017 port and a second temporary directory,
    // both for the IN-PROCESS hub the "Act as hub" toggle starts inside
    // the very Electron window this script launches below. Separate
    // from `hub` above (the standalone hub this script spawns as its
    // own child process) on purpose: checks 8 and 9 must prove the
    // toggle's OWN hub starts and stops correctly, not reuse the
    // standalone one. Part 6 of the brief requires this for every hub
    // this script starts.
    const inProcessHubPort = await getFreePort()
    inProcessHubDataDir = await mkdtemp(path.join(os.tmpdir(), "x-editor-verify-desktop-in-process-hub-"))
    // Unit 26C-1: the TLS listener of the iPad web app gets its own free
    // port (never 17018) and an empty temporary certificate folder.
    let webAppPort = await getFreePort()
    while (webAppPort === inProcessHubPort) webAppPort = await getFreePort()
    webAppTlsParent = await mkdtemp(path.join(os.tmpdir(), "x-editor-verify-desktop-ipad-tls-"))
    const webAppTlsDir = path.join(webAppTlsParent, "ipad-tls")

    // A fresh `--user-data-dir` every run, never Electron's default,
    // persistent, per-machine profile folder. Without this, a document
    // typed by an earlier run of this same script stays in that
    // profile's IndexedDB and reopens on the next run, so "type hello,
    // backspace 3 times" reads back stale leftover text instead of a
    // clean "he". A real run caught exactly this the first time this
    // script ran twice in a row.
    electronUserDataDir = await mkdtemp(path.join(os.tmpdir(), "x-editor-verify-desktop-profile-"))
    fakeDrive = await startFakeDriveServer()
    filesDir = await mkdtemp(path.join(os.tmpdir(), "x-editor-verify-desktop-files-"))
    downloadsDir = await mkdtemp(path.join(os.tmpdir(), "x-editor-verify-desktop-downloads-"))
    print(`Fake Drive server at ${fakeDrive.baseUrl} (X_EDITOR_TEST_DRIVE_BASE_URL). No request goes to Google.`)

    // Unit 24A, D1: one launch function, because the window size check
    // quits the app and starts it again with the same profile.
    const launchApp = () =>
      _electron.launch({
        executablePath: electronExecutablePath,
        // Unit 26B-fix, F2: the test key store of Chromium for `safeStorage`.
        args: [".", `--user-data-dir=${electronUserDataDir}`, ...testKeyStoreArgs(), ...extraElectronArgs],
        cwd: DESKTOP_DIR,
        // Unit 34F: `backgroundEnv` adds the test switch. The app has no Dock
        // icon and shows its windows without the focus of the user.
        env: backgroundEnv({
          ...process.env,
          X_EDITOR_DIAGNOSTICS: "1",
          // Read by `packages/desktop/src/main/index.ts`'s
          // `resolveHubPort`/`resolveHubDataDir`, the same env var names
          // `packages/hub`'s own standalone CLI already defines. Neither
          // is 17017, and X_EDITOR_DRIVE is not set to "1" here, matching
          // the in-process hub's own `drive: null` default.
          X_EDITOR_HUB_PORT: String(inProcessHubPort),
          X_EDITOR_HUB_DATA_DIR: inProcessHubDataDir,
          X_EDITOR_WEBAPP_PORT: String(webAppPort),
          X_EDITOR_WEBAPP_TLS_DIR: webAppTlsDir,
          X_EDITOR_DRIVE: "0",
          // Unit 26B: File storage talks to the fake Drive server only, with
          // fake client values. These win over any real client file.
          X_EDITOR_TEST_DRIVE_BASE_URL: fakeDrive.baseUrl,
          X_EDITOR_GOOGLE_CLIENT_ID: "fake-verify-desktop.apps.googleusercontent.com",
          X_EDITOR_GOOGLE_CLIENT_SECRET: "fake-verify-desktop-secret",
          X_EDITOR_TEST_SAFE_STORAGE: "1",
          // Unit 28D, D2: the right-click menu waits for the check, and no
          // native menu shows (`packages/desktop/src/main/spelling-electron.ts`).
          X_EDITOR_TEST_CONTEXT_MENU: "1",
        }),
      })
    electronApp = await launchApp()
    watchAppLife(electronApp, "first app")

    const consoleErrors = []
    const page = await electronApp.firstWindow()
    firstPage = page
    page.on("close", () => noteAppLife("first app: the page closed"))
    page.on("crash", () => noteAppLife("first app: the page crashed"))
    page.on("console", (msg) => {
      if (msg.type() === "error") consoleErrors.push(msg.text())
    })
    page.on("pageerror", (error) => consoleErrors.push(String(error)))

    await runChecks(rows, page, consoleErrors)
    await step(runToolbarOneRowCheck, rows, page, electronApp)
    await step(runFindReplaceCheck, rows, page)
    await step(runWordCountCheck, rows, page)
    await step(runOutlineCheck, rows, page)
    await step(runHeadingStyleCheck, rows, page)
    await step(runHeadingSpacingCheck, rows, page)
    await step(runHubConnectCheck, rows, page, hub.hubUrl)
    await step(runArrowKeyInHubFieldCheck, rows, page)
    await step(runOriginProbeCheck, rows, page)
    await step(runDesktopDeleteCheck, rows, page, hub)
    // Unit 24B, S2: needs the test hub, so it runs while the window is
    // still connected to it.
    await step(runTrashCheck, rows, page, hub)
    // Unit 27B: the version history needs the test hub too.
    await step(runVersionHistoryChecks, rows, page, hub)
    // Unit 27C: the document links need the test hub for the trash restore.
    await step(runDocumentLinkChecks, rows, page, hub)
    // Unit 27D: the groups, the templates, and the daily note.
    await step(runGroupsChecks, rows, page)
    // Unit 28A: the quote delete bug, the "<br />" export, and the tags.
    await step(runQuoteDeleteChecks, rows, page)
    await step(runEmptyLineAndTagChecks, rows, page)
    // Unit 24C, S1 and O1: need the test hub too.
    await step(runOfflineCopyChecks, rows, page, hub)
    // Unit 25A: stops the test hub and starts it again.
    await step(runOfflineDeleteCheck, rows, page, hub)
    await step(runCommandPaletteCheck, rows, page)
    await step(runInlineLinkCheck, rows, page)
    await step(runInlineRenameCheck, rows, page)
    await step(runTitleFieldCheck, rows, page, electronApp)
    await step(runRenameFocusLossCheck, rows, page, electronApp)
    await step(runViewModeChecks, rows, page, hub)
    // Unit 28C: the folds, the toggle block, the indent guides, and Page
    // setup. The toggle and the fold rows read the test hub.
    await step(runBlocksChecks, rows, page, hub)
    // Unit 30D: colored text and colored background.
    await step(runColorChecks, rows, page)
    await step(runConnectionPopoverCheck, rows, page)
    await step(runSettingsGearCheck, rows, page)
    await step(runSettingsKeyCheck, rows, page)
    await step(runSettingsMenuCheck, rows, page, electronApp)
    await step(runSettingsAboutCheck, rows, page, hub.hubUrl)
    // Unit 32C: the search box of Settings.
    await step(runSettingsSearchCheck, rows, page)
    await step(runPastePlainTextCheck, rows, page, electronApp)
    // Unit 28D: open a Markdown file, Export as PDF, and the spellchecker.
    const openFileContext = { electronExecutablePath, userDataDir: electronUserDataDir, extraElectronArgs, filesDir }
    await step(runOpenFileAtStartCheck, rows, openFileContext)
    await step(runOpenFileChecks, rows, page, electronApp, openFileContext)
    await step(runPdfExportChecks, rows, page, electronApp, openFileContext)
    await step(runSpellcheckChecks, rows, page, electronApp)
    await step(runSidebarRowMenuCheck, rows, page, electronApp)
    await step(runImageRefusalCheck, rows, page, electronApp)
    // Unit 26B: needs the test hub, for the sync of the Files rows.
    await step(runFilesChecks, rows, page, electronApp, { fakeDrive, filesDir, downloadsDir, userDataDir: electronUserDataDir, hub })
    await step(runQuickOpenCheck, rows, page)
    await step(runOneListPaletteChecks, rows, page)
    await step(runPaletteRankingCheck, rows, page)
    await step(runRetryNowCheck, rows, page, hub)
    await step(runDiscoveryCheck, rows, page)
    const inProcessHubUrl = await step(runHubToggleOnCheck, rows, page, inProcessHubPort)
    await step(runInProcessHubOriginCheck, rows, inProcessHubUrl)
    await step(runHubToggleOffCheck, rows, page, inProcessHubPort)
    // Unit 26C-1: after the Files checks, so the app is logged in to the fake
    // Drive, and after the toggle checks, so the hub is off.
    await step(runIpadWebAppChecks, rows, page, { webAppPort, webAppTlsDir, hubPort: inProcessHubPort, fakeDrive })
    await step(runThemeSwitchCheck, rows, page)
    await step(runEveryThemeAppliesCheck, rows, page, consoleErrors)
    await step(runChromeThemeCheck, rows, page)
    await step(runThemePickerCheck, rows, page)
    await step(runLineNumbersCheck, rows, page)
    await step(runCodeBlockNumbersCheck, rows, page)
    await step(runCodeCopyButtonCheck, rows, page, electronApp)
    await step(runLineNumberPlacementChecks, rows, page)
    await step(runSidebarResizeCheck, rows, page)
    await step(runFocusModeCheck, rows, page)
    await step(runPinCheck, rows, page)
    // Unit 24B: after the toggle check stopped the in-process hub, so no
    // hub keeps a copy of the typed text.
    await step(runTextReloadCheck, rows, page)
    await step(runPinnedStartCheck, rows, page)
    await step(runBlockHandleCheck, rows, page)
    // Unit 38D: a run with `--only` stops here. The rows below restart the
    // app and need all steps before them.
    if (onlySteps === null) {
      // Unit 28B: the view mode before the restarts below.
      const viewModeBefore = await setViewModeBeforeRestart(page)
      // Unit 28C: Page setup before the restarts below.
      const pageSetupBefore = await setPageSetupBeforeRestart(page)
      // Unit 31A: the last colour before the restarts below.
      const lastColorBefore = await readLastColorBeforeRestart(page)
      // Unit 24A, D1: last, because it quits the app and starts it again.
      const aboutBefore = fakeDrive.state.requests.filter((request) => request.path === "/drive/v3/about").length
      electronApp = await runWindowBoundsCheck(rows, electronApp, launchApp, electronUserDataDir)
      // Unit 26B-fix, F2: the app that the window size check started again.
      await runLoginAfterRestartCheck(rows, { fakeDrive, userDataDir: electronUserDataDir, aboutBefore })
      await runViewModeAfterRestartCheck(rows, electronApp, viewModeBefore)
      await runPageSetupAfterRestartCheck(rows, electronApp, pageSetupBefore)
      await runLastColorAfterRestartCheck(rows, electronApp, lastColorBefore)
    }

    print(formatTable(rows))
    print("")

    const passed = rows.filter((row) => row.result === "PASS").length
    const failed = rows.filter((row) => row.result === "FAIL").length
    print(`RESULT: ${passed} passed, ${failed} failed`)

    const reportPath = await writeReport(outputLines)
    print(`Full report written to: ${reportPath}`)

    process.exitCode = failed > 0 ? 1 : 0
  } catch (error) {
    print(`FATAL: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}`)
    // Unit 30D: what the Electron process and the page did, for a FATAL
    // like the one of run 4 of 30C, where the page closed after the open
    // file rows.
    print(`App life before the FATAL: ${appLife.length > 0 ? appLife.join(" | ") : "no exit, close, or crash event"}`)
    // Unit 34A: the address of each page when the page, the context, or the
    // browser closed under a step. The address of a closed page stays.
    if (error instanceof Error && error.message.includes("Target page, context or browser has been closed")) {
      let current = "(no window)"
      try {
        current = JSON.stringify(electronApp ? electronApp.windows().map((win) => win.url()) : [])
      } catch (windowsError) {
        current = `(not readable: ${String(windowsError).split("\n")[0]})`
      }
      print(`Page address at the FATAL: first window ${firstPage ? JSON.stringify(firstPage.url()) : "(none yet)"}, closed ${firstPage ? firstPage.isClosed() : "n/a"}, windows of the current app ${current}`)
    }
    print(formatTable(rows))
    const passed = rows.filter((row) => row.result === "PASS").length
    const failed = rows.filter((row) => row.result === "FAIL").length + 1
    print(`RESULT: ${passed} passed, ${failed} failed`)
    // Round 20, C2: the path also prints on this path, so
    // `scripts/verify-fleet.mjs` can copy a failed run's report too.
    const reportPath = await writeReport(outputLines)
    print(`Full report written to: ${reportPath}`)
    process.exitCode = 1
  } finally {
    if (electronApp) await electronApp.close().catch(() => {})
    await stopTestHub(hub)
    if (electronUserDataDir) await rm(electronUserDataDir, { recursive: true, force: true })
    if (inProcessHubDataDir) await rm(inProcessHubDataDir, { recursive: true, force: true })
    if (webAppTlsParent) await rm(webAppTlsParent, { recursive: true, force: true })
    await fakeDrive?.close()
    if (filesDir) await rm(filesDir, { recursive: true, force: true })
    if (downloadsDir) await rm(downloadsDir, { recursive: true, force: true })
  }
}

main()
