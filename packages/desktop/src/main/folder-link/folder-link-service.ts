import { createHash, randomUUID } from "node:crypto"
import { mkdir, readdir, readFile, rename, rmdir, link, lstat, stat, unlink } from "node:fs/promises"
import path from "node:path"
import {
  EMPTY_FOLDER_LINK_DATA,
  loadFolderLinkData,
  saveFolderLinkData,
  type FolderLinkData,
  type FolderRecord,
  type GroupRecord,
  type SkipReason,
} from "./folder-link-store"
import { adoptGroupFolders, groupFolderName, isSafeRelativePath, joinRelative, parentOf, pathKey, planFolder, type FolderLayout, type FolderPlan, type PathHolder } from "./folder-plan"
import { FolderLinkBaseStore, folderLinkBaseDir } from "./folder-link-base"
import { FolderPictureIndex } from "./folder-pictures"
import { checkFileAt, errorCode, hashText, replaceFileAtomic, TEMP_PREFIX, writeTempFile, type FileCheck } from "./file-guard"
import {
  deleteConfirmed,
  documentsOfMissingGroups,
  isGroupFolderName,
  isMarkdownName,
  readMarkdownBytes,
  scanFolder,
  type BusyEntries,
  type DiskFile,
  type DiskListing,
} from "./folder-scan"

// Unit 34C-1: the writer of the linked folder (Q-A 9.2, 9.5). The page turns
// each document into its Export Markdown text and sends it here with the
// layout of the index. This class owns the folder, the hidden list
// (`./folder-link-store.ts`), the skip rule, and every disk change.
//
// The rules for the safety of the files of the user:
// - A file whose text differs from the last text that this machine wrote is
//   never written, moved, or sent to the trash. It goes into the list of
//   skipped files, which Settings > Folder shows.
// - A file or a folder that is not in the hidden list belongs to the user.
//   A new file never replaces it: the name gets " 2" instead, and a new
//   file is made with a hard link, which fails on a name that exists.
// - Files that do not end in ".md", hidden files, and folders inside a group
//   folder stay as they are.
// - A linked folder that is gone gets no write, and the status names the
//   error. The app makes the default folder at the first link only.
//
// No `electron` here: `trashItem` comes from the caller, so
// `tests/folder-link-service.test.ts` runs every rule on a temp folder.

export type FolderState = "linked" | "missing" | "none"

export interface SkippedFile {
  path: string
  reason: string
}

// What Settings > Folder shows. The shape must match
// `packages/editor/src/folder-link/host-folder-bridge.ts`.
export interface FolderStatus {
  root: string | null
  state: FolderState
  error: string | null
  skipped: SkippedFile[]
  // The files of the hidden list.
  files: number
  platform: string
}

export type WriteResult = "written" | "same" | "skipped" | "waiting" | "no-folder"

export type RevealAnswer = { ok: true; path: string; kind: "file" | "folder" } | { ok: false; message: string }

// Unit 34C-2: one change of the folder that the page applies to the index
// and the documents. The shape must match
// `packages/editor/src/folder-link/host-folder-bridge.ts`.
export type FolderChange =
  | { token: string; kind: "group-new"; name: string }
  | { token: string; kind: "group-rename"; id: string; name: string }
  | { token: string; kind: "group-delete"; id: string }
  // `title` is null when the name part of the file stayed. `moved` is true
  // when the file went to another folder, and `groupId` is then its group.
  | { token: string; kind: "rename"; id: string; title: string | null; moved: boolean; groupId: string | null }
  // `base` is null for a file that has no base yet (a file of 34C-1).
  | { token: string; kind: "edit"; id: string; text: string; base: string | null }
  | { token: string; kind: "delete"; id: string }
  | { token: string; kind: "add"; title: string; groupId: string | null; text: string }

export type ChangeOutcome = { outcome: "done"; id?: string; text?: string } | { outcome: "later" } | { outcome: "failed"; reason: string }

// What a scan for the watch found.
export interface ScanNotice {
  // The page has changes to take.
  changes: boolean
  // A file is missing, and its delete waits for the next scan.
  waitingDeletes: boolean
}

type PlannedChange =
  | { kind: "group-new"; path: string; ino: number }
  | { kind: "group-rename"; id: string; path: string; ino: number }
  | { kind: "group-delete"; id: string }
  | { kind: "rename"; id: string; file: DiskFile; title: string | null; moved: boolean; groupId: string | null }
  | { kind: "edit"; id: string; file: DiskFile; text: string; hash: string }
  | { kind: "delete"; id: string }
  | { kind: "add"; file: DiskFile; title: string; groupId: string | null; text: string; hash: string }

interface ChangeJob {
  change: PlannedChange
  startedAt: number
}

interface LeftAloneFile {
  path: string
  reason: string
  size: number
  mtimeMs: number
}

// A job that the page does not end in this time ends by itself. WHY: a page
// that closed or crashed must not hold a document forever.
const CHANGE_JOB_TIMEOUT_MS = 120_000
// The most changes of one take. The page takes again for the rest.
const MAX_CHANGES_PER_TAKE = 50
const MAX_TAKE_TEXT_BYTES = 32 * 1024 * 1024

export interface FolderLinkServiceOptions {
  storePath: string
  now?: () => number
  // The folder of the first link, or null for no folder. A later start never
  // uses it.
  firstLinkRoot: string | null
  trashItem: (absolutePath: string) => Promise<void>
  platform?: string
  onStatus?: (status: FolderStatus) => void
  log?: (message: string) => void
  // Unit 35C: more files that x-editor keeps as they are, for example a
  // picture that differs from its hub copy. They show in the same list.
  extraSkipped?: () => SkippedFile[]
}

export const SKIP_REASON_TEXT: Record<SkipReason, string> = {
  changed: "Changed by another app",
  missing: "Moved or deleted outside x-editor",
  "trash-failed": "The system trash did not take it",
}

