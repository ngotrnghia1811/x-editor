// Unit 30A: the "-" and "+" buttons beside a slider of Settings, the parts
// with no DOM, so `tests/slider-step-logic.test.ts` runs them under plain
// Node. One press moves the slider one step. `slider-step.ts` makes the
// buttons.

export interface SliderRange {
  readonly min: number
  readonly max: number
  readonly step: number
}

// WHY a small tolerance: the steps of 0.05 and 0.01 are not exact in binary,
// so 1.2 can come back as 1.2000000000000002.
const EPSILON = 1e-6

// The value one step up (+1) or down (-1) from `value`, on the grid of the
// step from `min`, in the range. A value between two steps goes to the
// next step in that direction, so a theme value off the grid never jumps a
// step.
export function stepSlider(value: number, range: SliderRange, direction: 1 | -1): number {
  if (!Number.isFinite(value)) return direction > 0 ? range.min : range.max
  const position = (value - range.min) / range.step
  const index = direction > 0 ? Math.floor(position + EPSILON) + 1 : Math.ceil(position - EPSILON) - 1
  const next = Math.min(range.max, Math.max(range.min, range.min + index * range.step))
  return Math.round(next * 1e6) / 1e6
}

// False at the end of the range, so the button of that direction is off.
export function canStepSlider(value: number, range: SliderRange, direction: 1 | -1): boolean {
  if (!Number.isFinite(value)) return true
  return direction > 0 ? value < range.max - EPSILON : value > range.min + EPSILON
}
