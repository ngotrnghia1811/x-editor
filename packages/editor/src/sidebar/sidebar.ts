import type { DocumentIndexClient, DocumentSummary } from "../documents/document-index"
import { formatRelativeTime } from "../documents/relative-time"
import { createInlineEditSession, inlineEditBlurAction, inlineEditKeyAction, resolveRenameTitle } from "../editor/inline-edit-logic"

const COLLAPSE_STORAGE_KEY = "x-editor.sidebar-collapsed"

// A browser in private mode can throw on `localStorage` access. The
// collapsed state is a visual convenience, not a correctness requirement,
// so a blocked storage API only means the sidebar always opens expanded,
// never a crash.
function readCollapsed(): boolean {
  try {
    return window.localStorage.getItem(COLLAPSE_STORAGE_KEY) === "1"
  } catch {
    return false
  }
}

function writeCollapsed(collapsed: boolean): void {
  try {
    if (collapsed) window.localStorage.setItem(COLLAPSE_STORAGE_KEY, "1")
    else window.localStorage.removeItem(COLLAPSE_STORAGE_KEY)
  } catch {
    // See `readCollapsed` above: a blocked storage API must not crash.
  }
}

export interface SidebarDeleteRequest {
  // `true` when the keyboard pressed the Delete button. `main.ts` then moves
  // the focus to the Undo button, because the focused row leaves the list.
  byKeyboard: boolean
}

export interface SidebarOptions {
  root: HTMLElement
  documentIndex: DocumentIndexClient
  onOpen: (id: string) => void
  onDelete: (id: string, request: SidebarDeleteRequest) => void
  // Unit 24B, S2: opens the Trash dialog (`trash/trash-panel.ts`).
  onOpenTrash: () => void
  // Unit 26A: opens the Settings dialog (`settings/settings-dialog.ts`).
  onOpenSettings: () => void
  // Unit 26A: the key of Settings for this machine, for example "Cmd+,",
  // for the tooltip of the gear button.
  settingsShortcutText: string
  // Unit 26B: the pinned "Files" row opens the Files table (`main.ts`).
  onOpenFiles: () => void
  // Unit 27A: the "Search and commands" row opens the one list of `Mod-p`.
  onOpenPalette: () => void
  // The key of that list for this machine, for example "Cmd+P".
  paletteShortcutText: string
}

export interface Sidebar {
  element: HTMLElement
  setCurrent(id: string): void
  // The same action as the collapse button. The command palette (round
  // 19, I1) calls this.
  toggleCollapsed(): void
  // Round 22: puts focus on the title button of one row, for example after
  // the undo of a delete restored that row.
  focusDocument(id: string): void
  // Unit 26B: marks the "Files" row as the open view, and shows the count
  // of files on it.
  setFilesView(active: boolean): void
  setFilesCount(count: number): void
  focusFilesRow(): void
  destroy(): void
}

