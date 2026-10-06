import type { Node as PMNode } from "@milkdown/kit/prose/model"
import { chainCommands, deleteSelection, joinTextblockBackward, selectNodeBackward } from "@milkdown/kit/prose/commands"
import { undoInputRule } from "@milkdown/kit/prose/inputrules"
import { EditorState, TextSelection, type Command } from "@milkdown/kit/prose/state"
import { describe, expect, it } from "vitest"
import { liftQuoteLineBackward } from "../src/editor/quote-backspace"
import { testSchema } from "./pm-test-schema"

// Unit 28A: the bug "Cant delete the `>` block". The Backspace of Milkdown
// (`@milkdown/core`, `overrideBaseKeymap`) is this chain. The keymap of
// `editor/extra-keymap.ts` runs `liftQuoteLineBackward` before it.
const milkdownBackspace = chainCommands(undoInputRule, deleteSelection, joinTextblockBackward, selectNodeBackward)
const fixedBackspace = chainCommands(liftQuoteLineBackward, milkdownBackspace)

const { doc, paragraph, blockquote, bullet_list: bulletList, list_item: listItem } = testSchema.nodes

const p = (text = ""): PMNode => paragraph!.create(null, text ? testSchema.text(text) : null)
const quote = (...blocks: PMNode[]): PMNode => blockquote!.create(null, blocks)
const docOf = (...blocks: PMNode[]): PMNode => doc!.create(null, blocks)

// The position at the start of the text of the first text block whose text
// is `text` (or the first empty text block for "").
function startOf(node: PMNode, text: string): number {
  let found = -1
  node.descendants((child, pos) => {
    if (found >= 0) return false
    if (child.isTextblock && child.textContent === text) {
      found = pos + 1
      return false
    }
    return true
  })
  if (found < 0) throw new Error(`no text block "${text}"`)
  return found
}

// The structure of a document as a short string: q[...] for a quote,
// ul[li[...]] for a list, and the text of each paragraph.
function shape(node: PMNode): string {
  const inner: string[] = []
  node.forEach((child) => inner.push(shape(child)))
  switch (node.type.name) {
    case "doc":
      return inner.join(" ")
    case "blockquote":
      return `q[${inner.join(" ")}]`
    case "bullet_list":
      return `ul[${inner.join(" ")}]`
    case "list_item":
      return `li[${inner.join(" ")}]`
    default:
      return JSON.stringify(node.textContent)
  }
}

function press(command: Command, start: PMNode, text: string): string {
  let state = EditorState.create({ doc: start, selection: TextSelection.create(start, startOf(start, text)) })
  command(state, (tr) => {
    state = state.apply(tr)
  })
  return shape(state.doc)
}

describe("Backspace at the start of a quote line", () => {
  it("before the fix: Backspace in a quote at the top of the document does nothing", () => {
    expect(press(milkdownBackspace, docOf(quote(p("top")), p("after")), "top")).toBe('q["top"] "after"')
    expect(press(milkdownBackspace, docOf(quote(p())), "")).toBe('q[""]')
  })

  it("lifts the first line of a quote at the top of the document out of the quote", () => {
    expect(press(fixedBackspace, docOf(quote(p("top")), p("after")), "top")).toBe('"top" "after"')
    expect(press(fixedBackspace, docOf(quote(p("first"), p("second"))), "first")).toBe('"first" q["second"]')
  })

  it("removes an empty quote at the top of the document and keeps its empty line", () => {
    expect(press(fixedBackspace, docOf(quote(p())), "")).toBe('""')
  })

  it("removes an empty quote after a paragraph, and keeps the paragraph text", () => {
    expect(press(fixedBackspace, docOf(p("before"), quote(p()), p("after")), "")).toBe('"before" "" "after"')
  })

  it("lifts the last block of the document out of the quote, and does not join it to the line before", () => {
    expect(press(milkdownBackspace, docOf(p("before"), quote(p("last"))), "last")).toBe('"beforelast"')
    expect(press(fixedBackspace, docOf(p("before"), quote(p("last"))), "last")).toBe('"before" "last"')
  })

  it("splits the quote at a line in the middle", () => {
    expect(press(fixedBackspace, docOf(quote(p("one"), p("two"), p("three"))), "two")).toBe('q["one"] "two" q["three"]')
  })

  it("moves a line of a nested quote one level out", () => {
    const nested = docOf(quote(p("outer"), quote(p("inner"))))
    expect(press(milkdownBackspace, nested, "inner")).toBe('q["outerinner"]')
    expect(press(fixedBackspace, nested, "inner")).toBe('q["outer" "inner"]')
  })

  it("leaves a list item in a quote to the list rules, and lifts the line once it is a quote line", () => {
    const withList = docOf(quote(bulletList!.create(null, listItem!.create(null, p("item")))))
    expect(liftQuoteLineBackward(EditorState.create({ doc: withList, selection: TextSelection.create(withList, startOf(withList, "item")) }))).toBe(false)
    const afterListLift = docOf(quote(p("item")))
    expect(press(milkdownBackspace, afterListLift, "item")).toBe('q["item"]')
    expect(press(fixedBackspace, afterListLift, "item")).toBe('"item"')
  })

  it("does nothing outside a quote, in the middle of a line, or with a selection", () => {
    const plain = docOf(p("a"), p("b"))
    expect(liftQuoteLineBackward(EditorState.create({ doc: plain, selection: TextSelection.create(plain, startOf(plain, "b")) }))).toBe(false)
    const quoted = docOf(quote(p("abc")))
    expect(liftQuoteLineBackward(EditorState.create({ doc: quoted, selection: TextSelection.create(quoted, startOf(quoted, "abc") + 1) }))).toBe(false)
    expect(liftQuoteLineBackward(EditorState.create({ doc: quoted, selection: TextSelection.create(quoted, startOf(quoted, "abc"), startOf(quoted, "abc") + 2) }))).toBe(false)
  })
})
