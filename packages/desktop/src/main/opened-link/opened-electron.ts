import { mkdir, realpath } from "node:fs/promises"
import path from "node:path"
import { app, type BrowserWindow } from "electron"
import {
  IPC_OPENED_BACKUP_FOLDER,
  IPC_OPENED_CHANGE_DONE,
  IPC_OPENED_CHANGES_READY,
  IPC_OPENED_CONVERT,
  IPC_OPENED_FETCH,
  IPC_OPENED_FLUSH_DONE,
  IPC_OPENED_FLUSH_REQUEST,
  IPC_OPENED_LIST,
  IPC_OPENED_LIST_CHANGED,
  IPC_OPENED_NOTE_EXPORT,
  IPC_OPENED_REMOVE,
  IPC_OPENED_PATH,
  IPC_OPENED_REVEAL,
  IPC_OPENED_REVEAL_BACKUPS,
  IPC_OPENED_TAKE_CHANGES,
  IPC_OPENED_WRITE,
} from "../../shared/ipc-channels"
import { QUIT_FLUSH_LIMIT_MS, showItem } from "../folder-link/folder-link-electron"
import { handleTrusted } from "../trusted-ipc"
import { isChangeToken, isRecordId, readConvertArgs, readOutcome, readWriteArgs } from "./opened-messages"
import { OpenedService, type FetchResult, type OpenedChange, type OpenedEntryMessage, type OpenedListEntry, type WriteResult } from "./opened-service"
import { isInsideFolder, openedFilePath } from "./opened-store"
import { OpenedWatch } from "./opened-watch"

// Unit 35B: the Electron side of the Opened section. `./opened-service.ts`
// holds the rules. This file wires them to IPC, to the watch of the listed
// files, to Show in Finder, and to the quit.
//
// Show in Finder keeps its test hook: with `X_EDITOR_TEST_FOLDER_DIR` set,
// the path goes to `globalThis.__xEditorFolderReveals` and Finder never
// opens (`../folder-link/folder-link-electron.ts`).

const REFUSED = "The Opened section answers the x-editor page only."

export interface OpenedLink {
  // Lists a file that the system gave. Never throws.
  open(filePath: string): Promise<OpenedEntryMessage>
  // Asks the page for the last texts, then waits for the disk. Settles in
  // QUIT_FLUSH_LIMIT_MS at most.
  flushForQuit(): Promise<void>
}

export type RevealResult = { ok: true } | { ok: false; message: string }

