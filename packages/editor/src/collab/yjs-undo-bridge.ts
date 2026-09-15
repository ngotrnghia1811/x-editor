// A single Crepe editor exists per page, so one module-level slot is
// enough to carry the current Yjs undo/redo commands from
// `setup-collab.ts` (where the outer ProseMirror view is available) to
// `../code-block/code-mirror-config.ts` (a static config object built
// before that view exists). See the WHY comment in `code-mirror-config.ts`
// for the full undo-hazard story.
export interface YjsUndoRedoBridge {
  undo(): boolean
  redo(): boolean
}

let bridge: YjsUndoRedoBridge | null = null

export function setYjsUndoRedoBridge(next: YjsUndoRedoBridge | null): void {
  bridge = next
}

export function runYjsUndo(): boolean {
  return bridge?.undo() ?? false
}

export function runYjsRedo(): boolean {
  return bridge?.redo() ?? false
}
