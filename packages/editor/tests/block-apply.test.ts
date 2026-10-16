import type { Node } from "@milkdown/kit/prose/model"
import { EditorState } from "@milkdown/kit/prose/state"
import { describe, expect, it } from "vitest"
import { applyBlockEdits, blockEdits, blockEditsUnlessSame, withoutLineEndSpaces } from "../src/view-mode/block-apply"
import { testSchema } from "./pm-test-schema"

// Unit 28B: the source replaces only the top-level blocks that changed.

const doc = testSchema.nodes["doc"]!
const paragraph = testSchema.nodes["paragraph"]!
const heading = testSchema.nodes["heading"]!
const p = (text = "") => paragraph.create(null, text ? testSchema.text(text) : null)
const h = (text: string) => heading.create({ level: 1 }, testSchema.text(text))

function applied(current: Node, next: Node) {
  const tr = EditorState.create({ doc: current }).tr
  applyBlockEdits(tr, blockEdits(current, next))
  return tr
}

describe("blockEdits (unit 28B)", () => {
  it("replaces only the changed block, and keeps the others as the same nodes", () => {
    const current = doc.create(null, [h("Title"), p("one"), p("two"), p("three")])
    const next = doc.create(null, [h("Title"), p("one"), p("two, changed"), p("three")])
    const edits = blockEdits(current, next)
    expect(edits).toHaveLength(1)
    expect(edits[0]?.from).toBe(current.child(0).nodeSize + current.child(1).nodeSize)
    const tr = applied(current, next)
    expect(tr.doc.eq(next)).toBe(true)
    expect(tr.doc.child(0)).toBe(current.child(0))
    expect(tr.doc.child(3)).toBe(current.child(3))
  })

  it("finds no edit for the same blocks", () => {
    const current = doc.create(null, [h("Title"), p("one")])
    expect(blockEdits(current, doc.create(null, [h("Title"), p("one")]))).toEqual([])
  })

  it("keeps the empty paragraphs of the editor, which the source does not show", () => {
    const current = doc.create(null, [p("one"), p(), p(), p("two"), p()])
    const next = doc.create(null, [p("one"), p("two, changed")])
    const tr = applied(current, next)
    expect(tr.doc.childCount).toBe(5)
    expect(tr.doc.child(3).textContent).toBe("two, changed")
    expect(tr.doc.child(1).content.size).toBe(0)
    expect(tr.doc.child(4).content.size).toBe(0)
  })

  it("puts a new block after the block before it, before a last empty paragraph", () => {
    const current = doc.create(null, [p("one"), p()])
    const next = doc.create(null, [p("one"), p("new")])
    const tr = applied(current, next)
    expect(tr.doc.childCount).toBe(3)
    expect(tr.doc.child(1).textContent).toBe("new")
  })

  it("removes a deleted block, and inserts at the start", () => {
    const current = doc.create(null, [p("one"), p("two")])
    expect(applied(current, doc.create(null, [p("two")])).doc.eq(doc.create(null, [p("two")]))).toBe(true)
    expect(applied(current, doc.create(null, [h("Top"), p("one"), p("two")])).doc.child(0).textContent).toBe("Top")
  })

  it("keeps a valid document when the source becomes empty", () => {
    const current = doc.create(null, [p("one"), p("two")])
    const tr = applied(current, doc.create(null, [p()]))
    expect(tr.doc.textContent).toBe("")
    expect(tr.doc.childCount).toBeGreaterThanOrEqual(1)
  })
})

// Unit 32B: the text that the Markdown leaves out. The toy serializer trims the
// end of each block, the same as the real serializer drops a trailing space.
describe("blockEditsUnlessSame (unit 32B)", () => {
  const trimmed = (node: Node): string => {
    const lines: string[] = []
    node.forEach((child) => lines.push(child.textContent.trimEnd()))
    return lines.join("\n\n")
  }

  it("makes no edit when only a space at the end of a block differs, so the typed space and the caret stay", () => {
    const current = doc.create(null, [p("one"), p("two "), p("three")])
    const next = doc.create(null, [p("one"), p("two"), p("three")])
    expect(blockEdits(current, next)).toHaveLength(1)
    expect(blockEditsUnlessSame(current, next, trimmed)).toEqual([])
    // A serializer that keeps the space gives the same result.
    const keeping = (node: Node): string => {
      const lines: string[] = []
      node.forEach((child) => lines.push(child.textContent))
      return lines.join("\n\n")
    }
    expect(blockEditsUnlessSame(current, next, keeping)).toEqual([])
  })

  it("strips the spaces at the end of lines, but not inside a fenced code block", () => {
    expect(withoutLineEndSpaces("one  \ntwo\t\n\n- item \n")).toBe("one\ntwo\n\n- item\n")
    expect(withoutLineEndSpaces("a \n```js\ncode  \n```  \nb \n")).toBe("a\n```js\ncode  \n```\nb\n")
    expect(withoutLineEndSpaces("~~~\nx \n``` \n~~~\ny ")).toBe("~~~\nx \n``` \n~~~\ny")
  })

  it("makes the same edits as blockEdits when the Markdown differs", () => {
    const current = doc.create(null, [p("one"), p("two "), p("three")])
    const next = doc.create(null, [p("one"), p("two, changed"), p("three")])
    expect(blockEditsUnlessSame(current, next, trimmed)).toEqual(blockEdits(current, next))
  })

  it("makes no edit for the same document, and does not call the serializer", () => {
    const current = doc.create(null, [p("one"), p("two")])
    let calls = 0
    const edits = blockEditsUnlessSame(current, doc.create(null, [p("one"), p("two")]), (node) => {
      calls += 1
      return trimmed(node)
    })
    expect(edits).toEqual([])
    expect(calls).toBe(0)
  })
})
