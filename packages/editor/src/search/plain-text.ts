import * as Y from "yjs"

// Unit 24C, O1: the XML fragment that holds the document text. Milkdown's
// collab service binds this name (`@milkdown/plugin-collab`,
// `collab-service.ts`: `doc.getXmlFragment('prosemirror')`).
export const PROSEMIRROR_FRAGMENT_NAME = "prosemirror"

// The plain text of one document, read from its `Y.Doc` with no editor. A
// text node gives its characters. Each element (a paragraph, a heading, a
// list item, a code block, and so on) ends with a line break, so a search
// never matches across two blocks. Formatting marks are not text, so they
// give nothing.
export function extractPlainText(doc: Y.Doc): string {
  const parts: string[] = []
  collect(doc.getXmlFragment(PROSEMIRROR_FRAGMENT_NAME), parts, null)
  return parts.join("")
}

// Unit 27C, W3: one link in the plain text: its address, and the place of
// its text in the string that `extractPlainText` gives.
export interface TextLink {
  href: string
  index: number
  length: number
}

export interface PlainTextWithLinks {
  text: string
  links: TextLink[]
}

// Unit 27C, W3: the same text as `extractPlainText`, plus every link in it.
// `y-prosemirror` keeps a mark as an attribute of the text, under the mark
// name ("link"), or under "link--<hash>" for a mark that can overlap
// (`sync-plugin.js`, `marksToAttributes`). Two pieces of text next to each
// other with the same address, for example a link with a bold word, count
// as one link.
export function extractPlainTextWithLinks(doc: Y.Doc): PlainTextWithLinks {
  const parts: string[] = []
  const links: TextLink[] = []
  collect(doc.getXmlFragment(PROSEMIRROR_FRAGMENT_NAME), parts, { links, offset: 0 })
  return { text: parts.join(""), links }
}

interface LinkCollector {
  links: TextLink[]
  // The length of the text in `parts` so far.
  offset: number
}

function hrefOf(attributes: unknown): string | null {
  if (typeof attributes !== "object" || attributes === null) return null
  for (const [name, value] of Object.entries(attributes as Record<string, unknown>)) {
    if (name !== "link" && !name.startsWith("link--")) continue
    const href = typeof value === "object" && value !== null ? (value as Record<string, unknown>)["href"] : undefined
    if (typeof href === "string") return href
  }
  return null
}

function collect(node: Y.XmlFragment | Y.XmlElement | Y.XmlText | Y.XmlHook, parts: string[], collector: LinkCollector | null): void {
  if (node instanceof Y.XmlText) {
    let previous: TextLink | null = null
    for (const op of node.toDelta() as Array<{ insert?: unknown; attributes?: unknown }>) {
      if (typeof op.insert !== "string") continue
      parts.push(op.insert)
      if (!collector) continue
      const href = hrefOf(op.attributes)
      if (href !== null) {
        if (previous && previous.href === href && previous.index + previous.length === collector.offset) previous.length += op.insert.length
        else {
          previous = { href, index: collector.offset, length: op.insert.length }
          collector.links.push(previous)
        }
      } else {
        previous = null
      }
      collector.offset += op.insert.length
    }
    return
  }
  if (node instanceof Y.XmlHook) return
  for (const child of node.toArray()) collect(child, parts, collector)
  if (node instanceof Y.XmlElement) {
    parts.push("\n")
    if (collector) collector.offset += 1
  }
}
