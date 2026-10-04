import type { FileRow } from "./files-index"
import type { DriveAnswer } from "./host-files-bridge"

// Unit 26B: Remove of a row in the Files table, with Undo, the same
// pattern as the delete of a document (`../workspace/delete-undo.ts`):
// 1. The row leaves the synced list at once, and the toast shows Undo.
// 2. The Drive file moves to the Drive trash. WHY the trash and not a
//    permanent delete: the Drive trash keeps the file for 30 days, so a
//    mistake has a second way back.
// 3. When the move fails, the row comes back with a message. A file that
//    Drive does not have any more ("not-found") stays removed.
// 4. Undo moves the file out of the Drive trash, then puts the row back
//    with its old id.
// Only the newest Remove can be undone.
//
// Every effect is a dependency, so `tests/file-remove-undo.test.ts` checks
// the order of the steps under plain Node.

export interface FileRemoveDependencies {
  snapshot(id: string): FileRow | null
  removeRow(id: string): void
  restoreRow(row: FileRow): void
  hasRow(id: string): boolean
  // Null when this page has no desktop Drive client.
  setTrashed: ((driveId: string, trashed: boolean) => Promise<DriveAnswer>) | null
  onRemoved(row: FileRow, byKeyboard: boolean): void
  onError(message: string): void
  desktopOnlyMessage: string
}

export interface FileRemoveUndo {
  remove(id: string, byKeyboard: boolean): Promise<void>
  // Resolves the restored row, or null when nothing was restored.
  undo(): Promise<FileRow | null>
  // Forgets the newest Remove, for example when its toast closed.
  forget(): void
}

interface Pending {
  row: FileRow
  trashed: Promise<boolean>
}

export function createFileRemoveUndo(deps: FileRemoveDependencies): FileRemoveUndo {
  let pending: Pending | null = null

  return {
    async remove(id, byKeyboard) {
      const row = deps.snapshot(id)
      if (!row) return
      const driveId = row.state === "ready" ? row.driveId : null
      if (driveId && !deps.setTrashed) {
        deps.onError(deps.desktopOnlyMessage)
        return
      }
      deps.removeRow(id)
      const trashed: Promise<boolean> =
        driveId && deps.setTrashed
          ? deps.setTrashed(driveId, true).then((answer) => {
              if (answer.ok || answer.kind === "not-found") return true
              if (!deps.hasRow(row.id)) deps.restoreRow(row)
              if (pending?.row.id === row.id) pending = null
              deps.onError(`"${row.name}" did not move to the Drive trash, so it is back in the table. ${answer.message}`)
              return false
            })
          : Promise.resolve(true)
      const current: Pending = { row, trashed }
      pending = current
      deps.onRemoved(row, byKeyboard)
      await trashed
    },

    async undo() {
      const current = pending
      pending = null
      if (!current) return null
      if (!(await current.trashed)) return null
      const driveId = current.row.state === "ready" ? current.row.driveId : null
      if (driveId && deps.setTrashed) {
        const answer = await deps.setTrashed(driveId, false)
        if (!answer.ok) {
          deps.onError(`"${current.row.name}" did not come back from the Drive trash. ${answer.message}`)
          return null
        }
      }
      if (!deps.hasRow(current.row.id)) deps.restoreRow(current.row)
      return current.row
    },

    forget() {
      pending = null
    },
  }
}
