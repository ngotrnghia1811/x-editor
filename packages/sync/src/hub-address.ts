import { defaultStorage, type StorageLike } from "./storage"

// Section 2.2 of the brief: the manual hub address lives under this exact
// key, and it always wins over any discovered address. No discovery client
// exists yet in this round, so "always wins" reduces to "is the only
// source", but the key name and validation rule stay stable for later.
export const HUB_URL_STORAGE_KEY = "x-editor.hub-url"

const HUB_URL_PATTERN = /^wss?:\/\/.+/i

// Accepts only `ws://` and `wss://` URLs, per the brief's manual-address
// requirement. Milkdown's own `URL` parsing would accept `http://` too,
// so a plain regex on the scheme is stricter and simpler than `new URL()`.
export function isValidHubUrl(candidate: string): boolean {
  return HUB_URL_PATTERN.test(candidate.trim())
}

export function readHubUrl(storage: StorageLike | null = defaultStorage()): string | null {
  if (!storage) return null
  const stored = storage.getItem(HUB_URL_STORAGE_KEY)
  if (stored === null) return null
  return isValidHubUrl(stored) ? stored : null
}

export function writeHubUrl(url: string, storage: StorageLike | null = defaultStorage()): void {
  const trimmed = url.trim()
  if (!isValidHubUrl(trimmed)) {
    throw new Error(`Hub address must start with ws:// or wss://. Got: ${url}`)
  }
  storage?.setItem(HUB_URL_STORAGE_KEY, trimmed)
}

export function clearHubUrl(storage: StorageLike | null = defaultStorage()): void {
  storage?.removeItem(HUB_URL_STORAGE_KEY)
}
