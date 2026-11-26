import type { Node as PMNode, StyleParseRule, TagParseRule } from "@milkdown/kit/prose/model"
import { EditorState, TextSelection, type Transaction } from "@milkdown/kit/prose/state"
import { prosemirrorToYXmlFragment, yXmlFragmentToProseMirrorRootNode } from "y-prosemirror"
import * as Y from "yjs"
import { describe, expect, it } from "vitest"
import { setSizeCommand, sizeAtSelection, sizeMarkSpec, stepSizeCommand } from "../src/markdown/size-commands"
import { colorSchema } from "./color-test-schema"

// Unit 37B: the commands of the size box and of the step keys, with a plain
// ProseMirror schema that has the real size mark spec, and the sync of the
// mark through Yjs.

const s = colorSchema
const fontSize = s.marks["fontSize"]!

function stateWith(doc: PMNode, from: number, to = from): EditorState {
  return EditorState.create({ doc, selection: TextSelection.create(doc, from, to) })
}

type Cmd = (state: EditorState, dispatch?: (tr: Transaction) => void) => boolean

function run(state: EditorState, command: Cmd): EditorState {
  let next = state
  const handled = command(state, (tr) => {
    next = state.apply(tr)
  })
  expect(handled).toBe(true)
  return next
}

// The text of each run with its size, for example "lo[14]".
function sizeRuns(doc: PMNode): string[] {
  const result: string[] = []
  doc.descendants((node) => {
    if (!node.isText) return true
    const mark = node.marks.find((candidate) => candidate.type === fontSize)
    result.push(mark ? `${node.text ?? ""}[${String(mark.attrs["size"])}]` : (node.text ?? ""))
    return false
  })
  return result
}

const paragraph = (text: string) => s.nodes["paragraph"]!.create(null, s.text(text))
const docOf = (...blocks: PMNode[]) => s.nodes["doc"]!.create(null, blocks)

describe("setSizeCommand", () => {
  it("sets the size of the selection, keeps the selection, and a second size takes the place of the first", () => {
    let state = stateWith(docOf(paragraph("hello world")), 1, 6)
    state = run(state, setSizeCommand(14))
    expect(sizeRuns(state.doc)).toEqual(["hello[14]", " world"])
    expect([state.selection.from, state.selection.to]).toEqual([1, 6])
    state = run(state, setSizeCommand(36))
    expect(sizeRuns(state.doc)).toEqual(["hello[36]", " world"])
  })

  it("removes the size with Default, and writes no mark", () => {
    let state = stateWith(docOf(paragraph("hello world")), 1, 12)
    state = run(state, setSizeCommand(24))
    state = run(state, setSizeCommand(null))
    expect(sizeRuns(state.doc)).toEqual(["hello world"])
  })

  it("refuses a size outside 8 to 72 and a size that is not a whole number", () => {
    const state = stateWith(docOf(paragraph("hello")), 1, 4)
    for (const size of [7, 73, 14.5, 0, -14, Number.NaN]) {
      expect(setSizeCommand(size)(state, () => undefined), String(size)).toBe(false)
    }
  })

  it("sets the size of the text typed next when nothing is selected", () => {
    let state = stateWith(docOf(paragraph("ab")), 3)
    state = run(state, setSizeCommand(18))
    expect(state.storedMarks?.some((mark) => mark.type === fontSize && mark.attrs["size"] === 18)).toBe(true)
    state = state.apply(state.tr.insertText("X"))
    expect(sizeRuns(state.doc)).toEqual(["ab", "X[18]"])
    state = run(stateWith(state.doc, 4), setSizeCommand(null))
    state = state.apply(state.tr.insertText("Y"))
    expect(sizeRuns(state.doc)).toEqual(["ab", "X[18]", "Y"])
  })

  it("sets the size on each range of a selection that spans two blocks", () => {
    const doc = docOf(paragraph("first"), paragraph("second"))
    let state = stateWith(doc, 3, 11)
    state = run(state, setSizeCommand(30))
    expect(sizeRuns(state.doc)).toEqual(["fi", "rst[30]", "sec[30]", "ond"])
  })

  it("keeps the size when the same size is set again, with no new step", () => {
    let state = stateWith(docOf(paragraph("hello")), 1, 6)
    state = run(state, setSizeCommand(14))
    let steps = 0
    setSizeCommand(14)(state, (tr) => {
      steps += tr.steps.length
    })
    expect(steps).toBe(0)
  })
})