// Finder writes this file into each folder that it shows. A group folder
// that holds only this file counts as empty.
const FINDER_FILE = ".DS_Store"

// Unit 35B: the hash, the file check, and the atomic write moved to
// `./file-guard.ts`, so the Opened section uses the same rules. The name stays
// exported here for the tests of unit 34C.
export { hashText }

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

export class FolderLinkService {
  private data: FolderLinkData
  private readonly documents = new Map<string, FolderRecord>()
  private readonly groups = new Map<string, GroupRecord>()
  private layout: FolderLayout | null = null
  private plan: FolderPlan | null = null
  // The newest text of a document that has no place yet, or that waits for
  // a folder that is gone.
  private readonly pendingTexts = new Map<string, string>()
  private chain: Promise<unknown> = Promise.resolve()
  private lastStatusKey = ""
  private lastError: string | null = null
  private readonly bases: FolderLinkBaseStore
  // Unit 34C-2: the changes that the page works on now, by token.
  private readonly jobs = new Map<string, ChangeJob>()
  // The time of the first scan that missed a file (document id) or a folder
  // ("group:" and the group id).
  private readonly missingSince = new Map<string, number>()
  // New or changed files that the app does not take, by path key.
  private readonly leftAlone = new Map<string, LeftAloneFile>()
  // Unit 35E: the picture keys of every .md file of the folder. The scan feeds
  // it, so a closed document sends its pictures too.
  private readonly pictureIndex = new FolderPictureIndex()
  private pictureListener: ((keys: readonly string[]) => void) | null = null

  constructor(private readonly options: FolderLinkServiceOptions) {
    this.bases = new FolderLinkBaseStore(folderLinkBaseDir(options.storePath))
    this.data = loadFolderLinkData(options.storePath)
    for (const record of this.data.documents) this.documents.set(record.id, record)
    for (const record of this.data.groups) this.groups.set(record.id, record)
  }

  // Makes the default folder at the first link. Runs once, at the start.
  start(): Promise<FolderStatus> {
    return this.run(async () => {
      if (!this.data.linked && this.options.firstLinkRoot !== null) {
        await mkdir(this.options.firstLinkRoot, { recursive: true })
        this.data = { ...EMPTY_FOLDER_LINK_DATA, documents: [], groups: [], root: this.options.firstLinkRoot, linked: true }
        this.save()
      }
      return this.statusNow()
    })
  }

  status(): Promise<FolderStatus> {
    return this.run(() => this.statusNow())
  }

  setLayout(layout: FolderLayout): Promise<FolderStatus> {
    return this.run(async () => {
      this.layout = layout
      if ((await this.rootState()) === "linked") await this.applyLayout()
      return this.statusNow()
    })
  }

  write(id: string, text: string): Promise<WriteResult> {
    return this.run(async () => {
      const result = await this.writeNow(id, text)
      this.save()
      return result
    })
  }

  trashDocuments(ids: readonly string[]): Promise<FolderStatus> {
    return this.run(async () => {
      const linked = (await this.rootState()) === "linked"
      for (const id of ids) {
        this.pendingTexts.delete(id)
        this.plan?.documents.delete(id)
        const record = this.documents.get(id)
        if (!record) continue
        // WHY keep the record of a folder that is gone: the file may come
        // back with its disk. The next pass sends it to the trash then.
        record.removed = true
        if (linked) await this.settleRemoved(record)
      }
      this.save()
      return this.statusNow()
    })
  }

  // Links another folder (Settings > Folder > Change...). The old folder and
  // its files stay as they are. The page then sends every document again.
  setRoot(root: string): Promise<FolderStatus> {
    return this.run(async () => {
      if (!path.isAbsolute(root)) throw new Error("The folder must have an absolute path.")
      const info = await stat(root)
      if (!info.isDirectory()) throw new Error("The chosen path is not a folder.")
      if (this.data.root !== null && path.resolve(this.data.root) === path.resolve(root)) return this.statusNow()
      this.documents.clear()
      this.groups.clear()
      this.pendingTexts.clear()
      this.jobs.clear()
      this.missingSince.clear()
      this.leftAlone.clear()
      // Unit 35E WHY: the picture keys of the old folder must not fetch
      // pictures into the new folder.
      this.announcePictureKeys(this.pictureIndex.reset())
      this.plan = null
      this.data = { ...EMPTY_FOLDER_LINK_DATA, documents: [], groups: [], root: path.resolve(root), linked: true }
      if (this.layout) await this.applyLayout()
      this.save()
      return this.statusNow()
    })
  }

  // The file of a document or the folder of a group, for Show in Finder.
  reveal(target: { kind: "document" | "group" | "root"; id?: string }): Promise<RevealAnswer> {
    return this.run(async (): Promise<RevealAnswer> => {
      const root = this.data.root
      if (root === null) return { ok: false, message: "No folder is linked. Choose one in Settings > Folder." }
      if ((await this.rootState()) !== "linked") return { ok: false, message: `The folder ${root} is missing.` }
      if (target.kind === "root") return { ok: true, path: root, kind: "folder" }
      const record = target.kind === "document" ? this.documents.get(target.id ?? "") : this.groups.get(target.id ?? "")
      if (!record || ("removed" in record && record.removed === true)) {
        return { ok: false, message: target.kind === "document" ? "The file of this document is not written yet. Try again in a few seconds." : "The folder of this group is not made yet." }
      }
      const absolute = this.absolute(record.path)
      try {
        await lstat(absolute)
      } catch {
        return { ok: false, message: `${record.path} is not in the folder.` }
      }
      return { ok: true, path: absolute, kind: target.kind === "document" ? "file" : "folder" }
    })
  }

  // Waits for every disk change that started before this call.
  idle(): Promise<void> {
    return this.run(async () => undefined)
  }

