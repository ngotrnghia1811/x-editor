import path from "node:path"
import { DEFAULT_HUB_PORT, describeError } from "@x-editor/hub"
import { app, BrowserWindow, clipboard, ipcMain, Menu, screen } from "electron"
import { buildAppMenuTemplate } from "./app-menu"
import { presentMainWindow, startBackgroundMode } from "./background-electron"
import { writeClipboardText } from "./clipboard-write"
import { createMainWindow, resolveEditorDir } from "./create-window"
import { registerDriveFileScheme, startDriveFiles } from "./drive-files/drive-files-electron"
import type { DriveFilesService } from "./drive-files/drive-files-service"
import type { DiscoveredHub } from "./discovery-packet"
import { startHubDiscoveryListener, type HubDiscoveryListener } from "./hub-discovery"
import { resolveHubAutoStart, type HubAutoStartOutcome } from "./hub-auto-start"
import { deleteRoomFromMain, type HubStatusAnswer } from "./hub-room-delete"
import { listTrashFromMain, restoreTrashFromMain, type HubJsonAnswer } from "./hub-trash"
import { listVersionsFromMain, readVersionFromMain, saveVersionFromMain } from "./hub-versions"
import {
  listVisualIssuesFromMain,
  readVisualIssuePictureFromMain,
  resolveVisualIssueFromMain,
  sendVisualIssueFromMain,
} from "./hub-visual-issues"
import { loadHubSettings, saveHubSettings } from "./hub-settings"
import { InProcessHubController, type HubToggleState, type StartInProcessHubOptions } from "./in-process-hub"
import { createHubFileRoutes } from "./web-app/hub-file-routes"
import { DEFAULT_WEB_APP_PORT, WEB_APP_TLS_FOLDER_NAME } from "./web-app/web-app-tls"
import { boundsToSave, canSetWindowPosition, loadWindowBounds, resolveInitialWindowBounds, saveWindowBounds } from "./window-bounds"
import { startOpenFileHandling } from "./open-file-electron"
import { startOpenedLink, type OpenedLink } from "./opened-link/opened-electron"
import { startHtmlExport } from "./html-export-electron"
import { startPdfExport } from "./print-electron"
import { startSpelling } from "./spelling-electron"
import { startFolderLink, type FolderLink } from "./folder-link/folder-link-electron"
import { startImages } from "./images/images-electron"
import { handleTrusted } from "./trusted-ipc"
import {
  IPC_CLIPBOARD_READ_TEXT,
  IPC_CLIPBOARD_WRITE_TEXT,
  IPC_DISCOVERY_HUBS_CHANGED,
  IPC_DISCOVERY_LIST_HUBS,
  IPC_HUB_DELETE_ROOM,
  IPC_HUB_GET_STATE,
  IPC_HUB_LIST_TRASH,
  IPC_HUB_RESTORE_TRASH,
  IPC_HUB_LIST_VERSIONS,
  IPC_HUB_READ_VERSION,
  IPC_HUB_SAVE_VERSION,
  IPC_HUB_LIST_VISUAL_ISSUES,
  IPC_HUB_READ_VISUAL_ISSUE_PICTURE,
  IPC_HUB_RESOLVE_VISUAL_ISSUE,
  IPC_HUB_SEND_VISUAL_ISSUE,
  IPC_HUB_SET_ENABLED,
  IPC_HUB_STATE_CHANGED,
  IPC_MENU_EXPORT_PDF,
  IPC_MENU_TOGGLE_IMAGES,
  IPC_MENU_OPEN_SETTINGS,
} from "../shared/ipc-channels"

let mainWindow: BrowserWindow | null = null

// Unit 34F: the test switch `X_EDITOR_TEST_BACKGROUND=1` of the desktop
// checks. First, before the single-instance lock, so a second start that
// quits at once never shows a Dock icon. A real start does nothing here.
startBackgroundMode()

// Unit 28D, D3: one app per user data folder. A second start, for example
// a double-click on a Markdown file in the file manager of Ubuntu while the
// app runs, gives its command line to the first app (`second-instance`
// below) and quits. Chromium keys the lock on the user data folder, so a
// start with another `--user-data-dir` (`pnpm verify-desktop`, and the
// launch check of `pnpm install-fleet`) gets a lock of its own and runs
// next to the real app.
const hasSingleInstanceLock = app.requestSingleInstanceLock()
if (!hasSingleInstanceLock) app.quit()

