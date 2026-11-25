import { describe, expect, it } from "vitest"
import * as Y from "yjs"
import {
  createFolderGroupEntry,
  createGroupEntry,
  findGroupByName,
  folderGroupId,
  groupNameKey,
  GROUPS_MAP_NAME,
  listGroups,
  mergeGroupEntry,
  planGroupMerges,
  renameGroupEntry,
  setGroupColorTagEntry,
  type GroupsMap,
} from "../src/documents/document-groups"
import { createDocumentEntry, DOCUMENTS_MAP_NAME, listDocuments, setDocumentGroupEntry, snapshotDocumentEntry, watchGroupMerges, type DocumentsMap } from "../src/documents/document-index"
import { isGroupId } from "../src/documents/index-fields"
import { createFolderChangeRunner, type FolderChangeDependencies } from "../src/folder-link/folder-changes"

// Unit 34G (Q-A 20.2): a new folder of the sync folder with the name of a
// group joins that group. Two Macs that see the same new folder at the same
// time end with one group. These tests run the rules on bare `Y.Doc` objects
// and sync two of them the way the hub does.

interface Machine {
  doc: Y.Doc
  documents: DocumentsMap
  groups: GroupsMap
}

function machine(): Machine {
  const doc = new Y.Doc()
  return { doc, documents: doc.getMap(DOCUMENTS_MAP_NAME), groups: doc.getMap(GROUPS_MAP_NAME) }
}

function sync(a: Machine, b: Machine): void {
  Y.applyUpdate(b.doc, Y.encodeStateAsUpdate(a.doc, Y.encodeStateVector(b.doc)))
  Y.applyUpdate(a.doc, Y.encodeStateAsUpdate(b.doc, Y.encodeStateVector(a.doc)))
}

function place(m: Machine, title: string, groupId: string): string {
  const id = createDocumentEntry(m.documents, { title })
  setDocumentGroupEntry(m.documents, id, groupId)
  return id
}

const groupOf = (m: Machine, id: string): string | undefined => snapshotDocumentEntry(m.documents, id)?.groupId

async function settle(): Promise<void> {
  await Promise.resolve()
  await Promise.resolve()
}

describe("the name key and the folder id (unit 34G)", () => {
  it("gives one key for names that differ only in case, spaces, or Unicode form", () => {
    expect(groupNameKey("Blog Figures")).toBe("blog figures")
    expect(groupNameKey("  blog   FIGURES ")).toBe("blog figures")
    expect(groupNameKey("Caf\u0065\u0301")).toBe(groupNameKey("Caf\u00e9"))
    expect(groupNameKey("   ")).toBeNull()
  })

  it("gives the same folder id on every machine, in the shape of a group id", () => {
    const id = folderGroupId("blog-figures")
    expect(id).toMatch(/^folder-[0-9a-f]{16}$/)
    expect(isGroupId(id ?? "")).toBe(true)
    expect(folderGroupId("BLOG-figures")).toBe(id)
    expect(folderGroupId("Caf\u0065\u0301")).toBe(folderGroupId("Caf\u00e9"))
    expect(folderGroupId("blog-figure")).not.toBe(id)
    expect(folderGroupId("")).toBeNull()
  })
})

describe("a new folder joins a group with its name (unit 34G)", () => {
  it("joins a group that the user made with the same name, and makes no second group", () => {
    const m = machine()
    const user = createGroupEntry(m.groups, "Blog Figures") ?? ""
    expect(createFolderGroupEntry(m.groups, "blog figures")).toBe(user)
    expect(listGroups(m.groups).map((group) => group.id)).toEqual([user])
  })

  it("makes the group of the folder id for a new name, and joins it the next time", () => {
    const m = machine()
    const id = createFolderGroupEntry(m.groups, "blog-figures")
    expect(id).toBe(folderGroupId("blog-figures"))
    expect(createFolderGroupEntry(m.groups, "Blog-Figures")).toBe(id)
    expect(listGroups(m.groups)).toHaveLength(1)
  })

  it("prefers the group of the folder id when two groups have the name", () => {
    const m = machine()
    createGroupEntry(m.groups, "Notes")
    const folder = createFolderGroupEntry(m.groups, "Other") ?? ""
    renameGroupEntry(m.groups, folder, "Notes")
    // A renamed group keeps its id, so this id is not the folder id of "Notes".
    expect(findGroupByName(m.groups, "notes")).not.toBe(folder)
    const real = createGroupEntry(m.groups, "Notes", folderGroupId("Notes") ?? "") ?? ""
    expect(findGroupByName(m.groups, "NOTES")).toBe(real)
  })

  it("uses a random id when a renamed group holds the folder id", () => {
    const m = machine()
    const first = createFolderGroupEntry(m.groups, "Inbox") ?? ""
    renameGroupEntry(m.groups, first, "Archive")
    const second = createFolderGroupEntry(m.groups, "Inbox") ?? ""
    expect(second).not.toBe(first)
    expect(listGroups(m.groups).map((group) => group.name).sort()).toEqual(["Archive", "Inbox"])
  })

  it("gives one group when two machines make the same folder group before a sync", () => {
    const a = machine()
    const b = machine()
    const groupA = createFolderGroupEntry(a.groups, "blog-figures") ?? ""
    const groupB = createFolderGroupEntry(b.groups, "blog-figures") ?? ""
    const docA = place(a, "Fig One", groupA)
    const docB = place(b, "Fig One", groupB)
    sync(a, b)
    expect(groupA).toBe(groupB)
    for (const m of [a, b]) {
      expect(listGroups(m.groups).map((group) => group.name)).toEqual(["blog-figures"])
      expect(groupOf(m, docA)).toBe(groupA)
      expect(groupOf(m, docB)).toBe(groupA)
      expect(planGroupMerges(m.groups)).toEqual([])
    }
  })
})

