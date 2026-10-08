import { describe, expect, it } from "vitest"
import { canStepSlider, stepSlider } from "../src/settings/slider-step-logic"

// Unit 30A: the "-" and "+" buttons beside a slider of Settings
// (`settings/slider-step-logic.ts`).

describe("stepSlider", () => {
  it("moves one step up or down on the grid of the step", () => {
    const fontSize = { min: 12, max: 24, step: 1 }
    expect(stepSlider(16, fontSize, 1)).toBe(17)
    expect(stepSlider(16, fontSize, -1)).toBe(15)
    const width = { min: 560, max: 1400, step: 20 }
    expect(stepSlider(840, width, 1)).toBe(860)
    expect(stepSlider(840, width, -1)).toBe(820)
  })

  it("gives exact decimals for the steps of 0.05 and 0.01", () => {
    const lineSpacing = { min: 1, max: 2.4, step: 0.05 }
    expect(stepSlider(1.2, lineSpacing, 1)).toBe(1.25)
    expect(stepSlider(1.25, lineSpacing, -1)).toBe(1.2)
    const letterSpacing = { min: -0.05, max: 0.2, step: 0.01 }
    expect(stepSlider(0, letterSpacing, -1)).toBe(-0.01)
    expect(stepSlider(-0.01, letterSpacing, 1)).toBe(0)
    expect(stepSlider(0.07, letterSpacing, 1)).toBe(0.08)
  })

  it("moves a value between two steps to the next step in that direction", () => {
    const lineSpacing = { min: 1, max: 2.4, step: 0.05 }
    expect(stepSlider(1.23, lineSpacing, 1)).toBe(1.25)
    expect(stepSlider(1.23, lineSpacing, -1)).toBe(1.2)
  })

  it("stays in the range", () => {
    const fontSize = { min: 12, max: 24, step: 1 }
    expect(stepSlider(24, fontSize, 1)).toBe(24)
    expect(stepSlider(12, fontSize, -1)).toBe(12)
    expect(stepSlider(30, fontSize, -1)).toBe(24)
    expect(stepSlider(Number.NaN, fontSize, 1)).toBe(12)
  })
})

describe("canStepSlider", () => {
  it("is false at the end of the range only", () => {
    const opacity = { min: 0, max: 100, step: 2 }
    expect(canStepSlider(0, opacity, -1)).toBe(false)
    expect(canStepSlider(0, opacity, 1)).toBe(true)
    expect(canStepSlider(100, opacity, 1)).toBe(false)
    expect(canStepSlider(100, opacity, -1)).toBe(true)
    expect(canStepSlider(2.4000000000000004, { min: 1, max: 2.4, step: 0.05 }, 1)).toBe(false)
  })
})
