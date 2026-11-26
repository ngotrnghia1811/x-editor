import { describe, expect, it } from "vitest"
import {
  DEFAULT_FLOATING_BUTTONS,
  FLOATING_IDS,
  FLOATING_MARGIN,
  defaultFloatingPrefs,
  floatingFraction,
  floatingPlace,
  floatingVisible,
  parseFloatingPrefs,
  withFloatingButton,
} from "../src/toolbar/floating-prefs"
import { SPLIT_LAYOUT_ENTRY_ID, VIEW_SWITCH_ENTRY_ID } from "../src/toolbar/toolbar-layout"

// Unit 38A: the saved state and the place of the floating toolbar.

describe("the default floating prefs", () => {
  it("is off and holds Bold, Italic, Highlight, Color, Size, Link, and Heading", () => {
    const prefs = defaultFloatingPrefs()
    expect(prefs.enabled).toBe(false)
    expect(prefs.buttons).toEqual(["bold", "italic", "highlight", "color", "size", "link", "heading"])
    expect(prefs.folded).toBe(false)
    expect(prefs.vertical).toBe(false)
  })

  it("lists every bar button except the view switch and the split layout button in the order", () => {
    const prefs = defaultFloatingPrefs()
    expect([...prefs.order].sort()).toEqual([...FLOATING_IDS].sort())
    expect(prefs.order).not.toContain(VIEW_SWITCH_ENTRY_ID)
    expect(prefs.order).not.toContain(SPLIT_LAYOUT_ENTRY_ID)
    expect(prefs.order.slice(0, DEFAULT_FLOATING_BUTTONS.length)).toEqual([...DEFAULT_FLOATING_BUTTONS])
  })
})

describe("parseFloatingPrefs", () => {
  it("gives the default for a value that is not an object", () => {
    expect(parseFloatingPrefs(null)).toEqual(defaultFloatingPrefs())
    expect(parseFloatingPrefs("on")).toEqual(defaultFloatingPrefs())
  })

  it("reads the saved fields", () => {
    const prefs = parseFloatingPrefs({ enabled: true, buttons: ["link", "bold"], x: 0.25, y: 0.75, vertical: true, folded: true })
    expect(prefs.enabled).toBe(true)
    expect(prefs.vertical).toBe(true)
    expect(prefs.folded).toBe(true)
    expect(prefs.x).toBe(0.25)
    expect(prefs.y).toBe(0.75)
    expect(new Set(prefs.buttons)).toEqual(new Set(["link", "bold"]))
  })

  it("clamps a place that lies outside the window", () => {
    const prefs = parseFloatingPrefs({ x: 4, y: -2 })
    expect(prefs.x).toBe(1)
    expect(prefs.y).toBe(0)
    expect(parseFloatingPrefs({ x: Number.NaN, y: "a" }).x).toBe(0.5)
  })

  it("drops unknown ids, the view switch, the split layout button, and repeats", () => {
    const prefs = parseFloatingPrefs({
      buttons: ["bold", "bold", "theme", VIEW_SWITCH_ENTRY_ID, SPLIT_LAYOUT_ENTRY_ID, 4],
      order: ["bold", "no-such", VIEW_SWITCH_ENTRY_ID, SPLIT_LAYOUT_ENTRY_ID],
    })
    expect(prefs.buttons).toEqual(["bold"])
    expect(prefs.order).not.toContain("no-such")
    expect(prefs.order).not.toContain(VIEW_SWITCH_ENTRY_ID)
    expect(prefs.order).not.toContain(SPLIT_LAYOUT_ENTRY_ID)
    expect(new Set(prefs.order).size).toBe(prefs.order.length)
  })

  it("appends each id that the saved order lacks", () => {
    const prefs = parseFloatingPrefs({ order: ["link"] })
    expect(prefs.order[0]).toBe("link")
    expect([...prefs.order].sort()).toEqual([...FLOATING_IDS].sort())
  })

  it("keeps the default buttons when the saved value has no button list", () => {
    expect(parseFloatingPrefs({ enabled: true }).buttons).toEqual([...DEFAULT_FLOATING_BUTTONS])
  })
})

describe("the shown buttons", () => {
  it("lists the shown buttons in the order of the list", () => {
    const prefs = parseFloatingPrefs({ order: ["link", "bold", "italic"], buttons: ["bold", "link"] })
    expect(floatingVisible(prefs)).toEqual(["link", "bold"])
  })

  it("shows and hides one button", () => {
    const prefs = defaultFloatingPrefs()
    const shown = withFloatingButton(prefs, "table", true)
    expect(floatingVisible(shown)).toContain("table")
    expect(floatingVisible(withFloatingButton(shown, "table", false))).not.toContain("table")
    expect(withFloatingButton(prefs, VIEW_SWITCH_ENTRY_ID, true)).toBe(prefs)
    expect(withFloatingButton(prefs, SPLIT_LAYOUT_ENTRY_ID, true)).toBe(prefs)
  })
})

describe("the place of the bar", () => {
  const view = { width: 1000, height: 700 }
  const size = { width: 300, height: 40 }

  it("puts the bar at the margin for the fraction 0", () => {
    expect(floatingPlace(0, 0, size.width, size.height, view.width, view.height)).toEqual({ left: FLOATING_MARGIN, top: FLOATING_MARGIN })
  })

  it("puts the bar at the far margin for the fraction 1", () => {
    const place = floatingPlace(1, 1, size.width, size.height, view.width, view.height)
    expect(place.left + size.width).toBe(view.width - FLOATING_MARGIN)
    expect(place.top + size.height).toBe(view.height - FLOATING_MARGIN)
  })

  it("keeps the bar inside a window that is smaller than the bar", () => {
    expect(floatingPlace(0.9, 0.9, 500, 80, 200, 50)).toEqual({ left: FLOATING_MARGIN, top: FLOATING_MARGIN })
  })

  it("keeps the bar inside the window after a resize", () => {
    const wide = floatingPlace(0.8, 0.5, size.width, size.height, 1400, 900)
    const narrow = floatingPlace(0.8, 0.5, size.width, size.height, 500, 400)
    expect(wide.left + size.width).toBeLessThanOrEqual(1400 - FLOATING_MARGIN)
    expect(narrow.left + size.width).toBeLessThanOrEqual(500 - FLOATING_MARGIN)
    expect(narrow.left).toBeGreaterThanOrEqual(FLOATING_MARGIN)
  })

  it("turns a pixel place back into a fraction in the range 0 to 1", () => {
    expect(floatingFraction(FLOATING_MARGIN, size.width, view.width)).toBe(0)
    expect(floatingFraction(-50, size.width, view.width)).toBe(0)
    expect(floatingFraction(5000, size.width, view.width)).toBe(1)
    const place = floatingPlace(0.4, 0.6, size.width, size.height, view.width, view.height)
    expect(floatingFraction(place.left, size.width, view.width)).toBeCloseTo(0.4, 6)
    expect(floatingFraction(place.top, size.height, view.height)).toBeCloseTo(0.6, 6)
  })

  it("does not divide by zero for a bar as wide as the window", () => {
    expect(Number.isFinite(floatingFraction(30, 400, 400))).toBe(true)
  })
})
