import { mkdir, mkdtemp, readdir, readFile, rm, symlink, writeFile } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { startHub, type Hub } from "@x-editor/hub"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { hubImagesOrigin } from "../src/main/images/hub-images"
import { listHubPictures, writeHubPicture } from "../src/main/images/hub-pictures"
import { hashBytes } from "../src/main/images/picture-files"
import { PICTURE_CONFLICT_REASON } from "../src/main/images/picture-rules"
import { PictureSync, STABLE_MS } from "../src/main/images/picture-sync"
import { PictureRecords } from "../src/main/images/picture-store"

const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=", "base64")
const PNG_V2 = Buffer.concat([PNG, Buffer.from([1])])
const PNG_V3 = Buffer.concat([PNG, Buffer.from([2, 2])])
const KEY = "blog-figures/fig (ink).png"

// Unit 35C (Q-A 19.5, 19.6): two Macs and one real hub, all in temp folders.
// The clock is a variable, so the "file kept still" rule needs no sleep.
describe("PictureSync", () => {
  let hub: Hub
  let hubDir: string
  let rootA: string
  let rootB: string
  let origin: string
  let clock = 0

  beforeEach(async () => {
    clock = 1_000_000
    hubDir = await mkdtemp(path.join(os.tmpdir(), "x-editor-picsync-hub-"))
    rootA = await mkdtemp(path.join(os.tmpdir(), "x-editor-picsync-a-"))
    rootB = await mkdtemp(path.join(os.tmpdir(), "x-editor-picsync-b-"))
    await mkdir(path.join(rootA, "blog-figures"), { recursive: true })
    await mkdir(path.join(rootB, "blog-figures"), { recursive: true })
    hub = await startHub({ host: "127.0.0.1", port: 0, dataDir: hubDir, allowedOrigins: [] })
    origin = hubImagesOrigin(`ws://127.0.0.1:${hub.port}`) ?? ""
  })

  afterEach(async () => {
    await hub.close()
    await Promise.all([hubDir, rootA, rootB].map((dir) => rm(dir, { recursive: true, force: true })))
  })

  interface Mac {
    sync: PictureSync
    records: PictureRecords
    versions: Array<{ key: string; version: string }>
    skipsChanged: { count: number }
    setRoot: (root: string | null) => void
  }

  function mac(initialRoot: string | null, hubOrigin: string | null = origin): Mac {
    let root = initialRoot
    const versions: Array<{ key: string; version: string }> = []
    const skipsChanged = { count: 0 }
    const records = new PictureRecords(null)
    const sync = new PictureSync({
      rootOf: () => root,
      records,
      onVersion: (key, version) => versions.push({ key, version }),
      onSkipsChanged: () => {
        skipsChanged.count += 1
      },
      now: () => clock,
    })
    sync.setHubOrigin(hubOrigin)
    return { sync, records, versions, skipsChanged, setRoot: (next) => (root = next) }
  }

  const later = (ms = STABLE_MS + 100): void => {
    clock += ms
  }

  async function hubHash(key: string): Promise<string | null> {
    return (await listHubPictures(origin))?.get(key)?.sha256 ?? null
  }

  it("sends a referenced picture to the hub after the file kept still", async () => {
    await writeFile(path.join(rootA, KEY), PNG)
    const a = mac(rootA)
    await a.sync.setReferences([KEY])
    // The first look at a file never sends: a tool may still write it.
    expect(await hubHash(KEY)).toBe(null)
    later()
    await a.sync.hubPass()
    expect(await hubHash(KEY)).toBe(hashBytes(PNG))
    expect(a.records.get(KEY)).toBe(hashBytes(PNG))
  })

  it("does not send a file that changed in the last pass", async () => {
    await writeFile(path.join(rootA, KEY), PNG)
    const a = mac(rootA)
    await a.sync.setReferences([KEY])
    later()
    await writeFile(path.join(rootA, KEY), PNG_V2)
    await a.sync.hubPass()
    expect(await hubHash(KEY)).toBe(null)
    later()
    await a.sync.hubPass()
    expect(await hubHash(KEY)).toBe(hashBytes(PNG_V2))
  })

  it("sends only the pictures that a document shows", async () => {
    await writeFile(path.join(rootA, KEY), PNG)
    await writeFile(path.join(rootA, "blog-figures", "other.png"), PNG_V2)
    await writeFile(path.join(rootA, "blog-figures", "deck.pptx"), "not a picture")
    const a = mac(rootA)
    await a.sync.setReferences([KEY])
    later()
    await a.sync.hubPass()
    expect([...((await listHubPictures(origin)) ?? new Map()).keys()]).toEqual([KEY])
  })

  it("gives the second Mac the picture at the same relative path", async () => {
    await writeFile(path.join(rootA, KEY), PNG)
    const a = mac(rootA)
    await a.sync.setReferences([KEY])
    later()
    await a.sync.hubPass()
    const b = mac(rootB)
    await b.sync.setReferences([KEY])
    expect((await readFile(path.join(rootB, KEY))).equals(PNG)).toBe(true)
    expect(b.records.get(KEY)).toBe(hashBytes(PNG))
    // The page of Mac B learns about the new file.
    expect(b.versions.map((entry) => entry.key)).toEqual([KEY])
    expect(b.versions[0]?.version).not.toBe("")
    expect((await readdir(path.join(rootB, "blog-figures"))).filter((name) => name.includes(".tmp"))).toEqual([])
  })

  it("makes the folders of a path that the second Mac does not have", async () => {
    await writeFile(path.join(rootA, KEY), PNG)
    const a = mac(rootA)
    await a.sync.setReferences([KEY])
    later()
    await a.sync.hubPass()
    const fresh = await mkdtemp(path.join(os.tmpdir(), "x-editor-picsync-fresh-"))
    try {
      await mac(fresh).sync.setReferences([KEY])
      expect((await readFile(path.join(fresh, KEY))).equals(PNG)).toBe(true)
    } finally {
      await rm(fresh, { recursive: true, force: true })
    }
  })

  it("never overwrites a file of the second Mac that it did not write and that differs", async () => {
    await writeFile(path.join(rootA, KEY), PNG)
    const a = mac(rootA)
    await a.sync.setReferences([KEY])
    later()
    await a.sync.hubPass()
    await writeFile(path.join(rootB, KEY), PNG_V3)
    const b = mac(rootB)
    await b.sync.setReferences([KEY])
    expect((await readFile(path.join(rootB, KEY))).equals(PNG_V3)).toBe(true)
    expect(b.sync.skips()).toEqual([{ path: KEY, reason: PICTURE_CONFLICT_REASON }])
    expect(b.skipsChanged.count).toBeGreaterThan(0)
    // The hub copy stays as well: this Mac sends nothing for a conflict.
    later()
    await b.sync.hubPass()
    expect(await hubHash(KEY)).toBe(hashBytes(PNG))
    expect(b.versions).toEqual([])
  })

  it("clears the kept file when the user makes the two copies the same", async () => {
    await writeFile(path.join(rootA, KEY), PNG)
    const a = mac(rootA)
    await a.sync.setReferences([KEY])
    later()
    await a.sync.hubPass()
    await writeFile(path.join(rootB, KEY), PNG_V3)
    const b = mac(rootB)
    await b.sync.setReferences([KEY])
    expect(b.sync.skips()).toHaveLength(1)
    await writeFile(path.join(rootB, KEY), PNG)
    later()
    await b.sync.hubPass()
    expect(b.sync.skips()).toEqual([])
    expect(b.records.get(KEY)).toBe(hashBytes(PNG))
  })

  it("sends a new file of Mac A and writes it to Mac B, which shows it as a change", async () => {
    await writeFile(path.join(rootA, KEY), PNG)
    const a = mac(rootA)
    await a.sync.setReferences([KEY])
    later()
    await a.sync.hubPass()
    const b = mac(rootB)
    await b.sync.setReferences([KEY])
    b.versions.length = 0
    // x-pdf or another tool saves a new file under the same name.
    await writeFile(path.join(rootA, KEY), PNG_V2)
    later()
    await a.sync.localPass()
    expect(a.versions.map((entry) => entry.key)).toEqual([KEY])
    later()
    await a.sync.localPass()
    expect(await hubHash(KEY)).toBe(hashBytes(PNG_V2))
    later()
    await b.sync.hubPass()
    expect((await readFile(path.join(rootB, KEY))).equals(PNG_V2)).toBe(true)
    expect(b.versions.map((entry) => entry.key)).toEqual([KEY])
  })

  it("keeps both files when both Macs changed the picture", async () => {
    await writeFile(path.join(rootA, KEY), PNG)
    const a = mac(rootA)
    await a.sync.setReferences([KEY])
    later()
    await a.sync.hubPass()
    const b = mac(rootB)
    await b.sync.setReferences([KEY])
    // B changes first and sends.
    await writeFile(path.join(rootB, KEY), PNG_V2)
    later()
    await b.sync.localPass()
    later()
    await b.sync.localPass()
    expect(await hubHash(KEY)).toBe(hashBytes(PNG_V2))
    // A changed the old file in the same time.
    await writeFile(path.join(rootA, KEY), PNG_V3)
    later()
    await a.sync.hubPass()
    later()
    await a.sync.hubPass()
    expect((await readFile(path.join(rootA, KEY))).equals(PNG_V3)).toBe(true)
    expect(await hubHash(KEY)).toBe(hashBytes(PNG_V2))
    expect(a.sync.skips()).toEqual([{ path: KEY, reason: PICTURE_CONFLICT_REASON }])
  })

  it("does not replace a hub copy that another Mac sent after the last list", async () => {
    await writeFile(path.join(rootA, KEY), PNG)
    const a = mac(rootA)
    await a.sync.setReferences([KEY])
    later()
    await a.sync.hubPass()
    // A holds an old list. Another Mac replaces the hub copy now.
    const hubOrigin = origin
    await writeHubPicture(hubOrigin, KEY, PNG_V3)
    await writeFile(path.join(rootA, KEY), PNG_V2)
    later()
    await a.sync.localPass()
    later()
    await a.sync.localPass()
    expect(await hubHash(KEY)).toBe(hashBytes(PNG_V3))
    expect((await readFile(path.join(rootA, KEY))).equals(PNG_V2)).toBe(true)
    expect(a.sync.skips()).toHaveLength(1)
  })

  it("refuses to write through a folder that is a link out of the sync folder", async () => {
    await writeFile(path.join(rootA, KEY), PNG)
    const a = mac(rootA)
    await a.sync.setReferences([KEY])
    later()
    await a.sync.hubPass()
    const outside = await mkdtemp(path.join(os.tmpdir(), "x-editor-picsync-out-"))
    try {
      await rm(path.join(rootB, "blog-figures"), { recursive: true })
      await symlink(outside, path.join(rootB, "blog-figures"))
      const b = mac(rootB)
      await b.sync.setReferences([KEY])
      expect(await readdir(outside)).toEqual([])
      expect(b.sync.skips()).toHaveLength(1)
      expect(b.sync.skips()[0]?.path).toBe(KEY)
    } finally {
      await rm(outside, { recursive: true, force: true })
    }
  })

  it("tells the page about a change of the file, not about the first look", async () => {
    await writeFile(path.join(rootA, KEY), PNG)
    const a = mac(rootA, null)
    await a.sync.setReferences([KEY])
    expect(a.versions).toEqual([])
    later()
    await a.sync.localPass()
    expect(a.versions).toEqual([])
    await writeFile(path.join(rootA, KEY), PNG_V2)
    later()
    await a.sync.localPass()
    expect(a.versions).toHaveLength(1)
    expect(a.versions[0]?.key).toBe(KEY)
    // No change, no message.
    later()
    await a.sync.localPass()
    expect(a.versions).toHaveLength(1)
  })

  it("tells the page when a missing file appears", async () => {
    const a = mac(rootA, null)
    await a.sync.setReferences([KEY])
    await writeFile(path.join(rootA, KEY), PNG)
    later()
    await a.sync.localPass()
    expect(a.versions).toHaveLength(1)
    expect(a.versions[0]?.version).not.toBe("")
  })

  it("sends nothing and keeps showing the file when no hub is known", async () => {
    await writeFile(path.join(rootA, KEY), PNG)
    const a = mac(rootA, null)
    await a.sync.setReferences([KEY])
    later()
    await a.sync.localPass()
    expect(await hubHash(KEY)).toBe(null)
    a.sync.setHubOrigin(origin)
    await a.sync.hubPass()
    later()
    await a.sync.hubPass()
    expect(await hubHash(KEY)).toBe(hashBytes(PNG))
  })

  it("forgets the kept file when the document no longer shows the picture", async () => {
    await writeFile(path.join(rootA, KEY), PNG)
    const a = mac(rootA)
    await a.sync.setReferences([KEY])
    later()
    await a.sync.hubPass()
    await writeFile(path.join(rootB, KEY), PNG_V3)
    const b = mac(rootB)
    await b.sync.setReferences([KEY])
    expect(b.sync.skips()).toHaveLength(1)
    const before = b.skipsChanged.count
    await b.sync.setReferences([])
    expect(b.sync.skips()).toEqual([])
    expect(b.skipsChanged.count).toBeGreaterThan(before)
  })

  it("fetches one missing picture for a display, and refuses when the hub has none", async () => {
    await writeFile(path.join(rootA, KEY), PNG)
    const a = mac(rootA)
    await a.sync.setReferences([KEY])
    later()
    await a.sync.hubPass()
    const b = mac(rootB)
    expect(await b.sync.fetchMissing(KEY)).toBe(true)
    expect((await readFile(path.join(rootB, KEY))).equals(PNG)).toBe(true)
    expect(await b.sync.fetchMissing("blog-figures/none.png")).toBe(false)
    expect(await mac(null).sync.fetchMissing(KEY)).toBe(false)
    expect(await mac(rootB, null).sync.fetchMissing(KEY)).toBe(false)
  })

  it("does not let a fetch replace a file that is already there", async () => {
    await writeFile(path.join(rootA, KEY), PNG)
    const a = mac(rootA)
    await a.sync.setReferences([KEY])
    later()
    await a.sync.hubPass()
    await writeFile(path.join(rootB, KEY), PNG_V3)
    expect(await mac(rootB).sync.fetchMissing(KEY)).toBe(false)
    expect((await readFile(path.join(rootB, KEY))).equals(PNG_V3)).toBe(true)
  })

  it("does not trust a record of another sync folder", async () => {
    await writeFile(path.join(rootA, KEY), PNG)
    const a = mac(rootA)
    await a.sync.setReferences([KEY])
    later()
    await a.sync.hubPass()
    // The user links another folder, which holds another file at the path.
    await writeFile(path.join(rootB, KEY), PNG_V3)
    a.setRoot(rootB)
    later()
    await a.sync.hubPass()
    later()
    await a.sync.hubPass()
    expect(await hubHash(KEY)).toBe(hashBytes(PNG))
    expect((await readFile(path.join(rootB, KEY))).equals(PNG_V3)).toBe(true)
    expect(a.sync.skips()).toEqual([{ path: KEY, reason: PICTURE_CONFLICT_REASON }])
  })

  it("does not move a file that is no picture", async () => {
    await writeFile(path.join(rootA, KEY), "this is text, not a picture")
    const a = mac(rootA)
    await a.sync.setReferences([KEY])
    later()
    await a.sync.hubPass()
    later()
    await a.sync.hubPass()
    expect(await hubHash(KEY)).toBe(null)
    expect(a.sync.skips()).toEqual([])
  })
})
