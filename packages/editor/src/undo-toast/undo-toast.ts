import { createPausableTimer, type PausableTimer } from "./pausable-timer"

// Round 22, delete with undo: the user chose 6 to 8 seconds.
export const UNDO_TOAST_DURATION_MS = 7000

export interface UndoToastOptions {
  message: string
  actionLabel: string
  onAction: () => void
  // The toast closed with no action: the time ran out, or the user pressed
  // Escape or Dismiss.
  onExpire: () => void
  // Puts keyboard focus on the action button. `main.ts` sets it for a delete
  // that the keyboard started, because the focused row left the list.
  focusAction?: boolean
}

export interface UndoToast {
  element: HTMLElement
  show(options: UndoToastOptions): void
  // Closes the toast with no callback.
  hide(): void
}

// One toast for the whole page. A second `show` replaces the first toast:
// its timer stops, and its `onExpire` does not run, because the caller
// forgets the first delete itself (`workspace/delete-undo.ts`).
//
// Accessibility:
// - `role="status"` with `aria-live="polite"` announces the message. The
//   region stays in the page, empty, between two toasts. WHY: a screen
//   reader can miss a live region that appears together with its text.
// - The action is a real button, so Tab reaches it. The timer pauses while
//   the pointer or the focus is inside the toast (WCAG 2.2.1).
// - Escape inside the toast closes it.
export function createUndoToast(onFocusLeave: () => void = () => undefined): UndoToast {
  const element = document.createElement("div")
  element.className = "x-undo-toast"
  element.setAttribute("role", "status")
  element.setAttribute("aria-live", "polite")
  element.setAttribute("aria-atomic", "true")

  let timer: PausableTimer | null = null
  let current: UndoToastOptions | null = null
  let pointerInside = false
  let focusInside = false

  function clear(): void {
    timer?.cancel()
    timer = null
    current = null
    pointerInside = false
    focusInside = false
    element.replaceChildren()
    element.classList.remove("is-visible")
  }

  function expire(): void {
    const options = current
    const hadFocus = element.contains(document.activeElement)
    clear()
    options?.onExpire()
    if (hadFocus) onFocusLeave()
  }

  function syncPause(): void {
    if (pointerInside || focusInside) timer?.pause()
    else timer?.resume()
  }

  element.addEventListener("pointerenter", () => {
    pointerInside = true
    syncPause()
  })
  element.addEventListener("pointerleave", () => {
    pointerInside = false
    syncPause()
  })
  element.addEventListener("focusin", () => {
    focusInside = true
    syncPause()
  })
  element.addEventListener("focusout", (event) => {
    if (event.relatedTarget instanceof Node && element.contains(event.relatedTarget)) return
    focusInside = false
    syncPause()
  })
  element.addEventListener("keydown", (event) => {
    if (event.key !== "Escape" || current === null) return
    event.preventDefault()
    // WHY: an Escape that reaches `window` closes the find panel.
    event.stopPropagation()
    expire()
  })

  return {
    element,

    show(options: UndoToastOptions): void {
      clear()
      current = options

      const text = document.createElement("span")
      text.className = "x-undo-toast-text"
      text.textContent = options.message

      const action = document.createElement("button")
      action.type = "button"
      action.className = "x-undo-toast-action"
      action.textContent = options.actionLabel
      action.addEventListener("click", () => {
        const chosen = current
        clear()
        // `onAction` moves the focus, because the button leaves the page.
        chosen?.onAction()
      })

      const dismiss = document.createElement("button")
      dismiss.type = "button"
      dismiss.className = "x-undo-toast-dismiss"
      dismiss.textContent = "Dismiss"
      dismiss.setAttribute("aria-label", "Dismiss this message")
      dismiss.addEventListener("click", expire)

      element.append(text, action, dismiss)
      element.classList.add("is-visible")
      timer = createPausableTimer(UNDO_TOAST_DURATION_MS, expire)
      if (options.focusAction) action.focus()
    },

    hide: clear,
  }
}
