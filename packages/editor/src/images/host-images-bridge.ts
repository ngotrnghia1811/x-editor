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
  // Unit 36B (Q-A 24.6): the actions of the image menu. The key is the path of
  // a file inside the sync folder (`picture-context.ts`, `keyFor`). The main
  // process checks every key and every size. The members are optional, so a
  // test fake of an older shape still fits.
  readImage?(key: string): Promise<unknown>
  copyImage?(bytes: ArrayBuffer): Promise<unknown>
  showImage?(key: string): Promise<unknown>
  replaceImage?(): Promise<unknown>
  cropImage?(key: string, bytes: ArrayBuffer): Promise<unknown>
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

// ---- Unit 36B: the answers of the image menu -------------------------------

export type ReadImageAnswer = { ok: true; bytes: ArrayBuffer; type: string } | { ok: false; message: string }
export type ActionAnswer = { ok: true } | { ok: false; message: string }
export type ReplaceImageAnswer = { ok: true; name: string; src: string } | { ok: false; cancelled: boolean; message: string }
export type CropImageAnswer = { ok: true; name: string; src: string | null } | { ok: false; message: string }

function messageOf(record: { message?: unknown } | null, fallback: string): string {
  return typeof record?.message === "string" && record.message !== "" ? record.message : fallback
}

function bufferOf(value: unknown): ArrayBuffer | null {
  if (value instanceof ArrayBuffer) return value
  if (ArrayBuffer.isView(value)) return value.buffer.slice(value.byteOffset, value.byteOffset + value.byteLength) as ArrayBuffer
  return null
}

export function readImageAnswer(value: unknown): ReadImageAnswer {
  const record = value as { ok?: unknown; bytes?: unknown; type?: unknown; message?: unknown } | null
  const bytes = bufferOf(record?.bytes)
  if (record && record.ok === true && bytes !== null && typeof record.type === "string") return { ok: true, bytes, type: record.type }
  return { ok: false, message: messageOf(record, "x-editor could not read this picture.") }
}

export function readActionAnswer(value: unknown, fallback: string): ActionAnswer {
  const record = value as { ok?: unknown; message?: unknown } | null
  return record && record.ok === true ? { ok: true } : { ok: false, message: messageOf(record, fallback) }
}

export function readReplaceAnswer(value: unknown): ReplaceImageAnswer {
  const record = value as { ok?: unknown; name?: unknown; src?: unknown; cancelled?: unknown; message?: unknown } | null
  if (record && record.ok === true && typeof record.name === "string" && typeof record.src === "string") return { ok: true, name: record.name, src: record.src }
  return { ok: false, cancelled: record?.cancelled === true, message: messageOf(record, "x-editor could not replace the image.") }
}

export function readCropAnswer(value: unknown): CropImageAnswer {
  const record = value as { ok?: unknown; name?: unknown; src?: unknown; message?: unknown } | null
  if (record && record.ok === true && typeof record.name === "string") return { ok: true, name: record.name, src: typeof record.src === "string" ? record.src : null }
  return { ok: false, message: messageOf(record, "x-editor could not crop the image.") }
}
