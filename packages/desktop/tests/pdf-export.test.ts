import { describe, expect, it } from "vitest"
import { countPdfPages, paperSizeForLocale, PDF_MARGIN_INCHES, pdfFileName } from "../src/main/pdf-export"

// Unit 28D, D4: the rules of "Export as PDF" (`src/main/pdf-export.ts`).

describe("paperSizeForLocale (unit 28D)", () => {
  it("gives Letter for the United States, Canada, and Mexico, and A4 elsewhere", () => {
    expect(paperSizeForLocale("en-US")).toBe("Letter")
    expect(paperSizeForLocale("fr_CA")).toBe("Letter")
    expect(paperSizeForLocale("es-MX")).toBe("Letter")
    expect(paperSizeForLocale("en-GB")).toBe("A4")
    expect(paperSizeForLocale("vi-VN")).toBe("A4")
    expect(paperSizeForLocale("zh-Hant-TW")).toBe("A4")
  })

  it("gives A4 for a locale with no region, and for no locale", () => {
    expect(paperSizeForLocale("en")).toBe("A4")
    expect(paperSizeForLocale("")).toBe("A4")
    expect(paperSizeForLocale(null)).toBe("A4")
  })
})

describe("pdfFileName (unit 28D)", () => {
  it("is the title with .pdf", () => {
    expect(pdfFileName("Trip plan")).toBe("Trip plan.pdf")
  })

  it("replaces the characters that a file name cannot hold, and drops a leading dot", () => {
    expect(pdfFileName('a/b\\c:d*e?f"g<h>i|j')).toBe("a b c d e f g h i j.pdf")
    expect(pdfFileName("../../etc/passwd")).toBe("etc passwd.pdf")
    expect(pdfFileName("line\nbreak\u0007")).toBe("line break.pdf")
  })

  it("gives Untitled.pdf for an empty title or a value that is not text, and cuts a long title", () => {
    expect(pdfFileName("   ")).toBe("Untitled.pdf")
    expect(pdfFileName(42)).toBe("Untitled.pdf")
    expect(pdfFileName("x".repeat(500))).toBe(`${"x".repeat(120)}.pdf`)
  })
})

describe("countPdfPages and the margin (unit 28D)", () => {
  it("counts the page objects, not the page tree", () => {
    const pdf = Buffer.from("%PDF-1.4\n1 0 obj << /Type /Pages /Count 2 >>\n2 0 obj << /Type /Page >>\n3 0 obj <</Type/Page/Parent 1 0 R>>\n")
    expect(countPdfPages(pdf)).toBe(2)
  })

  it("is 2 cm", () => {
    expect(PDF_MARGIN_INCHES * 2.54).toBeCloseTo(2, 6)
  })
})