  // The linked folder, for the watch. Null when no folder is linked.
  root(): string | null {
    return this.data.root
  }

  // Unit 35C (Q-A 19.5): the folder of the .md file of a document, relative to
  // the linked folder. It is "" for a file at the top. Null when no folder is
  // linked or the document has no place yet. WHY: a picture path in a document
  // is relative to the folder of its .md file, as in Typora and Obsidian. The
  // real place of the file counts first. A group folder that got a number
  // ("Notes 2") is then the real name, not the group name.
  documentFolder(id: string): string | null {
    if (this.data.root === null) return null
    const record = this.documents.get(id)
    if (record !== undefined && record.removed !== true) return parentOf(record.path)
    const planned = this.plan?.documents.get(id)
    return planned === undefined ? null : parentOf(planned)
  }

  // Unit 38J (Q-A 38.2): the full path of the .md file of a document, for the
  // status line. Null when no folder is linked or the document has no place
  // yet. The real place of the file counts first, as in `documentFolder`, so
  // a name with a number ("Notes 2.md") shows as it is on the disk. A document
  // that is not written yet shows the planned place.
  documentPath(id: string): string | null {
    if (this.data.root === null) return null
    const record = this.documents.get(id)
    const relative = record !== undefined && record.removed !== true ? record.path : this.plan?.documents.get(id)
    if (relative === undefined || !isSafeRelativePath(relative)) return null
    return this.absolute(relative)
  }

  // Unit 35C: sends the status to the page again. The picture sync calls it
  // when its list of kept files changes.
  refreshStatus(): void {
    this.emitStatus()
  }

  // Unit 35E (Q-A 28.4, 29.2): the listener gets the picture keys of every .md
  // file of the folder, open or closed, each time the list changes. A new
  // listener gets the last list at once, so the order of the start does not
  // matter.
  setPictureKeysListener(listener: ((keys: readonly string[]) => void) | null): void {
    this.pictureListener = listener
    const keys = this.pictureIndex.announced()
    if (listener !== null && keys !== null && keys.length > 0) listener(keys)
  }

  private announcePictureKeys(keys: string[] | null): void {
    if (keys === null || this.pictureListener === null) return
    try {
      this.pictureListener(keys)
    } catch (error) {
      this.options.log?.(`The picture listener failed: ${describe(error)}`)
    }
  }

  // Unit 34C-2: a scan for the watch. It tells whether the page has work.
  scanForNotice(): Promise<ScanNotice> {
    return this.run(async () => {
      const { changes, waitingDeletes } = await this.collectChanges()
      return { changes: changes.length > 0, waitingDeletes }
    })
  }

  // Unit 34C-2: the changes for the page. Each change holds its document or
  // its path until `changeDone` with its token, so a write of the app and a
  // second scan leave it alone.
  takeChanges(): Promise<FolderChange[]> {
    return this.run(async () => {
      const { changes } = await this.collectChanges()
      const result: FolderChange[] = []
      let textBytes = 0
      for (const change of changes) {
        if (result.length >= MAX_CHANGES_PER_TAKE) break
        const size = change.kind === "edit" || change.kind === "add" ? Buffer.byteLength(change.text, "utf8") : 0
        if (result.length > 0 && textBytes + size > MAX_TAKE_TEXT_BYTES) break
        textBytes += size
        const token = randomUUID()
        this.jobs.set(token, { change, startedAt: this.now() })
        result.push(this.messageOf(token, change))
      }
      this.save()
      return result
    })
  }

  // Unit 34C-2: the page applied a change, or could not.
  changeDone(token: string, outcome: ChangeOutcome): Promise<FolderStatus> {
    return this.run(async () => {
      const job = this.jobs.get(token)
      if (!job) return this.statusNow()
      this.jobs.delete(token)
      const linked = (await this.rootState()) === "linked"
      if (outcome.outcome === "failed") this.leaveAlone(job.change, outcome.reason)
      else if (outcome.outcome === "done" && linked) await this.settleChange(job.change, outcome)
      if (linked && this.layout) await this.applyLayout()
      else this.save()
      return this.statusNow()
    })
  }

  // ---------------------------------------------------------------------

  private run<T>(task: () => T | Promise<T>): Promise<T> {
    const next = this.chain.then(task)
    this.chain = next.then(
      () => {
        this.lastError = null
        this.emitStatus()
      },
      (error: unknown) => {
        this.lastError = describe(error)
        this.options.log?.(`[desktop] folder link: ${this.lastError}`)
        this.emitStatus()
      },
    )
    return next
  }

  private now(): number {
    return this.options.now?.() ?? Date.now()
  }

  // ---------------------------------------------------------------------
  // Unit 34C-2: the Finder direction.

  private expireJobs(): void {
    const now = this.now()
    for (const [token, job] of this.jobs) {
      if (now - job.startedAt > CHANGE_JOB_TIMEOUT_MS) this.jobs.delete(token)
    }
  }

  private busyEntries(): BusyEntries {
    const documents = new Set<string>()
    const groups = new Set<string>()
    const paths = new Set<string>()
    for (const { change } of this.jobs.values()) {
      if (change.kind === "group-new") paths.add(pathKey(change.path))
      else if (change.kind === "group-rename" || change.kind === "group-delete") {
        groups.add(change.id)
        // WHY: the files of the folder went with it. They get no change of
        // their own, and the app does not move or write them, until the job
        // of the group ends.
        const folder = this.groups.get(change.id)?.path
        if (folder === undefined) continue
        for (const record of this.documents.values()) {
          if (pathKey(parentOf(record.path)) === pathKey(folder)) documents.add(record.id)
        }
        if (change.kind === "group-rename") paths.add(pathKey(change.path))
      } else if (change.kind === "add") paths.add(pathKey(change.file.path))
      else {
        documents.add(change.id)
        if (change.kind === "rename") paths.add(pathKey(change.file.path))
      }
    }
    return { documents, groups, paths }
  }

