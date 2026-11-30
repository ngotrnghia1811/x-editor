#!/usr/bin/env node
// Unit 26C-1: a real browser check of the iPad web app. It drives Playwright
// WebKit with an iPad device profile against a test hub with the TLS
// listener on free ports, never 17017 or 17018.
//
// Setup, all in temporary folders that the check removes:
// - `scripts/ipad-cert.mjs` makes the certificate with the real mkcert and a
//   temporary CAROOT, so the test CA is not the CA of the user. The check
//   never runs `mkcert -install`.
// - The fake Drive server (`lib/fake-drive-server.mjs`) and the desktop
//   Drive client (`packages/desktop/dist/main/drive-files/`), logged in
//   through the fake Google login. X_EDITOR_DRIVE=0, and no request goes to
//   Google.
// - The hub of `packages/hub/dist` in this process, with the Files routes of
//   the desktop app (`packages/desktop/dist/main/web-app/hub-file-routes.js`).
//
// WHY `ignoreHTTPSErrors` in WebKit: Playwright WebKit on macOS trusts the
// system trust store only, and the user chose to keep any mkcert CA out of
// it. So the check proves the trust chain apart, in two rows: Node verifies
// the certificate of the listener against the test CA for the host name,
// and WebKit with no `ignoreHTTPSErrors` refuses the page. The flag changes
// only the trust of that one certificate. The page still runs over TLS, in
// a secure context, with a real service worker.
//
// Unit 34A: one row opens a fresh profile of the web app, in WebKit with the
// iPad profile and in Chromium, against a hub that holds documents, and
// checks that the page makes no extra "Untitled" document.
//
// Unit 34B: one row checks the row menu on the iPad profile: the long press
// of 0.5 s, a short touch, a finger that moves, and a tap on the "..." button.
//
// Unit 34E: one row checks the visual issue tool on the TLS listener: the
// round button shows in the iPad web app, and a report posted from the page
// reaches the hub over https, with the list, the one report, the PNG, and the
// two files in the data folder of the hub. The full flow (drag, pen, send) has
// its own check, `scripts/verify-visual-issues-browser.mjs`.
//
// Unit 35C: one row checks the pictures of a sub folder. The hub holds
// `blog-figures/fig.png` and `blog-figures/fig (v2).png`. A document of the
// iPad web app points at them by a relative path, and the page loads them
// from `/pictures/<path>` of the TLS listener. A path that leaves the top
// shows the broken state.
//
// Unit 35D: one row checks the root fallback. A document that moves into the
// group BLOGPOST keeps showing the pictures of the top-level `blog-figures/`
// from the hub, a file with the same name next to the document wins, and a
// path that leaves the top stays refused.
//
// Usage: node scripts/verify-ipad-browser.mjs [--skip-build] [--headed] [--out <dir>]
// With --out, the check saves one screenshot of the long press menu there.
// Prints one line per check and a RESULT line. Exit code 1 on a failure.
import { execFileSync, spawnSync } from "node:child_process"
import { randomUUID } from "node:crypto"
import { mkdtemp, readdir, readFile, rm, truncate, writeFile } from "node:fs/promises"
import { createRequire } from "node:module"
import net from "node:net"
import os from "node:os"
import path from "node:path"
import tls from "node:tls"
import { fileURLToPath } from "node:url"
import { chromium, devices, webkit } from "playwright"
import { startFakeDriveServer } from "./lib/fake-drive-server.mjs"
import { createRemoteDocuments, editRoom, readRemoteFileRows } from "./lib/remote-documents.mjs"

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const REPO_ROOT = path.resolve(__dirname, "..")
const EDITOR_DIST = path.join(REPO_ROOT, "packages/editor/dist")
const DESKTOP_DIST = path.join(REPO_ROOT, "packages/desktop/dist/main")
const TIMEOUT_MS = 20000
const DEVICE = "iPad Pro 11"
const REAL_PORTS = new Set([17017, 17018])

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

async function waitUntil(check, timeoutMs = TIMEOUT_MS) {
  const end = Date.now() + timeoutMs
  while (Date.now() < end) {
    if (await check()) return true
    await sleep(100)
  }
  return false
}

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

function runBuild(label, args) {
  console.log(`Building ${label}...`)
  const result = spawnSync("pnpm", args, { cwd: REPO_ROOT, stdio: "inherit" })
  if (result.status !== 0) throw new Error(`the build of ${label} failed`)
}

// The certificate that the listener presents, read by Node. `ca` null
// means the system trust store of Node.
function tlsHandshake(port, ca) {
  return new Promise((resolve) => {
    const socket = tls.connect({ host: "127.0.0.1", port, servername: "localhost", ...(ca ? { ca } : {}) }, () => {
      const peer = socket.getPeerCertificate()
      resolve({ authorized: socket.authorized, error: null, subjectaltname: peer.subjectaltname ?? "", issuer: peer.issuer?.CN ?? "" })
      socket.end()
    })
    socket.on("error", (error) => resolve({ authorized: false, error: error.code ?? error.message, subjectaltname: "", issuer: "" }))
  })
}

// Unit 34A: the documents of the index room of the hub, read as a client
// does, with no change sent back that matters (an empty edit).
function readHubDocuments(hubUrl) {
  let entries = []
  return editRoom(hubUrl, "__index", (doc) => {
    entries = [...doc.getMap("documents").entries()].map(([id, entry]) => ({ id, title: entry.get("title") ?? "" }))
  }).then(() => entries)
}

function readDocumentText(hubUrl, room) {
  let text = ""
  return editRoom(hubUrl, room, (doc) => {
    text = doc.getXmlFragment("prosemirror").toString()
  }).then(() => text)
}

// The rows of this run, at module level, so a fatal error still reports the
// rows that ran before it.
const rows = []

