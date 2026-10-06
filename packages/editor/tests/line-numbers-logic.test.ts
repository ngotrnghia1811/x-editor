import { Schema } from "@milkdown/kit/prose/model"
import { describe, expect, it } from "vitest"
import {
  blockHandleOffset,
  blockKind,
  cursorBlockIndex,
  CREPE_HANDLE_OFFSET_PX,
  firstLineOffset,
  firstLineSelectors,
  firstLineShift,
  gutterDigits,
  LEFT_MARGIN_STORAGE_KEY,
  numberTopLevelBlocks,
  NUMBER_TEXT_GAP_PX,
  parseStoredLeftMargin,
  parseStoredLineNumbers,
  planGutter,
  splitSourceLines,
  type GutterRow,
} from "../src/line-numbers/line-numbers-logic"

// The real node type names of `@milkdown/preset-commonmark` for the block
// kinds this test needs: lists, quotes, and the divider, beside the ones
// that `pm-test-schema.ts` already has.
const schema = new Schema({
  nodes: {
    doc: { content: "block+" },
    paragraph: { group: "block", content: "inline*" },
    heading: { group: "block", content: "inline*", attrs: { level: { default: 1 } } },
    blockquote: { group: "block", content: "block+" },
    bullet_list: { group: "block", content: "list_item+" },
    ordered_list: { group: "block", content: "list_item+" },
    list_item: { content: "paragraph block*" },
    code_block: { group: "block", content: "text*", marks: "", code: true },
    hr: { group: "block" },
    text: { group: "inline" },
  },
})

const p = (text: string) => schema.node("paragraph", null, text ? [schema.text(text)] : [])
const h = (level: number, text: string) => schema.node("heading", { level }, [schema.text(text)])

describe("line number toggle storage", () => {
  it("is on only for the stored value 1, so the default is off", () => {
    expect(parseStoredLineNumbers("1")).toBe(true)
    expect(parseStoredLineNumbers(null)).toBe(false)
    expect(parseStoredLineNumbers("0")).toBe(false)
    expect(parseStoredLineNumbers("true")).toBe(false)
    expect(parseStoredLineNumbers("")).toBe(false)
  })
})

// Unit 27A: the left margin and the place of the block handle.
describe("left margin and block handle", () => {
  it("is Normal unless the stored value is exactly minimal", () => {
    expect(LEFT_MARGIN_STORAGE_KEY).toBe("x-editor.left-margin")
    expect(parseStoredLeftMargin("minimal")).toBe("minimal")
    expect(parseStoredLeftMargin(null)).toBe("normal")
    expect(parseStoredLeftMargin("normal")).toBe("normal")
    expect(parseStoredLeftMargin("Minimal")).toBe("normal")
  })

  it("counts at least 2 digits, so the Minimal strip does not change at 10 blocks", () => {
    expect([0, 1, 9, 10, 99, 100, 999, 1000, 2000].map(gutterDigits)).toEqual([2, 2, 2, 2, 2, 3, 3, 4, 4])
  })

  it("keeps the 16px of Crepe with no numbers, puts the handle left of the numbers in Normal, and next to the text in Minimal", () => {
    expect(blockHandleOffset({ numbersOn: false, margin: "normal", labelWidth: 0 })).toBe(CREPE_HANDLE_OFFSET_PX)
    expect(CREPE_HANDLE_OFFSET_PX).toBe(16)
    expect(NUMBER_TEXT_GAP_PX).toBe(8)
    // 8px to the text, the label, and 4px to the handle.
    expect(blockHandleOffset({ numbersOn: true, margin: "normal", labelWidth: 15.4 })).toBe(28)
    expect(blockHandleOffset({ numbersOn: true, margin: "normal", labelWidth: 0 })).toBe(12)
    expect(blockHandleOffset({ numbersOn: true, margin: "minimal", labelWidth: 30 })).toBe(4)
    expect(blockHandleOffset({ numbersOn: false, margin: "minimal", labelWidth: 0 })).toBe(4)
  })
})

