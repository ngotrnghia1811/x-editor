import { Schema, type Mark, type Node as PMNode } from "@milkdown/kit/prose/model"
import type { ParserState, SerializerState } from "@milkdown/kit/transformer"
import { parseImageNode, writeImageNode, type MdNode } from "../src/images/image-markdown"

// Unit 35A: a small schema with the real node names of the Milkdown presets
// and the real runners of the image node (`images/image-markdown.ts`), so
// the tests run the real parser and serializer of Milkdown with remark,
// with no editor and no DOM. This file's name does not match `*.test.ts`.

type P = ParserState
type S = SerializerState
type MdRaw = { type: string; children?: MdRaw[]; value?: string; depth?: number; url?: string; title?: string; lang?: string }

const md = (name: string) => (node: MdRaw) => node.type === name
const pm = (name: string) => (node: PMNode) => node.type.name === name

export const imageSchema = new Schema({
  nodes: {
    doc: {
      content: "block+",
      parseMarkdown: { match: md("root"), runner: (state: P, node: MdRaw, type: never) => state.injectRoot(node as never, type) },
      toMarkdown: {
        match: pm("doc"),
        runner: (state: S, node: PMNode) => {
          state.openNode("root")
          state.next(node.content)
        },
      },
    },
    paragraph: {
      content: "inline*",
      group: "block",
      parseMarkdown: {
        match: md("paragraph"),
        runner: (state: P, node: MdRaw, type: never) => {
          state.openNode(type)
          if (node.children && node.children.length > 0) state.next(node.children as never)
          state.closeNode()
        },
      },
      toMarkdown: {
        match: pm("paragraph"),
        runner: (state: S, node: PMNode) => {
          state.openNode("paragraph")
          if (node.childCount > 0) state.next(node.content)
          state.closeNode()
        },
      },
    },
    blockquote: {
      content: "block+",
      group: "block",
      parseMarkdown: {
        match: md("blockquote"),
        runner: (state: P, node: MdRaw, type: never) => {
          state.openNode(type).next(node.children as never).closeNode()
        },
      },
      toMarkdown: {
        match: pm("blockquote"),
        runner: (state: S, node: PMNode) => {
          state.openNode("blockquote").next(node.content).closeNode()
        },
      },
    },
    bullet_list: {
      content: "list_item+",
      group: "block",
      parseMarkdown: {
        match: (node: MdRaw) => node.type === "list",
        runner: (state: P, node: MdRaw, type: never) => {
          state.openNode(type).next(node.children as never).closeNode()
        },
      },
      toMarkdown: {
        match: pm("bullet_list"),
        runner: (state: S, node: PMNode) => {
          state.openNode("list", undefined, { ordered: false, spread: false }).next(node.content).closeNode()
        },
      },
    },
    list_item: {
      content: "block+",
      parseMarkdown: {
        match: md("listItem"),
        runner: (state: P, node: MdRaw, type: never) => {
          state.openNode(type).next(node.children as never).closeNode()
        },
      },
      toMarkdown: {
        match: pm("list_item"),
        runner: (state: S, node: PMNode) => {
          state.openNode("listItem", undefined, { spread: false }).next(node.content).closeNode()
        },
      },
    },
    code_block: {
      content: "text*",
      group: "block",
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
      toMarkdown: {
        match: pm("code_block"),
        runner: (state: S, node: PMNode) => {
          state.addNode("code", undefined, node.textContent, { lang: node.attrs["language"] })
        },
      },
    },
    text: {
      group: "inline",
      parseMarkdown: { match: md("text"), runner: (state: P, node: MdRaw) => void state.addText(node.value ?? "") },
      toMarkdown: { match: pm("text"), runner: (state: S, node: PMNode) => void state.addNode("text", undefined, node.text ?? "") },
    },
    html: {
      inline: true,
      group: "inline",
      atom: true,
      attrs: { value: { default: "" } },
      parseMarkdown: { match: md("html"), runner: (state: P, node: MdRaw, type: never) => void state.addNode(type, { value: node.value ?? "" }) },
      toMarkdown: { match: pm("html"), runner: (state: S, node: PMNode) => void state.addNode("html", undefined, String(node.attrs["value"])) },
    },
    image: {
      inline: true,
      group: "inline",
      atom: true,
      attrs: { src: { default: "" }, alt: { default: "" }, title: { default: "" }, width: { default: null }, align: { default: null }, href: { default: null } },
      parseMarkdown: { match: md("image"), runner: (state: P, node: MdRaw, type: never) => parseImageNode(state, node as unknown as MdNode, type) },
      toMarkdown: { match: pm("image"), runner: (state: S, node: PMNode) => writeImageNode(state, node) },
    },
  },
  marks: {
    inlineCode: {
      code: true,
      parseMarkdown: {
        match: md("inlineCode"),
        runner: (state: P, node: MdRaw, markType: never) => {
          state.openMark(markType)
          state.addText(node.value ?? "")
          state.closeMark(markType)
        },
      },
      toMarkdown: {
        match: (mark: Mark) => mark.type.name === "inlineCode",
        runner: (state: S, _mark: Mark, node: PMNode) => {
          state.addNode("inlineCode", undefined, node.text ?? "")
          return true
        },
      },
    },
    link: {
      attrs: { href: {}, title: { default: null } },
      parseMarkdown: {
        match: md("link"),
        runner: (state: P, node: MdRaw, type: never) => {
          state.openMark(type, { href: node.url ?? "", title: node.title ?? null })
          state.next(node.children as never)
          state.closeMark(type)
        },
      },
      toMarkdown: {
        match: (mark: Mark) => mark.type.name === "link",
        runner: (state: S, mark: Mark) => {
          state.withMark(mark, "link", undefined, { url: mark.attrs["href"], title: mark.attrs["title"] })
        },
      },
    },
  },
})
