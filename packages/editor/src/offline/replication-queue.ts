import type { TextLink, TextSpan } from "../search/plain-text"

// Unit 24C, S1: the background queue that keeps an offline copy of every
// document in the synced index on this machine. `main.ts` gives it the
// index and a `replicate` function (`@x-editor/sync`, `replicateRoom`),
// which pulls one document into its local IndexedDB copy and returns its
// plain text for the full-text search. No DOM code here, so
// `tests/replication-queue.test.ts` runs every rule with fake timers.
//
// The rules:
// - One job at a time (`MAX_PARALLEL_JOBS`). A job opens one `Y.Doc`, one
//   IndexedDB copy, and one WebSocket, and closes all three at its end, so
//   the queue never holds more than one closed document in memory.
// - A document that left the index never starts a job, and a running job
//   for it stops (`remove`).
// - The open document never starts a job, because its session keeps its
//   copy current with its own provider. `yieldRoom` stops a running job for
//   a document that is about to open, before its session starts.
// - A key press pauses the queue (`noteTyping`). It goes on after
//   `TYPING_IDLE_MS` with no key press. A running job ends first, because
//   one job takes a few milliseconds.
// - The queue stays current after its first pass (see `syncWithIndex` and
//   `refreshAll`).

// WHY one: one room connection at a time is enough. A job for a small
// document takes a few milliseconds, and a second connection would only
// make the pass compete with the open document for the hub and the disk.
export const MAX_PARALLEL_JOBS = 1

// WHY 3 seconds: people pause between words and sentences for well under
// a second, so a shorter wait lets a job start in the middle of typing. A
// job for a large document decodes its whole state on the page thread. A
// pause of 3 seconds means that the person stopped typing, and the pass
// still goes on soon after.
export const TYPING_IDLE_MS = 3000

// WHY 10 minutes: a changed document normally reaches the queue through
// the index (`syncWithIndex`), because the machine that edits it writes a
// new `updatedAt` 5 seconds after the last key. This timer catches the rest,
// for example an edit whose machine closed before that write. A pass that
// finds no change costs one small message per document.
export const REVISIT_INTERVAL_MS = 10 * 60 * 1000

export interface IndexedDocument {
  id: string
  updatedAt: number
}

export interface ReplicationJobResult {
  availableOffline: boolean
  text: string
  // Unit 27C, W3: the links in `text`, for the backlink index
  // (`links/backlink-index.ts`). The same job reads them from the same
  // `Y.Doc`, so the queue opens no document a second time.
  links?: readonly TextLink[]
  // Unit 28A, O3: the code parts of `text`, where no tag counts, for the
  // tag index (`tags/tag-index.ts`).
  code?: readonly TextSpan[]
  // Unit 34C-1: the Export Markdown text of the document, for the linked
  // folder of the desktop app. Absent when the page has no folder or no
  // editor to convert with.
  markdown?: string
}

export interface ReplicationStatus {
  // The documents in the index.
  total: number
  // The documents in the index that this machine can show with no hub.
  available: number
  // The documents that wait for a job, and the running job.
  pending: number
  paused: boolean
}

export interface ReplicationQueueOptions {
  // Every document of the index, in the order of the sidebar.
  listDocuments(): readonly IndexedDocument[]
  hasDocument(id: string): boolean
  // `true` for the open document, and for a document that opens or closes
  // now. Its session owns its copy.
  isOpen(id: string): boolean
  replicate(id: string, signal: AbortSignal): Promise<ReplicationJobResult>
  // Runs after each job that ended, with its result.
  onResult(id: string, result: ReplicationJobResult): void
  // Runs after each change of `status()`.
  onChange(): void
  // Runs for a job that failed, with the reason.
  onError(id: string, error: unknown): void
}

export interface ReplicationQueue {
  start(): void
  // Adds every document of the index to the queue. `main.ts` calls this
  // when the index connection reaches the hub again.
  refreshAll(): void
  // Adds each document that is new in the index or whose `updatedAt`
  // changed. `main.ts` calls this on each change of the index.
  syncWithIndex(): void
  // Adds one document, for example the document that was open until now.
  enqueue(id: string): void
  remove(id: string): void
  noteTyping(): void
  // Stops a running job for `id` and resolves after it ended.
  yieldRoom(id: string): Promise<void>
  status(): ReplicationStatus
  destroy(): void
}

interface RunningJob {
  id: string
  controller: AbortController
  done: Promise<void>
}

