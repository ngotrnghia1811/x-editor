import { describe, expect, it } from "vitest"
import { extractOutline, findNearestEntryIndex } from "../src/outline/outline-logic"
import { docOf, h, headingToggle, p, toggle } from "./blocks-test-schema"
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

// Part 3, test 5 of the brief: "Outline extraction. Assert nesting for a
// document with levels 1, 2, 2, 3, 1."
describe("extractOutline", () => {
  it("extracts every heading in document order with its level and text", () => {
    const document = doc(
      heading(1, "Intro"),
      paragraph("some text"),
      heading(2, "Background"),
      heading(2, "Motivation"),
      heading(3, "Details"),
      paragraph("more text"),
      heading(1, "Conclusion"),
    )

    const entries = extractOutline(document)

    expect(entries.map((entry) => entry.level)).toEqual([1, 2, 2, 3, 1])
    expect(entries.map((entry) => entry.text)).toEqual(["Intro", "Background", "Motivation", "Details", "Conclusion"])
  })

  it("gives every entry a distinct, valid document position", () => {
    const document = doc(heading(1, "One"), heading(2, "Two"), heading(1, "Three"))
    const entries = extractOutline(document)
    const positions = entries.map((entry) => entry.pos)
    expect(new Set(positions).size).toBe(positions.length)
    for (const pos of positions) {
      expect(pos).toBeGreaterThanOrEqual(0)
      expect(pos).toBeLessThan(document.content.size)
    }
  })

  it("returns an empty list for a document with no heading", () => {
    const document = doc(paragraph("just a paragraph"))
    expect(extractOutline(document)).toHaveLength(0)
  })

  it("does not pick up a paragraph as a heading", () => {
    const document = doc(paragraph("not a heading"), heading(2, "a real heading"))
    const entries = extractOutline(document)
    expect(entries).toHaveLength(1)
    expect(entries[0]!.text).toBe("a real heading")
  })
})

// Unit 38J: a fold title with a heading level is a heading of the document.
describe("extractOutline with a fold title that has a heading level (unit 38J)", () => {
  it("lists a heading title in the place of the document, with its level and text", () => {
    const document = docOf(h(1, "Top"), headingToggle(2, "Results", p("body")), h(2, "After"))
    const entries = extractOutline(document)
    expect(entries.map((entry) => [entry.level, entry.text])).toEqual([
      [1, "Top"],
      [2, "Results"],
      [2, "After"],
    ])
  })

  it("points at the title node and lists a heading title inside a fold", () => {
    const inner = headingToggle(3, "Inner", p("x"))
    const outer = headingToggle(1, "Outer", inner)
    const document = docOf(p("lead"), outer)
    const entries = extractOutline(document)
    expect(entries.map((entry) => [entry.level, entry.text])).toEqual([
      [1, "Outer"],
      [3, "Inner"],
    ])
    for (const entry of entries) expect(document.nodeAt(entry.pos)?.type.name).toBe("toggle_title")
  })

  it("leaves out a plain fold title and any heading inside the body is still listed", () => {
    const document = docOf(toggle("Plain title", h(2, "In the body")))
    const entries = extractOutline(document)
    expect(entries.map((entry) => entry.text)).toEqual(["In the body"])
  })

  it("lists each level from 1 to 6 and ignores level 0 and a level out of range", () => {
    const document = docOf(...[1, 2, 3, 4, 5, 6].map((level) => headingToggle(level, `T${level}`, p("b"))))
    expect(extractOutline(document).map((entry) => entry.level)).toEqual([1, 2, 3, 4, 5, 6])
    expect(extractOutline(docOf(headingToggle(0, "zero", p("b"))))).toHaveLength(0)
  })
})

describe("findNearestEntryIndex", () => {
  // Starts with a plain paragraph, not a heading, so position 0 sits
  // genuinely BEFORE every heading. A document that opens directly with
  // a heading (as `extractOutline`'s own tests above do) puts that
  // heading's own position at 0, which is AT the first heading, not
  // before it.
  const document = doc(
    paragraph("lead-in text"),
    heading(1, "One"),
    paragraph("body one"),
    heading(2, "Two"),
    paragraph("body two"),
    heading(1, "Three"),
  )
  const entries = extractOutline(document)

  it("returns -1 when the cursor sits before every heading", () => {
    expect(findNearestEntryIndex(entries, 0)).toBe(-1)
  })

  it("returns the entry whose heading starts at or before the cursor", () => {
    const secondHeadingPos = entries[1]!.pos
    expect(findNearestEntryIndex(entries, secondHeadingPos)).toBe(1)
    expect(findNearestEntryIndex(entries, secondHeadingPos + 1)).toBe(1)
  })

  it("returns the last entry once the cursor passes every heading", () => {
    expect(findNearestEntryIndex(entries, document.content.size)).toBe(entries.length - 1)
  })

  it("returns -1 for an empty entry list", () => {
    expect(findNearestEntryIndex([], 50)).toBe(-1)
  })
})
