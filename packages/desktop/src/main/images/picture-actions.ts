import { readFile, stat } from "node:fs/promises"
import path from "node:path"
import { IMAGE_BYTE_LIMIT, imageSrcOf, isPictureKey } from "@x-editor/hub"
import { IMAGE_TOO_LARGE_MESSAGE, type ImportAnswer } from "./image-sync"
import {
  CROP_ATTEMPT_LIMIT,
  CROP_FORMAT_MESSAGE,
  CROP_NAME_LIMIT,
  CROP_NAME_MESSAGE,
  CROP_TAKEN_MESSAGE,
  cropFileName,
  isCropFormat,
  splitFileName,
  splitPictureKey,
} from "./picture-actions-rules"
import { readPicture, realFileOf, writePicture } from "./picture-files"

// Unit 36B (Q-A 24.6): the work behind the image menu on the desktop. Copy
// needs Electron and stays in `./images-electron.ts`. Reading a picture,
// finding its real file, replacing it, and cropping it run here under plain
// Node, so the unit tests use temp folders. The service never writes over a
// file: a crop takes the first free name.

export const NO_FOLDER_MESSAGE = "Link a sync folder in Settings to use this picture."
export const PICTURE_MISSING_MESSAGE = "This picture is not on this Mac."
export const PICTURE_TOO_LARGE_MESSAGE = "This picture is larger than 20 MB."
export const PICTURE_NOT_IMAGE_MESSAGE = "This file is not a picture that x-editor can use."
export const PICTURE_OUTSIDE_MESSAGE = "This picture is not a file in the sync folder."
export const PICKED_UNREADABLE_MESSAGE = "x-editor could not read the picked file."
export const CROP_WRITE_FAILED_MESSAGE = "x-editor could not save the cropped picture."

export type ReadAnswer = { ok: true; bytes: Buffer; type: string } | { ok: false; message: string }
export type PathAnswer = { ok: true; path: string } | { ok: false; message: string }
export type CropAnswer = { ok: true; name: string; src: string | null } | { ok: false; message: string }

export interface PictureActionsDeps {
  rootOf(): string | null
  importBytes(rawName: string, bytes: Buffer): Promise<ImportAnswer>
  // Called after a crop in the images folder, so the hub gets its copy.
  imageWritten(): void
}

export class PictureActions {
  private readonly deps: PictureActionsDeps

  constructor(deps: PictureActionsDeps) {
    this.deps = deps
  }

  // The bytes of a picture of the sync folder, for the page to copy or crop.
  async read(key: unknown): Promise<ReadAnswer> {
    const root = this.deps.rootOf()
    if (root === null) return { ok: false, message: NO_FOLDER_MESSAGE }
    if (typeof key !== "string" || !isPictureKey(key)) return { ok: false, message: PICTURE_NOT_IMAGE_MESSAGE }
    const read = await readPicture(root, key)
    if (read.kind === "ok") return { ok: true, bytes: read.file.bytes, type: read.file.type }
    if (read.kind === "too-large") return { ok: false, message: PICTURE_TOO_LARGE_MESSAGE }
    if (read.kind === "not-image") return { ok: false, message: PICTURE_NOT_IMAGE_MESSAGE }
    return { ok: false, message: PICTURE_MISSING_MESSAGE }
  }

  // The real file of a picture, for "Show in Finder". The guard of the
  // picture files holds: a link that leaves the sync folder gives no path.
  async realPath(key: unknown): Promise<PathAnswer> {
    const root = this.deps.rootOf()
    if (root === null) return { ok: false, message: NO_FOLDER_MESSAGE }
    if (typeof key !== "string" || !isPictureKey(key)) return { ok: false, message: PICTURE_OUTSIDE_MESSAGE }
    const real = await realFileOf(root, key)
    return real === null ? { ok: false, message: PICTURE_OUTSIDE_MESSAGE } : { ok: true, path: real }
  }

  // The file that the user picked in "Replace": the same placing as a drop.
  async replace(filePath: string): Promise<ImportAnswer> {
    let bytes: Buffer
    try {
      const info = await stat(filePath)
      if (!info.isFile()) return { ok: false, message: PICKED_UNREADABLE_MESSAGE }
      if (info.size > IMAGE_BYTE_LIMIT) return { ok: false, message: IMAGE_TOO_LARGE_MESSAGE }
      bytes = await readFile(filePath)
    } catch {
      return { ok: false, message: PICKED_UNREADABLE_MESSAGE }
    }
    return this.deps.importBytes(path.basename(filePath), bytes)
  }

  // A crop writes a NEW file next to the source: `<name> (crop).<ext>`, then
  // `(crop 2)` and so on. The write never replaces a file (a hard link that
  // fails when the name exists), so the original and earlier crops stay.
  async crop(key: unknown, bytes: Buffer): Promise<CropAnswer> {
    const root = this.deps.rootOf()
    if (root === null) return { ok: false, message: NO_FOLDER_MESSAGE }
    if (typeof key !== "string" || !isPictureKey(key)) return { ok: false, message: PICTURE_NOT_IMAGE_MESSAGE }
    const { folder, file } = splitPictureKey(key)
    const parts = splitFileName(file)
    if (parts === null || !isCropFormat(file)) return { ok: false, message: CROP_FORMAT_MESSAGE }
    if (bytes.length === 0 || bytes.length > IMAGE_BYTE_LIMIT) return { ok: false, message: bytes.length === 0 ? CROP_WRITE_FAILED_MESSAGE : IMAGE_TOO_LARGE_MESSAGE }
    // WHY: the source must be a real picture of the sync folder. A missing
    // file gives a clear message and no new file.
    const source = await this.read(key)
    if (!source.ok) return source
    for (let attempt = 1; attempt <= CROP_ATTEMPT_LIMIT; attempt += 1) {
      const name = cropFileName(parts.base, parts.extension, attempt)
      if (name.length > CROP_NAME_LIMIT) return { ok: false, message: CROP_NAME_MESSAGE }
      const written = await writePicture(root, `${folder}${name}`, bytes, null)
      if (written === "changed") continue
      if (written === "refused") return { ok: false, message: CROP_WRITE_FAILED_MESSAGE }
      // A crop of a dropped image sits in the images folder. The sync pass
      // would copy it to the hub in a few seconds, and this call asks for the
      // pass now.
      if (folder === "images/") this.deps.imageWritten()
      return { ok: true, name, src: folder === "images/" ? imageSrcOf(name) : null }
    }
    return { ok: false, message: CROP_TAKEN_MESSAGE }
  }
}
