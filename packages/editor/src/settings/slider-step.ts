import { canStepSlider, stepSlider, type SliderRange } from "./slider-step-logic"

// Unit 30A: a slider of Settings with a "-" button before it and a "+"
// button after it (`slider-step-logic.ts` holds the rules). The user asked
// for them beside every slider of Page setup. Each press moves one step,
// the same as one arrow key on the slider. A button is off at the end of
// the range and while the slider is off. WHY no repeat while the button is
// held: the slider itself takes a drag and the arrow keys for long moves,
// and a held press on the iPad opens the menu of the text instead.
export interface SliderStepControl {
  // The `-` button, the slider, and the `+` button, in one row.
  readonly element: HTMLElement
  // Turns the buttons on or off from the value and the state of the slider.
  refresh(): void
}

export function createSliderStepControl(input: HTMLInputElement, label: string, onStep: (value: number) => void): SliderStepControl {
  const element = document.createElement("div")
  element.className = "x-slider-step"
  const decrease = document.createElement("button")
  const increase = document.createElement("button")
  for (const [button, text, name, direction] of [
    [decrease, "\u2212", `Decrease ${label}`, -1],
    [increase, "+", `Increase ${label}`, 1],
  ] as const) {
    button.type = "button"
    button.className = "x-settings-button x-slider-step-button"
    button.textContent = text
    button.setAttribute("aria-label", name)
    button.title = name
    if (input.id) button.setAttribute("aria-controls", input.id)
    button.addEventListener("click", () => onStep(stepSlider(Number(input.value), range(), direction)))
  }
  decrease.dataset["direction"] = "decrease"
  increase.dataset["direction"] = "increase"
  element.append(decrease, input, increase)

  function range(): SliderRange {
    return { min: Number(input.min), max: Number(input.max), step: Number(input.step) }
  }

  return {
    element,
    refresh(): void {
      const value = Number(input.value)
      for (const [button, direction] of [
        [decrease, -1],
        [increase, 1],
      ] as const) {
        const off = input.disabled || !canStepSlider(value, range(), direction)
        // WHY: a button that turns off loses the focus to the page, so the
        // focus goes to the slider and stays in the dialog.
        if (off && !button.disabled && document.activeElement === button && !input.disabled) input.focus()
        button.disabled = off
      }
    },
  }
}
