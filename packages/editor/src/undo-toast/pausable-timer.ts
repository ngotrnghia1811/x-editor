// Round 22, delete with undo: the timer of the undo toast. WHY a pause:
// WCAG 2.2.1 (timing adjustable) asks that a user can stop a time limit.
// The toast pauses its timer while the pointer or the keyboard focus is
// inside it, and it resumes with the time that was left.
//
// No DOM code here, so `tests/pausable-timer.test.ts` runs under plain Node
// with fake timers.
export interface PausableTimer {
  pause(): void
  resume(): void
  cancel(): void
  // `true` until the timer expires or `cancel()` runs.
  isActive(): boolean
}

export function createPausableTimer(durationMs: number, onExpire: () => void, now: () => number = Date.now): PausableTimer {
  let remainingMs = durationMs
  let startedAt = now()
  let handle: ReturnType<typeof setTimeout> | null = null
  let active = true

  function start(): void {
    startedAt = now()
    handle = setTimeout(() => {
      handle = null
      active = false
      onExpire()
    }, remainingMs)
  }

  start()

  return {
    pause(): void {
      if (!active || handle === null) return
      clearTimeout(handle)
      handle = null
      remainingMs = Math.max(0, remainingMs - (now() - startedAt))
    },

    resume(): void {
      if (!active || handle !== null) return
      start()
    },

    cancel(): void {
      if (handle !== null) clearTimeout(handle)
      handle = null
      active = false
    },

    isActive(): boolean {
      return active
    },
  }
}
