import { describe, expect, it } from "vitest"
import {
  cleanName,
  fileBaseName,
  groupFolderName,
  isSafeRelativePath,
  MAX_NAME_LENGTH,
  numberedName,
  parentOf,
  pathKey,
  planFolder,
  type FolderLayout,
  type PathHolder,
} from "../src/main/folder-link/folder-plan"

// Unit 34C-1: the names and the places of the files of the linked folder
// (`src/main/folder-link/folder-plan.ts`, Q-A 9.5).

const free = (): PathHolder => "free"

function layout(documents: Array<[string, string, string | null, number]>, groups: Array<[string, string, number]> = []): FolderLayout {
  return {
    documents: documents.map(([id, title, groupId, createdAt]) => ({ id, title, groupId, createdAt })),
    groups: groups.map(([id, name, order]) => ({ id, name, order })),
  }
}

describe("file names (unit 34C-1)", () => {
  it("keeps a plain title and adds .md in the plan", () => {
    expect(fileBaseName("Meeting notes")).toBe("Meeting notes")
    expect(planFolder(layout([["a", "Meeting notes", null, 1]]), free).documents.get("a")).toBe("Meeting notes.md")
  })

  it("turns each character that a file name cannot hold into -", () => {
    expect(fileBaseName('a/b\\c:d*e?f"g<h>i|j')).toBe("a-b-c-d-e-f-g-h-i-j")
    expect(fileBaseName("tab\there\u0007bell")).toBe("tab-here-bell")
  })

  it("turns a leading dot into -, so the file never hides", () => {
    expect(fileBaseName(".env notes")).toBe("-env notes")
    expect(fileBaseName("...")).toBe("-")
  })

  it("trims spaces and uses Untitled for an empty title", () => {
    expect(fileBaseName("  Plan  ")).toBe("Plan")
    expect(fileBaseName("")).toBe("Untitled")
    expect(fileBaseName("   ")).toBe("Untitled")
    expect(groupFolderName(" ")).toBe("Group")
  })

  it("cuts a very long title", () => {
    const name = cleanName("x".repeat(500), "Untitled")
    expect(Array.from(name)).toHaveLength(MAX_NAME_LENGTH)
  })

  it("numbers a repeat name from 2", () => {
    expect(numberedName("Notes", 1)).toBe("Notes")
    expect(numberedName("Notes", 2)).toBe("Notes 2")
  })
})

describe("folder plan (unit 34C-1)", () => {
  it("puts ungrouped documents at the top and grouped ones in the group folder", () => {
    const plan = planFolder(layout([["a", "Top", null, 1], ["b", "Inside", "g1", 2]], [["g1", "Work", 0]]), free)
    expect(plan.groups.get("g1")).toBe("Work")
    expect(plan.documents.get("a")).toBe("Top.md")
    expect(plan.documents.get("b")).toBe("Work/Inside.md")
  })

  it("puts a document of an unknown group at the top", () => {
    const plan = planFolder(layout([["a", "Lost", "gone", 1]]), free)
    expect(plan.documents.get("a")).toBe("Lost.md")
  })

  it("gives a repeat title the next number, oldest first", () => {
    const plan = planFolder(layout([["b", "Notes", null, 20], ["a", "Notes", null, 10], ["c", "notes", null, 30]]), free)
    expect(plan.documents.get("a")).toBe("Notes.md")
    expect(plan.documents.get("b")).toBe("Notes 2.md")
    // WHY 3: macOS ignores the case of a name.
    expect(plan.documents.get("c")).toBe("notes 3.md")
  })

  it("gives the same names for the same documents in any order", () => {
    const one = planFolder(layout([["a", "Same", null, 5], ["b", "Same", null, 5]]), free)
    const two = planFolder(layout([["b", "Same", null, 5], ["a", "Same", null, 5]]), free)
    expect(two.documents).toEqual(one.documents)
    expect(one.documents.get("a")).toBe("Same.md")
  })

  it("never picks the name of a file of the user", () => {
    const holders = (relative: string): PathHolder => (pathKey(relative) === pathKey("Notes.md") ? "foreign" : "free")
    const plan = planFolder(layout([["a", "Notes", null, 1]]), holders)
    expect(plan.documents.get("a")).toBe("Notes 2.md")
  })

  it("keeps the name of a file that cannot move, and gives the next name to others", () => {
    const holders = (relative: string): PathHolder => (relative === "Notes.md" ? { owner: "old", fixed: true } : "free")
    const plan = planFolder(layout([["a", "Notes", null, 1]]), holders)
    expect(plan.documents.get("a")).toBe("Notes 2.md")
  })

  it("lets a document take a name that another file of the list leaves", () => {
    const holders = (relative: string): PathHolder => (relative === "Notes.md" ? { owner: "b", fixed: false } : "free")
    const plan = planFolder(layout([["a", "Notes", null, 1], ["b", "Renamed", null, 2]]), holders)
    expect(plan.documents.get("a")).toBe("Notes.md")
    expect(plan.documents.get("b")).toBe("Renamed.md")
  })

  it("numbers two groups with one name, by their order", () => {
    const plan = planFolder(layout([], [["g2", "Work", 1], ["g1", "Work", 0]]), free)
    expect(plan.groups.get("g1")).toBe("Work")
    expect(plan.groups.get("g2")).toBe("Work 2")
  })

  it("keeps a group folder name and a top file name apart", () => {
    const plan = planFolder(layout([["a", "Work", null, 1]], [["g1", "Work.md", 0]]), free)
    expect(plan.groups.get("g1")).toBe("Work.md")
    expect(plan.documents.get("a")).toBe("Work 2.md")
  })
})

describe("safe relative paths (unit 34C-1)", () => {
  it("takes a file at the top or in one folder", () => {
    expect(isSafeRelativePath("a.md")).toBe(true)
    expect(isSafeRelativePath("Work/a.md")).toBe(true)
  })

  it("refuses a path that leaves the folder or goes deeper", () => {
    for (const bad of ["", "/etc/passwd", "../a.md", "Work/../../a.md", "a/b/c.md", "./a.md", "Work\\a.md", "Work//a.md"]) {
      expect(isSafeRelativePath(bad), bad).toBe(false)
    }
  })

  it("gives the folder part of a path", () => {
    expect(parentOf("a.md")).toBe("")
    expect(parentOf("Work/a.md")).toBe("Work")
  })
})
