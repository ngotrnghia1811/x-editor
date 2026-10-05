import { describe, expect, it } from "vitest"
import type { DocumentSummary } from "../src/documents/document-index"
import { makeSnippet, MAX_TEXT_MATCHES, searchDocuments, SNIPPET_AFTER_CHARS, SNIPPET_BEFORE_CHARS, toSearchText, type SearchText } from "../src/search/document-search"

// Unit 24C, O1: the full-text search of quick open.
function summary(id: string, title: string, updatedAt = 0): DocumentSummary {
  return { id, title, titleIsExplicit: true, createdAt: 0, updatedAt, pinned: false }
}

function textsOf(entries: Record<string, string>): (id: string) => SearchText | undefined {
  const map = new Map(Object.entries(entries).map(([id, text]) => [id, toSearchText(text)]))
  return (id) => map.get(id)
}

// The middle value of the sorted list (the upper middle for an even count).
function median(values: readonly number[]): number {
  const sorted = [...values].sort((a, b) => a - b)
  return sorted[Math.floor(sorted.length / 2)] ?? 0
}

// The queries whose median time is at or above the limit, with that time.
function slowQueries(byQuery: Record<string, readonly number[]>, limitMs: number): string[] {
  return Object.entries(byQuery)
    .filter(([, values]) => median(values) >= limitMs)
    .map(([query, values]) => `${query}: median ${median(values).toFixed(2)} ms`)
}

