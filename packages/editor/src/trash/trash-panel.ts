import type { TrashList, TrashListItem, TrashResult } from "../workspace/hub-trash"

// Unit 24B, S2: the Trash dialog. The sidebar "Trash" button opens it. It
// lists the documents that the hub keeps in its trash, with the title and
// the delete time, and a Restore button on each row. A restore makes a NEW
// document with the old title and text (`main.ts`). The dialog has no
// "Empty trash" and no "Delete forever" action: the hub removes an item by
// itself 30 days after the delete.

export interface TrashPanelOptions {
  load(): Promise<TrashResult<TrashList>>
  // Resolves null after a restore that worked, or the message of a failure.
  // The dialog closes after a restore that worked.
  restore(item: TrashListItem): Promise<string | null>
  // Runs every time the dialog closes.
  onClose(): void
}

export interface TrashPanel {
  element: HTMLElement
  open(): void
  close(): void
  isOpen(): boolean
}

const TITLE_ID = "x-trash-title"
const NOTE_ID = "x-trash-note"

// "Deleted 27 Sep 2026, 14:02" in the language of the page.
export function formatDeletedAt(time: number, locale?: string): string {
  return `Deleted ${new Date(time).toLocaleString(locale, { dateStyle: "medium", timeStyle: "short" })}`
}

export function createTrashPanel(options: TrashPanelOptions): TrashPanel {
  const backdrop = document.createElement("div")
  backdrop.className = "x-trash-backdrop"
  backdrop.hidden = true

  const dialog = document.createElement("div")
  dialog.className = "x-trash"
  dialog.setAttribute("role", "dialog")
  dialog.setAttribute("aria-modal", "true")
  dialog.setAttribute("aria-labelledby", TITLE_ID)
  dialog.setAttribute("aria-describedby", NOTE_ID)

  const header = document.createElement("div")
  header.className = "x-trash-header"
  const title = document.createElement("h2")
  title.className = "x-trash-title"
  title.id = TITLE_ID
  title.textContent = "Trash"
  const closeButton = document.createElement("button")
  closeButton.type = "button"
  closeButton.className = "x-trash-close"
  closeButton.textContent = "Close"
  header.append(title, closeButton)

  const note = document.createElement("p")
  note.className = "x-trash-note"
  note.id = NOTE_ID
  note.textContent = "The hub keeps a deleted document here for 30 days, then removes it. Restore makes a new document with the old title and text."

  const status = document.createElement("p")
  status.className = "x-trash-status"
  status.setAttribute("role", "status")

  const list = document.createElement("ul")
  list.className = "x-trash-list"
  list.setAttribute("aria-label", "Deleted documents")

  dialog.append(header, note, status, list)
  backdrop.appendChild(dialog)

  // A newer load or a close makes the answer of an older load stale.
  let loadNumber = 0
  let busy = false

  function isOpen(): boolean {
    return !backdrop.hidden
  }

  function close(): void {
    if (!isOpen()) return
    loadNumber += 1
    backdrop.hidden = true
    options.onClose()
  }

  function setButtonsDisabled(disabled: boolean): void {
    for (const button of list.querySelectorAll<HTMLButtonElement>(".x-trash-item-restore")) button.disabled = disabled
  }

  async function runRestore(item: TrashListItem): Promise<void> {
    if (busy) return
    busy = true
    setButtonsDisabled(true)
    status.textContent = `Restoring ${item.title}.`
    try {
      const failure = await options.restore(item)
      if (failure === null) {
        close()
        return
      }
      status.textContent = failure
      // The list can be out of date, for example after a restore on
      // another machine, so it loads again and keeps the message.
      await load(failure)
    } finally {
      busy = false
      setButtonsDisabled(false)
    }
  }

  function renderRow(item: TrashListItem): HTMLLIElement {
    const row = document.createElement("li")
    row.className = "x-trash-item"
    row.dataset["trashId"] = item.id

    const text = document.createElement("div")
    text.className = "x-trash-item-text"
    const itemTitle = document.createElement("span")
    itemTitle.className = "x-trash-item-title"
    itemTitle.textContent = item.title
    itemTitle.title = item.title
    const date = document.createElement("span")
    date.className = "x-trash-item-date"
    date.textContent = formatDeletedAt(item.deletedAt)
    text.append(itemTitle, date)

    const restoreButton = document.createElement("button")
    restoreButton.type = "button"
    restoreButton.className = "x-trash-item-restore"
    restoreButton.textContent = "Restore"
    restoreButton.setAttribute("aria-label", `Restore ${item.title}`)
    restoreButton.addEventListener("click", () => void runRestore(item))

    row.append(text, restoreButton)
    return row
  }

  // `keepMessage` stays in the status line after the list loads, for
  // example the reason of a failed restore.
  async function load(keepMessage?: string): Promise<void> {
    const current = ++loadNumber
    if (!keepMessage) status.textContent = "Loading the trash."
    const result = await options.load()
    if (current !== loadNumber) return
    if (!result.ok) {
      list.replaceChildren()
      status.textContent = keepMessage ? `${keepMessage} ${result.message}` : result.message
      return
    }
    list.replaceChildren(...result.value.items.map(renderRow))
    if (keepMessage) return
    status.textContent = result.value.items.length === 0 ? "The trash is empty." : ""
  }

  // The dialog is modal, so Tab and Shift+Tab stay inside it.
  function focusables(): HTMLElement[] {
    return Array.from(dialog.querySelectorAll<HTMLElement>("button:not([disabled])"))
  }

  dialog.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      event.preventDefault()
      // WHY: `find-replace-panel.ts` closes the find panel on an Escape that
      // reaches `window`.
      event.stopPropagation()
      close()
      return
    }
    if (event.key !== "Tab") return
    const items = focusables()
    if (items.length === 0) return
    const first = items[0]
    const last = items[items.length - 1]
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault()
      last?.focus()
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault()
      first?.focus()
    }
  })

  closeButton.addEventListener("click", close)

  backdrop.addEventListener("mousedown", (event) => {
    if (event.target !== backdrop) return
    event.preventDefault()
    close()
  })

  return {
    element: backdrop,

    open(): void {
      list.replaceChildren()
      backdrop.hidden = false
      closeButton.focus()
      void load()
    },

    close,
    isOpen,
  }
}
