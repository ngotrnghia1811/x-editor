import { describe, expect, it } from "vitest"
import { DEFAULT_HUB_PORT, readHubPort } from "../src/hub-config"

// Part 6, test 1 of the brief: the default port constant, and the
// `X_EDITOR_HUB_PORT` override.
describe("hub port configuration", () => {
  it("defaults to the new unique port", () => {
    expect(DEFAULT_HUB_PORT).toBe(17017)
  })

  it("uses the default when X_EDITOR_HUB_PORT is unset", () => {
    expect(readHubPort({})).toBe(DEFAULT_HUB_PORT)
  })

  it("lets X_EDITOR_HUB_PORT override the default", () => {
    expect(readHubPort({ X_EDITOR_HUB_PORT: "4000" })).toBe(4000)
  })

  it("rejects a non-numeric X_EDITOR_HUB_PORT", () => {
    expect(() => readHubPort({ X_EDITOR_HUB_PORT: "not-a-number" })).toThrow(/must be a number/)
  })
})
