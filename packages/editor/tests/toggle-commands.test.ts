import { chainCommands } from "@milkdown/kit/prose/commands"
import type { Node as PMNode } from "@milkdown/kit/prose/model"
import { EditorState, TextSelection, type Transaction } from "@milkdown/kit/prose/state"
import { describe, expect, it } from "vitest"
import { insertToggle, newToggle, setToggleTitleLevel, toggleTitleBackspace, toggleTitleEnter, toggleTitleLevelOf, toggleTitleShiftEnter } from "../src/toggle/toggle-commands"
import { blocksSchema, code, coloredToggle, docOf, h, headingToggle, li, p, shape, startOf, toggle, ul } from "./blocks-test-schema"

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

// Unit 33A (user choice "option 1", 2026-10-16): Shift+Enter in a toggle
// title does nothing. Milkdown binds Shift-Enter to a hard break, and the
// title takes plain text only, so the hard break split the title and then
// threw a RangeError in `hardbreakClearMarkPlugin`.
describe("Shift+Enter in the title", () => {
  const filled = docOf(toggle("Title", p("body")))
  const empty = docOf(toggle("", p("body")))

  it("returns true and makes no transaction, with the caret at the start, in the middle, and at the end of the title", () => {
    for (const offset of [0, 2, 5]) {
      const result = run(filled, startOf(filled, "Title") + offset, toggleTitleShiftEnter)
      expect(result.ran, `offset ${offset}`).toBe(true)
      expect(result.tr, `offset ${offset}`).toBeNull()
      expect(result.state.doc.eq(filled), `offset ${offset}`).toBe(true)
    }
  })

  it("returns true with an empty title, and changes nothing", () => {
    const result = run(empty, startOf(empty, ""), toggleTitleShiftEnter)
    expect(result.ran).toBe(true)
    expect(result.tr).toBeNull()
    expect(shape(result.state.doc)).toBe("toggle[title: p:body]")
  })

  it("answers true to a check with no dispatch, so a menu or a test can ask", () => {
    const state = EditorState.create({ doc: filled, selection: TextSelection.create(filled, startOf(filled, "Title") + 1) })
    expect(toggleTitleShiftEnter(state, undefined)).toBe(true)
  })

  it("does nothing with a selection inside the title", () => {
    const at = startOf(filled, "Title")
    const state = EditorState.create({ doc: filled, selection: TextSelection.create(filled, at + 1, at + 4) })
    let applied: Transaction | null = null
    expect(toggleTitleShiftEnter(state, (tr) => (applied = tr))).toBe(true)
    expect(applied).toBeNull()
    expect(state.selection.from).toBe(at + 1)
    expect(state.selection.to).toBe(at + 4)
  })

  it("does nothing with a selection that starts in the title and ends in the body", () => {
    const from = startOf(filled, "Title") + 2
    const to = startOf(filled, "body") + 2
    const state = EditorState.create({ doc: filled, selection: TextSelection.create(filled, from, to) })
    let applied: Transaction | null = null
    expect(toggleTitleShiftEnter(state, (tr) => (applied = tr))).toBe(true)
    expect(applied).toBeNull()
  })

  it("does nothing in a nested toggle, in the outer title and in the inner title", () => {
    const doc = docOf(toggle("Outer", toggle("Inner", p("deep"))))
    for (const text of ["Outer", "Inner"]) {
      const result = run(doc, startOf(doc, text) + 3, toggleTitleShiftEnter)
      expect(result.ran, text).toBe(true)
      expect(result.tr, text).toBeNull()
    }
  })

  it("does nothing in a toggle inside a list item", () => {
    const doc = docOf(ul(li(p("item"), toggle("Inner", p("body")))))
    const result = run(doc, startOf(doc, "Inner") + 2, toggleTitleShiftEnter)
    expect(result.ran).toBe(true)
    expect(result.tr).toBeNull()
  })

  it("leaves a paragraph, a heading, a list item, a code block, and the body of a toggle to their own Shift+Enter", () => {
    const doc = docOf(p("plain"), h(1, "Head"), ul(li(p("item"))), code("let a"), toggle("Title", p("body")))
    for (const text of ["plain", "Head", "item", "let a", "body"]) {
      const result = run(doc, startOf(doc, text) + 1, toggleTitleShiftEnter)
      expect(result.ran, text).toBe(false)
      expect(result.tr, text).toBeNull()
    }
  })

  it("leaves a selection that ends in a title, and starts in a paragraph, to the hard break", () => {
    const doc = docOf(p("plain"), toggle("Title", p("body")))
    const state = EditorState.create({ doc, selection: TextSelection.create(doc, startOf(doc, "plain") + 2, startOf(doc, "Title") + 2) })
    expect(toggleTitleShiftEnter(state, () => undefined)).toBe(false)
  })

  it("stops the chain in a title, and passes a paragraph and a body line on to the hard break", () => {
    const doc = docOf(p("plain"), toggle("Title", p("body")))
    let hardBreaks = 0
    const hardBreak = (): boolean => {
      hardBreaks += 1
      return true
    }
    const key = chainCommands(toggleTitleShiftEnter, hardBreak)
    for (const [text, expected] of [["Title", 0], ["plain", 1], ["body", 1]] as const) {
      hardBreaks = 0
      const state = EditorState.create({ doc, selection: TextSelection.create(doc, startOf(doc, text) + 1) })
      expect(key(state, () => undefined), text).toBe(true)
      expect(hardBreaks, text).toBe(expected)
    }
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

  it("keeps the level of a heading title as a heading above the body (Unit 38J)", () => {
    const doc = docOf(headingToggle(3, "Keep me", p("body")))
    expect(shape(run(doc, startOf(doc, "Keep me"), toggleTitleBackspace).state.doc)).toBe("h3:Keep me p:body")
  })
})

// Unit 38J (Q-A 38.4 "Heading inside summary"): the heading level of a
// toggle title.
describe("the heading level of a toggle title", () => {
  it("reads the level of the title that holds the caret, and null elsewhere", () => {
    const doc = docOf(p("para"), headingToggle(2, "Two", p("body")), toggle("Plain", p("more")))
    const at = (text: string, offset = 0): EditorState => EditorState.create({ doc, selection: TextSelection.create(doc, startOf(doc, text) + offset) })
    expect(toggleTitleLevelOf(at("Two", 1))).toBe(2)
    expect(toggleTitleLevelOf(at("Plain"))).toBe(0)
    expect(toggleTitleLevelOf(at("para"))).toBeNull()
    expect(toggleTitleLevelOf(at("body"))).toBeNull()
  })

  it("sets a level 1 to 6, and 0 for a plain title, and keeps the text and the caret", () => {
    const doc = docOf(toggle("Title", p("body")))
    for (let level = 1; level <= 6; level += 1) {
      const result = run(doc, startOf(doc, "Title") + 2, setToggleTitleLevel(level))
      expect(result.ran, `level ${level}`).toBe(true)
      expect(shape(result.state.doc), `level ${level}`).toBe(`toggle[title${level}:Title p:body]`)
      expect(result.state.selection.from, `level ${level}`).toBe(startOf(doc, "Title") + 2)
    }
    const heading = docOf(headingToggle(2, "Title", p("body")))
    expect(shape(run(heading, startOf(heading, "Title"), setToggleTitleLevel(0)).state.doc)).toBe("toggle[title:Title p:body]")
    expect(shape(run(heading, startOf(heading, "Title"), setToggleTitleLevel(5)).state.doc)).toBe("toggle[title5:Title p:body]")
  })

  it("keeps the color of the toggle block and the body", () => {
    const doc = docOf(coloredToggle("red", "Title", p("body")))
    const result = run(doc, startOf(doc, "Title"), setToggleTitleLevel(2))
    expect(result.state.doc.firstChild?.attrs["color"]).toBe("red")
    expect(shape(result.state.doc)).toBe("toggle[title2:Title p:body]")
  })

  it("makes no change for the level that the title has, and answers true", () => {
    const doc = docOf(headingToggle(2, "Title", p("body")))
    const same = run(doc, startOf(doc, "Title"), setToggleTitleLevel(2))
    expect(same.ran).toBe(true)
    expect(same.tr).toBeNull()
    const plain = docOf(toggle("Title", p("body")))
    expect(run(plain, startOf(plain, "Title"), setToggleTitleLevel(0)).tr).toBeNull()
  })

  it("answers a check with no dispatch, and treats a level out of range as a plain title", () => {
    const doc = docOf(headingToggle(2, "Title", p("body")))
    const state = EditorState.create({ doc, selection: TextSelection.create(doc, startOf(doc, "Title")) })
    expect(setToggleTitleLevel(3)(state)).toBe(true)
    expect(shape(run(doc, startOf(doc, "Title"), setToggleTitleLevel(9)).state.doc)).toBe("toggle[title:Title p:body]")
    expect(shape(run(doc, startOf(doc, "Title"), setToggleTitleLevel(-1)).state.doc)).toBe("toggle[title:Title p:body]")
  })

  it("works with a selection inside the title, and in a toggle inside a toggle", () => {
    const doc = docOf(toggle("Outer", toggle("Inner", p("deep"))))
    const state = EditorState.create({ doc, selection: TextSelection.create(doc, startOf(doc, "Inner"), startOf(doc, "Inner") + 3) })
    let applied: Transaction | null = null
    expect(setToggleTitleLevel(2)(state, (tr) => (applied = tr))).toBe(true)
    expect(shape(state.apply(applied as unknown as Transaction).doc)).toBe("toggle[title:Outer toggle[title2:Inner p:deep]]")
  })

  it("returns false outside a toggle title, so a heading, a paragraph, and a body line keep the commands of Milkdown", () => {
    const doc = docOf(p("para"), h(1, "Head"), toggle("Title", p("body")))
    for (const text of ["para", "Head", "body"]) {
      const result = run(doc, startOf(doc, text), setToggleTitleLevel(2))
      expect(result.ran, text).toBe(false)
      expect(result.tr, text).toBeNull()
    }
  })

  it("makes a new toggle with a heading title, with the caret in the title", () => {
    const doc = docOf(p("before"), p())
    for (const level of [1, 2, 3]) {
      const result = run(doc, startOf(doc, ""), (state, dispatch) => insertToggle(state, dispatch, level))
      expect(result.ran).toBe(true)
      expect(shape(result.state.doc)).toBe(`p:before toggle[title${level}: p:]`)
      expect(result.state.selection.$from.parent.type.name).toBe("toggle_title")
      expect(result.state.selection.$from.parent.attrs["level"]).toBe(level)
    }
    expect(shape(run(doc, startOf(doc, ""), (state, dispatch) => insertToggle(state, dispatch)).state.doc)).toBe("p:before toggle[title: p:]")
  })

  it("makes the toggle of newToggle with the level, and 0 for a level out of range", () => {
    const state = EditorState.create({ doc: docOf(p("x")) })
    expect(newToggle(state, "T", 2)?.firstChild?.attrs["level"]).toBe(2)
    expect(newToggle(state, "T")?.firstChild?.attrs["level"]).toBe(0)
    expect(newToggle(state, "T", 7)?.firstChild?.attrs["level"]).toBe(0)
  })
})
