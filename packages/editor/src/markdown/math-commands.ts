import { setBlockType } from "@milkdown/kit/prose/commands"
import type { EditorState, Transaction } from "@milkdown/kit/prose/state"
import { NodeSelection } from "@milkdown/kit/prose/state"
import { MATH_BLOCK_LANGUAGE, MATH_INLINE_NODE } from "./math-logic"

// Unit 37C: the two palette commands of the math. They take the same
// `(state, dispatch)` form as the other editor commands, with no Milkdown
// context, so a test runs them on a plain schema.

type Dispatch = (tr: Transaction) => void

// The icon of the slash menu item "Math": a sigma sign.
export const MATH_MENU_ICON =
  '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><path d="M17.5 5.5h-11l6 6.5-6 6.5h11"/></svg>'

// Turns the selected text into an inline math, or adds the math `x` at the
// caret. The new math is selected, and the edit popup of Crepe opens on it.
export function insertInlineMathCommand(state: EditorState, dispatch?: Dispatch): boolean {
  const type = state.schema.nodes[MATH_INLINE_NODE]
  const { selection } = state
  if (!type || !selection.$from.parent.inlineContent || selection.$from.parent.type.spec.code) return false
  if (dispatch) {
    const value = state.doc.textBetween(selection.from, selection.to, " ").trim() || "x"
    const tr = state.tr.replaceSelectionWith(type.create({ value }), false)
    dispatch(tr.setSelection(NodeSelection.create(tr.doc, selection.from)).scrollIntoView())
  }
  return true
}

// Turns the block at the caret into a math block: a code block of the
// language `LaTeX`, the form that Crepe writes as `$$`.
export function insertMathBlockCommand(state: EditorState, dispatch?: Dispatch): boolean {
  const type = state.schema.nodes["code_block"]
  if (!type) return false
  return setBlockType(type, { language: MATH_BLOCK_LANGUAGE })(state, dispatch)
}
