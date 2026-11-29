import { Schema, type Node as PMNode } from "@milkdown/kit/prose/model"
import type { ParserState, SerializerState } from "@milkdown/kit/transformer"
import { COLUMN_MDAST_TYPE, COLUMNS_MDAST_TYPE, type ColumnMdNode } from "../src/columns/columns-markdown"
import { COLUMN_BLOCK_SPEC, COLUMNS_BLOCK_SPEC } from "../src/columns/columns-spec"
import { TOGGLE_MDAST_TYPE, type MdNode } from "../src/toggle/toggle-markdown"
import { TOGGLE_BLOCK_SPEC, TOGGLE_TITLE_SPEC } from "../src/toggle/toggle-spec"

// Unit 28C: a schema with the real node names of `@milkdown/preset-commonmark`
// and the real specs of the toggle block (`toggle/toggle-spec.ts`), for the
// tests of the folds and of the toggle block. Each node carries the
// `parseMarkdown` and `toMarkdown` parts that `@milkdown/transformer` reads,
// so the Markdown tests run the real parser and serializer of Milkdown with
// remark, with no editor and no DOM. The runners do what the runners of
// `@milkdown/preset-commonmark` do for these nodes. This file's name does
// not match `*.test.ts`.

type P = ParserState
type S = SerializerState
type MdRaw = { type: string; children?: MdRaw[]; value?: string; depth?: number; ordered?: boolean; title?: string }

const md = (name: string) => (node: MdRaw) => node.type === name
const pm = (name: string) => (node: PMNode) => node.type.name === name

