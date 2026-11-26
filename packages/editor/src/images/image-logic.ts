// Unit 35A (Q-A 14.4, 16.4, 16.5): the pure rules of the images in a
// document. No DOM and no Milkdown here, so `tests/image-logic.test.ts` runs
// every rule under plain Node.
//
// The rules:
// - An image of the sync folder has the path `images/<name>` in the
//   Markdown, relative to the sync folder. The page shows it through the
//   desktop scheme or through the hub (`imageDisplayUrl`).
// - An image that was never resized stays `![alt](images/photo.png)`. A
//   resized image is `<img src="images/photo.png" alt="photo" width="300">`
//   (Q-A 16.5, "HTML img width"). Typora, GitHub, and VS Code show that
//   size.
// - The read of an `<img>` tag is strict, as the read of a colour span is
//   (unit 30D): src, alt, width, title, and align only, in double quotes, a
//   whole number for the width. Any other `<img>` tag stays HTML byte for
//   byte.
// - Unit 36B (Q-A 24.6): the title of an image is its caption. An aligned
//   image is written as the `<img>` tag with `align`.

export const IMAGES_FOLDER = "images"
// The same limit as the hub and the desktop app (`IMAGE_BYTE_LIMIT`).
export const IMAGE_MAX_BYTES = 20 * 1024 * 1024
export const IMAGE_FILE_EXTENSIONS = ["png", "jpg", "jpeg", "gif", "webp", "svg"] as const
export const MIN_IMAGE_WIDTH = 32
export const MAX_IMAGE_WIDTH = 10000

export const IMAGE_TOO_LARGE_TEXT = "The image is larger than 20 MB. Nothing was inserted."

export function isImageFileName(name: string): boolean {
  const dot = name.lastIndexOf(".")
  if (dot <= 0) return false
  return (IMAGE_FILE_EXTENSIONS as readonly string[]).includes(name.slice(dot + 1).toLowerCase())
}

// A dropped or pasted file is an image when its type says so or its name
// ends in an image extension.
export function isImageFile(file: { name: string; type: string }): boolean {
  return file.type.startsWith("image/") ? true : isImageFileName(file.name)
}

// The name of an image of the images folder, from its Markdown path, or
// null for any other address. A name with a folder part, a dot-dot, or a
// bad escape gives null.
export function imageNameOfSrc(src: string): string | null {
  const prefix = `${IMAGES_FOLDER}/`
  if (!src.startsWith(prefix)) return null
  const encoded = src.slice(prefix.length)
  if (encoded === "" || encoded.includes("/") || encoded.includes("\\")) return null
  let name: string
  try {
    name = decodeURIComponent(encoded)
  } catch {
    return null
  }
  if (name === "" || name.startsWith(".") || name.includes("/") || name.includes("\\") || name.includes("..")) return null
  return isImageFileName(name) ? name : null
}

// Where the page loads an image from.
export interface ImageDisplayEnvironment {
  // The desktop app: the address of the scheme for a name.
  desktopUrl: ((name: string) => string) | null
  // The web app and the iPad: the `http:` or `https:` origin of the hub.
  hubOrigin: string | null
}

export const DESKTOP_IMAGE_SCHEME_BASE = "x-editor-image://local/"

// The address that the `img` element loads. A path that is not an image of
// the images folder stays as it is.
export function imageDisplayUrl(src: string, environment: ImageDisplayEnvironment): string {
  const name = imageNameOfSrc(src)
  if (name === null) return src
  if (environment.desktopUrl) return environment.desktopUrl(name)
  if (environment.hubOrigin) return `${environment.hubOrigin}/images/${encodeURIComponent(name)}`
  return src
}

