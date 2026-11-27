import type { MathRepairResult, MathScan } from "./math-repair-flow"

// Unit 38E: the dialog of the command "Repair escaped math". It has one
// window with five states: the scan runs, the scan found runs, the scan found
// none, the repair runs, and the repair is done. It follows the focus pattern
// of the confirm dialog (`workspace/confirm-dialog.ts`): `aria-modal`, Tab
// stays inside, Escape and a press on the backdrop close it, and the safe
// button takes the focus first.

const TITLE = "Repair escaped math"

const plural = (count: number, one: string, many: string): string => `${count} ${count === 1 ? one : many}`

// The texts are pure functions, so the unit tests read them under plain Node.
export function scanningText(done: number, total: number): string {
  return `Looking for escaped math. ${done} of ${plural(total, "document", "documents")} read.`
}

export function foundText(scan: Pick<MathScan, "runs" | "documents">): string {
  return `Found ${plural(scan.runs, "math run", "math runs")} in ${plural(scan.documents.length, "document", "documents")}.`
}

// WHY the last sentence: the hub saves the old text as a version before each
// repair (`main.ts`, `withRoomDoc`), so the version history keeps it (Q-A 34.2).
export const FOUND_HELP = "Repair writes each run as real math. Every other line stays as it is. The hub saves the old text as a version first."

export const NONE_TEXT = "No escaped math found."

export function skippedText(skipped: number): string {
  if (skipped === 0) return ""
  return `Skipped ${plural(skipped, "document", "documents")}. ${skipped === 1 ? "It stays as it is." : "They stay as they are."} The hub must answer and save a version first.`
}

export function repairingText(done: number, total: number): string {
  return `Repairing. ${done} of ${plural(total, "document", "documents")} done.`
}

export function doneText(result: MathRepairResult): string {
  return `Repaired ${plural(result.runs, "math run", "math runs")} in ${plural(result.documents, "document", "documents")}.`
}

export type MathRepairDialogState = "scanning" | "found" | "none" | "repairing" | "done"

export interface MathRepairDialog {
  readonly element: HTMLElement
  showScanning(onCancel: () => void): void
  updateProgress(done: number, total: number): void
  showFound(scan: MathScan, actions: { onRepair(): void; onCancel(): void }): void
  showNone(scan: MathScan): void
  showRepairing(total: number): void
  showDone(result: MathRepairResult): void
  close(): void
  isOpen(): boolean
}

