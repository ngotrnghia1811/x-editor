import { afterEach, describe, expect, it, vi } from "vitest"
import { webAppStatusLines } from "../src/collab/web-app-status"
import { HUB_LOGIN_MESSAGE, HUB_UNREACHABLE_MESSAGE, UPLOAD_LIMIT_BYTES } from "../src/files/host-files-bridge"
import { fileStorageText } from "../src/settings/file-storage-section"
import { combinedProgress, createHubFilesBridge, hubStatusForPage, readDriveAnswer, readUploadLines, unreachableStatus } from "../src/web-app/hub-files-bridge"
import { hubUrlForPage, isHubWebApp, webAppMachineName } from "../src/web-app/web-app-mode"

// Unit 26C-1: the pure rules of the iPad web app in the editor.

describe("web-app mode", () => {
  it("starts only on a page with the marker of the hub", () => {
    const withMarker = { querySelector: (selector: string) => (selector === 'meta[name="x-editor-web-app"][content="hub"]' ? ({} as Element) : null) }
    const without = { querySelector: () => null }
    expect(isHubWebApp(withMarker)).toBe(true)
    expect(isHubWebApp(without)).toBe(false)
    expect(isHubWebApp(null)).toBe(false)
  })

  it("uses the origin of the page as the hub address", () => {
    expect(hubUrlForPage({ protocol: "https:", host: "my-mac.local:17018" })).toBe("wss://my-mac.local:17018")
    expect(hubUrlForPage({ protocol: "http:", host: "127.0.0.1:5173" })).toBe("ws://127.0.0.1:5173")
  })

  it("names an iPad that reports a Mac in its user agent", () => {
    const ipadOs = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Safari/605.1.15"
    expect(webAppMachineName(ipadOs, 5)).toBe("iPad")
    expect(webAppMachineName(ipadOs, 0)).toBe("Web app")
    expect(webAppMachineName("Mozilla/5.0 (iPad; CPU OS 18_0 like Mac OS X)", 5)).toBe("iPad")
    expect(webAppMachineName("Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X)", 5)).toBe("iPhone")
  })
})

describe("upload through the hub", () => {
  it("reads complete NDJSON lines only, and goes on from the offset", () => {
    const first = readUploadLines('{"progress":{"sent":10,"total":100}}\n{"progress":{"sent":40,"tot', 0)
    expect(first.progress).toEqual({ sent: 10, total: 100 })
    expect(first.answer).toBeNull()
    const text = '{"progress":{"sent":10,"total":100}}\n{"progress":{"sent":40,"total":100}}\nbroken\n{"answer":{"ok":true}}\n'
    const second = readUploadLines(text, first.offset)
    expect(second.progress).toEqual({ sent: 40, total: 100 })
    expect(second.answer).toEqual({ ok: true })
    expect(second.offset).toBe(text.length)
  })

  it("gives each part of the upload one half of the bar", () => {
    expect(combinedProgress(0, 0, 100)).toBe(0)
    expect(combinedProgress(100, 0, 100)).toBe(50)
    expect(combinedProgress(100, 100, 100)).toBe(100)
    expect(combinedProgress(500, -3, 100)).toBe(50)
    expect(combinedProgress(5, 5, 0)).toBe(0)
  })

  it("turns a login failure of the hub into the sentence for the hub machine", () => {
    expect(readDriveAnswer({ ok: false, kind: "login-needed", message: "Open Settings, File storage, and log in again." })).toEqual({ ok: false, kind: "login-needed", message: HUB_LOGIN_MESSAGE })
    expect(readDriveAnswer({ ok: false, kind: "too-large", message: "The file is larger than 100 MB." })).toEqual({ ok: false, kind: "too-large", message: "The file is larger than 100 MB." })
    expect(readDriveAnswer({ ok: false, kind: "strange" })).toMatchObject({ ok: false, kind: "other" })
    expect(readDriveAnswer("nonsense")).toMatchObject({ ok: false, kind: "other" })
    expect(readDriveAnswer({ ok: true, file: { driveId: "d1" }, folderId: "f1" })).toEqual({ ok: true, file: { driveId: "d1" }, folderId: "f1" })
  })

  it("keeps the 100 MB limit of the hub, names the iPad as the machine, and the hub machine apart", () => {
    const status = hubStatusForPage({ available: true, unavailableReason: null, state: "logged-in", email: "u@example.com", protection: "safe-storage", machineName: "my-mac", limitBytes: 100 * 1024 * 1024, cacheBytes: 5, message: null }, "iPad")
    expect(status).toMatchObject({ machineName: "iPad", hubMachineName: "my-mac", limitBytes: UPLOAD_LIMIT_BYTES, protection: null, cacheBytes: 0 })
    expect(hubStatusForPage(null, "iPad")).toEqual(unreachableStatus("iPad"))
    expect(unreachableStatus("iPad")).toMatchObject({ available: false, unavailableReason: HUB_UNREACHABLE_MESSAGE })
  })
})

