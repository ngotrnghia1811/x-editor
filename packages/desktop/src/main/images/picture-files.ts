import { createHash, randomBytes } from "node:crypto"
import { link, lstat, mkdir, readFile, realpath, rename, rm, stat, writeFile } from "node:fs/promises"
import path from "node:path"
import { IMAGE_BYTE_LIMIT, imageBytesFitName, imageMimeOf, isPictureKey } from "@x-editor/hub"

// Unit 35C (Q-A 19.5): the picture files inside the sync folder. Every read
// and every write keeps the real path of the file inside the real path of the
// sync folder, so a `..` part, an absolute path, or a link to another place
// never reaches a file outside it. Deliberately independent of `electron`.

// The hidden name of a file in the middle of a write. The folder scan of unit
// 34C-2 ignores every hidden file.
const TEMP_PREFIX = ".x-editor-picture-"

export function hashBytes(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex")
}

export interface PictureStat {
  size: number
  mtimeMs: number
}

export interface PictureFile extends PictureStat {
  bytes: Buffer
  hash: string
  type: string
}

export type PictureRead = { kind: "ok"; file: PictureFile } | { kind: "missing" } | { kind: "too-large" } | { kind: "not-image" }

export type PictureWrite = "written" | "changed" | "refused"

function errorCode(error: unknown): string | undefined {
  return (error as NodeJS.ErrnoException | undefined)?.code
}

function isInside(realRoot: string, candidate: string): boolean {
  return candidate === realRoot || candidate.startsWith(realRoot.endsWith(path.sep) ? realRoot : realRoot + path.sep)
}

async function realRootOf(root: string): Promise<string | null> {
  try {
    return await realpath(root)
  } catch {
    return null
  }
}

// The real path of an existing picture file, or null when the file is
// missing or its real path is outside the sync folder. Unit 36B uses it for
// "Show in Finder".
export async function realFileOf(root: string, key: string): Promise<string | null> {
  if (!isPictureKey(key)) return null
  const realRoot = await realRootOf(root)
  if (realRoot === null) return null
  try {
    const real = await realpath(path.join(realRoot, ...key.split("/")))
    return real !== realRoot && isInside(realRoot, real) ? real : null
  } catch {
    return null
  }
}

// The size and the time of the file, or null when there is no such file.
export async function statPicture(root: string, key: string): Promise<PictureStat | null> {
  const real = await realFileOf(root, key)
  if (real === null) return null
  try {
    const info = await stat(real)
    return info.isFile() ? { size: info.size, mtimeMs: info.mtimeMs } : null
  } catch {
    return null
  }
}

export async function readPicture(root: string, key: string): Promise<PictureRead> {
  const real = await realFileOf(root, key)
  const type = imageMimeOf(key)
  if (real === null || type === null) return { kind: "missing" }
  try {
    const before = await stat(real)
    if (!before.isFile()) return { kind: "missing" }
    if (before.size > IMAGE_BYTE_LIMIT) return { kind: "too-large" }
    const bytes = await readFile(real)
    if (bytes.length > IMAGE_BYTE_LIMIT) return { kind: "too-large" }
    if (bytes.length === 0 || !imageBytesFitName(key, bytes)) return { kind: "not-image" }
    const after = await stat(real)
    return { kind: "ok", file: { bytes, hash: hashBytes(bytes), type, size: after.size, mtimeMs: after.mtimeMs } }
  } catch {
    return { kind: "missing" }
  }
}

// The hash of the file as it is now, or null when there is no file. A link
// or another kind of entry gives "other" so that no write replaces it.
async function currentHashAt(target: string): Promise<string | null | "other"> {
  let info
  try {
    info = await lstat(target)
  } catch (error) {
    if (errorCode(error) === "ENOENT" || errorCode(error) === "ENOTDIR") return null
    return "other"
  }
  if (!info.isFile() || info.size > IMAGE_BYTE_LIMIT) return "other"
  try {
    return hashBytes(await readFile(target))
  } catch {
    return "other"
  }
}

// The deepest folder of the path that exists must have a real path inside
// the sync folder. WHY: `blog-figures` may be a link to a folder elsewhere.
async function ancestorInside(realRoot: string, folder: string): Promise<boolean> {
  let candidate = folder
  for (;;) {
    try {
      return isInside(realRoot, await realpath(candidate))
    } catch (error) {
      if (errorCode(error) !== "ENOENT") return false
      const parent = path.dirname(candidate)
      if (parent === candidate) return false
      candidate = parent
    }
  }
}

// Writes the bytes of a picture to its path in the sync folder.
// - `expected` is the hash of the file that the caller saw, or null when the
//   caller saw no file.
// - The write goes through a hidden temporary file in the same folder and
//   then renames, so a reader never sees half a picture.
// - It replaces nothing but the file that the caller saw. A file that
//   appeared or changed since gives "changed", and nothing is written.
// - A path that leaves the sync folder gives "refused".
export async function writePicture(root: string, key: string, bytes: Buffer, expected: string | null): Promise<PictureWrite> {
  if (!isPictureKey(key) || bytes.length === 0 || bytes.length > IMAGE_BYTE_LIMIT || !imageBytesFitName(key, bytes)) return "refused"
  const realRoot = await realRootOf(root)
  if (realRoot === null) return "refused"
  const target = path.join(realRoot, ...key.split("/"))
  const folder = path.dirname(target)
  if (!(await ancestorInside(realRoot, folder))) return "refused"
  try {
    await mkdir(folder, { recursive: true })
  } catch (error) {
    // A file stands where a folder must go.
    if (errorCode(error) === "ENOTDIR" || errorCode(error) === "EEXIST") return "refused"
    throw error
  }
  // WHY again: a link may have been made between the first check and the mkdir.
  if (!(await ancestorInside(realRoot, folder))) return "refused"
  const temporary = path.join(folder, `${TEMP_PREFIX}${randomBytes(6).toString("hex")}.tmp`)
  try {
    await writeFile(temporary, bytes, { flag: "wx" })
    const current = await currentHashAt(target)
    if (current === "other") return "changed"
    if (current !== expected) return "changed"
    if (expected === null) {
      // WHY a hard link: it fails when the name exists, so a file that an app
      // wrote in this moment is never replaced.
      try {
        await link(temporary, target)
        return "written"
      } catch (error) {
        if (errorCode(error) === "EEXIST") return "changed"
        // The file system has no hard links. The check above is the guard.
        await rename(temporary, target)
        return "written"
      }
    }
    await rename(temporary, target)
    return "written"
  } finally {
    await rm(temporary, { force: true }).catch(() => undefined)
  }
}
