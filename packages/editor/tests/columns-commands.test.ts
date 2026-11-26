import type { Node as ProseNode, Slice } from "@milkdown/kit/prose/model"
import { EditorState, NodeSelection, TextSelection, type Transaction } from "@milkdown/kit/prose/state"
import { describe, expect, it } from "vitest"
import { dropTargetAt, insertColumns, normalizeColumns, normalizeInto, removeEmptiedColumns, removeEmptyColumn, sideDropTransaction, widthsTransaction } from "../src/columns/columns-commands"
import { blocksSchema, column, columns, docOf, h, li, p, shape, startOf, toggle, ul } from "./blocks-test-schema"

// Unit 36A: the editing rules of the column layout with the test schema:
// insert, the repair rules (d and e of Q-A 24.5), the target of a drop,
// the side drop, and the widths.

const stateOf = (doc: ProseNode, text?: string): EditorState => {
  const state = EditorState.create({ doc, schema: blocksSchema })
  return text ? state.apply(state.tr.setSelection(TextSelection.create(doc, startOf(doc, text)))) : state
}

// The position of the first node of `type` whose text is `text`.
function posOf(doc: ProseNode, text: string): number {
  return startOf(doc, text) - 1
}

// The node selection and the slice of a drag with the block handle.
function dragOf(doc: ProseNode, text: string): { moved: NodeSelection; slice: Slice } {
  const moved = NodeSelection.create(doc, posOf(doc, text))
  return { moved, slice: moved.content() }
}

// A raw node with no content check, to build a state that the rules repair.
const rawColumn = (width: number | null, ...blocks: ProseNode[]): ProseNode => blocksSchema.nodes["column_block"]!.create({ width }, blocks)
const rawColumns = (...cols: ProseNode[]): ProseNode => blocksSchema.nodes["columns_block"]!.create(null, cols)

describe("insertColumns", () => {
  it("turns an empty paragraph at the caret into 2, 3, or 4 columns, with one empty paragraph in each", () => {
    for (const count of [2, 3, 4]) {
      const doc = docOf(p("before"), p(), p("after"))
      let state = stateOf(doc)
      state = state.apply(state.tr.setSelection(TextSelection.create(doc, posOf(doc, "before") + p("before").nodeSize + 1)))
      let next: EditorState | null = null
      expect(insertColumns(state, (tr) => (next = state.apply(tr)), count)).toBe(true)
      const result = next as unknown as EditorState
      expect(shape(result.doc)).toBe(`p:before cols[${Array.from({ length: count }, () => "col[p:]").join(" ")}] p:after`)
      // The caret is in the first column.
      expect(result.selection.$from.node(result.selection.$from.depth - 1).type.name).toBe("column_block")
      expect(result.selection.$from.index(result.selection.$from.depth - 2)).toBe(0)
    }
  })

  it("puts the row after a block that holds text, and after the list when the caret is in a list", () => {
    const doc = docOf(p("text"), ul(li(p("item"))))
    let next: EditorState | null = null
    const first = stateOf(doc, "text")
    insertColumns(first, (tr) => (next = first.apply(tr)), 2)
    expect(shape((next as unknown as EditorState).doc)).toBe("p:text cols[col[p:] col[p:]] bullet_list[list_item[p:item]]")
    const second = stateOf(doc, "item")
    insertColumns(second, (tr) => (next = second.apply(tr)), 3)
    expect(shape((next as unknown as EditorState).doc)).toBe("p:text bullet_list[list_item[p:item]] cols[col[p:] col[p:] col[p:]]")
  })

  it("goes into the body of a toggle", () => {
    const doc = docOf(toggle("T", p("body")))
    const state = stateOf(doc, "body")
    let next: EditorState | null = null
    insertColumns(state, (tr) => (next = state.apply(tr)), 2)
    expect(shape((next as unknown as EditorState).doc)).toBe("toggle[title:T p:body cols[col[p:] col[p:]]]")
  })

  it("does nothing in a column (no columns in a column), and for a count out of 2 to 4", () => {
    const doc = docOf(columns(column(null, p("A")), column(null, p("B"))))
    const state = stateOf(doc, "A")
    expect(insertColumns(state, undefined, 2)).toBe(false)
    expect(insertColumns(stateOf(docOf(p("x")), "x"), undefined, 1)).toBe(false)
    expect(insertColumns(stateOf(docOf(p("x")), "x"), undefined, 5)).toBe(false)
    expect(insertColumns(stateOf(docOf(p("x")), "x"), undefined, 2)).toBe(true)
  })
})

