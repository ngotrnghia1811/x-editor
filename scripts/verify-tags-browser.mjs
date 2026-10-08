#!/usr/bin/env node
// Unit 28A: a real browser check of the tags (O3) and of the other changes
// of the unit, in the plain web build and in the iPad web app, with no
// Electron. It builds the hub and the editor, and starts in this process,
// on free ports, never 17017 or 17018:
// - a test hub (`packages/hub/dist`) with Drive off, and its TLS listener
//   with a test certificate from openssl (`lib/test-tls.mjs`) for the iPad
//   web app,
// - `vite preview` of the editor on a loopback origin for Chromium.
// Chromium rows, two pages on the same hub: tag chips, the text that is no
// tag, the tags of the second page, the palette list after "#", Cmd+click on
// a chip, a plain click and the Show button, the autocomplete, the palette
// commands, the export text of a tag, the Backspace paths of a quote (the
// bug "Cant delete the `>` block"), the export with no "<br />", and no
// console error.
// WebKit rows, iPad Pro 11 profile over https: the chips, a tap on a chip
// and its Show button, the palette list after "#", the Open button of a link
// (the touch way to open a link), Backspace in a quote, the Markdown source
// (Unit 28B) with no "<br />", and no console error.
//
// WHY `ignoreHTTPSErrors` in WebKit: the same reason as
// `verify-ipad-browser.mjs`. Playwright WebKit on macOS trusts the system
// trust store only, and the test CA stays out of it.
//
// Usage: node scripts/verify-tags-browser.mjs [--skip-build] [--out <dir>]
// Prints one line per check and a RESULT line. Exit code 1 on a failure.
import { spawn, spawnSync } from "node:child_process"
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { createRequire } from "node:module"
import net from "node:net"
import os from "node:os"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { chromium, devices, webkit } from "playwright"
import { createTestTls } from "./lib/test-tls.mjs"

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const REPO_ROOT = path.resolve(__dirname, "..")
const EDITOR_DIR = path.join(REPO_ROOT, "packages/editor")
const HUB_DIR = path.join(REPO_ROOT, "packages/hub")
const TIMEOUT_MS = 20000
const REAL_PORTS = new Set([17017, 17018])
const DEVICE = "iPad Pro 11"
const MOD = process.platform === "darwin" ? "Meta" : "Control"

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const hubRequire = createRequire(path.join(HUB_DIR, "package.json"))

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

async function openRoom(page, room, { tap = false } = {}) {
  const row = page.locator(`.x-sidebar-item[data-document-id="${room}"] .x-sidebar-item-title`).first()
  if (tap) await row.tap()
  else await row.click()
  await page.waitForFunction((want) => new URL(location.href).searchParams.get("room") === want, room, { timeout: TIMEOUT_MS })
  await editor(page).waitFor({ timeout: TIMEOUT_MS })
}

// The chips of the open document.
function chipFacts(page) {
  return page.evaluate(() =>
    [...document.querySelectorAll("#editor-root .ProseMirror .x-tag")].map((chip) => ({
      text: chip.textContent,
      key: chip.getAttribute("data-tag"),
      title: chip.getAttribute("title"),
      background: getComputedStyle(chip).backgroundColor,
    })),
  )
}

function paletteFacts(page) {
  return page.evaluate(() => {
    const backdrop = document.querySelector(".x-palette-backdrop")
    return {
      shown: backdrop !== null && !backdrop.hidden,
      title: document.querySelector(".x-palette-title")?.textContent ?? "",
      input: document.querySelector(".x-palette-input")?.value ?? "",
      rows: [...document.querySelectorAll(".x-palette-option")].map((row) => ({
        label: row.querySelector(".x-palette-option-label")?.textContent ?? "",
        detail: row.querySelector(".x-palette-option-detail")?.textContent ?? "",
      })),
    }
  })
}

function suggestFacts(page) {
  return page.evaluate(() => {
    const list = document.querySelector(".x-tag-suggest")
    return {
      shown: list !== null && !list.hidden,
      rows: [...document.querySelectorAll(".x-tag-suggest-option")].map((row) => ({
        name: row.querySelector(".x-tag-suggest-name")?.textContent ?? "",
        count: row.querySelector(".x-tag-suggest-count")?.textContent ?? "",
        active: row.getAttribute("aria-selected") === "true",
      })),
    }
  })
}

