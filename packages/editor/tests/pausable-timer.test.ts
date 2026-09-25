import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { createPausableTimer } from "../src/undo-toast/pausable-timer"

describe("createPausableTimer", () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it("expires after the duration", () => {
    const onExpire = vi.fn()
    const timer = createPausableTimer(7000, onExpire)
    vi.advanceTimersByTime(6999)
    expect(onExpire).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1)
    expect(onExpire).toHaveBeenCalledTimes(1)
    expect(timer.isActive()).toBe(false)
  })

  it("does not expire while paused, and resumes with the time that was left", () => {
    const onExpire = vi.fn()
    const timer = createPausableTimer(7000, onExpire)
    vi.advanceTimersByTime(5000)
    timer.pause()
    vi.advanceTimersByTime(60_000)
    expect(onExpire).not.toHaveBeenCalled()
    timer.resume()
    vi.advanceTimersByTime(1999)
    expect(onExpire).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1)
    expect(onExpire).toHaveBeenCalledTimes(1)
  })

  it("ignores a second pause and a second resume", () => {
    const onExpire = vi.fn()
    const timer = createPausableTimer(1000, onExpire)
    timer.pause()
    timer.pause()
    timer.resume()
    timer.resume()
    vi.advanceTimersByTime(1000)
    expect(onExpire).toHaveBeenCalledTimes(1)
  })

  it("never expires after cancel, even after a resume", () => {
    const onExpire = vi.fn()
    const timer = createPausableTimer(1000, onExpire)
    timer.cancel()
    timer.resume()
    vi.advanceTimersByTime(5000)
    expect(onExpire).not.toHaveBeenCalled()
    expect(timer.isActive()).toBe(false)
  })
})
