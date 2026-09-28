import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import {
  createReplicationQueue,
  MAX_PARALLEL_JOBS,
  REVISIT_INTERVAL_MS,
  TYPING_IDLE_MS,
  type IndexedDocument,
  type ReplicationJobResult,
  type ReplicationQueue,
} from "../src/offline/replication-queue"

// Unit 24C, S1: the rules of the replication queue, with fake timers and a
// fake `replicate` that ends when the test says so.

interface Job {
  id: string
  signal: AbortSignal
  finish(result?: Partial<ReplicationJobResult>): void
  fail(error: Error): void
}

function setup(ids: string[]) {
  let documents: IndexedDocument[] = ids.map((id) => ({ id, updatedAt: 1 }))
  const open = new Set<string>()
  const jobs: Job[] = []
  const results: Array<[string, ReplicationJobResult]> = []
  const errors: string[] = []
  const finished = new Set<Job>()
  const queue: ReplicationQueue = createReplicationQueue({
    listDocuments: () => documents,
    hasDocument: (id) => documents.some((entry) => entry.id === id),
    isOpen: (id) => open.has(id),
    replicate: (id, signal) =>
      new Promise<ReplicationJobResult>((resolve, reject) => {
        signal.addEventListener("abort", () => reject(new Error("aborted")))
        jobs.push({
          id,
          signal,
          finish: (result) => resolve({ availableOffline: true, text: `text of ${id}`, ...result }),
          fail: (error) => {
            finished.add(jobs.find((entry) => entry.signal === signal) as Job)
            reject(error)
          },
        })
      }),
    onResult: (id, result) => results.push([id, result]),
    onChange: () => undefined,
    onError: (id) => errors.push(id),
  })
  return {
    queue,
    jobs,
    results,
    errors,
    open,
    setDocuments(next: IndexedDocument[]) {
      documents = next
    },
    // Ends the running job and lets the queue start the next one. One job
    // runs at a time, so the running job is the newest one.
    async finishNext(result?: Partial<ReplicationJobResult>): Promise<string> {
      const job = jobs[jobs.length - 1]
      if (!job || finished.has(job)) throw new Error("no running job")
      finished.add(job)
      job.finish(result)
      await vi.advanceTimersByTimeAsync(0)
      return job.id
    },
  }
}