function showButtonFacts(page) {
  return page.evaluate(() => {
    const button = document.querySelector(".x-link-open")
    return button && !button.hidden ? { text: button.textContent, name: button.getAttribute("aria-label"), height: button.getBoundingClientRect().height } : null
  })
}

async function openPalette(page, text, { tap = false } = {}) {
  if (tap) await page.locator(".x-sidebar-palette-row").tap()
  else await page.keyboard.press(`${MOD}+p`)
  await page.locator(".x-palette-backdrop:not([hidden])").waitFor({ timeout: 5000 })
  await page.locator(".x-palette-input").fill(text)
  await sleep(150)
}

async function closePalette(page) {
  if ((await paletteFacts(page)).shown) await page.keyboard.press("Escape")
}

// The blocks of the open document as short strings: "q[...]" for a quote,
// "ul[...]" for a list, "p:text" and "h1:text" for a text block. The last
// empty paragraph of Crepe stays out.
function blockShape(page) {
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

// The Backspace paths of the quote bug. Each path starts in a new document.
// The caret goes to the start of the line with the arrow keys: `left` is the
// number of characters from the end of the typed text, or "start" for the
// start of the document.
async function quotePaths(page, label, { tap = false } = {}) {
  const results = {}
  const keyboard = page.keyboard
  const run = async (name, type, left, presses, check) => {
    await newDocument(page, `${label} quote ${name}`, "", { tap })
    await type()
    await sleep(200)
    const before = await blockShape(page)
    if (left === "start") await keyboard.press(process.platform === "darwin" ? "Meta+ArrowUp" : "Control+Home")
    else for (let index = 0; index < left; index += 1) await keyboard.press("ArrowLeft")
    await sleep(150)
    const atStart = await page.evaluate(() => {
      const selection = window.getSelection()
      return selection !== null && selection.isCollapsed && selection.anchorOffset === 0
    })
    const steps = []
    for (let index = 0; index < presses; index += 1) {
      await keyboard.press("Backspace")
      await sleep(150)
      steps.push(await blockShape(page))
    }
    const after = steps[steps.length - 1] ?? before
    results[name] = { passed: atStart && check(after), atStart, before, steps }
  }
  await run(
    "first block",
    async () => {
      await keyboard.type("> top")
      await keyboard.press("Enter")
      await keyboard.press("Enter")
      await keyboard.type("after")
    },
    "start",
    1,
    (shape) => shape === "p:top p:after",
  )
  await run("empty at the top", async () => keyboard.type("> "), 0, 1, (shape) => !shape.includes("q["))
  await run(
    "nested",
    async () => {
      await keyboard.type("> outer")
      await keyboard.press("Enter")
      await keyboard.type("> inner")
    },
    "inner".length,
    2,
    (shape) => shape === "q[p:outer] p:inner",
  )
  await run(
    "with a list",
    async () => {
      await keyboard.type("> ")
      // WHY a pause: the list item view of Crepe takes a frame to settle
      // after the "- " input rule, and a key in that frame went first.
      await keyboard.type("- ")
      await sleep(300)
      await keyboard.type("item")
    },
    "item".length,
    2,
    (shape) => shape === "p:item",
  )
  await run(
    "last block",
    async () => {
      await keyboard.type("before")
      await keyboard.press("Enter")
      await keyboard.type("> last")
    },
    "last".length,
    1,
    (shape) => shape === "p:before p:last",
  )
  return results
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
  const outDir = outIndex >= 0 && process.argv[outIndex + 1] ? path.resolve(process.argv[outIndex + 1]) : await mkdtemp(path.join(os.tmpdir(), "x-editor-tags-shots-"))
  await mkdir(outDir, { recursive: true })

  const { startHub } = hubRequire("./dist/lib.js")
  const work = await mkdtemp(path.join(os.tmpdir(), "x-editor-verify-tags-"))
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
    const contextA = await chromiumBrowser.newContext({ viewport: { width: 1280, height: 900 }, acceptDownloads: true })
    await contextA.grantPermissions(["clipboard-read", "clipboard-write"], { origin: appOrigin })
    const contextB = await chromiumBrowser.newContext({ viewport: { width: 1280, height: 900 } })
    const page = await contextA.newPage()
    const pageB = await contextB.newPage()
    const consoleErrors = []
    for (const [name, target] of [
      ["A", page],
      ["B", pageB],
    ]) {
      target.on("console", (message) => {
        if (message.type() === "error") consoleErrors.push(`${name}: ${message.text()}`)
      })
      target.on("pageerror", (error) => consoleErrors.push(`${name}: ${String(error)}`))
    }
    await page.goto(`${appOrigin}/`)
    await editor(page).waitFor({ timeout: TIMEOUT_MS })
    const syncedA = await connectPage(page, hubUrl)
    await pageB.goto(`${appOrigin}/`)
    await editor(pageB).waitFor({ timeout: TIMEOUT_MS })
    const syncedB = await connectPage(pageB, hubUrl)

    // 1. Chips for typed tags, and no chip for text that is no tag.
    const one = await newDocument(page, "Tags One", "Plan #work and #home/kitchen today.")
    await page.keyboard.press("Enter")
    await page.keyboard.type("No tags: C# and a#b and https://x.org/page#frag and ")
    await page.keyboard.type("`#incode`")
    await page.keyboard.type(" end.")
    await page.keyboard.press("Enter")
    await page.keyboard.type("# Heading words")
    const chips = await waitUntil(async () => {
      const facts = await chipFacts(page)
      return facts.length >= 2 ? facts : null
    }, 5000)
    const inlineCode = await page.locator("#editor-root .ProseMirror code").first().textContent().catch(() => null)
    const heading = await page.locator("#editor-root .ProseMirror h1").first().textContent().catch(() => null)
    await page.screenshot({ path: path.join(outDir, "tags-chips-chromium.png") })
    add(
      "A typed #tag shows as a chip (a tint of the accent colour, with the Cmd+click hint); C#, a#b, a # in a web address, a tag in inline code, and a heading mark make no chip",
      syncedA &&
        syncedB &&
        JSON.stringify((chips ?? []).map((chip) => chip.text)) === JSON.stringify(["#work", "#home/kitchen"]) &&
        chips?.[1]?.key === "home/kitchen" &&
        chips?.[0]?.background !== "rgba(0, 0, 0, 0)" &&
        (chips?.[0]?.title ?? "").startsWith("Cmd+click to show") &&
        inlineCode === "#incode" &&
        heading === "Heading words",
      `synced ${syncedA}/${syncedB}, chips ${JSON.stringify(chips)}, inline code ${JSON.stringify(inlineCode)}, heading ${JSON.stringify(heading)}`,
    )

    // 2. The second page: the chips of the first document, and a tag of its
    // own that the first page lists.
    await pageB.goto(`${appOrigin}/?room=${one}`)
    await editor(pageB).waitFor({ timeout: TIMEOUT_MS })
    const chipsOnB = await waitUntil(async () => {
      const facts = await chipFacts(pageB)
      return facts.length === 2 ? facts : null
    })
    const two = await newDocument(pageB, "Tags Two", "Also #Work on the second page.")
    await openRoom(page, one)
    // WHY a pause before each look: a key press pauses the replication
    // queue for 3 seconds (`offline/replication-queue.ts`, TYPING_IDLE_MS),
    // and the queue reads the second document for the tag index.
    let lastListed = null
    const listed = await waitUntil(async () => {
      await sleep(3500)
      await openPalette(page, "#")
      const facts = await paletteFacts(page)
      lastListed = facts
      await closePalette(page)
      return facts.rows.some((row) => row.label === "#work" && row.detail === "2 documents") ? facts : null
    }, 45000)
    add(
      'The tags sync: the second page shows the chips of the first document, and its own #Work counts for the tag #work; on the first page, the palette after "#" lists "#work" with "2 documents" and "#home/kitchen" with "1 document"',
      chipsOnB !== null &&
        listed !== null &&
        listed.rows[0]?.label === "#work" &&
        listed.rows.some((row) => row.label === "#home/kitchen" && row.detail === "1 document"),
      `chips on B ${JSON.stringify(chipsOnB?.map((chip) => chip.text) ?? null)}, palette ${JSON.stringify(listed ?? lastListed)}`,
    )

    // 3. Cmd+click on a chip lists the documents with the tag. Enter opens
    // one and selects the tag.
    const roomBefore = await roomOf(page)
    await page.locator("#editor-root .x-tag", { hasText: "#work" }).first().click({ modifiers: [MOD] })
    const byChip = await waitUntil(async () => {
      const facts = await paletteFacts(page)
      return facts.shown ? facts : null
    }, 5000)
    await page.screenshot({ path: path.join(outDir, "tags-documents-chromium.png") })
    const pick = page.locator(".x-palette-option", { has: page.locator(".x-palette-option-label", { hasText: "Tags Two" }) }).first()
    await pick.click()
    const openedTwo = await waitUntil(async () => ((await roomOf(page)) === two ? two : null), 5000)
    const selected = await waitUntil(async () => {
      const text = await page.evaluate(() => window.getSelection()?.toString() ?? "")
      return text.toLowerCase() === "#work" ? text : null
    }, 5000)
    add(
      'Cmd+click on a chip opens "Documents with #work" with both documents in sidebar order, and a pick opens the document and selects the tag there; the click itself changes no document',
      roomBefore === one &&
        byChip !== null &&
        byChip.title === "Documents with #work" &&
        byChip.rows.length === 2 &&
        byChip.rows.some((row) => row.label === "Tags One") &&
        byChip.rows.some((row) => row.label === "Tags Two") &&
        openedTwo === two &&
        selected !== null,
      `palette ${JSON.stringify(byChip)}, opened ${JSON.stringify(openedTwo)}, selection ${JSON.stringify(selected)}`,
    )

    // 4. A plain click on a chip edits the text, and the Show button lists
    // the documents.
    await openRoom(page, one)
    await page.locator("#editor-root .x-tag", { hasText: "#home/kitchen" }).first().click()
    await sleep(400)
    const afterPlain = await paletteFacts(page)
    const showButton = await waitUntil(() => showButtonFacts(page), 3000)
    await page.locator(".x-link-open:not([hidden])").click()
    const byButton = await waitUntil(async () => {
      const facts = await paletteFacts(page)
      return facts.shown ? facts : null
    }, 5000)
    await closePalette(page)
    add(
      'A plain click on a chip puts the caret in the tag and opens nothing; the "Show" button at the tag lists the documents with it',
      !afterPlain.shown && (await roomOf(page)) === one && showButton?.text === "Show" && showButton?.name === "Show the documents with the tag #home/kitchen" && byButton?.title === "Documents with #home/kitchen",
      `palette after the plain click ${afterPlain.shown}, button ${JSON.stringify(showButton)}, after Show ${JSON.stringify(byButton)}`,
    )

    // 5. The autocomplete.
    await editor(page).click()
    await page.keyboard.press(`${MOD}+ArrowDown`)
    await page.keyboard.press("End")
    await page.keyboard.press("Enter")
    await page.keyboard.type("Next #wo")
    const suggest = await waitUntil(async () => {
      const facts = await suggestFacts(page)
      return facts.shown ? facts : null
    }, 5000)
    await page.screenshot({ path: path.join(outDir, "tags-autocomplete-chromium.png") })
    await page.keyboard.press("Enter")
    const afterEnter = await suggestFacts(page)
    const lastLine = await page.evaluate(() => [...document.querySelectorAll("#editor-root .ProseMirror > p")].map((p) => p.textContent).filter((text) => text).at(-1) ?? "")
    await page.keyboard.type("and #ho")
    const second = await waitUntil(async () => {
      const facts = await suggestFacts(page)
      return facts.shown ? facts : null
    }, 5000)
    await page.keyboard.press("Escape")
    const afterEscape = await suggestFacts(page)
    const textAfterEscape = await page.evaluate(() => [...document.querySelectorAll("#editor-root .ProseMirror > p")].map((p) => p.textContent).filter((text) => text).at(-1) ?? "")
    // Unit 30B: Tab in the list still puts the tag in. The Tab of the
    // editor, which moves a block into the block above it, waits.
    await page.keyboard.type(" #wo")
    const third = await waitUntil(async () => {
      const facts = await suggestFacts(page)
      return facts.shown ? facts : null
    }, 5000)
    await page.keyboard.press("Tab")
    await sleep(300)
    const afterTab = await suggestFacts(page)
    const textAfterTab = await page.evaluate(() => [...document.querySelectorAll("#editor-root .ProseMirror > p")].map((p) => p.textContent).filter((text) => text).at(-1) ?? "")
    add(
      "Typing # and a letter lists the known tags with their counts. Enter puts the tag and a space in, and closes the list. Escape closes the list and keeps the typed text. Tab in the list puts the tag in too and moves no block",
      suggest !== null &&
        suggest.rows[0]?.name === "#work" &&
        suggest.rows[0]?.count === "2" &&
        suggest.rows[0]?.active &&
        !afterEnter.shown &&
        lastLine === "Next #work " &&
        second?.rows[0]?.name === "#home/kitchen" &&
        !afterEscape.shown &&
        textAfterEscape === "Next #work and #ho" &&
        third !== null &&
        !afterTab.shown &&
        textAfterTab === "Next #work and #ho #work ",
      `list ${JSON.stringify(suggest)}, after Enter ${JSON.stringify(afterEnter)} line ${JSON.stringify(lastLine)}, second ${JSON.stringify(second)}, after Escape ${JSON.stringify(afterEscape)} line ${JSON.stringify(textAfterEscape)}, after Tab ${JSON.stringify(afterTab)} line ${JSON.stringify(textAfterTab)}`,
    )

    // 6. The palette commands.
    await openPalette(page, ">Show tags")
    await page.keyboard.press("Enter")
    await sleep(300)
    const showTags = await paletteFacts(page)
    await closePalette(page)
    await page.locator("#editor-root .x-tag", { hasText: "#work" }).first().click()
    await openPalette(page, ">Show documents with a tag")
    await page.keyboard.press("Enter")
    const atCursor = await waitUntil(async () => {
      const facts = await paletteFacts(page)
      return facts.shown && facts.title.startsWith("Documents with") ? facts : null
    }, 5000)
    await closePalette(page)
    add(
      'The palette command "Show tags" opens the palette with "#" typed and the tags listed, and "Show documents with a tag" lists the documents of the tag at the cursor',
      showTags.input === "#" && showTags.rows.some((row) => row.label === "#work") && atCursor?.title === "Documents with #work",
      `Show tags ${JSON.stringify(showTags)}, at the cursor ${JSON.stringify(atCursor)}`,
    )

    // 7. The export keeps a tag as plain #tag text, also at the start of a
    // line.
    await newDocument(page, "Tags Export", "#start of the line and #work.")
    const downloadPromise = page.waitForEvent("download", { timeout: 5000 }).catch(() => null)
    await page.keyboard.press(`${MOD}+s`)
    const download = await downloadPromise
    const exported = download ? await readFile(await download.path(), "utf-8") : ""
    add(
      "Export Markdown writes a tag as plain #tag text, with no backslash at the start of a line",
      exported === "#start of the line and #work.\n",
      `export ${JSON.stringify(exported)}`,
    )

    // 8. The quote bug: Backspace at the start of a quote line.
    const quotes = await quotePaths(page, "Chromium")
    add(
      'The bug "Cant delete the `>` block", Chromium: Backspace at the start of a quote line lifts the line out of the quote, for a quote at the top, an empty quote at the top, a nested quote (one level per press), a quote that holds a list (the list item first), and a quote as the last block',
      Object.values(quotes).every((result) => result.passed),
      JSON.stringify(quotes),
    )
    await newDocument(page, "Chromium quote select all", "")
    await page.keyboard.type("> only quote")
    await page.keyboard.press(`${MOD}+a`)
    await page.keyboard.press("Delete")
    const selectAll = await blockShape(page)
    add("Cmd+A then Delete in a document that holds only a quote leaves no quote", !selectAll.includes("q["), JSON.stringify(selectAll))

    // 9. No "<br />" in the export, the Markdown source, and its Copy button.
    await newDocument(page, "Tags Empty Lines", "one")
    for (let index = 0; index < 4; index += 1) await page.keyboard.press("Enter")
    await page.keyboard.type("two")
    await page.keyboard.press("Enter")
    await page.keyboard.press("Enter")
    await page.keyboard.type("three")
    const brDownload = page.waitForEvent("download", { timeout: 5000 }).catch(() => null)
    await page.keyboard.press(`${MOD}+s`)
    const brFile = await brDownload
    const brExport = brFile ? await readFile(await brFile.path(), "utf-8") : ""
    // Unit 28B: the Markdown source of Side by side.
    await openPalette(page, ">View: Side by side")
    await page.keyboard.press("Enter")
    const pane = await waitUntil(async () => {
      const text = await readSourceText(page)
      return text.includes("three") ? text : null
    }, 5000)
    await page.locator(".x-source-copy").click()
    await sleep(300)
    const copied = await page.evaluate(() => navigator.clipboard.readText()).catch((error) => `clipboard error ${error}`)
    await openPalette(page, ">View: Editor")
    await page.keyboard.press("Enter")
    // An old file with "<br />" lines still opens with empty paragraphs.
    const oldFile = path.join(work, "old-empty-lines.md")
    await writeFile(oldFile, "alpha\n\n<br />\n\n<br />\n\nbeta\n")
    const roomBeforeImport = await roomOf(page)
    await page.locator(".x-file-transfer-input").setInputFiles(oldFile)
    await waitUntil(async () => ((await roomOf(page)) !== roomBeforeImport ? true : null), 5000)
    const imported = await waitUntil(async () => {
      const shape = await page.evaluate(() => [...document.querySelectorAll("#editor-root .ProseMirror > p")].map((p) => p.textContent))
      return shape.includes("beta") ? shape : null
    }, 5000)
    const want = "one\n\ntwo\n\nthree\n"
    add(
      'Export, the Markdown source, and its Copy button write a plain empty line in place of "<br />", with one blank line for a run of empty lines; a file with "<br />" lines still opens with empty paragraphs',
      brExport === want && pane === want && copied === want && JSON.stringify(imported?.slice(0, 4)) === JSON.stringify(["alpha", "", "", "beta"]),
      `export ${JSON.stringify(brExport)}, source ${JSON.stringify(pane)}, copy ${JSON.stringify(copied)}, import ${JSON.stringify(imported)}`,
    )
    add("No console error in the two Chromium pages", consoleErrors.length === 0, consoleErrors.length === 0 ? "none" : JSON.stringify(consoleErrors))
    await contextA.close()
    await contextB.close()

    // 10. The iPad web app over https in WebKit.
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
    await ipadPage.goto(`${webOrigin}/?room=${one}`, { timeout: TIMEOUT_MS })
    await ipadPage.waitForSelector(".milkdown .ProseMirror", { timeout: TIMEOUT_MS })
    await ipadPage.waitForFunction(() => document.querySelector(".x-connection-label")?.textContent === "Synced", undefined, { timeout: TIMEOUT_MS })
    const ipadChips = await waitUntil(async () => {
      const facts = await chipFacts(ipadPage)
      return facts.length >= 2 ? facts : null
    })
    await ipadPage.locator("#editor-root .x-tag", { hasText: "#home/kitchen" }).first().tap()
    await sleep(500)
    const ipadAfterTap = await paletteFacts(ipadPage)
    const ipadShow = await waitUntil(() => showButtonFacts(ipadPage), 5000)
    await ipadPage.screenshot({ path: path.join(outDir, "tags-show-ipad.png") })
    if (ipadShow) await ipadPage.locator(".x-link-open:not([hidden])").tap()
    const ipadList = await waitUntil(async () => {
      const facts = await paletteFacts(ipadPage)
      return facts.shown ? facts : null
    }, 5000)
    await closePalette(ipadPage)
    add(
      `WebKit, "${DEVICE}" over https: the chips show; a tap on a chip puts the caret there and opens nothing; a tap on the "Show" button (at least 28 px high) lists the documents with the tag`,
      ipadChips !== null && !ipadAfterTap.shown && ipadShow?.text === "Show" && (ipadShow?.height ?? 0) >= 28 && ipadList?.title === "Documents with #home/kitchen",
      `chips ${JSON.stringify(ipadChips?.map((chip) => chip.text) ?? null)}, palette after the tap ${ipadAfterTap.shown}, button ${JSON.stringify(ipadShow)}, list ${JSON.stringify(ipadList)}`,
    )
    let lastIpadTags = null
    const ipadTags = await waitUntil(async () => {
      await sleep(3500)
      await openPalette(ipadPage, "#", { tap: true })
      const facts = await paletteFacts(ipadPage)
      lastIpadTags = facts
      await closePalette(ipadPage)
      // "Tags One", "Tags Two", and "Tags Export" hold #work by now.
      return facts.rows.some((row) => row.label === "#work" && row.detail === "3 documents") ? facts : null
    }, 45000)
    add('WebKit iPad: the palette row, then "#", lists the tags with their counts', ipadTags !== null, JSON.stringify(ipadTags ?? lastIpadTags))

    // The touch way to open a link: a tap puts the caret in the link, and
    // the Open button opens it.
    const ipadTarget = await newDocument(ipadPage, "iPad Tags Target", "Target text.", { tap: true })
    await newDocument(ipadPage, "iPad Tags Source", "Go to ", { tap: true })
    await ipadPage.keyboard.type("[[iPad Tags T")
    await waitUntil(async () => ((await ipadPage.locator(".x-link-picker-option").count()) > 0 ? true : null), 5000)
    await ipadPage.keyboard.press("Enter")
    const ipadSourceRoom = await roomOf(ipadPage)
    await ipadPage.locator("#editor-root a.x-doc-link").first().tap()
    await sleep(500)
    const ipadRoomAfterTap = await roomOf(ipadPage)
    const ipadOpen = await waitUntil(() => showButtonFacts(ipadPage), 5000)
    if (ipadOpen) await ipadPage.locator(".x-link-open:not([hidden])").tap()
    const ipadOpened = await waitUntil(async () => ((await roomOf(ipadPage)) === ipadTarget ? ipadTarget : null), 5000)
    add(
      'WebKit iPad: a tap on a document link puts the caret in it and opens nothing, and a tap on its "Open" button opens the linked document',
      ipadRoomAfterTap === ipadSourceRoom && ipadOpen?.text === "Open" && ipadOpened === ipadTarget,
      `room after the tap ${JSON.stringify(ipadRoomAfterTap)} (source ${ipadSourceRoom}), button ${JSON.stringify(ipadOpen)}, opened ${JSON.stringify(ipadOpened)}`,
    )

    const ipadQuotes = await quotePaths(ipadPage, "iPad", { tap: true })
    add(
      'WebKit iPad: Backspace with a hardware keyboard at the start of a quote line lifts the line out of the quote, on the same paths as Chromium',
      Object.values(ipadQuotes).every((result) => result.passed),
      JSON.stringify(ipadQuotes),
    )

    await newDocument(ipadPage, "iPad Empty Lines", "one", { tap: true })
    for (let index = 0; index < 3; index += 1) await ipadPage.keyboard.press("Enter")
    await ipadPage.keyboard.type("two")
    await openPalette(ipadPage, ">View: Side by side", { tap: true })
    await ipadPage.keyboard.press("Enter")
    const ipadPane = await waitUntil(async () => {
      const text = await readSourceText(ipadPage)
      return text.includes("two") ? text : null
    }, 5000)
    await openPalette(ipadPage, ">View: Editor", { tap: true })
    await ipadPage.keyboard.press("Enter")
    add('WebKit iPad: the Markdown source shows a plain empty line in place of "<br />"', ipadPane === "one\n\ntwo\n", JSON.stringify(ipadPane))

    // The same rule as `verify-links-browser.mjs`: this listener has no
    // Files routes, so /files/status answers 404, and WebKit logs one
    // console error for each.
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
