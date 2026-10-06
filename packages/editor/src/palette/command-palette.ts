import type { PaletteItem } from "./palette-commands"
import { filterByLabel, formatShortcut, moveActiveIndex } from "./palette-logic"

export interface PaletteOpenOptions {
  // The dialog's visible title and accessible name.
  title: string
  // The accessible name of the text field.
  inputLabel: string
  placeholder: string
  // The text under the field when no row matches.
  emptyText: string
  items: readonly PaletteItem[]
  // Unit 24C, O1: gives the rows for the typed text. When absent, the rows
  // are the items whose label holds the text (`filterByLabel`).
  search?: (query: string) => PaletteItem[]
  // Unit 27A: the text in the field when the palette opens, for example
  // ">" for commands only. The caret goes after it.
  initialQuery?: string
  // Unit 27D, W2: runs in place of `CommandPaletteOptions.onClose` when this
  // list closes, for example to put the focus back on the "Move" button of
  // a sidebar row that opened the list.
  onClose?: () => void
}

export interface CommandPaletteOptions {
  isMac: boolean
  // Runs every time the palette closes. `main.ts` passes a function that
  // focuses the open document's editor.
  onClose: () => void
}

export interface CommandPalette {
  element: HTMLElement
  // Opens the palette with a new list, or replaces the list of an open one.
  open(options: PaletteOpenOptions): void
  close(): void
  isOpen(): boolean
}

const LIST_ID = "x-palette-list"
const TITLE_ID = "x-palette-title"

function optionId(index: number): string {
  return `x-palette-option-${index}`
}