  // The folder that a group job holds: the new name of a rename, or the
  // folder of the record.
  private heldGroupPath(record: GroupRecord): string {
    for (const { change } of this.jobs.values()) {
      if (change.kind === "group-rename" && change.id === record.id) return change.path
    }
    return record.path
  }

  // The path that a document holds while a job runs: the new name of a
  // rename, or the same name in the new folder of a group rename.
  private heldDocumentPath(record: FolderRecord): string {
    const renamed = this.renamingTo(record.id)
    if (renamed !== undefined) return renamed
    for (const group of this.groups.values()) {
      const held = this.heldGroupPath(group)
      if (held !== group.path && pathKey(parentOf(record.path)) === pathKey(group.path)) return joinRelative(held, record.path.slice(group.path.length + 1))
    }
    return record.path
  }

  // The new path of a document that a rename job holds.
  private renamingTo(id: string): string | undefined {
    for (const { change } of this.jobs.values()) {
      if (change.kind === "rename" && change.id === id) return change.file.path
    }
    return undefined
  }

  // Unit 34G: gives each folder on the disk with the name of a group of the
  // layout that has no record to that group (`adoptGroupFolders`). It changes
  // only the hidden list. No file or folder moves. A folder or a group that a
  // job of the page holds waits for the job.
  private adoptFolders(folders: readonly { path: string; ino?: number }[]): void {
    if (!this.layout) return
    const busy = this.busyEntries()
    const skip = new Set(busy.paths)
    for (const record of this.groups.values()) {
      if (busy.groups.has(record.id)) skip.add(pathKey(record.path))
    }
    const adoptions = adoptGroupFolders(
      this.layout.groups,
      [...this.groups.values()],
      folders.map((folder) => folder.path),
      skip,
    )
    for (const adoption of adoptions) {
      const old = adoption.fromRecord !== undefined ? this.groups.get(adoption.fromRecord) : undefined
      if (adoption.fromRecord !== undefined) this.groups.delete(adoption.fromRecord)
      const ino = folders.find((folder) => pathKey(folder.path) === pathKey(adoption.path))?.ino ?? old?.ino
      this.groups.set(adoption.groupId, { id: adoption.groupId, path: adoption.path, ...(ino !== undefined ? { ino } : {}) })
      this.options.log?.(`[desktop] folder link: the folder ${adoption.path} joins the group ${adoption.groupId}`)
    }
  }

  private isBusy(id: string): boolean {
    return this.jobs.size > 0 && this.busyEntries().documents.has(id)
  }

  private isGroupBusy(id: string): boolean {
    return this.jobs.size > 0 && this.busyEntries().groups.has(id)
  }

  private messageOf(token: string, change: PlannedChange): FolderChange {
    switch (change.kind) {
      case "group-new":
        return { token, kind: "group-new", name: change.path }
      case "group-rename":
        return { token, kind: "group-rename", id: change.id, name: change.path }
      case "group-delete":
        return { token, kind: "group-delete", id: change.id }
      case "rename":
        return { token, kind: "rename", id: change.id, title: change.title, moved: change.moved, groupId: change.groupId }
      case "edit":
        return { token, kind: "edit", id: change.id, text: change.text, base: this.bases.read(change.id) }
      case "delete":
        return { token, kind: "delete", id: change.id }
      case "add":
        return { token, kind: "add", title: change.title, groupId: change.groupId, text: change.text }
    }
  }

  // The folders at the top and the Markdown files at the top and in each
  // folder at the top. Hidden entries, links, other files, and folders in a
  // group folder are not in the listing, so they stay as they are (Q-A 9.6).
  private async listDisk(): Promise<DiskListing> {
    const listing: DiskListing = { files: [], folders: [] }
    const root = this.data.root
    if (root === null) return listing
    const addFile = async (relative: string): Promise<void> => {
      if (!isSafeRelativePath(relative)) return
      try {
        const info = await lstat(this.absolute(relative))
        if (info.isFile()) listing.files.push({ path: relative, ino: info.ino, size: info.size, mtimeMs: info.mtimeMs })
      } catch {
        // The file went away during the scan. The next scan sees it.
      }
    }
    for (const entry of await readdir(root, { withFileTypes: true })) {
      if (entry.isFile() && isMarkdownName(entry.name)) {
        await addFile(entry.name)
        continue
      }
      if (!entry.isDirectory() || !isGroupFolderName(entry.name) || !isSafeRelativePath(entry.name)) continue
      let inner
      try {
        const info = await lstat(this.absolute(entry.name))
        listing.folders.push({ path: entry.name, ino: info.ino })
        inner = await readdir(path.join(root, entry.name), { withFileTypes: true })
      } catch {
        continue
      }
      for (const file of inner) {
        if (file.isFile() && isMarkdownName(file.name)) await addFile(joinRelative(entry.name, file.name))
      }
    }
    return listing
  }

  // The text of a file and its hash, or the reason why the app leaves it.
  private async readChangedFile(file: DiskFile): Promise<{ ok: true; text: string; hash: string } | { ok: false; reason: string } | null> {
    let bytes: Buffer
    try {
      bytes = await readFile(this.absolute(file.path))
    } catch {
      return null
    }
    const check = readMarkdownBytes(bytes)
    if (!check.ok) return check
    return { ok: true, text: check.text, hash: createHash("sha256").update(bytes).digest("hex") }
  }

  // Unit 35E: reads the .md files that changed since the last scan and tells
  // the listener when the keys changed. A failure here must never stop the
  // scan of the documents, so it only goes to the log.
  private async refreshPictureKeys(files: readonly DiskFile[]): Promise<void> {
    try {
      const keys = await this.pictureIndex.refresh(files, async (relative) => {
        try {
          return await readFile(this.absolute(relative))
        } catch {
          return null
        }
      })
      this.announcePictureKeys(keys)
    } catch (error) {
      this.options.log?.(`The picture keys of the folder were not read: ${describe(error)}`)
    }
  }

