import { listHubPictures, readHubPicture, writeHubPicture, type HubPicture } from "./hub-pictures"
import { hashBytes, readPicture, statPicture, writePicture } from "./picture-files"
import { decidePicture, isStable, PICTURE_CONFLICT_REASON, pictureVersion } from "./picture-rules"
import type { PictureRecords } from "./picture-store"

// Unit 35C (Q-A 19.5, 19.6): the one place that moves picture bytes between
// the sync folder of this Mac and the hub.
//
// Two sources name the pictures that this class watches:
// - The page names the pictures that an open document shows (`setReferences`).
// - Unit 35E (Q-A 28.4, 29.2): the scan of the sync folder names the pictures
//   of every .md file, open or closed (`setFolderReferences`). WHY: a post that
//   Finder, x-pdf or the iPad edits is never open on this Mac, so the page
//   never names its pictures.
// The watched set is the union of the two. A picture leaves the watched set
// only when it leaves both sources. Only the page hears about a new version
// (`onVersion`), because only the page shows pictures. For each picture, a pass
// does this:
// - It reads the size and the time of the file. A change gives a new version
//   to the page, so the page shows the new bytes (Q-A 19.5, "the picture
//   updates").
// - It asks the rule in `./picture-rules.ts` what to do. The rule sends this
//   Mac's file to the hub, writes the hub copy to this Mac, or keeps both when
//   both changed. A kept file is named in Settings, Folder.
//
// A pass of the local files runs every second. A pass that also lists the hub
// runs every 5 seconds and when the references change. Deliberately
// independent of `electron`.

export interface PictureSkip {
  path: string
  reason: string
}

export interface PictureSyncOptions {
  rootOf: () => string | null
  records: PictureRecords
  // A shown picture got another file. `version` is "" for a missing file.
  onVersion: (key: string, version: string) => void
  // The list of kept files changed.
  onSkipsChanged: () => void
  log?: (message: string) => void
  now?: () => number
  // The most that `setReferences` waits for its pass. For a test.
  presentWaitMs?: number
}

// A send waits until the file kept its size and its time this long, so a
// tool that still writes the file never sends half a picture.
export const STABLE_MS = 900

// The most that `setReferences` waits for its pass before it answers the keys
// that have a file.
export const PRESENT_WAIT_MS = 2_000

const PATH_LEAVES_FOLDER_REASON = "The path leaves the sync folder. x-editor wrote nothing."

export class PictureSync {
  // The keys of the page (open documents) and the keys of the folder scan
  // (every .md file). See the header.
  private pageKeys = new Set<string>()
  private folderKeys = new Set<string>()
  private origin: string | null = null
  // The last list of the hub, or null when it is not known.
  private hub: Map<string, HubPicture> | null = null
  // The version that the page knows, for each shown picture.
  private readonly versions = new Map<string, string>()
  private readonly since = new Map<string, { version: string; at: number }>()
  private readonly hashes = new Map<string, { version: string; hash: string | null }>()
  private readonly kept = new Map<string, string>()
  private chain: Promise<unknown> = Promise.resolve()
  private readonly now: () => number
  private readonly log: (message: string) => void
  private readonly presentWaitMs: number

  constructor(private readonly options: PictureSyncOptions) {
    this.now = options.now ?? Date.now
    this.log = options.log ?? (() => undefined)
    this.presentWaitMs = options.presentWaitMs ?? PRESENT_WAIT_MS
  }

  setHubOrigin(origin: string | null): void {
    if (origin === this.origin) return
    this.origin = origin
    this.hub = null
  }

