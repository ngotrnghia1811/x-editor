import { describe, expect, it } from "vitest"
import {
  AUTOSCROLL_EDGE,
  AUTOSCROLL_MAX_STEP,
  autoscrollStep,
  dropPlace,
  mouseDragStarted,
  stepButton,
  touchHoldCancelled,
} from "../src/settings/toolbar-drag-logic"
import { DEFAULT_ORDER } from "../src/toolbar/toolbar-layout"
import { missingEntryInfo, toolbarEntryInfos } from "../src/toolbar/toolbar-entries"

describe("the grip drag rules of Settings, Toolbar (unit 38A)", () => {
  it("drops before the top half of a row and after the bottom half", () => {
    expect(dropPlace(100, 32, 110)).toBe("before")
    expect(dropPlace(100, 32, 115)).toBe("before")
    expect(dropPlace(100, 32, 116)).toBe("after")
    expect(dropPlace(100, 32, 130)).toBe("after")
  })

  it("starts a mouse drag only after the pointer moved more than 6 pixels", () => {
    expect(mouseDragStarted(0, 0)).toBe(false)
    expect(mouseDragStarted(4, 4)).toBe(false)
    expect(mouseDragStarted(0, 7)).toBe(true)
    expect(mouseDragStarted(-5, 5)).toBe(true)
  })

  it("cancels a finger that moves more than 8 pixels before the hold ends", () => {
    expect(touchHoldCancelled(3, 3)).toBe(false)
    expect(touchHoldCancelled(0, 9)).toBe(true)
  })

  it("scrolls the pane near its edges and grows the step toward the edge", () => {
    expect(autoscrollStep(300, 100, 500)).toBe(0)
    const nearTop = autoscrollStep(100 + AUTOSCROLL_EDGE - 10, 100, 500)
    const atTop = autoscrollStep(100, 100, 500)
    expect(nearTop).toBeLessThan(0)
    expect(atTop).toBe(-AUTOSCROLL_MAX_STEP)
    expect(atTop).toBeLessThan(nearTop)
    const nearBottom = autoscrollStep(500 - AUTOSCROLL_EDGE + 10, 100, 500)
    expect(nearBottom).toBeGreaterThan(0)
    expect(autoscrollStep(500, 100, 500)).toBe(AUTOSCROLL_MAX_STEP)
    // A pointer past the edge scrolls at the top speed, not faster.
    expect(autoscrollStep(900, 100, 500)).toBe(AUTOSCROLL_MAX_STEP)
    expect(autoscrollStep(-50, 100, 500)).toBe(-AUTOSCROLL_MAX_STEP)
  })

  it("moves one place with the keyboard and stops at the ends", () => {
    expect(stepButton(["a", "b", "c"], "b", -1)).toEqual(["b", "a", "c"])
    expect(stepButton(["a", "b", "c"], "b", 1)).toEqual(["a", "c", "b"])
    expect(stepButton(["a", "b", "c"], "a", -1)).toEqual(["a", "b", "c"])
    expect(stepButton(["a", "b", "c"], "c", 1)).toEqual(["a", "b", "c"])
    expect(stepButton(["a", "b", "c"], "x", 1)).toEqual(["a", "b", "c"])
  })
})

describe("the names and icons of the toolbar list (unit 38A)", () => {
  it("has a name and an icon for each button of the default order", () => {
    expect(missingEntryInfo()).toEqual([])
    const infos = toolbarEntryInfos()
    for (const id of DEFAULT_ORDER) {
      const info = infos.get(id)
      expect(info?.name.length, id).toBeGreaterThan(0)
      expect(info?.icon.length, id).toBeGreaterThan(0)
    }
  })

  it("names the heading button Text style and the other ends as the user sees them", () => {
    const infos = toolbarEntryInfos()
    expect(infos.get("heading")?.name).toBe("Text style")
    expect(infos.get("export")?.name).toBe("Export Markdown")
    expect(infos.get("import")?.name).toBe("Import Markdown")
    expect(infos.get("view-switch")?.name).toBe("View mode")
    expect(infos.get("split-layout")?.name).toBe("Split view")
    // The theme items stay in the palette only.
    expect(infos.has("theme")).toBe(false)
    expect(infos.has("theme-picker")).toBe(false)
  })
})
