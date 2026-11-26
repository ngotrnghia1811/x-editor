import { createReadStream } from "node:fs"
import { readFile, stat } from "node:fs/promises"
import type { IncomingMessage, ServerResponse } from "node:http"
import path from "node:path"
import { serviceWorkerSource } from "./service-worker"
import { contentTypeFor, injectWebAppHead, listShellFiles, resolveStaticPath, shellBuildId, webAppManifest } from "./static-files"

// Unit 26C-1: serves the app shell of the iPad web app on the TLS listener
// of the hub. It reads the file list and `index.html` one time, at the
// start of the listener, and makes the service worker and the manifest
// from them.

export const SERVICE_WORKER_PATH = "/sw.js"
export const MANIFEST_PATH = "/manifest.webmanifest"

export interface WebAppFiles {
  readonly build: string
  readonly files: readonly string[]
  // Answers a GET or HEAD for a file of the app. Resolves false when no
  // file matches, and the caller answers 404.
  serve(request: IncomingMessage, response: ServerResponse): Promise<boolean>
}

// The Content-Security-Policy of the page. WHY: the same rules as the
// window of the desktop app (`packages/desktop/src/main/window-csp.ts`),
// with the WebSocket origins of this listener in place of any `ws:` host,
// the service worker, and no framing by another site.
// Unit 37D, Q-A 27.1 (user choice "Allow https pictures"): the image source
// lists `https:`, as in the desktop window, so a remote `https://` picture
// shows in the editor, in the Web view, and on the iPad. `http:` pictures stay
// blocked, and `script-src` and `connect-src` do not change.
// PRIVACY COST: opening a document fetches each remote picture from its host.
// The host learns the IP address of the device and that the document is open.
export function webAppContentSecurityPolicy(origins: readonly string[]): string {
  const sockets = origins.map((origin) => origin.replace(/^https:/, "wss:"))
  return [
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob: https:",
    "font-src 'self' data:",
    `connect-src 'self' ${sockets.join(" ")}`.trim(),
    "worker-src 'self'",
    "manifest-src 'self'",
    "frame-ancestors 'none'",
    "base-uri 'self'",
    "form-action 'none'",
  ].join("; ")
}

function send(response: ServerResponse, request: IncomingMessage, status: number, headers: Record<string, string>, body: string | Buffer): void {
  response.writeHead(status, { ...headers, "content-length": String(Buffer.byteLength(body)) })
  response.end(request.method === "HEAD" ? undefined : body)
}

export async function createWebAppFiles(staticDir: string, origins: readonly string[]): Promise<WebAppFiles> {
  const indexPath = path.join(staticDir, "index.html")
  const rawIndex = await readFile(indexPath, "utf-8")
  const shellFiles = await listShellFiles(staticDir)
  const build = await shellBuildId(staticDir, shellFiles)
  const indexHtml = injectWebAppHead(rawIndex, build)
  // The manifest is a file of the shell too, because the hub makes it.
  const files = [...new Set([...shellFiles, MANIFEST_PATH.slice(1)])].sort()
  const workerText = serviceWorkerSource(build, files)
  const manifestText = webAppManifest()
  const policy = webAppContentSecurityPolicy(origins)

  return {
    build,
    files,
    async serve(request, response) {
      if (request.method !== "GET" && request.method !== "HEAD") return false
      const pathname = (request.url ?? "/").split("?")[0] ?? "/"
      // WHY `no-cache` for the start page, the worker, and the manifest:
      // the browser must ask the hub each time it can, so a new build
      // reaches the iPad. The service worker answers from its cache when
      // the hub is away.
      if (pathname === "/" || pathname === "/index.html") {
        send(response, request, 200, { "content-type": contentTypeFor(indexPath), "cache-control": "no-cache", "content-security-policy": policy, "x-content-type-options": "nosniff" }, indexHtml)
        return true
      }
      if (pathname === SERVICE_WORKER_PATH) {
        send(response, request, 200, { "content-type": "text/javascript; charset=utf-8", "cache-control": "no-cache", "x-content-type-options": "nosniff" }, workerText)
        return true
      }
      if (pathname === MANIFEST_PATH) {
        send(response, request, 200, { "content-type": contentTypeFor(MANIFEST_PATH), "cache-control": "no-cache", "x-content-type-options": "nosniff" }, manifestText)
        return true
      }
      const filePath = resolveStaticPath(staticDir, pathname)
      if (filePath === null) return false
      let size: number
      try {
        const info = await stat(filePath)
        if (!info.isFile()) return false
        size = info.size
      } catch {
        return false
      }
      // `vite build` puts a content hash into each name under `assets/`, so
      // such a file never changes.
      const immutable = pathname.startsWith("/assets/")
      response.writeHead(200, {
        "content-type": contentTypeFor(filePath),
        "content-length": String(size),
        "cache-control": immutable ? "public, max-age=31536000, immutable" : "no-cache",
        "x-content-type-options": "nosniff",
      })
      if (request.method === "HEAD") {
        response.end()
        return true
      }
      await new Promise<void>((resolve) => {
        const stream = createReadStream(filePath)
        stream.on("error", () => {
          response.destroy()
          resolve()
        })
        stream.on("end", () => resolve())
        stream.pipe(response)
      })
      return true
    },
  }
}
