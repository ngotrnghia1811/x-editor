import { getHostClipboardBridge } from "./host-clipboard-bridge"

// The diagnostics panel must report which tier copied the text.
// `copyText` keeps its exact required signature, so this state lives beside
// it instead of in the return value.
export type ClipboardTier = "host-bridge" | "clipboard-api" | "exec-command" | "none"

let lastTier: ClipboardTier = "none"

export function getLastCopyTier(): ClipboardTier {
  return lastTier
}

// WHY: section 6.4 documents that `navigator.clipboard.writeText` fails
// silently on Linux WebKitGTK because of focus and permission problems.
// "Fails silently" can mean the promise never settles at all, not only that
// it rejects. Without a timeout, a stuck tier 1 or tier 2 call would block
// the fallback chain forever and tier 3 would never run. 400ms is far above
// a normal clipboard write, and well inside the several seconds a browser
// keeps a click's transient activation alive for `execCommand`.
const TIER_TIMEOUT_MS = 400

function withTimeout(promise: Promise<boolean>, timeoutMs: number): Promise<boolean> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(false), timeoutMs)
    promise.then(
      (value) => {
        clearTimeout(timer)
        resolve(value)
      },
      () => {
        clearTimeout(timer)
        resolve(false)
      },
    )
  })
}

async function copyWithHostBridge(text: string): Promise<boolean> {
  const bridge = getHostClipboardBridge()
  if (!bridge) return false
  try {
    return await bridge.writeText(text)
  } catch {
    return false
  }
}

async function copyWithClipboardApi(text: string): Promise<boolean> {
  if (!navigator.clipboard?.writeText) return false
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    return false
  }
}

// `execCommand` must run inside the same task as the user gesture that
// triggered the copy. Creating and removing the textarea synchronously,
// with no `await` before the call, keeps it inside that window.
function copyWithExecCommand(text: string): boolean {
  const textarea = document.createElement("textarea")
  textarea.value = text
  textarea.setAttribute("readonly", "")
  textarea.style.position = "fixed"
  textarea.style.top = "-1000px"
  textarea.style.left = "-1000px"
  document.body.appendChild(textarea)
  textarea.select()
  textarea.setSelectionRange(0, text.length)

  let succeeded = false
  try {
    succeeded = document.execCommand("copy")
  } catch {
    succeeded = false
  }
  document.body.removeChild(textarea)
  return succeeded
}

// Three tiers, tried in order. Each tier catches its own failure, and tiers
// 1 and 2 run under a timeout, so a rejection or a silent hang in one tier
// falls through to the next instead of blocking it forever.
export async function copyText(text: string): Promise<boolean> {
  if (await withTimeout(copyWithHostBridge(text), TIER_TIMEOUT_MS)) {
    lastTier = "host-bridge"
    return true
  }
  if (await withTimeout(copyWithClipboardApi(text), TIER_TIMEOUT_MS)) {
    lastTier = "clipboard-api"
    return true
  }
  if (copyWithExecCommand(text)) {
    lastTier = "exec-command"
    return true
  }
  lastTier = "none"
  return false
}
