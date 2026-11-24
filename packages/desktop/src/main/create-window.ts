import path from "node:path"
import { describeError } from "@x-editor/hub"
import { app, BrowserWindow, session, shell } from "electron"
import { keepExternalLink, presentMainWindow } from "./background-electron"
import { isAllowedNavigationTarget, isSafeExternalUrl, type AppPageLocation } from "./navigation-policy"
import type { InitialWindowBounds } from "./window-bounds"
import { windowIconPath } from "./window-icon"

const DEV_SERVER_URL = "http://localhost:5173"

// The page background before any document theme applies: the `:root`
// value of `--x-bg-color` in `packages/editor/src/style.css`. The window
// shows this colour only if the page has not painted yet, for example
// during a resize.
const WINDOW_BACKGROUND_COLOR = "#ffffff"

// Allows the app's own local bundle plus the LAN WebSocket hub (ADR
// Decision 3), and nothing else. `ws:` and `wss:` cover both a plain LAN
// hub and a future TLS-fronted one. No remote script, style, or image
// source is allowed, so a compromised dependency cannot phone home
// through the renderer. `http:` stays out on purpose: the hub's room
// delete runs in the main process instead (round 19, L1), and
// `./hub-room-delete.ts` records why. Unit 26B: `x-editor-file:` is the
// scheme of the inline Drive images, which the main process serves
// (`./drive-files/drive-file-scheme.ts`). No Drive address is allowed: the
// page never loads a Drive image itself.
const CONTENT_SECURITY_POLICY = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: x-editor-file: x-editor-image:",
  "font-src 'self' data:",
  "connect-src 'self' ws: wss:",
].join("; ")

function resolveEditorIndexHtml(): string {
  if (app.isPackaged) {
    // `package.json`'s `build.extraResources` copies
    // `packages/editor/dist` into the packaged app's `resources/editor`
    // folder under this exact name. See that file for the copy rule.
    return path.join(process.resourcesPath, "editor", "index.html")
  }
  // Unpackaged (`pnpm --filter @x-editor/desktop start`): walk up from
  // the compiled `dist/main/` back to `packages/`, then into the
  // editor's own build output. `pnpm build` (editor) must run first.
  return path.join(__dirname, "..", "..", "..", "editor", "dist", "index.html")
}

// Unit 26C-1: the folder of the built editor, which the TLS listener of the
// iPad web app serves.
export function resolveEditorDir(): string {
  return path.dirname(resolveEditorIndexHtml())
}

// Where the editor page of the window lives. Unit 26B-fix, F10: the IPC
// handlers of the Files table use the same answer to check the sender.
export function resolveAppPage(): AppPageLocation {
  return process.env["X_EDITOR_DEV"] === "1" ? { kind: "dev-server", origin: DEV_SERVER_URL } : { kind: "file", indexHtmlPath: resolveEditorIndexHtml() }
}

// Opens a link in the operating system's own handler, but only for a URL
// that `isSafeExternalUrl` allows. Every other URL is refused with a log
// line. A failed open is logged too, never dropped.
export function openExternalIfSafe(url: string): void {
  if (!isSafeExternalUrl(url)) {
    console.warn(`[desktop] refused to open ${JSON.stringify(url)}. Only http, https, and mailto links open outside the app.`)
    return
  }
  // Unit 34F: a background test run opens no other app in front.
  if (keepExternalLink(url)) return
  shell.openExternal(url).catch((error: unknown) => {
    console.error(`[desktop] failed to open ${JSON.stringify(url)}: ${describeError(error)}`)
  })
}