// Round 19, I1 and I2: one palette shell. `main.ts` creates this once,
// outside every document session, because the list must work across a
// document switch. Unit 27A: `main.ts` opens one list of commands,
// documents, and text matches (`Mod-p`), or the same list with ">" typed
// for commands only (`Mod-Shift-p`). A row with a `group` gets a small
// heading above the first row of its group.
//
// Accessibility follows the WAI-ARIA combobox pattern: focus stays in the
// text field the whole time, and `aria-activedescendant` on the field names
// the active row of the listbox. A screen reader reads that row, and the
// user never has to move focus into the list.
export function createCommandPalette(options: CommandPaletteOptions): CommandPalette {
  const backdrop = document.createElement("div")
  backdrop.className = "x-palette-backdrop"
  backdrop.hidden = true

  const dialog = document.createElement("div")
  dialog.className = "x-palette"
  dialog.setAttribute("role", "dialog")
  dialog.setAttribute("aria-modal", "true")
  dialog.setAttribute("aria-labelledby", TITLE_ID)

  const title = document.createElement("h2")
  title.className = "x-palette-title"
  title.id = TITLE_ID

  const input = document.createElement("input")
  input.type = "text"
  input.className = "x-palette-input"
  input.autocomplete = "off"
  input.spellcheck = false
  input.setAttribute("role", "combobox")
  input.setAttribute("aria-autocomplete", "list")
  input.setAttribute("aria-expanded", "true")
  input.setAttribute("aria-controls", LIST_ID)

  const list = document.createElement("ul")
  list.className = "x-palette-list"
  list.id = LIST_ID
  list.setAttribute("role", "listbox")

  const empty = document.createElement("p")
  empty.className = "x-palette-empty"
  empty.hidden = true

  dialog.append(title, input, list, empty)
  backdrop.appendChild(dialog)

  let allItems: readonly PaletteItem[] = []
  let search: ((query: string) => PaletteItem[]) | undefined
  let shown: PaletteItem[] = []
  // The option rows, without the group headings, in the order of `shown`.
  let optionRows: HTMLElement[] = []
  let activeIndex = -1
  let closeHandler: () => void = options.onClose

  function paintActive(): void {
    optionRows.forEach((row, index) => {
      const active = index === activeIndex
      row.classList.toggle("is-active", active)
      row.setAttribute("aria-selected", String(active))
    })
    if (activeIndex < 0) {
      input.removeAttribute("aria-activedescendant")
      return
    }
    input.setAttribute("aria-activedescendant", optionId(activeIndex))
    const row = optionRows[activeIndex]
    // The first row of a group brings its heading into view too.
    const heading = row?.previousElementSibling
    if (heading instanceof HTMLElement && heading.classList.contains("x-palette-group")) heading.scrollIntoView({ block: "nearest" })
    row?.scrollIntoView({ block: "nearest" })
  }

  function renderRows(): void {
    shown = search ? search(input.value) : filterByLabel(allItems, input.value)
    activeIndex = shown.length > 0 ? 0 : -1
    optionRows = shown.map((item, index) => {
        const row = document.createElement("li")
        row.className = "x-palette-option"
        row.id = optionId(index)
        row.setAttribute("role", "option")

        const label = document.createElement("span")
        label.className = "x-palette-option-label"
        label.textContent = item.label
        if (item.snippet) {
          // Unit 24C, O1: the title on the first line, and the text around
          // the match on a second line, with the match marked.
          const text = document.createElement("span")
          text.className = "x-palette-option-text"
          const snippet = document.createElement("span")
          snippet.className = "x-palette-option-snippet"
          const match = document.createElement("mark")
          match.textContent = item.snippet.match
          snippet.append(item.snippet.before, match, item.snippet.after)
          text.append(label, snippet)
          row.appendChild(text)
        } else {
          row.appendChild(label)
        }

        if (item.detail) {
          const detail = document.createElement("span")
          detail.className = "x-palette-option-detail"
          detail.textContent = item.detail
          row.appendChild(detail)
        }
        if (item.shortcut) {
          const shortcut = document.createElement("span")
          shortcut.className = "x-palette-option-shortcut"
          shortcut.textContent = formatShortcut(item.shortcut, options.isMac)
          row.appendChild(shortcut)
        }

        row.addEventListener("mousemove", () => {
          if (activeIndex === index) return
          activeIndex = index
          paintActive()
        })
        row.addEventListener("click", () => {
          activeIndex = index
          runActive()
        })
        return row
      })
    const children: HTMLElement[] = []
    let group: string | undefined
    shown.forEach((item, index) => {
      if (item.group && item.group !== group) {
        const heading = document.createElement("li")
        heading.className = "x-palette-group"
        heading.setAttribute("role", "presentation")
        heading.textContent = item.group
        children.push(heading)
      }
      group = item.group
      const row = optionRows[index]
      if (row) children.push(row)
    })
    list.replaceChildren(...children)
    empty.hidden = shown.length > 0
    paintActive()
  }

  function isOpen(): boolean {
    return !backdrop.hidden
  }

  function close(): void {
    if (!isOpen()) return
    backdrop.hidden = true
    closeHandler()
  }

  // WHY close first: the command runs against the editor, and `onClose`
  // puts focus and the text selection back into the editor before the
  // command reads them. A command that moves focus itself, for example
  // "Find and replace", still wins, because it runs last.
  function runActive(): void {
    const item = shown[activeIndex]
    if (!item) return
    close()
    item.run()
  }

  input.addEventListener("input", renderRows)

  input.addEventListener("keydown", (event) => {
    let handled = true
    if (event.key === "ArrowDown") {
      activeIndex = moveActiveIndex(activeIndex, 1, shown.length)
      paintActive()
    } else if (event.key === "ArrowUp") {
      activeIndex = moveActiveIndex(activeIndex, -1, shown.length)
      paintActive()
    } else if (event.key === "Enter") {
      runActive()
    } else if (event.key === "Escape") {
      close()
    } else if (event.key === "Tab") {
      // The field is the only focusable element in this modal dialog, so
      // Tab has nowhere to go inside it and must not leave it either.
    } else {
      handled = false
    }
    if (!handled) return
    event.preventDefault()
    // WHY: `find-replace-panel.ts` closes the find panel on an Escape that
    // reaches `window`. An Escape meant for this palette must not also
    // close that panel.
    event.stopPropagation()
  })

  // A click anywhere in the dialog must not take focus away from the text
  // field, or the arrow keys and Escape stop reaching this palette.
  dialog.addEventListener("mousedown", (event) => {
    if (event.target !== input) event.preventDefault()
  })

  backdrop.addEventListener("mousedown", (event) => {
    if (event.target !== backdrop) return
    // `preventDefault` keeps the browser from moving focus to the page body
    // after `close()` put it back into the editor.
    event.preventDefault()
    close()
  })

  return {
    element: backdrop,

    open(openOptions: PaletteOpenOptions): void {
      title.textContent = openOptions.title
      list.setAttribute("aria-label", openOptions.title)
      input.setAttribute("aria-label", openOptions.inputLabel)
      input.placeholder = openOptions.placeholder
      empty.textContent = openOptions.emptyText
      allItems = openOptions.items
      search = openOptions.search
      closeHandler = openOptions.onClose ?? options.onClose
      input.value = openOptions.initialQuery ?? ""
      renderRows()
      backdrop.hidden = false
      input.focus()
      input.setSelectionRange(input.value.length, input.value.length)
    },

    close,
    isOpen,
  }
}
