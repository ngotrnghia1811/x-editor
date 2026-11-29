import type { DocumentIndexClient, DocumentSummary } from "../documents/document-index"
import { placeKeys } from "../documents/order-key"
import { formatRelativeTime } from "../documents/relative-time"
import { isVirtualSectionKey, type VirtualSectionKey } from "../documents/section-order"
import { createInlineEditSession, inlineEditBlurAction, inlineEditKeyAction, resolveRenameTitle } from "../editor/inline-edit-logic"
import type { ColorName } from "../markdown/color-logic"
import { applySortAction, parseSortChoice, serializeSortChoice, SORT_CUSTOM_MESSAGE, SORT_STORAGE_KEY, sortButtonLabel, sortMenuItems, type SortChoice, type SortMenuAction } from "./list-sort"
import { createOpenedSection, OPENED_DRAG_TYPE, type OpenedSection, type OpenedSidebarOptions } from "./opened-section"
import { createIconPicker } from "./icon-picker"
import { railItems } from "./item-icon-logic"
import { anchorOfContextMenu, bindLongPress, buttonRect, createRowMenu } from "./row-menu"
import {
  documentMenuItems,
  groupMenuItems,
  pointRect,
  sectionMenuItems,
  tintOf,
  type DocumentMenuAction,
  type GroupMenuAction,
  type Rect,
  type SectionMenuAction,
} from "./row-menu-logic"
import { bindPointerDrag, type DragSource } from "./sidebar-drag"
import { rowDropAim, type DropSection, type PointerOver, type RowDropAim } from "./sidebar-drop"
import { rowIconElement, sectionIconElement, sortIconElement } from "./sidebar-icons"
import {
  COLLAPSED_SECTIONS_STORAGE_KEY,
  dropPlaceAt,
  groupDropIndex,
  groupKey,
  moveEffects,
  parseCollapsedSections,
  sectionIcon,
  serializeCollapsedSections,
  sidebarLayout,
  TEMPLATES_KEY,
  type MoveTarget,
  type SidebarLayout,
  type SidebarSection,
} from "./sidebar-sections"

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

// Unit 27D: the collapsed group sections of this machine
// (`sidebar-sections.ts`). The same rule as above for a blocked storage.
function readCollapsedSections(): Set<string> {
  try {
    return parseCollapsedSections(window.localStorage.getItem(COLLAPSED_SECTIONS_STORAGE_KEY))
  } catch {
    return new Set()
  }
}

function writeCollapsedSections(value: string): void {
  try {
    window.localStorage.setItem(COLLAPSED_SECTIONS_STORAGE_KEY, value)
  } catch {
    // A blocked storage API must not crash.
  }
}

// Unit 38B: the sort of the list on this machine (`list-sort.ts`). The same
// rule as above for a blocked storage.
function readSort(): SortChoice {
  try {
    return parseSortChoice(window.localStorage.getItem(SORT_STORAGE_KEY))
  } catch {
    return parseSortChoice(null)
  }
}

function writeSort(choice: SortChoice): void {
  try {
    window.localStorage.setItem(SORT_STORAGE_KEY, serializeSortChoice(choice))
  } catch {
    // A blocked storage API must not crash.
  }
}

// Unit 38B: how long the message "Sort: Custom" shows.
const SORT_STATUS_MS = 4000

// The row buttons that `focusRowAction` can focus. Unit 34B: the actions of
// a row (Pin, Template, Rename, Move, Delete) moved into the menu of the
// "..." button, so the row has two buttons, the title and the menu.
export type SidebarRowAction = "menu" | "title"

const ROW_ACTION_SELECTORS: Record<SidebarRowAction, string> = {
  menu: ".x-sidebar-item-menu",
  title: ".x-sidebar-item-title",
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
  // Unit 27D, W2: the "Move to group" item of the menu of a row. `main.ts`
  // opens the picker of the places, and puts the focus back on the "..."
  // button of the row when it closes.
  onMoveDocument: (id: string) => void
  // Unit 38F (Q-A 34.4 c): the "Open in split view" item of the menu of a row.
  // `main.ts` picks the layout and the pane (`openInSplitTarget`) and opens
  // the file there.
  onOpenInSplit: (id: string) => void
  // Unit 28A: the delete button of a group header, and Unit 34B: the Delete
  // item of the group menu. `main.ts` asks first
  // (`workspace/confirm-dialog.ts`), then sends the documents of the group
  // to the Trash and deletes the group, and calls `focusAfterGroupDelete`, or
  // puts the focus back on `opener`.
  onDeleteGroup: (group: { id: string; name: string; index: number }, opener: HTMLElement) => void
  // Unit 34C-1: "Show in Finder" of the row menu. Only the desktop app gives
  // it, with the label of the system. With no value the item does not show.
  reveal?: { label: string; run: (target: { kind: "document" | "group"; id: string }) => void }
  // Unit 35B: the section "Opened" of the desktop app (`opened-section.ts`).
  // With no value the section does not exist.
  opened?: OpenedSidebarOptions
}

export interface Sidebar {
  element: HTMLElement
  // Null when an Opened row is the open one (Unit 35B).
  setCurrent(id: string | null): void
  // Unit 35B: marks the open row of the Opened section, or none.
  setCurrentOpened(id: string | null): void
  focusOpenedRow(id: string): void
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
  // Unit 27D, W2: puts focus on one button of one row, after a render.
  focusRowAction(id: string, action: SidebarRowAction): void
  // Unit 27D: the collapse of the custom groups and of Templates.
  collapseAllGroups(): void
  expandAllGroups(): void
  // Unit 27D: moves a document, with the rules of `moveEffects`.
  moveDocument(id: string, target: MoveTarget): boolean
  // Unit 38F: opens the icon picker of one document. The palette command
  // "Choose an icon for this document" calls this.
  chooseIcon(id: string): void
  // Unit 28A: after a group delete from the header, the focus goes to the
  // group that took the place `index`, or to "New group".
  focusAfterGroupDelete(index: number): void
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

  // Unit 27D, W2: the list holds one section for each group
  // (`sidebar-sections.ts`), each with its own `ul`. With no group and no
  // template, it holds one `ul` with no header, as before.
  const list = document.createElement("div")
  list.className = "x-sidebar-list"
  list.id = "x-sidebar-document-list"
  list.setAttribute("role", "group")
  list.setAttribute("aria-label", "Documents")

  // Unit 27D: below the sections, the button that adds a group.
  const newGroupButton = document.createElement("button")
  newGroupButton.type = "button"
  newGroupButton.className = "x-sidebar-new-group"
  newGroupButton.textContent = "New group"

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

