import { describe, expect, it } from "vitest"
import { fileLinkHref, fileLinkTitle, fileNameOfPath, filePathFromHref, isAbsolutePathText, isFileLinkTitle } from "../src/images/file-link"

// Unit 35A (Q-A 14.5, 14.6): the address of a link to a dropped file.
describe("file link href", () => {
  it("encodes spaces, brackets, and non-ASCII letters, and keeps the slashes", () => {
    expect(fileLinkHref("/Users/me/Downloads/report.pdf")).toBe("/Users/me/Downloads/report.pdf")
    expect(fileLinkHref("/Users/me/My Docs/plan (final).pdf")).toBe("/Users/me/My%20Docs/plan%20%28final%29.pdf")
    expect(fileLinkHref("/tmp/caf\u00e9.txt")).toBe("/tmp/caf%C3%A9.txt")
  })

  it("round-trips a path through the href", () => {
    for (const filePath of ["/a/b c/d (1).pdf", "/tmp/100%/x.pdf", "/tmp/a[1]/b#c.pdf", "/tmp/\u00fcber.txt", "/tmp/a'b.pdf"]) {
      const href = fileLinkHref(filePath)
      expect(href).not.toBeNull()
      expect(filePathFromHref(href)).toBe(filePath)
    }
  })

  it("gives null for a path that is not absolute", () => {
    expect(fileLinkHref("relative/file.pdf")).toBeNull()
    expect(fileLinkHref("/a/../b.pdf")).toBeNull()
    expect(fileLinkHref("/")).toBeNull()
  })

  it("reads only an address that starts with one slash as a file link", () => {
    for (const href of ["https://example.com/a.pdf", "//server/share/a.pdf", "images/a.png", "/a/%zz.pdf", "/a/%2e%2e/b.pdf", "mailto:a@b.c", "", 5, null]) {
      expect(filePathFromHref(href), String(href)).toBeNull()
    }
  })

  it("checks the form of an absolute path", () => {
    expect(isAbsolutePathText("/a/b.pdf")).toBe(true)
    expect(isAbsolutePathText("/a//b.pdf")).toBe(false)
    expect(isAbsolutePathText("/a/./b.pdf")).toBe(false)
    expect(isAbsolutePathText("/a/\u0000b")).toBe(false)
    expect(isAbsolutePathText("")).toBe(false)
  })

  it("takes the file name of a path", () => {
    expect(fileNameOfPath("/Users/me/report.pdf")).toBe("report.pdf")
  })
})

describe("the tooltip of a file link", () => {
  const hints = ["Cmd+click to open", "Ctrl+click to open"]
  it("shows the full path and then the hint, and knows its own tooltip", () => {
    const title = fileLinkTitle("/Users/me/report.pdf", hints[0] ?? "")
    expect(title).toBe("/Users/me/report.pdf\nCmd+click to open")
    expect(isFileLinkTitle(title, hints)).toBe(true)
    expect(isFileLinkTitle("/Users/me/report.pdf", hints)).toBe(false)
    expect(isFileLinkTitle("A title of mine", hints)).toBe(false)
    expect(isFileLinkTitle("/x\nAnother hint", hints)).toBe(false)
  })
})
