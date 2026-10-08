import type { Node as PMNode } from "@milkdown/kit/prose/model"
import { ParserState, SerializerState } from "@milkdown/kit/transformer"
import { remark } from "remark"
import remarkGfm from "remark-gfm"
import { remarkHighlightMark } from "remark-highlight-mark"
import { describe, expect, it } from "vitest"
import {
  COLOR_MDAST_TYPES,
  colorFromCssValue,
  colorMenuColumns,
  colorOpenTag,
  colorSpanHandler,
  nextMenuPosition,
  parseColorOpenTag,
  wrapColorSpans,
} from "../src/markdown/color-logic"
import { colorSchema } from "./color-test-schema"

// Unit 30D: the Markdown form of the colour marks, through the real parser
// and serializer of Milkdown (`@milkdown/transformer`) and remark, with the
// transform and the handler of `markdown/color-logic.ts`, the same two
// parts that `markdown/color-marks.ts` adds to the editor.

const handlers = { [COLOR_MDAST_TYPES.text]: colorSpanHandler, [COLOR_MDAST_TYPES.background]: colorSpanHandler }

const withColors = remark()
  .use(remarkGfm)
  .use(remarkHighlightMark)
  .use(() => (tree) => {
    wrapColorSpans(tree)
  })
  .data("settings", { handlers: handlers as never })

// The pipeline of x-editor before Unit 30D: no colour transform.
const before = remark().use(remarkGfm).use(remarkHighlightMark)

const parse = ParserState.create(colorSchema, withColors as never)
const serialize = SerializerState.create(colorSchema, withColors as never)
const parseBefore = ParserState.create(colorSchema, before as never)
const serializeBefore = SerializerState.create(colorSchema, before as never)

const roundTrip = (markdown: string): string => serialize(parse(markdown))

// The text runs of a document, each with its marks, for example
// "bold[strong,textColor=blue]".
function runs(doc: PMNode): string[] {
  const result: string[] = []
  doc.descendants((node) => {
    if (!node.isInline) return true
    const marks = node.marks.map((mark) => (mark.attrs["color"] ? `${mark.type.name}=${String(mark.attrs["color"])}` : mark.type.name))
    const text = node.isText ? (node.text ?? "") : `<${node.type.name}>`
    result.push(marks.length > 0 ? `${text}[${marks.join(",")}]` : text)
    return false
  })
  return result
}

describe("the open tag of a colour span", () => {
  it("reads the written form, spaces around the parts, and a semicolon at the end", () => {
    expect(parseColorOpenTag('<span style="color: blue">')).toEqual({ kind: "text", name: "blue" })
    expect(parseColorOpenTag('<span style="background-color: yellow">')).toEqual({ kind: "background", name: "yellow" })
    expect(parseColorOpenTag('<span  style = " color:red ; " >')).toEqual({ kind: "text", name: "red" })
    expect(parseColorOpenTag('<span style="background-color:gray;">')).toEqual({ kind: "background", name: "gray" })
    expect(colorOpenTag("text", "pink")).toBe('<span style="color: pink">')
    expect(colorOpenTag("background", "brown")).toBe('<span style="background-color: brown">')
  })

  it("does not read another name, another property, two properties, upper case, other quotes, or other attributes", () => {
    for (const html of [
      '<span style="color: teal">',
      '<span style="color: #0000ff">',
      '<span style="font-weight: bold">',
      '<span style="color: blue; background-color: yellow">',
      '<span style="color: Blue">',
      '<span style="COLOR: blue">',
      "<span style='color: blue'>",
      '<span class="x" style="color: blue">',
      '<span style="color: blue" class="x">',
      '<SPAN style="color: blue">',
      "<span>",
    ]) {
      expect(parseColorOpenTag(html), html).toBeNull()
    }
  })

  it("maps a pasted CSS value to one of the 9 names only", () => {
    expect(colorFromCssValue("blue")).toBe("blue")
    expect(colorFromCssValue(" Purple ")).toBe("purple")
    expect(colorFromCssValue("rgb(0, 0, 255)")).toBeNull()
    expect(colorFromCssValue("#ff0000")).toBeNull()
    expect(colorFromCssValue("teal")).toBeNull()
    expect(colorFromCssValue("")).toBeNull()
  })
})

