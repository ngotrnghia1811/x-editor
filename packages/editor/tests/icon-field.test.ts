import { describe, expect, it } from "vitest"
import * as Y from "yjs"
import {
  createDocumentEntry,
  deleteDocumentEntry,
  DOCUMENTS_MAP_NAME,
  listDocuments,
  renameDocumentEntry,
  restoreDocumentEntry,
  setDocumentIconEntry,
  snapshotDocumentEntry,
  type DocumentsMap,
} from "../src/documents/document-index"
import { isDocumentIcon, MAX_ICON_BYTES } from "../src/documents/index-fields"

// Unit 38F (Q-A 34.3): the emoji icon of a document lives in the synced
// `__index` document, in the field `icon`. These tests run the real map
// operations on bare `Y.Doc` objects.

interface Machine {
  doc: Y.Doc
  documents: DocumentsMap
}

function machine(): Machine {
  const doc = new Y.Doc()
  return { doc, documents: doc.getMap(DOCUMENTS_MAP_NAME) }
}

function sync(a: Machine, b: Machine): void {
  Y.applyUpdate(b.doc, Y.encodeStateAsUpdate(a.doc, Y.encodeStateVector(b.doc)))
  Y.applyUpdate(a.doc, Y.encodeStateAsUpdate(b.doc, Y.encodeStateVector(a.doc)))
}

describe("the validator of the icon", () => {
  it("accepts one emoji: a simple one, one with a variation selector, a flag, a keycap, a skin tone", () => {
    for (const good of ["📄", "⭐", "⚠️", "🗂️", "🇫🇷", "1️⃣", "👍🏽", "❤️"]) expect(isDocumentIcon(good), good).toBe(true)
  })

  it("accepts one letter or one sign, because the rule is one grapheme and not one emoji", () => {
    expect(isDocumentIcon("A")).toBe(true)
    expect(isDocumentIcon("§")).toBe(true)
  })

  it("rejects two emoji, text, an empty string, and space", () => {
    for (const bad of ["📄📝", "ab", "", " ", "\n", "📄 ", " 📄", "📄\n"]) expect(isDocumentIcon(bad), JSON.stringify(bad)).toBe(false)
  })

  it("rejects a control character and a joiner alone", () => {
    for (const bad of ["\u0000", "\u0007", "\u200d", "\ufe0f"]) expect(isDocumentIcon(bad), JSON.stringify(bad)).toBe(false)
  })

  it("rejects a grapheme of more than 16 bytes, such as a family emoji of 25 bytes", () => {
    const family = "👨‍👩‍👧‍👦"
    expect(new TextEncoder().encode(family).length).toBeGreaterThan(MAX_ICON_BYTES)
    expect(isDocumentIcon(family)).toBe(false)
  })

  it("rejects a value that is not a string", () => {
    for (const bad of [null, undefined, 3, true, {}, ["📄"]]) expect(isDocumentIcon(bad)).toBe(false)
  })
})

