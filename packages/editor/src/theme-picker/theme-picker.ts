import { THEME_LABELS, THEME_NAMES, type ThemeName, type ThemeState } from "../themes"
import {
  columnsFromTops,
  createThemePickerController,
  pickerKeyAction,
  type ThemeDisplay,
  type ThemePickerController,
} from "./theme-picker-logic"

export interface ThemePicker {
  element: HTMLElement
  // Opens the picker for the open document. `themeState` is the theme of
  // that document. The focus goes back to the element that had it now.
  open(themeState: ThemeState): void
  // Closes with no choice: the page shows the committed theme again.
  close(): void
  isOpen(): boolean
}

const TITLE_ID = "x-theme-picker-title"

function cardId(theme: ThemeName): string {
  return `x-theme-card-${theme}`
}

// Round 22 (Unit 22C), theme preview picker. One picker for the whole page,
// created once in `main.ts`, like the command palette. Each theme is a small
// card that draws itself in its own theme: the inner preview box carries
// `data-x-theme`, so the `[data-x-theme="..."]` rule of `style.css` gives
// it the theme's own colours and fonts, with no second copy of any value.
//
// A card under the pointer or with the keyboard focus previews its theme on
// the whole page through `ThemeDisplay`. Only Enter, Space, or a click
// writes the theme to the document (`theme-picker-logic.ts`).
//
// Accessibility: a listbox of options, one per theme. The option of the
// committed theme has `aria-selected="true"`. The keyboard focus moves
// between the options (roving tabindex), and each option is labelled with
// the theme name.
// Unit 30C: `machineColorsHint` gives a note while the Color theme of Page
// setup sets the colours on this machine. The cards still show the colours
// of each theme, and a choice still writes the theme of the document.
export interface ThemePickerOptions {
  machineColorsHint?: () => string | null
}

export function createThemePicker(display: ThemeDisplay, pickerOptions: ThemePickerOptions = {}): ThemePicker {
  const backdrop = document.createElement("div")
  backdrop.className = "x-theme-picker-backdrop"
  backdrop.hidden = true

  const dialog = document.createElement("div")
  dialog.className = "x-theme-picker"
  dialog.setAttribute("role", "dialog")
  dialog.setAttribute("aria-modal", "true")
  dialog.setAttribute("aria-labelledby", TITLE_ID)

  const title = document.createElement("h2")
  title.className = "x-theme-picker-title"
  title.id = TITLE_ID
  title.textContent = "Choose theme"

  const hint = document.createElement("p")
  hint.className = "x-theme-picker-hint"
  hint.textContent = "Arrow keys preview. Enter chooses. Escape keeps the current theme."

  const machineNote = document.createElement("p")
  machineNote.className = "x-theme-picker-hint x-theme-picker-machine"
  machineNote.hidden = true

  const list = document.createElement("ul")
  list.className = "x-theme-picker-list"
  list.setAttribute("role", "listbox")
  list.setAttribute("aria-labelledby", TITLE_ID)

  const cards = THEME_NAMES.map((theme) => {
    const card = document.createElement("li")
    card.className = "x-theme-card"
    card.id = cardId(theme)
    card.setAttribute("role", "option")
    card.setAttribute("aria-selected", "false")
    card.setAttribute("aria-label", THEME_LABELS[theme])
    card.dataset.theme = theme
    card.tabIndex = -1

    const preview = document.createElement("div")
    preview.className = "x-theme-card-preview"
    preview.dataset.xTheme = theme
    preview.setAttribute("aria-hidden", "true")

    const heading = document.createElement("span")
    heading.className = "x-theme-card-heading"
    heading.textContent = "Heading"

    const body = document.createElement("span")
    body.className = "x-theme-card-body"
    body.textContent = "Body text sample"

    const accent = document.createElement("span")
    accent.className = "x-theme-card-accent"

    preview.append(heading, body, accent)

    const name = document.createElement("span")
    name.className = "x-theme-card-name"
    name.textContent = THEME_LABELS[theme]
    name.setAttribute("aria-hidden", "true")

    card.append(preview, name)
    return card
  })
  list.append(...cards)

  dialog.append(title, hint, machineNote, list)
  backdrop.appendChild(dialog)

  let controller: ThemePickerController | null = null
  let themeState: ThemeState | null = null
  let unsubscribe: (() => void) | null = null
  let opener: HTMLElement | null = null
  let focusedIndex = 0

  function themeAt(index: number): ThemeName {
    return THEME_NAMES[index] ?? "default"
  }

  function paintCommitted(): void {
    const committed = themeState?.get()
    for (const card of cards) {
      card.setAttribute("aria-selected", String(card.dataset.theme === committed))
    }
  }

  function focusCard(index: number): void {
    const card = cards[index]
    if (!card) return
    cards.forEach((other) => {
      other.tabIndex = other === card ? 0 : -1
    })
    focusedIndex = index
    card.focus()
    card.scrollIntoView({ block: "nearest" })
  }

  function columns(): number {
    return columnsFromTops(cards.map((card) => card.offsetTop))
  }

  function finish(): void {
    unsubscribe?.()
    unsubscribe = null
    themeState = null
    controller = null
    backdrop.hidden = true
    const target = opener
    opener = null
    if (target?.isConnected) target.focus()
  }

  function close(): void {
    if (!controller) return
    controller.cancel()
    finish()
  }

  function choose(index: number): void {
    if (!controller) return
    controller.choose(themeAt(index))
    finish()
  }

  cards.forEach((card, index) => {
    card.addEventListener("focus", () => {
      focusedIndex = index
      controller?.preview(themeAt(index))
    })
    card.addEventListener("mouseenter", () => controller?.preview(themeAt(index)))
    card.addEventListener("click", () => choose(index))
  })

  // The pointer left the cards: the preview goes back to the card with the
  // keyboard focus.
  list.addEventListener("mouseleave", () => controller?.preview(themeAt(focusedIndex)))

  dialog.addEventListener("keydown", (event) => {
    if (event.key === "Tab") {
      // The cards are the only focusable elements in this modal dialog.
      event.preventDefault()
      event.stopPropagation()
      return
    }
    const action = pickerKeyAction(event.key, focusedIndex, cards.length, columns())
    if (!action) return
    event.preventDefault()
    // WHY: `find-replace-panel.ts` closes the find panel, and focus mode
    // ends, on an Escape that reaches `window`. An Escape meant for this
    // picker must do neither.
    event.stopPropagation()
    if (action.kind === "move") focusCard(action.index)
    else if (action.kind === "choose") choose(focusedIndex)
    else close()
  })

  backdrop.addEventListener("mousedown", (event) => {
    if (event.target !== backdrop) return
    event.preventDefault()
    close()
  })

  return {
    element: backdrop,

    open(state: ThemeState): void {
      if (controller) close()
      themeState = state
      opener = document.activeElement instanceof HTMLElement ? document.activeElement : null
      controller = createThemePickerController({ display, commit: (theme) => state.set(theme) })
      controller.open()
      // A remote change of the theme moves the committed mark. The page
      // keeps the preview (`ThemeDisplay`).
      unsubscribe = state.subscribe(paintCommitted)
      paintCommitted()
      const machineHint = pickerOptions.machineColorsHint?.() ?? null
      machineNote.hidden = machineHint === null
      machineNote.textContent = machineHint ?? ""
      backdrop.hidden = false
      const committedIndex = THEME_NAMES.indexOf(state.get())
      focusCard(committedIndex >= 0 ? committedIndex : 0)
    },

    close,
    isOpen: () => controller !== null,
  }
}
