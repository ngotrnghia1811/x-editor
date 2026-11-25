import { mkdtemp, realpath, rm, symlink, writeFile } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { filePathsFromArgv, hashHex, isMarkdownFileName, MAX_OPENED_FILE_BYTES, OpenedFileQueue, pathKeyOf, readOpenedFile, resolveOpenedFile, type OpenedFileMessage } from "../src/main/opened-file"

// Unit 28D, D3: the rules of a Markdown file that the system asks the app
// to open (`src/main/opened-file.ts`).

describe("filePathsFromArgv (unit 28D)", () => {
  it("takes the file arguments after the program, and skips the flags and the app folder", () => {
    const argv = ["/x/Electron", "--inspect=0", ".", "--user-data-dir=/tmp/p", "/docs/notes.md", "-psn_0_123", "draft.markdown"]
    expect(filePathsFromArgv(argv, "/work")).toEqual(["/docs/notes.md", "/work/draft.markdown"])
  })

  it("never takes argv[0], and keeps a non-Markdown file so that the read can refuse it with a message", () => {
    expect(filePathsFromArgv(["/apps/x-editor.md", "/docs/list.txt"], "/")).toEqual(["/docs/list.txt"])
  })

  it("turns a file:// address into its path", () => {
    expect(filePathsFromArgv(["x", "file:///home/me/My%20Notes.md"], "/")).toEqual(["/home/me/My Notes.md"])
  })
})

describe("isMarkdownFileName (unit 28D)", () => {
  it("accepts .md and .markdown in any case, and nothing else", () => {
    expect(isMarkdownFileName("a.md")).toBe(true)
    expect(isMarkdownFileName("A.MARKDOWN")).toBe(true)
    expect(isMarkdownFileName("a.mdx")).toBe(false)
    expect(isMarkdownFileName("a.txt")).toBe(false)
  })
})

describe("readOpenedFile (unit 28D)", () => {
  let folder = ""
  beforeEach(async () => {
    folder = await mkdtemp(path.join(os.tmpdir(), "x-editor-opened-file-test-"))
  })
  afterEach(async () => {
    await rm(folder, { recursive: true, force: true })
  })

  it("reads a UTF-8 Markdown file, with its name, a hash of the bytes, and a key of the path that is not the path", async () => {
    const file = path.join(folder, "Plan.md")
    await writeFile(file, "# Plan\n\nÄpfel\n")
    const message = await readOpenedFile(file)
    expect(message.ok).toBe(true)
    if (!message.ok) return
    expect(message.file.name).toBe("Plan.md")
    expect(message.file.text).toBe("# Plan\n\nÄpfel\n")
    expect(message.file.contentHash).toBe(hashHex(Buffer.from("# Plan\n\nÄpfel\n")))
    expect(message.file.pathKey).toMatch(/^[0-9a-f]{64}$/)
    expect(JSON.stringify(message)).not.toContain(folder)
  })

  it("gives the same key for a link to the file and for the file itself", async () => {
    const file = path.join(folder, "real.md")
    const link = path.join(folder, "link.md")
    await writeFile(file, "x")
    await symlink(file, link)
    const a = await readOpenedFile(file)
    const b = await readOpenedFile(link)
    expect(a.ok && b.ok && a.file.pathKey === b.file.pathKey).toBe(true)
    expect(a.ok ? a.file.pathKey : "").toBe(pathKeyOf(await import("node:fs/promises").then((fs) => fs.realpath(file))))
  })

  it("refuses a file that is not Markdown, with a message that names it", async () => {
    const file = path.join(folder, "list.txt")
    await writeFile(file, "x")
    expect(await readOpenedFile(file)).toEqual({ ok: false, name: "list.txt", message: 'x-editor did not open "list.txt". It opens only Markdown files, with the extension .md or .markdown.' })
  })

  it("refuses a file larger than the import limit, a folder, a missing file, and a relative path", async () => {
    const big = path.join(folder, "big.md")
    await writeFile(big, Buffer.alloc(MAX_OPENED_FILE_BYTES + 1, 0x61))
    const tooBig = await readOpenedFile(big)
    expect(tooBig.ok ? "" : tooBig.message).toBe('The file "big.md" is 2.00 MB. The import limit is 2 MB.')
    const dir = path.join(folder, "dir.md")
    await import("node:fs/promises").then((fs) => fs.mkdir(dir))
    expect((await readOpenedFile(dir)).ok).toBe(false)
    expect((await readOpenedFile(path.join(folder, "missing.md"))).ok).toBe(false)
    expect((await readOpenedFile("notes.md")).ok).toBe(false)
  })

  it("refuses a file that is not valid UTF-8", async () => {
    const file = path.join(folder, "bin.md")
    await writeFile(file, Buffer.from([0x23, 0x20, 0xff, 0xfe, 0x00]))
    const message = await readOpenedFile(file)
    expect(message.ok ? "" : message.message).toBe('The file "bin.md" is not valid UTF-8 text. x-editor cannot import a binary file.')
  })
})