  // Unit 38B (Q-A 31.7): the sort button above the list, as in x-pdf. The
  // status line says "Sort: Custom" after a drag switched the sort.
  const listBar = document.createElement("div")
  listBar.className = "x-sidebar-list-bar"
  const sortButton = document.createElement("button")
  sortButton.type = "button"
  sortButton.className = "x-sidebar-sort-button"
  sortButton.setAttribute("aria-haspopup", "menu")
  sortButton.setAttribute("aria-expanded", "false")
  const sortLabel = document.createElement("span")
  sortLabel.className = "x-sidebar-sort-label"
  sortButton.append(sortIconElement(), sortLabel)
  const sortStatus = document.createElement("span")
  sortStatus.className = "x-sidebar-sort-status"
  sortStatus.setAttribute("role", "status")
  listBar.append(sortButton, sortStatus)

  // Unit 38F (Q-A 34.4 d): the icon rail. A strip of one icon for each file
  // that shows when the sidebar is closed. CSS hides it when the sidebar is
  // open. `renderRail` fills it after every render.
  const rail = document.createElement("div")
  rail.className = "x-sidebar-rail"
  rail.setAttribute("role", "group")
  rail.setAttribute("aria-label", "Documents")

  root.append(header, rail, paletteRow, filesRow, listBar, list, newGroupButton)

  let currentId: string | null = null
  // Round 20, C1 item 1: the row that shows the inline rename field now.
  // Unit 27D: or the group, as "group:<id>".
  let renamingId: string | null = null
  // Unit 27D: the section keys that are collapsed on this machine.
  const collapsedSections = readCollapsedSections()
  // Unit 34B: the one menu of the sidebar (`row-menu.ts`).
  const rowMenu = createRowMenu()
  // Unit 38F: the emoji picker of "Choose icon" (`icon-picker.ts`).
  const iconPicker = createIconPicker()
  // Unit 38B: the sort of this machine, and the layout of the last render.
  // The moves of the sections and the drops read the layout, so they count
  // the sections and the rows that show.
  let sort = readSort()
  let lastLayout: SidebarLayout | null = null
  let statusTimer: number | null = null

  function showSortLabel(): void {
    const label = sortButtonLabel(sort)
    sortLabel.textContent = label
    sortButton.setAttribute("aria-label", label)
    sortButton.title = label
  }
  showSortLabel()

  function setSort(choice: SortChoice): void {
    sort = choice
    writeSort(choice)
    showSortLabel()
    render()
  }

  function announce(text: string): void {
    sortStatus.textContent = text
    if (statusTimer !== null) window.clearTimeout(statusTimer)
    statusTimer = window.setTimeout(() => {
      statusTimer = null
      sortStatus.textContent = ""
    }, SORT_STATUS_MS)
  }

  function applyCollapsed(collapsed: boolean): void {
    root.classList.toggle("is-collapsed", collapsed)
    collapseButton.setAttribute("aria-expanded", String(!collapsed))
    // Unit 38F: the rail has buttons only while the sidebar is closed.
    renderRail()
  }

  let collapsed = readCollapsed()
  applyCollapsed(collapsed)

  function toggleCollapsed(): void {
    collapsed = !collapsed
    applyCollapsed(collapsed)
    writeCollapsed(collapsed)
  }

  collapseButton.addEventListener("click", toggleCollapsed)

  // Unit 27D: a new document goes to the Ungrouped list. WHY not into the
  // group of the open document: a new document then shows in one known
  // place, also when that group is collapsed. "Move" puts it in a group.
  newButton.addEventListener("click", () => {
    const id = documentIndex.createDocument()
    onOpen(id)
  })

  function rowElement(id: string): HTMLElement | null {
    for (const row of Array.from(list.querySelectorAll<HTMLElement>(".x-sidebar-item"))) {
      if (row.dataset["documentId"] === id) return row
    }
    return null
  }

  // Puts focus on one button of one row, after a render built the row
  // again. Keyboard users stay where the action started.
  function focusRowButton(id: string, selector: string): void {
    rowElement(id)?.querySelector<HTMLButtonElement>(selector)?.focus()
  }

  // Unit 34B: after a rename, the focus goes to the "..." button of the row,
  // the button that opened the menu with the Rename item.
  function focusRenameButton(id: string): void {
    focusRowButton(id, ".x-sidebar-item-menu")
  }

  function sectionElement(key: string): HTMLElement | null {
    for (const section of Array.from(list.querySelectorAll<HTMLElement>(".x-sidebar-section"))) {
      if (section.dataset["sectionKey"] === key) return section
    }
    return null
  }

  // Round 20, C1 item 1: the Electron renderer has no `window.prompt`, so
  // a rename edits the text in place. An input takes the place of one
  // element. Enter or a blur saves the new text. Escape keeps the old one.
  // Unit 27D: the rename of a document and of a group share this field.
  function startInlineEdit(options: {
    key: string
    initial: string
    label: string
    replace: HTMLElement
    onCommit: (draft: string) => void
    focusAfter: () => void
  }): void {
    const input = document.createElement("input")
    input.type = "text"
    input.className = "x-sidebar-rename-input"
    input.value = options.initial
    input.setAttribute("aria-label", options.label)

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
        renamingId = null
        options.onCommit(draft)
        render()
        if (focusRowAfter) options.focusAfter()
      },
      onCancel: () => {
        document.removeEventListener("pointerdown", onPointerDown, true)
        renamingId = null
        render()
        if (focusRowAfter) options.focusAfter()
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

    renamingId = options.key
    options.replace.replaceWith(input)
    input.focus()
    input.select()
  }

  function startRename(summary: DocumentSummary, titleButton: HTMLButtonElement): void {
    startInlineEdit({
      key: summary.id,
      initial: summary.title,
      label: `New title for ${summary.title}`,
      replace: titleButton,
      onCommit: (draft) => {
        const title = resolveRenameTitle(summary.title, draft)
        if (title !== null) documentIndex.renameDocument(summary.id, title)
      },
      focusAfter: () => focusRenameButton(summary.id),
    })
  }

  // Unit 27D: the moves of `moveEffects`, as index writes.
  function moveDocument(id: string, target: MoveTarget): boolean {
    const summary = documentIndex.snapshotDocument(id)
    if (!summary) return false
    if (target.kind === "group" && !documentIndex.groups.has(target.groupId)) return false
    const effects = moveEffects(summary, target)
    let changed = false
    documentIndex.syncClient.doc.transact(() => {
      if (effects.groupId !== undefined) changed = documentIndex.setDocumentGroup(id, effects.groupId) || changed
      if (effects.template !== undefined) changed = documentIndex.setDocumentTemplate(id, effects.template) || changed
    })
    return changed
  }

  // Unit 27D: a pinned row names its group before the time, because the
  // row does not show in its group.
  function rowDetail(summary: DocumentSummary, groupNames: ReadonlyMap<string, string>): string {
    const time = formatRelativeTime(summary.updatedAt)
    if (!summary.pinned) return time
    if (summary.template === true) return `Template \u00b7 ${time}`
    const group = summary.groupId ? groupNames.get(summary.groupId) : undefined
    return group ? `${group} \u00b7 ${time}` : time
  }

