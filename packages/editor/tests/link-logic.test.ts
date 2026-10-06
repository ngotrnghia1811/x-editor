import type { Node as PMNode } from "@milkdown/kit/prose/model"
import { EditorState, TextSelection } from "@milkdown/kit/prose/state"
import { describe, expect, it } from "vitest"
import { documentIdFromHref, documentLinkHref, isDocumentLinkId } from "../src/links/document-link"
import {
  brokenLinkRanges,
  documentLinkAt,
  documentLinkRanges,
  endsWithTrigger,
  firstLinkTo,
  MAX_PICKER_ROWS,
  pickerQueryAt,
  pickerRows,
  restoreReplacedDocumentLinks,
  withoutDocumentLinks,
} from "../src/links/link-logic"
import { parseImportedMarkdown } from "../src/file-transfer/import-content"
import { parseMarkdown, serializeMarkdown } from "../src/markdown/pipeline"
import { testSchema } from "./pm-test-schema"

// Unit 27C, W3: the rules of the document links on a real ProseMirror
// document of the test schema, with no editor and no DOM.
const { doc, paragraph, code_block: codeBlock } = testSchema.nodes
const { link, strong, inlineCode } = testSchema.marks
const ID_A = "6f1c2b3a-1111-4222-8333-944445555666"
const ID_B = "7a2d3c4b-2222-4333-9444-a55556666777"

function docLink(id: string, text: string, extra: ReturnType<typeof strong.create>[] = []): PMNode {
  return testSchema.text(text, [...extra, link!.create({ href: documentLinkHref(id) })])
}

function paragraphOf(...nodes: PMNode[]): PMNode {
  return paragraph!.create(null, nodes)
}

function docOf(...blocks: PMNode[]): PMNode {
  return doc!.create(null, blocks)
}

describe("document link address", () => {
  it("reads the id of x-editor://doc/<id> and refuses every other address", () => {
    expect(documentIdFromHref(`x-editor://doc/${ID_A}`)).toBe(ID_A)
    expect(documentIdFromHref("x-editor://doc/my-room_2")).toBe("my-room_2")
    for (const href of ["https://example.com", "x-editor://doc/", "x-editor://doc/__index", "x-editor://doc/a/b", "x-editor://doc/a b", "x-editor://file/abc", "javascript:alert(1)", 7, null]) {
      expect(documentIdFromHref(href), String(href)).toBeNull()
    }
    expect(isDocumentLinkId("x".repeat(128))).toBe(true)
    expect(isDocumentLinkId("x".repeat(129))).toBe(false)
  })
})

describe("the [[ picker", () => {
  it("reads the filter text after [[ up to the cursor", () => {
    const d = docOf(paragraphOf(testSchema.text("See [[Meet")))
    // Positions: 1 is the start of the paragraph text, "[[" starts at 5.
    expect(pickerQueryAt(d, 5, 7)).toBe("")
    expect(pickerQueryAt(d, 5, 11)).toBe("Meet")
  })

  it("closes when the [[ is gone, the cursor moved before it, the text holds ], or the cursor left the block", () => {
    const d = docOf(paragraphOf(testSchema.text("See [x Meet]")), paragraphOf(testSchema.text("[[next")))
    expect(pickerQueryAt(d, 5, 9)).toBeNull()
    const open = docOf(paragraphOf(testSchema.text("See [[Me]et")), paragraphOf(testSchema.text("other")))
    expect(pickerQueryAt(open, 5, 6)).toBeNull()
    expect(pickerQueryAt(open, 5, 12)).toBeNull()
    expect(pickerQueryAt(open, 5, 16)).toBeNull()
    expect(pickerQueryAt(docOf(paragraphOf(testSchema.text(`[[${"x".repeat(81)}`))), 1, 84)).toBeNull()
  })

  it("never opens in a code block, in inline code, or inside a link", () => {
    const state = (d: PMNode, head: number) => EditorState.create({ doc: d, selection: TextSelection.create(d, head) })
    expect(endsWithTrigger(state(docOf(paragraphOf(testSchema.text("a [["))), 5), 5)).toBe(true)
    expect(endsWithTrigger(state(docOf(codeBlock!.create(null, testSchema.text("a [["))), 5), 5)).toBe(false)
    expect(endsWithTrigger(state(docOf(paragraphOf(testSchema.text("a [[", [inlineCode!.create()]))), 5), 5)).toBe(false)
    expect(endsWithTrigger(state(docOf(paragraphOf(docLink(ID_A, "a [[x"))), 5), 5)).toBe(false)
    expect(endsWithTrigger(state(docOf(paragraphOf(testSchema.text("a ["))), 4), 4)).toBe(false)
  })

  it("lists the documents whose title holds the text, in the sidebar order, with no row for the open document", () => {
    const documents = [
      { id: "open", title: "Meeting today" },
      { id: "a", title: "Meeting notes" },
      { id: "b", title: "Shopping" },
      { id: "c", title: "Old meeting" },
    ]
    expect(pickerRows(documents, "meet", "open").map((row) => row.id)).toEqual(["a", "c"])
    expect(pickerRows(documents, "", "open").map((row) => row.id)).toEqual(["a", "b", "c"])
    const many = Array.from({ length: 80 }, (_, index) => ({ id: `d${index}`, title: `Doc ${index}` }))
    expect(pickerRows(many, "doc", null)).toHaveLength(MAX_PICKER_ROWS)
  })
})

