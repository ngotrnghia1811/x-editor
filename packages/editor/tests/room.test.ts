import { describe, expect, it } from "vitest"
import {
  assertNotReservedRoomName,
  getRoomFromUrl,
  getRoomParamFromUrl,
  INDEX_ROOM_NAME,
  isReservedRoomName,
  urlWithRoom,
} from "../src/collab/room"

// Part 4, test 5 (client half): "Assert a room named __index is rejected
// by the client guard."
describe("reserved room name guard", () => {
  it("flags the reserved index room name and any other double-underscore name", () => {
    expect(isReservedRoomName(INDEX_ROOM_NAME)).toBe(true)
    expect(isReservedRoomName("__future-reserved-name")).toBe(true)
    expect(isReservedRoomName("default")).toBe(false)
    expect(isReservedRoomName("a-normal-document-id")).toBe(false)
  })

  it("throws a clear error for a reserved name and stays silent for an allowed one", () => {
    expect(() => assertNotReservedRoomName(INDEX_ROOM_NAME)).toThrow(/reserved/)
    expect(() => assertNotReservedRoomName("default")).not.toThrow()
  })
})

describe("room name resolution from the URL", () => {
  it("returns null from getRoomParamFromUrl when the query has no room, but default from getRoomFromUrl", () => {
    const location = { search: "?diagnostics=1" }
    expect(getRoomParamFromUrl(location)).toBeNull()
    expect(getRoomFromUrl(location)).toBe("default")
  })

  it("reads a present room parameter the same way from both functions", () => {
    const location = { search: "?room=my-doc-id&diagnostics=1" }
    expect(getRoomParamFromUrl(location)).toBe("my-doc-id")
    expect(getRoomFromUrl(location)).toBe("my-doc-id")
  })

  it("builds a URL with the room parameter set, keeping other parameters", () => {
    const result = urlWithRoom("new-doc-id", { href: "https://example.com/app?diagnostics=1&room=old-doc-id" })
    const url = new URL(result)
    expect(url.searchParams.get("room")).toBe("new-doc-id")
    expect(url.searchParams.get("diagnostics")).toBe("1")
  })
})