  // Unit 34B: the menu of a row or of a group header (`row-menu.ts`). One for
  // the whole sidebar. `menuTarget` names the row or the group of the open
  // menu, so a render can give the new "..." button to the menu.
  // Unit 38B: also the menu of Pinned or Ungrouped ("section", the id is the
  // section key) and the sort menu.
  type MenuTarget = { kind: "document" | "group" | "section" | "sort"; id: string }
  let menuTarget: MenuTarget | null = null

  function menuButtonOf(target: MenuTarget): HTMLElement | null {
    if (target.kind === "document") return rowElement(target.id)?.querySelector<HTMLElement>(".x-sidebar-item-menu") ?? null
    if (target.kind === "sort") return sortButton
    if (target.kind === "section") return sectionElement(target.id)?.querySelector<HTMLElement>(".x-sidebar-section-menu") ?? null
    return sectionElement(groupKey(target.id))?.querySelector<HTMLElement>(".x-sidebar-group-menu") ?? null
  }

  function focusMenuButton(target: MenuTarget): void {
    menuButtonOf(target)?.focus()
  }

  function runDocumentAction(summary: DocumentSummary, action: DocumentMenuAction, byKeyboard: boolean): void {
    const id = summary.id
    const target: MenuTarget = { kind: "document", id }
    // Unit 24A, O2: a pinned document stays at the top of the list. The
    // index change renders the list again, and the focus goes to the "..."
    // button of the same row.
    if (action === "pin") {
      documentIndex.setDocumentPinned(id, !summary.pinned)
      focusMenuButton(target)
    } else if (action === "template") {
      // Unit 27D, W2: the template mark, set and cleared like the pin.
      documentIndex.setDocumentTemplate(id, summary.template !== true)
      focusMenuButton(target)
    } else if (action === "rename") {
      // Section 2.3: "Use inline editing or a prompt. Keep it simple."
      const fresh = documentIndex.snapshotDocument(id)
      const titleButton = rowElement(id)?.querySelector<HTMLButtonElement>(".x-sidebar-item-title")
      if (fresh && titleButton) startRename(fresh, titleButton)
    } else if (action === "move") {
      // Unit 27D: the picker of the places (`main.ts`), which works with a
      // finger on the iPad.
      options.onMoveDocument(id)
    } else if (action === "icon") {
      openIconPicker(summary)
    } else if (action === "removeIcon") {
      // Unit 38F (Q-A 34.3): the row goes back to the page icon.
      documentIndex.setDocumentIcon(id, null)
      focusMenuButton(target)
    } else if (action === "split") {
      options.onOpenInSplit(id)
    } else if (action === "reveal") {
      options.reveal?.run({ kind: "document", id })
    } else if (action === "delete") {
      // Round 22: the delete runs at once, with no confirmation. A toast
      // offers Undo instead (`main.ts`). WHY `byKeyboard`: Enter or Space on
      // the item gives a click with no click count.
      onDelete(id, { byKeyboard })
    }
  }

  // Unit 38F (Q-A 34.3): "Choose icon". The picker opens under the "..."
  // button of the row, or under the row when a render took the button away.
  // A pick goes to the synced index. The focus goes back to the "..." button
  // after each close.
  function openIconPicker(summary: DocumentSummary): void {
    const id = summary.id
    const target: MenuTarget = { kind: "document", id }
    const anchorElement = menuButtonOf(target) ?? rowElement(id) ?? root
    // WHY the fallback: the palette command "Choose an icon" can run when the
    // row is folded away or the sidebar is collapsed. The "..." button has
    // no box then, so the picker opens at the sidebar instead.
    const own = buttonRect(anchorElement)
    const anchor = own.right - own.left > 0 && own.bottom - own.top > 0 ? own : buttonRect(root)
    iconPicker.open({
      label: `Choose icon for ${summary.title}`,
      anchor,
      current: summary.icon ?? null,
      onPick: (icon) => {
        documentIndex.setDocumentIcon(id, icon)
      },
      onClose: () => focusMenuButton(target),
    })
  }

  function openDocumentMenu(id: string, anchor: Rect, opener: HTMLElement | null): void {
    if (renamingId !== null) return
    const summary = documentIndex.snapshotDocument(id)
    if (!summary) return
    const target: MenuTarget = { kind: "document", id }
    menuTarget = target
    rowMenu.open({
      label: `Actions for ${summary.title}`,
      items: documentMenuItems({
        pinned: summary.pinned,
        template: summary.template === true,
        hasGroups: documentIndex.listGroups().length > 0,
        revealLabel: options.reveal?.label ?? null,
        hasIcon: summary.icon !== undefined,
      }),
      currentColor: summary.colorTag ?? null,
      anchor,
      opener,
      onAction: (action, byKeyboard) => runDocumentAction(summary, action as DocumentMenuAction, byKeyboard),
      onColor: (color) => {
        documentIndex.setDocumentColorTag(id, color)
        focusMenuButton(target)
      },
      onClose: (reason) => {
        if (menuTarget === target) menuTarget = null
        if (reason === "escape") focusMenuButton(target)
      },
    })
  }

  // Unit 38B: the place of a section among the sections that move and show
  // (the groups, Pinned, and Ungrouped), and their count.
  function sectionPlace(key: string): { place: number; count: number } {
    const keys = lastLayout?.movableKeys ?? []
    return { place: keys.indexOf(key), count: keys.length }
  }

  // Unit 38B: moves a section to a place among the sections that show.
  function moveSectionTo(key: string, toIndex: number): boolean {
    const keys = lastLayout?.movableKeys ?? []
    if (!keys.includes(key)) return false
    return documentIndex.moveSection(keys, key, toIndex)
  }

  // `groupIndex` is the place among the groups, for the delete and its focus.
  // `place` and `count` are the place among the sections that move.
  function groupFacts(groupId: string): { name: string; groupIndex: number; place: number; count: number; colorTag: ColorName | null } | null {
    const groups = documentIndex.listGroups()
    const groupIndex = groups.findIndex((group) => group.id === groupId)
    const group = groups[groupIndex]
    if (!group) return null
    const { place, count } = sectionPlace(groupKey(groupId))
    return { name: group.name, groupIndex, place, count, colorTag: group.colorTag ?? null }
  }