// Section 2.3 of the brief: the left sidebar listing every document from
// the index, newest first, with New, Rename, and Delete controls and a
// collapse toggle. Unit 24A, O2 adds Pin and Unpin, and the pinned
// documents come first (`listDocuments`). This module only renders and forwards user intent.
// `main.ts` owns what happens next: `onOpen` runs the actual document
// switch (`workspace/document-session.ts`), and `onDelete` runs the
// switch-away-if-needed-then-delete sequence section 2.4 and section 2.5
// require.
export function createSidebar(options: SidebarOptions): Sidebar {
  const { root, documentIndex, onOpen, onDelete, onOpenTrash, onOpenSettings, onOpenFiles } = options
  root.classList.add("x-sidebar")

  const header = document.createElement("div")
  header.className = "x-sidebar-header"

  const collapseButton = document.createElement("button")
  collapseButton.type = "button"
  collapseButton.className = "x-sidebar-collapse-button"
  collapseButton.setAttribute("aria-label", "Collapse or expand the document list")
  collapseButton.textContent = "\u2630"

  const newButton = document.createElement("button")
  newButton.type = "button"
  newButton.className = "x-sidebar-new-button"
  newButton.textContent = "New document"

  // Unit 24B, S2: the hub trash. WHY in the sidebar header: the sidebar is
  // where a document is deleted, so the way back sits next to it.
  const trashButton = document.createElement("button")
  trashButton.type = "button"
  trashButton.className = "x-sidebar-trash-button"
  trashButton.textContent = "Trash"
  trashButton.setAttribute("aria-haspopup", "dialog")
  trashButton.addEventListener("click", () => onOpenTrash())

  // Unit 26A: the gear opens Settings. The accessible name is "Settings",
  // and the tooltip names the key. WHY U+FE0E after the gear: it asks for
  // the text form of the sign, not a coloured emoji.
  const settingsButton = document.createElement("button")
  settingsButton.type = "button"
  settingsButton.className = "x-sidebar-settings-button"
  settingsButton.textContent = "\u2699\uFE0E"
  settingsButton.setAttribute("aria-label", "Settings")
  settingsButton.title = `Settings (${options.settingsShortcutText})`
  settingsButton.setAttribute("aria-haspopup", "dialog")
  settingsButton.addEventListener("click", () => onOpenSettings())

  header.append(collapseButton, newButton, trashButton, settingsButton)

  const list = document.createElement("ul")
  list.className = "x-sidebar-list"
  list.id = "x-sidebar-document-list"
  list.setAttribute("aria-label", "Documents")

  // Round 19, A5: this button shows and hides the list, so it is a
  // disclosure button. `aria-expanded` tells a screen reader user whether
  // the list is open now, and `aria-controls` names the list it opens.
  // `aria-pressed` described a toggle that switches a setting, which this
  // button is not.
  collapseButton.setAttribute("aria-controls", list.id)

  // Unit 26B: one pinned "Files" row above the documents. It opens the one
  // Files table of every file. WHY a button and not a list item: it is not
  // a document, and it has no Pin, Rename, or Delete.
  const filesRow = document.createElement("button")
  filesRow.type = "button"
  filesRow.className = "x-sidebar-files-row"
  const filesLabel = document.createElement("span")
  filesLabel.className = "x-sidebar-files-label"
  filesLabel.textContent = "Files"
  const filesCount = document.createElement("span")
  filesCount.className = "x-sidebar-files-count"
  filesRow.append(filesLabel, filesCount)
  filesRow.addEventListener("click", () => onOpenFiles())

  // Unit 27A: a visible way to the command palette. WHY a row and not a
  // header button: the header has no room left at the default width, and
  // the iPad web app needs a target for a finger, because iPadOS can keep
  // a Cmd key for itself. The row looks like the Files row, with the key on
  // the right, so a keyboard user learns it.
  const paletteRow = document.createElement("button")
  paletteRow.type = "button"
  paletteRow.className = "x-sidebar-palette-row"
  paletteRow.setAttribute("aria-haspopup", "dialog")
  paletteRow.title = `Search and commands (${options.paletteShortcutText})`
  const paletteIcon = document.createElementNS("http://www.w3.org/2000/svg", "svg")
  paletteIcon.setAttribute("class", "x-sidebar-palette-icon")
  paletteIcon.setAttribute("viewBox", "0 0 16 16")
  paletteIcon.setAttribute("aria-hidden", "true")
  paletteIcon.innerHTML = '<circle cx="6.5" cy="6.5" r="4.5" fill="none" stroke="currentColor" stroke-width="1.6"/><line x1="10" y1="10" x2="14.5" y2="14.5" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/>'
  const paletteLabel = document.createElement("span")
  paletteLabel.className = "x-sidebar-palette-label"
  paletteLabel.textContent = "Search and commands"
  const paletteKey = document.createElement("span")
  paletteKey.className = "x-sidebar-palette-key"
  paletteKey.textContent = options.paletteShortcutText
  paletteRow.append(paletteIcon, paletteLabel, paletteKey)
  paletteRow.addEventListener("click", () => options.onOpenPalette())

  root.append(header, paletteRow, filesRow, list)

  let currentId: string | null = null
  // Round 20, C1 item 1: the row that shows the inline rename field now.
  let renamingId: string | null = null

  function applyCollapsed(collapsed: boolean): void {
    root.classList.toggle("is-collapsed", collapsed)
    collapseButton.setAttribute("aria-expanded", String(!collapsed))
  }

  let collapsed = readCollapsed()
  applyCollapsed(collapsed)

  function toggleCollapsed(): void {
    collapsed = !collapsed
    applyCollapsed(collapsed)
    writeCollapsed(collapsed)
  }

  collapseButton.addEventListener("click", toggleCollapsed)

  newButton.addEventListener("click", () => {
    const id = documentIndex.createDocument()
    onOpen(id)
  })

  // Puts focus on one button of one row, after a render built the row
  // again. Keyboard users stay where the action started.
  function focusRowButton(id: string, selector: string): void {
    for (const row of Array.from(list.children)) {
      if (row instanceof HTMLElement && row.dataset["documentId"] === id) {
        row.querySelector<HTMLButtonElement>(selector)?.focus()
        return
      }
    }
  }

  function focusRenameButton(id: string): void {
    focusRowButton(id, ".x-sidebar-item-rename")
  }

  // Round 20, C1 item 1: the Electron renderer has no `window.prompt`, so
  // the rename edits the title in place. An input takes the place of the
  // title button. Enter or a blur saves the new title. Escape, or an empty
  // title, keeps the old one. `resolveRenameTitle` holds the save rules.
  function startRename(summary: DocumentSummary, titleButton: HTMLButtonElement): void {
    const input = document.createElement("input")
    input.type = "text"
    input.className = "x-sidebar-rename-input"
    input.value = summary.title
    input.setAttribute("aria-label", `New title for ${summary.title}`)

    let focusRowAfter = false
    // A press outside the field means that a blur after it is a click
    // elsewhere, which saves the title.
    let pointerDownOutside = false
    const onPointerDown = (event: PointerEvent): void => {
      if (event.target !== input) pointerDownOutside = true
    }
    document.addEventListener("pointerdown", onPointerDown, true)
    const session = createInlineEditSession<string>({
      onCommit: (draft) => {
        document.removeEventListener("pointerdown", onPointerDown, true)
        const title = resolveRenameTitle(summary.title, draft)
        renamingId = null
        if (title !== null) documentIndex.renameDocument(summary.id, title)
        render()
        if (focusRowAfter) focusRenameButton(summary.id)
      },
      onCancel: () => {
        document.removeEventListener("pointerdown", onPointerDown, true)
        renamingId = null
        render()
        if (focusRowAfter) focusRenameButton(summary.id)
      },
    })

    input.addEventListener("keydown", (event) => {
      const action = inlineEditKeyAction(event.key, event.isComposing)
      if (action === null) return
      event.preventDefault()
      // WHY: an Escape that reaches `window` closes the find panel
      // (`find-replace-panel.ts`).
      event.stopPropagation()
      focusRowAfter = true
      if (action === "submit") session.commit(input.value)
      else session.cancel()
    })
    // A click elsewhere saves the title, and leaves focus where it went.
    // `inlineEditBlurAction` holds the rules for the other blurs.
    input.addEventListener("blur", (event) => {
      const action = inlineEditBlurAction({
        focusMovedToElement: event.relatedTarget !== null,
        pointerDownOutside,
        documentHasFocus: document.hasFocus(),
      })
      if (action === "commit") session.commit(input.value)
      // WHY a task and not at once: after the blur, Chromium can move the
      // focus on to the first button of the page by itself. The field takes
      // the focus back after that move. A click in the meantime wins.
      if (action === "refocus") {
        window.setTimeout(() => {
          if (!session.isSettled() && input.isConnected && !pointerDownOutside) input.focus()
        }, 0)
      }
    })

    renamingId = summary.id
    titleButton.replaceWith(input)
    input.focus()
    input.select()
  }

  function renderRow(summary: DocumentSummary): HTMLLIElement {
    const item = document.createElement("li")
    item.className = "x-sidebar-item"
    item.dataset["documentId"] = summary.id
    if (summary.id === currentId) item.classList.add("is-current")
    if (summary.pinned) item.classList.add("is-pinned")

    const titleButton = document.createElement("button")
    titleButton.type = "button"
    titleButton.className = "x-sidebar-item-title"
    titleButton.textContent = summary.title
    titleButton.title = summary.title
    titleButton.addEventListener("click", () => onOpen(summary.id))

    const time = document.createElement("span")
    time.className = "x-sidebar-item-time"
    time.textContent = formatRelativeTime(summary.updatedAt)

    // Unit 24A, O2: a pinned document stays at the top of the list. The
    // index change renders the list again, and the focus stays on this
    // button of the same row, which now reads the other action.
    const pinButton = document.createElement("button")
    pinButton.type = "button"
    pinButton.className = "x-sidebar-item-action x-sidebar-item-pin"
    pinButton.textContent = summary.pinned ? "Unpin" : "Pin"
    pinButton.setAttribute("aria-label", `${summary.pinned ? "Unpin" : "Pin"} ${summary.title}`)
    pinButton.addEventListener("click", (event) => {
      event.stopPropagation()
      if (renamingId !== null) return
      documentIndex.setDocumentPinned(summary.id, !summary.pinned)
      focusRowButton(summary.id, ".x-sidebar-item-pin")
    })

    const renameButton = document.createElement("button")
    renameButton.type = "button"
    renameButton.className = "x-sidebar-item-action x-sidebar-item-rename"
    renameButton.textContent = "Rename"
    renameButton.setAttribute("aria-label", `Rename ${summary.title}`)
    renameButton.addEventListener("click", (event) => {
      event.stopPropagation()
      // Section 2.3: "Use inline editing or a prompt. Keep it simple."
      if (renamingId !== null) return
      startRename(summary, titleButton)
    })

    const deleteButton = document.createElement("button")
    deleteButton.type = "button"
    deleteButton.className = "x-sidebar-item-action x-sidebar-item-delete"
    deleteButton.textContent = "Delete"
    deleteButton.setAttribute("aria-label", `Delete ${summary.title}`)
    deleteButton.addEventListener("click", (event) => {
      event.stopPropagation()
      // Round 22: the delete runs at once, with no confirmation. A toast
      // offers Undo instead (`main.ts`). WHY `detail === 0`: a click that
      // the keyboard made (Enter or Space) has no click count.
      onDelete(summary.id, { byKeyboard: event.detail === 0 })
    })

    item.append(titleButton, time, pinButton, renameButton, deleteButton)
    return item
  }

  function render(): void {
    // WHY no render during a rename: a render builds every row again, and
    // that removes the rename field with the text typed so far. A sync
    // update from another machine, or the 5-second title update, can
    // arrive in the middle of a rename. The rename renders once it ends.
    if (renamingId !== null) return
    const rows = documentIndex.list().map(renderRow)
    list.replaceChildren(...rows)
  }

  const unsubscribe = documentIndex.subscribe(render)
  render()

  return {
    element: root,

    setCurrent(id: string): void {
      currentId = id
      render()
    },

    toggleCollapsed,

    focusDocument(id: string): void {
      render()
      for (const row of Array.from(list.children)) {
        if (row instanceof HTMLElement && row.dataset["documentId"] === id) {
          row.querySelector<HTMLButtonElement>(".x-sidebar-item-title")?.focus()
          return
        }
      }
    },

    setFilesView(active: boolean): void {
      root.classList.toggle("is-files-view", active)
      if (active) filesRow.setAttribute("aria-current", "page")
      else filesRow.removeAttribute("aria-current")
    },

    setFilesCount(count: number): void {
      filesCount.textContent = String(count)
      filesRow.setAttribute("aria-label", `Files, ${count} ${count === 1 ? "file" : "files"}`)
    },

    focusFilesRow(): void {
      filesRow.focus()
    },

    destroy(): void {
      unsubscribe()
    },
  }
}
