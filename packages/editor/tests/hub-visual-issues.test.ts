import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import {
  NOT_SENT_NO_HUB_MESSAGE,
  listIssuesOnHub,
  parseListAnswer,
  parsePictureAnswer,
  parseResolveAnswer,
  parseSendAnswer,
  readIssuePictureOnHub,
  resolveIssueOnHub,
  sendIssueToHub,
  type IssueSend,
} from "../src/workspace/hub-visual-issues"

// Unit 34E: the editor reads every answer of the hub as untrusted.

const ID = "20261123T101500Z-aaaaaa"
const REPORT = {
  version: 1,
  id: ID,
  status: "Open",
  comment: "Cut off.",
  screen: "editor",
  document: null,
  viewMode: null,
  window: { width: 800, height: 600 },
  theme: "dark",
  createdAt: "2026-11-23T10:15:00.000Z",
  picture: { file: "picture.png", width: 10, height: 10, bytes: 100 },
  resolution: null,
}
const SEND: IssueSend = {
  picture: "data:image/png;base64,AAAA",
  comment: "Cut off.",
  screen: "editor",
  document: null,
  viewMode: null,
  width: 800,
  height: 600,
  theme: "dark",
}

describe("the answer of a send", () => {
  it("accepts 201 with a report", () => {
    const result = parseSendAnswer({ status: 201, body: REPORT })
    expect(result.ok && result.value.id).toBe(ID)
  })

  it("names the reason for a refusal, and says the issue was not sent", () => {
    const tooLarge = parseSendAnswer({ status: 413, body: { error: "x" } })
    expect(tooLarge).toEqual({ ok: false, message: "The issue was not sent. The picture is larger than 4 MB. Select a smaller area." })
    const bad = parseSendAnswer({ status: 400, body: { error: "Write a comment of 1 to 5000 characters." } })
    expect(bad).toEqual({ ok: false, message: "The issue was not sent. Write a comment of 1 to 5000 characters." })
    const foreign = parseSendAnswer({ status: 403, body: null })
    expect(!foreign.ok && foreign.message).toContain("The issue was not sent.")
    expect(!foreign.ok && foreign.message).toContain("refused")
    const none = parseSendAnswer(null)
    expect(!none.ok && none.message).toContain("The hub did not answer")
  })

  it("reads the plain greeting of an older hub as no support", () => {
    const old = parseSendAnswer({ status: 200, body: null })
    expect(!old.ok && old.message).toContain("Update x-editor on the hub machine")
  })

  it("refuses a 201 with a body that is no report", () => {
    expect(parseSendAnswer({ status: 201, body: { id: "x" } }).ok).toBe(false)
  })
})

describe("the answers of the list, the resolve, and the picture", () => {
  it("reads the list, and an older hub as no support", () => {
    const list = parseListAnswer({ status: 200, body: { open: 1, resolved: 0, reports: [REPORT] } })
    expect(list.ok && list.value.open).toBe(1)
    const old = parseListAnswer({ status: 200, body: null })
    expect(!old.ok && old.message).toContain("Update x-editor")
    expect(parseListAnswer(null).ok).toBe(false)
  })

  it("reads a resolve, a second resolve, and a missing report", () => {
    const resolved = { ...REPORT, status: "Resolved", resolution: { note: "ok", at: "2026-11-24T00:00:00.000Z" } }
    const ok = parseResolveAnswer({ status: 200, body: resolved })
    expect(ok.ok && ok.value.resolution?.note).toBe("ok")
    expect(parseResolveAnswer({ status: 409, body: null })).toEqual({ ok: false, message: "This report is resolved already." })
    expect(parseResolveAnswer({ status: 404, body: null })).toEqual({ ok: false, message: "The hub has no report with this id." })
  })

  it("reads a picture data address only", () => {
    const ok = parsePictureAnswer({ status: 200, body: { dataUrl: "data:image/png;base64,AAAA" } })
    expect(ok.ok && ok.value).toBe("data:image/png;base64,AAAA")
    expect(parsePictureAnswer({ status: 200, body: { dataUrl: "http://example.com/a.png" } }).ok).toBe(false)
    expect(parsePictureAnswer({ status: 404, body: null }).ok).toBe(false)
  })
})

describe("the requests", () => {
  // The editor tests run under plain Node, so `window` is a stub. The
  // desktop bridge is `window.xEditorHostHub`.
  beforeEach(() => {
    vi.stubGlobal("window", {})
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it("keeps the drawing: a send with no hub address fails with a clear message and no request", async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal("fetch", fetchMock)
    expect(await sendIssueToHub(null, SEND)).toEqual({ ok: false, message: NOT_SENT_NO_HUB_MESSAGE })
    expect(fetchMock).not.toHaveBeenCalled()
    expect((await listIssuesOnHub(null)).ok).toBe(false)
    expect((await resolveIssueOnHub(null, ID, "")).ok).toBe(false)
    expect((await readIssuePictureOnHub(null, ID)).ok).toBe(false)
  })

  it("sends with fetch in a browser tab, and says so when the hub is away", async () => {
    const fetchMock = vi.fn().mockRejectedValue(new TypeError("fetch failed"))
    vi.stubGlobal("fetch", fetchMock)
    const result = await sendIssueToHub("ws://127.0.0.1:17017", SEND)
    expect(result.ok).toBe(false)
    expect(!result.ok && result.message).toContain("The issue was not sent.")
    expect(fetchMock).toHaveBeenCalledTimes(1)
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit]
    expect(url).toBe("http://127.0.0.1:17017/visual-issues")
    expect(init.method).toBe("POST")
    expect(JSON.parse(String(init.body))).toEqual(SEND)
  })

  it("uses the bridge of the desktop app when it exists", async () => {
    const sendVisualIssue = vi.fn().mockResolvedValue({ status: 201, body: REPORT })
    const listVisualIssues = vi.fn().mockResolvedValue({ status: 200, body: { reports: [REPORT] } })
    const resolveVisualIssue = vi.fn().mockResolvedValue({ status: 409, body: null })
    const readVisualIssuePicture = vi.fn().mockResolvedValue({ status: 200, body: { dataUrl: "data:image/png;base64,AAAA" } })
    vi.stubGlobal("window", { xEditorHostHub: { sendVisualIssue, listVisualIssues, resolveVisualIssue, readVisualIssuePicture } })
    const fetchMock = vi.fn()
    vi.stubGlobal("fetch", fetchMock)
    const hub = "ws://127.0.0.1:17017"
    expect((await sendIssueToHub(hub, SEND)).ok).toBe(true)
    expect(sendVisualIssue).toHaveBeenCalledWith(hub, SEND)
    expect((await listIssuesOnHub(hub)).ok).toBe(true)
    expect(listVisualIssues).toHaveBeenCalledWith(hub, null)
    expect((await resolveIssueOnHub(hub, ID, "note")).ok).toBe(false)
    expect(resolveVisualIssue).toHaveBeenCalledWith(hub, ID, "note")
    expect((await readIssuePictureOnHub(hub, ID)).ok).toBe(true)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it("never rejects when the bridge throws", async () => {
    vi.stubGlobal("window", { xEditorHostHub: { sendVisualIssue: vi.fn().mockRejectedValue(new Error("ipc closed")) } })
    const result = await sendIssueToHub("ws://127.0.0.1:17017", SEND)
    expect(result.ok).toBe(false)
  })
})
