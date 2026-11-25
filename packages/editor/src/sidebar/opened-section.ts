import { anchorOfContextMenu, bindLongPress, buttonRect, type RowMenu } from "./row-menu"
import { openedMenuItems, pointRect, type OpenedMenuAction, type Rect } from "./row-menu-logic"

// Unit 35B: the sidebar section "Opened" (Q-A 14.7). It lists the Markdown
// files that you opened from Finder, on this Mac only. A row opens the text
// of its file. Its menu has Show in Finder and Close. A drag of a row onto a
// group, or onto Ungrouped, makes a synced document that keeps its link to
// the file (`sidebar.ts` binds the drop, `opened/opened-convert.ts` runs it).
// The section never shows a path, and Close never deletes the file.

// The type of the drag data of an Opened row. A custom type, so a drop of
// text or of a file from outside the page does nothing.
export const OPENED_DRAG_TYPE = "application/x-x-editor-opened"

export interface OpenedRow {
  id: string
  name: string
  // Why x-editor does not write the file, or null.
  message: string | null
}

export type OpenedDropTarget = { kind: "group"; groupId: string } | { kind: "ungrouped" }

export interface OpenedSidebarOptions {
  rows(): readonly OpenedRow[]
  subscribe(listener: () => void): () => void
  onOpen(id: string): void
  // Removes the row from the list. The file stays on disk.
  onClose(id: string): void
  onReveal(id: string): void
  // The label of "Show in Finder" for this system, or null for none.
  revealLabel: string | null
  onDrop(id: string, target: OpenedDropTarget): void
}

export interface OpenedSectionHost {
  // The one menu of the sidebar.
  rowMenu: RowMenu
  // The "..." button of the sidebar, so a second press closes its menu.
  menuButton(className: string, label: string, open: (button: HTMLButtonElement) => void): HTMLButtonElement
}

export interface OpenedSection {
  element: HTMLElement
  // The id of the row that is open now, or null.
  setCurrent(id: string | null): void
  focusRow(id: string): void
  destroy(): void
}

export function createOpenedSection(options: OpenedSidebarOptions, host: OpenedSectionHost): OpenedSection {
  const element = document.createElement("section")
  element.className = "x-sidebar-opened"
  element.setAttribute("aria-label", "Opened files")

  const head = document.createElement("div")
  head.className = "x-sidebar-section-header"
  const title = document.createElement("span")
  title.className = "x-sidebar-section-title"
  title.setAttribute("role", "heading")
  title.setAttribute("aria-level", "2")
  title.textContent = "Opened"
  title.title = "Files that you opened from Finder. They stay on this Mac."
  const count = document.createElement("span")
  count.className = "x-sidebar-section-count"
  count.setAttribute("aria-hidden", "true")
  head.append(title, count)

  const rows = document.createElement("ul")
  rows.className = "x-sidebar-section-list"
  rows.setAttribute("aria-label", "Opened")
  element.append(head, rows)

  let currentId: string | null = null
  // The row of the open menu, so a render can give the menu its new button.
  let menuId: string | null = null

  function rowElement(id: string): HTMLElement | null {
    for (const row of Array.from(rows.querySelectorAll<HTMLElement>(".x-opened-item"))) {
      if (row.dataset["openedId"] === id) return row
    }
    return null
  }

  function menuButtonOf(id: string): HTMLElement | null {
    return rowElement(id)?.querySelector<HTMLElement>(".x-sidebar-item-menu") ?? null
  }

  function openMenu(row: OpenedRow, anchor: Rect, opener: HTMLElement | null): void {
    menuId = row.id
    host.rowMenu.open({
      label: `Actions for ${row.name}`,
      items: openedMenuItems(options.revealLabel),
      currentColor: null,
      anchor,
      opener,
      onAction: (action) => {
        if ((action as OpenedMenuAction) === "close") options.onClose(row.id)
        else options.onReveal(row.id)
      },
      onColor: () => undefined,
      onClose: (reason) => {
        if (menuId === row.id) menuId = null
        if (reason === "escape") menuButtonOf(row.id)?.focus()
      },
    })
  }

  function renderRow(row: OpenedRow): HTMLLIElement {
    const item = document.createElement("li")
    item.className = "x-sidebar-item x-opened-item"
    item.dataset["openedId"] = row.id
    if (row.id === currentId) item.classList.add("is-current")
    if (row.message !== null) item.classList.add("has-message")

    // A row can be dragged onto a group section.
    item.draggable = true
    item.addEventListener("dragstart", (event) => {
      if (!event.dataTransfer) {
        event.preventDefault()
        return
      }
      event.dataTransfer.setData(OPENED_DRAG_TYPE, row.id)
      event.dataTransfer.effectAllowed = "move"
      item.classList.add("is-dragging")
    })
    item.addEventListener("dragend", () => item.classList.remove("is-dragging"))

    const titleButton = document.createElement("button")
    titleButton.type = "button"
    titleButton.className = "x-sidebar-item-title"
    titleButton.textContent = row.name
    titleButton.title = row.name
    titleButton.addEventListener("click", () => options.onOpen(row.id))

    const moreButton = host.menuButton("x-sidebar-item-menu", `Actions for ${row.name}`, (button) => openMenu(row, buttonRect(button), button))
    item.addEventListener("contextmenu", (event) => {
      event.preventDefault()
      openMenu(row, anchorOfContextMenu(event, moreButton), moreButton)
    })
    bindLongPress(item, {
      allowed: (event) => !(event.target instanceof Element && event.target.closest(".x-sidebar-item-menu") !== null),
      onLongPress: (point) => openMenu(row, pointRect(point.x, point.y), moreButton),
    })

    item.append(titleButton, moreButton)
    if (row.message !== null) {
      // WHY a line of its own: the message is a sentence. It would cut the
      // file name on a narrow sidebar if it shared the line.
      const message = document.createElement("span")
      message.className = "x-opened-message"
      message.setAttribute("role", "status")
      message.textContent = row.message
      message.title = row.message
      item.append(message)
    }
    return item
  }

  function render(): void {
    const list = options.rows()
    element.hidden = list.length === 0
    count.textContent = String(list.length)
    rows.replaceChildren(...list.map(renderRow))
    if (menuId !== null && host.rowMenu.isOpen()) host.rowMenu.retarget(menuButtonOf(menuId))
  }

  const unsubscribe = options.subscribe(render)
  render()

  return {
    element,
    setCurrent(id): void {
      if (currentId === id) return
      currentId = id
      render()
    },
    focusRow(id): void {
      rowElement(id)?.querySelector<HTMLElement>(".x-sidebar-item-title")?.focus()
    },
    destroy(): void {
      unsubscribe()
    },
  }
}
