import { mkdirSync, renameSync } from "node:fs"
import path from "node:path"
import { randomUUID } from "node:crypto"
import { app, dialog, shell, type BrowserWindow } from "electron"
import {
  IPC_FOLDER_CHANGE_DONE,
  IPC_FOLDER_CHANGES_READY,
  IPC_FOLDER_CHOOSE,
  IPC_FOLDER_FLUSH_DONE,
  IPC_FOLDER_TAKE_CHANGES,
  IPC_FOLDER_FLUSH_REQUEST,
  IPC_FOLDER_GET_STATUS,
  IPC_FOLDER_DOCUMENT_PATH,
  IPC_FOLDER_REVEAL,
  IPC_FOLDER_SET_LAYOUT,
  IPC_FOLDER_STATUS_CHANGED,
  IPC_FOLDER_TRASH,
  IPC_FOLDER_WRITE,
} from "../../shared/ipc-channels"
import { handleTrusted } from "../trusted-ipc"
import { folderLinkFilePath } from "./folder-link-store"
import { FolderLinkService, type FolderChange, type FolderStatus, type RevealAnswer, type SkippedFile, type WriteResult } from "./folder-link-service"
import { isChangeToken, isDocumentId, readChangeDone, readIds, readLayout, readRevealTarget, readWriteText } from "./folder-link-messages"
import { FolderWatch } from "./folder-watch"

// Unit 34C-1: the Electron side of the linked folder. `./folder-link-service.ts`
// holds the rules. This file wires them to IPC, to `shell` (system trash,
// Show in Finder) and to the folder picker.
//
// The test switch: `X_EDITOR_TEST_FOLDER_DIR` names the folder of the first
// link. With it, the app never calls the system trash, Finder, or the
// native picker, because `scripts/verify-folder-desktop.mjs` must not fill
// the real Trash or open windows:
// - a file to trash moves into `<that folder>.trash/`, and the call is kept
//   in `globalThis.__xEditorFolderTrashed`;
// - Show in Finder keeps its path in `globalThis.__xEditorFolderReveals`;
// - Change... takes the path in `globalThis.__xEditorFolderNextPick`.

const TEST_FOLDER_DIR = process.env["X_EDITOR_TEST_FOLDER_DIR"]
const TEST_MODE = typeof TEST_FOLDER_DIR === "string" && TEST_FOLDER_DIR !== ""

// The page has this long to send the last texts at quit, and the writer has
// the rest of it to put them on the disk. WHY a limit: a quit must never
// hang on a slow disk or a busy page.
export const QUIT_FLUSH_LIMIT_MS = 3_000

interface TestHooks {
  __xEditorFolderTrashed?: string[]
  __xEditorFolderReveals?: { kind: string; path: string }[]
  __xEditorFolderNextPick?: string | null
}

function testHooks(): TestHooks {
  return globalThis as TestHooks
}

// The folder of the first link. WHY no folder for a start with
// `--user-data-dir`: that start is a test or the launch check of
// `pnpm install-fleet`, and it must never write into the real Documents
// folder. The real app starts with no such switch.
export function firstLinkRoot(): string | null {
  if (TEST_MODE && TEST_FOLDER_DIR) return path.resolve(TEST_FOLDER_DIR)
  if (app.commandLine.hasSwitch("user-data-dir")) return null
  return path.join(app.getPath("documents"), "x-editor")
}

async function trashItem(absolutePath: string): Promise<void> {
  if (TEST_MODE && TEST_FOLDER_DIR) {
    const bin = `${path.resolve(TEST_FOLDER_DIR)}.trash`
    mkdirSync(bin, { recursive: true })
    renameSync(absolutePath, path.join(bin, `${randomUUID()}-${path.basename(absolutePath)}`))
    const hooks = testHooks()
    hooks.__xEditorFolderTrashed = [...(hooks.__xEditorFolderTrashed ?? []), absolutePath]
    return
  }
  await shell.trashItem(absolutePath)
}

// Unit 35B: the Opened section shows a file in Finder the same way, with the
// same test hook.
export async function showItem(answer: Extract<RevealAnswer, { ok: true }>): Promise<void> {
  if (TEST_MODE) {
    const hooks = testHooks()
    hooks.__xEditorFolderReveals = [...(hooks.__xEditorFolderReveals ?? []), { kind: answer.kind, path: answer.path }]
    return
  }
  if (answer.kind === "file") {
    shell.showItemInFolder(answer.path)
    return
  }
  // WHY `openPath` for a folder: it opens the folder itself, where
  // `showItemInFolder` opens the parent and selects the folder.
  const error = await shell.openPath(answer.path)
  if (error !== "") throw new Error(error)
}

async function pickFolder(window: BrowserWindow | null, current: string | null): Promise<string | null> {
  if (TEST_MODE) {
    const hooks = testHooks()
    const pick = hooks.__xEditorFolderNextPick ?? null
    hooks.__xEditorFolderNextPick = null
    return pick
  }
  const options: Electron.OpenDialogOptions = {
    title: "Choose the folder for x-editor files",
    properties: ["openDirectory", "createDirectory"],
    ...(current !== null ? { defaultPath: current } : {}),
  }
  const result = window ? await dialog.showOpenDialog(window, options) : await dialog.showOpenDialog(options)
  return result.canceled ? null : (result.filePaths[0] ?? null)
}