describe("cursor block", () => {
  const doc = schema.node("doc", null, [p("one"), h(2, "two"), p("three")])

  it("is the top-level block that holds the cursor, or the block after a position between blocks", () => {
    expect(cursorBlockIndex(doc.resolve(2), 3)).toBe(0)
    expect(cursorBlockIndex(doc.resolve(7), 3)).toBe(1)
    // Right before the third block, at the top level.
    const beforeThird = doc.child(0).nodeSize + doc.child(1).nodeSize
    expect(cursorBlockIndex(doc.resolve(beforeThird), 3)).toBe(2)
    // The end of the document counts for the last block.
    expect(cursorBlockIndex(doc.resolve(doc.content.size), 3)).toBe(2)
    expect(cursorBlockIndex(doc.resolve(2), 0)).toBe(-1)
  })
})

describe("block numbers", () => {
  it("numbers each top-level block once, and a whole list or quote counts as one block", () => {
    const doc = schema.node("doc", null, [
      h(1, "Title"),
      p("First paragraph"),
      schema.node("bullet_list", null, [
        schema.node("list_item", null, [p("one")]),
        schema.node("list_item", null, [p("two")]),
        schema.node("list_item", null, [p("three")]),
      ]),
      schema.node("blockquote", null, [p("quoted"), p("still quoted")]),
      schema.node("code_block", null, [schema.text("const a = 1\nconst b = 2")]),
      schema.node("hr"),
      h(3, "Small heading"),
      p(""),
    ])
    const blocks = numberTopLevelBlocks(doc)
    expect(blocks.map((block) => block.number)).toEqual([1, 2, 3, 4, 5, 6, 7, 8])
    expect(blocks.map((block) => block.kind)).toEqual(["h1", "paragraph", "list", "quote", "code", "divider", "h3", "paragraph"])
    // Each position is the start of that block in the document.
    blocks.forEach((block, index) => {
      expect(doc.resolve(block.pos).index(0)).toBe(index)
      expect(block.node).toBe(doc.child(index))
      expect(doc.nodeAt(block.pos)).toBe(doc.child(index))
    })
  })

  it("gives a heading of every level its own kind, and an unknown block the text kind", () => {
    for (let level = 1; level <= 6; level += 1) expect(blockKind(h(level, "x"))).toBe(`h${level}`)
    expect(blockKind({ type: { name: "heading" }, attrs: { level: 9 }, nodeSize: 2 })).toBe("text")
    expect(blockKind({ type: { name: "image-block" }, attrs: {}, nodeSize: 1 })).toBe("text")
  })

  it("gives a paragraph, and a list or a quote that starts with a paragraph, their own kind", () => {
    expect(blockKind(p("x"))).toBe("paragraph")
    expect(blockKind(p(""))).toBe("paragraph")
    expect(blockKind(schema.node("bullet_list", null, [schema.node("list_item", null, [p("one")])]))).toBe("list")
    expect(blockKind(schema.node("ordered_list", null, [schema.node("list_item", null, [p("one")])]))).toBe("list")
    expect(blockKind(schema.node("blockquote", null, [p("quoted")]))).toBe("quote")
  })

  it("gives a quote that starts with another block the text kind", () => {
    expect(blockKind(schema.node("blockquote", null, [h(2, "x"), p("y")]))).toBe("text")
    expect(blockKind(schema.node("blockquote", null, [schema.node("code_block", null, [schema.text("x")])]))).toBe("text")
    expect(blockKind({ type: { name: "blockquote" }, attrs: {}, nodeSize: 4 })).toBe("text")
    expect(blockKind({ type: { name: "bullet_list" }, attrs: {}, nodeSize: 4, firstChild: null })).toBe("text")
  })

  it("gives a code block, a table, and a divider their own kind", () => {
    expect(blockKind(schema.node("code_block", null, [schema.text("x")]))).toBe("code")
    expect(blockKind({ type: { name: "table" }, attrs: {}, nodeSize: 10 })).toBe("table")
    expect(blockKind(schema.node("hr"))).toBe("divider")
  })

  it("renumbers the blocks after a block is inserted before them", () => {
    const before = numberTopLevelBlocks(schema.node("doc", null, [p("a"), p("b")]))
    const after = numberTopLevelBlocks(schema.node("doc", null, [p("new"), p("a"), p("b")]))
    expect(before.map((block) => block.pos)).toEqual([0, 3])
    expect(after.map((block) => block.pos)).toEqual([0, 5, 8])
    expect(after.map((block) => block.number)).toEqual([1, 2, 3])
  })
})