// The name that the hidden line shows: "photo.png (hidden)".
export function hiddenImageLabel(src: string, alt: string): string {
  const name = imageNameOfSrc(src)
  if (name !== null) return `${name} (hidden)`
  const tail = src.split(/[?#]/)[0]?.split("/").pop() ?? ""
  let readable = tail
  try {
    readable = decodeURIComponent(tail)
  } catch {
    readable = tail
  }
  const label = readable !== "" ? readable : alt !== "" ? alt : "image"
  return `${label} (hidden)`
}

// Unit 35C (Q-A 19.5): the Markdown of a plain image whose path holds round
// brackets, as Typora writes it: `![fig](blog-figures/fig%20(ink).png)`.
//
// WHY: the Markdown writer of the editor puts a backslash before each round
// bracket of a path, so the file text would change from `(ink)` to `\(ink\)`.
// The two texts mean the same, but a path that the user wrote must stay as the
// user wrote it. This rule gives the text with the brackets as they are. It
// answers null for every case that is not simple. The editor then uses the
// normal writer, which stays correct for any text.
//
// The simple case is:
// - no title,
// - a path with no space, no `<`, `>`, or backslash, and balanced brackets,
// - an alt text of plain letters, digits, and a few marks that have no
//   meaning in Markdown.
const RAW_ALT = /^[\p{L}\p{N} .,:;'"?+=@$%^/-]*$/u

export function rawImageMarkdown(src: string, alt: string, title: string | null | undefined): string | null {
  if (title !== undefined && title !== null && title !== "") return null
  if (!src.includes("(") && !src.includes(")")) return null
  // eslint-disable-next-line no-control-regex
  if (/[\s<>\\\u0000-\u001f\u007f]/.test(src) || !RAW_ALT.test(alt)) return null
  let depth = 0
  for (const character of src) {
    if (character === "(") depth += 1
    else if (character === ")") depth -= 1
    if (depth < 0) return null
  }
  return depth === 0 ? `![${alt}](${src})` : null
}

// Unit 35C: the alt text of a picture that did not load. It names the path,
// so the dashed box tells the person which file is missing.
export function brokenImageText(alt: string, src: string): string {
  return alt === "" ? src : `${alt} (${src})`
}

export function clampImageWidth(width: number, max: number = MAX_IMAGE_WIDTH): number {
  if (!Number.isFinite(width)) return MIN_IMAGE_WIDTH
  return Math.max(MIN_IMAGE_WIDTH, Math.min(Math.round(width), Math.max(MIN_IMAGE_WIDTH, Math.round(max))))
}

// ---- The `<img>` tag --------------------------------------------------

// Unit 36B (Q-A 24.6): the alignment of an image. No attribute means the
// default place of the text flow.
export const IMAGE_ALIGNS = ["left", "center", "right"] as const
export type ImageAlign = (typeof IMAGE_ALIGNS)[number]

export function readImageAlign(value: unknown): ImageAlign | null {
  return typeof value === "string" && (IMAGE_ALIGNS as readonly string[]).includes(value) ? (value as ImageAlign) : null
}

// The facts of an `<img>` tag. `width` and `align` are null when the tag has
// no such attribute, and `title` is "" for no title. A tag holds at least one
// of `width` and `align` (see `parseImgTag`).
export interface ImgTag {
  src: string
  alt: string
  width: number | null
  title: string
  align: ImageAlign | null
}

const ENTITY = /&(amp|lt|gt|quot);/g
const ENTITY_VALUES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"' }

function escapeAttribute(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
}

// null for a value with an entity that this rule does not know.
function unescapeAttribute(value: string): string | null {
  if (/&(?!(amp|lt|gt|quot);)/.test(value)) return null
  return value.replace(ENTITY, (_match, name: string) => ENTITY_VALUES[name] ?? "")
}

const ATTRIBUTE = /\s+([a-z]+)="([^"]*)"/gy
const TAG_START = /^<img(?=\s)/

const TAG_ATTRIBUTES = new Set(["src", "alt", "width", "title", "align"])

// The facts of a strict `<img>` tag, or null when the tag is anything else.
// Strict means:
// - only `src`, `alt`, `width`, `title`, and `align`, each at most once, each
//   in double quotes, and one optional "/" before the ">".
// - `src` is not empty. `width` is a whole number of 1 to 10000. `title` is
//   not empty and has no control character. `align` is left, center, or
//   right.
// - The tag holds a `width` or an `align`. WHY: a tag with neither is the
//   same picture as `![alt](src "title")`, and x-editor never rewrites it.
export function parseImgTag(html: string): ImgTag | null {
  const text = html.trim()
  if (!TAG_START.test(text)) return null
  const end = /\s*\/?>$/.exec(text)
  if (!end) return null
  const attributes = text.slice(4, end.index)
  ATTRIBUTE.lastIndex = 0
  const found: Record<string, string> = {}
  let position = 0
  while (position < attributes.length) {
    ATTRIBUTE.lastIndex = position
    const match = ATTRIBUTE.exec(attributes)
    if (!match) return null
    const name = match[1] ?? ""
    if (!TAG_ATTRIBUTES.has(name)) return null
    if (name in found) return null
    found[name] = match[2] ?? ""
    position = ATTRIBUTE.lastIndex
  }
  const rawSrc = found["src"]
  const rawWidth = found["width"]
  const rawAlign = found["align"]
  const rawTitle = found["title"]
  if (rawSrc === undefined || rawSrc === "") return null
  if (rawWidth === undefined && rawAlign === undefined) return null
  let width: number | null = null
  if (rawWidth !== undefined) {
    if (!/^[1-9]\d{0,4}$/.test(rawWidth)) return null
    width = Number(rawWidth)
    if (width > MAX_IMAGE_WIDTH) return null
  }
  let align: ImageAlign | null = null
  if (rawAlign !== undefined) {
    align = readImageAlign(rawAlign)
    if (align === null) return null
  }
  // eslint-disable-next-line no-control-regex
  if (rawTitle !== undefined && (rawTitle === "" || /[\u0000-\u001f\u007f]/.test(rawTitle))) return null
  const src = unescapeAttribute(rawSrc)
  const alt = unescapeAttribute(found["alt"] ?? "")
  const title = unescapeAttribute(rawTitle ?? "")
  if (src === null || alt === null || title === null) return null
  return { src, alt, width, title, align }
}

export interface ImgTagFacts {
  src: string
  alt: string
  width?: number | null
  title?: string | null
  align?: ImageAlign | null
}

// The tag of a resized or aligned image, in the one form that x-editor
// writes: src, alt, then width, title, and align when they are set. A tag
// with neither width nor align is not an x-editor tag (`parseImgTag` reads
// none back), so the caller writes `![alt](src "title")` for that image.
export function buildImgTag(tag: ImgTagFacts): string {
  const parts = [`src="${escapeAttribute(tag.src)}"`, `alt="${escapeAttribute(tag.alt)}"`]
  if (typeof tag.width === "number" && tag.width > 0) parts.push(`width="${Math.round(tag.width)}"`)
  if (typeof tag.title === "string" && tag.title !== "") parts.push(`title="${escapeAttribute(tag.title)}"`)
  if (tag.align !== undefined && tag.align !== null) parts.push(`align="${tag.align}"`)
  return `<img ${parts.join(" ")}>`
}

// The caption and the alt text of an image: one line of text, at most 500
// characters. A line break or a run of spaces becomes one space. WHY: a
// caption is the title of the image, and a title never holds a line break
// (`parseImgTag` refuses one).
export const CAPTION_LIMIT = 500

export function normalizeImageText(text: string): string {
  // eslint-disable-next-line no-control-regex
  const flat = text.replace(/[\u0000-\u001f\u007f\s]+/g, " ").trim()
  return Array.from(flat).slice(0, CAPTION_LIMIT).join("").trim()
}
