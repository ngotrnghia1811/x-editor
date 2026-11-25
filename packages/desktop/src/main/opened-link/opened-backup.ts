import { constants } from "node:fs"
import { copyFile, mkdir } from "node:fs/promises"
import path from "node:path"

// Unit 34D, Q-A 18.2 "Add a backup": the copy of an original file before the
// first save of x-editor. The first save writes the file in the form of
// Export Markdown, with a temp file and a rename. That changes characters of
// the file, gives it a new file number, and loses hard links and extended
// attributes. The backup keeps the exact bytes of the original file.
//
// The rules:
// 1. One backup for each entry, before its first save. The record keeps the
//    name of the backup, so a later save, a restart, or a drag into a group
//    never makes a second one.
// 2. `fs.copyFile` copies the bytes as they are.
// 3. A backup is never written over. A file with the same name counts as the
//    backup of this entry, because the name starts with the id of the entry.
// 4. x-editor never deletes a backup.

export const OPENED_BACKUP_FOLDER_NAME = "opened-backup"

// WHY a limit under 255: most file systems refuse a file name over 255
// bytes. The id and the dash take at most 129 bytes of it.
export const MAX_BACKUP_NAME_BYTES = 240

export function openedBackupDir(storePath: string): string {
  return path.join(path.dirname(storePath), OPENED_BACKUP_FOLDER_NAME)
}

function bytesOf(text: string): number {
  return Buffer.byteLength(text, "utf8")
}

// The name of the backup of one entry: `<entry id>-<file name>`. The id makes
// the name unique. A long file name loses characters at the end of its stem,
// and keeps its extension.
export function backupFileName(id: string, filePath: string): string {
  const fileName = path.basename(filePath)
  const full = `${id}-${fileName}`
  if (bytesOf(full) <= MAX_BACKUP_NAME_BYTES) return full
  const extension = path.extname(fileName)
  const keepExtension = bytesOf(`${id}-${extension}`) <= MAX_BACKUP_NAME_BYTES ? extension : ""
  let stem = [...fileName.slice(0, fileName.length - keepExtension.length)]
  while (stem.length > 0 && bytesOf(`${id}-${stem.join("")}${keepExtension}`) > MAX_BACKUP_NAME_BYTES) stem = stem.slice(0, -1)
  return `${id}-${stem.join("")}${keepExtension}`
}

export type BackupResult = "made" | "present"

// Copies the original file into the backup folder. "present": a backup of
// this name is there already, and it stays as it is. Any other failure
// throws, and the caller must not save.
export async function backupOriginal(source: string, backupDir: string, name: string): Promise<BackupResult> {
  await mkdir(backupDir, { recursive: true })
  try {
    await copyFile(source, path.join(backupDir, name), constants.COPYFILE_EXCL)
    return "made"
  } catch (error) {
    if (typeof error === "object" && error !== null && (error as { code?: unknown }).code === "EEXIST") return "present"
    throw error
  }
}