  function runGroupAction(groupId: string, action: GroupMenuAction): void {
    const target: MenuTarget = { kind: "group", id: groupId }
    const facts = groupFacts(groupId)
    if (!facts) return
    if (action === "rename") {
      const toggle = sectionElement(groupKey(groupId))?.querySelector<HTMLElement>(".x-sidebar-section-toggle")
      if (toggle) startGroupRename(groupId, facts.name, toggle, ".x-sidebar-group-menu")
    } else if (action === "up" || action === "down") {
      moveSectionTo(groupKey(groupId), facts.place + (action === "up" ? -1 : 1))
      focusMenuButton(target)
    } else if (action === "reveal") {
      options.reveal?.run({ kind: "group", id: groupId })
    } else if (action === "delete") {
      const opener = menuButtonOf(target)
      if (opener) options.onDeleteGroup({ id: groupId, name: facts.name, index: facts.groupIndex }, opener)
    }
  }

  // Unit 38B (Q-A 31.6): the menu of Pinned or Ungrouped. A virtual section
  // has no rename and no delete, so the menu holds Move up, Move down, and
  // the color tag.
  function openSectionMenu(key: VirtualSectionKey, name: string, anchor: Rect, opener: HTMLElement | null): void {
    if (renamingId !== null) return
    const target: MenuTarget = { kind: "section", id: key }
    menuTarget = target
    const { place, count } = sectionPlace(key)
    rowMenu.open({
      label: `Actions for the section ${name}`,
      items: sectionMenuItems({ index: place, count }),
      currentColor: documentIndex.virtualSections()[key].colorTag ?? null,
      anchor,
      opener,
      onAction: (action) => {
        const step = (action as SectionMenuAction) === "up" ? -1 : (action as SectionMenuAction) === "down" ? 1 : 0
        if (step !== 0) moveSectionTo(key, place + step)
        focusMenuButton(target)
      },
      onColor: (color) => {
        documentIndex.setSectionColorTag(key, color)
        focusMenuButton(target)
      },
      onClose: (reason) => {
        if (menuTarget === target) menuTarget = null
        if (reason === "escape") focusMenuButton(target)
      },
    })
  }

  // Unit 38B: the sort menu. The kinds show a check mark, and Reverse order
  // is off in Custom (`sortMenuItems`).
  function openSortMenu(): void {
    if (renamingId !== null) return
    if (rowMenu.isOpen() && rowMenu.opener() === sortButton) {
      rowMenu.close("escape")
      return
    }
    const target: MenuTarget = { kind: "sort", id: "sort" }
    menuTarget = target
    rowMenu.open({
      label: "Sort the documents",
      items: sortMenuItems(sort),
      currentColor: null,
      anchor: buttonRect(sortButton),
      opener: sortButton,
      onAction: (action) => {
        setSort(applySortAction(sort, action as SortMenuAction))
        sortButton.focus()
      },
      onColor: () => undefined,
      onClose: (reason) => {
        if (menuTarget === target) menuTarget = null
        if (reason === "escape") sortButton.focus()
      },
    })
  }
  sortButton.addEventListener("click", (event) => {
    event.stopPropagation()
    openSortMenu()
  })

  function openGroupMenu(groupId: string, anchor: Rect, opener: HTMLElement | null): void {
    if (renamingId !== null) return
    const facts = groupFacts(groupId)
    if (!facts) return
    const target: MenuTarget = { kind: "group", id: groupId }
    menuTarget = target
    rowMenu.open({
      label: `Actions for the group ${facts.name}`,
      items: groupMenuItems({ index: facts.place, count: facts.count, revealLabel: options.reveal?.label ?? null }),
      currentColor: facts.colorTag,
      anchor,
      opener,
      onAction: (action) => runGroupAction(groupId, action as GroupMenuAction),
      onColor: (color) => {
        documentIndex.setGroupColorTag(groupId, color)
        focusMenuButton(target)
      },
      onClose: (reason) => {
        if (menuTarget === target) menuTarget = null
        if (reason === "escape") focusMenuButton(target)
      },
    })
  }

  // The "..." button, always visible at the right end of a row or a group
  // header. A second press closes the menu that it opened.
  function menuButton(className: string, label: string, open: (button: HTMLButtonElement) => void): HTMLButtonElement {
    const button = document.createElement("button")
    button.type = "button"
    button.className = `x-sidebar-menu-button ${className}`
    button.textContent = "\u22ef"
    button.setAttribute("aria-label", label)
    button.setAttribute("aria-haspopup", "menu")
    button.setAttribute("aria-expanded", "false")
    button.title = label
    button.addEventListener("click", (event) => {
      event.stopPropagation()
      if (rowMenu.isOpen() && rowMenu.opener() === button) {
        rowMenu.close("escape")
        return
      }
      open(button)
    })
    return button
  }

  // Unit 34B: the tint of a row or a header. A custom property carries the
  // color, so the style sheet needs one rule for the nine colors. Unit 38J:
  // the row colors `--x-color-row-<name>` are about twice as strong as the
  // page tints `--x-color-bg-<name>` (`markdown/colors.css`).
  function applyTint(element: HTMLElement, color: ColorName | null, source: "own" | "group"): void {
    if (color === null) return
    element.dataset["tint"] = color
    element.dataset["tintSource"] = source
    element.style.setProperty("--x-row-tint", `var(--x-color-row-${color})`)
  }

  // Unit 38B: `sectionKey` names the section of the row, for the drop. With
  // `indent`, the row starts with the indent of x-pdf (Q-A 31.5).
  function renderRow(summary: DocumentSummary, groupNames: ReadonlyMap<string, string>, groupTint: ColorName | null, sectionKey: string, indent: boolean): HTMLLIElement {
    const item = document.createElement("li")
    item.className = "x-sidebar-item"
    item.dataset["documentId"] = summary.id
    item.dataset["sectionKey"] = sectionKey
    if (summary.id === currentId) item.classList.add("is-current")
    if (summary.pinned) item.classList.add("is-pinned")
    if (summary.template === true) item.classList.add("is-template")
    // The tag of the document wins over the tag of its group.
    applyTint(item, tintOf(summary.colorTag, groupTint), summary.colorTag ? "own" : "group")

    // Unit 38B: a row moves by pointer events (`bindPointerDrag` on the
    // list), not by HTML drag, because iPad Safari starts its own drag on a
    // long press.
    if (indent) {
      const space = document.createElement("span")
      space.className = "x-sidebar-item-indent"
      space.setAttribute("aria-hidden", "true")
      item.append(space)
    }

    // Unit 38F (Q-A 34.3): every row shows an icon, the emoji of the entry or
    // the page icon in the color of the tint. A click on it opens the file
    // like the title does. The title button stays the one stop for the
    // keyboard, so the icon is not a button.
    const rowIcon = rowIconElement(summary.icon ?? null, tintOf(summary.colorTag, groupTint))
    rowIcon.addEventListener("click", () => onOpen(summary.id))

    const titleButton = document.createElement("button")
    titleButton.type = "button"
    titleButton.className = "x-sidebar-item-title"
    titleButton.textContent = summary.title
    titleButton.title = summary.title
    titleButton.addEventListener("click", () => onOpen(summary.id))

    const time = document.createElement("span")
    time.className = "x-sidebar-item-time"
    time.textContent = rowDetail(summary, groupNames)

    // Unit 34B: one line for each row. The actions are in the menu.
    const moreButton = menuButton("x-sidebar-item-menu", `Actions for ${summary.title}`, (button) =>
      openDocumentMenu(summary.id, buttonRect(button), button),
    )

    // A right click opens the menu at the pointer, and no menu of the
    // system shows. A right click in the rename field keeps its own menu.
    item.addEventListener("contextmenu", (event) => {
      if (renamingId !== null || (event.target instanceof Element && event.target.closest("input") !== null)) return
      event.preventDefault()
      openDocumentMenu(summary.id, anchorOfContextMenu(event, moreButton), moreButton)
    })
    // A touch of 0.5 s on the iPad.
    bindLongPress(item, {
      allowed: (event) => renamingId === null && !(event.target instanceof Element && event.target.closest("input, .x-sidebar-item-menu") !== null),
      onLongPress: (point) => openDocumentMenu(summary.id, pointRect(point.x, point.y), moreButton),
    })

    item.append(rowIcon, titleButton, time, moreButton)
    return item
  }

