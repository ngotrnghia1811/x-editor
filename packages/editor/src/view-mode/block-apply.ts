import { Fragment, type Node } from "@milkdown/kit/prose/model"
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
export function isEmptyParagraph(node: Node): boolean {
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

// The Markdown with no spaces at the end of its lines, except inside a fenced
// code block, where a space at the end of a line is part of the code. WHY: the
// Markdown of the editor has no meaning in such a space (a hard break is a
// backslash), and the parser drops it.
export function withoutLineEndSpaces(markdown: string): string {
  let fence: { char: string; size: number } | null = null
  return markdown
    .split("\n")
    .map((line) => {
      const match = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line)
      if (match) {
        const run = match[1] as string
        const info = match[2] as string
        if (!fence && !(run.startsWith("`") && info.includes("`"))) {
          fence = { char: run[0] as string, size: run.length }
          return line.replace(/[ \t]+$/, "")
        }
        if (fence && run[0] === fence.char && run.length >= fence.size && info.trim() === "") {
          fence = null
          return line.replace(/[ \t]+$/, "")
        }
      }
      return fence ? line : line.replace(/[ \t]+$/, "")
    })
    .join("\n")
}

// Like `blockEdits`, but a replace of blocks is left out when `serialize`
// gives the same Markdown for the old blocks and the new blocks, not counting
// the spaces at the end of a line. WHY: the editor can hold text that its
// Markdown leaves out, for example a space that the user just typed at the end
// of a block. The parser drops that space, so a replace of the block would
// remove it and move the caret of the user to the next block. The source
// already agrees with the document in the Markdown, so nothing needs to change
// (Unit 32B). Only the blocks of a replace go through `serialize`, so the cost
// follows the size of the change and not the size of the document.
export function blockEditsUnlessSame(current: Node, next: Node, serialize: (doc: Node) => string): BlockEdit[] {
  return blockEdits(current, next).filter((edit) => {
    if (edit.from === edit.to || edit.nodes.length === 0) return true
    const before = current.copy(current.slice(edit.from, edit.to).content)
    const after = current.copy(Fragment.from(edit.nodes as Node[]))
    return withoutLineEndSpaces(serialize(before)) !== withoutLineEndSpaces(serialize(after))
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
