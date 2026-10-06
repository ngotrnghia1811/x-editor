import type { PlainTextWithLinks, TextSpan } from "../search/plain-text"
import { findTags, uniqueTags, type FoundTag } from "./tag-rule"

// Unit 28A, O3: the in-memory list of the tags of the documents on this
// machine, for the palette, the chips, and the autocomplete. It is built
// the same way as the backlink index (`links/backlink-index.ts`): the
// replication queue reads the text of each offline copy, and the open
// document gives its own text after each edit. No DOM code here, so
// `tests/tag-index.test.ts` runs every rule under plain Node.
//
// WHY in memory and not in the synced index: the tags live in the text of
// each document, which every machine reads anyway for the search. A second
// synced list of tags can disagree with the text.

export interface DocumentTag {
  key: string
  label: string
}

// The tags of one document: no tag in code, in the text of a link, or in a
// web address. One entry for each tag, in the order of its first place.
export function documentTagsOf(content: PlainTextWithLinks): DocumentTag[] {
  return uniqueTags(tagsInContent(content))
}

// Every tag place in the text of one document.
export function tagsInContent(content: PlainTextWithLinks): FoundTag[] {
  const skip: TextSpan[] = [...(content.code ?? []), ...content.links.map((link) => ({ index: link.index, length: link.length }))]
  return findTags(content.text, skip)
}

// One tag of the index, with the number of documents that hold it.
export interface TagSummary {
  key: string
  // The form of the tag that most documents use (`labelOf`).
  label: string
  count: number
}

export interface TagIndex {
  // Replaces the tags of `sourceId`. Returns true when they changed.
  setSource(sourceId: string, tags: readonly DocumentTag[]): boolean
  // Returns true when the source had tags.
  removeSource(sourceId: string): boolean
  // Every tag, the most used first, then by name.
  tags(): TagSummary[]
  // The ids of the documents with the tag `key`, in the order that they
  // came in.
  documentsWith(key: string): string[]
  // The tag `key`, or null when no document holds it.
  tag(key: string): TagSummary | null
  subscribe(listener: () => void): () => void
  // The number of documents with at least one tag, and of tag places.
  size(): { sources: number; tags: number }
}

function signature(tags: readonly DocumentTag[]): string {
  return tags.map((tag) => `${tag.key}\u0000${tag.label}`).join("\u0001")
}

export function createTagIndex(): TagIndex {
  const bySource = new Map<string, { tags: readonly DocumentTag[]; signature: string }>()
  const byKey = new Map<string, Set<string>>()
  const listeners = new Set<() => void>()

  function notify(): void {
    for (const listener of listeners) listener()
  }

  function unlink(sourceId: string): void {
    const previous = bySource.get(sourceId)
    if (!previous) return
    for (const tag of previous.tags) {
      const sources = byKey.get(tag.key)
      sources?.delete(sourceId)
      if (sources?.size === 0) byKey.delete(tag.key)
    }
    bySource.delete(sourceId)
  }

  // The label of a tag: the form that most documents use. On a tie, the
  // form in lower case, else the first form in code point order. WHY a
  // fixed rule: the order of the sources changes after each edit of the
  // open document, and the name of a tag must not change with it.
  function labelOf(key: string, sources: ReadonlySet<string>): string {
    const counts = new Map<string, number>()
    for (const sourceId of sources) {
      const found = bySource.get(sourceId)?.tags.find((tag) => tag.key === key)
      if (found) counts.set(found.label, (counts.get(found.label) ?? 0) + 1)
    }
    let best: string | null = null
    let bestCount = 0
    for (const [label, count] of counts) {
      const better = count > bestCount || (count === bestCount && best !== null && (label === key ? true : best === key ? false : label < best))
      if (best === null || better) {
        best = label
        bestCount = count
      }
    }
    return best ?? key
  }

  return {
    setSource(sourceId, tags): boolean {
      const next = signature(tags)
      const previous = bySource.get(sourceId)
      if ((previous?.signature ?? "") === next) return false
      unlink(sourceId)
      if (tags.length > 0) {
        bySource.set(sourceId, { tags: [...tags], signature: next })
        for (const tag of tags) {
          let sources = byKey.get(tag.key)
          if (!sources) {
            sources = new Set()
            byKey.set(tag.key, sources)
          }
          sources.add(sourceId)
        }
      }
      notify()
      return true
    },

    removeSource(sourceId): boolean {
      if (!bySource.has(sourceId)) return false
      unlink(sourceId)
      notify()
      return true
    },

    tags(): TagSummary[] {
      const rows: TagSummary[] = []
      for (const [key, sources] of byKey) rows.push({ key, label: labelOf(key, sources), count: sources.size })
      return rows.sort((a, b) => b.count - a.count || a.label.localeCompare(b.label) || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0))
    },

    documentsWith(key): string[] {
      return [...(byKey.get(key) ?? [])]
    },

    tag(key): TagSummary | null {
      const sources = byKey.get(key)
      return sources ? { key, label: labelOf(key, sources), count: sources.size } : null
    },

    subscribe(listener): () => void {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },

    size() {
      let tags = 0
      for (const entry of bySource.values()) tags += entry.tags.length
      return { sources: bySource.size, tags }
    },
  }
}

// One row of the documents with a tag, for the palette.
export interface TaggedDocumentRow {
  id: string
  title: string
}

// The documents with a tag, in the order of the sidebar. A source that left
// the list of documents never shows.
export function taggedDocumentRows(ids: readonly string[], documents: readonly { id: string; title: string }[]): TaggedDocumentRow[] {
  const wanted = new Set(ids)
  return documents.filter((document) => wanted.has(document.id)).map((document) => ({ id: document.id, title: document.title }))
}

// The tags whose name holds `query` (no "#"), the tags that start with it
// first. For the palette and the autocomplete.
export function matchingTags(tags: readonly TagSummary[], query: string): TagSummary[] {
  const wanted = query.replace(/^#/u, "").normalize("NFC").toLowerCase()
  if (wanted.length === 0) return [...tags]
  const starts = tags.filter((tag) => tag.key.startsWith(wanted))
  const contains = tags.filter((tag) => !tag.key.startsWith(wanted) && tag.key.includes(wanted))
  return [...starts, ...contains]
}
