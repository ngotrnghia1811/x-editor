import { describe, expect, it } from "vitest"
import { offlineStatusView } from "../src/offline/offline-status"

// Unit 24C, S1: the text of the offline line below the document list.
describe("offlineStatusView", () => {
  it("hides the line with no hub address, or with no document", () => {
    expect(offlineStatusView({ total: 4, available: 1, pending: 3, paused: false }, false).text).toBeNull()
    expect(offlineStatusView({ total: 0, available: 0, pending: 0, paused: false }, true).text).toBeNull()
  })

  it("counts the documents that this machine can show with no hub", () => {
    expect(offlineStatusView({ total: 200, available: 150, pending: 50, paused: false }, true)).toEqual({
      text: "150 of 200 documents available offline",
      detail: "Copying the other documents to this machine in the background.",
      state: "copying",
    })
    expect(offlineStatusView({ total: 200, available: 200, pending: 0, paused: false }, true)).toMatchObject({
      text: "All 200 documents available offline",
      state: "idle",
    })
    expect(offlineStatusView({ total: 1, available: 1, pending: 0, paused: false }, true).text).toBe("1 document available offline")
    expect(offlineStatusView({ total: 1, available: 0, pending: 1, paused: false }, true).text).toBe("0 of 1 document available offline")
  })

  it("says that copying pauses while the user types, only while a document waits", () => {
    expect(offlineStatusView({ total: 3, available: 1, pending: 2, paused: true }, true)).toMatchObject({
      state: "paused",
      detail: "Copying pauses while you type, and goes on after 3 seconds with no typing.",
    })
    expect(offlineStatusView({ total: 3, available: 3, pending: 0, paused: true }, true).state).toBe("idle")
  })
})
