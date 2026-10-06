import { chmod, mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises"
import { request as httpsRequest } from "node:https"
import net from "node:net"
import os from "node:os"
import path from "node:path"
import { startHub, webAppOrigins, type Hub } from "@x-editor/hub"
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest"
// Relative paths: `scripts/lib/` is not part of any workspace package, the
// same rule as `drive-files-service.test.ts`.
import { startFakeDriveServer, type FakeDriveServer } from "../../../scripts/lib/fake-drive-server.mjs"
import { createTestTls, type TestTls } from "../../../scripts/lib/test-tls.mjs"
import { DriveFilesService } from "../src/main/drive-files/drive-files-service"
import { DRIVE_FOLDER_NAME } from "../src/main/drive-files/drive-files-types"
import { createFileCache } from "../src/main/drive-files/file-cache"
import { fakeEndpoints } from "../src/main/drive-files/google-endpoints"
import { PLAIN_TOKEN_CIPHER } from "../src/main/drive-files/token-store"
import { InProcessHubController } from "../src/main/in-process-hub"
import { contentDisposition, createHubFileRoutes, safeUploadName } from "../src/main/web-app/hub-file-routes"
import { readWebAppTls } from "../src/main/web-app/web-app-tls"

// Unit 26C-1: the desktop side of the iPad web app: the certificate files,
// the Files routes through the hub with the fake Drive server, and the
// TLS listener of "Act as hub". Free ports only, never 17017 or 17018.
// Every certificate comes from a test CA in a temporary folder.

const CLIENT = { clientId: "fake-client-id.apps.googleusercontent.com", clientSecret: "fake-client-secret" }

function getFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = net.createServer()
    server.on("error", reject)
    server.listen(0, "0.0.0.0", () => {
      const address = server.address()
      const port = typeof address === "object" && address !== null ? address.port : 0
      server.close(() => resolve(port))
    })
  })
}

function isPortFree(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const probe = net.createServer()
    probe.once("error", () => resolve(false))
    probe.listen(port, "0.0.0.0", () => probe.close(() => resolve(true)))
  })
}

interface Answer {
  status: number
  headers: Record<string, string | string[] | undefined>
  body: Buffer
}

function httpsCall(url: string, ca: string, options: { method?: string; headers?: Record<string, string>; body?: Buffer } = {}): Promise<Answer> {
  return new Promise((resolve, reject) => {
    const request = httpsRequest(new URL(url), { method: options.method ?? "GET", headers: options.headers, ca }, (response) => {
      const chunks: Buffer[] = []
      response.on("data", (chunk: Buffer) => chunks.push(chunk))
      response.on("end", () => resolve({ status: response.statusCode ?? 0, headers: response.headers, body: Buffer.concat(chunks) }))
      response.on("error", reject)
    })
    request.on("error", reject)
    request.end(options.body)
  })
}

async function writeTls(dir: string, tls: TestTls, options: { ca?: boolean; keyMode?: number } = {}): Promise<void> {
  await mkdir(dir, { recursive: true, mode: 0o700 })
  await writeFile(path.join(dir, "cert.pem"), tls.certPem, { mode: 0o600 })
  await writeFile(path.join(dir, "key.pem"), tls.keyPem, { mode: 0o600 })
  if (options.keyMode !== undefined) await chmod(path.join(dir, "key.pem"), options.keyMode)
  if (options.ca !== false) await writeFile(path.join(dir, "ca.pem"), tls.caPem, { mode: 0o600 })
}

let tls: TestTls
let otherTls: TestTls
let dir: string

beforeAll(() => {
  tls = createTestTls({ names: ["localhost", "127.0.0.1"] })
  otherTls = createTestTls({ names: ["localhost"] })
})
afterAll(() => {
  tls.remove()
  otherTls.remove()
})
beforeEach(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), "x-editor-web-app-test-"))
})
afterEach(async () => {
  await rm(dir, { recursive: true, force: true })
})

