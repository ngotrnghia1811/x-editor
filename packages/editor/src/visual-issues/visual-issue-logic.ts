// Unit 34E (Q-A 9.9, 10.5, 10.6): the visual issue tool. This module holds
// the rules with no DOM code, so `tests/visual-issue-logic.test.ts` runs them
// under plain Node. The words and the sizes come from the oc2 skill
// `visual-issue-tool`, which the owner knows from three other tools. Keep
// them word for word.

export const BUTTON_LABEL = "Report a visual issue"
export const SENT_MESSAGE = "Issue sent. Thank you."
export const BUTTON_SIZE = 40
export const BUTTON_MARGIN = 16
// An area under 16 x 16 pixels takes no picture (a click, or a slip).
export const MIN_SELECTION = 16
export const COMMENT_LIMIT = 5000
export const NOTE_LIMIT = 2000
// The hub refuses a picture over 4 MB with 413
// (`packages/hub/src/visual-issues.ts`).
export const PICTURE_LIMIT = 4 * 1024 * 1024
// The shrink steps: the full size first, then 3/4, 1/2, and 1/3.
export const PICTURE_SCALES: readonly number[] = [1, 3 / 4, 1 / 2, 1 / 3]
export const PEN_COLOR = "#ef4444"
// The width of a pen stroke on the screen, in CSS pixels.
export const PEN_SCREEN_WIDTH = 3
// Every element of the tool carries this attribute, and the capture leaves
// it out, so the button and the dim layer never show in the picture.
export const EXCLUDE_ATTRIBUTE = "data-oc2-visual-issue-exclude"
// The scroll fix marks a scrolled box with this attribute (`capture-area.ts`).
export const SCROLL_ATTRIBUTE = "data-oc2-visual-issue-scroll"
// A blank PNG of 1 x 1 pixel. `html-to-image` draws it in place of an image
// that does not load, so one broken image does not stop the capture.
export const BLANK_PNG =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII="

export interface Point {
  x: number
  y: number
}

export interface Area {
  x: number
  y: number
  width: number
  height: number
}

// The area between the two corners of a drag, inside the window. A drag
// may leave the window, and the area stops at the edge.
export function areaBetween(start: Point, end: Point, bounds: { width: number; height: number }): Area {
  const clampX = (value: number): number => Math.min(Math.max(value, 0), bounds.width)
  const clampY = (value: number): number => Math.min(Math.max(value, 0), bounds.height)
  const left = Math.min(clampX(start.x), clampX(end.x))
  const right = Math.max(clampX(start.x), clampX(end.x))
  const top = Math.min(clampY(start.y), clampY(end.y))
  const bottom = Math.max(clampY(start.y), clampY(end.y))
  return { x: left, y: top, width: right - left, height: bottom - top }
}

export function isSelectableArea(area: Area): boolean {
  return area.width >= MIN_SELECTION && area.height >= MIN_SELECTION
}

// The text that names why a comment cannot go, or null when it can.
export function commentProblem(comment: string): string | null {
  if (comment.trim().length === 0) return "Write a comment."
  if (comment.length > COMMENT_LIMIT) return `Write a comment of 1 to ${COMMENT_LIMIT} characters.`
  return null
}

export function commentCounter(comment: string): string {
  return `${comment.length} of ${COMMENT_LIMIT} characters`
}

// The size of a PNG data address in bytes, from its base64 length.
export function pngBytesOf(dataUrl: string): number {
  const comma = dataUrl.indexOf(",")
  const base64 = comma < 0 ? "" : dataUrl.slice(comma + 1)
  const padding = base64.endsWith("==") ? 2 : base64.endsWith("=") ? 1 : 0
  return Math.floor((base64.length * 3) / 4) - padding
}

// The first scale whose picture fits the limit, or null when even the last
// scale is too large. `bytesAt` makes the picture at a scale and gives its
// size. It runs for each scale only until one fits.
export function firstFittingScale(bytesAt: (scale: number) => number, limit: number = PICTURE_LIMIT): number | null {
  for (const scale of PICTURE_SCALES) {
    if (bytesAt(scale) <= limit) return scale
  }
  return null
}

export const PICTURE_TOO_LARGE_MESSAGE = "The picture is larger than 4 MB, also at 1/3 of its size. Select a smaller area."

// The screens of x-editor that a report names. The hub keeps any short
// lower-case word, so a new screen needs no hub change.
export type ScreenName = "editor" | "settings" | "files" | "trash" | "versions" | "palette"

export interface ScreenState {
  palette: boolean
  trash: boolean
  history: boolean
  settings: boolean
  files: boolean
}

// The top dialog first: the palette sits over the others (z-index 100).
export function screenOf(state: ScreenState): ScreenName {
  if (state.palette) return "palette"
  if (state.trash) return "trash"
  if (state.history) return "versions"
  if (state.settings) return "settings"
  if (state.files) return "files"
  return "editor"
}

