import type { Node as PMNode } from "@milkdown/kit/prose/model"
import { ParserState, SerializerState } from "@milkdown/kit/transformer"
import { remark } from "remark"
import remarkGfm from "remark-gfm"
import { describe, expect, it } from "vitest"
import { convertImgTags, type MdNode } from "../src/images/image-markdown"
import { imageSchema } from "./image-test-schema"

// Unit 35A (Q-A 16.5): the Markdown form of an image, through the real
// parser and serializer of Milkdown and remark, with the transform of
// `images/image-markdown.ts`. ADR 0001, Decision 5: a file with no `<img>`
// width gives the same Markdown as before, and any other `<img>` tag stays
// HTML byte for byte.

// Milkdown wraps a block `html` node of a root, a quote, or a list item in a
// paragraph (`remarkHtmlTransformer`). The test does the same, after the
// image transform, as the editor does in either order.
function wrapBlockHtml(node: MdNode, isBlockParent: boolean): void {
  const children = node.children
  if (!children) return
  for (let index = 0; index < children.length; index += 1) {
    const child = children[index]
    if (!child) continue
    if (child.type === "html" && isBlockParent) children[index] = { type: "paragraph", children: [child] }
    else wrapBlockHtml(child, ["root", "blockquote", "listItem"].includes(child.type))
  }
}

const withImages = remark()
  .use(remarkGfm)
  .use(() => (tree) => {
    convertImgTags(tree)
    wrapBlockHtml(tree as unknown as MdNode, true)
  })
  .data("settings", { bullet: "-" })
const parse = ParserState.create(imageSchema, withImages as never)
const serialize = SerializerState.create(imageSchema, withImages as never)
const roundTrip = (markdown: string): string => serialize(parse(markdown))

function images(doc: PMNode): Array<{ src: string; alt: string; width: number | null }> {
  const found: Array<{ src: string; alt: string; width: number | null }> = []
  doc.descendants((node) => {
    if (node.type.name === "image") found.push({ src: String(node.attrs["src"]), alt: String(node.attrs["alt"]), width: (node.attrs["width"] as number | null) ?? null })
  })
  return found
}

const htmlNodes = (doc: PMNode): number => {
  let count = 0
  doc.descendants((node) => {
    if (node.type.name === "html") count += 1
  })
  return count
}

describe("an image that was never resized", () => {
  it("stays a Markdown image, byte for byte, with its alt text", () => {
    const markdown = "![photo](images/photo.png)\n"
    expect(roundTrip(markdown)).toBe(markdown)
    expect(images(parse(markdown))).toEqual([{ src: "images/photo.png", alt: "photo", width: null }])
  })

  it("keeps the alt text, never a height ratio such as 1.00", () => {
    expect(roundTrip("![My photo](images/my%20photo.png)\n")).toBe("![My photo](images/my%20photo.png)\n")
  })

  it("keeps an image in a line of text, a quote, and a list", () => {
    for (const markdown of ["See ![a](images/a.png) here.\n", "> ![a](images/a.png)\n", "- ![a](images/a.png)\n"]) {
      expect(roundTrip(markdown)).toBe(markdown)
    }
  })
})

describe("a resized image", () => {
  it("reads the strict img tag as an image with a width and writes the same bytes", () => {
    const markdown = '<img src="images/photo.png" alt="photo" width="300">\n'
    const doc = parse(markdown)
    expect(images(doc)).toEqual([{ src: "images/photo.png", alt: "photo", width: 300 }])
    expect(htmlNodes(doc)).toBe(0)
    expect(roundTrip(markdown)).toBe(markdown)
  })

  it("writes the width of an image node as the img tag, and a plain image when the width is gone", () => {
    const withWidth = imageSchema.node("doc", null, [imageSchema.node("paragraph", null, [imageSchema.node("image", { src: "images/a.png", alt: "a", width: 120 })])])
    expect(serialize(withWidth)).toBe('<img src="images/a.png" alt="a" width="120">\n')
    const noWidth = imageSchema.node("doc", null, [imageSchema.node("paragraph", null, [imageSchema.node("image", { src: "images/a.png", alt: "a", width: null })])])
    expect(serialize(noWidth)).toBe("![a](images/a.png)\n")
  })

  it("reads each attribute order, a self-closing tag, and a missing alt, and writes one form", () => {
    const canonical = '<img src="images/a.png" alt="a" width="50">\n'
    expect(roundTrip('<img width="50" alt="a" src="images/a.png">\n')).toBe(canonical)
    expect(roundTrip('<img src="images/a.png" alt="a" width="50" />\n')).toBe(canonical)
    expect(roundTrip('<img src="images/a.png" width="50">\n')).toBe('<img src="images/a.png" alt="" width="50">\n')
  })

  it("keeps a resized image in a line of text, a quote, and a list", () => {
    const tag = '<img src="images/a.png" alt="a" width="64">'
    expect(roundTrip(`See ${tag} here.\n`)).toBe(`See ${tag} here.\n`)
    expect(images(parse(`See ${tag} here.\n`))).toHaveLength(1)
    expect(roundTrip(`> ${tag}\n`)).toBe(`> ${tag}\n`)
    expect(roundTrip(`- ${tag}\n`)).toBe(`- ${tag}\n`)
  })

  it("escapes a quote, an angle bracket, and an ampersand in the attributes and reads them back", () => {
    const doc = imageSchema.node("doc", null, [imageSchema.node("paragraph", null, [imageSchema.node("image", { src: "images/a&b.png", alt: 'He said "hi" <b>', width: 80 })])])
    const text = serialize(doc)
    expect(text).toBe('<img src="images/a&amp;b.png" alt="He said &quot;hi&quot; &lt;b&gt;" width="80">\n')
    expect(images(parse(text))).toEqual([{ src: "images/a&b.png", alt: 'He said "hi" <b>', width: 80 }])
  })

  it("is stable on a second pass", () => {
    const once = roundTrip('<img width="50" src="images/a.png">\n')
    expect(roundTrip(once)).toBe(once)
  })
})

describe("any other img tag stays HTML byte for byte", () => {
  it.each([
    '<img src="a.png" alt="a" width="300" height="200">\n',
    '<img src="a.png" style="zoom:50%">\n',
    "<img src='a.png' width='300'>\n",
    '<img src="a.png" width="300px">\n',
    '<img src="a.png" width="0">\n',
    '<img src="a.png" width="03">\n',
    '<img src="a.png" width="20000">\n',
    '<img src="a.png">\n',
    '<img alt="a" width="300">\n',
    '<img src="a.png" src="b.png" width="300">\n',
    '<img src="a.png" alt="&copy;" width="300">\n',
    '<IMG src="a.png" width="300">\n',
    '<img src="a.png" width="300" title="t">\n',
  ])("%s", (markdown) => {
    const doc = parse(markdown)
    expect(images(doc)).toEqual([])
    expect(htmlNodes(doc)).toBe(1)
    expect(roundTrip(markdown)).toBe(markdown)
  })

  it("leaves an img tag inside a code block and inline code as text", () => {
    for (const markdown of ['```\n<img src="a.png" width="300">\n```\n', 'Use `<img src="a.png" width="300">` here.\n']) {
      const doc = parse(markdown)
      expect(images(doc)).toEqual([])
      expect(roundTrip(markdown)).toBe(markdown)
    }
  })
})
