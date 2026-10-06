// Round 22 (Unit 22C), line numbers: the parts with no DOM code, so
// `tests/line-numbers-logic.test.ts` runs them under plain Node.
// `line-numbers.ts`, `block-gutter.ts`, and `source-pane/source-pane.ts`
// apply them.

export const LINE_NUMBERS_STORAGE_KEY = "x-editor.line-numbers"

// Off unless the stored value is exactly "1", the same rule as the source
// pane (`source-pane/source-pane-logic.ts`). Default: off.
export function parseStoredLineNumbers(raw: string | null): boolean {
  return raw === "1"
}

// The kind of a numbered block decides where its number goes, so the
// number sits on the same text baseline as the first line of the block.
// - A heading uses the size of its own level.
// - Round 22 (Unit 22D): a code block and a table have their first text
//   line below their top edge (the code block header, the cell padding).
//   Their number goes on that line, with the font of that line.
// - Round 22 (Unit 22D): a divider has no text. Its number goes on the
//   middle of the rule.
// - Round 22 (Unit 22E): a paragraph, and a list or a quote that starts
//   with a paragraph, have their first text line below their top edge by
//   the top padding of that paragraph (`FIRST_LINE_SHIFT`).
// - Every other block uses the body text size at its top edge.
export type BlockKind =
  | "text"
  | "paragraph"
  | "list"
  | "quote"
  | "h1"
  | "h2"
  | "h3"
  | "h4"
  | "h5"
  | "h6"
  | "code"
  | "table"
  | "divider"

// The part of a ProseMirror node this module reads. A structural type, so
// a test can pass a node of any schema.
export interface BlockNodeLike {
  readonly type: { readonly name: string }
  readonly attrs: Readonly<Record<string, unknown>>
  readonly nodeSize: number
  readonly firstChild?: BlockNodeLike | null
}

export interface DocLike<N extends BlockNodeLike> {
  forEach(callback: (node: N, offset: number, index: number) => void): void
}

export interface NumberedBlock<N extends BlockNodeLike = BlockNodeLike> {
  // 1 for the first block of the document.
  readonly number: number
  // The document position right before the block, for `view.nodeDOM`.
  readonly pos: number
  readonly kind: BlockKind
  readonly node: N
}

// The node type names of `@milkdown/preset-commonmark` and
// `@milkdown/preset-gfm` for the kinds with their own rule.
const KIND_OF_TYPE: Readonly<Record<string, BlockKind>> = {
  paragraph: "paragraph",
  code_block: "code",
  table: "table",
  hr: "divider",
}

function startsWithParagraph(node: BlockNodeLike | null | undefined): boolean {
  return node?.firstChild?.type.name === "paragraph"
}

export function blockKind(node: BlockNodeLike): BlockKind {
  const named = KIND_OF_TYPE[node.type.name]
  if (named) return named
  // A list: the first line is the paragraph of its first item. WHY the
  // check: an item can start with another block, for example a code block,
  // and then the top edge rule applies.
  if (node.type.name === "bullet_list" || node.type.name === "ordered_list") return startsWithParagraph(node.firstChild) ? "list" : "text"
  if (node.type.name === "blockquote") return startsWithParagraph(node) ? "quote" : "text"
  if (node.type.name !== "heading") return "text"
  const level = Number(node.attrs.level)
  if (level >= 1 && level <= 6 && Number.isInteger(level)) return `h${level}` as BlockKind
  return "text"
}

// One number for each top-level block of the document: a paragraph, a
// heading, a whole list, a quote, a code block, a table, a divider, or an
// image. A list or a quote counts once, however many items it holds. One
// pass over the children, so a document of 2000 blocks costs 2000 steps.
export function numberTopLevelBlocks<N extends BlockNodeLike>(doc: DocLike<N>): NumberedBlock<N>[] {
  const blocks: NumberedBlock<N>[] = []
  doc.forEach((node, offset, index) => {
    blocks.push({ number: index + 1, pos: offset, kind: blockKind(node), node })
  })
  return blocks
}

// Round 22 (Unit 22D): the selectors of the element that holds the first
// text line of a block of this kind, to try in order. An empty list means
// that the first line is at the top edge of the block.
// - A code block shows CodeMirror (`.cm-line`), or Crepe's plain
//   placeholder while it is off screen.
// - A table cell holds a paragraph. WHY two selectors: one selector with
//   both would match the first cell before the paragraph inside it.
const CODE_FIRST_LINE: readonly string[] = [".cm-content > .cm-line", ".milkdown-code-block-placeholder"]
const TABLE_FIRST_LINE: readonly string[] = ["th > p, td > p", "th, td"]
const AT_TOP_EDGE: readonly string[] = []

export function firstLineSelectors(kind: BlockKind): readonly string[] {
  if (kind === "code") return CODE_FIRST_LINE
  if (kind === "table") return TABLE_FIRST_LINE
  return AT_TOP_EDGE
}

// Round 22 (Unit 22E): the top padding of a paragraph, in pixels. Crepe's
// `reset.css` sets `.milkdown .ProseMirror p { padding: 4px 0 }`, a fixed
// value that no theme of `style.css` changes. The list item and the quote
// hold the same paragraph, with no padding of their own above it.
const PARAGRAPH_PADDING_TOP = 4

// Round 22 (Unit 22E): the distance from the top edge of a block to its
// first text line, for a kind where that distance is a constant. WHY a
// constant and not a read: `block-gutter.ts` then reads no more of the
// page for a paragraph, so a keystroke in 2000 paragraphs costs the same.
export function firstLineShift(kind: BlockKind): number {
  if (kind === "paragraph" || kind === "list" || kind === "quote") return PARAGRAPH_PADDING_TOP
  return 0
}

