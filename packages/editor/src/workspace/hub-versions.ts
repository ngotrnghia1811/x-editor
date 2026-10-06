import { getHostHubBridge } from "../collab/host-hub-bridge"
import { describeError } from "./describe-error"
import { httpOriginFromHubUrl } from "./hub-http"
import { asAnswer, decodeBase64, failedAnswer, type HubAnswer, type TrashResult } from "./hub-trash"

// Unit 27B, S4: the version history of the hub as the editor sees it. The
// hub saves versions of each document (`packages/hub/src/versions.ts`). This
// module asks the hub for the list, for one version, and for a save before
// a restore, and checks every answer, because the answer comes from the
// network.
//
// The same two paths as the trash (`./hub-trash.ts`): the desktop app asks
// its main process through the host bridge
// (`packages/desktop/src/main/hub-versions.ts`), and a browser tab or the
// iPad web app uses `fetch`. Both paths give an HTTP status and a JSON body,
// so one parser checks both.

export type VersionReason = "edit" | "close" | "restore"

export interface VersionListItem {
  id: string
  createdAt: number
  reason: VersionReason
  // The size of the version file on the hub, compressed.
  bytes: number
  // The number of characters of the text, or null when the hub did not
  // read it.
  chars: number | null
}

export interface VersionList {
  gapMinutes: number
  items: VersionListItem[]
}

export interface VersionContent {
  id: string
  createdAt: number
  state: Uint8Array
}

// The version that holds the state of the document now, or `id: null` for a
// document with no data on the hub.
export interface SavedVersion {
  id: string | null
  created: boolean
}

export type VersionResult<T> = TrashResult<T>

export const NO_HUB_VERSIONS_MESSAGE = "Connect to a hub to see the version history. The hub keeps the versions of each document."
const NO_VERSIONS_MESSAGE = "This hub has no version history. Update x-editor on the hub machine to use it."
const NO_ROOM_MESSAGE = "The hub has no version history for this document."
const MISSING_VERSION_MESSAGE = "The hub does not hold this version any more. The thinning removed it."

const REASONS: readonly VersionReason[] = ["edit", "close", "restore"]
const VERSION_ID_PATTERN = /^\d{13}-[0-9a-f]{8}$/

function finiteNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null
}

function recordOf(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null ? (value as Record<string, unknown>) : null
}

export function parseVersionListAnswer(answer: HubAnswer | null): VersionResult<VersionList> {
  if (answer !== null && (answer.status === 404 || answer.status === 400)) return { ok: false, message: NO_ROOM_MESSAGE }
  if (answer === null || answer.status !== 200) return { ok: false, message: failedAnswer(answer, "read the version history") }
  const body = recordOf(answer.body)
  const rawItems = body?.["items"]
  // A hub older than Unit 27B answers with its plain-text greeting.
  if (!body || !Array.isArray(rawItems)) return { ok: false, message: NO_VERSIONS_MESSAGE }
  const items: VersionListItem[] = []
  for (const raw of rawItems) {
    const record = recordOf(raw)
    if (!record) continue
    const id = record["id"]
    const createdAt = finiteNumber(record["createdAt"])
    const bytes = finiteNumber(record["bytes"])
    const reason = record["reason"]
    if (typeof id !== "string" || !VERSION_ID_PATTERN.test(id) || createdAt === null || bytes === null) continue
    if (!REASONS.includes(reason as VersionReason)) continue
    items.push({ id, createdAt, reason: reason as VersionReason, bytes, chars: finiteNumber(record["chars"]) })
  }
  items.sort((a, b) => b.createdAt - a.createdAt)
  return { ok: true, value: { gapMinutes: finiteNumber(body["gapMinutes"]) ?? 10, items } }
}

