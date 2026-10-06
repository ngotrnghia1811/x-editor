import type { Node } from "@milkdown/kit/prose/model"
import type { Transaction } from "@milkdown/kit/prose/state"
import { diffSequences } from "./text-merge"

// Unit 28B: the apply rule of the editable Markdown source. The source
// parses to a whole new document. This module finds the top-level blocks
// that changed and replaces only those, so the blocks that did not change
// keep their place in the Yjs document. WHY: the cursor of another machine
// and an edit that arrives at the same time stay in the blocks that the
// source did not change. A replace of the whole Yjs fragment loses both.
// No DOM here, so `tests/block-apply.test.ts` runs it under plain Node.

// One replace in the positions of the current document.
export interface BlockEdit {
  readonly from: number
  readonly to: number
  readonly nodes: readonly Node[]
}

// WHY an empty paragraph does not count: it gives no Markdown (Unit 28A,
// `markdown/plain-empty-lines.ts`), so the source never shows it, and the
// parser never makes it from a blank line. The rule keeps the empty lines
// that the user made in the editor, and the source cannot remove what it
// does not show.
function isEmptyParagraph(node: Node): boolean {
  return node.type.name === "paragraph" && node.content.size === 0
}

interface Block {
  readonly node: Node
  readonly from: number
  readonly to: number
}

function blocksOf(doc: Node): Block[] {
  const blocks: Block[] = []
  doc.forEach((node, offset) => {
    if (!isEmptyParagraph(node)) blocks.push({ node, from: offset, to: offset + node.nodeSize })
  })
  return blocks
}

// The replaces that turn the blocks of `current` into the blocks of `next`,
// in the order of the document. An empty list means that the two documents
// have the same blocks.
export function blockEdits(current: Node, next: Node): BlockEdit[] {
  const before = blocksOf(current)
  const after = blocksOf(next)
  const hunks = diffSequences(before, after, (x, y) => x.node.eq(y.node))
  return hunks.map((hunk) => {
    const nodes = after.slice(hunk.bStart, hunk.bEnd).map((block) => block.node)
    if (hunk.aStart < hunk.aEnd) {
      return { from: (before[hunk.aStart] as Block).from, to: (before[hunk.aEnd - 1] as Block).to, nodes }
    }
    // An insert goes right after the block before it, or at the start.
    const at = hunk.aStart > 0 ? (before[hunk.aStart - 1] as Block).to : 0
    return { from: at, to: at, nodes }
  })
}

// Adds the replaces to `tr`, the last one first, so the positions of the
// others stay true. Returns the number of replaces.
export function applyBlockEdits(tr: Transaction, edits: readonly BlockEdit[]): number {
  for (let index = edits.length - 1; index >= 0; index -= 1) {
    const edit = edits[index] as BlockEdit
    if (edit.nodes.length === 0) tr.delete(edit.from, edit.to)
    else tr.replaceWith(edit.from, edit.to, edit.nodes as Node[])
  }
  return edits.length
}