// "light" or "dark" for the theme of the page. The `color-scheme` of every
// theme says which one it is. When it says both, the background colour
// decides.
export function themeKindOf(colorScheme: string, background: string): "light" | "dark" {
  const words = colorScheme.toLowerCase().split(/\s+/).filter(Boolean)
  const light = words.includes("light")
  const dark = words.includes("dark")
  if (dark && !light) return "dark"
  if (light && !dark) return "light"
  const match = /rgba?\(\s*(\d+)[,\s]+(\d+)[,\s]+(\d+)/.exec(background)
  if (!match) return "light"
  const [r, g, b] = [Number(match[1]), Number(match[2]), Number(match[3])]
  return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255 < 0.5 ? "dark" : "light"
}

// The scroll fix: `html-to-image` draws a scrolled box at scroll position 0.
// The capture shifts the children of each scrolled box back by the scroll
// distance with the CSS `translate` property. This function builds the new
// value from the old one (`none`, or one to three lengths).
export function shiftedTranslate(translate: string, x: number, y: number): string {
  const parts = translate.trim() === "" || translate.trim() === "none" ? [] : (translate.trim().match(/(?:[^\s(]+|\([^)]*\))+/g) ?? [])
  const tx = parts[0] ?? "0px"
  const ty = parts[1] ?? "0px"
  const tz = parts[2]
  return `calc(${tx} - ${x}px) calc(${ty} - ${y}px)${tz === undefined ? "" : ` ${tz}`}`
}

// ---- The reports as the page reads them ----

export type IssueStatus = "Open" | "Resolved"

export interface IssueReport {
  id: string
  status: IssueStatus
  comment: string
  screen: string
  document: string | null
  viewMode: string | null
  window: { width: number; height: number }
  theme: "light" | "dark"
  createdAt: string
  picture: { width: number; height: number; bytes: number }
  resolution: { note: string; at: string } | null
}

const ID_FORM = /^\d{8}T\d{6}Z-[0-9a-f]{6}$/

function recordOf(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : null
}

function whole(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null
}

// Checks one report of the hub. A value that does not fit gives null, and the
// list skips it. The answer comes from the network.
export function parseReport(raw: unknown): IssueReport | null {
  const record = recordOf(raw)
  if (!record) return null
  const id = record["id"]
  const status = record["status"]
  const comment = record["comment"]
  const screen = record["screen"]
  const createdAt = record["createdAt"]
  const theme = record["theme"]
  const win = recordOf(record["window"])
  const picture = recordOf(record["picture"])
  if (typeof id !== "string" || !ID_FORM.test(id)) return null
  if (status !== "Open" && status !== "Resolved") return null
  if (typeof comment !== "string" || typeof screen !== "string" || typeof createdAt !== "string") return null
  if (theme !== "light" && theme !== "dark") return null
  const width = whole(win?.["width"])
  const height = whole(win?.["height"])
  const pictureWidth = whole(picture?.["width"])
  const pictureHeight = whole(picture?.["height"])
  const bytes = whole(picture?.["bytes"])
  if (width === null || height === null || pictureWidth === null || pictureHeight === null || bytes === null) return null
  const resolutionRecord = recordOf(record["resolution"])
  const note = resolutionRecord?.["note"]
  const at = resolutionRecord?.["at"]
  const resolution = typeof note === "string" && typeof at === "string" ? { note, at } : null
  const document = record["document"]
  const viewMode = record["viewMode"]
  return {
    id,
    status,
    comment,
    screen,
    document: typeof document === "string" ? document : null,
    viewMode: typeof viewMode === "string" ? viewMode : null,
    window: { width, height },
    theme,
    createdAt,
    picture: { width: pictureWidth, height: pictureHeight, bytes },
    resolution,
  }
}

// Open reports first, then resolved ones. Newest first in each group.
export function reportOrder(a: Pick<IssueReport, "status" | "createdAt" | "id">, b: Pick<IssueReport, "status" | "createdAt" | "id">): number {
  const group = (report: { status: string }): number => (report.status === "Open" ? 0 : 1)
  return group(a) - group(b) || b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id)
}

export interface IssueList {
  open: number
  resolved: number
  reports: IssueReport[]
}

// The list of the hub, sorted here again so the order never depends on the
// hub build. The counts come from the reports that parse.
export function parseList(body: unknown): IssueList | null {
  const record = recordOf(body)
  const raw = record?.["reports"]
  if (!record || !Array.isArray(raw)) return null
  const reports = raw.map(parseReport).filter((report): report is IssueReport => report !== null).sort(reportOrder)
  return {
    open: reports.filter((report) => report.status === "Open").length,
    resolved: reports.filter((report) => report.status === "Resolved").length,
    reports,
  }
}

export function openCountText(open: number): string {
  if (open === 0) return "No open reports."
  return open === 1 ? "1 open report." : `${open} open reports.`
}

// The words under a report: the screen, the window, the theme, and the open
// document.
export function reportFacts(report: IssueReport): string {
  const parts = [`Screen: ${report.screen}`, `Window: ${report.window.width} x ${report.window.height}`, `Theme: ${report.theme}`]
  if (report.document !== null) parts.push(`Document: ${report.document}`)
  if (report.viewMode !== null) parts.push(`View: ${report.viewMode}`)
  return parts.join(". ")
}