  // Unit 27D: a drop of a document row on a section moves the document
  // there. The Pinned section takes no drop, because a move never changes
  // the pin.
  function targetOfSection(section: SidebarSection): MoveTarget | null {
    if (section.kind === "group" && section.groupId) return { kind: "group", groupId: section.groupId }
    if (section.kind === "templates") return { kind: "templates" }
    if (section.kind === "ungrouped") return { kind: "ungrouped" }
    return null
  }

  function bindDrop(element: HTMLElement, target: MoveTarget): void {
    // Unit 35B: an Opened row drops on a group or on Ungrouped. Templates and
    // Pinned take no Opened row, because a template is a synced document that
    // keeps no file. Unit 38B: the document rows moved to pointer events, so
    // this HTML drop takes only the Opened rows.
    const acceptsOpened = (event: DragEvent): boolean =>
      options.opened !== undefined && (target.kind === "group" || target.kind === "ungrouped") && event.dataTransfer?.types.includes(OPENED_DRAG_TYPE) === true
    const accepts = acceptsOpened
    element.addEventListener("dragover", (event) => {
      if (!accepts(event)) return
      event.preventDefault()
      if (event.dataTransfer) event.dataTransfer.dropEffect = "move"
      element.classList.add("is-drop-target")
    })
    element.addEventListener("dragleave", (event) => {
      if (event.relatedTarget instanceof Node && element.contains(event.relatedTarget)) return
      element.classList.remove("is-drop-target")
    })
    element.addEventListener("drop", (event) => {
      element.classList.remove("is-drop-target")
      if (!accepts(event)) return
      event.preventDefault()
      const openedId = event.dataTransfer?.getData(OPENED_DRAG_TYPE) ?? ""
      if (openedId.length > 0) options.opened?.onDrop(openedId, target.kind === "group" ? { kind: "group", groupId: target.groupId } : { kind: "ungrouped" })
    })
  }

  // Unit 38B (Q-A 31.7): rows and the headers of the sections that move are
  // dragged by pointer events (`sidebar-drag.ts`), with a hold of 0.5 s on a
  // touch screen and 6 px with a mouse.
  // - A row over a row shows a line. The drop places the row there, with the
  //   order keys of that section, and switches the sort to Custom.
  // - A row over another section (its header or its free space) moves the
  //   document into it, as the old HTML drop did.
  // - A header over a section shows the line of Unit 28A above or below it.
  //   Pinned and Ungrouped move too. Templates stays where it is.
  type DragAim = { kind: "row"; aim: RowDropAim } | { kind: "section"; toIndex: number } | null
  let dragAim: DragAim = null

  function layoutSection(key: string): SidebarSection | null {
    return lastLayout?.sections.find((section) => section.key === key) ?? null
  }

  function dropSections(): DropSection[] {
    return (lastLayout?.sections ?? []).map((section) => ({ key: section.key, kind: section.kind, rowIds: section.rows.map((row) => row.id) }))
  }

  function rowSummary(id: string): DocumentSummary | null {
    for (const section of lastLayout?.sections ?? []) {
      const row = section.rows.find((item) => item.id === id)
      if (row) return row
    }
    return null
  }

  // What the pointer is over: a row and its half, a section, or nothing.
  function pointerOverAt(x: number, y: number): PointerOver {
    const element = document.elementFromPoint(x, y)
    if (!element || !list.contains(element)) return null
    const row = element.closest<HTMLElement>(".x-sidebar-item")
    const rowId = row?.dataset["documentId"]
    const rowSection = row?.dataset["sectionKey"]
    if (row && rowId !== undefined && rowSection !== undefined) {
      const box = row.getBoundingClientRect()
      return { type: "row", sectionKey: rowSection, rowId, place: dropPlaceAt(y, box.top, box.bottom) }
    }
    const sectionKey = element.closest<HTMLElement>(".x-sidebar-section")?.dataset["sectionKey"]
    return sectionKey === undefined ? null : { type: "section", sectionKey }
  }

  function clearDropMarks(): void {
    for (const element of list.querySelectorAll(".is-group-drop-before, .is-group-drop-after, .is-row-drop-before, .is-row-drop-after, .is-drop-target")) {
      element.classList.remove("is-group-drop-before", "is-group-drop-after", "is-row-drop-before", "is-row-drop-after", "is-drop-target")
    }
  }

  function rowAimAt(source: DragSource, x: number, y: number): RowDropAim | null {
    const summary = rowSummary(source.id)
    if (!summary) return null
    return rowDropAim(dropSections(), { id: summary.id, pinned: summary.pinned }, pointerOverAt(x, y))
  }

  function showRowAim(aim: RowDropAim): void {
    const section = sectionElement(aim.sectionKey)
    if (aim.kind === "into") {
      section?.classList.add("is-drop-target")
      return
    }
    // The line goes above the row that follows the drop, or below the last
    // row of the section.
    const rows = Array.from((section ?? list).querySelectorAll<HTMLElement>(".x-sidebar-item")).filter((row) => row.dataset["sectionKey"] === aim.sectionKey)
    if (aim.beforeId !== null) rows.find((row) => row.dataset["documentId"] === aim.beforeId)?.classList.add("is-row-drop-before")
    else rows[rows.length - 1]?.classList.add("is-row-drop-after")
  }

  function sectionAimAt(source: DragSource, x: number, y: number): { toIndex: number; targetKey: string; place: "before" | "after" } | null {
    const over = pointerOverAt(x, y)
    if (!over) return null
    const target = sectionElement(over.sectionKey)
    const keys = lastLayout?.movableKeys ?? []
    if (!target || !keys.includes(over.sectionKey)) return null
    const box = target.getBoundingClientRect()
    const place = dropPlaceAt(y, box.top, box.bottom)
    const toIndex = groupDropIndex(keys, source.id, over.sectionKey, place)
    return toIndex === null ? null : { toIndex, targetKey: over.sectionKey, place }
  }

