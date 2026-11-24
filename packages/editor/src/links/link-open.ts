import type { MarkType, Node as ProseNode } from "@milkdown/kit/prose/model"
import { driveIdFromViewUrl } from "../files/drive-links"
import { filePathFromHref } from "../images/file-link"
import { documentIdFromHref } from "./document-link"

// Unit 28A: how a link in the text opens. The user chose "Open links with
// Cmd+click only": a plain click or a tap puts the caret in the link text,
// so the user can edit it. Cmd+click on macOS and on the iPad, Ctrl+click on
// Linux and in a browser on another system, opens the link. The same rule
// holds for the three kinds of links: a link to a document, a link to a
// file in Drive (a chip), and a web link. A touch screen has no modifier
// key, so an "Open" button shows next to the link at the caret. No DOM code
// here, so `tests/link-open.test.ts` runs every rule under plain Node.

export interface LinkClick {
  readonly button: number
  readonly metaKey: boolean
  readonly ctrlKey: boolean
  readonly altKey: boolean
  readonly shiftKey: boolean
}

// True for the click that opens a link: the main button with Cmd on a Mac
// or an iPad, or with Ctrl on another system. WHY not Ctrl on a Mac: Ctrl
// with a click opens the context menu there. WHY not both keys: the
// Windows key and Cmd mean other things on the other system.
export function isOpenLinkClick(event: LinkClick, isMac: boolean): boolean {
  if (event.button !== 0 || event.altKey || event.shiftKey) return false
  return isMac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey
}

// The hint in the tooltip of a link.
export function openLinkHint(isMac: boolean): string {
  return `${isMac ? "Cmd" : "Ctrl"}+click to open`
}

// True for a tooltip that is the hint, on any system. The parse of a copied
// link uses it, so a paste never stores the hint as the title of the link.
export function isOpenLinkHint(title: string): boolean {
  return title === openLinkHint(true) || title === openLinkHint(false)
}

export type LinkTarget =
  | { kind: "document"; id: string }
  | { kind: "drive"; url: string }
  | { kind: "web"; url: string }
  // Unit 35A (Q-A 14.5): a link to a dropped file. The desktop app opens it
  // in the default app.
  | { kind: "file"; path: string }

// WHY only these schemes: a web link opens in a new tab or in the system
// browser, and only these addresses are safe to hand over. The sanitizer of
// Milkdown keeps the same set, plus tel and ftp.
const WEB_LINK_PATTERN = /^(https?:\/\/|mailto:)/i

// What a link address opens, or null for an address that opens nothing.
export function linkTargetOf(href: unknown): LinkTarget | null {
  if (typeof href !== "string") return null
  const id = documentIdFromHref(href)
  if (id !== null) return { kind: "document", id }
  if (driveIdFromViewUrl(href) !== null) return { kind: "drive", url: href }
  if (WEB_LINK_PATTERN.test(href)) return { kind: "web", url: href }
  const path = filePathFromHref(href)
  if (path !== null) return { kind: "file", path }
  return null
}

// The text of the button that opens the link at the caret, and its name for
// a screen reader.
export function openButtonLabels(target: LinkTarget, text: string): { text: string; name: string } {
  switch (target.kind) {
    case "document":
      return { text: "Open", name: `Open the linked document ${text}` }
    case "drive":
      return { text: "Open", name: `Open ${text} in Drive` }
    case "web":
      return { text: "Open", name: `Open the web link ${text}` }
    case "file":
      return { text: "Open", name: `Open the file ${text}` }
  }
}

// One run of text with a link mark that opens something.
export interface OpenableLinkRange {
  from: number
  to: number
  href: string
  target: LinkTarget
}

// The link at `pos` that opens something, or null. A position at either end
// of the link counts. Text next to each other with the same address counts
// as one link.
export function openableLinkAt(doc: ProseNode, linkType: MarkType, pos: number): OpenableLinkRange | null {
  if (pos < 0 || pos > doc.content.size) return null
  const $pos = doc.resolve(pos)
  const parent = $pos.parent
  if (!parent.isTextblock) return null
  const start = $pos.start()
  const ranges: OpenableLinkRange[] = []
  parent.forEach((child, offset) => {
    const from = start + offset
    const to = from + child.nodeSize
    const mark = child.isText ? child.marks.find((candidate) => candidate.type === linkType) : undefined
    const href = mark?.attrs["href"]
    const target = linkTargetOf(href)
    if (!target || typeof href !== "string") return
    const last = ranges[ranges.length - 1]
    if (last && last.href === href && last.to === from) last.to = to
    else ranges.push({ from, to, href, target })
  })
  return ranges.find((range) => range.from <= pos && pos <= range.to) ?? null
}
