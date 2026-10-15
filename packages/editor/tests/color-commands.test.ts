import type { Node as PMNode, TagParseRule, StyleParseRule } from "@milkdown/kit/prose/model"
import { EditorState, TextSelection, type Transaction } from "@milkdown/kit/prose/state"
import { prosemirrorToYXmlFragment, yXmlFragmentToProseMirrorRootNode } from "y-prosemirror"
import * as Y from "yjs"
import { afterEach, describe, expect, it } from "vitest"
import {
  applyLastColorCommand,
  backgroundScope,
  backgroundScopeHint,
  colorMarkSpec,
  colorsAtSelection,
  forgetPickedColor,
  lastPickedColor,
  rememberPickedColor,
  setColorCommand,
  usePickedColorStorage,
} from "../src/markdown/color-commands"
import { LAST_COLOR_STORAGE_KEY, parseStoredPickedColor, serializePickedColor } from "../src/markdown/color-logic"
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

afterEach(() => {
  forgetPickedColor()
  usePickedColorStorage(null)
})

// A plain object in place of `localStorage`, shared by two "pages" of one
// machine.
function machineStorage() {
  const data = new Map<string, string>()
  return {
    data,
    storage: { getItem: (key: string) => data.get(key) ?? null, setItem: (key: string, value: string) => void data.set(key, value), removeItem: (key: string) => void data.delete(key) },
  }
}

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

