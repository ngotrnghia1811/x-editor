import type { EditorView } from "@milkdown/kit/prose/view"
import { backgroundScopeHint, colorsAtSelection, rememberPickedColor, setColorCommand } from "../markdown/color-commands"
import { COLOR_KIND_LABELS, colorMenuColumns, nextMenuPosition, type ColorMenuEntry } from "../markdown/color-logic"

// Unit 30D: the colour menu of the toolbar, like the one of Notion. Two
// columns, "Text color" and "Background color", each with "Default" and
// the 9 colours, each entry with a swatch and a name. The logic of the
// marks is in `markdown/color-commands.ts`, and the keys of the menu in
// `markdown/color-logic.ts` (`nextMenuPosition`).
//
// Unit 32A: the Background column ends with a hint that names where a pick
// goes now: the whole block (or the whole toggle) with nothing selected,
// or the selected text. WHY at the end of the column: the rows of the two
// columns stay level, so Left and Right still move to the same row.
//
// The selection of the editor keeps its range: the menu changes the marks
// with one transaction, and gives the focus back to the editor, which
// draws the same selection again. A tap on the iPad works the same way as
// a click, because each entry is a native button.

export interface ColorMenu {
  // Opens the menu below `anchor`, or below the caret with no anchor (the
  // palette command), or closes it when it is open.
  toggle(anchor?: HTMLElement | null): void
  isOpen(): boolean
  close(): void
  destroy(): void
}

export interface ColorMenuOptions {
  view: () => EditorView | null
  // Runs after a pick and after the menu closes, so the toolbar shows the
  // state of now.
  onChange: () => void
}

export function createColorMenu(options: ColorMenuOptions): ColorMenu {
  const columns = colorMenuColumns()
  const rows = columns[0]?.length ?? 0
  const menu = document.createElement("div")
  menu.className = "x-color-menu"
  menu.setAttribute("role", "menu")
  menu.setAttribute("aria-label", "Text and background color")
  menu.hidden = true

  const buttons: HTMLButtonElement[][] = columns.map((column) => {
    const group = document.createElement("div")
    group.className = "x-color-menu-column"
    group.setAttribute("role", "group")
    const kind = column[0]?.kind ?? "text"
    const heading = document.createElement("div")
    heading.className = "x-color-menu-heading"
    heading.id = `x-color-menu-heading-${kind}`
    heading.textContent = COLOR_KIND_LABELS[kind]
    group.setAttribute("aria-labelledby", heading.id)
    group.appendChild(heading)
    menu.appendChild(group)
    return column.map((entry) => {
      const button = document.createElement("button")
      button.type = "button"
      button.className = "x-color-menu-item"
      button.setAttribute("role", "menuitemradio")
      button.setAttribute("aria-checked", "false")
      button.tabIndex = -1
      button.dataset.kind = entry.kind
      button.dataset.name = entry.name ?? "default"
      button.setAttribute("aria-label", `${COLOR_KIND_LABELS[entry.kind]}: ${entry.label}`)
      const swatch = document.createElement("span")
      swatch.className = `x-color-menu-swatch x-color-menu-swatch-${entry.kind}`
      swatch.setAttribute("aria-hidden", "true")
      // The swatch takes the shade of the theme from the same variables as
      // the text (`markdown/colors.css`). The tint goes over the page colour
      // of the swatch, as it goes over the page.
      if (entry.kind === "text") {
        swatch.textContent = "A"
        if (entry.name) swatch.style.color = `var(--x-color-text-${entry.name})`
      } else if (entry.name) swatch.style.backgroundImage = `linear-gradient(var(--x-color-bg-${entry.name}), var(--x-color-bg-${entry.name}))`
      const label = document.createElement("span")
      label.className = "x-color-menu-label"
      label.textContent = entry.label
      button.append(swatch, label)
      button.addEventListener("click", () => pick(entry))
      group.appendChild(button)
      return button
    })
  })

  // The hint of the Background column.
  const hint = document.createElement("div")
  hint.className = "x-color-menu-hint"
  hint.dataset.testid = "color-menu-hint"
  const backgroundGroup = menu.querySelector<HTMLElement>(`[aria-labelledby="x-color-menu-heading-background"]`)
  backgroundGroup?.appendChild(hint)

  let mounted = false
  let open = false

  function pick(entry: ColorMenuEntry): void {
    const view = options.view()
    if (view) {
      setColorCommand(entry.kind, entry.name)(view.state, (tr) => view.dispatch(tr))
      rememberPickedColor(entry.name ? { kind: entry.kind, name: entry.name } : null)
    }
    close()
  }

  function focusAt(column: number, row: number): void {
    buttons.flat().forEach((button) => {
      button.tabIndex = -1
    })
    const target = buttons[column]?.[row]
    if (!target) return
    target.tabIndex = 0
    target.focus()
  }

  function positionOf(element: Element | null): { column: number; row: number } | null {
    for (let column = 0; column < buttons.length; column += 1) {
      const row = buttons[column]?.indexOf(element as HTMLButtonElement) ?? -1
      if (row >= 0) return { column, row }
    }
    return null
  }

  menu.addEventListener("keydown", (event) => {
    if (event.key === "Escape" || event.key === "Tab") {
      event.preventDefault()
      close()
      return
    }
    const position = positionOf(document.activeElement)
    if (!position) return
    const next = nextMenuPosition(event.key, position, buttons.length, rows)
    if (!next) return
    event.preventDefault()
    focusAt(next.column, next.row)
  })

  // A press outside the menu closes it, and leaves the focus where the
  // press puts it.
  function onOutsidePointer(event: PointerEvent): void {
    if (!open) return
    const target = event.target as Node | null
    if (target && (menu.contains(target) || anchorElement?.contains(target))) return
    close({ focusEditor: false })
  }

  let anchorElement: HTMLElement | null = null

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
    const current = colorsAtSelection(view.state)
    hint.textContent = backgroundScopeHint(view.state)
    for (const column of buttons) {
      for (const button of column) {
        const kind = button.dataset.kind === "background" ? "background" : "text"
        const name = current[kind] ?? "default"
        button.setAttribute("aria-checked", String(button.dataset.name === name))
      }
    }
    anchor?.setAttribute("aria-expanded", "true")
    menu.hidden = false
    open = true
    place(anchor)
    document.addEventListener("pointerdown", onOutsidePointer, true)
    const textRow = buttons[0]?.findIndex((button) => button.getAttribute("aria-checked") === "true") ?? 0
    focusAt(0, Math.max(0, textRow))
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
