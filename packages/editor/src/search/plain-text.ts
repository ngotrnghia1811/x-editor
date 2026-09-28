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
  collect(doc.getXmlFragment(PROSEMIRROR_FRAGMENT_NAME), parts)
  return parts.join("")
}

function collect(node: Y.XmlFragment | Y.XmlElement | Y.XmlText | Y.XmlHook, parts: string[]): void {
  if (node instanceof Y.XmlText) {
    for (const op of node.toDelta() as Array<{ insert?: unknown }>) {
      if (typeof op.insert === "string") parts.push(op.insert)
    }
    return
  }
  if (node instanceof Y.XmlHook) return
  for (const child of node.toArray()) collect(child, parts)
  if (node instanceof Y.XmlElement) parts.push("\n")
}
