import { commandsCtx, editorViewCtx } from "@milkdown/kit/core"
import type { Ctx } from "@milkdown/kit/ctx"
import type { Node as PMNode } from "@milkdown/kit/prose/model"
import { EditorState, TextSelection, type Transaction } from "@milkdown/kit/prose/state"
import { createCodeBlockCommand, insertHrCommand, toggleEmphasisCommand, toggleInlineCodeCommand, toggleStrongCommand, wrapInBlockquoteCommand, wrapInBulletListCommand, wrapInHeadingCommand, wrapInOrderedListCommand } from "@milkdown/kit/preset/commonmark"
import { insertTableCommand, toggleStrikethroughCommand } from "@milkdown/kit/preset/gfm"
import { describe, expect, it } from "vitest"
import { toggleHighlightCommand } from "../src/markdown/highlight-mark"
import { toggleTaskListCommand } from "../src/markdown/task-list"
import { buildToolbarItems, type ToolbarContext } from "../src/toolbar/toolbar-items"
import { docOf, headingToggle, p, startOf } from "./blocks-test-schema"

// Unit 38C. A split view holds up to four editors. `command.run()` of
// Milkdown calls the editor that was created last, so a toolbar button of
// the first pane would change the text of the last pane. Each action must
// call the command in the context of its own editor.

interface Call {
  key: unknown
  payload: unknown
}

// Unit 38J: the paragraph style menu reads the editor state to know whether the
// caret is in a toggle title, so the context also holds a small view. The
// default document is one paragraph, as in a pane with no toggle.
function fakePane(doc: PMNode = docOf(p("text")), at = 1): { context: ToolbarContext; calls: Call[]; view: { state: EditorState; dispatch: (tr: Transaction) => void } } {
  const calls: Call[] = []
  const commands = {
    call: (key: unknown, payload?: unknown): boolean => {
      calls.push({ key, payload })
      return true
    },
  }
  const view = {
    state: EditorState.create({ doc, selection: TextSelection.create(doc, at) }),
    dispatch: (tr: Transaction): void => {
      view.state = view.state.apply(tr)
    },
  }
  const ctx = {
    get: (slice: unknown) => {
      if (slice === commandsCtx) return commands
      if (slice === editorViewCtx) return view
      throw new Error("the test context holds only the commands and the view")
    },
  } as unknown as Ctx
  return { context: { ctx } as unknown as ToolbarContext, calls, view }
}

const BUTTONS: ReadonlyArray<readonly [string, { key: unknown }]> = [
  ["bold", toggleStrongCommand],
  ["italic", toggleEmphasisCommand],
  ["strikethrough", toggleStrikethroughCommand],
  ["inline-code", toggleInlineCodeCommand],
  ["highlight", toggleHighlightCommand],
  ["bullet-list", wrapInBulletListCommand],
  ["ordered-list", wrapInOrderedListCommand],
  ["task-list", toggleTaskListCommand],
  ["blockquote", wrapInBlockquoteCommand],
  ["code-block", createCodeBlockCommand],
  ["table", insertTableCommand],
  ["hr", insertHrCommand],
]

describe("each toolbar button acts on its own pane (unit 38C)", () => {
  const items = buildToolbarItems()

  for (const [id, command] of BUTTONS) {
    it(`${id} calls its command in the context of the pane that owns the toolbar`, () => {
      const item = items.find((entry) => entry.kind === "button" && entry.id === id)
      expect(item?.kind).toBe("button")
      if (item?.kind !== "button") return
      const first = fakePane()
      const second = fakePane()
      item.run(first.context, document_less_element())
      expect(first.calls.map((call) => call.key)).toEqual([command.key])
      expect(second.calls).toEqual([])
    })
  }

  it("the paragraph style menu calls the heading command in the context of its pane", () => {
    const item = items.find((entry) => entry.kind === "dropdown" && entry.id === "heading")
    expect(item?.kind).toBe("dropdown")
    if (item?.kind !== "dropdown") return
    const first = fakePane()
    const second = fakePane()
    item.setValue(first.context, "2")
    expect(first.calls).toEqual([{ key: wrapInHeadingCommand.key, payload: 2 }])
    expect(second.calls).toEqual([])
  })

  // Unit 38J (Q-A 38.4): with the caret in a toggle title the menu reads and
  // sets the level of the title, and it calls no heading command.
  it("the paragraph style menu reads and sets the level of a toggle title in its own pane (unit 38J)", () => {
    const item = items.find((entry) => entry.kind === "dropdown" && entry.id === "heading")
    expect(item?.kind).toBe("dropdown")
    if (item?.kind !== "dropdown") return
    const doc = docOf(headingToggle(2, "Results", p("body")))
    const first = fakePane(doc, startOf(doc, "Results"))
    const second = fakePane()
    expect(item.getValue(first.context)).toBe("2")
    item.setValue(first.context, "3")
    expect(item.getValue(first.context)).toBe("3")
    expect(first.view.state.doc.firstChild?.firstChild?.attrs["level"]).toBe(3)
    item.setValue(first.context, "0")
    expect(first.view.state.doc.firstChild?.firstChild?.attrs["level"]).toBe(0)
    expect(item.getValue(first.context)).toBe("0")
    expect(first.calls).toEqual([])
    expect(second.calls).toEqual([])
    expect(second.view.state.doc.eq(docOf(p("text")))).toBe(true)
  })
})

// The buttons take the element of the click only for menus. A Node test has
// no DOM, so the element is never read for the buttons above.
function document_less_element(): HTMLElement {
  return undefined as unknown as HTMLElement
}
