import { Fragment, type Node as ProseNode } from "@milkdown/kit/prose/model"
import { TextSelection, type EditorState, type Transaction } from "@milkdown/kit/prose/state"
import { TOGGLE_BLOCK_NAME, TOGGLE_TITLE_NAME } from "../folding/fold-logic"

// Unit 28C: the editing rules of the toggle block. ProseMirror commands
// with no DOM, so `tests/toggle-commands.test.ts` runs them under plain
// Node with the test schema.

// A transaction with this meta opens the toggle that holds the new
// selection (`folding/fold-plugin.ts`, `FOLD_REVEAL_META`). The name is
// written here too, so this module does not import the plugin.
const REVEAL_META = "x-editor-fold-reveal"

type Dispatch = ((tr: Transaction) => void) | undefined

// A toggle with `title` and an empty paragraph as its body.
export function newToggle(state: EditorState, title: string): ProseNode | null {
  const toggle = state.schema.nodes[TOGGLE_BLOCK_NAME]
  const titleType = state.schema.nodes[TOGGLE_TITLE_NAME]
  const paragraph = state.schema.nodes["paragraph"]
  if (!toggle || !titleType || !paragraph) return null
  return toggle.create(null, [titleType.create(null, title.length > 0 ? state.schema.text(title) : null), paragraph.create()])
}

// "Insert toggle block": an empty paragraph at the caret becomes a new
// toggle. Elsewhere, the new toggle goes after the block of the caret, in
// the same parent. The caret goes into the new title. Unit 29A: the new
// toggle starts closed, because the fold store of this machine holds no
// open key for it (`folding/fold-logic.ts`). Enter in the title opens it.
export function insertToggle(state: EditorState, dispatch: Dispatch): boolean {
  const node = newToggle(state, "")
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

// The toggle block and its position when the caret is in its title.
function titleContext(state: EditorState): { toggle: ProseNode; pos: number } | null {
  const { $from, empty } = state.selection
  if (!empty || $from.parent.type.name !== TOGGLE_TITLE_NAME || $from.depth < 1) return null
  const toggle = $from.node($from.depth - 1)
  if (toggle.type.name !== TOGGLE_BLOCK_NAME) return null
  return { toggle, pos: $from.before($from.depth - 1) }
}

// Enter in the title moves into the body: to its first block when that is
// an empty paragraph, else into a new empty paragraph at the start of the
// body. A closed toggle opens, so the user types the body with no click.
export function toggleTitleEnter(state: EditorState, dispatch: Dispatch): boolean {
  const context = titleContext(state)
  if (!context) return false
  if (!dispatch) return true
  const title = context.toggle.firstChild as ProseNode
  const bodyStart = context.pos + 1 + title.nodeSize
  const first = context.toggle.childCount > 1 ? context.toggle.child(1) : null
  const tr = state.tr
  if (!(first && first.type.name === "paragraph" && first.content.size === 0)) {
    const paragraph = state.schema.nodes["paragraph"]
    if (!paragraph) return false
    tr.insert(bodyStart, paragraph.create())
  }
  tr.setSelection(TextSelection.create(tr.doc, bodyStart + 1)).setMeta(REVEAL_META, true).scrollIntoView()
  dispatch(tr)
  return true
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
  if (title.content.size > 0 && paragraph) blocks.push(paragraph.create(null, title.content))
  context.toggle.forEach((child, _offset, index) => {
    if (index > 0) blocks.push(child)
  })
  const tr = state.tr.replaceWith(context.pos, context.pos + context.toggle.nodeSize, Fragment.fromArray(blocks))
  const near = TextSelection.near(tr.doc.resolve(Math.min(context.pos + 1, tr.doc.content.size)), 1)
  tr.setSelection(near).scrollIntoView()
  dispatch(tr)
  return true
}
