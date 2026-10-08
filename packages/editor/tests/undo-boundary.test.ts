import type { Node as PMNode } from "@milkdown/kit/prose/model"
import { EditorState, TextSelection, type Command, type Transaction } from "@milkdown/kit/prose/state"
import { prosemirrorToYXmlFragment, updateYFragment, yUndoPlugin, yUndoPluginKey, ySyncPlugin, ySyncPluginKey, yXmlFragmentToProseMirrorRootNode } from "y-prosemirror"
import * as Y from "yjs"
import { describe, expect, it } from "vitest"
import { ownUndoStep } from "../src/collab/undo-boundary"
import { indentBlocks } from "../src/toggle/nest-commands"
import { blocksSchema, docOf, p, shape, startOf, toggle } from "./blocks-test-schema"

// Unit 30C: a Tab right after typing is an undo step of its own. The test
// uses the real `yUndoPlugin` of y-prosemirror and its `Y.UndoManager`
// (capture time 500 ms). WHY no `EditorView`: the suite runs in Node with
// no DOM. Each write to Yjs here does what `ySyncPlugin` does in the update
// of its view, inside `dispatch`: a transaction with the origin
// `ySyncPluginKey`. Every step runs in the same tick, with no pause, so the
// manager groups every write that has no boundary between.

// The start of the text of the last paragraph whose text starts with
// "below" (the typing adds letters to it).
function belowStart(doc: PMNode): number {
  let found = -1
  doc.descendants((child, pos) => {
    if (child.isTextblock && child.textContent.startsWith("below")) found = pos + 1
    return true
  })
  if (found < 0) throw new Error("no paragraph below")
  return found
}

function setup() {
  const ydoc = new Y.Doc()
  const fragment = ydoc.getXmlFragment("prosemirror")
  prosemirrorToYXmlFragment(docOf(toggle("Box", p("inside")), p("below")), fragment)
  const read = (): PMNode => yXmlFragmentToProseMirrorRootNode(fragment, blocksSchema)
  let state = EditorState.create({ schema: blocksSchema, doc: read(), plugins: [ySyncPlugin(fragment), yUndoPlugin()] })
  const undoManager = yUndoPluginKey.getState(state)?.undoManager
  if (!undoManager) throw new Error("no undo manager")
  const write = (doc: PMNode): void => ydoc.transact(() => updateYFragment(ydoc, fragment, doc, { mapping: new Map(), isOMark: new Map() }), ySyncPluginKey)
  // The dispatch of the view: the new state, then the write to Yjs.
  const dispatch = (tr: Transaction): void => {
    state = state.apply(tr)
    write(state.doc)
  }
  // Typing: one letter at the end of "below".
  const type = (letter: string): void => {
    const start = belowStart(state.doc)
    const end = start + state.doc.resolve(start).parent.content.size
    dispatch(state.tr.insertText(letter, end))
  }
  const caretInBelow = (): void => {
    state = state.apply(state.tr.setSelection(TextSelection.create(state.doc, belowStart(state.doc))))
  }
  return { read, undoManager, dispatch, type, caretInBelow, state: () => state }
}

describe("ownUndoStep gives a move an undo step of its own", () => {
  it("without the boundary, one undo takes the typing and the Tab back together (the bug of Unit 30B)", () => {
    const run = setup()
    run.type("X")
    run.caretInBelow()
    indentBlocks(run.state(), run.dispatch)
    expect(shape(run.read())).toBe("toggle[title:Box p:inside p:belowX]")
    run.undoManager.undo()
    expect(shape(run.read())).toBe("toggle[title:Box p:inside] p:below")
  })

  it("with the boundary, one undo takes only the Tab back, and the typing stays", () => {
    const run = setup()
    run.type("X")
    run.caretInBelow()
    ownUndoStep(indentBlocks as Command)(run.state(), run.dispatch)
    expect(shape(run.read())).toBe("toggle[title:Box p:inside p:belowX]")
    run.undoManager.undo()
    expect(shape(run.read())).toBe("toggle[title:Box p:inside] p:belowX")
    run.undoManager.undo()
    expect(shape(run.read())).toBe("toggle[title:Box p:inside] p:below")
  })

  it("keeps the typing after the move out of the step of the move", () => {
    const run = setup()
    run.caretInBelow()
    ownUndoStep(indentBlocks as Command)(run.state(), run.dispatch)
    run.type("Y")
    expect(shape(run.read())).toBe("toggle[title:Box p:inside p:belowY]")
    run.undoManager.undo()
    expect(shape(run.read())).toBe("toggle[title:Box p:inside p:below]")
  })

  it("leaves the open step alone when the command changes nothing", () => {
    const run = setup()
    run.type("X")
    // Tab in the title of the toggle at the top does nothing.
    const title = startOf(run.state().doc, "Box")
    const state = run.state().apply(run.state().tr.setSelection(TextSelection.create(run.state().doc, title)))
    expect(ownUndoStep(indentBlocks as Command)(state, run.dispatch)).toBe(true)
    run.type("Z")
    run.undoManager.undo()
    expect(shape(run.read())).toBe("toggle[title:Box p:inside] p:below")
  })

  it("asks the command only, with no boundary, when there is no dispatch", () => {
    const run = setup()
    run.caretInBelow()
    const stops: number[] = []
    const original = run.undoManager.stopCapturing.bind(run.undoManager)
    run.undoManager.stopCapturing = () => {
      stops.push(1)
      original()
    }
    expect(ownUndoStep(indentBlocks as Command)(run.state())).toBe(true)
    expect(stops).toHaveLength(0)
    ownUndoStep(indentBlocks as Command)(run.state(), run.dispatch)
    expect(stops).toHaveLength(2)
  })
})
