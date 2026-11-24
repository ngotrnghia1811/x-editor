import {
  IMAGE_BYTE_LIMIT,
  imageBytesFitName,
  imageNameKey,
  imageSrcOf,
  pickImageName,
  sanitizeImageName,
  sniffImageExtension,
} from "@x-editor/hub"
import { listHubImages, readHubImage, writeHubImage } from "./hub-images"
import type { LocalImages } from "./local-images"

// Unit 35A (Q-A 14.4, "Folder plus hub"): the one place that moves image
// bytes. A drop writes the image into the images folder of this Mac and
// sends a copy to the hub. A reconcile pass copies the images that only one
// side has: a hub image that this Mac lacks is written into the folder, and
// a folder image that the hub lacks is sent. A name with other bytes on the
// two sides stays as it is on both and is logged: nothing is overwritten.
// Deliberately independent of `electron`.

export const IMAGE_TOO_LARGE_MESSAGE = "The image is larger than 20 MB. Nothing was inserted."
export const IMAGE_NOT_AN_IMAGE_MESSAGE = "This file is not an image that x-editor can show. Nothing was inserted."
export const IMAGE_NO_FOLDER_MESSAGE = "Link a sync folder in Settings before you drop or paste images."
export const IMAGE_WRITE_FAILED_MESSAGE = "x-editor could not save the image in the images folder."

export type ImportAnswer = { ok: true; name: string; src: string } | { ok: false; message: string }

export interface ReconcileResult {
  downloaded: number
  uploaded: number
  clashes: string[]
}

export class ImageSync {
  private readonly local: LocalImages
  private readonly log: (message: string) => void
  private origin: string | null = null
  private running: Promise<ReconcileResult> | null = null
  private readonly reportedClashes = new Set<string>()

  constructor(local: LocalImages, log: (message: string) => void = () => undefined) {
    this.local = local
    this.log = log
  }

  setHubOrigin(origin: string | null): void {
    this.origin = origin
  }

  // The name that the drop gets: a safe name, with the extension that the
  // bytes show, and the first free " 2" form.
  async importBytes(rawName: string, bytes: Buffer): Promise<ImportAnswer> {
    if (bytes.length > IMAGE_BYTE_LIMIT) return { ok: false, message: IMAGE_TOO_LARGE_MESSAGE }
    const sniffed = sniffImageExtension(bytes)
    if (bytes.length === 0 || sniffed === null) return { ok: false, message: IMAGE_NOT_AN_IMAGE_MESSAGE }
    if (!this.local.hasFolder()) return { ok: false, message: IMAGE_NO_FOLDER_MESSAGE }
    let wanted = sanitizeImageName(rawName, sniffed)
    // WHY: a file that is named ".png" but holds a JPEG shows as a JPEG.
    if (!imageBytesFitName(wanted, bytes)) wanted = `${wanted.slice(0, wanted.lastIndexOf("."))}.${sniffed}`
    const origin = this.origin
    const hubNames = origin === null ? null : await listHubImages(origin)
    const taken = new Set<string>([...(await this.local.names()), ...(hubNames ?? []).map((entry) => entry.name)])
    for (let attempt = 0; attempt < 20; attempt += 1) {
      const name = pickImageName(wanted, taken, sniffed)
      let result
      try {
        result = await this.local.write(name, bytes)
      } catch (error) {
        this.log(`an image write failed: ${error instanceof Error ? error.message : String(error)}`)
        return { ok: false, message: IMAGE_WRITE_FAILED_MESSAGE }
      }
      if (result === "clash") {
        taken.add(name)
        continue
      }
      if (origin !== null) {
        const sent = await writeHubImage(origin, name, bytes)
        // A clash on the hub means that another Mac sent other bytes under
        // this name in the last seconds. Both copies stay. The reconcile
        // pass logs it.
        if (sent === "failed") this.log(`the hub copy of ${name} waits for the next pass`)
      }
      return { ok: true, name, src: imageSrcOf(name) }
    }
    return { ok: false, message: IMAGE_WRITE_FAILED_MESSAGE }
  }

  // One image from the hub into the folder, for a display that finds the
  // file missing. Null when the hub lacks it or cannot be reached.
  async fetchOne(name: string): Promise<boolean> {
    const origin = this.origin
    if (origin === null || !this.local.hasFolder()) return false
    const bytes = await readHubImage(origin, name)
    if (bytes === null || !imageBytesFitName(name, bytes)) return false
    try {
      await this.local.write(name, bytes)
      return true
    } catch {
      return false
    }
  }

  // One pass at a time: a second call waits for the running pass.
  reconcile(): Promise<ReconcileResult> {
    if (this.running) return this.running
    const run = this.reconcileOnce().finally(() => {
      this.running = null
    })
    this.running = run
    return run
  }

  private async reconcileOnce(): Promise<ReconcileResult> {
    const result: ReconcileResult = { downloaded: 0, uploaded: 0, clashes: [] }
    const origin = this.origin
    if (origin === null || !this.local.hasFolder()) return result
    const hubImages = await listHubImages(origin)
    if (hubImages === null) return result
    const localNames = await this.local.names()
    const localKeys = new Set(localNames.map(imageNameKey))
    const hubKeys = new Set(hubImages.map((entry) => imageNameKey(entry.name)))
    for (const entry of hubImages) {
      if (localKeys.has(imageNameKey(entry.name)) || entry.bytes > IMAGE_BYTE_LIMIT) continue
      const bytes = await readHubImage(origin, entry.name)
      if (bytes === null || !imageBytesFitName(entry.name, bytes)) continue
      try {
        if ((await this.local.write(entry.name, bytes)) === "created") result.downloaded += 1
      } catch (error) {
        this.log(`a hub image could not be written: ${error instanceof Error ? error.message : String(error)}`)
      }
    }
    for (const name of localNames) {
      if (hubKeys.has(imageNameKey(name))) continue
      const image = await this.local.read(name)
      if (image === null || !imageBytesFitName(name, image.bytes)) continue
      const sent = await writeHubImage(origin, name, image.bytes)
      if (sent === "created") result.uploaded += 1
      else if (sent === "clash") this.noteClash(name, result)
    }
    return result
  }

  private noteClash(name: string, result: ReconcileResult): void {
    result.clashes.push(name)
    if (this.reportedClashes.has(name)) return
    this.reportedClashes.add(name)
    this.log(`the image ${name} has other bytes on the hub. Both copies stay.`)
  }
}
