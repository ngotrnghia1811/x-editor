import { describe, expect, it } from "vitest"
import { MAX_TEXT_BYTES, readIds, readLayout, readRevealTarget, readWriteText } from "../src/main/folder-link/folder-link-messages"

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
