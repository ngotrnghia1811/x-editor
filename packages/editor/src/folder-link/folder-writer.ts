import { effectiveGroupId, type GroupSummary } from "../documents/document-groups"
import type { DocumentSummary } from "../documents/document-index"
import type { FolderLayout, HostFolderBridge } from "./host-folder-bridge"

// Unit 34C-1: the page side of the linked folder. The page knows the
// documents and turns each one into its Export Markdown text. The main
// process (`packages/desktop/src/main/folder-link/`) picks every path and
// owns every disk change. This module sends three kinds of message:
// - the layout: the id, title, group, and creation time of each document,
//   and the groups, each time the index changes;
// - the text of a document: 2 s after the last change of the open document,
//   and after the offline copy of a closed document changes;
// - the ids of the deleted documents, whose files go to the system trash.
// No DOM code here, so `tests/folder-writer.test.ts` runs it under Node.

// The user chose 2 s (Q-A 9.5).
export const OPEN_DOCUMENT_WRITE_DELAY_MS = 2000

// WHY a short wait for the layout: one action, for example a group delete,
// changes the index a few times in a row. One message covers them all.
export const LAYOUT_DELAY_MS = 300

// WHY a limit: a document switch waits for this flush, and it must not hang
// on a slow disk.
export const FLUSH_LIMIT_MS = 1500

export function buildFolderLayout(documents: readonly DocumentSummary[], groups: readonly GroupSummary[]): FolderLayout {
  const groupIds = new Set(groups.map((group) => group.id))
  return {
    documents: documents.map((document) => ({
      id: document.id,
      title: document.title,
      groupId: effectiveGroupId(document.groupId, groupIds),
      createdAt: document.createdAt,
    })),
    groups: groups.map((group) => ({ id: group.id, name: group.name, order: group.order })),
  }
}

export interface OpenDocumentText {
  id: string
  // Null when the editor of the document is gone.
  text: string | null
}

export interface FolderWriterOptions {
  bridge: Pick<HostFolderBridge, "setLayout" | "write" | "trash">
  listDocuments(): readonly DocumentSummary[]
  listGroups(): readonly GroupSummary[]
  // The open document and its text now, or null when none is open.
  openDocument(): OpenDocumentText | null
  setTimer?: (callback: () => void, ms: number) => unknown
  clearTimer?: (handle: unknown) => void
  log?: (message: string) => void
}

export interface FolderWriter {
  // The index changed. The layout goes out after LAYOUT_DELAY_MS.
  layoutChanged(): void
  // The open document changed. Its text goes out after
  // OPEN_DOCUMENT_WRITE_DELAY_MS with no further change.
  openDocumentChanged(): void
  // The text of the open document goes out now, when a change waits.
  // `always` sends it with no change, for example after a new document
  // opened. `read` gives the document, for the one that closes while
  // `openDocument` already gives null. Waits FLUSH_LIMIT_MS at most.
  flushOpenDocument(always?: boolean, read?: () => OpenDocumentText | null): Promise<void>
  // The text of a document that is not open.
  writeText(id: string, text: string): void
  removed(ids: readonly string[]): void
  // Unit 34C-2: sends the layout now, and resolves when the main process
  // took every message that went out before.
  flushLayout(): Promise<void>
  // Sends what waits and resolves when the main process took every message.
  flushAll(): Promise<void>
  destroy(): void
}

export function createFolderWriter(options: FolderWriterOptions): FolderWriter {
  const setTimer = options.setTimer ?? ((callback: () => void, ms: number) => setTimeout(callback, ms))
  const clearTimer = options.clearTimer ?? ((handle: unknown) => clearTimeout(handle as ReturnType<typeof setTimeout>))
  const log = options.log ?? ((message: string) => console.error(message))
  let layoutTimer: unknown = null
  let openTimer: unknown = null
  let openDirty = false
  let lastLayout = ""
  let destroyed = false
  const outstanding = new Set<Promise<unknown>>()

  function track(promise: Promise<unknown>, what: string): void {
    const settled = promise.catch((error: unknown) => log(`[x-editor] folder link: ${what} failed: ${error instanceof Error ? error.message : String(error)}`))
    outstanding.add(settled)
    void settled.finally(() => outstanding.delete(settled))
  }

  function sendLayout(): void {
    if (layoutTimer !== null) clearTimer(layoutTimer)
    layoutTimer = null
    if (destroyed) return
    const layout = buildFolderLayout(options.listDocuments(), options.listGroups())
    const key = JSON.stringify(layout)
    // WHY: the index changes with each `updatedAt`, a few times a minute
    // while you type. The layout changes only on a title, a group, a new
    // document, or a delete.
    if (key === lastLayout) return
    lastLayout = key
    track(options.bridge.setLayout(layout), "the document list")
  }

  function writeOpen(always: boolean, read: () => OpenDocumentText | null = options.openDocument): void {
    if (openTimer !== null) clearTimer(openTimer)
    openTimer = null
    if (destroyed || (!openDirty && !always)) return
    const open = read()
    // WHY the flag stays: during a document switch no document is open for
    // a moment. The flush of the closing document then sends the change.
    if (!open || open.text === null) return
    openDirty = false
    // The layout first, so the main process knows the place of a new
    // document before its text arrives.
    sendLayout()
    track(options.bridge.write(open.id, open.text), "a write")
  }

  return {
    layoutChanged(): void {
      if (destroyed) return
      if (lastLayout === "") {
        sendLayout()
        return
      }
      if (layoutTimer !== null) clearTimer(layoutTimer)
      layoutTimer = setTimer(sendLayout, LAYOUT_DELAY_MS)
    },
    openDocumentChanged(): void {
      if (destroyed) return
      openDirty = true
      if (openTimer !== null) clearTimer(openTimer)
      openTimer = setTimer(() => writeOpen(false), OPEN_DOCUMENT_WRITE_DELAY_MS)
    },
    async flushOpenDocument(always = false, read?: () => OpenDocumentText | null): Promise<void> {
      writeOpen(always, read)
      let timer: unknown = null
      await Promise.race([
        Promise.all([...outstanding]),
        new Promise<void>((resolve) => {
          timer = setTimer(resolve, FLUSH_LIMIT_MS)
        }),
      ])
      if (timer !== null) clearTimer(timer)
    },
    writeText(id: string, text: string): void {
      if (destroyed) return
      track(options.bridge.write(id, text), "a write")
    },
    removed(ids: readonly string[]): void {
      if (destroyed || ids.length === 0) return
      track(options.bridge.trash([...ids]), "a delete")
    },
    async flushLayout(): Promise<void> {
      sendLayout()
      await Promise.all([...outstanding])
    },
    async flushAll(): Promise<void> {
      sendLayout()
      writeOpen(false)
      await Promise.all([...outstanding])
    },
    destroy(): void {
      destroyed = true
      if (layoutTimer !== null) clearTimer(layoutTimer)
      if (openTimer !== null) clearTimer(openTimer)
    },
  }
}
