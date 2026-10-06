import type { Node as PMNode } from "@milkdown/kit/prose/model"
import { prosemirrorToYDoc } from "y-prosemirror"
import { describe, expect, it } from "vitest"
import * as Y from "yjs"
import { createBacklinkIndex, documentBacklinksOf, linkedFromRows } from "../src/links/backlink-index"
import { documentLinkHref } from "../src/links/document-link"
import { extractPlainText, extractPlainTextWithLinks, PROSEMIRROR_FRAGMENT_NAME } from "../src/search/plain-text"
import { testSchema } from "./pm-test-schema"

// Unit 27C, W3: the backlink index reads the links of each document from
// its `Y.Doc`, in the form that the live editor writes (`prosemirrorToYDoc`
// writes the same form as `ySyncPlugin`).
const { doc, paragraph, heading } = testSchema.nodes
const { link, strong } = testSchema.marks

function docLink(id: string, text: string, extra: ReturnType<typeof strong.create>[] = []): PMNode {
  return testSchema.text(text, [...extra, link!.create({ href: documentLinkHref(id) })])
}

function yDocOf(...blocks: PMNode[]): Y.Doc {
  return prosemirrorToYDoc(doc!.create(null, blocks), PROSEMIRROR_FRAGMENT_NAME)
}

describe("extractPlainTextWithLinks", () => {
  it("gives the same text as extractPlainText, and each link with its place in that text", () => {
    const yDoc = yDocOf(
      heading!.create({ level: 1 }, testSchema.text("Notes")),
      paragraph!.create(null, [testSchema.text("See "), docLink("target-1", "Plan "), docLink("target-1", "A", [strong!.create()]), testSchema.text(" and "), testSchema.text("web", [link!.create({ href: "https://example.com" })])]),
    )
    const { text, links } = extractPlainTextWithLinks(yDoc)
    expect(text).toBe(extractPlainText(yDoc))
    expect(links).toEqual([
      { href: "x-editor://doc/target-1", index: 10, length: 6 },
      { href: "https://example.com", index: 21, length: 3 },
    ])
    expect(text.slice(10, 16)).toBe("Plan A")
  })
})

describe("documentBacklinksOf", () => {
  it("keeps the document links only, each with the text around it", () => {
    const yDoc = yDocOf(paragraph!.create(null, [testSchema.text("Before the link "), docLink("t", "Target"), testSchema.text(" after it. "), testSchema.text("web", [link!.create({ href: "https://x.test" })])]))
    expect(documentBacklinksOf(extractPlainTextWithLinks(yDoc))).toEqual([{ target: "t", snippet: { before: "Before the link ", match: "Target", after: " after it. web" } }])
  })
})

