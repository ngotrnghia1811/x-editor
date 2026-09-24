import { describe, expect, it } from "vitest"
// Relative path, not a package name: `scripts/remote-sync-result.mjs` is
// not part of any workspace package, the same reason
// `scripts/remote-sync-client.mjs` itself reaches `@x-editor/sync` and
// this package's own `tests/test-helpers.ts` by a relative path instead
// of a bare specifier. Plain JavaScript, so Vitest loads it with no
// TypeScript transform needed.
import {
  findAndParseResultLine,
  formatFailureLine,
  formatSuccessLine,
  parseResultLine,
} from "../../../scripts/remote-sync-result.mjs"

// Part 3, test 6 of the brief: "The remote-client JSON output shape.
// Assert a success line and a failure line parse correctly."
describe("remote-sync-result", () => {
  it("formats and parses a success line", () => {
    const line = formatSuccessLine({
      room: "room-a",
      hubUrl: "ws://127.0.0.1:1234",
      insertedText: "hello",
      textBeforeInsert: "",
      finalConnectionState: "synced",
      tookMs: 42,
    })

    expect(() => JSON.parse(line)).not.toThrow()
    const parsed = parseResultLine(line)
    expect(parsed).toEqual({
      ok: true,
      room: "room-a",
      hubUrl: "ws://127.0.0.1:1234",
      insertedText: "hello",
      textBeforeInsert: "",
      finalConnectionState: "synced",
      tookMs: 42,
    })
  })

  it("adds the round 20 fields only when the caller sets them", () => {
    const line = formatSuccessLine({
      room: "r",
      hubUrl: "ws://x",
      insertedText: "B",
      textBeforeInsert: "A",
      finalConnectionState: "synced",
      tookMs: 5,
      finalText: "AB",
      waitedFor: ["A"],
      syncMs: 2,
      waitMs: 1,
    })
    expect(parseResultLine(line)).toEqual({
      ok: true,
      room: "r",
      hubUrl: "ws://x",
      insertedText: "B",
      textBeforeInsert: "A",
      finalConnectionState: "synced",
      tookMs: 5,
      finalText: "AB",
      waitedFor: ["A"],
      syncMs: 2,
      waitMs: 1,
    })
  })

  it("formats and parses a failure line", () => {
    const line = formatFailureLine({ error: "Timed out waiting for synced", finalConnectionState: "connecting" })
    const parsed = parseResultLine(line)
    expect(parsed).toEqual({ ok: false, error: "Timed out waiting for synced", finalConnectionState: "connecting" })
  })

  it("defaults finalConnectionState to null on a failure line when omitted", () => {
    const line = formatFailureLine({ error: "boom" })
    const parsed = parseResultLine(line)
    expect(parsed).toEqual({ ok: false, error: "boom", finalConnectionState: null })
  })

  it("throws a clear error for a line that is not JSON", () => {
    expect(() => parseResultLine("not json")).toThrow(/not valid JSON/)
  })

  it("throws a clear error for a success-shaped line missing a required field", () => {
    expect(() => parseResultLine('{"ok":true,"room":"r"}')).toThrow(/missing "hubUrl"/)
  })

  it("throws a clear error for a line with no boolean ok field", () => {
    expect(() => parseResultLine('{"room":"r"}')).toThrow(/no boolean "ok" field/)
  })

  it("finds the one JSON line inside stdout that also carries a stray warning line", () => {
    const successLine = formatSuccessLine({
      room: "r",
      hubUrl: "ws://x",
      insertedText: "y",
      textBeforeInsert: "",
      finalConnectionState: "synced",
      tookMs: 1,
    })
    const stdout = `(node:1234) ExperimentalWarning: localStorage is not available\n${successLine}\n`
    expect(findAndParseResultLine(stdout)).toEqual(JSON.parse(successLine))
  })

  it("throws a clear error when stdout has no JSON line at all", () => {
    expect(() => findAndParseResultLine("just some text\nno json here\n")).toThrow(/No valid remote-sync-client JSON line/)
  })
})
