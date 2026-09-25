// Round 22, connection panel moved out of the toolbar: the open and close
// rules of the connection popover. No DOM code here, so
// `tests/connection-popover-logic.test.ts` runs them under plain Node.
// `connection-panel.ts` applies them.
//
// The popover follows the WAI-ARIA disclosure pattern: a button with
// `aria-expanded` and `aria-controls` shows and hides the panel below it.
// It is not a modal dialog, so the focus is free to leave it.

export type PopoverCloseReason = "toggle" | "escape" | "outside-pointer" | "focus-left"

// Where the focus goes after a close.
// - Escape: back to the button, so a keyboard user stays at the control.
// - A click on the button: the focus is on the button already.
// - A pointer press outside, or a Tab out of the control: the focus stays
//   where the user put it.
export function focusAfterClose(reason: PopoverCloseReason): "toggle" | "keep" {
  return reason === "escape" ? "toggle" : "keep"
}

export interface PopoverKeyEvent {
  readonly key: string
  readonly isComposing: boolean
  readonly shiftKey: boolean
  readonly altKey: boolean
  readonly ctrlKey: boolean
  readonly metaKey: boolean
}

// `true` when this key press inside the control closes the open popover.
export function closesOnKey(event: PopoverKeyEvent, open: boolean): boolean {
  if (!open || event.isComposing) return false
  if (event.shiftKey || event.altKey || event.ctrlKey || event.metaKey) return false
  return event.key === "Escape"
}

// A pointer press closes the open popover only outside the whole control.
// A press on the button itself is the button's own click.
export function closesOnPointerDown(open: boolean, insideControl: boolean): boolean {
  return open && !insideControl
}

// `nextFocus` is where the focus goes after it left an element of the
// control: "inside" or "outside" the control, or "none" when the focus left
// the page, for example to another window. WHY "none" keeps the popover:
// a user who switches windows to copy a hub address comes back to it.
export function closesOnFocusOut(open: boolean, nextFocus: "inside" | "outside" | "none"): boolean {
  return open && nextFocus === "outside"
}

export interface Disclosure {
  isOpen(): boolean
  open(): void
  // Returns where the focus must go, or `null` when the popover was closed.
  close(reason: PopoverCloseReason): "toggle" | "keep" | null
  toggle(): void
}

// The open state, with one callback for each change. A close of a closed
// popover changes nothing and moves no focus.
export function createDisclosure(onChange: (open: boolean) => void): Disclosure {
  let open = false
  return {
    isOpen: () => open,
    open(): void {
      if (open) return
      open = true
      onChange(true)
    },
    close(reason: PopoverCloseReason): "toggle" | "keep" | null {
      if (!open) return null
      open = false
      onChange(false)
      return focusAfterClose(reason)
    },
    toggle(): void {
      open = !open
      onChange(open)
    },
  }
}