describe("the merge of a group into the folder group (unit 34G)", () => {
  it("merges a group with the name of a folder group into the folder group", () => {
    const m = machine()
    const other = createGroupEntry(m.groups, "Blog-Figures") ?? ""
    const folder = createGroupEntry(m.groups, "blog-figures", folderGroupId("blog-figures") ?? "") ?? ""
    expect(planGroupMerges(m.groups)).toEqual([{ from: other, into: folder }])
  })

  it("keeps two groups with the same name that the user made in the app apart", () => {
    const m = machine()
    createGroupEntry(m.groups, "New group")
    createGroupEntry(m.groups, "New group")
    createGroupEntry(m.groups, "Notes")
    createGroupEntry(m.groups, "notes")
    expect(planGroupMerges(m.groups)).toEqual([])
  })

  it("moves the documents and the color tag, removes the old group, and deletes no document", () => {
    const m = machine()
    const other = createGroupEntry(m.groups, "Figures") ?? ""
    setGroupColorTagEntry(m.groups, other, "blue")
    const folder = createGroupEntry(m.groups, "Figures", folderGroupId("Figures") ?? "") ?? ""
    const one = place(m, "One", other)
    const two = place(m, "Two", folder)
    const loose = createDocumentEntry(m.documents, { title: "Loose" })
    expect(mergeGroupEntry(m.groups, m.documents, other, folder)).toBe(true)
    expect(listGroups(m.groups)).toEqual([{ id: folder, name: "Figures", order: 1, colorTag: "blue" }])
    expect(groupOf(m, one)).toBe(folder)
    expect(groupOf(m, two)).toBe(folder)
    expect(groupOf(m, loose)).toBeUndefined()
    expect(listDocuments(m.documents)).toHaveLength(3)
    expect(mergeGroupEntry(m.groups, m.documents, other, folder)).toBe(false)
  })

  it("keeps the color tag of the folder group when both have one", () => {
    const m = machine()
    const other = createGroupEntry(m.groups, "Figures") ?? ""
    const folder = createGroupEntry(m.groups, "Figures", folderGroupId("Figures") ?? "") ?? ""
    setGroupColorTagEntry(m.groups, other, "blue")
    setGroupColorTagEntry(m.groups, folder, "red")
    mergeGroupEntry(m.groups, m.documents, other, folder)
    expect(listGroups(m.groups)[0]?.colorTag).toBe("red")
  })

  it("ends with one group on both machines when one joins a group and the other makes the folder group", async () => {
    const a = machine()
    const b = machine()
    const stopA = watchGroupMerges(a.doc, a.groups, a.documents)
    const stopB = watchGroupMerges(b.doc, b.groups, b.documents)
    // Machine A has a group "Joined" from before. Machine B has not synced
    // yet, sees the folder "Joined", and makes the folder group.
    const old = createGroupEntry(a.groups, "Joined") ?? ""
    const docA = place(a, "Old", old)
    const folder = createFolderGroupEntry(b.groups, "Joined") ?? ""
    const docB = place(b, "Inside", folder)
    sync(a, b)
    await settle()
    sync(a, b)
    for (const m of [a, b]) {
      expect(listGroups(m.groups).map((group) => group.id)).toEqual([folder])
      expect(groupOf(m, docA)).toBe(folder)
      expect(groupOf(m, docB)).toBe(folder)
    }
    stopA()
    stopB()
  })
})

describe("the change runner uses the join path for a new folder (unit 34G)", () => {
  function deps(steps: string[], withFolderGroup: boolean): FolderChangeDependencies {
    return {
      bridge: {
        takeChanges: async () => (steps.length === 0 ? [{ token: "3bea491f-9470-4b9a-8cab-59d41e561cbd", kind: "group-new", name: "Home" }] : []),
        changeDone: async (_token, outcome) => {
          steps.push(`done ${JSON.stringify(outcome)}`)
          return null
        },
      },
      hasDocument: () => false,
      hasGroup: () => true,
      createGroup: (name) => {
        steps.push(`createGroup ${name}`)
        return "g-random"
      },
      ...(withFolderGroup
        ? {
            createFolderGroup: (name: string) => {
              steps.push(`createFolderGroup ${name}`)
              return "g-joined"
            },
          }
        : {}),
      renameGroup: () => true,
      renameDocument: () => true,
      setDocumentGroup: () => true,
      createDocument: () => undefined,
      flushLayout: async () => {
        steps.push("flush")
      },
      deleteDocument: async () => undefined,
      deleteGroup: async () => undefined,
      mergeEdit: async () => ({ outcome: "done" }),
      seedDocument: async () => undefined,
      newId: () => "n1",
      log: () => undefined,
    }
  }

  it("calls createFolderGroup and never createGroup when the page gives it", async () => {
    const steps: string[] = []
    await createFolderChangeRunner(deps(steps, true)).run()
    expect(steps).toEqual(["createFolderGroup Home", "flush", `done {"outcome":"done","id":"g-joined"}`])
  })

  it("falls back to createGroup without it", async () => {
    const steps: string[] = []
    await createFolderChangeRunner(deps(steps, false)).run()
    expect(steps).toEqual(["createGroup Home", "flush", `done {"outcome":"done","id":"g-random"}`])
  })
})
