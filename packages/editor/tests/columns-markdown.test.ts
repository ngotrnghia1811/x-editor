import { ParserState, SerializerState } from "@milkdown/kit/transformer"
import { remark } from "remark"
import { describe, expect, it } from "vitest"
import { COLUMN_MDAST_TYPE, COLUMNS_MDAST_TYPE, columnsHandler, columnsMarkdown, markerOf, nextMarker, openMarker, wrapColumns } from "../src/columns/columns-markdown"
import { TOGGLE_MDAST_TYPE, toggleHandler, wrapToggles, type MdNode } from "../src/toggle/toggle-markdown"
import { blocksSchema, column, columns, docOf, h, p, shape, toggle, ul, li } from "./blocks-test-schema"

// Unit 36A: the Markdown form of the column layout, hidden HTML comment
// markers (Q-A 24.2), through the real parser and serializer of Milkdown
// and remark, with the transform and the handler of
// `columns/columns-markdown.ts`, the two parts that `columns-schema.ts` adds
// to the editor.

// The rule of `remarkHtmlTransformer` of `@milkdown/preset-commonmark`: an
// HTML block at the top goes into a paragraph. Crepe uses that preset
// before the plugins of x-editor, so it runs first in the editor.
function wrapRootHtml(tree: MdNode): void {
  tree.children = (tree.children ?? []).map((child) => (child.type === "html" ? { type: "paragraph", children: [child] } : child))
}

const processor = remark()
  .use(() => (tree) => {
    wrapRootHtml(tree as unknown as MdNode)
    wrapToggles(tree as unknown as MdNode)
    wrapColumns(tree as unknown as MdNode)
  })
  .data("settings", { handlers: { [TOGGLE_MDAST_TYPE]: toggleHandler, [COLUMNS_MDAST_TYPE]: columnsHandler } as never })

const parse = ParserState.create(blocksSchema, processor as never)
const serialize = SerializerState.create(blocksSchema, processor as never)

const CANONICAL = "<!-- columns -->\n\n## Left\n\nText A\n\n<!-- column 40% -->\n\n## Right\n\nText B\n\n<!-- /columns -->\n"

describe("the markers", () => {
  it("reads the three marker forms, with or without a width and with loose spaces", () => {
    expect(markerOf("<!-- columns -->")).toEqual({ kind: "open", width: null })
    expect(markerOf("<!-- columns 30% -->")).toEqual({ kind: "open", width: 30 })
    expect(markerOf("<!--columns 30%-->")).toEqual({ kind: "open", width: 30 })
    expect(markerOf("<!-- column -->")).toEqual({ kind: "next", width: null })
    expect(markerOf("<!-- column 60% -->")).toEqual({ kind: "next", width: 60 })
    expect(markerOf("<!-- /columns -->")).toEqual({ kind: "close" })
    expect(markerOf("  <!-- /columns -->\n")).toEqual({ kind: "close" })
  })

  it("reads no marker in a width out of 10 to 90, a leading zero, other words, or another case", () => {
    for (const html of [
      "<!-- column 5% -->",
      "<!-- column 91% -->",
      "<!-- column 100% -->",
      "<!-- column 040% -->",
      "<!-- column 40 -->",
      "<!-- column 40 % -->",
      "<!-- column 4.5% -->",
      "<!-- columns left -->",
      "<!-- Columns -->",
      "<!-- /column -->",
      "<!-- columns --> text",
      "<!-- note: columns -->",
      "<div>",
    ]) {
      expect(markerOf(html), html).toBeNull()
    }
  })

  it("writes a width only when it is valid", () => {
    expect(openMarker(null)).toBe("<!-- columns -->")
    expect(openMarker(40)).toBe("<!-- columns 40% -->")
    expect(nextMarker(undefined)).toBe("<!-- column -->")
    expect(nextMarker(5)).toBe("<!-- column -->")
    expect(nextMarker(60)).toBe("<!-- column 60% -->")
  })
})

