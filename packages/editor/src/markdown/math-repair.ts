import { Fragment, type Node as ProseNode, type NodeType } from "@milkdown/kit/prose/model"
import { findMathPairs, MATH_BLOCK_LANGUAGE, MATH_INLINE_NODE, type MathPair } from "./math-logic"

// Unit 38E: the repair of escaped math. Pure code on a ProseMirror node, with
// no DOM and no Yjs, so `tests/math-repair.test.ts` runs it under plain Node.
//
// WHY the repair works on the document and not on the Markdown text: a build
// before unit 37C (2026-11-25) had no math. It saved a formula as the text
// `\$X\$`, with a backslash before each `$`, `_`, and `=` that the writer found
// unsafe. The reader of Markdown removes those backslashes, so the document
// holds the plain text `$X$` and `r_{i}` with no backslash at all. The old
// backslashes are gone before this code runs, and the real LaTeX keeps its
// own (`\ldots`, `\mathrm`), because `\l` and `\m` are no Markdown escape.
// The repair only has to find the `$...$` runs and write them as math nodes.
//
// The rules of unit 37C find the runs (`findMathPairs`), so a dollar amount
// such as `costs $5 and $10` is never math.

const PARAGRAPH_NODE = "paragraph"
const CODE_BLOCK_NODE = "code_block"
const HARDBREAK_NODE = "hardbreak"
const LINK_MARK = "link"
const INLINE_CODE_MARK = "inlineCode"

export interface MathRun {
  // `inline` is a `math_inline` node. `block` is a code block of the
  // language `LaTeX`, which is a `$$` block in the file.
  readonly kind: "inline" | "block"
  // The positions of the run in the document that was read.
  readonly from: number
  readonly to: number
  // The LaTeX of the run, with no `$` and no space at the ends.
  readonly value: string
}

export interface MathRepair {
  // The repaired document. It is the same object as the input when there is
  // nothing to repair, and every block that did not change is shared.
  readonly doc: ProseNode
  readonly runs: readonly MathRun[]
  readonly count: number
}

interface Piece {
  readonly node: ProseNode
  readonly pos: number
}

interface Context {
  readonly mathType: NodeType
  readonly codeType: NodeType | undefined
  readonly runs: MathRun[]
}

// A text that is code or a link is never math: `$x$` in a code span is a
// sample, and the text of a link is its label.
function skipsMath(node: ProseNode): boolean {
  return node.marks.some((mark) => mark.type.spec.code === true || mark.type.name === INLINE_CODE_MARK || mark.type.name === LINK_MARK)
}

// The pairs of a text that become math. A sign of three `$` or more is left
// as text, because the rules of 37C know only `$` and `$$`. A content with a
// line end or with nothing but space is not a formula.
function repairablePairs(text: string): Array<MathPair & { readonly value: string }> {
  const found: Array<MathPair & { readonly value: string }> = []
  for (const pair of findMathPairs(text)) {
    if (pair.size > 2) continue
    const value = text.slice(pair.open + pair.size, pair.close).trim()
    if (value === "" || value.includes("\n")) continue
    found.push({ ...pair, value })
  }
  return found
}

function repairText(piece: Piece, context: Context): ProseNode[] | null {
  const node = piece.node
  if (!node.isText || skipsMath(node)) return null
  const text = node.text ?? ""
  const pairs = repairablePairs(text)
  if (pairs.length === 0) return null
  const out: ProseNode[] = []
  let cursor = 0
  for (const pair of pairs) {
    if (pair.open > cursor) out.push(node.cut(cursor, pair.open))
    // The marks of the text stay on the math, so `**$x$**` stays bold.
    out.push(context.mathType.create({ value: pair.value }, null, node.marks))
    context.runs.push({ kind: "inline", from: piece.pos + pair.open, to: piece.pos + pair.close + pair.size, value: pair.value })
    cursor = pair.close + pair.size
  }
  if (cursor < text.length) out.push(node.cut(cursor))
  return out
}

// A line that is one `$$ ... $$` and nothing else. Its value is the LaTeX.
// WHY one unmarked text node: a line with a colored word or an HTML node is
// a sentence with a formula inside, and it becomes inline math.
function blockValueOf(line: readonly Piece[]): string | null {
  const [only] = line
  if (line.length !== 1 || !only || !only.node.isText || only.node.marks.length > 0) return null
  const text = only.node.text ?? ""
  const pairs = repairablePairs(text)
  const [pair] = pairs
  if (pairs.length !== 1 || !pair || pair.size !== 2) return null
  if (text.slice(0, pair.open).trim() !== "" || text.slice(pair.close + pair.size).trim() !== "") return null
  return pair.value
}

