import { describe, expect, it } from "vitest"
import { buildExportContent } from "../src/file-transfer/export-content"
import { buildExportFilename } from "../src/file-transfer/filename"
import {
  MAX_IMPORT_FILE_BYTES,
  deriveImportTitle,
  parseImportedMarkdown,
  validateImportFilename,
  validateImportFileSize,
} from "../src/file-transfer/import-content"
import { parseMarkdown, serializeMarkdown } from "../src/markdown/pipeline"

// Part 3, test 1: frontmatter emission.
describe("buildExportContent", () => {
  it("emits the exact three-line frontmatter block for a non-default theme", () => {
    const content = buildExportContent("serif-large", "Body text.")
    expect(content).toBe("---\ntheme: serif-large\n---\n\nBody text.")
  })

  it("omits the frontmatter block entirely for the default theme", () => {
    const content = buildExportContent("default", "Body text.")
    expect(content).toBe("Body text.")
  })
})

// Part 3, test 2: frontmatter parsing on import.
describe("parseImportedMarkdown", () => {
  it("reads an explicit mono-compact theme", () => {
    const { theme, body } = parseImportedMarkdown("---\ntheme: mono-compact\n---\n\nBody.")
    expect(theme).toBe("mono-compact")
    expect(body).toBe("Body.")
  })

  it("resolves an unknown theme name to default", () => {
    const { theme } = parseImportedMarkdown("---\ntheme: nonsense\n---\n\nBody.")
    expect(theme).toBe("default")
  })

  it("resolves a file with no frontmatter to default", () => {
    const source = "# Heading\n\nBody."
    const { theme, body } = parseImportedMarkdown(source)
    expect(theme).toBe("default")
    expect(body).toBe(source)
  })

  it("does not mistake a leading horizontal rule for a frontmatter block", () => {
    // No closing "---" line follows, so this is a thematic break, not a
    // frontmatter fence. `extractFrontmatter` (`markdown/frontmatter.ts`)
    // requires both fences to match before it slices anything off.
    const source = "---\n\nBody after a horizontal rule."
    const { theme, body } = parseImportedMarkdown(source)
    expect(theme).toBe("default")
    expect(body).toBe(source)
  })
})

// Part 3, test 3: filename slugification.
describe("buildExportFilename", () => {
  it("lowercases and hyphenates a title", () => {
    expect(buildExportFilename("My Notes 2026!")).toBe("my-notes-2026.md")
  })

  it("falls back to untitled for an empty title", () => {
    expect(buildExportFilename("")).toBe("untitled.md")
  })

  it("falls back to untitled for a title of only symbols", () => {
    expect(buildExportFilename("!!!")).toBe("untitled.md")
  })

  it("trims leading and trailing spaces before slugifying", () => {
    expect(buildExportFilename("  Spaced Title  ")).toBe("spaced-title.md")
  })
})

// Part 3, test 4: guard rails.
describe("import guard rails", () => {
  it("refuses a file over the 2 MB limit and names the real size and the limit", () => {
    const message = validateImportFileSize(3 * 1024 * 1024, "big-notes.md")
    expect(message).not.toBeNull()
    expect(message).toContain("3.00 MB")
    expect(message).toContain("2 MB")
  })

  it("accepts a file at or under the 2 MB limit", () => {
    expect(validateImportFileSize(MAX_IMPORT_FILE_BYTES, "notes.md")).toBeNull()
  })

  it("refuses a file named notes.txt", () => {
    expect(validateImportFilename("notes.txt")).not.toBeNull()
  })

  it("accepts a file named notes.markdown", () => {
    expect(validateImportFilename("notes.markdown")).toBeNull()
  })
})

// Beyond the four required guard-rail cases: `deriveImportTitle` is the
// other pure function the import path depends on directly, so it gets its
// own direct coverage the same way. Listed under "Additions beyond the
// brief" in the Phase 3 report.
describe("deriveImportTitle", () => {
  it("strips a .md extension", () => {
    expect(deriveImportTitle("My Notes.md")).toBe("My Notes")
  })

  it("strips a .markdown extension", () => {
    expect(deriveImportTitle("My Notes.markdown")).toBe("My Notes")
  })

  it("leaves a name with neither extension unchanged", () => {
    expect(deriveImportTitle("My Notes")).toBe("My Notes")
  })
})

// Part 3, test 5: round trip through export and import. This extends the
// existing idempotency guarantee (`markdown-idempotency.test.ts`) across
// the new file boundary: the body still goes through the same
// `parseMarkdown`/`serializeMarkdown` pipeline that test already locks
// down, and this test adds the frontmatter step around it.
describe("export/import round trip", () => {
  it("produces identical file content across two export-then-import cycles", () => {
    const bodyWithEveryAllowedConstruct = [
      "# Heading 1",
      "",
      "## Heading 2",
      "",
      "**bold** *italic* ~~strikethrough~~ `inline code` [a link](https://example.com/page) ==highlight==",
      "",
      "- bullet one",
      "- bullet two",
      "",
      "1. ordered one",
      "2. ordered two",
      "",
      "- [ ] unchecked task",
      "- [x] checked task",
      "",
      "> a blockquote",
      "",
      "| A | B |",
      "| --- | --- |",
      "| 1 | 2 |",
      "",
      "```js",
      "const answer = 42;",
      "```",
      "",
      "![alt text](https://example.com/image.png)",
      "",
      "---",
    ].join("\n")

    // Round-trips the body through the standalone remark pipeline first,
    // matching what the live editor's own serialiser would have produced
    // for the very first export, before frontmatter ever enters the
    // picture.
    const canonicalBody = serializeMarkdown(parseMarkdown(bodyWithEveryAllowedConstruct))

    function exportThenImport(fileContent: string): string {
      const { theme, body } = parseImportedMarkdown(fileContent)
      const reserialized = serializeMarkdown(parseMarkdown(body))
      return buildExportContent(theme, reserialized)
    }

    const firstExport = buildExportContent("serif-large", canonicalBody)
    const once = exportThenImport(firstExport)
    const twice = exportThenImport(once)
    expect(twice).toBe(once)
  })
})
