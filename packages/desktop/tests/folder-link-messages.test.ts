import { describe, expect, it } from "vitest"
import { isChangeToken, MAX_TEXT_BYTES, readChangeDone, readIds, readLayout, readRevealTarget, readWriteText } from "../src/main/folder-link/folder-link-messages"

// Unit 34C-1: the checks of each value that the page sends to the linked
// folder (`src/main/folder-link/folder-link-messages.ts`).

describe("folder link messages (unit 34C-1)", () => {
  it("takes a valid layout", () => {
    const layout = { documents: [{ id: "a1", title: "T", groupId: null, createdAt: 1 }], groups: [{ id: "g1", name: "Work", order: 0 }] }
    expect(readLayout(layout)).toEqual(layout)
  })

  it("refuses a layout with a bad id, a bad field, or no lists", () => {
    expect(readLayout(null)).toBeNull()
    expect(readLayout({ documents: [], groups: "x" })).toBeNull()
    expect(readLayout({ documents: [{ id: "../a", title: "T", groupId: null, createdAt: 1 }], groups: [] })).toBeNull()
    expect(readLayout({ documents: [{ id: "a", title: 5, groupId: null, createdAt: 1 }], groups: [] })).toBeNull()
    expect(readLayout({ documents: [{ id: "a", title: "T", groupId: null, createdAt: Number.NaN }], groups: [] })).toBeNull()
  })

  it("takes a text up to the cap and refuses a bigger one", () => {
    expect(readWriteText("# hi\n")).toBe("# hi\n")
    expect(readWriteText(5)).toBeNull()
    expect(readWriteText("x".repeat(MAX_TEXT_BYTES + 1))).toBeNull()
  })

  it("takes a list of ids only", () => {
    expect(readIds(["a", "b"])).toEqual(["a", "b"])
    expect(readIds(["a", "/etc"])).toBeNull()
    expect(readIds("a")).toBeNull()
  })

  it("takes a reveal target of a document, a group, or the folder", () => {
    expect(readRevealTarget({ kind: "document", id: "a" })).toEqual({ kind: "document", id: "a" })
    expect(readRevealTarget({ kind: "root" })).toEqual({ kind: "root" })
    expect(readRevealTarget({ kind: "file", path: "/etc/passwd" })).toBeNull()
  })
})

// Unit 34C-2: the answer of the page to one Finder change.
describe("folder change messages (unit 34C-2)", () => {
  it("takes only a token as randomUUID makes it", () => {
    expect(isChangeToken("3bea491f-9470-4b9a-8cab-59d41e561cbd")).toBe(true)
    expect(isChangeToken("../../etc")).toBe(false)
    expect(isChangeToken(42)).toBe(false)
  })

  it("reads the three outcomes", () => {
    expect(readChangeDone({ outcome: "later" })).toEqual({ outcome: "later" })
    expect(readChangeDone({ outcome: "done" })).toEqual({ outcome: "done" })
    expect(readChangeDone({ outcome: "done", id: "a1", text: "merged\n" })).toEqual({ outcome: "done", id: "a1", text: "merged\n" })
    expect(readChangeDone({ outcome: "failed", reason: "x".repeat(900) })).toEqual({ outcome: "failed", reason: "x".repeat(500) })
  })

  it("refuses a bad answer", () => {
    expect(readChangeDone(null)).toBeNull()
    expect(readChangeDone({ outcome: "maybe" })).toBeNull()
    expect(readChangeDone({ outcome: "failed" })).toBeNull()
    expect(readChangeDone({ outcome: "done", id: "../x" })).toBeNull()
    expect(readChangeDone({ outcome: "done", text: 7 })).toBeNull()
    expect(readChangeDone({ outcome: "done", text: "x".repeat(MAX_TEXT_BYTES + 1) })).toBeNull()
  })
})