// Unit 28D, D3: the Markdown files that the system asks the app to open.
// Before `ready`, because macOS sends the `open-file` event of the file
// that started the app before `ready`.
//
// Unit 35B: each file goes to the Opened service, which starts at `ready`.
// A file that arrives earlier waits for it.
let resolveOpenedLink: (link: OpenedLink) => void = () => undefined
const openedLinkReady = new Promise<OpenedLink>((resolve) => {
  resolveOpenedLink = resolve
})
const openFiles = startOpenFileHandling({
  getWindow: () => mainWindow,
  showWindow: () => showMainWindow(),
  open: async (filePath) => (await openedLinkReady).open(filePath),
})

// Shows the window and gives it the focus, or makes a window when none
// exists (macOS keeps the app running with no window). Unit 34F: the calls
// go through `presentMainWindow`, which keeps the focus away in a test run.
function showMainWindow(): void {
  if (!hasSingleInstanceLock || !app.isReady()) return
  const window = mainWindow
  if (window === null || window.isDestroyed()) {
    createWindow()
    return
  }
  presentMainWindow(window, { reason: "show-main-window", focus: true, restore: true })
}

app.on("second-instance", (_event, argv, workingDirectory) => {
  showMainWindow()
  openFiles.openFromArgv(argv, workingDirectory)
})

// Unit 26B: the scheme of the inline Drive images. Electron accepts the
// registration only before `app` is ready.
registerDriveFileScheme()

let discovery: HubDiscoveryListener | null = null
const hubController = new InProcessHubController()
// Round 20, C1 item 6: the state of a failed hub start at launch. The
// panel shows it in place of the controller state until the user uses the
// toggle. WHY here and not in the controller: the controller state is
// "off, no error" after a rejected start, and that hid the failure.
let launchFailureState: HubToggleState | null = null

// WHY this reads from Electron's own `clipboard` module in the MAIN
// process, not a renderer-side call: section 2.5 of the brief requires
// the native host bridge specifically (tier 1 of `copy-text.ts`'s three
// tiers), a different path from `navigator.clipboard` (tier 2, already
// shipping) that stays correct even where tier 2 is unavailable or
// silently fails.
// `writeClipboardText` waits for the write, because Electron 44 returns a
// Promise from `clipboard.writeText`, and it answers `false` for a failure.
ipcMain.handle(IPC_CLIPBOARD_WRITE_TEXT, (_event, text: unknown): Promise<boolean> => {
  return writeClipboardText(text, (value) => clipboard.writeText(value))
})

// Round 22, paste as plain text. WHY the main process: a browser asks for
// permission before `navigator.clipboard.readText` runs, and the Electron
// renderer has no such prompt to answer. `readText` returns only the
// plain-text part of the clipboard, so the formatting never reaches the
// renderer.
ipcMain.handle(IPC_CLIPBOARD_READ_TEXT, async (): Promise<string> => await clipboard.readText())

ipcMain.handle(IPC_DISCOVERY_LIST_HUBS, (): DiscoveredHub[] => {
  return discovery?.list() ?? []
})

// Round 19, L1: the renderer's document delete reaches the hub through
// here. `deleteRoomFromMain` checks both values and never throws.
// Unit 25A: the answer is the HTTP status of the hub, or null.
ipcMain.handle(IPC_HUB_DELETE_ROOM, (_event, hubUrl: unknown, room: unknown, metadata: unknown): Promise<HubStatusAnswer | null> => {
  return deleteRoomFromMain(hubUrl, room, metadata)
})

// Unit 24B, S2: the trash list and the restore reach the hub through here.
// Both functions check their values and never throw.
ipcMain.handle(IPC_HUB_LIST_TRASH, (_event, hubUrl: unknown): Promise<HubJsonAnswer | null> => {
  return listTrashFromMain(hubUrl)
})
ipcMain.handle(IPC_HUB_RESTORE_TRASH, (_event, hubUrl: unknown, id: unknown): Promise<HubJsonAnswer | null> => {
  return restoreTrashFromMain(hubUrl, id)
})

