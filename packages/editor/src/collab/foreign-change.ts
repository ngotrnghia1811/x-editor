import { ySyncPluginKey } from "y-prosemirror"

// Round 22 (Unit 22C). `ySyncPlugin` writes each local ProseMirror edit to
// the `Y.Doc` with its own plugin key as the transaction origin. Every
// other origin is a change that came into the editor from outside: a
// remote machine (the WebSocket provider), the IndexedDB cache, a Yjs undo
// or redo (a `Y.UndoManager`), or a direct write to the `meta` map (no
// origin). Milkdown's `updated` listener skips all of these, because
// `ySyncPlugin` applies them with `addToHistory: false`.
export function isForeignDocChange(origin: unknown): boolean {
  return origin !== ySyncPluginKey
}
