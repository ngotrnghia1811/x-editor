import * as Y from "yjs"
import { describe, expect, it, vi } from "vitest"
import { BROWSER_IMAGE_TEXT, driveImageProxy, placeholderImageUrl } from "../src/editor/drive-file-display"
import { createFileRemoveUndo, type FileRemoveDependencies } from "../src/files/file-remove-undo"
import { driveFolderUrl, driveIdFromViewUrl, driveViewUrl, escapeLinkText, fileInsertion } from "../src/files/drive-links"
import {
  addUploadingRow,
  completeUploadRow,
  failUploadRow,
  FILES_MAP_NAME,
  FILES_META_MAP_NAME,
  listFiles,
  readFolderId,
  removeFileRow,
  restoreFileRow,
  snapshotFileRow,
  staleUploadRowIds,
  touchUploadRow,
  writeFolderId,
  type FileRow,
  type FilesMap,
} from "../src/files/files-index"
import { fileTypeLabel, formatFileSize, isStalledUpload, planUploads, progressPercent, rowActions, rowStatusText, STALLED_UPLOAD_AGE_MS } from "../src/files/files-view-logic"
import type { DriveAnswer } from "../src/files/host-files-bridge"
import { createUploadQueue, type UploadQueueDependencies } from "../src/files/upload-queue"
import { fileStorageText } from "../src/settings/file-storage-section"

// Unit 26B: the pure parts of the Files table, under plain Node.

function filesDoc(): { doc: Y.Doc; files: FilesMap; meta: Y.Map<unknown> } {
  const doc = new Y.Doc()
  return { doc, files: doc.getMap(FILES_MAP_NAME), meta: doc.getMap(FILES_META_MAP_NAME) }
}

function readyRow(overrides: Partial<FileRow> = {}): FileRow {
  return { id: "row1", driveId: "drive1", name: "a.txt", size: 3, mimeType: "text/plain", uploadedAt: 10, updatedAt: 10, machine: "mac", state: "ready", error: null, ...overrides }
}

describe("Drive links and Markdown", () => {
  it("builds and reads the view address", () => {
    expect(driveViewUrl("abc_1-2")).toBe("https://drive.google.com/file/d/abc_1-2/view")
    expect(driveIdFromViewUrl("https://drive.google.com/file/d/abc_1-2/view?usp=sharing")).toBe("abc_1-2")
    expect(driveIdFromViewUrl("https://drive.google.com/file/d/abc/edit")).toBeNull()
    expect(driveIdFromViewUrl("https://example.com/file/d/abc/view")).toBeNull()
    expect(driveFolderUrl("f1")).toBe("https://drive.google.com/drive/folders/f1")
  })

  it("inserts an image for an image file and a link for any other file, with the Drive view address", () => {
    expect(fileInsertion({ name: "photo.png", driveId: "d1", mimeType: "image/png" })).toEqual({
      kind: "image",
      src: "https://drive.google.com/file/d/d1/view",
      alt: "photo.png",
    })
    expect(fileInsertion({ name: "report [v2].pdf", driveId: "d2", mimeType: "application/pdf" })).toEqual({
      kind: "link",
      markdown: "[report \\[v2\\].pdf](https://drive.google.com/file/d/d2/view)",
    })
    expect(escapeLinkText("a\\b\nc")).toBe("a\\\\b c")
  })

  it("shows a Drive image through the desktop scheme, a note in a browser, and any other image as it is", () => {
    const url = driveViewUrl("img1")
    expect(driveImageProxy(() => ({}))(url)).toBe("x-editor-file://drive/img1")
    expect(driveImageProxy(() => undefined)(url)).toBe(placeholderImageUrl(BROWSER_IMAGE_TEXT))
    // Unit 26C-1: the iPad web app shows the image through the hub.
    expect(driveImageProxy(() => ({ imageUrl: (id) => `https://hub.local:17018/files/image/${id}` }))(url)).toBe("https://hub.local:17018/files/image/img1")
    expect(decodeURIComponent(placeholderImageUrl(BROWSER_IMAGE_TEXT))).toContain("desktop app")
    expect(driveImageProxy(() => ({}))("https://example.com/a.png")).toBe("https://example.com/a.png")
  })
})

