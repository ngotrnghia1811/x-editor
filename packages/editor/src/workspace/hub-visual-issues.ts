import { getHostHubBridge } from "../collab/host-hub-bridge"
import { parseList, parseReport, type IssueList, type IssueReport } from "../visual-issues/visual-issue-logic"
import { describeError } from "./describe-error"
import { httpOriginFromHubUrl } from "./hub-http"
import { asAnswer, failedAnswer, type HubAnswer, type TrashResult } from "./hub-trash"

// Unit 34E (Q-A 10.4): the visual issue reports of the hub as the editor
// sees them. The hub keeps the reports (`packages/hub/src/visual-issues.ts`).
// This module sends a report, lists the reports, reads a picture, and marks
// a report resolved. It checks every answer, because the answer comes from
// the network.
//
// The same two paths as the trash (`./hub-trash.ts`): the desktop app asks
// its main process through the host bridge
// (`packages/desktop/src/main/hub-visual-issues.ts`), and a browser tab or
// the iPad web app uses `fetch`. Both paths give an HTTP status and a JSON
// body, so one parser checks both.

export type IssueResult<T> = TrashResult<T>

// What the page sends. The hub checks every field again.
export interface IssueSend {
  picture: string
  comment: string
  screen: string
  document: string | null
  viewMode: string | null
  width: number
  height: number
  theme: "light" | "dark"
}

export const NO_HUB_ISSUES_MESSAGE = "Connect to a hub to see the reports. The hub keeps the reports of visual issues."
export const NOT_SENT_NO_HUB_MESSAGE = "The issue was not sent, because no hub is connected. Your drawing and comment stay here. Connect to a hub and send again."
const NOT_SENT_PREFIX = "The issue was not sent."
const NO_ISSUES_MESSAGE = "This hub has no visual issue reports. Update x-editor on the hub machine to use them."
const MISSING_REPORT_MESSAGE = "The hub has no report with this id."
const RESOLVED_ALREADY_MESSAGE = "This report is resolved already."
const TOO_LARGE_MESSAGE = "The picture is larger than 4 MB. Select a smaller area."

function recordOf(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null ? (value as Record<string, unknown>) : null
}

function hubErrorText(body: unknown): string | null {
  const error = recordOf(body)?.["error"]
  return typeof error === "string" && error.length > 0 ? error : null
}

export function parseSendAnswer(answer: HubAnswer | null): IssueResult<IssueReport> {
  if (answer !== null && answer.status === 413) return { ok: false, message: `${NOT_SENT_PREFIX} ${TOO_LARGE_MESSAGE}` }
  if (answer !== null && answer.status === 400) return { ok: false, message: `${NOT_SENT_PREFIX} ${hubErrorText(answer.body) ?? "The hub refused the report."}` }
  if (answer === null || answer.status !== 201) {
    // A hub older than Unit 34E answers a POST with its plain greeting.
    if (answer !== null && answer.status === 200) return { ok: false, message: `${NOT_SENT_PREFIX} ${NO_ISSUES_MESSAGE}` }
    return { ok: false, message: `${NOT_SENT_PREFIX} ${failedAnswer(answer, "save the report")}` }
  }
  const report = parseReport(answer.body)
  if (!report) return { ok: false, message: `${NOT_SENT_PREFIX} The hub sent an answer that the editor cannot read.` }
  return { ok: true, value: report }
}

export function parseListAnswer(answer: HubAnswer | null): IssueResult<IssueList> {
  if (answer === null || answer.status !== 200) return { ok: false, message: failedAnswer(answer, "read the reports") }
  const list = parseList(answer.body)
  // A hub older than Unit 34E answers with its plain-text greeting.
  return list ? { ok: true, value: list } : { ok: false, message: NO_ISSUES_MESSAGE }
}

export function parseResolveAnswer(answer: HubAnswer | null): IssueResult<IssueReport> {
  if (answer !== null && answer.status === 404) return { ok: false, message: MISSING_REPORT_MESSAGE }
  if (answer !== null && answer.status === 409) return { ok: false, message: RESOLVED_ALREADY_MESSAGE }
  if (answer === null || answer.status !== 200) return { ok: false, message: failedAnswer(answer, "mark the report resolved") }
  const report = parseReport(answer.body)
  return report ? { ok: true, value: report } : { ok: false, message: "The hub sent an answer that the editor cannot read." }
}

