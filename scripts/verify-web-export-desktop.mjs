#!/usr/bin/env node
// Unit 37D: a real Electron check of Export HTML in the desktop app.
// - A document with a picture, a formula in a line, a formula block, a bad
//   formula, and columns shows in the Web mode of the app.
// - The button Export HTML sends the page and the picture to the main process
//   over the trusted channel `export:html`. The Save dialog is replaced by a
//   stub that answers with a path in a temp folder, as `verify-desktop.mjs`
//   does for the PDF export.
// - The check reads the files: `<name>.html` exists, `<name> files/` holds the
//   picture with the same bytes, the page holds the KaTeX markup, the KaTeX
//   style, and the 20 KaTeX fonts as data: addresses, and it holds no script.
// - The exported page opens alone in a headless Chromium and draws the
//   formulas, the picture, and the columns.
// - The content security policy of the real window (Q-A 27.1): a remote https
//   picture loads, a plain http picture is blocked, and an inline script, a
//   script from an https address, and a request to an https address are
//   blocked. The page listens for `securitypolicyviolation`.
// - A second export never overwrites a picture: a changed picture with the
//   same name gets " 2", and the first picture stays byte for byte. An export
//   to another page name leaves the first page and its folder untouched.
//
// Safety rules of this script:
// - The app gets a fresh temporary `--user-data-dir` and a temporary folder in
//   `X_EDITOR_TEST_FOLDER_DIR`. The script refuses to run when that folder is
//   empty or lies in the real ~/Documents/x-editor.
// - The Save dialog never opens. The stub gives a path in a temp folder.
// - No hub on a real port. The in-process hub and the web app of the app use
//   free ports, never 17017 or 17018. Drive is off.
// - The app starts through `backgroundEnv` of `scripts/lib/desktop-launch.mjs`,
//   so it takes no focus. Chromium runs headless.
// - The script fails a row when ~/Documents/x-editor exists after the run and
//   did not exist before it.
//
// Usage: node scripts/verify-web-export-desktop.mjs [--skip-build] [--out <dir>]
// Prints one line per check and a RESULT line. Exit code 1 on a failure.
import { spawnSync } from "node:child_process"
import { createHash } from "node:crypto"
import { existsSync } from "node:fs"
import { mkdir, mkdtemp, readdir, readFile, realpath, rm, stat, writeFile } from "node:fs/promises"
import { createRequire } from "node:module"
import https from "node:https"
import net from "node:net"
import os from "node:os"
import path from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"
import { crc32, deflateSync } from "node:zlib"
import { _electron, chromium } from "playwright"
import { backgroundEnv } from "./lib/desktop-launch.mjs"
import { createTestTls } from "./lib/test-tls.mjs"

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const REPO_ROOT = path.resolve(__dirname, "..")
const DESKTOP_DIR = path.join(REPO_ROOT, "packages/desktop")
const REAL_PORTS = new Set([17017, 17018])
const TIMEOUT_MS = 20000
const REAL_FOLDER = path.join(os.homedir(), "Documents", "x-editor")
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

const args = process.argv.slice(2)
const skipBuild = args.includes("--skip-build")
const outIndex = args.indexOf("--out")
const OUT_DIR = outIndex >= 0 && args[outIndex + 1] ? path.resolve(args[outIndex + 1]) : null

// ---------------------------------------------------------------------------
// Guards
// ---------------------------------------------------------------------------

// True when `dir` is the real folder of the user, or lies inside it, or holds
// it. A test must never write there.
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

const sha256 = (data) => createHash("sha256").update(data).digest("hex")
const readText = (file) => readFile(file, "utf-8").catch(() => null)
const readBytes = (file) => readFile(file).catch(() => null)
const sameBytes = (a, b) => a !== null && b !== null && Buffer.compare(a, b) === 0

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

// The names and the hashes of the files in a folder (one level).
async function snapshot(dir) {
  const names = (await readdir(dir).catch(() => [])).slice().sort()
  const result = {}
  for (const name of names) {
    const facts = await stat(path.join(dir, name)).catch(() => null)
    if (facts?.isFile()) result[name] = sha256(await readFile(path.join(dir, name)))
  }
  return result
}