interface Built {
  readonly nodes: ProseNode[]
  readonly hasBlock: boolean
}

// The new blocks of one textblock. The lines of a paragraph are the runs of
// inline nodes between two `hardbreak` nodes. A math line splits the
// paragraph in three: the lines before, the math block, and the lines after.
function buildTextblock(node: ProseNode, nodePos: number, allowBlock: boolean, context: Context): Built {
  const contentStart = nodePos + 1
  const lines: Piece[][] = []
  const breaks: ProseNode[] = []
  let current: Piece[] = []
  node.forEach((child, offset) => {
    if (child.type.name === HARDBREAK_NODE) {
      lines.push(current)
      breaks.push(child)
      current = []
    } else {
      current.push({ node: child, pos: contentStart + offset })
    }
  })
  lines.push(current)

  const blocks: ProseNode[] = []
  let inline: ProseNode[] = []
  let hasBlock = false
  const flush = (): void => {
    if (inline.length > 0) blocks.push(node.copy(Fragment.from(inline)))
    inline = []
  }
  let previousWasInline = false
  lines.forEach((line, index) => {
    const value = allowBlock && context.codeType ? blockValueOf(line) : null
    const [first] = line
    if (value !== null && first && context.codeType) {
      // The hardbreak before and after a math block has no use: the block
      // ends the line by itself.
      flush()
      blocks.push(context.codeType.create({ language: MATH_BLOCK_LANGUAGE }, context.codeType.schema.text(value)))
      context.runs.push({ kind: "block", from: first.pos, to: first.pos + first.node.nodeSize, value })
      hasBlock = true
      previousWasInline = false
      return
    }
    const previousBreak = breaks[index - 1]
    if (index > 0 && previousWasInline && previousBreak) inline.push(previousBreak)
    for (const piece of line) inline.push(...(repairText(piece, context) ?? [piece.node]))
    previousWasInline = true
  })
  flush()
  return { nodes: blocks, hasBlock }
}

function repairTextblock(node: ProseNode, pos: number, parent: ProseNode, index: number, context: Context): ProseNode[] | null {
  const blockAllowed = node.type.name === PARAGRAPH_NODE
  const before = context.runs.length
  let built = buildTextblock(node, pos, blockAllowed, context)
  // WHY the check: a list item must start with a paragraph and a table cell
  // holds paragraphs only, so a math block there falls back to inline math.
  if (built.hasBlock && !parent.canReplace(index, index + 1, Fragment.from(built.nodes))) {
    context.runs.length = before
    built = buildTextblock(node, pos, false, context)
  }
  return context.runs.length === before ? null : built.nodes
}

function repairChildren(parent: ProseNode, contentStart: number, context: Context): ProseNode[] | null {
  const next: ProseNode[] = []
  let changed = false
  parent.forEach((child, offset, index) => {
    const replacement = repairBlock(child, contentStart + offset, parent, index, context)
    if (replacement) {
      next.push(...replacement)
      changed = true
    } else {
      next.push(child)
    }
  })
  return changed ? next : null
}

function repairBlock(node: ProseNode, pos: number, parent: ProseNode, index: number, context: Context): ProseNode[] | null {
  // A code block is never read. An atom (a picture, an HTML node) has no text.
  if (node.isText || node.isLeaf || node.type.spec.code === true) return null
  if (node.isTextblock) return repairTextblock(node, pos, parent, index, context)
  const children = repairChildren(node, pos + 1, context)
  return children ? [node.copy(Fragment.from(children))] : null
}

// Finds each escaped math run of a document and writes it as math. A schema
// with no `math_inline` node (the Crepe feature is off) gives no runs.
export function repairEscapedMath(doc: ProseNode): MathRepair {
  const mathType = doc.type.schema.nodes[MATH_INLINE_NODE]
  if (!mathType) return { doc, runs: [], count: 0 }
  const context: Context = { mathType, codeType: doc.type.schema.nodes[CODE_BLOCK_NODE], runs: [] }
  const children = repairChildren(doc, 0, context)
  if (!children) return { doc, runs: [], count: 0 }
  return { doc: doc.copy(Fragment.from(children)), runs: context.runs, count: context.runs.length }
}
