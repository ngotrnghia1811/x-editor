import { mkdir, mkdtemp, readdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { FolderLinkService, hashText, SKIP_REASON_TEXT } from "../src/main/folder-link/folder-link-service"
import { loadFolderLinkData, saveFolderLinkData } from "../src/main/folder-link/folder-link-store"
import type { FolderLayout } from "../src/main/folder-link/folder-plan"

// Unit 34C-1: the writer of the linked folder (`src/main/folder-link/folder-link-service.ts`)
// on a temp folder. The system trash is a list here.

describe("folder link writer (unit 34C-1)", () => {
  let base = ""
  let root = ""
  let storePath = ""
  let trashed: string[] = []

  beforeEach(async () => {
    base = await mkdtemp(path.join(os.tmpdir(), "x-editor-folder-test-"))
    root = path.join(base, "x-editor")
    storePath = path.join(base, "user-data", "folder-link.json")
    trashed = []
  })
  afterEach(async () => {
    await rm(base, { recursive: true, force: true })
  })

  function service(firstLinkRoot: string | null = root): FolderLinkService {
    return new FolderLinkService({
      storePath,
      firstLinkRoot,
      platform: "darwin",
      trashItem: async (absolute) => {
        trashed.push(path.relative(root, absolute))
        await rm(absolute, { recursive: true })
      },
    })
  }

  function layout(documents: Array<[string, string, string | null]>, groups: Array<[string, string]> = []): FolderLayout {
    return {
      documents: documents.map(([id, title, groupId], index) => ({ id, title, groupId, createdAt: index + 1 })),
      groups: groups.map(([id, name], index) => ({ id, name, order: index })),
    }
  }

  const read = (relative: string): Promise<string> => readFile(path.join(root, relative), "utf8")
  const exists = async (relative: string): Promise<boolean> => stat(path.join(root, relative)).then(() => true, () => false)

  it("makes the folder at the first link and writes each document in its place", async () => {
    const link = service()
    await link.start()
    await link.setLayout(layout([["a", "Top", null], ["b", "Inside", "g1"]], [["g1", "Work"]]))
    expect(await link.write("a", "# Top\n")).toBe("written")
    expect(await link.write("b", "# Inside\n")).toBe("written")
    expect(await read("Top.md")).toBe("# Top\n")
    expect(await read("Work/Inside.md")).toBe("# Inside\n")
    const status = await link.status()
    expect(status).toMatchObject({ root, state: "linked", error: null, skipped: [], files: 2 })
  })

  it("keeps the hash, the file number, and the path in the hidden list", async () => {
    const link = service()
    await link.start()
    await link.setLayout(layout([["a", "Top", null]]))
    await link.write("a", "hello\n")
    const record = loadFolderLinkData(storePath).documents[0]
    const info = await stat(path.join(root, "Top.md"))
    expect(record).toMatchObject({ id: "a", path: "Top.md", hash: hashText("hello\n"), ino: info.ino, size: 6 })
  })

  it("writes nothing when the text is the same", async () => {
    const link = service()
    await link.start()
    await link.setLayout(layout([["a", "Top", null]]))
    await link.write("a", "same\n")
    const before = await stat(path.join(root, "Top.md"))
    expect(await link.write("a", "same\n")).toBe("same")
    expect((await stat(path.join(root, "Top.md"))).mtimeMs).toBe(before.mtimeMs)
  })

  it("leaves no temp file behind", async () => {
    const link = service()
    await link.start()
    await link.setLayout(layout([["a", "Top", null]]))
    await link.write("a", "one\n")
    await link.write("a", "two\n")
    expect(await readdir(root)).toEqual(["Top.md"])
  })

  it("never writes over a file that another app changed, and lists it", async () => {
    const link = service()
    await link.start()
    await link.setLayout(layout([["a", "Top", null]]))
    await link.write("a", "mine\n")
    await writeFile(path.join(root, "Top.md"), "outside edit\n")
    expect(await link.write("a", "newer\n")).toBe("skipped")
    expect(await read("Top.md")).toBe("outside edit\n")
    expect((await link.status()).skipped).toEqual([{ path: "Top.md", reason: SKIP_REASON_TEXT.changed }])
  })

  it("writes again when the file holds the text of this machine again", async () => {
    const link = service()
    await link.start()
    await link.setLayout(layout([["a", "Top", null]]))
    await link.write("a", "mine\n")
    await writeFile(path.join(root, "Top.md"), "outside\n")
    await link.write("a", "newer\n")
    await writeFile(path.join(root, "Top.md"), "mine\n")
    expect(await link.write("a", "newer\n")).toBe("written")
    expect((await link.status()).skipped).toEqual([])
  })

  it("never writes over a file of the user at the target name", async () => {
    await mkdir(root, { recursive: true })
    await writeFile(path.join(root, "Notes.md"), "user file\n")
    const link = service()
    await link.start()
    await link.setLayout(layout([["a", "Notes", null]]))
    await link.write("a", "app text\n")
    expect(await read("Notes.md")).toBe("user file\n")
    expect(await read("Notes 2.md")).toBe("app text\n")
  })

  it("gives two documents with one title Name.md and Name 2.md", async () => {
    const link = service()
    await link.start()
    await link.setLayout(layout([["a", "Same", null], ["b", "Same", null]]))
    await link.write("a", "first\n")
    await link.write("b", "second\n")
    expect(await read("Same.md")).toBe("first\n")
    expect(await read("Same 2.md")).toBe("second\n")
  })

  it("renames the file of a renamed document and moves it to a group", async () => {
    const link = service()
    await link.start()
    await link.setLayout(layout([["a", "Old", null]], [["g1", "Work"]]))
    await link.write("a", "text\n")
    await link.setLayout(layout([["a", "New", null]], [["g1", "Work"]]))
    expect(await exists("Old.md")).toBe(false)
    expect(await read("New.md")).toBe("text\n")
    await link.setLayout(layout([["a", "New", "g1"]], [["g1", "Work"]]))
    expect(await exists("New.md")).toBe(false)
    expect(await read("Work/New.md")).toBe("text\n")
  })

  it("renames the folder of a renamed group, with the files of the user in it", async () => {
    const link = service()
    await link.start()
    await link.setLayout(layout([["a", "Doc", "g1"]], [["g1", "Work"]]))
    await link.write("a", "text\n")
    await writeFile(path.join(root, "Work", "picture.png"), "png")
    await link.setLayout(layout([["a", "Doc", "g1"]], [["g1", "Jobs"]]))
    expect(await exists("Work")).toBe(false)
    expect(await read("Jobs/Doc.md")).toBe("text\n")
    expect(await read("Jobs/picture.png")).toBe("png")
  })

  it("swaps the names of two documents", async () => {
    const link = service()
    await link.start()
    await link.setLayout(layout([["a", "One", null], ["b", "Two", null]]))
    await link.write("a", "a\n")
    await link.write("b", "b\n")
    await link.setLayout(layout([["a", "Two", null], ["b", "One", null]]))
    expect(await read("Two.md")).toBe("a\n")
    expect(await read("One.md")).toBe("b\n")
    expect((await readdir(root)).sort()).toEqual(["One.md", "Two.md"])
  })

  it("does not move a file that another app changed", async () => {
    const link = service()
    await link.start()
    await link.setLayout(layout([["a", "Old", null]]))
    await link.write("a", "mine\n")
    await writeFile(path.join(root, "Old.md"), "outside\n")
    await link.setLayout(layout([["a", "New", null]]))
    expect(await read("Old.md")).toBe("outside\n")
    expect(await exists("New.md")).toBe(false)
  })

  it("sends the file of a deleted document to the trash", async () => {
    const link = service()
    await link.start()
    await link.setLayout(layout([["a", "Gone", null]]))
    await link.write("a", "text\n")
    await link.trashDocuments(["a"])
    expect(trashed).toEqual(["Gone.md"])
    expect(await exists("Gone.md")).toBe(false)
  })

  it("keeps the file of a deleted document that another app changed", async () => {
    const link = service()
    await link.start()
    await link.setLayout(layout([["a", "Gone", null]]))
    await link.write("a", "text\n")
    await writeFile(path.join(root, "Gone.md"), "outside\n")
    await link.trashDocuments(["a"])
    expect(trashed).toEqual([])
    expect(await read("Gone.md")).toBe("outside\n")
    expect((await link.status()).skipped).toEqual([{ path: "Gone.md", reason: SKIP_REASON_TEXT.changed }])
  })

  it("sends the empty folder of a deleted group to the trash, after its files", async () => {
    const link = service()
    await link.start()
    await link.setLayout(layout([["a", "Doc", "g1"]], [["g1", "Work"]]))
    await link.write("a", "text\n")
    await link.trashDocuments(["a"])
    await link.setLayout(layout([]))
    expect(trashed).toEqual(["Work/Doc.md", "Work"])
  })

  it("keeps the folder of a deleted group that holds a file of the user", async () => {
    const link = service()
    await link.start()
    await link.setLayout(layout([["a", "Doc", "g1"]], [["g1", "Work"]]))
    await link.write("a", "text\n")
    await writeFile(path.join(root, "Work", "mine.txt"), "keep")
    await link.trashDocuments(["a"])
    await link.setLayout(layout([]))
    expect(trashed).toEqual(["Work/Doc.md"])
    expect(await read("Work/mine.txt")).toBe("keep")
  })

  it("writes the file of a restored document again", async () => {
    const link = service()
    await link.start()
    await link.setLayout(layout([["a", "Back", null]]))
    await link.write("a", "text\n")
    await link.trashDocuments(["a"])
    await link.setLayout(layout([["a2", "Back", null]]))
    expect(await link.write("a2", "text\n")).toBe("written")
    expect(await read("Back.md")).toBe("text\n")
  })

  it("writes nothing into a folder that is gone, and names the error", async () => {
    const link = service()
    await link.start()
    await link.setLayout(layout([["a", "Top", null]]))
    await rm(root, { recursive: true })
    expect(await link.write("a", "text\n")).toBe("no-folder")
    expect(await exists("")).toBe(false)
    const status = await link.status()
    expect(status.state).toBe("missing")
    expect(status.error).toContain("is missing")
  })

  it("does not make the folder again at a later start", async () => {
    await service().start()
    await rm(root, { recursive: true })
    const again = service()
    expect((await again.start()).state).toBe("missing")
    expect(await exists("")).toBe(false)
  })

  it("links no folder for a start with no first folder", async () => {
    const link = service(null)
    expect((await link.start()).state).toBe("none")
    expect(await link.write("a", "x")).toBe("no-folder")
  })

  it("writes into a new folder after Change..., and leaves the old one", async () => {
    const link = service()
    await link.start()
    await link.setLayout(layout([["a", "Top", null]]))
    await link.write("a", "text\n")
    const other = path.join(base, "other")
    await mkdir(other)
    const status = await link.setRoot(other)
    expect(status.root).toBe(other)
    await link.write("a", "text\n")
    expect(await readFile(path.join(other, "Top.md"), "utf8")).toBe("text\n")
    expect(await read("Top.md")).toBe("text\n")
  })

  it("reveals the file of a document and the folder of a group", async () => {
    const link = service()
    await link.start()
    await link.setLayout(layout([["a", "Doc", "g1"]], [["g1", "Work"]]))
    expect(await link.reveal({ kind: "document", id: "a" })).toMatchObject({ ok: false })
    await link.write("a", "text\n")
    expect(await link.reveal({ kind: "document", id: "a" })).toEqual({ ok: true, path: path.join(root, "Work", "Doc.md"), kind: "file" })
    expect(await link.reveal({ kind: "group", id: "g1" })).toEqual({ ok: true, path: path.join(root, "Work"), kind: "folder" })
  })

  it("leaves files that are not .md, hidden files, and nested folders alone", async () => {
    await mkdir(path.join(root, "Work", "deep"), { recursive: true })
    await writeFile(path.join(root, ".hidden.md"), "h")
    await writeFile(path.join(root, "photo.jpg"), "j")
    await writeFile(path.join(root, "Work", "deep", "x.md"), "d")
    const link = service()
    await link.start()
    await link.setLayout(layout([["a", "Doc", "g1"]], [["g1", "Work"]]))
    await link.write("a", "text\n")
    await link.trashDocuments(["a"])
    await link.setLayout(layout([]))
    expect(await read(".hidden.md")).toBe("h")
    expect(await read("photo.jpg")).toBe("j")
    expect(await read("Work/deep/x.md")).toBe("d")
  })

  it("treats a broken hidden list as empty and writes over no file", async () => {
    await mkdir(root, { recursive: true })
    await writeFile(path.join(root, "Top.md"), "user\n")
    await mkdir(path.dirname(storePath), { recursive: true })
    await writeFile(storePath, "{broken")
    const link = service()
    await link.start()
    await link.setLayout(layout([["a", "Top", null]]))
    await link.write("a", "app\n")
    expect(await read("Top.md")).toBe("user\n")
    expect(await read("Top 2.md")).toBe("app\n")
  })

  it("refuses a record whose path leaves the folder", async () => {
    saveFolderLinkData(storePath, {
      version: 1,
      root,
      linked: true,
      documents: [{ id: "a", path: "../escape.md", ino: 1, size: 1, mtimeMs: 1, hash: "0".repeat(64) }],
      groups: [],
    })
    expect(loadFolderLinkData(storePath).documents).toEqual([])
  })

  it("follows a file that this machine moved with the app closed", async () => {
    const link = service()
    await link.start()
    await link.setLayout(layout([["a", "Top", null]]))
    await link.write("a", "text\n")
    await rename(path.join(root, "Top.md"), path.join(root, "Elsewhere.md"))
    const again = service()
    await again.start()
    await again.setLayout(layout([["a", "Top", null]]))
    // Step 34C-2 reads the move back. Until then the file is missing from
    // its place, and the app writes no copy at the old name.
    expect(await again.write("a", "text 2\n")).toBe("skipped")
    expect(await exists("Top.md")).toBe(false)
    expect((await again.status()).skipped).toEqual([{ path: "Top.md", reason: SKIP_REASON_TEXT.missing }])
  })
})
