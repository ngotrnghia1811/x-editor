import { encodeAnnouncePayload, type AnnouncePayload } from "@x-editor/hub/discovery"
import { describe, expect, it } from "vitest"
import { parseAnnouncePacket } from "../src/main/discovery-packet"

// Part 4, test 2 of the brief: "Feed it a real packet built by
// discovery.ts's own encoder and assert the parsed result matches."
// `encodeAnnouncePayload` is the exact function
// `packages/hub/src/discovery.ts`'s `startAnnouncing` uses to build the
// bytes it actually sends over the wire, imported here through that
// package's own `./discovery` export, never duplicated by hand.
describe("UDP announce packet parser", () => {
  it("parses a real packet built by discovery.ts's own encoder", () => {
    const payload: AnnouncePayload = {
      hubId: "11111111-1111-4111-8111-111111111111",
      wsPort: 17017,
      addresses: ["192.0.2.20", "10.0.0.5"],
    }

    const packet = encodeAnnouncePayload(payload)
    const parsed = parseAnnouncePacket(packet)

    expect(parsed).toEqual(payload)
  })

  it("rejects a packet with no app field", () => {
    const packet = Buffer.from(JSON.stringify({ hubId: "x", wsPort: 1, addresses: [] }))
    expect(parseAnnouncePacket(packet)).toBeNull()
  })

  it("rejects a packet from a different app id sharing the same broadcast port", () => {
    const packet = Buffer.from(JSON.stringify({ app: "some-other-app", hubId: "x", wsPort: 1, addresses: [] }))
    expect(parseAnnouncePacket(packet)).toBeNull()
  })

  it("rejects malformed JSON with no throw", () => {
    expect(() => parseAnnouncePacket(Buffer.from("not json"))).not.toThrow()
    expect(parseAnnouncePacket(Buffer.from("not json"))).toBeNull()
  })

  it("rejects a packet missing a required field", () => {
    const packet = Buffer.from(JSON.stringify({ app: "x-editor", hubId: "x" }))
    expect(parseAnnouncePacket(packet)).toBeNull()
  })
})