  private leftAloneNow(file: DiskFile): boolean {
    const entry = this.leftAlone.get(pathKey(file.path))
    return entry !== undefined && entry.size === file.size && entry.mtimeMs === file.mtimeMs
  }

  private groupIdOfFolder(folder: string): string | null | undefined {
    if (folder === "") return null
    for (const record of this.groups.values()) {
      if (pathKey(record.path) === pathKey(folder)) return record.id
    }
    return undefined
  }

  // Compares the hidden list with the disk, and gives the changes for the
  // page. Groups come alone, before any file change, so a file change can
  // name the group of its folder.
  private async collectChanges(): Promise<{ changes: PlannedChange[]; waitingDeletes: boolean }> {
    if ((await this.rootState()) !== "linked") {
      // Unit 35E WHY: a folder that is gone or not linked has no pictures to
      // keep. The picture sync then stops its work for them.
      this.announcePictureKeys(this.pictureIndex.reset())
      return { changes: [], waitingDeletes: false }
    }
    this.expireJobs()
    const listing = await this.listDisk()
    await this.refreshPictureKeys(listing.files)
    // Unit 34G: a new folder with the name of a group joins that group here,
    // so the scan gives no `group-new` for it.
    this.adoptFolders(listing.folders)
    const documents = [...this.documents.values()]
    const groups = [...this.groups.values()]
    const findings = scanFolder(documents, groups, listing, this.busyEntries())
    const now = this.now()
    const groupChanges: PlannedChange[] = []
    const fileChanges: PlannedChange[] = []
    const missingNow = new Set<string>()
    const missingGroups = new Set<string>()
    let waitingDeletes = false
    const confirm = (key: string): boolean => {
      missingNow.add(key)
      const first = this.missingSince.get(key)
      if (first === undefined) this.missingSince.set(key, now)
      const confirmed = deleteConfirmed(first, now)
      if (!confirmed) waitingDeletes = true
      return confirmed
    }
    for (const finding of findings) {
      if (finding.kind === "group-ino") {
        const record = this.groups.get(finding.id)
        if (record) record.ino = finding.ino
      } else if (finding.kind === "group-new") {
        groupChanges.push({ kind: "group-new", path: finding.path, ino: finding.ino })
      } else if (finding.kind === "group-rename") {
        groupChanges.push({ kind: "group-rename", id: finding.id, path: finding.path, ino: finding.ino })
      } else if (finding.kind === "group-missing") {
        missingGroups.add(finding.id)
        if (confirm(`group:${finding.id}`)) groupChanges.push({ kind: "group-delete", id: finding.id })
      }
    }
    // WHY: the delete of a group folder takes its files with it. The group
    // delete sends those documents to the Trash, so they get no delete of
    // their own.
    const inMissingGroups = documentsOfMissingGroups(documents, groups, missingGroups)
    for (const finding of findings) {
      if (finding.kind === "check") {
        const record = this.documents.get(finding.id)
        if (!record || this.leftAloneNow(finding.file)) continue
        const read = await this.readChangedFile(finding.file)
        if (read === null) continue
        if (read.ok && read.hash === record.hash) {
          // The text is the text of this machine: an own write, or a save of
          // the same text. Only the stats change.
          Object.assign(record, { ino: finding.file.ino, size: finding.file.size, mtimeMs: finding.file.mtimeMs })
          delete record.skipped
          continue
        }
        if (!read.ok) {
          this.leftAlone.set(pathKey(finding.file.path), { path: finding.file.path, reason: read.reason, size: finding.file.size, mtimeMs: finding.file.mtimeMs })
          continue
        }
        fileChanges.push({ kind: "edit", id: finding.id, file: finding.file, text: read.text, hash: read.hash })
      } else if (finding.kind === "rename") {
        const groupId = this.groupIdOfFolder(parentOf(finding.file.path))
        // A folder that is not a group yet: its group comes first.
        if (groupId === undefined) continue
        fileChanges.push({ kind: "rename", id: finding.id, file: finding.file, title: finding.title, moved: finding.folderChanged, groupId })
      } else if (finding.kind === "missing") {
        if (inMissingGroups.has(finding.id)) continue
        if (confirm(finding.id)) fileChanges.push({ kind: "delete", id: finding.id })
      } else if (finding.kind === "add") {
        if (this.leftAloneNow(finding.file)) continue
        const groupId = this.groupIdOfFolder(parentOf(finding.file.path))
        if (groupId === undefined) continue
        const read = await this.readChangedFile(finding.file)
        if (read === null) continue
        if (!read.ok) {
          this.leftAlone.set(pathKey(finding.file.path), { path: finding.file.path, reason: read.reason, size: finding.file.size, mtimeMs: finding.file.mtimeMs })
          continue
        }
        fileChanges.push({ kind: "add", file: finding.file, title: finding.title, groupId, text: read.text, hash: read.hash })
      }
    }
    for (const key of [...this.missingSince.keys()]) {
      if (!missingNow.has(key)) this.missingSince.delete(key)
    }
    const onDisk = new Set([...listing.files, ...listing.folders].map((entry) => pathKey(entry.path)))
    for (const key of [...this.leftAlone.keys()]) {
      if (!onDisk.has(key)) this.leftAlone.delete(key)
    }
    return { changes: groupChanges.length > 0 ? groupChanges : fileChanges, waitingDeletes }
  }

  private leaveAlone(change: PlannedChange, reason: string): void {
    const file = "file" in change ? change.file : null
    if (file) this.leftAlone.set(pathKey(file.path), { path: file.path, reason, size: file.size, mtimeMs: file.mtimeMs })
    else if (change.kind === "group-new") this.leftAlone.set(pathKey(change.path), { path: change.path, reason, size: 0, mtimeMs: 0 })
  }

