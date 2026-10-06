import type { FileRow } from "./files-index"
import {
  fileTypeLabel,
  formatFileSize,
  formatUploadDate,
  isStalledUpload,
  progressPercent,
  rowActions,
  rowStatusText,
  type RowAction,
} from "./files-view-logic"
import type { UploadProgress } from "./host-files-bridge"

// Unit 26B: the Files table. The pinned "Files" row of the sidebar shows
// it in the main area, in place of the open document (`main.ts`). The user
// asked for "a separate file storage tab. I will drag file into that tab.
// treat it like a spreadsheet document": one table of every file, newest
// first, with a drop area over the whole view.
//
// Keyboard and focus:
// - Opening the view puts the focus on its heading. Escape, or "Back to
//   the document", goes back to the document and its editor.
// - "Upload files" opens the file picker of the system, the keyboard way
//   to the same upload as a drop.
// - Each row has real buttons, in the Tab order. An update of a row (for
//   example the progress) changes the text of its cells in place, so a
//   focused button keeps the focus.

export interface FilesViewOptions {
  rows(): FileRow[]
  machine(): string | null
  progress(id: string): UploadProgress | null
  isWaiting(id: string): boolean
  isOwnUpload(id: string): boolean
  limitText: string
  onUpload(files: File[]): void
  onAction(action: RowAction, row: FileRow, byKeyboard: boolean): void
  onBack(): void
  onOpenSettings(): void
}

export interface FilesView {
  element: HTMLElement
  render(): void
  showMessage(text: string, options?: { settingsButton?: boolean }): void
  clearMessage(): void
  focusHeading(): void
  focusRow(id: string): void
  // Unit 27A: opens the file picker of the system, the same as "Upload
  // files". The command palette calls it.
  chooseFiles(): void
}

const ACTION_LABELS: Record<RowAction, string> = {
  "copy-link": "Copy link",
  insert: "Insert",
  open: "Open in browser",
  download: "Download",
  remove: "Remove",
  cancel: "Cancel",
}

const ACTION_DESCRIPTIONS: Record<RowAction, (name: string) => string> = {
  "copy-link": (name) => `Copy the link of ${name}`,
  insert: (name) => `Insert ${name} in the open document`,
  open: (name) => `Open ${name} in the browser`,
  download: (name) => `Download ${name}`,
  remove: (name) => `Remove ${name}`,
  cancel: (name) => `Cancel the upload of ${name}`,
}

interface RowElements {
  row: HTMLTableRowElement
  name: HTMLSpanElement
  status: HTMLSpanElement
  bar: HTMLProgressElement
  type: HTMLTableCellElement
  size: HTMLTableCellElement
  date: HTMLTableCellElement
  machine: HTMLTableCellElement
  actions: HTMLDivElement
  actionKey: string
}

function hasFiles(event: DragEvent): boolean {
  return Array.from(event.dataTransfer?.types ?? []).includes("Files")
}

