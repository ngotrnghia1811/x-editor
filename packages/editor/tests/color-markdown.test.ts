import type { Mark, Node as PMNode } from "@milkdown/kit/prose/model"
import { ParserState, SerializerState } from "@milkdown/kit/transformer"
import { remark } from "remark"
import remarkGfm from "remark-gfm"
import { remarkHighlightMark } from "remark-highlight-mark"
import { EditorState, TextSelection } from "@milkdown/kit/prose/state"
import { describe, expect, it } from "vitest"
import { setColorCommand } from "../src/markdown/color-commands"
import { TOGGLE_MDAST_TYPE, toggleHandler, wrapToggles, type MdNode } from "../src/toggle/toggle-markdown"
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
import { marksOutside, planColorNesting } from "../src/markdown/color-nesting"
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
      // Unit 31A: the bold goes on further than the colour, so it opens
      // outside the span and stays in one piece. 1.2.0 wrote
      // `<span style="color: red">**x**</span> **bold**`.
      ['**<span style="color: red">x</span> bold**\n', '**<span style="color: red">x</span> bold**\n'],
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

// Unit 31A: bold, italic, strikethrough, inline code, a highlight, and a
// link stay in one piece around a colour span. Each case builds the
// document of the editor, saves it, reads the Markdown back, saves again,
// and compares.
describe("the order of the marks around a colour span (Unit 31A)", () => {
  const s = colorSchema
  const red = s.marks["textColor"]!.create({ color: "red" })
  const yellow = s.marks["backgroundColor"]!.create({ color: "yellow" })
  const bold = s.marks["strong"]!.create()
  const italic = s.marks["emphasis"]!.create()
  const strike = s.marks["strike_through"]!.create()
  const highlight = s.marks["highlight"]!.create()
  const code = s.marks["inlineCode"]!.create()
  const link = s.marks["link"]!.create({ href: "https://example.com" })
  type Run = [string, Mark[]]
  const paragraph = (...parts: Run[]) => s.node("doc", null, [s.node("paragraph", null, parts.map(([text, marks]) => s.text(text, marks)))])
  const count = (text: string, token: string) => text.split(token).length - 1
  // Each letter with its marks, with no white space.
  const letters = (doc: PMNode) => runs(doc).flatMap((run) => {
    const [text = "", marks = ""] = run.split("[")
    return [...text].filter((char) => char.trim() !== "").map((char) => `${char}[${marks}`)
  })

  // The saved Markdown, read back, saved again, and read again, gives the
  // same document and the same bytes.
  function expectStable(markdown: string): void {
    const first = parse(markdown)
    const again = serialize(first)
    expect(again, markdown).toBe(markdown)
    expect(parse(again).eq(first), markdown).toBe(true)
  }

  it("keeps the 7 cases of the request in one piece, with the same document after the round trip", () => {
    const cases: Array<{ name: string; doc: PMNode; saved: string }> = [
      { name: "colour inside bold", doc: paragraph(["a ", [bold]], ["b", [bold, red]], [" c", [bold]]), saved: '**a <span style="color: red">b</span> c**\n' },
      { name: "bold inside colour", doc: paragraph(["a ", [red]], ["b", [bold, red]], [" c", [red]]), saved: '<span style="color: red">a **b** c</span>\n' },
      { name: "colour and bold start on the same word, the bold goes on", doc: paragraph(["x", [bold, red]], [" bold", [bold]]), saved: '**<span style="color: red">x</span> bold**\n' },
      { name: "colour and bold start on the same word, the colour goes on", doc: paragraph(["x", [bold, red]], [" more", [red]]), saved: '<span style="color: red">**x** more</span>\n' },
      { name: "colour and bold end on the same word", doc: paragraph(["bold ", [bold]], ["x", [bold, red]]), saved: '**bold <span style="color: red">x</span>**\n' },
      { name: "colour across a whole link", doc: paragraph(["a ", [red]], ["link", [red, link]], [" b", [red]]), saved: '<span style="color: red">a [link](https://example.com) b</span>\n' },
      { name: "colour, background, and bold", doc: paragraph(["x", [bold, red, yellow]], [" y", [bold, yellow]], [" z", [bold]]), saved: '**<span style="background-color: yellow"><span style="color: red">x</span> y</span> z**\n' },
    ]
    for (const { name, doc, saved } of cases) {
      expect(serialize(doc), name).toBe(saved)
      expect(parse(saved).eq(doc), name).toBe(true)
      expectStable(saved)
      expect(count(saved, "**"), name).toBe(saved.includes("**") ? 2 : 0)
    }
  })

  it("splits the colour span, not the bold, in an overlap where neither mark holds the other", () => {
    const cases: Array<{ name: string; doc: PMNode; saved: string; token: string }> = [
      { name: "colour first, bold after", doc: paragraph(["a ", [red]], ["b", [bold, red]], [" c", [bold]]), saved: '<span style="color: red">a</span> **<span style="color: red">b</span> c**\n', token: "**" },
      { name: "bold first, colour after", doc: paragraph(["a ", [bold]], ["b", [bold, red]], [" c", [red]]), saved: '**a <span style="color: red">b</span>** <span style="color: red">c</span>\n', token: "**" },
      { name: "colour across the start of a link", doc: paragraph(["a ", [red]], ["lin", [red, link]], ["k b", [link]]), saved: '<span style="color: red">a</span> [<span style="color: red">lin</span>k b](https://example.com)\n', token: "](" },
      { name: "colour and background, then bold", doc: paragraph(["a ", [red, yellow]], ["b", [bold, red, yellow]], [" c", [bold]]), saved: '<span style="color: red"><span style="background-color: yellow">a</span></span> **<span style="color: red"><span style="background-color: yellow">b</span></span> c**\n', token: "**" },
    ]
    for (const { name, doc, saved, token } of cases) {
      const markdown = serialize(doc)
      expect(markdown, name).toBe(saved)
      expect(count(markdown, token), name).toBe(token === "**" ? 2 : 1)
      // The text and the marks of each letter stay. The space at the split
      // leaves the span, as at every end of a mark (see "moves spaces").
      const back = parse(markdown)
      expect(back.textContent, name).toBe(doc.textContent)
      expect(letters(back), name).toEqual(letters(doc))
      expectStable(markdown)
    }
  })

  it("keeps italic, strikethrough, a highlight, and inline code in one piece when a colour starts on the same word", () => {
    for (const [doc, saved] of [
      [paragraph(["x", [italic, red]], [" it", [italic]]), '*<span style="color: red">x</span> it*\n'],
      [paragraph(["x", [strike, red]], [" gone", [strike]]), '~~<span style="color: red">x</span> gone~~\n'],
      [paragraph(["x", [highlight, yellow]], [" mark", [highlight]]), '==<span style="background-color: yellow">x</span> mark==\n'],
      [paragraph(["x", [code, red]], [" y", [red]]), '<span style="color: red">`x` y</span>\n'],
      [paragraph(["x", [link, red]], [" site", [link]]), '[<span style="color: red">x</span> site](https://example.com)\n'],
    ] as const) {
      expect(serialize(doc)).toBe(saved)
      expect(parse(saved).eq(doc), saved).toBe(true)
      expectStable(saved)
    }
  })

  it("keeps the order of 1.2.0 inside a word, where CommonMark cannot open the bold before the span", () => {
    const doc = paragraph(["a", []], ["x", [bold, red]], [" bold", [bold]])
    const saved = 'a<span style="color: red">**x**</span> **bold**\n'
    expect(serialize(doc)).toBe(saved)
    expect(saved).not.toContain("&#x")
    expectStable(saved)
  })

  it("plans only the textblocks with a colour, and gives no facts to a node object in two places with other neighbours", () => {
    const shared = s.text("x", [bold, red])
    const doc = s.node("doc", null, [
      s.node("paragraph", null, [shared, s.text(" bold", [bold])]),
      s.node("paragraph", null, [shared]),
      s.node("paragraph", null, [s.text("plain", [bold])]),
    ])
    const plan = planColorNesting(doc)
    expect(plan.size).toBe(1)
    expect(plan.get(shared)).toBeNull()
    // With no facts, the node keeps the order of Milkdown.
    expect(serialize(doc)).toBe('<span style="color: red">**x**</span> **bold**\n\n<span style="color: red">**x**</span>\n\n**plain**\n')
    const facts = planColorNesting(paragraph(["x", [bold, red, yellow]], [" y", [bold, yellow]], [" z", [bold]]))
    const first = [...facts.values()][0]
    expect(first && marksOutside(first, red).map((mark) => mark.type.name)).toEqual(["strong", "backgroundColor"])
    expect(first && marksOutside(first, yellow).map((mark) => mark.type.name)).toEqual(["strong"])
  })

  it("gives the same Markdown as 1.2.0 for every fixture of Unit 30D", () => {
    for (const markdown of [
      'A <span style="color: blue">blue</span> and <span style="background-color: yellow">yellow</span> word.\n',
      '<span style="color: red"><span style="background-color: yellow">both</span></span>\n',
      '<span style="background-color: green">one <span style="color: red">two</span></span>\n',
      '<span style="color: blue">**bold** and *italic*</span>\n',
      'Before **bold <span style="color: red">x</span> bold** after\n',
      '<span style="color: blue">a</span><span style="color: red">b</span>\n',
    ]) {
      expectStable(markdown)
    }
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

// Unit 32A (user choice "Details tag plus text span", 2026-10-15): the
// background colour of a whole block saves as one span around all the inline
// content of the block, and a toggle saves it on its <details> tag. The
// pipeline is the one of the editor: toggles and colour spans.
describe("the background colour of a whole block in the Markdown (Unit 32A)", () => {
  const both = remark()
    .use(remarkGfm)
    .use(remarkHighlightMark)
    .use(() => (tree) => {
      wrapToggles(tree as unknown as MdNode)
      wrapColorSpans(tree)
    })
    .data("settings", { handlers: { ...handlers, [TOGGLE_MDAST_TYPE]: toggleHandler } as never })
  const parseAll = ParserState.create(colorSchema, both as never)
  const serializeAll = SerializerState.create(colorSchema, both as never)
  const bg = (name: string) => `<span style="background-color: ${name}">`

  // The document after the whole-block command in the block that holds
  // `text`, with the caret in that text.
  function colorBlock(markdown: string, text: string, name: string | null, kind: "background" | "text" = "background"): { doc: PMNode; markdown: string } {
    const doc = parseAll(markdown)
    let at = -1
    doc.descendants((node, pos) => {
      if (at < 0 && node.isTextblock && node.textContent.includes(text)) at = pos + 1 + node.textContent.indexOf(text) + 1
      return at < 0
    })
    let state = EditorState.create({ doc, selection: TextSelection.create(doc, at) })
    setColorCommand(kind, name as never)(state, (tr) => {
      state = state.apply(tr)
    })
    return { doc: state.doc, markdown: serializeAll(state.doc) }
  }

  // The second save and the second parse give the same bytes and the same
  // document.
  function expectStable(result: { doc: PMNode; markdown: string }): void {
    const again = parseAll(result.markdown)
    expect(serializeAll(again)).toBe(result.markdown)
    expect(again.eq(result.doc)).toBe(true)
  }

  it("reads a span around all the text of a paragraph, a heading, a list item, a task item, and a quote as a background mark on all of it", () => {
    const markdown = `${bg("yellow")}para</span>\n\n## ${bg("blue")}head</span>\n\n* ${bg("green")}item</span>\n* [x] ${bg("pink")}done</span>\n\n> ${bg("red")}said</span>\n`
    expect(runs(parseAll(markdown))).toEqual(["para[backgroundColor=yellow]", "head[backgroundColor=blue]", "item[backgroundColor=green]", "done[backgroundColor=pink]", "said[backgroundColor=red]"])
    expect(serializeAll(parseAll(markdown))).toBe(markdown)
  })

  it("writes one span around all the text when the command runs in a paragraph, a heading, a list item, a task item, and a quote", () => {
    for (const [markdown, text, saved] of [
      ["para\n", "para", `${bg("yellow")}para</span>\n`],
      ["## head\n", "head", `## ${bg("yellow")}head</span>\n`],
      ["* one\n* two\n", "one", `* ${bg("yellow")}one</span>\n* two\n`],
      ["* [ ] todo\n", "todo", `* [ ] ${bg("yellow")}todo</span>\n`],
      ["> said\n", "said", `> ${bg("yellow")}said</span>\n`],
    ] as const) {
      const result = colorBlock(markdown, text, "yellow")
      expect(result.markdown, markdown).toBe(saved)
      expectStable(result)
    }
  })

  it("keeps bold, a link, inline code, italic, and a highlight inside the one span", () => {
    const markdown = "plain **bold** [link](https://example.com/page) `code` *it* ==mark== end\n"
    const result = colorBlock(markdown, "plain", "yellow")
    expect(result.markdown).toBe(`${bg("yellow")}plain **bold** [link](https://example.com/page) \`code\` *it* ==mark== end</span>\n`)
    expectStable(result)
    // The text of the block is the same text as before.
    expect(result.doc.textContent).toBe(parseAll(markdown).textContent)
  })

  it("keeps a text colour of part of the block inside the span, and a text colour of the whole block outside it", () => {
    const partial = colorBlock('a <span style="color: red">red</span> b\n', "red", "yellow")
    expect(partial.markdown).toBe(`${bg("yellow")}a <span style="color: red">red</span> b</span>\n`)
    expectStable(partial)
    const whole = colorBlock('<span style="color: red">all</span>\n', "all", "yellow")
    expect(whole.markdown).toBe(`<span style="color: red">${bg("yellow")}all</span></span>\n`)
    expectStable(whole)
    // A text colour with a caret does not change the text, only the stored mark.
    const typed = colorBlock("plain\n", "plain", "red", "text")
    expect(typed.markdown).toBe("plain\n")
  })

  it("replaces a colour of the whole block, replaces a partial span with one span, and Default removes the span", () => {
    expect(colorBlock(`${bg("yellow")}all</span>\n`, "all", "green").markdown).toBe(`${bg("green")}all</span>\n`)
    const partial = colorBlock(`one ${bg("red")}two</span> three\n`, "one", "blue")
    expect(partial.markdown).toBe(`${bg("blue")}one two three</span>\n`)
    expectStable(partial)
    expect(colorBlock(`${bg("yellow")}all</span>\n`, "all", null).markdown).toBe("all\n")
    expect(colorBlock(`one ${bg("red")}two</span> three\n`, "one", null).markdown).toBe("one two three\n")
  })

  it("writes nothing for an empty block, because there is no text to wrap, and the colour waits as a stored mark", () => {
    const empty = EditorState.create({ doc: colorSchema.nodes["doc"]!.create(null, [colorSchema.nodes["paragraph"]!.create()]) })
    let next = empty
    setColorCommand("background", "yellow")(empty, (tr) => {
      next = empty.apply(tr)
    })
    expect(next.doc.eq(empty.doc)).toBe(true)
    expect(next.storedMarks?.map((mark) => mark.type.name)).toEqual(["backgroundColor"])
  })

  it("saves a toggle with a colour on its <details> tag, and the blocks inside keep their own colours on top", () => {
    const markdown = `<details style="background-color: yellow">\n<summary>Plan</summary>\n\n${bg("blue")}body</span>\n\nplain <span style="color: red">red</span>\n\n</details>\n`
    const doc = parseAll(markdown)
    expect(doc.firstChild?.attrs["color"]).toBe("yellow")
    expect(runs(doc)).toEqual(["Plan", "body[backgroundColor=blue]", "plain ", "red[textColor=red]"])
    expect(serializeAll(doc)).toBe(markdown)
    expect(parseAll(serializeAll(doc)).eq(doc)).toBe(true)
  })

  it("saves nested toggles with different colours, and a coloured toggle with a coloured block, as the same bytes after a round trip", () => {
    const markdown =
      `<details style="background-color: gray">\n<summary>Outer</summary>\n\n<details style="background-color: red">\n<summary>Inner</summary>\n\n* ${bg("green")}item</span>\n\n</details>\n\n</details>\n`
    const doc = parseAll(markdown)
    expect(doc.firstChild?.attrs["color"]).toBe("gray")
    expect(doc.firstChild?.child(1).attrs["color"]).toBe("red")
    expect(serializeAll(doc)).toBe(markdown)
    expect(parseAll(serializeAll(doc)).eq(doc)).toBe(true)
  })

  it("colours a toggle with the command in its title, and Default removes the colour from the <details> tag", () => {
    const result = colorBlock("<details>\n<summary>Plan</summary>\n\nbody\n\n</details>\n", "Plan", "purple")
    expect(result.markdown).toBe('<details style="background-color: purple">\n<summary>Plan</summary>\n\nbody\n\n</details>\n')
    expectStable(result)
    expect(colorBlock(result.markdown, "Plan", null).markdown).toBe("<details>\n<summary>Plan</summary>\n\nbody\n\n</details>\n")
  })

  it("gives the same Markdown as 1.2.1 for a page with no block colour", () => {
    const page = "# Title\n\nplain **bold** text\n\n* item\n\n<details>\n<summary>T</summary>\n\nbody\n\n</details>\n"
    expect(serializeAll(parseAll(page))).toBe(page)
  })
})
