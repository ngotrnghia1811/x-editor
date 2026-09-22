import { describe, expect, it } from "vitest"
import { calculateReadingTimeMinutes, countWords, WORDS_PER_MINUTE } from "../src/word-count/word-count-logic"
import { testSchema } from "./pm-test-schema"

function doc(...blocks: ReturnType<typeof testSchema.node>[]) {
  return testSchema.node("doc", null, blocks)
}
function paragraph(text: string) {
  return testSchema.node("paragraph", null, text.length > 0 ? [testSchema.text(text)] : [])
}
function codeBlock(text: string) {
  return testSchema.node("code_block", null, text.length > 0 ? [testSchema.text(text)] : [])
}
function wordsOf(count: number): string {
  return Array.from({ length: count }, (_, index) => `w${index}`).join(" ")
}

describe("countWords", () => {
  it("counts words and characters in a plain paragraph", () => {
    const result = countWords(doc(paragraph("hello world")))
    expect(result.words).toBe(2)
    expect(result.characters).toBe("hello world".length)
  })

  it("counts words across more than one block", () => {
    const result = countWords(doc(paragraph("hello world"), paragraph("a third word")))
    expect(result.words).toBe(5)
  })

  // Part 3, test 3 of the brief: "Word count. Assert that a fenced code
  // block's contents are excluded."
  it("excludes a fenced code block's contents from the word count", () => {
    const withoutCode = countWords(doc(paragraph("hello world")))
    const withCode = countWords(doc(paragraph("hello world"), codeBlock("const answer = 42; function double(x) { return x * 2 }")))
    expect(withCode.words).toBe(withoutCode.words)
    expect(withCode.characters).toBe(withoutCode.characters)
  })

  it("returns zero for a document with only a code block", () => {
    const result = countWords(doc(codeBlock("const x = 1")))
    expect(result.words).toBe(0)
    expect(result.characters).toBe(0)
  })

  it("scopes the count to a selection range when one is given", () => {
    const document = doc(paragraph("hello world foo"))
    // "world" sits at document positions 7 to 12 (position 1 is the
    // first letter of "hello", inside a single top-level paragraph).
    const from = 1 + "hello ".length
    const to = from + "world".length
    const result = countWords(document, { from, to })
    expect(result.words).toBe(1)
    expect(result.characters).toBe(5)
  })
})

describe("calculateReadingTimeMinutes", () => {
  it(`names ${WORDS_PER_MINUTE} as the words-per-minute constant`, () => {
    expect(WORDS_PER_MINUTE).toBe(200)
  })

  it("returns 0 minutes for an empty document", () => {
    expect(calculateReadingTimeMinutes(0)).toBe(0)
  })

  // Part 3, test 4 of the brief: "Reading time. Assert the rounding at a
  // boundary, for example 199 and 201 words." Reading time always rounds
  // UP: 199 words is under the first 200-word minute and still reads as
  // 1 minute, and 201 words has crossed into the second minute and reads
  // as 2, even though both are only one word away from the 200-word
  // boundary itself.
  it("rounds 199 words up to 1 minute", () => {
    expect(calculateReadingTimeMinutes(199)).toBe(1)
  })

  it("rounds exactly 200 words to 1 minute", () => {
    expect(calculateReadingTimeMinutes(200)).toBe(1)
  })

  it("rounds 201 words up to 2 minutes", () => {
    expect(calculateReadingTimeMinutes(201)).toBe(2)
  })

  it("matches the same boundary through the full countWords path", () => {
    expect(countWords(doc(paragraph(wordsOf(199)))).readingTimeMinutes).toBe(1)
    expect(countWords(doc(paragraph(wordsOf(201)))).readingTimeMinutes).toBe(2)
  })
})