  private async statsOf(relative: string): Promise<{ ino: number; size: number; mtimeMs: number } | null> {
    try {
      const info = await lstat(this.absolute(relative))
      return { ino: info.ino, size: info.size, mtimeMs: info.mtimeMs }
    } catch {
      return null
    }
  }

  private async settleChange(change: PlannedChange, outcome: { id?: string; text?: string }): Promise<void> {
    switch (change.kind) {
      case "group-new": {
        if (outcome.id === undefined) return
        this.groups.set(outcome.id, { id: outcome.id, path: change.path, ino: change.ino })
        return
      }
      case "group-rename": {
        const record = this.groups.get(change.id)
        if (!record) return
        const before = record.path
        // The files of the folder went along with it.
        for (const file of this.documents.values()) {
          if (pathKey(parentOf(file.path)) === pathKey(before)) file.path = joinRelative(change.path, file.path.slice(before.length + 1))
        }
        Object.assign(record, { path: change.path, ino: change.ino })
        return
      }
      case "group-delete":
        this.missingSince.delete(`group:${change.id}`)
        return
      case "delete":
        this.missingSince.delete(change.id)
        return
      case "rename": {
        const record = this.documents.get(change.id)
        const stats = await this.statsOf(change.file.path)
        if (!record || !stats) return
        Object.assign(record, { path: change.file.path, ino: stats.ino })
        // WHY no new size and time: a rename and an edit can come together.
        // The next scan compares the hash then.
        delete record.skipped
        return
      }
      case "edit": {
        const record = this.documents.get(change.id)
        if (!record) return
        // The text of the file is in the document now. It is the base of the
        // next merge.
        this.bases.write(change.id, change.text)
        const stats = await this.statsOf(record.path)
        const unchanged = stats !== null && stats.ino === change.file.ino && stats.size === change.file.size && stats.mtimeMs === change.file.mtimeMs
        // WHY size -1 for a file that changed again: the next scan reads it
        // and merges the new change from this base.
        Object.assign(record, { hash: change.hash, ino: change.file.ino, size: unchanged ? change.file.size : -1, mtimeMs: change.file.mtimeMs })
        delete record.skipped
        this.pendingTexts.delete(change.id)
        if (unchanged && outcome.text !== undefined) this.pendingTexts.set(change.id, outcome.text)
        return
      }
      case "add": {
        const id = outcome.id
        if (id === undefined || this.documents.has(id)) return
        const stats = await this.statsOf(change.file.path)
        const unchanged = stats !== null && stats.ino === change.file.ino && stats.size === change.file.size && stats.mtimeMs === change.file.mtimeMs
        this.documents.set(id, { id, path: change.file.path, ino: change.file.ino, size: unchanged ? change.file.size : -1, mtimeMs: change.file.mtimeMs, hash: change.hash })
        this.bases.write(id, change.text)
        return
      }
    }
  }

  private emitStatus(): void {
    const status = this.statusSnapshot(this.cachedState)
    const key = JSON.stringify(status)
    if (key === this.lastStatusKey) return
    this.lastStatusKey = key
    this.options.onStatus?.(status)
  }

  private cachedState: FolderState = "none"

  private async rootState(): Promise<FolderState> {
    const root = this.data.root
    if (root === null) return (this.cachedState = "none")
    try {
      const info = await stat(root)
      this.cachedState = info.isDirectory() ? "linked" : "missing"
    } catch {
      this.cachedState = "missing"
    }
    return this.cachedState
  }

  private async statusNow(): Promise<FolderStatus> {
    return this.statusSnapshot(await this.rootState())
  }

  private statusSnapshot(state: FolderState): FolderStatus {
    const skipped = [...this.documents.values()]
      .filter((record) => record.skipped !== undefined)
      .map((record) => ({ path: record.path, reason: SKIP_REASON_TEXT[record.skipped ?? "changed"] }))
      .concat([...this.leftAlone.values()].map((entry) => ({ path: entry.path, reason: entry.reason })))
      .concat(this.options.extraSkipped?.() ?? [])
      .sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
    let error: string | null = null
    if (state === "missing") error = `The folder ${this.data.root ?? ""} is missing. x-editor writes no file until it is back, or until you choose another folder.`
    else if (state === "none") error = null
    else error = this.lastError
    return {
      root: this.data.root,
      state,
      error,
      skipped,
      files: [...this.documents.values()].filter((record) => record.removed !== true).length,
      platform: this.options.platform ?? process.platform,
    }
  }

  private save(): void {
    this.data = { ...this.data, documents: [...this.documents.values()], groups: [...this.groups.values()] }
    saveFolderLinkData(this.options.storePath, this.data)
  }

  private absolute(relative: string): string {
    const root = this.data.root
    if (root === null || !isSafeRelativePath(relative)) throw new Error(`Refused the path ${relative}.`)
    return path.join(root, ...relative.split("/"))
  }

  // Compares the file at the place of `record` with the text that this
  // machine wrote last. The size, the time, and the file number decide in
  // most cases, with no read. WHY the hash after that: a copy or a save
  // with the same text gives a new time, and the file is still ours.
  private async checkFile(record: FolderRecord): Promise<FileCheck> {
    return checkFileAt(this.absolute(record.path), record)
  }

  // Marks the record by the check. True when the file is ours and current.
  private async isCurrent(record: FolderRecord): Promise<boolean> {
    const check = await this.checkFile(record)
    if (check.kind === "same") {
      record.ino = check.ino
      record.size = check.size
      record.mtimeMs = check.mtimeMs
      if (record.skipped === "changed" || record.skipped === "missing") delete record.skipped
      return true
    }
    record.skipped = check.kind
    return false
  }

