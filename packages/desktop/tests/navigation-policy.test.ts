import path from "node:path"
import { pathToFileURL } from "node:url"
import { describe, expect, it } from "vitest"
import { isAllowedNavigationTarget, isSafeExternalUrl, isTrustedIpcSender, type AppPageLocation } from "../src/main/navigation-policy"

// Round 18 audit minor fix: only the app's own editor page can load in the
// app window, and only a web or mail link can leave the app.
describe("isAllowedNavigationTarget, packaged file:// page", () => {
  // A path with a space, the way a macOS bundle path looks.
  const indexHtmlPath = path.join(path.sep, "Applications", "x-editor.app", "Contents", "Resources", "editor", "index.html")
  const appPage: AppPageLocation = { kind: "file", indexHtmlPath }
  const indexUrl = pathToFileURL(indexHtmlPath).href

  it("allows the exact editor index.html, with or without a query string and a hash", () => {
    expect(isAllowedNavigationTarget(indexUrl, appPage)).toBe(true)
    expect(isAllowedNavigationTarget(`${indexUrl}?room=abc&diagnostics=1`, appPage)).toBe(true)
    expect(isAllowedNavigationTarget(`${indexUrl}#section`, appPage)).toBe(true)
  })

  it("allows a URL that resolves to the same file through a .. segment", () => {
    const roundabout = pathToFileURL(path.join(path.dirname(indexHtmlPath), "..", "editor", "index.html")).href
    expect(isAllowedNavigationTarget(roundabout, appPage)).toBe(true)
  })

  it("refuses every other file:// URL, including a sibling file and a system file", () => {
    expect(isAllowedNavigationTarget(pathToFileURL(path.join(path.dirname(indexHtmlPath), "other.html")).href, appPage)).toBe(
      false
    )
    expect(isAllowedNavigationTarget("file:///etc/passwd", appPage)).toBe(false)
    expect(isAllowedNavigationTarget("file://some-host/Applications/x-editor.app/index.html", appPage)).toBe(false)
  })

  it("refuses a web URL and a malformed URL", () => {
    expect(isAllowedNavigationTarget("https://example.com/", appPage)).toBe(false)
    expect(isAllowedNavigationTarget("not a url", appPage)).toBe(false)
  })
})

describe("isAllowedNavigationTarget, development server", () => {
  const appPage: AppPageLocation = { kind: "dev-server", origin: "http://localhost:5173" }

  it("allows any page on the dev server origin", () => {
    expect(isAllowedNavigationTarget("http://localhost:5173/?room=abc", appPage)).toBe(true)
  })

  it("refuses a look-alike port, another host, and every file:// URL", () => {
    expect(isAllowedNavigationTarget("http://localhost:51730/", appPage)).toBe(false)
    expect(isAllowedNavigationTarget("http://127.0.0.1:5173/", appPage)).toBe(false)
    expect(isAllowedNavigationTarget("file:///etc/passwd", appPage)).toBe(false)
  })
})

describe("isSafeExternalUrl", () => {
  it("allows web and mail links", () => {
    expect(isSafeExternalUrl("https://example.com/page")).toBe(true)
    expect(isSafeExternalUrl("http://example.com/page")).toBe(true)
    expect(isSafeExternalUrl("mailto:someone@example.com")).toBe(true)
  })

  it("refuses a file URL, a script URL, a custom scheme, and a malformed URL", () => {
    expect(isSafeExternalUrl("file:///System/Applications/Calculator.app")).toBe(false)
    expect(isSafeExternalUrl("javascript:alert(1)")).toBe(false)
    expect(isSafeExternalUrl("vscode://file/etc/passwd")).toBe(false)
    expect(isSafeExternalUrl("not a url")).toBe(false)
  })
})

// Unit 26B-fix, F10: the Files channels answer only the top frame of the
// main window, and only while it shows the app page.
// Unit 27C, W3: a document link (`x-editor://doc/<id>`) opens its document
// inside the page. If a click ever reached the window as a navigation or a
// window open, the window must stay on the app page, and the operating
// system must not get the custom scheme.
describe("a document link never leaves the page", () => {
  const appPage: AppPageLocation = { kind: "file", indexHtmlPath: path.join(path.sep, "app", "editor", "index.html") }
  const link = "x-editor://doc/6f1c2b3a-1111-4222-8333-944445555666"

  it("is neither an allowed navigation nor a safe external address", () => {
    expect(isAllowedNavigationTarget(link, appPage)).toBe(false)
    expect(isAllowedNavigationTarget(link, { kind: "dev-server", origin: "http://localhost:5173" })).toBe(false)
    expect(isSafeExternalUrl(link)).toBe(false)
  })
})

describe("isTrustedIpcSender", () => {
  const indexHtmlPath = path.join(path.sep, "Applications", "x-editor.app", "Contents", "Resources", "editor", "index.html")
  const appPage: AppPageLocation = { kind: "file", indexHtmlPath }
  const appUrl = `${pathToFileURL(indexHtmlPath).href}?room=r1`

  it("accepts the top frame of the main window on the app page", () => {
    expect(isTrustedIpcSender({ frameUrl: appUrl, isMainWindow: true, isMainFrame: true }, appPage)).toBe(true)
    expect(isTrustedIpcSender({ frameUrl: "http://localhost:5173/?diagnostics=1", isMainWindow: true, isMainFrame: true }, { kind: "dev-server", origin: "http://localhost:5173" })).toBe(true)
  })

  it("refuses a child frame, another window, another page, and a frame with no address", () => {
    expect(isTrustedIpcSender({ frameUrl: appUrl, isMainWindow: true, isMainFrame: false }, appPage)).toBe(false)
    expect(isTrustedIpcSender({ frameUrl: appUrl, isMainWindow: false, isMainFrame: true }, appPage)).toBe(false)
    expect(isTrustedIpcSender({ frameUrl: "data:text/html,<p>x</p>", isMainWindow: true, isMainFrame: true }, appPage)).toBe(false)
    expect(isTrustedIpcSender({ frameUrl: "https://example.com/", isMainWindow: true, isMainFrame: true }, appPage)).toBe(false)
    expect(isTrustedIpcSender({ frameUrl: null, isMainWindow: true, isMainFrame: true }, appPage)).toBe(false)
  })
})
