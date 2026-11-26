import * as Y from "yjs"
import { describe, expect, it, vi } from "vitest"
import {
  applyDerivedTitle,
  clearExplicitTitleEntry,
  createBodyChangeScheduler,
  createDocumentEntry,
  deleteDocumentEntry,
  documentAliases,
  isOrderSectionKey,
  listDocuments,
  MAX_FORMER_IDS,
  orderField,
  removedDocumentIds,
  renameDocumentEntry,
  resolveDocumentId,
  restoreDocumentEntry,
  setDocumentOrderKeysEntry,
  setDocumentPinnedEntry,
  snapshotDocumentEntry,
  withFormerId,
  type DocumentSummary,
  type DocumentsMap,
} from "../src/documents/document-index"

function freshDocumentsMap(): DocumentsMap {
  const doc = new Y.Doc()
  return doc.getMap("documents")
}

// Part 4, test 3: "Create three documents. Assert all three appear...
// Rename one. Assert the title changed and titleIsExplicit is true.
// Delete one. Assert it left the map and the other two remain." Every
// assertion here runs against a bare `Y.Doc`, with no `SyncClient` and no
// network, because these are pure operations on a `documents` map.
describe("document index CRUD", () => {
  it("lists three created documents", () => {
    const documents = freshDocumentsMap()
    const idA = createDocumentEntry(documents, { title: "First" })
    const idB = createDocumentEntry(documents, { title: "Second" })
    const idC = createDocumentEntry(documents, { title: "Third" })

    const ids = listDocuments(documents).map((summary) => summary.id)
    expect(ids).toHaveLength(3)
    expect(ids).toEqual(expect.arrayContaining([idA, idB, idC]))
  })

  it("renames one document and marks its title explicit", () => {
    const documents = freshDocumentsMap()
    const id = createDocumentEntry(documents)
    expect(listDocuments(documents)[0]?.titleIsExplicit).toBe(false)

    const renamed = renameDocumentEntry(documents, id, "My real title")
    expect(renamed).toBe(true)

    const summary = listDocuments(documents).find((entry) => entry.id === id)
    expect(summary?.title).toBe("My real title")
    expect(summary?.titleIsExplicit).toBe(true)
  })

  it("ignores a rename to a blank title and reports it did nothing", () => {
    const documents = freshDocumentsMap()
    const id = createDocumentEntry(documents, { title: "Keep me" })

    const renamed = renameDocumentEntry(documents, id, "   ")

    expect(renamed).toBe(false)
    expect(listDocuments(documents).find((entry) => entry.id === id)?.title).toBe("Keep me")
  })

  it("deletes one document and leaves the other two in place", () => {
    const documents = freshDocumentsMap()
    const idA = createDocumentEntry(documents, { title: "Keep A" })
    const idB = createDocumentEntry(documents, { title: "Delete me" })
    const idC = createDocumentEntry(documents, { title: "Keep C" })

    deleteDocumentEntry(documents, idB)

    const remainingIds = listDocuments(documents).map((summary) => summary.id)
    expect(remainingIds).toEqual(expect.arrayContaining([idA, idC]))
    expect(remainingIds).not.toContain(idB)
    expect(remainingIds).toHaveLength(2)
  })

  it("sorts the list by updatedAt, newest first, per section 2.3", () => {
    const documents = freshDocumentsMap()
    const idOld = createDocumentEntry(documents, { title: "Old" })
    documents.get(idOld)?.set("updatedAt", 1000)
    const idNew = createDocumentEntry(documents, { title: "New" })
    documents.get(idNew)?.set("updatedAt", 2000)

    const summaries = listDocuments(documents)
    expect(summaries[0]?.id).toBe(idNew)
    expect(summaries[1]?.id).toBe(idOld)
  })
})

