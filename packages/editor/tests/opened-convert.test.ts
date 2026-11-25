import { describe, expect, it } from "vitest"
import { CONVERT_REFUSED, convertOpenedEntry, type ConvertDependencies, type RoomCopy } from "../src/opened/opened-convert"

// Unit 35B: the drag of an Opened row into a group, with fake effects. The
// test checks the ORDER of the steps and what each failure leaves behind.

function harness(extra: Partial<ConvertDependencies> = {}) {
  const calls: string[] = []
  const copy: RoomCopy = { state: new Uint8Array([1, 2, 3]), text: "# Report\n" }
  const deps: ConvertDependencies = {
    nameOf: (id) => (id === "row-1" ? "report.md" : null),
    hasGroup: (id) => id === "group-1",
    newId: () => "doc-1",
    flushOpen: async (id) => void calls.push(`flush ${id}`),
    readRoom: async (id) => {
      calls.push(`read ${id}`)
      return copy
    },
    seedRoom: async (id) => void calls.push(`seed ${id}`),
    moveLink: async (openedId, documentId, text) => {
      calls.push(`move ${openedId} -> ${documentId} (${text.length} chars)`)
      return true
    },
    discardRoom: async (id) => void calls.push(`discard ${id}`),
    addToIndex: (id, title, groupId) => void calls.push(`index ${id} "${title}" in ${groupId ?? "ungrouped"}`),
    openDocument: async (id) => void calls.push(`open ${id}`),
    clearOldRoom: async (id) => void calls.push(`clear ${id}`),
    titleOfFile: (name) => name.replace(/\.md$/, ""),
    log: (message) => calls.push(`log ${message}`),
    ...extra,
  }
  return { deps, calls }
}

describe("convert of an Opened row (unit 35B)", () => {
  it("runs the steps in the safe order for a group", async () => {
    const { deps, calls } = harness()
    const result = await convertOpenedEntry("row-1", { kind: "group", groupId: "group-1" }, deps)
    expect(result).toEqual({ ok: true, documentId: "doc-1" })
    expect(calls).toEqual([
      "flush row-1",
      "read row-1",
      "seed doc-1",
      "move row-1 -> doc-1 (9 chars)",
      'index doc-1 "report" in group-1',
      "open doc-1",
      "clear row-1",
    ])
  })

  it("puts the document in no group for a drop on Ungrouped", async () => {
    const { deps, calls } = harness()
    await convertOpenedEntry("row-1", { kind: "ungrouped" }, deps)
    expect(calls).toContain('index doc-1 "report" in ungrouped')
  })

  it("refuses a row that the main process does not list, and changes nothing", async () => {
    const { deps, calls } = harness()
    const result = await convertOpenedEntry("row-9", { kind: "ungrouped" }, deps)
    expect(result.ok).toBe(false)
    expect(calls).toEqual([])
  })

  it("refuses a group that is gone, and changes nothing", async () => {
    const { deps, calls } = harness()
    const result = await convertOpenedEntry("row-1", { kind: "group", groupId: "group-9" }, deps)
    expect(result).toEqual({ ok: false, message: "The group is not in x-editor any more." })
    expect(calls).toEqual([])
  })

  it("keeps the row when the room cannot be read", async () => {
    const { deps, calls } = harness({ readRoom: async () => null })
    const result = await convertOpenedEntry("row-1", { kind: "ungrouped" }, deps)
    expect(result.ok).toBe(false)
    expect(calls).toEqual(["flush row-1"])
  })

  it("keeps the row when the new room does not seed, and never moves the link", async () => {
    const { deps, calls } = harness({
      seedRoom: async () => {
        throw new Error("The local copy is full.")
      },
    })
    const result = await convertOpenedEntry("row-1", { kind: "ungrouped" }, deps)
    expect(result).toEqual({ ok: false, message: "x-editor could not make the document. The row stays in the Opened section. The local copy is full." })
    expect(calls.some((call) => call.startsWith("move"))).toBe(false)
    expect(calls.some((call) => call.startsWith("clear"))).toBe(false)
  })

  it("discards the new room and keeps the row when the main process refuses the link", async () => {
    const { deps, calls } = harness({ moveLink: async () => false })
    const result = await convertOpenedEntry("row-1", { kind: "group", groupId: "group-1" }, deps)
    expect(result).toEqual({ ok: false, message: CONVERT_REFUSED })
    expect(calls).toContain("discard doc-1")
    expect(calls.some((call) => call.startsWith("index"))).toBe(false)
    expect(calls.some((call) => call.startsWith("clear"))).toBe(false)
  })

  it("treats a link call that throws as a refusal", async () => {
    const { deps, calls } = harness({
      moveLink: async () => {
        throw new Error("The window closed.")
      },
    })
    const result = await convertOpenedEntry("row-1", { kind: "ungrouped" }, deps)
    expect(result).toEqual({ ok: false, message: CONVERT_REFUSED })
    expect(calls).toContain("discard doc-1")
  })

  it("never clears the old room when the new document did not open", async () => {
    const { deps, calls } = harness({
      openDocument: async () => {
        throw new Error("The editor did not start.")
      },
    })
    const result = await convertOpenedEntry("row-1", { kind: "ungrouped" }, deps)
    expect(result).toEqual({ ok: false, message: "x-editor made the document, but it did not open. The editor did not start." })
    expect(calls.some((call) => call.startsWith("clear"))).toBe(false)
  })
})
