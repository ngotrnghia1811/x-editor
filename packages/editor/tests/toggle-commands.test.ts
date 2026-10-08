import type { Node as PMNode } from "@milkdown/kit/prose/model"
import { EditorState, TextSelection, type Transaction } from "@milkdown/kit/prose/state"
import { describe, expect, it } from "vitest"
import { insertToggle, toggleTitleBackspace, toggleTitleEnter } from "../src/toggle/toggle-commands"
import { docOf, h, li, p, shape, startOf, toggle, ul } from "./blocks-test-schema"

// Unit 28C: the editing rules of the toggle block (`toggle/toggle-commands.ts`).

function run(doc: PMNode, at: number, command: (state: EditorState, dispatch: (tr: Transaction) => void) => boolean): { ran: boolean; state: EditorState; tr: Transaction | null } {
  const state = EditorState.create({ doc, selection: TextSelection.create(doc, at) })
  let applied: Transaction | null = null
  const ran = command(state, (tr) => (applied = tr))
  return { ran, state: applied ? state.apply(applied) : state, tr: applied }
}

describe("insertToggle", () => {
  it("turns an empty paragraph into a toggle, with the caret in the title", () => {
    const doc = docOf(p("before"), p())
    const result = run(doc, startOf(doc, ""), insertToggle)
    expect(result.ran).toBe(true)
    expect(shape(result.state.doc)).toBe("p:before toggle[title: p:]")
    expect(result.state.selection.$from.parent.type.name).toBe("toggle_title")
  })

  it("puts the toggle after a paragraph with text, a heading, or a list item paragraph", () => {
    const doc = docOf(p("text"), h(1, "Head"), ul(li(p("item"))))
    expect(shape(run(doc, startOf(doc, "text") + 2, insertToggle).state.doc)).toBe("p:text toggle[title: p:] h1:Head bullet_list[list_item[p:item]]")
    expect(shape(run(doc, startOf(doc, "Head"), insertToggle).state.doc)).toBe("p:text h1:Head toggle[title: p:] bullet_list[list_item[p:item]]")
    expect(shape(run(doc, startOf(doc, "item"), insertToggle).state.doc)).toBe("p:text h1:Head bullet_list[list_item[p:item toggle[title: p:]]]")
  })
})

// Unit 30B (user choice "Line after the toggle"): Enter in the title makes
// a line after the whole toggle, open or closed, with the text after the
// caret, and the toggle keeps its state.
describe("Enter in the title", () => {
  it("makes an empty paragraph after the whole toggle and puts the caret there, with no reveal of the toggle", () => {
    const doc = docOf(toggle("Title", p("body")), p("after"))
    const result = run(doc, startOf(doc, "Title") + 5, toggleTitleEnter)
    expect(result.ran).toBe(true)
    expect(shape(result.state.doc)).toBe("toggle[title:Title p:body] p: p:after")
    expect(result.state.selection.$from.depth).toBe(1)
    expect(result.state.selection.$from.parent.textContent).toBe("")
    expect(result.tr?.getMeta("x-editor-fold-reveal")).toBeUndefined()
  })

  it("moves the text after the caret into the new paragraph, and the caret goes to its start", () => {
    const doc = docOf(toggle("Title", p("body")))
    const result = run(doc, startOf(doc, "Title") + 2, toggleTitleEnter)
    expect(shape(result.state.doc)).toBe("toggle[title:Ti p:body] p:tle")
    expect(result.state.selection.$from.parent.textContent).toBe("tle")
    expect(result.state.selection.$from.parentOffset).toBe(0)
  })

  it("takes away a selection inside the title first", () => {
    const doc = docOf(toggle("Title", p("body")))
    const at = startOf(doc, "Title")
    const state = EditorState.create({ doc, selection: TextSelection.create(doc, at + 1, at + 3) })
    let next = state
    toggleTitleEnter(state, (tr) => (next = state.apply(tr)))
    expect(shape(next.doc)).toBe("toggle[title:T p:body] p:le")
  })

  it("works in a toggle inside a list item, and the new paragraph stays in the item", () => {
    const doc = docOf(ul(li(p("item"), toggle("Inner", p("body")))))
    const result = run(doc, startOf(doc, "Inner") + 5, toggleTitleEnter)
    expect(shape(result.state.doc)).toBe("bullet_list[list_item[p:item toggle[title:Inner p:body] p:]]")
  })

  it("does nothing outside a title", () => {
    const doc = docOf(p("plain"))
    expect(run(doc, startOf(doc, "plain"), toggleTitleEnter).ran).toBe(false)
  })
})

describe("Backspace at the start of the title", () => {
  it("takes away a toggle with an empty title and keeps its body as normal blocks", () => {
    const doc = docOf(p("before"), toggle("", p("body one"), p("body two")), p("after"))
    const result = run(doc, startOf(doc, "") , toggleTitleBackspace)
    expect(result.ran).toBe(true)
    expect(shape(result.state.doc)).toBe("p:before p:body one p:body two p:after")
    expect(result.state.selection.$from.parent.textContent).toBe("body one")
  })

  it("keeps a title with text as a paragraph above the body", () => {
    const doc = docOf(toggle("Keep me", p("body")))
    expect(shape(run(doc, startOf(doc, "Keep me"), toggleTitleBackspace).state.doc)).toBe("p:Keep me p:body")
  })

  it("does nothing with the caret after the start of the title", () => {
    const doc = docOf(toggle("Title", p("body")))
    expect(run(doc, startOf(doc, "Title") + 1, toggleTitleBackspace).ran).toBe(false)
  })
})
