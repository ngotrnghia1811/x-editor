import type { Node as PMNode } from "@milkdown/kit/prose/model"
import { Schema } from "@milkdown/kit/prose/model"
import { ParserState, SerializerState } from "@milkdown/kit/transformer"
import { remark } from "remark"
import remarkGfm from "remark-gfm"
import { remarkHighlightMark } from "remark-highlight-mark"
import { COLOR_MDAST_TYPES, colorSpanHandler, wrapColorSpans } from "../src/markdown/color-logic"
import { TOGGLE_MDAST_TYPE, toggleHandler, wrapToggles, type MdNode } from "../src/toggle/toggle-markdown"
import { colorSchema } from "./color-test-schema"

// Unit 32B: the schema and the Markdown pipeline for `tests/caret-map.test.ts`.
// It is the schema of the colour tests (paragraph, heading, bullet list with
// task items, quote, toggle, code block, inline HTML, the marks, and the two
// colour marks) with a table added, and the pipeline of the editor: GFM,
// highlight, toggles, and colour spans. A table cell holds inline content here
// where the editor holds a paragraph. WHY: the cell runners stay small, and
// the test needs only the place of the text in the Markdown. This file's name
// does not match `*.test.ts`.

type P = ParserState
type S = SerializerState
type MdRaw = { type: string; children?: MdRaw[] }

const md = (name: string) => (node: MdRaw) => node.type === name
const pm = (name: string) => (node: PMNode) => node.type.name === name

const tableNodes = {
  table: {
    group: "block",
    content: "table_row+",
    parseMarkdown: { match: md("table"), runner: (state: P, node: MdRaw, type: never) => state.openNode(type).next(node.children as never).closeNode() },
    toMarkdown: { match: pm("table"), runner: (state: S, node: PMNode) => state.openNode("table").next(node.content).closeNode() },
  },
  table_row: {
    content: "table_cell+",
    parseMarkdown: { match: md("tableRow"), runner: (state: P, node: MdRaw, type: never) => state.openNode(type).next(node.children as never).closeNode() },
    toMarkdown: { match: pm("table_row"), runner: (state: S, node: PMNode) => state.openNode("tableRow").next(node.content).closeNode() },
  },
  table_cell: {
    content: "inline*",
    parseMarkdown: { match: md("tableCell"), runner: (state: P, node: MdRaw, type: never) => state.openNode(type).next(node.children as never).closeNode() },
    toMarkdown: { match: pm("table_cell"), runner: (state: S, node: PMNode) => state.openNode("tableCell").next(node.content).closeNode() },
  },
}

// The toggle runner of the colour schema opens nodes of that schema, so this
// schema gets the same runner over its own node types.
const colorToggle = colorSchema.spec.nodes.get("toggle_block") as Record<string, unknown>
const toggleRunner = (state: P, node: MdRaw, type: never): void => {
  const toggle = node as unknown as MdNode
  state.openNode(type, { color: toggle.color ?? null })
  state.openNode(caretSchema.nodes["toggle_title"] as never, { level: toggle.level ?? 0 })
  if (toggle.title) state.addText(toggle.title)
  state.closeNode()
  if ((toggle.children ?? []).length > 0) state.next(toggle.children as never)
  else state.addNode(caretSchema.nodes["paragraph"] as never)
  state.closeNode()
}

export const caretSchema: Schema = new Schema({
  nodes: colorSchema.spec.nodes
    .update("toggle_block", { ...colorToggle, parseMarkdown: { match: md(TOGGLE_MDAST_TYPE), runner: toggleRunner } } as never)
    .append(tableNodes as never),
  marks: colorSchema.spec.marks,
})

const colorHandlers = { [COLOR_MDAST_TYPES.text]: colorSpanHandler, [COLOR_MDAST_TYPES.background]: colorSpanHandler }

const processor = remark()
  .use(remarkGfm)
  .use(remarkHighlightMark)
  .use(() => (tree) => {
    wrapToggles(tree as unknown as MdNode)
    wrapColorSpans(tree)
  })
  .data("settings", { handlers: { ...colorHandlers, [TOGGLE_MDAST_TYPE]: toggleHandler } as never })

const parser = ParserState.create(caretSchema, processor as never)
const serializer = SerializerState.create(caretSchema, processor as never)

// The body of a source text to a document, and a document to the body.
export const parseBody = (body: string): PMNode => parser(body)
export const serializeBody = (doc: PMNode): string => serializer(doc)
