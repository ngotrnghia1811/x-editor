import { Schema, type Mark, type Node as PMNode } from "@milkdown/kit/prose/model"
import type { ParserState, SerializerState } from "@milkdown/kit/transformer"
import { colorMarkSpec } from "../src/markdown/color-commands"
import { COLOR_MARK_NAMES, COLOR_MDAST_TYPES, type ColorKind } from "../src/markdown/color-logic"
import { openColorMark, openSizeMark, planColorNesting, setNestingPlan, type NestingState } from "../src/markdown/color-nesting"
import { sizeMarkSpec } from "../src/markdown/size-commands"
import { SIZE_MARK_NAME, SIZE_MDAST_TYPE } from "../src/markdown/size-logic"
import { TOGGLE_MDAST_TYPE, type MdNode } from "../src/toggle/toggle-markdown"
import { TOGGLE_BLOCK_SPEC, TOGGLE_TITLE_SPEC } from "../src/toggle/toggle-spec"

// Unit 30D: a schema with the real node and mark names of
// `@milkdown/preset-commonmark`, `@milkdown/preset-gfm`, and
// `markdown/highlight-mark.ts`, and the real spec of the two colour marks
// (`markdown/color-commands.ts`). Each node and mark carries the
// `parseMarkdown` and `toMarkdown` parts that `@milkdown/transformer` reads,
// with the runners of the presets, so the tests run the real parser and
// serializer of Milkdown with remark, with no editor and no DOM. A mark
// runner of `toMarkdown` returns nothing, because a true value tells the
// serializer that the mark wrote the text itself (inline code). The
// colour runners and the doc runner are the same as in
// `markdown/color-marks.ts`, with the order of Unit 31A. This file's
// name does not match `*.test.ts`.
//
// Unit 32A: the schema also has a bullet list with task items, a quote, and
// the toggle block (the real specs of `toggle/toggle-spec.ts`), for the
// background colour of a whole block.

type P = ParserState
type S = SerializerState
type MdRaw = { type: string; children?: MdRaw[]; value?: string; depth?: number; url?: string; title?: string; color?: string; lang?: string; checked?: boolean | null }

const md = (name: string) => (node: MdRaw) => node.type === name
const pm = (name: string) => (node: PMNode) => node.type.name === name
const pmMark = (name: string) => (mark: Mark) => mark.type.name === name

function simpleMark(mdType: string, name: string, priority?: number) {
  return {
    ...(priority === undefined ? {} : { priority }),
    parseMarkdown: {
      match: md(mdType),
      runner: (state: P, node: MdRaw, type: never) => {
        state.openMark(type)
        state.next(node.children as never)
        state.closeMark(type)
      },
    },
    toMarkdown: {
      match: pmMark(name),
      runner: (state: S, mark: Mark) => {
        state.withMark(mark, mdType)
      },
    },
  }
}

function colorMark(kind: ColorKind) {
  const mdType = COLOR_MDAST_TYPES[kind]
  const name = COLOR_MARK_NAMES[kind]
  return {
    ...colorMarkSpec(kind),
    parseMarkdown: {
      match: md(mdType),
      runner: (state: P, node: MdRaw, type: never) => {
        state.openMark(type, { color: String(node.color ?? "") })
        state.next(node.children as never)
        state.closeMark(type)
      },
    },
    toMarkdown: {
      match: pmMark(name),
      runner: (state: S, mark: Mark, node: PMNode) => {
        openColorMark(state as unknown as NestingState, mark, node, String(mark.attrs["color"]))
      },
    },
  }
}

// Unit 37B: the size mark, with the real spec and the same runners as
// `markdown/size-marks.ts`.
function sizeMark() {
  return {
    ...sizeMarkSpec(),
    parseMarkdown: {
      match: md(SIZE_MDAST_TYPE),
      runner: (state: P, node: MdRaw & { size?: number }, type: never) => {
        state.openMark(type, { size: Number(node.size) })
        state.next(node.children as never)
        state.closeMark(type)
      },
    },
    toMarkdown: {
      match: pmMark(SIZE_MARK_NAME),
      runner: (state: S, mark: Mark, node: PMNode) => {
        openSizeMark(state as unknown as NestingState, mark, node, Number(mark.attrs["size"]))
      },
    },
  }
}