  function updateDragAim(source: DragSource, x: number, y: number): void {
    clearDropMarks()
    if (source.kind === "row") {
      const aim = rowAimAt(source, x, y)
      dragAim = aim ? { kind: "row", aim } : null
      if (aim) showRowAim(aim)
      return
    }
    const aim = sectionAimAt(source, x, y)
    dragAim = aim ? { kind: "section", toIndex: aim.toIndex } : null
    if (aim) sectionElement(aim.targetKey)?.classList.add(aim.place === "before" ? "is-group-drop-before" : "is-group-drop-after")
  }

  function targetOfKey(key: string): MoveTarget | null {
    const section = layoutSection(key)
    return section ? targetOfSection(section) : null
  }

  // A line drop. The row joins the section first when it came from another
  // one (the same move as a drop into it). Then the rows of the section get
  // order keys, so the row shows at the line in Custom.
  function placeRow(id: string, aim: Extract<RowDropAim, { kind: "line" }>): void {
    const section = layoutSection(aim.sectionKey)
    if (!section) return
    const fromOther = !section.rows.some((row) => row.id === id)
    const target = fromOther ? targetOfKey(aim.sectionKey) : null
    if (fromOther && target === null) return
    const shown = section.rows.map((row) => ({ id: row.id, key: row.orderKeys?.[aim.sectionKey] ?? null }))
    const keys = placeKeys(shown, id, aim.beforeId)
    documentIndex.syncClient.doc.transact(() => {
      if (target !== null) moveDocument(id, target)
      documentIndex.placeDocuments(aim.sectionKey, keys)
    })
    // x-pdf: a drop while another sort shows switches to Custom, and says so.
    if (sort.kind !== "custom") {
      setSort({ kind: "custom", reverse: false })
      announce(SORT_CUSTOM_MESSAGE)
    }
  }

  const unbindPointerDrag = bindPointerDrag(list, {
    sourceOf: (target) => {
      if (target.closest("input, .x-sidebar-menu-button, .x-sidebar-group-action") !== null) return null
      const row = target.closest<HTMLElement>(".x-sidebar-item")
      const rowId = row?.dataset["documentId"]
      if (row && rowId !== undefined) {
        return { kind: "row", id: rowId, element: row, label: row.querySelector(".x-sidebar-item-title")?.textContent ?? "" }
      }
      const head = target.closest<HTMLElement>(".x-sidebar-section-header.is-movable")
      const section = head?.closest<HTMLElement>(".x-sidebar-section")
      const key = section?.dataset["sectionKey"]
      if (!head || !section || key === undefined) return null
      return { kind: "section", id: key, element: section, label: head.querySelector(".x-sidebar-section-name")?.textContent ?? "" }
    },
    allowed: () => renamingId === null,
    onStart: (source) => {
      if (rowMenu.isOpen()) rowMenu.close("outside")
      dragAim = null
      source.element.classList.add(source.kind === "row" ? "is-dragging" : "is-dragging-group")
    },
    onMove: (source, x, y) => updateDragAim(source, x, y),
    onDrop: (source, x, y) => {
      updateDragAim(source, x, y)
      const aim = dragAim
      clearDropMarks()
      if (aim === null) return
      if (aim.kind === "section") {
        moveSectionTo(source.id, aim.toIndex)
        focusSectionButton(source.id, ".x-sidebar-section-toggle")
        return
      }
      if (aim.aim.kind === "into") {
        const target = targetOfKey(aim.aim.sectionKey)
        if (target) moveDocument(source.id, target)
        return
      }
      placeRow(source.id, aim.aim)
    },
    onEnd: (source) => {
      dragAim = null
      clearDropMarks()
      source.element.classList.remove("is-dragging", "is-dragging-group")
    },
  })

  function setSectionCollapsed(key: string, value: boolean): void {
    if (value) collapsedSections.add(key)
    else collapsedSections.delete(key)
    // Unit 38B: Pinned and Ungrouped fold too (Q-A 31.6).
    const keys = new Set(["pinned", "ungrouped", TEMPLATES_KEY, ...documentIndex.listGroups().map((group) => groupKey(group.id))])
    writeCollapsedSections(serializeCollapsedSections(collapsedSections, keys))
  }

  function headerButton(className: string, text: string, label: string, onClick: () => void): HTMLButtonElement {
    const button = document.createElement("button")
    button.type = "button"
    button.className = `x-sidebar-group-action ${className}`
    button.textContent = text
    button.setAttribute("aria-label", label)
    button.title = label
    button.addEventListener("click", (event) => {
      event.stopPropagation()
      if (renamingId !== null) return
      onClick()
    })
    return button
  }

  function focusSectionButton(key: string, selector: string): void {
    sectionElement(key)?.querySelector<HTMLElement>(selector)?.focus()
  }

  // Unit 27D: the rename of a group, in place of its toggle button.
  // Unit 34B: `focusSelector` is the button that started the rename. The
  // icon of the header and the Rename item of the menu (its "..." button)
  // both start it.
  function startGroupRename(groupId: string, name: string, toggle: HTMLElement, focusSelector: string = ".x-sidebar-group-rename"): void {
    startInlineEdit({
      key: groupKey(groupId),
      initial: name,
      label: `New name for the group ${name}`,
      replace: toggle,
      onCommit: (draft) => {
        documentIndex.renameGroup(groupId, draft)
      },
      focusAfter: () => focusSectionButton(groupKey(groupId), focusSelector),
    })
  }

