import type { PageSetupSetting } from "../page-setup/page-setup"
import { isDefaultPageSetup, PAGE_SETUP_FIELDS, type PageSetupField } from "../page-setup/page-setup-logic"
import type { SettingsSection } from "./settings-registry"
import { createSliderStepControl } from "./slider-step"

// Unit 28C: the "Page setup" section of Settings: the page width, the side
// margins, the font size, the line spacing, the paragraph spacing, and the
// letter spacing of this machine, for all documents. Each field shows its
// value and has its own Reset. "Reset all" gives back the look of before.
// Unit 30A: a "-" and a "+" button beside each slider (`slider-step.ts`).
// Unit 31A: the Marker gap, the space between a list marker and its text.
// `extraRows` lets another setting of the same kind add its rows (the
// indent guides, `indent-guides/indent-guides.ts`).

export const PAGE_SETUP_SECTION_ID = "page-setup"

export interface PageSetupSectionOptions {
  pageSetup: PageSetupSetting
  // More rows after the fields, with their own reset for "Reset all".
  extraRows?: Array<{ element: HTMLElement; refresh(): void; reset(): void; isDefault(): boolean; subscribe(listener: () => void): void }>
}

// The value of a theme field when Page setup sets none: the value of the
// theme on the page now.
function themeValue(field: PageSetupField): { value: number; text: string } {
  const style = getComputedStyle(document.documentElement)
  if (field === "fontSize") {
    const size = Number.parseFloat(style.getPropertyValue("--x-font-size")) || 16
    return { value: size, text: `${Math.round(size)} px` }
  }
  const raw = style.getPropertyValue("--x-line-height").trim()
  const height = Number.parseFloat(raw)
  return Number.isFinite(height) ? { value: height, text: height.toFixed(2) } : { value: 1.2, text: raw || "normal" }
}

export function createPageSetupSection(options: PageSetupSectionOptions): SettingsSection {
  const { pageSetup } = options
  const root = document.createElement("div")
  root.className = "x-settings-page-setup"

  const note = document.createElement("p")
  note.className = "x-settings-note"
  note.textContent = "Page setup and the indent guides apply to this machine only, for every document. The font size applies to the Markdown source too. The defaults of the seven fields give the look of the theme."
  root.append(note)

  const paints: Array<() => void> = []

  for (const spec of PAGE_SETUP_FIELDS) {
    const id = `x-page-setup-${spec.field}`
    const row = document.createElement("div")
    row.className = "x-page-setup-row"
    row.dataset["field"] = spec.field
    const label = document.createElement("label")
    label.htmlFor = id
    label.textContent = spec.label
    const input = document.createElement("input")
    input.type = "range"
    input.id = id
    input.min = String(spec.min)
    input.max = String(spec.max)
    input.step = String(spec.step)
    const output = document.createElement("output")
    output.className = "x-page-setup-value"
    output.htmlFor.add(id)
    const reset = document.createElement("button")
    reset.type = "button"
    reset.className = "x-settings-button x-page-setup-reset"
    reset.textContent = "Reset"
    reset.setAttribute("aria-label", `Reset ${spec.label.toLowerCase()}`)
    const steps = createSliderStepControl(input, spec.label.toLowerCase(), (value) => pageSetup.set({ ...pageSetup.get(), [spec.field]: value }))
    row.append(label, steps.element, output, reset)
    const hint = document.createElement("p")
    hint.className = "x-page-setup-hint"
    hint.id = `${id}-hint`
    hint.textContent = spec.hint
    input.setAttribute("aria-describedby", hint.id)
    root.append(row)

    // The page width has one more choice: the whole width of the window.
    let fullWidth: HTMLInputElement | null = null
    if (spec.field === "pageWidth") {
      const extra = document.createElement("label")
      extra.className = "x-page-setup-extra"
      // Unit 32C: the search shows this label with the row of the page width.
      extra.dataset["settingsSearch"] = "text"
      fullWidth = document.createElement("input")
      fullWidth.type = "checkbox"
      fullWidth.className = "x-page-setup-full-width"
      extra.append(fullWidth, document.createTextNode("Full width"))
      root.append(extra)
      fullWidth.addEventListener("change", () => pageSetup.set({ ...pageSetup.get(), fullWidth: fullWidth?.checked === true }))
    }
    root.append(hint)

    input.addEventListener("input", () => pageSetup.set({ ...pageSetup.get(), [spec.field]: Number(input.value) }))
    reset.addEventListener("click", () => {
      const next = { ...pageSetup.get() }
      delete next[spec.field]
      if (spec.field === "pageWidth") delete next.fullWidth
      pageSetup.set(next)
    })

    paints.push(() => {
      const setup = pageSetup.get()
      const stored = setup[spec.field]
      const full = spec.field === "pageWidth" && setup.fullWidth === true
      if (stored !== undefined) {
        input.value = String(stored)
        output.textContent = spec.format(stored)
      } else if (spec.fallback !== null) {
        input.value = String(spec.fallback)
        output.textContent = spec.format(spec.fallback)
      } else {
        const theme = themeValue(spec.field)
        input.value = String(theme.value)
        output.textContent = `${theme.text} (theme)`
      }
      if (full) output.textContent = "Full width"
      if (fullWidth) fullWidth.checked = full
      input.disabled = full
      reset.disabled = stored === undefined && !full
      steps.refresh()
    })
  }

  for (const extra of options.extraRows ?? []) {
    root.append(extra.element)
    extra.subscribe(() => paintAll())
  }

  const actions = document.createElement("div")
  actions.className = "x-page-setup-actions"
  // Unit 32C: "Reset all" stands outside the block of the indent guides above it.
  actions.dataset["settingsSearch"] = "section-row"
  const resetAll = document.createElement("button")
  resetAll.type = "button"
  resetAll.className = "x-settings-button x-page-setup-reset-all"
  resetAll.textContent = "Reset all"
  actions.append(resetAll)
  root.append(actions)
  resetAll.addEventListener("click", () => {
    pageSetup.reset()
    for (const extra of options.extraRows ?? []) extra.reset()
  })

  function paintAll(): void {
    for (const paint of paints) paint()
    for (const extra of options.extraRows ?? []) extra.refresh()
    resetAll.disabled = isDefaultPageSetup(pageSetup.get()) && (options.extraRows ?? []).every((extra) => extra.isDefault())
  }

  pageSetup.subscribe(() => paintAll())
  paintAll()

  return { id: PAGE_SETUP_SECTION_ID, label: "Page setup", render: () => root, onShow: paintAll }
}
