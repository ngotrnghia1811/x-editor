import { randomUUID } from "node:crypto"
import { mkdirSync, readFileSync, renameSync, rmSync, unlinkSync, writeFileSync } from "node:fs"
import path from "node:path"

// Unit 34C-2: the base text of the merge of an outside edit (Q-A 9.3). It is
// the last text that this machine wrote to the file, or took from it. The
// merge of Source mode (`packages/editor/src/view-mode/text-merge.ts`) needs
// it to tell the change of the file from the change of the document.
//
// WHY one file per document in `<userData>/folder-link-base/` and not in
// `folder-link.json`: the hidden list is written again after each change,
// and a copy of every text in it makes each save as big as all documents.
// The folder is in the data of the app on this machine only. It never syncs,
// and it is never in the linked folder or in the repo.

const BASE_FOLDER_NAME = "folder-link-base"
const SAFE_ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/

export function folderLinkBaseDir(storePath: string): string {
  return path.join(path.dirname(storePath), BASE_FOLDER_NAME)
}

export class FolderLinkBaseStore {
  constructor(private readonly dir: string) {}

  private fileOf(id: string): string {
    if (!SAFE_ID.test(id)) throw new Error(`Refused the document id ${id}.`)
    return path.join(this.dir, `${id}.md`)
  }

  read(id: string): string | null {
    try {
      return readFileSync(this.fileOf(id), "utf8")
    } catch {
      return null
    }
  }

  // A temp file and a rename, so a cut write never leaves half a base.
  write(id: string, text: string): void {
    const target = this.fileOf(id)
    mkdirSync(this.dir, { recursive: true })
    const temp = path.join(this.dir, `.${randomUUID()}.tmp`)
    writeFileSync(temp, text, "utf8")
    try {
      renameSync(temp, target)
    } catch (error) {
      try {
        unlinkSync(temp)
      } catch {
        // The temp file is gone already.
      }
      throw error
    }
  }

  remove(id: string): void {
    try {
      rmSync(this.fileOf(id), { force: true })
    } catch {
      // A base that cannot go is harmless: the next write replaces it.
    }
  }
}
