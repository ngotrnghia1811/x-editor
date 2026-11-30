import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { FolderLinkService, type FolderStatus, type SkippedFile } from "../src/main/folder-link/folder-link-service"
import type { FolderLayout } from "../src/main/folder-link/folder-plan"

// Unit 35C (Q-A 19.5): what the linked folder tells the picture sync, and
// what the picture sync adds to the status of Settings, Folder.
describe("folder link and pictures (unit 35C)", () => {
  let base = ""
  let root = ""
  let storePath = ""
  let statuses: FolderStatus[] = []
  let extra: SkippedFile[] = []

  beforeEach(async () => {
    base = await mkdtemp(path.join(os.tmpdir(), "x-editor-folder-picture-"))
    root = path.join(base, "x-editor")
    storePath = path.join(base, "user-data", "folder-link.json")
    statuses = []
    extra = []
  })
  afterEach(async () => {
    await rm(base, { recursive: true, force: true })
  })

  function service(): FolderLinkService {
    return new FolderLinkService({
      storePath,
      firstLinkRoot: root,
      platform: "darwin",
      trashItem: async (absolute) => rm(absolute, { recursive: true }),
      onStatus: (status) => statuses.push(status),
      extraSkipped: () => extra,
    })
  }

  function layout(documents: Array<[string, string, string | null]>, groups: Array<[string, string]> = []): FolderLayout {
    return {
      documents: documents.map(([id, title, groupId], index) => ({ id, title, groupId, createdAt: index + 1 })),
      groups: groups.map(([id, name], index) => ({ id, name, order: index })),
    }
  }

  it("gives the folder of the file of a document: empty at the top, the group folder inside", async () => {
    const link = service()
    await link.start()
    await link.setLayout(layout([["top", "Top", null], ["in", "Inside", "g1"]], [["g1", "blog-figures"]]))
    await link.write("top", "# Top\n")
    await link.write("in", "# Inside\n")
    expect(link.documentFolder("top")).toBe("")
    expect(link.documentFolder("in")).toBe("blog-figures")
  })

  it("gives the folder from the plan before the file is written, and null for an unknown document", async () => {
    const link = service()
    await link.start()
    await link.setLayout(layout([["in", "Inside", "g1"]], [["g1", "Work"]]))
    expect(link.documentFolder("in")).toBe("Work")
    expect(link.documentFolder("nobody")).toBe(null)
  })

  it("gives the real folder when a number was added to the group folder name", async () => {
    const link = service()
    await link.start()
    // The group "images" is a reserved name. The folder becomes "images 2".
    await link.setLayout(layout([["in", "Inside", "g1"]], [["g1", "images"]]))
    await link.write("in", "# Inside\n")
    expect(link.documentFolder("in")).toBe("images 2")
  })

  it("gives null when no folder is linked", async () => {
    const link = new FolderLinkService({ storePath, firstLinkRoot: null, platform: "darwin", trashItem: async () => undefined })
    await link.start()
    expect(link.documentFolder("any")).toBe(null)
  })

  it("adds the files of the picture sync to the skipped list, in path order", async () => {
    const link = service()
    await link.start()
    extra = [
      { path: "blog-figures/fig.png", reason: "Differs from the hub copy. x-editor changed neither." },
      { path: "a/z.png", reason: "x" },
    ]
    const status = await link.status()
    expect(status.skipped.map((entry) => entry.path)).toEqual(["a/z.png", "blog-figures/fig.png"])
  })

  it("sends the status again on refreshStatus, and only when it changed", async () => {
    const link = service()
    await link.start()
    link.refreshStatus()
    const first = statuses.length
    link.refreshStatus()
    expect(statuses.length).toBe(first)
    extra = [{ path: "a/fig.png", reason: "x" }]
    link.refreshStatus()
    expect(statuses.length).toBe(first + 1)
    expect(statuses[statuses.length - 1]?.skipped).toEqual([{ path: "a/fig.png", reason: "x" }])
  })

  // Unit 35E (Q-A 28.4, 29.2): the scan names the pictures of every .md file.
  describe("picture keys of every .md file (unit 35E)", () => {
    let announced: string[][] = []

    beforeEach(() => {
      announced = []
    })

    function listening(link: FolderLinkService): void {
      link.setPictureKeysListener((keys) => announced.push([...keys]))
    }

    it("announces the keys of a closed document after a scan", async () => {
      const link = service()
      await link.start()
      listening(link)
      await mkdir(path.join(root, "BLOGPOST"), { recursive: true })
      await writeFile(path.join(root, "BLOGPOST", "Post.md"), '<img src="blog-figures/f.png" alt="1.00" width="876">\n')
      await link.scanForNotice()
      expect(announced).toEqual([["BLOGPOST/blog-figures/f.png", "BLOGPOST/blog-figures/f (ink).png", "blog-figures/f.png", "blog-figures/f (ink).png"]])
    })

    it("announces again when a file changes, and not when nothing changed", async () => {
      const link = service()
      await link.start()
      listening(link)
      await writeFile(path.join(root, "Top.md"), "![a](blog-figures/a.png)\n")
      await link.scanForNotice()
      await link.scanForNotice()
      expect(announced).toEqual([["blog-figures/a.png", "blog-figures/a (ink).png"]])
      await writeFile(path.join(root, "Top.md"), "![a](blog-figures/a.png)\n\n![b](blog-figures/b.png)\n")
      await link.scanForNotice()
      expect(announced).toEqual([
        ["blog-figures/a.png", "blog-figures/a (ink).png"],
        ["blog-figures/a.png", "blog-figures/a (ink).png", "blog-figures/b.png", "blog-figures/b (ink).png"],
      ])
    })

    it("announces an empty list when the last picture line goes", async () => {
      const link = service()
      await link.start()
      listening(link)
      await writeFile(path.join(root, "Top.md"), "![a](blog-figures/a.png)\n")
      await link.scanForNotice()
      await writeFile(path.join(root, "Top.md"), "No pictures now, and a longer line to change the size.\n")
      await link.scanForNotice()
      expect(announced).toEqual([["blog-figures/a.png", "blog-figures/a (ink).png"], []])
    })

    it("gives the last keys to a listener that comes after the first scan", async () => {
      const link = service()
      await link.start()
      await writeFile(path.join(root, "Top.md"), "![a](blog-figures/a.png)\n")
      await link.scanForNotice()
      listening(link)
      expect(announced).toEqual([["blog-figures/a.png", "blog-figures/a (ink).png"]])
    })

    it("announces an empty list when the folder is gone", async () => {
      const link = service()
      await link.start()
      listening(link)
      await writeFile(path.join(root, "Top.md"), "![a](blog-figures/a.png)\n")
      await link.scanForNotice()
      await rm(root, { recursive: true, force: true })
      await link.scanForNotice()
      expect(announced).toEqual([["blog-figures/a.png", "blog-figures/a (ink).png"], []])
    })

    it("announces an empty list when another folder is linked", async () => {
      const link = service()
      await link.start()
      listening(link)
      await writeFile(path.join(root, "Top.md"), "![a](blog-figures/a.png)\n")
      await link.scanForNotice()
      const other = path.join(base, "other")
      await mkdir(other, { recursive: true })
      await link.setRoot(other)
      expect(announced).toEqual([["blog-figures/a.png", "blog-figures/a (ink).png"], []])
    })

    it("does not stop the scan when the listener throws", async () => {
      const link = service()
      await link.start()
      link.setPictureKeysListener(() => {
        throw new Error("boom")
      })
      await writeFile(path.join(root, "Top.md"), "![a](blog-figures/a.png)\n")
      await expect(link.scanForNotice()).resolves.toMatchObject({ changes: true })
    })

    it("reads only the picture lines of files inside the folder and the groups", async () => {
      const link = service()
      await link.start()
      listening(link)
      await mkdir(path.join(root, "Group", "Deep"), { recursive: true })
      await writeFile(path.join(root, "Group", "Deep", "Deep.md"), "![d](deep.png)\n")
      await writeFile(path.join(root, ".hidden.md"), "![h](hidden.png)\n")
      await writeFile(path.join(root, "notes.txt"), "![t](text.png)\n")
      await writeFile(path.join(root, "Group", "In.md"), "![i](in.png)\n")
      await link.scanForNotice()
      expect(announced).toEqual([["Group/in.png", "Group/in (ink).png", "in.png", "in (ink).png"]])
    })
  })
})
