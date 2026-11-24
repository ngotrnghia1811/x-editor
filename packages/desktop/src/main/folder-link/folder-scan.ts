import type { FolderRecord, GroupRecord } from "./folder-link-store"
import { parentOf, pathKey, RESERVED_IMAGES_FOLDER } from "./folder-plan"

// Unit 34C-2: the pure rules of the Finder direction (Q-A 9.3, 9.4, 9.6,
// 12.6). The service lists the disk and the hidden list, and this file says
// what changed outside x-editor. No disk access here, so
// `tests/folder-scan.test.ts` checks every rule.

// The limits of "open a .md file" (`../opened-file.ts`), Q-A 12.6 d.
export const MAX_NEW_FILE_BYTES = 2 * 1024 * 1024

// A delete waits for a second scan at least this long after the first one
// that missed the file. WHY: some apps save with a delete and a new write.
// For a short time the file is gone, and a delete then would send the
// document to the Trash.
export const DELETE_CONFIRM_MS = 1000

export interface DiskFile {
  path: string
  ino: number
  size: number
  mtimeMs: number
}

export interface DiskFolder {
  path: string
  ino: number
}

export interface DiskListing {
  files: DiskFile[]
  folders: DiskFolder[]
}

// The entries that a job of the page holds now. The scan gives no action for
// them until the job ends.
export interface BusyEntries {
  documents: ReadonlySet<string>
  groups: ReadonlySet<string>
  // Path keys of new files and new folders that a job holds.
  paths: ReadonlySet<string>
}

export const NO_BUSY: BusyEntries = { documents: new Set(), groups: new Set(), paths: new Set() }

export type ScanFinding =
  | { kind: "group-new"; path: string; ino: number }
  | { kind: "group-rename"; id: string; path: string; ino: number }
  | { kind: "group-missing"; id: string }
  | { kind: "group-ino"; id: string; ino: number }
  // The stats of the file differ from the record: the service reads it and
  // compares the hash.
  | { kind: "check"; id: string; file: DiskFile }
  | { kind: "rename"; id: string; file: DiskFile; title: string | null; folderChanged: boolean }
  | { kind: "missing"; id: string }
  | { kind: "add"; file: DiskFile; title: string }

// True for a name that the link reads: not hidden, not a temp file of the
// app, and ending in ".md".
export function isMarkdownName(name: string): boolean {
  return !name.startsWith(".") && name.toLowerCase().endsWith(".md") && name.length > 3
}

// True for a folder name that can be a group: not hidden, and not the
// images folder of the dropped images (unit 35A). The images folder holds
// pictures, never documents, so no scan turns it into a group.
export function isGroupFolderName(name: string): boolean {
  return !name.startsWith(".") && pathKey(name) !== pathKey(RESERVED_IMAGES_FOLDER)
}

// The title from a file name: the name without ".md" (Q-A 12.6 e).
export function titleFromFileName(relativePath: string): string {
  const name = relativePath.slice(relativePath.lastIndexOf("/") + 1)
  return name.slice(0, name.length - 3).normalize("NFC")
}

// The title change of a rename. WHY only when the name part changed: a move
// to another folder keeps the name, and the app chose that name from the
// title ("Notes 2.md" for the second "Notes"). Only a new name that a person
// typed sets the title.
export function renamedTitle(oldPath: string, newPath: string): string | null {
  const before = titleFromFileName(oldPath)
  const after = titleFromFileName(newPath)
  return before === after ? null : after
}

function statsEqual(record: FolderRecord, file: DiskFile): boolean {
  return record.ino === file.ino && record.size === file.size && record.mtimeMs === file.mtimeMs
}

