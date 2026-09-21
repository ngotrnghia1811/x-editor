import { contextBridge, ipcRenderer, type IpcRendererEvent } from "electron"
import type { DiscoveredHub } from "../main/discovery-packet"

// WHY these three are literal strings, not an import from
// `../shared/ipc-channels.ts`: a sandboxed preload script (this app sets
// `sandbox: true`) runs inside Electron's restricted preload environment,
// whose own `require` loads Electron modules and a small allow-listed
// set of Node built-ins only. A real launch proved this the hard way:
// `require("../shared/ipc-channels")` here threw "module not found" at
// preload time, silently leaving `window.xEditorHostClipboard` and
// `window.xEditorHostDiscovery` both `undefined`, with `copy-text.ts`'s
// tier 1 falling through to tier 2 with no error anywhere. These 3
// values must stay byte-for-byte identical to `../shared/ipc-
// channels.ts`, which the main process (never sandboxed) still imports
// normally.
const IPC_CLIPBOARD_WRITE_TEXT = "clipboard:write-text"
const IPC_DISCOVERY_LIST_HUBS = "discovery:list-hubs"
const IPC_DISCOVERY_HUBS_CHANGED = "discovery:hubs-changed"

// WHY narrow, named functions only, never `ipcRenderer` itself: exposing
// `ipcRenderer` directly would let renderer code send or listen on ANY
// channel, including ones a future main-process feature adds with no
// renderer-facing contract in mind. Each function below does exactly one
// thing, and the two shapes below must match
// `packages/editor/src/clipboard/host-clipboard-bridge.ts` and
// `packages/editor/src/collab/host-discovery-bridge.ts` exactly. They are
// not imported from there because the desktop package carries no runtime
// dependency on the editor package. Keep the two shapes in sync by hand.

contextBridge.exposeInMainWorld("xEditorHostClipboard", {
  writeText: (text: string): Promise<boolean> => ipcRenderer.invoke(IPC_CLIPBOARD_WRITE_TEXT, text),
})

contextBridge.exposeInMainWorld("xEditorHostDiscovery", {
  listDiscoveredHubs: (): Promise<DiscoveredHub[]> => ipcRenderer.invoke(IPC_DISCOVERY_LIST_HUBS),
  onDiscoveredHubsChanged: (callback: (hubs: DiscoveredHub[]) => void): (() => void) => {
    const listener = (_event: IpcRendererEvent, hubs: DiscoveredHub[]): void => callback(hubs)
    ipcRenderer.on(IPC_DISCOVERY_HUBS_CHANGED, listener)
    return (): void => {
      ipcRenderer.removeListener(IPC_DISCOVERY_HUBS_CHANGED, listener)
    }
  },
})
