import type { ConnectionState } from "@x-editor/sync"
import { describe, expect, it } from "vitest"
import { describeConnectionStatus, focusTargetWhenRetryRepaints, formatElapsed, SHOW_ELAPSED_AFTER_MS } from "../src/collab/connection-status"

const ALL_STATES: ConnectionState[] = ["offline", "connecting", "connected", "synced", "error"]

describe("describeConnectionStatus (round 19, I4)", () => {
  it("keeps the state word the panel always showed, which scripts/verify-desktop.mjs reads", () => {
    expect(ALL_STATES.map((state) => describeConnectionStatus(state, 0).label)).toEqual([
      "Offline",
      "Connecting",
      "Connected",
      "Synced",
      "Error",
    ])
  })

  it("gives every state one explanation with no contraction and no word the plain-English rules ban", () => {
    for (const state of ALL_STATES) {
      for (const ms of [0, SHOW_ELAPSED_AFTER_MS]) {
        const { detail } = describeConnectionStatus(state, ms)
        expect(detail.length, `${state} has no explanation`).toBeGreaterThan(0)
        expect(detail).not.toMatch(/'|\b(should|would|may|might|could)\b/i)
      }
    }
  })

  it("shows no waiting time for the first 10 seconds of connecting, then shows it with the plainer explanation", () => {
    const early = describeConnectionStatus("connecting", SHOW_ELAPSED_AFTER_MS - 1)
    expect(early.elapsed).toBeNull()
    expect(early.detail).toBe("Your edits are saved on this machine and will sync when the hub answers.")

    const late = describeConnectionStatus("connecting", SHOW_ELAPSED_AFTER_MS)
    expect(late.elapsed).toBe("No answer for 10 seconds")
    expect(late.detail).toBe("The hub is not answering. Your edits are saved on this machine and will sync when it returns.")

    expect(describeConnectionStatus("connecting", 75_000).elapsed).toBe("No answer for 1 minute 15 seconds")
  })

  it("never shows a waiting time outside connecting", () => {
    for (const state of ALL_STATES.filter((candidate) => candidate !== "connecting")) {
      expect(describeConnectionStatus(state, 60_000).elapsed).toBeNull()
    }
  })

  it("shows Retry now only while connecting or after the hub closed the connection", () => {
    const withRetry = ALL_STATES.filter((state) => describeConnectionStatus(state, 0).showRetry)
    expect(withRetry).toEqual(["connecting", "error"])
  })
})

describe("formatElapsed", () => {
  it("names at most two units, largest first, with correct plurals", () => {
    expect(formatElapsed(1_000)).toBe("1 second")
    expect(formatElapsed(10_400)).toBe("10 seconds")
    expect(formatElapsed(60_000)).toBe("1 minute")
    expect(formatElapsed(61_000)).toBe("1 minute 1 second")
    expect(formatElapsed(125_000)).toBe("2 minutes 5 seconds")
    expect(formatElapsed(3_600_000)).toBe("1 hour")
    expect(formatElapsed(3_723_000)).toBe("1 hour 2 minutes")
  })

  it("treats a negative duration, for example after a clock change, as zero", () => {
    expect(formatElapsed(-5_000)).toBe("0 seconds")
  })
})

// Round 20, C1 item 3: after a successful "Retry now", the button hides
// while it holds focus. Focus must not go to BODY. Unit 26A: the button is
// in the modal Settings dialog, so the focus goes to Connect in the dialog.
describe("focusTargetWhenRetryRepaints", () => {
  it("sends focus to the Connect button when the focused Retry now button hides", () => {
    expect(focusTargetWhenRetryRepaints(true, false, true)).toBe("connect")
  })

  it("leaves focus alone when the button hides without focus", () => {
    expect(focusTargetWhenRetryRepaints(true, false, false)).toBeNull()
  })

  it("leaves focus alone while the button stays shown or stays hidden", () => {
    expect(focusTargetWhenRetryRepaints(true, true, true)).toBeNull()
    expect(focusTargetWhenRetryRepaints(false, false, false)).toBeNull()
    expect(focusTargetWhenRetryRepaints(false, true, false)).toBeNull()
  })
})
