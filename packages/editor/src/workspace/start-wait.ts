import { waitForConnectionState, type ConnectionState, type ConnectionStateStore } from "@x-editor/sync"
import type { DocumentSummary } from "../documents/document-index"
import { startDocumentId } from "./start-document"

// Unit 34A, P12 gap 1: the first document of a start with an empty list.
//
// WHY: the page waits for the local copy of the index (IndexedDB) only. A
// fresh profile has an empty local copy, and the hub holds the real list. The
// iPad web app, which the hub serves, stores the hub address before any sync
// client exists, so the index connects at once, but the list arrives a
// moment after the first read. Without a wait, the page made one extra
// "Untitled" document, and the hub then held a document that nobody wanted.
//
// The rule is small and has no page code, so `tests/start-wait.test.ts`
// covers it with a real connection store and a real `documents` map.
//
// The desktop app on a new machine has no hub address at first start, so it
// does not wait. Its first "Untitled" document is by design.
export const START_HUB_WAIT_MS = 3000

// True when the list is empty, a hub address is set, and the index
// connection is on its way (`connecting`) or open but not yet in step
// (`connected`). `synced` means that the list is final, `offline` and `error`
// mean that no list is coming soon, and no address means that no hub exists.
export function shouldWaitForHubAtStart(list: readonly DocumentSummary[], hubUrl: string | null, state: ConnectionState): boolean {
  return list.length === 0 && hubUrl !== null && (state === "connecting" || state === "connected")
}

export interface StartRoomOptions {
  urlRoom: string | null
  list: () => readonly DocumentSummary[]
  hubUrl: () => string | null
  connection: ConnectionStateStore
  // Makes a new document and gives its id.
  createDocument: () => string
  // For a test. The default is `START_HUB_WAIT_MS`.
  waitMs?: number
}

// The room that opens at start. A document that exists wins, with the rules
// of `startDocumentId`. With an empty list, the page waits for the hub for at
// most `waitMs` when `shouldWaitForHubAtStart` says so, reads the list again,
// and makes a new document only when the list is still empty. A silent hub
// holds the start for `waitMs` at most.
export async function resolveStartRoom(options: StartRoomOptions): Promise<string> {
  const first = startDocumentId(options.urlRoom, options.list())
  if (first !== null) return first
  if (shouldWaitForHubAtStart(options.list(), options.hubUrl(), options.connection.getState())) {
    await waitForConnectionState(options.connection, "synced", options.waitMs ?? START_HUB_WAIT_MS)
    const second = startDocumentId(options.urlRoom, options.list())
    if (second !== null) return second
  }
  return options.createDocument()
}
