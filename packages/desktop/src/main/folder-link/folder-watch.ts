import { watch } from "node:fs"
import { DELETE_CONFIRM_MS } from "./folder-scan"
import type { ScanNotice } from "./folder-link-service"

// Unit 34C-2: the watch of the linked folder (Q-A 12.6 a). An event of the
// folder starts a scan after a short wait, so a change reaches the app in
// about 1 second. A full scan also runs at the start and every 30 seconds,
// because a watch can miss an event (a disk that came back, a sleep of the
// computer, a change while the watch restarts).
//
// WHY `fs.watch` with `recursive` and no package: the Node of Electron 44
// watches a folder tree on macOS (FSEvents) and on Linux (inotify for each
// folder). The scan reads the folder itself, so an event only says "look
// now". A lost or a doubled event costs nothing.

export const WATCH_DEBOUNCE_MS = 300
export const FULL_SCAN_INTERVAL_MS = 30_000

export interface WatchHandle {
  close(): void
}

export type WatchFactory = (root: string, onEvent: () => void, onError: (error: unknown) => void) => WatchHandle

export const nodeWatch: WatchFactory = (root, onEvent, onError) => {
  const watcher = watch(root, { recursive: true }, () => onEvent())
  watcher.on("error", onError)
  return watcher
}

export interface FolderWatchOptions {
  rootOf: () => string | null
  scan: () => Promise<ScanNotice>
  // The page has changes to take.
  notify: () => void
  watchFolder?: WatchFactory
  debounceMs?: number
  intervalMs?: number
  log?: (message: string) => void
}

export class FolderWatch {
  private watcher: WatchHandle | null = null
  private watchedRoot: string | null = null
  private timer: ReturnType<typeof setTimeout> | null = null
  private interval: ReturnType<typeof setInterval> | null = null
  private scanning = false
  private again = false
  private stopped = false

  constructor(private readonly options: FolderWatchOptions) {}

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
    this.watcher?.close()
    this.watcher = null
    this.watchedRoot = null
  }

  private async scanNow(): Promise<void> {
    if (this.scanning) {
      this.again = true
      return
    }
    this.scanning = true
    try {
      this.attach()
      const notice = await this.options.scan()
      if (notice.changes) this.options.notify()
      // A missing file becomes a delete only at a second scan.
      if (notice.waitingDeletes) this.trigger(DELETE_CONFIRM_MS + 200)
    } catch (error) {
      this.options.log?.(`[desktop] folder link: the scan failed: ${error instanceof Error ? error.message : String(error)}`)
    } finally {
      this.scanning = false
      if (this.again) {
        this.again = false
        this.trigger()
      }
    }
  }

  // Watches the linked folder of now. A folder that is gone gets no watch,
  // and the next full scan tries again.
  private attach(): void {
    const root = this.options.rootOf()
    if (this.watcher !== null && root === this.watchedRoot) return
    this.watcher?.close()
    this.watcher = null
    this.watchedRoot = root
    if (root === null) return
    try {
      this.watcher = (this.options.watchFolder ?? nodeWatch)(
        root,
        () => this.trigger(),
        () => {
          this.watcher?.close()
          this.watcher = null
        },
      )
    } catch {
      this.watcher = null
    }
  }
}