const countOf = (text, needle) => (text === null ? 0 : text.split(needle).length - 1)

// ---------------------------------------------------------------------------
// Page helpers
// ---------------------------------------------------------------------------

const roomOf = (page) => page.evaluate(() => new URL(location.href).searchParams.get("room"))

async function newTitledDocument(page, title) {
  const before = await roomOf(page)
  await page.getByRole("button", { name: "New document", exact: true }).click()
  await page.waitForFunction((previous) => new URL(location.href).searchParams.get("room") !== previous, before, { timeout: TIMEOUT_MS })
  await page.locator("#editor-root .milkdown").first().waitFor({ timeout: TIMEOUT_MS })
  await page.locator(".x-title-input").fill(title)
  await page.locator(".x-title-input").press("Enter")
  return roomOf(page)
}

// Replaces the Markdown of the open document in Source mode. WHY a
// CodeMirror dispatch: it is the same change as a person typing the text.
async function setSourceText(page, text) {
  await page.locator('.x-view-switch-option[data-mode="source"]').click()
  await page.locator(".x-source .cm-content").waitFor({ state: "visible", timeout: 5000 })
  await sleep(300)
  await page.evaluate((next) => {
    const content = document.querySelector(".x-source .cm-content")
    const view = content?.cmTile?.root?.view ?? content?.cmView?.rootView?.view ?? null
    if (!view) throw new Error("no CodeMirror view")
    view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: next } })
  }, text)
  await sleep(1200)
  await page.locator('.x-view-switch-option[data-mode="editor"]').click()
  await page.locator("#editor-root .milkdown").first().waitFor({ state: "visible", timeout: 5000 })
}

const viewMode = (page) => page.evaluate(() => document.querySelector("#document-row")?.getAttribute("data-view-mode") ?? null)

async function showWebMode(page) {
  await page.locator('.x-view-switch-option[data-mode="web"]').click()
  await waitUntil(async () => ((await viewMode(page)) === "web" ? true : null), 5000)
  await page.locator("#web-root .x-web-page").waitFor({ state: "visible", timeout: 5000 })
  await sleep(500)
}

// The text of the app alert, or null when the alert is hidden.
const alertText = (page) =>
  page.evaluate(() => {
    const alert = document.querySelector(".x-app-alert")
    if (!(alert instanceof HTMLElement) || alert.hidden) return null
    return alert.querySelector(".x-app-alert-text")?.textContent ?? null
  })
const dismissAlert = (page) => page.locator(".x-app-alert-dismiss").click({ timeout: 1500 }).catch(() => {})

// What the Web mode of the app shows: the formulas, the picture, the columns.
function webFacts(page) {
  return page.evaluate(() => {
    const article = document.querySelector("#web-root .x-web-page")
    if (!article) return null
    const picture = article.querySelector("img")
    return {
      katex: article.querySelectorAll(".katex").length,
      blocks: article.querySelectorAll(".x-web-math-block .katex-display").length,
      fraction: article.querySelectorAll(".x-web-math-block .mfrac").length,
      errors: [...article.querySelectorAll(".x-web-math-error")].map((node) => node.textContent ?? ""),
      columns: article.querySelectorAll(".x-web-columns > .x-web-column").length,
      pictureWidth: picture instanceof HTMLImageElement ? picture.naturalWidth : -1,
      pictureSrc: picture?.getAttribute("src") ?? null,
    }
  })
}

// Replaces the Save dialog of the main process for this run, so no native
// dialog waits for a click. `html-export-electron.ts` calls
// `dialog.showSaveDialog` at call time for this reason.
function stubSaveDialog(electronApp, answer) {
  return electronApp.evaluate(({ dialog }, wanted) => {
    globalThis.__xEditorSaveDialogCalls = []
    dialog.showSaveDialog = async (_window, options) => {
      globalThis.__xEditorSaveDialogCalls.push(options?.defaultPath ?? null)
      return wanted
    }
  }, answer)
}

const saveDialogCalls = (electronApp) => electronApp.evaluate(() => globalThis.__xEditorSaveDialogCalls ?? [])

