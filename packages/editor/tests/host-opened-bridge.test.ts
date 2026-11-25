import { describe, expect, it } from "vitest"
import {
  readFetchResult,
  readOpenedChanges,
  readOpenedEntryMessage,
  readOpenedList,
  readRevealAnswer,
  readWriteResult,
} from "../src/opened/host-opened-bridge"

// Unit 35B: the page trusts no value that crosses the bridge.

describe("host opened bridge readers (unit 35B)", () => {
  it("reads an opened entry message and refuses a wrong shape", () => {
    expect(readOpenedEntryMessage({ ok: true, id: "a", kind: "opened", name: "x.md", created: true })).toEqual({ ok: true, id: "a", kind: "opened", name: "x.md", created: true })
    expect(readOpenedEntryMessage({ ok: false, name: "x.md", message: "No." })).toEqual({ ok: false, name: "x.md", message: "No." })
    expect(readOpenedEntryMessage({ ok: true, id: "a", kind: "other", name: "x.md", created: true })).toBeNull()
    expect(readOpenedEntryMessage({ ok: true, id: "a", kind: "opened", name: "x.md" })).toBeNull()
    expect(readOpenedEntryMessage(null)).toBeNull()
    expect(readOpenedEntryMessage("text")).toBeNull()
  })

  it("never carries a path in a message that it reads", () => {
    const read = readOpenedEntryMessage({ ok: true, id: "a", kind: "opened", name: "x.md", created: false, path: "/Users/me/x.md" })
    expect(read).toEqual({ ok: true, id: "a", kind: "opened", name: "x.md", created: false })
  })

  it("reads the fetch result, and a bad answer is a refusal", () => {
    expect(readFetchResult({ ok: true, text: "# A\n" })).toEqual({ ok: true, text: "# A\n" })
    expect(readFetchResult({ ok: false, message: "The file is not there any more." })).toEqual({ ok: false, message: "The file is not there any more." })
    expect(readFetchResult(undefined)).toEqual({ ok: false, message: "x-editor cannot read the file." })
    expect(readFetchResult({ ok: true })).toEqual({ ok: false, message: "x-editor cannot read the file." })
  })

  it("reads a write result and turns an unknown word into failed", () => {
    for (const word of ["written", "same", "skipped", "waiting", "gone", "no-link", "failed"]) expect(readWriteResult(word)).toBe(word)
    expect(readWriteResult("fine")).toBe("failed")
    expect(readWriteResult(7)).toBe("failed")
  })

  it("reads a reveal answer", () => {
    expect(readRevealAnswer({ ok: true })).toEqual({ ok: true })
    expect(readRevealAnswer({ ok: false, message: "No." })).toEqual({ ok: false, message: "No." })
    expect(readRevealAnswer(null)).toEqual({ ok: false, message: "x-editor cannot show the file." })
  })

  it("reads the changes and leaves out a change of an unknown shape", () => {
    const good = { token: "t", kind: "edit", id: "a", entryKind: "linked", text: "x\n", base: null }
    expect(readOpenedChanges([good, { ...good, kind: "delete" }, { ...good, base: 5 }, 3])).toEqual([good])
    expect(readOpenedChanges("no")).toEqual([])
  })

  it("reads the list", () => {
    expect(readOpenedList("no")).toEqual([])
    expect(readOpenedList([{ id: "a", kind: "linked", name: "x.md", message: "m" }])).toEqual([{ id: "a", kind: "linked", name: "x.md", message: "m" }])
  })
})