// Beyond the six required tests (Part 4): the debounce scheduler behind
// section 2.6's "at most one write every 5 seconds" rule has timer logic
// subtle enough to deserve its own direct coverage. Listed under
// "Additions beyond the brief" in the Phase 3 report.
describe("body-change debounce scheduler", () => {
  it("collapses many schedule calls inside the window into a single write", () => {
    vi.useFakeTimers()
    try {
      const documents = freshDocumentsMap()
      const id = createDocumentEntry(documents, { title: "Explicit" })
      const entry = documents.get(id)
      if (!entry) throw new Error("expected the created entry to exist")
      entry.set("updatedAt", 0)

      const scheduler = createBodyChangeScheduler(documents)
      const deriveTitle = vi.fn(() => "Explicit")

      scheduler.schedule(id, deriveTitle)
      vi.advanceTimersByTime(1000)
      scheduler.schedule(id, deriveTitle)
      vi.advanceTimersByTime(1000)
      scheduler.schedule(id, deriveTitle)
      vi.advanceTimersByTime(4999)
      expect(documents.get(id)?.get("updatedAt")).toBe(0)

      vi.advanceTimersByTime(1)
      expect(documents.get(id)?.get("updatedAt")).toBeGreaterThan(0)
      expect(deriveTitle).toHaveBeenCalledTimes(1)
    } finally {
      vi.useRealTimers()
    }
  })

  it("derives the title from the callback only while the title is not explicit", () => {
    vi.useFakeTimers()
    try {
      const documents = freshDocumentsMap()
      const id = createDocumentEntry(documents)
      const scheduler = createBodyChangeScheduler(documents)

      scheduler.schedule(id, () => "Derived From Heading")
      vi.advanceTimersByTime(5000)

      expect(documents.get(id)?.get("title")).toBe("Derived From Heading")
      expect(documents.get(id)?.get("titleIsExplicit")).toBe(false)

      renameDocumentEntry(documents, id, "User Renamed")
      scheduler.schedule(id, () => "Should not win over an explicit rename")
      vi.advanceTimersByTime(5000)

      expect(documents.get(id)?.get("title")).toBe("User Renamed")
    } finally {
      vi.useRealTimers()
    }
  })

  it("cancel stops a write that has not fired yet", () => {
    vi.useFakeTimers()
    try {
      const documents = freshDocumentsMap()
      const id = createDocumentEntry(documents)
      documents.get(id)?.set("updatedAt", 0)
      const scheduler = createBodyChangeScheduler(documents)

      scheduler.schedule(id, () => "Should not apply")
      scheduler.cancel(id)
      vi.advanceTimersByTime(10000)

      expect(documents.get(id)?.get("updatedAt")).toBe(0)
      expect(documents.get(id)?.get("title")).toBe("Untitled")
    } finally {
      vi.useRealTimers()
    }
  })
})

// Round 18, part 2.5: `main.ts` deletes the local copy of every document
// that leaves the index. These tests use real `Y.Doc` instances, and the
// remote case applies a real Yjs update from a second document.
describe("removedDocumentIds", () => {
  function recordRemovals(documents: DocumentsMap): string[][] {
    const calls: string[][] = []
    documents.observe((event) => {
      const ids = removedDocumentIds(event)
      if (ids.length > 0) calls.push(ids)
    })
    return calls
  }

  it("reports a local delete", () => {
    const documents = freshDocumentsMap()
    const keep = createDocumentEntry(documents, { title: "Keep" })
    const gone = createDocumentEntry(documents, { title: "Gone" })
    const calls = recordRemovals(documents)

    deleteDocumentEntry(documents, gone)
    expect(calls).toEqual([[gone]])
    expect(documents.has(keep)).toBe(true)
  })

  it("reports a delete that arrives from another machine as a Yjs update", () => {
    const local = new Y.Doc()
    const remote = new Y.Doc()
    const localDocuments: DocumentsMap = local.getMap("documents")
    const remoteDocuments: DocumentsMap = remote.getMap("documents")
    const id = createDocumentEntry(remoteDocuments, { title: "Shared" })
    Y.applyUpdate(local, Y.encodeStateAsUpdate(remote))
    const calls = recordRemovals(localDocuments)

    const before = Y.encodeStateVector(remote)
    deleteDocumentEntry(remoteDocuments, id)
    Y.applyUpdate(local, Y.encodeStateAsUpdate(remote, before))
    expect(calls).toEqual([[id]])
  })

  it("reports nothing for a rename or an added document", () => {
    const documents = freshDocumentsMap()
    const id = createDocumentEntry(documents, { title: "Old" })
    const calls = recordRemovals(documents)

    renameDocumentEntry(documents, id, "New")
    createDocumentEntry(documents, { title: "Another" })
    expect(calls).toEqual([])
  })

  it("reports nothing for a document added and removed inside one transaction", () => {
    const doc = new Y.Doc()
    const documents: DocumentsMap = doc.getMap("documents")
    const calls = recordRemovals(documents)

    doc.transact(() => {
      const id = createDocumentEntry(documents, { title: "Short-lived" })
      deleteDocumentEntry(documents, id)
    })
    expect(calls).toEqual([])
  })
})

