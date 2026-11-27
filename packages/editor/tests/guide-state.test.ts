import * as Y from "yjs"
import { describe, expect, it } from "vitest"
import { DOCUMENTS_MAP_NAME, listDocuments, resolveDocumentId, type DocumentsMap } from "../src/documents/document-index"
import { GUIDE_MAP_NAME, adoptGuide, claimGuideUpdate, readGuideState, recordGuideText, seedGuideEntry, type GuideMap } from "../src/documents/guide-state"
import { FORMAT_GUIDE_ID, FORMAT_GUIDE_TITLE, findFormatGuide } from "../src/guide/format-guide-logic"
import { guideClientId, hashText, ownsClaim } from "../src/guide/guide-seed-logic"

// Unit 38H (Q-A 36.2, 36.3): the state of the guide in the `__index`
// document. Every test runs on bare Y.Docs, with no client and no network.

function indexDoc(clientID?: number): { doc: Y.Doc; documents: DocumentsMap; guide: GuideMap } {
  const doc = new Y.Doc()
  if (clientID !== undefined) doc.clientID = clientID
  return { doc, documents: doc.getMap(DOCUMENTS_MAP_NAME) as DocumentsMap, guide: doc.getMap(GUIDE_MAP_NAME) }
}

function exchange(a: Y.Doc, b: Y.Doc): void {
  Y.applyUpdate(b, Y.encodeStateAsUpdate(a))
  Y.applyUpdate(a, Y.encodeStateAsUpdate(b))
}

const seed = { id: FORMAT_GUIDE_ID, title: FORMAT_GUIDE_TITLE, textHash: hashText("text"), exportHash: hashText("export") }

describe("the state of an empty index", () => {
  it("has no flag and no hash", () => {
    const { guide } = indexDoc()
    expect(readGuideState(guide)).toEqual({ seeded: false, textHash: null, exportHash: null, claimHash: null, claimToken: null })
  })

  it("reads only the right kinds of value, because the map comes from the network", () => {
    const { guide } = indexDoc()
    guide.set("seeded", "yes")
    guide.set("textHash", 5)
    guide.set("exportHash", "")
    guide.set("claimToken", "token")
    expect(readGuideState(guide)).toEqual({ seeded: false, textHash: null, exportHash: null, claimHash: null, claimToken: "token" })
  })
})

describe("seedGuideEntry", () => {
  it("makes the entry and the flags in ONE transaction", () => {
    const { doc, documents, guide } = indexDoc()
    let updates = 0
    doc.on("update", () => {
      updates += 1
    })
    seedGuideEntry(doc, documents, guide, seed)
    expect(updates).toBe(1)
    expect(findFormatGuide(listDocuments(documents))).toBe(FORMAT_GUIDE_ID)
    expect(readGuideState(guide)).toMatchObject({ seeded: true, textHash: seed.textHash, exportHash: seed.exportHash })
  })

  it("shows a reader both the entry and the flag, or neither", () => {
    const writer = indexDoc()
    const reader = indexDoc()
    const seen: string[] = []
    reader.doc.on("afterTransaction", () => {
      seen.push(`${reader.documents.has(FORMAT_GUIDE_ID)}/${readGuideState(reader.guide).seeded}`)
    })
    writer.doc.on("update", (update: Uint8Array) => Y.applyUpdate(reader.doc, update))
    seedGuideEntry(writer.doc, writer.documents, writer.guide, seed)
    expect(seen).toEqual(["true/true"])
  })

  it("keeps an entry that exists already, and sets the flags", () => {
    const { doc, documents, guide } = indexDoc()
    seedGuideEntry(doc, documents, guide, { ...seed, title: "Renamed by a first machine" })
    const first = documents.get(FORMAT_GUIDE_ID)
    seedGuideEntry(doc, documents, guide, seed)
    expect(documents.get(FORMAT_GUIDE_ID)).toBe(first)
    expect(listDocuments(documents).map((entry) => entry.title)).toEqual(["Renamed by a first machine"])
  })

  it("makes a guide with a new id that keeps the old id as a former id, for a guide that comes back", () => {
    const { doc, documents, guide } = indexDoc()
    seedGuideEntry(doc, documents, guide, { ...seed, id: "fresh-id", formerId: FORMAT_GUIDE_ID })
    expect(documents.has(FORMAT_GUIDE_ID)).toBe(false)
    expect(resolveDocumentId(documents, FORMAT_GUIDE_ID)).toBe("fresh-id")
    expect(findFormatGuide(listDocuments(documents))).toBe("fresh-id")
    expect(readGuideState(guide).seeded).toBe(true)
  })

  it("two machines that seed at the same moment end with one entry and the flags", () => {
    const a = indexDoc()
    const b = indexDoc()
    seedGuideEntry(a.doc, a.documents, a.guide, seed)
    seedGuideEntry(b.doc, b.documents, b.guide, seed)
    exchange(a.doc, b.doc)
    expect(listDocuments(a.documents).map((entry) => entry.id)).toEqual([FORMAT_GUIDE_ID])
    expect(listDocuments(b.documents).map((entry) => entry.id)).toEqual([FORMAT_GUIDE_ID])
    expect(readGuideState(a.guide)).toEqual(readGuideState(b.guide))
    expect(readGuideState(a.guide).seeded).toBe(true)
  })
})

