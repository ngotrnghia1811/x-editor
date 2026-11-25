import type { Node } from "@milkdown/kit/prose/model"

// Unit 35B: true when the editor document holds no content: no blocks, or
// only empty paragraphs. A new room shows one empty paragraph. A document
// with one image, one divider, or one character is not empty.
// WHY a strict check: `seedWhenEmpty` puts text into the room, and a room
// with content must never get a seed.
export function isEmptyDocument(doc: Node): boolean {
  let empty = true
  doc.forEach((node) => {
    if (node.type.name !== "paragraph" || node.content.size !== 0) empty = false
  })
  return empty
}
