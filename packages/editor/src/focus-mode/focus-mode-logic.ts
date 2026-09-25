import { matchesShortcut, type ShortcutKeyEvent } from "../palette/palette-logic"

// Round 22, focus mode: the pure key rules. No DOM code here, so
// `tests/focus-mode-logic.test.ts` runs them under plain Node.

export const FOCUS_MODE_STORAGE_KEY = "x-editor.focus-mode"

export type FocusModeKeyAction = "toggle" | "exit" | null

export interface FocusModeKeyEvent extends ShortcutKeyEvent {
  readonly isComposing: boolean
  // See `escapeHandledElsewhere` below.
  readonly handledElsewhere: boolean
}

export interface EscapeFacts {
  readonly defaultPrevented: boolean
  // The Escape came from the document text itself (the ProseMirror root).
  readonly fromEditorText: boolean
  // A Crepe menu (slash menu, link edit, selection toolbar) was open when
  // the key went down.
  readonly floatingMenuOpen: boolean
}

// `true` when an Escape already closed something else, so it must not also
// leave focus mode:
// - An open Crepe menu closes first.
// - The command palette, the inline forms, the rename field, and the undo
//   toast call `preventDefault` on their own Escape.
// WHY the document text is the exception: ProseMirror binds Escape to
// `selectParentNode` and calls `preventDefault`, although nothing closes.
export function escapeHandledElsewhere(facts: EscapeFacts): boolean {
  if (facts.floatingMenuOpen) return true
  if (facts.fromEditorText) return false
  return facts.defaultPrevented
}

// - The shortcut turns focus mode on and off.
// - A plain Escape leaves focus mode, unless it closed something else.
export function focusModeKeyAction(event: FocusModeKeyEvent, shortcut: string, isMac: boolean, active: boolean): FocusModeKeyAction {
  if (event.isComposing) return null
  if (matchesShortcut(event, shortcut, isMac)) return "toggle"
  if (active && !event.handledElsewhere && event.key === "Escape" && !event.metaKey && !event.ctrlKey && !event.altKey && !event.shiftKey) {
    return "exit"
  }
  return null
}

export function parseStoredFocusMode(raw: string | null): boolean {
  return raw === "1"
}
