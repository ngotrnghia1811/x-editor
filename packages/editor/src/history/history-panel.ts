import type { VersionContent, VersionList, VersionListItem, VersionReason, VersionResult } from "../workspace/hub-versions"
import { diffText, summarizeDiff, type DiffPart } from "./version-diff"
import { versionText } from "./version-body"

// Unit 27B, S4: the History dialog. The palette command "Show version
// history" opens it for the open document. It lists the versions that the
// hub keeps, newest first. A pick of a version shows its text with the
// changes since that version: added text green, removed text red. Restore
// puts the text of the version back (`main.ts`). The dialog follows the
// Trash dialog (`trash/trash-panel.ts`): modal, Tab stays inside, Escape and
// a click on the backdrop close it, and the focus goes back on close.

export interface HistoryPanelOptions {
  // The open document now, with its title, or null.
  document(): { room: string; title: string } | null
  load(room: string): Promise<VersionResult<VersionList>>
  read(room: string, id: string): Promise<VersionResult<VersionContent>>
  // The plain text of the open document now (`search/plain-text.ts`).
  currentText(): string | null
  // Resolves null after a restore that worked, or the message of a failure.
  restore(room: string, version: VersionContent): Promise<string | null>
  // Runs every time the dialog closes.
  onClose(): void
}

export interface HistoryPanel {
  element: HTMLElement
  open(): void
  close(): void
  isOpen(): boolean
}

const TITLE_ID = "x-history-title"
const NOTE_ID = "x-history-note"

const REASON_LABELS: Record<VersionReason, string> = {
  edit: "While editing",
  close: "After editing",
  restore: "Before a restore",
}

// "6 Oct 2026, 14:02" in the language of the page.
export function formatVersionTime(time: number, locale?: string): string {
  return new Date(time).toLocaleString(locale, { dateStyle: "medium", timeStyle: "short" })
}

// "4,210 characters, +120" for a version with 120 characters more than the
// version before it. The oldest version has no change part.
export function versionSizeText(item: VersionListItem, older: VersionListItem | undefined, locale?: string): string {
  if (item.chars === null) return `${Math.max(1, Math.round(item.bytes / 1024)).toLocaleString(locale)} KB on the hub`
  const size = `${item.chars.toLocaleString(locale)} ${item.chars === 1 ? "character" : "characters"}`
  if (!older || older.chars === null) return size
  const change = item.chars - older.chars
  if (change === 0) return `${size}, same length`
  return `${size}, ${change > 0 ? "+" : "-"}${Math.abs(change).toLocaleString(locale)}`
}

// "10 minutes", or "2 seconds" for a short gap of a test hub.
export function gapText(gapMinutes: number): string {
  if (gapMinutes >= 1) return `${Math.round(gapMinutes)} ${Math.round(gapMinutes) === 1 ? "minute" : "minutes"}`
  const seconds = Math.max(1, Math.round(gapMinutes * 60))
  return `${seconds} ${seconds === 1 ? "second" : "seconds"}`
}

// The line above the preview.
export function diffSummaryText(parts: readonly DiffPart[], locale?: string): string {
  const { addedChars, removedChars } = summarizeDiff(parts)
  if (addedChars === 0 && removedChars === 0) return "The document holds the same text as this version."
  return `Since this version: ${addedChars.toLocaleString(locale)} characters added, ${removedChars.toLocaleString(locale)} removed.`
}

function button(className: string, text: string): HTMLButtonElement {
  const element = document.createElement("button")
  element.type = "button"
  element.className = className
  element.textContent = text
  return element
}

