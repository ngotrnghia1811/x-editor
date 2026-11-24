import { randomBytes } from "node:crypto"
import { lstat, mkdir, readdir, readFile, rename, rm, writeFile } from "node:fs/promises"
import path from "node:path"
import { IMAGE_BYTE_LIMIT, IMAGES_FOLDER_NAME, imageMimeOf, isImageFileName } from "@x-editor/hub"

// Unit 35A (Q-A 14.4): the images folder `<sync folder>/images/` of this
// Mac. The folder is the app's own: no scan reads it as a group
// (`../folder-link/folder-scan.ts`). Deliberately independent of
// `electron`, so `tests/local-images.test.ts` runs it under plain Node.
//
// The rules:
// - A write goes to a hidden temporary file in the same folder and then
//   renames, so a half-written image never shows.
// - A write never replaces a file. The same bytes under the same name are
//   fine, other bytes under that name are a clash.
// - A read serves a regular file with a safe name only, never a link.

export type WriteResult = "created" | "same" | "clash"

export interface LocalImage {
  bytes: Buffer
  type: string
}

export class LocalImages {
  private readonly rootOf: () => string | null

  constructor(rootOf: () => string | null) {
    this.rootOf = rootOf
  }

  hasFolder(): boolean {
    return this.rootOf() !== null
  }

  dir(): string | null {
    const root = this.rootOf()
    return root === null ? null : path.join(root, IMAGES_FOLDER_NAME)
  }

  // The names of the image files. A missing folder holds none.
  async names(): Promise<string[]> {
    const dir = this.dir()
    if (dir === null) return []
    let entries
    try {
      entries = await readdir(dir, { withFileTypes: true })
    } catch {
      return []
    }
    return entries.filter((entry) => entry.isFile() && isImageFileName(entry.name)).map((entry) => entry.name)
  }

  async read(name: string): Promise<LocalImage | null> {
    const dir = this.dir()
    const type = imageMimeOf(name)
    if (dir === null || type === null || !isImageFileName(name)) return null
    const file = path.join(dir, name)
    try {
      const info = await lstat(file)
      if (!info.isFile() || info.size > IMAGE_BYTE_LIMIT) return null
      return { bytes: await readFile(file), type }
    } catch {
      return null
    }
  }

  async write(name: string, bytes: Buffer): Promise<WriteResult> {
    const dir = this.dir()
    if (dir === null || !isImageFileName(name)) throw new Error("The images folder is not available.")
    await mkdir(dir, { recursive: true })
    const target = path.join(dir, name)
    let existing: Buffer | null = null
    try {
      const info = await lstat(target)
      existing = info.isFile() ? await readFile(target) : Buffer.alloc(0)
      if (!info.isFile()) return "clash"
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error
    }
    if (existing !== null) return existing.equals(bytes) ? "same" : "clash"
    const temporary = path.join(dir, `.${randomBytes(4).toString("hex")}.${process.pid}.tmp`)
    try {
      await writeFile(temporary, bytes, { flag: "wx" })
      await rename(temporary, target)
    } catch (error) {
      await rm(temporary, { force: true }).catch(() => undefined)
      throw error
    }
    return "created"
  }
}
