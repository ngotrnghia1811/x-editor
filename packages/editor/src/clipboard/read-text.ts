import { getHostClipboardBridge } from "./host-clipboard-bridge"

// Round 22, paste as plain text. The reading side of the clipboard, with
// the same tier order as `copy-text.ts`:
// 1. The desktop app's native bridge (Electron `clipboard.readText` in the
//    main process). It needs no permission prompt.
// 2. `navigator.clipboard.readText`, in a browser. The browser can ask the
//    user for permission the first time, and it can refuse.
// There is no third tier: `document.execCommand("paste")` does not work in
// a web page.
//
// Resolves null when no tier could read the clipboard. Never rejects.
const TIER_TIMEOUT_MS = 2000

function withTimeout(promise: Promise<string | null>, timeoutMs: number): Promise<string | null> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(null), timeoutMs)
    promise.then(
      (value) => {
        clearTimeout(timer)
        resolve(value)
      },
      () => {
        clearTimeout(timer)
        resolve(null)
      },
    )
  })
}

async function readWithHostBridge(): Promise<string | null> {
  const bridge = getHostClipboardBridge()
  if (!bridge?.readText) return null
  const text = await bridge.readText()
  return typeof text === "string" ? text : null
}

async function readWithClipboardApi(): Promise<string | null> {
  if (!navigator.clipboard?.readText) return null
  return navigator.clipboard.readText()
}

export async function readClipboardText(): Promise<string | null> {
  const fromHost = await withTimeout(readWithHostBridge(), TIER_TIMEOUT_MS)
  if (fromHost !== null) return fromHost
  // WHY a longer wait here: a browser permission prompt waits for the user.
  return withTimeout(readWithClipboardApi(), 60_000)
}
