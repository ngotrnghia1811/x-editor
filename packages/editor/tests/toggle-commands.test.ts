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

describe("Enter in the title", () => {
  it("moves into the empty first block of the body and asks the folds to open the toggle", () => {
    const doc = docOf(toggle("Title", p()), p("after"))
    const result = run(doc, startOf(doc, "Title") + 2, toggleTitleEnter)
    expect(result.ran).toBe(true)
    expect(shape(result.state.doc)).toBe("toggle[title:Title p:] p:after")
    expect(result.state.selection.$from.parent.type.name).toBe("paragraph")
    expect(result.state.selection.$from.node(1).type.name).toBe("toggle_block")
    expect(result.tr?.getMeta("x-editor-fold-reveal")).toBe(true)
  })

  it("adds an empty paragraph at the start of a body with text, and keeps the title whole", () => {
    const doc = docOf(toggle("Title", p("body")))
    const result = run(doc, startOf(doc, "Title") + 3, toggleTitleEnter)
    expect(shape(result.state.doc)).toBe("toggle[title:Title p: p:body]")
    expect(result.state.selection.$from.parent.textContent).toBe("")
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
