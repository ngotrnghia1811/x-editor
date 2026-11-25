import { describe, expect, it } from "vitest"
import * as Y from "yjs"
import {
  createGroupEntry,
  GROUPS_MAP_NAME,
  listGroups,
  renameGroupEntry,
  setGroupColorTagEntry,
  type GroupsMap,
} from "../src/documents/document-groups"
import {
  createDocumentEntry,
  deleteDocumentEntry,
  DOCUMENTS_MAP_NAME,
  listDocuments,
  renameDocumentEntry,
  restoreDocumentEntry,
  setDocumentColorTagEntry,
  setDocumentGroupEntry,
  snapshotDocumentEntry,
  type DocumentsMap,
} from "../src/documents/document-index"
import { isColorTag } from "../src/documents/index-fields"
import { COLOR_NAMES, type ColorName } from "../src/markdown/color-logic"
import { sidebarLayout } from "../src/sidebar/sidebar-sections"
import { roomDeleteMetadata } from "../src/workspace/hub-http"
import { parseRestoreAnswer } from "../src/workspace/hub-trash"

// Unit 34B: the color tag of a document and of a custom group lives in the
// synced `__index` document, in the field `colorTag`. These tests run the
// real map operations on bare `Y.Doc` objects.

interface Machine {
  doc: Y.Doc
  documents: DocumentsMap
  groups: GroupsMap
}

function machine(): Machine {
  const doc = new Y.Doc()
  return { doc, documents: doc.getMap(DOCUMENTS_MAP_NAME), groups: doc.getMap(GROUPS_MAP_NAME) }
}

function sync(a: Machine, b: Machine): void {
  Y.applyUpdate(b.doc, Y.encodeStateAsUpdate(a.doc, Y.encodeStateVector(b.doc)))
  Y.applyUpdate(a.doc, Y.encodeStateAsUpdate(b.doc, Y.encodeStateVector(a.doc)))
}

describe("the validator of the color tag", () => {
  it("accepts the nine color names and nothing else", () => {
    for (const name of COLOR_NAMES) expect(isColorTag(name)).toBe(true)
    for (const bad of ["", "Red", "RED", "teal", "red ", "#ff0000", "rgb(1,2,3)", null, undefined, 3, {}, ["red"]]) expect(isColorTag(bad)).toBe(false)
  })
})

describe("the color tag of a document", () => {
  it("sets, reads, changes, and clears the tag, and reports a change only when one happened", () => {
    const m = machine()
    const id = createDocumentEntry(m.documents, { title: "Note" })
    expect(snapshotDocumentEntry(m.documents, id)?.colorTag).toBeUndefined()
    expect(setDocumentColorTagEntry(m.documents, id, "blue")).toBe(true)
    expect(snapshotDocumentEntry(m.documents, id)?.colorTag).toBe("blue")
    expect(setDocumentColorTagEntry(m.documents, id, "blue")).toBe(false)
    expect(setDocumentColorTagEntry(m.documents, id, "red")).toBe(true)
    expect(snapshotDocumentEntry(m.documents, id)?.colorTag).toBe("red")
    expect(setDocumentColorTagEntry(m.documents, id, null)).toBe(true)
    expect(m.documents.get(id)?.has("colorTag")).toBe(false)
    expect(setDocumentColorTagEntry(m.documents, id, null)).toBe(false)
  })

  it("returns false for an id that is not in the index", () => {
    const m = machine()
    expect(setDocumentColorTagEntry(m.documents, "missing", "blue")).toBe(false)
  })

  it("does not change the time of the document, because a tag is no edit", () => {
    const m = machine()
    const id = createDocumentEntry(m.documents, { title: "Note" })
    m.documents.get(id)?.set("updatedAt", 1234)
    setDocumentColorTagEntry(m.documents, id, "green")
    expect(snapshotDocumentEntry(m.documents, id)?.updatedAt).toBe(1234)
  })

  it("ignores a value that is not one of the nine names, in the write and in the read", () => {
    const m = machine()
    const id = createDocumentEntry(m.documents, { title: "Note" })
    expect(setDocumentColorTagEntry(m.documents, id, "teal" as ColorName)).toBe(false)
    expect(m.documents.get(id)?.has("colorTag")).toBe(false)
    // An entry from the network can hold any value.
    m.documents.get(id)?.set("colorTag", "teal")
    expect(snapshotDocumentEntry(m.documents, id)?.colorTag).toBeUndefined()
    m.documents.get(id)?.set("colorTag", 7)
    expect(listDocuments(m.documents)[0]?.colorTag).toBeUndefined()
  })

  it("syncs between two machines", () => {
    const a = machine()
    const b = machine()
    const id = createDocumentEntry(a.documents, { title: "Note" })
    sync(a, b)
    setDocumentColorTagEntry(b.documents, id, "purple")
    sync(a, b)
    expect(snapshotDocumentEntry(a.documents, id)?.colorTag).toBe("purple")
    setDocumentColorTagEntry(a.documents, id, null)
    sync(a, b)
    expect(snapshotDocumentEntry(b.documents, id)?.colorTag).toBeUndefined()
  })

  it("stays when an older build renames the document, because each field is its own key of the entry", () => {
    // An older build never reads `colorTag`. It writes the fields that it
    // knows with `entry.set(...)`, one key at a time, as `renameDocumentEntry`
    // does. So the key that it does not know stays in the entry.
    const a = machine()
    const b = machine()
    const id = createDocumentEntry(a.documents, { title: "Note" })
    setDocumentColorTagEntry(a.documents, id, "orange")
    sync(a, b)
    renameDocumentEntry(b.documents, id, "Renamed on the other machine")
    sync(a, b)
    expect(snapshotDocumentEntry(a.documents, id)?.title).toBe("Renamed on the other machine")
    expect(snapshotDocumentEntry(a.documents, id)?.colorTag).toBe("orange")
    expect(tagOf(b.documents, id)).toBe("orange")
  })

  it("is kept by the undo of a delete and by a restore from the Trash snapshot", () => {
    const m1 = machine()
    const id = createDocumentEntry(m1.documents, { title: "Tagged" })
    setDocumentColorTagEntry(m1.documents, id, "pink")
    const snapshot = snapshotDocumentEntry(m1.documents, id)
    expect(snapshot).not.toBeNull()
    deleteDocumentEntry(m1.documents, id)
    const restored = restoreDocumentEntry(m1.documents, snapshot as NonNullable<typeof snapshot>, "new-id")
    expect(snapshotDocumentEntry(m1.documents, restored)?.colorTag).toBe("pink")
  })

  // Unit 34D: the delete body carries the tag to the hub Trash, and the
  // restore answer of the hub carries it back into the new index entry.
  it("is kept by a restore from the hub Trash: delete metadata, restore answer, new index entry", () => {
    const m1 = machine()
    const id = createDocumentEntry(m1.documents, { title: "Tagged" })
    setDocumentColorTagEntry(m1.documents, id, "yellow")
    const snapshot = snapshotDocumentEntry(m1.documents, id) as NonNullable<ReturnType<typeof snapshotDocumentEntry>>
    const metadata = roomDeleteMetadata(snapshot)
    expect(metadata.colorTag).toBe("yellow")
    deleteDocumentEntry(m1.documents, id)
    const state = btoa(String.fromCharCode(1, 2, 3))
    const answer = parseRestoreAnswer({ status: 200, body: { room: "restored-room", ...metadata, deletedAt: 30, state } })
    expect(answer.ok).toBe(true)
    if (!answer.ok) return
    const restored = restoreDocumentEntry(m1.documents, answer.value.snapshot, answer.value.room)
    expect(snapshotDocumentEntry(m1.documents, restored)?.colorTag).toBe("yellow")
  })

  it("drops an invalid tag of a snapshot in a restore", () => {
    const m1 = machine()
    const restored = restoreDocumentEntry(m1.documents, { id: "x", title: "T", titleIsExplicit: true, createdAt: 1, updatedAt: 2, pinned: false, colorTag: "teal" as ColorName }, "new-id")
    expect(m1.documents.get(restored)?.has("colorTag")).toBe(false)
  })
})

