import type { Node as PMNode } from "@milkdown/kit/prose/model"
import { EditorState, NodeSelection, TextSelection, type Transaction } from "@milkdown/kit/prose/state"
import { prosemirrorToYXmlFragment, updateYFragment, yXmlFragmentToProseMirrorRootNode, ySyncPluginKey } from "y-prosemirror"
import * as Y from "yjs"
import { describe, expect, it } from "vitest"
import { createFoldPlugin, foldPluginKey } from "../src/folding/fold-plugin"
import { exitToggleBody, indentBlocks, outdentBlocks, outdentEmptyLine } from "../src/toggle/nest-commands"
import { dropIntoToggle } from "../src/toggle/toggle-commands"
import { blocksSchema, code, docOf, h, li, ol, p, shape, startOf, table, task, toggle, ul } from "./blocks-test-schema"

// Unit 30B: the nesting keys (`toggle/nest-commands.ts`) and the drop into
// a toggle (`toggle/toggle-commands.ts`), on a ProseMirror state with no
// view. Each case puts the caret in a block, runs the command, and reads
// the shape of the new document and the place of the caret.

type Command = (state: EditorState, dispatch: (tr: Transaction) => void) => boolean

function run(doc: PMNode, at: number | [number, number], command: Command): { ran: boolean; state: EditorState; tr: Transaction | null } {
  const [anchor, head] = typeof at === "number" ? [at, at] : at
  const state = EditorState.create({ doc, selection: TextSelection.create(doc, anchor, head) })
  let applied: Transaction | null = null
  const ran = command(state, (tr) => (applied = tr))
  return { ran, state: applied ? state.apply(applied) : state, tr: applied }
}

// The text of the block of the caret, and the offset of the caret in it.
const caret = (state: EditorState): string => `${state.selection.$head.parent.textContent}@${state.selection.$head.parentOffset}`

