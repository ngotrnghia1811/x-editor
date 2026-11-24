// Unit 35A (Q-A 14.4): the pure rules for the names of dropped images.
// The hub store, the desktop app and the tests share them. No file here
// touches the disk.

export const IMAGE_EXTENSIONS = ["png", "jpg", "jpeg", "gif", "webp", "svg"] as const
export type ImageExtension = (typeof IMAGE_EXTENSIONS)[number]

// WHY 20 MB: a phone photo is 3 to 8 MB, and a screenshot of a large
// screen is under 10 MB. The cap keeps one drop from filling the hub.
export const IMAGE_BYTE_LIMIT = 20 * 1024 * 1024
export const IMAGE_NAME_LIMIT = 120
// The folder of the images, inside the sync folder and inside the hub data
// folder. It is the app's own folder, never a group.
export const IMAGES_FOLDER_NAME = "images"

const MIME_BY_EXTENSION: Record<ImageExtension, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  svg: "image/svg+xml",
}

export function imageExtensionOf(name: string): ImageExtension | null {
  const dot = name.lastIndexOf(".")
  if (dot <= 0) return null
  const extension = name.slice(dot + 1).toLowerCase()
  return (IMAGE_EXTENSIONS as readonly string[]).includes(extension) ? (extension as ImageExtension) : null
}

export function imageMimeOf(name: string): string | null {
  const extension = imageExtensionOf(name)
  return extension ? MIME_BY_EXTENSION[extension] : null
}

// A name that is safe as one file name in the images folder: no folder
// part, no hidden file, no control character, a known image extension.
export function isImageFileName(name: string): boolean {
  if (name.length === 0 || name.length > IMAGE_NAME_LIMIT) return false
  if (name.startsWith(".") || name !== name.trim()) return false
  // eslint-disable-next-line no-control-regex
  if (/[\\/\u0000-\u001f\u007f]/.test(name)) return false
  if (name.includes("..")) return false
  return imageExtensionOf(name) !== null
}

// The compare key of a name. The two systems fold case and normalize
// Unicode in different ways, so a clash check uses the folded form.
export function imageNameKey(name: string): string {
  return name.normalize("NFC").toLowerCase()
}

// A dropped file name made safe: the characters that a file system or a
// Markdown path cannot hold become "-". The extension is lowercase. A
// name with no usable stem becomes "image".
export function sanitizeImageName(rawName: string, fallbackExtension: ImageExtension = "png"): string {
  const base = rawName.split(/[\\/]/).pop() ?? ""
  const dot = base.lastIndexOf(".")
  const tail = dot >= 0 ? base.slice(dot + 1).toLowerCase() : ""
  const known = (IMAGE_EXTENSIONS as readonly string[]).includes(tail) ? (tail as ImageExtension) : null
  const extension = known ?? fallbackExtension
  const rawStem = known !== null ? base.slice(0, dot) : base
  // eslint-disable-next-line no-control-regex
  const stem = rawStem.normalize("NFC").replace(/[:*?"<>|\u0000-\u001f\u007f]/g, "-").replace(/\.{2,}/g, ".").replace(/^[.\s]+/, "").trim()
  const kept = (stem.length > 0 ? stem : "image").slice(0, IMAGE_NAME_LIMIT - extension.length - 8).trim()
  return `${kept.length > 0 ? kept : "image"}.${extension}`
}

// The first free name. A clash adds " 2", then " 3", and so on, before the
// extension. `taken` holds the names of the images folder and of the hub.
export function pickImageName(rawName: string, taken: Iterable<string>, fallbackExtension: ImageExtension = "png"): string {
  const base = sanitizeImageName(rawName, fallbackExtension)
  const keys = new Set<string>()
  for (const name of taken) keys.add(imageNameKey(name))
  if (!keys.has(imageNameKey(base))) return base
  const dot = base.lastIndexOf(".")
  const stem = base.slice(0, dot)
  const extension = base.slice(dot)
  for (let n = 2; n < 100000; n += 1) {
    const candidate = `${stem} ${n}${extension}`
    if (!keys.has(imageNameKey(candidate))) return candidate
  }
  throw new Error("No free image name.")
}

// The Markdown path of an image: `images/<name>`. The name is percent
// encoded, so a space or a bracket never breaks the Markdown. The path is
// relative to the sync folder.
export function imageSrcOf(name: string): string {
  return `${IMAGES_FOLDER_NAME}/${encodeURIComponent(name).replace(/\(/g, "%28").replace(/\)/g, "%29")}`
}

// The reverse of `imageSrcOf`. Null when the text is not an image path of
// this app. A path with a folder part, a "..", or a bad escape gives null.
export function imageNameOfSrc(src: string): string | null {
  const prefix = `${IMAGES_FOLDER_NAME}/`
  if (!src.startsWith(prefix)) return null
  const encoded = src.slice(prefix.length)
  if (encoded.length === 0 || encoded.includes("/") || encoded.includes("\\")) return null
  let name: string
  try {
    name = decodeURIComponent(encoded)
  } catch {
    return null
  }
  return isImageFileName(name) ? name : null
}

// The kind of an image from its first bytes. A file with a wrong
// extension, or text that is no image, gives null.
export function sniffImageExtension(bytes: Uint8Array): ImageExtension | null {
  const at = (index: number): number => bytes[index] ?? -1
  if (bytes.length >= 8 && at(0) === 0x89 && at(1) === 0x50 && at(2) === 0x4e && at(3) === 0x47) return "png"
  if (bytes.length >= 3 && at(0) === 0xff && at(1) === 0xd8 && at(2) === 0xff) return "jpg"
  if (bytes.length >= 6 && at(0) === 0x47 && at(1) === 0x49 && at(2) === 0x46 && at(3) === 0x38) return "gif"
  if (bytes.length >= 12 && at(0) === 0x52 && at(1) === 0x49 && at(2) === 0x46 && at(3) === 0x46 && at(8) === 0x57 && at(9) === 0x45 && at(10) === 0x42 && at(11) === 0x50) {
    return "webp"
  }
  const head = new TextDecoder("utf-8").decode(bytes.subarray(0, 2048)).replace(/^\uFEFF/, "")
  if (/<svg[\s>]/i.test(head)) return "svg"
  return null
}

// Does the extension of the name fit the bytes? jpg and jpeg match each
// other.
export function imageBytesFitName(name: string, bytes: Uint8Array): boolean {
  const named = imageExtensionOf(name)
  const sniffed = sniffImageExtension(bytes)
  if (named === null || sniffed === null) return false
  const family = (extension: ImageExtension): string => (extension === "jpeg" ? "jpg" : extension)
  return family(named) === family(sniffed)
}
