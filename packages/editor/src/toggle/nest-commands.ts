import { Fragment, NodeRange, type Node as ProseNode, type ResolvedPos } from "@milkdown/kit/prose/model"
import { liftListItem, sinkListItem } from "@milkdown/kit/prose/schema-list"
import { TextSelection, type EditorState, type Transaction } from "@milkdown/kit/prose/state"
import { LIST_ITEM_NAME, TOGGLE_BLOCK_NAME } from "../folding/fold-logic"

// Unit 30B: the nesting keys, like Notion. The user asked for Tab and
// Shift+Tab to move a block between the levels of the toggles and the
// lists, Backspace on an empty nested line to move it out one level, and
// Enter on an empty last line of a toggle body to leave the toggle.
// ProseMirror commands with no DOM, so `tests/nest-commands.test.ts` runs
// them under plain Node with the test schema. Each command makes one
// transaction, so one undo step takes it back.
//
// The words of this file:
// - A container is a toggle block (its body) or a list item (its blocks
//   after the first paragraph).
// - The unit is the block that a key moves: the block of the caret in the
//   document, in a toggle body, or in a list item. The caret in a toggle
//   title moves the whole toggle. The caret in the first paragraph of a
//   list item moves the whole item. The caret in a quote moves the quote.
// - A selection over several blocks moves every unit between its two ends.

type Dispatch = ((tr: Transaction) => void) | undefined

// A transaction with this meta opens the toggle that holds the new
// selection (`folding/fold-plugin.ts`, `FOLD_REVEAL_META`).
const REVEAL_META = "x-editor-fold-reveal"

const LIST_NAMES = new Set(["bullet_list", "ordered_list"])

const isList = (node: ProseNode): boolean => LIST_NAMES.has(node.type.name)
const isToggle = (node: ProseNode): boolean => node.type.name === TOGGLE_BLOCK_NAME
const isItem = (node: ProseNode): boolean => node.type.name === LIST_ITEM_NAME

// A parent whose children are units: the document, a toggle block, a list
// item, and a list (its items).
function holdsUnits(node: ProseNode): boolean {
  return node.type.name === "doc" || isToggle(node) || isItem(node) || isList(node)
}

// True when `$pos` is in a table or a code block. The keys keep their own
// action there: the next cell, the code indent, and the rest.
export function inTableOrCode($pos: ResolvedPos): boolean {
  for (let depth = $pos.depth; depth >= 0; depth -= 1) {
    const node = $pos.node(depth)
    if (node.type.name === "table" || node.type.spec.code) return true
  }
  return false
}

// The range of the units of the selection (see the top of this file).
export function unitRange(state: EditorState): NodeRange | null {
  const { $from, $to } = state.selection
  let range = $from.blockRange($to, holdsUnits)
  // The title of a toggle and the first paragraph of a list item are not
  // units: the toggle and the item are.
  while (range && (isToggle(range.parent) || isItem(range.parent)) && range.startIndex === 0) {
    if (range.depth === 0) return null
    const doc = state.doc
    range = new NodeRange(doc.resolve(range.$from.before(range.depth)), doc.resolve(range.$to.after(range.depth)), range.depth - 1)
  }
  return range
}

function rangeContent(range: NodeRange): ProseNode[] {
  const nodes: ProseNode[] = []
  for (let index = range.startIndex; index < range.endIndex; index += 1) nodes.push(range.parent.child(index))
  return nodes
}

// The place where blocks go at the end of a container, and the list there
// that takes the items of a moved list of the same type.
interface Target {
  // The position at the end of the content of the container.
  readonly end: number
  // The last child of the container when it is a list, with its position.
  readonly lastList: { readonly node: ProseNode; readonly pos: number } | null
}

// The container that a block directly below `node` (at `pos`) moves into:
// the body of a toggle, or the last item of a list. Null for any other
// block, so Tab under a paragraph or a heading does nothing (user choice).
function targetIn(node: ProseNode, pos: number): Target | null {
  let container = node
  let start = pos
  if (isList(node)) {
    const last = node.lastChild
    if (!last) return null
    container = last
    start = pos + node.nodeSize - 1 - last.nodeSize
  } else if (!isToggle(node)) {
    return null
  }
  const lastChild = container.lastChild
  const end = start + container.nodeSize - 1
  return { end, lastList: lastChild && isList(lastChild) ? { node: lastChild, pos: end - lastChild.nodeSize } : null }
}

// The selection of the new document: the same offsets inside the moved
// blocks. `map` maps an old position inside the moved range to the new
// one.
function keepSelection(tr: Transaction, state: EditorState, map: (pos: number) => number): void {
  const { anchor, head } = state.selection
  const $anchor = tr.doc.resolve(map(anchor))
  const $head = tr.doc.resolve(map(head))
  tr.setSelection(TextSelection.between($anchor, $head))
}

