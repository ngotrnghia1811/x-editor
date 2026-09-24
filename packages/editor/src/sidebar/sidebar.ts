import type { DocumentIndexClient, DocumentSummary } from "../documents/document-index"
import { formatRelativeTime } from "../documents/relative-time"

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

export interface SidebarOptions {
  root: HTMLElement
  documentIndex: DocumentIndexClient
  onOpen: (id: string) => void
  onDelete: (id: string) => void
}

export interface Sidebar {
  element: HTMLElement
  setCurrent(id: string): void
  // The same action as the collapse button. The command palette (round
  // 19, I1) calls this.
  toggleCollapsed(): void
  destroy(): void
}

// Section 2.3 of the brief: the left sidebar listing every document from
// the index, newest first, with New, Rename, and Delete controls and a
// collapse toggle. This module only renders and forwards user intent.
// `main.ts` owns what happens next: `onOpen` runs the actual document
// switch (`workspace/document-session.ts`), and `onDelete` runs the
// switch-away-if-needed-then-delete sequence section 2.4 and section 2.5
// require.
export function createSidebar(options: SidebarOptions): Sidebar {
  const { root, documentIndex, onOpen, onDelete } = options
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

  header.append(collapseButton, newButton)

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

  root.append(header, list)

  let currentId: string | null = null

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

  function renderRow(summary: DocumentSummary): HTMLLIElement {
    const item = document.createElement("li")
    item.className = "x-sidebar-item"
    if (summary.id === currentId) item.classList.add("is-current")

    const titleButton = document.createElement("button")
    titleButton.type = "button"
    titleButton.className = "x-sidebar-item-title"
    titleButton.textContent = summary.title
    titleButton.title = summary.title
    titleButton.addEventListener("click", () => onOpen(summary.id))

    const time = document.createElement("span")
    time.className = "x-sidebar-item-time"
    time.textContent = formatRelativeTime(summary.updatedAt)

    const renameButton = document.createElement("button")
    renameButton.type = "button"
    renameButton.className = "x-sidebar-item-action"
    renameButton.textContent = "Rename"
    renameButton.setAttribute("aria-label", `Rename ${summary.title}`)
    renameButton.addEventListener("click", (event) => {
      event.stopPropagation()
      // Section 2.3: "Use inline editing or a prompt. Keep it simple."
      const nextTitle = window.prompt("Rename document", summary.title)
      if (nextTitle === null) return
      documentIndex.renameDocument(summary.id, nextTitle)
    })

    const deleteButton = document.createElement("button")
    deleteButton.type = "button"
    deleteButton.className = "x-sidebar-item-action x-sidebar-item-delete"
    deleteButton.textContent = "Delete"
    deleteButton.setAttribute("aria-label", `Delete ${summary.title}`)
    deleteButton.addEventListener("click", (event) => {
      event.stopPropagation()
      // Section 2.3: "Ask for confirmation first, because deletion is
      // irreversible."
      const confirmed = window.confirm(`Delete "${summary.title}"? This cannot be undone.`)
      if (!confirmed) return
      onDelete(summary.id)
    })

    item.append(titleButton, time, renameButton, deleteButton)
    return item
  }

  function render(): void {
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

    destroy(): void {
      unsubscribe()
    },
  }
}
