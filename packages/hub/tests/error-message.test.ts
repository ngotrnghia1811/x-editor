import { inspect } from "node:util"
import { gaxios } from "google-auth-library"
import { describe, expect, it } from "vitest"
import { describeError } from "../src/error-message"

// Audit Major 2 (round 18): a log line must never carry the Google access
// token that a `googleapis` error object holds in `error.config`.
describe("describeError", () => {
  it("returns the message of an error whose config.headers.Authorization holds a token, and never the token", () => {
    const error = Object.assign(new Error("Request failed with status code 403"), {
      config: { headers: { Authorization: "Bearer SECRET" } },
    })

    // `console.error(label, error)` formats its arguments with
    // `util.inspect`. This line proves that the raw object leaks the token,
    // so the assertion below tests a real risk, not an empty one.
    expect(inspect(error)).toContain("SECRET")

    const text = describeError(error)
    expect(text).toBe("Request failed with status code 403")
    expect(text).not.toContain("SECRET")
  })

  it("never returns the token from a real GaxiosError, the class googleapis throws", () => {
    const config = {
      url: new URL("https://www.googleapis.com/drive/v3/files"),
      headers: { Authorization: "Bearer SECRET" },
    }
    // WHY the cast: `GaxiosError` types `config.headers` as a `Headers`
    // instance. A plain object keeps the header visible to
    // `util.inspect`, which is the leak this test must reproduce.
    const error = new gaxios.GaxiosError(
      "The user does not have sufficient permissions for this file.",
      config as unknown as ConstructorParameters<typeof gaxios.GaxiosError>[1]
    )
    expect(inspect(error)).toContain("SECRET")

    const text = describeError(error)
    expect(text).toBe("The user does not have sufficient permissions for this file.")
    expect(text).not.toContain("SECRET")
  })

  it("redacts a bearer token that a message quotes", () => {
    const text = describeError(new Error('request sent "Authorization: Bearer SECRET" and failed'))
    expect(text).not.toContain("SECRET")
    expect(text).toBe('request sent "Authorization: Bearer [redacted]" and failed')
  })

  it("describes a value that is not an Error", () => {
    expect(describeError("plain text failure")).toBe("plain text failure")
    expect(describeError(42)).toBe("42")
    expect(describeError(undefined)).toBe("undefined")
    expect(describeError(Object.create(null))).toBe("a thrown value that cannot be converted to text")
  })

  it("falls back to the error name when the message is empty", () => {
    expect(describeError(new TypeError(""))).toBe("TypeError")
  })
})
