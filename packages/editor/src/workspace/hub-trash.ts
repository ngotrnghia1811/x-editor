import { getHostHubBridge } from "../collab/host-hub-bridge"
import { isReservedRoomName } from "../collab/room"
import { UNTITLED } from "../documents/derive-title"
import { isColorTag, isDailyDate, isGroupId, withFormerId, type DocumentSummary } from "../documents/document-index"
import { describeError } from "./describe-error"
import { httpOriginFromHubUrl } from "./hub-http"

// Unit 24B, S2: the hub trash as the editor sees it. The hub keeps a
// deleted document for 30 days (`packages/hub/src/trash.ts`). This module
// asks the hub for the list and for a restore, and checks every answer,
// because the answer comes from the network.
//
// Two paths reach the hub, the same two as the room delete
// (`./hub-http.ts`):
// - The desktop app asks its main process through the host bridge, because
//   the window's Content-Security-Policy blocks a renderer `fetch` to the
//   hub (`packages/desktop/src/main/hub-trash.ts`).
// - A browser tab uses `fetch`. The hub serves the trash only to an origin
//   that its origin policy allows, the same rule as the delete.
// Both paths give an HTTP status and a JSON body, so one parser checks both.

export interface HubAnswer {
  status: number
  body: unknown
}

export interface TrashListItem {
  id: string
  title: string
  deletedAt: number
  purgeAt: number
}

export interface TrashList {
  retentionDays: number
  items: TrashListItem[]
}

// A restored item: the new room that the hub made, the index fields for
// the new index entry, and the Yjs state for the local copy.
export interface RestoredTrashItem {
  room: string
  snapshot: DocumentSummary
  state: Uint8Array
}

export type TrashResult<T> = { ok: true; value: T } | { ok: false; message: string }

export const NO_HUB_MESSAGE = "Connect to a hub to see the trash. The hub keeps a deleted document for 30 days."
const NO_ANSWER_MESSAGE = "The hub did not answer. Check the connection and try again."
const REFUSED_MESSAGE = "The hub refused the request from this page."
const NO_TRASH_MESSAGE = "This hub has no trash. Update x-editor on the hub machine to use the trash."
const MISSING_ITEM_MESSAGE = "This document is not in the trash any more. It was restored or removed already."

// The hub's own room rule (`packages/hub/src/room-name.ts`), plus the
// editor's rule for reserved names (`../collab/room.ts`).
function isDocumentRoom(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && value.length <= 128 && !/[/\\]/.test(value) && !isReservedRoomName(value)
}

function finiteNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null
}

function titleOf(value: unknown): string {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : UNTITLED
}

function hubError(body: unknown): string | null {
  if (typeof body !== "object" || body === null) return null
  const error = (body as Record<string, unknown>)["error"]
  return typeof error === "string" && error.length > 0 ? error : null
}

// Unit 27B: the version history (`./hub-versions.ts`) shares the next three
// helpers.
export function failedAnswer(answer: HubAnswer | null, action: string): string {
  if (answer === null) return NO_ANSWER_MESSAGE
  if (answer.status === 403) return REFUSED_MESSAGE
  return `The hub could not ${action} (status ${answer.status}). ${hubError(answer.body) ?? ""}`.trim()
}

export function decodeBase64(text: unknown): Uint8Array | null {
  if (typeof text !== "string") return null
  try {
    const binary = atob(text)
    const bytes = new Uint8Array(binary.length)
    for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index)
    return bytes
  } catch {
    return null
  }
}

export function parseTrashListAnswer(answer: HubAnswer | null): TrashResult<TrashList> {
  if (answer === null || answer.status !== 200) {
    // A hub older than Unit 24B answers `GET /trash` with its plain-text
    // greeting and status 200. That case falls to the check below.
    return { ok: false, message: failedAnswer(answer, "read the trash") }
  }
  const body = answer.body
  const rawItems = typeof body === "object" && body !== null ? (body as Record<string, unknown>)["items"] : undefined
  if (!Array.isArray(rawItems)) return { ok: false, message: NO_TRASH_MESSAGE }
  const items: TrashListItem[] = []
  for (const raw of rawItems) {
    if (typeof raw !== "object" || raw === null) continue
    const record = raw as Record<string, unknown>
    const id = record["id"]
    const deletedAt = finiteNumber(record["deletedAt"])
    const purgeAt = finiteNumber(record["purgeAt"])
    if (typeof id !== "string" || id.length === 0 || deletedAt === null || purgeAt === null) continue
    items.push({ id, title: titleOf(record["title"]), deletedAt, purgeAt })
  }
  const retentionDays = finiteNumber((body as Record<string, unknown>)["retentionDays"]) ?? 30
  return { ok: true, value: { retentionDays, items } }
}

