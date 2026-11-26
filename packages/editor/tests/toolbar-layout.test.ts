import { describe, expect, it } from "vitest"
import { buildToolbarItems } from "../src/toolbar/toolbar-items"
import {
  BAR_ENTRIES,
  DEFAULT_ORDER,
  EXPORT_ENTRY_ID,
  IMPORT_ENTRY_ID,
  SPLIT_LAYOUT_ENTRY_ID,
  VIEW_SWITCH_ENTRY_ID,
  barSlots,
  groupOf,
  moveButton,
  parseHiddenButtons,
  parseToolbarOrder,
  trailingSwitchStart,
  visibleIds,
  withHidden,
} from "../src/toolbar/toolbar-layout"

// Unit 38A: the order, the hidden set, and the separators of the toolbar.

describe("the bar registry", () => {
  it("has one entry for each button that shows on the bar and no other entry", () => {
    const fromItems = buildToolbarItems()
      .filter((item) => item.kind !== "separator" && item.barless !== true)
      .map((item) => (item.kind === "separator" ? "" : item.id))
    const extra = [EXPORT_ENTRY_ID, IMPORT_ENTRY_ID, SPLIT_LAYOUT_ENTRY_ID, VIEW_SWITCH_ENTRY_ID]
    expect([...DEFAULT_ORDER].sort()).toEqual([...fromItems, ...extra].sort())
  })

  it("puts the split layout button just before the view switch, both in the switch group", () => {
    expect(DEFAULT_ORDER.slice(-2)).toEqual([SPLIT_LAYOUT_ENTRY_ID, VIEW_SWITCH_ENTRY_ID])
    expect(groupOf(SPLIT_LAYOUT_ENTRY_ID)).toBe("switch")
    expect(groupOf(VIEW_SWITCH_ENTRY_ID)).toBe("switch")
  })

  it("leaves the theme list and the theme button off the bar", () => {
    expect(DEFAULT_ORDER).not.toContain("theme")
    expect(DEFAULT_ORDER).not.toContain("theme-picker")
  })

  it("has no repeated id and gives each entry a group", () => {
    expect(new Set(DEFAULT_ORDER).size).toBe(DEFAULT_ORDER.length)
    for (const entry of BAR_ENTRIES) expect(groupOf(entry.id)).toBe(entry.group)
    expect(groupOf("theme")).toBeNull()
  })
})

describe("parseToolbarOrder", () => {
  it("gives the default order for a value that is not a list", () => {
    expect(parseToolbarOrder(null)).toEqual(DEFAULT_ORDER)
    expect(parseToolbarOrder("bold")).toEqual(DEFAULT_ORDER)
    expect(parseToolbarOrder({ bold: 1 })).toEqual(DEFAULT_ORDER)
  })

  it("keeps a saved order", () => {
    const saved = [...DEFAULT_ORDER].reverse()
    expect(parseToolbarOrder(saved)).toEqual(saved)
  })

  it("drops unknown ids, repeats, and values that are not text", () => {
    const parsed = parseToolbarOrder(["italic", "bold", "bold", "no-such-button", 7, null, ...DEFAULT_ORDER])
    expect(parsed.slice(0, 2)).toEqual(["italic", "bold"])
    expect(new Set(parsed).size).toBe(DEFAULT_ORDER.length)
    expect(parsed).not.toContain("no-such-button")
  })

  it("puts a button that the saved list lacks after its default neighbour", () => {
    const saved = DEFAULT_ORDER.filter((id) => id !== "strikethrough")
    const parsed = parseToolbarOrder(saved)
    expect(parsed).toEqual(DEFAULT_ORDER)
  })

  it("keeps the order of the user when it adds a missing button", () => {
    const saved = ["image", "bold", "italic"]
    const parsed = parseToolbarOrder(saved)
    // The first default button is missing, so it goes to the start.
    expect(parsed[0]).toBe("undo")
    expect(parsed.indexOf("image")).toBeLessThan(parsed.indexOf("bold"))
    expect(parsed.indexOf("bold")).toBeLessThan(parsed.indexOf("italic"))
    expect(parsed).toHaveLength(DEFAULT_ORDER.length)
  })

  it("puts a missing first button at the start", () => {
    const parsed = parseToolbarOrder(DEFAULT_ORDER.filter((id) => id !== "undo"))
    expect(parsed[0]).toBe("undo")
  })
})

describe("the hidden set", () => {
  it("reads only known ids once, in the default order", () => {
    expect(parseHiddenButtons(["link", "bold", "bold", "theme", 3])).toEqual(["bold", "link"])
    expect(parseHiddenButtons("bold")).toEqual([])
  })

  it("hides and shows one button", () => {
    const hidden = withHidden([], "link", true)
    expect(hidden).toEqual(["link"])
    expect(withHidden(hidden, "bold", true)).toEqual(["bold", "link"])
    expect(withHidden(hidden, "link", false)).toEqual([])
  })

  it("ignores an unknown id", () => {
    expect(withHidden(["bold"], "theme", true)).toEqual(["bold"])
  })
})

