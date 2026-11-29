import { ParserState, SerializerState } from "@milkdown/kit/transformer"
import { remark } from "remark"
import { describe, expect, it } from "vitest"
import { detailsColor, escapeSummary, summaryHeading, summaryText, toggleHandler, toggleMarkdown, TOGGLE_MDAST_TYPE, wrapToggles, type MdNode } from "../src/toggle/toggle-markdown"
import { blocksSchema, coloredToggle, docOf, h, headingToggle, p, shape, toggle, ul, li } from "./blocks-test-schema"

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

// Unit 38J (Q-A 38.4 "Heading inside summary"): a toggle title with a heading
// level saves as `<summary><h2>Results</h2></summary>`. A plain title keeps
// the bytes of before.
describe("the heading level of a toggle title", () => {
  const levels = (doc: ReturnType<typeof parse>): string[] => {
    const result: string[] = []
    doc.descendants((node) => {
      if (node.type.name === "toggle_title") result.push(`${node.textContent}=${String(node.attrs["level"])}`)
      return true
    })
    return result
  }

  it("reads the heading of a summary, with the level 1 to 6 and the plain text", () => {
    expect(summaryHeading("<h2>Results</h2>")).toEqual({ level: 2, text: "Results" })
    expect(summaryHeading("  <h6>Six &amp; more</h6>\n")).toEqual({ level: 6, text: "Six & more" })
    expect(summaryHeading("<h1></h1>")).toEqual({ level: 1, text: "" })
  })

  it("reads no level from any other summary HTML", () => {
    for (const html of ["Plain", "<h2 id='x'>T</h2>", "<h2><b>T</b></h2>", "<h2>T</h3>", "<h7>T</h7>", "<h0>T</h0>", "<h2>A</h2> tail", "<span>T</span>", "<h2>A</h2><h2>B</h2>"]) {
      expect(summaryHeading(html), html).toBeNull()
    }
  })

  it("writes the heading inside the summary, and the same bytes as before for level 0", () => {
    expect(toggleMarkdown("Results", "", null, 2)).toBe("<details>\n<summary><h2>Results</h2></summary>\n\n</details>")
    expect(toggleMarkdown("Results", "body", "red", 1)).toBe('<details style="background-color: red">\n<summary><h1>Results</h1></summary>\n\nbody\n\n</details>')
    expect(toggleMarkdown("Results", "", null, 0)).toBe(toggleMarkdown("Results", ""))
    expect(toggleMarkdown("Results", "", null, 7)).toBe(toggleMarkdown("Results", ""))
    expect(toggleMarkdown("a < b & c", "", null, 3)).toBe("<details>\n<summary><h3>a &lt; b &amp; c</h3></summary>\n\n</details>")
  })

  it("saves a heading title as <summary><h2>, and reads it back with the level", () => {
    const doc = docOf(p("before"), headingToggle(2, "Results", p("body one")), p("after"))
    const markdown = "before\n\n<details>\n<summary><h2>Results</h2></summary>\n\nbody one\n\n</details>\n\nafter\n"
    expect(serialize(doc)).toBe(markdown)
    const back = parse(markdown)
    expect(shape(back)).toBe("p:before toggle[title2:Results p:body one] p:after")
    expect(levels(back)).toEqual(["Results=2"])
    expect(back.eq(doc)).toBe(true)
  })

  it("keeps the round trip in both directions for the 6 levels, with a colour and a nested toggle", () => {
    for (let level = 1; level <= 6; level += 1) {
      const markdown = `<details>\n<summary><h${level}>T${level}</h${level}></summary>\n\nb\n\n</details>\n`
      const doc = parse(markdown)
      expect(levels(doc), `level ${level}`).toEqual([`T${level}=${level}`])
      expect(serialize(doc), `level ${level}`).toBe(markdown)
      expect(parse(serialize(doc)).eq(doc), `level ${level}`).toBe(true)
    }
    const nested =
      '<details style="background-color: red">\n<summary><h1>Outer</h1></summary>\n\nbody\n\n<details>\n<summary><h3>Inner</h3></summary>\n\ndeep\n\n</details>\n\n<details>\n<summary>Inner plain</summary>\n\nplain\n\n</details>\n\n</details>\n'
    const doc = parse(nested)
    expect(levels(doc)).toEqual(["Outer=1", "Inner=3", "Inner plain=0"])
    expect(serialize(doc)).toBe(nested)
    expect(parse(serialize(doc)).eq(doc)).toBe(true)
  })

  it("keeps a heading title with no text, and a title with special characters", () => {
    const empty = "<details>\n<summary><h4></h4></summary>\n\n</details>\n"
    expect(levels(parse(empty))).toEqual(["=4"])
    expect(serialize(parse(empty))).toBe(empty)
    const doc = docOf(headingToggle(3, "a < b & c > d", p("x")))
    expect(parse(serialize(doc)).eq(doc)).toBe(true)
    expect(levels(parse(serialize(doc)))).toEqual(["a < b & c > d=3"])
  })

  it("loads a summary with other HTML as a plain title, as before, and writes the plain form", () => {
    const cases: Record<string, string> = {
      "<h2 id='x'>T</h2>": "T",
      "<h2><b>T</b></h2>": "T",
      "<h2>T</h3>": "T",
      "<h2>A</h2> tail": "A tail",
      "<span>T</span>": "T",
    }
    for (const [html, title] of Object.entries(cases)) {
      const doc = parse(`<details>\n<summary>${html}</summary>\n\nbody\n\n</details>\n`)
      expect(levels(doc), html).toEqual([`${title}=0`])
      expect(serialize(doc), html).toBe(`<details>\n<summary>${title}</summary>\n\nbody\n\n</details>\n`)
    }
  })

  it("keeps a heading title in one HTML block, and in a list item", () => {
    expect(levels(parse("<details>\n<summary><h2>Empty</h2></summary>\n</details>\n"))).toEqual(["Empty=2"])
    const doc = docOf(ul(li(p("item"), headingToggle(2, "In list", p("inner")))))
    expect(parse(serialize(doc)).eq(doc)).toBe(true)
    expect(serialize(parse(serialize(doc)))).toBe(serialize(doc))
  })

  it("puts the level in the node of the syntax tree only for a heading title", () => {
    const tree = processor.parse("<details>\n<summary><h2>T</h2></summary>\n\nbody\n\n</details>\n") as unknown as MdNode
    wrapToggles(tree)
    expect(tree.children?.[0]?.level).toBe(2)
    expect(tree.children?.[0]?.title).toBe("T")
    const plain = processor.parse("<details>\n<summary>T</summary>\n\nbody\n\n</details>\n") as unknown as MdNode
    wrapToggles(plain)
    expect(plain.children?.[0]).not.toHaveProperty("level")
  })
})
