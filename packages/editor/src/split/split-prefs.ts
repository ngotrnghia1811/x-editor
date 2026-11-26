import { type ViewMode } from "../view-mode/view-mode-logic"
import { SPLIT_STORAGE_KEY, parseSplitStateText, serializeSplitState, type SplitState } from "./split-logic"

// Unit 38C: the split view state of this device in localStorage. WHY per
// device: an iPad and a Mac need different grids, like the toolbar order and
// the view mode.
export interface SplitPrefsStorage {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
}

function browserStorage(): SplitPrefsStorage | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage
  } catch {
    return null
  }
}

// The stored state, or the default (Single) for no value or a damaged value.
export function readSplitState(
  fallbackMode: ViewMode,
  storage: SplitPrefsStorage | null = browserStorage(),
): SplitState {
  let text: string | null = null
  try {
    text = storage === null ? null : storage.getItem(SPLIT_STORAGE_KEY)
  } catch {
    text = null
  }
  return parseSplitStateText(text, fallbackMode)
}

// Blocked or full storage: the layout holds until the page closes.
export function writeSplitState(state: SplitState, storage: SplitPrefsStorage | null = browserStorage()): void {
  if (storage === null) return
  try {
    storage.setItem(SPLIT_STORAGE_KEY, serializeSplitState(state))
  } catch {
    // See above.
  }
}