export function startOpenedLink(getWindow: () => BrowserWindow | null, syncRoot: () => string | null): OpenedLink {
  const send = (channel: string, value?: unknown): void => {
    const window = getWindow()
    if (window && !window.isDestroyed()) window.webContents.send(channel, value)
  }
  const service = new OpenedService({
    storePath: openedFilePath(app.getPath("userData")),
    onList: () => send(IPC_OPENED_LIST_CHANGED),
    // WHY: a file in the sync folder is a synced document already. A second
    // writer for the same file would fight the folder link.
    refusePath: async (realPath, name) => {
      const root = syncRoot()
      if (root === null) return null
      let rootReal: string
      try {
        rootReal = await realpath(root)
      } catch {
        return null
      }
      return isInsideFolder(realPath, rootReal) ? `x-editor did not open "${name}", because it is in your sync folder. Open its document in the sidebar.` : null
    },
    log: (message) => console.error(message),
  })

  const watch = new OpenedWatch({
    directories: () => service.directories(),
    scan: () => service.scan(),
    notify: () => send(IPC_OPENED_CHANGES_READY),
    log: (message) => console.error(message),
  })
  watch.start()
  app.once("will-quit", () => watch.stop())

  handleTrusted(IPC_OPENED_LIST, getWindow, REFUSED, (): OpenedListEntry[] => service.list())
  handleTrusted(IPC_OPENED_FETCH, getWindow, REFUSED, async (_event, id: unknown): Promise<FetchResult> => {
    if (!isRecordId(id)) throw new Error("Refused an Opened id that is not valid.")
    return service.fetch(id)
  })
  handleTrusted(IPC_OPENED_NOTE_EXPORT, getWindow, REFUSED, async (_event, id: unknown, text: unknown): Promise<boolean> => {
    const read = readWriteArgs(id, text)
    if (!read) throw new Error("Refused an Opened text that is not valid.")
    return service.noteExport(read.id, read.text)
  })
  handleTrusted(IPC_OPENED_WRITE, getWindow, REFUSED, async (_event, id: unknown, text: unknown): Promise<WriteResult> => {
    const read = readWriteArgs(id, text)
    if (!read) throw new Error("Refused an Opened text that is not valid.")
    const result = await service.write(read.id, read.text)
    // A file that changed outside is read at once, so the page merges it.
    if (result === "skipped") watch.trigger(0)
    return result
  })
  handleTrusted(IPC_OPENED_REMOVE, getWindow, REFUSED, async (_event, id: unknown): Promise<boolean> => {
    if (!isRecordId(id)) throw new Error("Refused an Opened id that is not valid.")
    return service.remove(id)
  })
  handleTrusted(IPC_OPENED_CONVERT, getWindow, REFUSED, async (_event, openedId: unknown, documentId: unknown, text: unknown): Promise<boolean> => {
    const read = readConvertArgs(openedId, documentId, text)
    if (!read) throw new Error("Refused an Opened drag that is not valid.")
    const converted = await service.convert(read.openedId, read.documentId, read.text)
    // The file changed hands from a local row to a synced document: scan it.
    if (converted) watch.trigger(0)
    return converted
  })
  handleTrusted(IPC_OPENED_REVEAL, getWindow, REFUSED, async (_event, id: unknown): Promise<RevealResult> => {
    if (!isRecordId(id)) throw new Error("Refused an Opened id that is not valid.")
    const filePath = service.pathOf(id)
    if (filePath === null) return { ok: false, message: "x-editor does not list this file." }
    try {
      await showItem({ ok: true, kind: "file", path: filePath })
      return { ok: true }
    } catch (error) {
      return { ok: false, message: error instanceof Error ? error.message : String(error) }
    }
  })
  // Unit 38J (Q-A 38.2): the status line shows the real path of an opened
  // file. The list of the page still holds no path. The answer is the path of
  // an entry of this list, or null.
  handleTrusted(IPC_OPENED_PATH, getWindow, REFUSED, (_event, id: unknown): string | null => {
    if (!isRecordId(id)) throw new Error("Refused an Opened id that is not valid.")
    return service.pathOf(id)
  })
  // Unit 34D: the backup folder of the original files. The path is a folder
  // of x-editor in the user data, not a file of the user.
  handleTrusted(IPC_OPENED_BACKUP_FOLDER, getWindow, REFUSED, (): { path: string } => ({ path: service.backupFolder() }))
  handleTrusted(IPC_OPENED_REVEAL_BACKUPS, getWindow, REFUSED, async (): Promise<RevealResult> => {
    const folder = service.backupFolder()
    try {
      // WHY make it: before the first save the folder is not there, and
      // Finder cannot open a folder that is not there.
      await mkdir(folder, { recursive: true })
      await showItem({ ok: true, kind: "folder", path: folder })
      return { ok: true }
    } catch (error) {
      return { ok: false, message: error instanceof Error ? error.message : String(error) }
    }
  })
  handleTrusted(IPC_OPENED_TAKE_CHANGES, getWindow, REFUSED, (): Promise<OpenedChange[]> => service.takeChanges())
  handleTrusted(IPC_OPENED_CHANGE_DONE, getWindow, REFUSED, async (_event, token: unknown, outcome: unknown): Promise<boolean> => {
    const read = readOutcome(outcome)
    if (!isChangeToken(token) || read === null) throw new Error("Refused an answer to an Opened change that is not valid.")
    return service.changeDone(token, read)
  })

  let flushWaiter: (() => void) | null = null
  handleTrusted(IPC_OPENED_FLUSH_DONE, getWindow, REFUSED, (): void => {
    flushWaiter?.()
  })

  return {
    open: (filePath) =>
      service.open(filePath).then(
        (message) => {
          // A file that is listed already may have changed: scan it now.
          watch.trigger(0)
          return message
        },
        (error: unknown): OpenedEntryMessage => {
          const name = path.basename(filePath)
          console.error(`[desktop] opened files: could not list ${name}: ${error instanceof Error ? error.message : String(error)}`)
          return { ok: false, name, message: `x-editor did not open "${name}", because it cannot save the list of opened files.` }
        },
      ),
    async flushForQuit(): Promise<void> {
      const deadline = Date.now() + QUIT_FLUSH_LIMIT_MS
      const window = getWindow()
      if (window && !window.isDestroyed()) {
        await new Promise<void>((resolve) => {
          const timer = setTimeout(resolve, QUIT_FLUSH_LIMIT_MS)
          flushWaiter = () => {
            clearTimeout(timer)
            resolve()
          }
          send(IPC_OPENED_FLUSH_REQUEST)
        })
        flushWaiter = null
      }
      const left = Math.max(0, deadline - Date.now())
      await Promise.race([service.idle(), new Promise((resolve) => setTimeout(resolve, left))])
    },
  }
}
