import type { Node as PMNode } from "@milkdown/kit/prose/model"
import { describe, expect, it } from "vitest"
import { countBlocks, docPointToPos, docPointsOf, offsetInText, PLACE_MARKERS, snapToTextEdge, textBeforePositions, type DocPoint } from "../src/view-mode/caret-map"
import { caretSchema, parseBody, serializeBody } from "./caret-test-schema"

// Unit 32B: the map between a place in the editor and a place in the Markdown
// source, through the real parser and serializer of Milkdown and remark (no
// DOM, no editor). Each case is a round trip: a position of the document to
// an offset in the source and back, and an offset of the source to a position
// of the document.

const withPrefix = (prefix: string) => (doc: PMNode) => prefix + serializeBody(doc)

// The position in `doc` after `after` characters of the first text node that
// holds `needle`.
function textPos(doc: PMNode, needle: string, after: number = needle.length): number {
  let found = -1
  doc.descendants((node, pos) => {
    if (found < 0 && node.isText && node.text?.includes(needle)) found = pos + (node.text.indexOf(needle) + after)
    return found < 0
  })
  if (found < 0) throw new Error(`no text ${JSON.stringify(needle)} in the document`)
  return found
}

interface Trip {
  doc: PMNode
  text: string
  pos: number
  offset: number
  back: number
}

// The position of `needle` to the source and back to the document.
function trip(body: string, needle: string, after: number = needle.length, prefix = ""): Trip {
  const doc = parseBody(body)
  const serialize = withPrefix(prefix)
  const text = serialize(doc)
  const pos = textPos(doc, needle, after)
  const before = textBeforePositions(doc, [pos], serialize)[0]
  if (before === null || before === undefined) throw new Error("the place has no text in the source")
  const offset = offsetInText(before, text)
  const point = docPointsOf(text, [offset], parseBody)[0]
  if (!point) throw new Error("the offset has no point in the document")
  return { doc, text, pos, offset, back: docPointToPos(doc, point) }
}

// The text of the textblock around a position of the document.
const blockText = (doc: PMNode, pos: number): string => doc.resolve(pos).parent.textContent

