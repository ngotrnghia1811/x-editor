import { effectiveGroupId } from "../documents/document-groups"
import { resolveStatusPath } from "./status-path-logic"

// Unit 38J (Q-A 38.2): where the status line gets the path of the open
// document. One source belongs to one document session, so each pane of the
// split view shows its own document.

export interface StatusPathReveal {
  label: string
  run(): void
}

export interface StatusPathSource {
  // The path to show, or null when nothing is known.
  read(): Promise<string | null>
  // The listener runs when the path can have changed: a rename, a move, a new
  // group name, a new status of the sync folder, or a new list of Opened files.
  // It gives back the function that stops the listener.
  subscribe(listener: () => void): () => void
  // The desktop app only: Show in Finder (Show in folder on Linux).
  reveal?: StatusPathReveal
}

export interface StatusPathSourceDeps {
  room: string
  // The id of the Opened row of the room, or null for a normal document.
  openedId: string | null
  // Both functions exist in the desktop app only. A call goes to the main
  // process. An answer that is not a path is read as null.
  hostDocumentPath?: (id: string) => Promise<unknown>
  hostOpenedPath?: (id: string) => Promise<unknown>
  indexTitle(room: string): string | null
  indexGroupName(room: string): string | null
  // The change sources of the page. Each one gives back its stop function.
  subscribeChanges(listener: () => void): () => void
  reveal?: StatusPathReveal
}

function readHostPath(value: unknown): string | null {
  return typeof value === "string" && value !== "" ? value : null
}

export function createStatusPathSource(deps: StatusPathSourceDeps): StatusPathSource {
  const onDesktop = deps.hostDocumentPath !== undefined || deps.hostOpenedPath !== undefined
  async function hostPath(): Promise<string | null> {
    try {
      if (deps.openedId !== null) return deps.hostOpenedPath ? readHostPath(await deps.hostOpenedPath(deps.openedId)) : null
      return deps.hostDocumentPath ? readHostPath(await deps.hostDocumentPath(deps.room)) : null
    } catch {
      // WHY no message: the status line is a hint. A refused or failed call
      // shows no path, and the next change asks again.
      return null
    }
  }
  return {
    async read(): Promise<string | null> {
      return resolveStatusPath({
        onDesktop,
        hostPath: onDesktop ? await hostPath() : null,
        title: onDesktop || deps.openedId !== null ? null : deps.indexTitle(deps.room),
        groupName: onDesktop || deps.openedId !== null ? null : deps.indexGroupName(deps.room),
      })
    },
    subscribe: (listener) => deps.subscribeChanges(listener),
    ...(deps.reveal ? { reveal: deps.reveal } : {}),
  }
}

// The group name of a document for the relative path, or null for a document
// with no group (an entry whose group is gone counts as no group, as in the
// sidebar).
export function groupNameOfDocument(groupId: string | undefined, groups: readonly { id: string; name: string }[]): string | null {
  const effective = effectiveGroupId(groupId, new Set(groups.map((group) => group.id)))
  if (effective === null) return null
  return groups.find((group) => group.id === effective)?.name ?? null
}
