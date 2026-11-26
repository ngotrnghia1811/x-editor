import { X509Certificate } from "node:crypto"
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises"
import { request as httpRequest } from "node:http"
import { request as httpsRequest } from "node:https"
import { createServer as createNetServer } from "node:net"
import { tmpdir } from "node:os"
import path from "node:path"
import vm from "node:vm"
import * as encoding from "lib0/encoding"
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest"
import WS from "ws"
import * as syncProtocol from "y-protocols/sync"
import * as Y from "yjs"
// Relative path, not a package name, the same reason as `install-core.test.ts`.
import { createTestTls, type TestTls } from "../../../scripts/lib/test-tls.mjs"
import { DELETED_ROOM_CLOSE_CODE, startHub, type Hub } from "../src/server"
import { IMAGE_CACHE_LIMIT_BYTES, IMAGE_CACHE_NAME, serviceWorkerSource } from "../src/web-app/service-worker"
import { caCertificateDer, caCommonName, setupPageHtml } from "../src/web-app/setup-page"
import { injectWebAppHead, listShellFiles, resolveStaticPath, shellBuildId, WEB_APP_META_NAME, webAppManifest } from "../src/web-app/static-files"
import { webAppContentSecurityPolicy } from "../src/web-app/web-app-files"
import { certificateNames, primaryWebAppHost, webAppOrigins, webAppUrl } from "../src/web-app/web-app-origins"
import { readRoomFromHub } from "./test-helpers"

// Unit 26C-1: the TLS listener of the iPad web app. Real hub, real TLS with
// a test CA from openssl in a temporary folder, ephemeral ports, Drive off.

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

interface Answer {
  status: number
  headers: Record<string, string | string[] | undefined>
  body: Buffer
}

function fetchWith(url: string, options: { method?: string; ca?: string; headers?: Record<string, string>; body?: string } = {}): Promise<Answer> {
  const target = new URL(url)
  const send = target.protocol === "https:" ? httpsRequest : httpRequest
  return new Promise((resolve, reject) => {
    const request = send(target, { method: options.method ?? "GET", headers: options.headers, ...(options.ca ? { ca: options.ca } : {}) }, (response) => {
      const chunks: Buffer[] = []
      response.on("data", (chunk: Buffer) => chunks.push(chunk))
      response.on("end", () => resolve({ status: response.statusCode ?? 0, headers: response.headers, body: Buffer.concat(chunks) }))
      response.on("error", reject)
    })
    request.on("error", reject)
    request.end(options.body)
  })
}

function busyPort(): Promise<{ port: number; close: () => Promise<void> }> {
  return new Promise((resolve) => {
    const server = createNetServer()
    server.listen(0, "127.0.0.1", () => {
      const address = server.address()
      const port = typeof address === "object" && address !== null ? address.port : 0
      resolve({ port, close: () => new Promise((done) => server.close(() => done())) })
    })
  })
}