describe("normalizeColumns", () => {
  it("leaves a valid row alone", () => {
    expect(normalizeColumns(stateOf(docOf(columns(column(null, p("A")), column(40, p("B"))))))).toBeNull()
  })

  it("turns a row with one column back into plain blocks (rule d)", () => {
    const state = stateOf(docOf(p("before"), rawColumns(rawColumn(null, h(1, "H"), p("A"))), p("after")))
    const tr = normalizeColumns(state)
    expect(shape(tr!.doc)).toBe("p:before h1:H p:A p:after")
  })

  it("removes a column with no block, and then turns the row of one column into blocks", () => {
    const state = stateOf(docOf(rawColumns(rawColumn(null, p("A")), rawColumn(null))))
    expect(shape(normalizeColumns(state)!.doc)).toBe("p:A")
    const three = stateOf(docOf(rawColumns(rawColumn(null, p("A")), rawColumn(null), rawColumn(null, p("C")))))
    expect(shape(normalizeColumns(three)!.doc)).toBe("cols[col[p:A] col[p:C]]")
  })

  it("turns a row inside a column into plain blocks, at any depth (no columns in a column)", () => {
    const inner = rawColumns(rawColumn(null, p("X")), rawColumn(null, p("Y")))
    const state = stateOf(docOf(rawColumns(rawColumn(null, p("A"), inner), rawColumn(null, toggle("T", inner)))))
    expect(shape(normalizeColumns(state)!.doc)).toBe("cols[col[p:A p:X p:Y] col[toggle[title:T p:X p:Y]]]")
  })

  it("moves the blocks of a fifth column into the fourth", () => {
    const five = rawColumns(...["A", "B", "C", "D", "E"].map((text) => rawColumn(null, p(text))))
    expect(shape(normalizeColumns(stateOf(docOf(five)))!.doc)).toBe("cols[col[p:A] col[p:B] col[p:C] col[p:D p:E]]")
  })
})

describe("dropTargetAt", () => {
  const doc = docOf(p("plain"), columns(column(null, p("A"), ul(li(p("item")))), column(null, p("B"))), toggle("T", p("body")), ul(li(p("deep"))))

  it("gives a block of the document: wrap", () => {
    expect(dropTargetAt(doc, posOf(doc, "plain"))).toEqual({ kind: "wrap", pos: posOf(doc, "plain") })
    // A position inside a list gives the whole list.
    const list = dropTargetAt(doc, posOf(doc, "deep") - 1)
    expect(list?.kind).toBe("wrap")
  })

  it("gives a column for any block inside it: add", () => {
    const columnPos = (text: string): number => {
      let at = -1
      doc.descendants((node, pos) => {
        if (node.type.name === "column_block" && node.textContent.startsWith(text) && at < 0) at = pos
        return at < 0
      })
      return at
    }
    expect(dropTargetAt(doc, posOf(doc, "A"))).toEqual({ kind: "add", columnPos: columnPos("A") })
    expect(dropTargetAt(doc, posOf(doc, "item"))).toEqual({ kind: "add", columnPos: columnPos("A") })
    expect(dropTargetAt(doc, posOf(doc, "B"))).toEqual({ kind: "add", columnPos: columnPos("B") })
  })

  it("gives the whole toggle for its title, and the block of its body", () => {
    const title = posOf(doc, "T")
    expect(dropTargetAt(doc, title)?.kind).toBe("wrap")
    expect(dropTargetAt(doc, posOf(doc, "body"))).toEqual({ kind: "wrap", pos: posOf(doc, "body") })
  })

  it("gives nothing for a position outside the document or on a row itself", () => {
    expect(dropTargetAt(doc, -1)).toBeNull()
    expect(dropTargetAt(doc, doc.content.size + 5)).toBeNull()
    const rowPos = posOf(doc, "A") - 2
    expect(doc.nodeAt(rowPos)?.type.name).toBe("columns_block")
    expect(dropTargetAt(doc, rowPos)).toBeNull()
  })
})