export function createMathRepairDialog(): MathRepairDialog {
  const backdrop = document.createElement("div")
  backdrop.className = "x-math-repair-backdrop"
  backdrop.hidden = true

  const dialog = document.createElement("div")
  dialog.className = "x-math-repair"
  dialog.setAttribute("role", "dialog")
  dialog.setAttribute("aria-modal", "true")
  dialog.setAttribute("aria-labelledby", "x-math-repair-title")

  const title = document.createElement("h2")
  title.className = "x-math-repair-title"
  title.id = "x-math-repair-title"
  title.textContent = TITLE

  // WHY a live region: the count changes while the scan runs, and a screen
  // reader says each new text.
  const message = document.createElement("p")
  message.className = "x-math-repair-message"
  message.setAttribute("aria-live", "polite")

  const help = document.createElement("p")
  help.className = "x-math-repair-help"

  const list = document.createElement("ul")
  list.className = "x-math-repair-list"

  const cancelButton = document.createElement("button")
  cancelButton.type = "button"
  cancelButton.className = "x-math-repair-cancel"
  const confirmButton = document.createElement("button")
  confirmButton.type = "button"
  confirmButton.className = "x-math-repair-confirm"
  confirmButton.textContent = "Repair"
  const buttons = document.createElement("div")
  buttons.className = "x-math-repair-buttons"
  buttons.append(cancelButton, confirmButton)

  dialog.append(title, message, help, list, buttons)
  backdrop.appendChild(dialog)

  let onCancel: (() => void) | null = null
  let onRepair: (() => void) | null = null
  let returnFocus: HTMLElement | null = null

  const isOpen = (): boolean => !backdrop.hidden

  function setState(state: MathRepairDialogState): void {
    dialog.dataset.state = state
    // The page is a flat list of states, so a test reads one attribute.
    backdrop.dataset.state = state
  }

  function open(): void {
    if (backdrop.hidden) {
      const active = document.activeElement
      returnFocus = active instanceof HTMLElement ? active : null
    }
    backdrop.hidden = false
  }

  // `force` is for the code that owns the window: a failure closes it in any state.
  function finish(force = false): void {
    if (!isOpen()) return
    // The repair has no stop (see `showRepairing`), so Escape and the
    // backdrop leave the window open until the result shows.
    if (!force && dialog.dataset.state === "repairing") return
    backdrop.hidden = true
    const cancel = onCancel
    onCancel = null
    onRepair = null
    list.replaceChildren()
    cancel?.()
    const back = returnFocus
    returnFocus = null
    if (back && back.isConnected) back.focus()
  }

  function visibleButtons(): HTMLButtonElement[] {
    return [cancelButton, confirmButton].filter((button) => !button.hidden && !button.disabled)
  }

  dialog.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      event.preventDefault()
      // WHY: the find panel closes on an Escape that reaches `window`.
      event.stopPropagation()
      finish()
      return
    }
    if (event.key !== "Tab") return
    event.preventDefault()
    const targets = visibleButtons()
    if (targets.length === 0) return
    const index = targets.findIndex((button) => button === document.activeElement)
    const step = event.shiftKey ? -1 : 1
    targets[(index + step + targets.length) % targets.length]?.focus()
  })
  backdrop.addEventListener("mousedown", (event) => {
    if (event.target !== backdrop) return
    event.preventDefault()
    finish()
  })
  // WHY an arrow: the click event must not become the `force` argument.
  cancelButton.addEventListener("click", () => finish())
  confirmButton.addEventListener("click", () => {
    const repair = onRepair
    onRepair = null
    repair?.()
  })

  function reset(): void {
    help.textContent = ""
    help.hidden = true
    list.replaceChildren()
    list.hidden = true
    confirmButton.hidden = true
    confirmButton.disabled = false
    cancelButton.hidden = false
    cancelButton.disabled = false
  }

  return {
    element: backdrop,

    showScanning(cancel) {
      reset()
      setState("scanning")
      onCancel = cancel
      onRepair = null
      message.textContent = "Looking for escaped math."
      cancelButton.textContent = "Cancel"
      open()
      cancelButton.focus()
    },

    updateProgress(done, total) {
      const state = dialog.dataset.state
      if (state === "scanning") message.textContent = scanningText(done, total)
      else if (state === "repairing") message.textContent = repairingText(done, total)
    },

    showFound(scan, actions) {
      reset()
      setState("found")
      onCancel = actions.onCancel
      onRepair = actions.onRepair
      message.textContent = foundText(scan)
      const note = [FOUND_HELP, skippedText(scan.skipped)].filter((text) => text !== "").join(" ")
      help.textContent = note
      help.hidden = false
      for (const entry of scan.documents) {
        const item = document.createElement("li")
        item.className = "x-math-repair-item"
        const name = document.createElement("span")
        name.className = "x-math-repair-item-title"
        name.textContent = entry.title
        const count = document.createElement("span")
        count.className = "x-math-repair-item-count"
        count.textContent = plural(entry.runs, "run", "runs")
        item.append(name, count)
        list.appendChild(item)
      }
      list.hidden = false
      cancelButton.textContent = "Cancel"
      confirmButton.hidden = false
      open()
      // The safe button first, so an Enter right after the open changes nothing.
      cancelButton.focus()
    },

    showNone(scan) {
      reset()
      setState("none")
      onCancel = null
      onRepair = null
      message.textContent = NONE_TEXT
      help.textContent = skippedText(scan.skipped)
      help.hidden = help.textContent === ""
      cancelButton.textContent = "Close"
      open()
      cancelButton.focus()
    },

    showRepairing(total) {
      reset()
      setState("repairing")
      onCancel = null
      onRepair = null
      message.textContent = repairingText(0, total)
      // WHY no stop: a stop in the middle leaves some documents repaired and
      // some not. The next run of the command finds the rest.
      cancelButton.textContent = "Cancel"
      cancelButton.disabled = true
      open()
    },

    showDone(result) {
      reset()
      setState("done")
      onCancel = null
      onRepair = null
      message.textContent = doneText(result)
      help.textContent = skippedText(result.skipped)
      help.hidden = help.textContent === ""
      cancelButton.textContent = "Close"
      open()
      cancelButton.focus()
    },

    close: () => finish(true),
    isOpen,
  }
}
