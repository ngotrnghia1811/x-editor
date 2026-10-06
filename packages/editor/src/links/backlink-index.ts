import { makeSnippet, toSearchText, type Snippet } from "../search/document-search"
import type { PlainTextWithLinks } from "../search/plain-text"
import { documentIdFromHref } from "./document-link"

// Unit 27C, W3: the in-memory list of the links between documents on this
// machine, for the "Linked from" panel. The source of truth is the offline
// copy: the replication queue (`offline/replication-queue.ts`) opens each
// document and reads its text and its links, and the open document gives
// its own after each edit. No DOM code here, so
// `tests/backlink-index.test.ts` runs every rule under plain Node.
//
// WHY in memory and not in the synced index: the links live in the text of
// each document, and every machine reads that text anyway for the search.
// A second synced copy of the links can disagree with the text.

// One link from a source document: the id in its address, and the text
// around the link.
export interface DocumentBacklink {
  target: string
  snippet: Snippet
}

// The document links of one document, in the order of its text, each with
// a snippet around the link text. Web links and Drive file links are left
// out.
export function documentBacklinksOf(content: PlainTextWithLinks): DocumentBacklink[] {
  const source = toSearchText(content.text)
  const found: DocumentBacklink[] = []
  for (const link of content.links) {
    const target = documentIdFromHref(link.href)
    if (target === null) continue
    found.push({ target, snippet: makeSnippet(source, link.index, link.length) })
  }
  return found
}

// One source document that links to the target: the snippet of its first
// link there, and the number of its links there.
export interface LinkingSource {
  sourceId: string
  snippet: Snippet
  count: number
}

export interface BacklinkIndex {
  // Replaces the links of `sourceId`. Returns true when they changed.
  setSource(sourceId: string, links: readonly DocumentBacklink[]): boolean
  // Returns true when the source had links.
  removeSource(sourceId: string): boolean
  // Every source with a link to one of `targets` (the id of a document and
  // its former ids), in the order that the sources first came in.
  sourcesLinkingTo(targets: readonly string[]): LinkingSource[]
  subscribe(listener: () => void): () => void
  // The number of sources with at least one link, and of links.
  size(): { sources: number; links: number }
}

function signature(links: readonly DocumentBacklink[]): string {
  return JSON.stringify(links.map((link) => [link.target, link.snippet.before, link.snippet.match, link.snippet.after]))
}

export function createBacklinkIndex(): BacklinkIndex {
  const bySource = new Map<string, { links: readonly DocumentBacklink[]; signature: string }>()
  const byTarget = new Map<string, Set<string>>()
  const listeners = new Set<() => void>()

  function notify(): void {
    for (const listener of listeners) listener()
  }

  function unlink(sourceId: string): void {
    const previous = bySource.get(sourceId)
    if (!previous) return
    for (const link of previous.links) {
      const sources = byTarget.get(link.target)
      sources?.delete(sourceId)
      if (sources?.size === 0) byTarget.delete(link.target)
    }
    bySource.delete(sourceId)
  }

  return {
    setSource(sourceId, links): boolean {
      const next = signature(links)
      const previous = bySource.get(sourceId)
      if ((previous?.signature ?? "[]") === next) return false
      unlink(sourceId)
      if (links.length > 0) {
        bySource.set(sourceId, { links: [...links], signature: next })
        for (const link of links) {
          let sources = byTarget.get(link.target)
          if (!sources) {
            sources = new Set()
            byTarget.set(link.target, sources)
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

    sourcesLinkingTo(targets): LinkingSource[] {
      const wanted = new Set(targets)
      const sourceIds = new Set<string>()
      for (const target of wanted) for (const sourceId of byTarget.get(target) ?? []) sourceIds.add(sourceId)
      const rows: LinkingSource[] = []
      for (const sourceId of sourceIds) {
        const links = (bySource.get(sourceId)?.links ?? []).filter((link) => wanted.has(link.target))
        const first = links[0]
        if (first) rows.push({ sourceId, snippet: first.snippet, count: links.length })
      }
      return rows
    },

    subscribe(listener): () => void {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },

    size() {
      let links = 0
      for (const entry of bySource.values()) links += entry.links.length
      return { sources: bySource.size, links }
    },
  }
}

// One row of the "Linked from" panel.
export interface LinkedFromRow {
  id: string
  title: string
  snippet: Snippet
  count: number
}

export interface LinkedFromInput {
  // The open document.
  openId: string
  // `sourcesLinkingTo` for the id of the open document and its former ids.
  sources: readonly LinkingSource[]
  // The documents of the index in the order of the sidebar, with their
  // titles.
  documents: readonly { id: string; title: string }[]
}

// Unit 27C: the rows of the panel. A source that left the index (a deleted
// document whose links the index still holds for a moment) never shows.
// The open document never lists itself: a link from a document to itself
// is not a link from another document. The rows follow the order of the
// sidebar, so a pinned document comes first.
export function linkedFromRows(input: LinkedFromInput): LinkedFromRow[] {
  const bySource = new Map(input.sources.map((source) => [source.sourceId, source]))
  const rows: LinkedFromRow[] = []
  for (const document of input.documents) {
    if (document.id === input.openId) continue
    const source = bySource.get(document.id)
    if (source) rows.push({ id: document.id, title: document.title, snippet: source.snippet, count: source.count })
  }
  return rows
}
