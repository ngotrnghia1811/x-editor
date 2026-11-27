import { randomBytes } from "node:crypto"
import { mkdir, readdir, readFile, rename, rm, writeFile } from "node:fs/promises"
import path from "node:path"

// Unit 34E (Q-A 9.9, 10.4): the visual issue reports. The page sends a
// picture of a part of the screen with a comment. The user or an agent
// reviews the reports later. `docs/visual-issues.md` names the routes and
// the review commands.
//
// One report is one folder `<dataDir>/visual-issues/<id>/` with
// `report.json` and `picture.png`. A send writes both files into a hidden
// temporary folder and then renames the folder, so a half-written report
// never shows in a list. The pictures can show private text, so the folder
// stays in the hub data folder, never in the repository.

export const VISUAL_ISSUES_DIR_NAME = "visual-issues"
export const VISUAL_ISSUE_COMMENT_LIMIT = 5000
export const VISUAL_ISSUE_NOTE_LIMIT = 2000
export const VISUAL_ISSUE_PICTURE_LIMIT = 4 * 1024 * 1024
export const VISUAL_ISSUE_VERSION = 1
// WHY 6 MiB: a 4 MB picture is about 5.6 MB in base64, and the rest of the
// body is small. The room delete limit of 1 MiB is too small for a picture.
export const VISUAL_ISSUE_BODY_LIMIT = 6 * 1024 * 1024
export const VISUAL_ISSUE_NOTE_BODY_LIMIT = 64 * 1024

// Keep this list equal to VIEW_MODE_LABELS in packages/editor/src/view-mode/view-mode-logic.ts.
// The hub test tests/visual-issues.test.ts checks it.
export const VISUAL_ISSUE_VIEW_MODES = ["Editor", "Source", "Side by side", "Web"] as const
export type VisualIssueViewMode = (typeof VISUAL_ISSUE_VIEW_MODES)[number]

export type VisualIssueStatus = "Open" | "Resolved"

export interface VisualIssueReport {
  version: number
  id: string
  status: VisualIssueStatus
  comment: string
  // The x-editor screen: editor, settings, files, trash, versions, or palette.
  screen: string
  // The title of the open document, or null when none is open.
  document: string | null
  viewMode: VisualIssueViewMode | null
  window: { width: number; height: number }
  theme: "light" | "dark"
  createdAt: string
  picture: { file: string; width: number; height: number; bytes: number }
  resolution: { note: string; at: string } | null
}

export interface VisualIssueAnswer {
  status: number
  body: unknown
}

export interface VisualIssuePictureAnswer {
  status: number
  bytes?: Buffer
  body?: unknown
}

const ID_FORM = /^\d{8}T\d{6}Z-[0-9a-f]{6}$/
const SCREEN_FORM = /^[a-z][a-z-]{0,39}$/
const PNG_START = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
const PICTURE_PREFIX = "data:image/png;base64,"
const MAX_DOCUMENT_TITLE = 300

export function isVisualIssueId(value: string): boolean {
  return ID_FORM.test(value)
}

// The width and the height of a PNG, from its IHDR chunk. Null when the
// bytes are no PNG.
export function pngSizeOf(bytes: Buffer): { width: number; height: number } | null {
  if (bytes.length < 24 || !bytes.subarray(0, 8).equals(PNG_START) || bytes.toString("latin1", 12, 16) !== "IHDR") return null
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) }
}

// Open reports first, then resolved ones. Newest first in each group.
export function reportOrder(a: Pick<VisualIssueReport, "status" | "createdAt" | "id">, b: Pick<VisualIssueReport, "status" | "createdAt" | "id">): number {
  const group = (report: { status: string }): number => (report.status === "Open" ? 0 : 1)
  return group(a) - group(b) || b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id)
}

function idOf(time: Date): string {
  return `${time.toISOString().slice(0, 19).replace(/[-:]/g, "")}Z-${randomBytes(3).toString("hex")}`
}

function isWhole(value: unknown, min: number, max: number): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= min && value <= max
}

