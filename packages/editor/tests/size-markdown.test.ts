import type { Mark, Node as PMNode } from "@milkdown/kit/prose/model"
import { ParserState, SerializerState } from "@milkdown/kit/transformer"
import { remark } from "remark"
import remarkGfm from "remark-gfm"
import { remarkHighlightMark } from "remark-highlight-mark"
import { describe, expect, it } from "vitest"
import { COLOR_MDAST_TYPES, colorSpanHandler, wrapColorSpans } from "../src/markdown/color-logic"
import {
  isValidSize,
  parseSizeOpenTag,
  parseTypedSize,
  SIZE_LIST,
  SIZE_MAX,
  SIZE_MDAST_TYPE,
  SIZE_MIN,
  sizeCommandName,
  sizeFromCssValue,
  sizeMenuEntries,
  sizeOpenTag,
  stepSize,
} from "../src/markdown/size-logic"
import { colorSchema } from "./color-test-schema"

// Unit 37B: the Markdown form of the size mark, through the real parser and
// serializer of Milkdown and remark, with the transform and the handler of
// `markdown/color-logic.ts`, the same two parts that `markdown/color-marks.ts`
// adds to the editor.

const handlers = { [COLOR_MDAST_TYPES.text]: colorSpanHandler, [COLOR_MDAST_TYPES.background]: colorSpanHandler, [SIZE_MDAST_TYPE]: colorSpanHandler }

const withSizes = remark()
  .use(remarkGfm)
  .use(remarkHighlightMark)
  .use(() => (tree) => {
    wrapColorSpans(tree)
  })
  .data("settings", { handlers: handlers as never })

// The pipeline of x-editor before Unit 37B: no transform, no handler.
const before = remark().use(remarkGfm).use(remarkHighlightMark)

const parse = ParserState.create(colorSchema, withSizes as never)
const serialize = SerializerState.create(colorSchema, withSizes as never)
const parseBefore = ParserState.create(colorSchema, before as never)
const serializeBefore = SerializerState.create(colorSchema, before as never)

const roundTrip = (markdown: string): string => serialize(parse(markdown))

// The text runs of a document with their size, for example "big[14]".
function sizes(doc: PMNode): string[] {
  const result: string[] = []
  doc.descendants((node) => {
    if (!node.isInline) return true
    const mark = node.marks.find((candidate) => candidate.type.name === "fontSize")
    const text = node.isText ? (node.text ?? "") : `<${node.type.name}>`
    result.push(mark ? `${text}[${String(mark.attrs["size"])}]` : text)
    return false
  })
  return result
}

describe("the open tag of a size span", () => {
  it("reads the written form and the forms with other spaces or a semicolon", () => {
    expect(parseSizeOpenTag('<span style="font-size: 14pt">')).toBe(14)
    expect(parseSizeOpenTag('<span style="font-size:8pt">')).toBe(8)
    expect(parseSizeOpenTag('<span  style = " font-size : 72pt ; " >')).toBe(72)
    expect(sizeOpenTag(14)).toBe('<span style="font-size: 14pt">')
  })

  it("reads each whole number from 8 to 72 and nothing outside", () => {
    for (let size = SIZE_MIN; size <= SIZE_MAX; size += 1) expect(parseSizeOpenTag(sizeOpenTag(size)), String(size)).toBe(size)
    for (const size of [0, 1, 7, 73, 99, 100, 144]) expect(parseSizeOpenTag(`<span style="font-size: ${size}pt">`), String(size)).toBeNull()
  })

  it("gives null for every other form, so the span stays HTML", () => {
    for (const html of [
      '<span style="font-size: 14px">',
      '<span style="font-size: 14">',
      '<span style="font-size: 1.5em">',
      '<span style="font-size: 14.5pt">',
      '<span style="font-size: 014pt">',
      '<span style="font-size: -14pt">',
      '<span style="font-size: +14pt">',
      '<span style="font-size: 14PT">',
      '<span style="font-size: large">',
      '<span style="font-size: 14pt; color: red">',
      '<span style="color: red; font-size: 14pt">',
      '<span style="Font-Size: 14pt">',
      "<span style='font-size: 14pt'>",
      '<span class="x" style="font-size: 14pt">',
      '<SPAN style="font-size: 14pt">',
      '<span style="font-size: 14 pt">',
    ]) {
      expect(parseSizeOpenTag(html), html).toBeNull()
    }
  })
})