  // The names of the disk: every entry at the top of the folder and in each
  // folder at the top, as path keys. One read of each folder.
  private async scanDisk(): Promise<{ keys: Set<string>; folders: string[] }> {
    const keys = new Set<string>()
    const folders: string[] = []
    const root = this.data.root
    if (root === null) return { keys, folders }
    for (const entry of await readdir(root, { withFileTypes: true })) {
      keys.add(pathKey(entry.name))
      if (!entry.isDirectory() || entry.name.startsWith(".")) continue
      if (isGroupFolderName(entry.name)) folders.push(entry.name)
      try {
        for (const inner of await readdir(path.join(root, entry.name))) keys.add(pathKey(joinRelative(entry.name, inner)))
      } catch {
        // A folder that went away between the two reads holds nothing.
      }
    }
    return { keys, folders }
  }

  private async replan(): Promise<FolderPlan | null> {
    if (!this.layout) return null
    const { keys: onDisk, folders } = await this.scanDisk()
    // Unit 34G: before the plan, a group with no record takes the folder of
    // its name. WHY: else the plan sees that folder as a folder of the user
    // and gives the group "Notes 2".
    this.adoptFolders(folders.map((folder) => ({ path: folder })))
    const holders = new Map<string, PathHolder>()
    const inLayout = new Set(this.layout.documents.map((document) => document.id))
    for (const record of this.documents.values()) {
      const fixed = record.skipped !== undefined || record.removed === true || !inLayout.has(record.id)
      // Unit 34C-2: a document that a rename job holds owns its new path.
      // WHY: the file is there already, and the plan must not give the
      // document " 2" because of its own file.
      holders.set(pathKey(this.heldDocumentPath(record)), { owner: record.id, fixed })
    }
    for (const record of this.groups.values()) holders.set(pathKey(this.heldGroupPath(record)), { owner: `group:${record.id}`, fixed: false })
    // Unit 34C-2: a new folder that a job holds belongs to the new group of
    // the page with that name. WHY: the page makes the group before the job
    // ends, and the plan must not give that group "Home 2" because of its
    // own folder.
    const recorded = new Set(this.groups.keys())
    for (const { change } of this.jobs.values()) {
      if (change.kind !== "group-new") continue
      const key = pathKey(change.path)
      if (holders.has(key)) continue
      const group = this.layout.groups.find((candidate) => !recorded.has(candidate.id) && pathKey(groupFolderName(candidate.name)) === key)
      if (group) holders.set(key, { owner: `group:${group.id}`, fixed: false })
    }
    this.plan = planFolder(this.layout, (relative) => {
      const key = pathKey(relative)
      return holders.get(key) ?? (onDisk.has(key) ? "foreign" : "free")
    })
    return this.plan
  }

  private async exists(absolute: string): Promise<boolean> {
    try {
      await lstat(absolute)
      return true
    } catch {
      return false
    }
  }

  private async sameEntry(a: string, b: string): Promise<boolean> {
    try {
      const [first, second] = await Promise.all([lstat(a), lstat(b)])
      return first.ino === second.ino && first.dev === second.dev
    } catch {
      return false
    }
  }

  private async applyLayout(): Promise<void> {
    const plan = await this.replan()
    if (!plan || !this.layout) return
    await this.applyGroups(plan)
    await this.moveFiles(plan)
    for (const [id, text] of [...this.pendingTexts]) {
      if (plan.documents.has(id)) await this.writeNow(id, text)
    }
    for (const record of [...this.documents.values()]) {
      if (record.removed === true) await this.settleRemoved(record)
      else if (record.skipped !== undefined) await this.isCurrent(record)
    }
    await this.settleRemovedGroups()
    this.save()
  }

  private async applyGroups(plan: FolderPlan): Promise<void> {
    for (const [groupId, target] of plan.groups) {
      // Unit 34C-2: a Finder rename or delete of this folder runs in the
      // page. WHY skip: a mkdir here makes a deleted folder come back.
      if (this.isGroupBusy(groupId)) continue
      const record = this.groups.get(groupId)
      const targetPath = this.absolute(target)
      if (record && record.path !== target) {
        const oldPath = this.absolute(record.path)
        const canRename = (await this.exists(oldPath)) && (!(await this.exists(targetPath)) || (await this.sameEntry(oldPath, targetPath)))
        if (canRename) {
          // WHY one rename of the folder: the files of the user in it go
          // along, as the user expects from a group rename.
          await rename(oldPath, targetPath)
          for (const file of this.documents.values()) {
            if (parentOf(file.path) === record.path) file.path = joinRelative(target, file.path.slice(record.path.length + 1))
          }
        }
        record.path = target
      }
      if (!(await this.exists(targetPath))) await mkdir(targetPath)
      if (!record) this.groups.set(groupId, { id: groupId, path: target })
    }
  }

  // Moves each file to its planned place. A move never replaces an entry: a
  // hard link to the new name fails when the name exists. A file that waits
  // for another file to leave its place moves in a later pass. Two files
  // that want the place of each other (a swap) go through a hidden temp
  // name.
  private async moveFiles(plan: FolderPlan): Promise<void> {
    let waiting: FolderRecord[] = []
    for (const record of this.documents.values()) {
      if (record.removed === true || this.isBusy(record.id)) continue
      const target = plan.documents.get(record.id)
      if (target === undefined || target === record.path) continue
      if (await this.isCurrent(record)) waiting.push(record)
    }
    // WHY a limit: each pass moves at least one file, or one file of a swap
    // goes to a temp name. The limit stops a loop that a bug could make.
    for (let pass = 0; waiting.length > 0 && pass <= 2 * this.documents.size + 2; pass += 1) {
      const movers = new Set(waiting)
      const next: FolderRecord[] = []
      for (const record of waiting) {
        const target = plan.documents.get(record.id)
        if (target === undefined) continue
        const outcome = await this.moveOne(record, target, movers)
        if (outcome === "blocked-by-own") next.push(record)
      }
      if (next.length === waiting.length) {
        const first = next[0]
        if (!first) break
        await this.moveOne(first, joinRelative(parentOf(first.path), `${TEMP_PREFIX}move-${randomUUID()}.md`), movers)
      }
      waiting = next
    }
  }

