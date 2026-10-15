import type { Node as PMNode } from "@milkdown/kit/prose/model"
import { EditorState, TextSelection, type Transaction } from "@milkdown/kit/prose/state"
import { describe, expect, it } from "vitest"
import { insertToggle, toggleTitleBackspace, toggleTitleEnter } from "../src/toggle/toggle-commands"
import { blocksSchema, code, docOf, h, li, p, shape, startOf, toggle, ul } from "./blocks-test-schema"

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

// Unit 32A (user choice "Go to existing first line", 2026-10-15): Enter in
// the title goes into the toggle. Unit 30B made a line after the whole
// toggle. These tests replace those of Unit 30B on purpose.
describe("Enter in the title", () => {
  it("puts the caret at the start of the first body line and adds no line", () => {
    const doc = docOf(toggle("Title", p("body one"), p("body two")), p("after"))
    const result = run(doc, startOf(doc, "Title") + 5, toggleTitleEnter)
    expect(result.ran).toBe(true)
    expect(result.tr?.docChanged).toBe(false)
    expect(shape(result.state.doc)).toBe("toggle[title:Title p:body one p:body two] p:after")
    expect(result.state.selection.$from.parent.textContent).toBe("body one")
    expect(result.state.selection.$from.parentOffset).toBe(0)
    expect(result.state.selection.$from.depth).toBe(2)
  })

  it("goes into the body from an empty title with no new line", () => {
    const doc = docOf(toggle("", p("body")))
    const result = run(doc, startOf(doc, ""), toggleTitleEnter)
    expect(result.tr?.docChanged).toBe(false)
    expect(shape(result.state.doc)).toBe("toggle[title: p:body]")
    expect(result.state.selection.$from.parent.textContent).toBe("body")
  })

  it("goes into the empty first line of an empty body, and adds no second empty line", () => {
    const doc = docOf(toggle("Title"))
    const result = run(doc, startOf(doc, "Title") + 5, toggleTitleEnter)
    expect(shape(result.state.doc)).toBe("toggle[title:Title p:]")
    expect(result.state.selection.$from.parent.type.name).toBe("paragraph")
    expect(result.state.selection.$from.depth).toBe(2)
    // A second press of Enter in the title changes nothing in the document.
    const again = run(result.state.doc, startOf(result.state.doc, "Title") + 5, toggleTitleEnter)
    expect(again.tr?.docChanged).toBe(false)
    expect(shape(again.state.doc)).toBe("toggle[title:Title p:]")
  })

  it("adds one empty first line to a toggle with no body block", () => {
    // The schema asks for a body block, but a remote edit can leave none.
    // `create` does not check the content, so the test can build that node.
    const bare = blocksSchema.nodes["toggle_block"]!.create(null, [blocksSchema.nodes["toggle_title"]!.create(null, blocksSchema.text("Title"))])
    const doc = docOf(bare)
    const result = run(doc, startOf(doc, "Title") + 5, toggleTitleEnter)
    expect(shape(result.state.doc)).toBe("toggle[title:Title p:]")
    expect(result.state.selection.$from.parent.type.name).toBe("paragraph")
    const split = run(doc, startOf(doc, "Title") + 2, toggleTitleEnter)
    expect(shape(split.state.doc)).toBe("toggle[title:Ti p:tle]")
  })

  it("moves the text after the caret to the start of the first body line, as a new line before the body", () => {
    const doc = docOf(toggle("Title", p("body")))
    const result = run(doc, startOf(doc, "Title") + 2, toggleTitleEnter)
    expect(shape(result.state.doc)).toBe("toggle[title:Ti p:tle p:body]")
    expect(result.state.selection.$from.parent.textContent).toBe("tle")
    expect(result.state.selection.$from.parentOffset).toBe(0)
  })

  it("moves the text after the caret into the empty first line of an empty body", () => {
    const doc = docOf(toggle("Title"))
    const result = run(doc, startOf(doc, "Title") + 2, toggleTitleEnter)
    expect(shape(result.state.doc)).toBe("toggle[title:Ti p:tle]")
    expect(result.state.selection.$from.parent.textContent).toBe("tle")
    expect(result.state.selection.$from.parentOffset).toBe(0)
  })

  it("moves the whole title down with the caret at its start, and leaves an empty title", () => {
    const doc = docOf(toggle("Title", p("body")))
    const result = run(doc, startOf(doc, "Title"), toggleTitleEnter)
    expect(shape(result.state.doc)).toBe("toggle[title: p:Title p:body]")
    expect(result.state.selection.$from.parent.textContent).toBe("Title")
  })

  it("takes away a selection inside the title first", () => {
    const doc = docOf(toggle("Title", p("body")))
    const at = startOf(doc, "Title")
    const state = EditorState.create({ doc, selection: TextSelection.create(doc, at + 1, at + 3) })
    let next = state
    toggleTitleEnter(state, (tr) => (next = state.apply(tr)))
    expect(shape(next.doc)).toBe("toggle[title:T p:le p:body]")
  })

  it("goes into a first body block that is a list, a nested toggle, or a code block", () => {
    const withList = docOf(toggle("Title", ul(li(p("item")))))
    expect(run(withList, startOf(withList, "Title") + 5, toggleTitleEnter).state.selection.$from.parent.textContent).toBe("item")
    const withToggle = docOf(toggle("Outer", toggle("Inner", p("deep"))))
    const nested = run(withToggle, startOf(withToggle, "Outer") + 5, toggleTitleEnter)
    expect(nested.state.selection.$from.parent.type.name).toBe("toggle_title")
    expect(nested.state.selection.$from.parent.textContent).toBe("Inner")
    const withCode = docOf(toggle("Title", code("let a")))
    expect(run(withCode, startOf(withCode, "Title") + 5, toggleTitleEnter).state.selection.$from.parent.type.name).toBe("code_block")
  })

  it("works in a toggle inside a list item, and the new line stays in the toggle", () => {
    const doc = docOf(ul(li(p("item"), toggle("Inner", p("body")))))
    const result = run(doc, startOf(doc, "Inner") + 2, toggleTitleEnter)
    expect(shape(result.state.doc)).toBe("bullet_list[list_item[p:item toggle[title:In p:ner p:body]]]")
  })

  it("leaves a heading, a list item, a paragraph, and the body of a toggle to their own Enter", () => {
    const doc = docOf(h(1, "Head"), ul(li(p("item"))), p("plain"), toggle("Title", p("body")))
    for (const text of ["Head", "item", "plain", "body"]) expect(run(doc, startOf(doc, text) + 1, toggleTitleEnter).ran, text).toBe(false)
  })

  it("does nothing outside a title", () => {
    const doc = docOf(p("plain"))
    expect(run(doc, startOf(doc, "plain"), toggleTitleEnter).ran).toBe(false)
  })

  it("makes no reveal meta, because the fold plugin opens a toggle from the selection", () => {
    const doc = docOf(toggle("Title", p("body")))
    expect(run(doc, startOf(doc, "Title") + 5, toggleTitleEnter).tr?.getMeta("x-editor-fold-reveal")).toBeUndefined()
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
