import { isImageFileName, pictureKeyFromUrlPath, pictureKeyToUrlPath } from "@x-editor/hub"

// Unit 35A (Q-A 14.4): the custom scheme that shows a dropped image inside a
// document. Deliberately independent of `electron`.
//
// The Markdown keeps the relative path `images/<name>`, so Typora, Obsidian
// and GitHub show the image too. Only the display changes: the editor gives
// the image element the address `x-editor-image://local/<name>`
// (`packages/editor/src/images/image-display.ts`), and the main process
// answers it with the bytes of `<sync folder>/images/<name>`. WHY a scheme
// and not a `file://` address: the window can read no free file, and the
// scheme serves only a safe name of the images folder.

export const IMAGE_SCHEME = "x-editor-image"
const HOST = "local"

// The privileges for `protocol.registerSchemesAsPrivileged`. WHY here and
// not in the Electron file: `../drive-files/drive-files-electron.ts` makes
// the one registration call, and an import of the Electron file would be a
// cycle.
export function imageSchemePrivilege(): { scheme: string; privileges: { standard: boolean; secure: boolean; supportFetchAPI: boolean } } {
  return { scheme: IMAGE_SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true } }
}

export function imageSchemeUrl(name: string): string {
  return `${IMAGE_SCHEME}://${HOST}/${encodeURIComponent(name)}`
}

// The image name of a scheme address, or null for any other address and for
// a name that is not safe (a folder part, a dot-dot, a wrong extension).
export function imageNameFromSchemeUrl(url: string): string | null {
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    return null
  }
  if (parsed.protocol !== `${IMAGE_SCHEME}:` || parsed.hostname !== HOST) return null
  let name: string
  try {
    name = decodeURIComponent(parsed.pathname.replace(/^\/+/, ""))
  } catch {
    return null
  }
  return isImageFileName(name) ? name : null
}

// Unit 35C (Q-A 19.5): a picture from any folder of the sync folder. It has
// its own host, so the address of a unit 35A image stays as it was.
// `x-editor-image://picture/<path>?v=<version>`. The path is the relative
// path inside the sync folder, one encoded part for each folder. The
// version is the size and the time of the file. WHY a version: the page
// keeps a loaded picture for its address, so a changed file needs a new
// address to show.
export const PICTURE_HOST = "picture"

export function pictureSchemeUrl(key: string, version?: string): string {
  const base = `${IMAGE_SCHEME}://${PICTURE_HOST}/${pictureKeyToUrlPath(key)}`
  return version === undefined || version === "" ? base : `${base}?v=${encodeURIComponent(version)}`
}

// True for an address of the picture host, valid path or not.
export function isPictureSchemeUrl(url: string): boolean {
  try {
    const parsed = new URL(url)
    return parsed.protocol === `${IMAGE_SCHEME}:` && parsed.hostname === PICTURE_HOST
  } catch {
    return false
  }
}

// The picture path of a scheme address, or null for any other address and
// for a path that is not safe. The query part never counts.
export function pictureKeyFromSchemeUrl(url: string): string | null {
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    return null
  }
  if (parsed.protocol !== `${IMAGE_SCHEME}:` || parsed.hostname !== PICTURE_HOST) return null
  return pictureKeyFromUrlPath(parsed.pathname.replace(/^\//, ""))
}
