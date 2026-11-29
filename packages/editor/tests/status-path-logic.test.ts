import { describe, expect, it } from "vitest"
import { copiedMessage, relativeStatusPath, resolveStatusPath, splitStatusPath } from "../src/word-count/status-path-logic"

describe("relativeStatusPath (the iPad and the browser, Unit 38J)", () => {
  it("joins the group folder and the file name", () => {
    expect(relativeStatusPath("BlogPost-OComp", "BLOGPOST")).toBe("BLOGPOST/BlogPost-OComp.md")
  })

  it("has only the file name for a document with no group", () => {
    expect(relativeStatusPath("Notes", null)).toBe("Notes.md")
  })

  it("uses the name rule of the desktop app", () => {
    expect(relativeStatusPath("a/b: c?", "Work/Home")).toBe("Work-Home/a-b- c-.md")
    expect(relativeStatusPath(".hidden", null)).toBe("-hidden.md")
    expect(relativeStatusPath("  spaced  ", null)).toBe("spaced.md")
  })

  it("falls back to Untitled and Group", () => {
    expect(relativeStatusPath("", null)).toBe("Untitled.md")
    expect(relativeStatusPath("   ", "  ")).toBe("Group/Untitled.md")
  })

  it("cuts a long title to 120 characters, as the desktop app does", () => {
    const path = relativeStatusPath("x".repeat(300), null)
    expect(Array.from(path).length).toBe(120 + ".md".length)
  })

  it("renames a group with the reserved name of the dropped images", () => {
    expect(relativeStatusPath("Notes", "images")).toBe("images 2/Notes.md")
    expect(relativeStatusPath("Notes", "Images")).toBe("Images 2/Notes.md")
  })
})

describe("resolveStatusPath (the path for each platform, Unit 38J)", () => {
  const known = { title: "Plan", groupName: "Work" }

  it("shows the real path in the desktop app and ignores the title", () => {
    expect(resolveStatusPath({ onDesktop: true, hostPath: "/Users/me/Documents/x-editor/Work/Plan.md", ...known })).toBe("/Users/me/Documents/x-editor/Work/Plan.md")
  })

  it("shows nothing in the desktop app when the main process knows no path", () => {
    expect(resolveStatusPath({ onDesktop: true, hostPath: null, ...known })).toBeNull()
    expect(resolveStatusPath({ onDesktop: true, hostPath: "", ...known })).toBeNull()
  })

  it("builds the relative path in a browser tab and on the iPad", () => {
    expect(resolveStatusPath({ onDesktop: false, hostPath: null, ...known })).toBe("Work/Plan.md")
    expect(resolveStatusPath({ onDesktop: false, hostPath: null, title: "Plan", groupName: null })).toBe("Plan.md")
  })

  it("shows nothing for a document that the index does not know", () => {
    expect(resolveStatusPath({ onDesktop: false, hostPath: null, title: null, groupName: null })).toBeNull()
  })
})

describe("splitStatusPath (the middle ellipsis, Unit 38J)", () => {
  it("keeps the last slash and the file name in the tail", () => {
    expect(splitStatusPath("/Users/me/Documents/x-editor/BLOGPOST/BlogPost.md")).toEqual({
      head: "/Users/me/Documents/x-editor/BLOGPOST",
      tail: "/BlogPost.md",
    })
  })

  it("splits a relative path with one folder", () => {
    expect(splitStatusPath("BLOGPOST/BlogPost.md")).toEqual({ head: "BLOGPOST", tail: "/BlogPost.md" })
  })

  it("has an empty head for a bare file name", () => {
    expect(splitStatusPath("Notes.md")).toEqual({ head: "", tail: "Notes.md" })
  })

  it("has an empty head for a file at the root", () => {
    expect(splitStatusPath("/Notes.md")).toEqual({ head: "", tail: "/Notes.md" })
  })

  it("keeps a backslash in a name, because a file name on macOS or Linux can hold one", () => {
    expect(splitStatusPath("/tmp/a\\b.md")).toEqual({ head: "/tmp", tail: "/a\\b.md" })
  })

  it("joins back to the path", () => {
    for (const path of ["/a/b/c.md", "a/b.md", "c.md", "/c.md", "/a//b.md"]) {
      const parts = splitStatusPath(path)
      expect(parts.head + parts.tail).toBe(path)
    }
  })
})

describe("copiedMessage", () => {
  it("names the result of the copy", () => {
    expect(copiedMessage(true)).toBe("Path copied")
    expect(copiedMessage(false)).toBe("The path was not copied")
  })
})