// Tab: the units go into the container directly above them, as its last
// children. A list item with an item above it sinks into that item (the
// rule of every list). True in every case outside a table and a code
// block, so the key never moves the focus out of the editor.
export function indentBlocks(state: EditorState, dispatch: Dispatch): boolean {
  if (inTableOrCode(state.selection.$from)) return false
  const range = unitRange(state)
  if (!range) return true
  const itemType = state.schema.nodes[LIST_ITEM_NAME]
  if (isList(range.parent)) {
    if (range.startIndex > 0) {
      if (itemType) sinkListItem(itemType)(state, dispatch)
      return true
    }
    // The first items of a list move into the container above the list,
    // in a list of the same type.
    const listDepth = range.depth
    const $list = state.doc.resolve(range.$from.before(listDepth))
    const moved = rangeContent(range)
    const content = Fragment.from(range.parent.copy(Fragment.fromArray(moved)))
    // When the items are the whole list, the list goes, not only its items.
    if (range.endIndex === range.parent.childCount) return moveIntoAbove(state, dispatch, $list, range.$from.before(listDepth), range.$to.after(listDepth), content, false)
    return moveIntoAbove(state, dispatch, $list, range.start, range.end, content, true)
  }
  const $first = state.doc.resolve(range.start)
  return moveIntoAbove(state, dispatch, $first, range.start, range.end, Fragment.fromArray(rangeContent(range)), false)
}

// Moves `content`, the old range `from` to `to`, to the end of the
// container right before `$at`. `wrapped` is true when `content` wraps the
// old range in a new list.
function moveIntoAbove(state: EditorState, dispatch: Dispatch, $at: ResolvedPos, from: number, to: number, content: Fragment, wrapped: boolean): boolean {
  const index = $at.index()
  const parent = $at.parent
  // The title of a toggle and the first paragraph of an item are not
  // containers.
  if (index === 0 || ((isToggle(parent) || isItem(parent)) && index === 1)) return true
  const above = parent.child(index - 1)
  const target = targetIn(above, $at.pos - above.nodeSize)
  if (!target) return true
  if (!dispatch) return true
  // A moved list joins a list of the same type at the end of the
  // container, so the items stay one list.
  const first = content.firstChild
  const join = content.childCount === 1 && first && isList(first) && target.lastList && target.lastList.node.type === first.type ? target.lastList : null
  const insertAt = join ? join.pos + join.node.nodeSize - 1 : target.end
  const inserted = join && first ? first.content : content
  const tr = state.tr.delete(from, to)
  tr.insert(insertAt, inserted)
  // The moved range is after the container, so the delete does not move
  // `insertAt`. An old position inside the range keeps its offset from the
  // start of the moved blocks. A new list adds one position in front of
  // them, and a join takes the position of the old list away.
  const shift = insertAt - from + (wrapped ? (join ? 0 : 1) : join ? -1 : 0)
  keepSelection(tr, state, (pos) => pos + shift)
  tr.setMeta(REVEAL_META, true).scrollIntoView()
  dispatch(tr)
  return true
}

// Shift+Tab: the units go out one level, right after their container. An
// item of a list in a list item lifts into the outer list, and an item of
// a list at the top of the document becomes a paragraph (the rule of
// every list). True in every case outside a table and a code block.
export function outdentBlocks(state: EditorState, dispatch: Dispatch): boolean {
  if (inTableOrCode(state.selection.$from)) return false
  const range = unitRange(state)
  if (!range) return true
  outdentRange(state, dispatch, range)
  return true
}

function outdentRange(state: EditorState, dispatch: Dispatch, range: NodeRange): boolean {
  const parent = range.parent
  const itemType = state.schema.nodes[LIST_ITEM_NAME]
  if (isList(parent)) {
    const holder = range.depth > 0 ? range.$from.node(range.depth - 1) : null
    if (holder && isToggle(holder)) {
      // Items of a list in a toggle body leave the toggle in a list of the
      // same type.
      return moveOutOfToggle(state, dispatch, range, range.depth - 1, Fragment.from(parent.copy(Fragment.fromArray(rangeContent(range)))), 1)
    }
    return itemType ? liftListItem(itemType)(state, dispatch) : false
  }
  if (isToggle(parent)) return moveOutOfToggle(state, dispatch, range, range.depth, Fragment.fromArray(rangeContent(range)), 0)
  if (isItem(parent)) return moveOutOfItem(state, dispatch, range)
  return false
}

