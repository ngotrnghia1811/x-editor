import { describe, expect, it } from "vitest"
import type { WriteResult } from "../src/opened/host-opened-bridge"
import { createOpenedWriter, OPENED_FLUSH_LIMIT_MS, OPENED_WRITE_DELAY_MS, type OpenedDocumentText } from "../src/opened/opened-writer"

// Unit 35B: the save-back of the Opened section, with a fake clock and a fake
// bridge. The main process side has its own tests in packages/desktop.

function fakeClock() {
  let now = 0
  let next = 1
  const timers = new Map<number, { at: number; callback: () => void }>()
  return {
    setTimer(callback: () => void, ms: number): unknown {
      const id = next++
      timers.set(id, { at: now + ms, callback })
      return id
    },
    clearTimer(handle: unknown): void {
      timers.delete(handle as number)
    },
    advance(ms: number): void {
      const end = now + ms
      for (;;) {
        const due = [...timers.entries()].filter(([, timer]) => timer.at <= end).sort((a, b) => a[1].at - b[1].at)[0]
        if (!due) break
        timers.delete(due[0])
        now = due[1].at
        due[1].callback()
      }
      now = end
    },
  }
}

function harness(answer: () => Promise<unknown> = () => Promise.resolve("written")) {
  const clock = fakeClock()
  const writes: { id: string; text: string }[] = []
  const results: { id: string; result: WriteResult }[] = []
  const open: { value: OpenedDocumentText | null } = { value: { id: "entry-1", text: "# Notes\n" } }
  const writer = createOpenedWriter({
    bridge: {
      write: (id, text) => {
        writes.push({ id, text })
        return answer()
      },
    },
    openDocument: () => open.value,
    onResult: (id, result) => results.push({ id, result }),
    setTimer: clock.setTimer,
    clearTimer: clock.clearTimer,
    log: () => undefined,
  })
  return { clock, writes, results, open, writer }
}

describe("opened writer (unit 35B)", () => {
  it("sends the open document 2 s after the last change", () => {
    const { clock, writes, writer } = harness()
    expect(OPENED_WRITE_DELAY_MS).toBe(2000)
    writer.openDocumentChanged()
    clock.advance(1999)
    expect(writes).toEqual([])
    clock.advance(1)
    expect(writes).toEqual([{ id: "entry-1", text: "# Notes\n" }])
  })

  it("restarts the wait at each change, so one write follows a burst of typing", () => {
    const { clock, writes, open, writer } = harness()
    writer.openDocumentChanged()
    clock.advance(1500)
    open.value = { id: "entry-1", text: "# Notes\n\nmore\n" }
    writer.openDocumentChanged()
    clock.advance(1500)
    expect(writes).toEqual([])
    clock.advance(500)
    expect(writes).toEqual([{ id: "entry-1", text: "# Notes\n\nmore\n" }])
  })

  it("sends nothing when no change happened, for example at a mount", async () => {
    const { clock, writes, writer } = harness()
    clock.advance(10_000)
    await writer.flushOpenDocument()
    await writer.flushAll()
    expect(writes).toEqual([])
  })

  it("flushes a waiting change at once, and only once", async () => {
    const { clock, writes, writer } = harness()
    writer.openDocumentChanged()
    await writer.flushOpenDocument()
    expect(writes).toHaveLength(1)
    clock.advance(5000)
    await writer.flushOpenDocument()
    expect(writes).toHaveLength(1)
  })

  it("flushes the closing document with its own reader, while another document is open", async () => {
    const { writes, open, writer } = harness()
    writer.openDocumentChanged()
    open.value = { id: "entry-2", text: "other\n" }
    await writer.flushOpenDocument(() => ({ id: "entry-1", text: "closing text\n" }))
    expect(writes).toEqual([{ id: "entry-1", text: "closing text\n" }])
  })

  it("keeps the change when no document is open for a moment, and sends it at the next flush", async () => {
    const { writes, open, writer } = harness()
    writer.openDocumentChanged()
    open.value = null
    await writer.flushOpenDocument()
    expect(writes).toEqual([])
    open.value = { id: "entry-1", text: "# Notes\n" }
    await writer.flushOpenDocument()
    expect(writes).toHaveLength(1)
  })

  it("does not send a text that the editor cannot give", async () => {
    const { writes, open, writer } = harness()
    writer.openDocumentChanged()
    open.value = { id: "entry-1", text: null }
    await writer.flushOpenDocument()
    expect(writes).toEqual([])
  })

  it("sends the text of a closed linked document", () => {
    const { writes, writer } = harness()
    writer.writeText("doc-7", "from the offline copy\n")
    expect(writes).toEqual([{ id: "doc-7", text: "from the offline copy\n" }])
  })

  it("reports the answer of the main process for each write", async () => {
    const { results, writer } = harness(() => Promise.resolve("gone"))
    writer.writeText("doc-7", "text\n")
    await writer.flushAll()
    expect(results).toEqual([{ id: "doc-7", result: "gone" }])
  })

  it("reads an answer that is not a result as a failed write", async () => {
    const { results, writer } = harness(() => Promise.resolve({ unexpected: true }))
    writer.writeText("doc-7", "text\n")
    await writer.flushAll()
    expect(results).toEqual([{ id: "doc-7", result: "failed" }])
  })

  it("stops waiting for a slow disk after the flush limit", async () => {
    const { clock, writer } = harness(() => new Promise(() => undefined))
    writer.openDocumentChanged()
    let done = false
    const flushed = writer.flushOpenDocument().then(() => {
      done = true
    })
    await Promise.resolve()
    expect(done).toBe(false)
    clock.advance(OPENED_FLUSH_LIMIT_MS)
    await flushed
    expect(done).toBe(true)
  })

  it("does not throw or send after destroy", async () => {
    const { clock, writes, writer } = harness()
    writer.openDocumentChanged()
    writer.destroy()
    clock.advance(5000)
    writer.writeText("doc-7", "text\n")
    await writer.flushAll()
    expect(writes).toEqual([])
  })

  it("logs a rejected write and keeps working", async () => {
    const logs: string[] = []
    const clock = fakeClock()
    const writer = createOpenedWriter({
      bridge: { write: () => Promise.reject(new Error("The window closed.")) },
      openDocument: () => null,
      setTimer: clock.setTimer,
      clearTimer: clock.clearTimer,
      log: (message) => logs.push(message),
    })
    writer.writeText("doc-7", "text\n")
    await writer.flushAll()
    expect(logs).toEqual(["[x-editor] opened files: a write failed: The window closed."])
  })
})