async function main() {
  const add = (check, passed, evidence) => {
    rows.push({ check, passed, evidence })
    console.log(`${passed ? "PASS" : "FAIL"} ${check}\n     ${evidence}`)
  }
  if (process.env.X_EDITOR_DRIVE === "1") throw new Error("X_EDITOR_DRIVE=1 is set. This check runs with Drive off only.")
  process.env.X_EDITOR_DRIVE = "0"

  if (!process.argv.includes("--skip-build")) {
    runBuild("the editor", ["--filter", "@x-editor/editor", "build"])
    runBuild("the desktop main process and the hub", ["--filter", "@x-editor/desktop", "build"])
  }

  const desktopRequire = createRequire(path.join(DESKTOP_DIST, "index.js"))
  const { startHub } = desktopRequire("@x-editor/hub")
  const { DriveFilesService } = desktopRequire("./drive-files/drive-files-service.js")
  const { createFileCache } = desktopRequire("./drive-files/file-cache.js")
  const { fakeEndpoints } = desktopRequire("./drive-files/google-endpoints.js")
  const { PLAIN_TOKEN_CIPHER } = desktopRequire("./drive-files/token-store.js")
  const { createHubFileRoutes } = desktopRequire("./web-app/hub-file-routes.js")

  const work = await mkdtemp(path.join(os.tmpdir(), "x-editor-verify-ipad-"))
  let hub = null
  let fakeDrive = null
  let browser = null
  let chromiumBrowser = null
  try {
    // 1. The certificate, from the real mkcert with a temporary CAROOT.
    const caroot = path.join(work, "caroot")
    const tlsDir = path.join(work, "ipad-tls")
    const certOutput = execFileSync(process.execPath, [path.join(__dirname, "ipad-cert.mjs"), "--dest", tlsDir, "--caroot", caroot, "--names", "localhost,127.0.0.1"], { encoding: "utf-8" })
    const caPem = await readFile(path.join(tlsDir, "ca.pem"), "utf-8")
    console.log(certOutput.trim().split("\n").map((line) => `  ipad-cert: ${line}`).join("\n"))

    // 2. The fake Drive server and the Drive client of the hub machine.
    fakeDrive = await startFakeDriveServer()
    const service = new DriveFilesService({
      userDataDir: path.join(work, "hub-user-data"),
      downloadsDir: () => path.join(work, "downloads"),
      endpoints: fakeEndpoints(fakeDrive.baseUrl),
      client: { clientId: "fake-verify-ipad.apps.googleusercontent.com", clientSecret: "fake-verify-ipad-secret" },
      unavailableReason: null,
      cipher: PLAIN_TOKEN_CIPHER,
      cache: createFileCache(path.join(work, "hub-user-data", "drive-file-cache")),
      machineName: "hub-mac",
      openUrl: async (url) => {
        const response = await fetch(url)
        await response.body?.cancel()
      },
      sleep: () => Promise.resolve(),
    })
    await service.init()
    const login = await service.login()
    if (login.state !== "logged-in") throw new Error(`the fake Drive login failed: ${login.message}`)

    // 3. The hub with the TLS listener.
    const hubPort = await freePort()
    const webPort = await freePort()
    hub = await startHub({ host: "127.0.0.1", port: hubPort, dataDir: path.join(work, "hub-data"), drive: null, allowedOrigins: [] })
    const origin = `https://localhost:${webPort}`
    await hub.startWebApp({
      port: webPort,
      host: "127.0.0.1",
      key: await readFile(path.join(tlsDir, "key.pem")),
      cert: await readFile(path.join(tlsDir, "cert.pem")),
      staticDir: EDITOR_DIST,
      origins: [origin, `https://127.0.0.1:${webPort}`],
      routes: createHubFileRoutes({ service: async () => service, tmpDir: work }),
    })
    const plainHubUrl = `ws://127.0.0.1:${hubPort}`
    console.log(`Test hub: ${plainHubUrl} (plain), ${origin} (TLS), data in ${work}. Fake Drive: ${fakeDrive.baseUrl}`)

    // Row 1: the trust chain, proved in Node.
    const trusted = await tlsHandshake(webPort, caPem)
    const untrusted = await tlsHandshake(webPort, null)
    add(
      "TLS: the listener presents the mkcert leaf for localhost, Node verifies it with the test CA, and refuses it with no CA",
      trusted.authorized && !untrusted.authorized && trusted.subjectaltname.includes("DNS:localhost"),
      `with the test CA: authorized=${trusted.authorized}, SAN=${JSON.stringify(trusted.subjectaltname)}, issuer=${JSON.stringify(trusted.issuer)}; with the system CAs only: authorized=${untrusted.authorized}, error=${untrusted.error}`,
    )

    browser = await webkit.launch({ headless: !process.argv.includes("--headed") })

    // Row 2: WebKit itself refuses the certificate with no exception.
    {
      const strict = await browser.newContext({ ...devices[DEVICE] })
      const page = await strict.newPage()
      let error = null
      try {
        await page.goto(`${origin}/`, { timeout: TIMEOUT_MS })
      } catch (caught) {
        error = caught instanceof Error ? caught.message.split("\n")[0] : String(caught)
      }
      await strict.close()
      add("WebKit with no ignoreHTTPSErrors refuses the page, because the test CA is not in the macOS trust store", error !== null, error ?? "the page loaded")
    }

    const context = await browser.newContext({ ...devices[DEVICE], ignoreHTTPSErrors: true })
    const page = await context.newPage()
    const consoleErrors = []
    const failedResponses = []
    page.on("console", (message) => {
      if (message.type() === "error") consoleErrors.push(message.text())
    })
    page.on("pageerror", (error) => consoleErrors.push(String(error)))
    page.on("response", (response) => {
      if (response.status() >= 400) failedResponses.push(`${response.status()} ${response.url()}`)
    })
    const socketUrls = []
    page.on("websocket", (socket) => socketUrls.push(socket.url()))
    const uploadRequests = []
    page.on("request", (request) => {
      if (new URL(request.url()).pathname === "/files/upload") uploadRequests.push(request.url())
    })

    // Row 3: the page over https.
    const first = await page.goto(`${origin}/`, { timeout: TIMEOUT_MS })
    await page.waitForSelector(".milkdown .ProseMirror", { timeout: TIMEOUT_MS })
    const facts = await page.evaluate(() => ({
      href: location.href,
      secure: window.isSecureContext,
      uuid: typeof crypto.randomUUID === "function" ? crypto.randomUUID().length : 0,
      indexedDb: typeof indexedDB !== "undefined",
      marker: document.querySelector('meta[name="x-editor-web-app"]')?.getAttribute("content") ?? null,
      hubUrl: localStorage.getItem("x-editor.hub-url"),
      userAgent: navigator.userAgent,
      touch: navigator.maxTouchPoints,
    }))
    add(
      `The page loads over https in WebKit with the "${DEVICE}" profile, in a secure context with crypto.randomUUID and IndexedDB, and uses its own origin as the hub`,
      first?.status() === 200 && facts.href.startsWith("https://") && facts.secure && facts.uuid === 36 && facts.indexedDb && facts.marker === "hub" && facts.hubUrl === `wss://localhost:${webPort}`,
      `status ${first?.status()}, ${JSON.stringify(facts)}`,
    )

    // Row 4: the manifest and the service worker.
    const worker = await page.evaluate(async () => {
      const link = document.querySelector('link[rel="manifest"]')
      const manifest = link ? await (await fetch(link.href)).json() : null
      const registration = await Promise.race([navigator.serviceWorker.ready, new Promise((_, reject) => setTimeout(() => reject(new Error("no ready service worker in 20 s")), 20000))])
      for (let step = 0; step < 100 && registration.active?.state !== "activated"; step += 1) await new Promise((resolve) => setTimeout(resolve, 100))
      const keys = await caches.keys()
      const shell = keys.find((key) => key.startsWith("x-editor-shell-"))
      const cached = shell ? (await (await caches.open(shell)).keys()).map((request) => new URL(request.url).pathname) : []
      return { manifest, scope: registration.scope, state: registration.active?.state ?? null, shell, cachedCount: cached.length, hasIndex: cached.includes("/index.html"), hasAsset: cached.some((pathname) => pathname.startsWith("/assets/")) }
    })
    add(
      "The manifest names a standalone app with icons, and the service worker registers, activates, and holds the app shell in its cache",
      worker.manifest?.display === "standalone" && worker.manifest?.icons?.length === 3 && worker.state === "activated" && worker.hasIndex && worker.hasAsset && worker.cachedCount > 50,
      `manifest display=${worker.manifest?.display}, icons=${worker.manifest?.icons?.length}, scope=${worker.scope}, state=${worker.state}, cache ${worker.shell} with ${worker.cachedCount} files, index.html=${worker.hasIndex}`,
    )

    // Row 5: a new document syncs over same-origin wss.
    await page.waitForFunction(() => document.querySelector(".x-connection-label")?.textContent === "Synced", undefined, { timeout: TIMEOUT_MS })
    const room = await page.evaluate(() => new URL(location.href).searchParams.get("room"))
    const word = `ipadsync${Date.now().toString(36)}`
    await page.locator(".milkdown .ProseMirror").click()
    await page.keyboard.type(`Typed on the iPad ${word}`)
    let hubText = ""
    for (let step = 0; step < 50 && !hubText.includes(word); step += 1) {
      await sleep(200)
      hubText = await readDocumentText(plainHubUrl, room)
    }
    const roomSocket = `wss://localhost:${webPort}/${room}`
    add(
      "A new document syncs over same-origin wss: a desktop-style client on the plain port reads the text that WebKit typed",
      hubText.includes(word) && socketUrls.includes(roomSocket) && socketUrls.every((url) => url.startsWith(`wss://localhost:${webPort}/`)),
      `room ${room}, text on the hub ${JSON.stringify(hubText.slice(0, 160))}, WebSockets of the page: ${socketUrls.length}, all on wss://localhost:${webPort}=${socketUrls.every((url) => url.startsWith(`wss://localhost:${webPort}/`))}, the room socket opened=${socketUrls.includes(roomSocket)}`,
    )

    // Unit 38J: the status line shows the sync-folder-relative path of the open
    // document on the iPad and the browser. There is no sync folder here, so
    // the path is the title plus ".md" (no group folder: the document is in
    // Ungrouped). The button keeps the path in its title and its aria-label.
    {
      // The title of a new document stays "Untitled" until the user renames it,
      // so the expected path comes from the title that the sidebar row shows.
      const rowTitle = (await page.locator(".x-sidebar-item.is-current .x-sidebar-item-title").first().textContent())?.trim() ?? ""
      const expected = `${rowTitle}.md`
      await page
        .waitForFunction((value) => document.querySelector(".x-status-path")?.getAttribute("title") === value, expected, { timeout: 10000 })
        .catch(() => undefined)
      const facts = await page.evaluate(() => {
        const bar = document.querySelector(".x-word-count-bar")
        const button = bar?.querySelector(".x-status-path") ?? null
        const count = bar?.querySelector(".x-word-count-text")?.getBoundingClientRect() ?? null
        const rect = button?.getBoundingClientRect() ?? null
        const barRect = bar?.getBoundingClientRect() ?? null
        return {
          shown: button !== null,
          title: button?.getAttribute("title") ?? null,
          label: button?.getAttribute("aria-label") ?? null,
          text: button?.textContent ?? null,
          separators: bar?.querySelectorAll(".x-status-path-sep").length ?? 0,
          afterCount: count !== null && rect !== null ? rect.left >= count.right - 1 : false,
          inBar: rect !== null && barRect !== null ? rect.right <= barRect.right + 1 : false,
          barHeight: barRect ? Math.round(barRect.height) : 0,
        }
      })
      const shotAt = process.argv.indexOf("--out")
      if (shotAt >= 0 && process.argv[shotAt + 1]) await page.locator(".x-word-count-bar").screenshot({ path: path.join(path.resolve(process.argv[shotAt + 1]), "status-path-ipad.png") })
      add(
        "The iPad status line shows the sync-folder-relative path after the word count: the title plus .md, with the full path in the title and the aria-label of the button",
        rowTitle !== "" && facts.shown && facts.title === expected && facts.label === `File path: ${expected}. Press to copy.` && facts.text === expected && facts.separators === 1 && facts.afterCount && facts.inBar,
        `facts=${JSON.stringify(facts)}, expected=${JSON.stringify(expected)}`,
      )
    }

    // Unit 34E: the visual issue tool on the TLS listener. The page posts from
    // its own origin, which is one of the origins of the web app, so the origin
    // policy lets the write in. The picture is the blank PNG of 1 x 1 pixel.
    {
      const button = await page.evaluate(() => {
        const element = document.querySelector(".x-visual-issue-button")
        const box = element?.getBoundingClientRect()
        return { count: document.querySelectorAll(".x-visual-issue-button").length, label: element?.getAttribute("aria-label") ?? null, width: Math.round(box?.width ?? 0), height: Math.round(box?.height ?? 0), shown: (element?.getClientRects().length ?? 0) > 0 }
      })
      const answers = await page.evaluate(async () => {
        const blank = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII="
        const body = { picture: blank, comment: "Sent from the iPad web app check.", screen: "editor", document: null, viewMode: "Editor", width: window.innerWidth, height: window.innerHeight, theme: "light" }
        const created = await fetch("/visual-issues", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) })
        const createdBody = await created.json()
        const list = await (await fetch("/visual-issues?status=open")).json()
        const one = await fetch(`/visual-issues/${createdBody.id}`)
        const picture = await fetch(`/visual-issues/${createdBody.id}/picture.png`)
        return { created: created.status, id: createdBody.id, open: list.open, listed: list.reports.map((report) => report.id), one: one.status, picture: picture.status, pictureType: picture.headers.get("content-type") }
      })
      const folder = path.join(work, "hub-data", "visual-issues", String(answers.id))
      const files = (await readdir(folder).catch(() => [])).sort()
      add(
        "The iPad web app shows the round visual issue button, and a report posted from the page reaches the hub over https and the hub data folder",
        button.count === 1 && button.shown && button.label === "Report a visual issue" && button.width === 40 && button.height === 40 && answers.created === 201 && answers.open === 1 && answers.listed.includes(answers.id) && answers.one === 200 && answers.picture === 200 && answers.pictureType === "image/png" && JSON.stringify(files) === '["picture.png","report.json"]',
        `button=${JSON.stringify(button)}, answers=${JSON.stringify(answers)}, folder files=${JSON.stringify(files)}`,
      )
    }

    // Unit 27A: the one list of the palette on the iPad. iPadOS can keep a
    // Cmd key for itself, so the sidebar row "Search and commands" is the
    // way that always works. Playwright WebKit on macOS sends the key to the
    // page, so the key row only records what WebKit does here. A real iPad
    // with a hardware keyboard is not verified.
    {
      await page.locator(".milkdown .ProseMirror").click()
      await page.keyboard.press("Meta+p")
      const byKey = await page.locator(".x-palette-backdrop:not([hidden])").waitFor({ timeout: 3000 }).then(() => true, () => false)
      if (byKey) await page.keyboard.press("Escape")
      await page.locator(".x-sidebar-palette-row").tap()
      const byTap = await page.locator(".x-palette-backdrop:not([hidden])").waitFor({ timeout: 5000 }).then(() => true, () => false)
      await page.locator(".x-palette-input").fill("Typed on the iPad")
      const groups = await page.locator(".x-palette-group").allTextContents()
      const textRow = await page.locator(".x-palette-option .x-palette-option-snippet mark").first().textContent().catch(() => null)
      await page.keyboard.press("Escape")
      const box = await page.locator(".x-sidebar-palette-row").boundingBox()
      add(
        "The palette opens on the iPad from the Search and commands row with a tap, and lists the text match of the open document; Cmd+P in Playwright WebKit is recorded",
        byTap && groups.includes("Text matches") && textRow === "Typed on the iPad" && (box?.height ?? 0) >= 30,
        `tap opened=${byTap}, groups=${JSON.stringify(groups)}, marked match=${JSON.stringify(textRow)}, row height=${box ? Math.round(box.height) : 0} px, Meta+P in Playwright WebKit opened=${byKey}`,
      )
    }

    // Unit 34B: the row menu on the iPad. A touch of 0.5 s on a row opens it,
    // a short touch does not, and a finger that moves more than 10 px stops
    // the wait, so a scroll and a drag keep working. The "..." button opens it
    // with a real tap. WHY synthetic pointer events for the hold: Playwright
    // WebKit can tap, but it has no call that holds a finger. The events carry
    // pointerType "touch", the same type that Safari on the iPad sends. A
    // finger on a real iPad is not verified.
    {
      const title = page.locator(".x-sidebar-item.is-current .x-sidebar-item-title")
      await title.scrollIntoViewIfNeeded()
      const box = await title.boundingBox()
      const x = box.x + box.width / 2
      const y = box.y + box.height / 2
      const touch = (kind, dx = 0, dy = 0) =>
        title.evaluate(
          (element, [type, px, py]) => {
            element.dispatchEvent(new PointerEvent(type, { pointerType: "touch", pointerId: 41, isPrimary: true, bubbles: true, cancelable: true, composed: true, clientX: px, clientY: py, button: 0, buttons: type === "pointerup" ? 0 : 1 }))
          },
          [kind, x + dx, y + dy],
        )
      const menuOpen = async () => (await page.locator(".x-row-menu").count()) > 0
      await touch("pointerdown")
      await sleep(150)
      await touch("pointerup")
      await sleep(700)
      const shortOpened = await menuOpen()
      await touch("pointerdown")
      await sleep(100)
      await touch("pointermove", 20, 0)
      await sleep(700)
      await touch("pointerup", 20, 0)
      const movedOpened = await menuOpen()
      await touch("pointerdown")
      await touch("pointermove", 4, 0)
      const startedAt = Date.now()
      let heldFor = null
      while (Date.now() - startedAt < 2000) {
        if (await menuOpen()) {
          heldFor = Date.now() - startedAt
          break
        }
        await sleep(25)
      }
      await touch("pointerup", 4, 0)
      const held = await page.evaluate(() => {
        const menu = document.querySelector(".x-row-menu")
        const row = document.querySelector(".x-sidebar-item.is-current")
        const box = menu?.getBoundingClientRect()
        return menu
          ? {
              label: menu.getAttribute("aria-label"),
              items: [...menu.querySelectorAll(".x-row-menu-item")].map((item) => item.querySelector(".x-row-menu-label")?.textContent ?? ""),
              inside: box.left >= 0 && box.top >= 0 && box.right <= innerWidth && box.bottom <= innerHeight,
              userSelect: row ? (getComputedStyle(row).userSelect || getComputedStyle(row).webkitUserSelect) : null,
              callout: row ? getComputedStyle(row).getPropertyValue("-webkit-touch-callout") : null,
            }
          : null
      })
      const shotIndex = process.argv.indexOf("--out")
      if (shotIndex >= 0 && process.argv[shotIndex + 1]) await page.screenshot({ path: path.join(path.resolve(process.argv[shotIndex + 1]), "menu-ipad-longpress-webkit.png") })
      await page.keyboard.press("Escape")
      const tapRoom = await page.evaluate(() => new URL(location.href).searchParams.get("room"))
      await page.touchscreen.tap(x, y)
      await sleep(300)
      const tapOpened = await menuOpen()
      const tapStayed = (await page.evaluate(() => new URL(location.href).searchParams.get("room"))) === tapRoom
      const moreBox = await page.locator(".x-sidebar-item.is-current .x-sidebar-item-menu").boundingBox()
      await page.touchscreen.tap(moreBox.x + moreBox.width / 2, moreBox.y + moreBox.height / 2)
      const buttonOpened = await page.locator(".x-row-menu").waitFor({ timeout: 3000 }).then(() => true, () => false)
      await page.keyboard.press("Escape")
      add(
        "Unit 34B: on the iPad a touch of 0.5 s on a row opens the row menu at once after the wait (not before 400 ms), a short touch and a finger that moves 20 px do not open it, a real tap on the row only opens the document, and a real tap on the \"...\" button opens the menu",
        !shortOpened &&
          !movedOpened &&
          heldFor !== null &&
          heldFor >= 400 &&
          heldFor <= 1500 &&
          held?.label?.startsWith("Actions for ") === true &&
          JSON.stringify(held.items) === JSON.stringify(["Pin", "Mark as template", "Rename", "Color tag", "Choose icon", "Open in split view", "Delete"]) &&
          held.inside &&
          held.userSelect === "none" &&
          !tapOpened &&
          tapStayed &&
          buttonOpened,
        `short touch opened=${shortOpened}, 20 px move opened=${movedOpened}, held opened after ${heldFor} ms, menu ${JSON.stringify(held)}, real tap on the row opened the menu=${tapOpened} (same document=${tapStayed}), real tap on the "..." button opened=${buttonOpened}`,
      )
    }

    // Row 6: an upload from the web app reaches the fake Drive through the hub.
    // A real PNG (the 512 pixel app icon), so the inline image can decode.
    const sourceFile = path.join(work, "ipad-photo.png")
    const bytes = await readFile(path.join(REPO_ROOT, "packages/editor/public/icons/icon-512.png"))
    await writeFile(sourceFile, bytes)
    await page.locator(".x-sidebar-files-row").click()
    await page.locator(".x-files-picker").setInputFiles(sourceFile)
    const readyRow = page.locator(".x-files-row[data-state='ready']")
    await readyRow.first().waitFor({ timeout: TIMEOUT_MS })
    const stored = fakeDrive.files().find((file) => file.name === "ipad-photo.png" && file.bytes !== null)
    const remote = await readRemoteFileRows(plainHubUrl)
    const remoteRow = remote.rows.find((row) => row.name === "ipad-photo.png")
    const folder = stored ? fakeDrive.file(stored.parents[0]) : null
    add(
      "An upload from the Files table of the web app reaches the fake Drive through the hub, in the folder x-editor files, and the synced row names the iPad",
      Boolean(stored?.bytes?.equals(bytes)) && folder?.name === "x-editor files" && remoteRow?.state === "ready" && remoteRow?.machine === "iPad" && remoteRow?.driveId === stored?.id,
      `Drive file ${stored?.id ?? "none"} with ${stored?.bytes?.length ?? 0} bytes (same bytes=${Boolean(stored?.bytes?.equals(bytes))}), folder ${JSON.stringify(folder?.name ?? null)}, synced row ${JSON.stringify(remoteRow ?? null)}`,
    )

    // Row 7: Download through the hub.
    const downloadEvent = page.waitForEvent("download", { timeout: TIMEOUT_MS })
    await page.getByRole("button", { name: "Download ipad-photo.png" }).click()
    let downloaded = null
    let downloadName = ""
    try {
      const download = await downloadEvent
      downloadName = download.suggestedFilename()
      downloaded = await readFile(await download.path())
    } catch (error) {
      downloadName = `no download: ${error instanceof Error ? error.message.split("\n")[0] : String(error)}`
    }
    const downloadMessage = (await page.locator(".x-files-message-text").textContent()) ?? ""
    add(
      "Download on the web app gets the bytes of the file through the hub",
      Boolean(downloaded?.equals(bytes)) && downloadName === "ipad-photo.png",
      `file ${JSON.stringify(downloadName)}, ${downloaded?.length ?? 0} bytes, same bytes=${Boolean(downloaded?.equals(bytes))}, message ${JSON.stringify(downloadMessage)}`,
    )

    // Row 8: the 100 MB check on the iPad, before any byte goes to the hub.
    const bigFile = path.join(work, "too-large.bin")
    await writeFile(bigFile, "")
    await truncate(bigFile, 100 * 1024 * 1024 + 1)
    const requestsBefore = uploadRequests.length
    const driveFilesBefore = fakeDrive.files().length
    await page.locator(".x-files-picker").setInputFiles(bigFile)
    const refusal = await page
      .waitForFunction(() => {
        const text = document.querySelector(".x-files-message")?.textContent ?? ""
        return text.includes("too-large.bin") ? text : null
      }, undefined, { timeout: TIMEOUT_MS })
      .then((handle) => handle.jsonValue())
      .catch(() => "")
    await sleep(500)
    add(
      "The web app refuses a file over 100 MB before the upload starts: no request reaches the hub, and Drive gets no file",
      String(refusal).includes("100 MB") && uploadRequests.length === requestsBefore && fakeDrive.files().length === driveFilesBefore,
      `message ${JSON.stringify(refusal)}, upload requests ${uploadRequests.length - requestsBefore}, new Drive files ${fakeDrive.files().length - driveFilesBefore}`,
    )
    await rm(bigFile, { force: true })

    // Row 9: Insert puts the image into the document, and the image loads
    // through the hub.
    await page.getByRole("button", { name: "Insert ipad-photo.png in the open document" }).click()
    const image = await page
      .waitForFunction(
        () => {
          const element = [...document.querySelectorAll(".milkdown img")].find((candidate) => candidate.src.includes("/files/image/"))
          return element && element.complete && element.naturalWidth > 0 ? { src: element.src, width: element.naturalWidth } : null
        },
        undefined,
        { timeout: TIMEOUT_MS },
      )
      .then((handle) => handle.jsonValue())
      .catch(() => null)
    add(
      "Insert adds the image to the document, and the image loads from the hub at /files/image/<id>",
      image !== null && image.width === 512 && image.src === `${origin}/files/image/${stored?.id}`,
      `image ${JSON.stringify(image)}, Drive id ${stored?.id ?? "none"}`,
    )

    // Unit 27A: Remove on the iPad moves the Drive file to the Drive trash
    // through the hub, and Undo moves it back from the Drive trash.
    {
      await page.locator(".x-sidebar-files-row").click()
      const removeRequests = []
      const onRequest = (request) => {
        const pathname = new URL(request.url()).pathname
        if (pathname.startsWith("/files/remove/") || pathname.startsWith("/files/restore/")) removeRequests.push(`${request.method()} ${pathname}`)
      }
      page.on("request", onRequest)
      await page.getByRole("button", { name: "Remove ipad-photo.png" }).click()
      const trashed = await waitUntil(() => fakeDrive.file(stored?.id)?.trashed === true)
      const rowGone = await page.locator(".x-files-row", { hasText: "ipad-photo.png" }).waitFor({ state: "detached", timeout: TIMEOUT_MS }).then(() => true, () => false)
      const toast = ((await page.locator(".x-undo-toast").textContent()) ?? "").trim()
      const removeMessage = await page.locator(".x-files-message:not([hidden])").textContent().catch(() => null)
      await page.locator(".x-undo-toast").getByRole("button", { name: "Undo" }).click()
      const restored = await waitUntil(() => fakeDrive.file(stored?.id)?.trashed === false)
      const rowBack = await page.locator(".x-files-row[data-state='ready']", { hasText: "ipad-photo.png" }).waitFor({ timeout: TIMEOUT_MS }).then(() => true, () => false)
      const synced = (await readRemoteFileRows(plainHubUrl)).rows.some((row) => row.name === "ipad-photo.png" && row.driveId === stored?.id)
      page.off("request", onRequest)
      add(
        "Remove on the web app moves the Drive file to the Drive trash through the hub, and Undo brings back the file and the synced row",
        trashed && rowGone && restored && rowBack && synced && removeRequests.length === 2 && !String(removeMessage ?? "").includes("desktop app only"),
        `trashed=${trashed}, row gone=${rowGone}, toast ${JSON.stringify(toast)}, restored=${restored}, row back=${rowBack}, row on the hub=${synced}, requests ${JSON.stringify(removeRequests)}, Files message ${JSON.stringify(removeMessage)}`,
      )
      await page.locator(".x-sidebar-item.is-current .x-sidebar-item-title").click()
      await page.waitForSelector(".milkdown .ProseMirror", { timeout: TIMEOUT_MS })
    }
    const imageCached = await page.evaluate(async (driveId) => {
      const cache = await caches.open("x-editor-images")
      return (await cache.keys()).map((request) => new URL(request.url).pathname).includes(`/files/image/${driveId}`)
    }, stored?.id)

    // The offline copy: a document of another machine, never opened here.
    const remoteId = randomUUID()
    const remoteWord = `remotecopy${Date.now().toString(36)}`
    await createRemoteDocuments(plainHubUrl, [{ id: remoteId, title: "Written on the Mac", paragraphs: [`From the Mac ${remoteWord}`] }])
    const offlineBefore = await page
      .waitForFunction(
        () => {
          const data = document.querySelector(".x-sidebar-offline")?.dataset
          return data && Number(data.total) >= 2 && data.available === data.total && data.pending === "0" ? { available: data.available, total: data.total } : null
        },
        undefined,
        { timeout: TIMEOUT_MS, polling: 100 },
      )
      .then((handle) => handle.jsonValue())
      .catch(() => null)

    // Unit 34A, P12 gap 1: a fresh profile of the web app against a hub that
    // already holds documents. The hub address is stored before the first
    // sync client (`web-app-mode.ts`), so the index connects at once, and its
    // list arrives a moment after the empty local copy. Before this unit the
    // page made one extra "Untitled" document in that moment, and the hub
    // kept it. Now the start waits for the index of the hub (3 s at most).
    // The row runs in WebKit with the iPad profile and in Chromium, with a
    // fresh context each, and the hub list must have the same documents
    // before and after.
    chromiumBrowser = await chromium.launch({ headless: !process.argv.includes("--headed") })
    const hubBefore = await readHubDocuments(plainHubUrl)
    const freshStarts = []
    for (const [name, launcher, profile] of [
      [`WebKit ${DEVICE}`, browser, devices[DEVICE]],
      ["Chromium", chromiumBrowser, {}],
    ]) {
      const fresh = await launcher.newContext({ ...profile, ignoreHTTPSErrors: true })
      const freshPage = await fresh.newPage()
      await freshPage.goto(`${origin}/`, { timeout: TIMEOUT_MS })
      await freshPage.waitForSelector(".milkdown .ProseMirror", { timeout: TIMEOUT_MS })
      const arrived = await freshPage
        .waitForFunction(
          () => {
            const titles = [...document.querySelectorAll(".x-sidebar-item-title")].map((node) => node.textContent ?? "")
            return titles.includes("Written on the Mac") && document.querySelector(".x-connection-label")?.textContent === "Synced" ? titles : null
          },
          undefined,
          { timeout: TIMEOUT_MS, polling: 100 },
        )
        .then((handle) => handle.jsonValue())
        .catch(() => null)
      // WHY one short wait: no event tells that a document did NOT appear. A
      // document that the page made by itself reaches the hub within this
      // time, as the first sync of a new document does.
      await sleep(1500)
      const titlesNow = await freshPage.evaluate(() => [...document.querySelectorAll(".x-sidebar-item-title")].map((node) => node.textContent ?? ""))
      const startRoom = await freshPage.evaluate(() => new URL(location.href).searchParams.get("room"))
      const hubAfter = await readHubDocuments(plainHubUrl)
      freshStarts.push({
        name,
        arrived: arrived !== null,
        rows: titlesNow.length,
        untitledRows: titlesNow.filter((title) => title === "Untitled").length,
        startRoomOnHub: hubBefore.some((entry) => entry.id === startRoom),
        hubDocuments: hubAfter.length,
        newOnHub: hubAfter.filter((entry) => !hubBefore.some((before) => before.id === entry.id)).map((entry) => entry.title),
      })
      await fresh.close()
    }
    const untitledOnHub = hubBefore.filter((entry) => entry.title === "Untitled").length
    add(
      "A fresh profile of the web app against a hub that holds documents makes no extra Untitled document: the list shows the documents of the hub only, the start document is one of them, and the hub gets no new document (WebKit iPad and Chromium)",
      hubBefore.length >= 2 &&
        freshStarts.length === 2 &&
        freshStarts.every((fact) => fact.arrived && fact.rows === hubBefore.length && fact.untitledRows === untitledOnHub && fact.startRoomOnHub && fact.hubDocuments === hubBefore.length && fact.newOnHub.length === 0),
      `hub before ${JSON.stringify(hubBefore.map((entry) => entry.title))}, fresh starts ${JSON.stringify(freshStarts)}`,
    )

    // Unit 35C: the iPad web app shows a picture of a sub folder from the hub.
    // The hub holds `blog-figures/fig.png` and `blog-figures/fig (v2).png`,
    // as a desktop app would upload them. A new document points at them by a
    // relative path. The page has no folder, so the picture must come from
    // `<web app origin>/pictures/<path>` over https. A path that leaves the
    // top (`../secret.png`) must show the broken state and fetch nothing from
    // the hub. A fresh context keeps this row apart from the other rows.
    {
      const hubHttp = `http://127.0.0.1:${hubPort}`
      const figBytes = await readFile(path.join(REPO_ROOT, "packages/editor/public/icons/icon-512.png"))
      const v2Bytes = await readFile(path.join(REPO_ROOT, "packages/editor/public/icons/icon-192.png"))
      // WHY "(v2)" and not "(ink)": since unit 38K a file `fig (ink).png` shows
      // in place of fig.png. This file only tests a name with a space and brackets.
      const putFig = await fetch(`${hubHttp}/pictures/blog-figures/fig.png`, { method: "PUT", body: figBytes })
      const putV2 = await fetch(`${hubHttp}/pictures/blog-figures/fig%20(v2).png`, { method: "PUT", body: v2Bytes })
      const pictureContext = await browser.newContext({ ...devices[DEVICE], ignoreHTTPSErrors: true })
      const picturePage = await pictureContext.newPage()
      const pictureRequests = []
      picturePage.on("request", (request) => {
        if (new URL(request.url()).pathname.startsWith("/pictures")) pictureRequests.push(new URL(request.url()).pathname)
      })
      await picturePage.goto(`${origin}/`, { timeout: TIMEOUT_MS })
      await picturePage.waitForSelector(".milkdown .ProseMirror", { timeout: TIMEOUT_MS })
      await picturePage.waitForFunction(() => document.querySelector(".x-connection-label")?.textContent === "Synced", undefined, { timeout: TIMEOUT_MS })
      const startRoom = await picturePage.evaluate(() => new URL(location.href).searchParams.get("room"))
      await picturePage.getByRole("button", { name: "New document", exact: true }).click()
      await picturePage.waitForFunction((previous) => new URL(location.href).searchParams.get("room") !== previous, startRoom, { timeout: TIMEOUT_MS })
      await picturePage.locator(".milkdown .ProseMirror").first().waitFor({ timeout: TIMEOUT_MS })
      await picturePage.locator(".x-title-input").fill("Pictures")
      await picturePage.locator(".x-title-input").press("Enter")
      const pictureMarkdown = ["![fig](blog-figures/fig.png)", "", "![v2](<blog-figures/fig (v2).png>)", "", "![out](../secret.png)", ""].join("\n")
      await picturePage.locator('.x-view-switch-option[data-mode="source"]').click()
      await picturePage.locator(".x-source .cm-content").waitFor({ state: "visible", timeout: 5000 })
      await picturePage.evaluate((next) => {
        const content = document.querySelector(".x-source .cm-content")
        const view = content?.cmTile?.root?.view ?? content?.cmView?.rootView?.view ?? null
        if (!view) throw new Error("no CodeMirror view")
        view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: next } })
      }, pictureMarkdown)
      await sleep(1500)
      await picturePage.locator('.x-view-switch-option[data-mode="editor"]').click()
      await picturePage.locator(".milkdown .ProseMirror").first().waitFor({ state: "visible", timeout: 5000 })
      const pictureFacts = () =>
        picturePage.evaluate(() =>
          Array.from(document.querySelectorAll(".milkdown .x-image")).map((element) => {
            const picture = element.querySelector(".x-image-picture")
            // WHY the class of the wrapper: the picture node view puts `x-image-broken` on `.x-image`.
            return { srcAttr: picture?.getAttribute("src") ?? "", naturalWidth: picture?.naturalWidth ?? 0, broken: element.classList.contains("x-image-broken"), alt: picture?.getAttribute("alt") ?? "" }
          }),
        )
      let seen = []
      await waitUntil(async () => {
        seen = await pictureFacts()
        return seen.length === 3 && seen[0].naturalWidth === 512 && seen[1].naturalWidth === 192 && seen[2].broken
      }, 20000)
      const shotIndex = process.argv.indexOf("--out")
      if (shotIndex >= 0 && process.argv[shotIndex + 1]) await picturePage.screenshot({ path: path.join(path.resolve(process.argv[shotIndex + 1]), "ipad-picture-from-hub.png") })
      const figSrc = `${origin}/pictures/blog-figures/fig.png`
      const v2Src = `${origin}/pictures/blog-figures/fig%20(v2).png`
      const sourceNow = await picturePage.evaluate(async () => {
        document.querySelector('.x-view-switch-option[data-mode="source"]')?.click()
        await new Promise((resolve) => setTimeout(resolve, 600))
        const content = document.querySelector(".x-source .cm-content")
        const view = content?.cmTile?.root?.view ?? content?.cmView?.rootView?.view ?? null
        const text = view ? view.state.doc.toString() : ""
        document.querySelector('.x-view-switch-option[data-mode="editor"]')?.click()
        return text
      })
      const escapeRequests = pictureRequests.filter((requested) => requested.includes("secret"))
      add(
        "Unit 35C: the iPad web app shows `blog-figures/fig.png` and `<blog-figures/fig (v2).png>` of a document from the hub over https, refuses `../secret.png` with the broken state, and keeps the three paths in the Markdown source",
        putFig.status === 201 &&
          putV2.status === 201 &&
          seen.length === 3 &&
          // WHY the split: after the first poll of the hub list, the page adds `?v=<version>` to the URL.
          seen[0].srcAttr.split("?")[0] === figSrc &&
          seen[0].naturalWidth === 512 &&
          seen[1].srcAttr.split("?")[0] === v2Src &&
          seen[1].naturalWidth === 192 &&
          seen[2].broken &&
          seen[2].naturalWidth === 0 &&
          seen[2].alt.includes("../secret.png") &&
          escapeRequests.length === 0 &&
          sourceNow.includes("![fig](blog-figures/fig.png)") &&
          sourceNow.includes("![v2](<blog-figures/fig (v2).png>)") &&
          sourceNow.includes("![out](../secret.png)"),
        `PUT ${putFig.status} and ${putV2.status}, pictures ${JSON.stringify(seen)}, picture requests ${JSON.stringify(pictureRequests)}, source ${JSON.stringify(sourceNow)}`,
      )
      await pictureContext.close()
    }

    // Unit 38K (Q-A 19.5, 19.6, 41.4): the ink copy `<name> (ink).png` of x-pdf
    // shows by itself on the iPad page. The hub holds the original first. The
    // copy arrives later and shows within one poll of the hub list (5 s, 8 s
    // with slack). A new write of the copy redraws the picture. The text of the
    // document keeps the path of the original.
    {
      const hubHttp = `http://127.0.0.1:${hubPort}`
      const pngWidth = (bytes) => bytes.readUInt32BE(16)
      const originalBytes = await readFile(path.join(REPO_ROOT, "packages/editor/public/icons/icon-512.png"))
      const copyBytes = await readFile(path.join(REPO_ROOT, "packages/editor/public/icons/icon-192.png"))
      const newCopyBytes = await readFile(path.join(REPO_ROOT, "packages/editor/public/icons/apple-touch-icon.png"))
      const widths = { original: pngWidth(originalBytes), copy: pngWidth(copyBytes), newCopy: pngWidth(newCopyBytes) }
      const putOriginal = await fetch(`${hubHttp}/pictures/ink-figures/ipad38k.png`, { method: "PUT", body: originalBytes })
      const inkContext = await browser.newContext({ ...devices[DEVICE], ignoreHTTPSErrors: true })
      const inkPage = await inkContext.newPage()
      await inkPage.goto(`${origin}/`, { timeout: TIMEOUT_MS })
      await inkPage.waitForSelector(".milkdown .ProseMirror", { timeout: TIMEOUT_MS })
      await inkPage.waitForFunction(() => document.querySelector(".x-connection-label")?.textContent === "Synced", undefined, { timeout: TIMEOUT_MS })
      const inkStartRoom = await inkPage.evaluate(() => new URL(location.href).searchParams.get("room"))
      await inkPage.getByRole("button", { name: "New document", exact: true }).click()
      await inkPage.waitForFunction((previous) => new URL(location.href).searchParams.get("room") !== previous, inkStartRoom, { timeout: TIMEOUT_MS })
      await inkPage.locator(".milkdown .ProseMirror").first().waitFor({ timeout: TIMEOUT_MS })
      await inkPage.locator(".x-title-input").fill("Ink copy")
      await inkPage.locator(".x-title-input").press("Enter")
      const inkMarkdown = "![ink](ink-figures/ipad38k.png)\n"
      await inkPage.locator('.x-view-switch-option[data-mode="source"]').click()
      await inkPage.locator(".x-source .cm-content").waitFor({ state: "visible", timeout: 5000 })
      await inkPage.evaluate((next) => {
        const content = document.querySelector(".x-source .cm-content")
        const view = content?.cmTile?.root?.view ?? content?.cmView?.rootView?.view ?? null
        if (!view) throw new Error("no CodeMirror view")
        view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: next } })
      }, inkMarkdown)
      await sleep(1500)
      const inkSource = () =>
        inkPage.evaluate(() => {
          const content = document.querySelector(".x-source .cm-content")
          const view = content?.cmTile?.root?.view ?? content?.cmView?.rootView?.view ?? null
          return view ? view.state.doc.toString() : ""
        })
      const sourceBeforeCopy = await inkSource()
      await inkPage.locator('.x-view-switch-option[data-mode="editor"]').click()
      await inkPage.locator(".milkdown .ProseMirror").first().waitFor({ state: "visible", timeout: 5000 })
      const inkFacts = () =>
        inkPage.evaluate(() => {
          const picture = document.querySelector(".milkdown .x-image .x-image-picture")
          return { srcAttr: picture?.getAttribute("src") ?? "", naturalWidth: picture?.naturalWidth ?? 0 }
        })
      let shownOriginal = null
      await waitUntil(async () => {
        shownOriginal = await inkFacts()
        return shownOriginal.naturalWidth === widths.original
      }, 20000)
      const copyAt = Date.now()
      const putCopy = await fetch(`${hubHttp}/pictures/ink-figures/ipad38k%20(ink).png`, { method: "PUT", body: copyBytes })
      let shownCopy = null
      const copyShown = await waitUntil(async () => {
        shownCopy = await inkFacts()
        return shownCopy.naturalWidth === widths.copy
      }, 15000)
      const copyTook = Date.now() - copyAt
      const shotIndexInk = process.argv.indexOf("--out")
      if (shotIndexInk >= 0 && process.argv[shotIndexInk + 1]) await inkPage.screenshot({ path: path.join(path.resolve(process.argv[shotIndexInk + 1]), "ipad-ink-copy-shown.png") })
      const newAt = Date.now()
      const putNewCopy = await fetch(`${hubHttp}/pictures/ink-figures/ipad38k%20(ink).png`, { method: "PUT", body: newCopyBytes })
      let shownNew = null
      const newShown = await waitUntil(async () => {
        shownNew = await inkFacts()
        return shownNew.naturalWidth === widths.newCopy
      }, 15000)
      const newTook = Date.now() - newAt
      const sourceAfterCopy = await inkPage.evaluate(async () => {
        document.querySelector('.x-view-switch-option[data-mode="source"]')?.click()
        await new Promise((resolve) => setTimeout(resolve, 600))
        const content = document.querySelector(".x-source .cm-content")
        const view = content?.cmTile?.root?.view ?? content?.cmView?.rootView?.view ?? null
        return view ? view.state.doc.toString() : ""
      })
      add(
        "Unit 38K: the iPad web app shows the original of ![ink](ink-figures/ipad38k.png), then the ink copy `ipad38k (ink).png` by itself within 8 s of its arrival on the hub, redraws a new write of the copy within 8 s, and the Markdown keeps the path of the original",
        putOriginal.status === 201 &&
          putCopy.status === 201 &&
          putNewCopy.status === 200 &&
          shownOriginal !== null &&
          shownOriginal.srcAttr.split("?")[0] === `${origin}/pictures/ink-figures/ipad38k.png` &&
          copyShown !== null &&
          copyTook <= 8000 &&
          shownCopy.srcAttr.split("?")[0] === `${origin}/pictures/ink-figures/ipad38k%20(ink).png` &&
          newShown !== null &&
          newTook <= 8000 &&
          shownNew.srcAttr !== shownCopy.srcAttr &&
          sourceBeforeCopy === sourceAfterCopy &&
          sourceAfterCopy.includes("![ink](ink-figures/ipad38k.png)"),
        `PUT ${putOriginal.status} ${putCopy.status} ${putNewCopy.status}, original ${JSON.stringify(shownOriginal)}, copy after ${copyTook} ms ${JSON.stringify(shownCopy)}, new copy after ${newTook} ms ${JSON.stringify(shownNew)}, source same ${sourceBeforeCopy === sourceAfterCopy}`,
      )
      await inkContext.close()
    }

    // Unit 35D (Q-A 21.2, 22.2): the root fallback on the iPad page. The real
    // case is BLOGPOST/BlogPost-OComp.md with `![](blog-figures/<name>.png)`
    // and the files in the top-level blog-figures/. The page has no folder, so
    // it asks the hub list. A document that moves into the group BLOGPOST
    // keeps its picture from the top within one poll (5 s, 6 s with slack).
    // A file with the same name next to the document wins. `../../outside.png`
    // stays refused. The Markdown keeps every path as typed.
    {
      const hubHttp = `http://127.0.0.1:${hubPort}`
      const pngWidth = (bytes) => bytes.readUInt32BE(16)
      const topBytes = await readFile(path.join(REPO_ROOT, "packages/editor/public/icons/icon-512.png"))
      const nearTopBytes = await readFile(path.join(REPO_ROOT, "packages/editor/public/icons/icon-192.png"))
      const nearGroupBytes = await readFile(path.join(REPO_ROOT, "packages/editor/public/icons/apple-touch-icon.png"))
      const widths = { top: pngWidth(topBytes), nearTop: pngWidth(nearTopBytes), nearGroup: pngWidth(nearGroupBytes) }
      const puts = await Promise.all([
        fetch(`${hubHttp}/pictures/blog-figures/top35d.png`, { method: "PUT", body: topBytes }),
        fetch(`${hubHttp}/pictures/blog-figures/near35d.png`, { method: "PUT", body: nearTopBytes }),
        fetch(`${hubHttp}/pictures/BLOGPOST/blog-figures/near35d.png`, { method: "PUT", body: nearGroupBytes }),
      ])
      const groupContext = await browser.newContext({ ...devices[DEVICE], ignoreHTTPSErrors: true })
      const groupPage = await groupContext.newPage()
      const groupRequests = []
      groupPage.on("request", (request) => {
        if (new URL(request.url()).pathname.startsWith("/pictures")) groupRequests.push(new URL(request.url()).pathname)
      })
      await groupPage.goto(`${origin}/`, { timeout: TIMEOUT_MS })
      await groupPage.waitForSelector(".milkdown .ProseMirror", { timeout: TIMEOUT_MS })
      await groupPage.waitForFunction(() => document.querySelector(".x-connection-label")?.textContent === "Synced", undefined, { timeout: TIMEOUT_MS })
      // A tap on the "Search and commands" row, the way that works on an iPad.
      const tapPalette = async (text) => {
        await groupPage.locator(".x-sidebar-palette-row").tap()
        await groupPage.locator(".x-palette-backdrop:not([hidden])").waitFor({ timeout: 5000 })
        await groupPage.locator(".x-palette-input").fill(text)
        await groupPage.locator(".x-palette-option").first().tap()
      }
      await tapPalette("New group")
      await groupPage.locator(".x-palette-input").fill("BLOGPOST")
      await groupPage.keyboard.press("Enter")
      await sleep(500)
      const beforeRoom = await groupPage.evaluate(() => new URL(location.href).searchParams.get("room"))
      await groupPage.getByRole("button", { name: "New document", exact: true }).click()
      await groupPage.waitForFunction((previous) => new URL(location.href).searchParams.get("room") !== previous, beforeRoom, { timeout: TIMEOUT_MS })
      await groupPage.locator(".milkdown .ProseMirror").first().waitFor({ timeout: TIMEOUT_MS })
      await groupPage.locator(".x-title-input").fill("Blog Post")
      await groupPage.locator(".x-title-input").press("Enter")
      const groupMarkdown = ["![top](blog-figures/top35d.png)", "", "![near](blog-figures/near35d.png)", "", "![up](../../outside.png)", ""].join("\n")
      await groupPage.locator('.x-view-switch-option[data-mode="source"]').click()
      await groupPage.locator(".x-source .cm-content").waitFor({ state: "visible", timeout: 5000 })
      await groupPage.evaluate((next) => {
        const content = document.querySelector(".x-source .cm-content")
        const view = content?.cmTile?.root?.view ?? content?.cmView?.rootView?.view ?? null
        if (!view) throw new Error("no CodeMirror view")
        view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: next } })
      }, groupMarkdown)
      await sleep(1500)
      await groupPage.locator('.x-view-switch-option[data-mode="editor"]').click()
      await groupPage.locator(".milkdown .ProseMirror").first().waitFor({ state: "visible", timeout: 5000 })
      const groupFacts = () =>
        groupPage.evaluate(() =>
          Array.from(document.querySelectorAll(".milkdown .x-image")).map((element) => {
            const picture = element.querySelector(".x-image-picture")
            return { srcAttr: picture?.getAttribute("src") ?? "", naturalWidth: picture?.naturalWidth ?? 0, broken: element.classList.contains("x-image-broken") }
          }),
        )
      // At the top the first two paths resolve from the top, so the near file
      // of the group does not count yet.
      // WHY the variables: `waitUntil` of this script returns true or false only.
      let atTop = null
      await waitUntil(async () => {
        const found = await groupFacts()
        atTop = found.length === 3 && found[0].naturalWidth === widths.top && found[1].naturalWidth === widths.nearTop ? found : null
        return atTop !== null
      }, 20000)
      await tapPalette("Move to group: BLOGPOST")
      const movedAt = Date.now()
      let inGroup = null
      await waitUntil(async () => {
        const found = await groupFacts()
        inGroup = found.length === 3 && found[0].naturalWidth === widths.top && found[1].naturalWidth === widths.nearGroup ? found : null
        return inGroup !== null
      }, 20000)
      const movedTook = Date.now() - movedAt
      const shotAt = process.argv.indexOf("--out")
      if (shotAt >= 0 && process.argv[shotAt + 1]) await groupPage.screenshot({ path: path.join(path.resolve(process.argv[shotAt + 1]), "ipad-group-document-top-picture.png") })
      const finalFacts = await groupFacts()
      const groupSource = await groupPage.evaluate(async () => {
        document.querySelector('.x-view-switch-option[data-mode="source"]')?.click()
        await new Promise((resolve) => setTimeout(resolve, 600))
        const content = document.querySelector(".x-source .cm-content")
        const view = content?.cmTile?.root?.view ?? content?.cmView?.rootView?.view ?? null
        const text = view ? view.state.doc.toString() : ""
        document.querySelector('.x-view-switch-option[data-mode="editor"]')?.click()
        return text
      })
      add(
        "Unit 35D: on the iPad page a document that moves into the group BLOGPOST keeps showing the top-level `blog-figures/top35d.png` within 6 s, `near35d.png` shows the file of BLOGPOST/blog-figures/ that sits next to the document, `../../outside.png` stays refused, and the Markdown keeps every path",
        puts.every((response) => response.status === 201) &&
          atTop !== null &&
          inGroup !== null &&
          movedTook <= 6000 &&
          inGroup[0].srcAttr.split("?")[0] === `${origin}/pictures/blog-figures/top35d.png` &&
          inGroup[1].srcAttr.split("?")[0] === `${origin}/pictures/BLOGPOST/blog-figures/near35d.png` &&
          inGroup[1].naturalWidth !== atTop[1].naturalWidth &&
          finalFacts.length === 3 &&
          finalFacts[2].broken &&
          finalFacts[2].srcAttr === `${origin}/pictures/refused` &&
          !finalFacts[0].broken &&
          !finalFacts[1].broken &&
          !groupRequests.some((requested) => requested.includes("outside")) &&
          groupSource.includes("![top](blog-figures/top35d.png)") &&
          groupSource.includes("![near](blog-figures/near35d.png)") &&
          groupSource.includes("![up](../../outside.png)"),
        `PUT ${JSON.stringify(puts.map((response) => response.status))}, widths ${JSON.stringify(widths)}, at the top ${JSON.stringify(atTop?.map((entry) => [entry.naturalWidth, entry.srcAttr]))}, in the group after ${movedTook} ms ${JSON.stringify(inGroup?.map((entry) => [entry.naturalWidth, entry.srcAttr]))}, final ${JSON.stringify(finalFacts)}, source ${JSON.stringify(groupSource)}`,
      )
      await groupContext.close()
    }

    // Unit 36A (Q-A 24.2, 24.4): a layout of two columns on the iPad page. The
    // window is 834 px wide, and the open sidebar leaves the editor under 600
    // px, so this row proves that the narrow rule reads the window too and the
    // iPad keeps the columns side by side. The Markdown keeps the markers.
    {
      const columnsContext = await browser.newContext({ ...devices[DEVICE], ignoreHTTPSErrors: true })
      const columnsPage = await columnsContext.newPage()
      await columnsPage.goto(`${origin}/`, { timeout: TIMEOUT_MS })
      await columnsPage.waitForSelector(".milkdown .ProseMirror", { timeout: TIMEOUT_MS })
      await columnsPage.waitForFunction(() => document.querySelector(".x-connection-label")?.textContent === "Synced", undefined, { timeout: TIMEOUT_MS })
      const columnsBefore = await columnsPage.evaluate(() => new URL(location.href).searchParams.get("room"))
      await columnsPage.getByRole("button", { name: "New document", exact: true }).click()
      await columnsPage.waitForFunction((previous) => new URL(location.href).searchParams.get("room") !== previous, columnsBefore, { timeout: TIMEOUT_MS })
      await columnsPage.locator(".milkdown .ProseMirror").first().waitFor({ timeout: TIMEOUT_MS })
      const columnsMarkdown = ["<!-- columns -->", "", "Left text", "", "<!-- column 40% -->", "", "Right text", "", "<!-- /columns -->", ""].join("\n")
      await columnsPage.locator('.x-view-switch-option[data-mode="source"]').click()
      await columnsPage.locator(".x-source .cm-content").waitFor({ state: "visible", timeout: 5000 })
      await columnsPage.evaluate((next) => {
        const content = document.querySelector(".x-source .cm-content")
        const view = content?.cmTile?.root?.view ?? content?.cmView?.rootView?.view ?? null
        if (!view) throw new Error("no CodeMirror view")
        view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: next } })
      }, columnsMarkdown)
      await sleep(1000)
      await columnsPage.locator('.x-view-switch-option[data-mode="editor"]').click()
      await columnsPage.locator(".milkdown .ProseMirror .x-columns").first().waitFor({ state: "visible", timeout: 5000 })
      const columnsFacts = await columnsPage.evaluate(() => {
        const editor = document.querySelector(".milkdown .ProseMirror")
        const row = document.querySelector(".milkdown .x-columns")
        const columns = Array.from(row?.querySelectorAll(":scope > .x-column") ?? []).map((element) => element.getBoundingClientRect())
        return {
          windowWidth: window.innerWidth,
          editorWidth: Math.round(editor?.getBoundingClientRect().width ?? 0),
          narrow: editor?.classList.contains("x-columns-narrow") ?? true,
          display: row ? getComputedStyle(row).display : "",
          sideBySide: columns.length === 2 && columns[1].left > columns[0].right - 1 && Math.abs(columns[0].top - columns[1].top) < 2,
          ratio: columns.length === 2 ? Math.round((columns[1].width / (columns[0].width + columns[1].width)) * 100) / 100 : 0,
        }
      })
      add(
        "Unit 36A: on the iPad page a layout of two columns stays side by side in the window of 834 px, with the second column at about 40 percent",
        columnsFacts.windowWidth >= 834 && !columnsFacts.narrow && columnsFacts.display === "grid" && columnsFacts.sideBySide && columnsFacts.ratio > 0.3 && columnsFacts.ratio < 0.5,
        JSON.stringify(columnsFacts),
      )
      await columnsContext.close()
    }

    const errorsBeforeStop = [...consoleErrors]
    const failedBeforeStop = [...failedResponses]

    // Row 10: the hub stops, and a reload starts from the service worker.
    await hub.close()
    hub = null
    const reload = await page.reload({ timeout: TIMEOUT_MS })
    await page.waitForSelector(".milkdown .ProseMirror", { timeout: TIMEOUT_MS })
    let shown = ""
    for (let step = 0; step < 50 && !shown.includes(word); step += 1) {
      await sleep(200)
      shown = (await page.locator(".milkdown .ProseMirror").textContent()) ?? ""
    }
    const label = (await page.locator(".x-connection-label").textContent()) ?? ""
    const fromWorker = reload?.fromServiceWorker() ?? false
    add(
      "After the hub stops, a reload opens the app shell from the service worker and shows the document from IndexedDB",
      fromWorker && shown.includes(word) && label !== "Synced",
      `navigation from the service worker=${fromWorker}, status ${reload?.status()}, editor text ${JSON.stringify(shown.slice(0, 120))}, connection label ${JSON.stringify(label)}`,
    )

    // Unit 27A: the image of row 9 shows again with no hub, from the image
    // cache of the service worker. The reload keeps the room of the page,
    // the document with the image.
    const offlineImage = await page
      .waitForFunction(
        () => {
          const element = [...document.querySelectorAll(".milkdown img")].find((candidate) => candidate.src.includes("/files/image/"))
          return element && element.complete && element.naturalWidth > 0 ? { src: element.src, width: element.naturalWidth } : null
        },
        undefined,
        { timeout: TIMEOUT_MS },
      )
      .then((handle) => handle.jsonValue())
      .catch(() => null)
    add(
      "After the hub stops and the page reloads, the image that the web app showed before still shows, from the image cache of the service worker",
      imageCached && offlineImage !== null && offlineImage.width === 512,
      `image in the cache x-editor-images before the stop=${imageCached}, image after the reload ${JSON.stringify(offlineImage)}`,
    )

    await page.locator(".x-sidebar-item-title", { hasText: "Written on the Mac" }).click()
    let remoteShown = ""
    for (let step = 0; step < 50 && !remoteShown.includes(remoteWord); step += 1) {
      await sleep(200)
      remoteShown = (await page.locator(".milkdown .ProseMirror").textContent()) ?? ""
    }
    add(
      "The offline copy runs in the web app: a document of another machine becomes available offline with no open, and opens after the hub stops",
      offlineBefore !== null && remoteShown.includes(remoteWord),
      `offline line before the stop ${JSON.stringify(offlineBefore)}, text after the stop ${JSON.stringify(remoteShown.slice(0, 120))}`,
    )

    add(
      "No console error and no failed request while the hub ran",
      errorsBeforeStop.length === 0 && failedBeforeStop.length === 0,
      errorsBeforeStop.length + failedBeforeStop.length === 0 ? "none" : JSON.stringify({ errors: errorsBeforeStop, failed: failedBeforeStop }),
    )
    await context.close()
  } finally {
    await chromiumBrowser?.close().catch(() => {})
    await browser?.close().catch(() => {})
    await hub?.close().catch(() => {})
    await fakeDrive?.close().catch(() => {})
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
