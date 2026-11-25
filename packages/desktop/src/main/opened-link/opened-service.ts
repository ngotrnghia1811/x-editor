import { randomUUID } from "node:crypto"
import { lstat, readFile } from "node:fs/promises"
import path from "node:path"
import { checkFileAt, errorCode, hashText, replaceFileAtomic } from "../folder-link/file-guard"
import { FolderLinkBaseStore } from "../folder-link/folder-link-base"
import { MAX_NEW_FILE_BYTES, readMarkdownBytes } from "../folder-link/folder-scan"
import { hashHex, NODE_OPENED_FILE_FS, resolveOpenedFile, type OpenedFileFs } from "../opened-file"
import { backupFileName, backupOriginal, openedBackupDir } from "./opened-backup"
import { isRecordId, loadOpenedData, openedBaseDir, saveOpenedData, type OpenedKind, type OpenedRecord } from "./opened-store"

// Unit 35B, Q-A 14.7 "Drag keeps the link": the rules of the Opened section.
// No `electron` here, so `tests/opened-service.test.ts` runs them under
// plain Node with real temp files.
//
// The safety rules, in order of the cost of a failure:
// 1. x-editor never writes over a file that another app changed. `write`
//    checks the file against the facts of the last read or write
//    (`checkFileAt`). A changed file is not written. The scan reads it, and
//    the page merges the change into the text (the rule of the sync folder,
//    unit 34C-2).
// 2. x-editor never makes a file again. A file that is gone gets a message
//    and no write. The text stays in the page.
// 3. A text that the page did not edit is never written. `exportHash` is the
//    hash of the last text that the page exported. A text with that hash is
//    not an edit, so opening a file and closing it never touches the file.
// 4. A text that is empty or over 2 MB is not written over a file.
// 5. Each write is a temp file in the same folder and a rename.
// 6. The path never leaves this module. `list` gives the page the name and
//    the message only.
// 7. Before the first write of an entry, a copy of the original file goes
//    to the backup folder (`./opened-backup.ts`). A failed copy stops the
//    write.
//
// WHY one chain of tasks (`run`): a scan and a write must not read and
// change a record at the same time.

export const MAX_OPENED_ENTRIES = 200
export const CHANGE_JOB_TIMEOUT_MS = 120_000
export const MAX_CHANGES_PER_TAKE = 20

export const GONE_MESSAGE = "The file is not there any more."
export const NOT_FILE_MESSAGE = "The path is not a file any more."
export const UNREADABLE_MESSAGE = "x-editor cannot read the file."
export const SAVE_FAILED_MESSAGE = "x-editor cannot save to the file."
export const EMPTY_TEXT_MESSAGE = "x-editor did not save an empty text over the file."
export const BIG_TEXT_MESSAGE = "The text is over 2 MB. x-editor did not save it to the file."
export const BACKUP_FAILED_MESSAGE = "x-editor did not save to the file, because it cannot make a backup copy of the original file."

export type WriteResult = "written" | "same" | "skipped" | "waiting" | "gone" | "no-link" | "failed"

// What the page gets after a file opens. The page never gets the path.
export type OpenedEntryMessage = { ok: true; id: string; kind: OpenedKind; name: string; created: boolean } | { ok: false; name: string; message: string }

export interface OpenedListEntry {
  id: string
  kind: OpenedKind
  name: string
  message: string | null
}

// One outside change of a file for the page: the text of the file now and the
// base text of the merge (the last text that both sides agreed on).
export interface OpenedChange {
  token: string
  kind: "edit"
  id: string
  entryKind: OpenedKind
  text: string
  base: string | null
}

// `text`: the text of the document after the merge. `before`: the text of the
// document before the merge. The service writes the merge only when `before`
// holds an edit that is not in the file yet.
export type OpenedOutcome = { outcome: "done"; text: string; before: string } | { outcome: "later" } | { outcome: "failed"; reason: string }

export type FetchResult = { ok: true; text: string } | { ok: false; message: string }

export interface OpenedServiceOptions {
  storePath: string
  baseDir?: string
  // The folder of the backups of the original files. The default is
  // `opened-backup` next to the store (`./opened-backup.ts`).
  backupDir?: string
  fs?: OpenedFileFs
  now?: () => number
  // The most files of the Opened section. The default is MAX_OPENED_ENTRIES.
  maxEntries?: number
  // A real path that the service must not list. Gives the reason, or null.
  refusePath?: (realPath: string, name: string) => Promise<string | null> | string | null
  // The list of entries or one message changed.
  onList?: () => void
  log?: (message: string) => void
}