export const blocksSchema = new Schema({
  nodes: {
    doc: {
      content: "block+",
      parseMarkdown: { match: md("root"), runner: (state: P, node: MdRaw, type: never) => state.injectRoot(node as never, type) },
      toMarkdown: { match: pm("doc"), runner: (state: S, node: PMNode) => state.openNode("root").next(node.content) },
    },
    paragraph: {
      group: "block",
      content: "inline*",
      parseMarkdown: {
        match: md("paragraph"),
        runner: (state: P, node: MdRaw, type: never) => state.openNode(type).next(node.children as never).closeNode(),
      },
      toMarkdown: {
        match: pm("paragraph"),
        runner: (state: S, node: PMNode) => {
          // The rule of `markdown/plain-empty-lines.ts`: an empty paragraph
          // gives no Markdown.
          if (node.content.size === 0) {
            const parent = state.top() as { children?: unknown[] } | undefined
            if (parent && !parent.children) parent.children = []
            return
          }
          state.openNode("paragraph").next(node.content).closeNode()
        },
      },
    },
    heading: {
      group: "block",
      content: "inline*",
      attrs: { level: { default: 1 } },
      parseMarkdown: {
        match: md("heading"),
        runner: (state: P, node: MdRaw, type: never) => state.openNode(type, { level: node.depth }).next(node.children as never).closeNode(),
      },
      toMarkdown: {
        match: pm("heading"),
        runner: (state: S, node: PMNode) => state.openNode("heading", undefined, { depth: node.attrs["level"] }).next(node.content).closeNode(),
      },
    },
    bullet_list: {
      group: "block",
      content: "list_item+",
      parseMarkdown: {
        match: (node: MdRaw) => node.type === "list" && !node.ordered,
        runner: (state: P, node: MdRaw, type: never) => state.openNode(type).next(node.children as never).closeNode(),
      },
      toMarkdown: {
        match: pm("bullet_list"),
        runner: (state: S, node: PMNode) => state.openNode("list", undefined, { ordered: false, spread: false }).next(node.content).closeNode(),
      },
    },
    // Unit 30B: the numbered list and the task item, for the nesting keys
    // and Cmd+Enter. The Markdown tests do not use them.
    ordered_list: {
      group: "block",
      content: "list_item+",
      attrs: { order: { default: 1 } },
      parseMarkdown: { match: () => false, runner: () => undefined },
      toMarkdown: { match: () => false, runner: () => undefined },
    },
    list_item: {
      content: "paragraph block*",
      // `checked` of `@milkdown/preset-gfm`: null for a plain item, true or
      // false for a task.
      attrs: { checked: { default: null } },
      defining: true,
      parseMarkdown: {
        match: md("listItem"),
        runner: (state: P, node: MdRaw, type: never) => state.openNode(type).next(node.children as never).closeNode(),
      },
      toMarkdown: {
        match: pm("list_item"),
        runner: (state: S, node: PMNode) => state.openNode("listItem", undefined, { spread: false }).next(node.content).closeNode(),
      },
    },
    blockquote: {
      group: "block",
      content: "block+",
      defining: true,
      parseMarkdown: {
        match: md("blockquote"),
        runner: (state: P, node: MdRaw, type: never) => state.openNode(type).next(node.children as never).closeNode(),
      },
      toMarkdown: { match: pm("blockquote"), runner: (state: S, node: PMNode) => state.openNode("blockquote").next(node.content).closeNode() },
    },
    toggle_title: {
      ...TOGGLE_TITLE_SPEC,
      parseMarkdown: { match: () => false, runner: () => undefined },
      toMarkdown: { match: () => false, runner: () => undefined },
    },
    toggle_block: {
      ...TOGGLE_BLOCK_SPEC,
      // The same runners as `toggle/toggle-schema.ts`.
      parseMarkdown: {
        match: md(TOGGLE_MDAST_TYPE),
        runner: (state: P, node: MdRaw, type: never) => {
          const toggle = node as unknown as MdNode
          state.openNode(type, { color: toggle.color ?? null })
          state.openNode(blocksSchema.nodes["toggle_title"] as never, { level: toggle.level ?? 0 })
          if (toggle.title) state.addText(toggle.title)
          state.closeNode()
          if ((toggle.children ?? []).length > 0) state.next(toggle.children as never)
          else state.addNode(blocksSchema.nodes["paragraph"] as never)
          state.closeNode()
        },
      },
      toMarkdown: {
        match: pm("toggle_block"),
        runner: (state: S, node: PMNode) => {
          const titleLevel = node.firstChild?.attrs["level"]
          state.openNode(TOGGLE_MDAST_TYPE, undefined, {
            title: node.firstChild?.textContent ?? "",
            color: node.attrs["color"] ?? undefined,
            level: Number(titleLevel ?? 0) > 0 ? titleLevel : undefined,
          })
          node.forEach((child, _offset, index) => {
            if (index > 0) state.next(child)
          })
          state.closeNode()
        },
      },
    },
    // Unit 36A: the column layout, with the real specs and the same runners
    // as `columns/columns-schema.ts`.
    columns_block: {
      ...COLUMNS_BLOCK_SPEC,
      parseMarkdown: {
        match: md(COLUMNS_MDAST_TYPE),
        runner: (state: P, node: MdRaw, type: never) => state.openNode(type).next(node.children as never).closeNode(),
      },
      toMarkdown: {
        match: pm("columns_block"),
        runner: (state: S, node: PMNode) => state.openNode(COLUMNS_MDAST_TYPE).next(node.content).closeNode(),
      },
    },
    column_block: {
      ...COLUMN_BLOCK_SPEC,
      parseMarkdown: {
        match: md(COLUMN_MDAST_TYPE),
        runner: (state: P, node: MdRaw, type: never) => {
          const column = node as unknown as ColumnMdNode
          state.openNode(type, { width: column.width ?? null })
          if ((column.children ?? []).length > 0) state.next(column.children as never)
          else state.addNode(blocksSchema.nodes["paragraph"] as never)
          state.closeNode()
        },
      },
      toMarkdown: {
        match: pm("column_block"),
        runner: (state: S, node: PMNode) => {
          const width = node.attrs["width"]
          state.openNode(COLUMN_MDAST_TYPE, undefined, typeof width === "number" ? { width } : undefined).next(node.content).closeNode()
        },
      },
    },
    // Unit 30B: a code block and a table, where Tab, Shift+Tab, and
    // Cmd+Enter keep their own action.
    code_block: {
      group: "block",
      content: "text*",
      marks: "",
      code: true,
      parseMarkdown: { match: () => false, runner: () => undefined },
      toMarkdown: { match: () => false, runner: () => undefined },
    },
    table: {
      group: "block",
      content: "table_row+",
      parseMarkdown: { match: () => false, runner: () => undefined },
      toMarkdown: { match: () => false, runner: () => undefined },
    },
    table_row: {
      content: "table_cell+",
      parseMarkdown: { match: () => false, runner: () => undefined },
      toMarkdown: { match: () => false, runner: () => undefined },
    },
    table_cell: {
      content: "paragraph+",
      parseMarkdown: { match: () => false, runner: () => undefined },
      toMarkdown: { match: () => false, runner: () => undefined },
    },
    // Unit 36A: the inline HTML node of `@milkdown/preset-commonmark`. An
    // HTML block that no transform takes (a marker that forms no layout)
    // stays this node, in a paragraph.
    html: {
      group: "inline",
      inline: true,
      atom: true,
      attrs: { value: { default: "" } },
      parseMarkdown: { match: md("html"), runner: (state: P, node: MdRaw, type: never) => state.addNode(type, { value: node.value ?? "" }) },
      toMarkdown: { match: pm("html"), runner: (state: S, node: PMNode) => state.addNode("html", undefined, node.attrs["value"] as string) },
    },
    text: {
      group: "inline",
      parseMarkdown: { match: md("text"), runner: (state: P, node: MdRaw) => state.addText(node.value ?? "") },
      toMarkdown: { match: pm("text"), runner: (state: S, node: PMNode) => state.addNode("text", undefined, node.text) },
    },
  },
  marks: {},
})

