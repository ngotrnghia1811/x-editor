import { readFolderChanges, type ChangeOutcome, type FolderChange, type HostFolderBridge } from "./host-folder-bridge"

// Unit 34C-2: the page side of the Finder direction (Q-A 9.3, 9.4, 9.6,
// 12.6). The main process scans the folder and gives the changes. This
// runner applies each one through the normal paths of the app, and answers
// it with its token:
// - a new folder: a new group, and a renamed folder: a group rename;
// - a deleted folder: the group delete of Unit 34B (documents to Trash);
// - a renamed or moved file: the title (Q-A 12.6 e) and the group;
// - a deleted file: the normal delete (Trash for 30 days);
// - a changed file: the merge of Source mode;
// - a new file: a new document, as an import of the file makes it.
//
// Every effect is a dependency, so `tests/folder-changes.test.ts` checks the
// order of the steps under plain Node.

export interface FolderChangeDependencies {
  bridge: Pick<HostFolderBridge, "takeChanges" | "changeDone">
  hasDocument(id: string): boolean
  hasGroup(id: string): boolean
  createGroup(name: string): string | null
  // Unit 34G: the group of a new folder (`createFolderGroup` of the index).
  // A folder with the name of a group joins that group (Q-A 20.2). Without
  // it, a new folder makes a group with `createGroup`, as before 34G.
  createFolderGroup?(name: string): string | null
  renameGroup(id: string, name: string): boolean
  renameDocument(id: string, title: string): boolean
  setDocumentGroup(id: string, groupId: string | null): boolean
  createDocument(id: string, title: string): void
  // Sends the document list to the main process now. WHY before each
  // answer: the main process must know the new title, group, or document
  // before it moves any file again.
  flushLayout(): Promise<void>
  // The normal delete. Never rejects.
  deleteDocument(id: string): Promise<void>
  // The group delete of Unit 34B. Never rejects.
  deleteGroup(id: string): Promise<void>
  // The merge of an outside edit into the document.
  mergeEdit(change: Extract<FolderChange, { kind: "edit" }>): Promise<ChangeOutcome>
  // Writes the state of a new document from the text of a file into its
  // local copy.
  seedDocument(id: string, text: string): Promise<void>
  newId(): string
  log(message: string): void
}

export interface FolderChangeRunner {
  // Takes the changes of the folder and applies them. A call while a run
  // works starts one more run after it.
  run(): Promise<void>
}

// The most takes of one run. WHY a limit: a change that comes back at each
// take must not keep the page busy.
const MAX_ROUNDS = 20

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

const NOT_IN_APP = "The document is not in x-editor."

export function createFolderChangeRunner(deps: FolderChangeDependencies): FolderChangeRunner {
  let running: Promise<void> | null = null
  let again = false

  async function apply(change: FolderChange): Promise<ChangeOutcome> {
    switch (change.kind) {
      case "group-new": {
        const id = deps.createFolderGroup ? deps.createFolderGroup(change.name) : deps.createGroup(change.name)
        if (id === null) return { outcome: "failed", reason: "x-editor did not make a group for this folder." }
        await deps.flushLayout()
        return { outcome: "done", id }
      }
      case "group-rename": {
        if (!deps.hasGroup(change.id)) return { outcome: "failed", reason: "The group is not in x-editor." }
        deps.renameGroup(change.id, change.name)
        await deps.flushLayout()
        return { outcome: "done" }
      }
      case "group-delete": {
        if (deps.hasGroup(change.id)) await deps.deleteGroup(change.id)
        await deps.flushLayout()
        return { outcome: "done" }
      }
      case "rename": {
        if (!deps.hasDocument(change.id)) return { outcome: "failed", reason: NOT_IN_APP }
        if (change.title !== null) deps.renameDocument(change.id, change.title)
        if (change.moved) deps.setDocumentGroup(change.id, change.groupId !== null && deps.hasGroup(change.groupId) ? change.groupId : null)
        await deps.flushLayout()
        return { outcome: "done" }
      }
      case "delete": {
        if (deps.hasDocument(change.id)) await deps.deleteDocument(change.id)
        return { outcome: "done" }
      }
      case "edit": {
        if (!deps.hasDocument(change.id)) return { outcome: "failed", reason: NOT_IN_APP }
        return deps.mergeEdit(change)
      }
      case "add": {
        const id = deps.newId()
        await deps.seedDocument(id, change.text)
        // WHY the answer before the document list: the main process links the
        // file to the id first. The document then gets the name of its file,
        // and no second file.
        await deps.bridge.changeDone(change.token, { outcome: "done", id })
        deps.createDocument(id, change.title)
        if (change.groupId !== null && deps.hasGroup(change.groupId)) deps.setDocumentGroup(id, change.groupId)
        await deps.flushLayout()
        return { outcome: "done", id }
      }
    }
  }

  async function runOnce(): Promise<void> {
    for (let round = 0; round < MAX_ROUNDS; round += 1) {
      const changes = readFolderChanges(await deps.bridge.takeChanges())
      if (changes.length === 0) return
      let settled = 0
      for (const change of changes) {
        let outcome: ChangeOutcome
        try {
          outcome = await apply(change)
        } catch (error) {
          deps.log(`[x-editor] folder link: a ${change.kind} change failed: ${describe(error)}`)
          outcome = { outcome: "failed", reason: `x-editor could not take the change: ${describe(error)}` }
        }
        if (outcome.outcome !== "later") settled += 1
        // The add answered already, before its document list.
        if (change.kind === "add" && outcome.outcome === "done") continue
        await deps.bridge.changeDone(change.token, outcome)
      }
      // WHY stop on a round of "later" only: the next scan gives the same
      // changes again, and the page must not loop on them now.
      if (settled === 0) return
    }
  }

  return {
    run() {
      if (running) {
        again = true
        return running
      }
      running = (async () => {
        try {
          do {
            again = false
            await runOnce()
          } while (again)
        } catch (error) {
          deps.log(`[x-editor] folder link: the folder changes did not arrive: ${describe(error)}`)
        } finally {
          running = null
        }
      })()
      return running
    },
  }
}
