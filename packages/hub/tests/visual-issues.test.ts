import { existsSync } from "node:fs"
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { startHub, type Hub, type HubOptions } from "../src/server"
import {
  isVisualIssueId,
  parseVisualIssueSend,
  pngSizeOf,
  reportOrder,
  VISUAL_ISSUE_COMMENT_LIMIT,
  VISUAL_ISSUE_PICTURE_LIMIT,
  VISUAL_ISSUE_VIEW_MODES,
  type VisualIssueReport,
} from "../src/visual-issues"

// Unit 34E: the visual issue routes. Every test runs a real hub on an
// ephemeral port, with a temporary data folder, and a fake clock.
const START_TIME = Date.UTC(2026, 10, 23, 10, 15, 0)
const ORIGIN = "http://127.0.0.1:5173"
// A real PNG of 1 x 1 pixel.
const PNG_1X1 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII="
const PICTURE = `data:image/png;base64,${PNG_1X1}`

function sendBody(extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    picture: PICTURE,
    comment: "The button hides the count.",
    screen: "editor",
    document: "My notes",
    viewMode: "Editor",
    width: 1280,
    height: 800,
    theme: "light",
    ...extra,
  }
}

// A PNG header followed by zeros: the hub checks the size before the format,
// so this is enough for a picture over the limit.
function bigPicture(bytes: number): string {
  const buffer = Buffer.alloc(bytes)
  Buffer.from(PNG_1X1, "base64").copy(buffer)
  return `data:image/png;base64,${buffer.toString("base64")}`
}

