import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { WATCH_DEBOUNCE_MS } from "../src/main/folder-link/folder-watch"
import { OpenedWatch, type DirWatchFactory } from "../src/main/opened-link/opened-watch"

// Unit 35B: the watch of the folders of the listed files
// (`src/main/opened-link/opened-watch.ts`) with a fake watch and fake timers.

describe("opened watch (unit 35B)", () => {
  let events = new Map<string, () => void>()
  let closed: string[] = []
  const fakeWatch: DirWatchFactory = (directory, onEvent) => {
    events.set(directory, onEvent)
    return { close: () => closed.push(directory) }
  }

  beforeEach(() => {
    vi.useFakeTimers()
    events = new Map()
    closed = []
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  function watchWith(results: boolean[], directories: () => string[]) {
    let scans = 0
    let notified = 0
    const watch = new OpenedWatch({
      directories,
      scan: async () => {
        scans += 1
        return results.shift() ?? false
      },
      notify: () => (notified += 1),
      watchDirectory: fakeWatch,
      intervalMs: 30_000,
    })
    return { watch, scans: () => scans, notified: () => notified }
  }

  it("scans at the start and tells the page only when a change waits", async () => {
    const probe = watchWith([false, true], () => ["/a"])
    probe.watch.start()
    await vi.advanceTimersByTimeAsync(0)
    expect(probe.scans()).toBe(1)
    expect(probe.notified()).toBe(0)
    events.get("/a")?.()
    await vi.advanceTimersByTimeAsync(WATCH_DEBOUNCE_MS)
    expect(probe.scans()).toBe(2)
    expect(probe.notified()).toBe(1)
    probe.watch.stop()
  })

  it("joins a burst of events into one scan", async () => {
    const probe = watchWith([], () => ["/a"])
    probe.watch.start()
    await vi.advanceTimersByTimeAsync(0)
    for (let index = 0; index < 20; index += 1) events.get("/a")?.()
    await vi.advanceTimersByTimeAsync(WATCH_DEBOUNCE_MS)
    expect(probe.scans()).toBe(2)
    probe.watch.stop()
  })

  it("scans again every 30 seconds, because a watch can miss an event", async () => {
    const probe = watchWith([], () => ["/a"])
    probe.watch.start()
    await vi.advanceTimersByTimeAsync(0)
    await vi.advanceTimersByTimeAsync(30_000)
    await vi.advanceTimersByTimeAsync(1)
    expect(probe.scans()).toBe(2)
    await vi.advanceTimersByTimeAsync(30_000)
    await vi.advanceTimersByTimeAsync(1)
    expect(probe.scans()).toBe(3)
    probe.watch.stop()
  })

  it("watches each folder once, adds a new folder, and closes the folder that left the list", async () => {
    let directories = ["/a", "/b"]
    const probe = watchWith([], () => directories)
    probe.watch.start()
    await vi.advanceTimersByTimeAsync(0)
    expect(probe.watch.watched()).toEqual(["/a", "/b"])
    directories = ["/b", "/c"]
    probe.watch.trigger(0)
    await vi.advanceTimersByTimeAsync(0)
    expect(probe.watch.watched()).toEqual(["/b", "/c"])
    expect(closed).toEqual(["/a"])
    probe.watch.stop()
    expect(probe.watch.watched()).toEqual([])
    expect(closed.sort()).toEqual(["/a", "/b", "/c"])
  })

  it("does not stop on a folder that cannot be watched, and a scan error does not stop the next scan", async () => {
    let scans = 0
    const watch = new OpenedWatch({
      directories: () => ["/gone"],
      scan: async () => {
        scans += 1
        if (scans === 1) throw new Error("disk went away")
        return false
      },
      notify: () => undefined,
      watchDirectory: () => {
        throw new Error("ENOENT")
      },
      intervalMs: 30_000,
    })
    watch.start()
    await vi.advanceTimersByTimeAsync(0)
    await vi.advanceTimersByTimeAsync(30_000)
    await vi.advanceTimersByTimeAsync(1)
    expect(scans).toBe(2)
    expect(watch.watched()).toEqual([])
    watch.stop()
  })

  it("ignores a trigger after stop", async () => {
    const probe = watchWith([], () => ["/a"])
    probe.watch.start()
    await vi.advanceTimersByTimeAsync(0)
    probe.watch.stop()
    probe.watch.trigger(0)
    await vi.advanceTimersByTimeAsync(60_000)
    expect(probe.scans()).toBe(1)
  })
})