describe("the parse and the save of a colour span", () => {
  it("reads a text colour and a background colour as marks, and writes the same bytes", () => {
    const markdown = 'A <span style="color: blue">blue</span> and <span style="background-color: yellow">yellow</span> word.\n'
    expect(runs(parse(markdown))).toEqual(["A ", "blue[textColor=blue]", " and ", "yellow[backgroundColor=yellow]", " word."])
    expect(roundTrip(markdown)).toBe(markdown)
  })

  it("reads every one of the 9 names of both kinds", () => {
    for (const name of ["gray", "brown", "orange", "yellow", "green", "blue", "purple", "pink", "red"]) {
      for (const property of ["color", "background-color"]) {
        const markdown = `<span style="${property}: ${name}">x</span>\n`
        expect(runs(parse(markdown))).toEqual([`x[${property === "color" ? "textColor" : "backgroundColor"}=${name}]`])
        expect(roundTrip(markdown)).toBe(markdown)
      }
    }
  })

  it("writes the one form for a tag with other spaces or a semicolon", () => {
    expect(roundTrip('<span  style = "color:red;">x</span>\n')).toBe('<span style="color: red">x</span>\n')
  })

  it("writes text with both colours as two nested spans, the text colour outside, and reads them back as the same two marks", () => {
    const canonical = '<span style="color: red"><span style="background-color: yellow">both</span></span>\n'
    expect(runs(parse(canonical))).toEqual(["both[textColor=red,backgroundColor=yellow]"])
    expect(roundTrip(canonical)).toBe(canonical)
    // The other order reads as the same marks, and saves in the one form.
    const swapped = '<span style="background-color: yellow"><span style="color: red">both</span></span>\n'
    expect(runs(parse(swapped))).toEqual(["both[textColor=red,backgroundColor=yellow]"])
    expect(roundTrip(swapped)).toBe(canonical)
    // A colour that covers part of a background.
    const partial = '<span style="background-color: green">one <span style="color: red">two</span></span>\n'
    expect(roundTrip(partial)).toBe(partial)
    expect(roundTrip(roundTrip(partial))).toBe(partial)
  })

  it("keeps bold, italic, inline code, a link, a highlight, a strikethrough, a tag, and a document link inside a span", () => {
    const fixtures = [
      '<span style="color: blue">**bold** and *italic*</span>\n',
      '<span style="color: blue">a `code` b</span>\n',
      '<span style="color: blue">[link](https://example.com/page)</span>\n',
      '<span style="background-color: pink">==mark== and ~~gone~~</span>\n',
      '<span style="color: green">#todo item</span>\n',
      '<span style="color: purple">[Plan](x-editor://doc/abc123)</span>\n',
      'Before **bold <span style="color: red">x</span> bold** after\n',
    ]
    for (const markdown of fixtures) expect(roundTrip(markdown), markdown).toBe(markdown)
    expect(runs(parse(fixtures[1] as string))).toEqual(["a [textColor=blue]", "code[inlineCode,textColor=blue]", " b[textColor=blue]"])
    expect(runs(parse(fixtures[2] as string))).toEqual(["link[link,textColor=blue]"])
  })

  it("puts the span outside bold, a link, and a highlight when the span was inside, and the second save gives the same bytes", () => {
    for (const [markdown, saved] of [
      ['**<span style="color: blue">bold</span>**\n', '<span style="color: blue">**bold**</span>\n'],
      ['[<span style="color: blue">link</span>](https://example.com)\n', '<span style="color: blue">[link](https://example.com)</span>\n'],
      ['==<span style="background-color: red">mark</span>==\n', '<span style="background-color: red">==mark==</span>\n'],
      // WHY the bold splits here: the serializer of Milkdown opens the marks
      // that start on the same text in the order of their priority, and
      // cannot see that the bold goes on further.
      ['**<span style="color: red">x</span> bold**\n', '<span style="color: red">**x**</span> **bold**\n'],
    ] as const) {
      const colored = (markdown: string) => runs(parse(markdown)).filter((run) => run.includes("Color="))
      expect(parse(markdown).textContent).toBe(parse(saved).textContent)
      expect(colored(markdown)).toEqual(colored(saved))
      expect(roundTrip(markdown)).toBe(saved)
      expect(roundTrip(saved)).toBe(saved)
    }
  })

  it("keeps a span across a soft line break, in a heading, and two spans side by side", () => {
    for (const markdown of [
      '<span style="color: blue">one\ntwo</span> three\n',
      '# Title <span style="color: orange">part</span>\n',
      '<span style="color: blue">a</span><span style="color: red">b</span>\n',
      '<span style="color: blue">a</span> <span style="background-color: blue">b</span>\n',
    ]) {
      expect(roundTrip(markdown), markdown).toBe(markdown)
    }
    expect(runs(parse('<span style="color: blue">one\ntwo</span> three\n'))).toEqual(["one\ntwo[textColor=blue]", " three"])
  })

  it("escapes Markdown characters in the coloured text, and reads them back as text", () => {
    const doc = parse('<span style="color: blue">\\*not italic\\*</span>\n')
    expect(runs(doc)).toEqual(["*not italic*[textColor=blue]"])
    expect(serialize(doc)).toBe('<span style="color: blue">\\*not italic\\*</span>\n')
  })

  it("moves spaces at the ends out of the span", () => {
    expect(roundTrip('a<span style="color: blue"> b </span>c\n')).toBe('a <span style="color: blue">b</span> c\n')
  })
})

