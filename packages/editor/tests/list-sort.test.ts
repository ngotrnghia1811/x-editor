import { describe, expect, it } from "vitest"
import type { DocumentSummary } from "../src/documents/document-index"
import {
  applySortAction,
  DEFAULT_SORT,
  parseSortChoice,
  serializeSortChoice,
  sortButtonLabel,
  sortMenuItems,
  sortRows,
  type SortChoice,
} from "../src/sidebar/list-sort"

// Unit 38B: the sort button of the sidebar (Q-A 31.7).

function doc(id: string, extra: Partial<DocumentSummary> = {}): DocumentSummary {
  return { id, title: id, titleIsExplicit: true, createdAt: 0, updatedAt: 0, pinned: false, ...extra }
}

const rows = [
  doc("a", { title: "beta", createdAt: 1, updatedAt: 30 }),
  doc("b", { title: "Alpha", createdAt: 3, updatedAt: 10 }),
  doc("c", { title: "item 10", createdAt: 2, updatedAt: 20 }),
  doc("d", { title: "item 9", createdAt: 4, updatedAt: 5 }),
]

function ids(choice: SortChoice, list: DocumentSummary[] = rows, section = "ungrouped"): string[] {
  return sortRows(list, choice, section).map((row) => row.id)
}

describe("sortRows (Unit 38B)", () => {
  it("keeps the order of before Unit 38B by default: the newest change first", () => {
    expect(DEFAULT_SORT).toEqual({ kind: "changed", reverse: false })
    expect(ids(DEFAULT_SORT)).toEqual(["a", "c", "b", "d"])
  })

  it("sorts by name A to Z with numbers in number order, and reverses", () => {
    expect(ids({ kind: "name", reverse: false })).toEqual(["b", "a", "d", "c"])
    expect(ids({ kind: "name", reverse: true })).toEqual(["c", "d", "a", "b"])
  })

  it("sorts by the date created, the newest first, and reverses", () => {
    expect(ids({ kind: "created", reverse: false })).toEqual(["d", "b", "c", "a"])
    expect(ids({ kind: "created", reverse: true })).toEqual(["a", "c", "b", "d"])
  })

  it("reverses the date changed", () => {
    expect(ids({ kind: "changed", reverse: true })).toEqual(["d", "b", "c", "a"])
  })

  it("breaks a tie by id, so every machine shows the same order", () => {
    const tie = [doc("y", { updatedAt: 1 }), doc("x", { updatedAt: 1 })]
    expect(ids(DEFAULT_SORT, tie)).toEqual(["x", "y"])
  })

  it("sorts Custom by the key of this section, then the rows with no key by name", () => {
    const list = [
      doc("a", { title: "zeta", orderKeys: { ungrouped: "M" } }),
      doc("b", { title: "Beta" }),
      doc("c", { title: "gamma", orderKeys: { ungrouped: "C", "group:g1": "Z" } }),
      doc("d", { title: "alpha", orderKeys: { "group:g1": "A" } }),
    ]
    expect(ids({ kind: "custom", reverse: false }, list)).toEqual(["c", "a", "d", "b"])
    // The key of another section does not count.
    expect(ids({ kind: "custom", reverse: false }, list, "group:g1")).toEqual(["d", "c", "b", "a"])
  })

  it("ignores Reverse in Custom", () => {
    const list = [doc("a", { orderKeys: { ungrouped: "B" } }), doc("b", { orderKeys: { ungrouped: "A" } })]
    expect(ids({ kind: "custom", reverse: true }, list)).toEqual(["b", "a"])
  })

  it("does not change the input list", () => {
    const list = [...rows]
    sortRows(list, { kind: "name", reverse: false }, "ungrouped")
    expect(list.map((row) => row.id)).toEqual(["a", "b", "c", "d"])
  })
})

describe("sort choice (Unit 38B)", () => {
  it("reads a saved choice and falls back to the default", () => {
    expect(parseSortChoice(serializeSortChoice({ kind: "name", reverse: true }))).toEqual({ kind: "name", reverse: true })
    expect(parseSortChoice(null)).toEqual(DEFAULT_SORT)
    expect(parseSortChoice("{bad")).toEqual(DEFAULT_SORT)
    expect(parseSortChoice(JSON.stringify({ kind: "size", reverse: true }))).toEqual(DEFAULT_SORT)
    expect(parseSortChoice(JSON.stringify({ kind: "custom", reverse: true }))).toEqual({ kind: "custom", reverse: false })
  })

  it("names the kind on the button", () => {
    expect(sortButtonLabel(DEFAULT_SORT)).toBe("Sort: Date changed")
    expect(sortButtonLabel({ kind: "name", reverse: true })).toBe("Sort: Name, reversed")
    expect(sortButtonLabel({ kind: "custom", reverse: false })).toBe("Sort: Custom")
  })

  it("checks the kind of now and turns Reverse order off in Custom", () => {
    const items = sortMenuItems({ kind: "created", reverse: true })
    expect(items.map((item) => item.label)).toEqual(["Name", "Date changed", "Date created", "Custom", "Reverse order"])
    expect(items.filter((item) => item.checked).map((item) => item.action)).toEqual(["kind:created", "reverse"])
    const custom = sortMenuItems({ kind: "custom", reverse: false })
    expect(custom.at(-1)).toMatchObject({ action: "reverse", checked: false, disabled: true })
  })

  it("applies a pick of the menu", () => {
    expect(applySortAction(DEFAULT_SORT, "reverse")).toEqual({ kind: "changed", reverse: true })
    expect(applySortAction({ kind: "changed", reverse: true }, "kind:name")).toEqual({ kind: "name", reverse: true })
    expect(applySortAction({ kind: "name", reverse: true }, "kind:custom")).toEqual({ kind: "custom", reverse: false })
    expect(applySortAction({ kind: "custom", reverse: false }, "reverse")).toEqual({ kind: "custom", reverse: false })
  })
})
