import { randomBytes } from "node:crypto"
import { mkdir, readdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises"
import path from "node:path"
import type { IncomingMessage } from "node:http"
import { imageBytesFitName, imageMimeOf, isImageFileName, IMAGE_BYTE_LIMIT } from "./image-names"

// Unit 35A (Q-A 14.4): the hub keeps a copy of each dropped image. Another
// Mac fetches the copy and writes it into its own `images/` folder. The
// iPad and the browser page load the image from the hub.
//
// One image is one file `<dataDir>/images/<name>`. A write goes to a hidden
// temporary file in the same folder and then renames, so a half-written
// image never shows in a list or a read. The pictures can show private
// content, so the folder stays in the hub data folder, never in the
// repository. No route deletes an image: a Markdown file can still point
// at it.

export const IMAGES_DIR_NAME = "images"

export interface ImageAnswer {
  status: number
  body: unknown
}

export interface ImageReadAnswer {
  status: number
  bytes?: Buffer
  type?: string
  body?: unknown
}

export interface ImageStore {
  list(): Promise<ImageAnswer>
  read(name: string): Promise<ImageReadAnswer>
  write(name: string, bytes: Buffer): Promise<ImageAnswer>
}

export function createImageStore(dataDir: string): ImageStore {
  const dir = path.join(dataDir, IMAGES_DIR_NAME)
  // WHY a lock: a write reads the old file, compares it, then renames. Two
  // writes of one name must not both think that the name is free.
  let tail: Promise<unknown> = Promise.resolve()
  function withWriteLock<T>(task: () => Promise<T>): Promise<T> {
    const run = tail.then(task, task)
    tail = run.catch(() => undefined)
    return run
  }

  async function list(): Promise<ImageAnswer> {
    let entries: string[]
    try {
      entries = await readdir(dir)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return { status: 200, body: { images: [] } }
      throw error
    }
    const images: Array<{ name: string; bytes: number }> = []
    for (const name of entries.sort()) {
      if (!isImageFileName(name)) continue
      try {
        const info = await stat(path.join(dir, name))
        if (info.isFile()) images.push({ name, bytes: info.size })
      } catch {
        // The file went away between the listing and the stat.
      }
    }
    return { status: 200, body: { images } }
  }

  async function read(name: string): Promise<ImageReadAnswer> {
    const type = imageMimeOf(name)
    if (!isImageFileName(name) || type === null) return { status: 404, body: { error: "No image has this name." } }
    try {
      return { status: 200, bytes: await readFile(path.join(dir, name)), type }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return { status: 404, body: { error: "No image has this name." } }
      throw error
    }
  }

  async function write(name: string, bytes: Buffer): Promise<ImageAnswer> {
    if (!isImageFileName(name)) return { status: 400, body: { error: "The image name is not valid." } }
    if (bytes.length === 0) return { status: 400, body: { error: "The image is empty." } }
    if (bytes.length > IMAGE_BYTE_LIMIT) return { status: 413, body: { error: "The image is larger than 20 MB." } }
    if (!imageBytesFitName(name, bytes)) return { status: 400, body: { error: "The bytes are not an image of the kind that the name shows." } }
    return withWriteLock(async () => {
      await mkdir(dir, { recursive: true })
      const target = path.join(dir, name)
      let existing: Buffer | null = null
      try {
        existing = await readFile(target)
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error
      }
      if (existing !== null) {
        // The same bytes under the same name: a second Mac sent its copy.
        if (existing.equals(bytes)) return { status: 200, body: { name, created: false } }
        return { status: 409, body: { error: "Another image has this name." } }
      }
      const temporary = path.join(dir, `.${randomBytes(4).toString("hex")}.${process.pid}.tmp`)
      try {
        await writeFile(temporary, bytes, { flag: "wx" })
        await rename(temporary, target)
      } catch (error) {
        await rm(temporary, { force: true }).catch(() => undefined)
        throw error
      }
      return { status: 201, body: { name, created: true } }
    })
  }

  return { list, read, write }
}

export type ImageBodyResult = { kind: "ok"; bytes: Buffer } | { kind: "too-large" }

// The raw body of a PUT, up to the limit. The content-length header gives
// an early 413. A body with no or a false length is cut at the limit.
export function readLimitedBytes(request: IncomingMessage, limit: number): Promise<ImageBodyResult> {
  const declared = Number(request.headers["content-length"] ?? "")
  if (Number.isFinite(declared) && declared > limit) {
    request.resume()
    return Promise.resolve({ kind: "too-large" })
  }
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = []
    let total = 0
    let stopped = false
    request.on("data", (chunk: Buffer) => {
      if (stopped) return
      total += chunk.length
      if (total > limit) {
        stopped = true
        chunks.length = 0
        resolve({ kind: "too-large" })
        return
      }
      chunks.push(chunk)
    })
    request.on("end", () => {
      if (!stopped) resolve({ kind: "ok", bytes: Buffer.concat(chunks) })
    })
    request.on("error", reject)
  })
}