export const colorSchema = new Schema({
  nodes: {
    doc: {
      content: "block+",
      parseMarkdown: { match: md("root"), runner: (state: P, node: MdRaw, type: never) => state.injectRoot(node as never, type) },
      toMarkdown: {
        match: pm("doc"),
        runner: (state: S, node: PMNode) => {
          setNestingPlan(state, planColorNesting(node))
          state.openNode("root").next(node.content)
        },
      },
    },
    paragraph: {
      group: "block",
      content: "inline*",
      parseMarkdown: { match: md("paragraph"), runner: (state: P, node: MdRaw, type: never) => state.openNode(type).next(node.children as never).closeNode() },
      toMarkdown: { match: pm("paragraph"), runner: (state: S, node: PMNode) => state.openNode("paragraph").next(node.content).closeNode() },
    },
    heading: {
      group: "block",
      content: "inline*",
      attrs: { level: { default: 1 } },
      parseMarkdown: { match: md("heading"), runner: (state: P, node: MdRaw, type: never) => state.openNode(type, { level: node.depth }).next(node.children as never).closeNode() },
      toMarkdown: { match: pm("heading"), runner: (state: S, node: PMNode) => state.openNode("heading", undefined, { depth: node.attrs["level"] }).next(node.content).closeNode() },
    },
    bullet_list: {
      group: "block",
      content: "list_item+",
      parseMarkdown: { match: (node: MdRaw) => node.type === "list", runner: (state: P, node: MdRaw, type: never) => state.openNode(type).next(node.children as never).closeNode() },
      toMarkdown: { match: pm("bullet_list"), runner: (state: S, node: PMNode) => state.openNode("list", undefined, { ordered: false, spread: false }).next(node.content).closeNode() },
    },
    list_item: {
      content: "paragraph block*",
      attrs: { checked: { default: null } },
      defining: true,
      parseMarkdown: {
        match: md("listItem"),
        runner: (state: P, node: MdRaw, type: never) => state.openNode(type, { checked: typeof node.checked === "boolean" ? node.checked : null }).next(node.children as never).closeNode(),
      },
      toMarkdown: {
        match: pm("list_item"),
        runner: (state: S, node: PMNode) =>
          state.openNode("listItem", undefined, { spread: false, ...(typeof node.attrs["checked"] === "boolean" ? { checked: node.attrs["checked"] } : {}) }).next(node.content).closeNode(),
      },
    },
    blockquote: {
      group: "block",
      content: "block+",
      defining: true,
      parseMarkdown: { match: md("blockquote"), runner: (state: P, node: MdRaw, type: never) => state.openNode(type).next(node.children as never).closeNode() },
      toMarkdown: { match: pm("blockquote"), runner: (state: S, node: PMNode) => state.openNode("blockquote").next(node.content).closeNode() },
    },
    toggle_title: {
      ...TOGGLE_TITLE_SPEC,
      parseMarkdown: { match: () => false, runner: () => undefined },
      toMarkdown: { match: () => false, runner: () => undefined },
    },
    // The same runners as `toggle/toggle-schema.ts`.
    toggle_block: {
      ...TOGGLE_BLOCK_SPEC,
      parseMarkdown: {
        match: md(TOGGLE_MDAST_TYPE),
        runner: (state: P, node: MdRaw, type: never) => {
          const toggle = node as unknown as MdNode
          state.openNode(type, { color: toggle.color ?? null })
          state.openNode(colorSchema.nodes["toggle_title"] as never, { level: toggle.level ?? 0 })
          if (toggle.title) state.addText(toggle.title)
          state.closeNode()
          if ((toggle.children ?? []).length > 0) state.next(toggle.children as never)
          else state.addNode(colorSchema.nodes["paragraph"] as never)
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
    code_block: {
      group: "block",
      content: "text*",
      marks: "",
      code: true,
      attrs: { language: { default: "" } },
      parseMarkdown: {
        match: md("code"),
        runner: (state: P, node: MdRaw, type: never) => {
          state.openNode(type, { language: node.lang ?? "" })
          if (node.value) state.addText(node.value)
          state.closeNode()
        },
      },
      toMarkdown: { match: pm("code_block"), runner: (state: S, node: PMNode) => state.addNode("code", undefined, node.content.firstChild?.text ?? "", { lang: node.attrs["language"] || null }) },
    },
    // The inline HTML node of `@milkdown/preset-commonmark` (`node/html.ts`).
    html: {
      group: "inline",
      inline: true,
      atom: true,
      attrs: { value: { default: "" } },
      parseMarkdown: { match: md("html"), runner: (state: P, node: MdRaw, type: never) => state.addNode(type, { value: node.value ?? "" }) },
      toMarkdown: { match: pm("html"), runner: (state: S, node: PMNode) => state.addNode("html", undefined, String(node.attrs["value"])) },
    },
    text: {
      group: "inline",
      parseMarkdown: { match: md("text"), runner: (state: P, node: MdRaw) => state.addText(node.value ?? "") },
      toMarkdown: { match: pm("text"), runner: (state: S, node: PMNode) => state.addNode("text", undefined, node.text) },
    },
  },
  marks: {
    // The order of `@milkdown/preset-commonmark`, `preset-gfm`, the
    // highlight, then the colours, as in `editor/create-editor.ts`.
    emphasis: simpleMark("emphasis", "emphasis"),
    strong: simpleMark("strong", "strong"),
    inlineCode: {
      priority: 100,
      code: true,
      inclusive: false,
      parseMarkdown: {
        match: md("inlineCode"),
        runner: (state: P, node: MdRaw, type: never) => {
          state.openMark(type)
          state.addText(node.value ?? "")
          state.closeMark(type)
        },
      },
      toMarkdown: {
        match: pmMark("inlineCode"),
        runner: (state: S, mark: Mark, node: PMNode) => {
          state.withMark(mark, "inlineCode", node.text || "")
          return true
        },
      },
    },
    link: {
      attrs: { href: { default: "" }, title: { default: null } },
      inclusive: false,
      parseMarkdown: {
        match: md("link"),
        runner: (state: P, node: MdRaw, type: never) => {
          state.openMark(type, { href: node.url, title: node.title })
          state.next(node.children as never)
          state.closeMark(type)
        },
      },
      toMarkdown: {
        match: pmMark("link"),
        runner: (state: S, mark: Mark) => {
          state.withMark(mark, "link", undefined, { title: mark.attrs["title"], url: mark.attrs["href"] })
        },
      },
    },
    strike_through: simpleMark("delete", "strike_through"),
    highlight: simpleMark("highlight", "highlight"),
    textColor: colorMark("text"),
    backgroundColor: colorMark("background"),
    fontSize: sizeMark(),
  },
})