describe("web app files and rules", () => {
  let dir: string
  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "x-editor-web-static-"))
    await mkdir(path.join(dir, "assets"))
    await mkdir(path.join(dir, "icons"))
    await writeFile(path.join(dir, "index.html"), "<!doctype html><html><head><title>x-editor</title></head><body></body></html>")
    await writeFile(path.join(dir, "assets", "index-abc.js"), "console.log(1)")
    await writeFile(path.join(dir, "assets", "index-abc.js.map"), "{}")
    await writeFile(path.join(dir, "icons", "icon-192.png"), "png")
    await writeFile(path.join(dir, ".hidden"), "x")
  })
  afterEach(() => rm(dir, { recursive: true, force: true }))

  it("keeps every path inside the folder", () => {
    expect(resolveStaticPath(dir, "/assets/index-abc.js")).toBe(path.join(dir, "assets", "index-abc.js"))
    expect(resolveStaticPath(dir, "/assets/../index.html")).toBeNull()
    expect(resolveStaticPath(dir, "/%2e%2e/etc/passwd")).toBeNull()
    expect(resolveStaticPath(dir, "/..%2f..%2fetc")).toBeNull()
    expect(resolveStaticPath(dir, "/.hidden")).toBeNull()
    expect(resolveStaticPath(dir, "/a%00b")).toBeNull()
    expect(resolveStaticPath(dir, "/%E0%A4%A")).toBeNull()
  })

  it("lists the shell files with no source map and no hidden file, and the build id follows the files", async () => {
    const files = await listShellFiles(dir)
    expect(files).toEqual(["assets/index-abc.js", "icons/icon-192.png", "index.html"])
    const first = await shellBuildId(dir, files)
    expect(await shellBuildId(dir, files)).toBe(first)
    await writeFile(path.join(dir, "assets", "index-abc.js"), "console.log(22)")
    expect(await shellBuildId(dir, files)).not.toBe(first)
  })

  it("adds the web app tags to index.html, and the manifest names a standalone app with the icons", () => {
    const html = injectWebAppHead("<html><head><title>t</title></head><body></body></html>", "b1")
    expect(html).toContain(`<meta name="${WEB_APP_META_NAME}" content="hub" data-build="b1" />`)
    expect(html).toContain('<link rel="manifest" href="./manifest.webmanifest" />')
    expect(html).toContain('<meta name="apple-mobile-web-app-capable" content="yes" />')
    expect(html).toContain('<link rel="apple-touch-icon" href="./icons/apple-touch-icon.png" />')
    expect(html.indexOf("x-editor-web-app")).toBeLessThan(html.indexOf("</head>"))
    const manifest = JSON.parse(webAppManifest())
    expect(manifest).toMatchObject({ name: "x-editor", display: "standalone", start_url: "./", scope: "./" })
    expect(manifest.icons.map((icon: { sizes: string }) => icon.sizes)).toEqual(["192x192", "512x512", "180x180"])
  })

  it("allows the WebSocket origins of the listener in the page policy", () => {
    const policy = webAppContentSecurityPolicy(["https://a.local:17018", "https://192.0.2.14:17018"])
    expect(policy).toContain("connect-src 'self' wss://a.local:17018 wss://192.0.2.14:17018")
    expect(policy).toContain("frame-ancestors 'none'")
    expect(policy).toContain("worker-src 'self'")
  })

  // Unit 37D, Q-A 28.1 (user choice "Allow https pictures"): the page loads
  // https pictures and nothing else new.
  it("allows https pictures in the page policy, blocks http pictures and scripts from other hosts, and keeps the other rules", () => {
    const policy = webAppContentSecurityPolicy(["https://a.local:17018"])
    const rules = new Map(policy.split(";").map((part) => part.trim().split(/\s+/)).map(([name, ...sources]) => [name, sources] as const))
    expect(rules.get("img-src")).toEqual(["'self'", "data:", "blob:", "https:"])
    expect(rules.get("script-src")).toEqual(["'self'"])
    expect(rules.get("default-src")).toEqual(["'self'"])
    expect(rules.get("connect-src")).toEqual(["'self'", "wss://a.local:17018"])
    expect(rules.get("style-src")).toEqual(["'self'", "'unsafe-inline'"])
    expect(rules.get("font-src")).toEqual(["'self'", "data:"])
    expect(rules.get("worker-src")).toEqual(["'self'"])
    expect(rules.get("frame-ancestors")).toEqual(["'none'"])
    expect(policy).not.toContain("http:")
    expect(policy).not.toContain(" * ")
    for (const [name, sources] of rules) {
      if (name === "img-src") continue
      expect(sources, name).not.toContain("https:")
    }
  })

  it("reads the names of the certificate and builds one origin for each", () => {
    const names = certificateNames("DNS:my-mac.local, IP Address:192.0.2.14, DNS:localhost, DNS:*.example")
    expect(names).toEqual({ dns: ["my-mac.local", "localhost", "*.example"], ips: ["192.0.2.14"] })
    expect(webAppOrigins(names, 17018)).toEqual(["https://my-mac.local:17018", "https://localhost:17018", "https://192.0.2.14:17018"])
    expect(webAppOrigins({ dns: [], ips: ["::1"] }, 443)).toEqual(["https://[::1]"])
    expect(primaryWebAppHost(names)).toBe("my-mac.local")
    expect(primaryWebAppHost({ dns: ["localhost"], ips: ["127.0.0.1", "192.0.2.14"] })).toBe("192.0.2.14")
    expect(primaryWebAppHost({ dns: ["localhost"], ips: [] })).toBe("localhost")
    expect(webAppUrl("192.0.2.14", 17018)).toBe("https://192.0.2.14:17018")
  })

  // The service worker runs in a small fake worker scope, so the test reads
  // its real routing rules.
  it("answers the start page and the shell files from the cache, and leaves every other request to the network", async () => {
    const listeners: Record<string, (event: unknown) => void> = {}
    const cached = new Map<string, string>()
    const deleted: string[] = []
    let claimed = false
    const scope = {
      location: new URL("https://hub.local:17018/sw.js"),
      registration: { scope: "https://hub.local:17018/" },
      addEventListener: (type: string, listener: (event: unknown) => void) => (listeners[type] = listener),
      clients: { claim: async () => void (claimed = true) },
      caches: {
        open: async () => ({
          addAll: async (requests: Array<{ url: string }>) => requests.forEach((request) => cached.set(request.url, `body of ${request.url}`)),
          match: async (file: string) => cached.get(file) ?? cached.get(new URL(file, "https://hub.local:17018/").toString()) ?? null,
        }),
        keys: async () => ["x-editor-shell-old", "x-editor-shell-b1", "other-cache"],
        delete: async (key: string) => void deleted.push(key),
      },
      Request: class {
        url: string
        constructor(file: string) {
          this.url = new URL(file, "https://hub.local:17018/").toString()
        }
      },
      fetch: async () => "from network",
      URL,
      Set,
      Promise,
    }
    vm.runInNewContext(serviceWorkerSource("b1", ["assets/a.js", "index.html", "manifest.webmanifest"]), { self: scope, caches: scope.caches, fetch: scope.fetch, Request: scope.Request, URL, Set, Promise })
    let installed: Promise<unknown> | null = null
    listeners["install"]?.({ waitUntil: (promise: Promise<unknown>) => (installed = promise) })
    await installed
    expect([...cached.keys()]).toEqual(["https://hub.local:17018/assets/a.js", "https://hub.local:17018/index.html", "https://hub.local:17018/manifest.webmanifest"])
    let activated: Promise<unknown> | null = null
    listeners["activate"]?.({ waitUntil: (promise: Promise<unknown>) => (activated = promise) })
    await activated
    expect(deleted).toEqual(["x-editor-shell-old"])
    expect(claimed).toBe(true)

    const answer = async (url: string, mode = "no-cors", method = "GET"): Promise<unknown> => {
      let responded: Promise<unknown> | null = null
      listeners["fetch"]?.({ request: { url, mode, method }, respondWith: (value: Promise<unknown>) => (responded = value) })
      return responded === null ? "not handled" : await responded
    }
    expect(await answer("https://hub.local:17018/?room=abc", "navigate")).toBe("body of https://hub.local:17018/index.html")
    expect(await answer("https://hub.local:17018/assets/a.js")).toBe("body of https://hub.local:17018/assets/a.js")
    expect(await answer("https://hub.local:17018/files/status")).toBe("not handled")
    expect(await answer("https://hub.local:17018/ipad-setup", "navigate")).toBe("not handled")
    expect(await answer("https://hub.local:17018/assets/a.js", "no-cors", "POST")).toBe("not handled")
    expect(await answer("https://other.example/assets/a.js")).toBe("not handled")
  })
})

