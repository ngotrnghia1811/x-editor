import { describe, expect, it } from "vitest"
import { COLOR_NAMES } from "../src/markdown/color-logic"
import {
  colorChoices,
  documentMenuItems,
  firstEnabledIndex,
  groupMenuItems,
  lastEnabledIndex,
  LONG_PRESS_MOVE_PX,
  LONG_PRESS_MS,
  movedTooFar,
  nextEnabledIndex,
  NO_COLOR_LABEL,
  openerMoved,
  placeMenu,
  revealLabelFor,
  SCROLL_CLOSE_TOLERANCE_PX,
  tintOf,
  type Rect,
} from "../src/sidebar/row-menu-logic"

// Unit 34B: the rules of the row menu, with no DOM.

describe("the items of the menu of a document row", () => {
  it("lists Pin, Template, Rename, Move to group, Color tag, Choose icon, Open in split view, Delete in this order", () => {
    const items = documentMenuItems({ pinned: false, template: false, hasGroups: true })
    expect(items.map((item) => item.action)).toEqual(["pin", "template", "rename", "move", "color", "icon", "split", "delete"])
    expect(items.map((item) => item.label)).toEqual(["Pin", "Mark as template", "Rename", "Move to group", "Color tag", "Choose icon", "Open in split view", "Delete"])
  })

  // Unit 38F (Q-A 34.3): "Remove icon" goes back to the page icon, so it only
  // shows when the document has its own emoji.
  it("shows Remove icon right after Choose icon only when the document has an icon", () => {
    const without = documentMenuItems({ pinned: false, template: false, hasGroups: false })
    expect(without.map((item) => item.action)).not.toContain("removeIcon")
    const withIcon = documentMenuItems({ pinned: false, template: false, hasGroups: false, hasIcon: true })
    expect(withIcon.map((item) => item.action)).toEqual(["pin", "template", "rename", "color", "icon", "removeIcon", "split", "delete"])
    expect(withIcon.find((item) => item.action === "removeIcon")?.label).toBe("Remove icon")
  })

  it("names the state now: Unpin for a pinned document, Unmark as template for a template", () => {
    const items = documentMenuItems({ pinned: true, template: true, hasGroups: true })
    expect(items.map((item) => item.label).slice(0, 2)).toEqual(["Unpin", "Unmark as template"])
  })

  it("leaves out Move to group while no custom group exists", () => {
    const items = documentMenuItems({ pinned: false, template: false, hasGroups: false })
    expect(items.map((item) => item.action)).toEqual(["pin", "template", "rename", "color", "icon", "split", "delete"])
  })

  it("marks Color tag as the item that opens the colors, and Delete as a danger item", () => {
    const items = documentMenuItems({ pinned: false, template: false, hasGroups: true })
    expect(items.find((item) => item.action === "color")?.opensColors).toBe(true)
    expect(items.find((item) => item.action === "delete")?.danger).toBe(true)
    expect(items.filter((item) => item.disabled === true)).toEqual([])
  })
})

describe("the items of the menu of a group header", () => {
  it("lists Rename, Move up, Move down, Color tag, Delete in this order", () => {
    const items = groupMenuItems({ index: 1, count: 3 })
    expect(items.map((item) => item.action)).toEqual(["rename", "up", "down", "color", "delete"])
    expect(items.map((item) => item.label)).toEqual(["Rename", "Move up", "Move down", "Color tag", "Delete"])
    expect(items.filter((item) => item.disabled === true)).toEqual([])
  })

  it("turns Move up off on the first group and Move down off on the last group", () => {
    const first = groupMenuItems({ index: 0, count: 3 })
    expect(first.find((item) => item.action === "up")?.disabled).toBe(true)
    expect(first.find((item) => item.action === "down")?.disabled).toBe(false)
    const last = groupMenuItems({ index: 2, count: 3 })
    expect(last.find((item) => item.action === "down")?.disabled).toBe(true)
    expect(last.find((item) => item.action === "up")?.disabled).toBe(false)
  })

  it("turns both off for the only group", () => {
    const only = groupMenuItems({ index: 0, count: 1 })
    expect(only.filter((item) => item.disabled === true).map((item) => item.action)).toEqual(["up", "down"])
  })
})

