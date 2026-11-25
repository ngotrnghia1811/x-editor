import type { Node as PMNode } from "@milkdown/kit/prose/model"
import { ParserState, SerializerState } from "@milkdown/kit/transformer"
import { remark } from "remark"
import remarkGfm from "remark-gfm"
import { describe, expect, it } from "vitest"
import { convertImgTags, type MdNode } from "../src/images/image-markdown"
import { rawImageMarkdown } from "../src/images/image-logic"
import { resolvePictureSrc } from "../src/images/picture-path"
import { imageSchema } from "./image-test-schema"

// Unit 35C (Q-A 19.5): the Markdown of a picture path from a folder of the
// sync folder. Rule 4 of the brief: the file and the document keep the path
// as the user wrote it. The display address is never written back. The test
// uses the real parser and serializer, as `image-markdown.test.ts` does.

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

function sources(doc: PMNode): string[] {
  const found: string[] = []
  doc.descendants((node) => {
    if (node.type.name === "image") found.push(String(node.attrs["src"]))
  })
  return found
}

describe("a picture path of the sync folder in Markdown", () => {
  const forms: Array<[string, string]> = [
    ["a path of a folder", "![fig](blog-figures/fig.png)\n"],
    ["a path with ../ from a group folder", "![fig](../blog-figures/fig.png)\n"],
    ["a path with %20 and brackets", "![fig](blog-figures/fig%20(ink).png)\n"],
    ["a path in angle brackets with a space", "![fig](<blog-figures/fig (ink).png>)\n"],
    ["a path in a line of text", "See ![a](blog-figures/a.png) here.\n"],
    ["a resized picture", '<img src="blog-figures/fig.png" alt="fig" width="300">\n'],
    ["a resized picture with a space", '<img src="blog-figures/fig (ink).png" alt="fig" width="300">\n'],
  ]

  it.each(forms)("keeps %s byte for byte", (_name, markdown) => {
    expect(roundTrip(markdown)).toBe(markdown)
  })

  it("keeps a path with round brackets in a line of text, a quote, and a list", () => {
    for (const markdown of ["See ![a](a/x%20(1).png) here.\n", "> ![a](a/x%20(1).png)\n", "- ![a](a/x%20(1).png)\n"]) {
      expect(roundTrip(markdown)).toBe(markdown)
    }
  })

  it("gives the same node after the normal writer for a case that is not simple", () => {
    // A title, an alt text with a mark, and an unbalanced bracket: the normal
    // writer may add a backslash, and the node must stay the same.
    for (const markdown of ['![fig](a/x%20(1).png "tip")\n', "![a *b*](a/x%20(1).png)\n", "![fig](a/x%20(1.png)\n"]) {
      const once = parse(markdown)
      const again = parse(roundTrip(markdown))
      expect(sources(again)).toEqual(sources(once))
      expect(again.textContent).toBe(once.textContent)
    }
  })

  it("keeps the path in the node, never a display address", () => {
    expect(sources(parse("![fig](blog-figures/fig.png)\n"))).toEqual(["blog-figures/fig.png"])
    expect(sources(parse("![fig](<blog-figures/fig (ink).png>)\n"))).toEqual(["blog-figures/fig (ink).png"])
    expect(sources(parse("![fig](blog-figures/fig%20(ink).png)\n"))).toEqual(["blog-figures/fig%20(ink).png"])
  })

  it("writes the raw form only for a simple image with round brackets in the path", () => {
    expect(rawImageMarkdown("a/x%20(1).png", "fig", "")).toBe("![fig](a/x%20(1).png)")
    expect(rawImageMarkdown("a/x%20(1).png", "", null)).toBe("![](a/x%20(1).png)")
    expect(rawImageMarkdown("a/(b)/(c).png", "fig 2", undefined)).toBe("![fig 2](a/(b)/(c).png)")
    // No bracket in the path: the normal writer gives the same text.
    expect(rawImageMarkdown("a/x.png", "fig", "")).toBe(null)
    // A title, an unbalanced bracket, a space, a backslash, or an angle bracket.
    expect(rawImageMarkdown("a/x(1).png", "fig", "tip")).toBe(null)
    expect(rawImageMarkdown("a/x(1.png", "fig", "")).toBe(null)
    expect(rawImageMarkdown("a/x)1(.png", "fig", "")).toBe(null)
    expect(rawImageMarkdown("a/x (1).png", "fig", "")).toBe(null)
    expect(rawImageMarkdown("a/x\\(1).png", "fig", "")).toBe(null)
    expect(rawImageMarkdown("a/x<(1).png", "fig", "")).toBe(null)
    // An alt text with a mark that has a meaning in Markdown.
    for (const alt of ["a *b*", "a_b_", "a [b]", "a `b`", "a\\b", "a<b>", "a!b", "a\nb"]) {
      expect(rawImageMarkdown("a/x(1).png", alt, "")).toBe(null)
    }
  })

  it("resolves both forms of Typora to the same picture", () => {
    const encoded = sources(parse("![fig](blog-figures/fig%20(ink).png)\n"))[0] ?? ""
    const angle = sources(parse("![fig](<blog-figures/fig (ink).png>)\n"))[0] ?? ""
    expect(resolvePictureSrc(encoded, "")).toEqual({ kind: "picture", key: "blog-figures/fig (ink).png" })
    expect(resolvePictureSrc(angle, "")).toEqual({ kind: "picture", key: "blog-figures/fig (ink).png" })
  })
})
