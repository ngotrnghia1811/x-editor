import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs"
import path from "node:path"
import { isPictureKey } from "@x-editor/hub"

// Unit 35C (Q-A 19.5): the record of the picture sync, one small file in the
// user data folder of the app (never in the sync folder).
//
// For each picture path the record holds the hash that this Mac and the hub
// last had in common. The rule in `./picture-rules.ts` reads it to tell a
// change of this Mac from a change of the hub. A record that is lost or
// broken is empty. The rule then keeps every file that differs from the hub
// and names it in Settings, so a lost record never overwrites a file.

const FILE_NAME = "picture-sync.json"
const VERSION = 2
const MAX_RECORDS = 5000

export function pictureRecordsPath(userDataDir: string): string {
  return path.join(userDataDir, FILE_NAME)
}

export class PictureRecords {
  private readonly hashes = new Map<string, string>()
  // The sync folder that the hashes belong to.
  private root: string | null = null

  constructor(private readonly filePath: string | null) {
    if (filePath !== null) this.load(filePath)
  }

  get(key: string): string | null {
    return this.hashes.get(key) ?? null
  }

  // WHY a root: a hash says "this Mac had these bytes at this path". After
  // the user links another folder, the same path holds other files, so the
  // old hashes must not count.
  useRoot(root: string | null): void {
    if (root === this.root) return
    this.root = root
    this.hashes.clear()
    this.save()
  }

  // Keeps the hash of a picture that both sides hold.
  set(key: string, hash: string): void {
    if (this.hashes.get(key) === hash) return
    this.hashes.set(key, hash)
    this.save()
  }

  size(): number {
    return this.hashes.size
  }

  private load(filePath: string): void {
    let parsed: unknown
    try {
      parsed = JSON.parse(readFileSync(filePath, "utf8"))
    } catch {
      return
    }
    const record = parsed as { version?: unknown; root?: unknown; pictures?: unknown }
    if (record?.version !== VERSION || typeof record.pictures !== "object" || record.pictures === null) return
    this.root = typeof record.root === "string" ? record.root : null
    for (const [key, value] of Object.entries(record.pictures as Record<string, unknown>)) {
      const hash = (value as { hash?: unknown } | null)?.hash
      if (this.hashes.size >= MAX_RECORDS) break
      if (isPictureKey(key) && typeof hash === "string" && /^[0-9a-f]{64}$/.test(hash)) this.hashes.set(key, hash)
    }
  }

  // A temporary file and a rename: a crash never leaves half a record.
  private save(): void {
    if (this.filePath === null) return
    const pictures: Record<string, { hash: string }> = {}
    for (const [key, hash] of this.hashes) pictures[key] = { hash }
    const temporary = `${this.filePath}.${process.pid}.tmp`
    try {
      mkdirSync(path.dirname(this.filePath), { recursive: true })
      writeFileSync(temporary, `${JSON.stringify({ version: VERSION, root: this.root, pictures })}\n`)
      renameSync(temporary, this.filePath)
    } catch (error) {
      rmSync(temporary, { force: true })
      console.warn(`[desktop] the picture record did not save: ${error instanceof Error ? error.message : String(error)}`)
    }
  }
}
