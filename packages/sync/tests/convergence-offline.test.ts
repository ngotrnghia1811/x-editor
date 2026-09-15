import * as Y from "yjs"
import { describe, expect, it } from "vitest"

// Part 3, test 1: convergence without a network. Two real `Y.Doc`
// instances, edited independently, must hold identical text once their
// updates cross in both directions. No provider, no socket, no mock.
describe("Yjs convergence without a network", () => {
  it("merges two independently edited documents into identical text", () => {
    const docA = new Y.Doc()
    const docB = new Y.Doc()
    const textA = docA.getText("body")
    const textB = docB.getText("body")

    textA.insert(0, "Hello")
    textB.insert(0, "Bonjour")

    const updateFromA = Y.encodeStateAsUpdate(docA)
    const updateFromB = Y.encodeStateAsUpdate(docB)

    Y.applyUpdate(docB, updateFromA)
    Y.applyUpdate(docA, updateFromB)

    expect(textA.toString()).toBe(textB.toString())
    // Both edits happened at index 0 on divergent documents. Yjs resolves
    // the tie deterministically by document id, but the content itself
    // (not the order) is the property this test locks down.
    expect(textA.toString()).toContain("Hello")
    expect(textA.toString()).toContain("Bonjour")

    docA.destroy()
    docB.destroy()
  })

  it("converges concurrent inserts at different positions with no data loss", () => {
    const docA = new Y.Doc()
    const docB = new Y.Doc()
    const textA = docA.getText("body")
    const textB = docB.getText("body")

    textA.insert(0, "The quick fox")
    Y.applyUpdate(docB, Y.encodeStateAsUpdate(docA))

    // Both clients now share "The quick fox". Each edits a different spot
    // before exchanging updates again.
    textA.insert(4, "very ")
    textB.insert(13, " jumps")

    Y.applyUpdate(docA, Y.encodeStateAsUpdate(docB))
    Y.applyUpdate(docB, Y.encodeStateAsUpdate(docA))

    expect(textA.toString()).toBe(textB.toString())
    expect(textA.toString()).toBe("The very quick fox jumps")

    docA.destroy()
    docB.destroy()
  })
})
