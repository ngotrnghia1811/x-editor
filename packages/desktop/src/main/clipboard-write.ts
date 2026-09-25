import { describeError } from "@x-editor/hub"

// Deliberately independent of `electron`, like `navigation-policy.ts`, so
// `tests/clipboard-write.test.ts` runs it under plain Node with a fake write.

// Electron 44 `clipboard.writeText` returns a Promise (`electron.d.ts`:
// `writeText(text: string): Promise<void>`). The old handler did not wait
// for it, so it answered `true` before the write ended, and a failed write
// became an unhandled rejection. This waits for the write and answers
// `false` for a failure. `copy-text.ts` in the renderer then tries its next
// tier, `navigator.clipboard`.
export async function writeClipboardText(
  text: unknown,
  write: (text: string) => Promise<void>,
  logError: (message: string) => void = (message) => console.error(message),
): Promise<boolean> {
  if (typeof text !== "string") return false
  try {
    await write(text)
    return true
  } catch (error) {
    logError(`[desktop] the clipboard write failed: ${describeError(error)}`)
    return false
  }
}
