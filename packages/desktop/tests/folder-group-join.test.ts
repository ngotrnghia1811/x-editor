import { mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { FolderLinkService, type FolderChange } from "../src/main/folder-link/folder-link-service"
import { loadFolderLinkData } from "../src/main/folder-link/folder-link-store"
import { adoptGroupFolders, type FolderLayout, type LayoutGroup } from "../src/main/folder-link/folder-plan"

// Unit 34G (Q-A 20.2): a folder on the disk with the name of a group joins
// that group. The plan then never gives the group "Notes 2" next to the
// folder "Notes", and no folder of the user gets a new name.

const group = (id: string, name: string, order = 0): LayoutGroup => ({ id, name, order })

describe("adoptGroupFolders (unit 34G)", () => {
  it("gives a folder of the disk to the group of its name with no record", () => {
    expect(adoptGroupFolders([group("g1", "Blog Figures")], [], ["blog figures"])).toEqual([{ groupId: "g1", path: "blog figures" }])
  })

  it("compares the names in NFC with no case", () => {
    expect(adoptGroupFolders([group("g1", "Caf\u00e9")], [], ["CAF\u0045\u0301"])).toEqual([{ groupId: "g1", path: "CAF\u0045\u0301" }])
  })

  it("leaves a folder that a record of the layout holds", () => {
    expect(adoptGroupFolders([group("g1", "Notes"), group("g2", "Notes", 1)], [{ id: "g1", path: "Notes" }], ["Notes"])).toEqual([])
  })

  it("gives the folder of a group that left the layout to the group of its name", () => {
    expect(adoptGroupFolders([group("g2", "Joined")], [{ id: "g1", path: "Joined" }], ["Joined"])).toEqual([{ groupId: "g2", path: "Joined", fromRecord: "g1" }])
  })

  it("gives one folder to one group only, the first in plan order", () => {
    expect(adoptGroupFolders([group("b", "Notes", 1), group("a", "Notes", 1)], [], ["Notes"])).toEqual([{ groupId: "a", path: "Notes" }])
  })

  it("leaves a folder that a job of the page holds, and a nested or unsafe path", () => {
    expect(adoptGroupFolders([group("g1", "Home")], [], ["Home"], new Set(["home"]))).toEqual([])
    expect(adoptGroupFolders([group("g1", "Home")], [], ["Work/Home", "../Home"])).toEqual([])
  })

  it("gives nothing to a group of another name", () => {
    expect(adoptGroupFolders([group("g1", "Work")], [], ["Home"])).toEqual([])
  })
})

describe("folder link joins a folder to a group (unit 34G)", () => {
  let base = ""
  let root = ""
  let storePath = ""
  let trashed: string[] = []

  beforeEach(async () => {
    base = await mkdtemp(path.join(os.tmpdir(), "x-editor-join-test-"))
    root = path.join(base, "x-editor")
    storePath = path.join(base, "user-data", "folder-link.json")
    trashed = []
  })
  afterEach(async () => {
    await rm(base, { recursive: true, force: true })
  })

  function service(): FolderLinkService {
    return new FolderLinkService({
      storePath,
      firstLinkRoot: root,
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

  const file = (relative: string): string => path.join(root, relative)
  const plain = (changes: FolderChange[]): unknown[] => changes.map(({ token: _token, ...rest }) => rest)
  const top = async (): Promise<string[]> => (await readdir(root)).filter((name) => !name.startsWith(".")).sort()

  it("joins a folder of the user to a group with its name, with no second folder", async () => {
    await mkdir(file("Joined"), { recursive: true })
    await writeFile(file("Joined/Inside.md"), "# Inside\n")
    const link = service()
    await link.start()
    await link.setLayout(layout([["a", "Old", "g1"]], [["g1", "Joined"]]))
    expect(await link.write("a", "# Old\n")).toBe("written")
    expect(await top()).toEqual(["Joined"])
    expect((await readdir(file("Joined"))).sort()).toEqual(["Inside.md", "Old.md"])
    expect(loadFolderLinkData(storePath).groups).toMatchObject([{ id: "g1", path: "Joined" }])
    expect(plain(await link.takeChanges())).toEqual([{ kind: "add", title: "Inside", groupId: "g1", text: "# Inside\n" }])
  })

  it("still gives a new folder with no group of its name as a new group", async () => {
    const link = service()
    await link.start()
    await link.setLayout(layout([], [["g1", "Work"]]))
    await mkdir(file("Home"))
    await writeFile(file("Home/List.md"), "- milk\n")
    expect(plain(await link.takeChanges())).toEqual([{ kind: "group-new", name: "Home" }])
    expect(await top()).toEqual(["Home", "Work"])
  })

  it("keeps the folder when its group joins another group on a second Mac", async () => {
    const link = service()
    await link.start()
    await link.setLayout(layout([["a", "Fig One", "g1"]], [["g1", "blog-figures"]]))
    await link.write("a", "# Fig One\n")
    await writeFile(file("blog-figures/fig.png"), "png")
    // The second Mac merged g1 into the folder group g2 (`planGroupMerges`).
    await link.setLayout(layout([["a", "Fig One", "g2"]], [["g2", "blog-figures"]]))
    expect(await top()).toEqual(["blog-figures"])
    expect((await readdir(file("blog-figures"))).sort()).toEqual(["Fig One.md", "fig.png"])
    expect(await readFile(file("blog-figures/fig.png"), "utf8")).toBe("png")
    expect(loadFolderLinkData(storePath).groups).toMatchObject([{ id: "g2", path: "blog-figures" }])
    expect(trashed).toEqual([])
  })

  it("keeps the numbered folder of two groups with one name that the user made in the app", async () => {
    const link = service()
    await link.start()
    await link.setLayout(layout([["a", "One", "g1"], ["b", "Two", "g2"]], [["g1", "Notes"], ["g2", "Notes"]]))
    await link.write("a", "1\n")
    await link.write("b", "2\n")
    expect(await top()).toEqual(["Notes", "Notes 2"])
    expect(await stat(file("Notes 2/Two.md")).then(() => true)).toBe(true)
  })
})
