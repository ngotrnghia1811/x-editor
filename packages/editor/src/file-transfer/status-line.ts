export interface StatusLine {
  element: HTMLElement
  showError(message: string): void
  clear(): void
  destroy(): void
}

// A short delay, long enough to read a two-sentence guard-rail message
// before the status line clears itself.
const AUTO_CLEAR_DELAY_MS = 6000

// Section 2.3 of the brief: one small, visible place for an import or
// export failure. `role="status"` gives a screen reader the same
// announcement `aria-live="polite"` would, with no second attribute.
export function createStatusLine(): StatusLine {
  const element = document.createElement("div")
  element.className = "x-file-transfer-status"
  element.setAttribute("role", "status")

  let clearTimer: ReturnType<typeof setTimeout> | undefined

  function clear(): void {
    window.clearTimeout(clearTimer)
    element.textContent = ""
    element.classList.remove("is-error")
  }

  return {
    element,

    showError(message: string): void {
      window.clearTimeout(clearTimer)
      element.textContent = message
      element.classList.add("is-error")
      clearTimer = setTimeout(clear, AUTO_CLEAR_DELAY_MS)
    },

    clear,

    destroy(): void {
      window.clearTimeout(clearTimer)
    },
  }
}
