import { describe, expect, it } from "vitest"
import type { GroupSummary } from "../src/documents/document-groups"
import type { DocumentSummary } from "../src/documents/document-index"
import {
  currentTarget,
  dropPlaceAt,
  groupDeleteMessage,
  groupDropIndex,
  moveEffects,
  parseCollapsedSections,
  sameTarget,
  serializeCollapsedSections,
  sidebarLayout,
} from "../src/sidebar/sidebar-sections"

// Unit 27D, W2: the sections of the sidebar: Pinned on top only, the
// custom groups in their order, Templates, then Ungrouped.

function doc(id: string, extra: Partial<DocumentSummary> = {}): DocumentSummary {
  return { id, title: id, titleIsExplicit: true, createdAt: 0, updatedAt: 0, pinned: false, ...extra }
}

const groups: GroupSummary[] = [
  { id: "g1", name: "Work", order: 0 },
  { id: "g2", name: "Home", order: 1 },
]

function shape(list: DocumentSummary[], groupList: GroupSummary[] = groups): Array<[string, string[]]> {
  return sidebarLayout(list, groupList).sections.map((section) => [section.name, section.rows.map((row) => row.id)])
}

describe("sidebarLayout (Unit 27D)", () => {
  it("puts a pinned document on top only, never in its group, and an unpinned one back in its group", () => {
    const list = [doc("a", { pinned: true, groupId: "g1" }), doc("b", { groupId: "g1" }), doc("c", { groupId: "g2" }), doc("d")]
    expect(shape(list)).toEqual([
      ["Pinned", ["a"]],
      ["Work", ["b"]],
      ["Home", ["c"]],
      ["Ungrouped", ["d"]],
    ])
    const unpinned = [doc("a", { groupId: "g1" }), ...list.slice(1)]
    expect(shape(unpinned)).toEqual([
      ["Work", ["a", "b"]],
      ["Home", ["c"]],
      ["Ungrouped", ["d"]],
    ])
  })

  it("puts every template that is not pinned in Templates, whatever its group", () => {
    const list = [doc("t1", { template: true, groupId: "g1" }), doc("t2", { template: true, pinned: true }), doc("x")]
    expect(shape(list)).toEqual([
      ["Pinned", ["t2"]],
      ["Work", []],
      ["Home", []],
      ["Templates", ["t1"]],
      ["Ungrouped", ["x"]],
    ])
  })

  it("shows the list with no header when no group and no template exist, the same as before Unit 27D", () => {
    const layout = sidebarLayout([doc("a", { pinned: true }), doc("b"), doc("c", { groupId: "deleted" })], [])
    expect(layout.showHeaders).toBe(false)
    expect(layout.sections.map((section) => [section.kind, section.rows.map((row) => row.id)])).toEqual([
      ["pinned", ["a"]],
      ["ungrouped", ["b", "c"]],
    ])
  })

  it("shows a document of a group that no longer exists in Ungrouped", () => {
    expect(shape([doc("a", { groupId: "gone" })])).toEqual([
      ["Work", []],
      ["Home", []],
      ["Ungrouped", ["a"]],
    ])
  })
})

describe("moves (Unit 27D)", () => {
  it("moves into a group and out of it, and never changes the pin", () => {
    expect(moveEffects(doc("a"), { kind: "group", groupId: "g1" })).toEqual({ groupId: "g1" })
    expect(moveEffects(doc("a", { groupId: "g1", pinned: true }), { kind: "ungrouped" })).toEqual({ groupId: null })
    expect(moveEffects(doc("a", { groupId: "g1" }), { kind: "group", groupId: "g1" })).toEqual({})
  })

  it("marks a document as a template on a move into Templates and keeps its group, and unmarks a template that moves to a group", () => {
    expect(moveEffects(doc("a", { groupId: "g1" }), { kind: "templates" })).toEqual({ template: true })
    expect(moveEffects(doc("a", { groupId: "g1", template: true }), { kind: "group", groupId: "g1" })).toEqual({ template: false })
    expect(moveEffects(doc("a", { template: true }), { kind: "group", groupId: "g2" })).toEqual({ groupId: "g2", template: false })
  })

  it("names the section of now for the picker", () => {
    const ids = new Set(["g1"])
    expect(currentTarget(doc("a", { groupId: "g1" }), ids)).toEqual({ kind: "group", groupId: "g1" })
    expect(currentTarget(doc("a", { groupId: "gone" }), ids)).toEqual({ kind: "ungrouped" })
    expect(currentTarget(doc("a", { template: true, groupId: "g1" }), ids)).toEqual({ kind: "templates" })
    expect(sameTarget({ kind: "group", groupId: "g1" }, { kind: "group", groupId: "g2" })).toBe(false)
  })
})

describe("collapsed sections of this machine (Unit 27D)", () => {
  it("reads a stored list, ignores a broken value, and keeps only the keys of sections that exist", () => {
    expect([...parseCollapsedSections('["group:g1","templates"]')]).toEqual(["group:g1", "templates"])
    expect(parseCollapsedSections("not json").size).toBe(0)
    expect(parseCollapsedSections('{"a":1}').size).toBe(0)
    expect(parseCollapsedSections(null).size).toBe(0)
    expect(serializeCollapsedSections(new Set(["group:g1", "group:gone", "templates"]), new Set(["group:g1", "templates"]))).toBe('["group:g1","templates"]')
  })
})

describe("the drag of a group header (Unit 28A)", () => {
  const order = ["a", "b", "c", "d"]

  it("drops a group before or after another group", () => {
    expect(groupDropIndex(order, "d", "a", "before")).toBe(0)
    expect(groupDropIndex(order, "a", "d", "after")).toBe(3)
    expect(groupDropIndex(order, "a", "c", "before")).toBe(1)
    expect(groupDropIndex(order, "d", "b", "after")).toBe(2)
  })

  it("gives null for a drop that changes nothing", () => {
    expect(groupDropIndex(order, "b", "b", "before")).toBeNull()
    expect(groupDropIndex(order, "b", "c", "before")).toBeNull()
    expect(groupDropIndex(order, "c", "b", "after")).toBeNull()
    expect(groupDropIndex(order, "x", "b", "after")).toBeNull()
    expect(groupDropIndex(order, "a", "x", "after")).toBeNull()
  })

  it("puts a drop on the top half of a header before it, and on the bottom half after it", () => {
    expect(dropPlaceAt(104, 100, 120)).toBe("before")
    expect(dropPlaceAt(110, 100, 120)).toBe("after")
    expect(dropPlaceAt(119, 100, 120)).toBe("after")
  })
})

describe("the confirmation of a group delete (Unit 28A)", () => {
  it("names the group and the number of documents that move to Ungrouped", () => {
    expect(groupDeleteMessage("Work", 3)).toBe('3 documents move from "Work" to Ungrouped. No document is deleted.')
    expect(groupDeleteMessage("Work", 1)).toBe('1 document moves from "Work" to Ungrouped. No document is deleted.')
    expect(groupDeleteMessage("Empty", 0)).toBe('The group "Empty" has no documents. No document changes.')
  })
})
