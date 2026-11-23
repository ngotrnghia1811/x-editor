import { describe, expect, it } from "vitest"
import * as Y from "yjs"
import { createGroupEntry, deleteGroupEntry, GROUPS_MAP_NAME, listGroups, moveGroupEntry, orderBetween, renameGroupEntry, type GroupsMap } from "../src/documents/document-groups"
import {
  createDocumentEntry,
  deleteDocumentEntry,
  DOCUMENTS_MAP_NAME,
  findDailyNoteId,
  listDocuments,
  restoreDocumentEntry,
  setDocumentGroupEntry,
  setDocumentPinnedEntry,
  setDocumentTemplateEntry,
  snapshotDocumentEntry,
  withFormerId,
  type DocumentsMap,
} from "../src/documents/document-index"
import { sidebarLayout } from "../src/sidebar/sidebar-sections"

// Unit 27D, W2: the custom groups, the template mark, and the daily date
// live in the synced `__index` document. These tests run the real map
// operations on bare `Y.Doc` objects, and sync two of them the way the hub
// does, with Yjs updates.

interface Machine {
  doc: Y.Doc
  documents: DocumentsMap
  groups: GroupsMap
}

function machine(): Machine {
  const doc = new Y.Doc()
  return { doc, documents: doc.getMap(DOCUMENTS_MAP_NAME), groups: doc.getMap(GROUPS_MAP_NAME) }
}

// Sends every change of each machine to the other one.
function sync(a: Machine, b: Machine): void {
  Y.applyUpdate(b.doc, Y.encodeStateAsUpdate(a.doc, Y.encodeStateVector(b.doc)))
  Y.applyUpdate(a.doc, Y.encodeStateAsUpdate(b.doc, Y.encodeStateVector(a.doc)))
}

function sectionTitles(m: Machine): Array<[string, string[]]> {
  const layout = sidebarLayout(listDocuments(m.documents), listGroups(m.groups))
  return layout.sections.map((section) => [section.name, section.rows.map((row) => row.title)])
}

