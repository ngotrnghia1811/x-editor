const DEFAULT_ROOM = "default"

// Section 2.3 of the brief: the room name comes from the `room` query
// parameter, and defaults to "default" when the parameter is absent.
export function getRoomFromUrl(location: Pick<Location, "search"> = window.location): string {
  const params = new URLSearchParams(location.search)
  const room = params.get("room")
  const trimmed = room?.trim() ?? ""
  return trimmed.length > 0 ? trimmed : DEFAULT_ROOM
}