describe("moveButton", () => {
  it("moves a button before or after a target", () => {
    const order = ["a", "b", "c", "d"]
    expect(moveButton(order, "a", "c", "before")).toEqual(["b", "a", "c", "d"])
    expect(moveButton(order, "a", "c", "after")).toEqual(["b", "c", "a", "d"])
    expect(moveButton(order, "d", "a", "before")).toEqual(["d", "a", "b", "c"])
  })

  it("leaves the order alone for the same id or an unknown id", () => {
    const order = ["a", "b", "c"]
    expect(moveButton(order, "a", "a", "before")).toEqual(order)
    expect(moveButton(order, "x", "a", "before")).toEqual(order)
    expect(moveButton(order, "a", "x", "after")).toEqual(order)
  })
})

describe("barSlots", () => {
  const kinds = (slots: ReturnType<typeof barSlots>): string[] => slots.map((slot) => (slot.kind === "separator" ? "|" : slot.id))

  it("puts a separator between two groups and none inside a group", () => {
    expect(kinds(barSlots(["undo", "redo", "heading", "bold", "italic"], []))).toEqual(["undo", "redo", "|", "heading", "|", "bold", "italic"])
  })

  it("leaves a separator out when a whole group is hidden", () => {
    const slots = kinds(barSlots(["undo", "redo", "heading", "bold"], ["heading"]))
    expect(slots).toEqual(["undo", "redo", "|", "bold"])
  })

  it("has no separator at the start, at the end, or twice in a row", () => {
    const slots = barSlots(DEFAULT_ORDER, ["undo", "redo", "line-numbers", "export", "import"])
    expect(slots[0]?.kind).toBe("button")
    expect(slots[slots.length - 1]?.kind).toBe("button")
    slots.forEach((slot, index) => {
      if (slot.kind === "separator") expect(slots[index + 1]?.kind).toBe("button")
    })
  })

  it("puts no separator next to the view switch, wherever it stands", () => {
    const order = ["bold", VIEW_SWITCH_ENTRY_ID, "link"]
    expect(kinds(barSlots(order, []))).toEqual(["bold", VIEW_SWITCH_ENTRY_ID, "link"])
  })

  it("puts no separator next to the split layout button either", () => {
    const order = ["bold", SPLIT_LAYOUT_ENTRY_ID, VIEW_SWITCH_ENTRY_ID]
    expect(kinds(barSlots(order, []))).toEqual(["bold", SPLIT_LAYOUT_ENTRY_ID, VIEW_SWITCH_ENTRY_ID])
  })

  it("gives no slot for a hidden or an unknown id", () => {
    expect(kinds(barSlots(["bold", "no-such-button", "italic"], ["italic"]))).toEqual(["bold"])
  })

  it("lists the visible ids in order", () => {
    expect(visibleIds(["bold", "italic", "link"], ["italic"])).toEqual(["bold", "link"])
  })
})

describe("trailingSwitchStart", () => {
  it("is the split layout button when both switch buttons end the row", () => {
    expect(trailingSwitchStart(DEFAULT_ORDER, [])).toBe(SPLIT_LAYOUT_ENTRY_ID)
  })

  it("is the view switch when the split layout button is hidden", () => {
    expect(trailingSwitchStart(DEFAULT_ORDER, [SPLIT_LAYOUT_ENTRY_ID])).toBe(VIEW_SWITCH_ENTRY_ID)
  })

  it("is the split layout button when the view switch is hidden", () => {
    expect(trailingSwitchStart(DEFAULT_ORDER, [VIEW_SWITCH_ENTRY_ID])).toBe(SPLIT_LAYOUT_ENTRY_ID)
  })

  it("is null when a normal button ends the row or no switch button shows", () => {
    expect(trailingSwitchStart(["bold", SPLIT_LAYOUT_ENTRY_ID, VIEW_SWITCH_ENTRY_ID, "link"], [])).toBeNull()
    expect(trailingSwitchStart(DEFAULT_ORDER, [SPLIT_LAYOUT_ENTRY_ID, VIEW_SWITCH_ENTRY_ID])).toBeNull()
    expect(trailingSwitchStart([], [])).toBeNull()
  })

  it("starts the run in the middle of the row when the user drags the two buttons together at the end", () => {
    const order = ["bold", VIEW_SWITCH_ENTRY_ID, SPLIT_LAYOUT_ENTRY_ID]
    expect(trailingSwitchStart(order, [])).toBe(VIEW_SWITCH_ENTRY_ID)
  })
})