export function createFilesView(options: FilesViewOptions): FilesView {
  const element = document.createElement("section")
  element.className = "x-files"
  element.setAttribute("aria-labelledby", "x-files-title")

  const header = document.createElement("div")
  header.className = "x-files-header"
  const heading = document.createElement("h1")
  heading.className = "x-files-title"
  heading.id = "x-files-title"
  heading.textContent = "Files"
  heading.tabIndex = -1

  const picker = document.createElement("input")
  picker.type = "file"
  picker.multiple = true
  picker.hidden = true
  picker.className = "x-files-picker"
  picker.setAttribute("aria-hidden", "true")
  picker.tabIndex = -1

  const uploadButton = document.createElement("button")
  uploadButton.type = "button"
  uploadButton.className = "x-files-button x-files-upload"
  uploadButton.textContent = "Upload files"
  uploadButton.addEventListener("click", () => picker.click())
  picker.addEventListener("change", () => {
    const files = Array.from(picker.files ?? [])
    picker.value = ""
    if (files.length > 0) options.onUpload(files)
  })

  const backButton = document.createElement("button")
  backButton.type = "button"
  backButton.className = "x-files-button x-files-back"
  backButton.textContent = "Back to the document"
  backButton.addEventListener("click", () => options.onBack())

  header.append(heading, uploadButton, backButton, picker)

  const note = document.createElement("p")
  note.className = "x-files-note"
  note.textContent = `Drag files onto this table to upload them to the folder "x-editor files" in your Google Drive. The limit is ${options.limitText} for each file. Only your Google account can open the links.`

  const message = document.createElement("div")
  message.className = "x-files-message"
  message.setAttribute("role", "status")
  const messageText = document.createElement("span")
  messageText.className = "x-files-message-text"
  const settingsButton = document.createElement("button")
  settingsButton.type = "button"
  settingsButton.className = "x-files-button x-files-settings"
  settingsButton.textContent = "Open File storage settings"
  settingsButton.hidden = true
  settingsButton.addEventListener("click", () => options.onOpenSettings())
  const dismissButton = document.createElement("button")
  dismissButton.type = "button"
  dismissButton.className = "x-files-button x-files-message-dismiss"
  dismissButton.textContent = "Dismiss"
  dismissButton.setAttribute("aria-label", "Dismiss this message")
  dismissButton.addEventListener("click", () => clearMessage())
  message.append(messageText, settingsButton, dismissButton)
  message.hidden = true

  const tableWrap = document.createElement("div")
  tableWrap.className = "x-files-table-wrap"
  const table = document.createElement("table")
  table.className = "x-files-table"
  const caption = document.createElement("caption")
  caption.className = "x-files-caption"
  caption.textContent = "Every file of x-editor, newest first"
  const head = document.createElement("thead")
  const headRow = document.createElement("tr")
  for (const [label, className] of [
    ["Name", "x-files-col-name"],
    ["Type", "x-files-col-type"],
    ["Size", "x-files-col-size"],
    ["Date", "x-files-col-date"],
    ["Machine", "x-files-col-machine"],
    ["Actions", "x-files-col-actions"],
  ] as const) {
    const cell = document.createElement("th")
    cell.scope = "col"
    cell.className = className
    cell.textContent = label
    headRow.appendChild(cell)
  }
  head.appendChild(headRow)
  const body = document.createElement("tbody")
  table.append(caption, head, body)
  tableWrap.appendChild(table)

  const empty = document.createElement("p")
  empty.className = "x-files-empty"
  empty.textContent = "No files yet. Drag a file onto this table, or press Upload files."

  const dropHint = document.createElement("div")
  dropHint.className = "x-files-drop-hint"
  dropHint.setAttribute("aria-hidden", "true")
  dropHint.textContent = "Drop the files to upload them"

  element.append(header, note, message, tableWrap, empty, dropHint)

  // ---------------------------------------------------------------------
  // Drag and drop over the whole view
  // ---------------------------------------------------------------------
  let dragDepth = 0
  element.addEventListener("dragenter", (event) => {
    if (!hasFiles(event)) return
    event.preventDefault()
    dragDepth += 1
    element.classList.add("is-drag-over")
  })
  element.addEventListener("dragover", (event) => {
    if (!hasFiles(event)) return
    event.preventDefault()
    if (event.dataTransfer) event.dataTransfer.dropEffect = "copy"
    element.classList.add("is-drag-over")
  })
  element.addEventListener("dragleave", () => {
    dragDepth = Math.max(0, dragDepth - 1)
    if (dragDepth === 0) element.classList.remove("is-drag-over")
  })
  element.addEventListener("drop", (event) => {
    dragDepth = 0
    element.classList.remove("is-drag-over")
    const files = Array.from(event.dataTransfer?.files ?? [])
    if (files.length === 0) return
    // WHY: with no `preventDefault`, Electron and the browser open the
    // dropped file as a page.
    event.preventDefault()
    event.stopPropagation()
    options.onUpload(files)
  })

  element.addEventListener("keydown", (event) => {
    if (event.key !== "Escape" || event.defaultPrevented) return
    event.preventDefault()
    // WHY: an Escape that reaches `window` closes the find panel.
    event.stopPropagation()
    options.onBack()
  })

  // ---------------------------------------------------------------------
  // Rows, updated in place
  // ---------------------------------------------------------------------
  const rowElements = new Map<string, RowElements>()

  function buildRow(id: string): RowElements {
    const row = document.createElement("tr")
    row.className = "x-files-row"
    row.dataset["fileId"] = id
    const nameCell = document.createElement("td")
    nameCell.className = "x-files-col-name"
    const name = document.createElement("span")
    name.className = "x-files-name"
    const status = document.createElement("span")
    status.className = "x-files-row-status"
    const bar = document.createElement("progress")
    bar.className = "x-files-progress"
    bar.max = 100
    nameCell.append(name, status, bar)
    const cell = (className: string): HTMLTableCellElement => {
      const td = document.createElement("td")
      td.className = className
      return td
    }
    const type = cell("x-files-col-type")
    const size = cell("x-files-col-size")
    const date = cell("x-files-col-date")
    const machine = cell("x-files-col-machine")
    const actionsCell = cell("x-files-col-actions")
    // WHY a box in the cell: a cell with `display: flex` is no table cell,
    // and its border did not line up with the other cells of the row.
    const actions = document.createElement("div")
    actions.className = "x-files-actions"
    actionsCell.appendChild(actions)
    row.append(nameCell, type, size, date, machine, actionsCell)
    return { row, name, status, bar, type, size, date, machine, actions, actionKey: "" }
  }

  function updateRow(elements: RowElements, file: FileRow): void {
    const thisMachine = options.machine()
    const progress = options.progress(file.id)
    const own = options.isOwnUpload(file.id)
    const now = Date.now()
    const statusText = rowStatusText(file, thisMachine, progress, options.isWaiting(file.id), now)
    elements.row.dataset["state"] = file.state
    // Unit 26B-fix, F11: an upload of another machine with no progress for
    // 15 minutes shows its status in the warning colour.
    elements.row.dataset["stalled"] = String(isStalledUpload(file, thisMachine, now))
    elements.name.textContent = file.name
    elements.name.title = file.name
    elements.status.textContent = statusText ?? ""
    elements.status.hidden = statusText === null
    const showBar = file.state === "uploading" && own
    elements.bar.hidden = !showBar
    if (showBar) {
      const percent = progress ? progressPercent(progress) : 0
      elements.bar.value = percent
      elements.bar.setAttribute("aria-label", `Upload of ${file.name}, ${percent}%`)
    }
    elements.type.textContent = fileTypeLabel(file.mimeType, file.name)
    elements.size.textContent = formatFileSize(file.size)
    elements.date.textContent = formatUploadDate(file.uploadedAt)
    elements.machine.textContent = file.machine
    const actions = rowActions(file, thisMachine, own)
    const key = actions.join(",") + "|" + file.name
    if (key === elements.actionKey) return
    elements.actionKey = key
    const hadFocus = elements.actions.contains(document.activeElement)
    const buttons = actions.map((action) => {
      const button = document.createElement("button")
      button.type = "button"
      button.className = `x-files-button x-files-action x-files-action-${action}`
      button.textContent = ACTION_LABELS[action]
      button.setAttribute("aria-label", ACTION_DESCRIPTIONS[action](file.name))
      button.dataset["action"] = action
      button.addEventListener("click", (event) => {
        const current = options.rows().find((candidate) => candidate.id === file.id)
        // WHY `detail === 0`: a click that the keyboard made has no count.
        if (current) options.onAction(action, current, event.detail === 0)
      })
      return button
    })
    elements.actions.replaceChildren(...buttons)
    if (hadFocus) buttons[0]?.focus()
  }

  function render(): void {
    const rows = options.rows()
    const seen = new Set<string>()
    const ordered: HTMLTableRowElement[] = []
    for (const file of rows) {
      seen.add(file.id)
      let elements = rowElements.get(file.id)
      if (!elements) {
        elements = buildRow(file.id)
        rowElements.set(file.id, elements)
      }
      updateRow(elements, file)
      ordered.push(elements.row)
    }
    for (const [id, elements] of rowElements) {
      if (seen.has(id)) continue
      elements.row.remove()
      rowElements.delete(id)
    }
    // WHY a compare first: a move takes the focus from a button in the row.
    const current = Array.from(body.children)
    const sameOrder = current.length === ordered.length && current.every((row, index) => row === ordered[index])
    if (!sameOrder) body.replaceChildren(...ordered)
    table.hidden = rows.length === 0
    empty.hidden = rows.length > 0
    element.dataset["count"] = String(rows.length)
  }

  function clearMessage(): void {
    messageText.textContent = ""
    settingsButton.hidden = true
    message.hidden = true
  }

  return {
    element,
    render,
    showMessage(text, messageOptions = {}) {
      messageText.textContent = text
      settingsButton.hidden = !messageOptions.settingsButton
      message.hidden = false
    },
    clearMessage,
    focusHeading() {
      heading.focus()
    },
    focusRow(id) {
      rowElements.get(id)?.actions.querySelector<HTMLButtonElement>("button")?.focus()
    },
    chooseFiles() {
      picker.click()
    },
  }
}