describe("sideDropTransaction", () => {
  it("makes a row of 2 from two blocks: the dragged block goes right or left of the target", () => {
    const doc = docOf(p("one"), p("two"), p("three"))
    const state = stateOf(doc)
    const { moved, slice } = dragOf(doc, "three")
    const right = sideDropTransaction(state, { kind: "wrap", pos: posOf(doc, "one") }, "right", slice, moved)
    expect(shape(right!.doc)).toBe("cols[col[p:one] col[p:three]] p:two")
    const left = sideDropTransaction(state, { kind: "wrap", pos: posOf(doc, "one") }, "left", slice, moved)
    expect(shape(left!.doc)).toBe("cols[col[p:three] col[p:one]] p:two")
    expect(right!.getMeta("uiEvent")).toBe("drop")
  })

  it("moves a block that sits before the target (the positions move with the removal)", () => {
    const doc = docOf(p("one"), p("two"), p("three"))
    const { moved, slice } = dragOf(doc, "one")
    const tr = sideDropTransaction(stateOf(doc), { kind: "wrap", pos: posOf(doc, "three") }, "right", slice, moved)
    expect(shape(tr!.doc)).toBe("p:two cols[col[p:three] col[p:one]]")
  })

  it("adds a column to a row, left or right of the column under the pointer, up to 4 columns", () => {
    const doc = docOf(columns(column(null, p("A")), column(null, p("B"))), p("loose"))
    const columnPos = (index: number): number => {
      const layout = doc.child(0)
      let pos = 1
      for (let at = 0; at < index; at += 1) pos += layout.child(at).nodeSize
      return pos
    }
    const { moved, slice } = dragOf(doc, "loose")
    const between = sideDropTransaction(stateOf(doc), { kind: "add", columnPos: columnPos(1) }, "left", slice, moved)
    expect(shape(between!.doc)).toBe("cols[col[p:A] col[p:loose] col[p:B]]")
    const last = sideDropTransaction(stateOf(doc), { kind: "add", columnPos: columnPos(1) }, "right", slice, moved)
    expect(shape(last!.doc)).toBe("cols[col[p:A] col[p:B] col[p:loose]]")

    const full = docOf(columns(...["A", "B", "C", "D"].map((text) => column(null, p(text)))), p("loose"))
    const drag = dragOf(full, "loose")
    expect(sideDropTransaction(stateOf(full), { kind: "add", columnPos: 1 }, "left", drag.slice, drag.moved)).toBeNull()
  })

  it("takes the last block out of a column, and the column goes away (rule d)", () => {
    // Drag the only block of column 2 to the side of a loose block: the row
    // keeps one column, which turns back into a plain block.
    const doc = docOf(columns(column(null, p("A")), column(null, p("B"))), p("loose"))
    const { moved, slice } = dragOf(doc, "B")
    const tr = sideDropTransaction(stateOf(doc), { kind: "wrap", pos: posOf(doc, "loose") }, "right", slice, moved)
    expect(shape(tr!.doc)).toBe("p:A cols[col[p:loose] col[p:B]]")
  })

  it("moves a block between columns of the same row", () => {
    const doc = docOf(columns(column(null, p("A"), p("A2")), column(null, p("B"))))
    const { moved, slice } = dragOf(doc, "A2")
    let columnPos = 0
    doc.descendants((node, pos) => {
      if (node.type.name === "column_block" && node.textContent === "B") columnPos = pos
      return true
    })
    const tr = sideDropTransaction(stateOf(doc), { kind: "add", columnPos }, "right", slice, moved)
    expect(shape(tr!.doc)).toBe("cols[col[p:A] col[p:B] col[p:A2]]")
  })

  it("keeps the source for a copy (no moved selection)", () => {
    const doc = docOf(p("one"), p("two"))
    const { moved, slice } = dragOf(doc, "two")
    void moved
    const tr = sideDropTransaction(stateOf(doc), { kind: "wrap", pos: posOf(doc, "one") }, "right", slice, null)
    expect(shape(tr!.doc)).toBe("cols[col[p:one] col[p:two]] p:two")
  })

  // The block handle of Crepe selects the list item, one level above the
  // paragraph that holds the text.
  const itemDragOf = (doc: ProseNode, text: string): { moved: NodeSelection; slice: Slice } => {
    const moved = NodeSelection.create(doc, posOf(doc, text) - 1)
    return { moved, slice: moved.content() }
  }

  it("drops a list item into a new list of the same kind, in its own column", () => {
    const doc = docOf(p("one"), ul(li(p("a")), li(p("b"))))
    const { moved, slice } = itemDragOf(doc, "b")
    expect(moved.node.type.name).toBe("list_item")
    const tr = sideDropTransaction(stateOf(doc), { kind: "wrap", pos: posOf(doc, "one") }, "right", slice, moved)
    expect(shape(tr!.doc)).toBe("cols[col[p:one] col[bullet_list[list_item[p:b]]]] bullet_list[list_item[p:a]]")
  })

  it("removes the list when its last item leaves", () => {
    const doc = docOf(p("one"), ul(li(p("a"))))
    const { moved, slice } = itemDragOf(doc, "a")
    const tr = sideDropTransaction(stateOf(doc), { kind: "wrap", pos: posOf(doc, "one") }, "left", slice, moved)
    expect(shape(tr!.doc)).toBe("cols[col[bullet_list[list_item[p:a]]] col[p:one]]")
  })

  it("refuses: a row into a column or a row, a block onto itself, a part of text, a target that holds the block", () => {
    const doc = docOf(columns(column(null, p("A")), column(null, p("B"))), p("loose"), toggle("T", p("inner")))
    const state = stateOf(doc)
    // A row dragged to the side of a loose block (no nesting of rows).
    const row = NodeSelection.create(doc, 0)
    expect(sideDropTransaction(state, { kind: "wrap", pos: posOf(doc, "loose") }, "right", row.content(), row)).toBeNull()
    // A block onto itself.
    const loose = dragOf(doc, "loose")
    expect(sideDropTransaction(state, { kind: "wrap", pos: posOf(doc, "loose") }, "right", loose.slice, loose.moved)).toBeNull()
    // A toggle onto a block that it holds.
    const toggleDrag = NodeSelection.create(doc, posOf(doc, "T") - 1)
    expect(sideDropTransaction(state, { kind: "wrap", pos: posOf(doc, "inner") }, "right", toggleDrag.content(), toggleDrag)).toBeNull()
    // A part of a text (an open slice).
    const part = doc.slice(posOf(doc, "loose") + 2, posOf(doc, "loose") + 4)
    expect(sideDropTransaction(state, { kind: "wrap", pos: posOf(doc, "T") - 1 }, "right", part, null)).toBeNull()
    // A block in a toggle body next to a block of the document works.
    const ok = dragOf(doc, "loose")
    expect(sideDropTransaction(state, { kind: "wrap", pos: posOf(doc, "inner") }, "right", ok.slice, ok.moved)).not.toBeNull()
  })

  it("makes the row inside a toggle body when the target is a body block", () => {
    const doc = docOf(p("loose"), toggle("T", p("inner")))
    const { moved, slice } = dragOf(doc, "loose")
    const tr = sideDropTransaction(stateOf(doc), { kind: "wrap", pos: posOf(doc, "inner") }, "left", slice, moved)
    expect(shape(tr!.doc)).toBe("toggle[title:T cols[col[p:loose] col[p:inner]]]")
  })

  it("keeps the other columns and their widths", () => {
    const doc = docOf(columns(column(30, p("A")), column(70, p("B"))), p("loose"))
    const { moved, slice } = dragOf(doc, "loose")
    const tr = sideDropTransaction(stateOf(doc), { kind: "add", columnPos: 1 }, "right", slice, moved)
    expect(shape(tr!.doc)).toBe("cols[col30[p:A] col[p:loose] col70[p:B]]")
  })
})

