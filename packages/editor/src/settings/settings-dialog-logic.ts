import type { SettingsRegistry } from "./settings-registry"

// Unit 26A: the open, close, and key rules of the Settings dialog. No DOM
// code here, so `tests/settings-dialog-logic.test.ts` runs them under plain
// Node. `settings-dialog.ts` applies them.

export interface SettingsDialogState {
  isOpen(): boolean
  // The id of the section that shows now, or null before the first open.
  selected(): string | null
  // Opens the dialog, or keeps it open, and returns the id of the section
  // to show. With no `requested` id, the dialog shows the section that
  // showed last, or the first section.
  open(requested?: string): string | null
  // Shows another section of the open dialog. Returns false for an id that
  // names no section, and for a closed dialog.
  select(id: string): boolean
  // Returns false when the dialog was closed already, so a second close
  // moves no focus.
  close(): boolean
}

export function createSettingsDialogState<Content>(registry: SettingsRegistry<Content>): SettingsDialogState {
  let open = false
  let selected: string | null = null
  return {
    isOpen: () => open,
    selected: () => selected,
    open(requested): string | null {
      open = true
      selected = registry.resolve(requested, selected)
      return selected
    },
    select(id): boolean {
      if (!open || !registry.has(id)) return false
      selected = id
      return true
    },
    close(): boolean {
      if (!open) return false
      open = false
      return true
    },
  }
}

export interface SettingsKeyEvent {
  readonly key: string
  readonly isComposing: boolean
  readonly shiftKey: boolean
  readonly altKey: boolean
  readonly ctrlKey: boolean
  readonly metaKey: boolean
}

// "close" for a plain Escape, "trap" for Tab and Shift+Tab, which must stay
// inside the modal dialog, and null for every other key.
export function settingsKeyAction(event: SettingsKeyEvent): "close" | "trap" | null {
  if (event.isComposing) return null
  if (event.key === "Escape" && !event.shiftKey && !event.altKey && !event.ctrlKey && !event.metaKey) return "close"
  if (event.key === "Tab" && !event.altKey && !event.ctrlKey && !event.metaKey) return "trap"
  return null
}

// The index of the element that Tab or Shift+Tab must focus, or null when
// the list is empty. `current` is the index of the focused element in the
// list, or -1 when the focus is outside the list.
// - Tab goes to the next element, and from the last one to the first one.
// - Shift+Tab goes to the one before, and from the first one to the last one.
// - From outside the list, Tab goes to the first element, and Shift+Tab
//   goes to the last one.
// WHY the dialog moves the focus on every Tab (Unit 32C): Safari on the iPad
// and on macOS does not stop on buttons, so a Tab from the last text field
// left the dialog. The old rule wrapped only at the two ends of a list of
// every control, which Safari never reached.
export function nextFocusIndex(count: number, current: number, backward: boolean): number | null {
  if (count <= 0) return null
  const last = count - 1
  if (current < 0 || current > last) return backward ? last : 0
  if (backward) return current === 0 ? last : current - 1
  return current === last ? 0 : current + 1
}