export interface VisualIssueSend {
  picture: string
  comment: string
  screen: string
  document: string | null
  viewMode: VisualIssueViewMode | null
  width: number
  height: number
  theme: "light" | "dark"
}

// Checks the body of a send. Returns the value, or the text that the page
// shows.
export function parseVisualIssueSend(body: unknown): { value: VisualIssueSend } | { error: string } {
  if (typeof body !== "object" || body === null || Array.isArray(body)) return { error: "The body must be a JSON object." }
  const record = body as Record<string, unknown>
  const allowed = new Set(["picture", "comment", "screen", "document", "viewMode", "width", "height", "theme"])
  const extra = Object.keys(record).find((key) => !allowed.has(key))
  if (extra) return { error: `The report field "${extra}" is not valid.` }
  const { picture, comment, screen, width, height, theme } = record
  if (typeof comment !== "string" || comment.trim().length === 0 || comment.length > VISUAL_ISSUE_COMMENT_LIMIT) {
    return { error: `Write a comment of 1 to ${VISUAL_ISSUE_COMMENT_LIMIT} characters.` }
  }
  if (typeof picture !== "string" || !picture.startsWith(PICTURE_PREFIX)) return { error: "The picture must be a PNG data address (data:image/png;base64,...)." }
  if (typeof screen !== "string" || !SCREEN_FORM.test(screen)) return { error: 'The report field "screen" is not valid.' }
  if (!isWhole(width, 1, 100000)) return { error: 'The report field "width" is not valid.' }
  if (!isWhole(height, 1, 100000)) return { error: 'The report field "height" is not valid.' }
  if (theme !== "light" && theme !== "dark") return { error: 'The report field "theme" is not valid.' }
  const documentTitle = record["document"]
  if (documentTitle !== undefined && documentTitle !== null && (typeof documentTitle !== "string" || documentTitle.length > MAX_DOCUMENT_TITLE)) {
    return { error: 'The report field "document" is not valid.' }
  }
  const viewMode = record["viewMode"]
  if (viewMode !== undefined && viewMode !== null && !VISUAL_ISSUE_VIEW_MODES.includes(viewMode as VisualIssueViewMode)) {
    return { error: 'The report field "viewMode" is not valid.' }
  }
  return {
    value: {
      picture,
      comment,
      screen,
      document: typeof documentTitle === "string" ? documentTitle : null,
      viewMode: typeof viewMode === "string" ? (viewMode as VisualIssueViewMode) : null,
      width,
      height,
      theme,
    },
  }
}

const NO_REPORT: VisualIssueAnswer = { status: 404, body: { error: "No report has this id." } }

export interface VisualIssueStore {
  dir: string
  list(status: string | null): Promise<VisualIssueAnswer>
  read(id: string): Promise<VisualIssueAnswer>
  picture(id: string): Promise<VisualIssuePictureAnswer>
  create(body: unknown): Promise<VisualIssueAnswer>
  resolve(id: string, body: unknown): Promise<VisualIssueAnswer>
}

