import type { DocumentSummary } from "../documents/document-index"

// Unit 24C, O1: the full-text search of quick open. Pure functions, so
// `tests/document-search.test.ts` runs them under plain Node.
//
// WHY an in-memory scan and no search library: the replication queue
// (`offline/replication-queue.ts`) opens every document one time per pass
// anyway, and gives its plain text to this module. A case-insensitive
// substring scan over the text of 200 documents of mixed size (about 3 MB)
// takes a few milliseconds, which `tests/document-search.test.ts` and
// `scripts/verify-offline-browser.mjs` measure. A token index or a fuzzy
// library adds a dependency and a second copy of the text, and a substring
// match never shows a row that does not hold the typed text, the same rule
// as the title filter (`palette/palette-logic.ts`).

// The text of one document, with a lower-case copy made once, so a key
// press does not lower-case every document again.
export interface SearchText {
  text: string
  lower: string
}

export function toSearchText(text: string): SearchText {
  return { text, lower: text.toLowerCase() }
}

// The text around one match. `before` and `after` hold no line break.
export interface Snippet {
  before: string
  match: string
  after: string
}

export interface DocumentSearchHit {
  summary: DocumentSummary
  // `null` for a title match. A text match carries the text around it.
  snippet: Snippet | null
}

// The characters of context before and after a match in a snippet.
export const SNIPPET_BEFORE_CHARS = 30
export const SNIPPET_AFTER_CHARS = 60

// The most text matches in one result list. WHY: a short word can match
// most documents, and quick open shows a list to pick from, not a report.
export const MAX_TEXT_MATCHES = 50

const ELLIPSIS = "\u2026"

function flatten(text: string): string {
  return text.replace(/\s+/g, " ")
}

export function makeSnippet(source: SearchText, index: number, length: number): Snippet {
  // WHY the fallback: `toLowerCase` changes the length of a few characters,
  // for example "İ". The positions of the lower-case copy then do not fit the
  // original text, so the snippet shows the lower-case text.
  const text = source.lower.length === source.text.length ? source.text : source.lower
  const start = Math.max(0, index - SNIPPET_BEFORE_CHARS)
  const end = Math.min(text.length, index + length + SNIPPET_AFTER_CHARS)
  const before = flatten(text.slice(start, index)).trimStart()
  const after = flatten(text.slice(index + length, end)).trimEnd()
  return {
    before: `${start > 0 ? ELLIPSIS : ""}${before}`,
    match: flatten(text.slice(index, index + length)),
    after: `${after}${end < text.length ? ELLIPSIS : ""}`,
  }
}

// Title matches first, in the order of `summaries` (pinned, then newest).
// Then the documents whose title does not match but whose text does, in
// the same order, each with a snippet of its first match. An empty query
// gives every document as a title row.
export function searchDocuments(
  summaries: readonly DocumentSummary[],
  query: string,
  textOf: (id: string) => SearchText | undefined,
): DocumentSearchHit[] {
  const needle = query.trim().toLowerCase()
  if (needle.length === 0) return summaries.map((summary) => ({ summary, snippet: null }))
  const titleHits: DocumentSearchHit[] = []
  const textHits: DocumentSearchHit[] = []
  for (const summary of summaries) {
    if (summary.title.toLowerCase().includes(needle)) {
      titleHits.push({ summary, snippet: null })
      continue
    }
    if (textHits.length >= MAX_TEXT_MATCHES) continue
    const text = textOf(summary.id)
    if (!text) continue
    const index = text.lower.indexOf(needle)
    if (index >= 0) textHits.push({ summary, snippet: makeSnippet(text, index, needle.length) })
  }
  return [...titleHits, ...textHits]
}
