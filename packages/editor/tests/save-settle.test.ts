import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { createSaveSettleTracker, SAVE_SETTLE_MS, SAVE_STATE_LABELS, type SaveState } from "../src/save-indicator/save-settle"

describe("createSaveSettleTracker (round 19, E4)", () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  function track() {
    const changes: SaveState[] = []
    const tracker = createSaveSettleTracker((state) => changes.push(state))
    return { tracker, changes }
  }

  it("uses the two labels the brief names", () => {
    expect(SAVE_STATE_LABELS.saving).toBe("Saving\u2026")
    expect(SAVE_STATE_LABELS.saved).toBe("Saved on this machine")
    expect(SAVE_SETTLE_MS).toBe(600)
  })

  it("starts idle and reports nothing before the first update", () => {
    const { tracker, changes } = track()
    vi.advanceTimersByTime(5_000)
    expect(tracker.getState()).toBe("idle")
    expect(changes).toEqual([])
  })

  it("shows saving at once, then saved after 600ms with no further update", () => {
    const { tracker, changes } = track()
    tracker.noteUpdate()
    expect(changes).toEqual(["saving"])
    vi.advanceTimersByTime(SAVE_SETTLE_MS - 1)
    expect(tracker.getState()).toBe("saving")
    vi.advanceTimersByTime(1)
    expect(tracker.getState()).toBe("saved")
    expect(changes).toEqual(["saving", "saved"])
  })

  it("restarts the quiet period on every update, and reports saving once for a run of updates", () => {
    const { tracker, changes } = track()
    tracker.noteUpdate()
    vi.advanceTimersByTime(400)
    tracker.noteUpdate()
    vi.advanceTimersByTime(400)
    tracker.noteUpdate()
    vi.advanceTimersByTime(SAVE_SETTLE_MS - 1)
    expect(changes).toEqual(["saving"])
    vi.advanceTimersByTime(1)
    expect(changes).toEqual(["saving", "saved"])
  })

  it("goes back to saving when an update arrives after saved", () => {
    const { tracker, changes } = track()
    tracker.noteUpdate()
    vi.advanceTimersByTime(SAVE_SETTLE_MS)
    tracker.noteUpdate()
    expect(changes).toEqual(["saving", "saved", "saving"])
  })

  it("never reports saved after destroy, and ignores later updates", () => {
    const { tracker, changes } = track()
    tracker.noteUpdate()
    tracker.destroy()
    vi.advanceTimersByTime(SAVE_SETTLE_MS * 5)
    tracker.noteUpdate()
    vi.advanceTimersByTime(SAVE_SETTLE_MS * 5)
    expect(changes).toEqual(["saving"])
  })
})
