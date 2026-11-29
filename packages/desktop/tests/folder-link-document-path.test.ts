import { mkdtemp, rm } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { FolderLinkService } from "../src/main/folder-link/folder-link-service"
import type { FolderLayout } from "../src/main/folder-link/folder-plan"

// Unit 38J (Q-A 38.2): the full path of the file of a document, for the status
// line of the page.
describe("folder link document path (unit 38J)", () => {
  let base = ""
  let root = ""
  let storePath = ""

  beforeEach(async () => {
    base = await mkdtemp(path.join(os.tmpdir(), "x-editor-folder-docpath-"))
    root = path.join(base, "x-editor")
    storePath = path.join(base, "user-data", "folder-link.json")
  })
  afterEach(async () => {
    await rm(base, { recursive: true, force: true })
  })

  function service(): FolderLinkService {
    return new FolderLinkService({ storePath, firstLinkRoot: root, platform: "darwin", trashItem: async (absolute) => rm(absolute, { recursive: true }) })
  }

  function layout(documents: Array<[string, string, string | null]>, groups: Array<[string, string]> = []): FolderLayout {
    return {
      documents: documents.map(([id, title, groupId], index) => ({ id, title, groupId, createdAt: index + 1 })),
      groups: groups.map(([id, name], index) => ({ id, name, order: index })),
    }
  }

  it("gives the absolute path of the written file, at the top and in a group folder", async () => {
    const link = service()
    await link.start()
    const linked = (await link.status()).root
    expect(linked).not.toBeNull()
    await link.setLayout(layout([["top", "Top", null], ["in", "Inside", "g1"]], [["g1", "BLOGPOST"]]))
    await link.write("top", "# Top\n")
    await link.write("in", "# Inside\n")
    expect(link.documentPath("top")).toBe(path.join(linked ?? "", "Top.md"))
    expect(link.documentPath("in")).toBe(path.join(linked ?? "", "BLOGPOST", "Inside.md"))
  })

  it("gives the planned path before the file is written", async () => {
    const link = service()
    await link.start()
    const linked = (await link.status()).root ?? ""
    await link.setLayout(layout([["in", "Inside", "g1"]], [["g1", "Work"]]))
    expect(link.documentPath("in")).toBe(path.join(linked, "Work", "Inside.md"))
  })

  it("gives the real name when a number was added after a name clash", async () => {
    const link = service()
    await link.start()
    const linked = (await link.status()).root ?? ""
    await link.setLayout(layout([["a", "Same", null], ["b", "Same", null]]))
    await link.write("a", "# A\n")
    await link.write("b", "# B\n")
    expect(link.documentPath("a")).toBe(path.join(linked, "Same.md"))
    expect(link.documentPath("b")).toBe(path.join(linked, "Same 2.md"))
  })

  it("follows a rename and a move after the layout is sent again", async () => {
    const link = service()
    await link.start()
    const linked = (await link.status()).root ?? ""
    await link.setLayout(layout([["a", "Old", null]]))
    await link.write("a", "# A\n")
    expect(link.documentPath("a")).toBe(path.join(linked, "Old.md"))
    await link.setLayout(layout([["a", "New", "g1"]], [["g1", "Work"]]))
    expect(link.documentPath("a")).toBe(path.join(linked, "Work", "New.md"))
  })

  it("gives null for an unknown document", async () => {
    const link = service()
    await link.start()
    expect(link.documentPath("nobody")).toBeNull()
  })

  it("gives null when no folder is linked", async () => {
    const link = new FolderLinkService({ storePath, firstLinkRoot: null, platform: "darwin", trashItem: async () => undefined })
    await link.start()
    expect(link.documentPath("any")).toBeNull()
  })
})
