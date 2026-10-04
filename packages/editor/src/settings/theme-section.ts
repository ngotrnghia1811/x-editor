import { isThemeName, THEME_LABELS, THEME_NAMES, type ThemeState } from "../themes"
import type { SettingsSection } from "./settings-registry"

// Unit 26A: the "Theme" section of Settings. It shows the theme of the open
// document, the same synced value as the theme list in the toolbar, and a
// button that opens the theme picker with its live preview.

export const THEME_SECTION_ID = "theme"

export interface ThemeSectionOptions {
  // Opens the theme picker (`theme-picker/theme-picker.ts`) for the theme
  // of the open document. The picker opens above the dialog, and its close
  // puts the focus back on the button.
  openPicker(state: ThemeState): void
}

export interface ThemeSection {
  section: SettingsSection
  // Binds the section to the theme of the open document, or to no
  // document.
  bind(state: ThemeState | null): void
}

const SELECT_ID = "x-settings-theme-select"

export function createThemeSection(options: ThemeSectionOptions): ThemeSection {
  const root = document.createElement("div")
  root.className = "x-settings-theme"

  const note = document.createElement("p")
  note.className = "x-settings-note"

  const row = document.createElement("div")
  row.className = "x-settings-row"

  const label = document.createElement("label")
  label.className = "x-settings-label"
  label.htmlFor = SELECT_ID
  label.textContent = "Theme of this document"

  const select = document.createElement("select")
  select.className = "x-settings-select"
  select.id = SELECT_ID
  for (const name of THEME_NAMES) {
    const option = document.createElement("option")
    option.value = name
    option.textContent = THEME_LABELS[name]
    select.appendChild(option)
  }

  const pickerButton = document.createElement("button")
  pickerButton.type = "button"
  pickerButton.className = "x-settings-button x-settings-theme-picker"
  pickerButton.textContent = "Choose theme\u2026"
  pickerButton.setAttribute("aria-haspopup", "dialog")

  row.append(label, select, pickerButton)
  root.append(note, row)

  let state: ThemeState | null = null
  let unsubscribe: (() => void) | null = null

  function paint(): void {
    const bound = state !== null
    select.disabled = !bound
    pickerButton.disabled = !bound
    note.textContent = bound
      ? "The theme belongs to the open document. Every machine shows the same theme for this document."
      : "No document is open."
    if (state) select.value = state.get()
  }

  select.addEventListener("change", () => {
    if (state && isThemeName(select.value)) state.set(select.value)
  })

  pickerButton.addEventListener("click", () => {
    if (state) options.openPicker(state)
  })

  paint()

  return {
    section: { id: THEME_SECTION_ID, label: "Theme", render: () => root, onShow: paint },
    bind(next): void {
      unsubscribe?.()
      unsubscribe = null
      state = next
      // A change from the toolbar, the picker, or another machine shows
      // here at once.
      if (next) unsubscribe = next.subscribe(paint)
      paint()
    },
  }
}
