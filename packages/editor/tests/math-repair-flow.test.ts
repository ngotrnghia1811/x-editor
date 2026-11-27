import { describe, expect, it } from "vitest"
import { doneText, FOUND_HELP, foundText, NONE_TEXT, repairingText, scanningText, skippedText } from "../src/markdown/math-repair-dialog"
import { repairEscapedMathDocuments, scanEscapedMath, type MathRepairSteps } from "../src/markdown/math-repair-flow"

// Unit 38E (Q-A 34.2): the steps of the command "Repair escaped math" with
// fakes. The tests need no DOM and no Yjs. The browser rows of
// `scripts/verify-text-math-browser.mjs` run the real wiring.

interface FakeDocument {
  readonly id: string
  readonly title: string
  // The number of runs that the fake finds. A string makes the step throw. Null means "cannot be read".
  runs: number | null | "throw"
}

function fakeSteps(documents: FakeDocument[]): MathRepairSteps & { readonly counted: string[]; readonly repaired: string[] } {
  const counted: string[] = []
  const repaired: string[] = []
  const read = (id: string): number | null => {
    const found = documents.find((entry) => entry.id === id)
    if (!found) throw new Error(`no document ${id}`)
    if (found.runs === "throw") throw new Error(`cannot read ${id}`)
    return found.runs
  }
  return {
    counted,
    repaired,
    listDocuments: () => documents.map(({ id, title }) => ({ id, title })),
    countDocument: async (id) => {
      counted.push(id)
      return read(id)
    },
    repairDocument: async (id) => {
      repaired.push(id)
      const count = read(id)
      // A repaired document has no run left, so a second repair finds none.
      const found = documents.find((entry) => entry.id === id)
      if (found && typeof found.runs === "number") found.runs = 0
      return count
    },
  }
}

describe("scanEscapedMath", () => {
  it("counts the runs of each document and lists only the documents with runs", async () => {
    const steps = fakeSteps([
      { id: "a", title: "O Loop", runs: 17 },
      { id: "b", title: "Plain note", runs: 0 },
      { id: "c", title: "O Comp", runs: 14 },
    ])
    const scan = await scanEscapedMath(steps)
    expect(scan.runs).toBe(31)
    expect(scan.documents).toEqual([
      { id: "a", title: "O Loop", runs: 17 },
      { id: "c", title: "O Comp", runs: 14 },
    ])
    expect(scan.skipped).toBe(0)
    expect(scan.cancelled).toBe(false)
  })

  it("changes nothing: the scan never calls repairDocument", async () => {
    const steps = fakeSteps([{ id: "a", title: "A", runs: 3 }])
    await scanEscapedMath(steps)
    expect(steps.repaired).toEqual([])
    expect(steps.counted).toEqual(["a"])
  })

  it("finds nothing in a list with no run", async () => {
    const scan = await scanEscapedMath(fakeSteps([{ id: "a", title: "A", runs: 0 }]))
    expect(scan.runs).toBe(0)
    expect(scan.documents).toEqual([])
  })

  it("finds nothing in an empty list", async () => {
    const scan = await scanEscapedMath(fakeSteps([]))
    expect(scan).toEqual({ documents: [], runs: 0, skipped: 0, cancelled: false })
  })

  it("skips a document that cannot be read (null) and counts it", async () => {
    const scan = await scanEscapedMath(
      fakeSteps([
        { id: "a", title: "Deleted on the hub", runs: null },
        { id: "b", title: "B", runs: 2 },
      ]),
    )
    expect(scan.skipped).toBe(1)
    expect(scan.runs).toBe(2)
  })

  it("skips a document that throws, reports the error, and goes on", async () => {
    const errors: string[] = []
    const scan = await scanEscapedMath(
      fakeSteps([
        { id: "a", title: "A", runs: "throw" },
        { id: "b", title: "B", runs: 4 },
      ]),
      { onError: (id) => errors.push(id) },
    )
    expect(errors).toEqual(["a"])
    expect(scan.skipped).toBe(1)
    expect(scan.documents).toEqual([{ id: "b", title: "B", runs: 4 }])
  })

  it("stops before the next document after a cancel", async () => {
    const steps = fakeSteps([
      { id: "a", title: "A", runs: 1 },
      { id: "b", title: "B", runs: 1 },
      { id: "c", title: "C", runs: 1 },
    ])
    let cancelled = false
    const scan = await scanEscapedMath(
      {
        ...steps,
        countDocument: async (id) => {
          const count = await steps.countDocument(id)
          if (id === "a") cancelled = true
          return count
        },
      },
      { isCancelled: () => cancelled },
    )
    expect(scan.cancelled).toBe(true)
    expect(steps.counted).toEqual(["a"])
  })

  it("reports the progress from 0 to the total", async () => {
    const seen: string[] = []
    await scanEscapedMath(
      fakeSteps([
        { id: "a", title: "A", runs: 0 },
        { id: "b", title: "B", runs: 0 },
      ]),
      { onProgress: (done, total) => seen.push(`${done}/${total}`) },
    )
    expect(seen).toEqual(["0/2", "1/2", "2/2"])
  })
})

