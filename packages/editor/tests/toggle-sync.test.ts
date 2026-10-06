import type { Node as PMNode } from "@milkdown/kit/prose/model"
import { EditorState } from "@milkdown/kit/prose/state"
import { prosemirrorToYXmlFragment, updateYFragment, yXmlFragmentToProseMirrorRootNode, ySyncPluginKey } from "y-prosemirror"
import * as Y from "yjs"
import { describe, expect, it } from "vitest"
import { extractPlainText, extractPlainTextWithLinks } from "../src/search/plain-text"
import { blocksSchema, docOf, h, p, shape, startOf, toggle } from "./blocks-test-schema"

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

  it("gives its title and its body to the search text, the backlinks, and the tags", () => {
    const a = new Y.Doc()
    prosemirrorToYXmlFragment(docOf(toggle("Title #tag", p("body words"))), fragmentOf(a))
    expect(extractPlainText(a)).toBe("Title #tag\nbody words\n\n")
    expect(extractPlainTextWithLinks(a).text).toBe("Title #tag\nbody words\n\n")
  })
})