describe("createBacklinkIndex", () => {
  const snippet = (match: string) => ({ before: "", match, after: "" })

  it("lists every source with a link to the target or to one of its former ids, with the first snippet and the count", () => {
    const index = createBacklinkIndex()
    index.setSource("s1", [
      { target: "t", snippet: snippet("first") },
      { target: "other", snippet: snippet("x") },
      { target: "t", snippet: snippet("second") },
    ])
    index.setSource("s2", [{ target: "old-t", snippet: snippet("old") }])
    index.setSource("s3", [{ target: "other", snippet: snippet("y") }])
    expect(index.sourcesLinkingTo(["t"])).toEqual([{ sourceId: "s1", snippet: snippet("first"), count: 2 }])
    expect(index.sourcesLinkingTo(["t", "old-t"]).map((row) => row.sourceId).sort()).toEqual(["s1", "s2"])
    expect(index.size()).toEqual({ sources: 3, links: 5 })
  })

  it("updates live: a removed link, a new link, and a removed source", () => {
    const index = createBacklinkIndex()
    let changes = 0
    index.subscribe(() => (changes += 1))
    expect(index.setSource("s1", [{ target: "t", snippet: snippet("a") }])).toBe(true)
    // The same links again: no change, no repaint.
    expect(index.setSource("s1", [{ target: "t", snippet: snippet("a") }])).toBe(false)
    expect(index.setSource("s1", [])).toBe(true)
    expect(index.sourcesLinkingTo(["t"])).toEqual([])
    index.setSource("s2", [{ target: "t", snippet: snippet("b") }])
    expect(index.removeSource("s2")).toBe(true)
    expect(index.removeSource("s2")).toBe(false)
    expect(index.sourcesLinkingTo(["t"])).toEqual([])
    expect(changes).toBe(4)
  })

  it("gives panel rows in the sidebar order, with no row for the open document and none for a source that left the index", () => {
    const index = createBacklinkIndex()
    index.setSource("open", [{ target: "open", snippet: snippet("self") }])
    index.setSource("b", [{ target: "open", snippet: snippet("from b") }])
    index.setSource("a", [{ target: "open", snippet: snippet("from a") }])
    index.setSource("gone", [{ target: "open", snippet: snippet("from a deleted document") }])
    const rows = linkedFromRows({
      openId: "open",
      sources: index.sourcesLinkingTo(["open"]),
      documents: [
        { id: "a", title: "Alpha" },
        { id: "open", title: "Open" },
        { id: "b", title: "Beta" },
      ],
    })
    expect(rows).toEqual([
      { id: "a", title: "Alpha", snippet: snippet("from a"), count: 1 },
      { id: "b", title: "Beta", snippet: snippet("from b"), count: 1 },
    ])
    expect(linkedFromRows({ openId: "open", sources: [], documents: [{ id: "a", title: "Alpha" }] })).toEqual([])
  })

  // Unit 27C: the cost of the backlink index at 200 documents. Each
  // document has 20 paragraphs of about 300 characters and 5 document links.
  // The numbers go to the log for the report. The limits are loose, so a
  // slow machine passes, and a change that makes the read many times slower
  // fails.
  it("reads the links of 200 documents with a small extra cost over the text alone", () => {
    const documents = Array.from({ length: 200 }, (_, documentIndex) =>
      yDocOf(
        ...Array.from({ length: 20 }, (_, paragraphIndex) =>
          paragraph!.create(null, [
            testSchema.text(`Paragraph ${paragraphIndex} of document ${documentIndex}. ${"Plain words of a long sentence. ".repeat(9)}`),
            ...(paragraphIndex % 4 === 0 ? [docLink(`doc-${(documentIndex + paragraphIndex + 1) % 200}`, `Document ${paragraphIndex}`), testSchema.text(" after.")] : []),
          ]),
        ),
      ),
    )
    const median = (run: () => void): number => {
      const times: number[] = []
      for (let round = 0; round < 5; round += 1) {
        const start = performance.now()
        run()
        times.push(performance.now() - start)
      }
      return times.sort((a, b) => a - b)[2] ?? 0
    }
    const textOnly = median(() => {
      for (const yDoc of documents) extractPlainText(yDoc)
    })
    const index = createBacklinkIndex()
    const withLinks = median(() => {
      for (const [id, yDoc] of documents.entries()) index.setSource(`doc-${id}`, documentBacklinksOf(extractPlainTextWithLinks(yDoc)))
    })
    const size = index.size()
    const indexText = JSON.stringify([...Array(200).keys()].map((id) => index.sourcesLinkingTo([`doc-${id}`])))
    console.log(
      `[backlinks] 200 documents: text only ${textOnly.toFixed(1)} ms, text and links into the index ${withLinks.toFixed(1)} ms (median of 5), extra ${(withLinks - textOnly).toFixed(1)} ms; ${size.sources} sources, ${size.links} links, about ${Math.round(indexText.length / 1024)} KiB of snippets`,
    )
    expect(size).toEqual({ sources: 200, links: 1000 })
    expect(withLinks).toBeLessThan(Math.max(500, textOnly * 4))
    expect(indexText.length).toBeLessThan(1024 * 1024)
  })
})
