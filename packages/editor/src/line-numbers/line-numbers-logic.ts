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

// The kind of a numbered block decides the font size of its number row, so
// the number sits on the same text baseline as the first line of the
// block. A heading uses the size of its own level. Every other block uses
// the body text size.
export type BlockKind = "text" | "h1" | "h2" | "h3" | "h4" | "h5" | "h6"

// The part of a ProseMirror node this module reads. A structural type, so
// a test can pass a node of any schema.
export interface BlockNodeLike {
  readonly type: { readonly name: string }
  readonly attrs: Readonly<Record<string, unknown>>
  readonly nodeSize: number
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

export function blockKind(node: BlockNodeLike): BlockKind {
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

// One row of the gutter: where its number goes, and how big the text of
// the block's first line is.
export interface GutterRow {
  readonly top: number
  readonly kind: BlockKind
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
    if (!before || before.top !== after.top || before.kind !== after.kind) changed.push(index)
  }
  return { countChange: next.length - previous.length, changed }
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