describe("hub visual issues", () => {
  let dataDir: string
  let hub: Hub | undefined
  let clock: number

  async function start(extra: Partial<HubOptions> = {}): Promise<Hub> {
    hub = await startHub({ host: "127.0.0.1", port: 0, dataDir, allowedOrigins: [], now: () => clock, ...extra })
    return hub
  }

  function base(): string {
    return `http://127.0.0.1:${hub?.port ?? 0}`
  }

  function send(body: unknown, headers: Record<string, string> = { origin: ORIGIN }): Promise<Response> {
    return fetch(`${base()}/visual-issues`, {
      method: "POST",
      headers: { "content-type": "application/json", ...headers },
      body: typeof body === "string" ? body : JSON.stringify(body),
    })
  }

  async function create(extra: Record<string, unknown> = {}): Promise<VisualIssueReport> {
    const response = await send(sendBody(extra))
    expect(response.status).toBe(201)
    return (await response.json()) as VisualIssueReport
  }

  function resolve(id: string, body: unknown, headers: Record<string, string> = { origin: ORIGIN }): Promise<Response> {
    return fetch(`${base()}/visual-issues/${id}/resolve`, {
      method: "POST",
      headers: { "content-type": "application/json", ...headers },
      body: JSON.stringify(body),
    })
  }

  async function list(query = ""): Promise<{ open: number; resolved: number; reports: VisualIssueReport[] }> {
    const response = await fetch(`${base()}/visual-issues${query}`, { headers: { origin: ORIGIN } })
    expect(response.status).toBe(200)
    return (await response.json()) as { open: number; resolved: number; reports: VisualIssueReport[] }
  }

  beforeEach(async () => {
    dataDir = await mkdtemp(path.join(tmpdir(), "x-editor-visual-issues-"))
    clock = START_TIME
  })

  afterEach(async () => {
    await hub?.close()
    hub = undefined
    await rm(dataDir, { recursive: true, force: true })
  })

  it("keeps the reports in a temporary data folder, never in the repository", async () => {
    await start()
    const report = await create()
    // The test folder is under the system temporary folder.
    expect(dataDir.startsWith(tmpdir())).toBe(true)
    expect(existsSync(path.join(dataDir, "visual-issues", report.id, "report.json"))).toBe(true)
  })

  it("lists nothing when no report exists", async () => {
    await start()
    expect(await list()).toEqual({ open: 0, resolved: 0, reports: [] })
  })

  it("creates a report with 201, report.json and picture.png", async () => {
    await start()
    const response = await send(sendBody())
    expect(response.status).toBe(201)
    expect(response.headers.get("cache-control")).toBe("no-store")
    const report = (await response.json()) as VisualIssueReport
    expect(report).toEqual({
      version: 1,
      id: report.id,
      status: "Open",
      comment: "The button hides the count.",
      screen: "editor",
      document: "My notes",
      viewMode: "Editor",
      window: { width: 1280, height: 800 },
      theme: "light",
      createdAt: "2026-11-23T10:15:00.000Z",
      picture: { file: "picture.png", width: 1, height: 1, bytes: Buffer.from(PNG_1X1, "base64").length },
      resolution: null,
    })
    expect(report.id).toMatch(/^20261123T101500Z-[0-9a-f]{6}$/)
    const folder = path.join(dataDir, "visual-issues", report.id)
    expect((await readdir(folder)).sort()).toEqual(["picture.png", "report.json"])
    expect(JSON.parse(await readFile(path.join(folder, "report.json"), "utf-8"))).toEqual(report)
    expect((await readFile(path.join(folder, "picture.png"))).equals(Buffer.from(PNG_1X1, "base64"))).toBe(true)
  })

  it.each(["Editor", "Source", "Side by side", "Web"])("accepts the view mode %s", async (viewMode) => {
    await start()
    const report = await create({ viewMode })
    expect(report.viewMode).toBe(viewMode)
  })

  // WHY: unit 37A added the "Web" view mode and the hub refused every report
  // sent from it. The hub list must hold every label of the editor switch.
  it("accepts every view mode label of the editor", async () => {
    const source = await readFile(
      path.join(__dirname, "../../editor/src/view-mode/view-mode-logic.ts"),
      "utf-8",
    )
    const block = /VIEW_MODE_LABELS[^{]*\{([^}]*)\}/.exec(source)?.[1] ?? ""
    const labels = [...block.matchAll(/:\s*"([^"]+)"/g)].map((match) => match[1])
    expect(labels.length).toBeGreaterThan(0)
    expect([...VISUAL_ISSUE_VIEW_MODES].sort()).toEqual([...labels].sort())
  })

  it("accepts a send with no document and no view mode", async () => {
    await start()
    const report = await create({ document: undefined, viewMode: undefined })
    expect(report.document).toBeNull()
    expect(report.viewMode).toBeNull()
  })

  it("leaves no temporary folder after a send, and a half report never shows", async () => {
    await start()
    const report = await create()
    const folder = path.join(dataDir, "visual-issues")
    expect(await readdir(folder)).toEqual([report.id])
    // A crash in the middle of a send leaves a hidden folder, and a folder
    // with an id but no report.json. Neither shows in a list.
    await mkdir(path.join(folder, ".20261123T101501Z-aaaaaa.1.tmp"))
    await writeFile(path.join(folder, ".20261123T101501Z-aaaaaa.1.tmp", "report.json"), "{}")
    await mkdir(path.join(folder, "20261123T101502Z-bbbbbb"))
    await writeFile(path.join(folder, "20261123T101502Z-bbbbbb", "picture.png"), "x")
    const answer = await list()
    expect(answer.reports.map((item) => item.id)).toEqual([report.id])
    expect(answer.open).toBe(1)
  })

  it("lists open reports first, newest first in each group, with counts", async () => {
    await start()
    const first = await create({ comment: "first" })
    clock += 1000
    const second = await create({ comment: "second" })
    clock += 1000
    const third = await create({ comment: "third" })
    expect((await resolve(second.id, { note: "done" })).status).toBe(200)
    clock += 1000
    expect((await resolve(first.id, {})).status).toBe(200)
    const answer = await list()
    expect(answer.open).toBe(1)
    expect(answer.resolved).toBe(2)
    // The open report first, then the resolved ones, newest created first.
    expect(answer.reports.map((item) => item.id)).toEqual([third.id, second.id, first.id])
  })

  it("filters the list by status", async () => {
    await start()
    const first = await create()
    clock += 1000
    const second = await create()
    await resolve(first.id, {})
    const open = await list("?status=open")
    expect(open.reports.map((item) => item.id)).toEqual([second.id])
    expect(open.open).toBe(1)
    expect(open.resolved).toBe(1)
    const resolved = await list("?status=resolved")
    expect(resolved.reports.map((item) => item.id)).toEqual([first.id])
    const bad = await fetch(`${base()}/visual-issues?status=all`, { headers: { origin: ORIGIN } })
    expect(bad.status).toBe(400)
  })

  it("reads one report, and answers 404 for a missing id or a bad id", async () => {
    await start()
    const report = await create()
    const one = await fetch(`${base()}/visual-issues/${report.id}`, { headers: { origin: ORIGIN } })
    expect(one.status).toBe(200)
    expect(await one.json()).toEqual(report)
    const missing = await fetch(`${base()}/visual-issues/20200101T000000Z-ffffff`, { headers: { origin: ORIGIN } })
    expect(missing.status).toBe(404)
    const bad = await fetch(`${base()}/visual-issues/..%2F..%2Fpackage.json`, { headers: { origin: ORIGIN } })
    expect(bad.status).toBe(404)
  })

  it("serves the picture as a PNG, and answers 404 for a missing report", async () => {
    await start()
    const report = await create()
    const picture = await fetch(`${base()}/visual-issues/${report.id}/picture.png`, { headers: { origin: ORIGIN } })
    expect(picture.status).toBe(200)
    expect(picture.headers.get("content-type")).toBe("image/png")
    expect(picture.headers.get("x-content-type-options")).toBe("nosniff")
    expect(Buffer.from(await picture.arrayBuffer()).equals(Buffer.from(PNG_1X1, "base64"))).toBe(true)
    const missing = await fetch(`${base()}/visual-issues/20200101T000000Z-ffffff/picture.png`, { headers: { origin: ORIGIN } })
    expect(missing.status).toBe(404)
  })

  it("resolves a report with a note, and a second resolve gives 409", async () => {
    await start()
    const report = await create()
    clock += 5000
    const response = await resolve(report.id, { note: "  Fixed in the next build.  " })
    expect(response.status).toBe(200)
    const resolved = (await response.json()) as VisualIssueReport
    expect(resolved.status).toBe("Resolved")
    expect(resolved.resolution).toEqual({ note: "Fixed in the next build.", at: "2026-11-23T10:15:05.000Z" })
    expect(resolved.comment).toBe(report.comment)
    const stored = JSON.parse(await readFile(path.join(dataDir, "visual-issues", report.id, "report.json"), "utf-8")) as VisualIssueReport
    expect(stored).toEqual(resolved)
    const again = await resolve(report.id, { note: "again" })
    expect(again.status).toBe(409)
    // The first note stays.
    const one = await fetch(`${base()}/visual-issues/${report.id}`, { headers: { origin: ORIGIN } })
    expect(((await one.json()) as VisualIssueReport).resolution?.note).toBe("Fixed in the next build.")
  })

  it("lets only one of two resolves at the same time win", async () => {
    await start()
    const report = await create()
    const answers = await Promise.all([resolve(report.id, { note: "a" }), resolve(report.id, { note: "b" })])
    expect(answers.map((answer) => answer.status).sort()).toEqual([200, 409])
  })

  it("resolves with an empty body, and refuses a bad note", async () => {
    await start()
    const report = await create()
    const tooLong = await resolve(report.id, { note: "x".repeat(2001) })
    expect(tooLong.status).toBe(400)
    const extra = await resolve(report.id, { note: "ok", status: "Open" })
    expect(extra.status).toBe(400)
    const notText = await resolve(report.id, { note: 5 })
    expect(notText.status).toBe(400)
    const missing = await resolve("20200101T000000Z-ffffff", {})
    expect(missing.status).toBe(404)
    const empty = await fetch(`${base()}/visual-issues/${report.id}/resolve`, { method: "POST", headers: { origin: ORIGIN } })
    expect(empty.status).toBe(200)
    expect(((await empty.json()) as VisualIssueReport).resolution?.note).toBe("")
  })

  it("answers 403 for a write from a foreign origin and writes nothing", async () => {
    await start()
    const foreign = { origin: "https://evil.example" }
    const created = await send(sendBody(), foreign)
    expect(created.status).toBe(403)
    expect(existsSync(path.join(dataDir, "visual-issues"))).toBe(false)
    const report = await create()
    const resolved = await resolve(report.id, { note: "x" }, foreign)
    expect(resolved.status).toBe(403)
    const read = await fetch(`${base()}/visual-issues`, { headers: foreign })
    expect(read.status).toBe(403)
    const picture = await fetch(`${base()}/visual-issues/${report.id}/picture.png`, { headers: foreign })
    expect(picture.status).toBe(403)
    // The report stays open.
    expect((await list()).open).toBe(1)
  })

  it("allows an origin of the operator list", async () => {
    await start({ allowedOrigins: ["https://editor.example"] })
    const response = await send(sendBody(), { origin: "https://editor.example" })
    expect(response.status).toBe(201)
    expect(response.headers.get("access-control-allow-origin")).toBe("https://editor.example")
  })

  it("answers the preflight of the page", async () => {
    await start()
    const response = await fetch(`${base()}/visual-issues`, {
      method: "OPTIONS",
      headers: { origin: ORIGIN, "access-control-request-method": "POST", "access-control-request-headers": "content-type" },
    })
    expect(response.status).toBe(204)
    expect(response.headers.get("access-control-allow-headers")).toBe("content-type")
  })

  it("answers 413 for a picture over 4 MB and writes nothing", async () => {
    await start()
    const response = await send(sendBody({ picture: bigPicture(VISUAL_ISSUE_PICTURE_LIMIT + 1) }))
    expect(response.status).toBe(413)
    expect(existsSync(path.join(dataDir, "visual-issues"))).toBe(false)
    // A picture of exactly 4 MB is still fine.
    const exact = await send(sendBody({ picture: bigPicture(VISUAL_ISSUE_PICTURE_LIMIT) }))
    expect(exact.status).toBe(201)
  })

  it("answers 413 for a body over the body limit", async () => {
    await start()
    const response = await send(sendBody({ picture: bigPicture(VISUAL_ISSUE_PICTURE_LIMIT * 2) }))
    expect(response.status).toBe(413)
    const note = await resolve((await create()).id, { note: "x".repeat(70 * 1024) })
    expect(note.status).toBe(413)
  })

  it("answers 400 for a bad comment, a bad picture, a bad field, and a bad body", async () => {
    await start()
    expect((await send(sendBody({ comment: "" }))).status).toBe(400)
    expect((await send(sendBody({ comment: "   " }))).status).toBe(400)
    expect((await send(sendBody({ comment: "x".repeat(VISUAL_ISSUE_COMMENT_LIMIT + 1) }))).status).toBe(400)
    expect((await send(sendBody({ comment: 5 }))).status).toBe(400)
    expect((await send(sendBody({ picture: "data:image/png;base64,AAAA" }))).status).toBe(400)
    expect((await send(sendBody({ picture: "http://example.com/a.png" }))).status).toBe(400)
    expect((await send(sendBody({ theme: "blue" }))).status).toBe(400)
    expect((await send(sendBody({ width: 0 }))).status).toBe(400)
    expect((await send(sendBody({ screen: "Editor Screen" }))).status).toBe(400)
    expect((await send(sendBody({ viewMode: "Wide" }))).status).toBe(400)
    expect((await send(sendBody({ status: "Resolved" }))).status).toBe(400)
    expect((await send("{not json")).status).toBe(400)
    expect((await send("[]")).status).toBe(400)
    expect(existsSync(path.join(dataDir, "visual-issues"))).toBe(false)
    // A comment of exactly 5,000 characters is fine.
    expect((await send(sendBody({ comment: "x".repeat(VISUAL_ISSUE_COMMENT_LIMIT) }))).status).toBe(201)
  })

  it("has no route that deletes or reopens a report", async () => {
    await start()
    const report = await create()
    await resolve(report.id, {})
    const removed = await fetch(`${base()}/visual-issues/${report.id}`, { method: "DELETE", headers: { origin: ORIGIN } })
    expect(removed.status).toBeGreaterThanOrEqual(400)
    const put = await fetch(`${base()}/visual-issues/${report.id}`, { method: "PUT", headers: { origin: ORIGIN } })
    expect(put.status).toBe(405)
    const reopen = await fetch(`${base()}/visual-issues/${report.id}/reopen`, { method: "POST", headers: { origin: ORIGIN } })
    expect(reopen.status).toBe(404)
    const post = await fetch(`${base()}/visual-issues/${report.id}`, { method: "POST", headers: { origin: ORIGIN } })
    expect(post.status).toBe(405)
    const one = await fetch(`${base()}/visual-issues/${report.id}`, { headers: { origin: ORIGIN } })
    expect(((await one.json()) as VisualIssueReport).status).toBe("Resolved")
  })

  it("keeps the reports after a restart", async () => {
    await start()
    const report = await create()
    await hub?.close()
    hub = undefined
    await start()
    expect((await list()).reports.map((item) => item.id)).toEqual([report.id])
  })
})