describe("searchDocuments", () => {
  const list = [summary("a", "Shopping list"), summary("b", "Travel notes"), summary("c", "Recipes"), summary("d", "Budget")]
  const texts = textsOf({ a: "milk and bread", b: "Pack the BREAD knife.\nBook the train.", c: "Bake bread at 220 degrees", d: "rent" })

  it("gives every document as a title row for an empty query", () => {
    expect(searchDocuments(list, "  ", texts).map((hit) => [hit.summary.id, hit.snippet])).toEqual([
      ["a", null],
      ["b", null],
      ["c", null],
      ["d", null],
    ])
  })

  it("puts title matches first and text matches below them, each group in list order", () => {
    const hits = searchDocuments([...list, summary("e", "Bread history")], "bread", textsOf({ a: "milk and bread", b: "the bread knife", c: "bread", e: "old" }))
    expect(hits.map((hit) => hit.summary.id)).toEqual(["e", "a", "b", "c"])
    expect(hits[0]?.snippet).toBeNull()
    expect(hits.slice(1).every((hit) => hit.snippet !== null)).toBe(true)
  })

  it("ignores case, and the snippet keeps the case of the text", () => {
    const hit = searchDocuments(list, "Bread Knife", texts)[0]
    expect(hit?.summary.id).toBe("b")
    expect(hit?.snippet).toEqual({ before: "Pack the ", match: "BREAD knife", after: ". Book the train." })
  })

  it("never lists a document twice when the title and the text both match", () => {
    const hits = searchDocuments([summary("x", "Bread")], "bread", textsOf({ x: "bread bread" }))
    expect(hits).toHaveLength(1)
    expect(hits[0]?.snippet).toBeNull()
  })

  it("skips a document with no text yet, and shows it again for a title match", () => {
    expect(searchDocuments(list, "rent", textsOf({})).length).toBe(0)
    expect(searchDocuments(list, "budget", textsOf({})).map((hit) => hit.summary.id)).toEqual(["d"])
  })

  it(`stops at ${MAX_TEXT_MATCHES} text matches`, () => {
    const many = Array.from({ length: MAX_TEXT_MATCHES + 20 }, (_, index) => summary(`n${index}`, `Note ${index}`))
    const entries = Object.fromEntries(many.map((entry) => [entry.id, "shared word"]))
    expect(searchDocuments(many, "shared", textsOf(entries))).toHaveLength(MAX_TEXT_MATCHES)
    // Title matches have no cap.
    expect(searchDocuments(many, "note", textsOf(entries))).toHaveLength(many.length)
  })

  // The rule of the timing check below. WHY a median: one search that the
  // scheduler holds back on a busy machine took 128.9 ms once (2026-10-05).
  // The median of 5 runs of each query ignores one or two such runs, but a
  // search that is slow every time still fails.
  it("takes the median of the runs of a query, so one slow run does not fail the check", () => {
    expect(median([5, 6, 128.9, 5, 7])).toBe(6)
    expect(median([120, 130, 5, 140, 6])).toBe(120)
    expect(slowQueries({ fast: [5, 6, 128.9, 5, 7] }, 100)).toEqual([])
    expect(slowQueries({ slow: [120, 130, 5, 140, 6] }, 100)).toEqual(["slow: median 120.00 ms"])
  })

  // The measure for the report: 200 documents of mixed size, about 3 MB of
  // text in all, and a word in the last document only. The bound is loose,
  // so a slow machine does not fail it. The report takes the printed time.
  it("searches 200 documents of mixed size in a few milliseconds", () => {
    const filler = "lorem ipsum dolor sit amet consectetur adipiscing elit sed do eiusmod tempor "
    const sizes = [...Array(150).fill(1_000), ...Array(40).fill(20_000), ...Array(10).fill(200_000)] as number[]
    const documents = sizes.map((size, index) => summary(`doc-${index}`, `Document ${index}`, index))
    const entries = Object.fromEntries(documents.map((entry, index) => [entry.id, filler.repeat(Math.ceil((sizes[index] ?? 0) / filler.length)).slice(0, sizes[index])]))
    entries["doc-199"] = `${entries["doc-199"]} zephyrquartz`
    const textOf = textsOf(entries)
    const totalChars = Object.values(entries).reduce((sum, text) => sum + text.length, 0)
    const queries = ["z", "ze", "zep", "zeph", "zephyr", "zephyrquartz", "ipsum dolor", "no such text"]
    const runs = 5
    const timings: number[] = []
    const byQuery: Record<string, number[]> = {}
    for (let run = 0; run < runs; run += 1) {
      for (const query of queries) {
        const start = performance.now()
        searchDocuments(documents, query, textOf)
        const elapsed = performance.now() - start
        timings.push(elapsed)
        ;(byQuery[query] ??= []).push(elapsed)
      }
    }
    const worst = Math.max(...timings)
    console.log(`[measure] 200 documents, ${totalChars} characters: median ${median(timings).toFixed(2)} ms, worst ${worst.toFixed(2)} ms over ${timings.length} searches`)
    expect(searchDocuments(documents, "zephyrquartz", textOf).map((hit) => hit.summary.id)).toEqual(["doc-199"])
    // Fix B (2026-10-05): the median of the 5 runs of each query must stay
    // under 100 ms. The worst single run only goes into the log line.
    expect(slowQueries(byQuery, 100)).toEqual([])
  })
})

describe("makeSnippet", () => {
  it("cuts long context on both sides and marks the cut", () => {
    const text = `${"a".repeat(100)}MATCH${"b".repeat(100)}`
    const snippet = makeSnippet(toSearchText(text), 100, 5)
    expect(snippet.match).toBe("MATCH")
    expect(snippet.before).toBe(`\u2026${"a".repeat(SNIPPET_BEFORE_CHARS)}`)
    expect(snippet.after).toBe(`${"b".repeat(SNIPPET_AFTER_CHARS)}\u2026`)
  })

  it("puts spaces in place of line breaks", () => {
    expect(makeSnippet(toSearchText("one\ntwo\n\nthree"), 4, 3)).toEqual({ before: "one ", match: "two", after: " three" })
  })

  it("uses the lower-case text when lower-casing changed the length", () => {
    const text = "\u0130stanbul trip"
    const source = toSearchText(text)
    expect(source.lower.length).not.toBe(text.length)
    const index = source.lower.indexOf("trip")
    expect(makeSnippet(source, index, 4).match).toBe("trip")
  })
})
