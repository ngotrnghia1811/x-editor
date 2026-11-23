import { mkdtemp, readdir, rm } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { startHub, type Hub } from "@x-editor/hub"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import {
  buildVisualIssueListUrl,
  buildVisualIssuePictureUrl,
  buildVisualIssueResolveUrl,
  buildVisualIssueSendUrl,
  listVisualIssuesFromMain,
  MAX_PICTURE_BYTES,
  MAX_SEND_BYTES,
  readVisualIssuePictureFromMain,
  resolveVisualIssueFromMain,
  sendVisualIssueFromMain,
} from "../src/main/hub-visual-issues"

// A real PNG of 1 x 1 pixel.
const PNG_1X1 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII="
const ID = "20261123T101500Z-0a1b2c"

function report(extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    picture: `data:image/png;base64,${PNG_1X1}`,
    comment: "The count is cut off.",
    screen: "editor",
    document: "Notes",
    viewMode: "Editor",
    width: 1024,
    height: 768,
    theme: "dark",
    ...extra,
  }
}

describe("visual issue URLs (Unit 34E)", () => {
  it("maps a ws: or wss: hub address to the report endpoints", () => {
    expect(buildVisualIssueListUrl("ws://192.0.2.20:17017", null)).toBe("http://192.0.2.20:17017/visual-issues")
    expect(buildVisualIssueListUrl("ws://192.0.2.20:17017", "open")).toBe("http://192.0.2.20:17017/visual-issues?status=open")
    expect(buildVisualIssueListUrl("wss://hub.example/", "resolved")).toBe("https://hub.example/visual-issues?status=resolved")
    expect(buildVisualIssueSendUrl("ws://127.0.0.1:1")).toBe("http://127.0.0.1:1/visual-issues")
    expect(buildVisualIssuePictureUrl("ws://127.0.0.1:1", ID)).toBe(`http://127.0.0.1:1/visual-issues/${ID}/picture.png`)
    expect(buildVisualIssueResolveUrl("ws://127.0.0.1:1", ID)).toBe(`http://127.0.0.1:1/visual-issues/${ID}/resolve`)
  })

  it("refuses another scheme, a user name, a bad status, and an id that the hub never made", () => {
    expect(buildVisualIssueListUrl("http://127.0.0.1:1", null)).toBeNull()
    expect(buildVisualIssueSendUrl("ws://user:secret@127.0.0.1:1")).toBeNull()
    expect(buildVisualIssueListUrl("ws://127.0.0.1:1", "all")).toBeNull()
    expect(buildVisualIssueListUrl("ws://127.0.0.1:1", 7)).toBeNull()
    for (const id of ["", "../x", "not-an-id", 42, `${ID}/x`, "20261123T101500Z-0A1B2C"]) {
      expect(buildVisualIssuePictureUrl("ws://127.0.0.1:1", id), JSON.stringify(id)).toBeNull()
      expect(buildVisualIssueResolveUrl("ws://127.0.0.1:1", id), JSON.stringify(id)).toBeNull()
    }
  })

  it("has a send cap that fits a picture of 4 MB", () => {
    // 4 MB as base64 is about 5.6 MB, so the cap must be larger.
    expect(MAX_SEND_BYTES).toBeGreaterThan(Math.ceil((4 * 1024 * 1024 * 4) / 3) + 1024)
    expect(MAX_PICTURE_BYTES).toBe(4 * 1024 * 1024)
  })
})

// A real hub with its origin policy on and Drive off. The main process sends
// no Origin header, the same as the trash.
describe("visual issues from the main process against a real hub (Unit 34E)", () => {
  let dataDir: string
  let hub: Hub
  let hubUrl: string

  beforeEach(async () => {
    dataDir = await mkdtemp(path.join(os.tmpdir(), "x-editor-desktop-visual-issues-"))
    hub = await startHub({ host: "127.0.0.1", port: 0, dataDir, allowedOrigins: [], drive: null })
    hubUrl = `ws://127.0.0.1:${hub.port}`
  })

  afterEach(async () => {
    await hub.close()
    await rm(dataDir, { recursive: true, force: true })
  })

  it("sends a report, lists it, reads its picture, and resolves it", async () => {
    const sent = await sendVisualIssueFromMain(hubUrl, report())
    expect(sent?.status).toBe(201)
    const id = (sent?.body as { id: string }).id

    const listed = await listVisualIssuesFromMain(hubUrl, "open")
    expect(listed?.status).toBe(200)
    expect((listed?.body as { open: number; reports: Array<{ id: string }> }).reports.map((item) => item.id)).toEqual([id])

    const picture = await readVisualIssuePictureFromMain(hubUrl, id)
    expect(picture).toEqual({ status: 200, body: { dataUrl: `data:image/png;base64,${PNG_1X1}` } })

    const resolved = await resolveVisualIssueFromMain(hubUrl, id, "Fixed.")
    expect(resolved?.status).toBe(200)
    expect((resolved?.body as { resolution: { note: string } }).resolution.note).toBe("Fixed.")
    const again = await resolveVisualIssueFromMain(hubUrl, id, "")
    expect(again?.status).toBe(409)
    const missing = await readVisualIssuePictureFromMain(hubUrl, "20200101T000000Z-ffffff")
    expect(missing?.status).toBe(404)
  })

  it("answers 413 for a body over the cap with no call to the hub", async () => {
    const huge = report({ picture: `data:image/png;base64,${"A".repeat(MAX_SEND_BYTES)}` })
    const answer = await sendVisualIssueFromMain(hubUrl, huge)
    expect(answer?.status).toBe(413)
    await expect(readdir(path.join(dataDir, "visual-issues"))).rejects.toThrow()
    // A body just under the cap is not refused by the main process: the hub
    // answers (it refuses the picture, which is no PNG, with 400 or 413).
    const near = report({ picture: `data:image/png;base64,${"A".repeat(MAX_SEND_BYTES - 1024)}` })
    const nearAnswer = await sendVisualIssueFromMain(hubUrl, near)
    expect([400, 413]).toContain(nearAnswer?.status)
  })

  it("passes on a hub refusal, for example a bad comment", async () => {
    const answer = await sendVisualIssueFromMain(hubUrl, report({ comment: "" }))
    expect(answer?.status).toBe(400)
  })

  it("resolves null, and does not throw, for a refused value or a hub that is not running", async () => {
    expect(await sendVisualIssueFromMain("http://127.0.0.1:1", report())).toBeNull()
    expect(await sendVisualIssueFromMain(hubUrl, "text")).toBeNull()
    expect(await sendVisualIssueFromMain(hubUrl, [1])).toBeNull()
    expect(await resolveVisualIssueFromMain(hubUrl, "../x", "")).toBeNull()
    expect(await resolveVisualIssueFromMain(hubUrl, ID, 5)).toBeNull()
    expect(await readVisualIssuePictureFromMain(hubUrl, 5)).toBeNull()
    expect(await listVisualIssuesFromMain(hubUrl, "all")).toBeNull()
    await hub.close()
    expect(await listVisualIssuesFromMain(hubUrl, null)).toBeNull()
    expect(await sendVisualIssueFromMain(hubUrl, report())).toBeNull()
    hub = await startHub({ host: "127.0.0.1", port: 0, dataDir, allowedOrigins: [], drive: null })
  })
})
