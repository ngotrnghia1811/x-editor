import { imageExtensionOf } from "./image-names"

// Unit 35C (Q-A 19.5): the pure rules for the key of a picture.
//
// A picture key is the path of a picture file inside the sync folder, with
// `/` between the parts, for example `blog-figures/fig (ink).png`. The hub
// keeps the picture under the same relative path. The desktop app keeps the
// same path inside its own sync folder. No file here touches the disk.

export const PICTURES_DIR_NAME = "pictures"
export const PICTURE_KEY_LIMIT = 512
export const PICTURE_SEGMENT_LIMIT = 200
// WHY 8 parts: a picture sits in a group folder or one level below it. The
// cap keeps a hostile path short without a lower limit for real use.
export const PICTURE_SEGMENT_COUNT_LIMIT = 8

// The key is safe when it can never leave the folder that holds it: no
// absolute part, no "." or ".." part, no hidden part, no backslash, no
// control character. The last part has an image extension.
export function isPictureKey(key: string): boolean {
  if (typeof key !== "string" || key.length === 0 || key.length > PICTURE_KEY_LIMIT) return false
  if (key.startsWith("/")) return false
  // eslint-disable-next-line no-control-regex
  if (/[\\\u0000-\u001f\u007f]/.test(key)) return false
  const parts = key.split("/")
  if (parts.length > PICTURE_SEGMENT_COUNT_LIMIT) return false
  for (const part of parts) {
    if (part.length === 0 || part.length > PICTURE_SEGMENT_LIMIT) return false
    if (part === "." || part === ".." || part.startsWith(".")) return false
    if (part !== part.trim()) return false
  }
  return imageExtensionOf(parts[parts.length - 1] ?? "") !== null
}

// Unit 38K (Q-A 19.5, 19.6, 41.4): the ink copy of a picture. x-pdf writes
// `<name> (ink).png` next to `<name>.png` when the user draws on the picture.
// x-editor shows the copy in place of the original, and the text of the
// document never changes. The rule has three copies that must change together:
// this one (the desktop app uses it too), `inkKeyOf` in
// `packages/editor/src/images/picture-path.ts`, and the use in
// `packages/desktop/src/main/images/markdown-pictures.ts`. Each test file holds
// the same table of names.
//
// WHY the same case rule as x-pdf (`figure-path.ts` in x-pdf): an original with
// the extension `.PNG` has a copy too, and x-pdf always writes the copy with
// a lower case `.png`. A name that is a copy already gives no second copy.
export const INK_COPY_SUFFIX = " (ink).png"
const PNG_EXTENSION = /\.png$/i
const INK_COPY_NAME = /\s\(ink\)\.png$/i

// The key of the ink copy of a picture key, in the same folder. Null for a key
// that is no `.png` picture, for a key that is a copy already, and for a key
// whose copy would be no safe key (too long, or a hidden part).
export function inkKeyOf(key: string): string | null {
  if (!PNG_EXTENSION.test(key) || INK_COPY_NAME.test(key)) return null
  const ink = `${key.slice(0, -4)}${INK_COPY_SUFFIX}`
  return isPictureKey(key) && isPictureKey(ink) ? ink : null
}

// The part of a URL path for a key: each part is percent encoded, so a
// space, a bracket or a `%` never breaks the URL.
export function pictureKeyToUrlPath(key: string): string {
  return key.split("/").map((part) => encodeURIComponent(part)).join("/")
}

// The reverse. The text is the part of the URL path after `/pictures/`.
// An encoded slash or backslash, a bad escape and an unsafe key give null.
export function pictureKeyFromUrlPath(rest: string): string | null {
  if (rest.length === 0) return null
  const parts: string[] = []
  for (const raw of rest.split("/")) {
    let decoded: string
    try {
      decoded = decodeURIComponent(raw)
    } catch {
      return null
    }
    if (decoded.includes("/") || decoded.includes("\\")) return null
    parts.push(decoded)
  }
  const key = parts.join("/")
  return isPictureKey(key) ? key : null
}
