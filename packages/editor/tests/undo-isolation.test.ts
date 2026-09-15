import * as Y from "yjs"
import { ySyncPluginKey } from "y-prosemirror"
import { describe, expect, it } from "vitest"

// Part 3, test 4, and the proof for the section 2.4 undo-hazard fix.
//
// This test uses the real `Y.UndoManager` and the real `ySyncPluginKey`
// from `y-prosemirror`, the exact origin tag `ySyncPlugin` applies to a
// local transaction before writing it into the shared type (every local
// `Y.transact(..., ySyncPluginKey)` call in
// node_modules/y-prosemirror/src/plugins/sync-plugin.js). `yUndoPlugin`
// configures its `Y.UndoManager` with exactly this origin by default
// (node_modules/y-prosemirror/src/plugins/undo-plugin.js:
// `trackedOrigins: new Set([ySyncPluginKey].concat(trackedOrigins))`).
// Reproducing that same origin here tests the real isolation mechanism the
// editor relies on.
//
// This test does not construct a `ProseMirror` `EditorView`. Binding a
// local edit's *origin* tag to Yjs is what `Y.UndoManager` scopes on, and
// that binding happens once, in `../src/collab/setup-collab.ts`, by
// installing the unmodified `yUndoPlugin()`. A full `EditorView` would
// additionally need a DOM, which this project's Vitest config does not
// set up (`environment: "node"` everywhere, matching the rest of the
// suite). The wiring in `setup-collab.ts` is exercised by `pnpm typecheck`
// and by the manual two-tab Playwright check in the verification report.
describe("Yjs undo isolates the local client's own edits", () => {
  it("undoing client A's edit leaves client B's concurrent edit in place", () => {
    const docA = new Y.Doc()
    const docB = new Y.Doc()
    const textA = docA.getText("body")
    const textB = docB.getText("body")

    const undoManager = new Y.UndoManager(textA, { trackedOrigins: new Set([ySyncPluginKey]) })

    // Client A types locally, tagged exactly like `ySyncPlugin` tags it.
    Y.transact(
      docA,
      () => {
        textA.insert(0, "Client A wrote this. ")
      },
      ySyncPluginKey
    )

    // The clients exchange updates, the way a hub relays them. An
    // incoming remote update is never tagged with the local
    // `ySyncPluginKey`, so client A's `UndoManager` never tracks it.
    Y.applyUpdate(docB, Y.encodeStateAsUpdate(docA))
    textB.insert(textB.length, "Client B wrote this.")
    Y.applyUpdate(docA, Y.encodeStateAsUpdate(docB))

    expect(textA.toString()).toBe("Client A wrote this. Client B wrote this.")

    const undone = undoManager.undo()

    expect(undone).not.toBeNull()
    // Client A's own text is gone. Client B's text survived, because the
    // undo manager never tracked client B's transaction in the first
    // place, the property that makes the fix in section 2.4 correct.
    expect(textA.toString()).toBe("Client B wrote this.")

    docA.destroy()
    docB.destroy()
  })

  it("does not track an update applied with a different origin, even if it looks local", () => {
    const doc = new Y.Doc()
    const text = doc.getText("body")
    const undoManager = new Y.UndoManager(text, { trackedOrigins: new Set([ySyncPluginKey]) })

    // Simulates a hub-relayed remote update: applied with a plain origin,
    // not `ySyncPluginKey`.
    const remoteDoc = new Y.Doc()
    remoteDoc.getText("body").insert(0, "remote text")
    Y.applyUpdate(doc, Y.encodeStateAsUpdate(remoteDoc), "hub-relay")

    expect(text.toString()).toBe("remote text")
    expect(undoManager.undoStack.length).toBe(0)

    const undone = undoManager.undo()
    expect(undone).toBeNull()
    expect(text.toString()).toBe("remote text")

    doc.destroy()
    remoteDoc.destroy()
  })
})
