import { watch } from "node:fs"
import { FULL_SCAN_INTERVAL_MS, WATCH_DEBOUNCE_MS, type WatchHandle } from "../folder-link/folder-watch"

// Unit 35B: the watch of the folders that hold the listed files. An event
// of a folder starts a scan after a short wait, so an outside edit reaches
// the app in about 1 second. A full scan also runs at the start and every
// 30 seconds, because a watch can miss an event. The scan reads the listed
// files itself, so an event only says "look now".
//
// WHY one watch for each parent folder, with no `recursive`: the files lie
// in any folder of the user, for example Downloads. A recursive watch of
// such a folder would follow every file below it. WHY `persistent: false`:
// a watch never keeps the app alive.

export type DirWatchFactory = (directory: string, onEvent: () => void, onError: (error: unknown) => void) => WatchHandle

export const nodeDirWatch: DirWatchFactory = (directory, onEvent, onError) => {
  const watcher = watch(directory, { persistent: false }, () => onEvent())
  watcher.on("error", onError)
  return watcher
}

export interface OpenedWatchOptions {
  // The folders to watch now.
  directories: () => string[]
  // Scans the listed files. True when a change waits for the page.
  scan: () => Promise<boolean>
  // The page has changes to take.
  notify: () => void
  watchDirectory?: DirWatchFactory
  debounceMs?: number
  intervalMs?: number
  log?: (message: string) => void
}

export class OpenedWatch {
  private readonly watchers = new Map<string, WatchHandle>()
  private timer: ReturnType<typeof setTimeout> | null = null
  private interval: ReturnType<typeof setInterval> | null = null
  private scanning = false
  private again = false
  private stopped = false

  constructor(private readonly options: OpenedWatchOptions) {}

  start(): void {
    this.stopped = false
    this.interval = setInterval(() => this.trigger(0), this.options.intervalMs ?? FULL_SCAN_INTERVAL_MS)
    this.trigger(0)
  }

  // Asks for a scan after `delayMs`. A newer call replaces an older one that
  // did not run yet.
  trigger(delayMs: number = this.options.debounceMs ?? WATCH_DEBOUNCE_MS): void {
    if (this.stopped) return
    if (this.timer !== null) clearTimeout(this.timer)
    this.timer = setTimeout(() => {
      this.timer = null
      void this.scanNow()
    }, delayMs)
  }

  stop(): void {
    this.stopped = true
    if (this.timer !== null) clearTimeout(this.timer)
    if (this.interval !== null) clearInterval(this.interval)
    this.timer = null
    this.interval = null
    for (const handle of this.watchers.values()) handle.close()
    this.watchers.clear()
  }

  // The folders that are watched now, for a test.
  watched(): string[] {
    return [...this.watchers.keys()].sort()
  }

  private async scanNow(): Promise<void> {
    if (this.scanning) {
      this.again = true
      return
    }
    this.scanning = true
    try {
      this.attach()
      if (await this.options.scan()) this.options.notify()
    } catch (error) {
      this.options.log?.(`[desktop] opened files: the scan failed: ${error instanceof Error ? error.message : String(error)}`)
    } finally {
      this.scanning = false
      if (this.again) {
        this.again = false
        this.trigger()
      }
    }
  }

  // Makes the set of watches equal to the folders of now. A folder that is
  // gone gets no watch, and the next full scan tries again.
  private attach(): void {
    const wanted = new Set(this.options.directories())
    for (const [directory, handle] of [...this.watchers]) {
      if (wanted.has(directory)) continue
      handle.close()
      this.watchers.delete(directory)
    }
    for (const directory of wanted) {
      if (this.watchers.has(directory)) continue
      try {
        const handle = (this.options.watchDirectory ?? nodeDirWatch)(
          directory,
          () => this.trigger(),
          () => {
            this.watchers.get(directory)?.close()
            this.watchers.delete(directory)
          },
        )
        this.watchers.set(directory, handle)
      } catch {
        // A folder that cannot be watched is covered by the full scan.
      }
    }
  }
}
