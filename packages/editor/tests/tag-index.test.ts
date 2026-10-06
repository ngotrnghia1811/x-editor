import { describe, expect, it } from "vitest"
import * as Y from "yjs"
import { extractPlainTextWithLinks, PROSEMIRROR_FRAGMENT_NAME } from "../src/search/plain-text"
import { createTagIndex, documentTagsOf, matchingTags, taggedDocumentRows } from "../src/tags/tag-index"

// Unit 28A, O3: the tag index, built from the Yjs text of each document,
// the same way as the backlink index.

// A Y.Doc with blocks in the form that y-prosemirror writes: each block an
// element, each text run with its marks as attributes.
function docWith(blocks: Array<{ name: string; runs: Array<[string, Record<string, unknown>?]> }>): Y.Doc {
  const doc = new Y.Doc()
  const fragment = doc.getXmlFragment(PROSEMIRROR_FRAGMENT_NAME)
  doc.transact(() => {
    for (const block of blocks) {
      const element = new Y.XmlElement(block.name)
      const text = new Y.XmlText()
      element.insert(0, [text])
      fragment.insert(fragment.length, [element])
      let at = 0
      for (const [value, attributes] of block.runs) {
        text.insert(at, value, attributes ?? {})
        at += value.length
      }
    }
  })
  return doc
}

describe("the tags of one document (Unit 28A)", () => {
  it("reads the tags of the text, with none in a code block, in inline code, or in the text of a link", () => {
    const doc = docWith([
      { name: "paragraph", runs: [["Plan #work and #Home/kitchen "], ["#notcode", { inlineCode: {} }], [" then "], ["#linktext", { link: { href: "https://x.org" } }]] },
      { name: "code_block", runs: [["const a = '#incode'"]] },
      { name: "heading", runs: [["Title with #work again"]] },
    ])
    const content = extractPlainTextWithLinks(doc)
    expect(content.code?.length).toBe(2)
    expect(documentTagsOf(content)).toEqual([
      { key: "work", label: "work" },
      { key: "home/kitchen", label: "Home/kitchen" },
    ])
  })

  it("gives no tag for a document with none", () => {
    expect(documentTagsOf(extractPlainTextWithLinks(docWith([{ name: "paragraph", runs: [["no tags here, # heading mark, C#"]] }])))).toEqual([])
  })
})

describe("the tag index (Unit 28A)", () => {
  it("counts the documents of each tag, the most used first, and lists the documents of a tag", () => {
    const index = createTagIndex()
    index.setSource("a", [{ key: "work", label: "Work" }, { key: "home", label: "home" }])
    index.setSource("b", [{ key: "work", label: "work" }])
    index.setSource("c", [{ key: "zeta", label: "zeta" }])
    expect(index.tags()).toEqual([
      { key: "work", label: "work", count: 2 },
      { key: "home", label: "home", count: 1 },
      { key: "zeta", label: "zeta", count: 1 },
    ])
    expect(index.documentsWith("work")).toEqual(["a", "b"])
    // The label does not change when the order of the sources changes.
    index.setSource("a", [{ key: "home", label: "home" }, { key: "work", label: "Work" }])
    expect(index.tag("work")?.label).toBe("work")
    index.setSource("d", [{ key: "work", label: "Work" }])
    expect(index.tag("work")?.label).toBe("Work")
    expect(index.tag("home")).toEqual({ key: "home", label: "home", count: 1 })
    expect(index.tag("zeta")).toEqual({ key: "zeta", label: "zeta", count: 1 })
    expect(index.tag("none")).toBeNull()
  })

  it("updates live: a new tag, a removed tag, and a removed document; no notice when nothing changed", () => {
    const index = createTagIndex()
    let notices = 0
    index.subscribe(() => (notices += 1))
    expect(index.setSource("a", [{ key: "x", label: "x" }])).toBe(true)
    expect(index.setSource("a", [{ key: "x", label: "x" }])).toBe(false)
    expect(index.setSource("a", [{ key: "y", label: "y" }])).toBe(true)
    expect(index.documentsWith("x")).toEqual([])
    expect(index.removeSource("a")).toBe(true)
    expect(index.removeSource("a")).toBe(false)
    expect(index.tags()).toEqual([])
    expect(notices).toBe(3)
    expect(index.size()).toEqual({ sources: 0, tags: 0 })
  })

  it("lists the documents of a tag in the order of the sidebar, with no row for a document that left the list", () => {
    const rows = taggedDocumentRows(["b", "gone", "a"], [
      { id: "a", title: "A" },
      { id: "b", title: "B" },
      { id: "c", title: "C" },
    ])
    expect(rows).toEqual([
      { id: "a", title: "A" },
      { id: "b", title: "B" },
    ])
  })

  it("filters the tags by the typed text: the tags that start with it first, with or without the #", () => {
    const tags = [
      { key: "homework", label: "homework", count: 3 },
      { key: "work", label: "work", count: 2 },
      { key: "project/work", label: "project/work", count: 1 },
    ]
    expect(matchingTags(tags, "wo").map((tag) => tag.key)).toEqual(["work", "homework", "project/work"])
    expect(matchingTags(tags, "#Pro").map((tag) => tag.key)).toEqual(["project/work"])
    expect(matchingTags(tags, "").length).toBe(3)
  })
})
