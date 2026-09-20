import { describe, expect, it } from "vitest"
import { buildPortBusyMessage } from "../src/port-busy-message"

// Part 6, test 3 of the brief: the message must name the port, the PID,
// and a `kill` command, and must still be useful with no PID at all.
describe("buildPortBusyMessage", () => {
  it("names the port, the pid, and a kill command when the holder is known", () => {
    const detail = "PID  STARTED                       COMMAND\n50410 Mon Sep 14 20:58:17 2026 tsx src/index.ts"
    const message = buildPortBusyMessage(17017, 50410, detail)
    expect(message).toContain("17017")
    expect(message).toContain("50410")
    expect(message).toContain("kill 50410")
    expect(message).toContain(detail)
  })

  it("still returns a useful message when the pid is unknown", () => {
    const message = buildPortBusyMessage(17017, null, null)
    expect(message).toContain("17017")
    expect(message.toLowerCase()).toContain("could not be identified")
    expect(message).not.toContain("kill null")
  })
})
