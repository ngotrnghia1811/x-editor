import { Fragment, type Node as ProseNode, type Slice } from "@milkdown/kit/prose/model"
import { NodeSelection, Selection, TextSelection, type EditorState, type Transaction } from "@milkdown/kit/prose/state"
import { Mapping } from "@milkdown/kit/prose/transform"
import { TOGGLE_BLOCK_NAME, TOGGLE_TITLE_NAME } from "../folding/fold-logic"
import { COLUMN_NODE_NAME, COLUMNS_NODE_NAME, MAX_COLUMNS, MIN_COLUMNS, isValidWidth, type DropSide } from "./columns-logic"

// Unit 36A: the editing rules of the column layout. ProseMirror functions
// with no DOM, so `tests/columns-commands.test.ts` runs them under plain
// Node with the test schema.

type Dispatch = ((tr: Transaction) => void) | undefined

// ---------------------------------------------------------------------------
// Insert

// A row of `count` columns, each with one empty paragraph.
export function newColumns(state: EditorState, count: number): ProseNode | null {
  const row = state.schema.nodes[COLUMNS_NODE_NAME]
  const column = state.schema.nodes[COLUMN_NODE_NAME]
  const paragraph = state.schema.nodes["paragraph"]
  if (!row || !column || !paragraph) return null
  const columns: ProseNode[] = []
  for (let index = 0; index < count; index += 1) columns.push(column.create(null, paragraph.create()))
  return row.create(null, columns)
}

// "2 columns", "3 columns", "4 columns" (the slash menu and the palette):
// an empty paragraph at the caret becomes the row. Elsewhere, the row goes
// after the block of the caret. The caret goes into the first column.
// - A row goes in the document or in the body of a toggle only. A caret in
//   a list, a quote, or a table puts the row after that block.
// - A caret in a column does nothing: no columns in a column (Q-A 24.5 e).
export function insertColumns(state: EditorState, dispatch: Dispatch, count: number): boolean {
  if (count < MIN_COLUMNS || count > MAX_COLUMNS) return false
  const node = newColumns(state, count)
  if (!node) return false
  const { $from } = state.selection
  for (let depth = $from.depth; depth >= 0; depth -= 1) if ($from.node(depth).type.name === COLUMN_NODE_NAME) return false
  for (let depth = $from.depth - 1; depth >= 0; depth -= 1) {
    const parent = $from.node(depth)
    if (parent.type.name !== "doc" && parent.type.name !== TOGGLE_BLOCK_NAME) continue
    const index = $from.index(depth)
    const child = parent.child(index)
    const childPos = $from.before(depth + 1)
    const replace = child.type.name === "paragraph" && child.content.size === 0 && parent.canReplaceWith(index, index + 1, node.type)
    if (!replace && !parent.canReplaceWith(index + 1, index + 1, node.type)) continue
    if (!dispatch) return true
    const at = replace ? childPos : childPos + child.nodeSize
    const tr = replace ? state.tr.replaceWith(childPos, childPos + child.nodeSize, node) : state.tr.insert(at, node)
    // row (+1), first column (+1), first paragraph (+1)
    tr.setSelection(TextSelection.create(tr.doc, at + 3)).scrollIntoView()
    dispatch(tr)
    return true
  }
  return false
}

// ---------------------------------------------------------------------------
// The rules that keep the layout valid

function blocksOf(layout: ProseNode): ProseNode[] {
  const blocks: ProseNode[] = []
  layout.forEach((column) => column.forEach((block) => blocks.push(block)))
  return blocks
}

function insideColumn(doc: ProseNode, pos: number): boolean {
  const $pos = doc.resolve(pos)
  for (let depth = $pos.depth; depth > 0; depth -= 1) if ($pos.node(depth).type.name === COLUMN_NODE_NAME) return true
  return false
}