export function createVisualIssueStore(dataDir: string, now: () => number): VisualIssueStore {
  const dir = path.join(dataDir, VISUAL_ISSUES_DIR_NAME)

  async function readReport(id: string): Promise<VisualIssueReport | null> {
    if (!ID_FORM.test(id)) return null
    try {
      return JSON.parse(await readFile(path.join(dir, id, "report.json"), "utf-8")) as VisualIssueReport
    } catch {
      return null
    }
  }

  async function allReports(): Promise<VisualIssueReport[]> {
    let names: string[]
    try {
      names = await readdir(dir)
    } catch {
      return []
    }
    const reports = await Promise.all(names.filter((name) => ID_FORM.test(name)).map(readReport))
    return reports.filter((report): report is VisualIssueReport => report !== null).sort(reportOrder)
  }

  // WHY a lock: a resolve reads the status, then writes the file. Two
  // resolves of one report must not both see "Open".
  let writeTasks: Promise<void> = Promise.resolve()
  function withWriteLock<T>(task: () => Promise<T>): Promise<T> {
    const run = writeTasks.then(task)
    writeTasks = run.then(
      () => undefined,
      () => undefined,
    )
    return run
  }

  return {
    dir,
    async list(status) {
      const wanted = status === "open" ? "Open" : status === "resolved" ? "Resolved" : null
      if (status !== null && wanted === null) return { status: 400, body: { error: "The status filter is open or resolved." } }
      const reports = await allReports()
      return {
        status: 200,
        body: {
          open: reports.filter((report) => report.status === "Open").length,
          resolved: reports.filter((report) => report.status === "Resolved").length,
          reports: wanted ? reports.filter((report) => report.status === wanted) : reports,
        },
      }
    },
    async read(id) {
      const report = await readReport(id)
      return report ? { status: 200, body: report } : NO_REPORT
    },
    async picture(id) {
      if (!(await readReport(id))) return NO_REPORT
      try {
        return { status: 200, bytes: await readFile(path.join(dir, id, "picture.png")) }
      } catch {
        return { status: 404, body: { error: "This report has no picture file." } }
      }
    },
    async create(body) {
      const parsed = parseVisualIssueSend(body)
      if ("error" in parsed) return { status: 400, body: { error: parsed.error } }
      const bytes = Buffer.from(parsed.value.picture.slice(PICTURE_PREFIX.length), "base64")
      if (bytes.length > VISUAL_ISSUE_PICTURE_LIMIT) return { status: 413, body: { error: "The picture is larger than 4 MB. Select a smaller area." } }
      const size = pngSizeOf(bytes)
      if (!size) return { status: 400, body: { error: "The picture is not a PNG." } }
      const time = new Date(now())
      const id = idOf(time)
      const report: VisualIssueReport = {
        version: VISUAL_ISSUE_VERSION,
        id,
        status: "Open",
        comment: parsed.value.comment,
        screen: parsed.value.screen,
        document: parsed.value.document,
        viewMode: parsed.value.viewMode,
        window: { width: parsed.value.width, height: parsed.value.height },
        theme: parsed.value.theme,
        createdAt: time.toISOString(),
        picture: { file: "picture.png", width: size.width, height: size.height, bytes: bytes.length },
        resolution: null,
      }
      await mkdir(dir, { recursive: true })
      // The leading dot keeps the temporary folder out of a list (ID_FORM).
      const temporary = path.join(dir, `.${id}.${process.pid}.tmp`)
      try {
        await mkdir(temporary)
        await writeFile(path.join(temporary, "picture.png"), bytes)
        await writeFile(path.join(temporary, "report.json"), `${JSON.stringify(report, null, 2)}\n`)
        await rename(temporary, path.join(dir, id))
      } catch (error) {
        await rm(temporary, { recursive: true, force: true }).catch(() => undefined)
        throw error
      }
      return { status: 201, body: report }
    },
    resolve(id, body) {
      return withWriteLock(async () => {
        const report = await readReport(id)
        if (!report) return NO_REPORT
        const record = typeof body === "object" && body !== null && !Array.isArray(body) ? (body as Record<string, unknown>) : null
        const note = record?.["note"] ?? ""
        const extra = record ? Object.keys(record).find((key) => key !== "note") : undefined
        if (record === null || extra || typeof note !== "string" || note.length > VISUAL_ISSUE_NOTE_LIMIT) {
          return { status: 400, body: { error: `Write a resolution note of at most ${VISUAL_ISSUE_NOTE_LIMIT} characters.` } }
        }
        if (report.status === "Resolved") return { status: 409, body: { error: "This report is resolved already." } }
        const resolved: VisualIssueReport = { ...report, status: "Resolved", resolution: { note: note.trim(), at: new Date(now()).toISOString() } }
        const file = path.join(dir, id, "report.json")
        const temporary = `${file}.${process.pid}.tmp`
        await writeFile(temporary, `${JSON.stringify(resolved, null, 2)}\n`)
        await rename(temporary, file)
        return { status: 200, body: resolved }
      })
    },
  }
}