describe("files index", () => {
  it("adds an uploading row, completes it in one change, and lists the newest first", () => {
    const { files } = filesDoc()
    addUploadingRow(files, { id: "r1", name: "old.txt", size: 1, mimeType: "text/plain", machine: "mac", now: 100 })
    addUploadingRow(files, { id: "r2", name: "new.png", size: 2, mimeType: "", machine: "mac", now: 200 })
    expect(listFiles(files).map((row) => row.id)).toEqual(["r2", "r1"])
    expect(snapshotFileRow(files, "r2")?.mimeType).toBe("application/octet-stream")
    expect(completeUploadRow(files, "r1", { driveId: "d1", name: "old.txt", size: 1, mimeType: "text/plain", uploadedAt: 300 })).toBe(true)
    expect(snapshotFileRow(files, "r1")).toMatchObject({ driveId: "d1", state: "ready", uploadedAt: 300 })
    expect(listFiles(files)[0]?.id).toBe("r1")
    expect(completeUploadRow(files, "gone", { driveId: "d", name: "x", size: 0, mimeType: "x", uploadedAt: 1 })).toBe(false)
  })

  it("marks a failed row, removes and restores a row with its id", () => {
    const { files } = filesDoc()
    addUploadingRow(files, { id: "r1", name: "a.txt", size: 1, mimeType: "text/plain", machine: "mac", now: 1 })
    failUploadRow(files, "r1", "Drive is full.")
    const row = snapshotFileRow(files, "r1")
    expect(row).toMatchObject({ state: "failed", error: "Drive is full." })
    removeFileRow(files, "r1")
    expect(listFiles(files)).toEqual([])
    if (row) restoreFileRow(files, row)
    expect(snapshotFileRow(files, "r1")).toEqual(row)
  })

  it("syncs a row and the folder id to a second machine", () => {
    const a = filesDoc()
    const b = filesDoc()
    a.doc.on("update", (update: Uint8Array) => Y.applyUpdate(b.doc, update))
    addUploadingRow(a.files, { id: "r1", name: "a.txt", size: 1, mimeType: "text/plain", machine: "mac", now: 1 })
    completeUploadRow(a.files, "r1", { driveId: "d1", name: "a.txt", size: 1, mimeType: "text/plain", uploadedAt: 2 })
    expect(writeFolderId(a.meta, "folder1")).toBe(true)
    expect(writeFolderId(a.meta, "folder1")).toBe(false)
    expect(writeFolderId(a.meta, "../bad")).toBe(false)
    expect(listFiles(b.files)[0]).toMatchObject({ driveId: "d1", state: "ready", machine: "mac" })
    expect(readFolderId(b.meta)).toBe("folder1")
  })

  it("finds the uploading rows of this machine that no upload of this page owns", () => {
    const rows = [
      readyRow({ id: "a", state: "uploading", machine: "mac" }),
      readyRow({ id: "b", state: "uploading", machine: "mac" }),
      readyRow({ id: "c", state: "uploading", machine: "ubuntu" }),
      readyRow({ id: "d", state: "ready", machine: "mac" }),
    ]
    expect(staleUploadRowIds(rows, "mac", new Set(["b"]))).toEqual(["a"])
  })

  // Unit 26B-fix, F11: the uploading machine writes the time of its last
  // progress into the row, so other machines can see an upload that stalled.
  it("keeps the time of the last progress of an uploading row, and changes no other row", () => {
    const { files } = filesDoc()
    addUploadingRow(files, { id: "r1", name: "a.txt", size: 1, mimeType: "text/plain", machine: "mac", now: 100 })
    expect(snapshotFileRow(files, "r1")?.updatedAt).toBe(100)
    expect(touchUploadRow(files, "r1", 500)).toBe(true)
    expect(snapshotFileRow(files, "r1")?.updatedAt).toBe(500)
    completeUploadRow(files, "r1", { driveId: "d1", name: "a.txt", size: 1, mimeType: "text/plain", uploadedAt: 600 })
    expect(touchUploadRow(files, "r1", 900)).toBe(false)
    expect(touchUploadRow(files, "gone", 900)).toBe(false)
    // A ready row keeps no progress time: its upload time counts.
    expect(listFiles(files)[0]?.updatedAt).toBe(600)
  })
})