// Moves the units of `range` to right after the toggle at `toggleDepth`.
// A body with no block left gets one empty paragraph, because a toggle
// holds at least one block. `wrap` is 1 when `content` wraps the units in
// a new list.
function moveOutOfToggle(state: EditorState, dispatch: Dispatch, range: NodeRange, toggleDepth: number, content: Fragment, wrap: number): boolean {
  if (!dispatch) return true
  const $from = range.$from
  const toggleEnd = $from.after(toggleDepth)
  const toggle = $from.node(toggleDepth)
  // When the units are the whole list, the list goes, not only its items.
  const list = wrap === 1 ? range.parent : null
  const whole = list !== null && range.startIndex === 0 && range.endIndex === list.childCount
  const from = whole ? $from.before(range.depth) : range.start
  const to = whole ? range.$to.after(range.depth) : range.end
  const bodyBlocks = toggle.childCount - 1
  const takenBlocks = list === null ? range.endIndex - range.startIndex : whole ? 1 : 0
  const tr = state.tr.insert(toggleEnd, content)
  const step = tr.steps.length
  const paragraph = state.schema.nodes["paragraph"]
  if (takenBlocks === bodyBlocks && paragraph) tr.insert(to, paragraph.create())
  tr.delete(from, to)
  const start = tr.mapping.slice(step).map(toggleEnd)
  keepSelection(tr, state, (pos) => start + wrap + (pos - range.start))
  dispatch(tr.scrollIntoView())
  return true
}

// Moves blocks of a list item (after its first paragraph) out of the item,
// to right after it at the level of its list. The list splits there: the
// items after the container item go into a new list of the same type after
// the moved blocks, and an ordered list keeps its numbers.
function moveOutOfItem(state: EditorState, dispatch: Dispatch, range: NodeRange): boolean {
  const itemDepth = range.depth
  if (itemDepth < 1) return false
  const $from = range.$from
  const item = $from.node(itemDepth)
  const list = $from.node(itemDepth - 1)
  if (!isList(list)) return false
  if (!dispatch) return true
  const itemIndex = $from.index(itemDepth - 1)
  const kept: ProseNode[] = []
  item.forEach((child, _offset, index) => {
    if (index < range.startIndex || index >= range.endIndex) kept.push(child)
  })
  const before: ProseNode[] = []
  const after: ProseNode[] = []
  list.forEach((child, _offset, index) => {
    if (index < itemIndex) before.push(child)
    else if (index === itemIndex) before.push(item.copy(Fragment.fromArray(kept)))
    else after.push(child)
  })
  const nodes: ProseNode[] = [list.copy(Fragment.fromArray(before)), ...rangeContent(range)]
  if (after.length > 0) {
    const order = typeof list.attrs["order"] === "number" ? { ...list.attrs, order: (list.attrs["order"] as number) + itemIndex + 1 } : list.attrs
    nodes.push(list.type.create(order, after))
  }
  const listPos = $from.before(itemDepth - 1)
  const tr = state.tr.replaceWith(listPos, listPos + list.nodeSize, nodes)
  // The moved blocks start right after the first list.
  const start = listPos + (nodes[0] as ProseNode).nodeSize
  keepSelection(tr, state, (pos) => start + (pos - range.start))
  dispatch(tr.scrollIntoView())
  return true
}

// The empty paragraph of the caret, or null. The caret must be at its
// start with no selection.
function emptyLine(state: EditorState): ResolvedPos | null {
  const { $from, empty } = state.selection
  if (!empty || !(state.selection instanceof TextSelection) || $from.parent.type.name !== "paragraph" || $from.parent.content.size > 0 || $from.depth < 1) return null
  return $from
}

// Backspace at the start of an empty line in a toggle body or in a list
// item moves the line out one level (user: "if you delete from empty line
// at level 2, the cursor should move to level 1"). An empty item of a
// nested list lifts into the outer list. Any other Backspace keeps the
// rules of before (false).
export function outdentEmptyLine(state: EditorState, dispatch: Dispatch): boolean {
  const $line = emptyLine(state)
  if (!$line || inTableOrCode($line)) return false
  const holder = $line.node($line.depth - 1)
  const index = $line.index($line.depth - 1)
  if (isToggle(holder) || (isItem(holder) && index > 0)) {
    const range = unitRange(state)
    return range ? outdentRange(state, dispatch, range) : false
  }
  // The first paragraph of an item in a list inside another item.
  if (isItem(holder) && $line.depth >= 3 && isItem($line.node($line.depth - 3))) {
    const itemType = state.schema.nodes[LIST_ITEM_NAME]
    return itemType ? liftListItem(itemType)(state, dispatch) : false
  }
  return false
}

// Enter on an empty last line of a toggle body moves the line out, right
// after the toggle, the same as Enter on an empty last item of a list.
export function exitToggleBody(state: EditorState, dispatch: Dispatch): boolean {
  const $line = emptyLine(state)
  if (!$line) return false
  const holder = $line.node($line.depth - 1)
  if (!isToggle(holder) || $line.index($line.depth - 1) !== holder.childCount - 1) return false
  const range = unitRange(state)
  return range ? outdentRange(state, dispatch, range) : false
}
