import type * as Y from "yjs"
import { createSaveSettleTracker, SAVE_STATE_LABELS } from "./save-settle"

export interface SaveIndicator {
  element: HTMLElement
  // Removes the `update` listener from the document and stops the timer.
  // `workspace/document-session.ts` calls this during session teardown.
  destroy(): void
}

// Round 19, E4: a small label in the word count row. It reacts to every
// update of the open document, local or remote, because `y-indexeddb`
// stores both kinds on this machine.
//
// WHY not a live region: the label changes after every pause in typing. A
// screen reader that read it aloud each time would drown out the text the
// user writes. It sits inside the word count row, which is `aria-live="off"`.
export function createSaveIndicator(doc: Y.Doc): SaveIndicator {
  const element = document.createElement("span")
  element.className = "x-save-indicator"

  const tracker = createSaveSettleTracker((state) => {
    element.dataset["state"] = state
    element.textContent = SAVE_STATE_LABELS[state]
  })

  const onUpdate = (): void => tracker.noteUpdate()
  doc.on("update", onUpdate)

  return {
    element,
    destroy(): void {
      doc.off("update", onUpdate)
      tracker.destroy()
    },
  }
}
