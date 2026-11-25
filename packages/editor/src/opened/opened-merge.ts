import type * as Y from "yjs"
import { mergeFileIntoDocument } from "../folder-link/folder-merge"
import type { OpenedOutcome } from "./host-opened-bridge"

// Unit 35B: the merge of an outside edit of a listed file into its document
// (Q-A 14.7). It is the merge of the sync folder (Unit 34C-2,
// `folder-link/folder-merge.ts`): the file is the typed side, the document is
// the document side, and two changes of the same part keep both texts, the
// document version first. No text is lost.
// No DOM code here, so `tests/opened-merge.test.ts` runs it under Node.

// The two calls of the hidden editor that this merge needs
// (`folder-link/folder-converter.ts`).
export interface MergeConverter {
  markdownOf(doc: Y.Doc): string
  applyMarkdown(doc: Y.Doc, markdown: string): boolean
}

export interface MergeInput {
  // The text of the file now, and the text that both sides agreed on last.
  text: string
  base: string | null
}

// Applies the merge to `doc`. The answer holds the text of the document
// before and after, so the main process can tell whether the document held an
// edit that the file lacks.
export function mergeFileIntoRoom(input: MergeInput, doc: Y.Doc, converter: MergeConverter): Extract<OpenedOutcome, { outcome: "done" }> {
  const before = converter.markdownOf(doc)
  // WHY the file text for an empty document: nothing in the document can
  // conflict, and a merge from a made-up base could keep an empty line twice.
  const merged = before.trim().length === 0 ? input.text : mergeFileIntoDocument(input.base, input.text, before).text
  if (merged !== before) converter.applyMarkdown(doc, merged)
  return { outcome: "done", text: converter.markdownOf(doc), before }
}