// Round 22, delete with undo.
describe("snapshot and restore of an index entry", () => {
  it("reads the fields of an entry, and null for a missing id", () => {
    const documents = freshDocumentsMap()
    const id = createDocumentEntry(documents, { title: "Kept title" })
    const snapshot = snapshotDocumentEntry(documents, id)
    expect(snapshot).toMatchObject({ id, title: "Kept title", titleIsExplicit: true })
    expect(snapshotDocumentEntry(documents, "missing")).toBeNull()
  })

  it("restores a deleted entry under a new id, with its title, flag, and times", () => {
    const documents = freshDocumentsMap()
    const id = createDocumentEntry(documents, { title: "Deleted one" })
    const snapshot = snapshotDocumentEntry(documents, id)
    expect(snapshot).not.toBeNull()
    if (!snapshot) return
    deleteDocumentEntry(documents, id)

    const restoredId = restoreDocumentEntry(documents, snapshot)
    expect(restoredId).not.toBe(id)
    const [restored] = listDocuments(documents)
    expect(restored).toEqual({ ...snapshot, id: restoredId })
    expect(documents.get(restoredId)?.get("id")).toBe(restoredId)
  })

  it("puts the restored entry back in its old sidebar place", () => {
    const documents = freshDocumentsMap()
    const ids = ["Oldest", "Middle", "Newest"].map((title, index) => {
      const id = createDocumentEntry(documents, { title })
      documents.get(id)?.set("updatedAt", 1000 + index)
      return id
    })
    const middleId = ids[1] ?? ""
    const snapshot = snapshotDocumentEntry(documents, middleId)
    if (!snapshot) throw new Error("no snapshot")
    deleteDocumentEntry(documents, middleId)
    expect(listDocuments(documents).map((entry) => entry.title)).toEqual(["Newest", "Oldest"])

    restoreDocumentEntry(documents, snapshot)
    expect(listDocuments(documents).map((entry) => entry.title)).toEqual(["Newest", "Middle", "Oldest"])
  })

  it("keeps a derived title derived after the restore", () => {
    const documents = freshDocumentsMap()
    const id = createDocumentEntry(documents)
    const snapshot = snapshotDocumentEntry(documents, id)
    if (!snapshot) throw new Error("no snapshot")
    deleteDocumentEntry(documents, id)
    const restoredId = restoreDocumentEntry(documents, snapshot)
    expect(documents.get(restoredId)?.get("titleIsExplicit")).toBe(false)
  })
})

