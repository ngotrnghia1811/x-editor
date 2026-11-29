import { chmod, lstat, mkdir, mkdtemp, readdir, readFile, rename, rm, stat, symlink, unlink, utimes, writeFile } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { hashText } from "../src/main/folder-link/file-guard"
import { FolderLinkBaseStore } from "../src/main/folder-link/folder-link-base"
import { backupFileName, MAX_BACKUP_NAME_BYTES, openedBackupDir } from "../src/main/opened-link/opened-backup"
import {
  BACKUP_FAILED_MESSAGE,
  BIG_TEXT_MESSAGE,
  CHANGE_JOB_TIMEOUT_MS,
  EMPTY_TEXT_MESSAGE,
  GONE_MESSAGE,
  NOT_FILE_MESSAGE,
  OpenedService,
  SAVE_FAILED_MESSAGE,
  type OpenedEntryMessage,
} from "../src/main/opened-link/opened-service"
import { loadOpenedData, openedBaseDir } from "../src/main/opened-link/opened-store"

// Unit 35B: the rules of the Opened section (`src/main/opened-link/opened-service.ts`)
// on real temp files. No file outside the temp folder is read or written.

describe("opened service (unit 35B)", () => {
  let base = ""
  let files = ""
  let storePath = ""
  let clock = 1_000

  beforeEach(async () => {
    base = await mkdtemp(path.join(os.tmpdir(), "x-editor-opened-test-"))
    files = path.join(base, "files")
    storePath = path.join(base, "user-data", "opened-files.json")
    await mkdir(files, { recursive: true })
    clock = 1_000
  })
  afterEach(async () => {
    await chmod(files, 0o755).catch(() => undefined)
    await rm(base, { recursive: true, force: true })
  })

  function service(extra: Partial<ConstructorParameters<typeof OpenedService>[0]> = {}): OpenedService {
    return new OpenedService({ storePath, now: () => clock, ...extra })
  }

  async function put(name: string, text: string): Promise<string> {
    const file = path.join(files, name)
    await writeFile(file, text, "utf8")
    return file
  }

  async function openOk(svc: OpenedService, file: string): Promise<Extract<OpenedEntryMessage, { ok: true }>> {
    const message = await svc.open(file)
    if (!message.ok) throw new Error(`open failed: ${message.message}`)
    return message
  }

  // The page seeds the room with the file text and notes the export.
  async function openedAndNoted(svc: OpenedService, name: string, text: string): Promise<{ id: string; file: string }> {
    const file = await put(name, text)
    const { id } = await openOk(svc, file)
    await svc.noteExport(id, text)
    return { id, file }
  }

  // A later time for the next write, so the stats of the file change.
  async function touch(file: string): Promise<void> {
    const later = new Date(Date.now() + 5_000)
    await utimes(file, later, later)
  }

  describe("open and the duplicate rule", () => {
    it("lists a file with its name and no path, and never changes the file", async () => {
      const svc = service()
      const file = await put("notes.md", "# Notes\n")
      const before = await stat(file)
      const message = await openOk(svc, file)
      expect(message).toMatchObject({ kind: "opened", name: "notes.md", created: true })
      expect(svc.list()).toEqual([{ id: message.id, kind: "opened", name: "notes.md", message: null }])
      expect(JSON.stringify(svc.list())).not.toContain(files)
      expect(await readFile(file, "utf8")).toBe("# Notes\n")
      expect((await stat(file)).mtimeMs).toBe(before.mtimeMs)
    })

    // Unit 38J (Q-A 38.2): the status line shows the real path. The list still
    // holds no path, and the main process answers one id at a time.
    it("gives the real path of one entry to the status line, and null for an unknown id", async () => {
      const svc = service()
      const file = await put("notes.md", "# Notes\n")
      const { id } = await openOk(svc, file)
      expect(svc.pathOf(id)).toBe(await (await import("node:fs/promises")).realpath(file))
      expect(svc.pathOf("nobody")).toBeNull()
      expect(JSON.stringify(svc.list())).not.toContain(files)
    })

    it("keeps the path, the hash, and the base text in the user data, never in the file", async () => {
      const svc = service()
      const file = await put("notes.md", "# Notes\n")
      const { id } = await openOk(svc, file)
      const record = loadOpenedData(storePath).entries[0]
      expect(record).toMatchObject({ id, kind: "opened", name: "notes.md", hash: hashText("# Notes\n"), exportHash: null })
      expect(record?.path).toBe(await (await import("node:fs/promises")).realpath(file))
      expect(new FolderLinkBaseStore(openedBaseDir(storePath)).read(id)).toBe("# Notes\n")
      expect(await readFile(file, "utf8")).toBe("# Notes\n")
    })

    it("opens the same entry for a second open of the same file, with no duplicate", async () => {
      const svc = service()
      const file = await put("notes.md", "# Notes\n")
      const first = await openOk(svc, file)
      const second = await openOk(svc, file)
      expect(second).toMatchObject({ id: first.id, created: false })
      expect(svc.list()).toHaveLength(1)
    })

    it("finds the entry through a link to the file", async () => {
      const svc = service()
      const file = await put("notes.md", "# Notes\n")
      const link = path.join(files, "link.md")
      await symlink(file, link)
      const first = await openOk(svc, file)
      const second = await openOk(svc, link)
      expect(second.id).toBe(first.id)
      expect(svc.list()).toHaveLength(1)
    })

    it("refuses a file that is not Markdown, over 2 MB, or not UTF-8, with the old messages", async () => {
      const svc = service()
      const text = await put("notes.txt", "x")
      const big = await put("big.md", "a".repeat(2 * 1024 * 1024 + 1))
      const binary = path.join(files, "binary.md")
      await writeFile(binary, Buffer.from([0xff, 0xfe, 0xfd, 0x00]))
      expect(await svc.open(text)).toMatchObject({ ok: false, message: expect.stringContaining("It opens only Markdown files") })
      expect(await svc.open(big)).toMatchObject({ ok: false, message: expect.stringContaining("The import limit is 2 MB.") })
      expect(await svc.open(binary)).toMatchObject({ ok: false, message: expect.stringContaining("is not valid UTF-8 text") })
      expect(svc.list()).toEqual([])
      expect(loadOpenedData(storePath).entries).toEqual([])
    })

    it("refuses a file that the caller does not allow, such as a file of the sync folder", async () => {
      const svc = service({ refusePath: (_real, name) => `${name} is in the sync folder.` })
      const file = await put("notes.md", "# Notes\n")
      expect(await svc.open(file)).toEqual({ ok: false, name: "notes.md", message: "notes.md is in the sync folder." })
      expect(svc.list()).toEqual([])
    })

    it("stops at the most files and says so", async () => {
      const svc = service({ maxEntries: 2 })
      await openOk(svc, await put("a.md", "a"))
      await openOk(svc, await put("b.md", "b"))
      expect(await svc.open(await put("c.md", "c"))).toEqual({ ok: false, name: "c.md", message: "The Opened list holds 2 files. Close a file first." })
      expect(svc.list()).toHaveLength(2)
    })

    it("keeps the list, the kind, and the base text after a restart", async () => {
      const first = service()
      const { id } = await openedAndNoted(first, "notes.md", "# Notes\n")
      const second = service()
      expect(second.list()).toEqual([{ id, kind: "opened", name: "notes.md", message: null }])
      expect(second.kindOf(id)).toBe("opened")
      expect(new FolderLinkBaseStore(openedBaseDir(storePath)).read(id)).toBe("# Notes\n")
    })

    it("starts with an empty list when the hidden list is broken", async () => {
      await mkdir(path.dirname(storePath), { recursive: true })
      await writeFile(storePath, "{ this is not json")
      expect(service().list()).toEqual([])
    })
  })

  describe("the save-back rule", () => {
    it("writes the edited text to the original file with a temp file and a rename", async () => {
      const svc = service()
      const { id, file } = await openedAndNoted(svc, "notes.md", "# Notes\n")
      expect(await svc.write(id, "# Notes\n\nnew line\n")).toBe("written")
      expect(await readFile(file, "utf8")).toBe("# Notes\n\nnew line\n")
      // No temp file stays next to it.
      expect(await readdir(files)).toEqual(["notes.md"])
      expect(loadOpenedData(storePath).entries[0]).toMatchObject({ hash: hashText("# Notes\n\nnew line\n"), exportHash: hashText("# Notes\n\nnew line\n") })
    })

    it("keeps the permission bits of the file", async () => {
      const svc = service()
      const { id, file } = await openedAndNoted(svc, "private.md", "secret\n")
      await chmod(file, 0o600)
      expect(await svc.write(id, "secret\nmore\n")).toBe("written")
      expect((await lstat(file)).mode & 0o777).toBe(0o600)
    })

    it("never writes a text that the page did not edit", async () => {
      const svc = service()
      const { id, file } = await openedAndNoted(svc, "notes.md", "# Notes\n")
      const before = await stat(file)
      expect(await svc.write(id, "# Notes\n")).toBe("same")
      expect((await stat(file)).mtimeMs).toBe(before.mtimeMs)
      expect((await stat(file)).ino).toBe(before.ino)
    })

    it("treats the first text of an entry that the page did not note as a base, not an edit", async () => {
      const svc = service()
      const file = await put("notes.md", "# Notes\n")
      const { id } = await openOk(svc, file)
      expect(await svc.write(id, "# Notes in the page format\n")).toBe("same")
      expect(await readFile(file, "utf8")).toBe("# Notes\n")
    })

    it("does not write a text that is the file text already", async () => {
      const svc = service()
      const { id, file } = await openedAndNoted(svc, "notes.md", "A\n")
      // An outside edit makes the file "B". The page took it with its own
      // format "B2" and no edit of its own.
      await writeFile(file, "B\n")
      await svc.scan()
      const [change] = await svc.takeChanges()
      await svc.changeDone(change?.token ?? "", { outcome: "done", text: "B2\n", before: "A\n" })
      const before = await stat(file)
      // The user edits the page until it holds exactly the file text.
      expect(await svc.write(id, "B\n")).toBe("same")
      const after = await stat(file)
      expect(after.mtimeMs).toBe(before.mtimeMs)
      expect(after.ino).toBe(before.ino)
    })

    it("skips the write when another app changed the file, and keeps the outside text", async () => {
      const svc = service()
      const { id, file } = await openedAndNoted(svc, "notes.md", "# Notes\n")
      await writeFile(file, "# Notes\n\nan outside edit\n")
      expect(await svc.write(id, "# Notes\n\nmy edit\n")).toBe("skipped")
      expect(await readFile(file, "utf8")).toBe("# Notes\n\nan outside edit\n")
    })

    it("skips the write when a link took the place of the file", async () => {
      const svc = service()
      const { id, file } = await openedAndNoted(svc, "notes.md", "# Notes\n")
      const other = await put("other.md", "other text\n")
      await unlink(file)
      await symlink(other, file)
      expect(await svc.write(id, "# Notes\n\nmy edit\n")).toBe("skipped")
      expect(await readFile(other, "utf8")).toBe("other text\n")
    })

    it("does not write an empty text over a file that holds text", async () => {
      const svc = service()
      const { id, file } = await openedAndNoted(svc, "notes.md", "# Notes\n")
      expect(await svc.write(id, "")).toBe("skipped")
      expect(await readFile(file, "utf8")).toBe("# Notes\n")
      expect(svc.list()[0]?.message).toBe(EMPTY_TEXT_MESSAGE)
    })

    it("does not write a text over 2 MB", async () => {
      const svc = service()
      const { id, file } = await openedAndNoted(svc, "notes.md", "# Notes\n")
      expect(await svc.write(id, "a".repeat(2 * 1024 * 1024 + 1))).toBe("skipped")
      expect(await readFile(file, "utf8")).toBe("# Notes\n")
      expect(svc.list()[0]?.message).toBe(BIG_TEXT_MESSAGE)
    })

    it("says no-link for an id that is not listed", async () => {
      expect(await service().write("someone-else", "text")).toBe("no-link")
    })

    it("shows a message and keeps the file when the folder is read only", async () => {
      if (process.getuid?.() === 0) return
      const svc = service()
      const { id, file } = await openedAndNoted(svc, "notes.md", "# Notes\n")
      await chmod(files, 0o555)
      expect(await svc.write(id, "# Notes\n\nmy edit\n")).toBe("failed")
      await chmod(files, 0o755)
      expect(await readFile(file, "utf8")).toBe("# Notes\n")
      expect(svc.list()[0]?.message).toBe(SAVE_FAILED_MESSAGE)
    })
  })

  describe("the backup of the original file (unit 34D)", () => {
    const backupDir = (): string => path.join(base, "user-data", "opened-backup")

    it("copies the exact bytes of the original file once, before the first save, and never again", async () => {
      const svc = service()
      // Bytes that the export form changes: "-" bullets, CRLF, no end line.
      const original = Buffer.from("- one\r\n- two\r\n\tcafé", "utf8")
      const file = path.join(files, "notes.md")
      await writeFile(file, original)
      const { id } = await openOk(svc, file)
      await svc.noteExport(id, "* one\n* two\n")
      expect(await svc.write(id, "* one\n* two\n* three\n")).toBe("written")
      const name = `${id}-notes.md`
      expect(await readdir(backupDir())).toEqual([name])
      expect((await readFile(path.join(backupDir(), name))).equals(original)).toBe(true)
      expect(loadOpenedData(storePath).entries[0]?.backupName).toBe(name)
      await touch(file)
      await svc.scan()
      expect(await svc.write(id, "* one\n* two\n* three\n* four\n")).toBe("written")
      expect(await readFile(file, "utf8")).toBe("* one\n* two\n* three\n* four\n")
      expect(await readdir(backupDir())).toEqual([name])
      expect((await readFile(path.join(backupDir(), name))).equals(original)).toBe(true)
    })

    it("makes no backup when nothing is saved", async () => {
      const svc = service()
      const { id, file } = await openedAndNoted(svc, "notes.md", "# Notes\n")
      expect(await svc.write(id, "# Notes\n")).toBe("same")
      await writeFile(file, "# Notes\n\nan outside edit\n")
      expect(await svc.write(id, "# Notes\n\nmy edit\n")).toBe("skipped")
      await expect(readdir(backupDir())).rejects.toThrow()
      expect(loadOpenedData(storePath).entries[0]?.backupName).toBeNull()
    })

    it("never writes over a backup that is there already", async () => {
      const svc = service()
      const { id, file } = await openedAndNoted(svc, "notes.md", "# Notes\n")
      await mkdir(backupDir(), { recursive: true })
      await writeFile(path.join(backupDir(), `${id}-notes.md`), "an older backup\n")
      expect(await svc.write(id, "# Notes\n\nmy edit\n")).toBe("written")
      expect(await readFile(path.join(backupDir(), `${id}-notes.md`), "utf8")).toBe("an older backup\n")
      expect(await readFile(file, "utf8")).toBe("# Notes\n\nmy edit\n")
    })

    it("does not save, and shows the message on the row, when the copy fails", async () => {
      const blocker = path.join(base, "not-a-folder")
      await writeFile(blocker, "x")
      const svc = service({ backupDir: path.join(blocker, "opened-backup") })
      const { id, file } = await openedAndNoted(svc, "notes.md", "# Notes\n")
      const before = await stat(file)
      expect(await svc.write(id, "# Notes\n\nmy edit\n")).toBe("failed")
      expect(await readFile(file, "utf8")).toBe("# Notes\n")
      expect((await stat(file)).ino).toBe(before.ino)
      expect(svc.list()[0]?.message).toBe(BACKUP_FAILED_MESSAGE)
      expect(loadOpenedData(storePath).entries[0]?.backupName).toBeNull()
    })

    it("keeps one backup after a restart and after a drag into a group", async () => {
      const first = service()
      const { id, file } = await openedAndNoted(first, "notes.md", "# Notes\n")
      expect(await first.write(id, "# Notes\n\nedit 1\n")).toBe("written")
      const again = service()
      await touch(file)
      await again.scan()
      expect(await again.write(id, "# Notes\n\nedit 2\n")).toBe("written")
      expect(await again.convert(id, "doc-34d", "# Notes\n\nedit 2\n")).toBe(true)
      await touch(file)
      await again.scan()
      expect(await again.write("doc-34d", "# Notes\n\nedit 3\n")).toBe("written")
      expect(await readdir(backupDir())).toEqual([`${id}-notes.md`])
      expect(await readFile(path.join(backupDir(), `${id}-notes.md`), "utf8")).toBe("# Notes\n")
    })

    it("names the backup <entry id>-<file name>, under 241 bytes, and keeps the extension", () => {
      const id = "0a1b2c3d-1111-2222-3333-444455556666"
      expect(backupFileName(id, "/a/b/notes.md")).toBe(`${id}-notes.md`)
      const long = backupFileName(id, `/a/${"é".repeat(200)}.md`)
      expect(Buffer.byteLength(long, "utf8")).toBeLessThanOrEqual(MAX_BACKUP_NAME_BYTES)
      expect(long.startsWith(`${id}-é`)).toBe(true)
      expect(long.endsWith(".md")).toBe(true)
      expect(openedBackupDir(storePath)).toBe(backupDir())
    })
  })

  describe("the gone-file rule", () => {
    it("writes nothing and makes no file again when the file is deleted", async () => {
      const svc = service()
      const { id, file } = await openedAndNoted(svc, "notes.md", "# Notes\n")
      await unlink(file)
      expect(await svc.write(id, "# Notes\n\nmy edit\n")).toBe("gone")
      expect(await readdir(files)).toEqual([])
      expect(svc.list()[0]?.message).toBe(GONE_MESSAGE)
    })

    it("writes nothing when the file moved to another name", async () => {
      const svc = service()
      const { id, file } = await openedAndNoted(svc, "notes.md", "# Notes\n")
      await rename(file, path.join(files, "renamed.md"))
      expect(await svc.write(id, "# Notes\n\nmy edit\n")).toBe("gone")
      expect(await readdir(files)).toEqual(["renamed.md"])
      expect(await readFile(path.join(files, "renamed.md"), "utf8")).toBe("# Notes\n")
    })

    it("shows the message at the next scan and clears it when the same file is back", async () => {
      const svc = service()
      const { id, file } = await openedAndNoted(svc, "notes.md", "# Notes\n")
      await rename(file, path.join(files, "away.md"))
      expect(await svc.scan()).toBe(false)
      expect(svc.list()[0]?.message).toBe(GONE_MESSAGE)
      await rename(path.join(files, "away.md"), file)
      await svc.scan()
      expect(svc.list()[0]).toMatchObject({ id, message: null })
    })

    it("shows a message when a folder takes the place of the file", async () => {
      const svc = service()
      const { file } = await openedAndNoted(svc, "notes.md", "# Notes\n")
      await unlink(file)
      await mkdir(file)
      await svc.scan()
      expect(svc.list()[0]?.message).toBe(NOT_FILE_MESSAGE)
    })
  })

  describe("an outside edit", () => {
    it("gives the page the file text and the base, and writes nothing when the page held no edit", async () => {
      const svc = service()
      const { id, file } = await openedAndNoted(svc, "notes.md", "# Notes\n")
      await writeFile(file, "# Notes\n\nadded outside\n")
      expect(await svc.scan()).toBe(true)
      const changes = await svc.takeChanges()
      expect(changes).toEqual([{ token: expect.any(String), kind: "edit", id, entryKind: "opened", text: "# Notes\n\nadded outside\n", base: "# Notes\n" }])
      const before = await stat(file)
      // The document held no edit: `before` is the export that the page noted.
      await svc.changeDone(changes[0]?.token ?? "", { outcome: "done", text: "# Notes\n\nadded outside\n", before: "# Notes\n" })
      expect((await stat(file)).mtimeMs).toBe(before.mtimeMs)
      expect(await readFile(file, "utf8")).toBe("# Notes\n\nadded outside\n")
      expect(new FolderLinkBaseStore(openedBaseDir(storePath)).read(id)).toBe("# Notes\n\nadded outside\n")
      // The merge result is the new export, so it is not an edit.
      expect(await svc.write(id, "# Notes\n\nadded outside\n")).toBe("same")
    })

    it("writes the merge of the file and the page when both changed, and keeps both parts", async () => {
      const svc = service()
      const { id, file } = await openedAndNoted(svc, "notes.md", "one\ntwo\nthree\n")
      await writeFile(file, "one\ntwo\nthree\noutside\n")
      await svc.scan()
      const [change] = await svc.takeChanges()
      expect(change?.base).toBe("one\ntwo\nthree\n")
      // The page merged: its own edit on the first line and the outside line.
      await svc.changeDone(change?.token ?? "", { outcome: "done", text: "ONE\ntwo\nthree\noutside\n", before: "ONE\ntwo\nthree\n" })
      expect(await readFile(file, "utf8")).toBe("ONE\ntwo\nthree\noutside\n")
      expect(await svc.write(id, "ONE\ntwo\nthree\noutside\n")).toBe("same")
    })

    it("does not write the merge when the file changed again during the merge", async () => {
      const svc = service()
      const { file } = await openedAndNoted(svc, "notes.md", "a\n")
      await writeFile(file, "a\nb\n")
      await svc.scan()
      const [change] = await svc.takeChanges()
      await writeFile(file, "a\nb\nsecond outside edit\n")
      await svc.changeDone(change?.token ?? "", { outcome: "done", text: "A\nb\n", before: "A\n" })
      expect(await readFile(file, "utf8")).toBe("a\nb\nsecond outside edit\n")
      // The next scan offers the new change again, from the new base.
      expect(await svc.scan()).toBe(true)
      const [again] = await svc.takeChanges()
      expect(again).toMatchObject({ text: "a\nb\nsecond outside edit\n", base: "a\nb\n" })
    })

    it("takes the export text as the base, so a raw list marker does not count as an edit of the document", async () => {
      const svc = service()
      const file = await put("list.md", "* a\n* b\n")
      const { id } = await openOk(svc, file)
      // The page seeds the room and notes its export, which has other markers.
      await svc.noteExport(id, "- a\n- b\n")
      const bases = new FolderLinkBaseStore(openedBaseDir(storePath))
      expect(bases.read(id)).toBe("- a\n- b\n")
      await writeFile(file, "* a\n* b\n* c\n")
      await svc.scan()
      const [change] = await svc.takeChanges()
      expect(change).toMatchObject({ text: "* a\n* b\n* c\n", base: "- a\n- b\n" })
      // The document held no edit. Its text after the merge is the new base.
      await svc.changeDone(change?.token ?? "", { outcome: "done", text: "- a\n- b\n- c\n", before: "- a\n- b\n" })
      expect(bases.read(id)).toBe("- a\n- b\n- c\n")
      expect(await readFile(file, "utf8")).toBe("* a\n* b\n* c\n")
    })

    it("offers a change again after the page answers later", async () => {
      const svc = service()
      const { file } = await openedAndNoted(svc, "notes.md", "a\n")
      await writeFile(file, "a\nb\n")
      await svc.scan()
      const [change] = await svc.takeChanges()
      expect(await svc.changeDone(change?.token ?? "", { outcome: "later" })).toBe(true)
      expect(await svc.scan()).toBe(true)
      expect(await svc.takeChanges()).toHaveLength(1)
    })

    it("leaves a failed change alone until the file changes again", async () => {
      const svc = service()
      const { id, file } = await openedAndNoted(svc, "notes.md", "a\n")
      await writeFile(file, "a\nb\n")
      await svc.scan()
      const [change] = await svc.takeChanges()
      await svc.changeDone(change?.token ?? "", { outcome: "failed", reason: "The page could not merge." })
      expect(svc.list()[0]).toMatchObject({ id, message: "The page could not merge." })
      expect(await svc.scan()).toBe(false)
      await writeFile(file, "a\nb\nc\n")
      expect(await svc.scan()).toBe(true)
    })

    it("refuses a changed file that is binary or over 2 MB, with the reason on the row", async () => {
      const svc = service()
      const { file } = await openedAndNoted(svc, "notes.md", "a\n")
      await writeFile(file, Buffer.from([0xff, 0xfe, 0x00, 0x01]))
      expect(await svc.scan()).toBe(false)
      expect(svc.list()[0]?.message).toBe("The file is not valid UTF-8 text.")
      await writeFile(file, "a".repeat(2 * 1024 * 1024 + 10))
      await svc.scan()
      expect(svc.list()[0]?.message).toContain("The limit is 2 MB.")
      expect(await svc.takeChanges()).toEqual([])
    })

    it("takes a save with the same text as no change", async () => {
      const svc = service()
      const { file } = await openedAndNoted(svc, "notes.md", "a\n")
      await writeFile(file, "a\n")
      await touch(file)
      expect(await svc.scan()).toBe(false)
      expect(svc.list()[0]?.message).toBeNull()
    })

    it("holds a write while the page works on a change, and frees it after the time limit", async () => {
      const svc = service()
      const { id, file } = await openedAndNoted(svc, "notes.md", "a\n")
      await writeFile(file, "a\nb\n")
      await svc.scan()
      const [change] = await svc.takeChanges()
      expect(await svc.write(id, "a\nmy edit\n")).toBe("waiting")
      clock += CHANGE_JOB_TIMEOUT_MS + 1
      // The page never answered: the job ends, and the check of the file
      // still stops the write, because the file changed.
      expect(await svc.write(id, "a\nmy edit\n")).toBe("skipped")
      expect(await readFile(file, "utf8")).toBe("a\nb\n")
      expect(await svc.changeDone(change?.token ?? "", { outcome: "later" })).toBe(false)
    })
  })

  describe("Close and the drag", () => {
    it("removes the entry and its base, and leaves the file", async () => {
      const svc = service()
      const { id, file } = await openedAndNoted(svc, "notes.md", "# Notes\n")
      expect(await svc.remove(id)).toBe(true)
      expect(svc.list()).toEqual([])
      expect(loadOpenedData(storePath).entries).toEqual([])
      expect(new FolderLinkBaseStore(openedBaseDir(storePath)).read(id)).toBeNull()
      expect(await readFile(file, "utf8")).toBe("# Notes\n")
      expect(await svc.write(id, "later text")).toBe("no-link")
      expect(await readFile(file, "utf8")).toBe("# Notes\n")
    })

    it("lists the file again after Close, as a new entry", async () => {
      const svc = service()
      const { id, file } = await openedAndNoted(svc, "notes.md", "# Notes\n")
      await svc.remove(id)
      const again = await openOk(svc, file)
      expect(again.created).toBe(true)
      expect(again.id).not.toBe(id)
    })

    it("turns the entry into a linked document and writes nothing", async () => {
      const svc = service()
      const { id, file } = await openedAndNoted(svc, "notes.md", "# Notes\n")
      const before = await stat(file)
      expect(await svc.convert(id, "doc-1", "# Notes\n")).toBe(true)
      expect(svc.kindOf("doc-1")).toBe("linked")
      expect(svc.has(id)).toBe(false)
      expect(svc.list()).toEqual([{ id: "doc-1", kind: "linked", name: "notes.md", message: null }])
      expect((await stat(file)).mtimeMs).toBe(before.mtimeMs)
      expect(new FolderLinkBaseStore(openedBaseDir(storePath)).read("doc-1")).toBe("# Notes\n")
      expect(new FolderLinkBaseStore(openedBaseDir(storePath)).read(id)).toBeNull()
    })

    it("keeps the two-way link after the drag: a later edit is written, an outside edit is offered", async () => {
      const svc = service()
      const { id, file } = await openedAndNoted(svc, "notes.md", "# Notes\n")
      await svc.convert(id, "doc-1", "# Notes\n")
      expect(await svc.write("doc-1", "# Notes\n\nfrom the document\n")).toBe("written")
      expect(await readFile(file, "utf8")).toBe("# Notes\n\nfrom the document\n")
      await writeFile(file, "# Notes\n\nfrom the document\nand from outside\n")
      expect(await svc.scan()).toBe(true)
      expect(await svc.takeChanges()).toMatchObject([{ id: "doc-1", entryKind: "linked", base: "# Notes\n\nfrom the document\n" }])
    })

    it("keeps the link after a restart", async () => {
      const svc = service()
      const { id } = await openedAndNoted(svc, "notes.md", "# Notes\n")
      await svc.convert(id, "doc-1", "# Notes\n")
      expect(service().kindOf("doc-1")).toBe("linked")
    })

    it("opens the linked entry again for a second open of the file", async () => {
      const svc = service()
      const { id, file } = await openedAndNoted(svc, "notes.md", "# Notes\n")
      await svc.convert(id, "doc-1", "# Notes\n")
      expect(await openOk(svc, file)).toMatchObject({ id: "doc-1", kind: "linked", created: false })
      expect(svc.list()).toHaveLength(1)
    })

    it("refuses a drag for a bad id, a used id, a linked entry, or a job that runs", async () => {
      const svc = service()
      const first = await openedAndNoted(svc, "a.md", "a\n")
      const second = await openedAndNoted(svc, "b.md", "b\n")
      expect(await svc.convert(first.id, "../bad", "a\n")).toBe(false)
      expect(await svc.convert(first.id, second.id, "a\n")).toBe(false)
      expect(await svc.convert("not-listed", "doc-9", "a\n")).toBe(false)
      expect(await svc.convert(first.id, "doc-1", "a\n")).toBe(true)
      expect(await svc.convert("doc-1", "doc-2", "a\n")).toBe(false)
      await writeFile(second.file, "b\nchanged\n")
      await svc.scan()
      await svc.takeChanges()
      expect(await svc.convert(second.id, "doc-3", "b\n")).toBe(false)
      expect(svc.kindOf(second.id)).toBe("opened")
    })

    it("forgets a linked entry and leaves the file", async () => {
      const svc = service()
      const { id, file } = await openedAndNoted(svc, "notes.md", "# Notes\n")
      await svc.convert(id, "doc-1", "# Notes\n")
      expect(await svc.remove("doc-1")).toBe(true)
      expect(svc.list()).toEqual([])
      expect(await readFile(file, "utf8")).toBe("# Notes\n")
    })
  })

  describe("fetch", () => {
    it("gives the text of the file for a room with no text, and sets it as the base", async () => {
      const svc = service()
      const { id, file } = await openedAndNoted(svc, "notes.md", "# Notes\n")
      await writeFile(file, "# Notes\n\nnew outside\n")
      expect(await svc.fetch(id)).toEqual({ ok: true, text: "# Notes\n\nnew outside\n" })
      expect(new FolderLinkBaseStore(openedBaseDir(storePath)).read(id)).toBe("# Notes\n\nnew outside\n")
      // No change waits: the text is in the room now.
      expect(await svc.scan()).toBe(false)
    })

    it("gives the message for a file that is gone, and keeps the entry", async () => {
      const svc = service()
      const { id, file } = await openedAndNoted(svc, "notes.md", "# Notes\n")
      await unlink(file)
      expect(await svc.fetch(id)).toEqual({ ok: false, message: GONE_MESSAGE })
      expect(svc.has(id)).toBe(true)
    })

    it("gives a message for an id that is not listed", async () => {
      expect(await service().fetch("nobody")).toMatchObject({ ok: false })
    })
  })

  describe("the list and the watch folders", () => {
    it("tells the page when the list or a message changes, and not otherwise", async () => {
      let calls = 0
      const svc = service({ onList: () => (calls += 1) })
      const { id, file } = await openedAndNoted(svc, "notes.md", "# Notes\n")
      expect(calls).toBe(1)
      await svc.scan()
      expect(calls).toBe(1)
      await unlink(file)
      await svc.scan()
      expect(calls).toBe(2)
      await svc.scan()
      expect(calls).toBe(2)
      await svc.remove(id)
      expect(calls).toBe(3)
    })

    it("gives each folder of a listed file once", async () => {
      const svc = service()
      const other = path.join(base, "other")
      await mkdir(other)
      await openOk(svc, await put("a.md", "a"))
      await openOk(svc, await put("b.md", "b"))
      await openOk(svc, await (async () => {
        const file = path.join(other, "c.md")
        await writeFile(file, "c")
        return file
      })())
      const real = await (await import("node:fs/promises")).realpath(files)
      const realOther = await (await import("node:fs/promises")).realpath(other)
      expect(svc.directories().sort()).toEqual([real, realOther].sort())
    })
  })
})
