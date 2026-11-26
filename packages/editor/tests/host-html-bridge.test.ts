import { describe, expect, it } from "vitest"
import { getHostHtmlBridge, htmlAnswerNotice, readHostHtmlAnswer } from "../src/web-view/host-html-bridge"

// Unit 37A: the answer of the desktop main process to Export HTML.

describe("the Export HTML answer", () => {
  it("reads a saved answer", () => {
    expect(readHostHtmlAnswer({ ok: true, fileName: "post.html", folderName: "post files", files: 3, bytes: 900, milliseconds: 12 })).toEqual({
      ok: true,
      fileName: "post.html",
      folderName: "post files",
      files: 3,
      bytes: 900,
      milliseconds: 12,
    })
  })

  it("reads a page with no folder", () => {
    const answer = readHostHtmlAnswer({ ok: true, fileName: "post.html", folderName: null, files: 0, bytes: 10, milliseconds: 1 })
    expect(answer).toMatchObject({ ok: true, folderName: null, files: 0 })
  })

  it("reads a canceled answer", () => {
    expect(readHostHtmlAnswer({ ok: false, canceled: true })).toEqual({ ok: false, canceled: true })
  })

  it("turns anything else into a failure with a message", () => {
    expect(readHostHtmlAnswer(undefined)).toMatchObject({ ok: false, canceled: false })
    expect(readHostHtmlAnswer("x")).toMatchObject({ ok: false, canceled: false })
    expect(readHostHtmlAnswer({ ok: true })).toMatchObject({ ok: false, canceled: false })
    expect(readHostHtmlAnswer({ ok: false, canceled: false, message: "Disk full" })).toEqual({ ok: false, canceled: false, message: "Disk full" })
  })

  it("words the notice for each answer", () => {
    expect(htmlAnswerNotice({ ok: true, fileName: "post.html", folderName: "post files", files: 3, bytes: 1, milliseconds: 1 })).toBe("Saved post.html with 3 pictures in post files.")
    expect(htmlAnswerNotice({ ok: true, fileName: "post.html", folderName: "post files", files: 1, bytes: 1, milliseconds: 1 })).toBe("Saved post.html with 1 picture in post files.")
    expect(htmlAnswerNotice({ ok: true, fileName: "post.html", folderName: null, files: 0, bytes: 1, milliseconds: 1 })).toBe("Saved post.html.")
    expect(htmlAnswerNotice({ ok: false, canceled: true })).toBeNull()
    expect(htmlAnswerNotice({ ok: false, canceled: false, message: "Disk full" })).toBe("Disk full")
  })

  it("has no bridge outside the desktop app", () => {
    expect(getHostHtmlBridge()).toBeUndefined()
  })
})
