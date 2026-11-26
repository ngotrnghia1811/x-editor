import { describe, expect, it } from "vitest"
import { placedOrder, pressStep, rowDropAim, type DropSection } from "../src/sidebar/sidebar-drop"

// Unit 38B: where a dragged row of the sidebar lands (Q-A 31.7).

const sections: DropSection[] = [
  { key: "pinned", kind: "pinned", rowIds: ["p1", "p2"] },
  { key: "group:g1", kind: "group", rowIds: ["a", "b", "c"] },
  { key: "templates", kind: "templates", rowIds: ["t1"] },
  { key: "ungrouped", kind: "ungrouped", rowIds: ["u1", "u2"] },
]

const plain = (id: string) => ({ id, pinned: false })

describe("rowDropAim (Unit 38B)", () => {
  it("draws a line before a row on its top half and after it on its bottom half", () => {
    expect(rowDropAim(sections, plain("c"), { type: "row", sectionKey: "group:g1", rowId: "a", place: "before" })).toEqual({ kind: "line", sectionKey: "group:g1", beforeId: "a" })
    expect(rowDropAim(sections, plain("a"), { type: "row", sectionKey: "group:g1", rowId: "c", place: "after" })).toEqual({ kind: "line", sectionKey: "group:g1", beforeId: null })
    expect(rowDropAim(sections, plain("a"), { type: "row", sectionKey: "group:g1", rowId: "b", place: "after" })).toEqual({ kind: "line", sectionKey: "group:g1", beforeId: "c" })
  })

  it("does nothing for a line at the place of the row now", () => {
    expect(rowDropAim(sections, plain("b"), { type: "row", sectionKey: "group:g1", rowId: "b", place: "before" })).toBeNull()
    expect(rowDropAim(sections, plain("b"), { type: "row", sectionKey: "group:g1", rowId: "a", place: "after" })).toBeNull()
    expect(rowDropAim(sections, plain("b"), { type: "row", sectionKey: "group:g1", rowId: "c", place: "before" })).toBeNull()
  })

  it("moves a row into another section on its header or its free space", () => {
    expect(rowDropAim(sections, plain("u1"), { type: "section", sectionKey: "group:g1" })).toEqual({ kind: "into", sectionKey: "group:g1" })
    expect(rowDropAim(sections, plain("a"), { type: "section", sectionKey: "ungrouped" })).toEqual({ kind: "into", sectionKey: "ungrouped" })
    expect(rowDropAim(sections, plain("a"), { type: "section", sectionKey: "templates" })).toEqual({ kind: "into", sectionKey: "templates" })
  })

  it("does nothing on the own section header", () => {
    expect(rowDropAim(sections, plain("a"), { type: "section", sectionKey: "group:g1" })).toBeNull()
  })

  it("places a row at a line in another section", () => {
    expect(rowDropAim(sections, plain("u1"), { type: "row", sectionKey: "group:g1", rowId: "b", place: "before" })).toEqual({ kind: "line", sectionKey: "group:g1", beforeId: "b" })
  })

  it("takes no row into Pinned and moves no pinned row out of it by a line", () => {
    expect(rowDropAim(sections, plain("a"), { type: "section", sectionKey: "pinned" })).toBeNull()
    expect(rowDropAim(sections, plain("a"), { type: "row", sectionKey: "pinned", rowId: "p1", place: "before" })).toBeNull()
    expect(rowDropAim(sections, { id: "p1", pinned: true }, { type: "row", sectionKey: "group:g1", rowId: "a", place: "before" })).toBeNull()
    // Inside Pinned a pinned row moves by a line.
    expect(rowDropAim(sections, { id: "p2", pinned: true }, { type: "row", sectionKey: "pinned", rowId: "p1", place: "before" })).toEqual({ kind: "line", sectionKey: "pinned", beforeId: "p1" })
    // A drop on a group header still moves a pinned document into the group.
    expect(rowDropAim(sections, { id: "p1", pinned: true }, { type: "section", sectionKey: "group:g1" })).toEqual({ kind: "into", sectionKey: "group:g1" })
  })

  it("does nothing outside the list or for an unknown section", () => {
    expect(rowDropAim(sections, plain("a"), null)).toBeNull()
    expect(rowDropAim(sections, plain("a"), { type: "section", sectionKey: "group:gone" })).toBeNull()
  })
})

describe("drag start (Unit 38B)", () => {
  it("starts a mouse drag after 6 px", () => {
    expect(pressStep("mouse", "pressed", 6)).toBe("wait")
    expect(pressStep("mouse", "pressed", 7)).toBe("start")
  })

  it("needs a hold of 500 ms on touch, and a move before it cancels for a scroll", () => {
    expect(pressStep("touch", "pressed", 4)).toBe("wait")
    expect(pressStep("touch", "pressed", 12)).toBe("cancel")
    expect(pressStep("touch", "armed", 4)).toBe("wait")
    expect(pressStep("touch", "armed", 12)).toBe("start")
    expect(pressStep("pen", "armed", 12)).toBe("start")
  })

  it("states the order after a drop", () => {
    expect(placedOrder(["a", "b", "c"], "c", "a")).toEqual(["c", "a", "b"])
    expect(placedOrder(["a", "b", "c"], "a", null)).toEqual(["b", "c", "a"])
    expect(placedOrder(["a", "b"], "x", "b")).toEqual(["a", "x", "b"])
  })
})