describe("sizeAtSelection", () => {
  it("gives the size of the text, and null for the default text", () => {
    const doc = docOf(paragraph("hello world"))
    expect(sizeAtSelection(stateWith(doc, 1, 6))).toEqual({ size: null, mixed: false, first: null })
    const sized = run(stateWith(doc, 1, 6), setSizeCommand(14))
    expect(sizeAtSelection(stateWith(sized.doc, 1, 6))).toEqual({ size: 14, mixed: false, first: 14 })
  })

  it("gives null with mixed true for a selection of two sizes, and the first size for the step keys", () => {
    let state = stateWith(docOf(paragraph("hello world")), 1, 6)
    state = run(state, setSizeCommand(14))
    const mixed = sizeAtSelection(stateWith(state.doc, 1, 12))
    expect(mixed).toEqual({ size: null, mixed: true, first: 14 })
    state = run(stateWith(state.doc, 7, 12), setSizeCommand(36))
    expect(sizeAtSelection(stateWith(state.doc, 1, 12))).toEqual({ size: null, mixed: true, first: 14 })
  })

  it("gives the size at the caret, and the stored size after a size is set with no selection", () => {
    let state = stateWith(docOf(paragraph("hello")), 1, 6)
    state = run(state, setSizeCommand(24))
    expect(sizeAtSelection(stateWith(state.doc, 3)).size).toBe(24)
    const empty = stateWith(docOf(paragraph("hello")), 3)
    expect(sizeAtSelection(run(empty, setSizeCommand(18))).size).toBe(18)
  })
})

describe("stepSizeCommand", () => {
  it("steps the default text up to 14 and down to 11, and then through the list", () => {
    const doc = docOf(paragraph("hello"))
    let up = run(stateWith(doc, 1, 6), stepSizeCommand(1))
    expect(sizeRuns(up.doc)).toEqual(["hello[14]"])
    up = run(stateWith(up.doc, 1, 6), stepSizeCommand(1))
    expect(sizeRuns(up.doc)).toEqual(["hello[18]"])
    const down = run(stateWith(doc, 1, 6), stepSizeCommand(-1))
    expect(sizeRuns(down.doc)).toEqual(["hello[11]"])
  })

  it("stops at 72 and at 8, and still takes the key", () => {
    let state = run(stateWith(docOf(paragraph("hello")), 1, 6), setSizeCommand(72))
    state = run(stateWith(state.doc, 1, 6), stepSizeCommand(1))
    expect(sizeRuns(state.doc)).toEqual(["hello[72]"])
    state = run(stateWith(state.doc, 1, 6), setSizeCommand(8))
    state = run(stateWith(state.doc, 1, 6), stepSizeCommand(-1))
    expect(sizeRuns(state.doc)).toEqual(["hello[8]"])
  })

  it("gives one size to a mixed selection, from the size of its first text", () => {
    let state = run(stateWith(docOf(paragraph("hello world")), 1, 6), setSizeCommand(14))
    state = run(stateWith(state.doc, 7, 12), setSizeCommand(60))
    state = run(stateWith(state.doc, 1, 12), stepSizeCommand(1))
    expect(sizeRuns(state.doc)).toEqual(["hello world[18]"])
  })
})

describe("the paste rules of the size mark", () => {
  const rules = sizeMarkSpec().parseDOM ?? []
  const element = (attributes: Record<string, string>) => ({ getAttribute: (name: string) => attributes[name] ?? null }) as unknown as HTMLElement

  it("reads the span of x-editor itself (a copy inside x-editor)", () => {
    const tag = rules[0] as TagParseRule
    expect(tag.tag).toBe("span[data-font-size]")
    expect(tag.getAttrs?.(element({ "data-font-size": "14" }))).toEqual({ size: 14 })
    expect(tag.getAttrs?.(element({ "data-font-size": "7" }))).toBe(false)
    expect(tag.getAttrs?.(element({ "data-font-size": "14.5" }))).toBe(false)
    expect(tag.getAttrs?.(element({ "data-font-size": "abc" }))).toBe(false)
  })

  it("maps a CSS size of another app to a mark only in whole points from 8 to 72", () => {
    const style = rules[1] as StyleParseRule
    expect(style.style).toBe("font-size")
    expect(style.getAttrs?.("14pt")).toEqual({ size: 14 })
    expect(style.getAttrs?.("16px")).toBe(false)
    expect(style.getAttrs?.("10.5pt")).toBe(false)
    expect(style.getAttrs?.("200pt")).toBe(false)
    expect(style.getAttrs?.("large")).toBe(false)
  })

  it("draws a span with the data attribute, a class, and the size in points", () => {
    const mark = fontSize.create({ size: 24 })
    expect(sizeMarkSpec().toDOM?.(mark, true)).toEqual(["span", { "data-font-size": "24", class: "x-font-size", style: "font-size: 24pt" }, 0])
    expect(sizeMarkSpec().priority).toBeLessThan(20)
  })
})

describe("the sync of the size mark through Yjs", () => {
  it("gives a second client the same marks with their sizes, and a change of a size", () => {
    let state = stateWith(docOf(paragraph("one two three")), 1, 8)
    state = run(state, setSizeCommand(14))
    state = run(stateWith(state.doc, 9, 14), setSizeCommand(36))
    const first = new Y.Doc()
    const second = new Y.Doc()
    first.on("update", (update: Uint8Array) => Y.applyUpdate(second, update))
    prosemirrorToYXmlFragment(state.doc, first.getXmlFragment("prosemirror"))
    const seen = yXmlFragmentToProseMirrorRootNode(second.getXmlFragment("prosemirror"), s)
    expect(sizeRuns(seen)).toEqual(["one two[14]", " ", "three[36]"])
    expect(seen.eq(state.doc)).toBe(true)
  })
})