interface PlannedEdit {
  id: string
  text: string
  hash: string
  ino: number
  size: number
  mtimeMs: number
}

interface Job extends PlannedEdit {
  token: string
  startedAt: number
}

type CurrentFile = { kind: "ok"; bytes: Buffer; ino: number; size: number; mtimeMs: number } | { kind: "missing" } | { kind: "not-file" } | { kind: "unreadable" } | { kind: "too-big"; size: number }

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function bigFileReason(size: number): string {
  return `The file is ${(size / (1024 * 1024)).toFixed(1)} MB. The limit is 2 MB.`
}

export class OpenedService {
  private readonly records = new Map<string, OpenedRecord>()
  private readonly messages = new Map<string, string>()
  private readonly queued = new Map<string, PlannedEdit>()
  private readonly jobs = new Map<string, Job>()
  // The hash of a file whose change the page could not take. The scan leaves
  // that text alone, so a failure does not repeat every 30 seconds.
  private readonly failedHash = new Map<string, string>()
  private readonly bases: FolderLinkBaseStore
  private chain: Promise<unknown> = Promise.resolve()
  private lastListKey = ""

  constructor(private readonly options: OpenedServiceOptions) {
    this.bases = new FolderLinkBaseStore(options.baseDir ?? openedBaseDir(options.storePath))
    for (const record of loadOpenedData(options.storePath).entries) this.records.set(record.id, record)
    this.lastListKey = JSON.stringify(this.list())
  }

  private now(): number {
    return (this.options.now ?? Date.now)()
  }

  private run<T>(task: () => Promise<T>): Promise<T> {
    const next = this.chain.then(task, task)
    this.chain = next.then(
      () => undefined,
      () => undefined,
    )
    return next
  }

  // Waits for the tasks that run now. The quit calls it.
  idle(): Promise<void> {
    return this.chain.then(
      () => undefined,
      () => undefined,
    )
  }

  private save(): void {
    saveOpenedData(this.options.storePath, { version: 1, entries: [...this.records.values()] })
  }

  private emit(): void {
    const key = JSON.stringify(this.list())
    if (key === this.lastListKey) return
    this.lastListKey = key
    this.options.onList?.()
  }

  private setMessage(id: string, message: string | null): void {
    if (message === null) this.messages.delete(id)
    else this.messages.set(id, message)
  }

  // The entries for the page, in the order of opening.
  list(): OpenedListEntry[] {
    return [...this.records.values()]
      .sort((a, b) => a.openedAt - b.openedAt)
      .map((record) => ({ id: record.id, kind: record.kind, name: record.name, message: this.messages.get(record.id) ?? null }))
  }

  has(id: string): boolean {
    return this.records.has(id)
  }

  // The folders of the listed files, for the watch.
  directories(): string[] {
    return [...new Set([...this.records.values()].map((record) => path.dirname(record.path)))]
  }

  kindOf(id: string): OpenedKind | null {
    return this.records.get(id)?.kind ?? null
  }

  // The folder of the backups, for Settings and Show in Finder.
  backupFolder(): string {
    return this.options.backupDir ?? openedBackupDir(this.options.storePath)
  }

  // The path of one entry, for the main process only (Show in Finder).
  pathOf(id: string): string | null {
    return this.records.get(id)?.path ?? null
  }

  // Lists a file that the operating system gave, or finds its entry. A file
  // that is listed already gives its entry: a second open never makes a
  // duplicate (Q-A 14.7).
  open(filePath: string): Promise<OpenedEntryMessage> {
    return this.run(async () => {
      const resolved = await resolveOpenedFile(filePath, this.options.fs ?? NODE_OPENED_FILE_FS)
      if (!resolved.ok) return resolved
      const { file, realPath } = resolved
      for (const record of this.records.values()) {
        if (record.pathKey === file.pathKey) return { ok: true, id: record.id, kind: record.kind, name: record.name, created: false }
      }
      const refused = await this.options.refusePath?.(realPath, file.name)
      if (refused) return { ok: false, name: file.name, message: refused }
      const limit = this.options.maxEntries ?? MAX_OPENED_ENTRIES
      if ([...this.records.values()].filter((record) => record.kind === "opened").length >= limit) {
        return { ok: false, name: file.name, message: `The Opened list holds ${limit} files. Close a file first.` }
      }
      const id = randomUUID()
      // WHY size -1: the stats of the file are not known. The first check
      // reads the file and compares the hash, so a change between the read
      // above and now is never missed.
      const record: OpenedRecord = {
        id,
        kind: "opened",
        path: realPath,
        name: file.name,
        pathKey: file.pathKey,
        ino: 0,
        size: -1,
        mtimeMs: 0,
        hash: file.contentHash,
        exportHash: null,
        openedAt: this.now(),
        backupName: null,
      }
      this.bases.write(id, file.text)
      this.records.set(id, record)
      this.save()
      this.emit()
      return { ok: true, id, kind: "opened", name: file.name, created: true }
    })
  }

