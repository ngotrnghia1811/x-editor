import * as Y from "yjs"
import { describe, expect, it } from "vitest"
import { createGroupEntry, GROUPS_MAP_NAME, listGroups, type GroupsMap } from "../src/documents/document-groups"
import { createDocumentEntry, DOCUMENTS_MAP_NAME, listDocuments, setDocumentGroupEntry, setDocumentOrderKeysEntry, type DocumentsMap } from "../src/documents/document-index"
import { buildFolderLayout } from "../src/folder-link/folder-writer"
import {
  moveSectionEntry,
  NO_VIRTUAL_SECTIONS,
  orderedSections,
  placeNewGroupEntry,
  readVirtualSections,
  SECTIONS_MAP_NAME,
  setVirtualColorTagEntry,
  type SectionsMap,
} from "../src/documents/section-order"

// Unit 38B: Pinned and Ungrouped as virtual sections (Q-A 31.6). Their place
// and color tag live in the "sections" map of __index.

interface Index {
  doc: Y.Doc
  documents: DocumentsMap
  groups: GroupsMap
  sections: SectionsMap
}

function index(): Index {
  const doc = new Y.Doc()
  return { doc, documents: doc.getMap(DOCUMENTS_MAP_NAME), groups: doc.getMap(GROUPS_MAP_NAME), sections: doc.getMap(SECTIONS_MAP_NAME) }
}

function keys(target: Index): string[] {
  return orderedSections(listGroups(target.groups), readVirtualSections(target.sections)).map((item) => item.key)
}

function withGroups(...names: string[]): Index {
  const target = index()
  names.forEach((name, position) => createGroupEntry(target.groups, name, `g${position + 1}`))
  return target
}

function sync(a: Y.Doc, b: Y.Doc): void {
  Y.applyUpdate(b, Y.encodeStateAsUpdate(a, Y.encodeStateVector(b)))
  Y.applyUpdate(a, Y.encodeStateAsUpdate(b, Y.encodeStateVector(a)))
}

