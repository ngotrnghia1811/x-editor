import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs"
import path from "node:path"

// Unit 35B, Q-A 14.7 "Drag keeps the link": the hidden list of the Opened
// section. It lives in the user data folder of this Mac and never syncs.
// No file of the user holds an id line, and no path leaves this Mac.
//
// Each record links one Markdown file to an id:
// - `opened`: the file is a row of the Opened section. The id is the id of
//   its local-only room (`packages/sync/src/local-only-room.ts`).
// - `linked`: the user dragged the row into a group. The id is the id of
//   the synced document, and the file keeps its two-way link.
//
// The facts of the file (file number, size, change time, hash of the bytes)
// are the text that this machine read or wrote last. A file with another
// hash was changed by another app, and this machine never writes over it.

export const OPENED_FILE_NAME = "opened-files.json"
export const OPENED_BASE_FOLDER_NAME = "opened-link-base"

export type OpenedKind = "opened" | "linked"

export interface OpenedRecord {
  id: string
  kind: OpenedKind
  // The real path of the file. It never goes to the page.
  path: string
  name: string
  // The key of the real path (`pathKeyOf`). It finds a file that is listed.
  pathKey: string
  ino: number
  // -1: the size is not known, so the next check reads the file and compares
  // the hash.
  size: number
  mtimeMs: number
  // The SHA-256 of the bytes of the file as this machine knows it.
  hash: string
  // The SHA-256 of the last text that the page exported for this entry. A
  // text with this hash is not an edit, so it is never written.
  exportHash: string | null
  openedAt: number
  // Unit 34D: the name of the backup of the original file in the folder
  // `opened-backup` (`./opened-backup.ts`), or null before the first save.
  backupName: string | null
}

export interface OpenedData {
  version: 1
  entries: OpenedRecord[]
}

export function openedFilePath(userDataDir: string): string {
  return path.join(userDataDir, OPENED_FILE_NAME)
}

export function openedBaseDir(storePath: string): string {
  return path.join(path.dirname(storePath), OPENED_BASE_FOLDER_NAME)
}

// The id rule of a room, the same as `isDocumentId` of the folder link.
export function isRecordId(value: unknown): value is string {
  return typeof value === "string" && /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(value)
}

const HASH = /^[0-9a-f]{64}$/

function readRecord(value: unknown): OpenedRecord | null {
  if (typeof value !== "object" || value === null) return null
  const item = value as Record<string, unknown>
  const { id, kind, name, pathKey, ino, size, mtimeMs, hash, exportHash, openedAt } = item
  const filePath = item["path"]
  if (!isRecordId(id) || (kind !== "opened" && kind !== "linked")) return null
  if (typeof filePath !== "string" || !path.isAbsolute(filePath) || typeof name !== "string" || name.length === 0) return null
  if (typeof pathKey !== "string" || !HASH.test(pathKey)) return null
  if (typeof ino !== "number" || typeof size !== "number" || typeof mtimeMs !== "number") return null
  if (typeof hash !== "string" || !HASH.test(hash)) return null
  if (exportHash !== null && (typeof exportHash !== "string" || !HASH.test(exportHash))) return null
  if (typeof openedAt !== "number" || !Number.isFinite(openedAt)) return null
  // WHY a missing field is null: a list of unit 35B has no backup field. Its
  // entries get a backup before their next save.
  const backupName = item["backupName"] ?? null
  if (backupName !== null && !isBackupName(backupName)) return null
  return { id, kind, path: filePath, name, pathKey, ino, size, mtimeMs, hash, exportHash, openedAt, backupName }
}

// A plain file name, never a path.
function isBackupName(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && value !== "." && value !== ".." && path.basename(value) === value && !value.includes("\\")
}

export const EMPTY_OPENED_DATA: OpenedData = { version: 1, entries: [] }

// Reads the hidden list. A missing or broken file gives the empty list.
// WHY no throw: a broken list must not stop the app. With an empty list the
// app writes no file at all. A path or an id that appears twice keeps its
// first record, so two records never write to one file.
export function loadOpenedData(filePath: string): OpenedData {
  let parsed: unknown
  try {
    parsed = JSON.parse(readFileSync(filePath, "utf-8"))
  } catch {
    return { version: 1, entries: [] }
  }
  if (typeof parsed !== "object" || parsed === null) return { version: 1, entries: [] }
  const list = (parsed as Record<string, unknown>)["entries"]
  if (!Array.isArray(list)) return { version: 1, entries: [] }
  const ids = new Set<string>()
  const keys = new Set<string>()
  const entries: OpenedRecord[] = []
  for (const item of list) {
    const record = readRecord(item)
    if (record === null || ids.has(record.id) || keys.has(record.pathKey)) continue
    ids.add(record.id)
    keys.add(record.pathKey)
    entries.push(record)
  }
  return { version: 1, entries }
}

// Writes the hidden list to a temp file next to it, then renames the temp
// file over it, so a cut write never leaves half a list.
export function saveOpenedData(filePath: string, data: OpenedData): void {
  mkdirSync(path.dirname(filePath), { recursive: true })
  const temp = `${filePath}.${process.pid}.tmp`
  writeFileSync(temp, `${JSON.stringify(data, null, 2)}\n`, "utf-8")
  renameSync(temp, filePath)
}

// True when `realPath` is the folder `rootReal` or lies inside it. Both paths
// are real paths. The test is on whole path parts, so "/a/docs-old" is not
// inside "/a/docs".
export function isInsideFolder(realPath: string, rootReal: string): boolean {
  const relative = path.relative(rootReal, realPath)
  return relative !== "" && relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative)
}
