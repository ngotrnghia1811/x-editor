import type { Command, EditorState } from "@milkdown/kit/prose/state"
import { yUndoPluginKey } from "y-prosemirror"

// Unit 30C: one undo step for each structural move of Unit 30B (Tab,
// Shift+Tab, the Backspace and Enter exits, Enter in a toggle title,
// Cmd+Enter, and the drop onto a toggle). WHY: `Y.UndoManager` puts every
// change within 500 ms (`captureTimeout`) into one step, so a Tab pressed
// right after typing went back together with the typing on one Cmd+Z.
// `stopCapturing` closes the open step before the move, and again after
// it, so the typing before and the typing after stay steps of their own.
// `ySyncPlugin` writes a transaction to Yjs in the update of its view,
// inside `dispatch`, so the second call runs after the write of the move.

export function stopUndoCapturing(state: EditorState): void {
  yUndoPluginKey.getState(state)?.undoManager?.stopCapturing()
}

// The command with an undo step of its own when it changes the document.
// A command that dispatches nothing leaves the open step as it is.
export function ownUndoStep(command: Command): Command {
  return (state, dispatch, view) => {
    if (!dispatch) return command(state, dispatch, view)
    let dispatched = false
    const result = command(
      state,
      (tr) => {
        if (tr.docChanged) {
          stopUndoCapturing(state)
          dispatched = true
        }
        dispatch(tr)
      },
      view,
    )
    if (dispatched) stopUndoCapturing(state)
    return result
  }
}