  // Unit 38B: every section folds, and starts with its icon (Q-A 31.5,
  // 31.6). A group shows a folder in the color of its tag, closed when it is
  // folded and open when it is open (Unit 38F). Pinned shows a
  // pin and Ungrouped a tray, so a virtual section looks different from a
  // folder on disk. The sections that move (`place` is set) get the up and
  // down buttons and a drag on the header.
  function renderSectionHeader(section: SidebarSection, listId: string, isCollapsed: boolean, movableCount: number): HTMLElement {
    const head = document.createElement("div")
    head.className = "x-sidebar-section-header"
    const count = document.createElement("span")
    count.className = "x-sidebar-section-count"
    count.textContent = String(section.rows.length)
    count.setAttribute("aria-hidden", "true")

    // A disclosure button, like the collapse button of the sidebar.
    const toggle = document.createElement("button")
    toggle.type = "button"
    toggle.className = "x-sidebar-section-toggle"
    toggle.setAttribute("aria-expanded", String(!isCollapsed))
    toggle.setAttribute("aria-controls", listId)
    toggle.setAttribute("aria-label", `${section.name}, ${section.rows.length} ${section.rows.length === 1 ? "document" : "documents"}`)
    const name = document.createElement("span")
    name.className = "x-sidebar-section-name"
    name.textContent = section.name
    // Unit 38F (Q-A 34.4 b): no chevron. The folder icon is the fold sign: a
    // closed folder when the section is folded, an open folder when it is
    // open. WHY no empty indent: the icon is the first thing of the header,
    // so it lines up with the icon of the row and the page icons under it.
    toggle.append(sectionIconElement(sectionIcon(section.kind, isCollapsed), section.colorTag ?? null), name, count)
    toggle.addEventListener("click", () => {
      if (renamingId !== null) return
      setSectionCollapsed(section.key, !isCollapsed)
      render()
      focusSectionButton(section.key, ".x-sidebar-section-toggle")
    })
    head.append(toggle)

    const place = section.place
    if (place === undefined) return head
    head.classList.add("is-movable")
    // The focus stays on the same button. At the first or the last place
    // that button is off, so the focus goes to the other one.
    const moveAndFocus = (toIndex: number, same: string, other: string): void => {
      moveSectionTo(section.key, toIndex)
      const button = sectionElement(section.key)?.querySelector<HTMLButtonElement>(same)
      if (button && !button.disabled) button.focus()
      else focusSectionButton(section.key, other)
    }

    if (section.kind === "group" && section.groupId !== undefined) {
      const groupId = section.groupId
      const groupIndex = section.groupIndex ?? 0
      // Short signs, with the action in the accessible name and the tooltip,
      // so the name of the group keeps its room.
      const rename = headerButton("x-sidebar-group-rename", "\u270e\ufe0e", `Rename the group ${section.name}`, () => startGroupRename(groupId, section.name, toggle))
      const up = headerButton("x-sidebar-group-up", "\u2191", `Move the group ${section.name} up`, () =>
        moveAndFocus(place - 1, ".x-sidebar-group-up", ".x-sidebar-group-down"),
      )
      const down = headerButton("x-sidebar-group-down", "\u2193", `Move the group ${section.name} down`, () =>
        moveAndFocus(place + 1, ".x-sidebar-group-down", ".x-sidebar-group-up"),
      )
      up.disabled = place === 0
      down.disabled = place >= movableCount - 1
      // Unit 28A: `main.ts` asks first, with the dialog of `onDeleteGroup`.
      // Unit 34B: a group delete sends the documents of the group to the
      // Trash, and the label says so.
      const remove = headerButton("x-sidebar-group-delete", "\u2715", `Delete the group ${section.name}. Its documents go to Trash.`, () => {
        options.onDeleteGroup({ id: groupId, name: section.name, index: groupIndex }, remove)
      })
      remove.setAttribute("aria-haspopup", "dialog")
      const actions = document.createElement("span")
      actions.className = "x-sidebar-group-actions"
      actions.append(rename, up, down, remove)
      // Unit 34B: the "..." button stays visible, also with a mouse. The four
      // icons stay as they were, and show on hover.
      const moreButton = menuButton("x-sidebar-group-menu", `Actions for the group ${section.name}`, (button) =>
        openGroupMenu(groupId, buttonRect(button), button),
      )
      head.append(actions, moreButton)
      applyTint(head, section.colorTag ?? null, "own")
      head.addEventListener("contextmenu", (event) => {
        if (renamingId !== null || (event.target instanceof Element && event.target.closest("input") !== null)) return
        event.preventDefault()
        openGroupMenu(groupId, anchorOfContextMenu(event, moreButton), moreButton)
      })
      bindLongPress(head, {
        allowed: (event) => renamingId === null && !(event.target instanceof Element && event.target.closest("input, .x-sidebar-group-menu, .x-sidebar-group-action") !== null),
        onLongPress: (point) => openGroupMenu(groupId, pointRect(point.x, point.y), moreButton),
      })
      return head
    }

    if (!isVirtualSectionKey(section.key)) return head
    // Unit 38B (Q-A 31.6): Pinned and Ungrouped. No rename and no delete,
    // because they are no folder on disk. WHY other class names for the
    // buttons: a script and a style that look for a group button must not
    // find one here.
    const key: VirtualSectionKey = section.key
    const up = headerButton("x-sidebar-section-up", "\u2191", `Move the section ${section.name} up`, () =>
      moveAndFocus(place - 1, ".x-sidebar-section-up", ".x-sidebar-section-down"),
    )
    const down = headerButton("x-sidebar-section-down", "\u2193", `Move the section ${section.name} down`, () =>
      moveAndFocus(place + 1, ".x-sidebar-section-down", ".x-sidebar-section-up"),
    )
    up.disabled = place === 0
    down.disabled = place >= movableCount - 1
    const actions = document.createElement("span")
    actions.className = "x-sidebar-group-actions x-sidebar-section-actions"
    actions.append(up, down)
    const moreButton = menuButton("x-sidebar-section-menu", `Actions for the section ${section.name}`, (button) =>
      openSectionMenu(key, section.name, buttonRect(button), button),
    )
    head.append(actions, moreButton)
    applyTint(head, section.colorTag ?? null, "own")
    head.addEventListener("contextmenu", (event) => {
      if (renamingId !== null) return
      event.preventDefault()
      openSectionMenu(key, section.name, anchorOfContextMenu(event, moreButton), moreButton)
    })
    bindLongPress(head, {
      allowed: (event) => renamingId === null && !(event.target instanceof Element && event.target.closest(".x-sidebar-section-menu, .x-sidebar-group-action") !== null),
      onLongPress: (point) => openSectionMenu(key, section.name, pointRect(point.x, point.y), moreButton),
    })
    return head
  }

