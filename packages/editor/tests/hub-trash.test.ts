import { describe, expect, it } from "vitest"
import { formatDeletedAt } from "../src/trash/trash-panel"
import { listTrashOnHub, NO_HUB_MESSAGE, parseRestoreAnswer, parseTrashListAnswer } from "../src/workspace/hub-trash"

// Unit 24B, S2: the editor checks every hub trash answer, because it comes
// from the network or from another process.
describe("parseTrashListAnswer", () => {
  it("reads the items, and gives Untitled to an item with no title", () => {
    const result = parseTrashListAnswer({
      status: 200,
      body: {
        retentionDays: 30,
        items: [
          { id: "a", title: "Alpha", deletedAt: 2, purgeAt: 3 },
          { id: "b", title: null, deletedAt: 1, purgeAt: 2 },
          { id: 5, title: "no id", deletedAt: 1, purgeAt: 2 },
          { id: "c", title: "no time" },
        ],
      },
    })
    expect(result).toEqual({
      ok: true,
      value: {
        retentionDays: 30,
        items: [
          { id: "a", title: "Alpha", deletedAt: 2, purgeAt: 3 },
          { id: "b", title: "Untitled", deletedAt: 1, purgeAt: 2 },
        ],
      },
    })
  })

  it("names the reason of a failure in plain words", () => {
    expect(parseTrashListAnswer(null)).toEqual({ ok: false, message: "The hub did not answer. Check the connection and try again." })
    expect(parseTrashListAnswer({ status: 403, body: null })).toEqual({ ok: false, message: "The hub refused the request from this page." })
    // A hub older than Unit 24B answers with its plain-text greeting.
    const old = parseTrashListAnswer({ status: 200, body: null })
    expect(old.ok === false && old.message).toContain("This hub has no trash")
    const failed = parseTrashListAnswer({ status: 500, body: { error: "The hub could not read the trash." } })
    expect(failed.ok === false && failed.message).toBe("The hub could not read the trash (status 500). The hub could not read the trash.")
  })
})

describe("parseRestoreAnswer", () => {
  const state = btoa(String.fromCharCode(1, 2, 250))

  it("reads the new room, the index fields, and the state", () => {
    const result = parseRestoreAnswer({
      status: 200,
      body: { room: "new-room", title: "Alpha", titleIsExplicit: true, createdAt: 10, updatedAt: 20, pinned: true, deletedAt: 30, state },
    })
    expect(result).toEqual({
      ok: true,
      value: {
        room: "new-room",
        state: new Uint8Array([1, 2, 250]),
        snapshot: { id: "new-room", title: "Alpha", titleIsExplicit: true, createdAt: 10, updatedAt: 20, pinned: true },
      },
    })
  })

  // Unit 27C, W3: the old room and the earlier ids become former ids of the
  // new entry, so a link to any of them opens the restored document.
  it("keeps the old room and the earlier ids of a restore as former ids, with no reserved or unsafe id", () => {
    const result = parseRestoreAnswer({
      status: 200,
      body: { room: "new-room", title: "Alpha", deletedAt: 30, formerRoom: "old-room", formerIds: ["first", "__index", "a/b", 4, "new-room"], state },
    })
    expect(result.ok && result.value.snapshot.formerIds).toEqual(["first", "old-room"])
    const older = parseRestoreAnswer({ status: 200, body: { room: "r", deletedAt: 30, state } })
    expect(older.ok && older.value.snapshot.formerIds).toBeUndefined()
  })

  // Unit 27D, W2: the group, the template mark, and the daily date come
  // back with a restore. A hub older than Unit 27D sends none of them.
  it("reads the group, the template mark, and the daily date of a restore, in their own shapes only", () => {
    const result = parseRestoreAnswer({ status: 200, body: { room: "r", deletedAt: 30, groupId: "g-1", template: true, dailyDate: "2026-10-05", state } })
    expect(result.ok && result.value.snapshot).toMatchObject({ groupId: "g-1", template: true, dailyDate: "2026-10-05" })
    const bad = parseRestoreAnswer({ status: 200, body: { room: "r", deletedAt: 30, groupId: "../g", template: 1, dailyDate: "today", state } })
    const snapshot = bad.ok ? bad.value.snapshot : null
    expect([snapshot?.groupId, snapshot?.template, snapshot?.dailyDate]).toEqual([undefined, undefined, undefined])
  })

  // Unit 34D: the color tag comes back with a restore. A hub older than Unit
  // 34D sends none, and an unknown color is left out.
  it("reads the color tag of a restore, only when it is one of the 9 colors", () => {
    const result = parseRestoreAnswer({ status: 200, body: { room: "r", deletedAt: 30, colorTag: "blue", state } })
    expect(result.ok && result.value.snapshot.colorTag).toBe("blue")
    for (const odd of ["teal", null, 5]) {
      const bad = parseRestoreAnswer({ status: 200, body: { room: "r", deletedAt: 30, colorTag: odd, state } })
      expect(bad.ok && "colorTag" in bad.value.snapshot).toBe(false)
    }
  })

  it("uses the delete time for an item from an older editor with no times", () => {
    const result = parseRestoreAnswer({ status: 200, body: { room: "r", title: null, deletedAt: 30, state } })
    expect(result.ok && result.value.snapshot).toEqual({ id: "r", title: "Untitled", titleIsExplicit: false, createdAt: 30, updatedAt: 30, pinned: false })
  })

  it("refuses a reserved or unsafe room name and a broken state", () => {
    for (const room of ["__index", "a/b", "", "x".repeat(129), 5]) {
      expect(parseRestoreAnswer({ status: 200, body: { room, state } }).ok, JSON.stringify(room)).toBe(false)
    }
    expect(parseRestoreAnswer({ status: 200, body: { room: "r", state: "%%%" } }).ok).toBe(false)
  })

  it("explains a missing item and a refused request", () => {
    const missing = parseRestoreAnswer({ status: 404, body: { error: "x" } })
    expect(missing.ok === false && missing.message).toContain("not in the trash any more")
    const refused = parseRestoreAnswer({ status: 403, body: null })
    expect(refused.ok === false && refused.message).toBe("The hub refused the request from this page.")
  })
})

describe("listTrashOnHub", () => {
  it("asks the user to connect a hub when no hub address is set", async () => {
    expect(await listTrashOnHub(null)).toEqual({ ok: false, message: NO_HUB_MESSAGE })
  })
})

describe("formatDeletedAt", () => {
  it("names the delete time", () => {
    expect(formatDeletedAt(Date.UTC(2026, 8, 27, 12, 0), "en-US")).toMatch(/^Deleted Sep 27, 2026/)
  })
})