describe("certificate files of the web app", () => {
  it("says how to make a certificate when the folder has none", async () => {
    const result = await readWebAppTls(path.join(dir, "user-data", "ipad-tls"))
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.reason).toContain("has no cert.pem")
    expect(result.reason).toContain(`node scripts/ipad-cert.mjs --user-data-dir "${path.join(dir, "user-data")}"`)
  })

  it("reads a good certificate with its names and its end", async () => {
    await writeTls(path.join(dir, "ipad-tls"), tls)
    const result = await readWebAppTls(path.join(dir, "ipad-tls"))
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.tls.names).toEqual({ dns: ["localhost"], ips: ["127.0.0.1"] })
    expect(result.tls.caPem).toBe(tls.caPem)
    expect(Date.parse(result.tls.expiresAt)).toBeGreaterThan(Date.now())
  })

  it("refuses a key that other users can read, a key of another certificate, and an ended certificate", async () => {
    await writeTls(path.join(dir, "a"), tls, { keyMode: 0o644 })
    const open = await readWebAppTls(path.join(dir, "a"))
    expect(open.ok ? "" : open.reason).toMatch(/can be read by other users \(mode 644\)/)

    await writeTls(path.join(dir, "b"), tls)
    await writeFile(path.join(dir, "b", "key.pem"), otherTls.keyPem, { mode: 0o600 })
    const mismatch = await readWebAppTls(path.join(dir, "b"))
    expect(mismatch.ok ? "" : mismatch.reason).toMatch(/does not belong to the certificate/)

    await writeTls(path.join(dir, "c"), tls)
    const ended = await readWebAppTls(path.join(dir, "c"), Date.now() + 400 * 24 * 60 * 60 * 1000)
    expect(ended.ok ? "" : ended.reason).toMatch(/certificate of the iPad web app ended on/)
  })

  it("runs with no ca.pem, and the setup page then has no CA to give", async () => {
    await writeTls(path.join(dir, "ipad-tls"), tls, { ca: false })
    const result = await readWebAppTls(path.join(dir, "ipad-tls"))
    expect(result.ok && result.tls.caPem).toBeNull()
  })
})

describe("file names of the uploads and downloads", () => {
  it("keeps the last part of the name, with no path and no control character", () => {
    expect(safeUploadName("photo.png")).toBe("photo.png")
    expect(safeUploadName("../../etc/passwd")).toBe("passwd")
    expect(safeUploadName("a\\b\\c.txt")).toBe("c.txt")
    expect(safeUploadName("bad\u0000na\u001fme.txt")).toBe("badname.txt")
    expect(safeUploadName("..")).toBe("file")
    expect(safeUploadName(null)).toBe("file")
    expect(safeUploadName("x".repeat(300))).toHaveLength(200)
    expect(contentDisposition('Ünïcode "q".pdf')).toBe(`attachment; filename="_n_code _q_.pdf"; filename*=UTF-8''${encodeURIComponent('Ünïcode "q".pdf')}`)
  })
})

