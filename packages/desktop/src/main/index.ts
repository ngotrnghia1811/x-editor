import path from "node:path"
import { DEFAULT_HUB_PORT, describeError } from "@x-editor/hub"
import { app, BrowserWindow, clipboard, ipcMain } from "electron"
import { createMainWindow } from "./create-window"
import type { DiscoveredHub } from "./discovery-packet"
import { startHubDiscoveryListener, type HubDiscoveryListener } from "./hub-discovery"
import { deleteRoomFromMain } from "./hub-room-delete"
import { loadHubSettings, saveHubSettings } from "./hub-settings"
import { InProcessHubController, type HubToggleState } from "./in-process-hub"
import {
  IPC_CLIPBOARD_WRITE_TEXT,
  IPC_DISCOVERY_HUBS_CHANGED,
  IPC_DISCOVERY_LIST_HUBS,
  IPC_HUB_DELETE_ROOM,
  IPC_HUB_GET_STATE,
  IPC_HUB_SET_ENABLED,
  IPC_HUB_STATE_CHANGED,
} from "../shared/ipc-channels"

let mainWindow: BrowserWindow | null = null
let discovery: HubDiscoveryListener | null = null
const hubController = new InProcessHubController()

// WHY this reads from Electron's own `clipboard` module in the MAIN
// process, not a renderer-side call: section 2.5 of the brief requires
// the native host bridge specifically (tier 1 of `copy-text.ts`'s three
// tiers), a different path from `navigator.clipboard` (tier 2, already
// shipping) that stays correct even where tier 2 is unavailable or
// silently fails.
ipcMain.handle(IPC_CLIPBOARD_WRITE_TEXT, (_event, text: unknown): boolean => {
  if (typeof text !== "string") return false
  clipboard.writeText(text)
  return true
})

ipcMain.handle(IPC_DISCOVERY_LIST_HUBS, (): DiscoveredHub[] => {
  return discovery?.list() ?? []
})

// Round 19, L1: the renderer's document delete reaches the hub through
// here. `deleteRoomFromMain` checks both values and never throws.
ipcMain.handle(IPC_HUB_DELETE_ROOM, (_event, hubUrl: unknown, room: unknown): Promise<boolean> => {
  return deleteRoomFromMain(hubUrl, room)
})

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

function broadcastHubState(state: HubToggleState): void {
  mainWindow?.webContents.send(IPC_HUB_STATE_CHANGED, state)
}

ipcMain.handle(IPC_HUB_GET_STATE, (): HubToggleState => hubController.getState())

ipcMain.handle(IPC_HUB_SET_ENABLED, async (_event, enabled: unknown): Promise<HubToggleState> => {
  if (typeof enabled !== "boolean") return hubController.getState()

  const state = enabled
    ? await hubController.start({ port: resolveHubPort(), dataDir: resolveHubDataDir() })
    : await hubController.stop()

  // Persists what actually happened, not the user's raw click: a start
  // that failed (for example the port is already in use) saves
  // `actAsHub: false`, per section 2.3 of the brief, "leave the toggle
  // off," so a later launch never retries a port this machine could not
  // bind.
  saveHubSettings(app.getPath("userData"), { actAsHub: state.enabled })
  broadcastHubState(state)
  return state
})

function createWindow(): void {
  mainWindow = createMainWindow()
  const window = mainWindow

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

void app.whenReady().then(() => {
  createWindow()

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
    hubController.start({ port: resolveHubPort(), dataDir: resolveHubDataDir() }).then(
      (state) => {
        // A failed auto-start (for example a separate `pnpm hub` process
        // already holds this machine's default port) must not keep
        // retrying silently on every future launch: persist the real
        // outcome, matching the manual-toggle handler's own rule above.
        if (!state.enabled) saveHubSettings(app.getPath("userData"), { actAsHub: false })
        broadcastHubState(state)
      },
      (error: unknown) => {
        // Round 19, L3: `start()` resolves for a busy port, but it rejects
        // for every other start failure (`in-process-hub.ts`, `#startNow`),
        // for example `EACCES` on a port below 1024. That rejection had no
        // handler. `describeError`, never the raw error object, for the
        // reason in `@x-editor/hub`'s `error-message.ts`.
        console.error(`[desktop] the hub did not start at launch: ${describeError(error)}`)
      }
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
let isQuittingHub = false
app.on("before-quit", (event) => {
  if (isQuittingHub || !hubController.getState().enabled) return
  event.preventDefault()
  isQuittingHub = true
  void hubController.stop().finally(() => app.quit())
})
