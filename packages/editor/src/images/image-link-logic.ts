import type { DOMOutputSpec, MarkType, Node as ProseNode, NodeType } from "@milkdown/kit/prose/model"
import type { EditorState, Transaction } from "@milkdown/kit/prose/state"
import { sanitizeLinkHref } from "@milkdown/kit/preset/commonmark"
import { documentIdFromHref } from "../links/document-link"

// Unit 38I (Q-A 37.2): the pure rules of the link of a picture. The link is
// the attribute `href` of the `image` node.

// A picture can still get a `link` mark, for example from a pasted
// `<a><img></a>` or from the link tool on a selected picture. A mark moves to
// the attribute only when it holds this one picture:
// - The mark has an address and no title. The attribute holds an address only.
// - The picture before and the picture after it do not carry the same mark.
//   A link with text next to the picture stays a mark, because the file text
//   `[text ![a](x.png)](url)` has one link, and two links would change it.
// A mark is newer than the attribute, because only a change in the editor adds
// a mark. So a moved mark replaces an older `href`. A mark that cannot move
// clears an `href` with another address, so a reload never brings the old
// link back.

export interface ImageLinkChange {
  // The position of the picture in the document.
  pos: number
  // The `href` of the picture after the change.
  href: string | null
  // True when the `link` mark goes, because the attribute holds it now.
  removeMark: boolean
}

export function findImageLinkChanges(doc: ProseNode, imageType: NodeType, linkType: MarkType): ImageLinkChange[] {
  const changes: ImageLinkChange[] = []
  doc.descendants((block, blockPos) => {
    if (!block.isTextblock) return true
    block.forEach((child, offset, index) => {
      if (child.type !== imageType) return
      const mark = child.marks.find((candidate) => candidate.type === linkType)
      if (!mark) return
      const pos = blockPos + 1 + offset
      const href = mark.attrs["href"]
      const title = mark.attrs["title"]
      const shared = [block.maybeChild(index - 1), block.maybeChild(index + 1)].some((sibling) => sibling?.marks.some((candidate) => candidate.eq(mark)) === true)
      if (typeof href === "string" && href !== "" && !title && !shared) {
        changes.push({ pos, href, removeMark: true })
        return
      }
      const own = child.attrs["href"]
      if (typeof own === "string" && own !== "" && own !== href) changes.push({ pos, href: null, removeMark: false })
    })
    return false
  })
  return changes
}

// The step that applies the changes, or null when the document needs none.
export function imageLinkTransaction(state: EditorState): Transaction | null {
  const imageType = state.schema.nodes["image"]
  const linkType = state.schema.marks["link"]
  if (!imageType || !linkType) return null
  const changes = findImageLinkChanges(state.doc, imageType, linkType)
  if (changes.length === 0) return null
  // WHY the positions stay: a mark step and an attribute step add no content.
  const tr = state.tr
  for (const change of changes) {
    if (change.removeMark) tr.removeMark(change.pos, change.pos + 1, linkType)
    tr.setNodeAttribute(change.pos, "href", change.href)
  }
  return tr
}

// The address of a copied picture that the editor keeps on a paste, or null.
// It keeps what a text link can hold and what x-editor can write: a web, mail,
// or relative address, and a document link. A script or a program address
// (`javascript:`, `data:`, `file:`) is dropped.
export function pastedImageHref(value: string | null): string | null {
  if (value === null || value === "") return null
  if (documentIdFromHref(value) !== null) return value
  return sanitizeLinkHref(value) === "" ? null : value
}

// The attribute that marks the `<a>` of a copied linked picture.
export const IMAGE_HREF_ATTRIBUTE = "data-x-image-href"

// The HTML of a picture for a copy. A linked picture is `<a><img></a>`, so
// another app keeps the link too. The real address stays in a data attribute,
// because `href` holds only an address that is safe to follow.
export function imageDomSpec(attrs: Record<string, unknown>): DOMOutputSpec {
  const { href, ...picture } = attrs
  if (typeof href !== "string" || href === "") return ["img", picture]
  return ["a", { href: pastedImageHref(href) ?? "", [IMAGE_HREF_ATTRIBUTE]: href }, ["img", picture]]
}
