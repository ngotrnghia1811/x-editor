import { EditorState, TextSelection, type Transaction } from "@milkdown/kit/prose/state"
import { describe, expect, it } from "vitest"
import type { EditorView } from "@milkdown/kit/prose/view"
import { createFoldPlugin, enterAfterFold, FOLD_LOADED_META, FOLD_REVEAL_META, foldAllHeadings, foldPluginKey, hasFolds, toggleBlockAtCursor, toggleFoldAtCursor, unfoldAll } from "../src/folding/fold-plugin"
import { insertToggle, toggleTitleEnter, typedToggle } from "../src/toggle/toggle-commands"
import { code, docOf, h, li, p, shape, startOf, table, task, toggle, ul } from "./blocks-test-schema"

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

function start(stored: string[] = [], at = startOf(doc, "gamma one"), legacyClosedToggles: string[] | null = null, from = doc) {
  const saved: string[][] = []
  const plugin = createFoldPlugin({ load: () => ({ keys: stored, legacyClosedToggles }), save: (keys) => saved.push([...keys]) })
  const state = EditorState.create({ doc: from, plugins: [plugin], selection: TextSelection.create(from, Math.min(at, from.content.size - 1)) })
  return { state, saved, plugin }
}

// The view part of the plugin with a stand-in view, for the saves.
function viewOf(plugin: ReturnType<typeof createFoldPlugin>, state: EditorState) {
  const view = { state } as EditorView
  const part = plugin.spec.view?.(view)
  return (next: EditorState) => {
    const previous = view.state
    ;(view as { state: EditorState }).state = next
    part?.update?.(view, previous)
  }
}

function apply(state: EditorState, command: (state: EditorState, dispatch: (tr: Transaction) => void) => boolean): EditorState {
  let next = state
  command(state, (tr) => (next = state.apply(tr)))
  return next
}

const folded = (state: EditorState) => [...(foldPluginKey.getState(state)?.folded ?? [])].sort()
const caretText = (state: EditorState) => `${state.selection.$head.parent.textContent}@${state.selection.$head.parentOffset}`
const hiddenTexts = (state: EditorState) =>
  (foldPluginKey.getState(state)?.hidden ?? []).map((range) => state.doc.textBetween(range.from, range.to, "|"))

describe("the fold plugin", () => {
  it("starts with the stored folds of the document and hides their blocks", () => {
    const { state } = start(["h:Beta#0", "o:Inside#0"])
    expect(folded(state)).toEqual(["h:Beta#0", "o:Inside#0"])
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
    const { state } = start([], startOf(doc, "Inside") + 6)
    expect(hiddenTexts(state)).toEqual(["toggle body"])
    const tr = state.tr.insertText("x", startOf(doc, "toggle body"))
    const typed = state.apply(tr.setSelection(TextSelection.create(tr.doc, startOf(doc, "toggle body") + 1)))
    expect(folded(typed)).toEqual(["o:Inside#0"])
    expect(hiddenTexts(typed)).toEqual([])
  })

  it("keeps the fold of a heading whose text the user edits", () => {
    const { state } = start(["h:Gamma#0"], startOf(doc, "Gamma") + 5)
    const edited = state.apply(state.tr.insertText(" two", startOf(doc, "Gamma") + 5))
    expect(folded(edited)).toEqual(["h:Gamma two#0"])
  })

  it("folds every heading, and unfolds every block, the toggles too", () => {
    const { state } = start([], startOf(doc, "beta one"))
    const all = apply(state, foldAllHeadings)
    expect(folded(all)).toEqual(["h:Alpha#0", "h:Beta#0", "h:Gamma#0"])
    expect(all.selection.$head.parent.textContent).toBe("Alpha")
    const none = apply(all, unfoldAll)
    expect(folded(none)).toEqual(["o:Inside#0"])
    expect(hiddenTexts(none)).toEqual([])
    expect(hasFolds(none)).toBe(false)
  })

  it("makes a new item after a folded item on Enter at the end of its first line, and the fold stays", () => {
    const { state } = start(["l:item a#0"], startOf(doc, "item a") + "item a".length)
    const next = apply(state, enterAfterFold)
    expect(folded(next)).toEqual(["l:item a#0"])
    expect(shape(next.doc)).toContain("bullet_list[list_item[p:item a bullet_list[list_item[p:sub a1]]] list_item[p:] list_item[p:item b]]")
    expect(next.selection.$head.parent.textContent).toBe("")
  })
})

