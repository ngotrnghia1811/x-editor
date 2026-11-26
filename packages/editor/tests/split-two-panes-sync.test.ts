import type { Node as PMNode } from "@milkdown/kit/prose/model"
import { EditorState } from "@milkdown/kit/prose/state"
import { prosemirrorToYXmlFragment, updateYFragment, yXmlFragmentToProseMirrorRootNode, ySyncPluginKey } from "y-prosemirror"
import * as Y from "yjs"
import { describe, expect, it } from "vitest"
import { blocksSchema, docOf, h, p, shape, startOf } from "./blocks-test-schema"

// Unit 38C: the same document in two panes. The harness is the one of
// `columns-sync.test.ts` (y-prosemirror with no DOM). A pane is a reader and
// a writer of one fragment, the way the binding of `@milkdown/plugin-collab`
// is. The real two-editor proof runs in a browser: `scripts/verify-split-browser.mjs`.

const fragmentOf = (doc: Y.Doc): Y.XmlFragment => doc.getXmlFragment("prosemirror")
const read = (doc: Y.Doc): PMNode => yXmlFragmentToProseMirrorRootNode(fragmentOf(doc), blocksSchema)
const write = (doc: Y.Doc, next: PMNode): void =>
  doc.transact(() => {
    updateYFragment(doc, fragmentOf(doc), next, { mapping: new Map(), isOMark: new Map() })
  }, ySyncPluginKey)
const sync = (from: Y.Doc, to: Y.Doc): void => Y.applyUpdate(to, Y.encodeStateAsUpdate(from, Y.encodeStateVector(to)))
const stateOf = (doc: PMNode): EditorState => EditorState.create({ doc, schema: blocksSchema })

// One pane types `text` at the end of `anchor` in its view of `doc`.
function typeAfter(doc: Y.Doc, anchor: string, text: string): void {
  const view = read(doc)
  write(doc, stateOf(view).tr.insertText(text, startOf(view, anchor) + anchor.length).doc)
}

function countOf(doc: Y.Doc, needle: string): number {
  return shape(read(doc)).split(needle).length - 1
}

describe("one document in two panes (one Y.Doc)", () => {
  it("shows the text once in both panes after the first pane seeds it", () => {
    const doc = new Y.Doc()
    prosemirrorToYXmlFragment(docOf(h(1, "Plan"), p("alpha")), fragmentOf(doc))
    // Pane B opens later on the same Y.Doc and reads it. It must not seed.
    const paneA = read(doc)
    const paneB = read(doc)
    expect(shape(paneA)).toBe("h1:Plan p:alpha")
    expect(shape(paneB)).toBe("h1:Plan p:alpha")
    expect(countOf(doc, "alpha")).toBe(1)
  })

  it("keeps each edit once when the two panes type in turn", () => {
    const doc = new Y.Doc()
    prosemirrorToYXmlFragment(docOf(h(1, "Plan"), p("alpha")), fragmentOf(doc))
    typeAfter(doc, "alpha", " from A")
    typeAfter(doc, "Plan", " B")
    typeAfter(doc, "alpha from A", " again")
    expect(shape(read(doc))).toBe("h1:Plan B p:alpha from A again")
    expect(countOf(doc, "alpha")).toBe(1)
    expect(countOf(doc, "Plan")).toBe(1)
  })

  it("lets the second pane open after edits and see all of them once", () => {
    const doc = new Y.Doc()
    prosemirrorToYXmlFragment(docOf(p("first")), fragmentOf(doc))
    typeAfter(doc, "first", " second")
    expect(shape(read(doc))).toBe("p:first second")
    expect(countOf(doc, "first")).toBe(1)
  })
})

describe("one document through two connections that converge", () => {
  it("merges concurrent edits of two clients once", () => {
    const a = new Y.Doc()
    const b = new Y.Doc()
    prosemirrorToYXmlFragment(docOf(h(1, "Plan"), p("alpha"), p("beta")), fragmentOf(a))
    sync(a, b)

    // Both panes edit before they see the other edit.
    typeAfter(a, "alpha", " from A")
    typeAfter(b, "beta", " from B")
    sync(a, b)
    sync(b, a)
    const expected = "h1:Plan p:alpha from A p:beta from B"
    expect(shape(read(a))).toBe(expected)
    expect(shape(read(b))).toBe(expected)
    expect(countOf(a, "alpha")).toBe(1)
    expect(countOf(b, "beta")).toBe(1)
  })

  it("does not double the seed when a second client joins a filled room", () => {
    const a = new Y.Doc()
    prosemirrorToYXmlFragment(docOf(p("seed text")), fragmentOf(a))
    const b = new Y.Doc()
    sync(a, b)
    sync(b, a)
    expect(shape(read(a))).toBe("p:seed text")
    expect(shape(read(b))).toBe("p:seed text")
    expect(countOf(b, "seed text")).toBe(1)
  })

  it("applies the same update twice with no doubled text", () => {
    const a = new Y.Doc()
    const b = new Y.Doc()
    prosemirrorToYXmlFragment(docOf(p("once")), fragmentOf(a))
    const update = Y.encodeStateAsUpdate(a)
    Y.applyUpdate(b, update)
    Y.applyUpdate(b, update)
    expect(shape(read(b))).toBe("p:once")
  })
})
