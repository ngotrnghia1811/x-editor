import { createHash, randomUUID } from "node:crypto"
import { chmod, lstat, readFile, rename, unlink, writeFile } from "node:fs/promises"
import path from "node:path"

// Units 34C-1 and 35B: the two rules that guard a user file, in one place.
// The sync folder (`folder-link-service.ts`) and the Opened section
// (`../opened-link/opened-service.ts`) both write a file that a user or
// another app can change at any time.
//
// - `checkFileAt`: is the file still the one that x-editor read or wrote
//   last? If not, x-editor never writes over it.
// - `replaceFileAtomic`: a temp file in the same folder, then a rename, so a
//   cut write never leaves half a file.

export const TEMP_PREFIX = ".x-editor-"

export function errorCode(error: unknown): string | undefined {
  return typeof error === "object" && error !== null && "code" in error ? String((error as { code: unknown }).code) : undefined
}

export function hashText(text: string): string {
  return createHash("sha256").update(text, "utf8").digest("hex")
}

// What x-editor knows of a file: the text that it read or wrote last.
export interface FileFacts {
  ino: number
  size: number
  mtimeMs: number
  hash: string
}

export type FileCheck = { kind: "same"; ino: number; size: number; mtimeMs: number } | { kind: "changed" } | { kind: "missing" }

// Compares the file at `absolute` with the text that this machine wrote or
// read last. The size, the time, and the file number decide in most cases,
// with no read. WHY the hash after that: a copy or a save with the same
// text gives a new time, and the file is still ours. A link or a folder at
// the place counts as changed, so x-editor never writes through it.
export async function checkFileAt(absolute: string, facts: FileFacts): Promise<FileCheck> {
  let info
  try {
    info = await lstat(absolute)
  } catch (error) {
    if (errorCode(error) === "ENOENT" || errorCode(error) === "ENOTDIR") return { kind: "missing" }
    throw error
  }
  if (!info.isFile()) return { kind: "changed" }
  if (info.ino === facts.ino && info.size === facts.size && info.mtimeMs === facts.mtimeMs) {
    return { kind: "same", ino: info.ino, size: info.size, mtimeMs: info.mtimeMs }
  }
  const bytes = await readFile(absolute)
  if (createHash("sha256").update(bytes).digest("hex") !== facts.hash) return { kind: "changed" }
  return { kind: "same", ino: info.ino, size: info.size, mtimeMs: info.mtimeMs }
}

// Writes `text` to a new temp file in `folder` and gives its path.
export async function writeTempFile(folder: string, text: string): Promise<string> {
  const temp = path.join(folder, `${TEMP_PREFIX}write-${randomUUID()}.tmp`)
  await writeFile(temp, text, "utf8")
  return temp
}

// Replaces the file at `absolute` with `text`: a temp file, then a rename.
// `mode` keeps the permission bits of the old file (Unit 35B: the file of a
// user can be private). The temp file goes when the rename fails. Gives the
// facts of the new file.
export async function replaceFileAtomic(absolute: string, text: string, mode?: number): Promise<FileFacts> {
  const temp = await writeTempFile(path.dirname(absolute), text)
  try {
    if (mode !== undefined) await chmod(temp, mode)
    await rename(temp, absolute)
  } catch (error) {
    await unlink(temp).catch(() => undefined)
    throw error
  }
  const info = await lstat(absolute)
  return { ino: info.ino, size: info.size, mtimeMs: info.mtimeMs, hash: hashText(text) }
}
