import { describe, expect, it } from "vitest"
import { commonBase, mergeFileIntoDocument } from "../src/folder-link/folder-merge"

// Unit 34C-2: the merge of an outside edit into the document
// (`src/folder-link/folder-merge.ts`), Q-A 9.3 and 12.6 b.

describe("folder merge (unit 34C-2)", () => {
  const base = "# Plan\n\nOne.\n\nTwo.\n\nThree.\n"

  it("takes the file when only the file changed", () => {
    const file = "# Plan\n\nOne.\n\nTwo from TextEdit.\n\nThree.\n"
    expect(mergeFileIntoDocument(base, file, base)).toEqual({ text: file, conflicts: 0 })
  })

  it("keeps the document when only the document changed", () => {
    const doc = "# Plan\n\nOne typed.\n\nTwo.\n\nThree.\n"
    expect(mergeFileIntoDocument(base, base, doc)).toEqual({ text: doc, conflicts: 0 })
  })

  it("joins changes of two different parts", () => {
    const file = "# Plan\n\nOne.\n\nTwo.\n\nThree from TextEdit.\n"
    const doc = "# Plan\n\nOne typed.\n\nTwo.\n\nThree.\n"
    expect(mergeFileIntoDocument(base, file, doc)).toEqual({ text: "# Plan\n\nOne typed.\n\nTwo.\n\nThree from TextEdit.\n", conflicts: 0 })
  })

  it("keeps both texts of a same-part conflict, the document version first", () => {
    const file = "# Plan\n\nOne.\n\nTwo from TextEdit.\n\nThree.\n"
    const doc = "# Plan\n\nOne.\n\nTwo typed.\n\nThree.\n"
    const merged = mergeFileIntoDocument(base, file, doc)
    expect(merged.conflicts).toBe(1)
    expect(merged.text).toContain("Two typed.")
    expect(merged.text).toContain("Two from TextEdit.")
    expect(merged.text.indexOf("Two typed.")).toBeLessThan(merged.text.indexOf("Two from TextEdit."))
    expect(merged.text.startsWith("# Plan\n\nOne.\n\n")).toBe(true)
    expect(merged.text.endsWith("Three.\n")).toBe(true)
  })

  it("loses no text without a base (a skipped file of 34C-1, Q-A 12.6 c)", () => {
    const file = "# Plan\n\nOne.\n\nOutside line.\n\nThree.\n"
    const doc = "# Plan\n\nOne.\n\nTwo.\n\nThree.\n\nApp line.\n"
    const merged = mergeFileIntoDocument(null, file, doc)
    for (const line of ["# Plan", "One.", "Outside line.", "Two.", "Three.", "App line."]) expect(merged.text).toContain(line)
  })

  it("gives the common lines as the base", () => {
    expect(commonBase("a\nb\nc\n", "a\nx\nc\n")).toBe("a\nc\n")
    expect(commonBase("", "a\n")).toBe("")
    expect(commonBase("same\n", "same\n")).toBe("same\n")
  })
})