// Round 22, title above the editor: an empty title field gives the title
// back to the document.
describe("clearExplicitTitleEntry", () => {
  it("clears the flag and stores the derived title, so later derived titles apply again", () => {
    const documents = freshDocumentsMap()
    const id = createDocumentEntry(documents, { title: "Typed title" })
    expect(clearExplicitTitleEntry(documents, id, "First heading")).toBe(true)
    expect(snapshotDocumentEntry(documents, id)).toMatchObject({ title: "First heading", titleIsExplicit: false })
    applyDerivedTitle(documents, id, "Changed heading")
    expect(snapshotDocumentEntry(documents, id)?.title).toBe("Changed heading")
  })

  it("stores Untitled for an empty derived title", () => {
    const documents = freshDocumentsMap()
    const id = createDocumentEntry(documents, { title: "Typed title" })
    clearExplicitTitleEntry(documents, id, "  ")
    expect(snapshotDocumentEntry(documents, id)).toMatchObject({ title: "Untitled", titleIsExplicit: false })
  })

  it("writes nothing for a derived title or for an unknown id", () => {
    const documents = freshDocumentsMap()
    const id = createDocumentEntry(documents)
    const updates: number[] = []
    documents.observeDeep(() => updates.push(1))
    expect(clearExplicitTitleEntry(documents, id, "Heading")).toBe(false)
    expect(clearExplicitTitleEntry(documents, "missing", "Heading")).toBe(false)
    expect(updates).toHaveLength(0)
    expect(snapshotDocumentEntry(documents, id)?.title).toBe("Untitled")
  })
})

// Unit 24A, O2: pinned documents.
describe("pinned documents", () => {
  function threeDocuments(documents: DocumentsMap): string[] {
    return ["Oldest", "Middle", "Newest"].map((title, index) => {
      const id = createDocumentEntry(documents, { title })
      documents.get(id)?.set("updatedAt", 1000 + index)
      return id
    })
  }

  it("lists a pinned document first, and keeps its time", () => {
    const documents = freshDocumentsMap()
    const [oldestId] = threeDocuments(documents)
    expect(setDocumentPinnedEntry(documents, oldestId ?? "", true)).toBe(true)
    const list = listDocuments(documents)
    expect(list.map((entry) => entry.title)).toEqual(["Oldest", "Newest", "Middle"])
    expect(list[0]).toMatchObject({ pinned: true, updatedAt: 1000 })
    expect(list.slice(1).every((entry) => !entry.pinned)).toBe(true)
  })

  it("sorts two pinned documents newest-first among themselves", () => {
    const documents = freshDocumentsMap()
    const [oldestId, middleId] = threeDocuments(documents)
    setDocumentPinnedEntry(documents, oldestId ?? "", true)
    setDocumentPinnedEntry(documents, middleId ?? "", true)
    expect(listDocuments(documents).map((entry) => entry.title)).toEqual(["Middle", "Oldest", "Newest"])
  })

  it("unpin puts the document back in time order and removes the flag", () => {
    const documents = freshDocumentsMap()
    const [oldestId] = threeDocuments(documents)
    setDocumentPinnedEntry(documents, oldestId ?? "", true)
    expect(setDocumentPinnedEntry(documents, oldestId ?? "", false)).toBe(true)
    expect(listDocuments(documents).map((entry) => entry.title)).toEqual(["Newest", "Middle", "Oldest"])
    expect(documents.get(oldestId ?? "")?.has("pinned")).toBe(false)
  })

  it("writes nothing for an unknown id or an unchanged flag", () => {
    const documents = freshDocumentsMap()
    const [oldestId] = threeDocuments(documents)
    const updates: Uint8Array[] = []
    documents.doc?.on("update", (update: Uint8Array) => updates.push(update))
    expect(setDocumentPinnedEntry(documents, "missing", true)).toBe(false)
    expect(setDocumentPinnedEntry(documents, oldestId ?? "", false)).toBe(false)
    expect(updates).toHaveLength(0)
  })

  it("reads an entry with no flag, from an older build, as not pinned", () => {
    const documents = freshDocumentsMap()
    const id = createDocumentEntry(documents, { title: "Old entry" })
    expect(documents.get(id)?.has("pinned")).toBe(false)
    expect(snapshotDocumentEntry(documents, id)?.pinned).toBe(false)
  })

  it("syncs the pin to a second machine through a Yjs update", () => {
    const docA = new Y.Doc()
    const docB = new Y.Doc()
    const documentsA: DocumentsMap = docA.getMap("documents")
    const documentsB: DocumentsMap = docB.getMap("documents")
    const [oldestId] = threeDocuments(documentsA)
    Y.applyUpdate(docB, Y.encodeStateAsUpdate(docA))
    const before = Y.encodeStateVector(docB)
    setDocumentPinnedEntry(documentsA, oldestId ?? "", true)
    Y.applyUpdate(docB, Y.encodeStateAsUpdate(docA, before))
    expect(listDocuments(documentsB)[0]).toMatchObject({ id: oldestId, pinned: true })
  })

  it("the undo of a delete keeps the pin", () => {
    const documents = freshDocumentsMap()
    const [oldestId] = threeDocuments(documents)
    setDocumentPinnedEntry(documents, oldestId ?? "", true)
    const snapshot = snapshotDocumentEntry(documents, oldestId ?? "")
    if (!snapshot) throw new Error("no snapshot")
    deleteDocumentEntry(documents, oldestId ?? "")
    const restoredId = restoreDocumentEntry(documents, snapshot)
    expect(listDocuments(documents)[0]).toMatchObject({ id: restoredId, title: "Oldest", pinned: true })
  })
})