describe("Tab: the block moves into the container above it", () => {
  it("moves a paragraph below a toggle to the end of its body, keeps the caret in its text, and asks the folds to open the toggle", () => {
    const doc = docOf(toggle("Box", p("inside")), p("below"), p("after"))
    const result = run(doc, startOf(doc, "below") + 2, indentBlocks)
    expect(result.ran).toBe(true)
    expect(shape(result.state.doc)).toBe("toggle[title:Box p:inside p:below] p:after")
    expect(caret(result.state)).toBe("below@2")
    expect(result.tr?.getMeta("x-editor-fold-reveal")).toBe(true)
  })

  it("does nothing for the first block of the document, and under a paragraph or a heading, but keeps the key (true)", () => {
    const doc = docOf(p("first"), h(1, "Head"), p("under heading"), p("under paragraph"))
    for (const text of ["first", "under heading", "under paragraph"]) {
      const result = run(doc, startOf(doc, text), indentBlocks)
      expect(result.ran).toBe(true)
      expect(result.tr).toBeNull()
    }
  })

  it("moves a paragraph below a list into the last item of the list, as its last child", () => {
    const doc = docOf(ul(li(p("one")), li(p("two"), ul(li(p("two a"))))), p("below"))
    const result = run(doc, startOf(doc, "below"), indentBlocks)
    expect(shape(result.state.doc)).toBe("bullet_list[list_item[p:one] list_item[p:two bullet_list[list_item[p:two a]] p:below]]")
    expect(caret(result.state)).toBe("below@0")
  })

  it("sinks a list item into the item above it, the rule of every list", () => {
    const doc = docOf(ul(li(p("one")), li(p("two"))))
    const result = run(doc, startOf(doc, "two") + 1, indentBlocks)
    expect(shape(result.state.doc)).toBe("bullet_list[list_item[p:one bullet_list[list_item[p:two]]]]")
    expect(caret(result.state)).toBe("two@1")
  })

  it("moves the first item of a list below a toggle into the body, in a list of the same type, and keeps the other items", () => {
    const doc = docOf(toggle("Box", p("inside")), ol(3, li(p("x1")), li(p("x2"))))
    const result = run(doc, startOf(doc, "x1") + 1, indentBlocks)
    expect(shape(result.state.doc)).toBe("toggle[title:Box p:inside ordered_list[list_item[p:x1]]] ordered_list[list_item[p:x2]]")
    expect(result.state.doc.child(0).child(2).attrs["order"]).toBe(3)
    expect(caret(result.state)).toBe("x1@1")
  })

  it("joins a moved list with a list of the same type at the end of the body, and takes the old list away", () => {
    const doc = docOf(toggle("Box", ul(li(p("in a")))), ul(li(p("out b"))), p("after"))
    const result = run(doc, startOf(doc, "out b") + 3, indentBlocks)
    expect(shape(result.state.doc)).toBe("toggle[title:Box bullet_list[list_item[p:in a] list_item[p:out b]]] p:after")
    expect(caret(result.state)).toBe("out b@3")
  })

  it("keeps the tick of a task item that moves", () => {
    const doc = docOf(toggle("Box", p("inside")), ul(task(true, p("done"))))
    const result = run(doc, startOf(doc, "done"), indentBlocks)
    const moved = result.state.doc.child(0).child(2).child(0)
    expect(moved.attrs["checked"]).toBe(true)
  })

  it("moves into the inner toggle of nested toggles, and a toggle with its title moves as one block", () => {
    const doc = docOf(toggle("Outer", toggle("Inner", p("deep")), p("level one")), toggle("Next", p("next body")))
    const inner = run(doc, startOf(doc, "level one"), indentBlocks)
    expect(shape(inner.state.doc)).toBe("toggle[title:Outer toggle[title:Inner p:deep p:level one]] toggle[title:Next p:next body]")
    const whole = run(doc, startOf(doc, "Next") + 2, indentBlocks)
    expect(shape(whole.state.doc)).toBe("toggle[title:Outer toggle[title:Inner p:deep] p:level one toggle[title:Next p:next body]]")
    expect(caret(whole.state)).toBe("Next@2")
  })

  it("moves into a toggle inside a list item, and a list inside a toggle takes a paragraph below it", () => {
    const inItem = docOf(ul(li(p("item"), toggle("T", p("t body")), p("child"))))
    expect(shape(run(inItem, startOf(inItem, "child"), indentBlocks).state.doc)).toBe("bullet_list[list_item[p:item toggle[title:T p:t body p:child]]]")
    const listInToggle = docOf(toggle("T", ul(li(p("a")))), p("b"))
    expect(shape(run(listInToggle, startOf(listInToggle, "b"), indentBlocks).state.doc)).toBe("toggle[title:T bullet_list[list_item[p:a]] p:b]")
  })

  it("adds to an empty toggle body after its empty paragraph", () => {
    const doc = docOf(toggle("Empty"), p("x"))
    expect(shape(run(doc, startOf(doc, "x"), indentBlocks).state.doc)).toBe("toggle[title:Empty p: p:x]")
  })

  it("moves every block of a selection over several blocks", () => {
    const doc = docOf(toggle("Box", p("inside")), p("one"), p("two"), p("three"))
    const result = run(doc, [startOf(doc, "one") + 1, startOf(doc, "two") + 2], indentBlocks)
    expect(shape(result.state.doc)).toBe("toggle[title:Box p:inside p:one p:two] p:three")
    expect(result.state.selection.from).toBe(startOf(result.state.doc, "one") + 1)
    expect(result.state.selection.to).toBe(startOf(result.state.doc, "two") + 2)
  })

  it("returns false in a table and in a code block, so their own Tab runs", () => {
    const doc = docOf(toggle("Box", p("inside")), table("cell"), code("x = 1"))
    expect(run(doc, startOf(doc, "cell"), indentBlocks).ran).toBe(false)
    expect(run(doc, startOf(doc, "x = 1"), indentBlocks).ran).toBe(false)
  })
})