describe("wrapColumns", () => {
  it("wraps the blocks between the markers in columns, and keeps the widths", () => {
    const tree = processor.parse("<!-- columns 30% -->\n\nA\n\n<!-- column -->\n\nB\n\n<!-- column 20% -->\n\nC\n\n<!-- /columns -->\n\nafter\n") as unknown as MdNode
    wrapColumns(tree)
    const layout = tree.children?.[0]
    expect(layout?.type).toBe(COLUMNS_MDAST_TYPE)
    expect(layout?.children?.map((child) => `${child.type}:${(child as { width?: number }).width ?? "-"}:${child.children?.length}`)).toEqual([
      `${COLUMN_MDAST_TYPE}:30:1`,
      `${COLUMN_MDAST_TYPE}:-:1`,
      `${COLUMN_MDAST_TYPE}:20:1`,
    ])
    expect(tree.children?.map((child) => child.type)).toEqual([COLUMNS_MDAST_TYPE, "paragraph"])
  })

  it("reads an HTML block that a paragraph wraps (Milkdown wraps top-level HTML)", () => {
    const html = (value: string): MdNode => ({ type: "paragraph", children: [{ type: "html", value }] })
    const text = (value: string): MdNode => ({ type: "paragraph", children: [{ type: "text", value }] })
    const tree: MdNode = { type: "root", children: [html("<!-- columns -->"), text("A"), html("<!-- column -->"), text("B"), html("<!-- /columns -->")] }
    wrapColumns(tree)
    expect(tree.children?.map((child) => child.type)).toEqual([COLUMNS_MDAST_TYPE])
  })

  it("keeps every marker as HTML when the count of columns is 1 or 5", () => {
    const one = processor.parse("<!-- columns -->\n\nA\n\n<!-- /columns -->\n") as unknown as MdNode
    wrapColumns(one)
    expect(one.children?.map((child) => child.type)).toEqual(["html", "paragraph", "html"])
    const five = processor.parse("<!-- columns -->\n\nA\n\n<!-- column -->\n\nB\n\n<!-- column -->\n\nC\n\n<!-- column -->\n\nD\n\n<!-- column -->\n\nE\n\n<!-- /columns -->\n") as unknown as MdNode
    wrapColumns(five)
    expect(five.children?.some((child) => child.type === COLUMNS_MDAST_TYPE)).toBe(false)
    expect(five.children?.filter((child) => child.type === "html")).toHaveLength(6)
  })

  it("keeps a marker with no partner as HTML, and still wraps a good layout after it", () => {
    const tree = processor.parse("<!-- column -->\n\nstray\n\n<!-- columns -->\n\nA\n\n<!-- column -->\n\nB\n\n<!-- /columns -->\n\n<!-- /columns -->\n\n<!-- columns -->\n\ntail\n") as unknown as MdNode
    wrapColumns(tree)
    expect(tree.children?.map((child) => child.type)).toEqual(["html", "paragraph", COLUMNS_MDAST_TYPE, "html", "html", "paragraph"])
  })

  it("takes the first close marker, and an open marker in between is content of its column", () => {
    const tree = processor.parse("<!-- columns -->\n\nA\n\n<!-- columns -->\n\nB\n\n<!-- column -->\n\nC\n\n<!-- /columns -->\n\n<!-- /columns -->\n") as unknown as MdNode
    wrapColumns(tree)
    expect(tree.children?.map((child) => child.type)).toEqual([COLUMNS_MDAST_TYPE, "html"])
    const first = tree.children?.[0]?.children?.[0]
    expect(first?.children?.map((child) => child.type)).toEqual(["paragraph", "html", "paragraph"])
  })

  it("forms a layout in the body of a toggle, and no layout in a column, at any depth", () => {
    const inToggle = processor.parse("<details>\n<summary>T</summary>\n\n<!-- columns -->\n\nA\n\n<!-- column -->\n\nB\n\n<!-- /columns -->\n\n</details>\n") as unknown as MdNode
    wrapColumns(inToggle)
    expect(inToggle.children?.[0]?.type).toBe(TOGGLE_MDAST_TYPE)
    expect(inToggle.children?.[0]?.children?.map((child) => child.type)).toEqual([COLUMNS_MDAST_TYPE])

    const deep = processor.parse(
      "<!-- columns -->\n\nA\n\n<details>\n<summary>T</summary>\n\n<!-- columns -->\n\nX\n\n<!-- column -->\n\nY\n\n<!-- /columns -->\n\n</details>\n\n<!-- column -->\n\nB\n\n<!-- /columns -->\n",
    ) as unknown as MdNode
    wrapColumns(deep)
    const outer = deep.children?.[0]
    expect(outer?.type).toBe(COLUMNS_MDAST_TYPE)
    const toggleNode = outer?.children?.[0]?.children?.[1]
    expect(toggleNode?.type).toBe(TOGGLE_MDAST_TYPE)
    expect(toggleNode?.children?.map((child) => child.type)).toEqual(["html", "paragraph", "html", "paragraph", "html"])
  })

  it("gives the same result when the toggle transform runs before or after", () => {
    const text = "<!-- columns -->\n\n<details>\n<summary>T</summary>\n\nin\n\n</details>\n\n<!-- column -->\n\nB\n\n<!-- /columns -->\n"
    const before = processor.parse(text) as unknown as MdNode
    wrapToggles(before)
    wrapColumns(before)
    const after = processor.parse(text) as unknown as MdNode
    wrapColumns(after)
    wrapToggles(after)
    expect(JSON.stringify(after, (key, value: unknown) => (key === "position" ? undefined : value))).toBe(JSON.stringify(before, (key, value: unknown) => (key === "position" ? undefined : value)))
  })
})