// Unit 37D (Q-A 27.1): what the content security policy of the real window does
// with a picture, a script, and a request. The page asks for each address and
// listens for `securitypolicyviolation`, so the check reads the answer of the
// real policy (`window-csp.ts`) and not a copy of its text.
function cspFacts(page, probe) {
  return page.evaluate(async (urls) => {
    const violations = []
    document.addEventListener("securitypolicyviolation", (event) => violations.push(`${event.effectiveDirective}|${event.blockedURI}`))
    const loadImage = (url) =>
      new Promise((resolve) => {
        const image = new Image()
        image.onload = () => resolve(image.naturalWidth)
        image.onerror = () => resolve(0)
        image.src = url
      })
    const httpsWidth = await loadImage(urls.httpsPicture)
    const httpWidth = await loadImage(urls.httpPicture)
    window.__cspInlineRan = false
    const inline = document.createElement("script")
    inline.textContent = "window.__cspInlineRan = true"
    document.head.append(inline)
    const remote = document.createElement("script")
    remote.src = urls.script
    document.head.append(remote)
    await fetch(urls.request).catch(() => null)
    await new Promise((resolve) => setTimeout(resolve, 500))
    inline.remove()
    remote.remove()
    return { httpsWidth, httpWidth, inlineRan: window.__cspInlineRan === true, violations }
  }, probe)
}

// One click on the button Export HTML. Returns the notice of the app.
async function clickExport(page) {
  await dismissAlert(page)
  await page.locator("#web-root .x-web-export").click()
  const notice = await waitUntil(() => alertText(page), 15000)
  return notice
}

// ---------------------------------------------------------------------------
// The checks
// ---------------------------------------------------------------------------

const DOCUMENT_LINES = [
  "# Export Post",
  "",
  "Inline math $x^2 + y^2 = z^2$ sits in a line, and money costs $5 and $10 stays text.",
  "",
  "$$",
  "\\frac{a}{b} + \\sqrt{c}",
  "$$",
  "",
  "A bad formula $\\frac{$ shows its error.",
  "",
  "![fig](blog-figures/fig.png)",
  "",
  "<!-- columns -->",
  "",
  "### Left",
  "",
  "Left text",
  "",
  "<!-- column 40% -->",
  "",
  "### Right",
  "",
  "Right text",
  "",
  "<!-- /columns -->",
  "",
]

