import { getHostHubBridge } from "../collab/host-hub-bridge"
import { isColorTag, type DocumentSummary } from "../documents/document-index"
import { describeError } from "./describe-error"

// Section 2.5 of the brief chose an HTTP endpoint over a control message
// for hub-side room deletion (`packages/hub/src/server.ts` explains the
// choice in full). This module derives that endpoint's plain HTTP origin
// from the same `ws://`/`wss://` address already configured for the
// WebSocket connection, so deleting a document needs no separate address
// to configure.
export function httpOriginFromHubUrl(hubUrl: string): string | null {
  let url: URL
  try {
    url = new URL(hubUrl)
  } catch {
    return null
  }
  if (url.protocol === "ws:") url.protocol = "http:"
  else if (url.protocol === "wss:") url.protocol = "https:"
  else return null
  return url.origin
}

// Unit 24B: the index fields that the hub keeps with the trash item, so
// the trash can show the title of the document.
// Unit 27C, W3: plus the former ids, so a restore from the trash keeps the
// links to the old ids working.
// Unit 27D, W2: plus the group, the template mark, and the daily date, so a
// restore puts the document back where it was.
// Unit 34D, Q-A 9.7: plus the color tag, so a restore from the Trash keeps
// it, as the undo of a delete does.
export type RoomDeleteMetadata = Pick<DocumentSummary, "title" | "titleIsExplicit" | "createdAt" | "updatedAt" | "pinned" | "formerIds" | "groupId" | "template" | "dailyDate" | "colorTag">

export function roomDeleteMetadata(snapshot: DocumentSummary): RoomDeleteMetadata {
  const { title, titleIsExplicit, createdAt, updatedAt, pinned, formerIds, groupId, template, dailyDate, colorTag } = snapshot
  return {
    title,
    titleIsExplicit,
    createdAt,
    updatedAt,
    pinned,
    ...(formerIds && formerIds.length > 0 ? { formerIds } : {}),
    ...(groupId ? { groupId } : {}),
    ...(template === true ? { template: true } : {}),
    ...(dailyDate ? { dailyDate } : {}),
    ...(isColorTag(colorTag) ? { colorTag } : {}),
  }
}

// Unit 25A: the body of a delete. `seenStateVector` is the base64 state
// vector of the document as this machine knew it at the delete. The hub
// keeps the room when it holds a change that this vector does not cover
// (`packages/hub/src/server.ts`).
// `copiedTo` names the new room of an undo: the hub then drops the old room
// with no trash item, once the new room holds every item of it.
// Unit 34D: `seenSnapshot` is the base64 Yjs snapshot of the same state (the
// state vector and the delete set). A hub of Unit 34D also keeps the room
// when it holds a removal of text that this machine did not see. The body
// keeps `seenStateVector` for a hub older than Unit 34D.
export interface RoomDeleteBody extends RoomDeleteMetadata {
  seenStateVector?: string
  seenSnapshot?: string
  copiedTo?: string
}

// Unit 25A: the HTTP status of the hub, or null when the request did not
// reach the hub (no hub address, a network failure, a timeout).
export type HubDeleteAnswer = { status: number } | null

// The bridge answers with an object from another process. A value of any
// other shape counts as no answer.
function asStatusAnswer(value: unknown): HubDeleteAnswer {
  if (typeof value !== "object" || value === null) return null
  const status = (value as Record<string, unknown>)["status"]
  return typeof status === "number" ? { status } : null
}

// Never rejects. Unit 25A: `workspace/hub-delete-queue.ts` is the only
// caller. It keeps a delete that did not reach the hub and sends it again
// when the hub is back, so an unreachable hub never blocks a local delete.
export async function deleteRoomOnHub(hubUrl: string | null, room: string, body?: RoomDeleteBody): Promise<HubDeleteAnswer> {
  if (!hubUrl) return null

  // Round 19, L1: in the desktop app, the window's Content-Security-Policy
  // blocks a renderer `fetch` to the hub's `http:` address, so the delete
  // goes through the main process instead. `packages/desktop/src/main/
  // hub-room-delete.ts` explains why the policy stays narrow. A plain
  // browser tab has no bridge and uses `fetch` below.
  const bridge = getHostHubBridge()
  if (bridge?.deleteRoom) {
    try {
      return asStatusAnswer(await bridge.deleteRoom(hubUrl, room, body))
    } catch (error) {
      console.error(`[x-editor] failed to delete room "${room}" on the hub: ${describeError(error)}`)
      return null
    }
  }

  const origin = httpOriginFromHubUrl(hubUrl)
  if (!origin) return null

  try {
    const response = await fetch(`${origin}/rooms/${encodeURIComponent(room)}`, {
      method: "DELETE",
      ...(body ? { headers: { "content-type": "application/json" }, body: JSON.stringify(body) } : {}),
    })
    return { status: response.status }
  } catch (error) {
    console.error(`[x-editor] failed to delete room "${room}" on the hub: ${describeError(error)}`)
    return null
  }
}
