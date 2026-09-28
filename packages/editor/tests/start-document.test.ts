import { describe, expect, it } from "vitest"
import * as Y from "yjs"
import { createDocumentEntry, DOCUMENTS_MAP_NAME, listDocuments, setDocumentPinnedEntry, type DocumentsMap } from "../src/documents/document-index"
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
