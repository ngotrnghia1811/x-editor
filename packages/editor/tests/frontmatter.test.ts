import { describe, expect, it } from "vitest"
import { EMPTY_FRONTMATTER_EXTRAS, applyFrontmatter, extractFrontmatter } from "../src/markdown/frontmatter"

// Defect A: the old parser read only a `theme:` line and threw every
// other frontmatter key away. Defect B: the old regex treated a leading
// thematic break followed by a blank line as a frontmatter fence, and
// silently destroyed the paragraph that sat between it and a second
// thematic break further down. Both defects lived in the same module, so
// both sets of required tests live in this one file.
describe("extractFrontmatter / applyFrontmatter: defect A, full key preservation", () => {
  it("round-trips every frontmatter key in the same order, theme included", () => {
    const source = [
      "---",
      "title: My Note",
      "date: 2026-01-01",
      "tags: research, notes",
      "author: Jane Doe",
      "theme: serif-large",
      "---",
      "",
      "Body text.",
    ].join("\n")

    const parsed = extractFrontmatter(source)
    expect(parsed.theme).toBe("serif-large")
    expect(parsed.body).toBe("Body text.")
    expect(parsed.extras.entries.map((entry) => (entry.type === "pair" ? entry.key : entry.text))).toEqual([
      "title",
      "date",
      "tags",
      "author",
    ])

    const rebuilt = applyFrontmatter(parsed.theme, parsed.body, parsed.extras)
    expect(rebuilt).toBe(source)
  })

  it("round-trips other keys intact when no theme key is present", () => {
    const source = ["---", "title: My Note", "date: 2026-01-01", "---", "", "Body."].join("\n")

    const parsed = extractFrontmatter(source)
    expect(parsed.theme).toBeNull()

    const rebuilt = applyFrontmatter(parsed.theme, parsed.body, parsed.extras)
    expect(rebuilt).toBe(source)
  })

  it("preserves a value that itself contains a colon", () => {
    const source = ["---", "title: A: B", "---", "", "Body."].join("\n")

    const parsed = extractFrontmatter(source)
    expect(parsed.extras.entries).toEqual([{ type: "pair", key: "title", value: "A: B" }])

    const rebuilt = applyFrontmatter(parsed.theme, parsed.body, parsed.extras)
    expect(rebuilt).toBe(source)
  })

  it("preserves a non-pair line, for example a nested list, verbatim", () => {
    const source = ["---", "title: My Note", "tags:", "  - foo", "  - bar", "---", "", "Body."].join("\n")

    const parsed = extractFrontmatter(source)
    expect(parsed.extras.entries).toEqual([
      { type: "pair", key: "title", value: "My Note" },
      { type: "pair", key: "tags", value: "" },
      { type: "raw", text: "  - foo" },
      { type: "raw", text: "  - bar" },
    ])

    const rebuilt = applyFrontmatter(parsed.theme, parsed.body, parsed.extras)
    expect(rebuilt).toBe(source)
  })

  it("leaves a document with no frontmatter unchanged", () => {
    const source = "# Heading\n\nBody."
    expect(extractFrontmatter(source)).toEqual({
      theme: null,
      body: source,
      extras: EMPTY_FRONTMATTER_EXTRAS,
    })
  })
})

describe("extractFrontmatter: defect B, thematic break is not a frontmatter fence", () => {
  it("keeps both paragraphs for a thematic break, a paragraph, then a second thematic break", () => {
    // The exact failing input from the brief. The old regex matched
    // through the SECOND `---`, because it never checked that "Some
    // text" actually looked like frontmatter content, and it threw that
    // whole paragraph away.
    const source = "---\n\nSome text\n\n---\n\nMore text"

    const parsed = extractFrontmatter(source)
    expect(parsed.theme).toBeNull()
    expect(parsed.body).toBe(source)
    expect(parsed.body).toContain("Some text")
    expect(parsed.body).toContain("More text")
  })
})
