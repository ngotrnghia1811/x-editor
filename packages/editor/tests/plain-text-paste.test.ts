import { EditorState, TextSelection } from "@milkdown/kit/prose/state"
import { describe, expect, it } from "vitest"
import { normalizePlainText, plainTextPasteTransaction, plainTextSlice } from "../src/clipboard/plain-text-paste"
import { testSchema } from "./pm-test-schema"

const { doc, paragraph, heading, code_block: codeBlock } = testSchema.nodes
const strong = testSchema.marks["strong"]

function stateWith(node: ReturnType<NonNullable<typeof doc>["create"]>, cursor: number): EditorState {
  const state = EditorState.create({ schema: testSchema, doc: node })
  return state.apply(state.tr.setSelection(TextSelection.create(state.doc, cursor)))
}

describe("plain-text paste", () => {
  it("normalizes Windows and old Mac line breaks", () => {
    expect(normalizePlainText("a\r\nb\rc\n")).toBe("a\nb\nc\n")
  })

  it("makes one paragraph per line, with no marks", () => {
    const slice = plainTextSlice(testSchema, "one\n\nthree")
    expect(slice.content.childCount).toBe(3)
    expect(slice.content.child(0).textContent).toBe("one")
    expect(slice.content.child(1).childCount).toBe(0)
    expect(slice.content.child(2).textContent).toBe("three")
    slice.content.descendants((node) => {
      expect(node.marks).toEqual([])
    })
    expect([slice.openStart, slice.openEnd]).toEqual([1, 1])
  })

  it("keeps Markdown syntax as literal text", () => {
    const state = stateWith(doc!.create(null, [paragraph!.create(null, testSchema.text("x"))]), 2)
    const tr = plainTextPasteTransaction(state, "**not bold** and <b>no html</b>")
    const after = state.apply(tr!)
    expect(after.doc.textContent).toBe("x**not bold** and <b>no html</b>")
    let marked = false
    after.doc.descendants((node) => {
      if (node.marks.length > 0) marked = true
    })
    expect(marked).toBe(false)
  })

  it("does not take the bold mark at the cursor", () => {
    const bold = testSchema.text("bold", [strong!.create()])
    const state = stateWith(doc!.create(null, [paragraph!.create(null, bold)]), 5)
    const after = state.apply(plainTextPasteTransaction(state, " plain")!)
    const texts: Array<[string, number]> = []
    after.doc.descendants((node) => {
      if (node.isText) texts.push([node.text ?? "", node.marks.length])
    })
    expect(texts).toEqual([
      ["bold", 1],
      [" plain", 0],
    ])
  })

  it("splits the block at the cursor for a multi-line paste", () => {
    const state = stateWith(doc!.create(null, [heading!.create({ level: 2 }, testSchema.text("Title"))]), 6)
    const after = state.apply(plainTextPasteTransaction(state, " end\nsecond line")!)
    expect(after.doc.childCount).toBe(2)
    expect(after.doc.child(0).type.name).toBe("heading")
    expect(after.doc.child(0).textContent).toBe("Title end")
    expect(after.doc.child(1).textContent).toBe("second line")
  })

  it("inserts the text as it is inside a code block", () => {
    const state = stateWith(doc!.create(null, [codeBlock!.create(null, testSchema.text("ab"))]), 2)
    const after = state.apply(plainTextPasteTransaction(state, "1\r\n2")!)
    expect(after.doc.childCount).toBe(1)
    expect(after.doc.child(0).textContent).toBe("a1\n2b")
  })

  it("does nothing for empty text", () => {
    const state = stateWith(doc!.create(null, [paragraph!.create()]), 1)
    expect(plainTextPasteTransaction(state, "")).toBeNull()
  })
})
