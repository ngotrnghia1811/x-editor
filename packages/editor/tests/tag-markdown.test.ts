import { remark } from "remark"
import { describe, expect, it } from "vitest"
import { keepTagStarts, unescapeTagStarts, type TextHandler } from "../src/tags/tag-markdown"

// Unit 28A, O3: Export keeps a tag as plain `#tag` text. The real remark
// serializer runs here with the `text` handler of Milkdown
// (`@milkdown/core`, `remark-handlers.ts`), the same three lines.

const milkdownText: TextHandler = (node, _parent, state, info) => {
  const value = (node as { value: string }).value
  if (/^[^*_\\]*\s+$/.test(value)) return value
  const safe = (state as { safe(value: string, info: unknown): string }).safe
  return safe.call(state, value, { ...(info as object), encode: [] })
}

function stringify(markdown: string, handler: TextHandler): string {
  const processor = remark().data("settings", { handlers: { text: handler as never } })
  return String(processor.stringify(processor.parse(markdown)))
}

describe("a tag in the Markdown (Unit 28A)", () => {
  it("before the fix: remark writes a backslash before a tag at the start of a line", () => {
    expect(stringify("#work starts the line", milkdownText)).toBe("\\#work starts the line\n")
  })

  it("keeps #tag plain at the start of a line and of a paragraph, and in the middle of a line", () => {
    const handler = keepTagStarts(milkdownText)
    expect(stringify("#work starts the line", handler)).toBe("#work starts the line\n")
    expect(stringify("one\n\n#two and #three", handler)).toBe("one\n\n#two and #three\n")
    expect(stringify("- #item in a list", handler)).toBe("* #item in a list\n")
  })

  it("keeps the backslash where a # would start a heading, and before a # that is no tag", () => {
    const handler = keepTagStarts(milkdownText)
    expect(stringify("\\# not a heading", handler)).toBe("\\# not a heading\n")
    expect(stringify("\\#1 is a number", handler)).toBe("\\#1 is a number\n")
  })

  it("leaves the text of a heading alone", () => {
    expect(stringify("# Heading #tag", keepTagStarts(milkdownText))).toBe("# Heading #tag\n")
  })

  it("unescapes only a # before a letter at the start of a line", () => {
    expect(unescapeTagStarts("\\#tag\nx \\#no\n\\#café")).toBe("#tag\nx \\#no\n#café")
  })
})
