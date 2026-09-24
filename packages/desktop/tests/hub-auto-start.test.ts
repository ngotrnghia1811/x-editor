import { describe, expect, it } from "vitest"
import { buildLaunchStartFailureMessage, resolveHubAutoStart } from "../src/main/hub-auto-start"

// Round 20, C1 item 6: a failed "Act as hub" start at launch keeps the
// saved choice and shows the reason in the toggle error text.
describe("resolveHubAutoStart", () => {
  it("passes a running hub through with no failure", () => {
    const state = { enabled: true, address: { host: "0.0.0.0", port: 4321, lanAddresses: ["192.0.2.20"] }, error: null }
    expect(resolveHubAutoStart({ kind: "resolved", state })).toEqual({ displayState: state, failed: false })
  })

  it("shows a busy port as a launch failure, with the port-busy reason", () => {
    const result = resolveHubAutoStart({
      kind: "resolved",
      state: { enabled: false, address: null, error: "x-editor hub cannot start. Port 4321 is already in use." },
    })
    expect(result.failed).toBe(true)
    expect(result.displayState.enabled).toBe(false)
    expect(result.displayState.address).toBeNull()
    expect(result.displayState.error).toContain("The hub did not start when this application opened.")
    expect(result.displayState.error).toContain("Port 4321 is already in use.")
    expect(result.displayState.error).toContain("tries again at the next launch")
  })

  it("shows a rejected start as a launch failure, with the error message", () => {
    const result = resolveHubAutoStart({ kind: "rejected", message: "listen EACCES: permission denied 0.0.0.0:80" })
    expect(result.failed).toBe(true)
    expect(result.displayState).toEqual({
      enabled: false,
      address: null,
      error: buildLaunchStartFailureMessage("listen EACCES: permission denied 0.0.0.0:80"),
    })
  })

  it("still names a failure when the resolved state carries no reason", () => {
    const result = resolveHubAutoStart({ kind: "resolved", state: { enabled: false, address: null, error: null } })
    expect(result.failed).toBe(true)
    expect(result.displayState.error).toContain("The hub reported no reason for the failure.")
  })
})

describe("buildLaunchStartFailureMessage", () => {
  it("uses plain sentences with no contraction", () => {
    const message = buildLaunchStartFailureMessage("A reason.")
    expect(message).toBe(
      "The hub did not start when this application opened. A reason. The application tries again at the next launch. Check the box to try now.",
    )
    expect(message).not.toMatch(/n't|'s |;/)
  })
})