describe("widthsTransaction", () => {
  const doc = docOf(columns(column(null, p("A")), column(null, p("B")), column(null, p("C"))))

  it("sets the width of each column in one transaction", () => {
    const tr = widthsTransaction(stateOf(doc), 0, [20, 30, 50])
    expect(shape(tr!.doc)).toBe("cols[col20[p:A] col30[p:B] col50[p:C]]")
    expect(tr!.steps.length).toBe(3)
  })

  it("changes only the columns whose width differs, and writes null for no width", () => {
    const start = docOf(columns(column(20, p("A")), column(30, p("B")), column(50, p("C"))))
    const tr = widthsTransaction(stateOf(start), 0, [20, null, null])
    expect(shape(tr!.doc)).toBe("cols[col20[p:A] col[p:B] col[p:C]]")
    expect(tr!.steps.length).toBe(2)
  })

  it("returns null when nothing changes, for a wrong count, or for another node", () => {
    expect(widthsTransaction(stateOf(doc), 0, [null, null, null])).toBeNull()
    expect(widthsTransaction(stateOf(doc), 0, [50, 50])).toBeNull()
    expect(widthsTransaction(stateOf(docOf(p("x"))), 0, [50, 50])).toBeNull()
  })

  it("never writes a width out of 10 to 90", () => {
    const tr = widthsTransaction(stateOf(doc), 0, [5, 95, null])
    expect(tr).toBeNull()
  })
})

