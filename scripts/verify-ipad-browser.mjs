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
// Usage: node scripts/verify-ipad-browser.mjs [--skip-build] [--headed]
// Prints one line per check and a RESULT line. Exit code 1 on a failure.
import { execFileSync, spawnSync } from "node:child_process"
import { randomUUID } from "node:crypto"
import { mkdtemp, readFile, rm, truncate, writeFile } from "node:fs/promises"
import { createRequire } from "node:module"
import net from "node:net"
import os from "node:os"
import path from "node:path"
import tls from "node:tls"
import { fileURLToPath } from "node:url"
import { devices, webkit } from "playwright"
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