describe("document links in a document", () => {
  const d = docOf(
    paragraphOf(testSchema.text("Go to "), docLink(ID_A, "Alpha "), docLink(ID_A, "plan", [strong!.create()]), testSchema.text(" and "), docLink(ID_B, "Beta")),
    paragraphOf(testSchema.text("A web "), testSchema.text("link", [link!.create({ href: "https://example.com" })])),
  )

  it("finds each link once, with text of two marks as one link, and no web link", () => {
    expect(documentLinkRanges(d, link!)).toEqual([
      { from: 7, to: 17, id: ID_A },
      { from: 22, to: 26, id: ID_B },
    ])
    expect(documentLinkAt(d, link!, 10)?.id).toBe(ID_A)
    expect(documentLinkAt(d, link!, 3)).toBeNull()
    expect(firstLinkTo(d, link!, ["other", ID_B])?.from).toBe(22)
  })

  it("marks a link as broken when its id resolves to no document", () => {
    expect(brokenLinkRanges(d, link!, (id) => (id === ID_A ? ID_A : null))).toEqual([{ from: 22, to: 26, id: ID_B }])
  })

  it("writes a document link as its text only for the export, and keeps the web link and the bold mark", () => {
    const exported = withoutDocumentLinks(d, link!)
    expect(documentLinkRanges(exported, link!)).toEqual([])
    expect(exported.textContent).toBe(d.textContent)
    const marks: string[] = []
    exported.descendants((node) => {
      if (node.isText) marks.push(`${node.text}:${node.marks.map((mark) => (mark.type.name === "link" ? mark.attrs["href"] : mark.type.name)).join(",")}`)
    })
    expect(marks).toContain("plan:strong")
    expect(marks).toContain("link:https://example.com")
    expect(withoutDocumentLinks(paragraphOf(testSchema.text("none")), link!).textContent).toBe("none")
  })

  it("puts a document link back when the Crepe tooltip replaced it with an empty address", () => {
    const start = docOf(paragraphOf(testSchema.text("x "), docLink(ID_A, "Alpha"), testSchema.text(" y")))
    const oldState = EditorState.create({ doc: start })
    // What the edit form of the tooltip does after the sanitizer: remove the
    // mark, and add a link mark with the empty address.
    const tr = oldState.tr.removeMark(3, 8, link!).addMark(3, 8, link!.create({ href: "" }))
    const newState = oldState.apply(tr)
    const fix = restoreReplacedDocumentLinks([tr], oldState, newState, link!)
    expect(fix).not.toBeNull()
    const fixed = newState.apply(fix!)
    expect(documentLinkRanges(fixed.doc, link!)).toEqual([{ from: 3, to: 8, id: ID_A }])
  })

  it("leaves a change to a web address, a removed link, and a plain edit alone", () => {
    const start = docOf(paragraphOf(testSchema.text("x "), docLink(ID_A, "Alpha"), testSchema.text(" y")))
    const oldState = EditorState.create({ doc: start })
    for (const tr of [
      oldState.tr.removeMark(3, 8, link!).addMark(3, 8, link!.create({ href: "https://example.com" })),
      oldState.tr.removeMark(3, 8, link!),
      oldState.tr.insertText("z", 1),
    ]) {
      expect(restoreReplacedDocumentLinks([tr], oldState, oldState.apply(tr), link!)).toBeNull()
    }
  })
})

// Unit 27C: the remark pipeline of Milkdown parses and writes the Markdown.
// It keeps the address of a link as it is, so the stored form survives a
// save, a reload, and an import. The sanitizer runs only where the page
// draws the link (`links/link-schema.ts`).
describe("the stored form in Markdown", () => {
  const stored = `See [Meeting notes](x-editor://doc/${ID_A}) and [the web](https://example.com).\n`

  it("keeps an x-editor://doc/ link through a parse and a write", () => {
    const parsed = parseMarkdown(stored)
    expect(serializeMarkdown(parsed)).toBe(stored)
    const linkNode = (parsed.tree.children[0] as { children: Array<{ type: string; url?: string }> }).children.find((node) => node.type === "link")
    expect(linkNode?.url).toBe(`x-editor://doc/${ID_A}`)
  })

  it("keeps the link in the body of an imported file", () => {
    expect(parseImportedMarkdown(`---\ntheme: nord\n---\n${stored}`).body).toContain(`(x-editor://doc/${ID_A})`)
  })
})
