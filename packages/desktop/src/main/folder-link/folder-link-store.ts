import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs"
import path from "node:path"
import { isSafeRelativePath } from "./folder-plan"

// Unit 34C-1, Q-A 9.4 "Hidden list on each machine": the link of each file
// in the linked folder to its document. It lives in the user data folder of
// this machine and never syncs. No file of the folder holds an id line.
//
// Each record holds the facts of the file that this machine wrote last: the
// path relative to the folder, the file number (inode), the size, the change
// time, and the SHA-256 hash of the text. A file whose text no longer has
// that hash was changed by another app, and this machine never writes over
// it (Q-A 9.2).

export const FOLDER_LINK_FILE_NAME = "folder-link.json"

// Why a file stays as it is. `changed`: another app changed its text.
// `missing`: it is not at its place any more, for example after a delete
// in Finder. Step 34C-2 reads both back into the app.
export type SkipReason = "changed" | "missing" | "trash-failed"

export interface FolderRecord {
  id: string
  path: string
  ino: number
  size: number
  mtimeMs: number
  hash: string
  skipped?: SkipReason
  // The document left the index, but the file stays, because another app
  // changed it or the system trash refused it.
  removed?: boolean
}

export interface GroupRecord {
  id: string
  path: string
  // Unit 34C-2: the folder number (inode). A folder rename in Finder keeps
  // it, so the app renames the group. A record of 34C-1 has none until the
  // next scan reads it.
  ino?: number
}

export interface FolderLinkData {
  version: 1
  // The absolute path of the linked folder, or null when no folder is linked.
  root: string | null
  // True after the first link. WHY a flag of its own: the app makes the
  // default folder at the first link only. A folder that is gone later is an
  // error, and the app never makes it again by itself.
  linked: boolean
  documents: FolderRecord[]
  groups: GroupRecord[]
}

export const EMPTY_FOLDER_LINK_DATA: FolderLinkData = { version: 1, root: null, linked: false, documents: [], groups: [] }

export function folderLinkFilePath(userDataDir: string): string {
  return path.join(userDataDir, FOLDER_LINK_FILE_NAME)
}

const SKIP_REASONS: readonly string[] = ["changed", "missing", "trash-failed"]

function isRecordId(value: unknown): value is string {
  return typeof value === "string" && /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(value)
}

function readRecord(value: unknown): FolderRecord | null {
  if (typeof value !== "object" || value === null) return null
  const record = value as Record<string, unknown>
  const { id, ino, size, mtimeMs, hash, skipped, removed } = record
  const relative = record["path"]
  if (!isRecordId(id) || typeof relative !== "string" || !isSafeRelativePath(relative)) return null
  if (typeof ino !== "number" || typeof size !== "number" || typeof mtimeMs !== "number") return null
  if (typeof hash !== "string" || !/^[0-9a-f]{64}$/.test(hash)) return null
  const result: FolderRecord = { id, path: relative, ino, size, mtimeMs, hash }
  if (typeof skipped === "string" && SKIP_REASONS.includes(skipped)) result.skipped = skipped as SkipReason
  if (removed === true) result.removed = true
  return result
}

function readGroupRecord(value: unknown): GroupRecord | null {
  if (typeof value !== "object" || value === null) return null
  const record = value as Record<string, unknown>
  const relative = record["path"]
  if (!isRecordId(record["id"]) || typeof relative !== "string" || !isSafeRelativePath(relative) || relative.includes("/")) return null
  const ino = record["ino"]
  return typeof ino === "number" && Number.isFinite(ino) ? { id: record["id"], path: relative, ino } : { id: record["id"], path: relative }
}

// Reads the hidden list. A missing or broken file gives the empty list.
// WHY no throw: a broken list must not stop the app. With an empty list the
// app treats every file of the folder as a file of the user, so it writes
// no file over it.
export function loadFolderLinkData(filePath: string): FolderLinkData {
  let parsed: unknown
  try {
    parsed = JSON.parse(readFileSync(filePath, "utf-8"))
  } catch {
    return { ...EMPTY_FOLDER_LINK_DATA, documents: [], groups: [] }
  }
  if (typeof parsed !== "object" || parsed === null) return { ...EMPTY_FOLDER_LINK_DATA, documents: [], groups: [] }
  const data = parsed as Record<string, unknown>
  const root = typeof data["root"] === "string" && path.isAbsolute(data["root"]) ? data["root"] : null
  const documents = Array.isArray(data["documents"]) ? data["documents"].map(readRecord).filter((item): item is FolderRecord => item !== null) : []
  const groups = Array.isArray(data["groups"]) ? data["groups"].map(readGroupRecord).filter((item): item is GroupRecord => item !== null) : []
  return { version: 1, root, linked: data["linked"] === true, documents, groups }
}

// Writes the hidden list to a temp file next to it, then renames the temp
// file over it, so a cut write never leaves half a list.
export function saveFolderLinkData(filePath: string, data: FolderLinkData): void {
  mkdirSync(path.dirname(filePath), { recursive: true })
  const temp = `${filePath}.${process.pid}.tmp`
  writeFileSync(temp, `${JSON.stringify(data, null, 2)}\n`, "utf-8")
  renameSync(temp, filePath)
}