describe("table text", () => {
  it("formats sizes and types", () => {
    expect(formatFileSize(0)).toBe("0 bytes")
    expect(formatFileSize(1)).toBe("1 byte")
    expect(formatFileSize(1536)).toBe("1.5 KB")
    expect(formatFileSize(100 * 1024 * 1024)).toBe("100 MB")
    expect(fileTypeLabel("image/png", "a.png")).toBe("Image")
    expect(fileTypeLabel("application/pdf", "a.pdf")).toBe("PDF")
    expect(fileTypeLabel("application/octet-stream", "data.bin")).toBe("BIN")
    expect(fileTypeLabel("application/octet-stream", "README")).toBe("File")
  })

  it("names the state of a row and its actions", () => {
    const uploading = readyRow({ state: "uploading", driveId: null })
    expect(rowStatusText(readyRow(), "mac", null, false)).toBeNull()
    expect(rowStatusText(uploading, "mac", { sent: 50, total: 200 }, false)).toBe("Uploading, 25%")
    expect(rowStatusText(uploading, "mac", null, true)).toBe("Waiting to upload")
    expect(rowStatusText(uploading, "ubuntu", null, false, 20)).toBe("Uploading on mac")
    // Unit 26B-fix, F11: no progress for more than 15 minutes.
    const stalled = readyRow({ state: "uploading", driveId: null, uploadedAt: 0, updatedAt: 1_000 })
    const now = 1_000 + STALLED_UPLOAD_AGE_MS + 1
    expect(STALLED_UPLOAD_AGE_MS).toBe(15 * 60 * 1000)
    expect(isStalledUpload(stalled, "ubuntu", now)).toBe(true)
    expect(isStalledUpload(stalled, "ubuntu", now - 2)).toBe(false)
    expect(isStalledUpload(stalled, "mac", now)).toBe(false)
    expect(isStalledUpload(readyRow({ updatedAt: 0 }), "ubuntu", now)).toBe(false)
    expect(rowStatusText(stalled, "ubuntu", null, false, now)).toBe("Stalled on mac: no progress for more than 15 minutes. That machine closed the app or lost its network. Remove the row, or wait.")
    expect(rowStatusText(stalled, "ubuntu", null, false, now - 2)).toBe("Uploading on mac")
    expect(rowActions(stalled, "ubuntu", false)).toEqual(["remove"])
    expect(rowStatusText(readyRow({ state: "failed", error: "Drive is full." }), "mac", null, false)).toBe("Upload failed. Drive is full.")
    expect(progressPercent({ sent: 3, total: 0 })).toBe(0)
    expect(rowActions(readyRow(), "mac", false)).toEqual(["copy-link", "insert", "open", "download", "remove"])
    expect(rowActions(uploading, "mac", true)).toEqual(["cancel"])
    expect(rowActions(uploading, "ubuntu", false)).toEqual(["remove"])
  })

  it("refuses a file over the limit before the upload, with its size in the message", () => {
    const plan = planUploads(
      [
        { name: "small.txt", size: 10 },
        { name: "big.iso", size: 100 * 1024 * 1024 + 1 },
      ],
      100 * 1024 * 1024,
    )
    expect(plan.accepted.map((file) => file.name)).toEqual(["small.txt"])
    expect(plan.refused).toEqual(['"big.iso" is larger than the limit of 100 MB for each file, so the app did not upload it.'])
  })
})

