import type { Node as PMNode, TagParseRule, StyleParseRule } from "@milkdown/kit/prose/model"
import { EditorState, TextSelection, type Transaction } from "@milkdown/kit/prose/state"
import { prosemirrorToYXmlFragment, yXmlFragmentToProseMirrorRootNode } from "y-prosemirror"
import * as Y from "yjs"
import { afterEach, describe, expect, it } from "vitest"
import {
  applyLastColorCommand,
  colorMarkSpec,
  colorsAtSelection,
  forgetPickedColor,
  lastPickedColor,
  rememberPickedColor,
  setColorCommand,
} from "../src/markdown/color-commands"
import { colorSchema } from "./color-test-schema"

// Unit 30D: the commands of the colour menu and of the key, with a plain
// ProseMirror schema that has the real colour mark specs, and the sync of
// the marks through Yjs.

const s = colorSchema
const textColor = s.marks["textColor"]!
const backgroundColor = s.marks["backgroundColor"]!

function stateWith(doc: PMNode, from: number, to = from): EditorState {
  return EditorState.create({ doc, selection: TextSelection.create(doc, from, to) })
}

function run(state: EditorState, command: (state: EditorState, dispatch?: (tr: Transaction) => void) => boolean): EditorState {
  let next = state
  const handled = command(state, (tr) => {
    next = state.apply(tr)
  })
  expect(handled).toBe(true)
  return next
}

// The text of each run with its colours, for example "lo[text=red]".
function colorRuns(doc: PMNode): string[] {
  const result: string[] = []
  doc.descendants((node) => {
    if (!node.isText) return true
    const parts = node.marks.flatMap((mark) => (mark.type === textColor ? [`text=${String(mark.attrs["color"])}`] : mark.type === backgroundColor ? [`bg=${String(mark.attrs["color"])}`] : []))
    result.push(parts.length > 0 ? `${node.text ?? ""}[${parts.join(",")}]` : (node.text ?? ""))
    return false
  })
  return result
}

const paragraph = (text: string) => s.nodes["paragraph"]!.create(null, s.text(text))
const docOf = (...blocks: PMNode[]) => s.nodes["doc"]!.create(null, blocks)

afterEach(() => forgetPickedColor())

describe("setColorCommand", () => {
  it("colours the selection, keeps the selection, and a second colour of the same kind takes the place of the first", () => {
    let state = stateWith(docOf(paragraph("hello world")), 1, 6)
    state = run(state, setColorCommand("text", "blue"))
    expect(colorRuns(state.doc)).toEqual(["hello[text=blue]", " world"])
    expect([state.selection.from, state.selection.to]).toEqual([1, 6])
    state = run(state, setColorCommand("text", "red"))
    expect(colorRuns(state.doc)).toEqual(["hello[text=red]", " world"])
  })

  it("keeps a text colour and a background colour together, and Default removes one kind only", () => {
    let state = stateWith(docOf(paragraph("hello world")), 1, 12)
    state = run(state, setColorCommand("text", "green"))
    state = run(state, setColorCommand("background", "yellow"))
    expect(colorRuns(state.doc)).toEqual(["hello world[text=green,bg=yellow]"])
    expect(colorsAtSelection(state)).toEqual({ text: "green", background: "yellow" })
    state = run(state, setColorCommand("text", null))
    expect(colorRuns(state.doc)).toEqual(["hello world[bg=yellow]"])
    state = run(state, setColorCommand("background", null))
    expect(colorRuns(state.doc)).toEqual(["hello world"])
  })

  it("sets the colour of the text typed next on an empty selection", () => {
    let state = stateWith(docOf(paragraph("ab")), 2)
    state = run(state, setColorCommand("text", "purple"))
    expect(colorsAtSelection(state)).toEqual({ text: "purple", background: null })
    state = state.apply(state.tr.insertText("X"))
    expect(colorRuns(state.doc)).toEqual(["a", "X[text=purple]", "b"])
  })

  it("leaves a code block with no colour", () => {
    const code = s.nodes["code_block"]!.create(null, s.text("const a = 1"))
    let state = stateWith(docOf(paragraph("text"), code), 1, 13)
    state = run(state, setColorCommand("background", "red"))
    expect(colorRuns(state.doc)).toEqual(["text[bg=red]", "const a = 1"])
  })
})

describe("the last colour and its key", () => {
  it("does nothing before the first pick, and still takes the key", () => {
    const state = stateWith(docOf(paragraph("hello")), 1, 6)
    expect(lastPickedColor()).toBeNull()
    expect(run(state, applyLastColorCommand).doc.eq(state.doc)).toBe(true)
  })

  it("applies the last picked colour again, and Default is not a pick", () => {
    rememberPickedColor({ kind: "background", name: "orange" })
    rememberPickedColor(null)
    const state = run(stateWith(docOf(paragraph("hello")), 1, 4), applyLastColorCommand)
    expect(colorRuns(state.doc)).toEqual(["hel[bg=orange]", "lo"])
  })
})

describe("the paste rules of the colour marks", () => {
  const textRules = colorMarkSpec("text").parseDOM ?? []
  const backgroundRules = colorMarkSpec("background").parseDOM ?? []
  const element = (attributes: Record<string, string>) => ({ getAttribute: (name: string) => attributes[name] ?? null }) as unknown as HTMLElement

  it("reads the span of x-editor itself (a copy inside x-editor)", () => {
    const tag = textRules[0] as TagParseRule
    expect(tag.tag).toBe("span[data-text-color]")
    expect(tag.getAttrs?.(element({ "data-text-color": "blue" }))).toEqual({ color: "blue" })
    expect(tag.getAttrs?.(element({ "data-text-color": "teal" }))).toBe(false)
    expect((backgroundRules[0] as TagParseRule).tag).toBe("span[data-background-color]")
  })

  it("maps a CSS colour of another app to a mark only for the 9 names", () => {
    const style = textRules[1] as StyleParseRule
    expect(style.style).toBe("color")
    expect(style.getAttrs?.("blue")).toEqual({ color: "blue" })
    expect(style.getAttrs?.("rgb(55, 53, 47)")).toBe(false)
    const background = backgroundRules[1] as StyleParseRule
    expect(background.style).toBe("background-color")
    expect(background.getAttrs?.("Yellow")).toEqual({ color: "yellow" })
    expect(background.getAttrs?.("#fbf3db")).toBe(false)
  })
})

describe("the sync of the colour marks through Yjs", () => {
  it("gives a second client the same marks with their names, and a change of a colour", () => {
    let state = stateWith(docOf(paragraph("one two three")), 1, 8)
    state = run(state, setColorCommand("text", "red"))
    state = run(state, setColorCommand("background", "blue"))
    const first = new Y.Doc()
    const second = new Y.Doc()
    first.on("update", (update: Uint8Array) => Y.applyUpdate(second, update))
    prosemirrorToYXmlFragment(state.doc, first.getXmlFragment("prosemirror"))
    const seen = yXmlFragmentToProseMirrorRootNode(second.getXmlFragment("prosemirror"), s)
    expect(colorRuns(seen)).toEqual(["one two[text=red,bg=blue]", " three"])
    expect(seen.eq(state.doc)).toBe(true)
  })
})
