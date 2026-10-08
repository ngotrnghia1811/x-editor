import type { LeftMarginSetting } from "../line-numbers/left-margin"
import type { LeftMargin } from "../line-numbers/line-numbers-logic"
import type { ThemeChoiceSetting } from "../page-setup/theme-choice"
import { machineColorsHint } from "../page-setup/theme-choice-logic"
import { isThemeName, THEME_LABELS, THEME_NAMES, type ThemeState } from "../themes"
import type { SettingsSection } from "./settings-registry"

// Unit 26A: the "Theme" section of Settings. It shows the theme of the open
// document, the same synced value as the theme list in the toolbar, and a
// button that opens the theme picker with its live preview.
// Unit 27A: it also holds "Left margin: Normal or Minimal", a view option
// of this machine. WHY here and not a new section: the margin changes how
// the document looks, like the theme, and one row needs no section of its
// own. The note under the row says that it applies to this machine only.

export const THEME_SECTION_ID = "theme"

export interface ThemeSectionOptions {
  // Opens the theme picker (`theme-picker/theme-picker.ts`) for the theme
  // of the open document. The picker opens above the dialog, and its close
  // puts the focus back on the button.
  openPicker(state: ThemeState): void
  // Unit 27A: the page-wide "Left margin" setting.
  leftMargin: LeftMarginSetting
  // Unit 30C: the Color theme and the fonts of Page setup. The note says
  // when the machine sets the colours.
  themeChoice?: ThemeChoiceSetting
}

export interface ThemeSection {
  section: SettingsSection
  // Binds the section to the theme of the open document, or to no
  // document.
  bind(state: ThemeState | null): void
}

const SELECT_ID = "x-settings-theme-select"
const MARGIN_SELECT_ID = "x-settings-margin-select"

// The options of the "Left margin" list, in this order.
export const LEFT_MARGIN_OPTIONS: ReadonlyArray<{ value: LeftMargin; label: string }> = [
  { value: "normal", label: "Normal" },
  { value: "minimal", label: "Minimal" },
]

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

  const marginRow = document.createElement("div")
  marginRow.className = "x-settings-row"
  const marginLabel = document.createElement("label")
  marginLabel.className = "x-settings-label"
  marginLabel.htmlFor = MARGIN_SELECT_ID
  marginLabel.textContent = "Left margin"
  const marginSelect = document.createElement("select")
  marginSelect.className = "x-settings-select x-settings-margin-select"
  marginSelect.id = MARGIN_SELECT_ID
  for (const choice of LEFT_MARGIN_OPTIONS) {
    const option = document.createElement("option")
    option.value = choice.value
    option.textContent = choice.label
    marginSelect.appendChild(option)
  }
  marginRow.append(marginLabel, marginSelect)
  const marginNote = document.createElement("p")
  marginNote.className = "x-settings-note"
  marginNote.textContent =
    "The left margin applies to this machine only. Minimal makes the strip left of the text only as wide as the line numbers. The block handle then shows over the numbers while the pointer is on a line."

  root.append(note, row, marginRow, marginNote)

  let state: ThemeState | null = null
  let unsubscribe: (() => void) | null = null

  function paint(): void {
    const bound = state !== null
    select.disabled = !bound
    pickerButton.disabled = !bound
    const machine = options.themeChoice ? machineColorsHint(options.themeChoice.get()) : null
    note.textContent = bound
      ? `The theme belongs to the open document. Every machine shows the same theme for this document, unless Page setup on that machine picks a Color theme, a Text font, or a Code font.${machine ? ` ${machine}` : ""}`
      : "No document is open."
    if (state) select.value = state.get()
  }

  select.addEventListener("change", () => {
    if (state && isThemeName(select.value)) state.set(select.value)
  })

  pickerButton.addEventListener("click", () => {
    if (state) options.openPicker(state)
  })

  marginSelect.value = options.leftMargin.get()
  marginSelect.addEventListener("change", () => {
    const value = marginSelect.value
    if (value === "normal" || value === "minimal") options.leftMargin.set(value)
  })
  // A change from the command palette shows here at once.
  options.leftMargin.subscribe((margin) => {
    marginSelect.value = margin
  })

  options.themeChoice?.subscribe(() => paint())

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