describe("custom groups in the synced index (Unit 27D)", () => {
  it("syncs a new group, a move into it, and a rename between two machines", () => {
    const a = machine()
    const b = machine()
    const note = createDocumentEntry(a.documents, { title: "Note" })
    createDocumentEntry(a.documents, { title: "Loose" })
    sync(a, b)
    const work = createGroupEntry(b.groups, "Work") ?? ""
    expect(setDocumentGroupEntry(b.documents, note, work)).toBe(true)
    sync(a, b)
    expect(listGroups(a.groups).map((group) => group.name)).toEqual(["Work"])
    expect(snapshotDocumentEntry(a.documents, note)?.groupId).toBe(work)
    renameGroupEntry(a.groups, work, "  Work   items ")
    sync(a, b)
    expect(sectionTitles(b)).toEqual([
      ["Work items", ["Note"]],
      ["Ungrouped", ["Loose"]],
    ])
  })

  it("removes a group, and moves a document that is still in it to Ungrouped, and never deletes a document (the sidebar sends the documents to the Trash first, Unit 34B)", () => {
    const a = machine()
    const groupId = createGroupEntry(a.groups, "Old") ?? ""
    const one = createDocumentEntry(a.documents, { title: "One" })
    const two = createDocumentEntry(a.documents, { title: "Two" })
    setDocumentGroupEntry(a.documents, one, groupId)
    setDocumentGroupEntry(a.documents, two, groupId)
    a.doc.transact(() => deleteGroupEntry(a.groups, a.documents, groupId))
    expect(listGroups(a.groups)).toEqual([])
    expect(listDocuments(a.documents).map((entry) => [entry.title, entry.groupId])).toEqual(
      expect.arrayContaining([
        ["One", undefined],
        ["Two", undefined],
      ]),
    )
    expect(a.documents.size).toBe(2)
  })

  it("shows a document that another machine moved into a group that this machine deleted as Ungrouped", () => {
    const a = machine()
    const b = machine()
    const groupId = createGroupEntry(a.groups, "Gone") ?? ""
    const doc = createDocumentEntry(a.documents, { title: "Moved late" })
    sync(a, b)
    // At the same time: A deletes the group, B moves the document into it.
    a.doc.transact(() => deleteGroupEntry(a.groups, a.documents, groupId))
    setDocumentGroupEntry(b.documents, doc, groupId)
    sync(a, b)
    expect(snapshotDocumentEntry(a.documents, doc)?.groupId).toBe(groupId)
    expect(sectionTitles(a)).toEqual([["Ungrouped", ["Moved late"]]])
  })

  it("reorders the groups, and two machines agree on the order", () => {
    const a = machine()
    const b = machine()
    const first = createGroupEntry(a.groups, "First") ?? ""
    createGroupEntry(a.groups, "Second")
    const third = createGroupEntry(a.groups, "Third") ?? ""
    sync(a, b)
    expect(moveGroupEntry(b.groups, third, 0)).toBe(true)
    expect(moveGroupEntry(b.groups, first, 2)).toBe(true)
    expect(moveGroupEntry(b.groups, first, 2)).toBe(false)
    sync(a, b)
    expect(listGroups(a.groups).map((group) => group.name)).toEqual(["Third", "Second", "First"])
    expect(listGroups(b.groups).map((group) => group.name)).toEqual(["Third", "Second", "First"])
  })

  it("Unit 28A: two machines that reorder the groups at the same time end with one order, and both moves stay", () => {
    const a = machine()
    const b = machine()
    const one = createGroupEntry(a.groups, "One") ?? ""
    const two = createGroupEntry(a.groups, "Two") ?? ""
    const three = createGroupEntry(a.groups, "Three") ?? ""
    const four = createGroupEntry(a.groups, "Four") ?? ""
    sync(a, b)
    // At the same time: A drags "One" to the end, B drags "Four" to the top.
    expect(moveGroupEntry(a.groups, one, 3)).toBe(true)
    expect(moveGroupEntry(b.groups, four, 0)).toBe(true)
    sync(a, b)
    const names = (m: Machine): string[] => listGroups(m.groups).map((group) => group.name)
    expect(names(a)).toEqual(names(b))
    expect(names(a)).toEqual(["Four", "Two", "Three", "One"])
    expect([one, two, three, four].every((id) => a.groups.has(id))).toBe(true)
  })

  it("Unit 28A: two machines that move the same group to two places at the same time end with the same order on both", () => {
    const a = machine()
    const b = machine()
    const one = createGroupEntry(a.groups, "One") ?? ""
    createGroupEntry(a.groups, "Two")
    createGroupEntry(a.groups, "Three")
    sync(a, b)
    moveGroupEntry(a.groups, one, 2)
    moveGroupEntry(b.groups, one, 1)
    sync(a, b)
    const names = (m: Machine): string[] => listGroups(m.groups).map((group) => group.name)
    expect(names(a)).toEqual(names(b))
    expect([...names(a)].sort()).toEqual(["One", "Three", "Two"])
  })

  it("Unit 28A: a move writes the order of the moved group only, and numbers all groups again when no order fits", () => {
    const a = machine()
    const one = createGroupEntry(a.groups, "One") ?? ""
    const two = createGroupEntry(a.groups, "Two") ?? ""
    const three = createGroupEntry(a.groups, "Three") ?? ""
    const changed: string[] = []
    a.groups.observeDeep((events) => {
      for (const event of events) if (event instanceof Y.YMapEvent) for (const key of event.keysChanged) changed.push(`${String(event.path[0] ?? "")}:${key}`)
    })
    moveGroupEntry(a.groups, three, 1)
    expect(changed).toEqual([`${three}:order`])
    expect(listGroups(a.groups).map((group) => group.name)).toEqual(["One", "Three", "Two"])
    // Two groups with the same order (two machines made them at once): no
    // order fits between them, so every group gets 0, 1, 2.
    a.groups.get(two)?.set("order", 5)
    a.groups.get(three)?.set("order", 5)
    a.groups.get(one)?.set("order", 9)
    moveGroupEntry(a.groups, one, 1)
    expect(listGroups(a.groups).map((group) => group.order)).toEqual([0, 1, 2])
  })

  it("Unit 28A: finds an order between two neighbours, or none", () => {
    expect(orderBetween(null, null)).toBe(0)
    expect(orderBetween(null, 0)).toBe(-1)
    expect(orderBetween(3, null)).toBe(4)
    expect(orderBetween(1, 2)).toBe(1.5)
    expect(orderBetween(2, 2)).toBeNull()
    expect(orderBetween(1, 1 + Number.EPSILON)).toBeNull()
  })

  it("orders two groups that two machines made at the same time the same way on both", () => {
    const a = machine()
    const b = machine()
    createGroupEntry(a.groups, "From A", "aaaa")
    createGroupEntry(b.groups, "From B", "bbbb")
    sync(a, b)
    expect(listGroups(a.groups).map((group) => group.name)).toEqual(["From A", "From B"])
    expect(listGroups(b.groups).map((group) => group.name)).toEqual(["From A", "From B"])
  })

  it("refuses a blank group name and an unsafe group id", () => {
    const a = machine()
    expect(createGroupEntry(a.groups, "   ")).toBeNull()
    expect(createGroupEntry(a.groups, "Name", "../x")).toBeNull()
    const doc = createDocumentEntry(a.documents, { title: "D" })
    expect(setDocumentGroupEntry(a.documents, doc, "a/b")).toBe(false)
  })
})

