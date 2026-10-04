import * as Y from "yjs"
import { createSyncClient, type SyncClient } from "@x-editor/sync"
import { isDriveId } from "./drive-links"

// Unit 26B: the synced list of the Files table. It is its own Yjs
// document, in the reserved `__files` room, the same pattern as the
// document index (`../documents/document-index.ts`): the same hub
// WebSocket, the same IndexedDB copy, and the unload journal. A file that
// one machine uploads shows on every machine with no reload.
//
// The document holds two maps:
// - `files`: one entry for each file, keyed by a random row id. The row id
//   exists before the upload ends, so the row can show the progress.
// - `meta`: `folderId`, the Drive id of the folder "x-editor files". WHY
//   synced: every machine uploads into the same folder. The desktop app
//   checks the id before each first upload and makes the folder again
//   when it is gone (`packages/desktop/src/main/drive-files/drive-files-service.ts`).

export const FILES_ROOM_NAME = "__files"
export const FILES_MAP_NAME = "files"
export const FILES_META_MAP_NAME = "meta"
const FOLDER_ID_KEY = "folderId"

export type FileRowState = "uploading" | "ready" | "failed"

export interface FileRow {
  id: string
  // Null until the upload ends.
  driveId: string | null
  name: string
  size: number
  mimeType: string
  // The upload time, in milliseconds since 1970. For a row that uploads
  // now, the start of the upload.
  uploadedAt: number
  // Unit 26B-fix, F11: for an uploading row, the time of the last
  // progress that the uploading machine wrote. Other machines show the row
  // as stalled when this time is old. A row with no such time, for example
  // a ready row or a row of an older app, uses `uploadedAt`.
  updatedAt: number
  // The name of the machine that uploaded the file.
  machine: string
  state: FileRowState
  // The reason of a failed upload.
  error: string | null
}

export type FileEntry = Y.Map<unknown>
export type FilesMap = Y.Map<FileEntry>

function readRow(id: string, entry: FileEntry): FileRow {
  const text = (key: string, fallback: string): string => {
    const value = entry.get(key)
    return typeof value === "string" ? value : fallback
  }
  const number = (key: string): number => {
    const value = entry.get(key)
    return typeof value === "number" && Number.isFinite(value) ? value : 0
  }
  const driveId = entry.get("driveId")
  const state = entry.get("state")
  const updatedAt = number("updatedAt")
  return {
    id,
    driveId: isDriveId(driveId) ? driveId : null,
    name: text("name", "Untitled file"),
    size: number("size"),
    mimeType: text("mimeType", "application/octet-stream"),
    uploadedAt: number("uploadedAt"),
    updatedAt: updatedAt > 0 ? updatedAt : number("uploadedAt"),
    machine: text("machine", ""),
    state: state === "uploading" || state === "failed" ? state : "ready",
    error: typeof entry.get("error") === "string" ? (entry.get("error") as string) : null,
  }
}

// ---------------------------------------------------------------------
// Pure operations on a `files` map and a `meta` map, so
// `tests/files-index.test.ts` runs them against a bare `Y.Doc`.
// ---------------------------------------------------------------------

// Newest first, the order of the table.
export function listFiles(files: FilesMap): FileRow[] {
  const rows: FileRow[] = []
  files.forEach((entry, id) => rows.push(readRow(id, entry)))
  return rows.sort((a, b) => b.uploadedAt - a.uploadedAt || a.name.localeCompare(b.name))
}

export function snapshotFileRow(files: FilesMap, id: string): FileRow | null {
  const entry = files.get(id)
  return entry ? readRow(id, entry) : null
}

export interface NewUploadRow {
  id: string
  name: string
  size: number
  mimeType: string
  machine: string
  now: number
}

export function addUploadingRow(files: FilesMap, row: NewUploadRow): void {
  const entry: FileEntry = new Y.Map()
  entry.set("name", row.name)
  entry.set("size", row.size)
  entry.set("mimeType", row.mimeType || "application/octet-stream")
  entry.set("uploadedAt", row.now)
  entry.set("updatedAt", row.now)
  entry.set("machine", row.machine)
  entry.set("state", "uploading")
  files.set(row.id, entry)
}

// Unit 26B-fix, F11: writes the time of the last progress of an uploading
// row. False when the row is gone or no longer uploading.
export function touchUploadRow(files: FilesMap, id: string, now: number): boolean {
  const entry = files.get(id)
  if (!entry || entry.get("state") !== "uploading") return false
  entry.set("updatedAt", now)
  return true
}

