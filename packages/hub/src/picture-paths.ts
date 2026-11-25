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