  private async readCurrent(record: OpenedRecord): Promise<CurrentFile> {
    let info
    try {
      info = await lstat(record.path)
    } catch (error) {
      return errorCode(error) === "ENOENT" || errorCode(error) === "ENOTDIR" ? { kind: "missing" } : { kind: "unreadable" }
    }
    if (!info.isFile()) return { kind: "not-file" }
    if (info.size > MAX_NEW_FILE_BYTES) return { kind: "too-big", size: info.size }
    try {
      // WHY lstat before the read: a change after the lstat gives bytes that
      // are newer than the stats. The next check then reads the file and
      // compares the hash, so it never takes a changed file for the same one.
      const bytes = await readFile(record.path)
      return { kind: "ok", bytes, ino: info.ino, size: info.size, mtimeMs: info.mtimeMs }
    } catch (error) {
      return errorCode(error) === "ENOENT" ? { kind: "missing" } : { kind: "unreadable" }
    }
  }

  private messageOfProblem(current: Exclude<CurrentFile, { kind: "ok" }>): string {
    switch (current.kind) {
      case "missing":
        return GONE_MESSAGE
      case "not-file":
        return NOT_FILE_MESSAGE
      case "too-big":
        return bigFileReason(current.size)
      case "unreadable":
        return UNREADABLE_MESSAGE
    }
  }

  // The text of the file now, for a room that holds no text yet (the first
  // open, or a room that was cleared). The text becomes the base of the next
  // merge. Never changes the file.
  fetch(id: string): Promise<FetchResult> {
    return this.run(async () => {
      const record = this.records.get(id)
      if (!record) return { ok: false, message: "x-editor does not list this file." }
      const current = await this.readCurrent(record)
      if (current.kind !== "ok") {
        const message = this.messageOfProblem(current)
        this.setMessage(id, message)
        this.emit()
        return { ok: false, message }
      }
      const check = readMarkdownBytes(current.bytes)
      if (!check.ok) {
        this.setMessage(id, check.reason)
        this.emit()
        return { ok: false, message: check.reason }
      }
      this.bases.write(id, check.text)
      Object.assign(record, { hash: hashHex(current.bytes), ino: current.ino, size: current.size, mtimeMs: current.mtimeMs, exportHash: null })
      this.queued.delete(id)
      this.failedHash.delete(id)
      this.setMessage(id, null)
      this.save()
      this.emit()
      return { ok: true, text: check.text }
    })
  }

  // The page tells the text that it exported for this entry right after it
  // seeded the room. A text with this hash is not an edit.
  noteExport(id: string, text: string): Promise<boolean> {
    return this.run(async () => {
      const record = this.records.get(id)
      if (!record) return false
      record.exportHash = hashText(text)
      // WHY the export text is the base: the file holds the raw text, for
      // example `* item`, and the document exports `- item`. A merge from the
      // raw text sees every such line as a change of the document, and an
      // outside edit of the same line then keeps both lines. From the export
      // text, only the real edit differs.
      this.bases.write(id, text)
      this.save()
      return true
    })
  }

  private isBusy(id: string): boolean {
    this.expireJobs()
    return [...this.jobs.values()].some((job) => job.id === id)
  }

  private expireJobs(): void {
    const now = this.now()
    for (const [token, job] of this.jobs) {
      if (now - job.startedAt > CHANGE_JOB_TIMEOUT_MS) this.jobs.delete(token)
    }
  }

  // Saves the text of the page to the file, when the rules allow it.
  write(id: string, text: string): Promise<WriteResult> {
    return this.run(async () => {
      const record = this.records.get(id)
      if (!record) return "no-link"
      if (this.isBusy(id)) return "waiting"
      const hash = hashText(text)
      // WHY: the first text of an entry that the page did not note is the
      // base of the next edit. It is not an edit.
      if (record.exportHash === null) {
        record.exportHash = hash
        this.save()
        return "same"
      }
      if (hash === record.exportHash) return "same"
      return this.writeChecked(record, text, hash)
    })
  }