describe("the icon of a document", () => {
  it("sets, reads, changes, and clears the icon, and reports a change only when one happened", () => {
    const m = machine()
    const id = createDocumentEntry(m.documents, { title: "Note" })
    expect(snapshotDocumentEntry(m.documents, id)?.icon).toBeUndefined()
    expect(setDocumentIconEntry(m.documents, id, "🧪")).toBe(true)
    expect(snapshotDocumentEntry(m.documents, id)?.icon).toBe("🧪")
    expect(setDocumentIconEntry(m.documents, id, "🧪")).toBe(false)
    expect(setDocumentIconEntry(m.documents, id, "📚")).toBe(true)
    expect(listDocuments(m.documents)[0]?.icon).toBe("📚")
    expect(setDocumentIconEntry(m.documents, id, null)).toBe(true)
    expect(m.documents.get(id)?.has("icon")).toBe(false)
    expect(setDocumentIconEntry(m.documents, id, null)).toBe(false)
  })

  it("returns false for an id that is not in the index", () => {
    const m = machine()
    expect(setDocumentIconEntry(m.documents, "missing", "🧪")).toBe(false)
  })

  it("does not change the time of the document, because an icon is no edit", () => {
    const m = machine()
    const id = createDocumentEntry(m.documents, { title: "Note" })
    m.documents.get(id)?.set("updatedAt", 1234)
    setDocumentIconEntry(m.documents, id, "🔥")
    expect(snapshotDocumentEntry(m.documents, id)?.updatedAt).toBe(1234)
  })

  it("reads an older entry, which has no icon, as a document with no icon", () => {
    const m = machine()
    const id = createDocumentEntry(m.documents, { title: "Old" })
    const entry = m.documents.get(id)
    expect(entry?.has("icon")).toBe(false)
    expect(snapshotDocumentEntry(m.documents, id)).not.toBeNull()
    expect("icon" in (snapshotDocumentEntry(m.documents, id) ?? {})).toBe(false)
  })

  it("ignores an invalid value, in the write and in the read", () => {
    const m = machine()
    const id = createDocumentEntry(m.documents, { title: "Note" })
    expect(setDocumentIconEntry(m.documents, id, "two words")).toBe(false)
    expect(setDocumentIconEntry(m.documents, id, "📄📝")).toBe(false)
    expect(setDocumentIconEntry(m.documents, id, "")).toBe(false)
    expect(m.documents.get(id)?.has("icon")).toBe(false)
    // An entry from the network can hold any value.
    m.documents.get(id)?.set("icon", "not an emoji")
    expect(snapshotDocumentEntry(m.documents, id)?.icon).toBeUndefined()
    m.documents.get(id)?.set("icon", 7)
    expect(listDocuments(m.documents)[0]?.icon).toBeUndefined()
    m.documents.get(id)?.set("icon", "👨‍👩‍👧‍👦")
    expect(listDocuments(m.documents)[0]?.icon).toBeUndefined()
  })

  it("syncs between two machines, and a remove syncs too", () => {
    const a = machine()
    const b = machine()
    const id = createDocumentEntry(a.documents, { title: "Note" })
    sync(a, b)
    setDocumentIconEntry(b.documents, id, "🚀")
    sync(a, b)
    expect(snapshotDocumentEntry(a.documents, id)?.icon).toBe("🚀")
    setDocumentIconEntry(a.documents, id, null)
    sync(a, b)
    expect(snapshotDocumentEntry(b.documents, id)?.icon).toBeUndefined()
  })

  it("stays when an older build renames the document, because each field is its own key of the entry", () => {
    // An older build never reads `icon`. It writes the fields that it knows
    // with `entry.set(...)`, one key at a time, as `renameDocumentEntry` does.
    // So the key that it does not know stays in the entry.
    const a = machine()
    const b = machine()
    const id = createDocumentEntry(a.documents, { title: "Note" })
    setDocumentIconEntry(a.documents, id, "🎯")
    sync(a, b)
    renameDocumentEntry(b.documents, id, "Renamed on the other machine")
    sync(a, b)
    expect(snapshotDocumentEntry(a.documents, id)?.title).toBe("Renamed on the other machine")
    expect(snapshotDocumentEntry(a.documents, id)?.icon).toBe("🎯")
    expect(b.documents.get(id)?.get("icon")).toBe("🎯")
  })

  it("is kept by the undo of a delete", () => {
    const m = machine()
    const id = createDocumentEntry(m.documents, { title: "Icon" })
    setDocumentIconEntry(m.documents, id, "🧠")
    const snapshot = snapshotDocumentEntry(m.documents, id)
    expect(snapshot).not.toBeNull()
    deleteDocumentEntry(m.documents, id)
    const restored = restoreDocumentEntry(m.documents, snapshot as NonNullable<typeof snapshot>, "new-id")
    expect(snapshotDocumentEntry(m.documents, restored)?.icon).toBe("🧠")
  })

  it("is dropped by a restore of a snapshot that holds an invalid icon", () => {
    const m = machine()
    const id = createDocumentEntry(m.documents, { title: "Icon" })
    const snapshot = snapshotDocumentEntry(m.documents, id) as NonNullable<ReturnType<typeof snapshotDocumentEntry>>
    const restored = restoreDocumentEntry(m.documents, { ...snapshot, icon: "two words" }, "new-id")
    expect(m.documents.get(restored)?.has("icon")).toBe(false)
  })
})
