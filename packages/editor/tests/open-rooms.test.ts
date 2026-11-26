import { describe, expect, it } from "vitest"
import { createOpenRooms } from "../src/workspace/open-rooms"

describe("open rooms (unit 38C)", () => {
  it("a room is open while one owner claims it", () => {
    const rooms = createOpenRooms()
    expect(rooms.has("a")).toBe(false)
    rooms.claim(0, "a")
    expect(rooms.has("a")).toBe(true)
    rooms.release(0, "a")
    expect(rooms.has("a")).toBe(false)
  })

  it("two panes of one room: the first release keeps the room open", () => {
    const rooms = createOpenRooms()
    rooms.claim(0, "a")
    rooms.claim(1, "a")
    rooms.release(0, "a")
    expect(rooms.has("a")).toBe(true)
    rooms.release(1, "a")
    expect(rooms.has("a")).toBe(false)
  })

  it("one owner holds the old and the new room during a switch", () => {
    const rooms = createOpenRooms()
    rooms.claim(0, "old")
    rooms.claim(0, "new")
    expect(rooms.rooms().sort()).toEqual(["new", "old"])
    rooms.release(0, "old")
    expect(rooms.rooms()).toEqual(["new"])
  })

  it("releaseAll frees every claim of one owner only", () => {
    const rooms = createOpenRooms()
    rooms.claim(0, "a")
    rooms.claim(0, "b")
    rooms.claim(1, "b")
    rooms.releaseAll(0)
    expect(rooms.has("a")).toBe(false)
    expect(rooms.has("b")).toBe(true)
  })

  it("a release of a room that was never claimed does nothing", () => {
    const rooms = createOpenRooms()
    rooms.release(3, "x")
    rooms.releaseAll(3)
    expect(rooms.rooms()).toEqual([])
  })
})
