import { describe, expect, it } from "vitest"
import * as Y from "yjs"
import { createGroupEntry, GROUPS_MAP_NAME, listGroups, type GroupsMap } from "../src/documents/document-groups"
import {
  createDocumentEntry,
  deleteDocumentEntry,
  DOCUMENTS_MAP_NAME,
  listDocuments,
  restoreDocumentEntry,
  setDocumentGroupEntry,
  setDocumentPinnedEntry,
  setDocumentTemplateEntry,
  snapshotDocumentEntry,
  type DocumentsMap,
  type DocumentSummary,
} from "../src/documents/document-index"
import { deleteGroupWithDocuments, groupDocumentIds } from "../src/documents/group-delete"
import { deleteGroupEntry } from "../src/documents/document-groups"

// Unit 34B: a group delete sends every document of the group to the Trash,
// then removes the group (Q-A 6.4). These tests run the order of the steps
// with a bare `Y.Doc` for the index and a list for the Trash.

function summary(id: string, extra: Partial<DocumentSummary> = {}): DocumentSummary {
  return { id, title: id, titleIsExplicit: true, createdAt: 0, updatedAt: 0, pinned: false, ...extra }
}

describe("the documents of a group", () => {
  it("lists every document that names the group: pinned, template, and daily note too", () => {
    const list = [
      summary("plain", { groupId: "g1" }),
      summary("pinned", { groupId: "g1", pinned: true }),
      summary("template", { groupId: "g1", template: true }),
      summary("daily", { groupId: "g1", dailyDate: "2026-11-22" }),
      summary("other", { groupId: "g2" }),
      summary("none"),
    ]
    expect(groupDocumentIds(list, "g1", null)).toEqual(["plain", "pinned", "template", "daily"])
  })

  it("puts the open document last, so the switch of its delete never opens a document that goes next", () => {
    const list = [summary("a", { groupId: "g1" }), summary("b", { groupId: "g1" }), summary("c", { groupId: "g1" })]
    expect(groupDocumentIds(list, "g1", "a")).toEqual(["b", "c", "a"])
    expect(groupDocumentIds(list, "g1", "b")).toEqual(["a", "c", "b"])
    expect(groupDocumentIds(list, "g1", "zzz")).toEqual(["a", "b", "c"])
    expect(groupDocumentIds(list, "g1", null)).toEqual(["a", "b", "c"])
  })

  it("gives no id for an empty group", () => {
    expect(groupDocumentIds([summary("a", { groupId: "g2" })], "g1", null)).toEqual([])
  })
})

interface Fixture {
  doc: Y.Doc
  documents: DocumentsMap
  groups: GroupsMap
  trash: DocumentSummary[]
  steps: string[]
  openRoom: string | null
  failIds: Set<string>
}

function fixture(): Fixture {
  const doc = new Y.Doc()
  return { doc, documents: doc.getMap(DOCUMENTS_MAP_NAME), groups: doc.getMap(GROUPS_MAP_NAME), trash: [], steps: [], openRoom: null, failIds: new Set() }
}

// The delete of one document, as `main.ts` runs it: the snapshot goes to the
// Trash (the hub trash in the app), and the entry leaves the index. A failed
// delete leaves the entry where it is.
function deps(f: Fixture) {
  return {
    list: () => listDocuments(f.documents),
    openRoom: () => f.openRoom,
    deleteDocument: async (id: string): Promise<void> => {
      f.steps.push(`delete ${id}`)
      if (f.failIds.has(id)) return
      const snapshot = snapshotDocumentEntry(f.documents, id)
      if (snapshot) f.trash.push(snapshot)
      deleteDocumentEntry(f.documents, id)
    },
    discardUndo: () => {
      f.steps.push("discard undo")
    },
    deleteGroup: (groupId: string): boolean => {
      f.steps.push(`delete group ${groupId}`)
      let deleted = false
      f.doc.transact(() => {
        deleted = deleteGroupEntry(f.groups, f.documents, groupId)
      })
      return deleted
    },
  }
}