describe("the flag after a delete", () => {
  it("stays when the entry of the guide is deleted", () => {
    const { doc, documents, guide } = indexDoc()
    seedGuideEntry(doc, documents, guide, seed)
    documents.delete(FORMAT_GUIDE_ID)
    expect(findFormatGuide(listDocuments(documents))).toBeNull()
    expect(readGuideState(guide).seeded).toBe(true)
  })

  it("reaches a second machine with the delete", () => {
    const a = indexDoc()
    const b = indexDoc()
    seedGuideEntry(a.doc, a.documents, a.guide, seed)
    exchange(a.doc, b.doc)
    b.documents.delete(FORMAT_GUIDE_ID)
    exchange(a.doc, b.doc)
    expect(findFormatGuide(listDocuments(a.documents))).toBeNull()
    expect(readGuideState(a.guide).seeded).toBe(true)
  })
})

describe("adoptGuide", () => {
  it("sets the flag once and says so", () => {
    const { doc, guide } = indexDoc()
    expect(adoptGuide(doc, guide)).toBe(true)
    expect(readGuideState(guide).seeded).toBe(true)
    expect(adoptGuide(doc, guide)).toBe(false)
  })

  it("sets no hash, so the text of a guide that it found stays as it is", () => {
    const { doc, guide } = indexDoc()
    adoptGuide(doc, guide)
    expect(readGuideState(guide).textHash).toBeNull()
    expect(readGuideState(guide).exportHash).toBeNull()
  })
})

describe("recordGuideText", () => {
  it("records the version and the export together", () => {
    const { doc, guide } = indexDoc()
    recordGuideText(doc, guide, "t1", "e1")
    expect(readGuideState(guide)).toMatchObject({ seeded: true, textHash: "t1", exportHash: "e1" })
  })

  it("keeps the old export hash when it gets none (a text that the user edited)", () => {
    const { doc, guide } = indexDoc()
    recordGuideText(doc, guide, "t1", "e1")
    recordGuideText(doc, guide, "t2", null)
    expect(readGuideState(guide)).toMatchObject({ textHash: "t2", exportHash: "e1" })
  })
})

describe("claimGuideUpdate", () => {
  it("lets the sync pick ONE token for every machine", () => {
    const a = indexDoc()
    const b = indexDoc()
    claimGuideUpdate(a.doc, a.guide, "h2", "token-a")
    claimGuideUpdate(b.doc, b.guide, "h2", "token-b")
    exchange(a.doc, b.doc)
    const stateA = readGuideState(a.guide)
    const stateB = readGuideState(b.guide)
    expect(stateA.claimToken).toBe(stateB.claimToken)
    expect(stateA.claimHash).toBe("h2")
    expect([ownsClaim(stateA.claimToken, "token-a"), ownsClaim(stateA.claimToken, "token-b")].filter(Boolean)).toHaveLength(1)
  })

  it("is one transaction, so no reader sees a hash with the token of another machine", () => {
    const { doc, guide } = indexDoc()
    let updates = 0
    doc.on("update", () => {
      updates += 1
    })
    claimGuideUpdate(doc, guide, "h2", "token-a")
    expect(updates).toBe(1)
  })
})

describe("an older build that never reads the guide map", () => {
  it("passes the flags on to a newer build", () => {
    const newer = indexDoc()
    seedGuideEntry(newer.doc, newer.documents, newer.guide, seed)
    // The older build keeps the documents map only.
    const older = new Y.Doc()
    older.getMap(DOCUMENTS_MAP_NAME)
    Y.applyUpdate(older, Y.encodeStateAsUpdate(newer.doc))
    const third = indexDoc()
    Y.applyUpdate(third.doc, Y.encodeStateAsUpdate(older))
    expect(readGuideState(third.guide)).toMatchObject({ seeded: true, textHash: seed.textHash })
    expect(findFormatGuide(listDocuments(third.documents))).toBe(FORMAT_GUIDE_ID)
  })
})

describe("the seed of one text version with a fixed Yjs client id", () => {
  // The body of a document is a Y.XmlFragment. The seed writes the same
  // paragraphs from every machine. This test uses plain Yjs types, because
  // the editor needs a browser. The real editor is checked in the browser row
  // `two clients that seed at the same moment get one text`.
  function seedBody(clientID: number): Y.Doc {
    const doc = new Y.Doc()
    doc.clientID = clientID
    const fragment = doc.getXmlFragment("default")
    doc.transact(() => {
      const paragraph = new Y.XmlElement("paragraph")
      paragraph.insert(0, [new Y.XmlText("To write bold text: **bold text**")])
      fragment.insert(0, [paragraph])
    })
    return doc
  }

  const paragraphCount = (doc: Y.Doc): number => doc.getXmlFragment("default").length

  it("gives one paragraph when two machines seed the same version", () => {
    const id = guideClientId(hashText("bundled text"))
    const a = seedBody(id)
    const b = seedBody(id)
    const merged = new Y.Doc()
    Y.applyUpdate(merged, Y.encodeStateAsUpdate(a))
    Y.applyUpdate(merged, Y.encodeStateAsUpdate(b))
    expect(paragraphCount(merged)).toBe(1)
  })

  it("gives one paragraph when one machine seeds the same version twice after a crash", () => {
    const id = guideClientId(hashText("bundled text"))
    const merged = new Y.Doc()
    for (let run = 0; run < 3; run += 1) Y.applyUpdate(merged, Y.encodeStateAsUpdate(seedBody(id)))
    expect(paragraphCount(merged)).toBe(1)
  })

  it("doubles the text when the machines use random client ids (the reason for the fixed id)", () => {
    const merged = new Y.Doc()
    Y.applyUpdate(merged, Y.encodeStateAsUpdate(seedBody(111)))
    Y.applyUpdate(merged, Y.encodeStateAsUpdate(seedBody(222)))
    expect(paragraphCount(merged)).toBe(2)
  })
})