describe("the place of a caret in the source and back (unit 32B)", () => {
  it("keeps a place in a paragraph", () => {
    const result = trip("First paragraph.\n\nSecond paragraph here.\n\nThird.", "paragraph here", 4)
    expect(result.text.slice(0, result.offset).endsWith("Second para")).toBe(true)
    expect(result.back).toBe(result.pos)
  })

  it("keeps a place in a heading, behind the heading mark", () => {
    const result = trip("# Top\n\n## Section title\n\nBody.", "Section title", 7)
    expect(result.text.slice(0, result.offset)).toBe("# Top\n\n## Section")
    expect(result.back).toBe(result.pos)
  })

  it("keeps a place in a tight list and in a loose list", () => {
    const tight = trip("- one\n- two\n- three", "two", 2)
    expect(tight.text.slice(0, tight.offset).endsWith("* tw")).toBe(true)
    expect(tight.back).toBe(tight.pos)
    const loose = trip("- one\n\n- two\n\n- three", "three", 3)
    expect(loose.text.slice(0, loose.offset).endsWith("thr")).toBe(true)
    expect(loose.back).toBe(loose.pos)
  })

  it("keeps a place in a task item and a nested list", () => {
    const task = trip("- [ ] task a\n- [x] task b\n", "task b", 4)
    expect(task.text.slice(0, task.offset).endsWith("[x] task")).toBe(true)
    expect(task.back).toBe(task.pos)
    const nested = trip("- parent\n  - child item\n- other", "child item", 5)
    expect(nested.text.slice(0, nested.offset).endsWith("child")).toBe(true)
    expect(nested.back).toBe(nested.pos)
  })

  it("keeps a place in a quote", () => {
    const result = trip("> quoted words\n\nafter", "quoted words", 6)
    expect(result.text.slice(0, result.offset).endsWith("> quoted")).toBe(true)
    expect(result.back).toBe(result.pos)
  })

  it("keeps a place in a table cell", () => {
    const body = "| A | B |\n| --- | --- |\n| cell c | cell d |"
    const header = trip(body, "B", 1)
    expect(header.text.slice(0, header.offset).endsWith("B")).toBe(true)
    expect(header.back).toBe(header.pos)
    const cell = trip(body, "cell d", 4)
    expect(cell.text.slice(0, cell.offset).endsWith("cell")).toBe(true)
    expect(cell.back).toBe(cell.pos)
  })

  it("puts a place in the delimiter row of a table on a text edge of the table", () => {
    const body = "intro\n\n| A | B |\n| --- | --- |\n| c | d |\n\noutro"
    const doc = parseBody(body)
    const text = serializeBody(doc)
    const delimiter = text.indexOf("\n", text.indexOf("| A")) + 4
    const point = docPointsOf(text, [delimiter], parseBody)[0]
    expect(point).not.toBeNull()
    const pos = docPointToPos(doc, point as DocPoint)
    expect(doc.resolve(pos).parent.type.name).toBe("table_cell")
    expect(doc.resolve(pos).parent.textContent.length).toBeLessThanOrEqual(1)
  })

  it("keeps a place in the title of a toggle and in its body", () => {
    const body = "before\n\n<details>\n<summary>Toggle title &amp; more</summary>\n\nbody words here\n\n</details>\n\nafter"
    const title = trip(body, "Toggle title & more", 8)
    expect(title.text.slice(0, title.offset).endsWith("<summary>Toggle t")).toBe(true)
    expect(title.back).toBe(title.pos)
    const inside = trip(body, "body words here", 6)
    expect(inside.text.slice(0, inside.offset).endsWith("body w")).toBe(true)
    expect(inside.back).toBe(inside.pos)
  })

  it("keeps a place in a toggle inside a toggle", () => {
    const body = "<details>\n<summary>Outer</summary>\n\nouter body\n\n<details>\n<summary>Inner</summary>\n\ninner body\n\n</details>\n\n</details>"
    const result = trip(body, "inner body", 5)
    expect(result.text.slice(0, result.offset).endsWith("inner")).toBe(true)
    expect(result.back).toBe(result.pos)
  })

  it("keeps a place in coloured text, inside the span and after it", () => {
    const body = 'plain <span style="color: red">red words</span> after the span'
    const inside = trip(body, "red words", 3)
    expect(inside.text.slice(0, inside.offset).endsWith('<span style="color: red">red')).toBe(true)
    expect(inside.back).toBe(inside.pos)
    const after = trip(body, " after the span", 6)
    expect(after.back).toBe(after.pos)
  })

  it("puts an offset inside an HTML tag behind an opening tag and before a closing tag", () => {
    const body = 'plain <span style="color: red">red words</span> after'
    const doc = parseBody(body)
    const text = serializeBody(doc)
    const tagStart = text.indexOf("<span")
    const tagEnd = text.indexOf(">", tagStart) + 1
    const insideOpen = tagStart + 10
    const textStart = textPos(doc, "red words", 0)
    // An offset in the open tag goes behind the tag, to the start of the text.
    const nearEnd = tagEnd - 3
    expect(snapToTextEdge(text, nearEnd)).toBe(tagEnd)
    expect(docPointToPos(doc, docPointsOf(text, [nearEnd], parseBody)[0] as DocPoint)).toBe(textStart)
    // An offset near the start of the opening tag goes behind the tag too.
    expect(snapToTextEdge(text, tagStart + 2)).toBe(tagEnd)
    expect(snapToTextEdge(text, insideOpen)).toBe(tagEnd)
    // Inside the closing tag, the text edge is the end of the red words.
    const closeStart = text.indexOf("</span>")
    expect(snapToTextEdge(text, closeStart + 3)).toBe(closeStart)
    expect(docPointToPos(doc, docPointsOf(text, [closeStart + 3], parseBody)[0] as DocPoint)).toBe(textPos(doc, "red words"))
  })

  it("keeps a place in a line of a code block, with its text as it stands", () => {
    const body = "```js\nconst a = 1;\n# not a heading\nlet b = 2;\n```\n\nafter"
    const result = trip(body, "let b = 2;", 4)
    expect(result.text.slice(0, result.offset).endsWith("let ")).toBe(true)
    expect(result.back).toBe(result.pos)
    // A comment line that looks like a heading mark: the caret at the start of the line stays there.
    const doc = parseBody(body)
    const text = serializeBody(doc)
    const lineStart = text.indexOf("# not a heading")
    const point = docPointsOf(text, [lineStart], parseBody)[0] as DocPoint
    expect(docPointToPos(doc, point)).toBe(textPos(doc, "# not a heading", 0))
  })

  it("puts a place on the fence lines into the code", () => {
    const body = "before\n\n```js\nfirst line\nlast line\n```\n\nafter"
    const doc = parseBody(body)
    const text = serializeBody(doc)
    const open = text.indexOf("```js") + 2
    const close = text.lastIndexOf("```") + 1
    expect(docPointToPos(doc, docPointsOf(text, [open], parseBody)[0] as DocPoint)).toBe(textPos(doc, "first line", 0))
    expect(docPointToPos(doc, docPointsOf(text, [close], parseBody)[0] as DocPoint)).toBe(textPos(doc, "last line"))
  })

  it("puts a place in the marks at the start of a line behind the marks", () => {
    const doc = parseBody("- bullet item\n\n### heading line")
    const text = serializeBody(doc)
    const bullet = docPointsOf(text, [text.indexOf("- bullet")], parseBody)[0] as DocPoint
    expect(docPointToPos(doc, bullet)).toBe(textPos(doc, "bullet item", 0))
    const heading = docPointsOf(text, [text.indexOf("### heading") + 1], parseBody)[0] as DocPoint
    expect(docPointToPos(doc, heading)).toBe(textPos(doc, "heading line", 0))
  })

  it("clamps a place in the front matter to the start of the document, and counts the front matter in the offset", () => {
    const prefix = "---\ntheme: nord\ntitle: A: B\n---\n\n"
    const doc = parseBody("Body text.\n\nMore body.")
    const serialize = withPrefix(prefix)
    const text = serialize(doc)
    for (const offset of [0, 7, prefix.length - 2]) {
      const point = docPointsOf(text, [offset], parseBody)[0] as DocPoint
      expect(docPointToPos(doc, point)).toBe(textPos(doc, "Body text.", 0))
    }
    const result = trip("Body text.\n\nMore body.", "More body.", 4, prefix)
    expect(result.offset).toBe(prefix.length + "Body text.\n\nMore".length)
    expect(result.back).toBe(result.pos)
  })

  it("gives a place on an empty line of the source the start of the next block", () => {
    const doc = parseBody("first block\n\nsecond block")
    const text = serializeBody(doc)
    const blank = text.indexOf("\n\n") + 1
    const point = docPointsOf(text, [blank], parseBody)[0] as DocPoint
    expect(blockText(doc, docPointToPos(doc, point))).toBe("second block")
  })

  it("does not count an empty paragraph that only the editor has", () => {
    // The editor has an empty paragraph between the two blocks, and the source does not show it.
    const para = caretSchema.nodes["paragraph"]!
    const doc = caretSchema.nodes["doc"]!.create(null, [
      para.create(null, caretSchema.text("alpha text")),
      para.create(),
      para.create(null, caretSchema.text("beta text")),
    ])
    const serialize = withPrefix("")
    const text = serialize(doc)
    expect(text).not.toContain("\uE000")
    const pos = textPos(doc, "beta text", 4)
    const before = textBeforePositions(doc, [pos], serialize)[0] as string
    const offset = offsetInText(before, text)
    expect(text.slice(0, offset).endsWith("beta")).toBe(true)
    const point = docPointsOf(text, [offset], parseBody)[0] as DocPoint
    expect(point.block).toBe(1)
    expect(docPointToPos(doc, point)).toBe(pos)
    // A caret in the empty paragraph gives a place between the blocks.
    const emptyPos = doc.child(0).nodeSize + 1
    const emptyBefore = textBeforePositions(doc, [emptyPos], serialize)[0] as string
    expect(emptyBefore.startsWith("alpha text")).toBe(true)
    expect(emptyBefore.length).toBeLessThanOrEqual(text.indexOf("beta text"))
  })

  it("maps a selection: two places and a third place for the scroll in one parse", () => {
    const doc = parseBody("one two three\n\nfour five six\n\nseven eight nine")
    const serialize = withPrefix("")
    const text = serialize(doc)
    const positions = [textPos(doc, "five", 2), textPos(doc, "one", 1), textPos(doc, "eight", 5)]
    const befores = textBeforePositions(doc, positions, serialize)
    const offsets = befores.map((before) => offsetInText(before as string, text))
    expect(text.slice(0, offsets[0]).endsWith("fi")).toBe(true)
    expect(text.slice(0, offsets[1]).endsWith("o")).toBe(true)
    expect(text.slice(0, offsets[2]).endsWith("eight")).toBe(true)
    const points = docPointsOf(text, offsets, parseBody)
    expect(points.map((point) => docPointToPos(doc, point as DocPoint))).toEqual(positions)
  })

  it("retries at the end of the line when the marker is lost in an address", () => {
    const body = "see [the page](https://example.com/some/path) for more\n\nnext"
    const doc = parseBody(body)
    const text = serializeBody(doc)
    const inUrl = text.indexOf("example.com") + 4
    const point = docPointsOf(text, [inUrl], parseBody)[0]
    expect(point).not.toBeNull()
    expect(blockText(doc, docPointToPos(doc, point as DocPoint))).toBe("see the page for more")
  })

  it("falls back to the block with the same ratio when the parser loses the marker", () => {
    const doc = parseBody("one\n\ntwo\n\nthree\n\nfour")
    const text = serializeBody(doc)
    const stub = () => doc
    const at = (offset: number) => docPointsOf(text, [offset], stub)[0] as DocPoint
    expect(at(0)).toEqual({ block: 0, inner: 0 })
    expect(at(text.length)).toEqual({ block: 3, inner: 0 })
    expect(blockText(doc, docPointToPos(doc, at(Math.floor(text.length * 0.55))))).toBe("three")
  })

  it("gives null when the parser throws, and null when the document has no text", () => {
    const doc = parseBody("one")
    const text = serializeBody(doc)
    expect(
      docPointsOf(text, [1], () => {
        throw new Error("no parse")
      }),
    ).toEqual([null])
    const emptyDoc = caretSchema.nodes["doc"]!.create(null, [caretSchema.nodes["code_block"]!.create(), caretSchema.nodes["paragraph"]!.create()])
    expect(textBeforePositions(emptyDoc, [1], withPrefix(""))[0]).not.toBeUndefined()
    expect(textBeforePositions(doc, [1, 2, 3, 4], withPrefix("")).every((entry) => entry === null)).toBe(true)
  })

  it("refuses a text that holds a marker character already", () => {
    const own = PLACE_MARKERS[0]
    const doc = parseBody(`own ${own} marker`)
    expect(textBeforePositions(doc, [2], withPrefix(""))).toEqual([null])
    expect(docPointsOf(`own ${own} marker`, [2], parseBody)).toEqual([null])
  })

  it("aligns the offset when the standard form leaves out a trailing space", () => {
    expect(offsetInText("hello ", "hello ")).toBe(6)
    expect(offsetInText("hello ", "hello\n\nnext")).toBe(5)
    expect(offsetInText("abc", "abcdef")).toBe(3)
    expect(offsetInText("", "x")).toBe(0)
  })

  it("clamps a point past the end to the end of the document, and a block that is too short to its end", () => {
    const doc = parseBody("one\n\ntwo")
    const end = docPointToPos(doc, { block: 9, inner: 0 })
    expect(doc.resolve(end).parent.textContent).toBe("two")
    const clamped = docPointToPos(doc, { block: 0, inner: 99 })
    expect(blockText(doc, clamped)).toBe("one")
  })

  it("puts a place on the tag lines of a toggle into the text of the toggle", () => {
    const body = "before\n\n<details>\n<summary>Toggle title</summary>\n\nbody words here\n\n</details>\n\nafter"
    const doc = parseBody(body)
    const text = serializeBody(doc)
    const point = (offset: number): DocPoint => docPointsOf(text, [offset], parseBody, countBlocks(doc))[0] as DocPoint
    // Inside <details>: the start of the title.
    expect(docPointToPos(doc, point(text.indexOf("<details>") + 3))).toBe(textPos(doc, "Toggle title", 0))
    // The start of the <details> line: the start of the title too.
    expect(docPointToPos(doc, point(text.indexOf("<details>")))).toBe(textPos(doc, "Toggle title", 0))
    // Inside <summary>: the start of the title.
    expect(docPointToPos(doc, point(text.indexOf("<summary>") + 4))).toBe(textPos(doc, "Toggle title", 0))
    // Inside </summary>: the end of the title.
    expect(docPointToPos(doc, point(text.indexOf("</summary>") + 4))).toBe(textPos(doc, "Toggle title"))
    // Inside </details>: the end of the body.
    expect(docPointToPos(doc, point(text.indexOf("</details>") + 3))).toBe(textPos(doc, "body words here"))
  })

  it("keeps a place in a heading title and puts the tag lines inside the heading text (unit 38J)", () => {
    const body = "before\n\n<details>\n<summary><h2>Results here</h2></summary>\n\nbody words here\n\n</details>\n\nafter"
    const result = trip(body, "Results here", 7)
    expect(result.text.slice(0, result.offset).endsWith("<summary><h2>Results")).toBe(true)
    expect(result.back).toBe(result.pos)
    const doc = parseBody(body)
    const text = serializeBody(doc)
    const point = (offset: number): DocPoint => docPointsOf(text, [offset], parseBody, countBlocks(doc))[0] as DocPoint
    // The <details> line and the <summary> tag: the start of the title text, behind the <h2> tag.
    expect(docPointToPos(doc, point(text.indexOf("<details>") + 3))).toBe(textPos(doc, "Results here", 0))
    expect(docPointToPos(doc, point(text.indexOf("<summary>") + 4))).toBe(textPos(doc, "Results here", 0))
    // The </summary> tag: the end of the title text.
    expect(docPointToPos(doc, point(text.indexOf("</summary>") + 4))).toBe(textPos(doc, "Results here"))
  })

  it("puts a place on the marker lines of a column layout into the text (unit 36A)", () => {
    const text = "before\n\n<!-- columns -->\n\n## Left\n\nText A\n\n<!-- column 40% -->\n\nText B\n\n<!-- /columns -->\n\nafter"
    const at = (needle: string, shift = 0): number => text.indexOf(needle) + shift
    // The opening marker: the text of the first block, behind the "## " of the heading.
    expect(snapToTextEdge(text, at("<!-- columns -->", 4))).toBe(at("Left"))
    expect(snapToTextEdge(text, at("<!-- columns -->"))).toBe(at("Left"))
    // A next-column marker with a width: the start of the next text.
    expect(snapToTextEdge(text, at("<!-- column 40% -->", 6))).toBe(at("Text B"))
    // The closing marker: the end of the text above.
    expect(snapToTextEdge(text, at("<!-- /columns -->", 5))).toBe(at("Text B", "Text B".length))
    // A line that only looks like a marker (5% is no valid width) takes the rule of any HTML tag:
    // behind the tag, not at the next text.
    const other = "one\n\n<!-- columns 5% -->\n\ntwo"
    expect(snapToTextEdge(other, other.indexOf("5%"))).toBe(other.indexOf("-->") + 3)
    // A marker in a code fence is code.
    const fenced = "```\n<!-- columns -->\n```"
    expect(snapToTextEdge(fenced, fenced.indexOf("columns"))).toBe(fenced.indexOf("columns"))
  })

  it("does not use a try that changed the number of blocks, and falls back to the ratio", () => {
    const doc = parseBody("one\n\ntwo\n\nthree\n\nfour")
    const other = parseBody("one\n\ntwo")
    const text = serializeBody(doc)
    // The parser reads the marked text as 2 blocks, while the document has 4.
    const points = docPointsOf(text, [text.length - 1], () => other, countBlocks(doc))
    expect(points[0]).toEqual({ block: 1, inner: 0 })
    // With the right number of blocks the same try counts.
    const right = docPointsOf(text, [text.indexOf("two")], parseBody, countBlocks(doc))[0]
    expect(right).toEqual(docPointsOf(text, [text.indexOf("two")], parseBody)[0])
    expect(right).toEqual({ block: 1, inner: 1 })
  })
})