describe("a deleted document restored from the Trash or by Undo (Unit 27D)", () => {
  it("goes back into its group when the group still exists, and to Ungrouped when it does not", () => {
    const a = machine()
    const kept = createGroupEntry(a.groups, "Kept") ?? ""
    const lost = createGroupEntry(a.groups, "Lost") ?? ""
    const one = createDocumentEntry(a.documents, { title: "One" })
    const two = createDocumentEntry(a.documents, { title: "Two" })
    setDocumentGroupEntry(a.documents, one, kept)
    setDocumentGroupEntry(a.documents, two, lost)
    setDocumentTemplateEntry(a.documents, two, true)
    const snapOne = snapshotDocumentEntry(a.documents, one)
    const snapTwo = snapshotDocumentEntry(a.documents, two)
    deleteDocumentEntry(a.documents, one)
    deleteDocumentEntry(a.documents, two)
    a.doc.transact(() => deleteGroupEntry(a.groups, a.documents, lost))
    const hasGroup = (id: string): boolean => a.groups.has(id)
    const newOne = restoreDocumentEntry(a.documents, withFormerId(snapOne!, one), "new-one", hasGroup)
    const newTwo = restoreDocumentEntry(a.documents, withFormerId(snapTwo!, two), "new-two", hasGroup)
    expect(snapshotDocumentEntry(a.documents, newOne)).toMatchObject({ groupId: kept, formerIds: [one] })
    const restoredTwo = snapshotDocumentEntry(a.documents, newTwo)
    expect(restoredTwo?.groupId).toBeUndefined()
    expect(restoredTwo).toMatchObject({ template: true, formerIds: [two] })
  })

  it("keeps the daily date, so the same day still opens the restored note", () => {
    const a = machine()
    const daily = createDocumentEntry(a.documents, { title: "2026-10-05 Monday", dailyDate: "2026-10-05" })
    const snapshot = snapshotDocumentEntry(a.documents, daily)
    deleteDocumentEntry(a.documents, daily)
    expect(findDailyNoteId(a.documents, "2026-10-05")).toBeNull()
    restoreDocumentEntry(a.documents, snapshot!, "restored")
    expect(findDailyNoteId(a.documents, "2026-10-05")).toBe("restored")
  })
})

describe("the template mark and the daily date in the index (Unit 27D)", () => {
  it("sets and clears the template mark like the pin, with no time change", () => {
    const a = machine()
    const id = createDocumentEntry(a.documents, { title: "Meeting" })
    a.documents.get(id)?.set("updatedAt", 5)
    expect(setDocumentTemplateEntry(a.documents, id, true)).toBe(true)
    expect(setDocumentTemplateEntry(a.documents, id, true)).toBe(false)
    expect(snapshotDocumentEntry(a.documents, id)).toMatchObject({ template: true, updatedAt: 5 })
    expect(setDocumentTemplateEntry(a.documents, id, false)).toBe(true)
    expect(a.documents.get(id)?.has("template")).toBe(false)
  })

  it("picks the oldest daily note of a day when two machines made one while apart, on both machines", () => {
    const a = machine()
    const b = machine()
    const fromA = createDocumentEntry(a.documents, { title: "2026-10-05 Monday", dailyDate: "2026-10-05" })
    const fromB = createDocumentEntry(b.documents, { title: "2026-10-05 Monday", dailyDate: "2026-10-05" })
    a.documents.get(fromA)?.set("createdAt", 2000)
    b.documents.get(fromB)?.set("createdAt", 1000)
    sync(a, b)
    expect(findDailyNoteId(a.documents, "2026-10-05")).toBe(fromB)
    expect(findDailyNoteId(b.documents, "2026-10-05")).toBe(fromB)
    expect(findDailyNoteId(a.documents, "2026-10-06")).toBeNull()
  })

  it("finds the daily note by its date after a rename, not by its title", () => {
    const a = machine()
    const id = createDocumentEntry(a.documents, { title: "2026-10-05 Monday", dailyDate: "2026-10-05" })
    a.documents.get(id)?.set("title", "Planning day")
    expect(findDailyNoteId(a.documents, "2026-10-05")).toBe(id)
  })

  it("reads an entry that an older build wrote, with none of the new fields, and ignores bad values", () => {
    const a = machine()
    const old = new Y.Map<unknown>()
    old.set("title", "Old")
    old.set("updatedAt", 1)
    a.documents.set("old-id", old as Y.Map<unknown>)
    const odd = new Y.Map<unknown>()
    odd.set("title", "Odd")
    odd.set("groupId", "a/b")
    odd.set("template", "yes")
    odd.set("dailyDate", "Monday")
    a.documents.set("odd-id", odd as Y.Map<unknown>)
    const [first, second] = listDocuments(a.documents).sort((x, y) => x.title.localeCompare(y.title))
    expect(first).toMatchObject({ title: "Odd" })
    expect([first?.groupId, first?.template, first?.dailyDate]).toEqual([undefined, undefined, undefined])
    expect(second).toMatchObject({ title: "Old", pinned: false })
  })

  it("leaves the documents map in the shape that an older build reads: the groups live in their own map", () => {
    const a = machine()
    const groupId = createGroupEntry(a.groups, "Work") ?? ""
    const id = createDocumentEntry(a.documents, { title: "Doc" })
    setDocumentGroupEntry(a.documents, id, groupId)
    setDocumentPinnedEntry(a.documents, id, true)
    // An older build reads only these keys of an entry.
    const entry = a.documents.get(id)
    expect(entry?.get("title")).toBe("Doc")
    expect(entry?.get("pinned")).toBe(true)
    expect([...a.doc.share.keys()].sort()).toEqual([DOCUMENTS_MAP_NAME, GROUPS_MAP_NAME])
  })
})
