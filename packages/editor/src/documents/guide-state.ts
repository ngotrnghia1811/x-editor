import * as Y from "yjs"
import { createDocumentEntry, restoreDocumentEntry, withFormerId, type DocumentsMap, type DocumentSummary } from "./document-index"

// Unit 38H (Q-A 36.2, 36.3): what the index knows about the format guide.
// The state lives in one more map of the `__index` document, `guide`, with
// flat keys:
// - "seeded": true after a machine made the guide, or found one.
// - "textHash": the hash of the bundled text that the document got last.
// - "exportHash": the hash of the Export Markdown of the document right
//   after that. A document with another export hash was edited.
// - "claimHash", "claimToken": the claim of one machine to update the text.
// Pure operations on Yjs maps, so `tests/guide-state.test.ts` runs them on a
// bare `Y.Doc`.
//
// WHY a map of its own: the flag must survive the delete of the document, and
// the entry of the document is gone then.
// WHY flat keys: two machines that make a nested map at the same time keep
// one of the two maps. A flat key is one last-writer value.
// WHY an older build keeps working: it never calls `getMap("guide")`. Yjs
// keeps a root type that a client does not read, and sends it on with the
// rest of the document.

export const GUIDE_MAP_NAME = "guide"

export type GuideMap = Y.Map<unknown>

export interface GuideState {
  readonly seeded: boolean
  readonly textHash: string | null
  readonly exportHash: string | null
  readonly claimHash: string | null
  readonly claimToken: string | null
}

// WHY a check of each value: the map comes from the network, from any build.
function readString(map: GuideMap, key: string): string | null {
  const value = map.get(key)
  return typeof value === "string" && value.length > 0 ? value : null
}

export function readGuideState(map: GuideMap): GuideState {
  return {
    seeded: map.get("seeded") === true,
    textHash: readString(map, "textHash"),
    exportHash: readString(map, "exportHash"),
    claimHash: readString(map, "claimHash"),
    claimToken: readString(map, "claimToken"),
  }
}

export interface GuideSeedEntry {
  readonly id: string
  readonly title: string
  readonly textHash: string
  readonly exportHash: string
  // Set for a guide that comes back after a delete. The old id stays in the
  // former ids, so the link of the guide to itself still resolves.
  readonly formerId?: string
}

// Makes the entry of the guide and the flags in ONE transaction, so no
// machine sees the entry with no flag, or the flag with no entry. An entry
// that exists already stays as it is: a second machine that seeds the same id
// must not replace the entry of the first one.
export function seedGuideEntry(doc: Y.Doc, documents: DocumentsMap, guide: GuideMap, seed: GuideSeedEntry): void {
  doc.transact(() => {
    if (!documents.has(seed.id)) {
      if (seed.formerId === undefined) {
        createDocumentEntry(documents, { id: seed.id, title: seed.title })
      } else {
        const now = Date.now()
        const base: DocumentSummary = { id: seed.id, title: seed.title, titleIsExplicit: true, createdAt: now, updatedAt: now, pinned: false }
        restoreDocumentEntry(documents, withFormerId(base, seed.formerId), seed.id)
      }
    }
    guide.set("seeded", true)
    guide.set("textHash", seed.textHash)
    guide.set("exportHash", seed.exportHash)
  })
}

// The flag for a guide that no flag explains. The text stays as it is.
export function adoptGuide(doc: Y.Doc, guide: GuideMap): boolean {
  if (guide.get("seeded") === true) return false
  doc.transact(() => guide.set("seeded", true))
  return true
}

// The version that the document holds now.
export function recordGuideText(doc: Y.Doc, guide: GuideMap, textHash: string, exportHash: string | null): void {
  doc.transact(() => {
    guide.set("seeded", true)
    guide.set("textHash", textHash)
    if (exportHash !== null) guide.set("exportHash", exportHash)
  })
}

// One machine writes its claim to update the text to `bundledHash`. The sync
// picks one claim for every machine. WHY two keys in one transaction: a
// reader never sees the hash of one machine with the token of another.
export function claimGuideUpdate(doc: Y.Doc, guide: GuideMap, bundledHash: string, token: string): void {
  doc.transact(() => {
    guide.set("claimHash", bundledHash)
    guide.set("claimToken", token)
  })
}