describe("the size rules", () => {
  it("accepts only whole numbers from 8 to 72", () => {
    expect([7, 8, 14, 72, 73, 14.5, Number.NaN].map((size) => isValidSize(size))).toEqual([false, true, true, true, false, false, false])
    expect(isValidSize("14")).toBe(false)
  })

  it("reads the size of a pasted CSS value only in whole points", () => {
    expect(sizeFromCssValue("14pt")).toBe(14)
    expect(sizeFromCssValue(" 36PT ")).toBe(36)
    for (const value of ["16px", "1.2em", "large", "10.5pt", "7pt", "73pt", "", "pt", "014pt"]) expect(sizeFromCssValue(value), value).toBeNull()
  })

  it("reads the text of the size box", () => {
    expect(parseTypedSize("14")).toBe(14)
    expect(parseTypedSize(" 14 ")).toBe(14)
    expect(parseTypedSize("14pt")).toBe(14)
    expect(parseTypedSize("14 pt")).toBe(14)
    expect(parseTypedSize("008")).toBe(8)
    for (const text of ["", "7", "73", "1000", "14.5", "-14", "abc", "14px", "1 4"]) expect(parseTypedSize(text), text).toBeNull()
  })

  it("steps through the list, from the default text, and stops at the ends", () => {
    expect(SIZE_LIST).toEqual([8, 9, 10, 11, 12, 14, 18, 24, 30, 36, 48, 60, 72])
    expect(stepSize(null, 1)).toBe(14)
    expect(stepSize(null, -1)).toBe(11)
    expect(stepSize(14, 1)).toBe(18)
    expect(stepSize(14, -1)).toBe(12)
    expect(stepSize(72, 1)).toBe(72)
    expect(stepSize(8, -1)).toBe(8)
    // A typed size between two list sizes steps to the next list size.
    expect(stepSize(13, 1)).toBe(14)
    expect(stepSize(13, -1)).toBe(12)
    expect(stepSize(65, 1)).toBe(72)
    expect(stepSize(65, -1)).toBe(60)
  })

  it("lists Default and the 13 sizes for the menu, with the names for the palette", () => {
    const entries = sizeMenuEntries()
    expect(entries.length).toBe(14)
    expect(entries[0]).toEqual({ size: null, label: "Default" })
    expect(entries.slice(1).map((entry) => entry.size)).toEqual([...SIZE_LIST])
    expect(sizeCommandName(null)).toBe("Default")
    expect(sizeCommandName(14)).toBe("14 pt")
  })
})

describe("the parse and the save of a size span", () => {
  it("reads a size as a mark and writes the same bytes", () => {
    const markdown = 'A <span style="font-size: 14pt">big</span> and <span style="font-size: 36pt">bigger</span> word.\n'
    expect(sizes(parse(markdown))).toEqual(["A ", "big[14]", " and ", "bigger[36]", " word."])
    expect(roundTrip(markdown)).toBe(markdown)
  })

  it("keeps each whole number from 8 to 72", () => {
    for (let size = SIZE_MIN; size <= SIZE_MAX; size += 1) {
      const markdown = `<span style="font-size: ${size}pt">x</span>\n`
      expect(sizes(parse(markdown)), markdown).toEqual([`x[${size}]`])
      expect(roundTrip(markdown), markdown).toBe(markdown)
    }
  })

  it("writes the one form for a tag with other spaces or a semicolon", () => {
    expect(roundTrip('<span  style = "font-size:14pt;">x</span>\n')).toBe('<span style="font-size: 14pt">x</span>\n')
  })

  it("keeps a size span in a heading, in a list item, in a quote, and across a soft line break", () => {
    for (const markdown of [
      '# Title <span style="font-size: 36pt">part</span>\n',
      '* item <span style="font-size: 18pt">big</span>\n',
      '> quote <span style="font-size: 10pt">small</span>\n',
      '<span style="font-size: 14pt">one\ntwo</span> three\n',
      '<span style="font-size: 14pt">a</span><span style="font-size: 18pt">b</span>\n',
    ]) {
      expect(roundTrip(markdown), markdown).toBe(markdown)
    }
  })

  it("keeps bold, italic, inline code, a link, a highlight, and a strikethrough inside a span", () => {
    for (const markdown of [
      '<span style="font-size: 14pt">**bold** and *italic*</span>\n',
      '<span style="font-size: 14pt">a `code` b</span>\n',
      '<span style="font-size: 14pt">[link](https://example.com/page)</span>\n',
      '<span style="font-size: 14pt">==mark== and ~~gone~~</span>\n',
    ]) {
      expect(roundTrip(markdown), markdown).toBe(markdown)
    }
  })

  it("escapes Markdown characters in the sized text, and reads them back as text", () => {
    const doc = parse('<span style="font-size: 14pt">\\*not italic\\*</span>\n')
    expect(sizes(doc)).toEqual(["*not italic*[14]"])
    expect(serialize(doc)).toBe('<span style="font-size: 14pt">\\*not italic\\*</span>\n')
  })

  it("moves spaces at the ends out of the span", () => {
    expect(roundTrip('a<span style="font-size: 14pt"> b </span>c\n')).toBe('a <span style="font-size: 14pt">b</span> c\n')
  })
})

