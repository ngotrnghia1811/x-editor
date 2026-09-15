import * as Y from "yjs"
import { describe, expect, it } from "vitest"
import { parseMarkdown, serializeMarkdown } from "../src/markdown/pipeline"

// Part 3, test 6: merge two concurrent edits at the CRDT layer, then run
// the same remark pipeline the live editor uses over the merged text. The
// idempotency suite (markdown-idempotency.test.ts) already locks this
// property down for text one user typed in one sitting. This test adds
// the merge step in front of it: a Yjs merge of two clients' edits must
// still produce Markdown that reparses to the same tree, not only text
// one person typed start to finish.
//
// This test holds the shared Markdown source in a `Y.Text`, not in a
// ProseMirror document synced through `y-prosemirror`. `Y.Text` is the
// same CRDT merge algorithm ProseMirror's own binding builds on, so the
// merge semantics under test are the real ones. Going through a full
// `ProseMirror` `EditorView` to reach the same merged string would need a
// DOM, which this project's Vitest config does not set up for its Node
// test environment.
describe("markdown pipeline after a Yjs merge", () => {
  it("reparses a merge of two concurrent Markdown edits to a stable tree", () => {
    const docA = new Y.Doc()
    const docB = new Y.Doc()
    const textA = docA.getText("markdown")
    const textB = docB.getText("markdown")

    textA.insert(0, "# Title\n\nSome body text.")
    Y.applyUpdate(docB, Y.encodeStateAsUpdate(docA))

    // Client A bolds a word near the start. Client B appends a new
    // paragraph at the end. The two edits do not touch the same text.
    textA.insert(2, "**Big** ")
    textB.insert(textB.length, "\n\nA second paragraph.")

    Y.applyUpdate(docA, Y.encodeStateAsUpdate(docB))
    Y.applyUpdate(docB, Y.encodeStateAsUpdate(docA))

    const merged = textA.toString()
    expect(merged).toBe(textB.toString())
    expect(merged).toContain("Big")
    expect(merged).toContain("second paragraph")

    const once = serializeMarkdown(parseMarkdown(merged))
    const twice = serializeMarkdown(parseMarkdown(once))
    expect(twice).toBe(once)

    // Neither concurrent edit was lost by the merge or the round trip.
    expect(once).toContain("Big")
    expect(once).toContain("second paragraph")

    docA.destroy()
    docB.destroy()
  })
})
