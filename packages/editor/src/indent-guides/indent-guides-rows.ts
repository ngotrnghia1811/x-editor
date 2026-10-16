import { createSliderStepControl } from "../settings/slider-step"
import type { IndentGuidesSetting } from "./indent-guides"
import { GUIDE_MAX_LINES, GUIDE_MODES, GUIDE_OPACITY, GUIDE_STEPS, GUIDE_STYLES, GUIDE_WIDTHS, type IndentGuides } from "./indent-guides-logic"

// Unit 28C: the rows of the indent guides in the Page setup section of
// Settings (`settings/page-setup-section.ts`, `extraRows`). Unit 30A adds
// the rows of the guide mode, the colour, the opacity (a slider with "-"
// and "+"), the most lines, the line thickness, and the line style.

// A row with a label and a list of choices.
function selectRow(id: string, label: string, choices: ReadonlyArray<{ value: string; label: string }>) {
  const row = document.createElement("div")
  row.className = "x-page-setup-row"
  const text = document.createElement("label")
  text.htmlFor = id
  text.textContent = label
  const select = document.createElement("select")
  select.id = id
  select.className = "x-settings-select"
  for (const choice of choices) {
    const option = document.createElement("option")
    option.value = choice.value
    option.textContent = choice.label
    select.append(option)
  }
  row.append(text, select)
  return { row, select }
}

// The text colour of the theme as "#rrggbb", the first value of the colour
// picker.
function themeTextColor(): string {
  const probe = document.createElement("span")
  probe.style.color = "var(--x-text-color)"
  document.body.append(probe)
  const match = /rgba?\((\d+),\s*(\d+),\s*(\d+)/.exec(getComputedStyle(probe).color)
  probe.remove()
  if (!match) return "#1a1a1a"
  return `#${match
    .slice(1, 4)
    .map((part) => Number(part).toString(16).padStart(2, "0"))
    .join("")}`
}

export function createIndentGuidesRows(setting: IndentGuidesSetting) {
  const element = document.createElement("div")
  element.className = "x-indent-guides-rows"
  const update = (patch: Partial<IndentGuides>): void => setting.set({ ...setting.get(), ...patch })

  const heading = document.createElement("h4")
  heading.className = "x-page-setup-heading"
  heading.textContent = "Indent guides"

  const onLabel = document.createElement("label")
  onLabel.className = "x-page-setup-extra x-guides-on-row"
  const on = document.createElement("input")
  on.type = "checkbox"
  onLabel.append(on, document.createTextNode("Show indent guides"))

  const mode = selectRow("x-indent-guide-mode", "Guide mode", GUIDE_MODES)

  const step = selectRow(
    "x-indent-guide-step",
    "Guide step",
    GUIDE_STEPS.map((value) => ({ value: String(value), label: `${value} spaces` })),
  )

  const listsLabel = document.createElement("label")
  listsLabel.className = "x-page-setup-extra x-guides-lists-row"
  const lists = document.createElement("input")
  lists.type = "checkbox"
  listsLabel.append(lists, document.createTextNode("Guides in nested lists"))

  // The colour: the text colour of the theme, or a colour from the picker.
  const color = selectRow("x-indent-guide-color", "Color", [
    { value: "theme", label: "Theme text color" },
    { value: "custom", label: "Custom color" },
  ])
  const picker = document.createElement("input")
  picker.type = "color"
  picker.className = "x-indent-guide-picker"
  picker.setAttribute("aria-label", "Guide color")
  color.row.append(picker)

  const opacityRow = document.createElement("div")
  opacityRow.className = "x-page-setup-row"
  const opacityLabel = document.createElement("label")
  opacityLabel.htmlFor = "x-indent-guide-opacity"
  opacityLabel.textContent = "Opacity"
  const opacity = document.createElement("input")
  opacity.type = "range"
  opacity.id = "x-indent-guide-opacity"
  opacity.min = String(GUIDE_OPACITY.min)
  opacity.max = String(GUIDE_OPACITY.max)
  opacity.step = String(GUIDE_OPACITY.step)
  const opacityValue = document.createElement("output")
  opacityValue.className = "x-page-setup-value"
  opacityValue.htmlFor.add(opacity.id)
  const opacitySteps = createSliderStepControl(opacity, "guide opacity", (value) => update({ opacity: value }))
  opacityRow.append(opacityLabel, opacitySteps.element, opacityValue)

  const max = selectRow("x-indent-guide-max", "Max number of lines", [{ value: "all", label: "All" }, ...GUIDE_MAX_LINES.map((value) => ({ value: String(value), label: String(value) }))])
  const width = selectRow(
    "x-indent-guide-width",
    "Line thickness",
    GUIDE_WIDTHS.map((value) => ({ value: String(value), label: `${value} px` })),
  )
  const style = selectRow("x-indent-guide-style", "Line style", GUIDE_STYLES)

  const hint = document.createElement("p")
  hint.className = "x-page-setup-hint"
  // Unit 32C: this hint belongs to all the rows, so the search keeps it with the block.
  hint.dataset["settingsSearch"] = "note"
  hint.textContent =
    "Under parent markers: in the editor, a guide goes down from the marker of each list item along its nested list, and in a toggle block. Grid inside indents: each level of a list, a toggle, and a quote is one guide step wide, in spaces of the text font, and the guides stand on the steps in straight columns. Page rulers: a line at each step from the left edge of the text, down the whole page. In the Markdown source and in a code block, a guide goes at every step of spaces at the start of a line, and a tab counts as 4 spaces. The guides do not change the document, and a print does not show them."

  element.append(heading, onLabel, mode.row, step.row, listsLabel, color.row, opacityRow, max.row, width.row, style.row, hint)

  on.addEventListener("change", () => update({ on: on.checked }))
  lists.addEventListener("change", () => update({ lists: lists.checked }))
  mode.select.addEventListener("change", () => update({ mode: mode.select.value as IndentGuides["mode"] }))
  step.select.addEventListener("change", () => update({ step: Number(step.select.value) }))
  color.select.addEventListener("change", () => {
    if (color.select.value === "theme") update({ color: null })
    else update({ color: picker.value })
  })
  picker.addEventListener("input", () => update({ color: picker.value }))
  opacity.addEventListener("input", () => update({ opacity: Number(opacity.value) }))
  max.select.addEventListener("change", () => update({ max: max.select.value === "all" ? null : Number(max.select.value) }))
  width.select.addEventListener("change", () => update({ width: Number(width.select.value) }))
  style.select.addEventListener("change", () => update({ style: style.select.value as IndentGuides["style"] }))

  return {
    element,
    refresh(): void {
      const value = setting.get()
      on.checked = value.on
      lists.checked = value.lists
      mode.select.value = value.mode
      step.select.value = String(value.step)
      color.select.value = value.color === null ? "theme" : "custom"
      picker.value = value.color ?? themeTextColor()
      opacity.value = String(value.opacity)
      opacityValue.textContent = `${value.opacity}%`
      max.select.value = value.max === null ? "all" : String(value.max)
      width.select.value = String(value.width)
      style.select.value = value.style
      for (const control of [mode.select, step.select, color.select, opacity, max.select, width.select, style.select]) control.disabled = !value.on
      picker.disabled = !value.on || value.color === null
      // The page rulers stand on every line, so the option of the lists
      // does not apply to them.
      lists.disabled = !value.on || value.mode === "rulers"
      opacitySteps.refresh()
    },
    reset: () => setting.reset(),
    isDefault: () => setting.isDefault(),
    subscribe: (listener: () => void) => void setting.subscribe(listener),
  }
}