export interface UploadedFile {
  driveId: string
  name: string
  size: number
  mimeType: string
  uploadedAt: number
}

// Returns false when the row is gone, for example after a Remove on
// another machine during the upload.
export function completeUploadRow(files: FilesMap, id: string, file: UploadedFile): boolean {
  const entry = files.get(id)
  if (!entry) return false
  // One transaction, so another machine never sees a "ready" row with no
  // Drive id.
  const apply = (): void => {
    entry.set("driveId", file.driveId)
    entry.set("name", file.name)
    entry.set("size", file.size)
    entry.set("mimeType", file.mimeType)
    entry.set("uploadedAt", file.uploadedAt)
    entry.set("state", "ready")
    entry.delete("error")
    entry.delete("updatedAt")
  }
  if (entry.doc) entry.doc.transact(apply)
  else apply()
  return true
}

export function failUploadRow(files: FilesMap, id: string, message: string): boolean {
  const entry = files.get(id)
  if (!entry) return false
  entry.set("state", "failed")
  entry.set("error", message)
  return true
}

export function removeFileRow(files: FilesMap, id: string): void {
  files.delete(id)
}

// Puts a removed row back with its old id and its old fields, for the undo
// of a Remove.
export function restoreFileRow(files: FilesMap, row: FileRow): void {
  const entry: FileEntry = new Y.Map()
  if (row.driveId) entry.set("driveId", row.driveId)
  entry.set("name", row.name)
  entry.set("size", row.size)
  entry.set("mimeType", row.mimeType)
  entry.set("uploadedAt", row.uploadedAt)
  if (row.updatedAt !== row.uploadedAt) entry.set("updatedAt", row.updatedAt)
  entry.set("machine", row.machine)
  entry.set("state", row.state)
  if (row.error) entry.set("error", row.error)
  files.set(row.id, entry)
}

// The rows of this machine that show "uploading", with no upload that runs
// in this page. The page closed during the upload, so the upload stopped.
export function staleUploadRowIds(rows: readonly FileRow[], machine: string, running: ReadonlySet<string>): string[] {
  return rows.filter((row) => row.state === "uploading" && row.machine === machine && !running.has(row.id)).map((row) => row.id)
}

export function readFolderId(meta: Y.Map<unknown>): string | null {
  const value = meta.get(FOLDER_ID_KEY)
  return isDriveId(value) ? value : null
}

export function writeFolderId(meta: Y.Map<unknown>, id: string): boolean {
  if (!isDriveId(id) || meta.get(FOLDER_ID_KEY) === id) return false
  meta.set(FOLDER_ID_KEY, id)
  return true
}

// ---------------------------------------------------------------------
// The live client: one `SyncClient` for the `__files` room, open for the
// whole page session, the same as the document index.
// ---------------------------------------------------------------------

export interface FilesIndexClient {
  readonly syncClient: SyncClient
  readonly files: FilesMap
  readonly meta: Y.Map<unknown>
  whenReady(): Promise<void>
  list(): FileRow[]
  snapshot(id: string): FileRow | null
  subscribe(listener: () => void): () => void
  addUploading(row: NewUploadRow): void
  complete(id: string, file: UploadedFile): boolean
  fail(id: string, message: string): boolean
  touch(id: string, now: number): boolean
  remove(id: string): void
  restore(row: FileRow): void
  folderId(): string | null
  setFolderId(id: string): boolean
}

export function createFilesIndexClient(): FilesIndexClient {
  const syncClient = createSyncClient({ room: FILES_ROOM_NAME, unloadJournal: true })
  const files: FilesMap = syncClient.doc.getMap(FILES_MAP_NAME)
  const meta = syncClient.doc.getMap<unknown>(FILES_META_MAP_NAME)
  return {
    syncClient,
    files,
    meta,
    whenReady: () => syncClient.whenIndexedDbSynced,
    list: () => listFiles(files),
    snapshot: (id) => snapshotFileRow(files, id),
    subscribe(listener) {
      const handler = (): void => listener()
      files.observeDeep(handler)
      meta.observe(handler)
      return () => {
        files.unobserveDeep(handler)
        meta.unobserve(handler)
      }
    },
    addUploading: (row) => addUploadingRow(files, row),
    complete: (id, file) => completeUploadRow(files, id, file),
    fail: (id, message) => failUploadRow(files, id, message),
    touch: (id, now) => touchUploadRow(files, id, now),
    remove: (id) => removeFileRow(files, id),
    restore: (row) => restoreFileRow(files, row),
    folderId: () => readFolderId(meta),
    setFolderId: (id) => writeFolderId(meta, id),
  }
}