// Unit 24A, D1: `bounds` comes from `resolveInitialWindowBounds`
// (`./window-bounds.ts`). With no `x` and `y`, Electron centers the window.
export function createMainWindow(bounds: InitialWindowBounds): BrowserWindow {
  const preloadPath = path.join(__dirname, "..", "preload", "index.js")
  const iconPath = windowIconPath(process.platform, __dirname)

  const window = new BrowserWindow({
    ...bounds,
    ...(iconPath === null ? {} : { icon: iconPath }),
    // WHY hidden at first: a window that shows before its page paints
    // flashes an empty frame. `ready-to-show` below shows it after the
    // first paint, as the Electron `BrowserWindow` documentation advises.
    show: false,
    backgroundColor: WINDOW_BACKGROUND_COLOR,
    webPreferences: {
      preload: preloadPath,
      // WHY: keeps the renderer's JavaScript world separate from the
      // preload script's own scope. With this off, a page script could
      // reach the preload's privileged objects directly, defeating the
      // whole point of a narrow bridge API below.
      contextIsolation: true,
      // WHY: the renderer loads the editor bundle and, in dev mode, a
      // Vite dev server response. Neither must ever call `require` or
      // touch a Node global. Every privileged action this app needs
      // goes through the named preload functions instead.
      nodeIntegration: false,
      // WHY: runs the renderer process under Chromium's OS-level
      // sandbox, the same one a normal Chrome tab runs under. A
      // renderer exploit stays contained to that sandbox instead of
      // reaching the file system directly.
      sandbox: true,
    },
  })

  // WHY this listener exists: a sandboxed preload script that throws
  // during its own load fails SILENTLY from the renderer's point of
  // view. `window.xEditorHostClipboard` and `window.xEditorHostDiscovery`
  // simply stay `undefined`, and `copy-text.ts`'s tier 1 falls through to
  // tier 2 with no error anywhere a normal console check would catch. A
  // real Electron launch caught exactly this failure once already (see
  // `../preload/index.ts`'s own WHY comment), so this stays as a
  // permanent, cheap backstop against a repeat.
  window.webContents.on("preload-error", (_event, preloadScriptPath, error) => {
    console.error(`[desktop] preload script failed to load: ${preloadScriptPath}: ${describeError(error)}`)
  })

  // Unit 34F: both shows go through `presentMainWindow`, the one rule of the
  // test switch (`./background-electron.ts`). A real start still calls
  // `window.show()` here and asks for no focus.
  window.once("ready-to-show", () => presentMainWindow(window, { reason: "ready-to-show", focus: false, restore: false }))
  // WHY this second path: when the page fails to load, for example a
  // missing editor build, the window must still appear. A window that
  // never shows looks like an app that did not start at all.
  window.webContents.once("did-fail-load", () => {
    if (!window.isDestroyed() && !window.isVisible()) presentMainWindow(window, { reason: "load-failed", focus: false, restore: false })
  })

  const appPage = resolveAppPage()

  session.defaultSession.webRequest.onHeadersReceived((details, callback) => {
    callback({
      responseHeaders: {
        ...details.responseHeaders,
        "Content-Security-Policy": [CONTENT_SECURITY_POLICY],
      },
    })
  })

  // WHY: blocks the renderer from navigating itself to an external site,
  // for example a link inside a Markdown document rendered as a page
  // navigation instead of a normal anchor click. Only the app's own page
  // (the dev server, or the one editor `index.html` of the bundle) can
  // load in this window. `./navigation-policy.ts` holds the rules.
  window.webContents.on("will-navigate", (event, url) => {
    if (!isAllowedNavigationTarget(url, appPage)) {
      event.preventDefault()
      openExternalIfSafe(url)
    }
  })

  // WHY: covers `target="_blank"` links and `window.open()`, the other
  // way a page can try to open a URL. Every such request is denied
  // inside Electron and handed to the operating system's own browser
  // instead, so an external link never gets a privileged BrowserWindow
  // of its own. Round 18: the same `isSafeExternalUrl` filter applies
  // here as in `will-navigate`, so neither path hands a `file://` URL to
  // the operating system.
  window.webContents.setWindowOpenHandler(({ url }) => {
    openExternalIfSafe(url)
    return { action: "deny" }
  })

  // WHY this flag exists: `packages/editor/src/diagnostics/diagnostics-
  // panel.ts` mounts only behind `?diagnostics=1` and exposes a "Test
  // clipboard" button `scripts/verify-desktop.mjs` drives to read back
  // the tier `copyText()` used. A normal user launch never sets this, so
  // the panel stays out of the way during everyday use.
  const wantsDiagnostics = process.env["X_EDITOR_DIAGNOSTICS"] === "1"

  // WHY a rejection handler on each load: `loadURL` and `loadFile` reject
  // when the page does not load, for example a missing editor build or a
  // dev server that is not running. With no handler, the rejection had no
  // message anywhere. The `did-fail-load` handler above still shows the
  // window, and this line names the reason in the main process log.
  if (process.env["X_EDITOR_DEV"] === "1") {
    const url = wantsDiagnostics ? `${DEV_SERVER_URL}/?diagnostics=1` : DEV_SERVER_URL
    window.loadURL(url).catch((error: unknown) => {
      console.error(`[desktop] the window did not load ${url}: ${describeError(error)}`)
    })
  } else {
    const query = wantsDiagnostics ? { diagnostics: "1" } : undefined
    const indexHtmlPath = resolveEditorIndexHtml()
    window.loadFile(indexHtmlPath, { query }).catch((error: unknown) => {
      console.error(`[desktop] the window did not load ${indexHtmlPath}: ${describeError(error)}`)
    })
  }

  return window
}