describe("Files routes of the web app through the hub", () => {
  let server: FakeDriveServer
  let hub: Hub | undefined
  let service: DriveFilesService
  let base = ""

  beforeEach(async () => {
    server = await startFakeDriveServer()
    service = new DriveFilesService({
      userDataDir: path.join(dir, "user-data"),
      downloadsDir: () => path.join(dir, "downloads"),
      endpoints: fakeEndpoints(server.baseUrl),
      client: CLIENT,
      unavailableReason: null,
      cipher: PLAIN_TOKEN_CIPHER,
      cache: createFileCache(path.join(dir, "user-data", "drive-file-cache")),
      machineName: "hub-mac",
      openUrl: async (url) => {
        const response = await fetch(url)
        await response.body?.cancel()
      },
      sleep: () => Promise.resolve(),
      chunkBytes: 256 * 1024,
    })
    await service.init()
    await mkdir(path.join(dir, "dist"))
    await writeFile(path.join(dir, "dist", "index.html"), "<html><head></head><body></body></html>")
    await mkdir(path.join(dir, "upload-tmp"))
    hub = await startHub({ host: "127.0.0.1", port: 0, dataDir: path.join(dir, "hub-data"), allowedOrigins: [] })
    const port = await getFreePort()
    base = `https://localhost:${port}`
    await hub.startWebApp({
      port,
      host: "127.0.0.1",
      key: tls.keyPem,
      cert: tls.certPem,
      staticDir: path.join(dir, "dist"),
      origins: webAppOrigins({ dns: ["localhost"], ips: ["127.0.0.1"] }, port),
      routes: createHubFileRoutes({ service: async () => service, tmpDir: path.join(dir, "upload-tmp"), limitBytes: 1024 * 1024, progressIntervalMs: 0 }),
    })
  })

  afterEach(async () => {
    await hub?.close()
    hub = undefined
    await server.close()
  })

  const upload = (name: string, bytes: Buffer, query = "") =>
    httpsCall(`${base}/files/upload?uploadId=up-1&name=${encodeURIComponent(name)}&type=image%2Fpng${query}`, tls.caPem, {
      method: "POST",
      headers: { origin: base, "content-type": "application/octet-stream", "content-length": String(bytes.length) },
      body: bytes,
    })

  function answerOf(body: Buffer): { lines: Array<Record<string, unknown>>; answer: Record<string, unknown> } {
    const lines = body
      .toString("utf-8")
      .split("\n")
      .filter((line) => line.length > 0)
      .map((line) => JSON.parse(line) as Record<string, unknown>)
    return { lines, answer: (lines.at(-1)?.["answer"] ?? {}) as Record<string, unknown> }
  }

  it("asks for a login on the hub machine before the hub machine logged in", async () => {
    const status = JSON.parse((await httpsCall(`${base}/files/status`, tls.caPem)).body.toString())
    expect(status).toMatchObject({ available: true, state: "logged-out", machineName: "hub-mac" })
    const result = await upload("a.png", Buffer.from("png bytes"))
    expect(result.status).toBe(200)
    expect(answerOf(result.body).answer).toMatchObject({ ok: false, kind: "login-needed" })
    expect(server.files().filter((file) => file.bytes !== null)).toEqual([])
  })

  it("uploads a file from the web app into the folder of the hub machine, with progress, and leaves no temporary copy", async () => {
    await service.login()
    const bytes = Buffer.alloc(600 * 1024, 7)
    const result = await upload("diagram.png", bytes)
    expect(result.status).toBe(200)
    expect(result.headers["content-type"]).toBe("application/x-ndjson; charset=utf-8")
    const { lines, answer } = answerOf(result.body)
    expect(answer).toMatchObject({ ok: true, file: { name: "diagram.png", size: bytes.length, mimeType: "image/png" } })
    const progress = lines.filter((line) => line["progress"]).map((line) => line["progress"] as { sent: number; total: number })
    expect(progress.length).toBeGreaterThan(1)
    expect(progress.at(-1)).toEqual({ sent: bytes.length, total: bytes.length })
    const stored = server.file((answer["file"] as { driveId: string }).driveId)
    expect(stored?.bytes?.equals(bytes)).toBe(true)
    expect(server.file(answer["folderId"] as string)?.name).toBe(DRIVE_FOLDER_NAME)
    expect(await readdir(path.join(dir, "upload-tmp"))).toEqual([])

    // The same file back through the download route, and the image route.
    const driveId = (answer["file"] as { driveId: string }).driveId
    const download = await httpsCall(`${base}/files/download/${driveId}?name=diagram.png`, tls.caPem)
    expect(download.status).toBe(200)
    expect(download.body.equals(bytes)).toBe(true)
    expect(download.headers["content-disposition"]).toContain('attachment; filename="diagram.png"')
    expect(download.headers["content-security-policy"]).toBe("default-src 'none'; sandbox")
    const image = await httpsCall(`${base}/files/image/${driveId}`, tls.caPem)
    expect(image.headers["content-type"]).toBe("image/png")
    expect(image.body.equals(bytes)).toBe(true)
  })

  it("refuses a file over the limit before it reads the body, and a request from another origin", async () => {
    await service.login()
    const tooLarge = await upload("big.bin", Buffer.alloc(1024 * 1024 + 1, 1))
    expect(tooLarge.status).toBe(413)
    expect(JSON.parse(tooLarge.body.toString()).answer).toMatchObject({ ok: false, kind: "too-large" })
    const foreign = await httpsCall(`${base}/files/upload?uploadId=up-2&name=a.txt`, tls.caPem, { method: "POST", headers: { origin: "https://evil.example", "content-length": "1" }, body: Buffer.from("a") })
    expect(foreign.status).toBe(403)
    expect(server.files().filter((file) => file.bytes !== null)).toEqual([])
    expect(await readdir(path.join(dir, "upload-tmp"))).toEqual([])
  })

  it("answers a bad id and an unknown route with an error, and an image error with a picture", async () => {
    expect((await upload("a.png", Buffer.from("x"), "").then(() => httpsCall(`${base}/files/upload?uploadId=../x&name=a`, tls.caPem, { method: "POST", headers: { origin: base, "content-length": "1" }, body: Buffer.from("a") }))).status).toBe(400)
    expect((await httpsCall(`${base}/files/download/not*valid`, tls.caPem)).status).toBe(400)
    expect((await httpsCall(`${base}/files/nothing`, tls.caPem)).status).toBe(404)
    const image = await httpsCall(`${base}/files/image/fakefile-none`, tls.caPem)
    expect(image.headers["content-type"]).toBe("image/svg+xml")
    expect(image.body.toString()).toContain("not logged in to Google")
    // Unit 27A: the service worker of the iPad never caches this picture.
    expect(image.headers["x-editor-placeholder"]).toBe("1")
  })

  // Unit 27A: Remove on the iPad moves the Drive file to the Drive trash
  // through the Drive client of the hub machine, and Undo moves it back.
  it("moves a file to the Drive trash and back through the hub, with the origin rule of the other POST routes", async () => {
    await service.login()
    const result = await upload("remove-me.png", Buffer.from("png bytes"))
    const driveId = (answerOf(result.body).answer["file"] as { driveId: string }).driveId
    expect(server.file(driveId)?.trashed).toBe(false)
    expect((await httpsCall(`${base}/files/image/${driveId}`, tls.caPem)).headers["x-editor-placeholder"]).toBeUndefined()

    const post = (route: string, origin = base) => httpsCall(`${base}/files/${route}`, tls.caPem, { method: "POST", headers: { origin, "content-length": "0" }, body: Buffer.alloc(0) })
    const foreign = await post(`remove/${driveId}`, "https://evil.example")
    expect(foreign.status).toBe(403)
    expect(server.file(driveId)?.trashed).toBe(false)

    const removed = await post(`remove/${driveId}`)
    expect(removed.status).toBe(200)
    expect(JSON.parse(removed.body.toString()).answer).toEqual({ ok: true })
    expect(server.file(driveId)?.trashed).toBe(true)

    const restored = await post(`restore/${driveId}`)
    expect(JSON.parse(restored.body.toString()).answer).toEqual({ ok: true })
    expect(server.file(driveId)?.trashed).toBe(false)

    expect((await post("remove/not*valid")).status).toBe(400)
    const missing = await post("remove/doesNotExist123")
    expect(missing.status).toBe(404)
    expect(JSON.parse(missing.body.toString()).answer).toMatchObject({ ok: false, kind: "not-found" })
    // A GET is no Remove.
    expect((await httpsCall(`${base}/files/remove/${driveId}`, tls.caPem)).status).toBe(404)
    expect(server.file(driveId)?.trashed).toBe(false)
  })
})