// Unit 27A: the images of the Files table, cache first, with a byte limit.
// A fake CacheStorage keeps each cache as an ordered list, the same order
// rule as the real Cache API (a put goes to the end).
describe("service worker image cache (unit 27A)", () => {
  type Entry = { url: string; response: Response }
  function fakeWorker(limit: number, network: (url: string) => Response) {
    const stores = new Map<string, Entry[]>()
    const listeners: Record<string, (event: unknown) => void> = {}
    const fetched: string[] = []
    const caches = {
      open: async (name: string) => {
        const entries = stores.get(name) ?? []
        stores.set(name, entries)
        return {
          addAll: async () => undefined,
          match: async (key: string | { url: string }) => entries.find((entry) => entry.url === (typeof key === "string" ? key : key.url))?.response.clone() ?? undefined,
          put: async (key: string, response: Response) => {
            const at = entries.findIndex((entry) => entry.url === key)
            if (at >= 0) entries.splice(at, 1)
            entries.push({ url: key, response })
          },
          keys: async () => entries.map((entry) => ({ url: entry.url })),
          delete: async (key: { url: string }) => {
            const at = entries.findIndex((entry) => entry.url === key.url)
            if (at >= 0) entries.splice(at, 1)
            return at >= 0
          },
        }
      },
      keys: async () => [...stores.keys()],
      delete: async (name: string) => stores.delete(name),
    }
    const scope = {
      location: new URL("https://hub.local:17018/sw.js"),
      registration: { scope: "https://hub.local:17018/" },
      addEventListener: (type: string, listener: (event: unknown) => void) => (listeners[type] = listener),
      clients: { claim: async () => undefined },
    }
    const fetch = async (request: { url: string }) => {
      fetched.push(request.url)
      return network(request.url)
    }
    vm.runInNewContext(serviceWorkerSource("b1", ["index.html"], limit), { self: scope, caches, fetch, Request: class {}, Response, Headers, URL, Set, Promise, Number, String })
    const answer = async (url: string, method = "GET"): Promise<Response | "not handled"> => {
      let responded: Promise<Response> | null = null
      listeners["fetch"]?.({ request: { url, mode: "no-cors", method }, respondWith: (value: Promise<Response>) => (responded = value) })
      return responded === null ? "not handled" : await responded
    }
    const cached = () => (stores.get(IMAGE_CACHE_NAME) ?? []).map((entry) => new URL(entry.url).pathname)
    return { answer, fetched, cached }
  }
  const image = (bytes: number, headers: Record<string, string> = {}) => new Response(new Uint8Array(bytes), { status: 200, headers: { "content-type": "image/png", ...headers } })

  it("serves an image from the cache after one load, with no request to the hub", async () => {
    expect(IMAGE_CACHE_LIMIT_BYTES).toBe(200 * 1024 * 1024)
    const worker = fakeWorker(1000, () => image(100))
    const first = await worker.answer("https://hub.local:17018/files/image/abc123")
    expect(first !== "not handled" && first.status).toBe(200)
    expect(worker.cached()).toEqual(["/files/image/abc123"])
    const second = await worker.answer("https://hub.local:17018/files/image/abc123")
    expect(second !== "not handled" && (await second.arrayBuffer()).byteLength).toBe(100)
    expect(worker.fetched).toEqual(["https://hub.local:17018/files/image/abc123"])
  })

  it("keeps out the reason picture of the hub, an error, a non-image answer, and an image over the limit", async () => {
    const answers: Record<string, Response> = {
      "/files/image/placeholder": image(10, { "content-type": "image/svg+xml", "x-editor-placeholder": "1" }),
      "/files/image/error": new Response("no", { status: 502, headers: { "content-type": "image/png" } }),
      "/files/image/json": new Response("{}", { status: 200, headers: { "content-type": "application/json" } }),
      "/files/image/huge": image(2000),
    }
    const worker = fakeWorker(1000, (url) => answers[new URL(url).pathname] ?? image(1))
    for (const name of Object.keys(answers)) await worker.answer(`https://hub.local:17018${name}`)
    expect(worker.cached()).toEqual([])
  })

  it("drops the oldest images first when the cache holds more than the limit", async () => {
    const worker = fakeWorker(250, () => image(100))
    for (const id of ["one", "two", "three"]) await worker.answer(`https://hub.local:17018/files/image/${id}`)
    expect(worker.cached()).toEqual(["/files/image/two", "/files/image/three"])
  })

  it("never handles a download, the status, an upload, a remove, a restore, a POST, or another origin", async () => {
    const worker = fakeWorker(1000, () => image(1))
    for (const url of [
      "https://hub.local:17018/files/download/abc?name=a.png",
      "https://hub.local:17018/files/status",
      "https://hub.local:17018/files/upload?uploadId=x",
      "https://hub.local:17018/files/remove/abc",
      "https://hub.local:17018/files/restore/abc",
      "https://other.example/files/image/abc",
    ]) {
      expect(await worker.answer(url), url).toBe("not handled")
    }
    expect(await worker.answer("https://hub.local:17018/files/image/abc", "POST")).toBe("not handled")
    expect(worker.cached()).toEqual([])
  })
})

