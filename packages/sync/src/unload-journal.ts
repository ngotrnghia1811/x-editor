import type { StorageLike } from "./storage"

// Unit 24A fix: a change that is less than one IndexedDB commit old when the
// page unloads can be lost. `y-indexeddb` starts one IndexedDB write for each
// Yjs update, and an unload aborts a write that has not committed yet. On
// my-mini, a pin followed at once by a reload lost the pin in 6 of 8 tries.
// The commit took 5 to 22 ms there. A pin that waited for the commit before
// the reload stayed in 8 of 8 tries.
//
// The fix is a journal: on `pagehide`, while a write can still be open, the
// client puts the whole state of the document into `localStorage`, which
// writes at once. The next start applies the journal after the IndexedDB
// copy loads, and removes it after that write commits. A Yjs update merges
// with no side effect when the document holds it already, so an extra
// journal is safe.

export const UNLOAD_JOURNAL_KEY_PREFIX = "x-editor.unload-journal:"

export function unloadJournalKey(room: string): string {
  return `${UNLOAD_JOURNAL_KEY_PREFIX}${room}`
}

// Base64, because `localStorage` holds text only. `btoa` and `atob` exist in
// every browser and in Node.js 16 and later.
export function encodeJournal(update: Uint8Array): string {
  let binary = ""
  for (let index = 0; index < update.length; index += 1) binary += String.fromCharCode(update[index] ?? 0)
  return btoa(binary)
}

// Returns null for text that is not Base64, so a broken journal never stops
// the start of the app.
export function decodeJournal(text: string | null): Uint8Array | null {
  if (text === null || text.length === 0) return null
  try {
    const binary = atob(text)
    const bytes = new Uint8Array(binary.length)
    for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index)
    return bytes
  } catch {
    return null
  }
}

// Counts the writes that IndexedDB has not confirmed yet. `noteWrite` gives
// each write a number. `noteCommitted(n)` confirms every write up to `n`,
// because IndexedDB commits the writes of one store in the order they
// started.
export interface WriteTracker {
  noteWrite(): number
  noteCommitted(sequence: number): void
  hasUncommitted(): boolean
}

export function createWriteTracker(): WriteTracker {
  let written = 0
  let committed = 0
  return {
    noteWrite(): number {
      written += 1
      return written
    },
    noteCommitted(sequence: number): void {
      committed = Math.max(committed, sequence)
    },
    hasUncommitted(): boolean {
      return committed < written
    },
  }
}

// The parts of `window` that the journal uses. Tests pass a plain
// `EventTarget` and an in-memory storage.
export interface UnloadJournalEnvironment {
  storage: StorageLike
  events: {
    addEventListener(type: "pagehide", listener: () => void): void
    removeEventListener(type: "pagehide", listener: () => void): void
  }
}

interface GlobalWithPage {
  window?: UnloadJournalEnvironment["events"] & { localStorage?: StorageLike }
}

// The environment of a page, or null outside a page (a Node.js test that did
// not pass one, or the hub).
export function pageUnloadJournalEnvironment(): UnloadJournalEnvironment | null {
  const page = (globalThis as GlobalWithPage).window
  if (!page?.localStorage) return null
  return { storage: page.localStorage, events: page }
}