// Unit 27B, S4: the version list, one version, and the save before a
// restore reach the hub through here. Each function checks its values and
// never throws.
ipcMain.handle(IPC_HUB_LIST_VERSIONS, (_event, hubUrl: unknown, room: unknown): Promise<HubJsonAnswer | null> => {
  return listVersionsFromMain(hubUrl, room)
})
ipcMain.handle(IPC_HUB_READ_VERSION, (_event, hubUrl: unknown, room: unknown, id: unknown): Promise<HubJsonAnswer | null> => {
  return readVersionFromMain(hubUrl, room, id)
})
ipcMain.handle(IPC_HUB_SAVE_VERSION, (_event, hubUrl: unknown, room: unknown): Promise<HubJsonAnswer | null> => {
  return saveVersionFromMain(hubUrl, room)
})

// Unit 34E: the visual issue reports reach the hub through here. A report
// holds a picture of the screen, so each handler answers the app page only
// (`handleTrusted`). Each function checks its values and never throws.
const VISUAL_ISSUE_REFUSED = "x-editor refused a visual issue request from a frame that is not the app page."
handleTrusted(IPC_HUB_LIST_VISUAL_ISSUES, () => mainWindow, VISUAL_ISSUE_REFUSED, (_event, hubUrl: unknown, status: unknown): Promise<HubJsonAnswer | null> => {
  return listVisualIssuesFromMain(hubUrl, status)
})
handleTrusted(IPC_HUB_SEND_VISUAL_ISSUE, () => mainWindow, VISUAL_ISSUE_REFUSED, (_event, hubUrl: unknown, report: unknown): Promise<HubJsonAnswer | null> => {
  return sendVisualIssueFromMain(hubUrl, report)
})
handleTrusted(
  IPC_HUB_RESOLVE_VISUAL_ISSUE,
  () => mainWindow,
  VISUAL_ISSUE_REFUSED,
  (_event, hubUrl: unknown, id: unknown, note: unknown): Promise<HubJsonAnswer | null> => resolveVisualIssueFromMain(hubUrl, id, note),
)
handleTrusted(
  IPC_HUB_READ_VISUAL_ISSUE_PICTURE,
  () => mainWindow,
  VISUAL_ISSUE_REFUSED,
  (_event, hubUrl: unknown, id: unknown): Promise<HubJsonAnswer | null> => readVisualIssuePictureFromMain(hubUrl, id),
)

// `X_EDITOR_HUB_PORT` and `X_EDITOR_HUB_DATA_DIR` reuse the exact env var
// names `packages/hub/src/hub-config.ts` and `data-dir.ts` already
// define for the standalone CLI hub, so `scripts/verify-desktop.mjs` can
// point this in-process hub at a safe, ephemeral test port and a
// temporary directory the same way it already does for the standalone
// test hub it spawns, with no code path unique to testing. A real user
// launch sets neither, so the toggle uses the same default port,
// `DEFAULT_HUB_PORT`, the standalone `pnpm hub` command uses.
function resolveHubPort(): number {
  const raw = process.env["X_EDITOR_HUB_PORT"]
  if (!raw) return DEFAULT_HUB_PORT
  const parsed = Number.parseInt(raw, 10)
  return Number.isNaN(parsed) ? DEFAULT_HUB_PORT : parsed
}

function resolveHubDataDir(): string {
  return process.env["X_EDITOR_HUB_DATA_DIR"] ?? path.join(app.getPath("userData"), "hub-data")
}

// Unit 26C-1: the port and the certificate folder of the iPad web app.
// `X_EDITOR_WEBAPP_PORT` and `X_EDITOR_WEBAPP_TLS_DIR` exist for
// `scripts/verify-desktop.mjs`, which uses a free port and a test
// certificate in a temporary folder. A real launch sets neither.
function resolveWebAppPort(): number {
  const parsed = Number.parseInt(process.env["X_EDITOR_WEBAPP_PORT"] ?? "", 10)
  return Number.isInteger(parsed) && parsed > 0 && parsed < 65536 ? parsed : DEFAULT_WEB_APP_PORT
}

function resolveWebAppTlsDir(): string {
  return process.env["X_EDITOR_WEBAPP_TLS_DIR"] ?? path.join(app.getPath("userData"), WEB_APP_TLS_FOLDER_NAME)
}

// Unit 26C-1: the Drive client of this machine serves the Files routes of
// the iPad web app. Set once `app` is ready.
let driveFilesReady: Promise<DriveFilesService> | null = null

