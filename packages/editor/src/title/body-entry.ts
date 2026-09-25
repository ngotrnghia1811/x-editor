import { Selection, TextSelection, type EditorState, type Transaction } from "@milkdown/kit/prose/state"

// Round 22 (Unit 22D): where Enter or ArrowDown in the title field puts
// the caret. No DOM code here, so `tests/body-entry.test.ts` runs it under
// plain Node with a real ProseMirror state. `document-session.ts` applies
// the transaction.
//
// The rule:
// - A first block that is a paragraph or a heading takes the caret at its
//   start. The document does not change.
// - Every other first block (a code block, a table, a divider, an image, a
//   list, or a quote) gets a new empty paragraph before it, and the caret
//   goes into that paragraph.
//
// WHY: the caret in a code block puts the next keys into CodeMirror, and
// the caret on a table or a divider selects a cell or the whole block. A
// user who presses Enter in the title wants to write text. After the
// first insert, the first block is that paragraph, so a second Enter in
// the title adds nothing.
const CARET_BLOCKS: ReadonlySet<string> = new Set(["paragraph", "heading"])

export function takesCaretFromTitle(firstBlockType: string | null): boolean {
  return firstBlockType !== null && CARET_BLOCKS.has(firstBlockType)
}

// One transaction: the insert (only when the rule asks for it) and the
// caret. One transaction is one Yjs update, so every other machine sees one
// new paragraph.
export function bodyEntryTransaction(state: EditorState): Transaction {
  const tr = state.tr
  const paragraph = state.schema.nodes["paragraph"]
  if (paragraph && !takesCaretFromTitle(state.doc.firstChild?.type.name ?? null)) {
    tr.insert(0, paragraph.create())
    return tr.setSelection(TextSelection.create(tr.doc, 1)).scrollIntoView()
  }
  return tr.setSelection(Selection.atStart(tr.doc)).scrollIntoView()
}
