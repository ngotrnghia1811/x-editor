import { copyText } from "../clipboard/copy-text"
import type { UndoToast } from "../undo-toast/undo-toast"
import { describeError } from "../workspace/describe-error"
import { driveViewUrl, fileInsertion, type FileInsertion } from "./drive-links"
import { createFileRemoveUndo } from "./file-remove-undo"
import { staleUploadRowIds, type FileRow, type FilesIndexClient } from "./files-index"
import { createFilesView, type FilesView } from "./files-view"
import { formatFileSize, planUploads, STALLED_UPLOAD_AGE_MS, type RowAction } from "./files-view-logic"
import { DESKTOP_ONLY_MESSAGE, HUB_LOGIN_MESSAGE, UPLOAD_LIMIT_BYTES, type DriveErrorKind, type HostFilesBridge } from "./host-files-bridge"
import { createUploadQueue } from "./upload-queue"

// Unit 26B: the Files view of the main area, with its actions. `main.ts`
// creates it once for the whole page, like the palette. It joins:
// - the synced list (`./files-index.ts`),
// - the desktop Drive client (`./host-files-bridge.ts`), or no client in a
//   browser tab,
// - the upload queue (`./upload-queue.ts`) and Remove with Undo
//   (`./file-remove-undo.ts`),
// - the table (`./files-view.ts`).

export interface FilesWorkspaceOptions {
  root: HTMLElement
  mainRoot: HTMLElement
  filesIndex: FilesIndexClient
  bridge: HostFilesBridge | undefined
  undoToast: UndoToast
  // Runs before the toast of a Remove replaces the toast of a document
  // delete, so that delete can no longer be undone.
  beforeToast(): void
  // Adds a file to the open document. False when no document is open.
  insertIntoDocument(insertion: FileInsertion): boolean
  // Shows the document again and focuses its editor.
  showDocument(): void
  openSettings(): void
  onViewChange(active: boolean): void
  onCountChange(count: number): void
}

export interface FilesWorkspace {
  open(): void
  close(): void
  isOpen(): boolean
  focus(): void
  // Forgets the newest Remove, because a document delete replaced its toast.
  forgetRemove(): void
  // Unit 27A, the command palette: the rows of the table, one action of a
  // row, and the file picker of "Upload files".
  rows(): readonly FileRow[]
  runRowAction(action: RowAction, id: string): void
  chooseUploadFiles(): void
}

const LOGIN_KINDS: ReadonlySet<DriveErrorKind> = new Set(["login-needed", "auth", "not-configured"])