function hubStartOptions(): StartInProcessHubOptions {
  return {
    port: resolveHubPort(),
    dataDir: resolveHubDataDir(),
    webApp: {
      port: resolveWebAppPort(),
      tlsDir: resolveWebAppTlsDir(),
      staticDir: resolveEditorDir(),
      routes: createHubFileRoutes({
        service: () => driveFilesReady ?? Promise.reject(new Error("File storage did not start yet.")),
        tmpDir: app.getPath("temp"),
      }),
    },
  }
}

function broadcastHubState(state: HubToggleState): void {
  mainWindow?.webContents.send(IPC_HUB_STATE_CHANGED, state)
}

ipcMain.handle(IPC_HUB_GET_STATE, (): HubToggleState => launchFailureState ?? hubController.getState())

ipcMain.handle(IPC_HUB_SET_ENABLED, async (_event, enabled: unknown): Promise<HubToggleState> => {
  if (typeof enabled !== "boolean") return launchFailureState ?? hubController.getState()
  // A click on the toggle replaces the launch failure with its own result.
  launchFailureState = null

  const state = enabled ? await hubController.start(hubStartOptions()) : await hubController.stop()

  // Persists what actually happened, not the user's raw click: a start
  // that failed (for example the port is already in use) saves
  // `actAsHub: false`, per section 2.3 of the brief, "leave the toggle
  // off," so a later launch never retries a port this machine could not
  // bind.
  saveHubSettings(app.getPath("userData"), { actAsHub: state.enabled })
  broadcastHubState(state)
  return state
})

// Unit 24A, D1: `false` on Wayland, where the app cannot place its window,
// so only the size is saved and restored there.
function windowPositionSettable(): boolean {
  return canSetWindowPosition({
    platform: process.platform,
    ozonePlatformSwitch: app.commandLine.getSwitchValue("ozone-platform"),
    env: process.env,
  })
}

function createWindow(): void {
  const positionSettable = windowPositionSettable()
  const userDataDir = app.getPath("userData")
  // The primary display first, the order that `resolveInitialWindowBounds`
  // expects.
  const primary = screen.getPrimaryDisplay()
  const workAreas = [primary, ...screen.getAllDisplays().filter((display) => display.id !== primary.id)].map((display) => display.workArea)
  mainWindow = createMainWindow(resolveInitialWindowBounds({ saved: loadWindowBounds(userDataDir), workAreas, positionSettable }))
  const window = mainWindow
  // Unit 28D: the page of this window asks for the opened files, and gets
  // the right-click menu.
  openFiles.watchWindow(window)
  spelling?.watchWindow(window)

  // WHY `close` and not `closed`: after `closed` the window is gone and has
  // no bounds to read. `app.quit()` closes the window first, so a quit
  // saves the bounds too. A failed save costs only the size and position,
  // so it logs and the close goes on.
  window.on("close", () => {
    try {
      saveWindowBounds(userDataDir, boundsToSave(window.getNormalBounds(), positionSettable))
    } catch (error) {
      console.error(`[desktop] could not save the window size and position: ${describeError(error)}`)
    }
  })

  discovery = startHubDiscoveryListener({
    onChange: (hubs) => {
      window.webContents.send(IPC_DISCOVERY_HUBS_CHANGED, hubs)
    },
  })

  window.on("closed", () => {
    discovery?.stop()
    discovery = null
    mainWindow = null
  })
}

// Unit 28D, D2: set once `app` is ready.
let spelling: ReturnType<typeof startSpelling> | null = null
let folderLink: FolderLink | null = null
let openedLink: OpenedLink | null = null

