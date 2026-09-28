import type { StorageLike } from "./storage"

// Unit 24A fix: a change that is less than one IndexedDB commit old when the
// page unloads can be lost. `y-indexeddb` starts one IndexedDB write for each
// Yjs update, and an unload aborts a write that has not committed yet. On
// my-mini, a pin followed at once by a reload lost the pin in 6 of 8 tries.
// The commit took 5 to 22 ms there. A pin that waited for the commit before
// the reload stayed in 8 of 8 tries.
//
// The fix is a journal: on `pagehide`, while a write can still be open, the
// client puts the updates that IndexedDB has not confirmed into
// `localStorage`, which writes at once. The next start applies the journal
// after the IndexedDB copy loads, and removes it after that write commits.
// A Yjs update merges with no side effect when the document holds it
// already, so an extra journal is safe.
//
// Unit 24B: typed text in an open document had the same gap. A reload at
// once after typing lost the text in 8 of 8 tries on my-mini, and in 2 of
// 8 tries on the MacBook Pro. A quit kept the text in 8 of 8 tries on both.
// WHY only the unconfirmed updates, and not the whole state as in Unit 24A:
// a large document can be larger than the `localStorage` quota of the
// page. The unconfirmed updates are the last few milliseconds of typing,
// so they are small. IndexedDB commits the writes of one store in the
// order they started, so the confirmed updates are always a complete
// prefix, and the journal holds everything after that prefix.

export const UNLOAD_JOURNAL_KEY_PREFIX = "x-editor.unload-journal:"

// The largest journal, in bytes of the merged update before Base64. WHY
// this size: a burst of typing is a few hundred bytes, and a large paste is
// tens of kilobytes. Base64 text of this size uses about 0.7 MB of the
// quota of about 5 MB that a browser gives one origin, so several open
// rooms still fit. Above the cap the client writes no journal and logs the
// reason. The change then depends on IndexedDB alone, the same as before
// this fix.
export const UNLOAD_JOURNAL_MAX_BYTES = 256 * 1024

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

// Keeps the updates that IndexedDB has not confirmed yet. `noteWrite` keeps
// one update and gives it a number. `noteCommitted(n)` confirms every
// update up to `n` and drops it, because IndexedDB commits the writes of
// one store in the order they started.
export interface WriteTracker {
  noteWrite(update: Uint8Array): number
  noteCommitted(sequence: number): void
  hasUncommitted(): boolean
  // The unconfirmed updates, oldest first.
  uncommitted(): Uint8Array[]
}

export function createWriteTracker(): WriteTracker {
  let written = 0
  let committed = 0
  const pending: Array<{ sequence: number; update: Uint8Array }> = []
  return {
    noteWrite(update: Uint8Array): number {
      written += 1
      pending.push({ sequence: written, update })
      return written
    },
    noteCommitted(sequence: number): void {
      committed = Math.max(committed, sequence)
      while (pending.length > 0 && (pending[0]?.sequence ?? Infinity) <= committed) pending.shift()
    },
    hasUncommitted(): boolean {
      return committed < written
    },
    uncommitted(): Uint8Array[] {
      return pending.map((entry) => entry.update)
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
  // Tests set a small cap. The page uses `UNLOAD_JOURNAL_MAX_BYTES`.
  maxBytes?: number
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
