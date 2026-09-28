import type { DocumentSummary } from "../documents/document-index"

// Round 22, delete with undo. A delete removes the document at once, with
// no confirmation, and keeps what the undo needs:
// - the index fields (title, title flag, and the two times), and
// - the whole Yjs state of the document, which holds the body and the
//   theme.
// The undo adds the document back under a new id, with the same fields and
// the same state. Only the newest delete can be undone. A second delete
// replaces the first one, the same way its toast replaces the first toast.
//
// Sync: the delete reaches other machines the same way as before. The
// index entry leaves the `__index` room at once, and each machine removes
// its own local copy. The hub delete of the room waits only until the
// state is saved. The undo reaches other machines as a new index entry,
// and the restored room reaches the hub through `seedState`.
//
// Every effect is a dependency, so `tests/delete-undo.test.ts` checks the
// order of the steps under plain Node, with no editor and no IndexedDB.
export interface DeleteUndoDependencies {
  snapshot(id: string): DocumentSummary | null
  // The id of the open document, or null.
  openRoom(): string | null
  // The state of the open document, read from its live `Y.Doc`.
  encodeOpenState(): Uint8Array
  // The state of a document that is not open. It must open the local copy
  // before it returns its promise. Never rejects.
  captureState(id: string): Promise<Uint8Array>
  // Opens another document in place of the open one. Runs inside
  // `runExclusive`.
  switchAway(id: string): Promise<void>
  removeEntry(id: string): void
  // Unit 24B: `snapshot` carries the title that the hub trash keeps.
  deleteOnHub(id: string, snapshot: DocumentSummary): void
  newId(): string
  // Resolves when the local copy of `id` holds `state`.
  seedState(id: string, state: Uint8Array): Promise<void>
  restoreEntry(snapshot: DocumentSummary, id: string): void
  // Runs `task` in the switch queue of `main.ts`.
  runExclusive(task: () => Promise<void>): Promise<void>
  // Called after a delete, for example to show the toast.
  onDeleted(snapshot: DocumentSummary): void
}

export interface RestoredDocument {
  id: string
  // The deleted document was the open one, so the caller opens the restored one.
  wasOpen: boolean
}

export interface DeleteUndo {
  deleteDocument(id: string): Promise<void>
  // Restores the newest delete. Resolves null when no delete is pending.
  undo(): Promise<RestoredDocument | null>
  // Forgets the newest delete, for example when its toast expires.
  discard(): void
  hasPending(): boolean
}

interface PendingDelete {
  snapshot: DocumentSummary
  wasOpen: boolean
  state: Promise<Uint8Array>
}

export function createDeleteUndo(deps: DeleteUndoDependencies): DeleteUndo {
  let pending: PendingDelete | null = null

  return {
    async deleteDocument(id: string): Promise<void> {
      await deps.runExclusive(async () => {
        const snapshot = deps.snapshot(id)
        if (!snapshot) return
        const wasOpen = deps.openRoom() === id
        // WHY before the switch and the removal: the open state lives in the
        // session that `switchAway` destroys, and `captureState` must open
        // the local copy before the removal deletes it.
        const state = wasOpen ? Promise.resolve(deps.encodeOpenState()) : deps.captureState(id)
        if (wasOpen) await deps.switchAway(id)
        deps.removeEntry(id)
        pending = { snapshot, wasOpen, state }
        deps.onDeleted(snapshot)
        // WHY after the state: a hub delete that came first removes the
        // only copy of a document that this machine never opened.
        void state.then(
          () => deps.deleteOnHub(id, snapshot),
          () => deps.deleteOnHub(id, snapshot),
        )
      })
    },

    async undo(): Promise<RestoredDocument | null> {
      const current = pending
      if (!current) return null
      pending = null
      const state = await current.state
      const id = deps.newId()
      // WHY the state first: a click on the restored entry must never open
      // an empty local copy.
      await deps.seedState(id, state)
      deps.restoreEntry(current.snapshot, id)
      return { id, wasOpen: current.wasOpen }
    },

    discard(): void {
      pending = null
    },

    hasPending(): boolean {
      return pending !== null
    },
  }
}