export interface FolderLink {
  // The linked folder, or null when none is linked. Unit 35A: the images
  // folder sits inside it.
  root(): string | null
  // Asks the page for the last texts, then waits for the disk. Settles in
  // QUIT_FLUSH_LIMIT_MS at most.
  flushForQuit(): Promise<void>
  // Unit 35C: the folder of the .md file of a document, relative to the
  // linked folder ("" at the top), or null when it is not known.
  documentFolder(id: string): string | null
  // Unit 35C: the files that the picture sync keeps as they are show in the
  // same list of Settings, Folder. `refreshStatus` sends the list again.
  setExtraSkipped(provider: () => SkippedFile[]): void
  refreshStatus(): void
  // Unit 35E: the listener gets the picture keys of every .md file of the
  // linked folder, open or closed, each time the list changes.
  setPictureKeysListener(listener: (keys: readonly string[]) => void): void
}

const REFUSED = "The linked folder answers the x-editor page only."

export function startFolderLink(getWindow: () => BrowserWindow | null): FolderLink {
  const send = (channel: string, value?: unknown): void => {
    const window = getWindow()
    if (window && !window.isDestroyed()) window.webContents.send(channel, value)
  }
  let extraSkipped: () => SkippedFile[] = () => []
  const service = new FolderLinkService({
    storePath: folderLinkFilePath(app.getPath("userData")),
    firstLinkRoot: firstLinkRoot(),
    trashItem,
    onStatus: (status) => send(IPC_FOLDER_STATUS_CHANGED, status),
    log: (message) => console.error(message),
    extraSkipped: () => extraSkipped(),
  })
  const ready = service.start().catch((error: unknown) => {
    console.error(`[desktop] folder link did not start: ${error instanceof Error ? error.message : String(error)}`)
  })

  handleTrusted(IPC_FOLDER_GET_STATUS, getWindow, REFUSED, async (): Promise<FolderStatus> => {
    await ready
    return service.status()
  })
  handleTrusted(IPC_FOLDER_SET_LAYOUT, getWindow, REFUSED, async (_event, layout: unknown): Promise<FolderStatus> => {
    const read = readLayout(layout)
    if (!read) throw new Error("Refused a document list that is not valid.")
    await ready
    return service.setLayout(read)
  })
  handleTrusted(IPC_FOLDER_WRITE, getWindow, REFUSED, async (_event, id: unknown, text: unknown): Promise<WriteResult> => {
    const readText = readWriteText(text)
    if (!isDocumentId(id) || readText === null) throw new Error("Refused a document text that is not valid.")
    await ready
    return service.write(id, readText)
  })
  handleTrusted(IPC_FOLDER_TRASH, getWindow, REFUSED, async (_event, ids: unknown): Promise<FolderStatus> => {
    const read = readIds(ids)
    if (!read) throw new Error("Refused a list of documents that is not valid.")
    await ready
    return service.trashDocuments(read)
  })
  handleTrusted(IPC_FOLDER_CHOOSE, getWindow, REFUSED, async (): Promise<{ changed: boolean; status: FolderStatus }> => {
    await ready
    const current = (await service.status()).root
    const picked = await pickFolder(getWindow(), current)
    if (picked === null) return { changed: false, status: await service.status() }
    const status = await service.setRoot(picked)
    // Unit 34C-2: the .md files of the new folder become documents.
    folderWatch.trigger(0)
    return { changed: true, status }
  })
  handleTrusted(IPC_FOLDER_REVEAL, getWindow, REFUSED, async (_event, target: unknown): Promise<RevealAnswer> => {
    const read = readRevealTarget(target)
    if (!read) throw new Error("Refused a target that is not valid.")
    await ready
    const answer = await service.reveal(read)
    if (answer.ok) await showItem(answer)
    return answer
  })

  // Unit 38J: the status line shows the full path of the file of a document.
  // The page sends an id. The answer is a path of this document or null.
  handleTrusted(IPC_FOLDER_DOCUMENT_PATH, getWindow, REFUSED, async (_event, id: unknown): Promise<string | null> => {
    if (!isDocumentId(id)) throw new Error("Refused a document id that is not valid.")
    await ready
    return service.documentPath(id)
  })

  // Unit 34C-2: the Finder direction. The watch scans the folder, and the
  // page takes the changes and answers each one.
  const folderWatch = new FolderWatch({
    rootOf: () => service.root(),
    scan: () => service.scanForNotice(),
    notify: () => send(IPC_FOLDER_CHANGES_READY),
    log: (message) => console.error(message),
  })
  void ready.then(() => folderWatch.start())
  app.once("will-quit", () => folderWatch.stop())
  handleTrusted(IPC_FOLDER_TAKE_CHANGES, getWindow, REFUSED, async (): Promise<FolderChange[]> => {
    await ready
    return service.takeChanges()
  })
  handleTrusted(IPC_FOLDER_CHANGE_DONE, getWindow, REFUSED, async (_event, token: unknown, outcome: unknown): Promise<FolderStatus> => {
    const read = readChangeDone(outcome)
    if (!isChangeToken(token) || read === null) throw new Error("Refused an answer to a folder change that is not valid.")
    await ready
    return service.changeDone(token, read)
  })

  let flushWaiter: (() => void) | null = null
  handleTrusted(IPC_FOLDER_FLUSH_DONE, getWindow, REFUSED, (): void => {
    flushWaiter?.()
  })

  return {
    root: () => service.root(),
    documentFolder: (id) => service.documentFolder(id),
    setExtraSkipped: (provider) => {
      extraSkipped = provider
    },
    refreshStatus: () => service.refreshStatus(),
    setPictureKeysListener: (listener) => service.setPictureKeysListener(listener),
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
          send(IPC_FOLDER_FLUSH_REQUEST)
        })
        flushWaiter = null
      }
      const left = Math.max(0, deadline - Date.now())
      await Promise.race([service.idle(), new Promise((resolve) => setTimeout(resolve, left))])
    },
  }
}
