// Unit 36A: the Markdown form of the column layout. No DOM and no editor
// here, so `tests/columns-markdown.test.ts` runs it under plain Node.
//
// The user chose hidden HTML comment markers (Q-A 24.2, "Hidden markers"):
//
//   <!-- columns -->
//
//   ## Left
//
//   Text A
//
//   <!-- column 40% -->
//
//   ## Right
//
//   Text B
//
//   <!-- /columns -->
//
// A Markdown tool that knows no columns hides the comments and shows the
// blocks one after the other, as Notion does in its own Markdown export.
//
// The grammar, in full:
// - The open marker `<!-- columns -->` starts the layout and the first
//   column. Its width, if any, goes in it: `<!-- columns 40% -->`.
// - `<!-- column -->` or `<!-- column 40% -->` starts each next column.
// - `<!-- /columns -->` closes the layout.
// - A width is a whole percent from MIN_WIDTH to MAX_WIDTH (10 to 90). No
//   width means an equal share of what the other columns leave.
// - A marker is a block of its own. The write puts a blank line before and
//   after each marker. The read also accepts a marker with no blank line
//   next to it, because an HTML comment block ends on its own line.
// - A layout has 2 to 4 columns. A layout with another count, a marker with
//   no partner, and a marker with another width (`<!-- column 5% -->`)
//   stay HTML byte for byte, as an unmatched `<details>` does.
// - A layout forms at the top of the document and in the body of a toggle,
//   not in a list or a quote, and never inside a column (no columns in a
//   column, Q-A 24.5 e). A toggle inside a column works as before.
//
// The parse keeps the markers as HTML blocks and the blocks between them.
// `wrapColumns` below turns them into one `xColumns` node of the syntax
// tree (mdast), which the node schema reads (`columns-schema.ts`).

import { MAX_COLUMNS, MIN_COLUMNS, isValidWidth } from "./columns-logic"
import { htmlOf, wrapToggles, TOGGLE_MDAST_TYPE, type MdNode } from "../toggle/toggle-markdown"

export const COLUMNS_MDAST_TYPE = "xColumns"
export const COLUMN_MDAST_TYPE = "xColumn"

export interface ColumnMdNode extends MdNode {
  // The width of the column in percent, or absent.
  width?: number
}

export const COLUMNS_CLOSING = "<!-- /columns -->"

// The three marker forms. The whole HTML of the block must match, so a
// comment with other words stays a plain comment.
const OPEN = /^<!--[ \t]*columns(?:[ \t]+(\d{1,3})%)?[ \t]*-->$/
const NEXT = /^<!--[ \t]*column(?:[ \t]+(\d{1,3})%)?[ \t]*-->$/
const CLOSE = /^<!--[ \t]*\/columns[ \t]*-->$/

type Mark = { kind: "open"; width: number | null } | { kind: "next"; width: number | null } | { kind: "close" } | null

// The width of a marker: null for none, undefined for a width that is not
// allowed, which makes the whole comment no marker. A leading zero (`040%`)
// is not allowed, so a marker that loads always saves back byte for byte.
function widthOf(digits: string | undefined): number | null | undefined {
  if (digits === undefined) return null
  const width = Number(digits)
  return isValidWidth(width) && String(width) === digits ? width : undefined
}

export function markerOf(html: string): Mark {
  const text = html.trim()
  if (CLOSE.test(text)) return { kind: "close" }
  const open = OPEN.exec(text)
  if (open) {
    const width = widthOf(open[1])
    return width === undefined ? null : { kind: "open", width }
  }
  const next = NEXT.exec(text)
  if (next) {
    const width = widthOf(next[1])
    return width === undefined ? null : { kind: "next", width }
  }
  return null
}

function markOf(node: MdNode): Mark {
  const html = htmlOf(node)
  return html === null ? null : markerOf(html)
}

