import { EditorState } from "@milkdown/kit/prose/state"
import { describe, expect, it } from "vitest"
import { applyReplacements, findMatches } from "../src/find-replace/find-logic"
import { testSchema } from "./pm-test-schema"

function doc(...blocks: ReturnType<typeof testSchema.node>[]) {
  return testSchema.node("doc", null, blocks)
}
function paragraph(text: string) {
  return testSchema.node("paragraph", null, text.length > 0 ? [testSchema.text(text)] : [])
}
function heading(level: number, text: string) {
  return testSchema.node("heading", { level }, [testSchema.text(text)])
}
function codeBlock(text: string) {
  return testSchema.node("code_block", null, text.length > 0 ? [testSchema.text(text)] : [])
}

// Part 3, test 1 of the brief: "The find logic. Cover case sensitivity,
// whole word, overlapping candidates, and zero matches."
describe("findMatches", () => {
  it("is case-insensitive by default", () => {
    const document = doc(paragraph("Hello hello HELLO"))
    const matches = findMatches(document, "hello", { caseSensitive: false, wholeWord: false })
    expect(matches).toHaveLength(3)
  })

  it("matches only the exact case when caseSensitive is true", () => {
    const document = doc(paragraph("Hello hello HELLO"))
    const matches = findMatches(document, "hello", { caseSensitive: true, wholeWord: false })
    expect(matches).toHaveLength(1)
    expect(document.textBetween(matches[0]!.from, matches[0]!.to)).toBe("hello")
  })

  it("matches a substring inside a longer word when wholeWord is false", () => {
    const document = doc(paragraph("cat category cats"))
    const matches = findMatches(document, "cat", { caseSensitive: false, wholeWord: false })
    // "cat", the "cat" inside "category", and the "cat" inside "cats".
    expect(matches).toHaveLength(3)
  })

  it("matches only the whole word when wholeWord is true", () => {
    const document = doc(paragraph("cat category cats"))
    const matches = findMatches(document, "cat", { caseSensitive: false, wholeWord: true })
    expect(matches).toHaveLength(1)
    expect(document.textBetween(matches[0]!.from, matches[0]!.to)).toBe("cat")
  })

  it("finds non-overlapping matches left to right for an overlapping candidate query", () => {
    // "aa" against "aaaa": a naive overlap-allowing search would find 3
    // ("aa" at 0, 1, and 2). The standard, non-overlapping "Find"
    // behaviour every plain-text search box uses finds 2: [0,2) and
    // [2,4), the same result `"aaaa".matchAll(/aa/g)` gives natively.
    const document = doc(paragraph("aaaa"))
    const matches = findMatches(document, "aa", { caseSensitive: false, wholeWord: false })
    expect(matches).toHaveLength(2)
    expect(matches).toEqual([
      { from: 1, to: 3 },
      { from: 3, to: 5 },
    ])
  })

  it("returns zero matches for a query that does not appear", () => {
    const document = doc(paragraph("hello world"))
    expect(findMatches(document, "xyz", { caseSensitive: false, wholeWord: false })).toHaveLength(0)
  })

  it("returns zero matches for an empty query", () => {
    const document = doc(paragraph("hello world"))
    expect(findMatches(document, "", { caseSensitive: false, wholeWord: false })).toHaveLength(0)
  })

  it("matches across a mark boundary, where the block holds more than one text node", () => {
    const document = doc(testSchema.node("paragraph", null, [testSchema.text("hello "), testSchema.text("world", [testSchema.mark("strong")])]))
    const matches = findMatches(document, "lo wo", { caseSensitive: false, wholeWord: false })
    expect(matches).toHaveLength(1)
    expect(document.textBetween(matches[0]!.from, matches[0]!.to)).toBe("lo wo")
  })

  it("never matches across a block boundary", () => {
    const document = doc(paragraph("hello"), paragraph("world"))
    const matches = findMatches(document, "oworl", { caseSensitive: false, wholeWord: false })
    expect(matches).toHaveLength(0)
  })

  it("finds a match inside a heading and inside a fenced code block, not only a paragraph", () => {
    const document = doc(heading(2, "needle in a heading"), codeBlock("const needle = 1"))
    const matches = findMatches(document, "needle", { caseSensitive: false, wholeWord: false })
    expect(matches).toHaveLength(2)
  })
})

// Part 3, test 2 of the brief: "Replace all. Assert the document text
// after replacing, and assert the count."
describe("applyReplacements (replace all)", () => {
  it("replaces every match and leaves the surrounding text intact", () => {
    const document = doc(paragraph("cat cat cat"))
    const matches = findMatches(document, "cat", { caseSensitive: false, wholeWord: false })
    expect(matches).toHaveLength(3)

    const state = EditorState.create({ doc: document })
    const tr = applyReplacements(state.tr, matches, "dog")
    const nextState = state.apply(tr)

    expect(nextState.doc.textBetween(0, nextState.doc.content.size)).toBe("dog dog dog")
    // Replacing again finds nothing left to replace: the count went to
    // zero, proving every match, not only the first, was replaced.
    expect(findMatches(nextState.doc, "cat", { caseSensitive: false, wholeWord: false })).toHaveLength(0)
  })

  it("replaces one match only when given one match", () => {
    const document = doc(paragraph("cat cat cat"))
    const matches = findMatches(document, "cat", { caseSensitive: false, wholeWord: false })
    const state = EditorState.create({ doc: document })
    const tr = applyReplacements(state.tr, [matches[1]!], "dog")
    const nextState = state.apply(tr)
    expect(nextState.doc.textBetween(0, nextState.doc.content.size)).toBe("cat dog cat")
  })

  it("replaces matches that sit in different blocks without corrupting positions", () => {
    const document = doc(heading(1, "cat title"), paragraph("a cat sat"))
    const matches = findMatches(document, "cat", { caseSensitive: false, wholeWord: false })
    expect(matches).toHaveLength(2)
    const state = EditorState.create({ doc: document })
    const tr = applyReplacements(state.tr, matches, "dog")
    const nextState = state.apply(tr)
    expect(nextState.doc.textBetween(0, nextState.doc.content.size, "\n")).toBe("dog title\na dog sat")
  })
})
