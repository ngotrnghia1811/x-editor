import { describe, expect, it } from "vitest"
import type { GroupSummary } from "../src/documents/document-groups"
import type { DocumentSummary } from "../src/documents/document-index"
import {
  currentTarget,
  dropPlaceAt,
  groupDeletedNotice,
  groupDeleteMessage,
  groupDeleteTitle,
  groupDropIndex,
  moveEffects,
  parseCollapsedSections,
  sameTarget,
  sectionIcon,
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

describe("the confirmation of a group delete (Unit 28A, changed in Unit 34B)", () => {
  it("names the group and the number of documents that go to the Trash", () => {
    expect(groupDeleteTitle("Work", 3)).toBe('Delete the group "Work" and its 3 documents?')
    expect(groupDeleteTitle("Work", 1)).toBe('Delete the group "Work" and its 1 document?')
    expect(groupDeleteMessage("Work", 3)).toBe("The documents go to Trash for 30 days. You can restore them from Trash.")
    expect(groupDeleteMessage("Work", 1)).toBe("The document goes to Trash for 30 days. You can restore it from Trash.")
  })

  it("says that an empty group is empty, and that no document changes", () => {
    expect(groupDeleteTitle("Empty", 0)).toBe('Delete the group "Empty"?')
    expect(groupDeleteMessage("Empty", 0)).toBe('The group "Empty" is empty. No document changes.')
  })

  it("says that the documents are in the Trash after the delete", () => {
    expect(groupDeletedNotice("Work", 3)).toBe('Deleted the group "Work" and 3 documents. They are in Trash.')
    expect(groupDeletedNotice("Work", 1)).toBe('Deleted the group "Work" and 1 document. It is in Trash.')
  })
})

describe("the color tag of a group in the layout (Unit 34B)", () => {
  it("gives the tag of a custom group to its section, and to no other section", () => {
    const tagged: GroupSummary[] = [
      { id: "g1", name: "Work", order: 0, colorTag: "blue" },
      { id: "g2", name: "Home", order: 1 },
    ]
    const layout = sidebarLayout([doc("a", { groupId: "g1" }), doc("b", { template: true }), doc("c")], tagged)
    expect(layout.sections.map((section) => [section.name, section.colorTag])).toEqual([
      ["Work", "blue"],
      ["Home", undefined],
      ["Templates", undefined],
      ["Ungrouped", undefined],
    ])
  })
})

// Unit 38B: Pinned and Ungrouped as virtual sections, the section icons, and
// the sort inside each section (Q-A 31.5 to 31.7).
describe("sidebarLayout with virtual sections (Unit 38B)", () => {
  const list = [doc("p", { pinned: true, groupId: "g1" }), doc("w", { groupId: "g1" }), doc("h", { groupId: "g2" }), doc("u")]

  it("keeps the order of before Unit 38B when nobody moved a section", () => {
    const layout = sidebarLayout(list, groups)
    expect(layout.sections.map((section) => section.key)).toEqual(["pinned", "group:g1", "group:g2", "ungrouped"])
    expect(layout.movableKeys).toEqual(["pinned", "group:g1", "group:g2", "ungrouped"])
    expect(layout.sections.map((section) => section.place)).toEqual([0, 1, 2, 3])
  })

  it("shows Ungrouped and Pinned at their stored places with their color tags", () => {
    const virtual = { pinned: { order: 0.5, colorTag: "red" as const }, ungrouped: { order: -5, colorTag: "blue" as const } }
    const layout = sidebarLayout(list, groups, { virtual })
    expect(layout.sections.map((section) => section.key)).toEqual(["ungrouped", "group:g1", "pinned", "group:g2"])
    expect(layout.sections.find((section) => section.key === "pinned")?.colorTag).toBe("red")
    expect(layout.sections.find((section) => section.key === "ungrouped")?.colorTag).toBe("blue")
    // The place among the groups stays the index for a group delete.
    expect(layout.sections.find((section) => section.key === "group:g2")?.groupIndex).toBe(1)
  })

  it("leaves an empty Pinned out of the movable keys", () => {
    const layout = sidebarLayout([doc("u")], groups)
    expect(layout.movableKeys).toEqual(["group:g1", "group:g2", "ungrouped"])
  })

  it("keeps Templates fixed above a last Ungrouped, and last after a moved Ungrouped", () => {
    const withTemplate = [...list, doc("t", { template: true })]
    expect(sidebarLayout(withTemplate, groups).sections.map((section) => section.key)).toEqual(["pinned", "group:g1", "group:g2", "templates", "ungrouped"])
    const moved = sidebarLayout(withTemplate, groups, { virtual: { pinned: {}, ungrouped: { order: 0.5 } } })
    expect(moved.sections.map((section) => section.key)).toEqual(["pinned", "group:g1", "ungrouped", "group:g2", "templates"])
    expect(moved.sections.find((section) => section.key === "templates")?.place).toBeUndefined()
  })

  it("shows no header, no move, and no tag in a list with no group and no template", () => {
    const layout = sidebarLayout([doc("p", { pinned: true }), doc("u")], [], { virtual: { pinned: { colorTag: "red" }, ungrouped: { order: -3 } } })
    expect(layout.showHeaders).toBe(false)
    expect(layout.movableKeys).toEqual([])
    expect(layout.sections.map((section) => [section.key, section.colorTag])).toEqual([
      ["pinned", undefined],
      ["ungrouped", undefined],
    ])
  })

  it("sorts the rows inside each section, and not the sections", () => {
    const rows = [doc("b", { title: "Beta", groupId: "g1" }), doc("a", { title: "Alpha", groupId: "g1" }), doc("z", { title: "Zed" }), doc("y", { title: "Yak" })]
    const layout = sidebarLayout(rows, groups, { sort: { kind: "name", reverse: false } })
    expect(layout.sections.map((section) => [section.key, section.rows.map((row) => row.id)])).toEqual([
      ["group:g1", ["a", "b"]],
      ["group:g2", []],
      ["ungrouped", ["y", "z"]],
    ])
  })

  // Unit 38F (Q-A 34.4 b): the icon is the fold sign, so no chevron is left. A
  // folded group shows a closed folder and an open group shows an open folder.
  it("shows a closed folder for a folded group or Templates and an open folder for an open one", () => {
    expect(sectionIcon("group", true)).toBe("folder")
    expect(sectionIcon("group", false)).toBe("folder-open")
    expect(sectionIcon("templates", true)).toBe("folder")
    expect(sectionIcon("templates", false)).toBe("folder-open")
  })

  it("keeps the pin and the tray in both fold states, and gives every header an icon", () => {
    for (const folded of [true, false]) {
      expect(sectionIcon("pinned", folded)).toBe("pin")
      expect(sectionIcon("ungrouped", folded)).toBe("tray")
      for (const kind of ["group", "templates", "pinned", "ungrouped"] as const) expect(sectionIcon(kind, folded)).not.toBeNull()
    }
  })
})
