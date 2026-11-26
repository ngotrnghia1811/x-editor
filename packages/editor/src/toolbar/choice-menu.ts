import { nextMenuPosition } from "../markdown/color-logic"

// Unit 38A: a small menu of choices under a toolbar button. The heading
// button uses it: Paragraph, then Heading 1 to 6, with the current one marked.
// WHY a menu and not a native select: the button must look like the other
// tools, one small square, and a native select cannot draw that. The keys are
// the keys of the colour menu and the size menu (`nextMenuPosition`, one
// column). Enter and Space press a native button, so they pick the row.

export interface ChoiceOption {
  value: string
  label: string
}

export interface ChoiceMenuSpec {
  // The accessible name of the menu, for example "Text style".
  label: string
  options: ReadonlyArray<ChoiceOption>
  current: string
  // Runs after the menu closed.
  onPick: (value: string) => void
}

export interface ChoiceMenu {
  // Opens the menu below `anchor`, or closes it when it is open for `anchor`.
  toggle(anchor: HTMLElement, spec: ChoiceMenuSpec): void
  isOpen(): boolean
  close(): void
  destroy(): void
}

export interface ChoiceMenuOptions {
  // Runs after the menu opens or closes, so the toolbar shows the state of
  // now.
  onChange: () => void
}

export function createChoiceMenu(options: ChoiceMenuOptions): ChoiceMenu {
  const menu = document.createElement("div")
  menu.className = "x-choice-menu"
  menu.setAttribute("role", "menu")
  menu.hidden = true

  let mounted = false
  let open = false
  let anchorElement: HTMLElement | null = null
  let buttons: HTMLButtonElement[] = []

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
      close({ focusAnchor: true })
      return
    }
    const row = buttons.indexOf(document.activeElement as HTMLButtonElement)
    if (row < 0) return
    const next = nextMenuPosition(event.key, { column: 0, row }, 1, buttons.length)
    if (!next) return
    event.preventDefault()
    focusRow(next.row)
  })

  // A press outside the menu closes it, and leaves the focus where the press
  // puts it.
  function onOutsidePointer(event: PointerEvent): void {
    if (!open) return
    const target = event.target as Node | null
    if (target && (menu.contains(target) || anchorElement?.contains(target))) return
    close({ focusAnchor: false })
  }

  function place(anchor: HTMLElement): void {
    const rect = anchor.getBoundingClientRect()
    menu.style.left = "0px"
    menu.style.top = "0px"
    const width = menu.offsetWidth
    const height = menu.offsetHeight
    // The menu stays inside the window.
    menu.style.left = `${Math.max(8, Math.min(rect.left, window.innerWidth - width - 8))}px`
    menu.style.top = `${Math.max(8, Math.min(rect.bottom + 4, window.innerHeight - height - 8))}px`
  }

  function show(anchor: HTMLElement, spec: ChoiceMenuSpec): void {
    if (!mounted) {
      document.body.appendChild(menu)
      mounted = true
    }
    anchorElement = anchor
    menu.setAttribute("aria-label", spec.label)
    menu.replaceChildren()
    buttons = spec.options.map((option) => {
      const button = document.createElement("button")
      button.type = "button"
      button.className = "x-choice-menu-item"
      button.setAttribute("role", "menuitemradio")
      button.setAttribute("aria-checked", String(option.value === spec.current))
      button.tabIndex = -1
      button.dataset.value = option.value
      button.textContent = option.label
      button.addEventListener("click", () => {
        close({ focusAnchor: false })
        spec.onPick(option.value)
      })
      menu.appendChild(button)
      return button
    })
    anchor.setAttribute("aria-expanded", "true")
    menu.hidden = false
    open = true
    place(anchor)
    document.addEventListener("pointerdown", onOutsidePointer, true)
    focusRow(Math.max(0, buttons.findIndex((button) => button.getAttribute("aria-checked") === "true")))
    options.onChange()
  }

  function close(how: { focusAnchor?: boolean } = {}): void {
    if (!open) return
    open = false
    menu.hidden = true
    const anchor = anchorElement
    anchor?.setAttribute("aria-expanded", "false")
    anchorElement = null
    document.removeEventListener("pointerdown", onOutsidePointer, true)
    if (how.focusAnchor === true) anchor?.focus()
    options.onChange()
  }

  return {
    toggle(anchor, spec) {
      if (open && anchorElement === anchor) close({ focusAnchor: false })
      else {
        if (open) close({ focusAnchor: false })
        show(anchor, spec)
      }
    },
    isOpen: () => open,
    close: () => close({ focusAnchor: false }),
    destroy() {
      close({ focusAnchor: false })
      menu.remove()
    },
  }
}
