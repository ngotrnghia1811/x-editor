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
//
// The text is plain JavaScript for the browser, so it holds no TypeScript.

export const SHELL_CACHE_PREFIX = "x-editor-shell-"

export function serviceWorkerSource(build: string, files: readonly string[]): string {
  return `// x-editor web app service worker. The hub writes this file (packages/hub/src/web-app/service-worker.ts).
"use strict"
const BUILD = ${JSON.stringify(build)}
const SHELL = ${JSON.stringify(SHELL_CACHE_PREFIX)} + BUILD
const FILES = ${JSON.stringify(files)}
const FILE_SET = new Set(FILES)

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

self.addEventListener("fetch", (event) => {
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