  // The write of `text`, after the checks of the file. The caller held the
  // task chain.
  private async writeChecked(record: OpenedRecord, text: string, hash: string): Promise<WriteResult> {
    if (hash === record.hash) {
      // The file holds this text already.
      record.exportHash = hash
      this.save()
      return "same"
    }
    if (text.length === 0) {
      this.setMessage(record.id, EMPTY_TEXT_MESSAGE)
      this.emit()
      return "skipped"
    }
    if (Buffer.byteLength(text, "utf8") > MAX_NEW_FILE_BYTES) {
      this.setMessage(record.id, BIG_TEXT_MESSAGE)
      this.emit()
      return "skipped"
    }
    let check
    try {
      check = await checkFileAt(record.path, record)
    } catch (error) {
      this.options.log?.(`[desktop] opened file: the check of ${record.name} failed: ${describe(error)}`)
      this.setMessage(record.id, UNREADABLE_MESSAGE)
      this.emit()
      return "failed"
    }
    if (check.kind === "missing") {
      // Rule 2: x-editor never makes a file again.
      this.setMessage(record.id, GONE_MESSAGE)
      this.emit()
      return "gone"
    }
    // Rule 1: a changed file is not written. The scan reads it and the page
    // merges it, so the edit of the page stays.
    if (check.kind === "changed") return "skipped"
    // Rule 7 (unit 34D, Q-A 18.2): the first save keeps a copy of the
    // original bytes. No copy means no save.
    if (record.backupName === null) {
      const name = backupFileName(record.id, record.path)
      try {
        await backupOriginal(record.path, this.backupFolder(), name)
      } catch (error) {
        this.options.log?.(`[desktop] opened file: the backup of ${record.name} failed: ${describe(error)}`)
        this.setMessage(record.id, BACKUP_FAILED_MESSAGE)
        this.emit()
        return "failed"
      }
      record.backupName = name
      this.save()
    }
    try {
      const info = await lstat(record.path)
      const facts = await replaceFileAtomic(record.path, text, info.mode & 0o7777)
      Object.assign(record, { ino: facts.ino, size: facts.size, mtimeMs: facts.mtimeMs, hash: facts.hash, exportHash: hash })
      this.bases.write(record.id, text)
      this.setMessage(record.id, null)
      this.save()
      this.emit()
      return "written"
    } catch (error) {
      this.options.log?.(`[desktop] opened file: the save of ${record.name} failed: ${describe(error)}`)
      this.setMessage(record.id, SAVE_FAILED_MESSAGE)
      this.emit()
      return "failed"
    }
  }

  // Compares each listed file with the disk. A file that is gone gets a
  // message and nothing else. A file that changed gives one change for the
  // page, unless the file is not valid text. True when a change waits.
  scan(): Promise<boolean> {
    return this.run(async () => {
      for (const record of [...this.records.values()]) {
        if (this.isBusy(record.id)) continue
        await this.scanOne(record)
      }
      this.emit()
      return this.queued.size > 0
    })
  }

  private async scanOne(record: OpenedRecord): Promise<void> {
    let check
    try {
      check = await checkFileAt(record.path, record)
    } catch {
      this.setMessage(record.id, UNREADABLE_MESSAGE)
      return
    }
    if (check.kind === "missing") {
      this.queued.delete(record.id)
      this.setMessage(record.id, GONE_MESSAGE)
      return
    }
    if (check.kind === "same") {
      Object.assign(record, { ino: check.ino, size: check.size, mtimeMs: check.mtimeMs })
      this.queued.delete(record.id)
      this.failedHash.delete(record.id)
      this.setMessage(record.id, null)
      return
    }
    const current = await this.readCurrent(record)
    if (current.kind !== "ok") {
      this.queued.delete(record.id)
      this.setMessage(record.id, this.messageOfProblem(current))
      return
    }
    const text = readMarkdownBytes(current.bytes)
    if (!text.ok) {
      this.queued.delete(record.id)
      this.setMessage(record.id, text.reason)
      return
    }
    const hash = hashHex(current.bytes)
    if (hash === record.hash) {
      // A save of the same text: only the stats changed.
      Object.assign(record, { ino: current.ino, size: current.size, mtimeMs: current.mtimeMs })
      this.setMessage(record.id, null)
      return
    }
    this.setMessage(record.id, null)
    if (this.failedHash.get(record.id) === hash) return
    this.queued.set(record.id, { id: record.id, text: text.text, hash, ino: current.ino, size: current.size, mtimeMs: current.mtimeMs })
  }