describe("a size with a colour", () => {
  const canonical = '<span style="font-size: 14pt"><span style="color: red"><span style="background-color: yellow">both</span></span></span>\n'

  it("writes the size outside the text colour and the background, and reads them back as three marks", () => {
    expect(roundTrip(canonical)).toBe(canonical)
    const marks = parse(canonical).firstChild?.firstChild?.marks.map((mark) => mark.type.name)
    expect(marks?.sort()).toEqual(["backgroundColor", "fontSize", "textColor"])
  })

  it("writes any other order of the same spans in the one form", () => {
    for (const markdown of [
      '<span style="color: red"><span style="font-size: 14pt"><span style="background-color: yellow">both</span></span></span>\n',
      '<span style="background-color: yellow"><span style="color: red"><span style="font-size: 14pt">both</span></span></span>\n',
      '<span style="background-color: yellow"><span style="font-size: 14pt"><span style="color: red">both</span></span></span>\n',
    ]) {
      expect(roundTrip(markdown), markdown).toBe(canonical)
      expect(roundTrip(canonical)).toBe(canonical)
    }
  })

  it("keeps a colour that covers part of a size, and a size that covers part of a colour", () => {
    for (const markdown of [
      '<span style="font-size: 14pt">one <span style="color: red">two</span> three</span>\n',
      '<span style="color: red">one <span style="font-size: 14pt">two</span> three</span>\n',
      '<span style="font-size: 14pt">one <span style="color: red"><span style="background-color: yellow">two</span></span></span>\n',
    ]) {
      const again = roundTrip(markdown)
      expect(roundTrip(again), markdown).toBe(again)
      expect(parse(again).eq(parse(markdown)), markdown).toBe(true)
    }
  })

  it("keeps a span with two properties as HTML, with its bytes", () => {
    for (const markdown of [
      '<span style="font-size: 14pt; color: red">two properties</span>\n',
      '<span style="color: red; font-size: 14pt">two properties</span>\n',
    ]) {
      expect(roundTrip(markdown), markdown).toBe(markdown)
      expect(sizes(parse(markdown)).some((run) => /\[\d+\]$/.test(run)), markdown).toBe(false)
    }
  })
})

describe("a size inside a size", () => {
  it("keeps the spans as HTML, so no size is lost after the inner span", () => {
    for (const markdown of [
      '<span style="font-size: 14pt">a <span style="font-size: 20pt">b</span> c</span>\n',
      '<span style="font-size: 14pt"><span style="font-size: 20pt">b</span></span>\n',
    ]) {
      expect(roundTrip(markdown), markdown).toBe(markdown)
      expect(roundTrip(roundTrip(markdown)), markdown).toBe(markdown)
    }
  })

  it("reads only the inner span as a mark, and the outer tags as HTML", () => {
    const runs = sizes(parse('<span style="font-size: 14pt">a <span style="font-size: 20pt">b</span> c</span>\n'))
    expect(runs).toEqual(["<html>", "a ", "b[20]", " c", "<html>"])
  })
})

// HTML that x-editor does not read as a size stays HTML, with its bytes, as
// before Unit 37B.
describe("HTML that stays HTML, byte for byte as before Unit 37B", () => {
  const fixtures = [
    '<span style="font-size: 14px">pixels</span>\n',
    '<span style="font-size: 14">no unit</span>\n',
    '<span style="font-size: 1.5em">em</span>\n',
    '<span style="font-size: 14.5pt">half point</span>\n',
    '<span style="font-size: 7pt">below the range</span>\n',
    '<span style="font-size: 73pt">above the range</span>\n',
    '<span style="font-size: 0pt">zero</span>\n',
    '<span style="font-size: 014pt">leading zero</span>\n',
    '<span style="font-size: 14PT">upper case unit</span>\n',
    '<span style="font-size: large">keyword</span>\n',
    '<span style="font-size: 14pt; color: red">two properties</span>\n',
    "<span style='font-size: 14pt'>single quotes</span>\n",
    '<span class="x" style="font-size: 14pt">class</span>\n',
    '<span style="font-size: 14pt"></span> empty\n',
    '<span style="font-size: 14pt">   </span> spaces\n',
    '<span style="font-size: 14pt">no end tag\n',
    '<span style="font-size: 14pt">other end tag</SPAN>\n',
    '<span style="font-size: 14pt">other end tag</span >\n',
    'text </span> stray end tag\n',
    '```\n<span style="font-size: 14pt">in code</span>\n```\n',
    '`<span style="font-size: 14pt">in inline code</span>`\n',
  ]

  it("gives the same Markdown as the pipeline with no size transform", () => {
    for (const markdown of fixtures) {
      const plain = serializeBefore(parseBefore(markdown))
      expect(roundTrip(markdown), markdown).toBe(plain)
    }
  })

  it("writes each file back as it was", () => {
    for (const markdown of fixtures) expect(roundTrip(markdown), markdown).toBe(markdown)
  })

  it("reads none of them as a size mark", () => {
    for (const markdown of fixtures) {
      let found = false
      parse(markdown).descendants((node) => {
        if (node.marks.some((mark: Mark) => mark.type.name === "fontSize")) found = true
        return true
      })
      expect(found, markdown).toBe(false)
    }
  })

  it("gives the same Markdown as before for a file with no span", () => {
    for (const markdown of ["# Title\n\nA **bold** word and `code`.\n", "- a\n- b\n", "plain\n"]) {
      expect(roundTrip(markdown)).toBe(serializeBefore(parseBefore(markdown)))
    }
  })
})