  // The pictures that an open document shows now. The call ends after one
  // pass over them, so the first display finds a hub copy at once.
  // Unit 35D (Q-A 22.2): the answer lists the keys of `keys` that have a file
  // on this Mac after the pass. A document in a group asks for two keys for
  // one picture, and the page shows the first key that has a file. A file
  // that appears or goes later reaches the page as a change.
  // WHY the wait has a cap: a hub that does not answer (the list waits 10 s)
  // must not hold the first display. The pass goes on, and a hub copy that it
  // writes later reaches the page as a change too.
  // WHY a local pass comes first: it sets the base version of each local file
  // before the hub list. A file that exists on this Mac is then in the answer
  // even when the cap ends the wait. The base version never tells the page, so
  // a later pass could not tell the page about that file.
  async setReferences(keys: readonly string[]): Promise<string[]> {
    const done = this.run(async () => {
      const next = new Set(keys)
      let skipsChanged = false
      for (const key of this.pageKeys) {
        if (!next.has(key) && !this.folderKeys.has(key) && this.forget(key)) skipsChanged = true
      }
      this.pageKeys = next
      if (skipsChanged) this.options.onSkipsChanged()
      await this.pass(false)
      await this.pass(true)
    })
    let stopWaiting: () => void = () => undefined
    const wait = new Promise<void>((resolve) => {
      stopWaiting = resolve
    })
    const timer = setTimeout(() => stopWaiting(), this.presentWaitMs)
    try {
      await Promise.race([done, wait])
    } finally {
      clearTimeout(timer)
    }
    return [...new Set(keys)].filter((key) => (this.versions.get(key) ?? "") !== "")
  }

  // Unit 35E: the pictures of every .md file of the sync folder, from the scan
  // of the folder. It replaces the whole set of folder keys, like
  // `setReferences` does for the page keys. The call ends after one pass over
  // the keys, so a closed post sends its pictures within seconds. No answer
  // for the page: only the pictures of open documents show in a window.
  setFolderReferences(keys: readonly string[]): Promise<void> {
    return this.run(async () => {
      const next = new Set(keys)
      let skipsChanged = false
      for (const key of this.folderKeys) {
        if (!next.has(key) && !this.pageKeys.has(key) && this.forget(key)) skipsChanged = true
      }
      this.folderKeys = next
      if (skipsChanged) this.options.onSkipsChanged()
      await this.pass(false)
      await this.pass(true)
    })
  }

  // The pass of the local files, for the timer of one second.
  localPass(): Promise<void> {
    return this.run(() => this.pass(false))
  }

  // The pass that lists the hub first, for the timer of 5 seconds.
  hubPass(): Promise<void> {
    return this.run(() => this.pass(true))
  }

  // The files that this Mac keeps as they are, for Settings, Folder.
  skips(): PictureSkip[] {
    return [...this.kept.entries()].map(([path, reason]) => ({ path, reason })).sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
  }

  // One picture from the hub into the sync folder, for a display that finds
  // the file missing. It writes nothing when a file appeared meanwhile.
  fetchMissing(key: string): Promise<boolean> {
    return this.run(async () => {
      const origin = this.origin
      const root = this.options.rootOf()
      if (origin === null || root === null) return false
      this.options.records.useRoot(root)
      const got = await readHubPicture(origin, key)
      if (got === null) return false
      const hash = hashBytes(got.bytes)
      if (got.sha256 !== "" && got.sha256 !== hash) return false
      const result = await writePicture(root, key, got.bytes, null)
      if (result !== "written") return false
      this.options.records.set(key, hash)
      this.hashes.delete(key)
      // The display loads the file now, so the page needs no new version.
      if (this.versions.has(key)) this.versions.set(key, pictureVersion(await statPicture(root, key)))
      return true
    })
  }

  private run<T>(task: () => Promise<T>): Promise<T> {
    const next = this.chain.then(task, task)
    this.chain = next.catch(() => undefined)
    return next
  }

  private async pass(withHub: boolean): Promise<void> {
    const root = this.options.rootOf()
    const watched = this.watched()
    if (root === null || watched.length === 0) return
    this.options.records.useRoot(root)
    const origin = this.origin
    if (withHub && origin !== null) this.hub = await listHubPictures(origin)
    for (const key of watched) {
      try {
        await this.checkOne(root, key)
      } catch (error) {
        this.log(`the picture ${key} failed: ${error instanceof Error ? error.message : String(error)}`)
      }
    }
  }