describe("section order (Unit 38B)", () => {
  it("shows Pinned first and Ungrouped last when nobody moved them", () => {
    const target = withGroups("Work", "Home")
    expect(keys(target)).toEqual(["pinned", "group:g1", "group:g2", "ungrouped"])
    expect(orderedSections([], NO_VIRTUAL_SECTIONS).map((item) => item.key)).toEqual(["pinned", "ungrouped"])
  })

  it("moves Ungrouped up among the groups with one stored number", () => {
    const target = withGroups("Work", "Home")
    const visible = keys(target)
    expect(moveSectionEntry(target.groups, target.sections, visible, "ungrouped", 1)).toBe(true)
    expect(keys(target)).toEqual(["pinned", "ungrouped", "group:g1", "group:g2"])
    expect(typeof target.sections.get("ungrouped:order")).toBe("number")
  })

  it("moves a group below Ungrouped and keeps it there", () => {
    const target = withGroups("Work", "Home")
    moveSectionEntry(target.groups, target.sections, keys(target), "group:g1", 3)
    expect(keys(target)).toEqual(["pinned", "group:g2", "ungrouped", "group:g1"])
  })

  it("moves Pinned down and places a hidden Pinned by the visible keys", () => {
    const target = withGroups("Work", "Home")
    moveSectionEntry(target.groups, target.sections, keys(target), "pinned", 2)
    expect(keys(target)).toEqual(["group:g1", "group:g2", "pinned", "ungrouped"])
    // With no pinned document, Pinned does not show. A move among the shown
    // sections leaves its place next to its neighbours.
    const visible = ["group:g1", "group:g2", "ungrouped"]
    moveSectionEntry(target.groups, target.sections, visible, "ungrouped", 0)
    expect(keys(target).filter((key) => key !== "pinned")).toEqual(["ungrouped", "group:g1", "group:g2"])
  })

  it("keeps a hidden Pinned with no stored place on top after a group moves to the top", () => {
    const target = withGroups("Work", "Home")
    const visible = ["group:g1", "group:g2", "ungrouped"]
    expect(moveSectionEntry(target.groups, target.sections, visible, "group:g2", 0)).toBe(true)
    expect(target.sections.has("pinned:order")).toBe(false)
    expect(keys(target)).toEqual(["pinned", "group:g2", "group:g1", "ungrouped"])
  })

  it("does nothing for a move to the same place or of an unknown key", () => {
    const target = withGroups("Work")
    expect(moveSectionEntry(target.groups, target.sections, keys(target), "group:g1", 1)).toBe(false)
    expect(moveSectionEntry(target.groups, target.sections, keys(target), "group:nope", 0)).toBe(false)
    expect(target.sections.size).toBe(0)
  })

  it("numbers all sections again when no number fits", () => {
    const target = withGroups("Work", "Home")
    target.groups.get("g1")?.set("order", 0)
    target.groups.get("g2")?.set("order", Number.MIN_VALUE)
    moveSectionEntry(target.groups, target.sections, keys(target), "ungrouped", 2)
    expect(keys(target)).toEqual(["pinned", "group:g1", "ungrouped", "group:g2"])
  })

  it("sets and clears the color tag of a virtual section", () => {
    const target = index()
    expect(setVirtualColorTagEntry(target.sections, "pinned", "red")).toBe(true)
    expect(setVirtualColorTagEntry(target.sections, "pinned", "red")).toBe(false)
    expect(readVirtualSections(target.sections).pinned.colorTag).toBe("red")
    expect(setVirtualColorTagEntry(target.sections, "pinned", null)).toBe(true)
    expect(readVirtualSections(target.sections).pinned.colorTag).toBeUndefined()
  })

  it("ignores values of a wrong type and unknown keys in the sections map", () => {
    const target = index()
    target.sections.set("pinned:order", "first")
    target.sections.set("ungrouped:colorTag", "plaid")
    target.sections.set("later:feature", { any: 1 })
    expect(readVirtualSections(target.sections)).toEqual({ pinned: {}, ungrouped: {} })
    expect(keys(target)).toEqual(["pinned", "ungrouped"])
  })

  it("keeps a new group above a moved Ungrouped that follows the last group", () => {
    const target = withGroups("Work", "Home")
    moveSectionEntry(target.groups, target.sections, keys(target), "ungrouped", 2)
    moveSectionEntry(target.groups, target.sections, keys(target), "group:g2", 1)
    expect(keys(target)).toEqual(["pinned", "group:g2", "group:g1", "ungrouped"])
    // "The last group + 1" is a number above the stored Ungrouped now.
    createGroupEntry(target.groups, "Read", "g3")
    expect(keys(target)).toEqual(["pinned", "group:g2", "group:g1", "ungrouped", "group:g3"])
    expect(placeNewGroupEntry(target.groups, target.sections, "g3")).toBe(true)
    expect(keys(target)).toEqual(["pinned", "group:g2", "group:g1", "group:g3", "ungrouped"])
  })

  it("leaves a new group in place when no virtual section follows the last group", () => {
    const target = withGroups("Work")
    createGroupEntry(target.groups, "Home", "g2")
    expect(placeNewGroupEntry(target.groups, target.sections, "g2")).toBe(false)
    expect(keys(target)).toEqual(["pinned", "group:g1", "group:g2", "ungrouped"])
  })
})