export function createHistoryPanel(options: HistoryPanelOptions): HistoryPanel {
  const backdrop = document.createElement("div")
  backdrop.className = "x-history-backdrop"
  backdrop.hidden = true

  const dialog = document.createElement("div")
  dialog.className = "x-history"
  dialog.setAttribute("role", "dialog")
  dialog.setAttribute("aria-modal", "true")
  dialog.setAttribute("aria-labelledby", TITLE_ID)
  dialog.setAttribute("aria-describedby", NOTE_ID)
  // The dialog itself takes the focus while the Restore button is off, so
  // Escape and Tab keep working during a restore.
  dialog.tabIndex = -1

  const header = document.createElement("div")
  header.className = "x-history-header"
  const title = document.createElement("h2")
  title.className = "x-history-title"
  title.id = TITLE_ID
  const closeButton = button("x-history-close", "Close")
  header.append(title, closeButton)

  const note = document.createElement("p")
  note.className = "x-history-note"
  note.id = NOTE_ID

  const legend = document.createElement("p")
  legend.className = "x-history-legend"
  const addedSample = document.createElement("ins")
  addedSample.className = "x-history-added"
  addedSample.textContent = "Green"
  const removedSample = document.createElement("del")
  removedSample.className = "x-history-removed"
  removedSample.textContent = "Red"
  legend.append(addedSample, ": text added since the version. ", removedSample, ": text removed since the version.")

  const status = document.createElement("p")
  status.className = "x-history-status"
  status.setAttribute("role", "status")

  const body = document.createElement("div")
  body.className = "x-history-body"

  const list = document.createElement("ul")
  list.className = "x-history-list"
  list.setAttribute("aria-label", "Versions, newest first")

  const previewColumn = document.createElement("div")
  previewColumn.className = "x-history-preview-column"
  const summary = document.createElement("p")
  summary.className = "x-history-summary"
  summary.setAttribute("aria-live", "polite")
  const preview = document.createElement("div")
  preview.className = "x-history-preview"
  preview.tabIndex = 0
  preview.setAttribute("role", "region")
  preview.setAttribute("aria-label", "Preview of the version, read only")
  previewColumn.append(summary, preview)
  body.append(list, previewColumn)

  const footer = document.createElement("div")
  footer.className = "x-history-footer"
  const restoreButton = button("x-history-restore", "Restore this version")
  restoreButton.disabled = true
  footer.append(restoreButton)

  dialog.append(header, note, legend, status, body, footer)
  backdrop.appendChild(dialog)

  // A newer load, a newer pick, or a close makes an older answer stale.
  let loadNumber = 0
  let pickNumber = 0
  let busy = false
  let room: string | null = null
  let items: VersionListItem[] = []
  let shown: VersionContent | null = null
  // The versions read in this opening of the dialog. A version never
  // changes, so a second pick of it needs no second request.
  const cache = new Map<string, VersionContent>()

  function isOpen(): boolean {
    return !backdrop.hidden
  }

  function close(): void {
    if (!isOpen()) return
    loadNumber += 1
    pickNumber += 1
    backdrop.hidden = true
    cache.clear()
    options.onClose()
  }

  function rowButtons(): HTMLButtonElement[] {
    return Array.from(list.querySelectorAll<HTMLButtonElement>(".x-history-item"))
  }

  function clearPreview(): void {
    shown = null
    summary.textContent = ""
    preview.replaceChildren()
    restoreButton.disabled = true
  }

  function renderPreview(parts: readonly DiffPart[]): void {
    const nodes: Node[] = []
    let firstChange: HTMLElement | null = null
    for (const part of parts) {
      if (part.kind === "same") {
        nodes.push(document.createTextNode(part.text))
        continue
      }
      const mark = document.createElement(part.kind === "added" ? "ins" : "del")
      mark.className = part.kind === "added" ? "x-history-added" : "x-history-removed"
      mark.textContent = part.text
      firstChange ??= mark
      nodes.push(mark)
    }
    preview.replaceChildren(...nodes)
    preview.scrollTop = 0
    firstChange?.scrollIntoView({ block: "center" })
  }

  async function pick(item: VersionListItem): Promise<void> {
    if (!room) return
    const current = ++pickNumber
    for (const row of rowButtons()) row.setAttribute("aria-pressed", String(row.dataset["versionId"] === item.id))
    clearPreview()
    summary.textContent = "Loading the version."
    const cached = cache.get(item.id)
    const result = cached ? { ok: true as const, value: cached } : await options.read(room, item.id)
    if (current !== pickNumber) return
    if (!result.ok) {
      summary.textContent = result.message
      return
    }
    cache.set(item.id, result.value)
    const oldText = versionText(result.value.state)
    const nowText = options.currentText()
    if (oldText === null || nowText === null) {
      summary.textContent = "The editor cannot read this version."
      return
    }
    const parts = diffText(oldText, nowText)
    summary.textContent = diffSummaryText(parts)
    renderPreview(parts)
    shown = result.value
    restoreButton.disabled = busy
  }

  function renderRow(item: VersionListItem, index: number): HTMLLIElement {
    const row = document.createElement("li")
    const choose = button("x-history-item", "")
    choose.dataset["versionId"] = item.id
    choose.setAttribute("aria-pressed", "false")
    const time = document.createElement("span")
    time.className = "x-history-item-time"
    time.textContent = formatVersionTime(item.createdAt)
    const detail = document.createElement("span")
    detail.className = "x-history-item-detail"
    detail.textContent = `${REASON_LABELS[item.reason]}. ${versionSizeText(item, items[index + 1])}`
    choose.append(time, detail)
    choose.addEventListener("click", () => void pick(item))
    row.appendChild(choose)
    return row
  }

  // `keepMessage` stays in the status line after the list loads, for
  // example the result of a restore.
  async function load(keepMessage?: string): Promise<void> {
    const current = ++loadNumber
    if (!room) return
    status.textContent = keepMessage ?? "Loading the versions."
    const result = await options.load(room)
    if (current !== loadNumber) return
    if (!result.ok) {
      items = []
      list.replaceChildren()
      clearPreview()
      status.textContent = keepMessage ? `${keepMessage} ${result.message}` : result.message
      return
    }
    items = result.value.items
    note.textContent = `The hub saves a version every ${gapText(result.value.gapMinutes)} while the document changes, when you close it, and before a restore. It keeps one version for each 10 minutes for 1 day, for each hour for 7 days, and for each day for 90 days.`
    list.replaceChildren(...items.map(renderRow))
    if (!keepMessage) status.textContent = items.length === 0 ? "The hub has no version of this document yet. The first version comes after the first edit." : ""
    const first = items[0]
    if (first) await pick(first)
  }

  async function runRestore(): Promise<void> {
    const version = shown
    if (busy || !room || !version) return
    busy = true
    // A button that turns off drops the focus to the page, out of reach of
    // the Escape handler of the dialog.
    if (document.activeElement === restoreButton) dialog.focus()
    restoreButton.disabled = true
    status.textContent = "Saving the document as a version, then restoring."
    try {
      const failure = await options.restore(room, version)
      if (failure !== null) {
        status.textContent = failure
        return
      }
      // The list loads again, with the version from before the restore on
      // top, so the user sees how to undo the restore.
      await load(`Restored the version of ${formatVersionTime(version.createdAt)}. To undo the restore, restore the version "${REASON_LABELS.restore}" at the top of the list.`)
    } finally {
      busy = false
      restoreButton.disabled = shown === null
      // The focus goes from the dialog to the newest version, so the arrow
      // keys work again.
      if (isOpen() && (document.activeElement === dialog || !dialog.contains(document.activeElement))) (rowButtons()[0] ?? closeButton).focus()
    }
  }

  // The dialog is modal, so Tab and Shift+Tab stay inside it.
  function focusables(): HTMLElement[] {
    return Array.from(dialog.querySelectorAll<HTMLElement>("button:not([disabled]), .x-history-preview"))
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
    // The arrow keys move between the versions of the list and show each.
    const rows = rowButtons()
    const at = rows.indexOf(document.activeElement as HTMLButtonElement)
    if ((event.key === "ArrowDown" || event.key === "ArrowUp") && at >= 0) {
      event.preventDefault()
      const next = rows[Math.min(rows.length - 1, Math.max(0, at + (event.key === "ArrowDown" ? 1 : -1)))]
      if (next && next !== rows[at]) {
        next.focus()
        next.click()
      }
      return
    }
    if (event.key !== "Tab") return
    const targets = focusables()
    if (targets.length === 0) return
    const first = targets[0]
    const last = targets[targets.length - 1]
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault()
      last?.focus()
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault()
      first?.focus()
    }
  })

  closeButton.addEventListener("click", close)
  restoreButton.addEventListener("click", () => void runRestore())

  backdrop.addEventListener("mousedown", (event) => {
    if (event.target !== backdrop) return
    event.preventDefault()
    close()
  })

  return {
    element: backdrop,

    open(): void {
      const target = options.document()
      room = target?.room ?? null
      title.textContent = target ? `Version history of ${target.title}` : "Version history"
      note.textContent = ""
      items = []
      list.replaceChildren()
      clearPreview()
      cache.clear()
      backdrop.hidden = false
      closeButton.focus()
      if (!room) {
        status.textContent = "Open a document to see its version history."
        return
      }
      void load()
    },

    close,
    isOpen,
  }
}
