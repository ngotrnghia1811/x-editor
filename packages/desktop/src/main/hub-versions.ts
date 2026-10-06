import { describeError, isVersionId, isVersionRoom } from "@x-editor/hub"
import { hubHttpOrigin } from "./hub-room-delete"
import type { HubJsonAnswer } from "./hub-trash"

// Unit 27B, S4: the desktop app reads and saves the version history of the
// hub from the MAIN process, for the same reason as the trash
// (`./hub-trash.ts`): the window's Content-Security-Policy blocks a renderer
// `fetch` to the hub's `http:` address. The renderer can ask for three
// things only, each on a `ws:` or `wss:` hub address and a room name that
// passes the hub's own version rule (`isVersionRoom`):
// - `GET /versions/<room>`, the list,
// - `GET /versions/<room>/<id>`, one version, where `<id>` has the shape of
//   a hub version id,
// - `POST /versions/<room>`, the save before a restore.
// Node's `fetch` sends no `Origin` header, which the hub allows
// (`packages/hub/src/origin-policy.ts`, rule 1).
//
// Deliberately independent of `electron`, like `./hub-trash.ts`, so
// `tests/hub-versions.test.ts` runs it under plain Node against a real hub.

// WHY longer than the trash: one version of a long document carries its
// whole state, about 2 MB in base64 for 10,000 lines.
const VERSIONS_TIMEOUT_MS = 20_000

export function buildVersionListUrl(hubUrl: unknown, room: unknown): string | null {
  const origin = hubHttpOrigin(hubUrl)
  if (origin === null || !isVersionRoom(room)) return null
  return `${origin}/versions/${encodeURIComponent(room)}`
}

export function buildVersionReadUrl(hubUrl: unknown, room: unknown, id: unknown): string | null {
  const list = buildVersionListUrl(hubUrl, room)
  if (list === null || !isVersionId(id)) return null
  return `${list}/${id}`
}

async function requestJson(endpoint: string, method: "GET" | "POST"): Promise<HubJsonAnswer | null> {
  try {
    const response = await fetch(endpoint, { method, signal: AbortSignal.timeout(VERSIONS_TIMEOUT_MS) })
    let body: unknown = null
    try {
      body = await response.json()
    } catch {
      // A hub older than Unit 27B answers with plain text. The editor reads
      // a null body as "this hub has no version history".
    }
    return { status: response.status, body }
  } catch (error) {
    console.error(`[desktop] the hub version request failed: ${describeError(error)}`)
    return null
  }
}

// Never throws. Resolves null for a refused request or a network failure.
export async function listVersionsFromMain(hubUrl: unknown, room: unknown): Promise<HubJsonAnswer | null> {
  const endpoint = buildVersionListUrl(hubUrl, room)
  if (endpoint === null) {
    console.warn("[desktop] refused a hub version list request with an invalid hub address or room name.")
    return null
  }
  return requestJson(endpoint, "GET")
}

// Never throws. Resolves null for a refused request or a network failure.
export async function readVersionFromMain(hubUrl: unknown, room: unknown, id: unknown): Promise<HubJsonAnswer | null> {
  const endpoint = buildVersionReadUrl(hubUrl, room, id)
  if (endpoint === null) {
    console.warn("[desktop] refused a hub version read request with an invalid hub address, room name, or version id.")
    return null
  }
  return requestJson(endpoint, "GET")
}

// Never throws. Resolves null for a refused request or a network failure.
export async function saveVersionFromMain(hubUrl: unknown, room: unknown): Promise<HubJsonAnswer | null> {
  const endpoint = buildVersionListUrl(hubUrl, room)
  if (endpoint === null) {
    console.warn("[desktop] refused a hub version save request with an invalid hub address or room name.")
    return null
  }
  return requestJson(endpoint, "POST")
}