function tagOf(documents: DocumentsMap, id: string): unknown {
  return documents.get(id)?.get("colorTag")
}

describe("the color tag of a group", () => {
  it("sets, reads, changes, and clears the tag", () => {
    const x = machine()
    const groupId = createGroupEntry(x.groups, "Work") ?? ""
    expect(listGroups(x.groups)[0]?.colorTag).toBeUndefined()
    expect(setGroupColorTagEntry(x.groups, groupId, "green")).toBe(true)
    expect(listGroups(x.groups)[0]?.colorTag).toBe("green")
    expect(setGroupColorTagEntry(x.groups, groupId, "green")).toBe(false)
    expect(setGroupColorTagEntry(x.groups, groupId, null)).toBe(true)
    expect(x.groups.get(groupId)?.has("colorTag")).toBe(false)
    expect(setGroupColorTagEntry(x.groups, groupId, null)).toBe(false)
    expect(setGroupColorTagEntry(x.groups, "missing", "red")).toBe(false)
  })

  it("ignores a name that is not one of the nine, and keeps the tag when the group is renamed", () => {
    const x = machine()
    const groupId = createGroupEntry(x.groups, "Work") ?? ""
    expect(setGroupColorTagEntry(x.groups, groupId, "teal" as ColorName)).toBe(false)
    x.groups.get(groupId)?.set("colorTag", "teal")
    expect(listGroups(x.groups)[0]?.colorTag).toBeUndefined()
    setGroupColorTagEntry(x.groups, groupId, "yellow")
    renameGroupEntry(x.groups, groupId, "Work items")
    expect(listGroups(x.groups)[0]).toMatchObject({ name: "Work items", colorTag: "yellow" })
  })

  it("syncs between two machines, and shows in the layout as the tag of the section", () => {
    const a = machine()
    const b = machine()
    const groupId = createGroupEntry(a.groups, "Work") ?? ""
    const doc = createDocumentEntry(a.documents, { title: "In the group" })
    setDocumentGroupEntry(a.documents, doc, groupId)
    sync(a, b)
    setGroupColorTagEntry(b.groups, groupId, "brown")
    sync(a, b)
    const sections = sidebarLayout(listDocuments(a.documents), listGroups(a.groups)).sections
    expect(sections.find((section) => section.kind === "group")?.colorTag).toBe("brown")
  })
})