  // Gives the changes that wait to the page. Each change is a job that the
  // page must end with `changeDone`.
  takeChanges(max: number = MAX_CHANGES_PER_TAKE): Promise<OpenedChange[]> {
    return this.run(async () => {
      this.expireJobs()
      const changes: OpenedChange[] = []
      for (const [id, edit] of [...this.queued]) {
        if (changes.length >= max) break
        const record = this.records.get(id)
        if (!record || this.isBusy(id)) continue
        this.queued.delete(id)
        const token = randomUUID()
        this.jobs.set(token, { ...edit, token, startedAt: this.now() })
        changes.push({ token, kind: "edit", id, entryKind: record.kind, text: edit.text, base: this.bases.read(id) })
      }
      return changes
    })
  }

  // The page ends a job. `done`: the text of the file is in the document now,
  // so it is the new base. The service writes the merge only when the
  // document held an edit that the file did not hold.
  changeDone(token: string, outcome: OpenedOutcome): Promise<boolean> {
    return this.run(async () => {
      const job = this.jobs.get(token)
      if (!job) return false
      this.jobs.delete(token)
      const record = this.records.get(job.id)
      if (!record) return true
      if (outcome.outcome === "later") return true
      if (outcome.outcome === "failed") {
        this.failedHash.set(job.id, job.hash)
        this.setMessage(job.id, outcome.reason)
        this.emit()
        return true
      }
      this.bases.write(job.id, job.text)
      let unchanged = false
      try {
        const info = await lstat(record.path)
        unchanged = info.ino === job.ino && info.size === job.size && info.mtimeMs === job.mtimeMs
      } catch {
        unchanged = false
      }
      // WHY size -1 for a file that changed again: the next scan reads it and
      // merges the new change from this base.
      Object.assign(record, { hash: job.hash, ino: job.ino, size: unchanged ? job.size : -1, mtimeMs: job.mtimeMs })
      this.failedHash.delete(job.id)
      this.setMessage(job.id, null)
      const edited = record.exportHash !== null && hashText(outcome.before) !== record.exportHash
      if (edited) {
        // The document held an edit that the file did not hold. The merge
        // holds both, so it goes to the file, through the same checks.
        if (unchanged) await this.writeChecked(record, outcome.text, hashText(outcome.text))
      } else {
        record.exportHash = hashText(outcome.text)
        // WHY the text of the document and not the text of the file: see
        // `noteExport`. The document holds no edit that the file lacks, so
        // its text is the text that both sides agree on.
        this.bases.write(job.id, outcome.text)
      }
      this.save()
      this.emit()
      return true
    })
  }

  // Removes an entry from the list. The file is never touched (Q-A 14.7).
  remove(id: string): Promise<boolean> {
    return this.run(async () => {
      if (!this.records.has(id)) return false
      this.records.delete(id)
      this.bases.remove(id)
      this.messages.delete(id)
      this.queued.delete(id)
      this.failedHash.delete(id)
      for (const [token, job] of this.jobs) if (job.id === id) this.jobs.delete(token)
      this.save()
      this.emit()
      return true
    })
  }

  // The drag of a row into a group: the entry gets the id of the new synced
  // document and keeps its link to the file. No write happens here. The text
  // of the document is the text that the page exported for the row, so the
  // file stays as it is until the next edit.
  convert(openedId: string, documentId: string, exportText: string): Promise<boolean> {
    return this.run(async () => {
      const record = this.records.get(openedId)
      if (!record || record.kind !== "opened" || this.isBusy(openedId)) return false
      if (!isRecordId(documentId) || this.records.has(documentId)) return false
      const base = this.bases.read(openedId)
      this.records.delete(openedId)
      record.id = documentId
      record.kind = "linked"
      record.exportHash = hashText(exportText)
      this.records.set(documentId, record)
      if (base !== null) this.bases.write(documentId, base)
      this.bases.remove(openedId)
      const message = this.messages.get(openedId)
      this.messages.delete(openedId)
      if (message !== undefined) this.messages.set(documentId, message)
      this.queued.delete(openedId)
      this.save()
      this.emit()
      return true
    })
  }
}
