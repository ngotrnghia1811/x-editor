import { afterEach, describe, expect, it } from "vitest"
import { registerYjsUndoRedo, runYjsRedo, runYjsUndo } from "../src/collab/yjs-undo-bridge"

// Unit 38C: with four editors on one page, the undo of a code block runs in
// the editor that holds the focus (`collab/yjs-undo-bridge.ts`).

const nodeA = {} as Node
const nodeB = {} as Node
const nodeOutside = {} as Node

function entry(name: string, calls: string[], inside: Node) {
  return {
    undo: () => {
      calls.push(`${name}:undo`)
      return true
    },
    redo: () => {
      calls.push(`${name}:redo`)
      return true
    },
    contains: (node: Node | null) => node === inside,
  }
}

const removers: (() => void)[] = []
afterEach(() => {
  while (removers.length > 0) removers.pop()?.()
})

describe("the undo bridge of the panes", () => {
  it("runs undo and redo in the editor that holds the focus", () => {
    const calls: string[] = []
    removers.push(registerYjsUndoRedo(entry("A", calls, nodeA)))
    removers.push(registerYjsUndoRedo(entry("B", calls, nodeB)))
    expect(runYjsUndo(nodeA)).toBe(true)
    expect(runYjsRedo(nodeA)).toBe(true)
    expect(runYjsUndo(nodeB)).toBe(true)
    expect(calls).toEqual(["A:undo", "A:redo", "B:undo"])
  })

  it("uses the last editor when the focus is in none of them", () => {
    const calls: string[] = []
    removers.push(registerYjsUndoRedo(entry("A", calls, nodeA)))
    removers.push(registerYjsUndoRedo(entry("B", calls, nodeB)))
    expect(runYjsUndo(nodeOutside)).toBe(true)
    expect(runYjsUndo(null)).toBe(true)
    expect(calls).toEqual(["B:undo", "B:undo"])
  })

  it("works as before with one editor", () => {
    const calls: string[] = []
    removers.push(registerYjsUndoRedo(entry("A", calls, nodeA)))
    expect(runYjsUndo(nodeOutside)).toBe(true)
    expect(calls).toEqual(["A:undo"])
  })

  it("stops using an editor after its entry is removed", () => {
    const calls: string[] = []
    const removeA = registerYjsUndoRedo(entry("A", calls, nodeA))
    removers.push(registerYjsUndoRedo(entry("B", calls, nodeB)))
    removeA()
    expect(runYjsUndo(nodeA)).toBe(true)
    expect(calls).toEqual(["B:undo"])
  })

  it("returns false when no editor is registered", () => {
    expect(runYjsUndo(nodeA)).toBe(false)
    expect(runYjsRedo(nodeA)).toBe(false)
  })
})
