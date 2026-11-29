import { Fragment, type Node as ProseNode, type Slice } from "@milkdown/kit/prose/model"
import { Selection, TextSelection, type EditorState, type Transaction } from "@milkdown/kit/prose/state"
import { TOGGLE_BLOCK_NAME, TOGGLE_TITLE_NAME } from "../folding/fold-logic"

// Unit 28C: the editing rules of the toggle block. ProseMirror commands
// with no DOM, so `tests/toggle-commands.test.ts` runs them under plain
// Node with the test schema.

type Dispatch = ((tr: Transaction) => void) | undefined

// Unit 38J: the heading level 0 to 6 of `level`. Any other value is 0.
function clampLevel(level: number): number {
  return Number.isInteger(level) && level >= 1 && level <= 6 ? level : 0
}

// A toggle with `title` and an empty paragraph as its body. A `level` of
// 1 to 6 gives the title that heading level (Unit 38J).
export function newToggle(state: EditorState, title: string, level = 0): ProseNode | null {
  const toggle = state.schema.nodes[TOGGLE_BLOCK_NAME]
  const titleType = state.schema.nodes[TOGGLE_TITLE_NAME]
  const paragraph = state.schema.nodes["paragraph"]
  if (!toggle || !titleType || !paragraph) return null
  const attrs = clampLevel(level) > 0 ? { level: clampLevel(level) } : null
  return toggle.create(null, [titleType.create(attrs, title.length > 0 ? state.schema.text(title) : null), paragraph.create()])
}

// "Insert toggle block": an empty paragraph at the caret becomes a new
// toggle. Elsewhere, the new toggle goes after the block of the caret, in
// the same parent. The caret goes into the new title. Unit 29A: the new
// toggle starts closed, because the fold store of this machine holds no
// open key for it (`folding/fold-logic.ts`). Unit 30B: Cmd+Enter or a
// click on the arrow opens it. Unit 38J: the slash items "Toggle heading 1"
// to "Toggle heading 3" give the new title a heading level.
export function insertToggle(state: EditorState, dispatch: Dispatch, level = 0): boolean {
  const node = newToggle(state, "", level)
  if (!node) return false
  const { $from } = state.selection
  // The deepest parent that takes a toggle, and the place in it.
  for (let depth = $from.depth; depth >= 0; depth -= 1) {
    if (depth === $from.depth) continue
    const parent = $from.node(depth)
    const index = $from.index(depth)
    const child = parent.child(index)
    const childPos = $from.before(depth + 1)
    const replace = child.type.name === "paragraph" && child.content.size === 0 && parent.canReplaceWith(index, index + 1, node.type)
    if (!replace && !parent.canReplaceWith(index + 1, index + 1, node.type)) continue
    if (!dispatch) return true
    const at = replace ? childPos : childPos + child.nodeSize
    const tr = replace ? state.tr.replaceWith(childPos, childPos + child.nodeSize, node) : state.tr.insert(at, node)
    tr.setSelection(TextSelection.create(tr.doc, at + 2)).scrollIntoView()
    dispatch(tr)
    return true
  }
  return false
}

// The typed rule ">> " (`toggle-plugin.ts`): the paragraph that starts with
// the rule becomes a toggle, and the text after the rule becomes the
// title. `start` and `end` are the range of the typed rule. The caret goes
// to the start of the title, and the toggle starts closed (Unit 29A).
export function typedToggle(state: EditorState, start: number, end: number): Transaction | null {
  const $start = state.doc.resolve(start)
  const paragraph = $start.parent
  if (paragraph.type.name !== "paragraph" || $start.parentOffset !== 0) return null
  const parentDepth = $start.depth - 1
  const index = $start.index(parentDepth)
  const container = $start.node(parentDepth)
  const toggleType = state.schema.nodes[TOGGLE_BLOCK_NAME]
  if (!toggleType || !container.canReplaceWith(index, index + 1, toggleType)) return null
  const rest = paragraph.textBetween(end - start, paragraph.content.size)
  const toggle = newToggle(state, rest)
  if (!toggle) return null
  const at = $start.before()
  const tr = state.tr.replaceWith(at, at + paragraph.nodeSize, toggle)
  tr.setSelection(TextSelection.create(tr.doc, at + 2))
  return tr
}