describe("createReplicationQueue", () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it("starts no job before start, then copies every document one at a time in list order", async () => {
    const t = setup(["a", "b", "c"])
    t.queue.syncWithIndex()
    expect(t.jobs).toHaveLength(0)
    t.queue.start()
    expect(MAX_PARALLEL_JOBS).toBe(1)
    expect(t.jobs.map((job) => job.id)).toEqual(["a"])
    expect(await t.finishNext()).toBe("a")
    expect(t.jobs.map((job) => job.id)).toEqual(["a", "b"])
    await t.finishNext()
    await t.finishNext()
    expect(t.results.map(([id]) => id)).toEqual(["a", "b", "c"])
    expect(t.queue.status()).toEqual({ total: 3, available: 3, pending: 0, paused: false })
    t.queue.destroy()
  })

  it("never starts a job for the open document, and counts it as available", async () => {
    const t = setup(["a", "b"])
    t.open.add("a")
    t.queue.start()
    expect(t.jobs.map((job) => job.id)).toEqual(["b"])
    await t.finishNext()
    expect(t.jobs).toHaveLength(1)
    expect(t.queue.status()).toEqual({ total: 2, available: 2, pending: 0, paused: false })
    t.queue.destroy()
  })

  it("skips a document that left the index while it waited", async () => {
    const t = setup(["a", "b", "c"])
    t.queue.start()
    t.setDocuments([
      { id: "a", updatedAt: 1 },
      { id: "c", updatedAt: 1 },
    ])
    t.queue.remove("b")
    await t.finishNext()
    expect(t.jobs.map((job) => job.id)).toEqual(["a", "c"])
    t.queue.destroy()
  })

  it("stops the running job of a removed document, and keeps no result for it", async () => {
    const t = setup(["a", "b"])
    t.queue.start()
    const running = t.jobs[0]
    t.setDocuments([{ id: "b", updatedAt: 1 }])
    t.queue.remove("a")
    expect(running?.signal.aborted).toBe(true)
    await vi.advanceTimersByTimeAsync(0)
    expect(t.errors).toEqual([])
    expect(t.jobs.map((job) => job.id)).toEqual(["a", "b"])
    await t.finishNext()
    expect(t.results.map(([id]) => id)).toEqual(["b"])
    t.queue.destroy()
  })

  it("pauses while the user types, and goes on after the idle time", async () => {
    const t = setup(["a", "b", "c"])
    t.queue.start()
    t.queue.noteTyping()
    // The running job ends. No new job starts while typing goes on.
    await t.finishNext()
    expect(t.queue.status().paused).toBe(true)
    for (let key = 0; key < 10; key += 1) {
      await vi.advanceTimersByTimeAsync(TYPING_IDLE_MS / 2)
      t.queue.noteTyping()
    }
    expect(t.jobs.map((job) => job.id)).toEqual(["a"])
    expect(t.queue.status()).toMatchObject({ pending: 2, paused: true })
    await vi.advanceTimersByTimeAsync(TYPING_IDLE_MS - 1)
    expect(t.jobs).toHaveLength(1)
    await vi.advanceTimersByTimeAsync(1)
    expect(t.jobs.map((job) => job.id)).toEqual(["a", "b"])
    expect(t.queue.status().paused).toBe(false)
    t.queue.destroy()
  })

  it("adds a document that is new in the index or whose updatedAt changed, and no other", async () => {
    const t = setup(["a", "b"])
    t.queue.start()
    await t.finishNext()
    await t.finishNext()
    t.setDocuments([
      { id: "a", updatedAt: 1 },
      { id: "b", updatedAt: 2 },
      { id: "n", updatedAt: 1 },
    ])
    t.queue.syncWithIndex()
    await t.finishNext()
    await t.finishNext()
    expect(t.jobs.map((job) => job.id)).toEqual(["a", "b", "b", "n"])
    t.queue.syncWithIndex()
    expect(t.jobs).toHaveLength(4)
    t.queue.destroy()
  })

  it("copies every document again on refreshAll and on the revisit timer", async () => {
    const t = setup(["a", "b"])
    t.queue.start()
    await t.finishNext()
    await t.finishNext()
    t.queue.refreshAll()
    await t.finishNext()
    await t.finishNext()
    expect(t.jobs).toHaveLength(4)
    await vi.advanceTimersByTimeAsync(REVISIT_INTERVAL_MS)
    await t.finishNext()
    await t.finishNext()
    expect(t.jobs.map((job) => job.id)).toEqual(["a", "b", "a", "b", "a", "b"])
    t.queue.destroy()
  })

  it("yieldRoom stops a running job for the room that opens, and waits for its end", async () => {
    const t = setup(["a", "b"])
    t.queue.start()
    t.open.add("a")
    let yielded = false
    const done = t.queue.yieldRoom("a").then(() => {
      yielded = true
    })
    expect(t.jobs[0]?.signal.aborted).toBe(true)
    await done
    expect(yielded).toBe(true)
    expect(t.errors).toEqual([])
    expect(t.results).toEqual([])
    // The queue goes on with the next document.
    expect(t.jobs.map((job) => job.id)).toEqual(["a", "b"])
    t.queue.destroy()
  })

  it("reports a failed job, counts its document as not available, and goes on", async () => {
    const t = setup(["a", "b"])
    t.queue.start()
    t.jobs[0]?.fail(new Error("disk full"))
    await vi.advanceTimersByTimeAsync(0)
    expect(t.errors).toEqual(["a"])
    await t.finishNext({ availableOffline: false })
    expect(t.queue.status()).toEqual({ total: 2, available: 0, pending: 0, paused: false })
    t.queue.destroy()
  })
})
