// Unit 28D, D3: the Markdown files that the desktop app opens from Finder or
// from the file manager. The main process reads each file
// (`packages/desktop/src/main/opened-file.ts`) and sends the name, the text,
// and two hashes. The page never gets the path. The shape must match
// `window.xEditorHostOpenFile` in `packages/desktop/src/preload/index.ts`.
// In a browser tab and in the iPad web app the bridge is `undefined`.

export interface HostOpenedFile {
  name: string
  text: string
  contentHash: string
  pathKey: string
}

export type HostOpenFileMessage = { ok: true; file: HostOpenedFile } | { ok: false; name: string; message: string }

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
  if (typeof value !== "object" || value === null) return null
  const record = value as Record<string, unknown>
  if (record["ok"] === false) {
    return typeof record["name"] === "string" && typeof record["message"] === "string" ? { ok: false, name: record["name"], message: record["message"] } : null
  }
  const file = record["file"] as Record<string, unknown> | undefined
  if (record["ok"] !== true || typeof file !== "object" || file === null) return null
  const { name, text, contentHash, pathKey } = file
  if (typeof name !== "string" || typeof text !== "string" || typeof contentHash !== "string" || typeof pathKey !== "string") return null
  if (!/^[0-9a-f]{64}$/.test(contentHash) || !/^[0-9a-f]{64}$/.test(pathKey)) return null
  return { ok: true, file: { name, text, contentHash, pathKey } }
}
