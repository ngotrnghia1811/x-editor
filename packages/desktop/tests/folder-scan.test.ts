import { describe, expect, it } from "vitest"
import type { FolderRecord, GroupRecord } from "../src/main/folder-link/folder-link-store"
import {
  DELETE_CONFIRM_MS,
  deleteConfirmed,
  documentsOfMissingGroups,
  isGroupFolderName,
  isMarkdownName,
  MAX_NEW_FILE_BYTES,
  readMarkdownBytes,
  renamedTitle,
  scanFolder,
  titleFromFileName,
  type DiskFile,
  type DiskListing,
} from "../src/main/folder-link/folder-scan"

// Unit 34C-2: the pure rules of the Finder direction
// (`src/main/folder-link/folder-scan.ts`).

function record(id: string, filePath: string, ino: number, extra: Partial<FolderRecord> = {}): FolderRecord {
  return { id, path: filePath, ino, size: 10, mtimeMs: 1000, hash: `hash-${id}`, ...extra }
}

function file(filePath: string, ino: number, size = 10, mtimeMs = 1000): DiskFile {
  return { path: filePath, ino, size, mtimeMs }
}

function disk(files: DiskFile[], folders: Array<[string, number]> = []): DiskListing {
  return { files, folders: folders.map(([folderPath, ino]) => ({ path: folderPath, ino })) }
}

describe("folder scan names (unit 34C-2)", () => {
  it("reads only visible .md names", () => {
    expect(isMarkdownName("Notes.md")).toBe(true)
    expect(isMarkdownName("Notes.MD")).toBe(true)
    expect(isMarkdownName(".hidden.md")).toBe(false)
    expect(isMarkdownName(".x-editor-write-1.tmp")).toBe(false)
    expect(isMarkdownName("picture.png")).toBe(false)
    expect(isMarkdownName("notes.markdown")).toBe(false)
    expect(isMarkdownName(".md")).toBe(false)
  })

  it("takes a folder as a group only when it is not hidden", () => {
    expect(isGroupFolderName("Work")).toBe(true)
    expect(isGroupFolderName(".git")).toBe(false)
  })

  it("makes the title from the file name without .md (Q-A 12.6 e)", () => {
    expect(titleFromFileName("Work/Plan for May.md")).toBe("Plan for May")
    expect(titleFromFileName("Top.md")).toBe("Top")
    // A decomposed name from the disk becomes one NFC title.
    expect(titleFromFileName("Cafe\u0301.md")).toBe("Caf\u00e9")
  })

  it("sets a title only when the name part changed", () => {
    expect(renamedTitle("Notes 2.md", "Work/Notes 2.md")).toBeNull()
    expect(renamedTitle("Notes 2.md", "Shopping.md")).toBe("Shopping")
    expect(renamedTitle("Work/Old.md", "Home/New.md")).toBe("New")
  })
})