// The order of the marks around a size span (`color-nesting.ts`): each case
// builds the document of the editor, saves it, reads the Markdown back,
// saves again, and compares.
describe("the order of the marks around a size span", () => {
  const s = colorSchema
  const big = s.marks["fontSize"]!.create({ size: 14 })
  const huge = s.marks["fontSize"]!.create({ size: 36 })
  const red = s.marks["textColor"]!.create({ color: "red" })
  const yellow = s.marks["backgroundColor"]!.create({ color: "yellow" })
  const bold = s.marks["strong"]!.create()
  const link = s.marks["link"]!.create({ href: "https://example.com" })
  type Run = [string, Mark[]]
  const paragraph = (...parts: Run[]) => s.node("doc", null, [s.node("paragraph", null, parts.map(([text, marks]) => s.text(text, marks)))])

  function expectStable(markdown: string, doc: PMNode): void {
    const first = parse(markdown)
    expect(serialize(first), markdown).toBe(markdown)
    expect(first.eq(doc), markdown).toBe(true)
  }

  it("writes the size outermost around a colour and a background on the same text", () => {
    const doc = paragraph(["x", [big, red, yellow]])
    const saved = '<span style="font-size: 14pt"><span style="color: red"><span style="background-color: yellow">x</span></span></span>\n'
    expect(serialize(doc)).toBe(saved)
    expectStable(saved, doc)
  })

  it("keeps bold inside the span, when the bold ends with the size", () => {
    const doc = paragraph(["a ", [big]], ["b", [big, bold]], [" c", [big]])
    const saved = '<span style="font-size: 14pt">a **b** c</span>\n'
    expect(serialize(doc)).toBe(saved)
    expectStable(saved, doc)
  })

  it("puts bold outside the span when the bold goes on further, and keeps it in one piece", () => {
    const doc = paragraph(["x", [big, bold]], [" bold", [bold]])
    const saved = '**<span style="font-size: 14pt">x</span> bold**\n'
    expect(serialize(doc)).toBe(saved)
    expectStable(saved, doc)
  })

  it("splits the size span, not the bold, in an overlap", () => {
    const doc = paragraph(["a ", [big]], ["b", [big, bold]], [" c", [bold]])
    const markdown = serialize(doc)
    expect(markdown.split("**").length - 1).toBe(2)
    expect(markdown).toBe('<span style="font-size: 14pt">a</span> **<span style="font-size: 14pt">b</span> c**\n')
    expect(serialize(parse(markdown))).toBe(markdown)
  })

  it("keeps a link in one piece around a size span", () => {
    const doc = paragraph(["x", [big, link]], [" site", [link]])
    const saved = '[<span style="font-size: 14pt">x</span> site](https://example.com)\n'
    expect(serialize(doc)).toBe(saved)
    expectStable(saved, doc)
  })

  it("keeps a size that goes on further than a colour outside the colour", () => {
    const doc = paragraph(["x", [big, red]], [" y", [big]])
    const saved = '<span style="font-size: 14pt"><span style="color: red">x</span> y</span>\n'
    expect(serialize(doc)).toBe(saved)
    expectStable(saved, doc)
  })

  it("keeps a colour that goes on further than a size outside the size, and the text and marks of each letter", () => {
    const doc = paragraph(["x", [big, red]], [" y", [red]])
    const markdown = serialize(doc)
    expect(markdown).toBe('<span style="color: red"><span style="font-size: 14pt">x</span> y</span>\n')
    const back = parse(markdown)
    expect(back.textContent).toBe("x y")
    expect(serialize(back)).toBe(markdown)
  })

  it("writes two sizes side by side as two spans", () => {
    const doc = paragraph(["a", [big]], ["b", [huge]])
    const saved = '<span style="font-size: 14pt">a</span><span style="font-size: 36pt">b</span>\n'
    expect(serialize(doc)).toBe(saved)
    expectStable(saved, doc)
  })
})
