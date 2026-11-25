import { describe, expect, it } from "vitest"
import { pdfAnswerNotice, readHostPdfAnswer } from "../src/print/host-print-bridge"
import { readContextMenuCommand, readSpellingState } from "../src/spelling/host-spelling-bridge"

// Unit 28D: the answer of the PDF export (D4) and the spelling bridge (D2).
// Unit 35B: the logic of the files that the desktop app opens moved to the
// Opened section (`opened-state.test.ts`, `host-opened-bridge.test.ts`).

describe("the PDF answer (unit 28D, D4)", () => {
  it("names the saved file, the pages, and the paper, and says nothing after a cancel", () => {
    const saved = readHostPdfAnswer({ ok: true, fileName: "Plan.pdf", bytes: 1000, pages: 3, milliseconds: 40, paper: "A4" })
    expect(pdfAnswerNotice(saved)).toBe("Saved Plan.pdf (3 pages, A4).")
    expect(pdfAnswerNotice(readHostPdfAnswer({ ok: false, canceled: true }))).toBeNull()
    expect(pdfAnswerNotice(readHostPdfAnswer({ ok: false, canceled: false, message: "The PDF export failed. disk full" }))).toBe("The PDF export failed. disk full")
    expect(pdfAnswerNotice(readHostPdfAnswer(null))).toBe("The PDF export failed for an unknown reason.")
  })
})

describe("the spelling bridge (unit 28D, D2)", () => {
  it("reads a state, and refuses a value with no enabled flag", () => {
    expect(readSpellingState({ enabled: false, language: "de-DE", languages: ["de-DE", 4], active: ["de-DE"], platform: "linux" })).toEqual({
      enabled: false,
      language: "de-DE",
      languages: ["de-DE"],
      active: ["de-DE"],
      platform: "linux",
    })
    expect(readSpellingState({ language: "x" })).toBeNull()
  })

  it("reads the two commands of the right-click menu, and nothing else", () => {
    expect(readContextMenuCommand({ kind: "paste-plain-text" })).toEqual({ kind: "paste-plain-text" })
    expect(readContextMenuCommand({ kind: "open-document-link", id: "abc-1" })).toEqual({ kind: "open-document-link", id: "abc-1" })
    expect(readContextMenuCommand({ kind: "open-document-link", id: "../x" })).toBeNull()
    expect(readContextMenuCommand({ kind: "delete-everything" })).toBeNull()
  })
})