export function createReplicationQueue(options: ReplicationQueueOptions): ReplicationQueue {
  // Insertion order is the job order.
  const pending = new Set<string>()
  const available = new Map<string, boolean>()
  const seenUpdatedAt = new Map<string, number>()
  const running = new Set<RunningJob>()
  let pausedUntil = 0
  let resumeTimer: ReturnType<typeof setTimeout> | null = null
  let revisitTimer: ReturnType<typeof setInterval> | null = null
  let started = false
  let destroyed = false

  function isPaused(): boolean {
    return Date.now() < pausedUntil
  }

  function forget(id: string): void {
    pending.delete(id)
    available.delete(id)
    seenUpdatedAt.delete(id)
    for (const job of running) if (job.id === id) job.controller.abort()
  }

  function pump(): void {
    // WHY `started`: an index change before `start` only fills the queue.
    // `main.ts` starts the queue after the first document opened.
    if (!started || destroyed || isPaused()) return
    while (running.size < MAX_PARALLEL_JOBS) {
      const next = pending.values().next()
      if (next.done) return
      const id = next.value
      pending.delete(id)
      if (!options.hasDocument(id) || options.isOpen(id)) continue
      runJob(id)
    }
  }

  function runJob(id: string): void {
    const controller = new AbortController()
    const job: RunningJob = { id, controller, done: Promise.resolve() }
    // WHY before the job starts: a `replicate` that throws at once ends the
    // job in this same call, and its `finally` must find the job here.
    running.add(job)
    options.onChange()
    job.done = (async () => {
      try {
        const result = await options.replicate(id, controller.signal)
        if (destroyed || controller.signal.aborted || !options.hasDocument(id)) return
        available.set(id, result.availableOffline)
        options.onResult(id, result)
      } catch (error) {
        if (!controller.signal.aborted) options.onError(id, error)
      } finally {
        running.delete(job)
        if (!destroyed) {
          options.onChange()
          pump()
        }
      }
    })()
  }

  function scheduleResume(): void {
    if (resumeTimer !== null) return
    resumeTimer = setTimeout(
      () => {
        resumeTimer = null
        if (destroyed) return
        if (isPaused()) {
          scheduleResume()
          return
        }
        options.onChange()
        pump()
      },
      Math.max(0, pausedUntil - Date.now()),
    )
  }

  function enqueue(id: string): void {
    if (destroyed) return
    pending.add(id)
  }

  function refreshAll(): void {
    for (const { id } of options.listDocuments()) enqueue(id)
    options.onChange()
    pump()
  }

  function syncWithIndex(): void {
    if (destroyed) return
    const present = new Set<string>()
    for (const { id, updatedAt } of options.listDocuments()) {
      present.add(id)
      if (seenUpdatedAt.get(id) === updatedAt) continue
      seenUpdatedAt.set(id, updatedAt)
      enqueue(id)
    }
    for (const id of [...seenUpdatedAt.keys()]) if (!present.has(id)) forget(id)
    options.onChange()
    pump()
  }

  return {
    start(): void {
      started = true
      syncWithIndex()
      revisitTimer = setInterval(refreshAll, REVISIT_INTERVAL_MS)
    },

    refreshAll,
    syncWithIndex,

    enqueue(id: string): void {
      enqueue(id)
      options.onChange()
      pump()
    },

    remove(id: string): void {
      forget(id)
      options.onChange()
    },

    noteTyping(): void {
      if (destroyed) return
      const wasPaused = isPaused()
      pausedUntil = Date.now() + TYPING_IDLE_MS
      scheduleResume()
      if (!wasPaused) options.onChange()
    },

    async yieldRoom(id: string): Promise<void> {
      pending.delete(id)
      const jobs = [...running].filter((job) => job.id === id)
      for (const job of jobs) job.controller.abort()
      await Promise.all(jobs.map((job) => job.done))
    },

    status(): ReplicationStatus {
      const documents = options.listDocuments()
      let availableCount = 0
      let pendingCount = 0
      const runningIds = new Set([...running].map((job) => job.id))
      for (const { id } of documents) {
        const open = options.isOpen(id)
        if (open || available.get(id) === true) availableCount += 1
        if (!open && (pending.has(id) || runningIds.has(id))) pendingCount += 1
      }
      return { total: documents.length, available: availableCount, pending: pendingCount, paused: isPaused() }
    },

    destroy(): void {
      destroyed = true
      if (resumeTimer !== null) clearTimeout(resumeTimer)
      if (revisitTimer !== null) clearInterval(revisitTimer)
      for (const job of running) job.controller.abort()
      pending.clear()
    },
  }
}