// One repair of the first layout that breaks a rule, or false.
// The rules (Q-A 24.4, 24.5):
// - No columns in a column: the inner row becomes plain blocks.
// - A column with no block goes away.
// - A row with one column turns back into plain blocks (rule d).
// - A row has at most 4 columns: the blocks of the others join the fourth.
function repairOnce(tr: Transaction): boolean {
  let done = false
  tr.doc.descendants((node, pos) => {
    if (done) return false
    if (node.type.name !== COLUMNS_NODE_NAME) return true
    const end = pos + node.nodeSize
    if (insideColumn(tr.doc, pos)) {
      tr.replaceWith(pos, end, Fragment.from(blocksOf(node)))
      done = true
      return false
    }
    let emptyAt = -1
    node.forEach((column, offset) => {
      if (emptyAt < 0 && column.childCount === 0) emptyAt = pos + 1 + offset
    })
    if (emptyAt >= 0 && node.childCount > 1) {
      tr.delete(emptyAt, emptyAt + 2)
      done = true
      return false
    }
    if (node.childCount < MIN_COLUMNS) {
      const blocks = blocksOf(node)
      const fill = tr.doc.type.schema.nodes["paragraph"]!.create()
      tr.replaceWith(pos, end, blocks.length > 0 ? Fragment.from(blocks) : Fragment.from(fill))
      done = true
      return false
    }
    if (node.childCount > MAX_COLUMNS) {
      const kept: ProseNode[] = []
      const extra: ProseNode[] = []
      node.forEach((column, _offset, index) => {
        if (index < MAX_COLUMNS) kept.push(column)
        else column.forEach((block) => extra.push(block))
      })
      const last = kept[MAX_COLUMNS - 1] as ProseNode
      kept[MAX_COLUMNS - 1] = last.copy(last.content.append(Fragment.from(extra)))
      tr.replaceWith(pos, end, node.copy(Fragment.from(kept)))
      done = true
      return false
    }
    return true
  })
  return done
}

// Repairs `tr` until no rule breaks. Returns true when it changed the
// document.
export function normalizeInto(tr: Transaction): boolean {
  let changed = false
  // The bound stops a loop on a bug. Each repair removes a column or a row.
  for (let guard = 0; guard < 200 && repairOnce(tr); guard += 1) changed = true
  return changed
}

// The transaction that repairs the document of `state`, or null.
export function normalizeColumns(state: EditorState): Transaction | null {
  const tr = state.tr
  return normalizeInto(tr) ? tr : null
}

// A drag of the only block of a column. WHY: ProseMirror takes the block
// away and fills the column with one empty paragraph, because a column
// needs a block. The user took the block out, so the column goes away too
// (rule d, Q-A 24.5). A column that was already empty before the drag stays,
// and so does a column that an edit of the text emptied.
// `transactions` are the changes since `before`, and `tr` starts from the
// document after them. Returns true when it removed a column.
export function removeEmptiedColumns(tr: Transaction, before: ProseNode, transactions: readonly Transaction[]): boolean {
  if (!transactions.some((step) => step.getMeta("uiEvent") === "drop")) return false
  const back = new Mapping(transactions.flatMap((step) => step.mapping.maps)).invert()
  const emptied: number[] = []
  tr.doc.descendants((node, pos) => {
    if (node.isTextblock) return false
    if (node.type.name !== COLUMNS_NODE_NAME || node.childCount < MIN_COLUMNS) return true
    node.forEach((column, offset) => {
      if (column.childCount !== 1 || column.firstChild?.type.name !== "paragraph" || column.firstChild.content.size !== 0) return
      const old = before.nodeAt(back.map(pos + 1 + offset, -1))
      const first = old?.firstChild
      if (old?.type.name === COLUMN_NODE_NAME && old.childCount === 1 && first && !(first.type.name === "paragraph" && first.content.size === 0)) emptied.push(pos + 1 + offset)
    })
    return false
  })
  for (const at of emptied.reverse()) {
    const column = tr.doc.nodeAt(at)
    // The row keeps at least one column. `normalizeInto` turns a row of one column back into blocks.
    if (column) tr.delete(at, at + column.nodeSize)
  }
  return emptied.length > 0
}

