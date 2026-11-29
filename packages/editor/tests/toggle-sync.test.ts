import type { Node as PMNode } from "@milkdown/kit/prose/model"
import { EditorState } from "@milkdown/kit/prose/state"
import { prosemirrorToYXmlFragment, updateYFragment, yXmlFragmentToProseMirrorRootNode, ySyncPluginKey } from "y-prosemirror"
import * as Y from "yjs"
import { describe, expect, it } from "vitest"
import { extractPlainText, extractPlainTextWithLinks } from "../src/search/plain-text"
import { blocksSchema, coloredToggle, docOf, h, headingToggle, p, shape, startOf, toggle } from "./blocks-test-schema"

// Unit 28C: the toggle block syncs between two clients through
// y-prosemirror, the same binding as the editor (`@milkdown/plugin-collab`).
// Each client writes its edits with `updateYFragment` and the origin of
// `ySyncPlugin`, and reads the fragment back into a ProseMirror document.
// The open state of a toggle is a view state, so it is not in the Yjs
// document at all.

const fragmentOf = (doc: Y.Doc): Y.XmlFragment => doc.getXmlFragment("prosemirror")
const read = (doc: Y.Doc): PMNode => yXmlFragmentToProseMirrorRootNode(fragmentOf(doc), blocksSchema)
const write = (doc: Y.Doc, next: PMNode): void =>
  doc.transact(() => {
    updateYFragment(doc, fragmentOf(doc), next, { mapping: new Map(), isOMark: new Map() })
  }, ySyncPluginKey)
const sync = (from: Y.Doc, to: Y.Doc): void => Y.applyUpdate(to, Y.encodeStateAsUpdate(from, Y.encodeStateVector(to)))

describe("the toggle block in Yjs", () => {
  it("reaches a second client, and an edit in its body comes back", () => {
    const a = new Y.Doc()
    const b = new Y.Doc()
    prosemirrorToYXmlFragment(docOf(h(1, "Plan"), toggle("Details", p("hidden text"))), fragmentOf(a))
    sync(a, b)
    expect(shape(read(b))).toBe("h1:Plan toggle[title:Details p:hidden text]")

    const onB = read(b)
    const at = startOf(onB, "hidden text") + "hidden text".length
    write(b, EditorState.create({ doc: onB }).tr.insertText(" from B", at).doc)
    sync(b, a)
    expect(shape(read(a))).toBe("h1:Plan toggle[title:Details p:hidden text from B]")

    const onA = read(a)
    write(a, EditorState.create({ doc: onA }).tr.insertText("New ", startOf(onA, "Details")).doc)
    sync(a, b)
    expect(shape(read(b))).toBe("h1:Plan toggle[title:New Details p:hidden text from B]")
  })

  // Unit 32A: the colour of a toggle is an attribute of the node, so an
  // edit of it reaches the other client as an attribute change, with the
  // body and its colours kept.
  it("syncs the colour of a toggle to a second client, a change of it, and its removal", () => {
    const a = new Y.Doc()
    const b = new Y.Doc()
    prosemirrorToYXmlFragment(docOf(toggle("Details", p("hidden text"))), fragmentOf(a))
    sync(a, b)
    expect(read(b).firstChild?.attrs["color"]).toBeNull()

    const onA = read(a)
    write(a, EditorState.create({ doc: onA }).tr.setNodeMarkup(0, undefined, { color: "yellow" }).doc)
    sync(a, b)
    expect(read(b).firstChild?.attrs["color"]).toBe("yellow")
    expect(shape(read(b))).toBe("toggle[title:Details p:hidden text]")

    const onB = read(b)
    write(b, EditorState.create({ doc: onB }).tr.setNodeMarkup(0, undefined, { color: "red" }).doc)
    sync(b, a)
    expect(read(a).firstChild?.attrs["color"]).toBe("red")

    write(a, EditorState.create({ doc: read(a) }).tr.setNodeMarkup(0, undefined, { color: null }).doc)
    sync(a, b)
    expect(read(b).firstChild?.attrs["color"]).toBeNull()
  })

  it("keeps the colour of each of two nested toggles in Yjs", () => {
    const a = new Y.Doc()
    const b = new Y.Doc()
    prosemirrorToYXmlFragment(docOf(coloredToggle("gray", "Outer", p("o"), coloredToggle("blue", "Inner", p("i")))), fragmentOf(a))
    sync(a, b)
    const outer = read(b).firstChild
    expect(outer?.attrs["color"]).toBe("gray")
    expect(outer?.child(2).attrs["color"]).toBe("blue")
  })

  // Unit 38J: the heading level of a title is an attribute of the title
  // node, so a change of it reaches the other client with the text, the
  // colour of the toggle, and the body kept.
  it("syncs the heading level of a toggle title to a second client, a change of it, and its removal", () => {
    const a = new Y.Doc()
    const b = new Y.Doc()
    prosemirrorToYXmlFragment(docOf(coloredToggle("blue", "Details", p("hidden text"))), fragmentOf(a))
    sync(a, b)
    expect(read(b).firstChild?.firstChild?.attrs["level"]).toBe(0)

    const setLevel = (doc: PMNode, level: number): PMNode => EditorState.create({ doc }).tr.setNodeMarkup(1, undefined, { level }).doc
    write(a, setLevel(read(a), 2))
    sync(a, b)
    expect(read(b).firstChild?.firstChild?.attrs["level"]).toBe(2)
    expect(read(b).firstChild?.attrs["color"]).toBe("blue")
    expect(shape(read(b))).toBe("toggle[title2:Details p:hidden text]")

    write(b, setLevel(read(b), 5))
    sync(b, a)
    expect(shape(read(a))).toBe("toggle[title5:Details p:hidden text]")

    write(a, setLevel(read(a), 0))
    sync(a, b)
    expect(shape(read(b))).toBe("toggle[title:Details p:hidden text]")
  })

  it("keeps a heading title and typing in it in Yjs", () => {
    const a = new Y.Doc()
    const b = new Y.Doc()
    prosemirrorToYXmlFragment(docOf(headingToggle(3, "Results", p("body"))), fragmentOf(a))
    sync(a, b)
    expect(shape(read(b))).toBe("toggle[title3:Results p:body]")
    const onB = read(b)
    write(b, EditorState.create({ doc: onB }).tr.insertText(" of B", startOf(onB, "Results") + "Results".length).doc)
    sync(b, a)
    expect(shape(read(a))).toBe("toggle[title3:Results of B p:body]")
  })

  it("gives its title and its body to the search text, the backlinks, and the tags", () => {
    const a = new Y.Doc()
    prosemirrorToYXmlFragment(docOf(toggle("Title #tag", p("body words"))), fragmentOf(a))
    expect(extractPlainText(a)).toBe("Title #tag\nbody words\n\n")
    expect(extractPlainTextWithLinks(a).text).toBe("Title #tag\nbody words\n\n")
  })
})
