import { describe, expect, it } from "vitest"
import type { GroupSummary } from "../src/documents/document-groups"
import type { DocumentSummary } from "../src/documents/document-index"
import {
  buildFolderLayout,
  createFolderWriter,
  FLUSH_LIMIT_MS,
  LAYOUT_DELAY_MS,
  OPEN_DOCUMENT_WRITE_DELAY_MS,
  type OpenDocumentText,
} from "../src/folder-link/folder-writer"
import type { FolderLayout } from "../src/folder-link/host-folder-bridge"

// Unit 34C-1: the page side of the linked folder, with a fake clock and a
// fake bridge. The main process side has its own tests in packages/desktop.

function summary(id: string, title: string, extra: Partial<DocumentSummary> = {}): DocumentSummary {
  return { id, title, titleIsExplicit: true, createdAt: 1, updatedAt: 1, pinned: false, ...extra }
}

interface FakeClock {
  setTimer: (callback: () => void, ms: number) => unknown
  clearTimer: (handle: unknown) => void
  advance(ms: number): void
}

function fakeClock(): FakeClock {
  let now = 0
  let next = 1
  const timers = new Map<number, { at: number; callback: () => void }>()
  return {
    setTimer(callback, ms) {
      const id = next++
      timers.set(id, { at: now + ms, callback })
      return id
    },
    clearTimer(handle) {
      timers.delete(handle as number)
    },
    advance(ms) {
      const end = now + ms
      for (;;) {
        const due = [...timers.entries()].filter(([, timer]) => timer.at <= end).sort((a, b) => a[1].at - b[1].at)[0]
        if (!due) break
        timers.delete(due[0])
        now = due[1].at
        due[1].callback()
      }
      now = end
    },
  }
}

interface Harness {
  clock: FakeClock
  layouts: FolderLayout[]
  writes: { id: string; text: string }[]
  trashed: string[][]
  documents: DocumentSummary[]
  groups: GroupSummary[]
  open: { value: OpenDocumentText | null }
  writer: ReturnType<typeof createFolderWriter>
}

function harness(): Harness {
  const clock = fakeClock()
  const layouts: FolderLayout[] = []
  const writes: { id: string; text: string }[] = []
  const trashed: string[][] = []
  const documents: DocumentSummary[] = [summary("a", "Alpha")]
  const groups: GroupSummary[] = []
  const open: { value: OpenDocumentText | null } = { value: null }
  const writer = createFolderWriter({
    bridge: {
      setLayout: async (layout) => {
        layouts.push(layout)
        return { ok: true }
      },
      write: async (id, text) => {
        writes.push({ id, text })
        return { ok: true }
      },
      trash: async (ids) => {
        trashed.push(ids)
        return { ok: true }
      },
    },
    listDocuments: () => documents,
    listGroups: () => groups,
    openDocument: () => open.value,
    setTimer: clock.setTimer,
    clearTimer: clock.clearTimer,
    log: () => undefined,
  })
  return { clock, layouts, writes, trashed, documents, groups, open, writer }
}

describe("the layout that goes to the main process", () => {
  it("names each document with its title, group, and creation time, and each group with its name and order", () => {
    const groups: GroupSummary[] = [{ id: "g1", name: "Work", order: 0 }]
    const layout = buildFolderLayout([summary("a", "Alpha", { groupId: "g1", createdAt: 5 }), summary("b", "Beta")], groups)
    expect(layout).toEqual({
      documents: [
        { id: "a", title: "Alpha", groupId: "g1", createdAt: 5 },
        { id: "b", title: "Beta", groupId: null, createdAt: 1 },
      ],
      groups: [{ id: "g1", name: "Work", order: 0 }],
    })
  })

  it("puts a document of a group that is gone at the top of the folder", () => {
    const layout = buildFolderLayout([summary("a", "Alpha", { groupId: "gone" })], [])
    expect(layout.documents[0]?.groupId).toBeNull()
  })

  it("sends the first layout at once, then waits LAYOUT_DELAY_MS and sends one layout for many changes", () => {
    const h = harness()
    h.writer.layoutChanged()
    expect(h.layouts).toHaveLength(1)
    h.documents.push(summary("b", "Beta"))
    h.writer.layoutChanged()
    h.documents.push(summary("c", "Gamma"))
    h.writer.layoutChanged()
    h.clock.advance(LAYOUT_DELAY_MS - 1)
    expect(h.layouts).toHaveLength(1)
    h.clock.advance(1)
    expect(h.layouts).toHaveLength(2)
    expect(h.layouts[1]?.documents.map((document) => document.id)).toEqual(["a", "b", "c"])
  })

  it("sends nothing when only the edit time of a document changed", () => {
    const h = harness()
    h.writer.layoutChanged()
    const first = h.documents[0]
    if (first) first.updatedAt = 99
    h.writer.layoutChanged()
    h.clock.advance(LAYOUT_DELAY_MS)
    expect(h.layouts).toHaveLength(1)
  })
})

