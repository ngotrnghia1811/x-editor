import { getHostHubBridge } from "../collab/host-hub-bridge"
import type { DocumentSummary } from "../documents/document-index"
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

// Best-effort by design: section 2.5 requires deleting the index entry
// first and reaching the hub second, and offline-first (part 3 of the
// brief) requires that an unreachable hub never blocks a local action. A
// hub that is offline when this call runs keeps the room's file on disk
// until a later delete call reaches it. `main.ts`'s Phase 3 report lists
// this as a known gap, not a silent bug.
// Unit 24B: the index fields that the hub keeps with the trash item, so
// the trash can show the title of the document.
export type RoomDeleteMetadata = Pick<DocumentSummary, "title" | "titleIsExplicit" | "createdAt" | "updatedAt" | "pinned">

export function roomDeleteMetadata(snapshot: DocumentSummary): RoomDeleteMetadata {
  const { title, titleIsExplicit, createdAt, updatedAt, pinned } = snapshot
  return { title, titleIsExplicit, createdAt, updatedAt, pinned }
}

export async function deleteRoomOnHub(hubUrl: string | null, room: string, metadata?: RoomDeleteMetadata): Promise<boolean> {
  if (!hubUrl) return false

  // Round 19, L1: in the desktop app, the window's Content-Security-Policy
  // blocks a renderer `fetch` to the hub's `http:` address, so the delete
  // goes through the main process instead. `packages/desktop/src/main/
  // hub-room-delete.ts` explains why the policy stays narrow. A plain
  // browser tab has no bridge and uses `fetch` below.
  const bridge = getHostHubBridge()
  if (bridge?.deleteRoom) {
    try {
      return await bridge.deleteRoom(hubUrl, room, metadata)
    } catch (error) {
      console.error(`[x-editor] failed to delete room "${room}" on the hub: ${describeError(error)}`)
      return false
    }
  }

  const origin = httpOriginFromHubUrl(hubUrl)
  if (!origin) return false

  try {
    const response = await fetch(`${origin}/rooms/${encodeURIComponent(room)}`, {
      method: "DELETE",
      ...(metadata ? { headers: { "content-type": "application/json" }, body: JSON.stringify(metadata) } : {}),
    })
    return response.ok
  } catch (error) {
    console.error(`[x-editor] failed to delete room "${room}" on the hub: ${describeError(error)}`)
    return false
  }
}