export function parsePictureAnswer(answer: HubAnswer | null): IssueResult<string> {
  if (answer !== null && answer.status === 404) return { ok: false, message: "The hub has no picture for this report." }
  if (answer === null || answer.status !== 200) return { ok: false, message: failedAnswer(answer, "read the picture") }
  const dataUrl = recordOf(answer.body)?.["dataUrl"]
  if (typeof dataUrl !== "string" || !dataUrl.startsWith("data:image/png;base64,")) {
    return { ok: false, message: "The hub sent a picture that the editor cannot read." }
  }
  return { ok: true, value: dataUrl }
}

async function fetchAnswer(url: string, init: RequestInit): Promise<HubAnswer | null> {
  try {
    const response = await fetch(url, init)
    const body: unknown = await response.json().catch(() => null)
    return { status: response.status, body }
  } catch (error) {
    console.error(`[x-editor] the hub visual issue request failed: ${describeError(error)}`)
    return null
  }
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(typeof reader.result === "string" ? reader.result : "")
    reader.onerror = () => reject(reader.error ?? new Error("The picture did not read."))
    reader.readAsDataURL(blob)
  })
}

// One request on one of the two paths. `bridgeCall` is the call of the
// desktop bridge, or null in a browser tab.
async function ask(
  hubUrl: string,
  bridgeCall: ((hubUrl: string) => Promise<unknown>) | null,
  path: string,
  init: RequestInit,
): Promise<HubAnswer | null | "no-hub"> {
  if (bridgeCall) {
    try {
      return asAnswer(await bridgeCall(hubUrl))
    } catch (error) {
      console.error(`[x-editor] the hub visual issue request failed: ${describeError(error)}`)
      return null
    }
  }
  const origin = httpOriginFromHubUrl(hubUrl)
  if (!origin) return "no-hub"
  return fetchAnswer(`${origin}${path}`, init)
}

// Never rejects.
export async function sendIssueToHub(hubUrl: string | null, report: IssueSend): Promise<IssueResult<IssueReport>> {
  if (!hubUrl) return { ok: false, message: NOT_SENT_NO_HUB_MESSAGE }
  const send = getHostHubBridge()?.sendVisualIssue
  const answer = await ask(hubUrl, send ? (url) => send(url, report) : null, "/visual-issues", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(report),
  })
  return answer === "no-hub" ? { ok: false, message: NOT_SENT_NO_HUB_MESSAGE } : parseSendAnswer(answer)
}

// Never rejects.
export async function listIssuesOnHub(hubUrl: string | null): Promise<IssueResult<IssueList>> {
  if (!hubUrl) return { ok: false, message: NO_HUB_ISSUES_MESSAGE }
  const list = getHostHubBridge()?.listVisualIssues
  const answer = await ask(hubUrl, list ? (url) => list(url, null) : null, "/visual-issues", { method: "GET" })
  return answer === "no-hub" ? { ok: false, message: NO_HUB_ISSUES_MESSAGE } : parseListAnswer(answer)
}

// Never rejects.
export async function resolveIssueOnHub(hubUrl: string | null, id: string, note: string): Promise<IssueResult<IssueReport>> {
  if (!hubUrl) return { ok: false, message: NO_HUB_ISSUES_MESSAGE }
  const resolve = getHostHubBridge()?.resolveVisualIssue
  const answer = await ask(hubUrl, resolve ? (url) => resolve(url, id, note) : null, `/visual-issues/${encodeURIComponent(id)}/resolve`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ note }),
  })
  return answer === "no-hub" ? { ok: false, message: NO_HUB_ISSUES_MESSAGE } : parseResolveAnswer(answer)
}

// The picture of a report as a PNG data address. Never rejects.
export async function readIssuePictureOnHub(hubUrl: string | null, id: string): Promise<IssueResult<string>> {
  if (!hubUrl) return { ok: false, message: NO_HUB_ISSUES_MESSAGE }
  const bridge = getHostHubBridge()?.readVisualIssuePicture
  if (bridge) {
    try {
      return parsePictureAnswer(asAnswer(await bridge(hubUrl, id)))
    } catch (error) {
      console.error(`[x-editor] the hub visual issue picture request failed: ${describeError(error)}`)
      return parsePictureAnswer(null)
    }
  }
  const origin = httpOriginFromHubUrl(hubUrl)
  if (!origin) return { ok: false, message: NO_HUB_ISSUES_MESSAGE }
  try {
    const response = await fetch(`${origin}/visual-issues/${encodeURIComponent(id)}/picture.png`)
    if (response.status !== 200) return parsePictureAnswer({ status: response.status, body: await response.json().catch(() => null) })
    const dataUrl = await blobToDataUrl(await response.blob())
    return parsePictureAnswer({ status: 200, body: { dataUrl } })
  } catch (error) {
    console.error(`[x-editor] the hub visual issue picture request failed: ${describeError(error)}`)
    return parsePictureAnswer(null)
  }
}
