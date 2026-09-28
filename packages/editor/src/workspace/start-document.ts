import { isReservedRoomName } from "../collab/room"
import type { DocumentSummary } from "../documents/document-index"

// Unit 24B: the two rules that pick a document with no user choice. They
// live here, not inside `main.ts`, so `tests/start-document.test.ts` can
// check them with a real document list and no page.
//
// Both rules take the first row of the list, in the sidebar order
// (`listDocuments` in `../documents/document-index.ts`). Since Unit 24A that
// order puts the pinned documents first, so a pinned document opens first.
// The user chose to keep this behavior.

// The document that opens at start: the `?room=` document of the address
// when it names one, or else the first row of the list. `null` means that
// the list is empty, and `main.ts` then makes a new document.
export function startDocumentId(urlRoom: string | null, list: readonly DocumentSummary[]): string | null {
  if (urlRoom && !isReservedRoomName(urlRoom)) return urlRoom
  return list[0]?.id ?? null
}

// The document that opens after the open document `removedId` leaves the
// list: the first other row. `null` means that no other document exists.
export function nextDocumentIdAfter(removedId: string, list: readonly DocumentSummary[]): string | null {
  return list.find((entry) => entry.id !== removedId)?.id ?? null
}