// The marker line that starts a column.
export function openMarker(width: number | null | undefined): string {
  return width && isValidWidth(width) ? `<!-- columns ${width}% -->` : "<!-- columns -->"
}

export function nextMarker(width: number | null | undefined): string {
  return width && isValidWidth(width) ? `<!-- column ${width}% -->` : "<!-- column -->"
}

function columnNode(width: number | null, children: MdNode[]): ColumnMdNode {
  return width === null ? { type: COLUMN_MDAST_TYPE, children } : { type: COLUMN_MDAST_TYPE, width, children }
}

// The layout that starts at the open marker `start`, or null. It ends at
// the first close marker after it. Any other `open` marker in between is
// content of a column. WHY the first close: the rule needs no nesting, and a
// stray open marker then never swallows a later layout.
function layoutAt(children: readonly MdNode[], start: number): { node: MdNode; end: number } | null {
  const open = markOf(children[start] as MdNode)
  if (open?.kind !== "open") return null
  const columns: ColumnMdNode[] = []
  let width = open.width
  let body: MdNode[] = []
  for (let index = start + 1; index < children.length; index += 1) {
    const child = children[index] as MdNode
    const mark = markOf(child)
    if (mark?.kind === "next") {
      columns.push(columnNode(width, body))
      width = mark.width
      body = []
    } else if (mark?.kind === "close") {
      columns.push(columnNode(width, body))
      if (columns.length < MIN_COLUMNS || columns.length > MAX_COLUMNS) return null
      return { node: { type: COLUMNS_MDAST_TYPE, children: columns }, end: index }
    } else {
      body.push(child)
    }
  }
  return null
}

function wrapChildren(children: readonly MdNode[]): MdNode[] {
  const result: MdNode[] = []
  for (let index = 0; index < children.length; index += 1) {
    const child = children[index] as MdNode
    const layout = layoutAt(children, index)
    if (layout) {
      result.push(layout.node)
      index = layout.end
      continue
    }
    // A toggle body can hold a layout. A column never does, so the blocks
    // of a column stay as they are.
    if (child.type === TOGGLE_MDAST_TYPE && child.children) child.children = wrapChildren(child.children)
    result.push(child)
  }
  return result
}

// The remark transform: every layout with its markers in the same parent
// becomes one `xColumns` node.
// WHY `wrapToggles` first: it keeps the result the same whichever plugin
// runs first. A toggle is one node before the layout is read, so a layout
// never starts in a toggle and ends outside it. The call is safe to repeat,
// because a toggle that is wrapped already is skipped.
export function wrapColumns(tree: MdNode): MdNode {
  wrapToggles(tree)
  if (tree.children) tree.children = wrapChildren(tree.children)
  return tree
}

// The part of the state of `mdast-util-to-markdown` that the handler uses.
interface FlowState {
  containerFlow(parent: unknown, info: unknown): string
}

// The whole Markdown of one layout, from the Markdown of each column (empty
// for an empty column) and the widths.
export function columnsMarkdown(columns: readonly { width: number | null; body: string }[]): string {
  const parts: string[] = []
  columns.forEach((column, index) => {
    parts.push(index === 0 ? openMarker(column.width) : nextMarker(column.width))
    const body = column.body.replace(/^\n+|\n+$/g, "")
    if (body.length > 0) parts.push(body)
  })
  parts.push(COLUMNS_CLOSING)
  return parts.join("\n\n")
}

// The handler of `xColumns` for remark-stringify (`mdast-util-to-markdown`,
// `Handle`). The types stay loose, so this module needs no type package.
export function columnsHandler(node: unknown, _parent: unknown, state: unknown, info: unknown): string {
  const layout = node as MdNode
  const columns = (layout.children ?? []).map((child) => {
    const column = child as ColumnMdNode
    const hasBlocks = (column.children ?? []).length > 0
    return { width: column.width ?? null, body: hasBlocks ? (state as FlowState).containerFlow(column, info) : "" }
  })
  return columnsMarkdown(columns)
}
