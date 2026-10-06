import { ParserState, SerializerState } from "@milkdown/kit/transformer"
import { remark } from "remark"
import { describe, expect, it } from "vitest"
import { escapeSummary, summaryText, toggleHandler, toggleMarkdown, TOGGLE_MDAST_TYPE, wrapToggles, type MdNode } from "../src/toggle/toggle-markdown"
import { blocksSchema, docOf, h, p, shape, toggle, ul, li } from "./blocks-test-schema"

// Unit 28C: the Markdown form of the toggle block, `<details>` with
// `<summary>`, through the real parser and serializer of Milkdown
// (`@milkdown/transformer`) and remark, with the transform and the handler
// of `toggle/toggle-markdown.ts`, the same two parts that
// `toggle/toggle-schema.ts` adds to the editor.

const processor = remark()
  .use(() => (tree) => {
    wrapToggles(tree as unknown as MdNode)
  })
  .data("settings", { handlers: { [TOGGLE_MDAST_TYPE]: toggleHandler } as never })

const parse = ParserState.create(blocksSchema, processor as never)
const serialize = SerializerState.create(blocksSchema, processor as never)

describe("summary text", () => {
  it("reads the plain text of the summary HTML, and writes it back escaped", () => {
    expect(summaryText(" A <b>bold</b>  &amp; &lt;tag&gt; &#65;&#x42; ")).toBe("A bold & <tag> AB")
    expect(escapeSummary("a < b & c > d")).toBe("a &lt; b &amp; c &gt; d")
    expect(summaryText(escapeSummary("x <y> & z"))).toBe("x <y> & z")
  })
})

describe("wrapToggles", () => {
  it("wraps the blocks between <details><summary> and </details>, nested ones too, and leaves a <details> with no end as HTML", () => {
    const tree = processor.parse("<details>\n<summary>Outer</summary>\n\nbody\n\n<details>\n<summary>Inner</summary>\n\ndeep\n\n</details>\n\n</details>\n\n<details>\n<summary>Open end</summary>\n\nrest\n") as unknown as MdNode
    wrapToggles(tree)
    const outer = tree.children?.[0]
    expect(outer?.type).toBe(TOGGLE_MDAST_TYPE)
    expect(outer?.title).toBe("Outer")
    expect(outer?.children?.map((child) => child.type)).toEqual(["paragraph", TOGGLE_MDAST_TYPE])
    expect(tree.children?.slice(1).map((child) => child.type)).toEqual(["html", "paragraph"])
  })

  it("reads an HTML block that a paragraph wraps (Milkdown wraps top-level HTML), and a toggle in one HTML block", () => {
    const tree: MdNode = {
      type: "root",
      children: [
        { type: "paragraph", children: [{ type: "html", value: "<details open>\n<summary>T</summary>" }] },
        { type: "paragraph", children: [{ type: "text", value: "body" }] },
        { type: "paragraph", children: [{ type: "html", value: "</details>" }] },
        { type: "html", value: "<details>\n<summary>Empty</summary>\n</details>" },
      ],
    }
    wrapToggles(tree)
    expect(tree.children?.map((child) => `${child.type}:${child.title ?? ""}:${child.children?.length ?? 0}`)).toEqual([`${TOGGLE_MDAST_TYPE}:T:1`, `${TOGGLE_MDAST_TYPE}:Empty:0`])
  })
})

describe("the round trip of a toggle block", () => {
  it("exports the form <details>, <summary>, a blank line, the body, a blank line, </details>", () => {
    const doc = docOf(p("before"), toggle("Title & more", p("body one"), ul(li(p("item")))), p("after"))
    expect(serialize(doc)).toBe("before\n\n<details>\n<summary>Title &amp; more</summary>\n\nbody one\n\n* item\n\n</details>\n\nafter\n")
  })

  it("imports that form as a toggle block, and the text stays the same after a second round", () => {
    const markdown = "# Head\n\n<details>\n<summary>Title</summary>\n\nbody one\n\n<details>\n<summary>Nested</summary>\n\ndeep\n\n</details>\n\n</details>\n\nafter\n"
    const doc = parse(markdown)
    expect(shape(doc)).toBe("h1:Head toggle[title:Title p:body one toggle[title:Nested p:deep]] p:after")
    const once = serialize(doc)
    expect(once).toBe(markdown)
    expect(serialize(parse(once))).toBe(once)
  })

  it("keeps an empty body as an empty paragraph, and writes no blank body", () => {
    const empty = docOf(toggle(""), p("x"))
    const text = serialize(empty)
    expect(text).toBe("<details>\n<summary></summary>\n\n</details>\n\nx\n")
    expect(shape(parse(text))).toBe("toggle[title: p:] p:x")
    expect(toggleMarkdown("T", "")).toBe("<details>\n<summary>T</summary>\n\n</details>")
  })

  it("keeps a toggle inside a list item", () => {
    const doc = docOf(ul(li(p("item"), toggle("In list", p("inner")))))
    const text = serialize(doc)
    expect(shape(parse(text))).toBe(shape(doc))
    expect(serialize(parse(text))).toBe(text)
  })

  it("leaves a heading untouched next to a toggle", () => {
    expect(serialize(docOf(h(2, "Two"), toggle("T", p("b"))))).toBe("## Two\n\n<details>\n<summary>T</summary>\n\nb\n\n</details>\n")
  })
})
