import { describe, expect, it } from "vitest"
import { readConvertArgs, readOutcome, readWriteArgs } from "../src/main/opened-link/opened-messages"

// Unit 35B: the checks of each value that the page sends to the Opened
// service (`src/main/opened-link/opened-messages.ts`).

describe("opened messages (unit 35B)", () => {
  it("reads an id and a text, and refuses a bad id or a text over the cap", () => {
    expect(readWriteArgs("abc-1", "text")).toEqual({ id: "abc-1", text: "text" })
    expect(readWriteArgs("../x", "text")).toBeNull()
    expect(readWriteArgs("abc", 5)).toBeNull()
    expect(readWriteArgs("abc", "a".repeat(16 * 1024 * 1024 + 1))).toBeNull()
  })

  it("reads a drag with two different ids and a text", () => {
    expect(readConvertArgs("opened-1", "doc-1", "text")).toEqual({ openedId: "opened-1", documentId: "doc-1", text: "text" })
    expect(readConvertArgs("same", "same", "text")).toBeNull()
    expect(readConvertArgs("a", "../b", "text")).toBeNull()
    expect(readConvertArgs("a", "b", undefined)).toBeNull()
  })

  it("reads the three answers to a change", () => {
    expect(readOutcome({ outcome: "later" })).toEqual({ outcome: "later" })
    expect(readOutcome({ outcome: "failed", reason: "x".repeat(900) })).toEqual({ outcome: "failed", reason: "x".repeat(500) })
    expect(readOutcome({ outcome: "done", text: "after", before: "before" })).toEqual({ outcome: "done", text: "after", before: "before" })
  })

  it("refuses a done answer with no `before`, a bad type, or a text over the cap", () => {
    expect(readOutcome({ outcome: "done", text: "after" })).toBeNull()
    expect(readOutcome({ outcome: "done", before: "before" })).toBeNull()
    expect(readOutcome({ outcome: "done", text: 1, before: "b" })).toBeNull()
    expect(readOutcome({ outcome: "done", text: "a".repeat(16 * 1024 * 1024 + 1), before: "b" })).toBeNull()
    expect(readOutcome({ outcome: "failed" })).toBeNull()
    expect(readOutcome({ outcome: "other" })).toBeNull()
    expect(readOutcome(null)).toBeNull()
    expect(readOutcome("done")).toBeNull()
  })
})
