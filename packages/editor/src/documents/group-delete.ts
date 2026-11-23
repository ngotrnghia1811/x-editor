import type { DocumentSummary } from "./document-index"

// Unit 34B: the delete of a custom group (Q-A 6.4). The documents of the
// group go to the Trash, through the same path as the delete of one
// document (`workspace/delete-undo.ts`: the hub delete, the queued hub
// delete while the hub is away, and the hub trash with its 30 days). Then
// the group goes. The V1 rule "the documents move to Ungrouped" is gone.
//
// Every effect is a dependency, so `tests/group-delete.test.ts` checks the
// order of the steps under plain Node.

// The ids of the documents that the group holds, the newest first, as
// `listDocuments` sorts them. WHY every document: a pinned document shows in
// Pinned and a template shows in Templates, but each still names its group,
// and a group delete takes it with the others. The open document comes last.
// WHY: its delete opens another document first, and that must not be a
// document of the group that goes next.
export function groupDocumentIds(list: readonly DocumentSummary[], groupId: string, openId: string | null): string[] {
  const ids = list.filter((summary) => summary.groupId === groupId).map((summary) => summary.id)
  if (openId === null || !ids.includes(openId)) return ids
  return [...ids.filter((id) => id !== openId), openId]
}

export interface GroupDeleteDependencies {
  // The documents of the group now.
  list(): readonly DocumentSummary[]
  openRoom(): string | null
  // Sends one document to the Trash with the path of a normal delete. It
  // never rejects. A failure shows in the alert of the page, and the
  // document stays in the index.
  deleteDocument(id: string): Promise<void>
  // The undo of the last delete is no longer possible, so its hub delete can
  // go out. WHY: a group delete shows no Undo, and each document is in the
  // Trash.
  discardUndo(): void
  // Removes the group. A document that a failed delete left moves to
  // Ungrouped, so no document is lost.
  deleteGroup(groupId: string): boolean
}

export interface GroupDeleteResult {
  // The documents that left the index.
  deleted: number
  // The documents that stayed after a failed delete. They are in Ungrouped.
  failed: number
}

export async function deleteGroupWithDocuments(deps: GroupDeleteDependencies, groupId: string): Promise<GroupDeleteResult> {
  const ids = groupDocumentIds(deps.list(), groupId, deps.openRoom())
  for (const id of ids) await deps.deleteDocument(id)
  deps.discardUndo()
  const failed = groupDocumentIds(deps.list(), groupId, null).length
  deps.deleteGroup(groupId)
  return { deleted: ids.length - failed, failed }
}