// Backspace at the start of the one empty paragraph of a column takes the
// column away (rule d, for the keyboard). The caret goes to the end of the
// block before the place. A row that keeps one column turns back into plain
// blocks. Returns false everywhere else, so the other Backspace rules run.
export function removeEmptyColumn(state: EditorState, dispatch: Dispatch): boolean {
  const { selection } = state
  if (!selection.empty) return false
  const { $from } = selection
  if ($from.parentOffset !== 0 || $from.parent.type.name !== "paragraph" || $from.parent.content.size !== 0) return false
  if ($from.depth < 2 || $from.node($from.depth - 1).type.name !== COLUMN_NODE_NAME) return false
  const column = $from.node($from.depth - 1)
  const row = $from.node($from.depth - 2)
  if (column.childCount !== 1 || row.type.name !== COLUMNS_NODE_NAME || row.childCount < MIN_COLUMNS) return false
  if (!dispatch) return true
  const from = $from.before($from.depth - 1)
  const tr = state.tr.delete(from, from + column.nodeSize)
  normalizeInto(tr)
  const at = Math.max(0, Math.min(from, tr.doc.content.size))
  tr.setSelection(Selection.near(tr.doc.resolve(at), -1)).scrollIntoView()
  dispatch(tr)
  return true
}

// ---------------------------------------------------------------------------
// Widths

// The transaction that gives the columns of the row at `layoutPos` their
// widths, or null when nothing changes. One transaction, so the undo of
// the user takes it back in one step.
export function widthsTransaction(state: EditorState, layoutPos: number, widths: readonly (number | null)[]): Transaction | null {
  const layout = state.doc.nodeAt(layoutPos)
  if (!layout || layout.type.name !== COLUMNS_NODE_NAME || layout.childCount !== widths.length) return null
  const tr = state.tr
  layout.forEach((column, offset, index) => {
    const next = widths[index] ?? null
    const safe = next !== null && isValidWidth(next) ? next : null
    if ((column.attrs["width"] ?? null) !== safe) tr.setNodeMarkup(layoutPos + 1 + offset, undefined, { ...column.attrs, width: safe })
  })
  return tr.docChanged ? tr : null
}

// ---------------------------------------------------------------------------
// The side drop

// What is under the pointer.
// - `wrap`: a block of the document or of a toggle body. A drop makes a new
//   row of two columns.
// - `add`: a column. A drop adds a column left or right of it.
export type DropTarget = { kind: "wrap"; pos: number } | { kind: "add"; columnPos: number }

// The target for the node at `inside` (the position before the node that the
// pointer is over, as `posAtCoords` gives it), or null.
export function dropTargetAt(doc: ProseNode, inside: number): DropTarget | null {
  if (inside < 0 || inside > doc.content.size) return null
  const $pos = doc.resolve(inside)
  // The nodes from the inside out: the node at `inside`, then its parents.
  const chain: { node: ProseNode; pos: number; parent: ProseNode }[] = []
  const at = $pos.nodeAfter
  if (at) chain.push({ node: at, pos: inside, parent: $pos.parent })
  for (let depth = $pos.depth; depth > 0; depth -= 1) chain.push({ node: $pos.node(depth), pos: $pos.before(depth), parent: $pos.node(depth - 1) })
  for (const entry of chain) if (entry.node.type.name === COLUMN_NODE_NAME) return { kind: "add", columnPos: entry.pos }
  for (const entry of chain) {
    const parent = entry.parent.type.name
    if ((parent === "doc" || parent === TOGGLE_BLOCK_NAME) && entry.node.type.name !== TOGGLE_TITLE_NAME && entry.node.type.name !== COLUMNS_NODE_NAME) {
      return { kind: "wrap", pos: entry.pos }
    }
  }
  return null
}

function containsRow(node: ProseNode): boolean {
  let found = node.type.name === COLUMNS_NODE_NAME || node.type.name === COLUMN_NODE_NAME
  node.descendants((child) => {
    if (found) return false
    if (child.type.name === COLUMNS_NODE_NAME || child.type.name === COLUMN_NODE_NAME) found = true
    return !found
  })
  return found
}