describe("resolveOpenedFile (unit 35B)", () => {
  let folder = ""
  beforeEach(async () => {
    folder = await mkdtemp(path.join(os.tmpdir(), "x-editor-resolve-file-test-"))
  })
  afterEach(async () => {
    await rm(folder, { recursive: true, force: true })
  })

  it("gives the real path with the file, and readOpenedFile never gives it to the page", async () => {
    const file = path.join(folder, "real.md")
    const link = path.join(folder, "link.md")
    await writeFile(file, "# Real\n")
    await symlink(file, link)
    const real = await realpath(file)
    const resolved = await resolveOpenedFile(link)
    expect(resolved.ok && resolved.realPath).toBe(real)
    expect(resolved.ok && resolved.file.pathKey).toBe(pathKeyOf(real))
    const page = await readOpenedFile(link)
    expect(JSON.stringify(page)).not.toContain(folder)
    expect(page.ok && "realPath" in page).toBe(false)
  })

  it("refuses with the same messages as readOpenedFile", async () => {
    const file = path.join(folder, "list.txt")
    await writeFile(file, "x")
    expect(await resolveOpenedFile(file)).toEqual(await readOpenedFile(file))
    expect(await resolveOpenedFile(path.join(folder, "missing.md"))).toEqual(await readOpenedFile(path.join(folder, "missing.md")))
  })
})

describe("OpenedFileQueue (unit 28D)", () => {
  const message = (name: string): OpenedFileMessage => ({ ok: false, name, message: name })

  it("holds any message type, for the Opened entries of unit 35B", () => {
    const queue = new OpenedFileQueue<{ id: string }>()
    queue.push({ id: "one" })
    const sent: string[] = []
    queue.ready((next) => {
      sent.push(next.id)
      return true
    })
    queue.push({ id: "two" })
    expect(sent).toEqual(["one", "two"])
  })

  it("keeps the files until the page is ready, then sends them in order", () => {
    const queue = new OpenedFileQueue()
    queue.push(message("a"))
    queue.push(message("b"))
    const sent: string[] = []
    queue.ready((next) => {
      sent.push(next.ok ? next.file.name : next.name)
      return true
    })
    queue.push(message("c"))
    expect(sent).toEqual(["a", "b", "c"])
    expect(queue.pendingCount()).toBe(0)
  })

  it("keeps a file when the page is gone, and after a reset, until the next page is ready", () => {
    const queue = new OpenedFileQueue()
    queue.ready(() => false)
    queue.push(message("a"))
    expect(queue.pendingCount()).toBe(1)
    queue.ready(() => true)
    expect(queue.pendingCount()).toBe(0)
    queue.reset()
    queue.push(message("b"))
    expect(queue.pendingCount()).toBe(1)
  })
})