describe("upload queue", () => {
  function setup(answers: Array<DriveAnswer<{ file: { driveId: string; name: string; size: number; mimeType: string; createdTime: number }; folderId: string }>>) {
    const { files, meta } = filesDoc()
    let next = 0
    const uploads: string[] = []
    const deps: UploadQueueDependencies<{ name: string; size: number; type: string }> = {
      upload: async (id, file, folderId) => {
        uploads.push(`${file.name}@${folderId ?? "none"}`)
        return answers.shift() ?? { ok: false, kind: "other", message: "no answer" }
      },
      cancelUpload: vi.fn(),
      newId: () => `id${(next += 1)}`,
      now: () => 1000 + next,
      machine: () => "mac",
      folderId: () => readFolderId(meta),
      setFolderId: (id) => void writeFolderId(meta, id),
      addRow: (row) => addUploadingRow(files, row),
      completeRow: (id, file) => completeUploadRow(files, id, file),
      failRow: (id, message) => void failUploadRow(files, id, message),
      removeRow: (id) => removeFileRow(files, id),
      onChange: () => undefined,
    }
    return { files, meta, uploads, queue: createUploadQueue(deps), deps }
  }

  it("uploads one file at a time, keeps the folder id, and marks the results", async () => {
    const { files, meta, uploads, queue } = setup([
      { ok: true, folderId: "folder1", file: { driveId: "d1", name: "a.txt", size: 1, mimeType: "text/plain", createdTime: 5 } },
      { ok: false, kind: "quota", message: "Your Google Drive is full." },
      { ok: false, kind: "cancelled", message: "The upload stopped." },
    ])
    const ids = queue.enqueue([
      { name: "a.txt", size: 1, type: "text/plain" },
      { name: "b.txt", size: 1, type: "text/plain" },
      { name: "c.txt", size: 1, type: "text/plain" },
    ])
    expect(ids).toEqual(["id1", "id2", "id3"])
    expect(queue.isWaiting("id2")).toBe(true)
    await queue.idle()
    expect(uploads).toEqual(["a.txt@none", "b.txt@folder1", "c.txt@folder1"])
    expect(readFolderId(meta)).toBe("folder1")
    expect(snapshotFileRow(files, "id1")).toMatchObject({ state: "ready", driveId: "d1" })
    expect(snapshotFileRow(files, "id2")).toMatchObject({ state: "failed", error: "Your Google Drive is full." })
    expect(snapshotFileRow(files, "id3")).toBeNull()
    expect(queue.ownIds().size).toBe(0)
  })

  it("drops a waiting file on cancel, and keeps the progress of its own uploads only", async () => {
    const { files, queue, deps } = setup([{ ok: true, folderId: "f", file: { driveId: "d1", name: "a", size: 1, mimeType: "x", createdTime: 1 } }])
    const [first, second] = queue.enqueue([
      { name: "a", size: 1, type: "" },
      { name: "b", size: 1, type: "" },
    ])
    queue.cancel(second ?? "")
    expect(snapshotFileRow(files, second ?? "")).toBeNull()
    queue.noteProgress({ uploadId: "other", sent: 1, total: 2 })
    expect(queue.progress("other")).toBeNull()
    queue.noteProgress({ uploadId: first ?? "", sent: 1, total: 2 })
    expect(queue.progress(first ?? "")).toEqual({ uploadId: first, sent: 1, total: 2 })
    queue.cancel(first ?? "")
    expect(deps.cancelUpload).toHaveBeenCalledWith(first)
    await queue.idle()
  })

  // Unit 26B-fix, F11: one write of the progress time each minute at most.
  it("writes the time of the progress into the row at most once a minute", async () => {
    const { files, meta } = filesDoc()
    let clock = 10_000
    let finish: (answer: DriveAnswer<{ file: { driveId: string; name: string; size: number; mimeType: string; createdTime: number }; folderId: string }>) => void = () => undefined
    const touched: number[] = []
    const queue = createUploadQueue<{ name: string; size: number; type: string }>({
      upload: () => new Promise((resolve) => (finish = resolve)),
      cancelUpload: vi.fn(),
      newId: () => "id1",
      now: () => clock,
      machine: () => "mac",
      folderId: () => readFolderId(meta),
      setFolderId: (id) => void writeFolderId(meta, id),
      addRow: (row) => addUploadingRow(files, row),
      completeRow: (id, file) => completeUploadRow(files, id, file),
      failRow: (id, message) => void failUploadRow(files, id, message),
      removeRow: (id) => removeFileRow(files, id),
      touchRow: (id, now) => {
        touched.push(now)
        touchUploadRow(files, id, now)
      },
      onChange: () => undefined,
    })
    queue.enqueue([{ name: "a", size: 10, type: "" }])
    clock += 30_000
    queue.noteProgress({ uploadId: "id1", sent: 1, total: 10 })
    clock += 31_000
    queue.noteProgress({ uploadId: "id1", sent: 2, total: 10 })
    clock += 10_000
    queue.noteProgress({ uploadId: "id1", sent: 3, total: 10 })
    expect(touched).toEqual([71_000])
    expect(snapshotFileRow(files, "id1")?.updatedAt).toBe(71_000)
    finish({ ok: true, folderId: "f", file: { driveId: "d1", name: "a", size: 10, mimeType: "x", createdTime: 1 } })
    await queue.idle()
  })
})