async function main() {
  const rows = []
  const add = (label, passed, evidence) => {
    rows.push({ label, passed })
    console.log(`${passed ? "PASS" : "FAIL"} ${label}`)
    console.log(`     ${evidence}`)
  }
  if (process.env["X_EDITOR_DRIVE"] === "1") throw new Error("Refused: X_EDITOR_DRIVE=1. Run with `env -u X_EDITOR_DRIVE`.")
  const realFolderBefore = existsSync(REAL_FOLDER)

  add(
    "Guard: the script refuses a missing folder variable, the real ~/Documents/x-editor, and a folder inside it",
    refuses("") && refuses(undefined) && refuses(REAL_FOLDER) && refuses(path.join(REAL_FOLDER, "sub")) && !refuses(path.join(os.tmpdir(), "x-editor-verify-web-export-guard")),
    `empty=${refuses("")}, real=${refuses(REAL_FOLDER)}, inside=${refuses(path.join(REAL_FOLDER, "sub"))}, temp=${!refuses(path.join(os.tmpdir(), "x-editor-verify-web-export-guard"))}`,
  )

  if (!skipBuild) {
    runBuildStep("editor bundle", "pnpm", ["--filter", "@x-editor/editor", "build"])
    runBuildStep("desktop main/preload", "pnpm", ["--filter", "@x-editor/desktop", "build"])
  }
  const electronPath = createRequire(path.join(DESKTOP_DIR, "package.json"))("electron")

  const work = await mkdtemp(path.join(os.tmpdir(), "x-editor-verify-web-export-"))
  const root = path.join(work, "sync", "x-editor")
  const profile = path.join(work, "profile")
  const exportDir = path.join(work, "exported")
  // WHY outside `work`: the run removes `work` at the end.
  const shotDir = OUT_DIR ?? path.join(os.tmpdir(), "x-editor-verify-web-export-shots")
  assertSafeTestFolder(root)
  await Promise.all([mkdir(profile, { recursive: true }), mkdir(exportDir, { recursive: true }), mkdir(shotDir, { recursive: true })])
  console.log(`Test folders ${root} and ${exportDir}, screenshots ${shotDir}`)

  let app = null
  let browser = null
  let pictureServer = null
  const serverHits = []
  const tls = createTestTls()
  const pngProbe = makePng(33, 33, [40, 160, 80])
  const consoleErrors = []
  try {
    const inProcessHubPort = await freePort()
    const webAppPort = await freePort()
    app = await _electron.launch({
      executablePath: electronPath,
      args: [".", `--user-data-dir=${profile}`, ...testKeyStoreArgs(), ...readExtraElectronArgs()],
      cwd: DESKTOP_DIR,
      // Unit 34F: `backgroundEnv` adds the test switch. The app has no Dock
      // icon and shows its windows without the focus of the user.
      env: backgroundEnv({
        ...process.env,
        X_EDITOR_DRIVE: "0",
        X_EDITOR_TEST_SAFE_STORAGE: "1",
        X_EDITOR_TEST_OPEN_STUB: "1",
        X_EDITOR_TEST_FOLDER_DIR: root,
        X_EDITOR_HUB_PORT: String(inProcessHubPort),
        X_EDITOR_HUB_DATA_DIR: path.join(work, "in-process-hub"),
        X_EDITOR_WEBAPP_PORT: String(webAppPort),
        X_EDITOR_WEBAPP_TLS_DIR: path.join(work, "ipad-tls"),
      }),
    })
    const page = await app.firstWindow()
    // WHY `ignoreConsole`: the policy check below makes the window refuse a picture, two scripts, and a request on purpose. Chromium prints each refusal as a console error.
    let ignoreConsole = false
    page.on("console", (message) => {
      if (message.type() === "error" && !ignoreConsole) consoleErrors.push(message.text())
    })
    page.on("pageerror", (error) => consoleErrors.push(String(error)))
    await page.waitForSelector("#editor-root .milkdown", { timeout: TIMEOUT_MS })
    await dismissAlert(page)

    const userData = await app.evaluate(({ app: electronApp }) => electronApp.getPath("userData"))
    // WHY realpath: macOS lists the temp folder as /var/... and as /private/var/...
    const [userDataReal, profileReal] = await Promise.all([realpath(userData), realpath(profile)])
    add("Safety: the app runs with the temp profile, not the real user data folder", userDataReal === profileReal, `userData ${userDataReal}, wanted ${profileReal}`)

    // ---- The document -------------------------------------------------
    const pngFig = makePng(200, 120, [200, 40, 40])
    const pngFigNew = makePng(120, 80, [40, 60, 200])
    const figDir = path.join(root, "blog-figures")
    await mkdir(figDir, { recursive: true })
    await writeFile(path.join(figDir, "fig.png"), pngFig)
    await newTitledDocument(page, "Export Post")
    await setSourceText(page, DOCUMENT_LINES.join("\n"))
    await showWebMode(page)
    let facts = null
    await waitUntil(async () => {
      facts = await webFacts(page)
      return facts !== null && facts.katex >= 3 && facts.pictureWidth === 200 && facts.columns === 2
    }, 25000)
    facts = await webFacts(page)
    add(
      "Web mode in the app: the formula in the line and the block are drawn with KaTeX, the bad formula shows the KaTeX error text, the picture loads, and the two columns show",
      facts !== null &&
        facts.katex === 2 &&
        facts.blocks === 1 &&
        facts.fraction === 1 &&
        facts.errors.length === 1 &&
        facts.errors[0].startsWith("KaTeX parse error") &&
        facts.pictureWidth === 200 &&
        facts.columns === 2,
      JSON.stringify(facts),
    )
    if (OUT_DIR) await page.screenshot({ path: path.join(shotDir, "web-export-desktop-01-web-mode.png") })

    // ---- The content security policy of the real window ---------------
    // WHY a local https server: it is a real https picture that loads in the
    // real window and needs no internet address. Its certificate is a test
    // certificate (`lib/test-tls.mjs`), so the test session accepts the
    // address 127.0.0.1 for this run only. The server lists every path that it
    // gets, so a blocked script or request shows as a missing hit.
    await app.evaluate(({ session }) => {
      session.defaultSession.setCertificateVerifyProc((request, callback) => callback(request.hostname === "127.0.0.1" ? 0 : -3))
    })
    const probePort = await freePort()
    const probeBase = `127.0.0.1:${probePort}`
    pictureServer = https.createServer({ key: tls.keyPem, cert: tls.certPem }, (request, response) => {
      serverHits.push(request.url ?? "")
      response.writeHead(200, { "content-type": request.url?.endsWith(".png") ? "image/png" : "text/plain" })
      response.end(request.url?.endsWith(".png") ? pngProbe : "blocked")
    })
    await new Promise((resolve) => pictureServer.listen(probePort, "127.0.0.1", resolve))
    const probeUrls = {
      httpsPicture: `https://${probeBase}/remote.png`,
      httpPicture: `http://${probeBase}/plain.png`,
      script: `https://${probeBase}/blocked.js`,
      request: `https://${probeBase}/blocked.txt`,
    }
    ignoreConsole = true
    const csp = await cspFacts(page, probeUrls)
    await sleep(300)
    ignoreConsole = false
    const hasViolation = (directives, url) => csp.violations.some((entry) => directives.some((directive) => entry === `${directive}|${url}`))
    add(
      "Content security policy of the window (Q-A 27.1): a remote https picture loads, a plain http picture is blocked, and an inline script, a script from an https address, and a request to an https address are blocked and never reach the server",
      csp.httpsWidth === 33 &&
        csp.httpWidth === 0 &&
        !hasViolation(["img-src", "img-src-elem"], probeUrls.httpsPicture) &&
        hasViolation(["img-src", "img-src-elem"], probeUrls.httpPicture) &&
        !csp.inlineRan &&
        csp.violations.includes("script-src-elem|inline") &&
        hasViolation(["script-src-elem"], probeUrls.script) &&
        hasViolation(["connect-src"], probeUrls.request) &&
        JSON.stringify(serverHits) === JSON.stringify(["/remote.png"]),
      JSON.stringify({ serverHits, ...csp }),
    )

    // ---- The first export ---------------------------------------------
    const pagePath = path.join(exportDir, "Export Post.html")
    const filesPath = path.join(exportDir, "Export Post files")
    await stubSaveDialog(app, { canceled: false, filePath: pagePath })
    const firstNotice = await clickExport(page)
    const html = await waitUntil(async () => readText(pagePath), 5000)
    const firstPicture = await readBytes(path.join(filesPath, "fig.png"))
    const calls = await saveDialogCalls(app)
    add(
      "Export HTML: the notice names the page and its folder, the dialog proposed Export Post.html, <name>.html exists, and <name> files/ holds fig.png with the same bytes as the picture of the sync folder",
      firstNotice === "Saved Export Post.html with 1 picture in Export Post files." &&
        calls.length === 1 &&
        path.basename(calls[0] ?? "") === "Export Post.html" &&
        html !== null &&
        sameBytes(firstPicture, pngFig) &&
        JSON.stringify(Object.keys(await snapshot(filesPath))) === JSON.stringify(["fig.png"]),
      `notice ${JSON.stringify(firstNotice)}, dialog ${JSON.stringify(calls)}, page ${html?.length ?? "none"} chars, folder ${JSON.stringify(Object.keys(await snapshot(filesPath)))}, picture equal=${sameBytes(firstPicture, pngFig)}`,
    )
    add(
      "Exported page: the picture points into the folder (Export%20Post%20files/fig.png) and no token of the export stays",
      html !== null && html.includes('src="Export%20Post%20files/fig.png"') && !html.includes("x-editor-export-files") && !html.includes("blob:"),
      `src found=${html?.includes('src="Export%20Post%20files/fig.png"')}, token left=${html?.includes("x-editor-export-files")}`,
    )
    add(
      "Exported page: the KaTeX markup is there (2 formulas, 1 display block), the bad formula shows the KaTeX error text, and the money stays text",
      html !== null &&
        countOf(html, 'class="katex"') === 2 &&
        countOf(html, 'class="katex-display"') === 1 &&
        html.includes("KaTeX parse error") &&
        html.includes("costs $5 and $10 stays text"),
      `katex=${countOf(html, 'class="katex"')}, display=${countOf(html, 'class="katex-display"')}, error text=${html?.includes("KaTeX parse error")}, money=${html?.includes("costs $5 and $10 stays text")}`,
    )
    const fontUris = countOf(html, "url(data:font/woff2;base64,")
    add(
      "Exported page: the KaTeX style and the 20 fonts are inside the page as data: addresses (no font file next to it), and the page holds no script, no event attribute, and no javascript: address",
      html !== null &&
        html.includes(".katex") &&
        fontUris === 20 &&
        !html.includes("url(fonts/") &&
        !/<script/i.test(html) &&
        !/\son[a-z]+\s*=/i.test(html) &&
        !/javascript:/i.test(html),
      `font data addresses=${fontUris}, url(fonts/=${countOf(html, "url(fonts/")}, script=${/<script/i.test(html ?? "")}, size ${html === null ? "none" : Buffer.byteLength(html)} bytes`,
    )

    // ---- The exported page alone in a headless Chromium ---------------
    browser = await chromium.launch({ headless: true })
    const viewer = await browser.newPage({ viewport: { width: 1000, height: 900 } })
    const viewerErrors = []
    viewer.on("console", (message) => {
      if (message.type() === "error") viewerErrors.push(message.text())
    })
    viewer.on("pageerror", (error) => viewerErrors.push(String(error)))
    await viewer.goto(pathToFileURL(pagePath).href)
    await waitUntil(() => viewer.evaluate(() => document.querySelector(".katex") !== null), 5000)
    const viewerFacts = await viewer.evaluate(async () => {
      await document.fonts.ready
      const picture = document.querySelector("img")
      const inline = document.querySelector("p .katex")
      const grid = document.querySelector(".x-web-columns")
      return {
        katex: document.querySelectorAll(".katex").length,
        fraction: document.querySelectorAll(".mfrac").length,
        root: document.querySelectorAll(".sqrt").length,
        inlineWidth: Math.round(inline?.getBoundingClientRect().width ?? 0),
        mainLoaded: [...document.fonts].some((font) => font.family.includes("KaTeX_Main") && font.status === "loaded"),
        mathLoaded: [...document.fonts].some((font) => font.family.includes("KaTeX_Math") && font.status === "loaded"),
        pictureWidth: picture instanceof HTMLImageElement ? picture.naturalWidth : -1,
        columns: grid ? getComputedStyle(grid).display : null,
        scripts: document.querySelectorAll("script").length,
      }
    })
    add(
      "The exported page opened alone in headless Chromium (file://) draws both formulas with the KaTeX fonts loaded, loads the picture from the folder, and shows the columns as a grid",
      viewerFacts.katex === 2 &&
        viewerFacts.fraction === 1 &&
        viewerFacts.root === 1 &&
        viewerFacts.inlineWidth > 40 &&
        viewerFacts.mainLoaded &&
        viewerFacts.mathLoaded &&
        viewerFacts.pictureWidth === 200 &&
        viewerFacts.columns === "grid" &&
        viewerFacts.scripts === 0 &&
        viewerErrors.length === 0,
      `${JSON.stringify(viewerFacts)}, console errors ${JSON.stringify(viewerErrors)}`,
    )
    if (OUT_DIR) await viewer.screenshot({ path: path.join(shotDir, "web-export-desktop-02-exported-page.png"), fullPage: true })
    await viewer.close()

    // ---- A second export never overwrites a picture --------------------
    // The picture of the sync folder changes. Its name stays fig.png.
    await writeFile(path.join(figDir, "fig.png"), pngFigNew)
    await sleep(600)
    const folderBefore = await snapshot(filesPath)
    const secondNotice = await clickExport(page)
    const secondHtml = await waitUntil(async () => {
      const text = await readText(pagePath)
      return text !== null && text.includes("fig%202.png") ? text : null
    }, 5000)
    const folderAfter = await snapshot(filesPath)
    const oldPicture = await readBytes(path.join(filesPath, "fig.png"))
    const newPicture = await readBytes(path.join(filesPath, "fig 2.png"))
    add(
      "Second export to the same page: the first fig.png stays byte for byte, the changed picture gets fig 2.png, and the page points to it",
      secondNotice === "Saved Export Post.html with 1 picture in Export Post files." &&
        secondHtml !== null &&
        sameBytes(oldPicture, pngFig) &&
        sameBytes(newPicture, pngFigNew) &&
        JSON.stringify(Object.keys(folderAfter)) === JSON.stringify(["fig 2.png", "fig.png"]) &&
        folderAfter["fig.png"] === folderBefore["fig.png"],
      `notice ${JSON.stringify(secondNotice)}, folder ${JSON.stringify(Object.keys(folderAfter))}, first kept=${sameBytes(oldPicture, pngFig)}, new equal=${sameBytes(newPicture, pngFigNew)}, page points to fig 2=${secondHtml !== null}`,
    )

    // A third export with no change adds no file.
    await clickExport(page)
    await sleep(500)
    const folderThird = await snapshot(filesPath)
    add(
      "Third export with no change: the folder keeps the same two files, so a repeated export makes no fig 3.png",
      JSON.stringify(folderThird) === JSON.stringify(folderAfter),
      `folder ${JSON.stringify(Object.keys(folderThird))}`,
    )

    // An export to another page name leaves the first page and its folder alone.
    const otherPath = path.join(exportDir, "Copy.html")
    const pageBefore = await readBytes(pagePath)
    const folderHashBefore = await snapshot(filesPath)
    await stubSaveDialog(app, { canceled: false, filePath: otherPath })
    const copyNotice = await clickExport(page)
    const pageAfter = await readBytes(pagePath)
    const folderHashAfter = await snapshot(filesPath)
    const otherFolder = await snapshot(path.join(exportDir, "Copy files"))
    add(
      "Export to another name (Copy.html): the first page and its folder stay byte for byte, and the new page gets its own folder Copy files",
      copyNotice === "Saved Copy.html with 1 picture in Copy files." &&
        sameBytes(pageBefore, pageAfter) &&
        JSON.stringify(folderHashBefore) === JSON.stringify(folderHashAfter) &&
        existsSync(otherPath) &&
        JSON.stringify(Object.keys(otherFolder)) === JSON.stringify(["fig.png"]),
      `notice ${JSON.stringify(copyNotice)}, first page equal=${sameBytes(pageBefore, pageAfter)}, first folder equal=${JSON.stringify(folderHashBefore) === JSON.stringify(folderHashAfter)}, copy folder ${JSON.stringify(Object.keys(otherFolder))}`,
    )

    // A canceled Save dialog writes nothing and shows no notice.
    const listingBefore = JSON.stringify((await readdir(exportDir)).sort())
    await stubSaveDialog(app, { canceled: true, filePath: undefined })
    await dismissAlert(page)
    await page.locator("#web-root .x-web-export").click()
    await sleep(1500)
    const canceledNotice = await alertText(page)
    const listingAfter = JSON.stringify((await readdir(exportDir)).sort())
    add(
      "A canceled Save dialog writes nothing and shows no notice",
      canceledNotice === null && listingBefore === listingAfter,
      `notice ${JSON.stringify(canceledNotice)}, folder before ${listingBefore}, after ${listingAfter}`,
    )

    add("No console error in the app page", consoleErrors.length === 0, `errors ${JSON.stringify(consoleErrors.slice(0, 5))}`)
  } catch (error) {
    add("No FATAL error", false, error instanceof Error ? (error.stack ?? error.message) : String(error))
  } finally {
    if (browser) await browser.close().catch(() => {})
    if (pictureServer) await new Promise((resolve) => pictureServer.close(() => resolve(undefined)))
    tls.remove()
    if (app) await app.close().catch(() => {})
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
