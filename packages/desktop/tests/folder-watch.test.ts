import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { ScanNotice } from "../src/main/folder-link/folder-link-service"
import { DELETE_CONFIRM_MS } from "../src/main/folder-link/folder-scan"
import { FolderWatch, WATCH_DEBOUNCE_MS, type WatchFactory } from "../src/main/folder-link/folder-watch"

// Unit 34C-2: the watch of the linked folder
// (`src/main/folder-link/folder-watch.ts`) with a fake watch and fake timers.

describe("folder watch (unit 34C-2)", () => {
  let events: Array<() => void> = []
  let closed = 0
  const fakeWatch: WatchFactory = (_root, onEvent) => {
    events.push(onEvent)
    return { close: () => (closed += 1) }
  }

  beforeEach(() => {
    vi.useFakeTimers()
    events = []
    closed = 0
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  function watchWith(notices: ScanNotice[], root: () => string | null = () => "/tmp/x") {
    let scans = 0
    let notified = 0
    const watch = new FolderWatch({
      rootOf: root,
      scan: async () => {
        scans += 1
        return notices.shift() ?? { changes: false, waitingDeletes: false }
      },
      notify: () => (notified += 1),
      watchFolder: fakeWatch,
      intervalMs: 30_000,
    })
    return { watch, scans: () => scans, notified: () => notified }
  }

  it("scans at the start and tells the page only when there are changes", async () => {
    const probe = watchWith([{ changes: false, waitingDeletes: false }, { changes: true, waitingDeletes: false }])
    probe.watch.start()
    await vi.advanceTimersByTimeAsync(0)
    expect(probe.scans()).toBe(1)
    expect(probe.notified()).toBe(0)
    events[0]?.()
    await vi.advanceTimersByTimeAsync(WATCH_DEBOUNCE_MS)
    expect(probe.scans()).toBe(2)
    expect(probe.notified()).toBe(1)
    probe.watch.stop()
  })

  it("joins a burst of events into one scan", async () => {
    const probe = watchWith([])
    probe.watch.start()
    await vi.advanceTimersByTimeAsync(0)
    for (let index = 0; index < 20; index += 1) events[0]?.()
    await vi.advanceTimersByTimeAsync(WATCH_DEBOUNCE_MS)
    expect(probe.scans()).toBe(2)
    probe.watch.stop()
  })

  it("scans again when a delete waits for its second scan", async () => {
    const probe = watchWith([{ changes: false, waitingDeletes: true }])
    probe.watch.start()
    await vi.advanceTimersByTimeAsync(0)
    expect(probe.scans()).toBe(1)
    await vi.advanceTimersByTimeAsync(DELETE_CONFIRM_MS + 200)
    expect(probe.scans()).toBe(2)
    probe.watch.stop()
  })

  it("runs a full scan every 30 seconds without events", async () => {
    const probe = watchWith([])
    probe.watch.start()
    await vi.advanceTimersByTimeAsync(0)
    await vi.advanceTimersByTimeAsync(30_000)
    await vi.advanceTimersByTimeAsync(1)
    await vi.advanceTimersByTimeAsync(30_000)
    await vi.advanceTimersByTimeAsync(1)
    expect(probe.scans()).toBe(3)
    probe.watch.stop()
    await vi.advanceTimersByTimeAsync(60_000)
    expect(probe.scans()).toBe(3)
    expect(closed).toBe(1)
  })

  it("watches the new folder after a change of the folder", async () => {
    let root = "/tmp/one"
    const probe = watchWith([], () => root)
    probe.watch.start()
    await vi.advanceTimersByTimeAsync(0)
    root = "/tmp/two"
    probe.watch.trigger(0)
    await vi.advanceTimersByTimeAsync(0)
    expect(events.length).toBe(2)
    expect(closed).toBe(1)
    probe.watch.stop()
  })
})