describe("visual issue rules", () => {
  it("reads the size of a PNG and refuses other bytes", () => {
    expect(pngSizeOf(Buffer.from(PNG_1X1, "base64"))).toEqual({ width: 1, height: 1 })
    expect(pngSizeOf(Buffer.from("not a png at all, but long enough"))).toBeNull()
    expect(pngSizeOf(Buffer.alloc(10))).toBeNull()
  })

  it("orders open reports first, then newest first", () => {
    const items = [
      { id: "b", status: "Resolved", createdAt: "2026-01-03T00:00:00.000Z" },
      { id: "a", status: "Open", createdAt: "2026-01-01T00:00:00.000Z" },
      { id: "c", status: "Open", createdAt: "2026-01-02T00:00:00.000Z" },
      { id: "d", status: "Resolved", createdAt: "2026-01-04T00:00:00.000Z" },
    ] as const
    expect([...items].sort(reportOrder).map((item) => item.id)).toEqual(["c", "a", "d", "b"])
  })

  it("knows the form of a report id", () => {
    expect(isVisualIssueId("20261123T101500Z-0a1b2c")).toBe(true)
    expect(isVisualIssueId("20261123T101500Z-0A1B2C")).toBe(false)
    expect(isVisualIssueId("../x")).toBe(false)
    expect(isVisualIssueId("")).toBe(false)
  })

  it("checks the fields of a send", () => {
    expect("value" in parseVisualIssueSend(sendBody())).toBe(true)
    expect(parseVisualIssueSend(null)).toEqual({ error: "The body must be a JSON object." })
    expect(parseVisualIssueSend(sendBody({ extra: 1 }))).toEqual({ error: 'The report field "extra" is not valid.' })
  })
})
