// Unit 38C: the split view can hold up to four Crepe editors on one page, so
// the one module-level slot of earlier units is now a list. Each editor
// registers an entry. A nested CodeMirror instance of a code block runs
// `runYjsUndo` and `runYjsRedo` with no argument (see the WHY comment in
// `../code-block/code-mirror-config.ts` for the undo hazard). The list picks
// the editor that holds the focus.
export interface YjsUndoRedoBridge {
  undo(): boolean
  redo(): boolean
  // True when `node` is inside the editor of this entry. WHY: the nested
  // CodeMirror view sits inside its pane, so the focused node tells the pane.
  contains(node: Node | null): boolean
}

const bridges: YjsUndoRedoBridge[] = []

// Registers an entry. Returns the function that removes it, which the
// session calls when it destroys its editor.
export function registerYjsUndoRedo(entry: YjsUndoRedoBridge): () => void {
  bridges.push(entry)
  return () => {
    const at = bridges.indexOf(entry)
    if (at >= 0) bridges.splice(at, 1)
  }
}

// The entry for the focused node. With no focused entry, the last entry that
// registered: in a page with one editor it is the only one, as before the
// split view.
function entryFor(node: Node | null): YjsUndoRedoBridge | null {
  const focused = bridges.find((entry) => entry.contains(node))
  return focused ?? bridges[bridges.length - 1] ?? null
}

function focusedNode(): Node | null {
  return typeof document === "undefined" ? null : document.activeElement
}

export function runYjsUndo(node: Node | null = focusedNode()): boolean {
  return entryFor(node)?.undo() ?? false
}

export function runYjsRedo(node: Node | null = focusedNode()): boolean {
  return entryFor(node)?.redo() ?? false
}
