import { ParserState, SerializerState } from "@milkdown/kit/transformer"
import { remark } from "remark"
import { describe, expect, it } from "vitest"
import { detailsColor, escapeSummary, summaryText, toggleHandler, toggleMarkdown, TOGGLE_MDAST_TYPE, wrapToggles, type MdNode } from "../src/toggle/toggle-markdown"
import { blocksSchema, coloredToggle, docOf, h, p, shape, toggle, ul, li } from "./blocks-test-schema"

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

// Unit 32A (user choice "Details tag plus text span", 2026-10-15): a toggle
// with a background colour saves as
// `<details style="background-color: yellow">`.
describe("the colour of a toggle block", () => {
  const colors = (doc: ReturnType<typeof parse>): string[] => {
    const result: string[] = []
    doc.descendants((node) => {
      if (node.type.name === "toggle_block") result.push(`${node.firstChild?.textContent ?? ""}=${String(node.attrs["color"])}`)
      return true
    })
    return result
  }

  it("writes the colour on the <details> tag, with the summary, a blank line, the body, and </details>", () => {
    const doc = docOf(p("before"), coloredToggle("yellow", "Plan", p("body")), p("after"))
    expect(serialize(doc)).toBe('before\n\n<details style="background-color: yellow">\n<summary>Plan</summary>\n\nbody\n\n</details>\n\nafter\n')
    expect(toggleMarkdown("T", "", "blue")).toBe('<details style="background-color: blue">\n<summary>T</summary>\n\n</details>')
    expect(toggleMarkdown("T", "x", null)).toBe("<details>\n<summary>T</summary>\n\nx\n\n</details>")
  })

  it("reads that form back as a toggle with the colour, and the second save gives the same bytes", () => {
    const markdown = '<details style="background-color: green">\n<summary>Plan</summary>\n\nbody one\n\n* item\n\n</details>\n'
    const doc = parse(markdown)
    expect(colors(doc)).toEqual(["Plan=green"])
    expect(shape(doc)).toBe("toggle[title:Plan p:body one bullet_list[list_item[p:item]]]")
    expect(serialize(doc)).toBe(markdown)
    expect(serialize(parse(serialize(doc)))).toBe(markdown)
  })

  it("keeps an empty body and a colour together", () => {
    const markdown = '<details style="background-color: pink">\n<summary>Empty</summary>\n\n</details>\n'
    const doc = parse(markdown)
    expect(shape(doc)).toBe("toggle[title:Empty p:]")
    expect(colors(doc)).toEqual(["Empty=pink"])
    expect(serialize(doc)).toBe(markdown)
  })

  it("reads and writes every one of the 9 names", () => {
    for (const name of ["gray", "brown", "orange", "yellow", "green", "blue", "purple", "pink", "red"]) {
      const markdown = `<details style="background-color: ${name}">\n<summary>T</summary>\n\nb\n\n</details>\n`
      expect(colors(parse(markdown)), name).toEqual([`T=${name}`])
      expect(serialize(parse(markdown)), name).toBe(markdown)
    }
  })

  it("keeps nested toggles with different colours, and one with no colour", () => {
    const markdown =
      '<details style="background-color: gray">\n<summary>Outer</summary>\n\nbody\n\n<details style="background-color: red">\n<summary>Inner red</summary>\n\ndeep\n\n</details>\n\n<details>\n<summary>Inner plain</summary>\n\nplain\n\n</details>\n\n</details>\n'
    const doc = parse(markdown)
    expect(colors(doc)).toEqual(["Outer=gray", "Inner red=red", "Inner plain=null"])
    expect(serialize(doc)).toBe(markdown)
    expect(serialize(parse(serialize(doc)))).toBe(markdown)
  })

  it("writes the one form for a tag with other spaces or a semicolon", () => {
    const doc = parse('<details  style = "background-color:red;">\n<summary>T</summary>\n\nb\n\n</details>\n')
    expect(colors(doc)).toEqual(["T=red"])
    expect(serialize(doc)).toBe('<details style="background-color: red">\n<summary>T</summary>\n\nb\n\n</details>\n')
  })

  it("reads a colour on a toggle in one HTML block, and a toggle with a colour in a list item", () => {
    expect(colors(parse('<details style="background-color: blue">\n<summary>Empty</summary>\n</details>\n'))).toEqual(["Empty=blue"])
    const doc = docOf(ul(li(p("item"), coloredToggle("orange", "In list", p("inner")))))
    expect(colors(parse(serialize(doc)))).toEqual(["In list=orange"])
    expect(serialize(parse(serialize(doc)))).toBe(serialize(doc))
  })

  it("loads an old <details> with no style as a toggle with no colour, and writes the same bytes", () => {
    const markdown = "<details>\n<summary>Old</summary>\n\nbody\n\n</details>\n"
    expect(colors(parse(markdown))).toEqual(["Old=null"])
    expect(serialize(parse(markdown))).toBe(markdown)
  })

  it("loads a <details> with another attribute or style as a toggle with no colour, as before Unit 32A, and writes a plain <details>", () => {
    for (const tag of [
      "<details open>",
      '<details style="background-color: #fff6a8">',
      '<details style="background-color: teal">',
      '<details style="background-color: Yellow">',
      '<details style="color: blue">',
      '<details style="background-color: yellow; color: red">',
      '<details class="note" style="background-color: yellow">',
      '<details style="background-color: yellow" open>',
      "<details style='background-color: yellow'>",
      '<details style="border: 1px solid red">',
      '<details style="">',
    ]) {
      const markdown = `${tag}\n<summary>T</summary>\n\nbody\n\n</details>\n`
      const doc = parse(markdown)
      expect(colors(doc), tag).toEqual(["T=null"])
      expect(shape(doc), tag).toBe("toggle[title:T p:body]")
      expect(serialize(doc), tag).toBe("<details>\n<summary>T</summary>\n\nbody\n\n</details>\n")
    }
  })

  it("reads the colour of a start tag by itself", () => {
    expect(detailsColor('<details style="background-color: yellow">')).toBe("yellow")
    expect(detailsColor('<details style="background-color: yellow">\n<summary>T</summary>')).toBe("yellow")
    expect(detailsColor("<details>")).toBeNull()
    expect(detailsColor('<details style="background-color: lime">')).toBeNull()
    expect(detailsColor('<span style="background-color: yellow">')).toBeNull()
  })

  it("wraps a toggle with a colour and keeps the colour in the node of the syntax tree", () => {
    const tree = processor.parse('<details style="background-color: red">\n<summary>T</summary>\n\nbody\n\n</details>\n') as unknown as MdNode
    wrapToggles(tree)
    expect(tree.children?.[0]?.color).toBe("red")
    const plain = processor.parse("<details>\n<summary>T</summary>\n\nbody\n\n</details>\n") as unknown as MdNode
    wrapToggles(plain)
    expect(plain.children?.[0]).not.toHaveProperty("color")
  })
})
