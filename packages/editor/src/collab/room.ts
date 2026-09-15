const DEFAULT_ROOM = "default"

// The reserved catalog room. Section 2.2 of the brief: it holds the
// multi-document index as its own Yjs document, in its own room, so the
// index syncs over the exact same WebSocket and IndexedDB paths a regular
// document uses, with no new transport.
export const INDEX_ROOM_NAME = "__index"

// Section 2.2: "Any room name starting with two underscores is reserved."
// `crypto.randomUUID()` (the only way `document-index.ts` mints a document
// id) can never collide with this prefix, so the check only ever turns
// away a name a user typed by hand into the `?room=` URL parameter.
export function isReservedRoomName(name: string): boolean {
  return name.startsWith("__")
}

export function assertNotReservedRoomName(name: string): void {
  if (isReservedRoomName(name)) {
    throw new Error(`"${name}" is a reserved room name and cannot be used for a document.`)
  }
}

// Reads the raw `room` query parameter with no default substitution, so a
// caller can tell "the URL named no document" apart from "the URL named
// the document called default". `getRoomFromUrl` below is the older,
// defaulting variant `main.ts` used before multi-document support existed,
// kept for any caller that just wants a usable room name unconditionally.
export function getRoomParamFromUrl(location: Pick<Location, "search"> = window.location): string | null {
  const params = new URLSearchParams(location.search)
  const trimmed = params.get("room")?.trim() ?? ""
  return trimmed.length > 0 ? trimmed : null
}

// Section 2.3 of the brief: the room name comes from the `room` query
// parameter, and defaults to "default" when the parameter is absent.
export function getRoomFromUrl(location: Pick<Location, "search"> = window.location): string {
  return getRoomParamFromUrl(location) ?? DEFAULT_ROOM
}

// Builds the current page URL with its `room` parameter set to `room`,
// every other parameter (for example `?diagnostics=1`) left untouched.
// `document-session` switching uses this with `history.pushState` and
// `history.replaceState`, so the address bar always names the open
// document and the browser Back button can return to the one before it.
export function urlWithRoom(room: string, location: Pick<Location, "href"> = window.location): string {
  const url = new URL(location.href)
  url.searchParams.set("room", room)
  return url.toString()
}
