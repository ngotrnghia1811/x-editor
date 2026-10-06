import { Schema, type Node as ProseMirrorNode } from "@milkdown/kit/prose/model"
import { prosemirrorToYXmlFragment, yXmlFragmentToProseMirrorRootNode } from "y-prosemirror"
import { describe, expect, it } from "vitest"
import * as Y from "yjs"
import { documentStateFromTemplate } from "../src/documents/template-copy"
import { PROSEMIRROR_FRAGMENT_NAME } from "../src/search/plain-text"

// Unit 27D, W2: "New from template" copies the Yjs content of the template,
// not a Markdown round trip. These tests write a real ProseMirror document
// into a `Y.Doc` with the same `y-prosemirror` code that the editor uses,
// copy it, and read the copy back as a ProseMirror document. The node and
// mark names match `@milkdown/preset-commonmark` (`heading` with `level`,
// `bullet_list`, `list_item`, `code_block` with `language`, `link` with
// `href`, `strong`, `emphasis`).
const schema = new Schema({
  nodes: {
    doc: { content: "block+" },
    paragraph: { group: "block", content: "inline*" },
    heading: { group: "block", content: "inline*", attrs: { level: { default: 1 } } },
    bullet_list: { group: "block", content: "list_item+" },
    list_item: { content: "paragraph block*", attrs: { checked: { default: null } } },
    code_block: { group: "block", content: "text*", marks: "", attrs: { language: { default: "" } } },
    text: { group: "inline" },
  },
  marks: {
    strong: {},
    emphasis: {},
    link: { attrs: { href: {}, title: { default: null } } },
  },
})

const strong = schema.marks.strong!.create()
const link = (href: string) => schema.marks.link!.create({ href })

function templateDocument(): ProseMirrorNode {
  const p = (...content: ProseMirrorNode[]) => schema.nodes.paragraph!.create(null, content)
  const t = (text: string, marks: readonly ReturnType<typeof link>[] = []) => schema.text(text, marks)
  return schema.nodes.doc!.create(null, [
    schema.nodes.heading!.create({ level: 1 }, [t("Meeting {{date}}")]),
    p(t("Started at "), t("{{time}}", [strong]), t(" for "), t("{{title}}", [link("x-editor://doc/abc")])),
    schema.nodes.bullet_list!.create(null, [
      schema.nodes.list_item!.create({ checked: false }, [p(t("Ask about {{date}}"))]),
      schema.nodes.list_item!.create(null, [p(t("Read the "), t("plan", [link("https://example.com/")]))]),
    ]),
    schema.nodes.code_block!.create({ language: "ts" }, [t("const day = \"{{date}}\"")]),
    p(t("Split {{da"), t("te}} stays", [strong])),
  ])
}

function templateState(theme = "nord"): Uint8Array {
  const doc = new Y.Doc()
  prosemirrorToYXmlFragment(templateDocument(), doc.getXmlFragment(PROSEMIRROR_FRAGMENT_NAME))
  doc.getMap("meta").set("theme", theme)
  doc.getMap("meta").set("frontmatterExtras", { entries: [{ key: "tags", value: "plan" }], themeIndex: null })
  return Y.encodeStateAsUpdate(doc)
}

function readBack(state: Uint8Array): { node: ProseMirrorNode; meta: Record<string, unknown>; doc: Y.Doc } {
  const doc = new Y.Doc()
  Y.applyUpdate(doc, state)
  return { node: yXmlFragmentToProseMirrorRootNode(doc.getXmlFragment(PROSEMIRROR_FRAGMENT_NAME), schema), meta: doc.getMap("meta").toJSON(), doc }
}

const values = { date: "2026-10-05", time: "09:30", title: "Weekly sync 2026-10-05" }

describe("documentStateFromTemplate (Unit 27D)", () => {
  it("fills {{date}}, {{time}}, and {{title}} in every block, and keeps the mark around each one", () => {
    const { node } = readBack(documentStateFromTemplate(templateState(), values))
    const blocks: string[] = []
    node.forEach((child) => blocks.push(child.textContent))
    expect(blocks).toEqual([
      "Meeting 2026-10-05",
      "Started at 09:30 for Weekly sync 2026-10-05",
      "Ask about 2026-10-05Read the plan",
      'const day = "2026-10-05"',
      "Split {{date}} stays",
    ])
    const paragraph = node.child(1)
    expect(paragraph.child(1).text).toBe("09:30")
    expect(paragraph.child(1).marks.map((mark) => mark.type.name)).toEqual(["strong"])
    expect(paragraph.child(3).text).toBe("Weekly sync 2026-10-05")
    expect(paragraph.child(3).marks[0]?.attrs["href"]).toBe("x-editor://doc/abc")
  })

  it("keeps every node, attribute, and mark of the template: the copy with the values of the template text is the template", () => {
    const template = templateDocument()
    // With values that write each placeholder back, the copy must equal the
    // template node for node.
    const same = { date: "{{date}}", time: "{{time}}", title: "{{title}}" }
    const { node } = readBack(documentStateFromTemplate(templateState(), same))
    expect(node.toJSON()).toEqual(template.toJSON())
    expect(node.child(0).attrs["level"]).toBe(1)
    expect(node.child(3).attrs["language"]).toBe("ts")
    expect(node.child(2).child(0).attrs["checked"]).toBe(false)
  })

  it("copies the theme and the front matter keys, and leaves the template unchanged", () => {
    const state = templateState("dracula")
    const before = readBack(state).node.toJSON()
    const { meta } = readBack(documentStateFromTemplate(state, values))
    expect(meta).toEqual({ theme: "dracula", frontmatterExtras: { entries: [{ key: "tags", value: "plan" }], themeIndex: null } })
    expect(readBack(state).node.toJSON()).toEqual(before)
  })

  it("makes a document that shares no Yjs history with the template", () => {
    const state = templateState()
    const source = new Y.Doc()
    Y.applyUpdate(source, state)
    const copy = readBack(documentStateFromTemplate(state, values)).doc
    const sourceClients = new Set(Y.decodeStateVector(Y.encodeStateVector(source)).keys())
    const copyClients = [...Y.decodeStateVector(Y.encodeStateVector(copy)).keys()]
    expect(copyClients.filter((client) => sourceClients.has(client))).toEqual([])
  })

  it("gives an empty document for an empty template, and throws for a state that does not parse", () => {
    const empty = Y.encodeStateAsUpdate(new Y.Doc())
    expect(readBack(documentStateFromTemplate(empty, values)).doc.getXmlFragment(PROSEMIRROR_FRAGMENT_NAME).length).toBe(0)
    expect(() => documentStateFromTemplate(new Uint8Array([255, 1, 2]), values)).toThrow()
  })
})
