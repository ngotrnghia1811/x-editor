import { describe, expect, it, vi } from "vitest"
import { IMAGE_REFUSED_MESSAGE, isRefusedImageTransfer, refuseImageUpload, type TransferLike } from "../src/editor/image-refusal"

function transfer(types: string[], html = ""): TransferLike {
  return {
    files: types.map((type) => ({ type })),
    getData: (format) => (format === "text/html" ? html : ""),
  }
}

describe("image refusal (Unit 24A, W1)", () => {
  it("refuses a paste that holds an image file and no HTML", () => {
    expect(isRefusedImageTransfer(transfer(["image/png"]))).toBe(true)
    expect(isRefusedImageTransfer(transfer(["text/markdown", "image/jpeg"]))).toBe(true)
  })

  it("allows a copied web image, which arrives as HTML with its web address", () => {
    expect(isRefusedImageTransfer(transfer(["image/png"], '<img src="https://example.com/a.png">'))).toBe(false)
  })

  it("treats HTML with only white space as no HTML", () => {
    expect(isRefusedImageTransfer(transfer(["image/gif"], "  \n"))).toBe(true)
  })

  it("allows text, a Markdown file, and an empty transfer", () => {
    expect(isRefusedImageTransfer(transfer([]))).toBe(false)
    expect(isRefusedImageTransfer(transfer(["text/markdown", ""]))).toBe(false)
    expect(isRefusedImageTransfer(null)).toBe(false)
    expect(isRefusedImageTransfer(undefined)).toBe(false)
  })

  it("the upload button gets an empty link and calls the refusal", async () => {
    const onRefused = vi.fn()
    const upload = refuseImageUpload(onRefused)
    await expect(upload(new File([new Uint8Array([1])], "a.png", { type: "image/png" }))).resolves.toBe("")
    expect(onRefused).toHaveBeenCalledTimes(1)
  })

  it("the message is one sentence that says what happened and what to do", () => {
    expect(IMAGE_REFUSED_MESSAGE.split(/[.!?](\s|$)/).filter((part) => part.trim().length > 0)).toHaveLength(1)
    expect(IMAGE_REFUSED_MESSAGE).toMatch(/did not add the pasted image/)
    expect(IMAGE_REFUSED_MESSAGE).toMatch(/Files table/)
  })
})
