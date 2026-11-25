import { readWriteResult, type HostOpenedBridge, type WriteResult } from "./host-opened-bridge"

// Unit 35B: the page side of the save-back (Q-A 14.7). The open document
// that has a file on this Mac sends its Export Markdown text 2 s after the
// last change, when the user switches to another document, and at the quit.
// A closed linked document sends its text after its offline copy changes.
// The main process (`opened-service.ts`) decides whether the file gets the
// text. It never writes a text that the document did not change, and it
// never writes over a file that changed outside.
// No DOM code here, so `tests/opened-writer.test.ts` runs it under Node.

// The user chose 2 s for the sync folder (Q-A 9.5). The Opened section uses
// the same wait (Q-A 14.7).
export const OPENED_WRITE_DELAY_MS = 2000

// WHY a limit: a document switch waits for this flush, and it must not hang
// on a slow disk.
export const OPENED_FLUSH_LIMIT_MS = 1500

export interface OpenedDocumentText {
  // The id of the entry in the main process.
  id: string
  // Null when the editor of the document is gone.
  text: string | null
}

export interface OpenedWriterOptions {
  bridge: Pick<HostOpenedBridge, "write">
  // The open document and its text now, or null when the open document has no
  // file on this Mac.
  openDocument(): OpenedDocumentText | null
  // The main process gave an answer for a write. The page shows a message of
  // the row from the list, so this is for logs and tests.
  onResult?: (id: string, result: WriteResult) => void
  setTimer?: (callback: () => void, ms: number) => unknown
  clearTimer?: (handle: unknown) => void
  log?: (message: string) => void
}

export interface OpenedWriter {
  // The open document changed. Its text goes out after OPENED_WRITE_DELAY_MS
  // with no further change.
  openDocumentChanged(): void
  // The text of the open document goes out now, when a change waits. `read`
  // gives the document that closes while `openDocument` gives another one.
  // Waits OPENED_FLUSH_LIMIT_MS at most.
  flushOpenDocument(read?: () => OpenedDocumentText | null): Promise<void>
  // The text of a document that is not open.
  writeText(id: string, text: string): void
  // Sends what waits and resolves when the main process took every message.
  flushAll(): Promise<void>
  destroy(): void
}

export function createOpenedWriter(options: OpenedWriterOptions): OpenedWriter {
  const setTimer = options.setTimer ?? ((callback: () => void, ms: number) => setTimeout(callback, ms))
  const clearTimer = options.clearTimer ?? ((handle: unknown) => clearTimeout(handle as ReturnType<typeof setTimeout>))
  const log = options.log ?? ((message: string) => console.error(message))
  let openTimer: unknown = null
  // WHY the flag stays when no document answers: during a document switch no
  // document is open for a moment. The flush of the closing document then
  // sends the change.
  let openDirty = false
  let destroyed = false
  const outstanding = new Set<Promise<unknown>>()

  function track(id: string, promise: Promise<unknown>): void {
    const settled = promise.then(
      (answer) => options.onResult?.(id, readWriteResult(answer)),
      (error: unknown) => log(`[x-editor] opened files: a write failed: ${error instanceof Error ? error.message : String(error)}`),
    )
    outstanding.add(settled)
    void settled.finally(() => outstanding.delete(settled))
  }

  function writeOpen(read: () => OpenedDocumentText | null = options.openDocument): void {
    if (openTimer !== null) clearTimer(openTimer)
    openTimer = null
    if (destroyed || !openDirty) return
    const open = read()
    if (!open || open.text === null) return
    openDirty = false
    track(open.id, options.bridge.write(open.id, open.text))
  }

  return {
    openDocumentChanged(): void {
      if (destroyed) return
      openDirty = true
      if (openTimer !== null) clearTimer(openTimer)
      openTimer = setTimer(() => writeOpen(), OPENED_WRITE_DELAY_MS)
    },
    async flushOpenDocument(read?: () => OpenedDocumentText | null): Promise<void> {
      writeOpen(read)
      let timer: unknown = null
      await Promise.race([
        Promise.all([...outstanding]),
        new Promise<void>((resolve) => {
          timer = setTimer(resolve, OPENED_FLUSH_LIMIT_MS)
        }),
      ])
      if (timer !== null) clearTimer(timer)
    },
    writeText(id: string, text: string): void {
      if (destroyed) return
      track(id, options.bridge.write(id, text))
    },
    async flushAll(): Promise<void> {
      writeOpen()
      await Promise.all([...outstanding])
    },
    destroy(): void {
      destroyed = true
      if (openTimer !== null) clearTimer(openTimer)
    },
  }
}
