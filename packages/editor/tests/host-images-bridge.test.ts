import { describe, expect, it } from "vitest"
import { readActionAnswer, readCropAnswer, readImageAnswer, readReplaceAnswer } from "../src/images/host-images-bridge"

// Unit 36B (Q-A 24.6): the page trusts no value that crosses the bridge.
describe("image menu answers", () => {
  it("reads the bytes of a picture from a Uint8Array, a Buffer view, and an ArrayBuffer", () => {
    const bytes = new Uint8Array([1, 2, 3, 4])
    const view = new Uint8Array(bytes.buffer, 1, 2)
    const fromArray = readImageAnswer({ ok: true, bytes, type: "image/png" })
    const fromView = readImageAnswer({ ok: true, bytes: view, type: "image/png" })
    const fromBuffer = readImageAnswer({ ok: true, bytes: bytes.buffer, type: "image/jpeg" })
    expect(fromArray.ok && Array.from(new Uint8Array(fromArray.bytes))).toEqual([1, 2, 3, 4])
    expect(fromView.ok && Array.from(new Uint8Array(fromView.bytes))).toEqual([2, 3])
    expect(fromBuffer.ok && fromBuffer.type).toBe("image/jpeg")
  })

  it("refuses a read answer with no bytes, no type, or a wrong shape", () => {
    const fallback = { ok: false, message: "x-editor could not read this picture." }
    expect(readImageAnswer({ ok: true, type: "image/png" })).toEqual(fallback)
    expect(readImageAnswer({ ok: true, bytes: new Uint8Array(1) })).toEqual(fallback)
    expect(readImageAnswer({ ok: true, bytes: "abc", type: "image/png" })).toEqual(fallback)
    expect(readImageAnswer(null)).toEqual(fallback)
    expect(readImageAnswer({ ok: false, message: "Nope." })).toEqual({ ok: false, message: "Nope." })
  })

  it("reads an action answer and gives the fallback message for a bad one", () => {
    expect(readActionAnswer({ ok: true }, "Failed.")).toEqual({ ok: true })
    expect(readActionAnswer({ ok: false, message: "No folder." }, "Failed.")).toEqual({ ok: false, message: "No folder." })
    expect(readActionAnswer({ ok: false, message: "" }, "Failed.")).toEqual({ ok: false, message: "Failed." })
    expect(readActionAnswer(undefined, "Failed.")).toEqual({ ok: false, message: "Failed." })
    expect(readActionAnswer({ ok: "yes" }, "Failed.")).toEqual({ ok: false, message: "Failed." })
  })

  it("reads a replace answer and tells a cancel from a failure", () => {
    expect(readReplaceAnswer({ ok: true, name: "a.png", src: "images/a.png" })).toEqual({ ok: true, name: "a.png", src: "images/a.png" })
    expect(readReplaceAnswer({ ok: false, cancelled: true, message: "" })).toEqual({ ok: false, cancelled: true, message: "x-editor could not replace the image." })
    expect(readReplaceAnswer({ ok: false, cancelled: false, message: "Too big." })).toEqual({ ok: false, cancelled: false, message: "Too big." })
    expect(readReplaceAnswer({ ok: true, name: "a.png" })).toMatchObject({ ok: false, cancelled: false })
    expect(readReplaceAnswer(null)).toMatchObject({ ok: false, cancelled: false })
  })

  it("reads a crop answer with a source path or with none", () => {
    expect(readCropAnswer({ ok: true, name: "fig (crop).png", src: null })).toEqual({ ok: true, name: "fig (crop).png", src: null })
    expect(readCropAnswer({ ok: true, name: "fig (crop).png", src: "images/fig%20%28crop%29.png" })).toEqual({ ok: true, name: "fig (crop).png", src: "images/fig%20%28crop%29.png" })
    expect(readCropAnswer({ ok: true })).toEqual({ ok: false, message: "x-editor could not crop the image." })
    expect(readCropAnswer({ ok: false, message: "SVG." })).toEqual({ ok: false, message: "SVG." })
    expect(readCropAnswer("text")).toEqual({ ok: false, message: "x-editor could not crop the image." })
  })
})
