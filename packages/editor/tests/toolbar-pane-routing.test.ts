import { commandsCtx } from "@milkdown/kit/core"
import type { Ctx } from "@milkdown/kit/ctx"
import { createCodeBlockCommand, insertHrCommand, toggleEmphasisCommand, toggleInlineCodeCommand, toggleStrongCommand, wrapInBlockquoteCommand, wrapInBulletListCommand, wrapInHeadingCommand, wrapInOrderedListCommand } from "@milkdown/kit/preset/commonmark"
import { insertTableCommand, toggleStrikethroughCommand } from "@milkdown/kit/preset/gfm"
import { describe, expect, it } from "vitest"
import { toggleHighlightCommand } from "../src/markdown/highlight-mark"
import { toggleTaskListCommand } from "../src/markdown/task-list"
import { buildToolbarItems, type ToolbarContext } from "../src/toolbar/toolbar-items"

// Unit 38C. A split view holds up to four editors. `command.run()` of
// Milkdown calls the editor that was created last, so a toolbar button of
// the first pane would change the text of the last pane. Each action must
// call the command in the context of its own editor.

interface Call {
  key: unknown
  payload: unknown
}

function fakePane(): { context: ToolbarContext; calls: Call[] } {
  const calls: Call[] = []
  const commands = {
    call: (key: unknown, payload?: unknown): boolean => {
      calls.push({ key, payload })
      return true
    },
  }
  const ctx = {
    get: (slice: unknown) => {
      if (slice === commandsCtx) return commands
      throw new Error("the test context holds only the commands")
    },
  } as unknown as Ctx
  return { context: { ctx } as unknown as ToolbarContext, calls }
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
})

// The buttons take the element of the click only for menus. A Node test has
// no DOM, so the element is never read for the buttons above.
function document_less_element(): HTMLElement {
  return undefined as unknown as HTMLElement
}