describe("Remove with Undo", () => {
  function setup(trashAnswers: DriveAnswer[], desktop = true) {
    const { files } = filesDoc()
    restoreFileRow(files, readyRow())
    const calls: string[] = []
    const errors: string[] = []
    const removed: string[] = []
    const deps: FileRemoveDependencies = {
      snapshot: (id) => snapshotFileRow(files, id),
      removeRow: (id) => removeFileRow(files, id),
      restoreRow: (row) => restoreFileRow(files, row),
      hasRow: (id) => files.has(id),
      setTrashed: desktop
        ? async (driveId, trashed) => {
            calls.push(`${driveId}:${trashed}`)
            return trashAnswers.shift() ?? { ok: true }
          }
        : null,
      onRemoved: (row) => removed.push(row.id),
      onError: (message) => errors.push(message),
      desktopOnlyMessage: "desktop only",
    }
    return { files, calls, errors, removed, undo: createFileRemoveUndo(deps) }
  }

  it("removes the row at once, moves the file to the Drive trash, and Undo brings both back", async () => {
    const { files, calls, removed, undo } = setup([])
    await undo.remove("row1", false)
    expect(files.has("row1")).toBe(false)
    expect(removed).toEqual(["row1"])
    expect(calls).toEqual(["drive1:true"])
    const restored = await undo.undo()
    expect(restored?.id).toBe("row1")
    expect(calls).toEqual(["drive1:true", "drive1:false"])
    expect(snapshotFileRow(files, "row1")).toEqual(readyRow())
    expect(await undo.undo()).toBeNull()
  })

  it("puts the row back when the move to the trash fails, and keeps it removed for a file that Drive does not have", async () => {
    const failed = setup([{ ok: false, kind: "network", message: "No network." }])
    await failed.undo.remove("row1", false)
    expect(failed.files.has("row1")).toBe(true)
    expect(failed.errors[0]).toMatch(/did not move to the Drive trash.*No network/)
    expect(await failed.undo.undo()).toBeNull()

    const gone = setup([{ ok: false, kind: "not-found", message: "gone" }])
    await gone.undo.remove("row1", false)
    expect(gone.files.has("row1")).toBe(false)
    expect(gone.errors).toEqual([])
  })

  it("needs the desktop app for a file in Drive", async () => {
    const { files, errors, undo } = setup([], false)
    await undo.remove("row1", false)
    expect(files.has("row1")).toBe(true)
    expect(errors).toEqual(["desktop only"])
  })
})

describe("File storage section text", () => {
  const base = {
    available: true,
    unavailableReason: null,
    email: "u@example.com",
    protection: "safe-storage" as const,
    machineName: "mac",
    limitBytes: 100 * 1024 * 1024,
    cacheBytes: 0,
    message: null,
  }

  it("names the desktop app in a browser", () => {
    expect(fileStorageText(null, false)).toMatchObject({ state: "browser", showLogin: false })
    expect(fileStorageText(null, false).summary).toMatch(/desktop app/)
  })

  it("offers Log in, Log in again, Cancel, and Log out for each state", () => {
    expect(fileStorageText({ ...base, state: "logged-out" }, true)).toMatchObject({ showLogin: true, loginLabel: "Log in", showLogout: false })
    expect(fileStorageText({ ...base, state: "login-expired" }, true)).toMatchObject({ showLogin: true, loginLabel: "Log in again", showLogout: true })
    expect(fileStorageText({ ...base, state: "logging-in" }, true)).toMatchObject({ showCancel: true, showLogin: false })
    const loggedIn = fileStorageText({ ...base, state: "logged-in" }, true)
    expect(loggedIn).toMatchObject({ showLogout: true, showLogin: false })
    expect(loggedIn.summary).toBe("Logged in to Google as u@example.com.")
    expect(loggedIn.protection).toMatch(/encrypted/)
    expect(fileStorageText({ ...base, state: "logged-in", protection: "file-permissions" }, true).protection).toMatch(/mode 600/)
    expect(fileStorageText({ ...base, available: false, unavailableReason: "No client.", state: "logged-out" }, true)).toMatchObject({ state: "unavailable", summary: "No client." })
  })

  // Unit 26B-logout: Log out ends the login of this machine only, and the
  // note names the Google Account page that removes the access everywhere.
  it("says that Log out affects only this machine, next to each Log out button", () => {
    for (const state of ["logged-in", "login-expired"] as const) {
      const note = fileStorageText({ ...base, state }, true).logoutNote
      expect(note).toMatch(/this machine only/)
      expect(note).toMatch(/Your connections to third-party apps and services/)
      expect(note).toContain("https://myaccount.google.com/connections")
    }
    expect(fileStorageText({ ...base, state: "logged-out" }, true).logoutNote).toBe("")
    expect(fileStorageText(null, false).logoutNote).toBe("")
  })
})