describe("the text of the open document", () => {
  it("goes out 2 s after the last change, not before", () => {
    const h = harness()
    expect(OPEN_DOCUMENT_WRITE_DELAY_MS).toBe(2000)
    h.open.value = { id: "a", text: "# Alpha\n" }
    h.writer.openDocumentChanged()
    h.clock.advance(1500)
    h.writer.openDocumentChanged()
    h.clock.advance(1999)
    expect(h.writes).toEqual([])
    h.clock.advance(1)
    expect(h.writes).toEqual([{ id: "a", text: "# Alpha\n" }])
  })

  it("sends the layout before the text, so the main process knows the place of a new document", () => {
    const h = harness()
    h.open.value = { id: "a", text: "x\n" }
    h.writer.openDocumentChanged()
    h.clock.advance(OPEN_DOCUMENT_WRITE_DELAY_MS)
    expect(h.layouts).toHaveLength(1)
    expect(h.writes).toHaveLength(1)
  })

  it("sends a waiting change at once on a flush, and nothing when no change waits", async () => {
    const h = harness()
    h.open.value = { id: "a", text: "one\n" }
    await h.writer.flushOpenDocument()
    expect(h.writes).toEqual([])
    h.writer.openDocumentChanged()
    await h.writer.flushOpenDocument()
    expect(h.writes).toEqual([{ id: "a", text: "one\n" }])
    h.clock.advance(OPEN_DOCUMENT_WRITE_DELAY_MS)
    expect(h.writes).toHaveLength(1)
  })

  it("sends the text with no change when asked, for a document that just opened", async () => {
    const h = harness()
    h.open.value = { id: "a", text: "one\n" }
    await h.writer.flushOpenDocument(true)
    expect(h.writes).toEqual([{ id: "a", text: "one\n" }])
  })

  it("reads the closing document from `read` during a document switch", async () => {
    const h = harness()
    h.open.value = null
    h.writer.openDocumentChanged()
    await h.writer.flushOpenDocument(false, () => ({ id: "a", text: "closing\n" }))
    expect(h.writes).toEqual([{ id: "a", text: "closing\n" }])
  })

  it("keeps the change while no editor gives a text, and sends it when the text comes", async () => {
    const h = harness()
    h.open.value = { id: "a", text: null }
    h.writer.openDocumentChanged()
    h.clock.advance(OPEN_DOCUMENT_WRITE_DELAY_MS)
    expect(h.writes).toEqual([])
    h.open.value = { id: "a", text: "late\n" }
    await h.writer.flushOpenDocument()
    expect(h.writes).toEqual([{ id: "a", text: "late\n" }])
  })

  it("does not wait longer than FLUSH_LIMIT_MS for a main process that does not answer", async () => {
    const clock = fakeClock()
    const writer = createFolderWriter({
      bridge: {
        setLayout: () => new Promise(() => undefined),
        write: () => new Promise(() => undefined),
        trash: () => new Promise(() => undefined),
      },
      listDocuments: () => [summary("a", "Alpha")],
      listGroups: () => [],
      openDocument: () => ({ id: "a", text: "x\n" }),
      setTimer: clock.setTimer,
      clearTimer: clock.clearTimer,
      log: () => undefined,
    })
    let done = false
    const flush = writer.flushOpenDocument(true).then(() => {
      done = true
    })
    await Promise.resolve()
    expect(done).toBe(false)
    clock.advance(FLUSH_LIMIT_MS)
    await flush
    expect(done).toBe(true)
  })
})

describe("closed documents and deletes", () => {
  it("sends the text of a closed document at once", () => {
    const h = harness()
    h.writer.writeText("b", "# Beta\n")
    expect(h.writes).toEqual([{ id: "b", text: "# Beta\n" }])
  })

  it("sends the ids of deleted documents, and nothing for an empty list", () => {
    const h = harness()
    h.writer.removed([])
    h.writer.removed(["a", "b"])
    expect(h.trashed).toEqual([["a", "b"]])
  })

  it("sends nothing after destroy", async () => {
    const h = harness()
    h.writer.destroy()
    h.writer.layoutChanged()
    h.writer.writeText("a", "x")
    h.writer.removed(["a"])
    h.open.value = { id: "a", text: "x" }
    h.writer.openDocumentChanged()
    h.clock.advance(OPEN_DOCUMENT_WRITE_DELAY_MS)
    await h.writer.flushAll()
    expect(h.layouts).toEqual([])
    expect(h.writes).toEqual([])
    expect(h.trashed).toEqual([])
  })

  it("logs a failed message and goes on", async () => {
    const logs: string[] = []
    const writer = createFolderWriter({
      bridge: {
        setLayout: async () => ({ ok: true }),
        write: async () => {
          throw new Error("disk full")
        },
        trash: async () => ({ ok: true }),
      },
      listDocuments: () => [],
      listGroups: () => [],
      openDocument: () => null,
      log: (message) => logs.push(message),
    })
    writer.writeText("a", "x")
    await writer.flushAll()
    expect(logs).toEqual(["[x-editor] folder link: a write failed: disk full"])
  })
})
