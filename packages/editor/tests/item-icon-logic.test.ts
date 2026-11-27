import { describe, expect, it } from "vitest"
import type { GroupSummary } from "../src/documents/document-groups"
import type { DocumentSummary } from "../src/documents/document-index"
import { isDocumentIcon } from "../src/documents/index-fields"
import { EMOJI_CHOICES, EMOJI_GROUPS, ICON_GRID_COLUMNS, gridMoveIndex, iconFromInput, railItems, rowIconView } from "../src/sidebar/item-icon-logic"
import { sidebarLayout } from "../src/sidebar/sidebar-sections"

// Unit 38F (Q-A 34.3, 34.4): the icon of a row and the icon rail.

function doc(id: string, extra: Partial<DocumentSummary> = {}): DocumentSummary {
  return { id, title: `Title ${id}`, titleIsExplicit: true, createdAt: 0, updatedAt: 0, pinned: false, ...extra }
}

describe("the emoji of the picker", () => {
  it("offers only emoji that the index accepts, with no repeat", () => {
    expect(EMOJI_CHOICES.length).toBeGreaterThanOrEqual(48)
    for (const emoji of EMOJI_CHOICES) expect(isDocumentIcon(emoji), emoji).toBe(true)
    expect(new Set(EMOJI_CHOICES).size).toBe(EMOJI_CHOICES.length)
  })

  it("fills whole rows in each group, so the grid has no gap", () => {
    for (const group of EMOJI_GROUPS) expect(group.emoji.length % ICON_GRID_COLUMNS, group.label).toBe(0)
  })
})

describe("iconFromInput", () => {
  it("takes one emoji and drops the space around it", () => {
    expect(iconFromInput("  🚀 ")).toBe("🚀")
    expect(iconFromInput("🇩🇪")).toBe("🇩🇪")
  })

  it("gives null for anything that is not one emoji, so the field can say so", () => {
    expect(iconFromInput("")).toBeNull()
    expect(iconFromInput("   ")).toBeNull()
    expect(iconFromInput("🚀🚀")).toBeNull()
    expect(iconFromInput("rocket")).toBeNull()
    expect(iconFromInput("👨‍👩‍👧‍👦")).toBeNull()
  })
})

describe("rowIconView", () => {
  it("shows the emoji when the index holds a good one, else the page icon", () => {
    expect(rowIconView("📝")).toEqual({ kind: "emoji", emoji: "📝" })
    expect(rowIconView(undefined)).toEqual({ kind: "page" })
    expect(rowIconView("two words")).toEqual({ kind: "page" })
    expect(rowIconView("")).toEqual({ kind: "page" })
  })
})

describe("gridMoveIndex", () => {
  it("moves by one emoji and by one row, and stays in the grid", () => {
    expect(gridMoveIndex(0, "ArrowRight", 6, 24)).toBe(1)
    expect(gridMoveIndex(0, "ArrowLeft", 6, 24)).toBe(0)
    expect(gridMoveIndex(3, "ArrowDown", 6, 24)).toBe(9)
    expect(gridMoveIndex(20, "ArrowDown", 6, 24)).toBe(23)
    expect(gridMoveIndex(3, "ArrowUp", 6, 24)).toBe(0)
    expect(gridMoveIndex(23, "ArrowRight", 6, 24)).toBe(23)
  })

  it("goes to the first and the last emoji with Home and End", () => {
    expect(gridMoveIndex(7, "Home", 6, 24)).toBe(0)
    expect(gridMoveIndex(7, "End", 6, 24)).toBe(23)
  })

  it("leaves other keys alone, and an empty grid", () => {
    expect(gridMoveIndex(1, "Enter", 6, 24)).toBeNull()
    expect(gridMoveIndex(1, "a", 6, 24)).toBeNull()
    expect(gridMoveIndex(0, "ArrowRight", 6, 0)).toBeNull()
  })
})

describe("railItems", () => {
  const groups: GroupSummary[] = [
    { id: "g1", name: "Work", order: 0, colorTag: "blue" },
    { id: "g2", name: "Home", order: 1 },
  ]
  const list = [
    doc("p", { pinned: true, icon: "📌" }),
    doc("w1", { groupId: "g1" }),
    doc("w2", { groupId: "g1", colorTag: "red", icon: "🚀" }),
    doc("h1", { groupId: "g2" }),
    doc("t1", { template: true }),
    doc("u1"),
  ]

  it("lists every file in the order of the sidebar, also the files of a folded section", () => {
    const layout = sidebarLayout(list, groups)
    const fromLayout = layout.sections.flatMap((section) => section.rows.map((row) => row.id))
    expect(railItems(layout).map((item) => item.id)).toEqual(fromLayout)
    expect(fromLayout).toEqual(["p", "w1", "w2", "h1", "t1", "u1"])
  })

  it("keeps the order when the sort of a section changes", () => {
    const layout = sidebarLayout(list, groups, { sort: { kind: "name", reverse: true } })
    const fromLayout = layout.sections.flatMap((section) => section.rows.map((row) => row.id))
    expect(railItems(layout).map((item) => item.id)).toEqual(fromLayout)
  })

  it("marks the first file of each later section, for the small gap", () => {
    const items = railItems(sidebarLayout(list, groups))
    expect(items.map((item) => item.sectionStart)).toEqual([false, true, false, true, true, true])
  })

  it("gives the emoji, or null for the page icon, and the title of each file", () => {
    const items = railItems(sidebarLayout(list, groups))
    expect(items.map((item) => item.icon)).toEqual(["📌", null, "🚀", null, null, null])
    expect(items.map((item) => item.title)).toEqual(["Title p", "Title w1", "Title w2", "Title h1", "Title t1", "Title u1"])
  })

  it("tints with the tag of the file first, then the tag of its group, never for a template", () => {
    const items = railItems(sidebarLayout([...list, doc("t2", { template: true, colorTag: "green" })], groups))
    const tint = (id: string) => items.find((item) => item.id === id)?.tint
    expect(tint("w1")).toBe("blue")
    expect(tint("w2")).toBe("red")
    expect(tint("h1")).toBeNull()
    expect(tint("t1")).toBeNull()
    expect(tint("t2")).toBe("green")
  })

  it("is empty for an empty list", () => {
    expect(railItems(sidebarLayout([], []))).toEqual([])
  })
})