// The toggle block and its position when the caret is in its title. With
// `range`, a selection inside the title counts too.
function titleContext(state: EditorState, range = false): { toggle: ProseNode; pos: number } | null {
  const { $from, $to, empty } = state.selection
  if ((!empty && !(range && $from.sameParent($to))) || $from.parent.type.name !== TOGGLE_TITLE_NAME || $from.depth < 1) return null
  const toggle = $from.node($from.depth - 1)
  if (toggle.type.name !== TOGGLE_BLOCK_NAME) return null
  return { toggle, pos: $from.before($from.depth - 1) }
}

// Unit 38J: the heading level 0 to 6 of the toggle title that holds the
// selection, or null when the selection is not in a toggle title. The
// toolbar shows it on the text style button.
export function toggleTitleLevelOf(state: EditorState): number | null {
  const context = titleContext(state, true)
  if (!context) return null
  return clampLevel(Number(context.toggle.firstChild?.attrs["level"] ?? 0))
}

// Unit 38J (user choice "Heading inside summary", 2026-11-29): set the
// heading level of the toggle title that holds the selection. 0 makes it a
// plain title, 1 to 6 make it a heading. WHY a command of its own: the
// text style button and the keys Mod-Alt-0 to Mod-Alt-6 call the heading
// commands of Milkdown first, and those turn a block into a heading. The
// title cannot become a heading block, because it is not a block of the
// body (`toggle-spec.ts`). The command returns false outside a title, so
// the other blocks keep the commands of Milkdown.
export function setToggleTitleLevel(level: number): (state: EditorState, dispatch?: Dispatch) => boolean {
  return (state, dispatch) => {
    const context = titleContext(state, true)
    const title = context?.toggle.firstChild
    if (!context || !title) return false
    const next = clampLevel(level)
    if (clampLevel(Number(title.attrs["level"] ?? 0)) === next) return true
    if (!dispatch) return true
    dispatch(state.tr.setNodeMarkup(context.pos + 1, undefined, { ...title.attrs, level: next }))
    return true
  }
}

// Unit 32A (user choice "Go to existing first line", 2026-10-15): Enter in
// the title goes into the toggle. It replaces the rule of Unit 30B, where
// Enter made a line after the whole toggle. Toggle blocks only: a heading,
// a list item, and every other block keep their own Enter.
// - The caret goes to the start of the first body line. A closed toggle
//   opens, because the fold plugin shows a hidden selection
//   (`folding/fold-plugin.ts`).
// - The first body line takes the text after the caret. WHY: no text is
//   lost, and the rule is the same for every title. When the first body
//   block is an empty paragraph, the text goes into it, so the body gets
//   no second empty line. Otherwise the text becomes a new paragraph in
//   front of the body. With no text after the caret, no line is added.
// - A toggle with no body block (the schema asks for one, but a remote
//   edit can leave none) gets one new paragraph, as an empty body.
// - A selection inside the title goes away first.
export function toggleTitleEnter(state: EditorState, dispatch: Dispatch): boolean {
  const context = titleContext(state, true)
  const paragraph = state.schema.nodes["paragraph"]
  if (!context || !paragraph) return false
  if (!dispatch) return true
  const { $from, $to } = state.selection
  const rest = $to.parent.content.cut($to.parentOffset)
  const tr = state.tr.delete($from.pos, $to.end())
  // The start of the body: right after the title.
  const bodyStart = tr.mapping.map(context.pos + 1 + (context.toggle.firstChild?.nodeSize ?? 0))
  const first = context.toggle.childCount > 1 ? context.toggle.child(1) : null
  if (!first || first.type !== paragraph || first.content.size > 0) {
    if (!first || rest.size > 0) tr.insert(bodyStart, paragraph.create(null, rest))
  } else if (rest.size > 0) {
    tr.insert(bodyStart + 1, rest)
  }
  tr.setSelection(Selection.near(tr.doc.resolve(bodyStart), 1)).scrollIntoView()
  dispatch(tr)
  return true
}