describe("setup page", () => {
  let tls: TestTls
  beforeAll(() => {
    tls = createTestTls()
  })
  afterAll(() => tls.remove())

  it("gives every step with the address of the web app and the name of the CA", () => {
    const html = setupPageHtml({ webAppUrl: "https://my-mac.local:17018", caPem: tls.caPem, reason: null, certificateExpiresAt: "2028-01-05T10:00:00.000Z" })
    for (const text of ["Profile Downloaded", "Certificate Trust Settings", "Enable full trust for root certificates", "Add to Home Screen", "Open as Web App", "https://my-mac.local:17018", "valid until 2028-01-05", "x-editor test CA", "/ipad-setup/x-editor-ca.crt", "8 minutes"]) {
      expect(html).toContain(text)
    }
    expect(caCommonName(tls.caPem)).toBe("x-editor test CA")
    expect(html).toContain(new X509Certificate(tls.caPem).fingerprint256)
  })

  it("names the reason and gives no step while the web app is off", () => {
    const html = setupPageHtml({ webAppUrl: null, caPem: null, reason: "No certificate <in> the folder.", certificateExpiresAt: null })
    expect(html).toContain("The iPad web app is off. No certificate &lt;in&gt; the folder.")
    expect(html).not.toContain("<ol>")
  })

  it("gives the CA in DER form, the same certificate as the PEM", () => {
    const der = caCertificateDer(tls.caPem)
    expect(new X509Certificate(der).fingerprint256).toBe(new X509Certificate(tls.caPem).fingerprint256)
    expect(der.includes(Buffer.from("PRIVATE KEY"))).toBe(false)
  })
})