describe("Shift+Tab: the block moves out one level", () => {
  it("moves a block of a toggle body to right after the toggle, and the blocks after it stay in the body", () => {
    const doc = docOf(toggle("Box", p("one"), p("two"), p("three")), p("after"))
    const result = run(doc, startOf(doc, "two") + 1, outdentBlocks)
    expect(shape(result.state.doc)).toBe("toggle[title:Box p:one p:three] p:two p:after")
    expect(caret(result.state)).toBe("two@1")
  })

  it("leaves one empty paragraph in a body with no block left", () => {
    const doc = docOf(toggle("Box", p("only")))
    expect(shape(run(doc, startOf(doc, "only"), outdentBlocks).state.doc)).toBe("toggle[title:Box p:] p:only")
  })

  it("does nothing at the top of the document, but keeps the key (true)", () => {
    const doc = docOf(p("top"))
    const result = run(doc, startOf(doc, "top"), outdentBlocks)
    expect(result.ran).toBe(true)
    expect(result.tr).toBeNull()
  })

  it("lifts an item of a nested list into the outer list, the rule of every list", () => {
    const doc = docOf(ul(li(p("a"), ul(li(p("a1")))), li(p("b"))))
    expect(shape(run(doc, startOf(doc, "a1"), outdentBlocks).state.doc)).toBe("bullet_list[list_item[p:a] list_item[p:a1] list_item[p:b]]")
  })

  it("moves an item of a list in a toggle body out of the toggle, in a list of the same type", () => {
    const doc = docOf(toggle("Box", ul(li(p("a")), li(p("b")))))
    const one = run(doc, startOf(doc, "b") + 1, outdentBlocks)
    expect(shape(one.state.doc)).toBe("toggle[title:Box bullet_list[list_item[p:a]]] bullet_list[list_item[p:b]]")
    expect(caret(one.state)).toBe("b@1")
    const whole = run(doc, [startOf(doc, "a"), startOf(doc, "b") + 1], outdentBlocks)
    expect(shape(whole.state.doc)).toBe("toggle[title:Box p:] bullet_list[list_item[p:a] list_item[p:b]]")
  })

  it("moves a block of a list item out after the item, and splits the list, with the numbers kept", () => {
    const doc = docOf(ol(1, li(p("one"), p("note")), li(p("two")), li(p("three"))))
    const result = run(doc, startOf(doc, "note") + 2, outdentBlocks)
    expect(shape(result.state.doc)).toBe("ordered_list[list_item[p:one]] p:note ordered_list[list_item[p:two] list_item[p:three]]")
    expect(result.state.doc.child(2).attrs["order"]).toBe(2)
    expect(caret(result.state)).toBe("note@2")
  })

  it("moves out of the inner toggle of nested toggles into the outer body", () => {
    const doc = docOf(toggle("Outer", toggle("Inner", p("deep"), p("deeper"))))
    expect(shape(run(doc, startOf(doc, "deeper"), outdentBlocks).state.doc)).toBe("toggle[title:Outer toggle[title:Inner p:deep] p:deeper]")
  })

  it("moves every block of a selection, in order", () => {
    const doc = docOf(toggle("Box", p("one"), p("two"), p("three")))
    expect(shape(run(doc, [startOf(doc, "two"), startOf(doc, "three") + 1], outdentBlocks).state.doc)).toBe("toggle[title:Box p:one] p:two p:three")
  })

  it("returns false in a table and in a code block", () => {
    const doc = docOf(toggle("Box", table("cell"), code("x")))
    expect(run(doc, startOf(doc, "cell"), outdentBlocks).ran).toBe(false)
    expect(run(doc, startOf(doc, "x"), outdentBlocks).ran).toBe(false)
  })
})

describe("Backspace at the start of an empty nested line", () => {
  it("moves an empty line of a toggle body out one level, with the caret in it", () => {
    const doc = docOf(toggle("Box", p("one"), p(), p("three")))
    const result = run(doc, startOf(doc, "one") + 5, outdentEmptyLine)
    expect(result.ran).toBe(true)
    expect(shape(result.state.doc)).toBe("toggle[title:Box p:one p:three] p:")
    expect(result.state.selection.$head.depth).toBe(1)
  })

  it("moves an empty block of a list item out of the item, and lifts an empty nested item into the outer list", () => {
    const child = docOf(ul(li(p("a"), p())))
    expect(shape(run(child, startOf(child, "a") + 3, outdentEmptyLine).state.doc)).toBe("bullet_list[list_item[p:a]] p:")
    const nested = docOf(ul(li(p("a"), ul(li(p())))))
    const lifted = run(nested, startOf(nested, "a") + 5, outdentEmptyLine)
    expect(shape(lifted.state.doc)).toBe("bullet_list[list_item[p:a] list_item[p:]]")
  })

  it("keeps the rules of before for a line with text, a line at the top, and an empty item of a list at the top", () => {
    const doc = docOf(toggle("Box", p("text")), p(), ul(li(p())))
    expect(run(doc, startOf(doc, "text"), outdentEmptyLine).ran).toBe(false)
    const top = docOf(p("x"), p())
    expect(run(top, startOf(top, "x") + 3, outdentEmptyLine).ran).toBe(false)
    const list = docOf(ul(li(p())))
    expect(run(list, 3, outdentEmptyLine).ran).toBe(false)
  })
})

