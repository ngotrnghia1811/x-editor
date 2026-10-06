import { describe, expect, it } from "vitest"
import { readHostOpenFileMessage } from "../src/file-transfer/host-open-file-bridge"
import { decideOpenedFile, MAX_OPENED_FILES, openedFileNotice, parseOpenedFiles, rememberOpenedFile } from "../src/file-transfer/opened-files"
import { pdfAnswerNotice, readHostPdfAnswer } from "../src/print/host-print-bridge"
import { readContextMenuCommand, readSpellingState } from "../src/spelling/host-spelling-bridge"

// Unit 28D: the logic of the page for the files that the desktop app opens
// (D3), the answer of the PDF export (D4), and the spelling bridge (D2).

const keyA = "a".repeat(64)
const keyB = "b".repeat(64)
const hash1 = "1".repeat(64)
const hash2 = "2".repeat(64)

describe("opened files (unit 28D, D3)", () => {
  it("opens the document of before for the same path with the same content, while the document exists", () => {
    const map = rememberOpenedFile({}, { pathKey: keyA, contentHash: hash1 }, "doc-1", 10)
    expect(decideOpenedFile(map, { pathKey: keyA, contentHash: hash1 }, () => true)).toEqual({ kind: "reuse", id: "doc-1" })
  })

  it("makes a new document for a changed file, a deleted document, and a path seen for the first time", () => {
    const map = rememberOpenedFile({}, { pathKey: keyA, contentHash: hash1 }, "doc-1", 10)
    expect(decideOpenedFile(map, { pathKey: keyA, contentHash: hash2 }, () => true)).toEqual({ kind: "new" })
    expect(decideOpenedFile(map, { pathKey: keyA, contentHash: hash1 }, () => false)).toEqual({ kind: "new" })
    expect(decideOpenedFile(map, { pathKey: keyB, contentHash: hash1 }, () => true)).toEqual({ kind: "new" })
  })

  it("keeps the saved map across a parse, and drops a broken value or an entry with a key that is not a hash", () => {
    const map = rememberOpenedFile({}, { pathKey: keyA, contentHash: hash1 }, "doc-1", 10)
    expect(parseOpenedFiles(JSON.stringify(map))).toEqual(map)
    expect(parseOpenedFiles("{ broken")).toEqual({})
    expect(parseOpenedFiles(null)).toEqual({})
    expect(parseOpenedFiles(JSON.stringify({ "/home/me/notes.md": { id: "x", contentHash: hash1, openedAt: 1 } }))).toEqual({})
  })

  it("keeps at most MAX_OPENED_FILES entries, and drops the oldest first", () => {
    let map = {}
    for (let index = 0; index < MAX_OPENED_FILES + 3; index += 1) {
      map = rememberOpenedFile(map, { pathKey: index.toString(16).padStart(64, "0"), contentHash: hash1 }, `doc-${index}`, index)
    }
    const keys = Object.keys(map)
    expect(keys).toHaveLength(MAX_OPENED_FILES)
    expect(keys).not.toContain("0".repeat(64))
    expect(keys).toContain((MAX_OPENED_FILES + 2).toString(16).padStart(64, "0"))
  })

  it("shows the notice that the user chose for a new document", () => {
    expect(openedFileNotice("Plan.md", { kind: "new" })).toBe("Opened Plan.md as a new document. Changes stay in x-editor and do not change the file.")
    expect(openedFileNotice("Plan.md", { kind: "reuse", id: "x" })).toContain("Opened Plan.md again.")
  })

  it("accepts a message of the main process only with every field in its form", () => {
    const file = { name: "a.md", text: "# A", contentHash: hash1, pathKey: keyA }
    expect(readHostOpenFileMessage({ ok: true, file })).toEqual({ ok: true, file })
    expect(readHostOpenFileMessage({ ok: false, name: "a.txt", message: "no" })).toEqual({ ok: false, name: "a.txt", message: "no" })
    expect(readHostOpenFileMessage({ ok: true, file: { ...file, pathKey: "/home/me/a.md" } })).toBeNull()
    expect(readHostOpenFileMessage({ ok: true, file: { ...file, text: 3 } })).toBeNull()
    expect(readHostOpenFileMessage("x")).toBeNull()
  })
})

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
