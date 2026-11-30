import { imageNameOfSrc, isImageFileName } from "./image-logic"

// Unit 35C (Q-A 19.5): the pure rules for a picture path in a document, for
// example `![fig](blog-figures/fig.png)`. No DOM here, so
// `tests/picture-path.test.ts` runs every rule under plain Node.
//
// A picture path is relative to the folder of the .md file of the document.
// This is the rule of Markdown, Typora, and Obsidian. A document at the top of
// the sync folder writes `blog-figures/fig.png`. A document in the group
// folder `Work` writes `../blog-figures/fig.png`.
//
// Unit 35D: a path that finds no file next to the .md file is tried again from
// the top of the sync folder (`resolvePictureCandidates`). The text of the
// document never changes.
//
// One special case stays from unit 35A: the path `images/<name>` of a dropped
// image is relative to the sync folder, from any document.
//
// The key of a picture is its path inside the sync folder, with `/` between
// the parts. The hub and the desktop app use the same key. The rule for a key
// sits in `packages/hub/src/picture-paths.ts`, and `tests/picture-path.test.ts`
// holds the same vectors as `packages/hub/tests/pictures.test.ts`.

// The address of a picture in the desktop app. `x-editor-image://picture/` is
// the host of unit 35C. The host `local` of unit 35A stays as it was.
export const PICTURE_SCHEME_BASE = "x-editor-image://picture/"

export const PICTURE_KEY_LIMIT = 512
export const PICTURE_SEGMENT_LIMIT = 200
export const PICTURE_SEGMENT_COUNT_LIMIT = 8

// The key can never leave the sync folder: no absolute part, no "." or ".."
// part, no hidden part, no backslash, no control character, and an image
// extension on the last part.
export function isPictureKey(key: string): boolean {
  if (key.length === 0 || key.length > PICTURE_KEY_LIMIT) return false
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
  return isImageFileName(parts[parts.length - 1] ?? "")
}

// The part of an address for a key: each part is percent encoded.
export function pictureKeyToUrlPath(key: string): string {
  return key.split("/").map((part) => encodeURIComponent(part)).join("/")
}

export type PictureTarget =
  // A dropped image of unit 35A: `images/<name>`.
  | { kind: "images"; name: string }
  // A picture inside the sync folder.
  | { kind: "picture"; key: string }
  // An image path that must show nothing: it is absolute, it leaves the sync
  // folder, or its key is not safe.
  | { kind: "refused" }

// A part of a path as text. A bad escape stays as it is, so a file name with a
// lone "%" still works.
function decodePart(part: string): string {
  try {
    return decodeURIComponent(part)
  } catch {
    return part
  }
}