void app.whenReady().then(() => {
  // Unit 28D, D3: a second start quits at once and opens nothing.
  if (!hasSingleInstanceLock) return
  // Unit 26A: before the first window, so the window never shows the
  // default menu of Electron. `./app-menu.ts` holds the reasons.
  Menu.setApplicationMenu(
    Menu.buildFromTemplate(
      buildAppMenuTemplate(process.platform, app.name, {
        openSettings: () => {
          mainWindow?.webContents.send(IPC_MENU_OPEN_SETTINGS)
        },
        // Unit 28D, D4: the page runs the same command as the palette.
        exportPdf: () => {
          mainWindow?.webContents.send(IPC_MENU_EXPORT_PDF)
        },
        // Unit 35A: the View menu item "Show images". The page flips its
        // state and reports it back.
        toggleImages: () => {
          mainWindow?.webContents.send(IPC_MENU_TOGGLE_IMAGES)
        },
      })
    )
  )
  // Unit 28D: the PDF export and the spellchecker, before the first window.
  startPdfExport(() => mainWindow)
  startHtmlExport(() => mainWindow)
  spelling = startSpelling(() => mainWindow)
  // Unit 34C-1: the linked folder. Its IPC handlers register before the
  // window loads the page.
  folderLink = startFolderLink(() => mainWindow)
  // Unit 35A: the dropped images sit in the images folder of the linked
  // folder. The scheme and the channels start before the first window.
  const linkedFolder = folderLink
  startImages(() => mainWindow, () => linkedFolder.root(), linkedFolder)
  // Unit 35B: the Opened section. A file that the system gave before this
  // point waits for the service.
  openedLink = startOpenedLink(() => mainWindow, () => linkedFolder.root())
  resolveOpenedLink(openedLink)
  // Unit 26B: the desktop Drive client of the Files table. Its IPC handlers
  // register at once, before the window loads the page.
  driveFilesReady = startDriveFiles(() => mainWindow)
  driveFilesReady.catch((error: unknown) => {
    console.error(`[desktop] File storage did not start: ${describeError(error)}`)
  })
  createWindow()
  // Unit 28D, D3: the Markdown files in the command line of this start.
  openFiles.openFromArgv(process.argv, process.cwd())

  // WHY: standard macOS behavior. Clicking the dock icon after every
  // window closed must reopen a window instead of doing nothing, the
  // same as every other native macOS app.
  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })

  // Section 2.1 of the brief: the toggle "persists across restarts."
  // Only a setting saved as `actAsHub: true` on a PREVIOUS run reaches
  // this branch. `DEFAULT_HUB_SETTINGS` (`./hub-settings.ts`) is `false`,
  // so a fresh install never starts a hub nobody asked for.
  const settings = loadHubSettings(app.getPath("userData"))
  if (settings.actAsHub) {
    // Round 20, C1 item 6: a failed start at launch keeps the saved
    // `actAsHub: true` and shows the reason in the toggle error text.
    // `hub-auto-start.ts` holds the rule and its WHY.
    const showOutcome = (outcome: HubAutoStartOutcome): void => {
      const result = resolveHubAutoStart(outcome)
      if (result.failed) {
        launchFailureState = result.displayState
        console.error(`[desktop] ${result.displayState.error ?? "the hub did not start at launch"}`)
      }
      broadcastHubState(result.displayState)
    }
    hubController.start(hubStartOptions()).then(
      (state) => showOutcome({ kind: "resolved", state }),
      // Round 19, L3: `start()` rejects for every start failure except a
      // busy port, for example `EACCES` on a port below 1024.
      // `describeError`, never the raw error object, for the reason in
      // `@x-editor/hub`'s `error-message.ts`.
      (error: unknown) => showOutcome({ kind: "rejected", message: describeError(error) })
    )
  }
})

// WHY: on macOS the app stays running with no window open, the user can
// still reach it from the dock, matching every native macOS app's own
// convention (section 2.4.4 of the brief). On Linux, closing the last
// window is how a user quits a desktop app, so this ends the process
// there instead of leaving an invisible background process behind.
app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit()
})

// Section 2.3 of the brief: "When the application quits, stop the hub
// cleanly... Call it and await it." `app.quit()` (called directly above,
// or by the user through Cmd+Q or the dock menu) always fires
// `before-quit` first, so this one handler covers both paths with no
// duplicate logic. `close()` is `async`, so this defers the real exit
// with `event.preventDefault()` until that promise settles, then calls
// `app.quit()` again, which this time finds `hubController`'s own state
// already off and lets the quit proceed.
//
// Unit 34C-1: the same handler first gives the page up to
// `QUIT_FLUSH_LIMIT_MS` to send the last texts to the linked folder, so the
// files hold the last typing. The flush runs once, then the hub stops.
let isQuittingHub = false
let folderFlushed = false
app.on("before-quit", (event) => {
  if (!folderFlushed && (folderLink || openedLink)) {
    event.preventDefault()
    folderFlushed = true
    // Unit 35B: the Opened section flushes at the same time, so the quit
    // waits for the longer of the two, not for their sum.
    void Promise.all([folderLink?.flushForQuit(), openedLink?.flushForQuit()]).finally(() => app.quit())
    return
  }
  if (isQuittingHub || !hubController.getState().enabled) return
  event.preventDefault()
  isQuittingHub = true
  void hubController.stop().finally(() => app.quit())
})
