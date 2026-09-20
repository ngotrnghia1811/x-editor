import { describe, expect, it } from "vitest"
import { isNodeVersionSupported, MINIMUM_NODE_VERSION } from "../../../scripts/check-node-version.mjs"

// Part 6, test 2 of the brief: below the minimum, equal to it, above it,
// and a pre-release string, because Node ships those too.
describe("isNodeVersionSupported", () => {
  it("rejects the exact version that broke on Ubuntu 24.04", () => {
    expect(isNodeVersionSupported("18.19.1", MINIMUM_NODE_VERSION)).toBe(false)
  })

  it("accepts a version equal to the minimum", () => {
    expect(isNodeVersionSupported(MINIMUM_NODE_VERSION, MINIMUM_NODE_VERSION)).toBe(true)
  })

  it("accepts a version above the minimum", () => {
    expect(isNodeVersionSupported("26.7.0", MINIMUM_NODE_VERSION)).toBe(true)
  })

  it("accepts a pre-release version string above the minimum", () => {
    expect(isNodeVersionSupported("22.0.0-nightly20260101", MINIMUM_NODE_VERSION)).toBe(true)
  })

  it("rejects a pre-release version string below the minimum", () => {
    expect(isNodeVersionSupported("18.0.0-nightly20240101", MINIMUM_NODE_VERSION)).toBe(false)
  })
})