// One row of the gutter: where its number goes, and how big the text of
// the block's first line is.
export interface GutterRow {
  readonly top: number
  readonly kind: BlockKind
  // A code block and a table: the CSS `font` of the first text line, so the
  // row has the same line box and the same baseline.
  readonly font?: string
  // A divider: the height of the rule's box. The number goes on its middle.
  readonly height?: number
}

// The top of the first text line of a block, from the top edge of the
// block: the distance to the line's element plus its top padding and
// border, because the text starts inside those.
export function firstLineOffset(blockTop: number, lineTop: number, paddingTop: number, borderTop: number): number {
  return lineTop - blockTop + paddingTop + borderTop
}

function sameRow(before: GutterRow, after: GutterRow): boolean {
  return before.top === after.top && before.kind === after.kind && before.font === after.font && before.height === after.height
}

export interface GutterPlan {
  // How many rows to add at the end (a positive number) or to remove from
  // the end (a negative number). Row `i` always shows the number `i + 1`,
  // so no row ever changes its text.
  readonly countChange: number
  // The indexes of the rows that exist after the count change and need a
  // new position or a new kind.
  readonly changed: readonly number[]
}

// The smallest set of DOM writes that turns the `previous` rows into the
// `next` rows. WHY: a keystroke in a document of 2000 paragraphs changes no
// row at all, or the rows below one block. Writing all 2000 positions each
// time would make the browser lay out all 2000 rows again.
export function planGutter(previous: readonly GutterRow[], next: readonly GutterRow[]): GutterPlan {
  const changed: number[] = []
  for (let index = 0; index < next.length; index += 1) {
    const before = previous[index]
    const after = next[index]
    if (!after) continue
    if (!before || !sameRow(before, after)) changed.push(index)
  }
  return { countChange: next.length - previous.length, changed }
}

// Unit 27A: the left margin of the document, a view option of this
// machine. "normal" keeps the 88px (5.5rem) strip left of the text.
// "minimal" makes the strip only as wide as the numbers need.
export type LeftMargin = "normal" | "minimal"

export const LEFT_MARGIN_STORAGE_KEY = "x-editor.left-margin"

// Normal unless the stored value is exactly "minimal". Default: normal.
export function parseStoredLeftMargin(raw: string | null): LeftMargin {
  return raw === "minimal" ? "minimal" : "normal"
}

// Unit 27A: the gap in pixels between the right edge of a number and the
// first letter of its block. `line-numbers.css` uses the same value.
export const NUMBER_TEXT_GAP_PX = 8

// Unit 27A: the gap in pixels between the block handle and the numbers.
export const HANDLE_NUMBER_GAP_PX = 4

// Crepe's own gap between the block handle and the text, the default of
// `getOffset` in `@milkdown/crepe` (feature/block-edit/handle/index.ts).
export const CREPE_HANDLE_OFFSET_PX = 16

// Unit 27A: how many digits the widest number of the gutter has. At least
// 2, so a document that grows from 9 to 10 blocks does not move its text
// in the Minimal margin.
export function gutterDigits(blockCount: number): number {
  return Math.max(2, String(Math.max(0, Math.floor(blockCount))).length)
}

export interface HandleOffsetInput {
  readonly numbersOn: boolean
  readonly margin: LeftMargin
  // The width in pixels of the widest number label, 0 when none shows.
  readonly labelWidth: number
}

// Unit 27A: the distance in pixels from the left edge of a block to the
// right edge of Crepe's block handle (the `getOffset` of the handle).
// - Normal margin, numbers off: Crepe's own 16px.
// - Normal margin, numbers on: the handle goes left of the numbers, so the
//   number sits next to its text and the handle does not cover it.
// - Minimal margin: the strip is too narrow for the handle, so the handle
//   shows over the number area (`line-numbers.css` stacks its two buttons),
//   right next to the text.
export function blockHandleOffset(input: HandleOffsetInput): number {
  if (input.margin === "minimal") return HANDLE_NUMBER_GAP_PX
  if (!input.numbersOn) return CREPE_HANDLE_OFFSET_PX
  return NUMBER_TEXT_GAP_PX + Math.ceil(Math.max(0, input.labelWidth)) + HANDLE_NUMBER_GAP_PX
}

// The part of a ProseMirror resolved position this module reads.
export interface ResolvedPosLike {
  index(depth: number): number
}

// Unit 27A: the index of the top-level block that holds `head` (the
// cursor, or the head of the selection), or -1 for an empty document. A
// position between two blocks counts for the block after it, and a
// position after the last block for the last block.
export function cursorBlockIndex(head: ResolvedPosLike, blockCount: number): number {
  if (blockCount <= 0) return -1
  return Math.min(Math.max(0, head.index(0)), blockCount - 1)
}

// One line of the Markdown text, for the source pane. `text` keeps the line
// break at its end, so the lines joined together give back the exact
// input, and the text that a reader copies from the pane is the Markdown.
export interface SourceLine {
  readonly number: number
  readonly text: string
}

// A final line break ends the last line. It does not start a new, empty
// line, the same way a text editor numbers the lines of a file.
export function splitSourceLines(markdown: string): SourceLine[] {
  if (markdown === "") return []
  const lines: SourceLine[] = []
  let start = 0
  while (start < markdown.length) {
    const end = markdown.indexOf("\n", start)
    const stop = end === -1 ? markdown.length : end + 1
    lines.push({ number: lines.length + 1, text: markdown.slice(start, stop) })
    start = stop
  }
  return lines
}
