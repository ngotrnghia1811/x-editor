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

// Returns the `http:` or `https:` origin of a `ws:` or `wss:` hub address,
// or `null` for any other value. `hubUrl` arrives from the renderer over
// IPC, so it is checked here, in the main process, before any network
// call. Unit 24B: the trash calls (`./hub-trash.ts`) use it too.
export function hubHttpOrigin(hubUrl: unknown): string | null {
  if (typeof hubUrl !== "string") return null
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
  return url.origin
}

// Returns the `http:` or `https:` URL of the delete endpoint, or `null` when
// the request must not run. `hubUrl` and `room` arrive from the renderer
// over IPC, so both are checked here, in the main process, before any
// network call.
export function buildRoomDeleteUrl(hubUrl: unknown, room: unknown): string | null {
  if (typeof room !== "string") return null
  const origin = hubHttpOrigin(hubUrl)
  if (origin === null) return null
  // The hub's own rule: not empty, at most 128 characters, no path
  // separator (`packages/hub/src/room-name.ts`).
  if (!validateRoomName(room).valid) return null
  // WHY refuse `__` names: they are reserved for the editor's own data,
  // for example the `__index` document list (`packages/editor/src/collab/
  // room.ts`). No editor action deletes one, so a request for one did not
  // come from the delete button.
  if (room.startsWith("__")) return null
  return `${origin}/rooms/${encodeURIComponent(room)}`
}

// Unit 25A: the longest state vector text that the main process passes on.
// The hub itself reads at most 4 MiB of body (1 MiB before Unit 34D).
const MAX_STATE_VECTOR_TEXT_LENGTH = 900 * 1024
// Unit 34D: the longest snapshot text (`seenSnapshot`, the state vector and
// the delete set of the document) that the main process passes on. The
// editor sends no snapshot above the same limit (`packages/editor/src/
// workspace/hub-delete-queue.ts`). The hub reads at most 4 MiB of body.
export const MAX_SNAPSHOT_TEXT_LENGTH = 3 * 1024 * 1024
const BASE64_PATTERN = /^[A-Za-z0-9+/]*={0,2}$/
// Unit 34D: the 9 names of `COLOR_NAMES` (`packages/editor/src/markdown/
// color-logic.ts`). The hub checks the tag again (`packages/hub/src/trash.ts`).
const COLOR_TAGS: readonly string[] = ["gray", "brown", "orange", "yellow", "green", "blue", "purple", "pink", "red"]
// Unit 27C: the same limit as the editor and the hub.
const MAX_FORMER_IDS = 20
// Unit 27D: the same shapes as the editor (`packages/editor/src/documents/
// index-fields.ts`) and the hub.
const GROUP_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/
const DAILY_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/

// Unit 24B: the index fields that the hub keeps with a trash item. They
// arrive from the renderer, so only these fields, with these types, go on
// to the hub. Returns null for a value that is not an object.
// Unit 25A: plus `seenStateVector`, the base64 state vector of the document
// that a queued delete names, and `copiedTo`, the new room of an undo
// (`packages/hub/src/server.ts`). Unit 27C: plus `formerIds`. Unit 27D: plus
// `groupId`, `template`, and `dailyDate`. Unit 34D: plus `colorTag` and
// `seenSnapshot`.
export function roomDeleteBody(metadata: unknown): string | null {
  if (typeof metadata !== "object" || metadata === null) return null
  const record = metadata as Record<string, unknown>
  const number = (value: unknown): number | null => (typeof value === "number" && Number.isFinite(value) ? value : null)
  const vector = record["seenStateVector"]
  const seenStateVector = typeof vector === "string" && vector.length <= MAX_STATE_VECTOR_TEXT_LENGTH && BASE64_PATTERN.test(vector) ? vector : null
  // Unit 34D: a snapshot over the limit is left out, and the hub then keeps
  // the rule of the state vector.
  const snapshot = record["seenSnapshot"]
  const seenSnapshot = typeof snapshot === "string" && snapshot.length > 0 && snapshot.length <= MAX_SNAPSHOT_TEXT_LENGTH && BASE64_PATTERN.test(snapshot) ? snapshot : null
  const colorTag = record["colorTag"]
  const copy = record["copiedTo"]
  const copiedTo = typeof copy === "string" && validateRoomName(copy).valid && !copy.startsWith("__") ? copy : null
  // Unit 27C, W3: the former ids of the document, for the links to them.
  // The hub checks them again (`packages/hub/src/trash.ts`).
  const rawFormerIds = record["formerIds"]
  const formerIds = Array.isArray(rawFormerIds)
    ? rawFormerIds.filter((id): id is string => typeof id === "string" && validateRoomName(id).valid && !id.startsWith("__")).slice(-MAX_FORMER_IDS)
    : []
  const groupId = record["groupId"]
  const dailyDate = record["dailyDate"]
  return JSON.stringify({
    title: typeof record["title"] === "string" ? record["title"].slice(0, 1000) : null,
    titleIsExplicit: record["titleIsExplicit"] === true,
    createdAt: number(record["createdAt"]),
    updatedAt: number(record["updatedAt"]),
    pinned: record["pinned"] === true,
    ...(formerIds.length === 0 ? {} : { formerIds }),
    // Unit 27D, W2: the group, the template mark, and the daily date. The hub
    // checks them again (`packages/hub/src/trash.ts`).
    ...(typeof groupId === "string" && GROUP_ID_PATTERN.test(groupId) ? { groupId } : {}),
    ...(record["template"] === true ? { template: true } : {}),
    ...(typeof dailyDate === "string" && DAILY_DATE_PATTERN.test(dailyDate) ? { dailyDate } : {}),
    // Unit 34D, Q-A 9.7: the color tag, so a restore from the Trash keeps it.
    ...(typeof colorTag === "string" && COLOR_TAGS.includes(colorTag) ? { colorTag } : {}),
    ...(seenStateVector === null ? {} : { seenStateVector }),
    ...(seenSnapshot === null ? {} : { seenSnapshot }),
    ...(copiedTo === null ? {} : { copiedTo }),
  })
}

// Unit 25A: the answer of the hub to a delete. The renderer decides from the
// status whether the delete stays in its queue (`packages/editor/src/
// workspace/hub-delete-queue.ts`).
export interface HubStatusAnswer {
  status: number
}

// Never throws: resolves to the HTTP status of the hub, or `null` for a
// refused request, a network failure, or a timeout. A failure is logged
// with `describeError`, never the raw error object.
export async function deleteRoomFromMain(hubUrl: unknown, room: unknown, metadata?: unknown): Promise<HubStatusAnswer | null> {
  const endpoint = buildRoomDeleteUrl(hubUrl, room)
  if (endpoint === null) {
    console.warn("[desktop] refused a hub room delete request with an invalid hub address or room name.")
    return null
  }
  // Unit 24B: the title and the other index fields go to the hub trash.
  const body = roomDeleteBody(metadata)
  try {
    const response = await fetch(endpoint, {
      method: "DELETE",
      signal: AbortSignal.timeout(DELETE_TIMEOUT_MS),
      ...(body === null ? {} : { headers: { "content-type": "application/json" }, body }),
    })
    return { status: response.status }
  } catch (error) {
    console.error(`[desktop] failed to delete room ${JSON.stringify(room)} on the hub: ${describeError(error)}`)
    return null
  }
}
