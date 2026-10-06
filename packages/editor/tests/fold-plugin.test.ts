import { EditorState, TextSelection, type Transaction } from "@milkdown/kit/prose/state"
import { describe, expect, it } from "vitest"
import { createFoldPlugin, enterAfterFold, FOLD_REVEAL_META, foldAllHeadings, foldPluginKey, toggleFoldAtCursor, unfoldAll } from "../src/folding/fold-plugin"
import { docOf, h, li, p, shape, startOf, toggle, ul } from "./blocks-test-schema"

// Unit 28C: the fold plugin on a ProseMirror state with no view: the
// state, the caret rule of `appendTransaction`, and the commands.

const doc = docOf(
  h(1, "Alpha"),
  p("alpha one"),
  h(2, "Beta"),
  p("beta one"),
  ul(li(p("item a"), ul(li(p("sub a1")))), li(p("item b"))),
  h(1, "Gamma"),
  p("gamma one"),
  toggle("Inside", p("toggle body")),
)

function start(stored: string[] = [], at = startOf(doc, "gamma one")) {
  const saved: string[][] = []
  const plugin = createFoldPlugin({ load: () => stored, save: (keys) => saved.push([...keys]) })
  const state = EditorState.create({ doc, plugins: [plugin], selection: TextSelection.create(doc, at) })
  return { state, saved }
}

function apply(state: EditorState, command: (state: EditorState, dispatch: (tr: Transaction) => void) => boolean): EditorState {
  let next = state
  command(state, (tr) => (next = state.apply(tr)))
  return next
}

const folded = (state: EditorState) => [...(foldPluginKey.getState(state)?.folded ?? [])].sort()
const hiddenTexts = (state: EditorState) =>
  (foldPluginKey.getState(state)?.hidden ?? []).map((range) => state.doc.textBetween(range.from, range.to, "|"))

describe("the fold plugin", () => {
  it("starts with the stored folds of the document and hides their blocks", () => {
    const { state } = start(["h:Beta#0"])
    expect(folded(state)).toEqual(["h:Beta#0"])
    expect(hiddenTexts(state)).toEqual(["beta one|item a|sub a1|item b"])
    const classes: string[] = []
    foldPluginKey.getState(state)?.decorations.find().forEach((decoration) => classes.push(String((decoration as unknown as { type: { attrs: { class?: string } } }).type.attrs.class)))
    expect(classes.filter((name) => name === "x-fold-hidden")).toHaveLength(2)
  })

  it("folds and unfolds the block at the cursor, and puts the caret on the first line of a block that folds", () => {
    const { state } = start([], startOf(doc, "alpha one") + 3)
    const once = apply(state, toggleFoldAtCursor)
    expect(folded(once)).toEqual(["h:Alpha#0"])
    expect(once.selection.head).toBe(startOf(doc, "Alpha") + "Alpha".length)
    const twice = apply(once, toggleFoldAtCursor)
    expect(folded(twice)).toEqual([])
  })

  it("skips the hidden blocks with a caret that moves into them, in the direction of the move", () => {
    const { state } = start(["h:Beta#0"], startOf(doc, "Beta") + 4)
    const down = state.apply(state.tr.setSelection(TextSelection.create(state.doc, startOf(doc, "beta one"))))
    expect(down.selection.$head.parent.textContent).toBe("Gamma")
    expect(folded(down)).toEqual(["h:Beta#0"])
    const fromBelow = state.apply(state.tr.setSelection(TextSelection.create(state.doc, startOf(doc, "Gamma"))))
    const up = fromBelow.apply(fromBelow.tr.setSelection(TextSelection.create(fromBelow.doc, startOf(doc, "item b"))))
    expect(up.selection.$head.parent.textContent).toBe("Beta")
  })

  it("unfolds the folds that hide a selection that a program scrolls into view, or that a meta asks for", () => {
    const { state } = start(["h:Alpha#0", "h:Beta#0"])
    const at = startOf(doc, "beta one")
    const found = state.apply(state.tr.setSelection(TextSelection.create(state.doc, at, at + 4)).scrollIntoView())
    expect(folded(found)).toEqual([])
    expect(found.selection.from).toBe(at)
    const meta = state.apply(state.tr.setSelection(TextSelection.create(state.doc, at)).setMeta(FOLD_REVEAL_META, true))
    expect(folded(meta)).toEqual([])
  })

  it("opens a closed toggle when an edit puts the caret in its body", () => {
    const { state } = start(["t:Inside#0"], startOf(doc, "Inside") + 6)
    expect(hiddenTexts(state)).toEqual(["toggle body"])
    const tr = state.tr.insertText("x", startOf(doc, "toggle body"))
    const typed = state.apply(tr.setSelection(TextSelection.create(tr.doc, startOf(doc, "toggle body") + 1)))
    expect(folded(typed)).toEqual([])
  })

  it("keeps the fold of a heading whose text the user edits", () => {
    const { state } = start(["h:Gamma#0"], startOf(doc, "Gamma") + 5)
    const edited = state.apply(state.tr.insertText(" two", startOf(doc, "Gamma") + 5))
    expect(folded(edited)).toEqual(["h:Gamma two#0"])
  })

  it("folds every heading, and unfolds every block", () => {
    const { state } = start(["t:Inside#0"], startOf(doc, "beta one"))
    const all = apply(state, foldAllHeadings)
    expect(folded(all)).toEqual(["h:Alpha#0", "h:Beta#0", "h:Gamma#0", "t:Inside#0"])
    expect(all.selection.$head.parent.textContent).toBe("Alpha")
    const none = apply(all, unfoldAll)
    expect(folded(none)).toEqual([])
  })

  it("makes a new item after a folded item on Enter at the end of its first line, and the fold stays", () => {
    const { state } = start(["l:item a#0"], startOf(doc, "item a") + "item a".length)
    const next = apply(state, enterAfterFold)
    expect(folded(next)).toEqual(["l:item a#0"])
    expect(shape(next.doc)).toContain("bullet_list[list_item[p:item a bullet_list[list_item[p:sub a1]]] list_item[p:] list_item[p:item b]]")
    expect(next.selection.$head.parent.textContent).toBe("")
  })
})
