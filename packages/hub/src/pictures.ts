import { createHash, randomBytes } from "node:crypto"
import { lstat, mkdir, readdir, readFile, rename, rm, writeFile } from "node:fs/promises"
import path from "node:path"
import { imageBytesFitName, imageMimeOf, IMAGE_BYTE_LIMIT } from "./image-names"
import { isPictureKey, PICTURES_DIR_NAME, PICTURE_SEGMENT_COUNT_LIMIT } from "./picture-paths"

// Unit 35C (Q-A 19.5): the hub keeps a copy of each picture that a document
// shows from a folder of the sync folder, for example `blog-figures/fig.png`.
// Another Mac fetches the copy and writes it to the same relative path in its
// own sync folder. The iPad and the browser page load the picture from here.
//
// One picture is one file `<dataDir>/pictures/<key>`. A write goes to a
// hidden temporary file in the same folder and then renames, so a half
// written picture never shows in a list or a read. Unlike a dropped image
// (unit 35A), a picture changes in place: x-pdf or a drawing tool saves a
// new `fig.png`, so a write with other bytes REPLACES the old copy. The
// Mac that sends decides this with its own record (see the desktop rule).
// No route deletes a picture: a Markdown file can still point at it.

export const LIST_LIMIT = 5000

export interface PictureAnswer {
  status: number
  body: unknown
}

export interface PictureReadAnswer {
  status: number
  bytes?: Buffer
  type?: string
  sha256?: string
  body?: unknown
}

export interface PictureStore {
  list(): Promise<PictureAnswer>
  read(key: string): Promise<PictureReadAnswer>
  write(key: string, bytes: Buffer): Promise<PictureAnswer>
}

interface ListedPicture {
  path: string
  bytes: number
  sha256: string
  mtimeMs: number
}

export function sha256Of(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex")
}

export function createPictureStore(dataDir: string): PictureStore {
  const dir = path.join(dataDir, PICTURES_DIR_NAME)
  // WHY a lock: a write reads the old file, compares it, then renames. Two
  // writes of one key must not run in the same moment.
  let tail: Promise<unknown> = Promise.resolve()
  function withWriteLock<T>(task: () => Promise<T>): Promise<T> {
    const run = tail.then(task, task)
    tail = run.catch(() => undefined)
    return run
  }
  // WHY a cache: a list gives the hash of each picture. The hash of a big
  // file costs time, so a file that keeps its size and its time keeps its
  // hash.
  const hashCache = new Map<string, { size: number; mtimeMs: number; sha256: string }>()

  // The file of a key, or null when the path would leave the folder. The key
  // rule already refuses these. This is the second guard.
  function fileOf(key: string): string | null {
    if (!isPictureKey(key)) return null
    const target = path.join(dir, ...key.split("/"))
    const relative = path.relative(dir, target)
    if (relative.startsWith("..") || path.isAbsolute(relative)) return null
    return target
  }

  async function collect(folder: string, prefix: string, depth: number, found: ListedPicture[]): Promise<void> {
    if (depth > PICTURE_SEGMENT_COUNT_LIMIT || found.length >= LIST_LIMIT) return
    let entries: string[]
    try {
      entries = await readdir(folder)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return
      throw error
    }
    for (const name of entries.sort()) {
      if (found.length >= LIST_LIMIT) return
      if (name.startsWith(".")) continue
      const key = prefix === "" ? name : `${prefix}/${name}`
      const full = path.join(folder, name)
      let info
      try {
        info = await lstat(full)
      } catch {
        // The file went away between the listing and the stat.
        continue
      }
      if (info.isDirectory()) {
        await collect(full, key, depth + 1, found)
        continue
      }
      if (!info.isFile() || !isPictureKey(key)) continue
      const cached = hashCache.get(key)
      let sha256: string
      if (cached !== undefined && cached.size === info.size && cached.mtimeMs === info.mtimeMs) {
        sha256 = cached.sha256
      } else {
        try {
          sha256 = sha256Of(await readFile(full))
        } catch {
          continue
        }
        hashCache.set(key, { size: info.size, mtimeMs: info.mtimeMs, sha256 })
      }
      found.push({ path: key, bytes: info.size, sha256, mtimeMs: info.mtimeMs })
    }
  }

  async function list(): Promise<PictureAnswer> {
    const found: ListedPicture[] = []
    await collect(dir, "", 1, found)
    return { status: 200, body: { pictures: found } }
  }

  async function read(key: string): Promise<PictureReadAnswer> {
    const target = fileOf(key)
    const type = imageMimeOf(key)
    if (target === null || type === null) return { status: 404, body: { error: "No picture has this path." } }
    try {
      const info = await lstat(target)
      if (!info.isFile()) return { status: 404, body: { error: "No picture has this path." } }
      const bytes = await readFile(target)
      return { status: 200, bytes, type, sha256: sha256Of(bytes) }
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code
      if (code === "ENOENT" || code === "ENOTDIR") return { status: 404, body: { error: "No picture has this path." } }
      throw error
    }
  }

  async function write(key: string, bytes: Buffer): Promise<PictureAnswer> {
    const target = fileOf(key)
    if (target === null) return { status: 400, body: { error: "The picture path is not valid." } }
    if (bytes.length === 0) return { status: 400, body: { error: "The picture is empty." } }
    if (bytes.length > IMAGE_BYTE_LIMIT) return { status: 413, body: { error: "The picture is larger than 20 MB." } }
    if (!imageBytesFitName(key, bytes)) return { status: 400, body: { error: "The bytes are not an image of the kind that the name shows." } }
    const sha256 = sha256Of(bytes)
    return withWriteLock(async () => {
      const folder = path.dirname(target)
      try {
        await mkdir(folder, { recursive: true })
      } catch (error) {
        const code = (error as NodeJS.ErrnoException).code
        // A file stands where a folder must go, or the other way round.
        if (code === "ENOTDIR" || code === "EEXIST") return { status: 409, body: { error: "A file blocks this picture path." } }
        throw error
      }
      let existing: Buffer | null = null
      try {
        const info = await lstat(target)
        if (!info.isFile()) return { status: 409, body: { error: "Something that is not a picture file has this path." } }
        existing = await readFile(target)
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error
      }
      // The same bytes under the same path: a Mac sent its copy again.
      if (existing !== null && existing.equals(bytes)) return { status: 200, body: { path: key, created: false, replaced: false, sha256 } }
      const temporary = path.join(folder, `.${randomBytes(4).toString("hex")}.${process.pid}.tmp`)
      try {
        await writeFile(temporary, bytes, { flag: "wx" })
        await rename(temporary, target)
      } catch (error) {
        await rm(temporary, { force: true }).catch(() => undefined)
        throw error
      }
      hashCache.delete(key)
      return existing === null
        ? { status: 201, body: { path: key, created: true, replaced: false, sha256 } }
        : { status: 200, body: { path: key, created: false, replaced: true, sha256 } }
    })
  }

  return { list, read, write }
}
