// Unit 35A: the bridge of the desktop app for dropped images, links to
// dropped files, and the menu item "Show images". The shape must match
// `xEditorHostImages` in `packages/desktop/src/preload/index.ts`. The bridge
// is optional: the web app and the iPad have none, and every feature that
// needs it stays off there.

export type ImportImageAnswer = { ok: true; name: string; src: string } | { ok: false; message: string }
export type OpenFileAnswer = { ok: true } | { ok: false; message: string }

export interface HostImagesBridge {
  importImage(name: string, bytes: ArrayBuffer): Promise<unknown>
  useHub(hubUrl: string | null): Promise<unknown>
  syncNow(): Promise<unknown>
  setShown(shown: boolean): Promise<unknown>
  onToggleShown(callback: () => void): () => void
  pathForFile(file: File): string
  openFile(path: string): Promise<unknown>
  // Unit 35C: the paths of the pictures that the open documents show from the
  // folders of the sync folder, the folder of the .md file of a document, and
  // the change of a picture file. See `picture-context.ts`.
  setPictureReferences(keys: string[]): Promise<unknown>
  documentFolder(documentId: string): Promise<unknown>
  onPictureChanged(callback: (change: unknown) => void): () => void
}

declare global {
  interface Window {
    xEditorHostImages?: HostImagesBridge
  }
}

export function getHostImagesBridge(): HostImagesBridge | undefined {
  return typeof window === "undefined" ? undefined : window.xEditorHostImages
}

export function readImportAnswer(value: unknown): ImportImageAnswer {
  const record = value as { ok?: unknown; name?: unknown; src?: unknown; message?: unknown } | null
  if (record && record.ok === true && typeof record.name === "string" && typeof record.src === "string") {
    return { ok: true, name: record.name, src: record.src }
  }
  return { ok: false, message: typeof record?.message === "string" && record.message !== "" ? record.message : "x-editor could not add the image." }
}

export function readOpenAnswer(value: unknown): OpenFileAnswer {
  const record = value as { ok?: unknown; message?: unknown } | null
  if (record && record.ok === true) return { ok: true }
  return { ok: false, message: typeof record?.message === "string" && record.message !== "" ? record.message : "x-editor could not open this file." }
}
