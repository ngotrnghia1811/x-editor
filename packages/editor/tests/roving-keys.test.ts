import { describe, expect, it, vi } from "vitest"
import { handleRovingKeydown, type RovingControl } from "../src/toolbar/roving-keys"

// Plain objects stand in for the toolbar's buttons. `handleRovingKeydown`
// compares identity only, so no DOM is needed.
interface FakeElement {
  name: string
}

function control(name: string, disabled = false): RovingControl<FakeElement> {
  return { element: { name }, isDisabled: () => disabled }
}

function keyEvent(key: string, target: unknown) {
  return { key, target, preventDefault: vi.fn() }
}

describe("handleRovingKeydown (round 19, A1)", () => {
  const undo = control("undo")
  const redo = control("redo")
  const bold = control("bold")
  const controls = [undo, redo, bold]

  it("does not call preventDefault and moves nothing when the key press comes from a field that is not a toolbar control", () => {
    const hubAddressField = { name: "hub address input" }
    for (const key of ["ArrowRight", "ArrowLeft", "ArrowUp", "ArrowDown", "Home", "End"]) {
      const event = keyEvent(key, hubAddressField)
      expect(handleRovingKeydown(event, controls)).toBeNull()
      expect(event.preventDefault).not.toHaveBeenCalled()
    }
  })

  it("moves to the next control on ArrowRight, and calls preventDefault", () => {
    const event = keyEvent("ArrowRight", undo.element)
    expect(handleRovingKeydown(event, controls)).toBe(redo)
    expect(event.preventDefault).toHaveBeenCalledTimes(1)
  })

  it("wraps around at both ends, and Home and End jump to the ends", () => {
    expect(handleRovingKeydown(keyEvent("ArrowRight", bold.element), controls)).toBe(undo)
    expect(handleRovingKeydown(keyEvent("ArrowLeft", undo.element), controls)).toBe(bold)
    expect(handleRovingKeydown(keyEvent("End", undo.element), controls)).toBe(bold)
    expect(handleRovingKeydown(keyEvent("Home", bold.element), controls)).toBe(undo)
  })

  it("skips a disabled control", () => {
    const disabledRedo = control("redo", true)
    expect(handleRovingKeydown(keyEvent("ArrowRight", undo.element), [undo, disabledRedo, bold])).toBe(bold)
  })

  it("ignores a key that is not a roving key", () => {
    const event = keyEvent("a", undo.element)
    expect(handleRovingKeydown(event, controls)).toBeNull()
    expect(event.preventDefault).not.toHaveBeenCalled()
  })
})
