import { describe, expect, it, vi } from "vitest"
import { createStatusPathSource, groupNameOfDocument, type StatusPathSourceDeps } from "../src/word-count/status-path-source"

function deps(overrides: Partial<StatusPathSourceDeps> = {}): StatusPathSourceDeps {
  return {
    room: "doc-1",
    openedId: null,
    indexTitle: () => "Plan",
    indexGroupName: () => "Work",
    subscribeChanges: () => () => undefined,
    ...overrides,
  }
}

describe("createStatusPathSource (Unit 38J)", () => {
  it("builds the relative path with no host bridge (the iPad)", async () => {
    expect(await createStatusPathSource(deps()).read()).toBe("Work/Plan.md")
  })

  it("follows a rename and a move of the index", async () => {
    let title = "Plan"
    let group: string | null = "Work"
    const source = createStatusPathSource(deps({ indexTitle: () => title, indexGroupName: () => group }))
    expect(await source.read()).toBe("Work/Plan.md")
    title = "Plan B"
    expect(await source.read()).toBe("Work/Plan B.md")
    group = null
    expect(await source.read()).toBe("Plan B.md")
  })

  it("shows nothing for a document that the index does not know", async () => {
    expect(await createStatusPathSource(deps({ indexTitle: () => null })).read()).toBeNull()
  })

  it("asks the main process for the real path in the desktop app", async () => {
    const hostDocumentPath = vi.fn(async () => "/Users/me/x-editor/Work/Plan.md")
    const source = createStatusPathSource(deps({ hostDocumentPath, indexTitle: () => "ignored" }))
    expect(await source.read()).toBe("/Users/me/x-editor/Work/Plan.md")
    expect(hostDocumentPath).toHaveBeenCalledWith("doc-1")
  })

  it("shows nothing in the desktop app when no folder is linked", async () => {
    const source = createStatusPathSource(deps({ hostDocumentPath: async () => null }))
    expect(await source.read()).toBeNull()
  })

  it("shows nothing when the main process refuses or sends a value that is not a path", async () => {
    expect(await createStatusPathSource(deps({ hostDocumentPath: async () => 42 })).read()).toBeNull()
    expect(await createStatusPathSource(deps({ hostDocumentPath: async () => "" })).read()).toBeNull()
    expect(
      await createStatusPathSource(
        deps({
          hostDocumentPath: async () => {
            throw new Error("Refused")
          },
        }),
      ).read(),
    ).toBeNull()
  })

  it("uses the real path of an Opened row and never the sync folder", async () => {
    const hostDocumentPath = vi.fn(async () => "/sync/never.md")
    const hostOpenedPath = vi.fn(async () => "/Users/me/Desktop/notes.md")
    const source = createStatusPathSource(deps({ room: "__opened-abc", openedId: "abc", hostDocumentPath, hostOpenedPath }))
    expect(await source.read()).toBe("/Users/me/Desktop/notes.md")
    expect(hostOpenedPath).toHaveBeenCalledWith("abc")
    expect(hostDocumentPath).not.toHaveBeenCalled()
  })

  it("shows nothing for an Opened row when the file is not known", async () => {
    const source = createStatusPathSource(deps({ room: "__opened-abc", openedId: "abc", hostOpenedPath: async () => null }))
    expect(await source.read()).toBeNull()
  })

  it("passes the subscription and the reveal action through", () => {
    const stop = vi.fn()
    const subscribeChanges = vi.fn(() => stop)
    const run = vi.fn()
    const source = createStatusPathSource(deps({ subscribeChanges, reveal: { label: "Show in Finder", run } }))
    const listener = (): void => undefined
    source.subscribe(listener)()
    expect(subscribeChanges).toHaveBeenCalledWith(listener)
    expect(stop).toHaveBeenCalledTimes(1)
    expect(source.reveal?.label).toBe("Show in Finder")
  })

  it("has no reveal action when none is given (the iPad)", () => {
    expect(createStatusPathSource(deps()).reveal).toBeUndefined()
  })
})

describe("groupNameOfDocument", () => {
  const groups = [
    { id: "g1", name: "Work" },
    { id: "g2", name: "Home" },
  ]

  it("finds the name of the group", () => {
    expect(groupNameOfDocument("g2", groups)).toBe("Home")
  })

  it("gives null for no group and for a group that is gone", () => {
    expect(groupNameOfDocument(undefined, groups)).toBeNull()
    expect(groupNameOfDocument("gone", groups)).toBeNull()
  })
})