// Unit 29A: the user chose "New toggle starts closed".
describe("a new toggle block", () => {
  const plain = docOf(p("before"), p(""), p("after"))

  it("starts closed after Insert toggle block, with the caret in its title and no new key in the store", () => {
    const { state } = start([], startOf(plain, ""), null, plain)
    const inserted = apply(state, insertToggle)
    expect(shape(inserted.doc)).toBe("p:before toggle[title: p:] p:after")
    expect(inserted.selection.$from.parent.type.name).toBe("toggle_title")
    expect(foldPluginKey.getState(inserted)?.hidden).toHaveLength(1)
    expect(folded(inserted)).toEqual([])
  })

  it("starts closed after the typed rule >> , with the caret in its title", () => {
    const { state } = start([], startOf(plain, ""), null, plain)
    const typed = state.apply(state.tr.insertText(">> ", startOf(plain, "")))
    const at = startOf(plain, "")
    const tr = typedToggle(typed, at, at + 3)
    expect(tr).not.toBeNull()
    const ruled = typed.apply(tr!)
    expect(shape(ruled.doc)).toBe("p:before toggle[title: p:] p:after")
    expect(ruled.selection.$from.parent.type.name).toBe("toggle_title")
    expect(foldPluginKey.getState(ruled)?.hidden).toHaveLength(1)
  })

  // Unit 32A (user choice "Go to existing first line"): Enter in the title
  // goes into the body and opens a closed toggle. Unit 30B made a line
  // after the toggle, and the toggle stayed closed. Cmd+Enter opens it too.
  it("opens on Enter in the title and puts the caret in the body, and keeps its open key when the user types the title", () => {
    const { state } = start([], startOf(plain, ""), null, plain)
    const inserted = apply(state, insertToggle)
    const titled = inserted.apply(inserted.tr.insertText("Plan"))
    expect(folded(titled)).toEqual([])
    expect(foldPluginKey.getState(titled)?.hidden).toHaveLength(1)
    const entered = apply(titled, toggleTitleEnter)
    expect(entered.selection.$from.parent.type.name).toBe("paragraph")
    expect(entered.selection.$from.depth).toBe(2)
    expect(folded(entered)).toEqual(["o:Plan#0"])
    expect(foldPluginKey.getState(entered)?.hidden).toHaveLength(0)
    expect(shape(entered.doc)).toBe("p:before toggle[title:Plan p:] p:after")
    // Cmd+Enter on the title of a closed toggle opens it too.
    const back = titled.apply(titled.tr.setSelection(TextSelection.create(titled.doc, startOf(titled.doc, "Plan") + 4)))
    const opened = apply(back, toggleBlockAtCursor)
    expect(folded(opened)).toEqual(["o:Plan#0"])
    const longer = opened.apply(opened.tr.insertText(" B"))
    expect(folded(longer)).toEqual(["o:Plan B#0"])
    // Enter in the title of an open toggle keeps it open.
    const again = apply(longer, toggleTitleEnter)
    expect(folded(again)).toEqual(["o:Plan B#0"])
    expect(again.selection.$from.parent.type.name).toBe("paragraph")
  })

  it("starts closed when it comes from another machine or an import, that is, a replace of the document", () => {
    const { state } = start([], startOf(plain, "before"), null, plain)
    const replace = state.tr.replaceWith(0, state.doc.content.size, docOf(p("before"), toggle("From far", p("far body"))).content)
    const remote = state.apply(replace.setSelection(TextSelection.create(replace.doc, 1)))
    expect(hiddenTexts(remote)).toEqual(["far body"])
    expect(folded(remote)).toEqual([])
    // The caret of a replace that ends in the body (the import of a file
    // that ends with a toggle) moves out, and the toggle stays closed.
    const imported = state.apply(state.tr.replaceWith(0, state.doc.content.size, docOf(p("before"), toggle("Last", p("last body"))).content).scrollIntoView())
    expect(hiddenTexts(imported)).toEqual(["last body"])
    expect(imported.selection.$head.parent.type.name).toBe("toggle_title")
  })

  it("stays closed after a paste that ends in its body, and the caret goes after it", () => {
    const { state } = start([], startOf(plain, "before") + 6, null, plain)
    const tr = state.tr.replaceSelectionWith(toggle("Pasted", p("pasted body"))).setMeta("paste", true).setMeta("uiEvent", "paste")
    const at = startOf(tr.doc, "pasted body") + 3
    const pasted = state.apply(tr.setSelection(TextSelection.create(tr.doc, at)).scrollIntoView())
    expect(hiddenTexts(pasted)).toEqual(["pasted body"])
    expect(pasted.selection.$head.parent.textContent).not.toBe("pasted body")
  })
})

