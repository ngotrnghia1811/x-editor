// Unit 26C-1: the service worker of the iPad web app. The hub writes it at
// the start of the TLS listener, with the build id and the file list of the
// app shell (`./static-files.ts`).
//
// The rules:
// - Install: one cache holds every file of the app shell. `cache: "reload"`
//   skips the HTTP cache of the browser, so the cache gets the files of
//   this build.
// - Fetch: a GET for a file of the shell comes from the cache first. The
//   start page of the app (any navigation to the scope, with any
//   `?room=`) gets `index.html` from the cache. WHY cache first: with no
//   hub, a network request waits or fails, and the app must start from the
//   Home Screen icon at once. Every other request (the hub routes, the
//   files of Drive, the WebSocket) goes to the network as before.
// - Update: a new build gives a new service worker, because the build id
//   is part of its text. The browser installs it next to the old one, and
//   it takes over at the next launch of the app, after every window of the
//   old one closed. WHY no `skipWaiting`: a page that runs the old scripts
//   must not get the files of a new build in the middle of a session.
// - Activate: the caches of older builds go.
// - Unit 27A, images: a GET of `/files/image/<id>` (an image of the Files
//   table, through the hub) comes from the image cache first. On a miss, it
//   goes to the hub, and an image answer goes into the cache, so an image
//   that the iPad showed once shows again with no hub. WHY cache first: a
//   Drive id names one upload, and the app never changes the bytes of a
//   file. A new upload gets a new id. The cache keeps at most
//   `IMAGE_CACHE_LIMIT_BYTES` (200 MB), and drops the oldest images first.
//   WHY a byte limit: Safari can drop all the storage of a site that uses
//   too much, and that storage holds the offline copy of the documents too.
//   The picture that the hub draws for an image that did not load (header
//   `x-editor-placeholder`) never goes into the cache, so the real image
//   shows once the hub can read it. The image cache keeps its name across
//   builds, so a new build keeps the images.
// - Never cached: `/files/download/`, `/files/status`, `/files/upload`,
//   `/files/remove/`, and `/files/restore/`. Only the image route matches.
//
// The text is plain JavaScript for the browser, so it holds no TypeScript.

export const SHELL_CACHE_PREFIX = "x-editor-shell-"
// Unit 27A: the cache of the images of the Files table.
export const IMAGE_CACHE_NAME = "x-editor-images"
export const IMAGE_CACHE_LIMIT_BYTES = 200 * 1024 * 1024
// The header of the hub on the picture that names why an image did not load
// (`packages/desktop/src/main/web-app/hub-file-routes.ts`).
export const PLACEHOLDER_HEADER = "x-editor-placeholder"

export function serviceWorkerSource(build: string, files: readonly string[], imageLimitBytes: number = IMAGE_CACHE_LIMIT_BYTES): string {
  return `// x-editor web app service worker. The hub writes this file (packages/hub/src/web-app/service-worker.ts).
"use strict"
const BUILD = ${JSON.stringify(build)}
const SHELL = ${JSON.stringify(SHELL_CACHE_PREFIX)} + BUILD
const FILES = ${JSON.stringify(files)}
const FILE_SET = new Set(FILES)
const IMAGES = ${JSON.stringify(IMAGE_CACHE_NAME)}
const IMAGE_LIMIT = ${JSON.stringify(imageLimitBytes)}
const IMAGE_PATH = /^files\\/image\\/[^/]+$/

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(SHELL).then((cache) => cache.addAll(FILES.map((file) => new Request(file, { cache: "reload" })))),
  )
})

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((key) => key.startsWith(${JSON.stringify(SHELL_CACHE_PREFIX)}) && key !== SHELL).map((key) => caches.delete(key))))
      .then(() => self.clients.claim()),
  )
})

// The file of the shell that answers a request, or null.
function shellFileFor(request) {
  if (request.method !== "GET") return null
  const url = new URL(request.url)
  if (url.origin !== self.location.origin) return null
  const scopePath = new URL(self.registration.scope).pathname
  if (!url.pathname.startsWith(scopePath)) return null
  const relative = url.pathname.slice(scopePath.length)
  if (request.mode === "navigate" && (relative === "" || relative === "index.html")) return "index.html"
  return FILE_SET.has(relative) ? relative : null
}

// True for a GET of an image of the Files table on this origin.
function isImageRequest(request) {
  if (request.method !== "GET") return false
  const url = new URL(request.url)
  if (url.origin !== self.location.origin) return false
  const scopePath = new URL(self.registration.scope).pathname
  return url.pathname.startsWith(scopePath) && IMAGE_PATH.test(url.pathname.slice(scopePath.length))
}

// Drops the oldest images until the cache holds IMAGE_LIMIT bytes or fewer.
// The keys come back in the order of the puts.
async function trimImages(cache) {
  const keys = await cache.keys()
  const sizes = await Promise.all(keys.map(async (key) => Number((await cache.match(key))?.headers.get("x-editor-bytes")) || 0))
  let total = sizes.reduce((sum, size) => sum + size, 0)
  for (let index = 0; index < keys.length && total > IMAGE_LIMIT; index += 1) {
    await cache.delete(keys[index])
    total -= sizes[index]
  }
}

async function imageResponse(request) {
  const cache = await caches.open(IMAGES)
  const hit = await cache.match(request.url)
  if (hit) return hit
  const response = await fetch(request)
  const type = response.headers.get("content-type") || ""
  if (response.status !== 200 || response.headers.get(${JSON.stringify(PLACEHOLDER_HEADER)}) === "1" || !type.startsWith("image/")) return response
  const body = await response.clone().arrayBuffer()
  if (body.byteLength > IMAGE_LIMIT) return response
  const headers = new Headers(response.headers)
  headers.set("x-editor-bytes", String(body.byteLength))
  await cache.put(request.url, new Response(body, { status: 200, headers }))
  await trimImages(cache)
  return response
}

self.addEventListener("fetch", (event) => {
  if (isImageRequest(event.request)) {
    event.respondWith(imageResponse(event.request))
    return
  }
  const file = shellFileFor(event.request)
  if (file === null) return
  event.respondWith(
    caches
      .open(SHELL)
      .then((cache) => cache.match(file))
      .then((hit) => hit || fetch(event.request)),
  )
})
`
}
