import { linkTargetOf } from "../links/link-open"

// Unit 36B (Q-A 24.6): the pure rules of the image menu. No DOM and no
// Electron here, so `tests/image-menu-logic.test.ts` runs every rule under
// plain Node. `image-view.ts` draws the menu from these rules.

export type ImageMenuAction = "copy" | "show" | "replace" | "crop"

export interface ImageMenuFacts {
  // The desktop app has the bridge `xEditorHostImages`.
  desktop: boolean
  // The desktop app runs on macOS. It gives the label "Show in Finder".
  isMac: boolean
  // The picture is a file of the sync folder (`images/<name>` or a path in a
  // folder), not a web address.
  local: boolean
  // The browser can write an image to the clipboard.
  browserClipboard: boolean
  // The document can be edited.
  editable: boolean
}

export interface ImageMenuItem {
  action: ImageMenuAction
  label: string
}

export const SHOW_LABEL_MAC = "Show in Finder"
export const SHOW_LABEL_OTHER = "Show in folder"

// The items of the "More" menu, in order.
// - Copy image: the desktop app (a file of the sync folder), or a browser that
//   can write an image to the clipboard (a picture that the hub serves).
// - Show in Finder: the desktop app, a file of the sync folder only.
// - Replace image: the desktop app, and the document can be edited.
// - Crop image: the desktop app, a file of the sync folder, and the document
//   can be edited. A picture that cannot be cropped (SVG, GIF) still shows
//   the item, and a click gives a short message (`cropRefusal`).
export function imageMenuItems(facts: ImageMenuFacts): ImageMenuItem[] {
  const items: ImageMenuItem[] = []
  if (facts.local && (facts.desktop || facts.browserClipboard)) items.push({ action: "copy", label: "Copy image" })
  if (facts.desktop && facts.local) items.push({ action: "show", label: facts.isMac ? SHOW_LABEL_MAC : SHOW_LABEL_OTHER })
  if (facts.desktop && facts.editable) items.push({ action: "replace", label: "Replace image…" })
  if (facts.desktop && facts.local && facts.editable) items.push({ action: "crop", label: "Crop image…" })
  return items
}

// ---- Crop ----------------------------------------------------------------

const CROP_EXTENSIONS = ["png", "jpg", "jpeg", "webp"]

export const CROP_REFUSAL_MESSAGE = "x-editor cannot crop an SVG or a GIF picture."

export function pathExtension(src: string): string {
  const name = (src.split(/[?#]/)[0] ?? "").split("/").pop() ?? ""
  const dot = name.lastIndexOf(".")
  return dot < 0 ? "" : name.slice(dot + 1).toLowerCase()
}

// null when the picture can be cropped, else the message to show.
export function cropRefusal(src: string): string | null {
  return CROP_EXTENSIONS.includes(pathExtension(src)) ? null : CROP_REFUSAL_MESSAGE
}

// The path of the cropped file, in the style of the old path: the same
// folder part, and a new last part. A query or a fragment goes. WHY the round
// brackets are escaped as `%28` and `%29`: the path then holds no character
// that Markdown must escape, as `imageSrcOf` does for a dropped image.
export function cropSrcOf(src: string, newName: string): string {
  const path = src.split(/[?#]/)[0] ?? ""
  const cut = path.lastIndexOf("/")
  const folder = cut < 0 ? "" : path.slice(0, cut + 1)
  return `${folder}${encodeURIComponent(newName).replace(/\(/g, "%28").replace(/\)/g, "%29")}`
}

// ---- Link ----------------------------------------------------------------

export type ImageLinkInput = { kind: "ok"; href: string } | { kind: "empty" } | { kind: "bad" }

const BARE_DOMAIN = /^(?:[a-z0-9-]+\.)+[a-z]{2,}(?:[/?#].*)?$/i

// The text of the link field. An empty text means "remove the link". A text
// with a space, or an address that the link rules refuse, is bad. A bare
// domain such as `example.com` gets `https://`. WHY the link rules of
// `link-open.ts`: the same address must open with Cmd+click, so a program or
// a script address is never stored from here.
export function readImageLink(text: string): ImageLinkInput {
  const trimmed = text.trim()
  if (trimmed === "") return { kind: "empty" }
  if (/\s/.test(trimmed)) return { kind: "bad" }
  const href = BARE_DOMAIN.test(trimmed) ? `https://${trimmed}` : trimmed
  return linkTargetOf(href) === null ? { kind: "bad" } : { kind: "ok", href }
}

export const IMAGE_LINK_BAD_MESSAGE = "This address does not work. Use a web address that starts with https:// or http://."