  function render(): void {
    // WHY no render during a rename: a render builds every row again, and
    // that removes the rename field with the text typed so far. A sync
    // update from another machine, or the 5-second title update, can
    // arrive in the middle of a rename. The rename renders once it ends.
    if (renamingId !== null) return
    const groups = documentIndex.listGroups()
    const groupNames = new Map(groups.map((group) => [group.id, group.name]))
    const layout = sidebarLayout(documentIndex.list(), groups, { virtual: documentIndex.virtualSections(), sort })
    lastLayout = layout
    if (!layout.showHeaders) {
      const ul = document.createElement("ul")
      ul.className = "x-sidebar-section-list"
      ul.setAttribute("aria-label", "Documents")
      ul.append(...layout.sections.flatMap((section) => section.rows.map((row) => renderRow(row, groupNames, null, section.key, false))))
      list.classList.remove("has-sections")
      list.replaceChildren(ul)
      renderRail()
      syncMenuAfterRender()
      return
    }
    list.classList.add("has-sections")
    const elements = layout.sections.map((section, index) => {
      const element = document.createElement("section")
      element.className = `x-sidebar-section is-${section.kind}`
      element.dataset["sectionKey"] = section.key
      const listId = `x-sidebar-section-${index}`
      const isCollapsed = collapsedSections.has(section.key)
      if (isCollapsed) element.classList.add("is-folded")
      if (isCollapsed && section.rows.some((row) => row.id === currentId)) element.classList.add("has-current")
      const ul = document.createElement("ul")
      ul.className = "x-sidebar-section-list"
      ul.id = listId
      ul.setAttribute("aria-label", section.name)
      ul.hidden = isCollapsed
      // Unit 34B: a group tints its rows. Unit 38B: Pinned and Ungrouped tint
      // theirs too. Templates has no tag.
      const tint = section.kind === "templates" ? null : (section.colorTag ?? null)
      ul.append(...section.rows.map((row) => renderRow(row, groupNames, tint, section.key, true)))
      element.append(renderSectionHeader(section, listId, isCollapsed, layout.movableKeys.length), ul)
      const target = targetOfSection(section)
      if (target) bindDrop(element, target)
      return element
    })
    list.replaceChildren(...elements)
    renderRail()
    syncMenuAfterRender()
  }

  // Unit 38F (Q-A 34.4 d): the icon rail of the closed sidebar. One button
  // for each file, in the order of the sidebar (`railItems`). The title
  // attribute shows the title on hover, and the accessible name says it for a
  // screen reader. A click opens the file in the active pane, like a click on
  // the row. The open file is marked.
  function renderRail(): void {
    // WHY no buttons while the sidebar is open: the list shows the files, and
    // the rail would only double the DOM.
    const items = lastLayout && root.classList.contains("is-collapsed") ? railItems(lastLayout) : []
    rail.replaceChildren(
      ...items.map((item) => {
        const button = document.createElement("button")
        button.type = "button"
        button.className = "x-sidebar-rail-item"
        button.dataset["documentId"] = item.id
        button.title = item.title
        button.setAttribute("aria-label", item.title)
        if (item.sectionStart) button.classList.add("is-section-start")
        if (item.id === currentId) {
          button.classList.add("is-current")
          button.setAttribute("aria-current", "true")
        }
        button.append(rowIconElement(item.icon, item.tint, "x-sidebar-rail-icon"))
        button.addEventListener("click", () => onOpen(item.id))
        return button
      }),
    )
  }

  // Unit 34B: a render builds every row again. The open menu gets the new
  // "..." button of its row, or closes when the row is gone.
  function syncMenuAfterRender(): void {
    if (!rowMenu.isOpen() || menuTarget === null) return
    rowMenu.retarget(menuButtonOf(menuTarget))
  }

  // Unit 27D: a new group gets a name field at once.
  newGroupButton.addEventListener("click", () => {
    if (renamingId !== null) return
    const id = documentIndex.createGroup("New group")
    if (id === null) return
    render()
    const toggle = sectionElement(groupKey(id))?.querySelector<HTMLElement>(".x-sidebar-section-toggle")
    if (toggle) startGroupRename(id, "New group", toggle)
  })

  function setAllGroupsCollapsed(value: boolean): void {
    for (const group of documentIndex.listGroups()) setSectionCollapsed(groupKey(group.id), value)
    setSectionCollapsed(TEMPLATES_KEY, value)
    setSectionCollapsed("pinned", value)
    setSectionCollapsed("ungrouped", value)
    render()
  }

  // Unit 35B: the section "Opened", above the documents. WHY here: it uses
  // the one menu of the sidebar and the "..." button above.
  const openedSection: OpenedSection | null = options.opened ? createOpenedSection(options.opened, { rowMenu, menuButton }) : null
  if (openedSection) root.insertBefore(openedSection.element, listBar)

  // Unit 35B: with no group and no template the list has no section, so a
  // drop of an Opened row on the list means Ungrouped. With sections, each
  // section takes its own drop (`bindDrop`).
  function opened(): OpenedSidebarOptions | undefined {
    return options.opened
  }
  const acceptsOpenedOnList = (event: DragEvent): boolean => opened() !== undefined && !list.classList.contains("has-sections") && event.dataTransfer?.types.includes(OPENED_DRAG_TYPE) === true
  list.addEventListener("dragover", (event) => {
    if (!acceptsOpenedOnList(event)) return
    event.preventDefault()
    if (event.dataTransfer) event.dataTransfer.dropEffect = "move"
    list.classList.add("is-drop-target")
  })
  list.addEventListener("dragleave", (event) => {
    if (event.relatedTarget instanceof Node && list.contains(event.relatedTarget)) return
    list.classList.remove("is-drop-target")
  })
  list.addEventListener("drop", (event) => {
    list.classList.remove("is-drop-target")
    if (!acceptsOpenedOnList(event)) return
    event.preventDefault()
    const id = event.dataTransfer?.getData(OPENED_DRAG_TYPE) ?? ""
    if (id.length > 0) opened()?.onDrop(id, { kind: "ungrouped" })
  })

  const unsubscribe = documentIndex.subscribe(render)
  render()

  return {
    element: root,

    setCurrent(id: string | null): void {
      currentId = id
      render()
    },

    setCurrentOpened(id: string | null): void {
      openedSection?.setCurrent(id)
    },

    focusOpenedRow(id: string): void {
      openedSection?.focusRow(id)
    },

    toggleCollapsed,

    focusDocument(id: string): void {
      render()
      focusRowButton(id, ".x-sidebar-item-title")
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

    focusRowAction(id: string, action: SidebarRowAction): void {
      render()
      const row = rowElement(id)
      const button = row?.querySelector<HTMLButtonElement>(ROW_ACTION_SELECTORS[action])
      // A row in a collapsed group has no visible button. The focus then
      // goes to the toggle of its section.
      if (button && row?.closest("ul")?.hidden !== true) button.focus()
      else row?.closest(".x-sidebar-section")?.querySelector<HTMLElement>(".x-sidebar-section-toggle")?.focus()
    },

    collapseAllGroups: () => setAllGroupsCollapsed(true),
    expandAllGroups: () => setAllGroupsCollapsed(false),
    moveDocument,

    chooseIcon(id: string): void {
      const summary = documentIndex.snapshotDocument(id)
      if (summary) openIconPicker(summary)
    },

    focusAfterGroupDelete(index: number): void {
      render()
      const groups = documentIndex.listGroups()
      const next = groups[Math.min(index, groups.length - 1)]
      if (next) focusSectionButton(groupKey(next.id), ".x-sidebar-section-toggle")
      else newGroupButton.focus()
    },

    destroy(): void {
      rowMenu.close("outside")
      iconPicker.close("outside")
      openedSection?.destroy()
      unbindPointerDrag()
      if (statusTimer !== null) window.clearTimeout(statusTimer)
      unsubscribe()
    },
  }
}
