import { describe, expect, it } from "vitest"
import { createFolderChangeRunner, type FolderChangeDependencies } from "../src/folder-link/folder-changes"
import { readFolderChanges, type ChangeOutcome, type FolderChange } from "../src/folder-link/host-folder-bridge"

// Unit 34C-2: the page side of the Finder direction
// (`src/folder-link/folder-changes.ts`). Every effect is a fake that writes
// one line into `steps`, so each test checks the order.

const TOKEN = "3bea491f-9470-4b9a-8cab-59d41e561cbd"

function harness(batches: FolderChange[][], options: { documents?: string[]; groups?: string[]; mergeOutcome?: ChangeOutcome; failSeed?: boolean } = {}) {
  const steps: string[] = []
  const documents = new Set(options.documents ?? [])
  const groups = new Set(options.groups ?? [])
  let takes = 0
  const deps: FolderChangeDependencies = {
    bridge: {
      takeChanges: async () => {
        takes += 1
        return batches.shift() ?? []
      },
      changeDone: async (token, outcome) => {
        steps.push(`done ${token.slice(0, 4)} ${JSON.stringify(outcome)}`)
        return null
      },
    },
    hasDocument: (id) => documents.has(id),
    hasGroup: (id) => groups.has(id),
    createGroup: (name) => {
      steps.push(`createGroup ${name}`)
      groups.add("g-new")
      return "g-new"
    },
    renameGroup: (id, name) => {
      steps.push(`renameGroup ${id} ${name}`)
      return true
    },
    renameDocument: (id, title) => {
      steps.push(`rename ${id} ${title}`)
      return true
    },
    setDocumentGroup: (id, groupId) => {
      steps.push(`group ${id} ${groupId}`)
      return true
    },
    createDocument: (id, title) => {
      steps.push(`create ${id} ${title}`)
      documents.add(id)
    },
    flushLayout: async () => {
      steps.push("flush")
    },
    deleteDocument: async (id) => {
      steps.push(`delete ${id}`)
    },
    deleteGroup: async (id) => {
      steps.push(`deleteGroup ${id}`)
    },
    mergeEdit: async (change) => {
      steps.push(`merge ${change.id} ${change.base === null ? "no-base" : "base"}`)
      return options.mergeOutcome ?? { outcome: "done", text: "merged\n" }
    },
    seedDocument: async (id, text) => {
      if (options.failSeed === true) throw new Error("disk full")
      steps.push(`seed ${id} ${JSON.stringify(text)}`)
    },
    newId: () => "n1",
    log: (message) => steps.push(`log ${message}`),
  }
  return { runner: createFolderChangeRunner(deps), steps, takes: () => takes }
}

describe("folder change runner (unit 34C-2)", () => {
  it("makes a new document: state first, then the answer, then the list", async () => {
    const probe = harness([[{ token: TOKEN, kind: "add", title: "Plan", groupId: "g1", text: "# Plan\n" }]], { groups: ["g1"] })
    await probe.runner.run()
    expect(probe.steps).toEqual(['seed n1 "# Plan\\n"', `done 3bea {"outcome":"done","id":"n1"}`, "create n1 Plan", "group n1 g1", "flush"])
  })

  it("puts a new document of an unknown group at the top", async () => {
    const probe = harness([[{ token: TOKEN, kind: "add", title: "Plan", groupId: "gone", text: "x\n" }]])
    await probe.runner.run()
    expect(probe.steps).not.toContain("group n1 gone")
  })

  it("renames and moves a document, then sends the list, then answers", async () => {
    const probe = harness([[{ token: TOKEN, kind: "rename", id: "a", title: "Shopping", moved: true, groupId: "g1" }]], { documents: ["a"], groups: ["g1"] })
    await probe.runner.run()
    expect(probe.steps).toEqual(["rename a Shopping", "group a g1", "flush", `done 3bea {"outcome":"done"}`])
  })

  it("keeps the title on a move (title null)", async () => {
    const probe = harness([[{ token: TOKEN, kind: "rename", id: "a", title: null, moved: true, groupId: null }]], { documents: ["a"] })
    await probe.runner.run()
    expect(probe.steps).toEqual(["group a null", "flush", `done 3bea {"outcome":"done"}`])
  })

  it("sends a deleted file to the normal delete", async () => {
    const probe = harness([[{ token: TOKEN, kind: "delete", id: "a" }]], { documents: ["a"] })
    await probe.runner.run()
    expect(probe.steps).toEqual(["delete a", `done 3bea {"outcome":"done"}`])
  })

  it("makes, renames and deletes groups", async () => {
    const probe = harness([
      [{ token: TOKEN, kind: "group-new", name: "Home" }],
      [{ token: TOKEN, kind: "group-rename", id: "g1", name: "Job" }],
      [{ token: TOKEN, kind: "group-delete", id: "g1" }],
    ], { groups: ["g1"] })
    await probe.runner.run()
    expect(probe.steps).toEqual([
      "createGroup Home",
      "flush",
      `done 3bea {"outcome":"done","id":"g-new"}`,
      "renameGroup g1 Job",
      "flush",
      `done 3bea {"outcome":"done"}`,
      "deleteGroup g1",
      "flush",
      `done 3bea {"outcome":"done"}`,
    ])
  })

  it("merges an edit and answers with the merged text", async () => {
    const probe = harness([[{ token: TOKEN, kind: "edit", id: "a", text: "file\n", base: null }]], { documents: ["a"] })
    await probe.runner.run()
    expect(probe.steps).toEqual(["merge a no-base", `done 3bea {"outcome":"done","text":"merged\\n"}`])
  })

  it("stops on a round where every change waits", async () => {
    const edit: FolderChange = { token: TOKEN, kind: "edit", id: "a", text: "file\n", base: "b\n" }
    const probe = harness([[edit], [edit], [edit]], { documents: ["a"], mergeOutcome: { outcome: "later" } })
    await probe.runner.run()
    expect(probe.takes()).toBe(1)
  })

  it("answers failed for a document that is not in the app", async () => {
    const probe = harness([[{ token: TOKEN, kind: "edit", id: "x", text: "file\n", base: null }]])
    await probe.runner.run()
    expect(probe.steps).toEqual([`done 3bea {"outcome":"failed","reason":"The document is not in x-editor."}`])
  })

  it("answers failed with the reason when a step throws", async () => {
    const probe = harness([[{ token: TOKEN, kind: "add", title: "Plan", groupId: null, text: "x\n" }]], { failSeed: true })
    await probe.runner.run()
    expect(probe.steps.at(-1)).toBe(`done 3bea {"outcome":"failed","reason":"x-editor could not take the change: disk full"}`)
    expect(probe.steps.some((step) => step.startsWith("create"))).toBe(false)
  })

  it("runs once more when a notice comes during a run", async () => {
    const probe = harness([[], []])
    const first = probe.runner.run()
    const second = probe.runner.run()
    await Promise.all([first, second])
    expect(probe.takes()).toBe(2)
  })
})

describe("folder change messages of the page (unit 34C-2)", () => {
  it("keeps only valid changes", () => {
    const valid = { token: TOKEN, kind: "delete", id: "a" }
    expect(readFolderChanges([valid, { token: TOKEN, kind: "explode" }, null, { kind: "delete", id: "a" }])).toEqual([valid])
    expect(readFolderChanges("nope")).toEqual([])
  })
})