describe("the round trip of a column layout", () => {
  it("writes a blank line around every marker, and no width for an equal share", () => {
    const doc = docOf(p("before"), columns(column(null, p("A")), column(null, p("B")), column(null, p("C"))), p("after"))
    expect(serialize(doc)).toBe("before\n\n<!-- columns -->\n\nA\n\n<!-- column -->\n\nB\n\n<!-- column -->\n\nC\n\n<!-- /columns -->\n\nafter\n")
  })

  it("writes the width of each column, the first one in the open marker", () => {
    const doc = docOf(columns(column(40, h(2, "Left"), p("Text A")), column(60, h(2, "Right"), p("Text B"))))
    expect(serialize(doc)).toBe("<!-- columns 40% -->\n\n## Left\n\nText A\n\n<!-- column 60% -->\n\n## Right\n\nText B\n\n<!-- /columns -->\n")
  })

  it("reads the canonical form as a layout, and writes the same text back (text, doc, text)", () => {
    const doc = parse(CANONICAL)
    expect(shape(doc)).toBe("cols[col[h2:Left p:Text A] col40[h2:Right p:Text B]]")
    const once = serialize(doc)
    expect(once).toBe(CANONICAL)
    expect(serialize(parse(once))).toBe(once)
  })

  it("reads a document and writes the same document back (doc, text, doc)", () => {
    const doc = docOf(
      p("before"),
      columns(column(25, h(1, "A"), ul(li(p("one")), li(p("two")))), column(null, p("B")), column(50, toggle("Fold", p("inside")))),
      p("after"),
    )
    expect(parse(serialize(doc)).eq(doc)).toBe(true)
  })

  it("reads the compact form of the brief, with no blank line, and saves the canonical form", () => {
    const compact = "<!-- columns -->\n## Left\nText A\n<!-- column 40% -->\n## Right\nText B\n<!-- /columns -->\n"
    const doc = parse(compact)
    expect(shape(doc)).toBe("cols[col[h2:Left p:Text A] col40[h2:Right p:Text B]]")
    expect(serialize(doc)).toBe(CANONICAL)
  })

  it("keeps a toggle in a column, and a layout in a toggle", () => {
    const text =
      "<details>\n<summary>Outer</summary>\n\n<!-- columns -->\n\n<details>\n<summary>Inner</summary>\n\nbody\n\n</details>\n\n<!-- column -->\n\nB\n\n<!-- /columns -->\n\n</details>\n"
    const doc = parse(text)
    expect(shape(doc)).toBe("toggle[title:Outer cols[col[toggle[title:Inner p:body]] col[p:B]]]")
    expect(serialize(doc)).toBe(text)
  })

  it("writes an empty column as a marker only, and reads it as one empty paragraph", () => {
    const doc = docOf(columns(column(null, p("A")), column(null, p())))
    const text = serialize(doc)
    expect(text).toBe("<!-- columns -->\n\nA\n\n<!-- column -->\n\n<!-- /columns -->\n")
    expect(parse(text).eq(doc)).toBe(true)
  })

  it("saves a marker that is no layout byte for byte", () => {
    for (const text of [
      "<!-- column 5% -->\n\nA\n",
      "A\n\n<!-- columns -->\n\nB\n\n<!-- /columns -->\n",
      "<!-- columns -->\n\nA\n\n<!-- column -->\n\nB\n\n<!-- column 5% -->\n\nC\n\n<!-- /columns -->\n",
    ]) {
      expect(serialize(parse(text)), text).toBe(text)
    }
  })

  it("shows other Markdown tools the blocks one after the other: the markers are comments only", () => {
    const text = serialize(docOf(columns(column(40, p("A")), column(60, p("B")))))
    const visible = text
      .split("\n")
      .filter((line) => line.length > 0 && !/^<!--.*-->$/.test(line))
    expect(visible).toEqual(["A", "B"])
  })
})

describe("columnsMarkdown", () => {
  it("joins the markers and the column texts with blank lines", () => {
    expect(
      columnsMarkdown([
        { width: null, body: "A" },
        { width: 30, body: "" },
      ]),
    ).toBe("<!-- columns -->\n\nA\n\n<!-- column 30% -->\n\n<!-- /columns -->")
  })
})