describe("Enter on an empty last line of a toggle body", () => {
  it("moves the line out after the toggle, like the exit of a list", () => {
    const doc = docOf(toggle("Box", p("one"), p()), p("after"))
    const result = run(doc, startOf(doc, "one") + 5, exitToggleBody)
    expect(shape(result.state.doc)).toBe("toggle[title:Box p:one] p: p:after")
    expect(result.state.selection.$head.depth).toBe(1)
  })

  it("keeps the rules of before on a line with text and on an empty line that is not the last one", () => {
    const doc = docOf(toggle("Box", p(), p("last")))
    expect(run(doc, startOf(doc, "") , exitToggleBody).ran).toBe(false)
    expect(run(doc, startOf(doc, "last") + 4, exitToggleBody).ran).toBe(false)
  })
})

describe("a drop onto the title of a closed toggle", () => {
  const doc = docOf(p("first"), toggle("Box", p("inside")), p("dragged"))
  const start = () => {
    const plugin = createFoldPlugin({ load: () => ({ keys: [], legacyClosedToggles: null }), save: () => undefined })
    return EditorState.create({ doc, plugins: [plugin], selection: NodeSelection.create(doc, startOf(doc, "dragged") - 1) })
  }

  it("moves the dragged block to the end of the body, and the toggle stays closed", () => {
    const state = start()
    const togglePos = startOf(doc, "Box") - 2
    const tr = dropIntoToggle(state, togglePos, state.selection.content(), state.selection)
    expect(tr?.getMeta("uiEvent")).toBe("drop")
    const next = state.apply(tr!)
    expect(shape(next.doc)).toBe("p:first toggle[title:Box p:inside p:dragged]")
    const fold = foldPluginKey.getState(next)
    expect(fold?.hidden.map((range) => next.doc.textBetween(range.from, range.to, "|"))).toEqual(["inside|dragged"])
    expect(next.selection.$head.parent.type.name).toBe("toggle_title")
  })

  it("copies the block with no moved selection, and refuses a toggle that is in the dragged content", () => {
    const state = start()
    const togglePos = startOf(doc, "Box") - 2
    expect(shape(state.apply(dropIntoToggle(state, togglePos, state.selection.content(), null)!).doc)).toBe("p:first toggle[title:Box p:inside p:dragged] p:dragged")
    const self = NodeSelection.create(doc, togglePos)
    expect(dropIntoToggle(state, togglePos, self.content(), self)).toBeNull()
  })
})

describe("the undo of a Tab move in Yjs", () => {
  it("takes the move back in one step of the undo of y-prosemirror", () => {
    const ydoc = new Y.Doc()
    const fragment = ydoc.getXmlFragment("prosemirror")
    const before = docOf(toggle("Box", p("inside")), p("below"))
    prosemirrorToYXmlFragment(before, fragment)
    const undo = new Y.UndoManager(fragment, { trackedOrigins: new Set([ySyncPluginKey]) })
    const read = () => yXmlFragmentToProseMirrorRootNode(fragment, blocksSchema)
    const moved = run(read(), startOf(before, "below"), indentBlocks).state.doc
    ydoc.transact(() => updateYFragment(ydoc, fragment, moved, { mapping: new Map(), isOMark: new Map() }), ySyncPluginKey)
    expect(shape(read())).toBe("toggle[title:Box p:inside p:below]")
    expect(undo.undoStack).toHaveLength(1)
    undo.undo()
    expect(shape(read())).toBe("toggle[title:Box p:inside] p:below")
  })
})