// What a document path means.
// - `src` is the text of the node: `blog-figures/fig%20(ink).png` or
//   `blog-figures/fig (ink).png` (Typora writes both forms).
// - `folder` is the folder of the .md file, relative to the sync folder, with
//   "/" between parts. It is "" for a file at the top.
// The answer is null for a path that is no local image path: a web address,
// a `data:` address, a `#` link, or a name with no image extension. The
// caller leaves such a path as it is.
export function resolvePictureSrc(src: string, folder: string): PictureTarget | null {
  const dropped = imageNameOfSrc(src)
  if (dropped !== null) return { kind: "images", name: dropped }
  if (src === "" || src.startsWith("#") || src.startsWith("//") || /^[a-z][a-z0-9+.-]*:/i.test(src)) return null
  // A query or a fragment is no part of a file name in a local path.
  const path = src.split(/[?#]/)[0] ?? ""
  const raw = path.split("/")
  if (!isImageFileName(decodePart(raw[raw.length - 1] ?? ""))) return null
  if (path.startsWith("/") || path.includes("\\")) return { kind: "refused" }
  const parts: string[] = folder === "" ? [] : folder.split("/")
  for (const rawPart of raw) {
    const part = decodePart(rawPart)
    // WHY: an encoded slash or backslash must not make a folder part.
    if (part.includes("/") || part.includes("\\")) return { kind: "refused" }
    if (part === "" || part === ".") continue
    if (part === "..") {
      // A ".." above the sync folder leaves it.
      if (parts.length === 0) return { kind: "refused" }
      parts.pop()
      continue
    }
    parts.push(part)
  }
  const key = parts.join("/")
  // `../images/x.png` from a group folder is the dropped image `x.png`.
  const droppedByKey = imageNameOfSrc(key)
  if (droppedByKey !== null) return { kind: "images", name: droppedByKey }
  return isPictureKey(key) ? { kind: "picture", key } : { kind: "refused" }
}

export type PictureCandidates =
  | { kind: "images"; name: string }
  // The keys to try, in order. The first key is the one next to the .md file.
  | { kind: "picture"; keys: string[] }
  | { kind: "refused" }

// Unit 35D (Q-A 21.2, 22.2): the keys that a path can mean, in order.
// 1. The key from the folder of the .md file, as `resolvePictureSrc` gives it.
// 2. The same path from the TOP of the sync folder, only for a document in a
//    group folder. A move of a document from the top into a group then keeps
//    its pictures, and the text of the document never changes.
// WHY every guard stays: both keys come from `resolvePictureSrc`, so an
// absolute path, a backslash, an encoded slash, a hidden part, and an unsafe
// key give no key. A ".." above the sync folder is refused for key 1, and
// then no second key exists. From the top, the same ".." is refused too, so a
// path with ".." never gets a second key. Key 2 is never the dropped image
// `images/<name>`: only key 1 can name it.
export function resolvePictureCandidates(src: string, folder: string): PictureCandidates | null {
  const first = resolvePictureSrc(src, folder)
  if (first === null || first.kind !== "picture") return first
  const keys = [first.key]
  if (folder !== "") {
    const top = resolvePictureSrc(src, "")
    if (top !== null && top.kind === "picture" && top.key !== first.key) keys.push(top.key)
  }
  return { kind: "picture", keys }
}

// The key to show. `exists` tells if the key has a file: true, false, or
// undefined while that is not known yet.
// - One key: that key, with no question.
// - The first key that exists wins, so a file next to the .md file beats the
//   file at the top.
// - null while an earlier key is not known yet. The caller shows a pending
//   picture, so a wrong picture never flashes.
// - No key exists: the first key, so the placeholder names the nearest path.
export function pickPictureKey(keys: readonly string[], exists: (key: string) => boolean | undefined): string | null {
  const first = keys[0]
  if (first === undefined) return null
  if (keys.length === 1) return first
  for (const key of keys) {
    const found = exists(key)
    if (found === undefined) return null
    if (found) return key
  }
  return first
}

// Unit 38K (Q-A 19.5, 19.6, 41.4): the ink copy of a picture. x-pdf writes
// `<name> (ink).png` next to `<name>.png` when the user draws on the picture.
// x-editor shows the copy in place of the original, and the text of the
// document never changes. The rule has three copies that must change together:
// `inkKeyOf` in `packages/hub/src/picture-paths.ts`, this one, and the use in
// `packages/desktop/src/main/images/markdown-pictures.ts`. Each test file holds
// the same table of names.
// WHY the same case rule as x-pdf: an original with the extension `.PNG` has a
// copy too, and the copy always has a lower case `.png`.
const INK_COPY_SUFFIX = " (ink).png"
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

// The keys to ask for: each key, then its ink copy. No key twice.
export function withInkKeys(keys: readonly string[]): string[] {
  const all: string[] = []
  for (const key of keys) {
    for (const next of [key, inkKeyOf(key)]) {
      if (next !== null && !all.includes(next)) all.push(next)
    }
  }
  return all
}

export type ShownPicture = {
  // The key of the file to show: the ink copy when it exists.
  key: string
  // The key that the path of the document means (the 35D rule).
  original: string
}

// The picture to show for the keys of one path (Q-A 41.4: a copy always wins).
// 1. The original is the key that `pickPictureKey` picks. A key with only an
//    ink copy counts as present, so x-editor shows the copy of a picture that
//    has no original (a real picture is better than a placeholder).
// 2. The ink copy of that key shows when it exists, even if it is older.
// 3. While the copy is not known yet, the original shows. When unsure, show
//    the original (data safety first).
// Null while the 35D rule must wait for an earlier key.
export function pickShownKey(keys: readonly string[], exists: (key: string) => boolean | undefined): ShownPicture | null {
  const original = pickPictureKey(keys, (key) => {
    const found = exists(key)
    if (found === true) return true
    const ink = inkKeyOf(key)
    const copy = ink === null ? false : exists(ink)
    if (copy === true) return true
    if (found === undefined || copy === undefined) return undefined
    return false
  })
  if (original === null) return null
  const ink = inkKeyOf(original)
  return ink !== null && exists(ink) === true ? { key: ink, original } : { key: original, original }
}

// The folder name of a group, as the desktop app writes it
// (`packages/desktop/src/main/folder-link/folder-plan.ts`, `groupFolderName`).
// The web app and the iPad use it to find the folder of a document, because
// they know the group name but not the folder. A group folder that got a
// number there ("Work 2") has the other name on the desktop.
const BAD_NAME_CHARACTERS = /[/\\:*?"<>|\u0000-\u001f\u007f]/g
const MAX_NAME_LENGTH = 120

// Unit 38J: the same rule for a file name, with its own fallback (`cleanName`
// of `folder-plan.ts`). The status line builds the relative path of a document
// with it.
export function cleanFileNameOf(name: string, fallback: string): string {
  let clean = name.normalize("NFC").replace(BAD_NAME_CHARACTERS, "-").trim()
  clean = clean.replace(/^\.+/, "-")
  if (clean === "") return fallback
  const characters = Array.from(clean)
  if (characters.length > MAX_NAME_LENGTH) clean = characters.slice(0, MAX_NAME_LENGTH).join("").trimEnd()
  return clean === "" ? fallback : clean
}

export function groupFolderNameOf(name: string): string {
  return cleanFileNameOf(name, "Group")
}
