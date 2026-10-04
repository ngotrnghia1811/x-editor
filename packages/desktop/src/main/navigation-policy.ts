import path from "node:path"
import { fileURLToPath } from "node:url"

// Deliberately independent of `electron`, like `in-process-hub.ts`, so
// `tests/navigation-policy.test.ts` runs these rules under plain Node.

// Where this window's own editor page lives: the Vite dev server in
// development (`X_EDITOR_DEV=1`), or the built `index.html` on disk.
export type AppPageLocation = { kind: "dev-server"; origin: string } | { kind: "file"; indexHtmlPath: string }

function parseUrl(url: string): URL | null {
  try {
    return new URL(url)
  } catch {
    return null
  }
}

// Returns `true` only for the app's own editor page. Round 18 audit minor
// fix: the old check accepted every `file://` URL. A link inside a synced
// document can then load any local HTML file into this window, next to
// the privileged preload bridges. The check now compares the resolved
// file path with the one editor `index.html`. `fileURLToPath` reads the
// path part of the URL only, so a query string (`?room=`) or a hash does
// not change the result.
export function isAllowedNavigationTarget(url: string, appPage: AppPageLocation): boolean {
  const parsed = parseUrl(url)
  if (!parsed) return false

  if (appPage.kind === "dev-server") {
    // WHY `origin` equality and not a string prefix: the prefix
    // `http://localhost:5173` also matches `http://localhost:51730`.
    return parsed.origin === appPage.origin
  }

  if (parsed.protocol !== "file:") return false
  let targetPath: string
  try {
    // Throws for a `file://` URL with a host name, which this app never loads.
    targetPath = fileURLToPath(parsed)
  } catch {
    return false
  }
  return path.resolve(targetPath) === path.resolve(appPage.indexHtmlPath)
}

// Unit 26B-fix, F10: the facts of the frame that sent an IPC call, read
// from `event.senderFrame` in the main process.
export interface IpcSenderFacts {
  frameUrl: string | null
  // The sender is the web contents of the main window.
  isMainWindow: boolean
  // The sender frame is the top frame of that window.
  isMainFrame: boolean
}

// Returns `true` only for the top frame of the main window while it shows
// the app page, the same rule as `isAllowedNavigationTarget`. WHY: the
// Files channels can log in, upload a file from the disk, and download a
// file. A child frame, another window, or another page must not reach
// them, even with the preload script.
export function isTrustedIpcSender(sender: IpcSenderFacts, appPage: AppPageLocation): boolean {
  return sender.isMainWindow && sender.isMainFrame && sender.frameUrl !== null && isAllowedNavigationTarget(sender.frameUrl, appPage)
}

// Returns `true` for a URL that the app can hand to the operating system,
// which opens it outside the app.
// WHY only these three schemes: `shell.openExternal` hands a `file://` URL
// or a custom scheme to the operating system, which can start a local
// program. A link in a synced document comes from another machine, so it
// must not start a program on this one.
export function isSafeExternalUrl(url: string): boolean {
  const parsed = parseUrl(url)
  if (!parsed) return false
  return parsed.protocol === "http:" || parsed.protocol === "https:" || parsed.protocol === "mailto:"
}
