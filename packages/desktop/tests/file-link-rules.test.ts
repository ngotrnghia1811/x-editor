import { describe, expect, it } from "vitest"
import {
  FILE_BAD_LINK_MESSAGE,
  FILE_NOT_A_FILE_MESSAGE,
  FILE_PROGRAM_MESSAGE,
  isAbsolutePathText,
  openRefusalFromDisk,
  openRefusalFromText,
} from "../src/main/images/file-link-rules"

// Unit 35A (Q-A 14.5, 11.7): the rules of a link to a dropped file and of
// "open it in the default app".
describe("absolute path text", () => {
  it("checks the form of an absolute path", () => {
    expect(isAbsolutePathText("/a/b.pdf")).toBe(true)
    expect(isAbsolutePathText("/a//b.pdf")).toBe(false)
    expect(isAbsolutePathText("/a/./b.pdf")).toBe(false)
    expect(isAbsolutePathText("/a/../b.pdf")).toBe(false)
    expect(isAbsolutePathText("/a/\u0000b")).toBe(false)
    expect(isAbsolutePathText("relative/a.pdf")).toBe(false)
    expect(isAbsolutePathText("/")).toBe(false)
    expect(isAbsolutePathText("")).toBe(false)
  })
})

describe("the refusal to open a program", () => {
  it("refuses a path that is not a text path", () => {
    expect(openRefusalFromText(42)).toBe(FILE_BAD_LINK_MESSAGE)
    expect(openRefusalFromText("a.pdf")).toBe(FILE_BAD_LINK_MESSAGE)
    expect(openRefusalFromText("/a/../etc/passwd")).toBe(FILE_BAD_LINK_MESSAGE)
  })

  it("refuses an app, a script, an installer, and a Windows program by extension", () => {
    for (const name of ["Tool.app", "run.command", "x.SH", "setup.pkg", "a.dmg", "x.exe", "x.bat", "x.workflow", "x.scpt", "x.jar", "x.AppImage", "x.desktop", "x.ps1", "x.lnk"]) {
      expect(openRefusalFromText(`/Users/me/${name}`), name).toBe(FILE_PROGRAM_MESSAGE)
    }
  })

  it("lets a document and an image pass the text check", () => {
    for (const name of ["report.pdf", "photo.png", "notes.txt", "sheet.xlsx", "noextension"]) {
      expect(openRefusalFromText(`/Users/me/${name}`), name).toBeNull()
    }
  })

  it("refuses a folder and a file that is not a regular file", () => {
    expect(openRefusalFromDisk("/a/b", { isFile: false, isDirectory: true, mode: 0o755 })).toBe(FILE_NOT_A_FILE_MESSAGE)
    expect(openRefusalFromDisk("/a/b", { isFile: false, isDirectory: false, mode: 0o644 })).toBe(FILE_NOT_A_FILE_MESSAGE)
  })

  it("refuses a link that points at a program, by the extension of the real path", () => {
    expect(openRefusalFromDisk("/Applications/Tool.app", { isFile: true, isDirectory: false, mode: 0o644 })).toBe(FILE_PROGRAM_MESSAGE)
  })

  it("refuses a file with an executable bit and an unknown extension, but not a document", () => {
    expect(openRefusalFromDisk("/a/tool", { isFile: true, isDirectory: false, mode: 0o755 })).toBe(FILE_PROGRAM_MESSAGE)
    expect(openRefusalFromDisk("/a/binary.xyz", { isFile: true, isDirectory: false, mode: 0o755 })).toBe(FILE_PROGRAM_MESSAGE)
    expect(openRefusalFromDisk("/a/report.pdf", { isFile: true, isDirectory: false, mode: 0o777 })).toBeNull()
    expect(openRefusalFromDisk("/a/report.pdf", { isFile: true, isDirectory: false, mode: 0o644 })).toBeNull()
  })
})
