import { readOpenedEntryMessage, type OpenedEntryMessage } from "../opened/host-opened-bridge"

// Unit 28D, D3 and Unit 35B: the Markdown files that the desktop app opens
// from Finder or from the file manager. The main process registers each file
// in the Opened section (`packages/desktop/src/main/opened-link/`) and sends
// the id, the kind, and the name of the entry. The page never gets the path
// or the text here. It reads the text with the Opened bridge
// (`opened/host-opened-bridge.ts`). The shape must match
// `window.xEditorHostOpenFile` in `packages/desktop/src/preload/index.ts`.
// In a browser tab and in the iPad web app the bridge is `undefined`.

export type HostOpenFileMessage = OpenedEntryMessage

export interface HostOpenFileBridge {
  // Returns the unsubscribe function. The main process sends the files that
  // wait as soon as the listener exists.
  onOpenFile: (callback: (message: unknown) => void) => () => void
}

declare global {
  interface Window {
    xEditorHostOpenFile?: HostOpenFileBridge
  }
}

export function getHostOpenFileBridge(): HostOpenFileBridge | undefined {
  return window.xEditorHostOpenFile
}

// WHY a check of each field: the page trusts no value that crosses the
// bridge, the same as the main process.
export function readHostOpenFileMessage(value: unknown): HostOpenFileMessage | null {
  return readOpenedEntryMessage(value)
}
