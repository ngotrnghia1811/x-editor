import { Fragment, Slice, type Schema } from "@milkdown/kit/prose/model"
import type { EditorState, Transaction } from "@milkdown/kit/prose/state"

// Round 22, paste as plain text. Turns clipboard text into a ProseMirror
// slice with no marks and no Markdown parsing: every line becomes one
// paragraph of literal text. WHY no Markdown parsing: the user asked for
// the text with no formatting, so `**word**` stays the literal text
// `**word**`. The normal paste (Mod-v) still parses Markdown and HTML.
//
// The slice is open at both ends, so the first line joins the block at the
// cursor and the last line joins the block after it, the same as a normal
// paste of plain text.
export function normalizePlainText(text: string): string {
  return text.replace(/\r\n?/g, "\n")
}

export function plainTextSlice(schema: Schema, text: string): Slice {
  const paragraph = schema.nodes["paragraph"]
  if (!paragraph) throw new Error("the schema has no paragraph node")
  const lines = normalizePlainText(text).split("\n")
  const blocks = lines.map((line) => paragraph.create(null, line.length > 0 ? schema.text(line) : null))
  return new Slice(Fragment.from(blocks), 1, 1)
}

// Builds the transaction of a plain-text paste at the selection of `state`,
// or null for empty text. Inside a code block, the text goes in as it is,
// line breaks included, because a code block holds plain text only.
export function plainTextPasteTransaction(state: EditorState, text: string): Transaction | null {
  const clean = normalizePlainText(text)
  if (clean.length === 0) return null
  const { $from } = state.selection
  if ($from.parent.type.spec.code) {
    return state.tr.insertText(clean).scrollIntoView()
  }
  // WHY `setStoredMarks([])`: a normal text insert takes the marks at the
  // cursor, for example bold. The text of this paste has no formatting.
  const tr = state.tr.setStoredMarks([])
  tr.replaceSelection(plainTextSlice(state.schema, clean))
  return tr.setStoredMarks([]).scrollIntoView()
}