describe("Act as hub with the web app", () => {
  let staticDir: string
  beforeEach(async () => {
    staticDir = path.join(dir, "dist")
    await mkdir(staticDir)
    await writeFile(path.join(staticDir, "index.html"), "<html><head></head><body></body></html>")
  })

  it("keeps the web app off with no certificate, names the reason, and leaves the port free", async () => {
    const controller = new InProcessHubController()
    const port = await getFreePort()
    const state = await controller.start({ port: 0, dataDir: path.join(dir, "hub"), webApp: { port, tlsDir: path.join(dir, "none"), staticDir } })
    try {
      expect(state.enabled).toBe(true)
      expect(state.webApp).toMatchObject({ status: "off", url: null, certificateExpiresAt: null })
      expect(state.webApp?.reason).toContain("No certificate for the iPad web app")
      expect(state.webApp?.setupUrl).toMatch(/^http:\/\/.+\/ipad-setup$/)
      expect(await isPortFree(port)).toBe(true)
    } finally {
      await controller.stop()
    }
  })

  it("starts the TLS listener with a certificate, and stops it with the hub", async () => {
    await writeTls(path.join(dir, "ipad-tls"), tls)
    const controller = new InProcessHubController()
    const port = await getFreePort()
    const state = await controller.start({ port: 0, dataDir: path.join(dir, "hub"), webApp: { port, tlsDir: path.join(dir, "ipad-tls"), staticDir } })
    expect(state.webApp).toMatchObject({ status: "on", url: `https://localhost:${port}`, reason: null })
    expect(state.webApp?.setupUrl).toBe(`http://localhost:${state.address?.port}/ipad-setup`)
    const page = await httpsCall(`https://localhost:${port}/`, tls.caPem)
    expect(page.body.toString()).toContain('name="x-editor-web-app"')
    const off = await controller.stop()
    expect(off.webApp).toBeUndefined()
    expect(await isPortFree(port)).toBe(true)
  })

  it("shows a busy port as an error and keeps the plain hub port", async () => {
    await writeTls(path.join(dir, "ipad-tls"), tls)
    const port = await getFreePort()
    const occupier = net.createServer()
    await new Promise<void>((resolve) => occupier.listen(port, "0.0.0.0", () => resolve()))
    const controller = new InProcessHubController()
    try {
      const state = await controller.start({ port: 0, dataDir: path.join(dir, "hub"), webApp: { port, tlsDir: path.join(dir, "ipad-tls"), staticDir } })
      expect(state.enabled).toBe(true)
      expect(state.webApp?.status).toBe("error")
      expect(state.webApp?.reason).toContain(`port ${port} is in use`)
      const plain = await fetch(`http://127.0.0.1:${state.address?.port}/ipad-setup`)
      expect(await plain.text()).toContain(`port ${port} is in use`)
    } finally {
      await controller.stop()
      await new Promise<void>((resolve) => occupier.close(() => resolve()))
    }
  })

  it("shows missing editor files as an error", async () => {
    await writeTls(path.join(dir, "ipad-tls"), tls)
    const controller = new InProcessHubController()
    const port = await getFreePort()
    try {
      const state = await controller.start({ port: 0, dataDir: path.join(dir, "hub"), webApp: { port, tlsDir: path.join(dir, "ipad-tls"), staticDir: path.join(dir, "no-dist") } })
      expect(state.webApp).toMatchObject({ status: "error" })
      expect(state.webApp?.reason).toContain("the editor files are missing")
    } finally {
      await controller.stop()
    }
  })
})
