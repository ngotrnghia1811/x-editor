import { Schema, type Node as PMNode } from "@milkdown/kit/prose/model"
import { SerializerState } from "@milkdown/kit/transformer"
import { remark } from "remark"
import { describe, expect, it } from "vitest"
import { plainEmptyLineParagraphSchema, skipEmptyParagraph, type MarkdownRunner } from "../src/markdown/plain-empty-lines"

// Unit 28A: the "<br />" fix, run through the real serializer of Milkdown
// (`@milkdown/transformer`, `SerializerState`) and remark, with no editor
// and no DOM. The paragraph runner below does what the runner of
// `@milkdown/preset-commonmark` does (`node/paragraph.ts`): an empty
// paragraph that is not the last block gives "<br />".

type State = SerializerState

function buildSchema(wrap: (runner: MarkdownRunner<State>) => MarkdownRunner<State>): Schema {
  let lastBlock: PMNode | null = null
  const milkdownParagraph: MarkdownRunner<State> = (state, node) => {
    state.openNode("paragraph")
    if (node.content.size === 0 && node !== lastBlock) state.addNode("html", undefined, "<br />")
    else state.next(node.content)
    state.closeNode()
  }
  const schema = new Schema({
    nodes: {
      doc: {
        content: "block+",
        toMarkdown: {
          match: (node: PMNode) => node.type.name === "doc",
          runner: (state: State, node: PMNode) => {
            lastBlock = node.lastChild
            state.openNode("root")
            state.next(node.content)
          },
        },
      },
      paragraph: {
        group: "block",
        content: "inline*",
        toMarkdown: { match: (node: PMNode) => node.type.name === "paragraph", runner: wrap(milkdownParagraph) },
      },
      blockquote: {
        group: "block",
        content: "block+",
        toMarkdown: {
          match: (node: PMNode) => node.type.name === "blockquote",
          runner: (state: State, node: PMNode) => {
            state.openNode("blockquote").next(node.content).closeNode()
          },
        },
      },
      bullet_list: {
        group: "block",
        content: "list_item+",
        toMarkdown: {
          match: (node: PMNode) => node.type.name === "bullet_list",
          runner: (state: State, node: PMNode) => {
            state.openNode("list", undefined, { ordered: false, spread: false }).next(node.content).closeNode()
          },
        },
      },
      list_item: {
        content: "paragraph block*",
        toMarkdown: {
          match: (node: PMNode) => node.type.name === "list_item",
          runner: (state: State, node: PMNode) => {
            state.openNode("listItem", undefined, { spread: false }).next(node.content).closeNode()
          },
        },
      },
      text: {
        group: "inline",
        toMarkdown: {
          match: (node: PMNode) => node.type.name === "text",
          runner: (state: State, node: PMNode) => {
            state.addNode("text", undefined, node.text)
          },
        },
      },
    },
    marks: {},
  })
  return schema
}

const before = buildSchema((runner) => runner)
const after = buildSchema(skipEmptyParagraph)

function markdownOf(schema: Schema, build: (s: Schema) => PMNode): string {
  return SerializerState.create(schema, remark())(build(schema))
}

const p = (s: Schema, text = ""): PMNode => s.nodes["paragraph"]!.create(null, text ? s.text(text) : null)
const docOf = (s: Schema, ...blocks: PMNode[]): PMNode => s.nodes["doc"]!.create(null, blocks)

describe("plain empty lines in the Markdown", () => {
  it("before the fix: an empty paragraph gives a <br /> line", () => {
    expect(markdownOf(before, (s) => docOf(s, p(s, "one"), p(s), p(s, "two")))).toBe("one\n\n<br />\n\ntwo\n")
  })

  it("an empty paragraph gives a plain empty line", () => {
    expect(markdownOf(after, (s) => docOf(s, p(s, "one"), p(s), p(s, "two")))).toBe("one\n\ntwo\n")
  })

  it("a run of empty paragraphs gives one blank line", () => {
    const markdown = markdownOf(after, (s) => docOf(s, p(s, "one"), p(s), p(s), p(s), p(s, "two"), p(s), p(s, "three")))
    expect(markdown).toBe("one\n\ntwo\n\nthree\n")
    expect(markdown).not.toContain("<br")
  })

  it("empty paragraphs at the start and at the end give no line", () => {
    expect(markdownOf(after, (s) => docOf(s, p(s), p(s), p(s, "middle"), p(s), p(s)))).toBe("middle\n")
  })

  it("a document or a copied selection of empty paragraphs only gives empty text, with no error", () => {
    expect(markdownOf(after, (s) => docOf(s, p(s)))).toBe("")
    expect(markdownOf(after, (s) => docOf(s, p(s), p(s), p(s)))).toBe("")
  })

  it("an empty quote and an empty list item keep their markers, with no <br />", () => {
    const quoted = markdownOf(after, (s) => docOf(s, p(s, "a"), s.nodes["blockquote"]!.create(null, p(s)), p(s, "b")))
    expect(quoted).toBe("a\n\n>\n\nb\n")
    const listed = markdownOf(after, (s) =>
      docOf(s, s.nodes["bullet_list"]!.create(null, [s.nodes["list_item"]!.create(null, p(s, "x")), s.nodes["list_item"]!.create(null, p(s))]), p(s, "b")),
    )
    expect(listed).toBe("* x\n*\n\nb\n")
  })

  it("a paragraph with text keeps its text", () => {
    expect(markdownOf(after, (s) => docOf(s, p(s, "words and text"), p(s, "x")))).toBe("words and text\n\nx\n")
  })

  it("replaces the paragraph node of Milkdown, a node schema with a ctx and a node plugin", () => {
    expect(typeof plainEmptyLineParagraphSchema.ctx).toBe("function")
    expect(typeof plainEmptyLineParagraphSchema.node).toBe("function")
  })
})
