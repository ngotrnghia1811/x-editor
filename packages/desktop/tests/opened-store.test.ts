import { mkdtemp, readdir, rm, writeFile } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { isInsideFolder, isRecordId, loadOpenedData, openedBaseDir, openedFilePath, saveOpenedData, type OpenedRecord } from "../src/main/opened-link/opened-store"

// Unit 35B: the hidden list of the Opened section
// (`src/main/opened-link/opened-store.ts`).

const HASH = "a".repeat(64)

function record(id: string, over: Partial<OpenedRecord> = {}): OpenedRecord {
  return { id, kind: "opened", path: `/tmp/${id}.md`, name: `${id}.md`, pathKey: (id.charCodeAt(0) % 256).toString(16).padStart(2, "0").repeat(32), ino: 1, size: 2, mtimeMs: 3, hash: HASH, exportHash: null, openedAt: 4, backupName: null, ...over }
}

describe("opened store (unit 35B)", () => {
  let base = ""
  let file = ""
  beforeEach(async () => {
    base = await mkdtemp(path.join(os.tmpdir(), "x-editor-opened-store-"))
    file = openedFilePath(base)
  })
  afterEach(async () => {
    await rm(base, { recursive: true, force: true })
  })

  it("puts the list and the base texts in the user data folder", () => {
    expect(file).toBe(path.join(base, "opened-files.json"))
    expect(openedBaseDir(file)).toBe(path.join(base, "opened-link-base"))
  })

  it("saves and loads the records, with a temp file and a rename", async () => {
    saveOpenedData(file, { version: 1, entries: [record("one"), record("two", { kind: "linked", exportHash: HASH })] })
    expect(await readdir(base)).toEqual(["opened-files.json"])
    expect(loadOpenedData(file).entries.map((entry) => [entry.id, entry.kind, entry.exportHash])).toEqual([
      ["one", "opened", null],
      ["two", "linked", HASH],
    ])
  })

  it("gives an empty list for a missing, broken, or wrong file", async () => {
    expect(loadOpenedData(file).entries).toEqual([])
    await writeFile(file, "not json")
    expect(loadOpenedData(file).entries).toEqual([])
    await writeFile(file, JSON.stringify({ version: 1, entries: "no" }))
    expect(loadOpenedData(file).entries).toEqual([])
    await writeFile(file, "[]")
    expect(loadOpenedData(file).entries).toEqual([])
  })

  it("drops a record with a bad field, and keeps the others", async () => {
    const good = record("good")
    const bad = [
      { ...record("a1"), id: "../escape" },
      { ...record("a2"), kind: "other" },
      { ...record("a3"), path: "relative/path.md" },
      { ...record("a4"), hash: "xyz" },
      { ...record("a5"), exportHash: 7 },
      { ...record("a6"), size: "big" },
      { ...record("a7"), name: "" },
      null,
      "text",
    ]
    await writeFile(file, JSON.stringify({ version: 1, entries: [...bad, good] }))
    expect(loadOpenedData(file).entries.map((entry) => entry.id)).toEqual(["good"])
  })

  it("keeps the first record when an id or a path key appears twice, so two records never write to one file", async () => {
    const first = record("first")
    const sameId = { ...record("first"), path: "/tmp/other.md", pathKey: "d".repeat(64) }
    const samePath = { ...record("second"), pathKey: first.pathKey }
    await writeFile(file, JSON.stringify({ version: 1, entries: [first, sameId, samePath] }))
    expect(loadOpenedData(file).entries.map((entry) => entry.id)).toEqual(["first"])
  })

  it("keeps the backup name, reads a list of unit 35B with no backup field as null, and drops a name that is a path (unit 34D)", async () => {
    const { backupName: _left, ...old } = record("old")
    const kept = record("kept", { backupName: "kept-notes.md" })
    const bad = [record("b1", { backupName: "../x.md" }), record("b2", { backupName: "a/b.md" }), record("b3", { backupName: ".." }), { ...record("b4"), backupName: 7 }]
    await writeFile(file, JSON.stringify({ version: 1, entries: [old, kept, ...bad] }))
    expect(loadOpenedData(file).entries.map((entry) => [entry.id, entry.backupName])).toEqual([
      ["old", null],
      ["kept", "kept-notes.md"],
    ])
  })

  it("accepts the ids of a room and refuses the others", () => {
    expect(isRecordId("0a1b2c3d-1111-2222-3333-444455556666")).toBe(true)
    expect(isRecordId("doc_1-a")).toBe(true)
    for (const value of ["", "-start", "a/b", "..", "__opened-x", "a b", 7, null, "a".repeat(129)]) {
      expect(isRecordId(value) && !String(value).startsWith("__")).toBe(false)
    }
  })

  it("finds a file inside a folder on whole path parts", () => {
    expect(isInsideFolder("/a/docs/x.md", "/a/docs")).toBe(true)
    expect(isInsideFolder("/a/docs/sub/x.md", "/a/docs")).toBe(true)
    expect(isInsideFolder("/a/docs-old/x.md", "/a/docs")).toBe(false)
    expect(isInsideFolder("/a/x.md", "/a/docs")).toBe(false)
    expect(isInsideFolder("/a/docs", "/a/docs")).toBe(false)
    expect(isInsideFolder("/a/docs/..hidden.md", "/a/docs")).toBe(true)
  })
})