  private async checkOne(root: string, key: string): Promise<void> {
    const version = pictureVersion(await statPicture(root, key))
    const now = this.now()
    const seen = this.since.get(key)
    if (seen === undefined || seen.version !== version) this.since.set(key, { version, at: now })
    const stable = isStable(seen?.version, version) && now - (seen?.at ?? now) >= STABLE_MS
    const known = this.versions.get(key)
    this.versions.set(key, version)
    // The first sight is the base. Only a later change tells the page, and
    // only for a picture that an open document shows (unit 35E).
    if (known !== undefined && known !== version && this.pageKeys.has(key)) this.options.onVersion(key, version)

    const origin = this.origin
    if (origin === null || this.hub === null) return
    const local = await this.localHash(root, key, version)
    if (local === "skip") return
    const hubEntry = this.hub.get(key) ?? null
    const action = decidePicture({ record: this.options.records.get(key), local, hub: hubEntry?.sha256 ?? null })
    if (action === "none") return this.keep(key, null)
    if (action === "same") {
      if (local !== null) this.options.records.set(key, local)
      return this.keep(key, null)
    }
    if (action === "conflict") {
      this.log(`the picture ${key} differs on this Mac and on the hub. Both stay.`)
      return this.keep(key, PICTURE_CONFLICT_REASON)
    }
    if (action === "send") {
      if (local === null || !stable) return
      return this.sendToHub(root, origin, key, local)
    }
    if (hubEntry !== null) return this.writeFromHub(root, origin, key, hubEntry.sha256, local)
  }

  // The hash of the file. A file that is no picture, or is too large, gives
  // "skip": it is shown but never moved. The hash is kept for the version.
  private async localHash(root: string, key: string, version: string): Promise<string | null | "skip"> {
    if (version === "") return null
    const cached = this.hashes.get(key)
    if (cached !== undefined && cached.version === version) return cached.hash ?? "skip"
    const read = await readPicture(root, key)
    if (read.kind === "missing") return null
    if (read.kind !== "ok") {
      this.hashes.set(key, { version, hash: null })
      return "skip"
    }
    this.hashes.set(key, { version: pictureVersion(read.file), hash: read.file.hash })
    return read.file.hash
  }

  private async sendToHub(root: string, origin: string, key: string, local: string): Promise<void> {
    // WHY the list again: another Mac may have sent a new copy in the last
    // seconds. The rule decides again with the fresh list, so this Mac never
    // replaces a copy that it has not seen.
    const fresh = await listHubPictures(origin)
    if (fresh === null) return
    this.hub = fresh
    const again = decidePicture({ record: this.options.records.get(key), local, hub: fresh.get(key)?.sha256 ?? null })
    if (again === "same") {
      this.options.records.set(key, local)
      return this.keep(key, null)
    }
    if (again === "conflict") return this.keep(key, PICTURE_CONFLICT_REASON)
    if (again !== "send") return
    const read = await readPicture(root, key)
    if (read.kind !== "ok" || read.file.hash !== local) return
    const result = await writeHubPicture(origin, key, read.file.bytes)
    if (result === "failed" || result === "too-large") {
      this.log(`the picture ${key} did not go to the hub (${result})`)
      return
    }
    this.options.records.set(key, local)
    fresh.set(key, { sha256: local, bytes: read.file.bytes.length })
    this.keep(key, null)
  }

  private async writeFromHub(root: string, origin: string, key: string, hubHash: string, local: string | null): Promise<void> {
    const got = await readHubPicture(origin, key)
    if (got === null) return
    const hash = hashBytes(got.bytes)
    // The hub changed since the list. The next pass reads the new list.
    if (hash !== hubHash) return
    const result = await writePicture(root, key, got.bytes, local)
    if (result === "refused") {
      this.log(`the picture ${key} was not written: its path leaves the sync folder`)
      return this.keep(key, PATH_LEAVES_FOLDER_REASON)
    }
    // A file that changed meanwhile stays. The next pass decides again.
    if (result === "changed") return
    this.options.records.set(key, hash)
    this.hashes.delete(key)
    this.keep(key, null)
    // The page shows the new bytes at once, not at the next pass.
    const version = pictureVersion(await statPicture(root, key))
    if (this.versions.get(key) !== version) {
      this.versions.set(key, version)
      if (this.pageKeys.has(key)) this.options.onVersion(key, version)
    }
  }

  // The page keys first, then the folder keys that the page does not name.
  private watched(): string[] {
    return [...new Set([...this.pageKeys, ...this.folderKeys])]
  }

  // Drops the state of a picture that no source names any more. It returns
  // true when the picture was in the list of kept files.
  private forget(key: string): boolean {
    this.versions.delete(key)
    this.since.delete(key)
    this.hashes.delete(key)
    return this.kept.delete(key)
  }

  private keep(key: string, reason: string | null): void {
    if (reason === null) {
      if (this.kept.delete(key)) this.options.onSkipsChanged()
      return
    }
    if (this.kept.get(key) === reason) return
    this.kept.set(key, reason)
    this.options.onSkipsChanged()
  }
}
