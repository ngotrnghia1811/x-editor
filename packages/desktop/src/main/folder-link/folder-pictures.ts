import { MAX_PICTURE_REFERENCES } from "../images/picture-rules"
import { pictureKeysOfMarkdown, pictureKeysWithInk } from "../images/markdown-pictures"
import { MAX_NEW_FILE_BYTES, readMarkdownBytes, type DiskFile } from "./folder-scan"
import { parentOf } from "./folder-plan"

// Unit 35E (Q-A 28.4, 29.2): the picture keys of every .md file in the linked
// folder, open or closed. WHY: a post that a person edits in Finder, in x-pdf
// or on the iPad is never open in a window of this Mac, so the page never
// names its pictures. The scan of unit 34C-2 already lists every .md file with
// its size and its time. This index reads a file again only when its size, its
// time or its inode changed, so a scan of 14 unchanged files reads nothing.
//
// No disk access here. The service passes the listing and a read function, so
// `tests/folder-pictures.test.ts` checks every rule with plain objects.

export type ReadMarkdownFile = (relative: string) => Promise<Uint8Array | null>

interface Entry {
  stamp: string
  keys: string[]
}

function stampOf(file: DiskFile): string {
  return `${file.ino}-${file.size}-${file.mtimeMs}`
}

function sameKeys(left: readonly string[], right: readonly string[]): boolean {
  return left.length === right.length && left.every((key, index) => key === right[index])
}

export class FolderPictureIndex {
  private readonly entries = new Map<string, Entry>()
  private announcedKeys: string[] | null = null

  // The keys that the last `refresh` or `reset` returned, or null before the
  // first one. A new listener asks for them.
  announced(): string[] | null {
    return this.announcedKeys === null ? null : [...this.announcedKeys]
  }

  // Reads the files that are new or changed, drops the files that are gone,
  // and returns the merged keys. It returns null when the keys are the same as
  // the keys of the last answer, so the caller does no work for an idle scan.
  // A file that cannot be read keeps its old keys: a half-written file in a
  // scan must not make the pictures of a post leave the hub list.
  async refresh(files: readonly DiskFile[], read: ReadMarkdownFile): Promise<string[] | null> {
    const present = new Set<string>()
    for (const file of files) {
      present.add(file.path)
      const stamp = stampOf(file)
      if (this.entries.get(file.path)?.stamp === stamp) continue
      const keys = await this.keysOf(file, read)
      if (keys !== null) this.entries.set(file.path, { stamp, keys })
    }
    for (const path of [...this.entries.keys()]) {
      if (!present.has(path)) this.entries.delete(path)
    }
    return this.announce(this.merged(files))
  }

  // Forgets every file, for example when the folder is not linked any more or
  // is another folder. It returns [] when the last answer held keys, else null.
  reset(): string[] | null {
    this.entries.clear()
    return this.announce([])
  }

  // The keys of one file. Null means "keep the old keys": the file went away
  // during the scan. A file that is too big or is not UTF-8 text has no keys,
  // because the app does not open it either (Q-A 12.6 d).
  private async keysOf(file: DiskFile, read: ReadMarkdownFile): Promise<string[] | null> {
    if (file.size > MAX_NEW_FILE_BYTES) return []
    let bytes: Uint8Array | null
    try {
      bytes = await read(file.path)
    } catch {
      return null
    }
    if (bytes === null) return null
    const check = readMarkdownBytes(bytes)
    if (!check.ok) return []
    // Unit 38K: x-pdf writes an ink copy that the text never names. Each png
    // key brings its copy key, so the hub holds the copy for the other devices.
    return pictureKeysWithInk(pictureKeysOfMarkdown(check.text, parentOf(file.path)))
  }

  // Files in path order, so the cut of the cap is the same on every Mac.
  // The cap counts keys. A document in a group asks two keys for each picture
  // (see `MAX_PICTURE_REFERENCES`).
  private merged(files: readonly DiskFile[]): string[] {
    const keys = new Set<string>()
    const ordered = [...files].sort((left, right) => (left.path < right.path ? -1 : left.path > right.path ? 1 : 0))
    for (const file of ordered) {
      for (const key of this.entries.get(file.path)?.keys ?? []) {
        if (keys.size >= MAX_PICTURE_REFERENCES) return [...keys]
        keys.add(key)
      }
    }
    return [...keys]
  }

  private announce(keys: string[]): string[] | null {
    if (this.announcedKeys === null ? keys.length === 0 : sameKeys(this.announcedKeys, keys)) {
      this.announcedKeys = keys
      return null
    }
    this.announcedKeys = keys
    return [...keys]
  }
}
