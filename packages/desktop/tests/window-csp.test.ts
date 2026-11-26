import { describe, expect, it } from "vitest"
import { CONTENT_SECURITY_POLICY } from "../src/main/window-csp"

// Unit 37D, Q-A 27.1 (user choice "Allow https pictures"): the window loads
// `https:` pictures and nothing else new. These tests read the real policy
// string and prove that each other rule stays as it was.

function directives(policy: string): Map<string, string[]> {
  const map = new Map<string, string[]>()
  for (const part of policy.split(";")) {
    const [name, ...sources] = part.trim().split(/\s+/)
    if (name !== undefined && name !== "") map.set(name, sources)
  }
  return map
}

const policy = directives(CONTENT_SECURITY_POLICY)

describe("Content-Security-Policy of the desktop window (unit 37D)", () => {
  it("allows https pictures and keeps the old image sources", () => {
    expect(policy.get("img-src")).toEqual(["'self'", "data:", "x-editor-file:", "x-editor-image:", "https:"])
  })

  it("blocks http pictures and a picture from any host", () => {
    const sources = policy.get("img-src") ?? []
    expect(sources).not.toContain("http:")
    expect(sources).not.toContain("*")
    expect(sources).not.toContain("blob:")
  })

  it("keeps scripts on the own bundle: no https:, no http:, no unsafe-eval, no unsafe-inline", () => {
    expect(policy.get("script-src")).toEqual(["'self'"])
    expect(policy.get("default-src")).toEqual(["'self'"])
  })

  it("leaves connect-src, style-src, and font-src as they were", () => {
    expect(policy.get("connect-src")).toEqual(["'self'", "ws:", "wss:"])
    expect(policy.get("style-src")).toEqual(["'self'", "'unsafe-inline'"])
    expect(policy.get("font-src")).toEqual(["'self'", "data:"])
  })

  it("has the same six directives as before and no other", () => {
    expect([...policy.keys()]).toEqual(["default-src", "script-src", "style-src", "img-src", "font-src", "connect-src"])
  })

  it("lists https: in the image source only", () => {
    for (const [name, sources] of policy) {
      if (name === "img-src") continue
      expect(sources, name).not.toContain("https:")
      expect(sources, name).not.toContain("http:")
      expect(sources, name).not.toContain("*")
    }
  })

  it("is the exact policy text", () => {
    expect(CONTENT_SECURITY_POLICY).toBe(
      "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: x-editor-file: x-editor-image: https:; font-src 'self' data:; connect-src 'self' ws: wss:",
    )
  })
})
