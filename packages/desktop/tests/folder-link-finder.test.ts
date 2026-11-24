import { mkdir, mkdtemp, readFile, rename, rm, stat, writeFile } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { folderLinkBaseDir } from "../src/main/folder-link/folder-link-base"
import { FolderLinkService, SKIP_REASON_TEXT, type FolderChange } from "../src/main/folder-link/folder-link-service"
import { loadFolderLinkData } from "../src/main/folder-link/folder-link-store"
import type { FolderLayout } from "../src/main/folder-link/folder-plan"
import { DELETE_CONFIRM_MS } from "../src/main/folder-link/folder-scan"

// Unit 34C-2: the Finder direction of the folder link
// (`src/main/folder-link/folder-link-service.ts`) on a temp folder. The page
// side is played by the test: it takes the changes and reports each one done.

describe("folder link Finder direction (unit 34C-2)", () => {
  let base = ""
  let root = ""
  let storePath = ""
  let trashed: string[] = []
  let clock = 1_000_000

  beforeEach(async () => {
    base = await mkdtemp(path.join(os.tmpdir(), "x-editor-finder-test-"))
    root = path.join(base, "x-editor")
    storePath = path.join(base, "user-data", "folder-link.json")
    trashed = []
    clock = 1_000_000
  })
  afterEach(async () => {
    await rm(base, { recursive: true, force: true })
  })

  function service(): FolderLinkService {
    return new FolderLinkService({
      storePath,
      firstLinkRoot: root,
      platform: "darwin",
      now: () => clock,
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

  const file = (relative: string): string => path.join(root, relative)
  const read = (relative: string): Promise<string> => readFile(file(relative), "utf8")
  const exists = async (relative: string): Promise<boolean> => stat(file(relative)).then(() => true, () => false)
  const firstOf = (changes: FolderChange[]): FolderChange => {
    const change = changes[0]
    if (!change) throw new Error("no change")
    return change
  }
  const first = firstOf
  // Without the token, which is random.
  const plain = (changes: FolderChange[]): unknown[] => changes.map(({ token: _token, ...rest }) => rest)

  async function linked(documents: Array<[string, string, string | null, string]>, groups: Array<[string, string]> = []): Promise<FolderLinkService> {
    const link = service()
    await link.start()
    await link.setLayout(layout(documents.map(([id, title, groupId]) => [id, title, groupId]), groups))
    for (const [id, , , text] of documents) await link.write(id, text)
    return link
  }

  it("gives no change for the own writes of the app", async () => {
    const link = await linked([["a", "Alpha", null, "# Alpha\n"], ["b", "Beta", "g1", "# Beta\n"]], [["g1", "Work"]])
    expect(await link.takeChanges()).toEqual([])
    await link.write("a", "# Alpha\n\nMore.\n")
    expect(await link.takeChanges()).toEqual([])
    expect((await link.scanForNotice()).changes).toBe(false)
  })

  it("gives an outside edit with the last written text as the base", async () => {
    const link = await linked([["a", "Alpha", null, "# Alpha\n"]])
    await writeFile(file("Alpha.md"), "# Alpha\n\nFrom TextEdit.\n")
    const changes = await link.takeChanges()
    expect(plain(changes)).toEqual([{ kind: "edit", id: "a", text: "# Alpha\n\nFrom TextEdit.\n", base: "# Alpha\n" }])
    expect((await link.scanForNotice()).changes).toBe(false)
  })

  it("writes the merged text after the edit, and gives no change after that", async () => {
    const link = await linked([["a", "Alpha", null, "# Alpha\n"]])
    await writeFile(file("Alpha.md"), "# Alpha\n\nFrom TextEdit.\n")
    const change = first(await link.takeChanges())
    await link.changeDone(change.token, { outcome: "done", text: "# Alpha\n\nFrom TextEdit.\n\nFrom the app.\n" })
    expect(await read("Alpha.md")).toBe("# Alpha\n\nFrom TextEdit.\n\nFrom the app.\n")
    expect(await link.takeChanges()).toEqual([])
    // The merged text is the base of the next merge.
    expect(await readFile(path.join(folderLinkBaseDir(storePath), "a.md"), "utf8")).toBe("# Alpha\n\nFrom TextEdit.\n\nFrom the app.\n")
  })

  it("holds the write of a document while its change runs", async () => {
    const link = await linked([["a", "Alpha", null, "# Alpha\n"]])
    await writeFile(file("Alpha.md"), "outside\n")
    const change = first(await link.takeChanges())
    expect(await link.write("a", "# Alpha typed\n")).toBe("waiting")
    expect(await read("Alpha.md")).toBe("outside\n")
    // A second take does not give the same change again.
    expect(await link.takeChanges()).toEqual([])
    await link.changeDone(change.token, { outcome: "done", text: "merged\n" })
    expect(await read("Alpha.md")).toBe("merged\n")
  })

  it("follows a Finder rename and gives the new title (Q-A 12.6 e)", async () => {
    const link = await linked([["a", "Alpha", null, "# Alpha\n"]])
    await rename(file("Alpha.md"), file("Shopping.md"))
    const change = first(await link.takeChanges())
    expect(plain([change])).toEqual([{ kind: "rename", id: "a", title: "Shopping", moved: false, groupId: null }])
    // The page renames the document and sends the layout, then reports done.
    await link.setLayout(layout([["a", "Shopping", null]]))
    await link.changeDone(change.token, { outcome: "done" })
    expect(await exists("Shopping.md")).toBe(true)
    expect(await exists("Alpha.md")).toBe(false)
    expect(loadFolderLinkData(storePath).documents[0]).toMatchObject({ id: "a", path: "Shopping.md" })
    expect(await link.takeChanges()).toEqual([])
  })

  it("follows a move into a group folder and keeps the title", async () => {
    const link = await linked([["a", "Alpha", null, "# Alpha\n"]], [["g1", "Work"]])
    await rename(file("Alpha.md"), file("Work/Alpha.md"))
    const change = first(await link.takeChanges())
    expect(plain([change])).toEqual([{ kind: "rename", id: "a", title: null, moved: true, groupId: "g1" }])
    await link.setLayout(layout([["a", "Alpha", "g1"]], [["g1", "Work"]]))
    await link.changeDone(change.token, { outcome: "done" })
    expect(await exists("Work/Alpha.md")).toBe(true)
    expect(await link.takeChanges()).toEqual([])
  })

  it("gives a delete only at a second scan, and trashes no file", async () => {
    const link = await linked([["a", "Alpha", null, "# Alpha\n"], ["b", "Beta", null, "# Beta\n"]])
    await rm(file("Alpha.md"))
    const notice = await link.scanForNotice()
    expect(notice).toEqual({ changes: false, waitingDeletes: true })
    expect(await link.takeChanges()).toEqual([])
    clock += DELETE_CONFIRM_MS
    const change = first(await link.takeChanges())
    expect(plain([change])).toEqual([{ kind: "delete", id: "a" }])
    // The page deletes the document. The index sends the removal.
    await link.changeDone(change.token, { outcome: "done" })
    await link.trashDocuments(["a"])
    await link.setLayout(layout([["b", "Beta", null]]))
    expect(trashed).toEqual([])
    expect(loadFolderLinkData(storePath).documents.map((record) => record.id)).toEqual(["b"])
    expect(await link.takeChanges()).toEqual([])
  })

  it("does not delete a file that came back before the second scan", async () => {
    const link = await linked([["a", "Alpha", null, "# Alpha\n"]])
    await rm(file("Alpha.md"))
    expect(await link.takeChanges()).toEqual([])
    await writeFile(file("Alpha.md"), "# Alpha\n")
    clock += DELETE_CONFIRM_MS
    expect(await link.takeChanges()).toEqual([])
  })

  it("gives a new .md file as a new document in the group of its folder", async () => {
    const link = await linked([["a", "Alpha", null, "# Alpha\n"]], [["g1", "Work"]])
    await writeFile(file("Work/Plan.md"), "# Plan\n\nStep one.\n")
    const change = first(await link.takeChanges())
    expect(plain([change])).toEqual([{ kind: "add", title: "Plan", groupId: "g1", text: "# Plan\n\nStep one.\n" }])
    await link.changeDone(change.token, { outcome: "done", id: "n1" })
    await link.setLayout(layout([["a", "Alpha", null], ["n1", "Plan", "g1"]], [["g1", "Work"]]))
    // The document text is the file text, so the write changes nothing.
    expect(await link.write("n1", "# Plan\n\nStep one.\n")).toBe("same")
    expect(await link.takeChanges()).toEqual([])
    expect(await readFile(path.join(folderLinkBaseDir(storePath), "n1.md"), "utf8")).toBe("# Plan\n\nStep one.\n")
  })

  it("gives a new folder as a group first, then its files", async () => {
    const link = await linked([["a", "Alpha", null, "# Alpha\n"]])
    await mkdir(file("Home"))
    await writeFile(file("Home/List.md"), "- milk\n")
    const first = await link.takeChanges()
    expect(plain(first)).toEqual([{ kind: "group-new", name: "Home" }])
    await link.setLayout(layout([["a", "Alpha", null]], [["g2", "Home"]]))
    await link.changeDone(firstOf(first).token, { outcome: "done", id: "g2" })
    expect(await stat(file("Home 2")).then(() => true, () => false)).toBe(false)
    const second = await link.takeChanges()
    expect(plain(second)).toEqual([{ kind: "add", title: "List", groupId: "g2", text: "- milk\n" }])
  })

  it("follows a folder rename as a group rename and keeps the files", async () => {
    const link = await linked([["a", "Alpha", "g1", "# Alpha\n"]], [["g1", "Work"]])
    await link.takeChanges()
    await rename(file("Work"), file("Job"))
    const change = first(await link.takeChanges())
    expect(plain([change])).toEqual([{ kind: "group-rename", id: "g1", name: "Job" }])
    await link.setLayout(layout([["a", "Alpha", "g1"]], [["g1", "Job"]]))
    await link.changeDone(change.token, { outcome: "done" })
    expect(await read("Job/Alpha.md")).toBe("# Alpha\n")
    expect(await link.takeChanges()).toEqual([])
  })

  it("gives one group delete for a deleted folder and no file deletes", async () => {
    const link = await linked([["a", "Alpha", "g1", "# Alpha\n"], ["b", "Beta", "g1", "# Beta\n"], ["c", "Top", null, "# Top\n"]], [["g1", "Work"]])
    await rm(file("Work"), { recursive: true })
    expect(await link.takeChanges()).toEqual([])
    clock += DELETE_CONFIRM_MS
    const changes = await link.takeChanges()
    expect(plain(changes)).toEqual([{ kind: "group-delete", id: "g1" }])
    // A layout that still holds the group must not make the folder again
    // while the page deletes the group.
    await link.setLayout(layout([["a", "Alpha", "g1"], ["b", "Beta", "g1"], ["c", "Top", null]], [["g1", "Work"]]))
    expect(await exists("Work")).toBe(false)
    expect(await link.write("a", "# Alpha typed\n")).toBe("waiting")
    expect(await exists("Work")).toBe(false)
    await link.setLayout(layout([["c", "Top", null]]))
    await link.changeDone(firstOf(changes).token, { outcome: "done" })
    await link.trashDocuments(["a", "b"])
    expect(await exists("Work")).toBe(false)
    expect(trashed).toEqual([])
    expect(await link.takeChanges()).toEqual([])
  })

  it("leaves alone a new file over 2 MB and a file that is not UTF-8, with reasons", async () => {
    const link = await linked([["a", "Alpha", null, "# Alpha\n"]])
    await writeFile(file("Big.md"), Buffer.alloc(3 * 1024 * 1024, 0x61))
    await writeFile(file("Binary.md"), Buffer.from([0x48, 0xff, 0xfe, 0x00]))
    expect(await link.takeChanges()).toEqual([])
    const skipped = (await link.status()).skipped
    expect(skipped).toContainEqual({ path: "Big.md", reason: "The file is 3.0 MB. The limit is 2 MB." })
    expect(skipped).toContainEqual({ path: "Binary.md", reason: "The file is not valid UTF-8 text." })
    // A fix of the file brings it in.
    await writeFile(file("Binary.md"), "Now text.\n")
    expect(plain(await link.takeChanges())).toEqual([{ kind: "add", title: "Binary", groupId: null, text: "Now text.\n" }])
  })

  it("leaves alone other files, hidden files and nested folders", async () => {
    const link = await linked([["a", "Alpha", "g1", "# Alpha\n"]], [["g1", "Work"]])
    await writeFile(file("picture.png"), "png")
    await writeFile(file(".hidden.md"), "hidden\n")
    await mkdir(file(".git"))
    await writeFile(file(".git/inside.md"), "git\n")
    await mkdir(file("Work/Deep"))
    await writeFile(file("Work/Deep/Nested.md"), "nested\n")
    await writeFile(file("Work/notes.txt"), "text\n")
    expect(await link.takeChanges()).toEqual([])
    expect(await read(".hidden.md")).toBe("hidden\n")
  })

  it("lists a change that the page could not take and does not give it again", async () => {
    const link = await linked([["a", "Alpha", null, "# Alpha\n"]])
    await writeFile(file("New.md"), "new\n")
    const change = first(await link.takeChanges())
    await link.changeDone(change.token, { outcome: "failed", reason: "x-editor could not take the change: test." })
    expect(await link.takeChanges()).toEqual([])
    expect((await link.status()).skipped).toContainEqual({ path: "New.md", reason: "x-editor could not take the change: test." })
  })

  it("gives the change again when the page answers later", async () => {
    const link = await linked([["a", "Alpha", null, "# Alpha\n"]])
    await writeFile(file("Alpha.md"), "outside\n")
    const change = first(await link.takeChanges())
    await link.changeDone(change.token, { outcome: "later" })
    expect(plain(await link.takeChanges())).toEqual([{ kind: "edit", id: "a", text: "outside\n", base: "# Alpha\n" }])
  })

  it("merges a file that 34C-1 skipped as changed (Q-A 12.6 c)", async () => {
    const link = await linked([["a", "Alpha", null, "# Alpha\n"]])
    await writeFile(file("Alpha.md"), "outside\n")
    expect(await link.write("a", "# Alpha typed\n")).toBe("skipped")
    expect((await link.status()).skipped).toEqual([{ path: "Alpha.md", reason: SKIP_REASON_TEXT.changed }])
    const change = first(await link.takeChanges())
    expect(plain([change])).toMatchObject([{ kind: "edit", id: "a", text: "outside\n" }])
    await link.changeDone(change.token, { outcome: "done", text: "merged\n" })
    expect((await link.status()).skipped).toEqual([])
    expect(await read("Alpha.md")).toBe("merged\n")
  })

  it("finds the changes made while the app was closed at the next start", async () => {
    const first = await linked([["a", "Alpha", null, "# Alpha\n"], ["b", "Beta", null, "# Beta\n"]])
    await first.idle()
    await writeFile(file("Alpha.md"), "# Alpha\n\nWhile closed.\n")
    await rename(file("Beta.md"), file("Renamed.md"))
    await writeFile(file("Added.md"), "added\n")
    const second = service()
    await second.start()
    await second.setLayout(layout([["a", "Alpha", null], ["b", "Beta", null]]))
    const changes = plain(await second.takeChanges())
    expect(changes).toContainEqual({ kind: "edit", id: "a", text: "# Alpha\n\nWhile closed.\n", base: "# Alpha\n" })
    expect(changes).toContainEqual({ kind: "rename", id: "b", title: "Renamed", moved: false, groupId: null })
    expect(changes).toContainEqual({ kind: "add", title: "Added", groupId: null, text: "added\n" })
  })

  it("adds the files of a folder at the first link and deletes nothing", async () => {
    await mkdir(file("Work"), { recursive: true })
    await writeFile(file("Old.md"), "old\n")
    await writeFile(file("Work/Inside.md"), "inside\n")
    const link = service()
    await link.start()
    await link.setLayout(layout([["a", "Alpha", null]]))
    await link.write("a", "# Alpha\n")
    const first = plain(await link.takeChanges())
    expect(first).toEqual([{ kind: "group-new", name: "Work" }])
    clock += DELETE_CONFIRM_MS * 5
    expect(trashed).toEqual([])
    expect(await read("Old.md")).toBe("old\n")
  })
})
