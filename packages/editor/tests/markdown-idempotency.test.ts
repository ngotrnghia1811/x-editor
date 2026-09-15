import type { Break, Paragraph, Root, Text } from "mdast"
import { describe, expect, it } from "vitest"
import type { ParsedDocument } from "../src/markdown/pipeline"
import { parseMarkdown, serializeMarkdown } from "../src/markdown/pipeline"

// The hard requirement from section 4.4: serialising a document, parsing it
// back, serialising again, and parsing again must produce the same text as
// serialising and parsing it once. `remark-stringify` promises Markdown
// compatibility, not byte stability, so this test is the only thing that
// actually locks that property down for this codebase.
function assertStableRoundTrip(input: string): void {
  const once = serializeMarkdown(parseMarkdown(input))
  const twice = serializeMarkdown(parseMarkdown(once))
  expect(twice).toBe(once)
}

describe("markdown pipeline idempotency", () => {
  const inlineMarkFixtures: Record<string, string> = {
    bold: "**bold text**",
    italic: "*italic text*",
    strikethrough: "~~strikethrough text~~",
    "inline code": "`inline code`",
    link: "[a link](https://example.com/page)",
    highlight: "==highlighted text==",
    "bold containing italic": "**bold and *italic* together**",
    "bold containing strikethrough": "**bold and ~~strikethrough~~ together**",
    "bold containing inline code": "**bold and `code` together**",
    "bold containing link": "**bold and [a link](https://example.com) together**",
    "bold containing highlight": "**bold and ==highlight== together**",
  }

  for (const [name, fixture] of Object.entries(inlineMarkFixtures)) {
    it(`is stable for inline mark: ${name}`, () => {
      assertStableRoundTrip(fixture)
    })
  }

  const blockFixtures: Record<string, string> = {
    "heading 1": "# Heading 1",
    "heading 2": "## Heading 2",
    "heading 3": "### Heading 3",
    "heading 4": "#### Heading 4",
    "heading 5": "##### Heading 5",
    "heading 6": "###### Heading 6",
    "bullet list": "- bullet one\n- bullet two",
    "ordered list": "1. ordered one\n2. ordered two",
    "task list": "- [ ] unchecked task\n- [x] checked task",
    blockquote: "> a blockquote",
    table: "| A | B |\n| --- | --- |\n| 1 | 2 |",
    "fenced code block": "```js\nconst answer = 42;\n```",
    image: "![alt text](https://example.com/image.png)",
    "horizontal rule": "---",
  }

  for (const [name, fixture] of Object.entries(blockFixtures)) {
    it(`is stable for block construct: ${name}`, () => {
      assertStableRoundTrip(fixture)
    })
  }

  it("is stable for a document with theme frontmatter", () => {
    assertStableRoundTrip("---\ntheme: serif-large\n---\n\n# Heading\n\nBody text.")
  })

  it("is stable for a fenced code block that contains backticks", () => {
    const fixture = ["```js", "const s = `hello ${1}`;", "```"].join("\n")
    assertStableRoundTrip(fixture)
  })

  it("is stable for a table with an empty cell", () => {
    assertStableRoundTrip("| A | B |\n| --- | --- |\n| 1 |  |")
  })

  // Constructed by hand because a plain-text CommonMark paragraph never
  // parses into a trailing break. The defect comes from the live editor:
  // Shift+Enter leaves a `break` node as the last child of a paragraph, and
  // `remark-stringify` would otherwise write that as a trailing backslash
  // that `remark-parse` reads back as a literal character.
  it("strips a trailing hard break instead of writing a literal backslash", () => {
    const text: Text = { type: "text", value: "line one" }
    const trailingBreak: Break = { type: "break" }
    const paragraph: Paragraph = { type: "paragraph", children: [text, trailingBreak] }
    const tree: Root = { type: "root", children: [paragraph] }
    const document: ParsedDocument = { theme: null, tree }

    const serialized = serializeMarkdown(document)
    expect(serialized.trimEnd().endsWith("\\")).toBe(false)

    const once = serializeMarkdown(parseMarkdown(serialized))
    const twice = serializeMarkdown(parseMarkdown(once))
    expect(twice).toBe(once)
  })
})