// Unit 29A: a store from Unit 28C keeps the open state of each toggle.
describe("the migration of a fold store from Unit 28C", () => {
  it("keeps a toggle open that the old list did not name, and a toggle closed that it named, and saves the new format once", () => {
    const two = docOf(toggle("Was open", p("one")), toggle("Was closed", p("two")), h(1, "Head"), p("text"))
    const { state, saved, plugin } = start(["h:Head#0"], 1, ["t:Was closed#0"], two)
    expect(folded(state)).toEqual(["h:Head#0", "o:Was open#0"])
    expect(hiddenTexts(state)).toEqual(["two", "text"])
    expect(foldPluginKey.getState(state)?.legacy).toBeNull()
    const update = viewOf(plugin, state)
    update(state.apply(state.tr.setMeta("x", true)))
    expect(saved).toEqual([["h:Head#0", "o:Was open#0"]])
  })

  it("waits for the document: the editor starts with one empty paragraph, and the Yjs document comes in the next transaction", () => {
    const seed = docOf(p())
    const { state, saved, plugin } = start(["h:Head#0"], 1, [], seed)
    expect(foldPluginKey.getState(state)?.legacy).not.toBeNull()
    const update = viewOf(plugin, state)
    const replace = state.tr.replaceWith(0, state.doc.content.size, docOf(toggle("Old", p("old body")), h(1, "Head"), p("text")).content)
    const loaded = state.apply(replace.setSelection(TextSelection.create(replace.doc, 2)))
    update(loaded)
    expect(folded(loaded)).toEqual(["h:Head#0", "o:Old#0"])
    expect(hiddenTexts(loaded)).toEqual(["text"])
    expect(saved).toEqual([["h:Head#0", "o:Old#0"]])
    // A toggle that the user makes after the migration starts closed.
    const more = loaded.apply(loaded.tr.insert(0, toggle("New", p("new body"))))
    update(more)
    expect(hiddenTexts(more)).toEqual(["new body", "text"])
  })

  it("saves the new format when the document has no toggle, so a later toggle never counts as an old open one", () => {
    const plainDoc = docOf(h(1, "Head"), p("text"))
    const { state, saved, plugin } = start([], 1, [], plainDoc)
    const update = viewOf(plugin, state)
    update(state.apply(state.tr.insertText("x", startOf(plainDoc, "text"))))
    expect(saved).toEqual([[]])
  })
})


// Unit 30B: Cmd+Enter (Ctrl+Enter on Ubuntu), like Notion.
describe("Cmd+Enter at the cursor", () => {
  const blocks = docOf(
    h(1, "Plan"),
    p("plan text"),
    ul(task(false, p("todo")), task(false, p("todo with kids"), ul(li(p("kid")))), li(p("plain"), ul(li(p("plain kid"))))),
    toggle("Box", p("box body"), h(2, "Lonely")),
    p("loose"),
    table("cell"),
    code("x = 1"),
  )
  const at = (text: string, offset = 0) => start([], startOf(blocks, text) + offset, null, blocks).state
  const checked = (state: EditorState, text: string) => state.doc.resolve(startOf(state.doc, text)).node(-1).attrs["checked"]

  it("ticks and unticks a task item, and a task item with sub-items ticks too (as in Notion)", () => {
    const ticked = apply(at("todo", 2), toggleBlockAtCursor)
    expect(checked(ticked, "todo")).toBe(true)
    expect(checked(apply(ticked, toggleBlockAtCursor), "todo")).toBe(false)
    const parent = apply(at("todo with kids"), toggleBlockAtCursor)
    expect(checked(parent, "todo with kids")).toBe(true)
    expect(folded(parent)).toEqual([])
  })

  it("folds a list item with sub-items, and a heading with a section from the heading only", () => {
    expect(folded(apply(at("plain"), toggleBlockAtCursor))).toEqual(["l:plain#0"])
    expect(folded(apply(at("Plan", 2), toggleBlockAtCursor))).toEqual(["h:Plan#0"])
  })

  it("opens and closes the nearest toggle from its title or its body, and a close puts the caret at the end of the title", () => {
    const opened = apply(at("Box"), toggleBlockAtCursor)
    expect(folded(opened)).toEqual(["o:Box#0"])
    const inBody = opened.apply(opened.tr.setSelection(TextSelection.create(opened.doc, startOf(opened.doc, "box body") + 3)))
    const closed = apply(inBody, toggleBlockAtCursor)
    expect(folded(closed)).toEqual([])
    expect(caretText(closed)).toBe("Box@3")
    // A heading with no section in a toggle body acts on the toggle.
    const lonely = opened.apply(opened.tr.setSelection(TextSelection.create(opened.doc, startOf(opened.doc, "Lonely"))))
    expect(folded(apply(lonely, toggleBlockAtCursor))).toEqual([])
  })

  it("returns false in a table, in a code block, and in a block with nothing to act on", () => {
    for (const text of ["cell", "x = 1", "loose"]) expect(toggleBlockAtCursor(at(text))).toBe(false)
  })
})

// Unit 30B: the store of Unit 28C moves to the new format when the stored
// document binds, even when the document is empty then.
describe("the load of the stored document", () => {
  it("saves the new format of an empty document at the load, so a toggle that the user makes later starts closed", () => {
    const seed = docOf(p())
    const { state, saved, plugin } = start(["h:Old#0"], 1, [], seed)
    const update = viewOf(plugin, state)
    const loaded = state.apply(state.tr.setMeta(FOLD_LOADED_META, true))
    update(loaded)
    expect(foldPluginKey.getState(loaded)?.legacy).toBeNull()
    expect(saved).toEqual([["h:Old#0"]])
    const made = loaded.apply(loaded.tr.replaceWith(0, loaded.doc.content.size, toggle("Made later", p("its body"))))
    update(made)
    expect(folded(made)).toEqual(["h:Old#0"])
    expect(hiddenTexts(made)).toEqual(["its body"])
  })

  it("does nothing more for a store that moved already with the content of the load", () => {
    const { state } = start([], 1, ["t:Inside#0"])
    expect(foldPluginKey.getState(state)?.legacy).toBeNull()
    expect(folded(state.apply(state.tr.setMeta(FOLD_LOADED_META, true)))).toEqual([])
  })
})
