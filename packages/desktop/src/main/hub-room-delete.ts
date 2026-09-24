import { describeError, validateRoomName } from "@x-editor/hub"

// Round 19, L1: the desktop app deletes a hub room from the MAIN process.
//
// WHY not a renderer `fetch`, measured on Electron 44.4.3 (the round 19
// report quotes the probe):
// - The window's Content-Security-Policy (`create-window.ts`,
//   `connect-src 'self' ws: wss:`) blocks a renderer `fetch` to the hub's
//   `http:` address, so a desktop delete never reached the hub.
// - With `http:` allowed for the probe, the `file://` page sent the
//   `DELETE` with no `Origin` header and no CORS preflight, and the page
//   read a response that carried no `Access-Control-Allow-Origin` header.
//   So `http:` in `connect-src` lets renderer code read any HTTP address
//   the machine can reach, with no CORS check at all.
// This module keeps `connect-src` narrow instead. The renderer can ask for
// one thing only: `DELETE /rooms/<room>` on a `ws:` or `wss:` hub address.
// Node's `fetch` sends no `Origin` header, which the hub allows
// (`packages/hub/src/origin-policy.ts`, rule 1), the same result the
// renderer probe measured.
//
// Deliberately independent of `electron`, like `in-process-hub.ts`, so
// `tests/hub-room-delete.test.ts` runs it under plain Node against a real
// hub.

// Long enough for a LAN hub, short enough that an unreachable address
// does not hold an IPC call open for the operating system's TCP timeout.
const DELETE_TIMEOUT_MS = 10_000

// Returns the `http:` or `https:` URL of the delete endpoint, or `null` when
// the request must not run. `hubUrl` and `room` arrive from the renderer
// over IPC, so both are checked here, in the main process, before any
// network call.
export function buildRoomDeleteUrl(hubUrl: unknown, room: unknown): string | null {
  if (typeof hubUrl !== "string" || typeof room !== "string") return null
  let url: URL
  try {
    url = new URL(hubUrl)
  } catch {
    return null
  }
  if (url.protocol === "ws:") url.protocol = "http:"
  else if (url.protocol === "wss:") url.protocol = "https:"
  else return null
  if (url.username !== "" || url.password !== "") return null
  // The hub's own rule: not empty, at most 128 characters, no path
  // separator (`packages/hub/src/room-name.ts`).
  if (!validateRoomName(room).valid) return null
  // WHY refuse `__` names: they are reserved for the editor's own data,
  // for example the `__index` document list (`packages/editor/src/collab/
  // room.ts`). No editor action deletes one, so a request for one did not
  // come from the delete button.
  if (room.startsWith("__")) return null
  return `${url.origin}/rooms/${encodeURIComponent(room)}`
}

// Never throws: returns `true` when the hub answered with a 2xx status, and
// `false` for a refused request, a network failure, or a timeout. A
// failure is logged with `describeError`, never the raw error object.
export async function deleteRoomFromMain(hubUrl: unknown, room: unknown): Promise<boolean> {
  const endpoint = buildRoomDeleteUrl(hubUrl, room)
  if (endpoint === null) {
    console.warn("[desktop] refused a hub room delete request with an invalid hub address or room name.")
    return false
  }
  try {
    const response = await fetch(endpoint, { method: "DELETE", signal: AbortSignal.timeout(DELETE_TIMEOUT_MS) })
    return response.ok
  } catch (error) {
    console.error(`[desktop] failed to delete room ${JSON.stringify(room)} on the hub: ${describeError(error)}`)
    return false
  }
}
