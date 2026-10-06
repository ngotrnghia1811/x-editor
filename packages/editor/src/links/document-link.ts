// Unit 27C, W3: the stored form of a link to another document. The user
// chose a normal Markdown link with the title as its text and an address of
// the form `x-editor://doc/<id>`, for example
// `[Meeting notes](x-editor://doc/6f1c...)`. The link goes to the id, so a
// rename of the target never breaks it. No DOM code here, so the unit tests
// run under plain Node.

export const DOCUMENT_LINK_PREFIX = "x-editor://doc/"

// WHY this id form: the editor makes every document id with
// `crypto.randomUUID()`. A room that a user named by hand in `?room=` uses
// letters, digits, "-", and "_". The hub limits a room name to 128
// characters (`packages/hub/src/room-name.ts`). A reserved name starts with
// "__" (`collab/room.ts`), and no link goes to it. Every other address of
// the scheme is not a document link, so the sanitizer of Milkdown keeps
// removing it.
const DOCUMENT_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/

export function isDocumentLinkId(id: string): boolean {
  return DOCUMENT_ID_PATTERN.test(id)
}

export function documentLinkHref(id: string): string {
  return `${DOCUMENT_LINK_PREFIX}${id}`
}

// The id of a document link, or null for any other address.
export function documentIdFromHref(href: unknown): string | null {
  if (typeof href !== "string" || !href.startsWith(DOCUMENT_LINK_PREFIX)) return null
  const id = href.slice(DOCUMENT_LINK_PREFIX.length)
  return isDocumentLinkId(id) ? id : null
}

// The message of a click on a link to a document that is not in the list.
// No action in it removes anything.
export const MISSING_DOCUMENT_MESSAGE =
  "This link goes to a document that was deleted. Open the Trash to restore it, and the link works again."
