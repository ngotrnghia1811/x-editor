import { withFormerId, type DocumentSummary } from "../documents/document-index"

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
// its own local copy. The undo reaches other machines as a new index entry,
// and the restored room reaches the hub through `seedState`.
//
// Unit 25A: the hub delete of the room goes through a persisted queue
// (`./hub-delete-queue.ts`), in three steps:
// 1. `queueHubDelete` stores the delete once the state is saved. The queue
//    holds it and does not send it yet.
// 2. `releaseHubDelete` lets the queue send it, when the undo is no longer
//    possible: the toast closed with no undo, or a newer delete replaced it.
// 3. `discardHubDelete` turns it into a drop of the old room with no trash
//    item, for an undo. The undo restores the state under a new id.
// WHY the hub delete waits for the end of the undo: before, an undo left a
// copy of the document in the hub trash, and a later restore of that copy
// made a second document. A delete that never reached the hub makes no
// trash item, and the drop after the undo makes none either, also when the
// hub is away at the undo.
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
  // Unit 25A: `state` gives the state vector that the queued delete sends.
  queueHubDelete(id: string, snapshot: DocumentSummary, state: Uint8Array | null): void
  releaseHubDelete(id: string): void
  discardHubDelete(id: string, copiedTo: string): void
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
  // Resolves after `queueHubDelete` ran.
  queued: Promise<void>
}

export function createDeleteUndo(deps: DeleteUndoDependencies): DeleteUndo {
  let pending: PendingDelete | null = null

  // The undo of `current` is no longer possible, so the queue can send its
  // hub delete. WHY after `queued`: the release must never come before the
  // entry that it releases.
  function release(current: PendingDelete): void {
    void current.queued.then(() => deps.releaseHubDelete(current.snapshot.id))
  }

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
        // WHY after the state: a hub delete that came first removes the
        // only copy of a document that this machine never opened.
        const queued = state.then(
          (saved) => deps.queueHubDelete(id, snapshot, saved),
          () => deps.queueHubDelete(id, snapshot, null),
        )
        // A newer delete replaces the older one, so the older one can no
        // longer be undone.
        if (pending) release(pending)
        pending = { snapshot, wasOpen, state, queued }
        deps.onDeleted(snapshot)
      })
    },

    async undo(): Promise<RestoredDocument | null> {
      const current = pending
      if (!current) return null
      pending = null
      const state = await current.state
      await current.queued
      const id = deps.newId()
      // WHY the state first: a click on the restored entry must never open
      // an empty local copy.
      await deps.seedState(id, state)
      // Unit 27C, W3: the old id becomes a former id of the new entry, so a
      // link to the old id still opens the document.
      deps.restoreEntry(withFormerId(current.snapshot, current.snapshot.id), id)
      // Unit 25A: the hub delete never went out as a trash delete. The old
      // room now leaves the hub with no trash item.
      deps.discardHubDelete(current.snapshot.id, id)
      return { id, wasOpen: current.wasOpen }
    },

    discard(): void {
      if (pending) release(pending)
      pending = null
    },

    hasPending(): boolean {
      return pending !== null
    },
  }
}