describe("TLS listener of the hub", () => {
  let tls: TestTls
  let dataDir: string
  let staticDir: string
  let hub: Hub | undefined
  const routeCalls: string[] = []

  beforeAll(() => {
    tls = createTestTls({ names: ["localhost", "127.0.0.1"] })
  })
  afterAll(() => tls.remove())

  beforeEach(async () => {
    dataDir = await mkdtemp(path.join(tmpdir(), "x-editor-web-hub-"))
    staticDir = await mkdtemp(path.join(tmpdir(), "x-editor-web-dist-"))
    await mkdir(path.join(staticDir, "assets"))
    await writeFile(path.join(staticDir, "index.html"), "<!doctype html><html><head><title>x-editor</title></head><body></body></html>")
    await writeFile(path.join(staticDir, "assets", "index-abc.js"), "console.log(1)")
    hub = await startHub({ host: "127.0.0.1", port: 0, dataDir, allowedOrigins: [], roomUnloadGraceMs: 200 })
    routeCalls.length = 0
  })

  afterEach(async () => {
    await hub?.close()
    hub = undefined
    await rm(dataDir, { recursive: true, force: true })
    await rm(staticDir, { recursive: true, force: true })
  })

  async function startWeb(port = 0) {
    if (!hub) throw new Error("no hub")
    const listener = await hub.startWebApp({
      port,
      host: "127.0.0.1",
      key: tls.keyPem,
      cert: tls.certPem,
      staticDir,
      // The port is not known before the listen, so the test names the
      // origin of the free port after the start through `originFor`.
      origins: [],
      routes: (request, response) => {
        if (!(request.url ?? "").startsWith("/files/")) return false
        routeCalls.push(`${request.method} ${request.url}`)
        response.writeHead(200, { "content-type": "application/json" })
        response.end('{"ok":true}\n')
        return true
      },
    })
    return listener
  }

  // A listener with its own origin. WHY a second start: the origin holds the
  // port, and port 0 gives the port only after the listen.
  async function startWebWithOrigin() {
    const first = await startWeb()
    const port = first.port
    await hub?.stopWebApp()
    const listener = await hub!.startWebApp({
      port,
      host: "127.0.0.1",
      key: tls.keyPem,
      cert: tls.certPem,
      staticDir,
      origins: [`https://localhost:${port}`],
      routes: (request, response) => {
        if (!(request.url ?? "").startsWith("/files/")) return false
        routeCalls.push(`${request.method} ${request.url}`)
        response.writeHead(200, { "content-type": "application/json" })
        response.end('{"ok":true}\n')
        return true
      },
    })
    return listener
  }

  it("serves the app shell over https with the web app tags, the worker, and the manifest", async () => {
    const listener = await startWebWithOrigin()
    const base = `https://localhost:${listener.port}`
    const page = await fetchWith(`${base}/?room=abc`, { ca: tls.caPem })
    expect(page.status).toBe(200)
    expect(page.body.toString()).toContain(`<meta name="x-editor-web-app" content="hub" data-build="${listener.build}" />`)
    expect(page.headers["content-security-policy"]).toContain(`wss://localhost:${listener.port}`)
    expect(page.headers["cache-control"]).toBe("no-cache")
    const worker = await fetchWith(`${base}/sw.js`, { ca: tls.caPem })
    expect(worker.status).toBe(200)
    expect(worker.headers["content-type"]).toBe("text/javascript; charset=utf-8")
    expect(worker.body.toString()).toContain(`const BUILD = "${listener.build}"`)
    expect(worker.body.toString()).toContain('"assets/index-abc.js","index.html","manifest.webmanifest"')
    const manifest = await fetchWith(`${base}/manifest.webmanifest`, { ca: tls.caPem })
    expect(JSON.parse(manifest.body.toString()).display).toBe("standalone")
    const asset = await fetchWith(`${base}/assets/index-abc.js`, { ca: tls.caPem })
    expect(asset.status).toBe(200)
    expect(asset.headers["cache-control"]).toContain("immutable")
    expect((await fetchWith(`${base}/assets/../../package.json`, { ca: tls.caPem })).status).toBe(404)
    expect((await fetchWith(`${base}/no-such-file`, { ca: tls.caPem })).status).toBe(404)
    // The plain listener does not serve the app.
    const plain = await fetchWith(`http://127.0.0.1:${hub?.port}/`)
    expect(plain.body.toString()).toBe("x-editor hub\n")
  })

  it("refuses a client that does not trust the CA", async () => {
    const listener = await startWeb()
    await expect(fetchWith(`https://localhost:${listener.port}/`)).rejects.toThrow(/self[- ]signed|unable to verify|certificate/i)
  })

  it("syncs a room between a wss client of the web app and a plain ws client of the desktop port", async () => {
    const listener = await startWebWithOrigin()
    const room = "web-app-sync-room"
    const source = new Y.Doc()
    source.getText("body").insert(0, "typed on the iPad")
    const socket = new WS(`wss://localhost:${listener.port}/${room}`, { ca: tls.caPem, headers: { origin: `https://localhost:${listener.port}` } })
    await new Promise<void>((resolve, reject) => {
      socket.once("open", () => resolve())
      socket.once("error", reject)
    })
    const encoder = encoding.createEncoder()
    encoding.writeVarUint(encoder, 0)
    syncProtocol.writeUpdate(encoder, Y.encodeStateAsUpdate(source))
    socket.send(encoding.toUint8Array(encoder))
    await sleep(100)
    const fromPlain = await readRoomFromHub(`ws://127.0.0.1:${hub?.port}`, room)
    expect(fromPlain.getText("body").toString()).toBe("typed on the iPad")
    expect(hub?.loadedRooms()).toContain(room)
    socket.close()
  })

  it("refuses a WebSocket and a state-changing request from another origin, and allows its own origin", async () => {
    const listener = await startWebWithOrigin()
    const base = `https://localhost:${listener.port}`
    const refused = new WS(`wss://localhost:${listener.port}/room-a`, { ca: tls.caPem, headers: { origin: "https://evil.example" } })
    const status = await new Promise<number>((resolve) => {
      refused.once("unexpected-response", (_request, response) => resolve(response.statusCode ?? 0))
      refused.once("open", () => resolve(101))
    })
    expect(status).toBe(403)
    expect((await fetchWith(`${base}/files/upload`, { method: "POST", ca: tls.caPem, headers: { origin: "https://evil.example" } })).status).toBe(403)
    expect((await fetchWith(`${base}/trash`, { ca: tls.caPem, headers: { origin: "https://evil.example" } })).status).toBe(403)
    expect(routeCalls).toEqual([])
    const own = await fetchWith(`${base}/files/upload`, { method: "POST", ca: tls.caPem, headers: { origin: base } })
    expect(own.status).toBe(200)
    expect(own.headers["access-control-allow-origin"]).toBe(base)
    expect(routeCalls).toEqual(["POST /files/upload"])
    // The origin of the web app does not reach the plain listener.
    expect((await fetchWith(`http://127.0.0.1:${hub?.port}/trash`, { headers: { origin: base } })).status).toBe(403)
  })

  it("keeps the deleted-room guard on the TLS listener", async () => {
    const listener = await startWebWithOrigin()
    const room = "deleted-on-desktop"
    const deleted = await fetchWith(`http://127.0.0.1:${hub?.port}/rooms/${room}`, { method: "DELETE" })
    expect(deleted.status).toBe(204)
    const socket = new WS(`wss://localhost:${listener.port}/${room}`, { ca: tls.caPem, headers: { origin: `https://localhost:${listener.port}` } })
    const code = await new Promise<number>((resolve) => socket.once("close", (closeCode) => resolve(closeCode)))
    expect(code).toBe(DELETED_ROOM_CLOSE_CODE)
  })

  it("serves the setup page and the CA on the plain listener", async () => {
    const plain = `http://127.0.0.1:${hub?.port}`
    const before = await fetchWith(`${plain}/ipad-setup`)
    expect(before.status).toBe(200)
    expect(before.body.toString()).toContain("The iPad web app is off.")
    expect((await fetchWith(`${plain}/ipad-setup/x-editor-ca.crt`)).status).toBe(404)
    hub?.setIpadSetup({ webAppUrl: "https://localhost:17018", caPem: tls.caPem, reason: null, certificateExpiresAt: null })
    const page = await fetchWith(`${plain}/ipad-setup`)
    expect(page.body.toString()).toContain("Certificate Trust Settings")
    const ca = await fetchWith(`${plain}/ipad-setup/x-editor-ca.crt`)
    expect(ca.status).toBe(200)
    expect(ca.headers["content-type"]).toBe("application/x-x509-ca-cert")
    expect(new X509Certificate(ca.body).fingerprint256).toBe(new X509Certificate(tls.caPem).fingerprint256)
  })

  it("rejects a busy port with EADDRINUSE and keeps the plain listener", async () => {
    const busy = await busyPort()
    try {
      await expect(startWeb(busy.port)).rejects.toMatchObject({ code: "EADDRINUSE" })
      expect((await fetchWith(`http://127.0.0.1:${hub?.port}/`)).body.toString()).toBe("x-editor hub\n")
      // A second start after the failure works.
      const listener = await startWeb()
      expect(listener.port).toBeGreaterThan(0)
    } finally {
      await busy.close()
    }
  })

  it("frees the port on stop and on close of the hub", async () => {
    const listener = await startWeb()
    await hub?.stopWebApp()
    await expect(fetchWith(`https://localhost:${listener.port}/`, { ca: tls.caPem })).rejects.toMatchObject({ code: "ECONNREFUSED" })
    const again = await startWeb()
    await hub?.close()
    hub = undefined
    await expect(fetchWith(`https://localhost:${again.port}/`, { ca: tls.caPem })).rejects.toMatchObject({ code: "ECONNREFUSED" })
  })
})