describe("sections map and older builds (Unit 38B)", () => {
  it("never makes a group, a folder, or a group name from a virtual section", () => {
    const target = withGroups("Work")
    const id = createDocumentEntry(target.documents, { title: "Loose" })
    moveSectionEntry(target.groups, target.sections, keys(target), "ungrouped", 0)
    setVirtualColorTagEntry(target.sections, "ungrouped", "blue")
    setVirtualColorTagEntry(target.sections, "pinned", "red")
    expect(listGroups(target.groups).map((group) => group.name)).toEqual(["Work"])
    const layout = buildFolderLayout(listDocuments(target.documents), listGroups(target.groups))
    expect(layout.groups.map((group) => group.name)).toEqual(["Work"])
    expect(layout.documents.find((entry) => entry.id === id)?.groupId).toBeNull()
  })

  it("passes the sections map and the order fields through a build that never reads them", () => {
    // A build before Unit 38B opens only the documents and groups maps. Yjs
    // keeps the root type that it does not open and sends it on.
    const newer = index()
    createGroupEntry(newer.groups, "Work", "g1")
    const id = createDocumentEntry(newer.documents, { title: "Plan" })
    setDocumentOrderKeysEntry(newer.documents, "ungrouped", new Map([[id, "V"]]))
    moveSectionEntry(newer.groups, newer.sections, keys(newer), "ungrouped", 0)
    setVirtualColorTagEntry(newer.sections, "pinned", "green")

    const older = new Y.Doc()
    Y.applyUpdate(older, Y.encodeStateAsUpdate(newer.doc))
    const olderDocuments: DocumentsMap = older.getMap(DOCUMENTS_MAP_NAME)
    const olderGroups: GroupsMap = older.getMap(GROUPS_MAP_NAME)
    // The older build works on as before: it lists, renames and moves.
    expect(listGroups(olderGroups).map((group) => group.name)).toEqual(["Work"])
    olderDocuments.get(id)?.set("title", "Plan 2")
    setDocumentGroupEntry(olderDocuments, id, "g1")

    const third = index()
    Y.applyUpdate(third.doc, Y.encodeStateAsUpdate(older))
    expect(readVirtualSections(third.sections)).toEqual(readVirtualSections(newer.sections))
    const entry = listDocuments(third.documents).find((summary) => summary.id === id)
    expect(entry?.title).toBe("Plan 2")
    expect(entry?.groupId).toBe("g1")
    expect(entry?.orderKeys).toEqual({ ungrouped: "V" })
  })
})

describe("two machines (Unit 38B)", () => {
  it("converge on the section order and the tags after moves at the same time", () => {
    const a = withGroups("Work", "Home", "Read")
    const b = index()
    sync(a.doc, b.doc)
    moveSectionEntry(a.groups, a.sections, keys(a), "ungrouped", 0)
    setVirtualColorTagEntry(a.sections, "ungrouped", "blue")
    moveSectionEntry(b.groups, b.sections, keys(b), "group:g3", 1)
    setVirtualColorTagEntry(b.sections, "ungrouped", "red")
    sync(a.doc, b.doc)
    expect(keys(a)).toEqual(keys(b))
    expect(readVirtualSections(a.sections)).toEqual(readVirtualSections(b.sections))
    expect(keys(a)).toHaveLength(5)
  })

  it("converge on the Custom order after two drops in one section at the same time", () => {
    const a = index()
    const ids = ["one", "two", "three", "four"].map((title) => createDocumentEntry(a.documents, { title }))
    setDocumentOrderKeysEntry(a.documents, "ungrouped", new Map(ids.map((id, position) => [id, ["A", "F", "M", "T"][position] as string])))
    const b = index()
    sync(a.doc, b.doc)
    setDocumentOrderKeysEntry(a.documents, "ungrouped", new Map([[ids[3] as string, "B"]]))
    setDocumentOrderKeysEntry(b.documents, "ungrouped", new Map([[ids[0] as string, "Z"]]))
    sync(a.doc, b.doc)
    const order = (target: Index): string[] =>
      listDocuments(target.documents)
        .map((summary) => ({ id: summary.id, key: summary.orderKeys?.ungrouped ?? "" }))
        .sort((x, y) => (x.key < y.key ? -1 : 1))
        .map((row) => row.id)
    expect(order(a)).toEqual(order(b))
    expect(order(a)).toEqual([ids[3], ids[1], ids[2], ids[0]])
  })
})
