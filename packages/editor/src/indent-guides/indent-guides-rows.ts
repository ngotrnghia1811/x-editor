import type { IndentGuidesSetting } from "./indent-guides"
import { GUIDE_STEPS } from "./indent-guides-logic"

// Unit 28C: the rows of the indent guides in the Page setup section of
// Settings (`settings/page-setup-section.ts`, `extraRows`).
export function createIndentGuidesRows(setting: IndentGuidesSetting) {
  const element = document.createElement("div")
  element.className = "x-indent-guides-rows"

  const heading = document.createElement("h4")
  heading.className = "x-page-setup-heading"
  heading.textContent = "Indent guides"

  const onLabel = document.createElement("label")
  onLabel.className = "x-page-setup-extra x-indent-guides-on"
  const on = document.createElement("input")
  on.type = "checkbox"
  onLabel.append(on, document.createTextNode("Show indent guides"))

  const stepRow = document.createElement("div")
  stepRow.className = "x-page-setup-row"
  const stepLabel = document.createElement("label")
  stepLabel.htmlFor = "x-indent-guide-step"
  stepLabel.textContent = "Guide step"
  const step = document.createElement("select")
  step.id = "x-indent-guide-step"
  step.className = "x-settings-select"
  for (const value of GUIDE_STEPS) {
    const option = document.createElement("option")
    option.value = String(value)
    option.textContent = `${value} spaces`
    step.append(option)
  }
  stepRow.append(stepLabel, step)

  const listsLabel = document.createElement("label")
  listsLabel.className = "x-page-setup-extra x-indent-guides-lists"
  const lists = document.createElement("input")
  lists.type = "checkbox"
  listsLabel.append(lists, document.createTextNode("Guides in nested lists"))

  const hint = document.createElement("p")
  hint.className = "x-page-setup-hint"
  hint.textContent =
    "In the editor, a guide goes down from the marker of each list item along its nested list, at every level, and in a toggle block. In the Markdown source and in a code block, a guide goes at every step of spaces at the start of a line, and a tab counts as 4 spaces. The guides do not move the text, and a print does not show them."

  element.append(heading, onLabel, stepRow, listsLabel, hint)

  on.addEventListener("change", () => setting.set({ ...setting.get(), on: on.checked }))
  lists.addEventListener("change", () => setting.set({ ...setting.get(), lists: lists.checked }))
  step.addEventListener("change", () => setting.set({ ...setting.get(), step: Number(step.value) }))

  return {
    element,
    refresh(): void {
      const value = setting.get()
      on.checked = value.on
      lists.checked = value.lists
      step.value = String(value.step)
      step.disabled = !value.on
      lists.disabled = !value.on
    },
    reset: () => setting.reset(),
    isDefault: () => setting.isDefault(),
    subscribe: (listener: () => void) => void setting.subscribe(listener),
  }
}