// Unit 27C, W3: a link goes to an id. A rename keeps the id. A trash
// restore and the undo of a delete make a new id, and the new entry keeps
// the old one as a former id, so a link to the old id still resolves.
describe("link targets and former ids", () => {
  it("resolves a link to its own id after a rename", () => {
    const documents = freshDocumentsMap()
    const id = createDocumentEntry(documents, { title: "Before" })
    renameDocumentEntry(documents, id, "After the rename")
    expect(resolveDocumentId(documents, id)).toBe(id)
    expect(snapshotDocumentEntry(documents, id)?.title).toBe("After the rename")
  })

  it("resolves a link to the old id after a restore under a new id, and keeps the chain of earlier ids", () => {
    const documents = freshDocumentsMap()
    const first = createDocumentEntry(documents, { title: "Moved twice" })
    const snapshot = snapshotDocumentEntry(documents, first)
    if (!snapshot) throw new Error("no snapshot")
    deleteDocumentEntry(documents, first)
    expect(resolveDocumentId(documents, first)).toBeNull()
    const second = restoreDocumentEntry(documents, withFormerId(snapshot, first))
    expect(resolveDocumentId(documents, first)).toBe(second)
    expect(snapshotDocumentEntry(documents, second)?.formerIds).toEqual([first])

    const again = snapshotDocumentEntry(documents, second)
    if (!again) throw new Error("no snapshot")
    deleteDocumentEntry(documents, second)
    const third = restoreDocumentEntry(documents, withFormerId(again, second))
    expect(resolveDocumentId(documents, first)).toBe(third)
    expect(resolveDocumentId(documents, second)).toBe(third)
    expect(documentAliases(documents, third)).toEqual([third, first, second])
  })

  it("picks the newest entry when two entries list the same former id, and null for an unknown id", () => {
    const documents = freshDocumentsMap()
    const base = { id: "x", title: "Copy", titleIsExplicit: true, createdAt: 1, updatedAt: 5, pinned: false, formerIds: ["old"] }
    restoreDocumentEntry(documents, base, "older")
    restoreDocumentEntry(documents, { ...base, updatedAt: 9 }, "newer")
    expect(resolveDocumentId(documents, "old")).toBe("newer")
    expect(resolveDocumentId(documents, "never")).toBeNull()
  })

  it("keeps at most the newest former ids, with no repeat, and reads a broken list from another build as none", () => {
    let snapshot: DocumentSummary = { id: "now", title: "T", titleIsExplicit: false, createdAt: 1, updatedAt: 1, pinned: false }
    for (let index = 0; index < MAX_FORMER_IDS + 5; index += 1) snapshot = withFormerId(snapshot, `id-${index}`)
    snapshot = withFormerId(snapshot, `id-${MAX_FORMER_IDS + 4}`)
    expect(snapshot.formerIds).toHaveLength(MAX_FORMER_IDS)
    expect(snapshot.formerIds?.at(-1)).toBe(`id-${MAX_FORMER_IDS + 4}`)
    const documents = freshDocumentsMap()
    const id = createDocumentEntry(documents, { title: "Odd" })
    documents.get(id)?.set("formerIds", "not-a-list")
    expect(snapshotDocumentEntry(documents, id)?.formerIds).toBeUndefined()
    expect(resolveDocumentId(documents, "not-a-list")).toBeNull()
  })

  it("syncs the former ids to a second machine", () => {
    const docA = new Y.Doc()
    const docB = new Y.Doc()
    const documentsA: DocumentsMap = docA.getMap("documents")
    const documentsB: DocumentsMap = docB.getMap("documents")
    const restored = restoreDocumentEntry(documentsA, { id: "a", title: "T", titleIsExplicit: true, createdAt: 1, updatedAt: 2, pinned: false, formerIds: ["gone"] })
    Y.applyUpdate(docB, Y.encodeStateAsUpdate(docA))
    expect(resolveDocumentId(documentsB, "gone")).toBe(restored)
  })
})

