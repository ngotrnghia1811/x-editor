import type { EditorView } from "@milkdown/kit/prose/view"
import { plainTextPasteTransaction } from "./plain-text-paste"
import { readClipboardText } from "./read-text"

export type PastePlainTextResult = "pasted" | "empty" | "unavailable" | "closed"

// Round 22, paste as plain text: reads the clipboard text and inserts it at
// the selection of `getView()` with no formatting. WHY a getter: the read
// can wait for a browser permission prompt, and the document can close in
// the meantime. `getView` returns null after that, and nothing is pasted.
export async function pastePlainText(getView: () => EditorView | null): Promise<PastePlainTextResult> {
  const text = await readClipboardText()
  if (text === null) return "unavailable"
  const view = getView()
  if (!view) return "closed"
  const tr = plainTextPasteTransaction(view.state, text)
  if (!tr) return "empty"
  view.dispatch(tr)
  view.focus()
  return "pasted"
}