export function createFilesWorkspace(options: FilesWorkspaceOptions): FilesWorkspace {
  const { filesIndex, bridge, root, mainRoot } = options
  // Unit 26C-1: the iPad web app, where the hub machine holds the login.
  const viaHub = bridge?.viaHub === true
  let machine: string | null = null
  let view: FilesView | null = null

  function showMessage(text: string, settingsButton = false): void {
    view?.showMessage(text, { settingsButton })
  }

  const queue = createUploadQueue<File>({
    upload: (uploadId, file, folderId) =>
      bridge ? bridge.upload(uploadId, file, folderId) : Promise.resolve({ ok: false, kind: "other", message: DESKTOP_ONLY_MESSAGE }),
    cancelUpload: (uploadId) => void bridge?.cancelUpload(uploadId),
    newId: () => crypto.randomUUID(),
    now: () => Date.now(),
    machine: () => machine ?? "",
    folderId: () => filesIndex.folderId(),
    setFolderId: (id) => void filesIndex.setFolderId(id),
    addRow: (row) => filesIndex.addUploading(row),
    completeRow: (id, file) => filesIndex.complete(id, file),
    failRow: (id, message) => {
      filesIndex.fail(id, message)
      console.error(`[x-editor] a file upload failed: ${message}`)
    },
    removeRow: (id) => filesIndex.remove(id),
    touchRow: (id, now) => void filesIndex.touch(id, now),
    onChange: () => view?.render(),
    // Another machine removed the row during the upload. The file is in
    // Drive, so the row comes back.
    onOrphan: (file) =>
      filesIndex.restore({
        id: crypto.randomUUID(),
        driveId: file.driveId,
        name: file.name,
        size: file.size,
        mimeType: file.mimeType,
        uploadedAt: file.createdTime,
        updatedAt: file.createdTime,
        machine: machine ?? "",
        state: "ready",
        error: null,
      }),
  })

  const removeUndo = createFileRemoveUndo({
    snapshot: (id) => filesIndex.snapshot(id),
    removeRow: (id) => filesIndex.remove(id),
    restoreRow: (row) => filesIndex.restore(row),
    hasRow: (id) => filesIndex.snapshot(id) !== null,
    // Unit 27A: the iPad web app too, through the hub. WHY the same Undo as
    // the desktop (the file comes back from the Drive trash) and not a
    // request held back until the toast ends: Safari can stop a Home Screen
    // app at any time, and a held request then never runs, so the row is
    // gone on every machine and the file stays in the folder. The Drive
    // trash also keeps the file 30 days, a second way back.
    setTrashed: bridge ? (driveId, trashed) => bridge.setTrashed(driveId, trashed) : null,
    onRemoved: (row, byKeyboard) => {
      options.beforeToast()
      options.undoToast.show({
        message: `Removed ${row.name}`,
        actionLabel: "Undo",
        onAction: () => void undoRemove(),
        onExpire: () => removeUndo.forget(),
        focusAction: byKeyboard,
      })
    },
    onError: (message) => {
      showMessage(message)
      // The desktop-only note is no failure, so it needs no log line.
      if (message !== DESKTOP_ONLY_MESSAGE) console.error(`[x-editor] ${message}`)
    },
    desktopOnlyMessage: DESKTOP_ONLY_MESSAGE,
  })

  async function undoRemove(): Promise<void> {
    try {
      const restored = await removeUndo.undo()
      if (restored && isOpen()) {
        view?.render()
        view?.focusRow(restored.id)
      }
    } catch (error) {
      showMessage(`The undo of the Remove failed. ${describeError(error)}`)
      console.error(`[x-editor] failed to undo a file Remove: ${describeError(error)}`)
    }
  }

  async function uploadFiles(files: File[]): Promise<void> {
    if (!bridge) {
      showMessage(DESKTOP_ONLY_MESSAGE)
      return
    }
    let status
    try {
      status = await bridge.getStatus()
    } catch (error) {
      showMessage(`The app did not answer, so no file uploaded. ${describeError(error)}`)
      return
    }
    machine = status.machineName
    if (!status.available) {
      showMessage(status.unavailableReason ?? "File storage is not available on this machine.")
      return
    }
    if (status.state !== "logged-in" && viaHub) {
      showMessage(HUB_LOGIN_MESSAGE)
      return
    }
    if (status.state !== "logged-in") {
      showMessage(
        status.state === "login-expired"
          ? "The Google login of this machine does not work any more, so no file uploaded. Log in again in Settings, File storage."
          : "Log in to Google first, so the app can upload the files. Open Settings, File storage, and press Log in.",
        true,
      )
      return
    }
    const plan = planUploads(files, status.limitBytes || UPLOAD_LIMIT_BYTES)
    if (plan.refused.length > 0) showMessage(plan.refused.join(" "))
    else view?.clearMessage()
    if (plan.accepted.length > 0) queue.enqueue(plan.accepted)
  }

  async function runAction(action: RowAction, row: FileRow, byKeyboard: boolean): Promise<void> {
    const url = row.driveId ? driveViewUrl(row.driveId) : null
    switch (action) {
      case "copy-link":
        if (url) showMessage((await copyText(url)) ? `Copied the link of "${row.name}".` : `The app could not copy the link. The link is ${url}`)
        return
      case "insert": {
        if (!row.driveId) return
        if (!options.insertIntoDocument(fileInsertion({ name: row.name, driveId: row.driveId, mimeType: row.mimeType }))) {
          showMessage("No document is open, so the file was not inserted.")
          return
        }
        close()
        options.showDocument()
        return
      }
      case "open":
        if (url) window.open(url, "_blank", "noopener,noreferrer")
        return
      case "download": {
        if (!bridge || !row.driveId) {
          showMessage(DESKTOP_ONLY_MESSAGE)
          return
        }
        showMessage(`Downloading "${row.name}" (${formatFileSize(row.size)}).`)
        const answer = await bridge.download(row.driveId, row.name)
        if (answer.ok) showMessage(viaHub ? `Downloaded "${row.name}". Open it from the downloads of the browser.` : `Saved "${row.name}" as ${answer.path}.`)
        else showMessage(`"${row.name}" did not download. ${answer.message}`, LOGIN_KINDS.has(answer.kind) && !viaHub)
        return
      }
      case "remove":
        await removeUndo.remove(row.id, byKeyboard)
        return
      case "cancel":
        queue.cancel(row.id)
        return
    }
  }

  view = createFilesView({
    rows: () => filesIndex.list(),
    machine: () => machine,
    progress: (id) => queue.progress(id),
    isWaiting: (id) => queue.isWaiting(id),
    isOwnUpload: (id) => queue.ownIds().has(id),
    limitText: formatFileSize(UPLOAD_LIMIT_BYTES),
    onUpload: (files) => void uploadFiles(files),
    onAction: (action, row, byKeyboard) => {
      runAction(action, row, byKeyboard).catch((error: unknown) => {
        showMessage(`The action failed. ${describeError(error)}`)
        console.error(`[x-editor] the Files action "${action}" failed: ${describeError(error)}`)
      })
    },
    onBack: () => {
      close()
      options.showDocument()
    },
    onOpenSettings: () => options.openSettings(),
  })
  root.appendChild(view.element)
  root.hidden = true

  function refresh(): void {
    view?.render()
    options.onCountChange(filesIndex.list().length)
  }
  filesIndex.subscribe(refresh)
  refresh()

  // Unit 26B-fix, F11: a row of another machine turns "stalled" with time
  // only, with no change in the synced list, so the table renders again
  // each minute while such a row exists.
  setInterval(() => {
    if (isOpen() && filesIndex.list().some((row) => row.state === "uploading" && row.machine !== machine)) view?.render()
  }, Math.min(60_000, STALLED_UPLOAD_AGE_MS))

  bridge?.onUploadProgress((progress) => queue.noteProgress(progress))
  // The name of this machine, and the rows of this machine that show
  // "uploading" from a page that closed during the upload. Each machine
  // marks only its own rows: a row of another machine shows as stalled
  // after 15 minutes with no progress, and that machine marks it failed at
  // its next start.
  bridge
    ?.getStatus()
    .then((status) => {
      machine = status.machineName
      for (const id of staleUploadRowIds(filesIndex.list(), status.machineName, queue.ownIds())) {
        filesIndex.fail(id, "The upload stopped because the app closed.")
      }
      view?.render()
    })
    .catch((error: unknown) => console.error(`[x-editor] the state of File storage was not read: ${describeError(error)}`))

  function isOpen(): boolean {
    return !root.hidden
  }

  function close(): void {
    if (!isOpen()) return
    root.hidden = true
    mainRoot.classList.remove("is-files-view")
    options.onViewChange(false)
  }

  function open(): void {
    if (!isOpen()) {
      root.hidden = false
      mainRoot.classList.add("is-files-view")
      mainRoot.scrollTop = 0
      options.onViewChange(true)
      view?.render()
    }
    view?.focusHeading()
  }

  return {
    open,
    close,
    isOpen,
    focus: () => view?.focusHeading(),
    forgetRemove: () => removeUndo.forget(),
    rows: () => filesIndex.list(),
    runRowAction(action, id) {
      const row = filesIndex.list().find((candidate) => candidate.id === id)
      if (!row) return
      // A message of the action (a download path, a failure) shows in the
      // table, so the table opens first. Insert goes to the document.
      if (action !== "insert") open()
      // The palette is a keyboard path, so a Remove puts the focus on Undo.
      runAction(action, row, true).catch((error: unknown) => {
        showMessage(`The action failed. ${describeError(error)}`)
        console.error(`[x-editor] the Files action "${action}" failed: ${describeError(error)}`)
      })
    },
    chooseUploadFiles() {
      open()
      view?.chooseFiles()
    },
  }
}
