import { undoInputRule } from "@milkdown/kit/prose/inputrules"
import type { Command } from "@milkdown/kit/prose/state"
import { liftTarget } from "@milkdown/kit/prose/transform"

// Unit 28A: the bug "Cant delete the `>` block". The Backspace of Milkdown
// (`@milkdown/core`, `overrideBaseKeymap`) is `undoInputRule`,
// `deleteSelection`, `joinTextblockBackward`, `selectNodeBackward`. It has no
// `joinBackward` of ProseMirror, so Backspace at the start of a block never
// lifts the block out of its parent. A quote at the top of a document, or a
// quote after a list item that left the quote, then stayed: Backspace did
// nothing. Elsewhere, Backspace joined the quote line into the block before
// it. No DOM code here, so `tests/quote-backspace.test.ts` runs the rule
// under plain Node.

// The name of the quote node of `@milkdown/preset-commonmark`.
export const BLOCKQUOTE_NODE_NAME = "blockquote"

// Backspace with the caret at the start of a text block whose direct parent
// is a quote: lifts that block out of the quote. An empty quote goes away,
// and its empty line stays. A line in the middle of a quote splits the quote
// in two. A nested quote moves one level out. Returns false in every other
// case, so the Backspace of Milkdown runs.
// WHY the check of `undoInputRule` first: right after the "> " input rule,
// Backspace must undo that rule, the same as before this unit.
export const liftQuoteLineBackward: Command = (state, dispatch) => {
  const { selection } = state
  if (!selection.empty || undoInputRule(state)) return false
  const $cursor = selection.$from
  if (!$cursor.parent.isTextblock || $cursor.parentOffset > 0 || $cursor.depth < 2) return false
  if ($cursor.node($cursor.depth - 1).type.name !== BLOCKQUOTE_NODE_NAME) return false
  const range = $cursor.blockRange()
  if (!range) return false
  const target = liftTarget(range)
  if (target === null || target === undefined) return false
  if (dispatch) dispatch(state.tr.lift(range, target).scrollIntoView())
  return true
}
