import { app, BrowserWindow, clipboard, ipcMain } from "electron"
import { createMainWindow } from "./create-window"
import type { DiscoveredHub } from "./discovery-packet"
import { startHubDiscoveryListener, type HubDiscoveryListener } from "./hub-discovery"
import { IPC_CLIPBOARD_WRITE_TEXT, IPC_DISCOVERY_HUBS_CHANGED, IPC_DISCOVERY_LIST_HUBS } from "../shared/ipc-channels"

let mainWindow: BrowserWindow | null = null
let discovery: HubDiscoveryListener | null = null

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
})

// WHY: on macOS the app stays running with no window open, the user can
// still reach it from the dock, matching every native macOS app's own
// convention (section 2.4.4 of the brief). On Linux, closing the last
// window is how a user quits a desktop app, so this ends the process
// there instead of leaving an invisible background process behind.
app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit()
})
