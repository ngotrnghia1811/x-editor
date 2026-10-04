import type { NewUploadRow, UploadedFile } from "./files-index"
import type { DriveAnswer, UploadedFileInfo, UploadProgress } from "./host-files-bridge"

// Unit 26B: the uploads of this page, one at a time. Each file gets its
// row in the synced list at once, in the state "uploading", so every
// machine sees it. The progress stays in this page only. WHY: a synced
// progress writes to the hub many times for each file, and other machines
// need only "uploading" and the end.
//
// Every effect is a dependency, so `tests/upload-queue.test.ts` runs the
// queue under plain Node with fake files.

// Unit 26B-fix, F11: the shortest time between two writes of the progress
// time into the synced row. Other machines use that time to show a
// stalled upload (`STALLED_UPLOAD_AGE_MS` of `./files-view-logic.ts`).
export const UPLOAD_PROGRESS_WRITE_MS = 60_000

export interface QueueFile {
  name: string
  size: number
  type: string
}

export interface UploadQueueDependencies<F extends QueueFile> {
  upload(uploadId: string, file: F, folderId: string | null): Promise<DriveAnswer<{ file: UploadedFileInfo; folderId: string }>>
  cancelUpload(uploadId: string): void
  newId(): string
  now(): number
  machine(): string
  folderId(): string | null
  setFolderId(id: string): void
  addRow(row: NewUploadRow): void
  completeRow(id: string, file: UploadedFile): boolean
  failRow(id: string, message: string): void
  removeRow(id: string): void
  // Writes the time of the last progress into the synced row.
  touchRow?(id: string, now: number): void
  onChange(): void
  // The upload of a row that another machine removed in the meantime.
  onOrphan?(file: UploadedFileInfo): void
}

export interface UploadQueue<F extends QueueFile> {
  // Adds the files and returns their row ids.
  enqueue(files: readonly F[]): string[]
  progress(id: string): UploadProgress | null
  isWaiting(id: string): boolean
  // The ids of the rows that this page uploads or will upload.
  ownIds(): ReadonlySet<string>
  cancel(id: string): void
  noteProgress(progress: UploadProgress): void
  // Resolves when the queue is empty.
  idle(): Promise<void>
}

export function createUploadQueue<F extends QueueFile>(deps: UploadQueueDependencies<F>): UploadQueue<F> {
  const waiting: Array<{ id: string; file: F }> = []
  const own = new Set<string>()
  const progress = new Map<string, UploadProgress>()
  const lastWrite = new Map<string, number>()
  let running: string | null = null
  let idleWaiters: Array<() => void> = []

  async function runNext(): Promise<void> {
    if (running !== null) return
    const next = waiting.shift()
    if (!next) {
      const waiters = idleWaiters
      idleWaiters = []
      for (const resolve of waiters) resolve()
      return
    }
    running = next.id
    lastWrite.set(next.id, deps.now())
    deps.onChange()
    let answer: DriveAnswer<{ file: UploadedFileInfo; folderId: string }>
    try {
      answer = await deps.upload(next.id, next.file, deps.folderId())
    } catch (error) {
      answer = { ok: false, kind: "other", message: error instanceof Error ? error.message : String(error) }
    }
    if (answer.ok) {
      deps.setFolderId(answer.folderId)
      const done = deps.completeRow(next.id, {
        driveId: answer.file.driveId,
        name: answer.file.name,
        size: answer.file.size,
        mimeType: answer.file.mimeType,
        uploadedAt: answer.file.createdTime,
      })
      if (!done) deps.onOrphan?.(answer.file)
    } else if (answer.kind === "cancelled") {
      deps.removeRow(next.id)
    } else {
      deps.failRow(next.id, answer.message)
    }
    own.delete(next.id)
    progress.delete(next.id)
    lastWrite.delete(next.id)
    running = null
    deps.onChange()
    await runNext()
  }

  return {
    enqueue(files) {
      const ids: string[] = []
      for (const file of files) {
        const id = deps.newId()
        own.add(id)
        deps.addRow({ id, name: file.name, size: file.size, mimeType: file.type, machine: deps.machine(), now: deps.now() })
        waiting.push({ id, file })
        ids.push(id)
      }
      deps.onChange()
      void runNext()
      return ids
    },

    progress: (id) => progress.get(id) ?? null,

    isWaiting: (id) => waiting.some((entry) => entry.id === id),

    ownIds: () => own,

    cancel(id) {
      const index = waiting.findIndex((entry) => entry.id === id)
      if (index >= 0) {
        waiting.splice(index, 1)
        own.delete(id)
        deps.removeRow(id)
        deps.onChange()
        return
      }
      if (running === id) deps.cancelUpload(id)
    },

    noteProgress(value) {
      if (!own.has(value.uploadId)) return
      progress.set(value.uploadId, value)
      const now = deps.now()
      const last = lastWrite.get(value.uploadId)
      if (deps.touchRow && last !== undefined && now - last >= UPLOAD_PROGRESS_WRITE_MS) {
        lastWrite.set(value.uploadId, now)
        // The files that wait behind this upload are alive too.
        for (const id of [value.uploadId, ...waiting.map((entry) => entry.id)]) deps.touchRow(id, now)
      }
      deps.onChange()
    },

    idle() {
      if (running === null && waiting.length === 0) return Promise.resolve()
      return new Promise((resolve) => idleWaiters.push(resolve))
    },
  }
}