describe("folder scan diff (unit 34C-2)", () => {
  it("gives nothing when the disk equals the hidden list (own writes)", () => {
    const documents = [record("a", "Alpha.md", 11), record("b", "Work/Beta.md", 12)]
    const groups: GroupRecord[] = [{ id: "g", path: "Work", ino: 50 }]
    const findings = scanFolder(documents, groups, disk([file("Alpha.md", 11), file("Work/Beta.md", 12)], [["Work", 50]]))
    expect(findings).toEqual([])
  })

  it("checks a file whose stats differ from the record", () => {
    const findings = scanFolder([record("a", "Alpha.md", 11)], [], disk([file("Alpha.md", 11, 22, 2000)]))
    expect(findings).toEqual([{ kind: "check", id: "a", file: file("Alpha.md", 11, 22, 2000) }])
  })

  it("keeps a document at its path after a save that gave the file a new number", () => {
    const findings = scanFolder([record("a", "Alpha.md", 11)], [], disk([file("Alpha.md", 99, 22, 2000)]))
    expect(findings).toEqual([{ kind: "check", id: "a", file: file("Alpha.md", 99, 22, 2000) }])
  })

  it("checks a skipped file again also with equal stats (Q-A 12.6 c)", () => {
    const findings = scanFolder([record("a", "Alpha.md", 11, { skipped: "changed" })], [], disk([file("Alpha.md", 11)]))
    expect(findings).toEqual([{ kind: "check", id: "a", file: file("Alpha.md", 11) }])
  })

  it("follows a rename by the file number and sets the new title", () => {
    const findings = scanFolder([record("a", "Alpha.md", 11)], [], disk([file("Shopping.md", 11)]))
    expect(findings).toEqual([{ kind: "rename", id: "a", file: file("Shopping.md", 11), title: "Shopping", folderChanged: false }])
  })

  it("follows a move to another folder and keeps the title", () => {
    const findings = scanFolder([record("a", "Notes 2.md", 11)], [{ id: "g", path: "Work", ino: 50 }], disk([file("Work/Notes 2.md", 11)], [["Work", 50]]))
    expect(findings).toEqual([{ kind: "rename", id: "a", file: file("Work/Notes 2.md", 11), title: null, folderChanged: true }])
  })

  it("gives a missing file, and adds a new file with another number", () => {
    const findings = scanFolder([record("a", "Alpha.md", 11)], [], disk([file("Other.md", 77)]))
    expect(findings).toEqual([
      { kind: "missing", id: "a" },
      { kind: "add", file: file("Other.md", 77), title: "Other" },
    ])
  })

  it("does not match a number that the place of another record claims", () => {
    // Record b sits at its path. Record a lost its file, and the number of a
    // now belongs to the file of b (the disk reused the number).
    const findings = scanFolder([record("a", "Alpha.md", 11), record("b", "Beta.md", 12)], [], disk([file("Beta.md", 11)]))
    expect(findings).toEqual([
      { kind: "check", id: "b", file: file("Beta.md", 11) },
      { kind: "missing", id: "a" },
    ])
  })

  it("adds a new file in a known group folder", () => {
    const findings = scanFolder([], [{ id: "g", path: "Work", ino: 50 }], disk([file("Work/Plan.md", 30)], [["Work", 50]]))
    expect(findings).toEqual([{ kind: "add", file: file("Work/Plan.md", 30), title: "Plan" }])
  })

  it("gives a new folder as a new group, before the files", () => {
    const findings = scanFolder([], [], disk([file("Home/List.md", 31)], [["Home", 60]]))
    expect(findings).toEqual([
      { kind: "group-new", path: "Home", ino: 60 },
      { kind: "add", file: file("Home/List.md", 31), title: "List" },
    ])
  })

  it("follows a folder rename by the folder number", () => {
    const documents = [record("a", "Work/Alpha.md", 11)]
    const findings = scanFolder(documents, [{ id: "g", path: "Work", ino: 50 }], disk([file("Job/Alpha.md", 11)], [["Job", 50]]))
    expect(findings[0]).toEqual({ kind: "group-rename", id: "g", path: "Job", ino: 50 })
  })

  it("gives a missing group when the folder is gone", () => {
    const findings = scanFolder([record("a", "Work/Alpha.md", 11)], [{ id: "g", path: "Work", ino: 50 }], disk([]))
    expect(findings).toEqual([
      { kind: "group-missing", id: "g" },
      { kind: "missing", id: "a" },
    ])
  })

  it("learns the folder number of a 34C-1 group record", () => {
    const findings = scanFolder([], [{ id: "g", path: "Work" }], disk([], [["Work", 50]]))
    expect(findings).toEqual([{ kind: "group-ino", id: "g", ino: 50 }])
  })

  it("gives no action for a document that left the index", () => {
    const findings = scanFolder([record("a", "Alpha.md", 11, { removed: true })], [], disk([file("Alpha.md", 11, 99, 5)]))
    expect(findings).toEqual([])
    expect(scanFolder([record("a", "Alpha.md", 11, { removed: true })], [], disk([]))).toEqual([])
  })

  it("never counts a record at a hidden swap name as missing", () => {
    expect(scanFolder([record("a", ".x-editor-move-1.md", 11)], [], disk([]))).toEqual([])
  })

  it("skips the entries that a job of the page holds", () => {
    const busy = { documents: new Set(["a"]), groups: new Set(["g"]), paths: new Set(["new.md", "home"]) }
    const findings = scanFolder(
      [record("a", "Alpha.md", 11)],
      [{ id: "g", path: "Work", ino: 50 }],
      disk([file("New.md", 40)], [["Home", 61]]),
      busy,
    )
    expect(findings).toEqual([])
  })
})

describe("folder scan helpers (unit 34C-2)", () => {
  it("confirms a delete only after a second scan", () => {
    expect(deleteConfirmed(undefined, 5000)).toBe(false)
    expect(deleteConfirmed(5000, 5000 + DELETE_CONFIRM_MS - 1)).toBe(false)
    expect(deleteConfirmed(5000, 5000 + DELETE_CONFIRM_MS)).toBe(true)
  })

  it("finds the documents of a deleted group folder", () => {
    const documents = [record("a", "Work/Alpha.md", 11), record("b", "Beta.md", 12), record("c", "work/Gamma.md", 13)]
    const ids = documentsOfMissingGroups(documents, [{ id: "g", path: "Work" }], new Set(["g"]))
    expect([...ids].sort()).toEqual(["a", "c"])
  })

  it("leaves alone a file over 2 MB with a reason (Q-A 12.6 d)", () => {
    const result = readMarkdownBytes(new Uint8Array(MAX_NEW_FILE_BYTES + 1024 * 1024))
    expect(result).toEqual({ ok: false, reason: "The file is 3.0 MB. The limit is 2 MB." })
    expect(readMarkdownBytes(new Uint8Array(MAX_NEW_FILE_BYTES)).ok).toBe(true)
  })

  it("leaves alone a file that is not UTF-8 with a reason (Q-A 12.6 d)", () => {
    expect(readMarkdownBytes(new Uint8Array([0x48, 0xff, 0xfe, 0x00]))).toEqual({ ok: false, reason: "The file is not valid UTF-8 text." })
    expect(readMarkdownBytes(new TextEncoder().encode("# Caf\u00e9\n"))).toEqual({ ok: true, text: "# Caf\u00e9\n" })
  })
})
