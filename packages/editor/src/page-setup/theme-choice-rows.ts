import type { ThemeChoiceSetting } from "./theme-choice"
import {
  choiceValue,
  CODE_FONT_OPTIONS,
  codeFontStack,
  COLOR_OPTIONS,
  optionValue,
  TEXT_FONT_OPTIONS,
  textFontStack,
  type ChoiceOption,
  type ThemeChoice,
  type ThemeChoiceField,
} from "./theme-choice-logic"
import { isThemeName } from "../themes"

// Unit 30C: the rows of the Color theme, the Text font, and the Code font
// in the Page setup section of Settings (`settings/page-setup-section.ts`,
// `extraRows`). Each list starts with "Document theme".
//
// WHY a sample line under each list: the select menu of macOS and of the
// iPad is a native menu that ignores the font of an option. Chromium on
// Ubuntu shows each option in its own font, so the options get their font
// too. The sample shows the pick in its font, or in its colours, on every
// platform.

const TEXT_SAMPLE = "The quick brown fox jumps over the lazy dog. 0123456789"
const CODE_SAMPLE = "const value = list[0] ?? 1 // O0 Il1 {}"

interface ChoiceRow {
  readonly row: HTMLElement
  readonly select: HTMLSelectElement
  readonly sample: HTMLElement
}

function choiceRow(field: ThemeChoiceField, label: string, options: readonly ChoiceOption[]): ChoiceRow {
  const id = `x-theme-choice-${field}`
  const row = document.createElement("div")
  row.className = "x-page-setup-row x-theme-choice-row"
  row.dataset["field"] = field
  const text = document.createElement("label")
  text.htmlFor = id
  text.textContent = label
  const select = document.createElement("select")
  select.id = id
  select.className = "x-settings-select x-theme-choice-select"
  for (const choice of options) {
    const option = document.createElement("option")
    option.value = choice.value
    option.textContent = choice.label
    if (choice.stack) option.style.fontFamily = choice.stack
    select.append(option)
  }
  const sample = document.createElement("p")
  sample.className = "x-theme-choice-sample"
  sample.dataset["field"] = field
  sample.setAttribute("aria-hidden", "true")
  row.append(text, select)
  return { row, select, sample }
}

export function createThemeChoiceRows(setting: ThemeChoiceSetting) {
  const element = document.createElement("div")
  element.className = "x-theme-choice-rows"
  const update = (patch: Partial<ThemeChoice>): void => setting.set({ ...setting.get(), ...patch })

  const heading = document.createElement("h4")
  heading.className = "x-page-setup-heading"
  heading.textContent = "Fonts and colors"

  const colors = choiceRow("colors", "Color theme", COLOR_OPTIONS)
  const swatchText = document.createElement("span")
  swatchText.className = "x-theme-choice-swatch-text"
  swatchText.textContent = "Text"
  const swatchAccent = document.createElement("span")
  swatchAccent.className = "x-theme-choice-swatch-accent"
  swatchAccent.textContent = "Link"
  const swatchChrome = document.createElement("span")
  swatchChrome.className = "x-theme-choice-swatch-chrome"
  swatchChrome.textContent = "Toolbar"
  colors.sample.append(swatchText, swatchAccent, swatchChrome)

  const textFont = choiceRow("textFont", "Text font", TEXT_FONT_OPTIONS)
  textFont.sample.textContent = TEXT_SAMPLE
  const codeFont = choiceRow("codeFont", "Code font", CODE_FONT_OPTIONS)
  codeFont.sample.textContent = CODE_SAMPLE

  const hint = document.createElement("p")
  hint.className = "x-page-setup-hint"
  // Unit 32C: this hint belongs to the three lists, so the search keeps it with the block.
  hint.dataset["settingsSearch"] = "note"
  hint.textContent =
    "Document theme: the theme line of each document decides, as before. A pick applies to every document on this machine and wins over the theme of the document. Other machines keep their own choice. The Color theme sets the colors only, and the fonts set the font only. The file does not change."

  element.append(heading, colors.row, colors.sample, textFont.row, textFont.sample, codeFont.row, codeFont.sample, hint)

  colors.select.addEventListener("change", () => {
    const value = choiceValue(colors.select.value)
    update({ colors: value !== null && isThemeName(value) ? value : null })
  })
  textFont.select.addEventListener("change", () => update({ textFont: choiceValue(textFont.select.value) }))
  codeFont.select.addEventListener("change", () => update({ codeFont: choiceValue(codeFont.select.value) }))

  return {
    element,
    refresh(): void {
      const value = setting.get()
      colors.select.value = optionValue(value.colors)
      textFont.select.value = optionValue(value.textFont)
      codeFont.select.value = optionValue(value.codeFont)
      // The colour sample takes the colour rule of the picked theme. With
      // "Document theme" it takes the colours of the page.
      if (value.colors === null) delete colors.sample.dataset["xTheme"]
      else colors.sample.dataset["xTheme"] = value.colors
      textFont.sample.style.fontFamily = textFontStack(value.textFont) ?? "var(--x-font-family)"
      codeFont.sample.style.fontFamily = codeFontStack(value.codeFont) ?? "var(--x-font-family-code)"
    },
    reset: () => setting.reset(),
    isDefault: () => setting.isDefault(),
    subscribe: (listener: () => void) => void setting.subscribe(listener),
  }
}
