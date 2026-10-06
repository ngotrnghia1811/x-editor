// Unit 28A: a small modal dialog that asks before an action, for the
// confirmation before a group delete. It follows the focus pattern of the
// Trash dialog (`trash/trash-panel.ts`): `role="dialog"` with
// `aria-modal`, Tab and Shift+Tab stay inside, Escape and a press on the
// backdrop close it, and `onClose` puts the focus back. The safe button,
// Cancel, takes the focus first, so Enter right after the open changes
// nothing.

export interface ConfirmRequest {
  title: string
  message: string
  // The text of the button that runs the action, for example "Delete group".
  confirmLabel: string
  onConfirm(): void
  // Runs every time the dialog closes, after a confirm too. `confirmed`
  // says which button closed it.
  onClose(confirmed: boolean): void
}

export interface ConfirmDialog {
  element: HTMLElement
  open(request: ConfirmRequest): void
  close(): void
  isOpen(): boolean
}

const TITLE_ID = "x-confirm-title"
const MESSAGE_ID = "x-confirm-message"

export function createConfirmDialog(): ConfirmDialog {
  const backdrop = document.createElement("div")
  backdrop.className = "x-confirm-backdrop"
  backdrop.hidden = true

  const dialog = document.createElement("div")
  dialog.className = "x-confirm"
  dialog.setAttribute("role", "alertdialog")
  dialog.setAttribute("aria-modal", "true")
  dialog.setAttribute("aria-labelledby", TITLE_ID)
  dialog.setAttribute("aria-describedby", MESSAGE_ID)

  const title = document.createElement("h2")
  title.className = "x-confirm-title"
  title.id = TITLE_ID

  const message = document.createElement("p")
  message.className = "x-confirm-message"
  message.id = MESSAGE_ID

  const cancelButton = document.createElement("button")
  cancelButton.type = "button"
  cancelButton.className = "x-confirm-cancel"
  cancelButton.textContent = "Cancel"

  const confirmButton = document.createElement("button")
  confirmButton.type = "button"
  confirmButton.className = "x-confirm-action"

  const buttons = document.createElement("div")
  buttons.className = "x-confirm-buttons"
  buttons.append(cancelButton, confirmButton)

  dialog.append(title, message, buttons)
  backdrop.appendChild(dialog)

  let current: ConfirmRequest | null = null

  function isOpen(): boolean {
    return !backdrop.hidden
  }

  function finish(confirmed: boolean): void {
    const request = current
    if (!request || !isOpen()) return
    current = null
    backdrop.hidden = true
    if (confirmed) request.onConfirm()
    request.onClose(confirmed)
  }

  dialog.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      event.preventDefault()
      // WHY: `find-replace-panel.ts` closes the find panel on an Escape that
      // reaches `window`.
      event.stopPropagation()
      finish(false)
      return
    }
    if (event.key !== "Tab") return
    event.preventDefault()
    const next = document.activeElement === cancelButton ? confirmButton : cancelButton
    next.focus()
  })

  cancelButton.addEventListener("click", () => finish(false))
  confirmButton.addEventListener("click", () => finish(true))

  backdrop.addEventListener("mousedown", (event) => {
    if (event.target !== backdrop) return
    event.preventDefault()
    finish(false)
  })

  return {
    element: backdrop,

    open(request): void {
      // A second request closes the first one as a cancel.
      if (current) finish(false)
      current = request
      title.textContent = request.title
      message.textContent = request.message
      confirmButton.textContent = request.confirmLabel
      backdrop.hidden = false
      cancelButton.focus()
    },

    close: () => finish(false),
    isOpen,
  }
}