export function parseVersionReadAnswer(answer: HubAnswer | null): VersionResult<VersionContent> {
  if (answer !== null && answer.status === 404) return { ok: false, message: MISSING_VERSION_MESSAGE }
  if (answer === null || answer.status !== 200) return { ok: false, message: failedAnswer(answer, "read the version") }
  const body = recordOf(answer.body)
  const id = body?.["id"]
  const createdAt = finiteNumber(body?.["createdAt"])
  const state = decodeBase64(body?.["state"])
  if (typeof id !== "string" || createdAt === null || state === null) return { ok: false, message: "The hub sent a version that the editor cannot read." }
  return { ok: true, value: { id, createdAt, state } }
}

export function parseVersionSaveAnswer(answer: HubAnswer | null): VersionResult<SavedVersion> {
  if (answer !== null && (answer.status === 404 || answer.status === 400)) return { ok: false, message: NO_ROOM_MESSAGE }
  if (answer === null || answer.status !== 200) return { ok: false, message: failedAnswer(answer, "save the document as a version") }
  const body = recordOf(answer.body)
  const id = body?.["id"]
  if (!body || (id !== null && typeof id !== "string")) return { ok: false, message: NO_VERSIONS_MESSAGE }
  return { ok: true, value: { id, created: body["created"] === true } }
}

async function fetchAnswer(url: string, method: "GET" | "POST"): Promise<HubAnswer | null> {
  try {
    const response = await fetch(url, { method })
    const body: unknown = await response.json().catch(() => null)
    return { status: response.status, body }
  } catch (error) {
    console.error(`[x-editor] the hub version request failed: ${describeError(error)}`)
    return null
  }
}

// One request on one of the two paths. `bridgeCall` is the call of the
// desktop bridge, or null in a browser tab.
async function ask(hubUrl: string, bridgeCall: ((hubUrl: string) => Promise<unknown>) | null, path: string, method: "GET" | "POST"): Promise<HubAnswer | null | "no-hub"> {
  if (bridgeCall) {
    try {
      return asAnswer(await bridgeCall(hubUrl))
    } catch (error) {
      console.error(`[x-editor] the hub version request failed: ${describeError(error)}`)
      return null
    }
  }
  const origin = httpOriginFromHubUrl(hubUrl)
  if (!origin) return "no-hub"
  return fetchAnswer(`${origin}${path}`, method)
}

function versionsPath(room: string): string {
  return `/versions/${encodeURIComponent(room)}`
}

// Never rejects.
export async function listVersionsOnHub(hubUrl: string | null, room: string): Promise<VersionResult<VersionList>> {
  if (!hubUrl) return { ok: false, message: NO_HUB_VERSIONS_MESSAGE }
  const listVersions = getHostHubBridge()?.listVersions
  const answer = await ask(hubUrl, listVersions ? (url) => listVersions(url, room) : null, versionsPath(room), "GET")
  return answer === "no-hub" ? { ok: false, message: NO_HUB_VERSIONS_MESSAGE } : parseVersionListAnswer(answer)
}

// Never rejects.
export async function readVersionOnHub(hubUrl: string | null, room: string, id: string): Promise<VersionResult<VersionContent>> {
  if (!hubUrl) return { ok: false, message: NO_HUB_VERSIONS_MESSAGE }
  const readVersion = getHostHubBridge()?.readVersion
  const answer = await ask(hubUrl, readVersion ? (url) => readVersion(url, room, id) : null, `${versionsPath(room)}/${encodeURIComponent(id)}`, "GET")
  return answer === "no-hub" ? { ok: false, message: NO_HUB_VERSIONS_MESSAGE } : parseVersionReadAnswer(answer)
}

// Never rejects.
export async function saveVersionOnHub(hubUrl: string | null, room: string): Promise<VersionResult<SavedVersion>> {
  if (!hubUrl) return { ok: false, message: NO_HUB_VERSIONS_MESSAGE }
  const saveVersion = getHostHubBridge()?.saveVersion
  const answer = await ask(hubUrl, saveVersion ? (url) => saveVersion(url, room) : null, versionsPath(room), "POST")
  return answer === "no-hub" ? { ok: false, message: NO_HUB_VERSIONS_MESSAGE } : parseVersionSaveAnswer(answer)
}