// Unit 33A (user choice "option 1", 2026-10-16): Shift+Enter in a toggle
// title does nothing. WHY a rule of its own: Milkdown binds Shift-Enter to a
// hard break (`InsertHardbreak` of `@milkdown/preset-commonmark`). The title
// takes plain text only (`toggle-spec.ts`, content `text*`), so the hard
// break cannot sit in it. ProseMirror then splits the title and puts the hard
// break in a new paragraph, and `hardbreakClearMarkPlugin` throws a
// RangeError ("No node at given position") on the split. The title also
// got two spaces in Chromium. The cause is probably the throw, which leaves
// the key to the browser, and the real-browser check proves the fix.
// - The rule covers a caret or a selection that starts in a toggle title:
//   a filled or an empty title, an open or a closed toggle, a nested toggle.
// - It returns true with no transaction, so the document keeps its text and
//   its undo history, and the hard break of Milkdown never runs.
// - It returns false everywhere else, so a paragraph, a heading, a list
//   item, a code block, and a body line keep their own Shift+Enter.
export function toggleTitleShiftEnter(state: EditorState, _dispatch?: Dispatch): boolean {
  const { $from } = state.selection
  return $from.parent.type.name === TOGGLE_TITLE_NAME && $from.depth >= 1 && $from.node($from.depth - 1).type.name === TOGGLE_BLOCK_NAME
}

// Backspace at the start of the title takes the toggle away and keeps its
// body as normal blocks in its place. A title with text becomes a
// paragraph above the body, so no text goes away. The caret goes to the
// start of the first block that stays.
export function toggleTitleBackspace(state: EditorState, dispatch: Dispatch): boolean {
  const context = titleContext(state)
  if (!context || state.selection.$from.parentOffset !== 0) return false
  if (!dispatch) return true
  const title = context.toggle.firstChild as ProseNode
  const blocks: ProseNode[] = []
  const paragraph = state.schema.nodes["paragraph"]
  // Unit 38J: a heading title keeps its level as a heading block.
  const level = clampLevel(Number(title.attrs["level"] ?? 0))
  const heading = state.schema.nodes["heading"]
  if (title.content.size > 0 && level > 0 && heading) blocks.push(heading.create({ level }, title.content))
  else if (title.content.size > 0 && paragraph) blocks.push(paragraph.create(null, title.content))
  context.toggle.forEach((child, _offset, index) => {
    if (index > 0) blocks.push(child)
  })
  const tr = state.tr.replaceWith(context.pos, context.pos + context.toggle.nodeSize, Fragment.fromArray(blocks))
  const near = TextSelection.near(tr.doc.resolve(Math.min(context.pos + 1, tr.doc.content.size)), 1)
  tr.setSelection(near).scrollIntoView()
  dispatch(tr)
  return true
}

// Unit 30B: a block that the user drops with the block handle onto the
// title of a closed toggle goes to the end of its body. `slice` is the
// dragged content, and `moved` is the dragged node selection when the drag
// moves it (null for a copy). Null when the toggle is in the dragged
// content, because a block cannot go into itself. The transaction carries
// the meta of a drop, so the fold plugin keeps the toggle closed.
export function dropIntoToggle(state: EditorState, togglePos: number, slice: Slice, moved: Selection | null): Transaction | null {
  const toggle = state.doc.nodeAt(togglePos)
  if (!toggle || toggle.type.name !== TOGGLE_BLOCK_NAME) return null
  if (moved && moved.from <= togglePos && togglePos < moved.to) return null
  const tr = state.tr
  if (moved) moved.replace(tr)
  const pos = tr.mapping.map(togglePos)
  const at = pos + toggle.nodeSize - 1
  const before = tr.doc.content.size
  tr.replaceRange(at, at, slice)
  if (tr.doc.content.size === before) return null
  const end = at + (tr.doc.content.size - before)
  tr.setSelection(Selection.near(tr.doc.resolve(end), -1))
  return tr.setMeta("uiEvent", "drop")
}