// The blocks of a drop. A list item that the user drags with its handle
// goes into a new list of the same kind. Returns null for a drop that is no
// whole block, for example a part of a text.
export function droppedBlocks(slice: Slice, moved: NodeSelection | null): ProseNode[] | null {
  if (slice.openStart !== 0 || slice.openEnd !== 0 || slice.content.childCount === 0) return null
  const blocks: ProseNode[] = []
  let ok = true
  slice.content.forEach((node) => {
    if (node.type.isInGroup("block")) blocks.push(node)
    else if (node.type.name === "list_item" && moved) {
      const list = moved.$from.parent.type.createAndFill(moved.$from.parent.attrs, node)
      if (list) blocks.push(list)
      else ok = false
    } else ok = false
  })
  return ok ? blocks : null
}

// The removal of a block, with the parents that cannot live without it (the
// last block of a column, the last item of a list).
function removeRange(tr: Transaction, from: number, to: number): void {
  const $from = tr.doc.resolve(from)
  const parent = $from.parent
  const goesWithLastChild = parent.type.name === COLUMN_NODE_NAME || parent.type.name === COLUMNS_NODE_NAME || /_list$/.test(parent.type.name)
  if ($from.depth > 0 && parent.childCount === 1 && goesWithLastChild) {
    removeRange(tr, $from.before(), $from.after())
    return
  }
  tr.delete(from, to)
}

// The transaction of a drop of `slice` at the side of `target`, or null for
// a drop that is not allowed. `moved` is the selection of the block that the
// user drags (null for a copy), and it goes away from its old place.
// - No row goes into a column, and no column goes into another row.
// - A row has at most 4 columns.
// - The dragged block and the target block are not the same, and neither
//   holds the other.
// WHY one transaction that also runs the repair rules: the user gets one
// undo step, and a row that the move left with one column turns back into
// blocks at once.
export function sideDropTransaction(state: EditorState, target: DropTarget, side: DropSide, slice: Slice, moved: NodeSelection | null): Transaction | null {
  const blocks = droppedBlocks(slice, moved)
  if (!blocks || blocks.some(containsRow)) return null
  const rowType = state.schema.nodes[COLUMNS_NODE_NAME]
  const columnType = state.schema.nodes[COLUMN_NODE_NAME]
  if (!rowType || !columnType) return null

  const targetFrom = target.kind === "wrap" ? target.pos : target.columnPos
  const targetNode = state.doc.nodeAt(targetFrom)
  if (!targetNode) return null
  const targetTo = targetFrom + targetNode.nodeSize
  if (moved && moved.from < targetTo && targetFrom < moved.to) return null
  if (target.kind === "wrap" && insideColumn(state.doc, targetFrom)) return null
  if (target.kind === "add" && targetNode.type !== columnType) return null

  const tr = state.tr
  if (moved) removeRange(tr, moved.from, moved.to)
  const from = tr.mapping.map(targetFrom, 1)
  const node = tr.doc.nodeAt(from)
  if (!node || node.type !== targetNode.type) return null

  const dropped = columnType.create(null, blocks)
  let insertedAt: number
  if (target.kind === "wrap") {
    const old = columnType.create(null, node)
    tr.replaceWith(from, from + node.nodeSize, rowType.create(null, side === "left" ? [dropped, old] : [old, dropped]))
    insertedAt = side === "left" ? from + 2 : from + 2 + old.nodeSize
  } else {
    const row = tr.doc.resolve(from).parent
    if (row.type !== rowType || row.childCount >= MAX_COLUMNS) return null
    const at = side === "left" ? from : from + node.nodeSize
    tr.insert(at, dropped)
    insertedAt = at + 1
  }
  tr.setMeta("uiEvent", "drop")
  normalizeInto(tr)
  const inside = Math.min(insertedAt, tr.doc.content.size)
  tr.setSelection(Selection.near(tr.doc.resolve(inside), 1)).scrollIntoView()
  return tr
}

// The selection of the block that a drag takes, or null.
export function nodeSelectionOf(selection: unknown): NodeSelection | null {
  return selection instanceof NodeSelection ? selection : null
}
