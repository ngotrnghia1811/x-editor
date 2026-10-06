import { describe, expect, it } from "vitest"
import {
  listVersionsOnHub,
  NO_HUB_VERSIONS_MESSAGE,
  parseVersionListAnswer,
  parseVersionReadAnswer,
  parseVersionSaveAnswer,
  saveVersionOnHub,
} from "../src/workspace/hub-versions"

// Unit 27B, S4: the editor checks every answer of the version routes,
// because it comes from the network or from another process.
const ID_A = "1790000000000-0a1b2c3d"
const ID_B = "1790000600000-0a1b2c3e"

describe("parseVersionListAnswer", () => {
  it("reads the versions newest first, and leaves out a version of a wrong shape", () => {
    const result = parseVersionListAnswer({
      status: 200,
      body: {
        gapMinutes: 10,
        items: [
          { id: ID_A, createdAt: 1, reason: "edit", bytes: 10, chars: 5 },
          { id: ID_B, createdAt: 2, reason: "restore", bytes: 11, chars: null },
          { id: "../x", createdAt: 3, reason: "edit", bytes: 1 },
          { id: ID_A, createdAt: 3, reason: "other", bytes: 1 },
          { id: ID_A, reason: "edit", bytes: 1 },
          "not an object",
        ],
      },
    })
    expect(result).toEqual({
      ok: true,
      value: {
        gapMinutes: 10,
        items: [
          { id: ID_B, createdAt: 2, reason: "restore", bytes: 11, chars: null },
          { id: ID_A, createdAt: 1, reason: "edit", bytes: 10, chars: 5 },
        ],
      },
    })
  })

  it("names the reason of a failure in plain words", () => {
    expect(parseVersionListAnswer(null)).toEqual({ ok: false, message: "The hub did not answer. Check the connection and try again." })
    expect(parseVersionListAnswer({ status: 403, body: null })).toEqual({ ok: false, message: "The hub refused the request from this page." })
    expect(parseVersionListAnswer({ status: 404, body: { error: "The room was deleted." } })).toEqual({ ok: false, message: "The hub has no version history for this document." })
    // A hub older than Unit 27B answers with its plain-text greeting.
    const old = parseVersionListAnswer({ status: 200, body: null })
    expect(old.ok === false && old.message).toContain("This hub has no version history")
  })
})

describe("parseVersionReadAnswer and parseVersionSaveAnswer", () => {
  it("decodes the state of a version", () => {
    const result = parseVersionReadAnswer({ status: 200, body: { id: ID_A, createdAt: 5, state: "AQID" } })
    expect(result).toEqual({ ok: true, value: { id: ID_A, createdAt: 5, state: new Uint8Array([1, 2, 3]) } })
    expect(parseVersionReadAnswer({ status: 200, body: { id: ID_A, createdAt: 5 } }).ok).toBe(false)
    const gone = parseVersionReadAnswer({ status: 404, body: null })
    expect(gone.ok === false && gone.message).toContain("thinning removed it")
  })

  it("reads the version that holds the state now, or none for an empty document", () => {
    expect(parseVersionSaveAnswer({ status: 200, body: { id: ID_A, created: true } })).toEqual({ ok: true, value: { id: ID_A, created: true } })
    expect(parseVersionSaveAnswer({ status: 200, body: { id: null, created: false } })).toEqual({ ok: true, value: { id: null, created: false } })
    expect(parseVersionSaveAnswer({ status: 200, body: null }).ok).toBe(false)
    expect(parseVersionSaveAnswer({ status: 500, body: { error: "disk full" } })).toEqual({
      ok: false,
      message: "The hub could not save the document as a version (status 500). disk full",
    })
  })
})

describe("with no hub address", () => {
  it("asks nothing and names the reason", async () => {
    expect(await listVersionsOnHub(null, "room")).toEqual({ ok: false, message: NO_HUB_VERSIONS_MESSAGE })
    expect(await saveVersionOnHub(null, "room")).toEqual({ ok: false, message: NO_HUB_VERSIONS_MESSAGE })
  })
})
