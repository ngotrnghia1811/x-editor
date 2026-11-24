import { createHash, randomUUID } from "node:crypto"
import { mkdir, readdir, readFile, rename, rmdir, link, lstat, stat, unlink, writeFile } from "node:fs/promises"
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
import { isSafeRelativePath, joinRelative, parentOf, pathKey, planFolder, type FolderLayout, type FolderPlan, type PathHolder } from "./folder-plan"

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

export interface FolderLinkServiceOptions {
  storePath: string
  // The folder of the first link, or null for no folder. A later start never
  // uses it.
  firstLinkRoot: string | null
  trashItem: (absolutePath: string) => Promise<void>
  platform?: string
  onStatus?: (status: FolderStatus) => void
  log?: (message: string) => void
}

export const SKIP_REASON_TEXT: Record<SkipReason, string> = {
  changed: "Changed by another app",
  missing: "Moved or deleted outside x-editor",
  "trash-failed": "The system trash did not take it",
}

// Finder writes this file into each folder that it shows. A group folder
// that holds only this file counts as empty.
const FINDER_FILE = ".DS_Store"
const TEMP_PREFIX = ".x-editor-"

export function hashText(text: string): string {
  return createHash("sha256").update(text, "utf8").digest("hex")
}

function errorCode(error: unknown): string | undefined {
  return typeof error === "object" && error !== null && "code" in error ? String((error as { code: unknown }).code) : undefined
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

type FileCheck = { kind: "same"; ino: number; size: number; mtimeMs: number } | { kind: "changed" } | { kind: "missing" }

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

  constructor(private readonly options: FolderLinkServiceOptions) {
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
    let info
    try {
      info = await lstat(this.absolute(record.path))
    } catch (error) {
      if (errorCode(error) === "ENOENT" || errorCode(error) === "ENOTDIR") return { kind: "missing" }
      throw error
    }
    if (!info.isFile()) return { kind: "changed" }
    if (info.ino === record.ino && info.size === record.size && info.mtimeMs === record.mtimeMs) {
      return { kind: "same", ino: info.ino, size: info.size, mtimeMs: info.mtimeMs }
    }
    const text = await readFile(this.absolute(record.path))
    if (createHash("sha256").update(text).digest("hex") !== record.hash) return { kind: "changed" }
    return { kind: "same", ino: info.ino, size: info.size, mtimeMs: info.mtimeMs }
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
  private async scanDisk(): Promise<Set<string>> {
    const keys = new Set<string>()
    const root = this.data.root
    if (root === null) return keys
    for (const entry of await readdir(root, { withFileTypes: true })) {
      keys.add(pathKey(entry.name))
      if (!entry.isDirectory() || entry.name.startsWith(".")) continue
      try {
        for (const inner of await readdir(path.join(root, entry.name))) keys.add(pathKey(joinRelative(entry.name, inner)))
      } catch {
        // A folder that went away between the two reads holds nothing.
      }
    }
    return keys
  }

  private async replan(): Promise<FolderPlan | null> {
    if (!this.layout) return null
    const onDisk = await this.scanDisk()
    const holders = new Map<string, PathHolder>()
    const inLayout = new Set(this.layout.documents.map((document) => document.id))
    for (const record of this.documents.values()) {
      const fixed = record.skipped !== undefined || record.removed === true || !inLayout.has(record.id)
      holders.set(pathKey(record.path), { owner: record.id, fixed })
    }
    for (const record of this.groups.values()) holders.set(pathKey(record.path), { owner: `group:${record.id}`, fixed: false })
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
      if (record.removed === true) continue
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
    const temp = path.join(folder, `${TEMP_PREFIX}write-${randomUUID()}.tmp`)
    await writeFile(temp, text, "utf8")
    return temp
  }

  // Writes the new text of a file of the hidden list: a temp file, then a
  // rename over the file, so a cut write never leaves half a file.
  private async replaceOwnFile(record: FolderRecord, text: string, hash: string): Promise<void> {
    const absolute = this.absolute(record.path)
    const temp = await this.writeTemp(path.dirname(absolute), text)
    try {
      await rename(temp, absolute)
    } catch (error) {
      await unlink(temp).catch(() => undefined)
      throw error
    }
    const info = await lstat(absolute)
    Object.assign(record, { ino: info.ino, size: info.size, mtimeMs: info.mtimeMs, hash })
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
      return
    }
    if (check.kind === "changed") {
      record.skipped = "changed"
      return
    }
    try {
      await this.options.trashItem(this.absolute(record.path))
      this.documents.delete(record.id)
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
