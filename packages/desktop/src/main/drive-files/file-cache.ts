import { mkdir, readdir, readFile, rm, stat, utimes, writeFile, rename } from "node:fs/promises"
import path from "node:path"
import { isDriveId } from "./drive-rest"

// Unit 26B: the disk cache of the desktop app for the bytes of Drive
// images, so an inline image in a document does not download again at
// each render. Deliberately independent of `electron`.
//
// One entry is two files in the cache folder: `<id>.bin` with the bytes and
// `<id>.json` with the MIME type. The cache keeps at most
// `MAX_CACHE_BYTES`. A `put` removes the entries that the app used last
// longest ago until the total fits. Settings shows the total, and its
// "Clear cache" button removes the folder content.

export const FILE_CACHE_FOLDER_NAME = "drive-file-cache"
export const MAX_CACHE_BYTES = 256 * 1024 * 1024

export interface CachedFile {
  bytes: Uint8Array
  mimeType: string
}

export interface FileCache {
  readonly folder: string
  get(id: string): Promise<CachedFile | null>
  put(id: string, bytes: Uint8Array, mimeType: string): Promise<void>
  sizeBytes(): Promise<number>
  clear(): Promise<void>
}

interface Entry {
  id: string
  bytes: number
  usedAt: number
}

export function createFileCache(folder: string, maxBytes: number = MAX_CACHE_BYTES): FileCache {
  const binPath = (id: string): string => path.join(folder, `${id}.bin`)
  const metaPath = (id: string): string => path.join(folder, `${id}.json`)

  async function entries(): Promise<Entry[]> {
    let names: string[]
    try {
      names = await readdir(folder)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return []
      throw error
    }
    const list: Entry[] = []
    for (const name of names) {
      if (!name.endsWith(".bin")) continue
      const id = name.slice(0, -4)
      try {
        const info = await stat(path.join(folder, name))
        list.push({ id, bytes: info.size, usedAt: info.mtimeMs })
      } catch (error) {
        // A file that a parallel `clear` removed. The next count is right.
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error
      }
    }
    return list
  }

  async function remove(id: string): Promise<void> {
    await rm(binPath(id), { force: true })
    await rm(metaPath(id), { force: true })
  }

  return {
    folder,

    async get(id) {
      if (!isDriveId(id)) return null
      try {
        const [bytes, meta] = await Promise.all([readFile(binPath(id)), readFile(metaPath(id), "utf8")])
        const mimeType = (JSON.parse(meta) as { mimeType?: unknown }).mimeType
        // The time of the last use, for the order of the removals.
        const now = new Date()
        await utimes(binPath(id), now, now).catch(() => undefined)
        return { bytes: new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength), mimeType: typeof mimeType === "string" ? mimeType : "application/octet-stream" }
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ENOENT") return null
        // A damaged entry: remove it, so the next read downloads again.
        console.warn(`[desktop] a damaged entry of the file cache was removed: ${error instanceof Error ? error.message : String(error)}`)
        await remove(id)
        return null
      }
    },

    async put(id, bytes, mimeType) {
      if (!isDriveId(id) || bytes.byteLength > maxBytes) return
      await mkdir(folder, { recursive: true })
      await writeFile(`${binPath(id)}.tmp`, bytes)
      await writeFile(metaPath(id), JSON.stringify({ mimeType }))
      await rename(`${binPath(id)}.tmp`, binPath(id))
      const list = (await entries()).sort((a, b) => a.usedAt - b.usedAt)
      let total = list.reduce((sum, entry) => sum + entry.bytes, 0)
      for (const entry of list) {
        if (total <= maxBytes) break
        if (entry.id === id) continue
        await remove(entry.id)
        total -= entry.bytes
      }
    },

    async sizeBytes() {
      return (await entries()).reduce((sum, entry) => sum + entry.bytes, 0)
    },

    async clear() {
      await rm(folder, { recursive: true, force: true })
    },
  }
}
