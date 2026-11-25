import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { PictureRecords, pictureRecordsPath } from "../src/main/images/picture-store"

const HASH_A = "a".repeat(64)
const HASH_B = "b".repeat(64)

// Unit 35C (Q-A 19.5): the record of the picture sync, on a temp folder.
describe("picture records", () => {
  let dir = ""
  let file = ""

  beforeEach(async () => {
    dir = await mkdtemp(path.join(os.tmpdir(), "x-editor-picture-records-"))
    file = pictureRecordsPath(dir)
  })

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true })
  })

  it("keeps a hash after a restart", () => {
    const first = new PictureRecords(file)
    first.useRoot("/sync")
    first.set("blog-figures/fig.png", HASH_A)
    const second = new PictureRecords(file)
    second.useRoot("/sync")
    expect(second.get("blog-figures/fig.png")).toBe(HASH_A)
    expect(second.get("other.png")).toBe(null)
  })

  it("forgets every hash when the sync folder changes", () => {
    const records = new PictureRecords(file)
    records.useRoot("/sync")
    records.set("a/fig.png", HASH_A)
    records.useRoot("/other")
    expect(records.get("a/fig.png")).toBe(null)
    expect(new PictureRecords(file).get("a/fig.png")).toBe(null)
  })

  it("writes through a temporary file and leaves none", async () => {
    const records = new PictureRecords(file)
    records.useRoot("/sync")
    records.set("a/fig.png", HASH_A)
    records.set("a/fig.png", HASH_B)
    expect(await readdir(dir)).toEqual(["picture-sync.json"])
    expect(JSON.parse(await readFile(file, "utf8"))).toEqual({ version: 2, root: "/sync", pictures: { "a/fig.png": { hash: HASH_B } } })
  })

  it("starts empty from a broken file, an old version, a bad key or a bad hash", async () => {
    await writeFile(file, "{ not json")
    expect(new PictureRecords(file).size()).toBe(0)
    await writeFile(file, JSON.stringify({ version: 1, pictures: { "a/fig.png": { hash: HASH_A } } }))
    expect(new PictureRecords(file).size()).toBe(0)
    await writeFile(file, JSON.stringify({ version: 2, root: "/sync", pictures: { "../fig.png": { hash: HASH_A }, "a/fig.png": { hash: "short" }, "a/ok.png": { hash: HASH_A } } }))
    const records = new PictureRecords(file)
    expect(records.size()).toBe(1)
    expect(records.get("a/ok.png")).toBe(HASH_A)
  })

  it("works with no file, for a test", () => {
    const records = new PictureRecords(null)
    records.useRoot("/sync")
    records.set("a/fig.png", HASH_A)
    expect(records.get("a/fig.png")).toBe(HASH_A)
  })
})