describe("gutter plan", () => {
  const rows = (...tops: number[]): GutterRow[] => tops.map((top) => ({ top, kind: "text" }))

  it("changes nothing when no block moved", () => {
    expect(planGutter(rows(0, 30, 60), rows(0, 30, 60))).toEqual({ countChange: 0, changed: [] })
  })

  it("moves only the rows below a block that grew", () => {
    expect(planGutter(rows(0, 30, 60, 90), rows(0, 55, 85, 115))).toEqual({ countChange: 0, changed: [1, 2, 3] })
  })

  it("adds rows at the end for new blocks and removes rows for deleted ones", () => {
    expect(planGutter(rows(0, 30), rows(0, 30, 60))).toEqual({ countChange: 1, changed: [2] })
    expect(planGutter(rows(0, 30, 60), rows(0, 30))).toEqual({ countChange: -1, changed: [] })
  })

  it("rewrites a row whose first line font or divider height changed with no move", () => {
    const before: GutterRow[] = [{ top: 40, kind: "code", font: "400 16px/22.4px monospace" }, { top: 90, kind: "divider", height: 13 }]
    expect(planGutter(before, [{ top: 40, kind: "code", font: "400 14px/19.6px monospace" }, { top: 90, kind: "divider", height: 13 }])).toEqual({
      countChange: 0,
      changed: [0],
    })
    expect(planGutter(before, [{ top: 40, kind: "code", font: "400 16px/22.4px monospace" }, { top: 90, kind: "divider", height: 17 }])).toEqual({
      countChange: 0,
      changed: [1],
    })
    expect(planGutter(before, [...before])).toEqual({ countChange: 0, changed: [] })
  })

  it("rewrites a row whose block changed kind with no move", () => {
    const next: GutterRow[] = [{ top: 0, kind: "h2" }, { top: 30, kind: "text" }]
    expect(planGutter(rows(0, 30), next)).toEqual({ countChange: 0, changed: [0] })
  })
})

describe("first text line of a block", () => {
  it("reads the first code line, or the placeholder of a code block that is off screen", () => {
    expect(firstLineSelectors("code")).toEqual([".cm-content > .cm-line", ".milkdown-code-block-placeholder"])
  })

  it("reads the paragraph of the first table cell first, then the cell", () => {
    expect(firstLineSelectors("table")).toEqual(["th > p, td > p", "th, td"])
  })

  it("reads nothing more for a block whose first line is at its top edge or at a fixed distance below it", () => {
    for (const kind of ["text", "paragraph", "list", "quote", "h1", "h6", "divider"] as const) expect(firstLineSelectors(kind)).toEqual([])
  })

  it("moves a paragraph, a list, and a quote down by the 4px top padding of the paragraph, and no other kind", () => {
    for (const kind of ["paragraph", "list", "quote"] as const) expect(firstLineShift(kind)).toBe(4)
    for (const kind of ["text", "h1", "h2", "h3", "h4", "h5", "h6", "code", "table", "divider"] as const) expect(firstLineShift(kind)).toBe(0)
  })

  it("adds the top padding and the top border of the line element to its distance from the block top", () => {
    expect(firstLineOffset(200, 242, 0, 0)).toBe(42)
    expect(firstLineOffset(357, 362.5, 4, 1)).toBe(10.5)
  })
})

describe("source pane lines", () => {
  it("numbers each line and gives back the exact text when joined", () => {
    const markdown = "---\ntheme: nord\n---\n\n# Title\n\nText\n"
    const lines = splitSourceLines(markdown)
    expect(lines.map((line) => line.number)).toEqual([1, 2, 3, 4, 5, 6, 7])
    expect(lines.map((line) => line.text).join("")).toBe(markdown)
    expect(lines[3]?.text).toBe("\n")
    expect(lines[6]?.text).toBe("Text\n")
  })

  it("counts a last line with no line break", () => {
    const lines = splitSourceLines("a\nb")
    expect(lines).toEqual([
      { number: 1, text: "a\n" },
      { number: 2, text: "b" },
    ])
  })

  it("has no line for an empty text", () => {
    expect(splitSourceLines("")).toEqual([])
    expect(splitSourceLines("\n")).toEqual([{ number: 1, text: "\n" }])
  })
})
