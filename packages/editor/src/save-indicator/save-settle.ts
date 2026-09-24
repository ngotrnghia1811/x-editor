// Round 19, E4: the timing behind the local save indicator
// (`save-indicator.ts`). This module holds no DOM code, so
// `tests/save-settle.test.ts` drives it with fake timers under plain Node.

export type SaveState = "idle" | "saving" | "saved"

// The quiet time after the last document update before the label turns
// from "Saving…" to "Saved on this machine". 600ms is longer than the gap
// between two keystrokes of a typing user, so the label does not flicker
// between the two words while the user types.
export const SAVE_SETTLE_MS = 600

// WHY "Saved on this machine" and not "Saved" or "All changes saved": the
// indicator reports the local copy only. `y-indexeddb` writes every
// document update to this browser's IndexedDB storage. Whether another
// machine has the edit is the connection panel's job, not this label's.
export const SAVE_STATE_LABELS: Record<SaveState, string> = {
  idle: "",
  saving: "Saving\u2026",
  saved: "Saved on this machine",
}

export interface SaveSettleTracker {
  // Call once for every document update.
  noteUpdate(): void
  getState(): SaveState
  // Cancels the pending timer. A later `noteUpdate` does nothing.
  destroy(): void
}

// `onChange` runs only when the state really changes, so a fast run of
// updates repaints the label once, not once per keystroke.
export function createSaveSettleTracker(onChange: (state: SaveState) => void): SaveSettleTracker {
  let state: SaveState = "idle"
  let timer: ReturnType<typeof setTimeout> | undefined
  let destroyed = false

  function setState(next: SaveState): void {
    if (next === state) return
    state = next
    onChange(state)
  }

  return {
    noteUpdate(): void {
      if (destroyed) return
      setState("saving")
      clearTimeout(timer)
      timer = setTimeout(() => {
        timer = undefined
        setState("saved")
      }, SAVE_SETTLE_MS)
    },

    getState(): SaveState {
      return state
    },

    destroy(): void {
      destroyed = true
      clearTimeout(timer)
      timer = undefined
    },
  }
}