describe("HTML that stays HTML, byte for byte as before Unit 30D", () => {
  const fixtures = [
    '<span style="color: blue"></span> empty\n',
    '<span style="color: blue">   </span> spaces\n',
    '<span style="color: teal">teal</span>\n',
    '<span style="color: #0000ff">hex</span>\n',
    '<span style="font-weight: bold">other property</span>\n',
    '<span style="color: blue; background-color: yellow">two properties</span>\n',
    '<span style="color: Blue">upper case</span>\n',
    "<span style='color: blue'>single quotes</span>\n",
    '<span class="x" style="color: blue">class</span>\n',
    '<span style="color: blue">no end tag\n',
    '<span style="color: blue">other end</SPAN>\n',
    '<b>bold tag</b> and <kbd>Cmd</kbd>\n',
    "```\n<span style=\"color: blue\">in a code block</span>\n```\n",
    '`<span style="color: blue">in code</span>`\n',
    "Plain **bold** *italic* `code` [link](https://example.com) ==mark== ~~gone~~\n",
  ]

  for (const markdown of fixtures) {
    it(`gives the same Markdown as before: ${JSON.stringify(markdown.slice(0, 48))}`, () => {
      const old = serializeBefore(parseBefore(markdown))
      expect(roundTrip(markdown)).toBe(old)
      expect(runs(parse(markdown)).some((run) => run.includes("Color="))).toBe(false)
    })
  }

  it("keeps a span of another kind inside a colour span as HTML, with the colour on the text around it", () => {
    const markdown = '<span style="color: blue">a <span class="k">b</span> c</span>\n'
    expect(roundTrip(markdown)).toBe(markdown)
    expect(runs(parse(markdown))).toEqual(["a [textColor=blue]", "<html>[textColor=blue]", "b[textColor=blue]", "<html>[textColor=blue]", " c[textColor=blue]"])
  })

  it("leaves the text of a code block and of inline code as typed", () => {
    expect(runs(parse("```\n<span style=\"color: blue\">x</span>\n```\n"))).toEqual(['<span style="color: blue">x</span>'])
    expect(runs(parse('`<span style="color: blue">x</span>`\n'))).toEqual(['<span style="color: blue">x</span>[inlineCode]'])
  })
})

describe("the colour menu", () => {
  it("has two columns, Text color and Background color, each with Default and the 9 names", () => {
    const columns = colorMenuColumns()
    expect(columns.map((column) => column.map((entry) => entry.label))).toEqual([
      ["Default", "Gray", "Brown", "Orange", "Yellow", "Green", "Blue", "Purple", "Pink", "Red"],
      ["Default", "Gray", "Brown", "Orange", "Yellow", "Green", "Blue", "Purple", "Pink", "Red"],
    ])
    expect(columns.map((column) => column[0]?.kind)).toEqual(["text", "background"])
    expect(columns[0]?.[0]?.name).toBeNull()
  })

  it("moves with the arrows, wraps, and jumps with Home and End", () => {
    expect(nextMenuPosition("ArrowDown", { column: 0, row: 9 }, 2, 10)).toEqual({ column: 0, row: 0 })
    expect(nextMenuPosition("ArrowUp", { column: 0, row: 0 }, 2, 10)).toEqual({ column: 0, row: 9 })
    expect(nextMenuPosition("ArrowRight", { column: 0, row: 3 }, 2, 10)).toEqual({ column: 1, row: 3 })
    expect(nextMenuPosition("ArrowLeft", { column: 0, row: 3 }, 2, 10)).toEqual({ column: 1, row: 3 })
    expect(nextMenuPosition("Home", { column: 1, row: 5 }, 2, 10)).toEqual({ column: 1, row: 0 })
    expect(nextMenuPosition("End", { column: 1, row: 5 }, 2, 10)).toEqual({ column: 1, row: 9 })
    expect(nextMenuPosition("a", { column: 1, row: 5 }, 2, 10)).toBeNull()
  })
})