describe("the delete of a group with its documents", () => {
  it("sends each document to the Trash, then lets the last undo go, then removes the group", async () => {
    const f = fixture()
    const groupId = createGroupEntry(f.groups, "Work") ?? ""
    const one = createDocumentEntry(f.documents, { title: "One" })
    const two = createDocumentEntry(f.documents, { title: "Two" })
    const outside = createDocumentEntry(f.documents, { title: "Outside" })
    setDocumentGroupEntry(f.documents, one, groupId)
    setDocumentGroupEntry(f.documents, two, groupId)
    const result = await deleteGroupWithDocuments(deps(f), groupId)
    expect(result).toEqual({ deleted: 2, failed: 0 })
    expect(f.trash.map((entry) => entry.title).sort()).toEqual(["One", "Two"])
    expect(f.steps.at(-2)).toBe("discard undo")
    expect(f.steps.at(-1)).toBe(`delete group ${groupId}`)
    expect(listGroups(f.groups)).toEqual([])
    expect(listDocuments(f.documents).map((entry) => entry.id)).toEqual([outside])
  })

  it("takes the pinned, template, and daily-note documents of the group too", async () => {
    const f = fixture()
    const groupId = createGroupEntry(f.groups, "Mixed") ?? ""
    const pinned = createDocumentEntry(f.documents, { title: "Pinned" })
    const template = createDocumentEntry(f.documents, { title: "Template" })
    const daily = createDocumentEntry(f.documents, { title: "Daily", dailyDate: "2026-11-22" })
    for (const id of [pinned, template, daily]) setDocumentGroupEntry(f.documents, id, groupId)
    setDocumentPinnedEntry(f.documents, pinned, true)
    setDocumentTemplateEntry(f.documents, template, true)
    const result = await deleteGroupWithDocuments(deps(f), groupId)
    expect(result.deleted).toBe(3)
    expect(f.trash.map((entry) => entry.title).sort()).toEqual(["Daily", "Pinned", "Template"])
    expect(f.trash.find((entry) => entry.title === "Pinned")?.pinned).toBe(true)
    expect(f.trash.find((entry) => entry.title === "Template")?.template).toBe(true)
    expect(f.trash.find((entry) => entry.title === "Daily")?.dailyDate).toBe("2026-11-22")
    expect(f.documents.size).toBe(0)
  })

  it("deletes the open document last", async () => {
    const f = fixture()
    const groupId = createGroupEntry(f.groups, "Work") ?? ""
    const ids = ["A", "B", "C"].map((title) => createDocumentEntry(f.documents, { title }))
    for (const id of ids) setDocumentGroupEntry(f.documents, id, groupId)
    f.openRoom = ids[0] ?? null
    await deleteGroupWithDocuments(deps(f), groupId)
    const deletes = f.steps.filter((step) => step.startsWith("delete ") && !step.startsWith("delete group"))
    expect(deletes.at(-1)).toBe(`delete ${ids[0]}`)
  })

  it("removes an empty group and deletes no document", async () => {
    const f = fixture()
    const groupId = createGroupEntry(f.groups, "Empty") ?? ""
    const keep = createDocumentEntry(f.documents, { title: "Keep" })
    const result = await deleteGroupWithDocuments(deps(f), groupId)
    expect(result).toEqual({ deleted: 0, failed: 0 })
    expect(f.trash).toEqual([])
    expect(listGroups(f.groups)).toEqual([])
    expect(f.documents.has(keep)).toBe(true)
  })

  it("keeps a document whose delete failed, in Ungrouped, and loses no document", async () => {
    const f = fixture()
    const groupId = createGroupEntry(f.groups, "Work") ?? ""
    const good = createDocumentEntry(f.documents, { title: "Good" })
    const bad = createDocumentEntry(f.documents, { title: "Bad" })
    setDocumentGroupEntry(f.documents, good, groupId)
    setDocumentGroupEntry(f.documents, bad, groupId)
    f.failIds.add(bad)
    const result = await deleteGroupWithDocuments(deps(f), groupId)
    expect(result).toEqual({ deleted: 1, failed: 1 })
    expect(f.trash.map((entry) => entry.title)).toEqual(["Good"])
    expect(listGroups(f.groups)).toEqual([])
    expect(snapshotDocumentEntry(f.documents, bad)?.groupId).toBeUndefined()
  })
})

describe("a restore from the Trash after a group delete", () => {
  it("puts the document in Ungrouped, because its group no longer exists", async () => {
    const f = fixture()
    const groupId = createGroupEntry(f.groups, "Work") ?? ""
    const id = createDocumentEntry(f.documents, { title: "Report" })
    setDocumentGroupEntry(f.documents, id, groupId)
    await deleteGroupWithDocuments(deps(f), groupId)
    const trashed = f.trash[0]
    expect(trashed?.groupId).toBe(groupId)
    const restored = restoreDocumentEntry(f.documents, trashed as DocumentSummary, "restored-room", (candidate) => f.groups.has(candidate))
    const entry = snapshotDocumentEntry(f.documents, restored)
    expect(entry?.title).toBe("Report")
    expect(entry?.groupId).toBeUndefined()
  })

  it("keeps the group when the group still exists", () => {
    const f = fixture()
    const groupId = createGroupEntry(f.groups, "Still here") ?? ""
    const snapshot = summary("old", { groupId })
    const restored = restoreDocumentEntry(f.documents, snapshot, "room-2", (candidate) => f.groups.has(candidate))
    expect(snapshotDocumentEntry(f.documents, restored)?.groupId).toBe(groupId)
  })
})
