import { describe, expect, it, vi } from "vitest"
import { writeClipboardText } from "../src/main/clipboard-write"

describe("writeClipboardText (Electron 44 clipboard.writeText returns a Promise)", () => {
  it("answers true only after the write ends", async () => {
    let finishWrite: () => void = () => {}
    const write = vi.fn(() => new Promise<void>((resolve) => (finishWrite = resolve)))
    let settled = false
    const result = writeClipboardText("hello", write).then((value) => {
      settled = true
      return value
    })
    await Promise.resolve()
    expect(write).toHaveBeenCalledWith("hello")
    expect(settled).toBe(false)
    finishWrite()
    await expect(result).resolves.toBe(true)
  })

  it("answers false and logs the reason when the write rejects", async () => {
    const logError = vi.fn()
    const result = await writeClipboardText("hello", () => Promise.reject(new Error("clipboard is busy")), logError)
    expect(result).toBe(false)
    expect(logError).toHaveBeenCalledTimes(1)
    expect(logError.mock.calls[0]?.[0]).toContain("clipboard is busy")
  })

  it("answers false for a value that is not a string, with no write", async () => {
    const write = vi.fn(() => Promise.resolve())
    await expect(writeClipboardText(42, write)).resolves.toBe(false)
    await expect(writeClipboardText(undefined, write)).resolves.toBe(false)
    expect(write).not.toHaveBeenCalled()
  })
})
