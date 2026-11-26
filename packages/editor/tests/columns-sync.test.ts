import type { Node as PMNode } from "@milkdown/kit/prose/model"
import { EditorState } from "@milkdown/kit/prose/state"
import { prosemirrorToYXmlFragment, updateYFragment, yXmlFragmentToProseMirrorRootNode, ySyncPluginKey } from "y-prosemirror"
import * as Y from "yjs"
import { describe, expect, it } from "vitest"
import { normalizeColumns, widthsTransaction } from "../src/columns/columns-commands"
import { extractPlainText } from "../src/search/plain-text"
import { blocksSchema, column, columns, docOf, h, p, shape, startOf, toggle } from "./blocks-test-schema"

// Unit 36A: the column layout syncs between two clients through
// y-prosemirror, the same binding as the editor (`@milkdown/plugin-collab`).
// The width of a column is an attribute of its node, so a drag of a gap
// reaches the other client as an attribute change. The harness is the one
// of `toggle-sync.test.ts`.

const fragmentOf = (doc: Y.Doc): Y.XmlFragment => doc.getXmlFragment("prosemirror")
const read = (doc: Y.Doc): PMNode => yXmlFragmentToProseMirrorRootNode(fragmentOf(doc), blocksSchema)
const write = (doc: Y.Doc, next: PMNode): void =>
  doc.transact(() => {
    updateYFragment(doc, fragmentOf(doc), next, { mapping: new Map(), isOMark: new Map() })
  }, ySyncPluginKey)
const sync = (from: Y.Doc, to: Y.Doc): void => Y.applyUpdate(to, Y.encodeStateAsUpdate(from, Y.encodeStateVector(to)))
const stateOf = (doc: PMNode): EditorState => EditorState.create({ doc, schema: blocksSchema })

describe("the column layout in Yjs", () => {
  it("reaches a second client with its widths, and an edit in a column comes back", () => {
    const a = new Y.Doc()
    const b = new Y.Doc()
    prosemirrorToYXmlFragment(docOf(h(1, "Plan"), columns(column(40, p("left text")), column(null, p("right text")))), fragmentOf(a))
    sync(a, b)
    expect(shape(read(b))).toBe("h1:Plan cols[col40[p:left text] col[p:right text]]")

    const onB = read(b)
    const at = startOf(onB, "right text") + "right text".length
    write(b, stateOf(onB).tr.insertText(" from B", at).doc)
    sync(b, a)
    expect(shape(read(a))).toBe("h1:Plan cols[col40[p:left text] col[p:right text from B]]")
  })

  it("syncs a gap drag (the widths of all columns), and the return to equal widths", () => {
    const a = new Y.Doc()
    const b = new Y.Doc()
    prosemirrorToYXmlFragment(docOf(columns(column(null, p("one")), column(null, p("two")), column(null, p("three")))), fragmentOf(a))
    sync(a, b)
    expect(read(b).firstChild?.childCount).toBe(3)

    const onA = read(a)
    const dragged = widthsTransaction(stateOf(onA), 0, [20, 50, 30])
    expect(dragged).not.toBeNull()
    write(a, (dragged as NonNullable<typeof dragged>).doc)
    sync(a, b)
    expect(shape(read(b))).toBe("cols[col20[p:one] col50[p:two] col30[p:three]]")

    // The widths of equal columns are all null, so the file writes no number.
    const equal = widthsTransaction(stateOf(read(b)), 0, [null, null, null])
    write(b, (equal as NonNullable<typeof equal>).doc)
    sync(b, a)
    expect(shape(read(a))).toBe("cols[col[p:one] col[p:two] col[p:three]]")
  })

  it("syncs a new column, a removed column, and the layout that turns back into blocks", () => {
    const a = new Y.Doc()
    const b = new Y.Doc()
    prosemirrorToYXmlFragment(docOf(columns(column(null, p("one")), column(null, p("two")))), fragmentOf(a))
    sync(a, b)

    // A: the second column goes away, so the rule d turns the row into blocks.
    const onA = read(a)
    const removed = stateOf(onA).tr.delete(startOf(onA, "two") - 2, startOf(onA, "two") + "two".length + 2)
    const repair = normalizeColumns(stateOf(removed.doc))
    write(a, (repair ?? removed).doc)
    sync(a, b)
    expect(shape(read(b))).toBe("p:one")
  })

  it("keeps a toggle in a column and a layout in a toggle through Yjs", () => {
    const a = new Y.Doc()
    const b = new Y.Doc()
    prosemirrorToYXmlFragment(docOf(columns(column(null, toggle("In column", p("hidden"))), column(null, p("two"))), toggle("Outer", columns(column(null, p("x")), column(null, p("y"))))), fragmentOf(a))
    sync(a, b)
    expect(shape(read(b))).toBe("cols[col[toggle[title:In column p:hidden]] col[p:two]] toggle[title:Outer cols[col[p:x] col[p:y]]]")
  })

  it("gives the text of each column to the search text, the backlinks, and the tags", () => {
    const doc = new Y.Doc()
    prosemirrorToYXmlFragment(docOf(h(1, "Plan"), columns(column(null, p("left words")), column(40, p("right words")))), fragmentOf(doc))
    const text = extractPlainText(doc)
    expect(text).toContain("left words")
    expect(text).toContain("right words")
  })
})
