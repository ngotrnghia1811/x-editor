import type { EditorView } from "@milkdown/kit/prose/view"
import { nextMenuPosition } from "../markdown/color-logic"
import { setSizeCommand, sizeAtSelection } from "../markdown/size-commands"
import { parseTypedSize, SIZE_LABEL, SIZE_MAX, SIZE_MIN, sizeCommandName, sizeMenuEntries, type SizeMenuEntry } from "../markdown/size-logic"

// Unit 37B: the size box of the toolbar, like the one of Google Docs. A
// number box and a list: "Default", then 8, 9, 10, 11, 12, 14, 18, 24, 30,
// 36, 48, 60, and 72 points. A whole number from 8 to 72 typed in the box
// and Enter gives any other size. The logic of the marks is in
// `markdown/size-commands.ts`, and the rules of the numbers in
// `markdown/size-logic.ts`. The keys of the list are the keys of the colour
// menu (`nextMenuPosition`, one column).
//
// The selection of the editor keeps its range: the menu changes the mark with
// one transaction, and gives the focus back to the editor, which draws the
// same selection again. A tap on the iPad works as a click, because each
// entry is a native button. On a touch screen the menu does not focus the
// number box at once, so the soft keyboard stays closed until the user taps
// the box.

export interface SizeMenu {
  // Opens the menu below `anchor`, or below the caret with no anchor (the
  // palette command), or closes it when it is open.
  toggle(anchor?: HTMLElement | null): void
  isOpen(): boolean
  close(): void
  destroy(): void
}

export interface SizeMenuOptions {
  view: () => EditorView | null
  // Runs after a pick and after the menu closes, so the toolbar shows the
  // state of now.
  onChange: () => void
}

