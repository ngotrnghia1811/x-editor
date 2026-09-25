import { EditorState } from "@milkdown/kit/prose/state"
import { describe, expect, it } from "vitest"
import { bodyEntryTransaction, takesCaretFromTitle } from "../src/title/body-entry"
import { testSchema } from "./pm-test-schema"

const s = testSchema

function stateOf(...blocks: ReturnType<typeof s.node>[]): EditorState {
  return EditorState.create({ schema: s, doc: s.node("doc", null, blocks) })
}

describe("takesCaretFromTitle", () => {
  it("lets a paragraph and a heading take the caret", () => {
    expect(takesCaretFromTitle("paragraph")).toBe(true)
    expect(takesCaretFromTitle("heading")).toBe(true)
  })

  it("does not let a code block, a table, a divider, an image, a list, or a quote take the caret", () => {
    for (const name of ["code_block", "table", "hr", "image-block", "bullet_list", "blockquote"]) {
      expect(takesCaretFromTitle(name)).toBe(false)
    }
  })

  it("treats a document with no first block as one that needs a paragraph", () => {
    expect(takesCaretFromTitle(null)).toBe(false)
  })
})

describe("bodyEntryTransaction", () => {
  it("inserts one empty paragraph before a leading code block and puts the caret in it", () => {
    const state = stateOf(s.node("code_block", null, [s.text("const a = 1")]), s.node("paragraph", null, [s.text("after")]))
    const next = state.apply(bodyEntryTransaction(state))
    expect(next.doc.childCount).toBe(3)
    expect(next.doc.child(0).type.name).toBe("paragraph")
    expect(next.doc.child(0).content.size).toBe(0)
    expect(next.doc.child(1).textContent).toBe("const a = 1")
    expect(next.selection.empty).toBe(true)
    expect(next.selection.$from.parent).toBe(next.doc.child(0))
  })

  it("inserts one empty paragraph before a leading divider", () => {
    const state = stateOf(s.node("hr"), s.node("paragraph", null, [s.text("after")]))
    const next = state.apply(bodyEntryTransaction(state))
    expect(next.doc.childCount).toBe(3)
    expect(next.doc.child(0).type.name).toBe("paragraph")
    expect(next.selection.from).toBe(1)
  })

  it("changes nothing in a document that starts with a paragraph or a heading, and puts the caret at the start", () => {
    for (const first of [s.node("paragraph", null, [s.text("text")]), s.node("heading", { level: 2 }, [s.text("head")])]) {
      const state = stateOf(first, s.node("code_block", null, [s.text("x")]))
      const tr = bodyEntryTransaction(state)
      expect(tr.docChanged).toBe(false)
      const next = state.apply(tr)
      expect(next.selection.from).toBe(1)
      expect(next.selection.$from.parent).toBe(next.doc.child(0))
    }
  })

  it("adds no second paragraph when the title Enter runs twice", () => {
    const state = stateOf(s.node("code_block", null, [s.text("x")]))
    const once = state.apply(bodyEntryTransaction(state))
    const twice = once.apply(bodyEntryTransaction(once))
    expect(once.doc.childCount).toBe(2)
    expect(twice.doc.childCount).toBe(2)
  })
})