describe("the Show in Finder item (Unit 34C-1)", () => {
  it("puts Show in Finder before Delete in the menu of a document in the desktop app", () => {
    const items = documentMenuItems({ pinned: false, template: false, hasGroups: true, revealLabel: "Show in Finder" })
    expect(items.map((item) => item.action)).toEqual(["pin", "template", "rename", "move", "color", "icon", "split", "reveal", "delete"])
    expect(items.find((item) => item.action === "reveal")?.label).toBe("Show in Finder")
  })

  it("puts Show in Finder before Delete in the menu of a group in the desktop app", () => {
    const items = groupMenuItems({ index: 0, count: 2, revealLabel: "Show in folder" })
    expect(items.map((item) => item.action)).toEqual(["rename", "up", "down", "color", "reveal", "delete"])
    expect(items.find((item) => item.action === "reveal")?.label).toBe("Show in folder")
  })

  it("leaves the item out in a browser and on the iPad, where no label comes", () => {
    expect(documentMenuItems({ pinned: false, template: false, hasGroups: false, revealLabel: null }).map((item) => item.action)).not.toContain("reveal")
    expect(groupMenuItems({ index: 0, count: 1 }).map((item) => item.action)).not.toContain("reveal")
  })

  it("says Show in Finder on macOS and Show in folder on Ubuntu and Windows", () => {
    expect(revealLabelFor("darwin")).toBe("Show in Finder")
    expect(revealLabelFor("linux")).toBe("Show in folder")
    expect(revealLabelFor("win32")).toBe("Show in folder")
  })
})

describe("the list of colors", () => {
  it("holds No color and the nine colors, with the one of now checked", () => {
    const choices = colorChoices("green")
    expect(choices.map((choice) => choice.color)).toEqual([null, ...COLOR_NAMES])
    expect(choices[0]?.label).toBe(NO_COLOR_LABEL)
    expect(choices.filter((choice) => choice.checked).map((choice) => choice.color)).toEqual(["green"])
  })

  it("checks No color when the row has no tag", () => {
    expect(colorChoices(null).filter((choice) => choice.checked).map((choice) => choice.color)).toEqual([null])
    expect(colorChoices(undefined).filter((choice) => choice.checked).map((choice) => choice.color)).toEqual([null])
  })
})

describe("the color that a row shows", () => {
  it("lets the tag of the document win over the tag of its group", () => {
    expect(tintOf("red", "blue")).toBe("red")
  })

  it("falls back to the tag of the group, then to no tint", () => {
    expect(tintOf(undefined, "blue")).toBe("blue")
    expect(tintOf(null, "blue")).toBe("blue")
    expect(tintOf(undefined, undefined)).toBeNull()
    expect(tintOf(null, null)).toBeNull()
  })
})

describe("the place of the menu", () => {
  const viewport = { width: 1000, height: 800 }
  const size = { width: 200, height: 240 }

  it("opens below a button with its right edge on the right edge of the button when there is no room to the right", () => {
    const button = { left: 900, top: 100, right: 940, bottom: 124 }
    expect(placeMenu(button, size, viewport)).toEqual({ left: 740, top: 124 })
  })

  it("opens at a point to the right and below", () => {
    expect(placeMenu({ left: 300, top: 200, right: 300, bottom: 200 }, size, viewport)).toEqual({ left: 300, top: 200 })
  })

  it("flips to the left of a point near the right edge", () => {
    expect(placeMenu({ left: 950, top: 200, right: 950, bottom: 200 }, size, viewport)).toEqual({ left: 750, top: 200 })
  })

  it("flips above a point near the bottom edge", () => {
    expect(placeMenu({ left: 300, top: 700, right: 300, bottom: 700 }, size, viewport)).toEqual({ left: 300, top: 460 })
  })

  it("flips on both axes in the bottom right corner, and stays inside the window", () => {
    const place = placeMenu({ left: 995, top: 795, right: 995, bottom: 795 }, size, viewport)
    expect(place).toEqual({ left: 795, top: 555 })
    expect(place.left + size.width).toBeLessThanOrEqual(viewport.width)
    expect(place.top + size.height).toBeLessThanOrEqual(viewport.height)
  })

  it("keeps the top left corner in view when the window is smaller than the menu", () => {
    expect(placeMenu({ left: 10, top: 10, right: 10, bottom: 10 }, { width: 300, height: 500 }, { width: 200, height: 300 })).toEqual({ left: 4, top: 4 })
  })
})