// Unit 38B: the Custom keys of the sidebar sort, one flat field for each
// section on the document entry (Q-A 31.7).
describe("document order keys (Unit 38B)", () => {
  it("writes and reads the key of one section with no change of updatedAt", () => {
    const documents = freshDocumentsMap()
    const id = createDocumentEntry(documents, { title: "Plan" })
    const before = documents.get(id)?.get("updatedAt")
    expect(setDocumentOrderKeysEntry(documents, "group:g1", new Map([[id, "V"]]))).toBe(1)
    expect(setDocumentOrderKeysEntry(documents, "group:g1", new Map([[id, "V"]]))).toBe(0)
    expect(setDocumentOrderKeysEntry(documents, "ungrouped", new Map([[id, "M"]]))).toBe(1)
    expect(documents.get(id)?.get("updatedAt")).toBe(before)
    expect(listDocuments(documents)[0]?.orderKeys).toEqual({ "group:g1": "V", ungrouped: "M" })
  })

  it("refuses a bad section key, a bad order key, and an unknown id", () => {
    const documents = freshDocumentsMap()
    const id = createDocumentEntry(documents, { title: "Plan" })
    expect(setDocumentOrderKeysEntry(documents, "group:../x", new Map([[id, "V"]]))).toBe(0)
    expect(setDocumentOrderKeysEntry(documents, "ungrouped", new Map([[id, "V0"]]))).toBe(0)
    expect(setDocumentOrderKeysEntry(documents, "ungrouped", new Map([["nobody", "V"]]))).toBe(0)
    expect(isOrderSectionKey("pinned") && isOrderSectionKey("templates") && isOrderSectionKey("group:abc")).toBe(true)
    expect(isOrderSectionKey("opened")).toBe(false)
    expect(listDocuments(documents)[0]?.orderKeys).toBeUndefined()
  })

  it("reads a field from the network with a bad value as absent", () => {
    const documents = freshDocumentsMap()
    const id = createDocumentEntry(documents, { title: "Plan" })
    documents.get(id)?.set(orderField("ungrouped"), 7)
    documents.get(id)?.set(orderField("later"), "V")
    expect(listDocuments(documents)[0]?.orderKeys).toBeUndefined()
  })

  it("keeps the keys through a delete and an undo on this machine", () => {
    const documents = freshDocumentsMap()
    const id = createDocumentEntry(documents, { title: "Plan" })
    setDocumentOrderKeysEntry(documents, "ungrouped", new Map([[id, "V"]]))
    const snapshot = snapshotDocumentEntry(documents, id)
    deleteDocumentEntry(documents, id)
    expect(snapshot).not.toBeNull()
    const restored = restoreDocumentEntry(documents, snapshot as DocumentSummary)
    expect(listDocuments(documents).find((summary) => summary.id === restored)?.orderKeys).toEqual({ ungrouped: "V" })
  })
})
