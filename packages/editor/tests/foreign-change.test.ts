import { ySyncPluginKey } from "y-prosemirror"
import * as Y from "yjs"
import { describe, expect, it } from "vitest"
import { isForeignDocChange } from "../src/collab/foreign-change"

describe("foreign document changes", () => {
  it("treats a local ySyncPlugin write as not foreign", () => {
    expect(isForeignDocChange(ySyncPluginKey)).toBe(false)
  })

  it("treats a remote, cached, undo, or origin-less update as foreign", () => {
    const doc = new Y.Doc()
    const text = doc.getText("t")
    const undoManager = new Y.UndoManager(text)
    const origins: unknown[] = []
    doc.on("update", (_update: Uint8Array, origin: unknown) => origins.push(origin))

    const provider = { name: "fake WebSocket provider" }
    doc.transact(() => text.insert(0, "remote"), provider)
    text.insert(0, "no origin ")
    undoManager.undo()

    expect(origins).toHaveLength(3)
    expect(origins[0]).toBe(provider)
    expect(origins[1]).toBeNull()
    expect(origins[2]).toBe(undoManager)
    for (const origin of origins) expect(isForeignDocChange(origin)).toBe(true)
    doc.destroy()
  })
})
