export interface AppAlert {
  element: HTMLElement
  show(message: string): void
  clear(): void
}

// Audit Major 4 (round 18): a failed document open, switch, or delete used
// to reject a promise that nothing caught, so the user saw no sign of the
// failure. This element is the one visible place for such a failure.
//
// WHY `role="alert"` and not the `role="status"` of
// `file-transfer/status-line.ts`: a status line announces politely, after
// the screen reader finishes. A document that did not open blocks the
// user's work, so a screen reader announces this message at once.
//
// WHY no auto-clear timer, unlike the status line: the message stays until
// the user dismisses it or until the next document opens with no error. A
// failure that blocks work must not vanish before the user reads it.
export function createAppAlert(): AppAlert {
  const element = document.createElement("div")
  element.className = "x-app-alert"
  element.setAttribute("role", "alert")
  element.hidden = true

  const text = document.createElement("span")
  text.className = "x-app-alert-text"

  const dismissButton = document.createElement("button")
  dismissButton.type = "button"
  dismissButton.className = "x-app-alert-dismiss"
  dismissButton.textContent = "Dismiss"

  element.append(text, dismissButton)

  function clear(): void {
    text.textContent = ""
    element.hidden = true
  }

  dismissButton.addEventListener("click", clear)

  return {
    element,

    show(message: string): void {
      text.textContent = message
      element.hidden = false
    },

    clear,
  }
}
