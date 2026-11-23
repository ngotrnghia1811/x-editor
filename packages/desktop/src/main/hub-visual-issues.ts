import { describeError, isVisualIssueId, VISUAL_ISSUE_BODY_LIMIT, VISUAL_ISSUE_PICTURE_LIMIT } from "@x-editor/hub"
import { hubHttpOrigin } from "./hub-room-delete"
import type { HubJsonAnswer } from "./hub-trash"

// Unit 34E, Q-A 10.4: the desktop app sends, lists, reads, and resolves the
// visual issue reports of the hub from the MAIN process, for the same
// reason as the trash (`./hub-trash.ts`): the window's
// Content-Security-Policy blocks a renderer `fetch` to the hub's `http:`
// address. The renderer can ask for four things only, each on a `ws:` or
// `wss:` hub address:
// - `GET /visual-issues[?status=open|resolved]`, the list,
// - `GET /visual-issues/<id>/picture.png`, a picture, where `<id>` has the
//   shape of a report id. The answer body is `{ dataUrl }`, because the
//   page shows it as an `img` with a data address (`img-src data:`),
// - `POST /visual-issues`, a new report,
// - `POST /visual-issues/<id>/resolve`, with a note.
// Node's `fetch` sends no `Origin` header, which the hub allows
// (`packages/hub/src/origin-policy.ts`, rule 1).
//
// WHY a size cap here: the page sends a PNG data address of up to 4 MB, so
// the IPC call carries about 5.6 MB of text. `MAX_SEND_BYTES` is the hub's
// own body limit. A larger body gets 413 here, with no network call.
//
// Deliberately independent of `electron`, like `./hub-trash.ts`, so
// `tests/hub-visual-issues.test.ts` runs it under plain Node against a real
// hub.

// Long enough for a 4 MB picture over a slow Wi-Fi, short enough that an
// unreachable address does not hold the IPC call open.
const SEND_TIMEOUT_MS = 30_000
const READ_TIMEOUT_MS = 20_000
export const MAX_SEND_BYTES = VISUAL_ISSUE_BODY_LIMIT
// The hub never stores a picture over its limit, so a read over the cap
// comes from a hub that is not ours. The main process refuses it.
export const MAX_PICTURE_BYTES = VISUAL_ISSUE_PICTURE_LIMIT

export function buildVisualIssueListUrl(hubUrl: unknown, status: unknown): string | null {
  const origin = hubHttpOrigin(hubUrl)
  if (origin === null) return null
  if (status === null || status === undefined) return `${origin}/visual-issues`
  if (status !== "open" && status !== "resolved") return null
  return `${origin}/visual-issues?status=${status}`
}

export function buildVisualIssuePictureUrl(hubUrl: unknown, id: unknown): string | null {
  const origin = hubHttpOrigin(hubUrl)
  if (origin === null || typeof id !== "string" || !isVisualIssueId(id)) return null
  return `${origin}/visual-issues/${id}/picture.png`
}

export function buildVisualIssueResolveUrl(hubUrl: unknown, id: unknown): string | null {
  const origin = hubHttpOrigin(hubUrl)
  if (origin === null || typeof id !== "string" || !isVisualIssueId(id)) return null
  return `${origin}/visual-issues/${id}/resolve`
}

export function buildVisualIssueSendUrl(hubUrl: unknown): string | null {
  const origin = hubHttpOrigin(hubUrl)
  return origin === null ? null : `${origin}/visual-issues`
}

async function parseJson(response: Response): Promise<unknown> {
  try {
    return await response.json()
  } catch {
    // A hub older than Unit 34E answers with plain text. The editor reads a
    // null body as "this hub has no reports".
    return null
  }
}

async function requestJson(endpoint: string, init: RequestInit, timeoutMs: number): Promise<HubJsonAnswer | null> {
  try {
    const response = await fetch(endpoint, { ...init, signal: AbortSignal.timeout(timeoutMs) })
    return { status: response.status, body: await parseJson(response) }
  } catch (error) {
    console.error(`[desktop] the hub visual issue request failed: ${describeError(error)}`)
    return null
  }
}

// Never throws. Resolves null for a refused request or a network failure.
export async function listVisualIssuesFromMain(hubUrl: unknown, status: unknown): Promise<HubJsonAnswer | null> {
  const endpoint = buildVisualIssueListUrl(hubUrl, status)
  if (endpoint === null) {
    console.warn("[desktop] refused a hub visual issue list request with an invalid hub address or status.")
    return null
  }
  return requestJson(endpoint, { method: "GET" }, READ_TIMEOUT_MS)
}

// Never throws. Resolves null for a refused request or a network failure.
// A body over `MAX_SEND_BYTES` gets a local 413.
export async function sendVisualIssueFromMain(hubUrl: unknown, report: unknown): Promise<HubJsonAnswer | null> {
  const endpoint = buildVisualIssueSendUrl(hubUrl)
  if (endpoint === null || typeof report !== "object" || report === null || Array.isArray(report)) {
    console.warn("[desktop] refused a hub visual issue send request with an invalid hub address or body.")
    return null
  }
  const body = JSON.stringify(report)
  if (Buffer.byteLength(body, "utf-8") > MAX_SEND_BYTES) {
    return { status: 413, body: { error: "The picture is larger than 4 MB. Select a smaller area." } }
  }
  return requestJson(endpoint, { method: "POST", headers: { "content-type": "application/json" }, body }, SEND_TIMEOUT_MS)
}

// Never throws. Resolves null for a refused request or a network failure.
export async function resolveVisualIssueFromMain(hubUrl: unknown, id: unknown, note: unknown): Promise<HubJsonAnswer | null> {
  const endpoint = buildVisualIssueResolveUrl(hubUrl, id)
  if (endpoint === null || (note !== undefined && note !== null && typeof note !== "string")) {
    console.warn("[desktop] refused a hub visual issue resolve request with an invalid hub address, id, or note.")
    return null
  }
  const body = JSON.stringify({ note: note ?? "" })
  return requestJson(endpoint, { method: "POST", headers: { "content-type": "application/json" }, body }, READ_TIMEOUT_MS)
}

// Never throws. Resolves null for a refused request or a network failure.
// A 200 answer has the body `{ dataUrl }`. A picture over `MAX_PICTURE_BYTES`
// answers 502.
export async function readVisualIssuePictureFromMain(hubUrl: unknown, id: unknown): Promise<HubJsonAnswer | null> {
  const endpoint = buildVisualIssuePictureUrl(hubUrl, id)
  if (endpoint === null) {
    console.warn("[desktop] refused a hub visual issue picture request with an invalid hub address or id.")
    return null
  }
  try {
    const response = await fetch(endpoint, { method: "GET", signal: AbortSignal.timeout(READ_TIMEOUT_MS) })
    if (response.status !== 200 || response.headers.get("content-type") !== "image/png") {
      return { status: response.status, body: await parseJson(response) }
    }
    const bytes = Buffer.from(await response.arrayBuffer())
    if (bytes.length > MAX_PICTURE_BYTES) return { status: 502, body: { error: "The picture of the report is too large." } }
    return { status: 200, body: { dataUrl: `data:image/png;base64,${bytes.toString("base64")}` } }
  } catch (error) {
    console.error(`[desktop] the hub visual issue picture request failed: ${describeError(error)}`)
    return null
  }
}
