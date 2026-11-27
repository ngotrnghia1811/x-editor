import { EMOJI_GROUPS, gridMoveIndex, iconFromInput, ICON_GRID_COLUMNS, ICON_INPUT_HINT } from "./item-icon-logic"
import { placeMenu, type Rect } from "./row-menu-logic"

// Unit 38F (Q-A 34.3): the small emoji picker of "Choose icon". Drawn by the
// page, with no library, so it works in a browser and on the iPad too. One
// picker at a time. `sidebar.ts` opens it and stores the pick in the synced
// index. This module owns the DOM, the keys, and the ways to close.
//
// Keys: the arrow keys move between the emoji, Enter and Space pick one,
// Escape closes the picker, and Tab goes on to the text field and its button.
// A click outside, a resize, and the loss of focus of the window close it.

export type IconPickerCloseReason = "pick" | "escape" | "outside"

export interface IconPickerRequest {
  // The accessible name, for example "Choose icon for Notes".
  label: string
  anchor: Rect
  // The emoji of the document, or null. It shows as pressed.
  current: string | null
  // Runs after the picker closed.
  onPick(icon: string): void
  // Runs after every close.
  onClose(reason: IconPickerCloseReason): void
}

export interface IconPicker {
  open(request: IconPickerRequest): void
  close(reason?: IconPickerCloseReason): void
  isOpen(): boolean
  contains(node: Node | null): boolean
}

export function createIconPicker(): IconPicker {
  let root: HTMLDivElement | null = null
  let current: IconPickerRequest | null = null
  let removeListeners: (() => void) | null = null

  function emojiButtons(): HTMLButtonElement[] {
    return root ? Array.from(root.querySelectorAll<HTMLButtonElement>(".x-icon-picker-emoji")) : []
  }

  function close(reason: IconPickerCloseReason = "escape"): void {
    const done = current
    if (!root || !done) return
    root.remove()
    root = null
    current = null
    removeListeners?.()
    removeListeners = null
    done.onClose(reason)
  }

  function pick(icon: string): void {
    const done = current
    if (!done) return
    // WHY pick before close: the pick changes the index, and the sidebar draws
    // the row again. The close then puts the focus on the new "..." button.
    done.onPick(icon)
    close("pick")
  }

  function build(request: IconPickerRequest): HTMLDivElement {
    const element = document.createElement("div")
    element.className = "x-icon-picker"
    element.setAttribute("role", "dialog")
    element.setAttribute("aria-label", request.label)
    element.tabIndex = -1
    // A right click on the picker must not open the menu of the page.
    element.addEventListener("contextmenu", (event) => event.preventDefault())

    for (const group of EMOJI_GROUPS) {
      const label = document.createElement("div")
      label.className = "x-icon-picker-label"
      label.textContent = group.label
      const grid = document.createElement("div")
      grid.className = "x-icon-picker-grid"
      grid.setAttribute("role", "group")
      grid.setAttribute("aria-label", group.label)
      for (const emoji of group.emoji) {
        const button = document.createElement("button")
        button.type = "button"
        button.className = "x-icon-picker-emoji"
        button.dataset["icon"] = emoji
        button.setAttribute("aria-label", emoji)
        button.setAttribute("aria-pressed", String(emoji === request.current))
        button.textContent = emoji
        button.addEventListener("click", (event) => {
          event.stopPropagation()
          pick(emoji)
        })
        grid.append(button)
      }
      element.append(label, grid)
    }

    const form = document.createElement("form")
    form.className = "x-icon-picker-form"
    const input = document.createElement("input")
    input.type = "text"
    input.className = "x-icon-picker-input"
    input.placeholder = "Any emoji"
    input.setAttribute("aria-label", "Any emoji")
    input.autocomplete = "off"
    input.spellcheck = false
    const apply = document.createElement("button")
    apply.type = "submit"
    apply.className = "x-icon-picker-apply"
    apply.textContent = "Use"
    const hint = document.createElement("div")
    hint.className = "x-icon-picker-hint"
    hint.setAttribute("role", "status")
    form.addEventListener("submit", (event) => {
      event.preventDefault()
      event.stopPropagation()
      const icon = iconFromInput(input.value)
      if (icon === null) {
        hint.textContent = ICON_INPUT_HINT
        input.setAttribute("aria-invalid", "true")
        input.focus({ preventScroll: true })
        return
      }
      pick(icon)
    })
    input.addEventListener("input", () => {
      hint.textContent = ""
      input.removeAttribute("aria-invalid")
    })
    form.append(input, apply)
    element.append(form, hint)

    element.addEventListener("keydown", (event) => {
      const list = emojiButtons()
      const at = list.indexOf(document.activeElement as HTMLButtonElement)
      if (at < 0) return
      const next = gridMoveIndex(at, event.key, ICON_GRID_COLUMNS, list.length)
      if (next === null) return
      event.preventDefault()
      list[next]?.focus({ preventScroll: true })
    })
    return element
  }

  function open(request: IconPickerRequest): void {
    if (current) close("outside")
    current = request
    const element = build(request)
    root = element
    document.body.appendChild(element)
    // Measure first, then place. The picker is fixed, so its size does not
    // depend on its place.
    element.style.left = "0px"
    element.style.top = "0px"
    const box = element.getBoundingClientRect()
    const viewport = { width: document.documentElement.clientWidth, height: document.documentElement.clientHeight }
    const place = placeMenu(request.anchor, { width: box.width, height: box.height }, viewport)
    element.style.left = `${place.left}px`
    element.style.top = `${place.top}px`
    const pressed = element.querySelector<HTMLButtonElement>('.x-icon-picker-emoji[aria-pressed="true"]')
    const first = pressed ?? element.querySelector<HTMLButtonElement>(".x-icon-picker-emoji")
    if (first) first.focus({ preventScroll: true })
    else element.focus({ preventScroll: true })

    const onPointerDown = (event: PointerEvent): void => {
      const target = event.target instanceof Node ? event.target : null
      if (root?.contains(target)) return
      close("outside")
    }
    const onWindowBlur = (): void => close("outside")
    const onEscape = (event: KeyboardEvent): void => {
      if (event.key !== "Escape") return
      event.preventDefault()
      // WHY: an Escape that reaches `window` closes the find panel
      // (`find-replace-panel.ts`).
      event.stopPropagation()
      close("escape")
    }
    document.addEventListener("pointerdown", onPointerDown, true)
    window.addEventListener("blur", onWindowBlur)
    window.addEventListener("resize", onWindowBlur)
    window.addEventListener("keydown", onEscape, true)
    removeListeners = () => {
      document.removeEventListener("pointerdown", onPointerDown, true)
      window.removeEventListener("blur", onWindowBlur)
      window.removeEventListener("resize", onWindowBlur)
      window.removeEventListener("keydown", onEscape, true)
    }
  }

  return {
    open,
    close,
    isOpen: () => current !== null,
    contains: (node) => root?.contains(node) === true,
  }
}