describe("repairEscapedMathDocuments", () => {
  it("repairs only the documents of the scan, one call each", async () => {
    const steps = fakeSteps([
      { id: "a", title: "A", runs: 17 },
      { id: "b", title: "B", runs: 0 },
      { id: "c", title: "C", runs: 14 },
    ])
    const scan = await scanEscapedMath(steps)
    const result = await repairEscapedMathDocuments(steps, scan)
    expect(steps.repaired).toEqual(["a", "c"])
    expect(result).toEqual({ documents: 2, runs: 31, skipped: 0 })
  })

  it("reads each document again and never trusts the count of the scan", async () => {
    const documents: FakeDocument[] = [{ id: "a", title: "A", runs: 5 }]
    const steps = fakeSteps(documents)
    const scan = await scanEscapedMath(steps)
    // The user edits the document between the scan and the click on Repair.
    const found = documents[0]
    if (!found) throw new Error("fixture")
    found.runs = 2
    const result = await repairEscapedMathDocuments(steps, scan)
    expect(result.runs).toBe(2)
  })

  it("counts a document with no run left as not repaired", async () => {
    const documents: FakeDocument[] = [{ id: "a", title: "A", runs: 3 }]
    const steps = fakeSteps(documents)
    const scan = await scanEscapedMath(steps)
    const found = documents[0]
    if (!found) throw new Error("fixture")
    found.runs = 0
    expect(await repairEscapedMathDocuments(steps, scan)).toEqual({ documents: 0, runs: 0, skipped: 0 })
  })

  it("skips a deleted document (null) and a throwing one, and repairs the others", async () => {
    const errors: string[] = []
    const documents: FakeDocument[] = [
      { id: "a", title: "A", runs: 1 },
      { id: "b", title: "B", runs: 1 },
      { id: "c", title: "C", runs: 1 },
    ]
    const steps = fakeSteps(documents)
    const scan = await scanEscapedMath(steps)
    // The hub deletes b and the read of c fails before the repair.
    const b = documents[1]
    const c = documents[2]
    if (!b || !c) throw new Error("fixture")
    b.runs = null
    c.runs = "throw"
    const result = await repairEscapedMathDocuments(steps, scan, { onError: (id) => errors.push(id) })
    expect(result).toEqual({ documents: 1, runs: 1, skipped: 2 })
    expect(errors).toEqual(["c"])
  })

  it("a second repair after the first finds nothing", async () => {
    const steps = fakeSteps([{ id: "a", title: "A", runs: 4 }])
    const first = await scanEscapedMath(steps)
    await repairEscapedMathDocuments(steps, first)
    const second = await scanEscapedMath(steps)
    expect(second.runs).toBe(0)
  })
})

describe("the texts of the dialog", () => {
  it("says what the scan found, with the plural forms", () => {
    expect(foundText({ runs: 31, documents: [{ id: "a", title: "A", runs: 17 }, { id: "c", title: "C", runs: 14 }] })).toBe("Found 31 math runs in 2 documents.")
    expect(foundText({ runs: 1, documents: [{ id: "a", title: "A", runs: 1 }] })).toBe("Found 1 math run in 1 document.")
  })

  it("says that nothing was found", () => {
    expect(NONE_TEXT).toBe("No escaped math found.")
  })

  it("tells that the hub saves the old text as a version first", () => {
    expect(FOUND_HELP).toContain("The hub saves the old text as a version first.")
  })

  it("says the progress of the scan and of the repair", () => {
    expect(scanningText(1, 2)).toBe("Looking for escaped math. 1 of 2 documents read.")
    expect(repairingText(0, 1)).toBe("Repairing. 0 of 1 document done.")
  })

  it("says the result and the skipped documents", () => {
    expect(doneText({ documents: 2, runs: 31, skipped: 0 })).toBe("Repaired 31 math runs in 2 documents.")
    expect(skippedText(0)).toBe("")
    expect(skippedText(1)).toBe("Skipped 1 document. It stays as it is. The hub must answer and save a version first.")
    expect(skippedText(2)).toBe("Skipped 2 documents. They stay as they are. The hub must answer and save a version first.")
  })
})
