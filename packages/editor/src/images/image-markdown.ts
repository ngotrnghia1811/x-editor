import type { Node as ProseNode, NodeType } from "@milkdown/kit/prose/model"
import { imageSchema } from "@milkdown/kit/preset/commonmark"
import type { ParserState, SerializerState } from "@milkdown/kit/transformer"
import { $remark } from "@milkdown/kit/utils"
import { buildImgTag, parseImgTag, rawImageMarkdown } from "./image-logic"

// Unit 35A (Q-A 16.5, "HTML img width"): the `image` node with a width.
// ADR 0001, Decision 5 (amendment of 2026-11-24), holds the reasons.
//
// - Never resized: the node has `width: null` and the file text stays
//   `![alt](images/photo.png)`, byte for byte as before.
// - Resized: the node has a whole `width` and the file text is
//   `<img src="images/photo.png" alt="photo" width="300">`.
// - The parse reads a strict `<img>` tag (`parseImgTag`) as an `image`
//   node with a width. Any other `<img>` tag stays an `html` node, so the
//   file keeps every byte of it.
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

// Turns each strict `<img width>` tag of the tree into an image node.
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
        const image: MdNode = { type: "image", url: tag.src, alt: tag.alt, title: null, width: tag.width }
        children[index] = PHRASING_PARENTS.has(parent.type) ? image : { type: "paragraph", children: [image] }
      }
      continue
    }
    walk(child)
  }
}

export const remarkImgTagPlugin = $remark("remarkXEditorImgTag", () => () => (tree) => {
  convertImgTags(tree)
})

// The parse of an image node of the syntax tree. `width` is set only by the
// strict `<img>` read above. Exported for `tests/image-markdown.test.ts`,
// which runs it with the real parser of Milkdown and no DOM.
export function parseImageNode(state: ParserState, node: MdNode, type: NodeType): void {
  const width = typeof node["width"] === "number" && Number.isInteger(node["width"]) && node["width"] > 0 ? node["width"] : null
  state.addNode(type, {
    src: typeof node["url"] === "string" ? node["url"] : "",
    alt: typeof node["alt"] === "string" ? node["alt"] : "",
    title: typeof node["title"] === "string" ? node["title"] : "",
    width,
  })
}

// The save of an image node: the `<img>` tag with a width, else the plain
// Markdown image.
export function writeImageNode(state: SerializerState, node: ProseNode): void {
  const width = node.attrs["width"]
  // WHY no title in the tag: the strict read of `parseImgTag` has no title.
  // A resized image with a title drops it in the file only.
  if (typeof width === "number" && width > 0) {
    state.addNode("html", undefined, buildImgTag({ src: String(node.attrs["src"]), alt: String(node.attrs["alt"]), width }))
    return
  }
  // Unit 35C: a path with round brackets keeps them as they are. See
  // `rawImageMarkdown` for the cases.
  const raw = rawImageMarkdown(String(node.attrs["src"] ?? ""), String(node.attrs["alt"] ?? ""), node.attrs["title"] as string | null | undefined)
  if (raw !== null) {
    state.addNode("html", undefined, raw)
    return
  }
  state.addNode("image", undefined, undefined, { title: node.attrs["title"], url: node.attrs["src"], alt: node.attrs["alt"] })
}

// The `image` node of the preset plus one attribute, `width`.
export const imageWidthSchema = imageSchema.extendSchema((previous) => (ctx) => {
  const base = previous(ctx)
  return {
    ...base,
    attrs: { ...base.attrs, width: { default: null, validate: "number|null" } },
    parseDOM: [
      {
        tag: "img[src]",
        getAttrs: (dom) => {
          if (!(dom instanceof HTMLElement)) return false
          const width = Number(dom.getAttribute("width"))
          return {
            src: dom.getAttribute("src") || "",
            alt: dom.getAttribute("alt") || "",
            title: dom.getAttribute("title") || dom.getAttribute("alt") || "",
            width: Number.isInteger(width) && width > 0 ? width : null,
          }
        },
      },
    ],
    parseMarkdown: { match: ({ type }) => type === "image", runner: (state, node, type) => parseImageNode(state, node as unknown as MdNode, type) },
    toMarkdown: { match: (node) => node.type.name === "image", runner: (state, node) => writeImageNode(state, node) },
  }
})
