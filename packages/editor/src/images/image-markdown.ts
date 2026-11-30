import type { Node as ProseNode, NodeType } from "@milkdown/kit/prose/model"
import { imageAttr, imageSchema } from "@milkdown/kit/preset/commonmark"
import type { ParserState, SerializerState } from "@milkdown/kit/transformer"
import { $remark } from "@milkdown/kit/utils"
import { IMAGE_HREF_ATTRIBUTE, imageDomSpec, pastedImageHref } from "./image-link-logic"
import { buildImgTag, parseImgTag, rawImageMarkdown, readImageAlign, type ImageAlign } from "./image-logic"

// Unit 35A (Q-A 16.5, "HTML img width"): the `image` node with a width.
// ADR 0001, Decision 5 (amendments of 2026-11-24 and 2026-11-25), holds the
// reasons.
//
// - Never resized, never aligned: the node has `width: null` and `align:
//   null`, and the file text stays `![alt](images/photo.png "caption")`, byte
//   for byte as before. The title is the caption (unit 36B).
// - Resized or aligned: the file text is `<img src="images/photo.png"
//   alt="photo" width="300" title="caption" align="center">`. Width, title,
//   and align are each optional, and the tag holds at least a width or an
//   align.
// - The parse reads a strict `<img>` tag (`parseImgTag`) as an `image`
//   node. Any other `<img>` tag stays an `html` node, so the file keeps every
//   byte of it.
// - Linked (unit 38I, Q-A 37.2): a link around the picture is the attribute
//   `href` of the node, and the file text is `[![alt](src)](url)` or
//   `[<img ...>](url)`. See `convertLinkedImages`.
//
// WHY the Crepe image block is off (`editor/create-editor.ts`): it turns a
// paragraph with one image into a block that stores a height ratio in the
// alt text (`![1.00](src)`), so the alt text is lost and no width exists.
// The plain `image` node keeps the alt text and takes a width.

// Mdast node types that hold phrasing content. An `html` node in one of
// these is an inline tag. In any other parent (root, quote, list item) it
// is a block, and the image gets its own paragraph.
const PHRASING_PARENTS = new Set(["paragraph", "heading", "emphasis", "strong", "delete", "link", "linkReference", "tableCell"])

export interface MdNode {
  type: string
  value?: string
  children?: MdNode[]
  [key: string]: unknown
}

// Turns each strict `<img>` tag of the tree into an image node.
// Code blocks and inline code hold text, so a tag there stays text.
export function convertImgTags<T>(tree: T): T {
  walk(tree as unknown as MdNode)
  return tree
}

function walk(parent: MdNode): void {
  const children = parent.children
  if (!children) return
  for (let index = 0; index < children.length; index += 1) {
    const child = children[index]
    if (!child) continue
    if (child.type === "html" && typeof child.value === "string") {
      const tag = parseImgTag(child.value)
      if (tag) {
        const image: MdNode = {
          type: "image",
          url: tag.src,
          alt: tag.alt,
          title: tag.title === "" ? null : tag.title,
          width: tag.width,
          align: tag.align,
        }
        children[index] = PHRASING_PARENTS.has(parent.type) ? image : { type: "paragraph", children: [image] }
      }
      continue
    }
    walk(child)
  }
}

// Unit 38I (Q-A 37.2): a link that holds one image and nothing else becomes
// that image with an `href`. WHY an attribute and not a `link` mark: the Yjs
// bridge (`y-prosemirror` 1.3.7) stores the attributes of a node that is not
// text and drops its marks, so a mark on an image was lost after a reload and
// on a second client. The file text stays `[![alt](src)](url)` and
// `[<img ...>](url)`.
// A link with a title, with text next to the image, or with two images stays
// a link. The `link` mark of the editor keeps those, as before.
// The Web view does not call this. It reads the link of a picture from the
// syntax tree itself (`web-view/web-render.ts`).
export function convertLinkedImages<T>(tree: T): T {
  walkLinks(tree as unknown as MdNode)
  return tree
}

function walkLinks(parent: MdNode): void {
  const children = parent.children
  if (!children) return
  for (let index = 0; index < children.length; index += 1) {
    const child = children[index]
    if (!child) continue
    if (child.type === "link") {
      const image = loneLinkedImage(child)
      if (image) {
        children[index] = { ...image, href: child["url"] }
        continue
      }
    }
    walkLinks(child)
  }
}

function loneLinkedImage(link: MdNode): MdNode | null {
  const url = link["url"]
  const title = link["title"]
  if (typeof url !== "string" || url === "") return null
  if (typeof title === "string" && title !== "") return null
  const only = link.children?.length === 1 ? link.children[0] : undefined
  return only && only.type === "image" ? only : null
}

export const remarkImgTagPlugin = $remark("remarkXEditorImgTag", () => () => (tree) => {
  convertImgTags(tree)
  convertLinkedImages(tree)
})