describe("the keys of the menu", () => {
  it("moves to the next enabled item and goes around at the end", () => {
    const disabled = [false, true, false, false]
    expect(nextEnabledIndex(0, 1, disabled)).toBe(2)
    expect(nextEnabledIndex(3, 1, disabled)).toBe(0)
    expect(nextEnabledIndex(0, -1, disabled)).toBe(3)
    expect(nextEnabledIndex(2, -1, disabled)).toBe(0)
  })

  it("starts at the first item for Down and at the last item for Up when nothing has the focus", () => {
    expect(nextEnabledIndex(-1, 1, [false, false])).toBe(0)
    expect(nextEnabledIndex(-1, -1, [false, false])).toBe(1)
  })

  it("gives -1 when every item is off, and for an empty list", () => {
    expect(nextEnabledIndex(0, 1, [true, true])).toBe(-1)
    expect(nextEnabledIndex(0, 1, [])).toBe(-1)
    expect(firstEnabledIndex([true, true])).toBe(-1)
    expect(lastEnabledIndex([true, true])).toBe(-1)
  })

  it("finds the first and the last enabled item", () => {
    expect(firstEnabledIndex([true, false, false, true])).toBe(1)
    expect(lastEnabledIndex([true, false, false, true])).toBe(2)
  })
})

describe("the close on a scroll", () => {
  const button: Rect = { left: 200, top: 113, right: 224, bottom: 137 }
  const shifted = (dx: number, dy: number): Rect => ({ left: button.left + dx, top: button.top + dy, right: button.right + dx, bottom: button.bottom + dy })

  // The cause found in the full run of verify-desktop (Unit 34B fix): the
  // list scrolled the open row into view just before the click, and the
  // `scroll` event came 2 ms after the menu opened. The button had not moved
  // since the open, so the menu must stay.
  it("keeps the menu for a scroll event that moved the button by nothing", () => {
    expect(openerMoved(button, { ...button })).toBe(false)
  })

  it("keeps the menu for a scroll of the editor or of another box that does not hold the button", () => {
    // The same box before and after, because the scroll moved other things.
    expect(openerMoved(button, shifted(0, 0))).toBe(false)
  })

  it("keeps the menu for a move of less than 1 px, and closes it from 1 px", () => {
    expect(SCROLL_CLOSE_TOLERANCE_PX).toBe(1)
    expect(openerMoved(button, shifted(0, 0.5))).toBe(false)
    expect(openerMoved(button, shifted(-0.9, 0.9))).toBe(false)
    expect(openerMoved(button, shifted(0, 1))).toBe(true)
    expect(openerMoved(button, shifted(0, -1))).toBe(true)
    expect(openerMoved(button, shifted(1, 0))).toBe(true)
  })

  it("closes the menu for a scroll of the sidebar list that moves the button", () => {
    expect(openerMoved(button, shifted(0, -125.5))).toBe(true)
    expect(openerMoved(button, shifted(0, 40))).toBe(true)
  })

  it("closes the menu when the button left the page, or when no button was known", () => {
    expect(openerMoved(button, null)).toBe(true)
    expect(openerMoved(null, button)).toBe(true)
    expect(openerMoved(null, null)).toBe(true)
  })
})

describe("the long press", () => {
  it("waits 0.5 s and allows a move of 10 px", () => {
    expect(LONG_PRESS_MS).toBe(500)
    expect(LONG_PRESS_MOVE_PX).toBe(10)
  })

  it("cancels the press for a move of more than 10 px, in any direction", () => {
    expect(movedTooFar(100, 100, 100, 100)).toBe(false)
    expect(movedTooFar(100, 100, 106, 108)).toBe(false)
    expect(movedTooFar(100, 100, 100, 111)).toBe(true)
    expect(movedTooFar(100, 100, 89, 100)).toBe(true)
    expect(movedTooFar(100, 100, 108, 108)).toBe(true)
  })
})
