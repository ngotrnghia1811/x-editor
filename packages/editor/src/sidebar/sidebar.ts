import type { DocumentIndexClient, DocumentSummary } from "../documents/document-index"
import { formatRelativeTime } from "../documents/relative-time"
import { createInlineEditSession, inlineEditBlurAction, inlineEditKeyAction, resolveRenameTitle } from "../editor/inline-edit-logic"
import {
  COLLAPSED_SECTIONS_STORAGE_KEY,
  dropPlaceAt,
  groupDropIndex,
  groupKey,
  moveEffects,
  parseCollapsedSections,
  serializeCollapsedSections,
  sidebarLayout,
  TEMPLATES_KEY,
  type DropPlace,
  type MoveTarget,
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

// Unit 27D: the type of the drag data of a document row. A custom type, so
// a drop of text or of a file from outside the page does nothing.
const DOCUMENT_DRAG_TYPE = "application/x-x-editor-document"

// Unit 28A: the type of the drag data of a group header, for the reorder of
// the groups by drag.
const GROUP_DRAG_TYPE = "application/x-x-editor-group"

// The row buttons that `focusRowAction` can focus.
export type SidebarRowAction = "pin" | "template" | "rename" | "move" | "delete" | "title"

const ROW_ACTION_SELECTORS: Record<SidebarRowAction, string> = {
  pin: ".x-sidebar-item-pin",
  template: ".x-sidebar-item-template",
  rename: ".x-sidebar-item-rename",
  move: ".x-sidebar-item-move",
  delete: ".x-sidebar-item-delete",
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
  // Unit 27D, W2: the "Move" button of a row. `main.ts` opens the picker of
  // the places, and puts the focus back on the button when it closes.
  onMoveDocument: (id: string) => void
  // Unit 28A: the delete button of a group header. `main.ts` asks first
  // (`workspace/confirm-dialog.ts`), then deletes the group and calls
  // `focusAfterGroupDelete`, or puts the focus back on `opener`.
  onDeleteGroup: (group: { id: string; name: string; index: number }, opener: HTMLElement) => void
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
  // Unit 27D, W2: puts focus on one button of one row, after a render.
  focusRowAction(id: string, action: SidebarRowAction): void
  // Unit 27D: the collapse of the custom groups and of Templates.
  collapseAllGroups(): void
  expandAllGroups(): void
  // Unit 27D: moves a document, with the rules of `moveEffects`.
  moveDocument(id: string, target: MoveTarget): boolean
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

  root.append(header, paletteRow, filesRow, list, newGroupButton)

  let currentId: string | null = null
  // Round 20, C1 item 1: the row that shows the inline rename field now.
  // Unit 27D: or the group, as "group:<id>".
  let renamingId: string | null = null
  // Unit 27D: the section keys that are collapsed on this machine.
  const collapsedSections = readCollapsedSections()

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

  function focusRenameButton(id: string): void {
    focusRowButton(id, ".x-sidebar-item-rename")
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

  function rowButton(className: string, text: string, label: string, onClick: (event: MouseEvent) => void): HTMLButtonElement {
    const button = document.createElement("button")
    button.type = "button"
    button.className = `x-sidebar-item-action ${className}`
    button.textContent = text
    button.setAttribute("aria-label", label)
    button.addEventListener("click", (event) => {
      event.stopPropagation()
      onClick(event)
    })
    return button
  }

  function renderRow(summary: DocumentSummary, groupNames: ReadonlyMap<string, string>, hasGroups: boolean): HTMLLIElement {
    const item = document.createElement("li")
    item.className = "x-sidebar-item"
    item.dataset["documentId"] = summary.id
    if (summary.id === currentId) item.classList.add("is-current")
    if (summary.pinned) item.classList.add("is-pinned")
    if (summary.template === true) item.classList.add("is-template")

    // Unit 27D: a row can be dragged onto a group section.
    item.draggable = true
    item.addEventListener("dragstart", (event) => {
      if (renamingId !== null || !event.dataTransfer) {
        event.preventDefault()
        return
      }
      event.dataTransfer.setData(DOCUMENT_DRAG_TYPE, summary.id)
      event.dataTransfer.effectAllowed = "move"
      item.classList.add("is-dragging")
    })
    item.addEventListener("dragend", () => item.classList.remove("is-dragging"))

    const titleButton = document.createElement("button")
    titleButton.type = "button"
    titleButton.className = "x-sidebar-item-title"
    titleButton.textContent = summary.title
    titleButton.title = summary.title
    titleButton.addEventListener("click", () => onOpen(summary.id))

    const time = document.createElement("span")
    time.className = "x-sidebar-item-time"
    time.textContent = rowDetail(summary, groupNames)

    // Unit 24A, O2: a pinned document stays at the top of the list. The
    // index change renders the list again, and the focus stays on this
    // button of the same row, which now reads the other action.
    const pinButton = rowButton("x-sidebar-item-pin", summary.pinned ? "Unpin" : "Pin", `${summary.pinned ? "Unpin" : "Pin"} ${summary.title}`, () => {
      if (renamingId !== null) return
      documentIndex.setDocumentPinned(summary.id, !summary.pinned)
      focusRowButton(summary.id, ".x-sidebar-item-pin")
    })

    // Unit 27D, W2: the template mark, set and cleared like the pin. The
    // short text "Unmark" fits the row, and the accessible name says what
    // it unmarks.
    const isTemplate = summary.template === true
    const templateButton = rowButton(
      "x-sidebar-item-template",
      isTemplate ? "Unmark" : "Template",
      `${isTemplate ? "Unmark as template" : "Mark as template"}: ${summary.title}`,
      () => {
        if (renamingId !== null) return
        documentIndex.setDocumentTemplate(summary.id, !isTemplate)
        focusRowButton(summary.id, ".x-sidebar-item-template")
      },
    )
    templateButton.title = isTemplate ? "Unmark as template" : "Mark as template"

    const renameButton = rowButton("x-sidebar-item-rename", "Rename", `Rename ${summary.title}`, () => {
      // Section 2.3: "Use inline editing or a prompt. Keep it simple."
      if (renamingId !== null) return
      startRename(summary, titleButton)
    })

    // Round 22: the delete runs at once, with no confirmation. A toast
    // offers Undo instead (`main.ts`). WHY `detail === 0`: a click that the
    // keyboard made (Enter or Space) has no click count.
    const deleteButton = rowButton("x-sidebar-item-delete", "Delete", `Delete ${summary.title}`, (event) => {
      onDelete(summary.id, { byKeyboard: event.detail === 0 })
    })

    // Unit 27D: the time goes on the line of the title, and the actions get
    // the second line, so five actions fit the default sidebar width.
    const actions = document.createElement("div")
    actions.className = "x-sidebar-item-actions"
    actions.append(pinButton, templateButton, renameButton)
    // Unit 27D: "Move" shows once a custom group exists. It opens the picker
    // of the places (`main.ts`), which works with a finger on the iPad.
    if (hasGroups) {
      const moveButton = rowButton("x-sidebar-item-move", "Move", `Move ${summary.title} to a group`, () => {
        if (renamingId !== null) return
        options.onMoveDocument(summary.id)
      })
      moveButton.setAttribute("aria-haspopup", "dialog")
      actions.append(moveButton)
    }
    actions.append(deleteButton)
    item.append(titleButton, time, actions)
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
    const accepts = (event: DragEvent): boolean => event.dataTransfer?.types.includes(DOCUMENT_DRAG_TYPE) === true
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
      const id = event.dataTransfer?.getData(DOCUMENT_DRAG_TYPE) ?? ""
      if (id.length > 0) moveDocument(id, target)
    })
  }

  // Unit 28A: a group header can be dragged above or below another group
  // header. The drop line shows where the group lands. Pinned, Templates,
  // and Ungrouped take no group drop, so they stay where they are. The up
  // and down buttons and the palette stay for the keyboard and the iPad.
  let draggedGroupId: string | null = null

  function clearGroupDropLines(): void {
    for (const element of list.querySelectorAll(".is-group-drop-before, .is-group-drop-after")) {
      element.classList.remove("is-group-drop-before", "is-group-drop-after")
    }
  }

  function bindGroupDrag(head: HTMLElement, groupId: string): void {
    head.draggable = true
    head.addEventListener("dragstart", (event) => {
      // A drag that starts on an action button or in the name field of the
      // header is no move. A drag on the name of the group is one.
      const fromAction = event.target instanceof Element && event.target.closest(".x-sidebar-group-actions, input") !== null
      if (renamingId !== null || !event.dataTransfer || fromAction) {
        event.preventDefault()
        return
      }
      event.dataTransfer.setData(GROUP_DRAG_TYPE, groupId)
      event.dataTransfer.effectAllowed = "move"
      draggedGroupId = groupId
      head.closest(".x-sidebar-section")?.classList.add("is-dragging-group")
    })
    head.addEventListener("dragend", () => {
      draggedGroupId = null
      head.closest(".x-sidebar-section")?.classList.remove("is-dragging-group")
      clearGroupDropLines()
    })
  }

  function bindGroupDrop(element: HTMLElement, groupId: string): void {
    const accepts = (event: DragEvent): boolean => event.dataTransfer?.types.includes(GROUP_DRAG_TYPE) === true
    const placeOf = (event: DragEvent): DropPlace => {
      const box = element.getBoundingClientRect()
      return dropPlaceAt(event.clientY, box.top, box.bottom)
    }
    element.addEventListener("dragover", (event) => {
      if (!accepts(event)) return
      event.preventDefault()
      if (event.dataTransfer) event.dataTransfer.dropEffect = "move"
      const place = placeOf(event)
      const order = documentIndex.listGroups().map((group) => group.id)
      const changes = draggedGroupId === null || groupDropIndex(order, draggedGroupId, groupId, place) !== null
      clearGroupDropLines()
      if (changes) element.classList.add(place === "before" ? "is-group-drop-before" : "is-group-drop-after")
    })
    // WHY the box and not `relatedTarget`: Chromium gives no
    // `relatedTarget` to a `dragleave`, and the move from one child of the
    // section to the next one hid the line for a moment.
    element.addEventListener("dragleave", (event) => {
      if (event.relatedTarget instanceof Node && element.contains(event.relatedTarget)) return
      const box = element.getBoundingClientRect()
      if (event.clientX > box.left && event.clientX < box.right && event.clientY > box.top && event.clientY < box.bottom) return
      element.classList.remove("is-group-drop-before", "is-group-drop-after")
    })
    element.addEventListener("drop", (event) => {
      clearGroupDropLines()
      if (!accepts(event)) return
      event.preventDefault()
      const dragged = event.dataTransfer?.getData(GROUP_DRAG_TYPE) ?? ""
      const order = documentIndex.listGroups().map((group) => group.id)
      const toIndex = groupDropIndex(order, dragged, groupId, placeOf(event))
      if (toIndex === null) return
      documentIndex.moveGroup(dragged, toIndex)
      focusSectionButton(groupKey(dragged), ".x-sidebar-section-toggle")
    })
  }

  function setSectionCollapsed(key: string, value: boolean): void {
    if (value) collapsedSections.add(key)
    else collapsedSections.delete(key)
    const keys = new Set([TEMPLATES_KEY, ...documentIndex.listGroups().map((group) => groupKey(group.id))])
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
  function startGroupRename(groupId: string, name: string, toggle: HTMLElement): void {
    startInlineEdit({
      key: groupKey(groupId),
      initial: name,
      label: `New name for the group ${name}`,
      replace: toggle,
      onCommit: (draft) => {
        documentIndex.renameGroup(groupId, draft)
      },
      focusAfter: () => focusSectionButton(groupKey(groupId), ".x-sidebar-group-rename"),
    })
  }

  function renderSectionHeader(section: SidebarSection, listId: string, isCollapsed: boolean, groupCount: number): HTMLElement {
    const head = document.createElement("div")
    head.className = "x-sidebar-section-header"
    const count = document.createElement("span")
    count.className = "x-sidebar-section-count"
    count.textContent = String(section.rows.length)
    count.setAttribute("aria-hidden", "true")

    const collapsible = section.kind === "group" || section.kind === "templates"
    if (!collapsible) {
      const title = document.createElement("span")
      title.className = "x-sidebar-section-title"
      title.setAttribute("role", "heading")
      title.setAttribute("aria-level", "2")
      title.textContent = section.name
      head.append(title, count)
      return head
    }

    // A disclosure button, like the collapse button of the sidebar.
    const toggle = document.createElement("button")
    toggle.type = "button"
    toggle.className = "x-sidebar-section-toggle"
    toggle.setAttribute("aria-expanded", String(!isCollapsed))
    toggle.setAttribute("aria-controls", listId)
    toggle.setAttribute("aria-label", `${section.name}, ${section.rows.length} ${section.rows.length === 1 ? "document" : "documents"}`)
    const chevron = document.createElement("span")
    chevron.className = "x-sidebar-section-chevron"
    chevron.setAttribute("aria-hidden", "true")
    chevron.textContent = isCollapsed ? "\u25b8" : "\u25be"
    const name = document.createElement("span")
    name.className = "x-sidebar-section-name"
    name.textContent = section.name
    toggle.append(chevron, name, count)
    toggle.addEventListener("click", () => {
      if (renamingId !== null) return
      setSectionCollapsed(section.key, !isCollapsed)
      render()
      focusSectionButton(section.key, ".x-sidebar-section-toggle")
    })
    head.append(toggle)

    if (section.kind === "group" && section.groupId !== undefined) {
      const groupId = section.groupId
      const index = section.groupIndex ?? 0
      // Short signs, with the action in the accessible name and the tooltip,
      // so the name of the group keeps its room.
      const rename = headerButton("x-sidebar-group-rename", "\u270e\ufe0e", `Rename the group ${section.name}`, () => startGroupRename(groupId, section.name, toggle))
      // The focus stays on the same button. At the first or the last place
      // that button is off, so the focus goes to the other one.
      const moveAndFocus = (toIndex: number, same: string, other: string): void => {
        documentIndex.moveGroup(groupId, toIndex)
        const button = sectionElement(section.key)?.querySelector<HTMLButtonElement>(same)
        if (button && !button.disabled) button.focus()
        else focusSectionButton(section.key, other)
      }
      const up = headerButton("x-sidebar-group-up", "\u2191", `Move the group ${section.name} up`, () =>
        moveAndFocus(index - 1, ".x-sidebar-group-up", ".x-sidebar-group-down"),
      )
      const down = headerButton("x-sidebar-group-down", "\u2193", `Move the group ${section.name} down`, () =>
        moveAndFocus(index + 1, ".x-sidebar-group-down", ".x-sidebar-group-up"),
      )
      up.disabled = index === 0
      down.disabled = index >= groupCount - 1
      // A group delete keeps every document: they go to Ungrouped. Unit
      // 28A: `main.ts` asks first, with the dialog of `onDeleteGroup`.
      const remove = headerButton("x-sidebar-group-delete", "\u2715", `Delete the group ${section.name}. Its documents move to Ungrouped.`, () => {
        options.onDeleteGroup({ id: groupId, name: section.name, index }, remove)
      })
      remove.setAttribute("aria-haspopup", "dialog")
      bindGroupDrag(head, groupId)
      const actions = document.createElement("span")
      actions.className = "x-sidebar-group-actions"
      actions.append(rename, up, down, remove)
      head.append(actions)
    }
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
    const hasGroups = groups.length > 0
    const layout = sidebarLayout(documentIndex.list(), groups)
    if (!layout.showHeaders) {
      const ul = document.createElement("ul")
      ul.className = "x-sidebar-section-list"
      ul.setAttribute("aria-label", "Documents")
      ul.append(...layout.sections.flatMap((section) => section.rows.map((row) => renderRow(row, groupNames, hasGroups))))
      list.classList.remove("has-sections")
      list.replaceChildren(ul)
      return
    }
    list.classList.add("has-sections")
    const elements = layout.sections.map((section, index) => {
      const element = document.createElement("section")
      element.className = `x-sidebar-section is-${section.kind}`
      element.dataset["sectionKey"] = section.key
      const listId = `x-sidebar-section-${index}`
      const isCollapsed = (section.kind === "group" || section.kind === "templates") && collapsedSections.has(section.key)
      if (isCollapsed) element.classList.add("is-folded")
      if (isCollapsed && section.rows.some((row) => row.id === currentId)) element.classList.add("has-current")
      const ul = document.createElement("ul")
      ul.className = "x-sidebar-section-list"
      ul.id = listId
      ul.setAttribute("aria-label", section.name)
      ul.hidden = isCollapsed
      ul.append(...section.rows.map((row) => renderRow(row, groupNames, hasGroups)))
      element.append(renderSectionHeader(section, listId, isCollapsed, groups.length), ul)
      const target = targetOfSection(section)
      if (target) bindDrop(element, target)
      if (section.kind === "group" && section.groupId !== undefined) bindGroupDrop(element, section.groupId)
      return element
    })
    list.replaceChildren(...elements)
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
    render()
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

    focusAfterGroupDelete(index: number): void {
      render()
      const groups = documentIndex.listGroups()
      const next = groups[Math.min(index, groups.length - 1)]
      if (next) focusSectionButton(groupKey(next.id), ".x-sidebar-section-toggle")
      else newGroupButton.focus()
    },

    destroy(): void {
      unsubscribe()
    },
  }
}