// Compares the hidden list with the disk. The order of the result is the
// order of the work: groups first, then the files.
export function scanFolder(documents: readonly FolderRecord[], groups: readonly GroupRecord[], disk: DiskListing, busy: BusyEntries = NO_BUSY): ScanFinding[] {
  const findings: ScanFinding[] = []
  const foldersByKey = new Map(disk.folders.map((folder) => [pathKey(folder.path), folder]))
  const foldersByIno = new Map<number, DiskFolder>()
  for (const folder of disk.folders) foldersByIno.set(folder.ino, folder)
  const claimedFolders = new Set<string>()

  // Groups. A record whose folder is in its place keeps it. A folder with
  // the number of a record that lost its place is a rename.
  const lostGroups: GroupRecord[] = []
  for (const record of groups) {
    const folder = foldersByKey.get(pathKey(record.path))
    if (folder) {
      claimedFolders.add(pathKey(folder.path))
      if (record.ino !== folder.ino && !busy.groups.has(record.id)) findings.push({ kind: "group-ino", id: record.id, ino: folder.ino })
    } else {
      lostGroups.push(record)
    }
  }
  for (const record of lostGroups) {
    if (busy.groups.has(record.id)) continue
    const folder = record.ino !== undefined ? foldersByIno.get(record.ino) : undefined
    if (folder && !claimedFolders.has(pathKey(folder.path))) {
      claimedFolders.add(pathKey(folder.path))
      findings.push({ kind: "group-rename", id: record.id, path: folder.path, ino: folder.ino })
    } else {
      findings.push({ kind: "group-missing", id: record.id })
    }
  }
  for (const folder of disk.folders) {
    const key = pathKey(folder.path)
    if (claimedFolders.has(key) || busy.paths.has(key)) continue
    findings.push({ kind: "group-new", path: folder.path, ino: folder.ino })
  }

  // Files. A file in the place of its record is that document, also with a
  // new number. WHY: many apps save with a new file and a rename, which
  // gives a new number at the same name. A record that lost its place
  // follows the file with its number: a rename or a move in Finder.
  const filesByKey = new Map(disk.files.map((file) => [pathKey(file.path), file]))
  const filesByIno = new Map<number, DiskFile>()
  for (const file of disk.files) filesByIno.set(file.ino, file)
  const claimedFiles = new Set<string>()
  const lostRecords: FolderRecord[] = []
  for (const record of documents) {
    const file = filesByKey.get(pathKey(record.path))
    if (!file) {
      // WHY the hidden name: a swap of two files goes through a hidden temp
      // name (`moveFiles` of the service). The listing has no hidden file,
      // and such a record is not a delete.
      const hidden = record.path.slice(record.path.lastIndexOf("/") + 1).startsWith(".")
      if (record.removed !== true && !hidden) lostRecords.push(record)
      continue
    }
    claimedFiles.add(pathKey(file.path))
    // A document that left the index keeps its file as it is. Settings >
    // Folder lists it.
    if (record.removed === true || busy.documents.has(record.id)) continue
    if (!statsEqual(record, file) || record.skipped !== undefined) findings.push({ kind: "check", id: record.id, file })
  }
  for (const record of lostRecords) {
    if (busy.documents.has(record.id)) continue
    const file = filesByIno.get(record.ino)
    if (file && !claimedFiles.has(pathKey(file.path))) {
      claimedFiles.add(pathKey(file.path))
      findings.push({
        kind: "rename",
        id: record.id,
        file,
        title: renamedTitle(record.path, file.path),
        folderChanged: pathKey(parentOf(record.path)) !== pathKey(parentOf(file.path)),
      })
    } else {
      findings.push({ kind: "missing", id: record.id })
    }
  }
  for (const file of disk.files) {
    const key = pathKey(file.path)
    if (claimedFiles.has(key) || busy.paths.has(key)) continue
    findings.push({ kind: "add", file, title: titleFromFileName(file.path) })
  }
  return findings
}

// The decision for a file that was missing. `firstMissedAt` is the time of
// the first scan that missed it.
export function deleteConfirmed(firstMissedAt: number | undefined, now: number): boolean {
  return firstMissedAt !== undefined && now - firstMissedAt >= DELETE_CONFIRM_MS
}

// The documents whose file is in a group folder that is gone. The delete of
// the group sends them to the Trash, so they get no delete of their own.
export function documentsOfMissingGroups(documents: readonly FolderRecord[], groups: readonly GroupRecord[], missingGroupIds: ReadonlySet<string>): Set<string> {
  const folders = new Set(groups.filter((group) => missingGroupIds.has(group.id)).map((group) => pathKey(group.path)))
  return new Set(documents.filter((record) => folders.has(pathKey(parentOf(record.path)))).map((record) => record.id))
}

export type TextCheck = { ok: true; text: string } | { ok: false; reason: string }

// Q-A 12.6 d: the limits of the open .md path, with a reason for Settings.
// WHY the same limits for an outside edit: a file that grew over the limit
// or that holds binary data must not enter the document either.
export function readMarkdownBytes(bytes: Uint8Array): TextCheck {
  if (bytes.byteLength > MAX_NEW_FILE_BYTES) {
    const megabytes = (bytes.byteLength / (1024 * 1024)).toFixed(1)
    return { ok: false, reason: `The file is ${megabytes} MB. The limit is 2 MB.` }
  }
  try {
    return { ok: true, text: new TextDecoder("utf-8", { fatal: true }).decode(bytes) }
  } catch {
    return { ok: false, reason: "The file is not valid UTF-8 text." }
  }
}