export function parseRestoreAnswer(answer: HubAnswer | null): TrashResult<RestoredTrashItem> {
  if (answer !== null && answer.status === 404) return { ok: false, message: MISSING_ITEM_MESSAGE }
  if (answer === null || answer.status !== 200) return { ok: false, message: failedAnswer(answer, "restore the document") }
  const body = answer.body
  if (typeof body !== "object" || body === null) return { ok: false, message: NO_TRASH_MESSAGE }
  const record = body as Record<string, unknown>
  const room = record["room"]
  const state = decodeBase64(record["state"])
  if (!isDocumentRoom(room) || state === null) {
    return { ok: false, message: "The hub sent a restore answer that the editor cannot read." }
  }
  const deletedAt = finiteNumber(record["deletedAt"]) ?? 0
  // WHY the delete time as a fallback: an item from an older editor has no
  // times, and the delete time is the newest time the document had.
  const updatedAt = finiteNumber(record["updatedAt"]) ?? deletedAt
  const snapshot: DocumentSummary = {
    id: room,
    title: titleOf(record["title"]),
    titleIsExplicit: record["titleIsExplicit"] === true,
    createdAt: finiteNumber(record["createdAt"]) ?? updatedAt,
    updatedAt,
    pinned: record["pinned"] === true,
    // Unit 27D, W2: the group, the template mark, and the daily date. A hub
    // older than Unit 27D sends none, and the document comes back with no
    // group. The index keeps the group only when it still exists.
    ...(isGroupId(record["groupId"]) ? { groupId: record["groupId"] } : {}),
    ...(record["template"] === true ? { template: true } : {}),
    ...(isDailyDate(record["dailyDate"]) ? { dailyDate: record["dailyDate"] } : {}),
    // Unit 34D, Q-A 9.7: the color tag. A hub older than Unit 34D sends
    // none, and an unknown name reads as no tag.
    ...(isColorTag(record["colorTag"]) ? { colorTag: record["colorTag"] } : {}),
  }
  // Unit 27C, W3: the old room and the earlier ids become former ids of the
  // new entry, so a link to any of them opens the restored document. A hub
  // older than Unit 27C sends neither, and the old links then show as
  // broken.
  const formerIds = Array.isArray(record["formerIds"]) ? record["formerIds"].filter((id): id is string => isDocumentRoom(id) && id !== room) : []
  const formerRoom = record["formerRoom"]
  const withEarlier: DocumentSummary = formerIds.length > 0 ? { ...snapshot, formerIds } : snapshot
  return {
    ok: true,
    value: {
      room,
      state,
      snapshot: isDocumentRoom(formerRoom) && formerRoom !== room ? withFormerId(withEarlier, formerRoom) : withEarlier,
    },
  }
}

async function fetchAnswer(url: string, method: "GET" | "POST"): Promise<HubAnswer | null> {
  try {
    const response = await fetch(url, { method })
    const body: unknown = await response.json().catch(() => null)
    return { status: response.status, body }
  } catch (error) {
    console.error(`[x-editor] the hub trash request failed: ${describeError(error)}`)
    return null
  }
}

// The bridge answers with an object from another process. A value of any
// other shape counts as no answer.
export function asAnswer(value: unknown): HubAnswer | null {
  if (typeof value !== "object" || value === null) return null
  const status = (value as Record<string, unknown>)["status"]
  return typeof status === "number" ? { status, body: (value as Record<string, unknown>)["body"] } : null
}

// Never rejects.
export async function listTrashOnHub(hubUrl: string | null): Promise<TrashResult<TrashList>> {
  if (!hubUrl) return { ok: false, message: NO_HUB_MESSAGE }
  const bridge = getHostHubBridge()
  if (bridge?.listTrash) {
    try {
      return parseTrashListAnswer(asAnswer(await bridge.listTrash(hubUrl)))
    } catch (error) {
      console.error(`[x-editor] the hub trash list failed: ${describeError(error)}`)
      return { ok: false, message: NO_ANSWER_MESSAGE }
    }
  }
  const origin = httpOriginFromHubUrl(hubUrl)
  if (!origin) return { ok: false, message: NO_HUB_MESSAGE }
  return parseTrashListAnswer(await fetchAnswer(`${origin}/trash`, "GET"))
}

// Never rejects.
export async function restoreTrashOnHub(hubUrl: string | null, id: string): Promise<TrashResult<RestoredTrashItem>> {
  if (!hubUrl) return { ok: false, message: NO_HUB_MESSAGE }
  const bridge = getHostHubBridge()
  if (bridge?.restoreTrash) {
    try {
      return parseRestoreAnswer(asAnswer(await bridge.restoreTrash(hubUrl, id)))
    } catch (error) {
      console.error(`[x-editor] the hub trash restore failed: ${describeError(error)}`)
      return { ok: false, message: NO_ANSWER_MESSAGE }
    }
  }
  const origin = httpOriginFromHubUrl(hubUrl)
  if (!origin) return { ok: false, message: NO_HUB_MESSAGE }
  return parseRestoreAnswer(await fetchAnswer(`${origin}/trash/${encodeURIComponent(id)}/restore`, "POST"))
}