// Unit 31A: the last colour is a value of this machine.
describe("the stored last colour", () => {
  it("stores each pick, and a new page of the same machine applies it with the key", () => {
    const machine = machineStorage()
    usePickedColorStorage(() => machine.storage)
    rememberPickedColor({ kind: "text", name: "blue" })
    expect(machine.data.get(LAST_COLOR_STORAGE_KEY)).toBe('{"kind":"text","name":"blue"}')
    rememberPickedColor({ kind: "background", name: "pink" })
    // A reload: the memory of the page is gone, the storage stays.
    forgetPickedColor()
    expect(lastPickedColor()).toEqual({ kind: "background", name: "pink" })
    const state = run(stateWith(docOf(paragraph("hello")), 1, 6), applyLastColorCommand)
    expect(colorRuns(state.doc)).toEqual(["hello[bg=pink]"])
    // Default is not a pick, and does not clear the stored colour.
    rememberPickedColor(null)
    expect(lastPickedColor()).toEqual({ kind: "background", name: "pink" })
  })

  it("ignores an invalid stored value, and the key still takes the press and does nothing", () => {
    const machine = machineStorage()
    usePickedColorStorage(() => machine.storage)
    for (const raw of ["{bad", "[1]", "null", '"blue"', '{"kind":"text","name":"teal"}', '{"kind":"border","name":"red"}', '{"kind":"text","name":"Blue"}', '{"kind":"text"}']) {
      machine.data.set(LAST_COLOR_STORAGE_KEY, raw)
      expect(lastPickedColor(), raw).toBeNull()
      const state = stateWith(docOf(paragraph("hello")), 1, 6)
      expect(run(state, applyLastColorCommand).doc.eq(state.doc), raw).toBe(true)
    }
  })

  it("keeps the colour for the page when the storage is blocked", () => {
    usePickedColorStorage(() => {
      throw new Error("blocked")
    })
    expect(() => rememberPickedColor({ kind: "text", name: "green" })).not.toThrow()
    expect(lastPickedColor()).toEqual({ kind: "text", name: "green" })
  })

  it("reads and writes one form", () => {
    expect(serializePickedColor({ kind: "background", name: "yellow" })).toBe('{"kind":"background","name":"yellow"}')
    expect(parseStoredPickedColor('{"kind":"background","name":"yellow","extra":1}')).toEqual({ kind: "background", name: "yellow" })
    expect(parseStoredPickedColor(null)).toBeNull()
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

// Unit 32A (user choice "No selection means whole block", 2026-10-15): a
// background colour with nothing selected goes to the whole block, and a
// selection keeps the rule of 1.2.1.
describe("the background colour of a whole block (Unit 32A)", () => {
  const strong = s.marks["strong"]!
  const link = s.marks["link"]!
  const inlineCode = s.marks["inlineCode"]!
  const heading = (text: string) => s.nodes["heading"]!.create({ level: 2 }, s.text(text))
  const item = (...blocks: PMNode[]) => s.nodes["list_item"]!.create(null, blocks)
  const task = (checked: boolean, text: string) => s.nodes["list_item"]!.create({ checked }, [paragraph(text)])
  const list = (...items: PMNode[]) => s.nodes["bullet_list"]!.create(null, items)
  const quote = (text: string) => s.nodes["blockquote"]!.create(null, [paragraph(text)])
  const toggleOf = (title: string, ...body: PMNode[]) =>
    s.nodes["toggle_block"]!.create(null, [s.nodes["toggle_title"]!.create(null, title ? s.text(title) : null), ...(body.length > 0 ? body : [s.nodes["paragraph"]!.create()])])
  const inTitle = (doc: PMNode, title: string) => {
    let found = -1
    doc.descendants((node, pos) => {
      if (found < 0 && node.type.name === "toggle_title" && node.textContent === title) found = pos + 1
      return found < 0
    })
    return found
  }
  const dispatchCount = (state: EditorState, command: (state: EditorState, dispatch?: (tr: Transaction) => void) => boolean): number => {
    let count = 0
    command(state, () => {
      count += 1
    })
    return count
  }

  it("colours all the text of the block when nothing is selected, and keeps the caret", () => {
    const state = run(stateWith(docOf(paragraph("hello world")), 4), setColorCommand("background", "yellow"))
    expect(colorRuns(state.doc)).toEqual(["hello world[bg=yellow]"])
    expect([state.selection.from, state.selection.to]).toEqual([4, 4])
    expect(colorsAtSelection(state).background).toBe("yellow")
  })

  it("colours only the selected text when text is selected, as in 1.2.1", () => {
    const state = run(stateWith(docOf(paragraph("hello world")), 1, 6), setColorCommand("background", "yellow"))
    expect(colorRuns(state.doc)).toEqual(["hello[bg=yellow]", " world"])
  })

  it("colours the block of the caret only, in a heading, a list item, a task item, and a quote", () => {
    const doc = docOf(heading("Title"), list(item(paragraph("first")), task(false, "todo")), quote("said"), paragraph("other"))
    for (const [text, expected] of [
      ["Title", ["Title[bg=blue]", "first", "todo", "said", "other"]],
      ["first", ["Title", "first[bg=blue]", "todo", "said", "other"]],
      ["todo", ["Title", "first", "todo[bg=blue]", "said", "other"]],
      ["said", ["Title", "first", "todo", "said[bg=blue]", "other"]],
    ] as const) {
      let at = -1
      doc.descendants((node, pos) => {
        if (at < 0 && node.isTextblock && node.textContent === text) at = pos + 2
        return at < 0
      })
      const state = run(stateWith(doc, at), setColorCommand("background", "blue"))
      expect(colorRuns(state.doc), text).toEqual(expected)
    }
  })

  it("replaces the colour of the block with a new one, and Default removes it", () => {
    let state = run(stateWith(docOf(paragraph("hello world")), 3), setColorCommand("background", "yellow"))
    state = run(state, setColorCommand("background", "green"))
    expect(colorRuns(state.doc)).toEqual(["hello world[bg=green]"])
    state = run(state, setColorCommand("background", null))
    expect(colorRuns(state.doc)).toEqual(["hello world"])
  })

  it("takes away a partial background first and wraps the whole block once", () => {
    let state = stateWith(docOf(paragraph("one two three")), 5, 8)
    state = run(state, setColorCommand("background", "red"))
    expect(colorRuns(state.doc)).toEqual(["one ", "two[bg=red]", " three"])
    state = state.apply(state.tr.setSelection(TextSelection.create(state.doc, 2)))
    state = run(state, setColorCommand("background", "yellow"))
    expect(colorRuns(state.doc)).toEqual(["one two three[bg=yellow]"])
    // Default takes away a partial background of the block, too.
    let partial = stateWith(docOf(paragraph("one two three")), 5, 8)
    partial = run(partial, setColorCommand("background", "red"))
    partial = partial.apply(partial.tr.setSelection(TextSelection.create(partial.doc, 2)))
    partial = run(partial, setColorCommand("background", null))
    expect(colorRuns(partial.doc)).toEqual(["one two three"])
  })

  it("keeps a text colour of part of the block, and keeps bold, a link, and inline code", () => {
    const text = s.text("a ")
    const para = s.nodes["paragraph"]!.create(null, [
      text,
      s.text("bold", [strong.create()]),
      s.text(" "),
      s.text("site", [link.create({ href: "https://example.com", title: null })]),
      s.text(" "),
      s.text("code", [inlineCode.create()]),
      s.text(" red", [textColor.create({ color: "red" })]),
    ])
    const state = run(stateWith(docOf(para), 3), setColorCommand("background", "pink"))
    const marks: string[] = []
    state.doc.descendants((node) => {
      if (node.isText) marks.push(`${node.text}:${node.marks.map((mark) => mark.type.name).join("+")}`)
      return true
    })
    expect(marks).toEqual(["a :backgroundColor", "bold:strong+backgroundColor", " :backgroundColor", "site:link+backgroundColor", " :backgroundColor", "code:inlineCode+backgroundColor", " red:textColor+backgroundColor"])
  })

  it("leaves a text colour to the rule of 1.2.1: the stored mark of the caret, no change of the text", () => {
    const state = run(stateWith(docOf(paragraph("hello")), 3), setColorCommand("text", "red"))
    expect(colorRuns(state.doc)).toEqual(["hello"])
    expect(colorsAtSelection(state).text).toBe("red")
  })

  it("keeps the rule of 1.2.1 in an empty block, in a block with only spaces, and in a code block", () => {
    const empty = run(stateWith(docOf(s.nodes["paragraph"]!.create()), 1), setColorCommand("background", "red"))
    expect(empty.doc.textContent).toBe("")
    expect(colorsAtSelection(empty).background).toBe("red")
    expect(backgroundScope(stateWith(docOf(s.nodes["paragraph"]!.create()), 1))).toBe("text")
    const spaces = run(stateWith(docOf(paragraph("   ")), 2), setColorCommand("background", "red"))
    expect(colorRuns(spaces.doc)).toEqual(["   "])
    const code = s.nodes["code_block"]!.create(null, s.text("const a = 1"))
    const inCode = stateWith(docOf(code), 3)
    expect(backgroundScope(inCode)).toBe("text")
    expect(run(inCode, setColorCommand("background", "red")).doc.eq(inCode.doc)).toBe(true)
  })

  it("makes no change, and no undo step, when the block has the colour already", () => {
    const state = run(stateWith(docOf(paragraph("hello")), 2), setColorCommand("background", "gray"))
    expect(dispatchCount(state, setColorCommand("background", "gray"))).toBe(0)
    expect(dispatchCount(stateWith(docOf(paragraph("hello")), 2), setColorCommand("background", null))).toBe(0)
    expect(dispatchCount(state, setColorCommand("background", "red"))).toBe(1)
  })

  it("applies the last picked background colour to the whole block with the key", () => {
    rememberPickedColor({ kind: "background", name: "orange" })
    const state = run(stateWith(docOf(paragraph("hello world")), 3), applyLastColorCommand)
    expect(colorRuns(state.doc)).toEqual(["hello world[bg=orange]"])
  })

  it("colours the whole toggle with the caret in its title, with an empty selection or a selection inside the title", () => {
    const doc = docOf(toggleOf("Plan", paragraph("body")))
    const caret = run(stateWith(doc, inTitle(doc, "Plan") + 2), setColorCommand("background", "yellow"))
    expect(caret.doc.firstChild?.attrs["color"]).toBe("yellow")
    expect(colorRuns(caret.doc)).toEqual(["Plan", "body"])
    expect(colorsAtSelection(caret).background).toBe("yellow")
    const selected = run(stateWith(doc, inTitle(doc, "Plan"), inTitle(doc, "Plan") + 3), setColorCommand("background", "green"))
    expect(selected.doc.firstChild?.attrs["color"]).toBe("green")
    const replaced = run(caret, setColorCommand("background", "purple"))
    expect(replaced.doc.firstChild?.attrs["color"]).toBe("purple")
    const removed = run(replaced, setColorCommand("background", null))
    expect(removed.doc.firstChild?.attrs["color"]).toBeNull()
    expect(dispatchCount(removed, setColorCommand("background", null))).toBe(0)
  })

  it("colours a toggle in an empty title, and colours the paragraph of the body, not the toggle, with the caret in the body", () => {
    const doc = docOf(toggleOf("", paragraph("body")))
    const title = run(stateWith(doc, inTitle(doc, "")), setColorCommand("background", "blue"))
    expect(title.doc.firstChild?.attrs["color"]).toBe("blue")
    const body = run(stateWith(doc, inTitle(doc, "") + 3), setColorCommand("background", "blue"))
    expect(body.doc.firstChild?.attrs["color"]).toBeNull()
    expect(colorRuns(body.doc)).toEqual(["body[bg=blue]"])
  })

  it("gives a text colour in a toggle title no effect, as in 1.2.1", () => {
    const doc = docOf(toggleOf("Plan", paragraph("body")))
    const state = run(stateWith(doc, inTitle(doc, "Plan"), inTitle(doc, "Plan") + 3), setColorCommand("text", "red"))
    expect(state.doc.eq(doc)).toBe(true)
  })

  it("keeps the colour of an outer toggle and gives an inner toggle its own", () => {
    const doc = docOf(toggleOf("Outer", toggleOf("Inner", paragraph("deep"))))
    let state = run(stateWith(doc, inTitle(doc, "Outer")), setColorCommand("background", "gray"))
    state = state.apply(state.tr.setSelection(TextSelection.create(state.doc, inTitle(state.doc, "Inner"))))
    state = run(state, setColorCommand("background", "red"))
    expect(state.doc.firstChild?.attrs["color"]).toBe("gray")
    expect(state.doc.firstChild?.child(1).attrs["color"]).toBe("red")
  })

  it("names where a pick goes, for the hint of the colour menu", () => {
    const doc = docOf(toggleOf("Plan", paragraph("body")), paragraph("text"))
    expect(backgroundScopeHint(stateWith(doc, inTitle(doc, "Plan")))).toBe("Colors the whole toggle")
    expect(backgroundScopeHint(stateWith(doc, inTitle(doc, "Plan") + 4 + 2))).toBe("Colors the whole block")
    expect(backgroundScopeHint(stateWith(docOf(paragraph("text")), 1, 3))).toBe("Colors the selected text")
    expect(backgroundScopeHint(stateWith(docOf(s.nodes["paragraph"]!.create()), 1))).toBe("Colors the text typed next")
  })

  it("syncs a block colour and a toggle colour to a second client through Yjs", () => {
    const doc = docOf(toggleOf("Plan", paragraph("body")), paragraph("text"))
    let state = run(stateWith(doc, inTitle(doc, "Plan")), setColorCommand("background", "yellow"))
    state = state.apply(state.tr.setSelection(TextSelection.create(state.doc, state.doc.content.size - 2)))
    state = run(state, setColorCommand("background", "blue"))
    const first = new Y.Doc()
    const second = new Y.Doc()
    first.on("update", (update: Uint8Array) => Y.applyUpdate(second, update))
    prosemirrorToYXmlFragment(state.doc, first.getXmlFragment("prosemirror"))
    const seen = yXmlFragmentToProseMirrorRootNode(second.getXmlFragment("prosemirror"), s)
    expect(seen.eq(state.doc)).toBe(true)
    expect(seen.firstChild?.attrs["color"]).toBe("yellow")
    expect(colorRuns(seen)).toEqual(["Plan", "body", "text[bg=blue]"])
  })
})