export function createSizeMenu(options: SizeMenuOptions): SizeMenu {
  const entries = sizeMenuEntries()
  const menu = document.createElement("div")
  menu.className = "x-size-menu"
  menu.setAttribute("role", "menu")
  menu.setAttribute("aria-label", SIZE_LABEL)
  menu.hidden = true

  const input = document.createElement("input")
  input.type = "text"
  input.inputMode = "numeric"
  input.className = "x-size-menu-input"
  input.autocomplete = "off"
  input.spellcheck = false
  input.placeholder = `${SIZE_MIN} to ${SIZE_MAX}`
  input.setAttribute("aria-label", `${SIZE_LABEL} in points, ${SIZE_MIN} to ${SIZE_MAX}. Press Enter to set it.`)
  input.dataset.testid = "size-menu-input"
  const unit = document.createElement("span")
  unit.className = "x-size-menu-unit"
  unit.textContent = "pt"
  unit.setAttribute("aria-hidden", "true")
  const field = document.createElement("div")
  field.className = "x-size-menu-field"
  field.append(input, unit)
  menu.appendChild(field)

  const list = document.createElement("div")
  list.className = "x-size-menu-list"
  list.setAttribute("role", "group")
  list.setAttribute("aria-label", "Sizes")
  menu.appendChild(list)

  const buttons: HTMLButtonElement[] = entries.map((entry) => {
    const button = document.createElement("button")
    button.type = "button"
    button.className = "x-size-menu-item"
    button.setAttribute("role", "menuitemradio")
    button.setAttribute("aria-checked", "false")
    button.tabIndex = -1
    button.dataset.size = entry.size === null ? "default" : String(entry.size)
    button.setAttribute("aria-label", `${SIZE_LABEL}: ${sizeCommandName(entry.size)}`)
    button.textContent = entry.label
    button.addEventListener("click", () => pick(entry))
    list.appendChild(button)
    return button
  })

  let mounted = false
  let open = false
  let anchorElement: HTMLElement | null = null

  function pick(entry: SizeMenuEntry): void {
    const view = options.view()
    if (view) setSizeCommand(entry.size)(view.state, (tr) => view.dispatch(tr))
    close()
  }

  function applyTyped(): void {
    const size = parseTypedSize(input.value)
    if (size === null) {
      input.setAttribute("aria-invalid", "true")
      return
    }
    pick({ size, label: String(size) })
  }

  input.addEventListener("input", () => input.removeAttribute("aria-invalid"))

  function focusRow(row: number): void {
    buttons.forEach((button) => {
      button.tabIndex = -1
    })
    const target = buttons[row]
    if (!target) return
    target.tabIndex = 0
    target.focus()
  }

  menu.addEventListener("keydown", (event) => {
    if (event.key === "Escape" || event.key === "Tab") {
      event.preventDefault()
      close()
      return
    }
    if (event.target === input) {
      if (event.key === "Enter") {
        event.preventDefault()
        applyTyped()
      } else if (event.key === "ArrowDown") {
        event.preventDefault()
        focusRow(Math.max(0, buttons.findIndex((button) => button.getAttribute("aria-checked") === "true")))
      }
      return
    }
    const row = buttons.indexOf(document.activeElement as HTMLButtonElement)
    if (row < 0) return
    // Up on the first entry goes back to the number box.
    if (event.key === "ArrowUp" && row === 0) {
      event.preventDefault()
      input.focus()
      input.select()
      return
    }
    const next = nextMenuPosition(event.key, { column: 0, row }, 1, buttons.length)
    if (!next) return
    event.preventDefault()
    focusRow(next.row)
  })

  // A press outside the menu closes it, and leaves the focus where the
  // press puts it.
  function onOutsidePointer(event: PointerEvent): void {
    if (!open) return
    const target = event.target as Node | null
    if (target && (menu.contains(target) || anchorElement?.contains(target))) return
    close({ focusEditor: false })
  }

  function place(anchor: HTMLElement | null): void {
    const view = options.view()
    let left = 16
    let top = 16
    if (anchor) {
      const rect = anchor.getBoundingClientRect()
      left = rect.left
      top = rect.bottom + 4
    } else if (view) {
      const caret = view.coordsAtPos(view.state.selection.to)
      left = caret.left
      top = caret.bottom + 4
    }
    menu.style.left = "0px"
    menu.style.top = "0px"
    const width = menu.offsetWidth
    const height = menu.offsetHeight
    // The menu stays inside the window.
    menu.style.left = `${Math.max(8, Math.min(left, window.innerWidth - width - 8))}px`
    menu.style.top = `${Math.max(8, Math.min(top, window.innerHeight - height - 8))}px`
  }

  function show(anchor: HTMLElement | null): void {
    const view = options.view()
    if (!view) return
    if (!mounted) {
      document.body.appendChild(menu)
      mounted = true
    }
    anchorElement = anchor
    const current = sizeAtSelection(view.state)
    const name = current.size === null ? (current.mixed ? "" : "default") : String(current.size)
    for (const button of buttons) button.setAttribute("aria-checked", String(button.dataset.size === name))
    input.value = current.size === null ? "" : String(current.size)
    input.removeAttribute("aria-invalid")
    anchor?.setAttribute("aria-expanded", "true")
    menu.hidden = false
    open = true
    place(anchor)
    document.addEventListener("pointerdown", onOutsidePointer, true)
    if (window.matchMedia?.("(pointer: coarse)").matches) {
      focusRow(Math.max(0, buttons.findIndex((button) => button.getAttribute("aria-checked") === "true")))
    } else {
      input.focus()
      input.select()
    }
    options.onChange()
  }

  function close(how: { focusEditor?: boolean } = {}): void {
    if (!open) return
    open = false
    menu.hidden = true
    anchorElement?.setAttribute("aria-expanded", "false")
    anchorElement = null
    document.removeEventListener("pointerdown", onOutsidePointer, true)
    if (how.focusEditor !== false) options.view()?.focus()
    options.onChange()
  }

  return {
    toggle(anchor) {
      if (open) close()
      else show(anchor ?? null)
    },
    isOpen: () => open,
    close: () => close(),
    destroy() {
      close({ focusEditor: false })
      menu.remove()
    },
  }
}