  // `movers`: the files that move in this pass. A file blocked by one of them
  // waits for the next pass. A file blocked by any other entry stays.
  private async moveOne(record: FolderRecord, target: string, movers: ReadonlySet<FolderRecord> = new Set()): Promise<"moved" | "blocked-by-own" | "blocked"> {
    const from = this.absolute(record.path)
    const to = this.absolute(target)
    await mkdir(path.dirname(to), { recursive: true })
    if (await this.exists(to)) {
      if (await this.sameEntry(from, to)) {
        // Only the case of the name changes, on a disk that ignores case.
        await rename(from, to)
        record.path = target
        return "moved"
      }
      const holder = [...this.documents.values()].find((other) => other !== record && pathKey(other.path) === pathKey(target))
      return holder && movers.has(holder) ? "blocked-by-own" : "blocked"
    }
    try {
      await link(from, to)
    } catch (error) {
      if (errorCode(error) === "EEXIST") return "blocked"
      throw error
    }
    await unlink(from)
    record.path = target
    return "moved"
  }

  private async writeNow(id: string, text: string): Promise<WriteResult> {
    if ((await this.rootState()) !== "linked") {
      this.pendingTexts.set(id, text)
      return "no-folder"
    }
    // Unit 34C-2: the page works on an outside change of this document. The
    // text waits, so the write does not undo the change in the file.
    if (this.isBusy(id)) {
      this.pendingTexts.set(id, text)
      return "waiting"
    }
    const plan = this.plan ?? (await this.replan())
    const target = plan?.documents.get(id)
    if (target === undefined) {
      this.pendingTexts.set(id, text)
      return "waiting"
    }
    this.pendingTexts.delete(id)
    const hash = hashText(text)
    const record = this.documents.get(id)
    if (record) {
      if (record.removed === true) return "skipped"
      if (!(await this.isCurrent(record))) return "skipped"
      if (record.path !== target) await this.moveOne(record, target)
      if (record.hash === hash) return "same"
      await this.replaceOwnFile(record, text, hash)
      return "written"
    }
    return this.createFile(id, target, text, hash)
  }

  private async writeTemp(folder: string, text: string): Promise<string> {
    return writeTempFile(folder, text)
  }

  // Writes the new text of a file of the hidden list: a temp file, then a
  // rename over the file, so a cut write never leaves half a file.
  private async replaceOwnFile(record: FolderRecord, text: string, hash: string): Promise<void> {
    const facts = await replaceFileAtomic(this.absolute(record.path), text)
    Object.assign(record, { ino: facts.ino, size: facts.size, mtimeMs: facts.mtimeMs, hash })
    this.bases.write(record.id, text)
  }

  private async createFile(id: string, firstTarget: string, text: string, hash: string): Promise<WriteResult> {
    let target = firstTarget
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const absolute = this.absolute(target)
      await mkdir(path.dirname(absolute), { recursive: true })
      const temp = await this.writeTemp(path.dirname(absolute), text)
      try {
        // WHY a hard link and not a rename: a rename replaces a file that
        // appeared at the name a moment ago. A link fails instead.
        await link(temp, absolute)
        const info = await lstat(absolute)
        this.documents.set(id, { id, path: target, ino: info.ino, size: info.size, mtimeMs: info.mtimeMs, hash })
        this.bases.write(id, text)
        return "written"
      } catch (error) {
        if (errorCode(error) !== "EEXIST") throw error
      } finally {
        await unlink(temp).catch(() => undefined)
      }
      // A file of the user took the name. Plan again with the disk of now.
      const next = (await this.replan())?.documents.get(id)
      if (next === undefined || next === target) break
      target = next
    }
    this.pendingTexts.set(id, text)
    return "waiting"
  }

  // A document left the index. Its file goes to the system trash when it
  // still holds the text of this machine.
  private async settleRemoved(record: FolderRecord): Promise<void> {
    const check = await this.checkFile(record)
    if (check.kind === "missing") {
      this.documents.delete(record.id)
      this.bases.remove(record.id)
      return
    }
    if (check.kind === "changed") {
      record.skipped = "changed"
      return
    }
    try {
      await this.options.trashItem(this.absolute(record.path))
      this.documents.delete(record.id)
      this.bases.remove(record.id)
    } catch (error) {
      record.skipped = "trash-failed"
      this.options.log?.(`[desktop] folder link: the system trash refused ${record.path}: ${describe(error)}`)
    }
  }

  // A group that left the layout. Its folder goes to the system trash when
  // it is empty. A folder that holds files of the user stays.
  private async settleRemovedGroups(): Promise<void> {
    const layoutGroups = new Set(this.layout?.groups.map((group) => group.id) ?? [])
    for (const record of [...this.groups.values()]) {
      if (layoutGroups.has(record.id)) continue
      const stillUsed = [...this.documents.values()].some((file) => parentOf(file.path) === record.path)
      if (stillUsed) continue
      this.groups.delete(record.id)
      const absolute = this.absolute(record.path)
      let entries: string[]
      try {
        entries = await readdir(absolute)
      } catch {
        continue
      }
      if (entries.some((name) => name !== FINDER_FILE)) continue
      try {
        await this.options.trashItem(absolute)
      } catch (error) {
        // An empty folder that the trash refused is of no use. `rmdir` takes
        // only an empty folder.
        if (entries.length === 0) await rmdir(absolute).catch(() => undefined)
        this.options.log?.(`[desktop] folder link: the system trash refused ${record.path}: ${describe(error)}`)
      }
    }
  }
}