const nodes = blocksSchema.nodes

export const p = (text = ""): PMNode => nodes["paragraph"]!.create(null, text ? blocksSchema.text(text) : null)
export const h = (level: number, text: string): PMNode => nodes["heading"]!.create({ level }, text ? blocksSchema.text(text) : null)
export const li = (...blocks: PMNode[]): PMNode => nodes["list_item"]!.create(null, blocks)
export const ul = (...items: PMNode[]): PMNode => nodes["bullet_list"]!.create(null, items)
export const ol = (order: number, ...items: PMNode[]): PMNode => nodes["ordered_list"]!.create({ order }, items)
export const task = (checked: boolean, ...blocks: PMNode[]): PMNode => nodes["list_item"]!.create({ checked }, blocks)
export const code = (text: string): PMNode => nodes["code_block"]!.create(null, text ? blocksSchema.text(text) : null)
export const table = (...cells: string[]): PMNode =>
  nodes["table"]!.create(null, [nodes["table_row"]!.create(null, cells.map((cell) => nodes["table_cell"]!.create(null, [p(cell)])))])
export const toggle = (title: string, ...body: PMNode[]): PMNode =>
  nodes["toggle_block"]!.create(null, [nodes["toggle_title"]!.create(null, title ? blocksSchema.text(title) : null), ...(body.length > 0 ? body : [p()])])
// Unit 32A: a toggle with a background colour.
export const coloredToggle = (color: string, title: string, ...body: PMNode[]): PMNode =>
  nodes["toggle_block"]!.create({ color }, [nodes["toggle_title"]!.create(null, title ? blocksSchema.text(title) : null), ...(body.length > 0 ? body : [p()])])
// Unit 38J: a toggle whose title has a heading level.
export const headingToggle = (level: number, title: string, ...body: PMNode[]): PMNode =>
  nodes["toggle_block"]!.create(null, [nodes["toggle_title"]!.create({ level }, title ? blocksSchema.text(title) : null), ...(body.length > 0 ? body : [p()])])
// Unit 36A: one column with a width in percent (null for an equal share),
// and a row of columns.
export const column = (width: number | null, ...blocks: PMNode[]): PMNode => nodes["column_block"]!.create({ width }, blocks.length > 0 ? blocks : [p()])
export const columns = (...cols: PMNode[]): PMNode => nodes["columns_block"]!.create(null, cols)
export const docOf = (...blocks: PMNode[]): PMNode => nodes["doc"]!.create(null, blocks)

// The position at the start of the text of the first text block whose text
// is `text`.
export function startOf(node: PMNode, text: string): number {
  let found = -1
  node.descendants((child, pos) => {
    if (found >= 0) return false
    if (child.isTextblock && child.textContent === text) {
      found = pos + 1
      return false
    }
    return true
  })
  if (found < 0) throw new Error(`no text block "${text}"`)
  return found
}

// The structure of a document as a short string.
export function shape(node: PMNode): string {
  const parts: string[] = []
  node.forEach((child) => {
    if (child.isTextblock) {
      // Unit 38J: a heading title shows its level, as `title2:Text`.
      const titleLevel = child.type.name === "toggle_title" && child.attrs["level"] > 0 ? String(child.attrs["level"]) : ""
      parts.push(`${child.type.name === "toggle_title" ? `title${titleLevel}` : child.type.name === "heading" ? `h${child.attrs["level"]}` : "p"}:${child.textContent}`)
    } else if (child.type.name === "column_block") {
      const width = child.attrs["width"]
      parts.push(`col${typeof width === "number" ? `${width}` : ""}[${shape(child)}]`)
    } else parts.push(`${child.type.name === "toggle_block" ? "toggle" : child.type.name === "columns_block" ? "cols" : child.type.name}[${shape(child)}]`)
  })
  return parts.join(" ")
}
