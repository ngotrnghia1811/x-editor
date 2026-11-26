// Unit 36B (Q-A 24.6): the pure rules of the image menu on the desktop.
// They run under plain Node in the unit tests.

// The picture formats that a crop can write. A GIF can move and an SVG has
// no pixels, so a crop refuses both.
const CROP_EXTENSIONS: ReadonlySet<string> = new Set(["png", "jpg", "jpeg", "webp"])

export const CROP_ATTEMPT_LIMIT = 50
export const CROP_NAME_LIMIT = 200
export const CROP_FORMAT_MESSAGE = "x-editor cannot crop an SVG or a GIF picture."
export const CROP_NAME_MESSAGE = "The name of this picture is too long for a crop."
export const CROP_TAKEN_MESSAGE = "x-editor found no free name for the cropped picture."

export interface PictureKeyParts {
  // The folder part with its last slash, or "" for a picture in the root.
  folder: string
  file: string
}

export function splitPictureKey(key: string): PictureKeyParts {
  const cut = key.lastIndexOf("/")
  return { folder: key.slice(0, cut + 1), file: key.slice(cut + 1) }
}

export interface FileNameParts {
  base: string
  extension: string
}

// The base and the extension (no dot, lower case) of a file name. Null when
// the name has no extension.
export function splitFileName(file: string): FileNameParts | null {
  const dot = file.lastIndexOf(".")
  if (dot <= 0 || dot === file.length - 1) return null
  return { base: file.slice(0, dot), extension: file.slice(dot + 1).toLowerCase() }
}

export function isCropFormat(file: string): boolean {
  const parts = splitFileName(file)
  return parts !== null && CROP_EXTENSIONS.has(parts.extension)
}

const CROP_SUFFIX = / \(crop(?: [1-9]\d*)?\)$/

// The name of the nth crop of a picture: `fig (crop).png`, then
// `fig (crop 2).png`, then `fig (crop 3).png`. A crop of a crop keeps one
// suffix, so `fig (crop).png` gives `fig (crop 2).png`, not
// `fig (crop) (crop).png`.
export function cropFileName(base: string, extension: string, attempt: number): string {
  const stem = base.replace(CROP_SUFFIX, "")
  const mark = attempt <= 1 ? "(crop)" : `(crop ${attempt})`
  return `${stem} ${mark}.${extension}`
}