describe("Settings text of the web app", () => {
  it("shows File storage of the hub machine with no button on the iPad", () => {
    const base = { available: true, unavailableReason: null, email: "u@example.com", protection: null, machineName: "iPad", hubMachineName: "my-mac", limitBytes: UPLOAD_LIMIT_BYTES, cacheBytes: 0, message: null }
    const on = fileStorageText({ ...base, state: "logged-in" }, true, true)
    expect(on).toMatchObject({ state: "hub", showLogin: false, showLogout: false, showCache: false })
    expect(on.summary).toBe("Files go through my-mac, the machine that acts as hub. It is logged in to Google as u@example.com.")
    const off = fileStorageText({ ...base, state: "logged-out" }, true, true)
    expect(off).toMatchObject({ state: "hub-logged-out", showLogin: false })
    expect(off.summary).toContain("On that machine, open Settings, File storage, and press Log in.")
    expect(fileStorageText(unreachableStatus("iPad"), true, true)).toMatchObject({ state: "unavailable", summary: HUB_UNREACHABLE_MESSAGE })
  })

  it("names the state of the web app, its setup page, and the end of its certificate on the desktop", () => {
    expect(webAppStatusLines(undefined)).toEqual([])
    expect(
      webAppStatusLines({ status: "on", url: "https://my-mac.local:17018", setupUrl: "http://my-mac.local:17017/ipad-setup", certificateExpiresAt: "2028-01-05T10:00:00.000Z", reason: null }),
    ).toEqual([
      { kind: "state", text: "iPad web app: on at https://my-mac.local:17018" },
      { kind: "setup", text: "Setup page for the iPad: http://my-mac.local:17017/ipad-setup" },
      { kind: "expiry", text: "Certificate valid until 2028-01-05." },
    ])
    expect(webAppStatusLines({ status: "off", url: null, setupUrl: "http://192.0.2.14:17017/ipad-setup", certificateExpiresAt: null, reason: "No certificate." })[0]).toEqual({ kind: "state", text: "iPad web app: off. No certificate." })
    expect(webAppStatusLines({ status: "error", url: null, setupUrl: null, certificateExpiresAt: "2028-01-05T10:00:00.000Z", reason: "Port 17018 is in use." }).map((line) => line.kind)).toEqual(["state", "expiry"])
  })
})

// Unit 27A: Remove and its Undo on the iPad go to the hub.
describe("Remove through the hub", () => {
  afterEach(() => vi.unstubAllGlobals())

  it("posts to /files/remove/<id> and /files/restore/<id>, and reads the answer of the hub", async () => {
    const calls: Array<[string, string | undefined]> = []
    const answers = [{ answer: { ok: true } }, { answer: { ok: false, kind: "not-found", message: "Gone." } }]
    vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
      calls.push([url, init?.method])
      return new Response(JSON.stringify(answers.shift()), { status: 200 })
    })
    const bridge = createHubFilesBridge({ origin: "https://hub.local:17018", machineName: "iPad" })
    expect(await bridge.setTrashed("abc 1", true)).toEqual({ ok: true })
    expect(await bridge.setTrashed("abc", false)).toEqual({ ok: false, kind: "not-found", message: "Gone." })
    expect(calls).toEqual([
      ["https://hub.local:17018/files/remove/abc%201", "POST"],
      ["https://hub.local:17018/files/restore/abc", "POST"],
    ])
  })

  it("names the hub when it does not answer, and when its answer is not readable", async () => {
    vi.stubGlobal("fetch", async () => {
      throw new TypeError("Load failed")
    })
    const bridge = createHubFilesBridge({ origin: "https://hub.local:17018", machineName: "iPad" })
    expect(await bridge.setTrashed("abc", true)).toEqual({ ok: false, kind: "network", message: HUB_UNREACHABLE_MESSAGE })
    vi.stubGlobal("fetch", async () => new Response("<html>", { status: 502 }))
    expect(await bridge.setTrashed("abc", true)).toEqual({ ok: false, kind: "server", message: "The hub answered 502." })
  })
})
