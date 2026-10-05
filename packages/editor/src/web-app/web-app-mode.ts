import { HUB_URL_STORAGE_KEY } from "@x-editor/sync"
import { createHubFilesBridge } from "./hub-files-bridge"

// Unit 26C-1: the web-app mode of the editor. The hub serves the built
// editor on its TLS listener (port 17018) and adds a marker tag to
// `index.html` (`packages/hub/src/web-app/static-files.ts`). The service
// worker keeps that page, so the marker is there for a start with no hub
// too. In this mode:
// - the hub address is the origin of the page (`wss://<host>:17018`), with
//   no address to type,
// - the Files table uses the hub for upload, download, and images
//   (`./hub-files-bridge.ts`),
// - a service worker keeps the app shell for a start with no hub.
// The desktop app and a plain browser tab have no marker, so nothing here
// changes them.

// The same name as `WEB_APP_META_NAME` in the hub.
export const WEB_APP_META_NAME = "x-editor-web-app"

export function isHubWebApp(doc: Pick<Document, "querySelector"> | null = typeof document === "undefined" ? null : document): boolean {
  return doc?.querySelector(`meta[name="${WEB_APP_META_NAME}"][content="hub"]`) != null
}

// The hub address of a page that the hub served: the same host and port,
// with `wss:` for `https:`.
export function hubUrlForPage(location: { protocol: string; host: string }): string {
  return `${location.protocol === "https:" ? "wss:" : "ws:"}//${location.host}`
}

// The machine name of the rows that this page uploads. WHY the touch test:
// Safari on iPadOS names a Mac in its user agent by default, and an iPad is
// the one such device with more than one touch point.
export function webAppMachineName(userAgent: string, maxTouchPoints: number): string {
  if (/iPad/.test(userAgent) || (/Macintosh/.test(userAgent) && maxTouchPoints > 1)) return "iPad"
  if (/iPhone/.test(userAgent)) return "iPhone"
  if (/Android/.test(userAgent)) return "Android"
  return "Web app"
}

export interface WebAppMode {
  hubUrl: string
  machineName: string
}

// Runs before the first sync client exists. It stores the hub address
// under the key that every sync client reads (`@x-editor/sync`,
// `readHubUrl`), so the document index, the Files list, each document,
// and the offline copy use the hub of this page. It also puts the Files
// bridge of the hub on `window`, where `getHostFilesBridge` reads it.
export function setUpWebAppMode(): WebAppMode | null {
  if (typeof window === "undefined" || !isHubWebApp()) return null
  const hubUrl = hubUrlForPage(window.location)
  try {
    if (window.localStorage.getItem(HUB_URL_STORAGE_KEY) !== hubUrl) window.localStorage.setItem(HUB_URL_STORAGE_KEY, hubUrl)
  } catch (error) {
    console.error(`[x-editor] the web app could not store the hub address: ${error instanceof Error ? error.message : String(error)}`)
  }
  const machineName = webAppMachineName(navigator.userAgent, navigator.maxTouchPoints ?? 0)
  window.xEditorHostFiles = createHubFilesBridge({ origin: window.location.origin, machineName })
  registerServiceWorker()
  return { hubUrl, machineName }
}

// WHY a warning and no alert for a failed registration: with no hub, the
// browser cannot fetch the worker script, and the worker that the app
// installed before still serves the shell. Nothing is wrong for the user.
function registerServiceWorker(): void {
  if (!("serviceWorker" in navigator)) {
    console.warn("[x-editor] this browser has no service worker, so the web app needs the hub to start.")
    return
  }
  navigator.serviceWorker.register("./sw.js", { scope: "./" }).then(
    (registration) => {
      console.info(`[x-editor] the service worker of the web app is registered for ${registration.scope}`)
    },
    (error: unknown) => {
      console.warn(`[x-editor] the service worker of the web app did not register: ${error instanceof Error ? error.message : String(error)}`)
    },
  )
}