// The parse of an image node of the syntax tree. `width` and `align` are set
// only by the strict `<img>` read above, and `href` only by the read of a
// linked image. Exported for `tests/image-markdown.test.ts`, which runs it
// with the real parser of Milkdown and no DOM.
export function parseImageNode(state: ParserState, node: MdNode, type: NodeType): void {
  const width = typeof node["width"] === "number" && Number.isInteger(node["width"]) && node["width"] > 0 ? node["width"] : null
  state.addNode(type, {
    src: typeof node["url"] === "string" ? node["url"] : "",
    alt: typeof node["alt"] === "string" ? node["alt"] : "",
    title: typeof node["title"] === "string" ? node["title"] : "",
    width,
    align: readImageAlign(node["align"]),
    href: typeof node["href"] === "string" && node["href"] !== "" ? node["href"] : null,
  })
}

// The save of an image node: the picture (see `writeImagePicture`), inside a
// Markdown link when the node has an `href`. The bytes are the same as the
// bytes of a `link` mark around the picture. A node that still carries a
// `link` mark (an old session, a pasted `<a>`) keeps the mark and ignores the
// `href`, so no link is written twice.
export function writeImageNode(state: SerializerState, node: ProseNode): void {
  const href = node.attrs["href"]
  if (typeof href !== "string" || href === "" || node.marks.some((mark) => mark.type.name === "link")) {
    writeImagePicture(state, node)
    return
  }
  state.openNode("link", undefined, { url: href, title: null })
  writeImagePicture(state, node)
  state.closeNode()
}

// The `<img>` tag with a width or an align, else the plain Markdown image.
function writeImagePicture(state: SerializerState, node: ProseNode): void {
  const width = node.attrs["width"]
  const align = readImageAlign(node.attrs["align"])
  const title = typeof node.attrs["title"] === "string" ? node.attrs["title"] : ""
  // WHY the title goes into the tag (unit 36B): before, a resized image lost
  // its title in the file. The title is the caption now, and it must stay.
  if ((typeof width === "number" && width > 0) || align !== null) {
    state.addNode(
      "html",
      undefined,
      buildImgTag({ src: String(node.attrs["src"]), alt: String(node.attrs["alt"]), width: typeof width === "number" ? width : null, title, align }),
    )
    return
  }
  // Unit 35C: a path with round brackets keeps them as they are. See
  // `rawImageMarkdown` for the cases.
  const raw = rawImageMarkdown(String(node.attrs["src"] ?? ""), String(node.attrs["alt"] ?? ""), title)
  if (raw !== null) {
    state.addNode("html", undefined, raw)
    return
  }
  state.addNode("image", undefined, undefined, { title: node.attrs["title"], url: node.attrs["src"], alt: node.attrs["alt"] })
}

// The attributes of a pasted `<img>` element. Pure, so a test can run it.
// WHY no fallback of the title to the alt text (unit 36B): the title is the
// caption now, and a pasted picture must not get a caption that nobody wrote.
export function readImageElement(read: (name: string) => string | null): { src: string; alt: string; title: string; width: number | null; align: ImageAlign | null } {
  const width = Number(read("width"))
  return {
    src: read("src") || "",
    alt: read("alt") || "",
    title: read("title") || "",
    width: Number.isInteger(width) && width > 0 ? width : null,
    align: readImageAlign(read("align")),
  }
}

// Unit 38I: the `<a>` of a copied linked picture (`imageDomSpec`), or false
// for any other element. Such an `<a>` then goes to the rule of the link mark.
function readLinkedImageElement(dom: HTMLElement | string) {
  if (!(dom instanceof HTMLElement) || dom.childElementCount !== 1 || dom.textContent?.trim() !== "") return false
  const picture = dom.firstElementChild
  if (!picture || !picture.matches("img[src]")) return false
  return { ...readImageElement((name) => picture.getAttribute(name)), href: pastedImageHref(dom.getAttribute(IMAGE_HREF_ATTRIBUTE)) }
}

// The `image` node of the preset plus three attributes: `width`, `align`, and
// `href` (the address of a link around the picture, unit 38I).
export const imageWidthSchema = imageSchema.extendSchema((previous) => (ctx) => {
  const base = previous(ctx)
  return {
    ...base,
    attrs: {
      ...base.attrs,
      width: { default: null, validate: "number|null" },
      align: { default: null, validate: "string|null" },
      href: { default: null, validate: "string|null" },
    },
    parseDOM: [
      // WHY the priority: this rule must run before the `a[href]` rule of the
      // link mark.
      { tag: `a[${IMAGE_HREF_ATTRIBUTE}]`, priority: 60, getAttrs: readLinkedImageElement },
      {
        tag: "img[src]",
        getAttrs: (dom) => {
          if (!(dom instanceof HTMLElement)) return false
          return readImageElement((name) => dom.getAttribute(name))
        },
      },
    ],
    // The editor draws a picture with its own view (`image-view.ts`), so this
    // is the HTML of a copy only.
    toDOM: (node) => imageDomSpec({ ...ctx.get(imageAttr.key)(node), ...node.attrs }),
    parseMarkdown: { match: ({ type }) => type === "image", runner: (state, node, type) => parseImageNode(state, node as unknown as MdNode, type) },
    toMarkdown: { match: (node) => node.type.name === "image", runner: (state, node) => writeImageNode(state, node) },
  }
})
