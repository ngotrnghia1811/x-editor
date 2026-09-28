import { describeError, isTrashId } from "@x-editor/hub"
import { hubHttpOrigin } from "./hub-room-delete"

// Unit 24B, S2: the desktop app lists and restores the hub trash from the
// MAIN process, for the same reason as the room delete
// (`./hub-room-delete.ts`): the window's Content-Security-Policy blocks a
// renderer `fetch` to the hub's `http:` address, and `http:` in
// `connect-src` lets renderer code read any HTTP address with no CORS
// check. The renderer can ask for two things only:
// - `GET /trash` on a `ws:` or `wss:` hub address, and
// - `POST /trash/<id>/restore`, where `<id>` has the shape of a hub trash
//   id.
// Node's `fetch` sends no `Origin` header, which the hub allows
// (`packages/hub/src/origin-policy.ts`, rule 1).
//
// The answer goes back to the renderer as the HTTP status and the parsed
// JSON body. The editor checks the body with one parser for this path and
// for the plain `fetch` path of a browser tab
// (`packages/editor/src/workspace/hub-trash.ts`).
//
// Deliberately independent of `electron`, like `./hub-room-delete.ts`, so
// `tests/hub-trash.test.ts` runs it under plain Node against a real hub.

const TRASH_TIMEOUT_MS = 10_000

export interface HubJsonAnswer {
  status: number
  body: unknown
}

export function buildTrashListUrl(hubUrl: unknown): string | null {
  const origin = hubHttpOrigin(hubUrl)
  return origin === null ? null : `${origin}/trash`
}

export function buildTrashRestoreUrl(hubUrl: unknown, id: unknown): string | null {
  const origin = hubHttpOrigin(hubUrl)
  if (origin === null || !isTrashId(id)) return null
  return `${origin}/trash/${id}/restore`
}

async function requestJson(endpoint: string, method: "GET" | "POST"): Promise<HubJsonAnswer | null> {
  try {
    const response = await fetch(endpoint, { method, signal: AbortSignal.timeout(TRASH_TIMEOUT_MS) })
    let body: unknown = null
    try {
      body = await response.json()
    } catch {
      // A hub older than Unit 24B answers `GET /trash` with plain text. The
      // editor reads a null body as "this hub has no trash".
    }
    return { status: response.status, body }
  } catch (error) {
    console.error(`[desktop] the hub trash request failed: ${describeError(error)}`)
    return null
  }
}

// Never throws. Resolves null for a refused request or a network failure.
export async function listTrashFromMain(hubUrl: unknown): Promise<HubJsonAnswer | null> {
  const endpoint = buildTrashListUrl(hubUrl)
  if (endpoint === null) {
    console.warn("[desktop] refused a hub trash list request with an invalid hub address.")
    return null
  }
  return requestJson(endpoint, "GET")
}

// Never throws. Resolves null for a refused request or a network failure.
export async function restoreTrashFromMain(hubUrl: unknown, id: unknown): Promise<HubJsonAnswer | null> {
  const endpoint = buildTrashRestoreUrl(hubUrl, id)
  if (endpoint === null) {
    console.warn("[desktop] refused a hub trash restore request with an invalid hub address or item id.")
    return null
  }
  return requestJson(endpoint, "POST")
}