describe("removeEmptyColumn (Backspace in the one empty paragraph of a column)", () => {
  // The caret in the empty paragraph of the column that holds `text` before it.
  const atEmpty = (doc: ProseNode, column: number): EditorState => {
    let found = -1
    let seen = 0
    doc.descendants((node, pos) => {
      if (found >= 0) return false
      if (node.type.name === "paragraph" && node.content.size === 0) {
        if (seen === column) found = pos + 1
        seen += 1
      }
      return true
    })
    return stateOf(doc).apply(stateOf(doc).tr.setSelection(TextSelection.create(doc, found)))
  }
  const run = (state: EditorState): EditorState | null => {
    let next: EditorState | null = null
    return removeEmptyColumn(state, (tr) => (next = state.apply(tr))) ? next : null
  }

  it("takes the column away, and keeps the other columns of a 3 column row", () => {
    const doc = docOf(columns(column(null, p("A")), column(null, p()), column(null, p("C"))))
    const result = run(atEmpty(doc, 0))
    expect(shape(result!.doc)).toBe("cols[col[p:A] col[p:C]]")
  })

  it("turns a row with 2 columns back into plain blocks (rule d)", () => {
    const doc = docOf(p("before"), columns(column(null, p("A")), column(null, p())))
    const result = run(atEmpty(doc, 0))
    expect(shape(result!.doc)).toBe("p:before p:A")
    // The caret goes to the end of the text before the place.
    expect(result!.selection.$from.parent.textContent).toBe("A")
  })

  it("returns false for a column with more blocks, for a paragraph with text, and outside a column", () => {
    const more = docOf(columns(column(null, p(), p("B")), column(null, p("C"))))
    expect(run(atEmpty(more, 0))).toBeNull()
    const text = docOf(columns(column(null, p("A")), column(null, p("C"))))
    expect(run(stateOf(text, "A"))).toBeNull()
    const outside = docOf(p("x"), p())
    expect(run(atEmpty(outside, 0))).toBeNull()
  })
})

describe("removeEmptiedColumns (a normal drag of the only block of a column)", () => {
  // What ProseMirror does for a drop: the node selection replaces itself, the
  // block goes in at the new place, and the meta says "drop".
  const drag = (doc: ProseNode, text: string, target: string, meta = true): { state: EditorState; tr: Transaction } => {
    const state = stateOf(doc)
    const moved = NodeSelection.create(doc, posOf(doc, text))
    const tr = state.tr
    const node = moved.node
    const at = posOf(doc, target) + (doc.nodeAt(posOf(doc, target)) as ProseNode).nodeSize
    moved.replace(tr)
    tr.insert(tr.mapping.map(at), node)
    if (meta) tr.setMeta("uiEvent", "drop")
    return { state, tr }
  }
  const settle = (state: EditorState, tr: Transaction): EditorState => {
    const next = state.apply(tr)
    const fix = next.tr
    const removed = removeEmptiedColumns(fix, state.doc, [tr])
    normalizeInto(fix)
    return removed ? next.apply(fix) : next
  }

  it("ProseMirror leaves one empty paragraph in the column, and the rule takes the column away", () => {
    const doc = docOf(columns(column(null, p("Alpha")), column(null, p("Bravo")), column(null, p("Charlie"))), p("Last"))
    const { state, tr } = drag(doc, "Alpha", "Last")
    // The fault that the rule repairs: the column stays with an empty paragraph.
    expect(shape(state.apply(tr).doc)).toBe("cols[col[p:] col[p:Bravo] col[p:Charlie]] p:Last p:Alpha")
    expect(shape(settle(state, tr).doc)).toBe("cols[col[p:Bravo] col[p:Charlie]] p:Last p:Alpha")
  })

  it("turns a row of 2 columns back into plain blocks when the drag takes one column away", () => {
    const doc = docOf(columns(column(null, p("Alpha")), column(null, p("Bravo"))), p("Last"))
    const { state, tr } = drag(doc, "Bravo", "Last")
    expect(shape(settle(state, tr).doc)).toBe("p:Alpha p:Last p:Bravo")
  })

  it("keeps a column that has more blocks, and a column that was empty before the drag", () => {
    const more = docOf(columns(column(null, p("Alpha"), p("Again")), column(null, p("Bravo"))), p("Last"))
    const first = drag(more, "Alpha", "Last")
    expect(shape(settle(first.state, first.tr).doc)).toBe("cols[col[p:Again] col[p:Bravo]] p:Last p:Alpha")
    const blank = docOf(columns(column(null, p()), column(null, p("Bravo")), column(null, p("Charlie"))), p("Last"))
    const second = drag(blank, "Bravo", "Last")
    expect(shape(settle(second.state, second.tr).doc)).toBe("cols[col[p:] col[p:Charlie]] p:Last p:Bravo")
  })

  it("does nothing for a change that is not a drop, for example an edit that empties a column", () => {
    const doc = docOf(columns(column(null, p("Alpha")), column(null, p("Bravo")), column(null, p("Charlie"))), p("Last"))
    const { state, tr } = drag(doc, "Alpha", "Last", false)
    expect(shape(settle(state, tr).doc)).toBe("cols[col[p:] col[p:Bravo] col[p:Charlie]] p:Last p:Alpha")
  })
})
