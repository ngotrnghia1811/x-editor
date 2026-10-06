import { describe, expect, it } from "vitest"
import * as Y from "yjs"
import {
  createDocumentEntry,
  DOCUMENTS_MAP_NAME,
  listDocuments,
  setDocumentGroupEntry,
  setDocumentPinnedEntry,
  setDocumentTemplateEntry,
  snapshotDocumentEntry,
  type DocumentsMap,
} from "../src/documents/document-index"
import { nextDocumentIdAfter, startDocumentId } from "../src/workspace/start-document"

// Unit 24B: a pinned document opens first at start, and after the open
// document is deleted. The list comes from a real `documents` map, so the
// test covers the sidebar order of Unit 24A too.
function documentsWithTimes(): { documents: DocumentsMap; older: string; newer: string } {
  const documents: DocumentsMap = new Y.Doc().getMap(DOCUMENTS_MAP_NAME)
  const older = createDocumentEntry(documents, { title: "Older" })
  const newer = createDocumentEntry(documents, { title: "Newer" })
  documents.get(older)?.set("updatedAt", 1000)
  documents.get(newer)?.set("updatedAt", 2000)
  return { documents, older, newer }
}

describe("startDocumentId (Unit 24B)", () => {
  it("opens the newest document when no document is pinned", () => {
    const { documents, newer } = documentsWithTimes()
    expect(startDocumentId(null, listDocuments(documents))).toBe(newer)
  })

  it("opens a pinned document first, even when it is older", () => {
    const { documents, older } = documentsWithTimes()
    setDocumentPinnedEntry(documents, older, true)
    expect(startDocumentId(null, listDocuments(documents))).toBe(older)
  })

  it("opens the document that the address names, and ignores a reserved name", () => {
    const { documents, older, newer } = documentsWithTimes()
    setDocumentPinnedEntry(documents, older, true)
    expect(startDocumentId(newer, listDocuments(documents))).toBe(newer)
    expect(startDocumentId("__index", listDocuments(documents))).toBe(older)
  })

  it("gives null for an empty list, so the caller makes a new document", () => {
    expect(startDocumentId(null, [])).toBeNull()
  })
})

describe("nextDocumentIdAfter (Unit 24B)", () => {
  it("opens the pinned document after the open document leaves the list", () => {
    const { documents, older, newer } = documentsWithTimes()
    const third = createDocumentEntry(documents, { title: "Third" })
    documents.get(third)?.set("updatedAt", 3000)
    setDocumentPinnedEntry(documents, older, true)
    expect(nextDocumentIdAfter(third, listDocuments(documents))).toBe(older)
    expect(nextDocumentIdAfter(older, listDocuments(documents))).toBe(third)
    expect(nextDocumentIdAfter(newer, [])).toBeNull()
  })
})

// Unit 27D, W2: the rules with groups and templates. Pinned first stays.
describe("start and next document with groups and templates (Unit 27D)", () => {
  function fourDocuments(): { documents: DocumentsMap; work1: string; work2: string; loose: string; template: string } {
    const documents: DocumentsMap = new Y.Doc().getMap(DOCUMENTS_MAP_NAME)
    const work1 = createDocumentEntry(documents, { title: "Work 1" })
    const work2 = createDocumentEntry(documents, { title: "Work 2" })
    const loose = createDocumentEntry(documents, { title: "Loose" })
    const template = createDocumentEntry(documents, { title: "Template" })
    documents.get(work1)?.set("updatedAt", 1000)
    documents.get(work2)?.set("updatedAt", 2000)
    documents.get(loose)?.set("updatedAt", 3000)
    documents.get(template)?.set("updatedAt", 4000)
    setDocumentGroupEntry(documents, work1, "work")
    setDocumentGroupEntry(documents, work2, "work")
    setDocumentTemplateEntry(documents, template, true)
    return { documents, work1, work2, loose, template }
  }

  it("opens the newest document that is not a template at start, in any group", () => {
    const { documents, loose } = fourDocuments()
    expect(startDocumentId(null, listDocuments(documents))).toBe(loose)
  })

  it("opens a template at start only when every document is a template", () => {
    const documents: DocumentsMap = new Y.Doc().getMap(DOCUMENTS_MAP_NAME)
    const only = createDocumentEntry(documents, { title: "Only template" })
    setDocumentTemplateEntry(documents, only, true)
    expect(startDocumentId(null, listDocuments(documents))).toBe(only)
  })

  it("keeps the pinned document first, before the rule of the groups", () => {
    const { documents, work1, work2 } = fourDocuments()
    setDocumentPinnedEntry(documents, work1, true)
    expect(startDocumentId(null, listDocuments(documents))).toBe(work1)
    expect(nextDocumentIdAfter(work2, listDocuments(documents), snapshotDocumentEntry(documents, work2))).toBe(work1)
  })

  it("opens the newest other document of the same group after a delete, then the newest document of any group", () => {
    const { documents, work1, work2, loose, template } = fourDocuments()
    expect(nextDocumentIdAfter(work2, listDocuments(documents), snapshotDocumentEntry(documents, work2))).toBe(work1)
    expect(nextDocumentIdAfter(loose, listDocuments(documents), snapshotDocumentEntry(documents, loose))).toBe(work2)
    expect(nextDocumentIdAfter(work2, listDocuments(documents).filter((entry) => entry.id !== work1), snapshotDocumentEntry(documents, work2))).toBe(loose)
    // With no entry of the removed document (a delete from another
    // machine), the start rule applies.
    expect(nextDocumentIdAfter(work2, listDocuments(documents), null)).toBe(loose)
    expect(nextDocumentIdAfter(template, listDocuments(documents), snapshotDocumentEntry(documents, template))).toBe(loose)
  })
})
