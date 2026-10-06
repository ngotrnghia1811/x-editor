import { isReservedRoomName } from "../collab/room"
import type { DocumentSummary } from "../documents/document-index"

// Unit 24B: the two rules that pick a document with no user choice. They
// live here, not inside `main.ts`, so `tests/start-document.test.ts` can
// check them with a real document list and no page.
//
// The list comes in the order of `listDocuments` in
// `../documents/document-index.ts`: the pinned documents first, then the
// rest, each part newest first. Since Unit 24A a pinned document opens
// first. The user chose to keep this behavior.
//
// Unit 27D, W2: the rules with groups and templates. The group sections of
// the sidebar do not change the order, because a group can be collapsed and
// the newest document is the one that the user most likely wants. The
// order of the choice:
// 1. the newest pinned document,
// 2. the newest document that is not a template, in any group or none,
// 3. the newest template, when only templates exist.
// After a delete of the open document, one step comes between 1 and 2:
// the newest other document of the same section (the same group, the "no
// group" list, or Templates), so the user stays where the delete happened. WHY
// a template comes last: a template is a pattern for new documents, not a
// document that the user works in.

function preferred(list: readonly DocumentSummary[], sameGroupAs?: DocumentSummary): DocumentSummary | undefined {
  const pinned = list.find((entry) => entry.pinned)
  if (pinned) return pinned
  if (sameGroupAs) {
    // A template sits in the Templates section, whatever its group.
    const sameGroup =
      sameGroupAs.template === true
        ? list.find((entry) => entry.template === true)
        : list.find((entry) => entry.template !== true && entry.groupId === sameGroupAs.groupId)
    if (sameGroup) return sameGroup
  }
  return list.find((entry) => entry.template !== true) ?? list[0]
}

// The document that opens at start: the `?room=` document of the address
// when it names one, or else the rule above. `null` means that the list is
// empty, and `main.ts` then makes a new document.
export function startDocumentId(urlRoom: string | null, list: readonly DocumentSummary[]): string | null {
  if (urlRoom && !isReservedRoomName(urlRoom)) return urlRoom
  return preferred(list)?.id ?? null
}

// The document that opens after the open document `removedId` leaves the
// list. `removed` is the entry of that document before the delete, when the
// caller still has it. `null` means that no other document exists.
export function nextDocumentIdAfter(removedId: string, list: readonly DocumentSummary[], removed?: DocumentSummary | null): string | null {
  return preferred(
    list.filter((entry) => entry.id !== removedId),
    removed ?? undefined,
  )?.id ?? null
}
