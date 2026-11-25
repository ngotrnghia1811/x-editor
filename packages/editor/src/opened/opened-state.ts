import { localOnlyRoomId, localOnlyRoomName } from "@x-editor/sync"
import { readOpenedList, type HostOpenedBridge, type OpenedKind, type OpenedListEntry } from "./host-opened-bridge"

// Unit 35B: what the page knows about the listed files of this Mac. The main
// process owns the list (`packages/desktop/src/main/opened-link/`). This
// module keeps a copy for the sidebar and for the save-back, and follows each
// change that the main process announces.
// No DOM code here, so `tests/opened-state.test.ts` runs it under Node.

// The room of a row in the Opened section. WHY a local-only room: the room
// never reaches the hub, so the file stays on this Mac until the user drags
// the row into a group (`@x-editor/sync`, `local-only-room.ts`).
export function openedRoomName(id: string): string {
  return localOnlyRoomName(id)
}

// The id of the entry that a room belongs to, or null for a normal room.
export function openedIdOfRoom(room: string): string | null {
  return localOnlyRoomId(room)
}

export interface OpenedState {
  // Reads the list again. Resolves when the copy is current.
  refresh(): Promise<void>
  // The rows of the Opened section, in the order of the main process.
  rows(): readonly OpenedListEntry[]
  // The entry of an id, for a row or for a linked document.
  entry(id: string): OpenedListEntry | undefined
  kindOf(id: string): OpenedKind | null
  // True when the document with this id writes to a file on this Mac.
  isLinked(id: string): boolean
  // The link that the open room writes to: the id of the entry, or null when
  // the room has no file.
  linkOfRoom(room: string): string | null
  subscribe(listener: () => void): () => void
  destroy(): void
}

export function createOpenedState(bridge: Pick<HostOpenedBridge, "list" | "onListChanged">, log: (message: string) => void = (message) => console.error(message)): OpenedState {
  let entries: OpenedListEntry[] = []
  let key = "[]"
  let sequence = 0
  let destroyed = false
  const listeners = new Set<() => void>()

  async function refresh(): Promise<void> {
    // WHY a number: two reads can overlap, and the older answer must not
    // replace the newer one.
    sequence += 1
    const mine = sequence
    let next: OpenedListEntry[]
    try {
      next = readOpenedList(await bridge.list())
    } catch (error) {
      log(`[x-editor] opened files: the list did not load: ${error instanceof Error ? error.message : String(error)}`)
      return
    }
    if (destroyed || mine !== sequence) return
    const nextKey = JSON.stringify(next)
    if (nextKey === key) return
    key = nextKey
    entries = next
    for (const listener of [...listeners]) listener()
  }

  const unsubscribeBridge = bridge.onListChanged(() => void refresh())

  return {
    refresh,
    rows: () => entries.filter((entry) => entry.kind === "opened"),
    entry: (id) => entries.find((entry) => entry.id === id),
    kindOf: (id) => entries.find((entry) => entry.id === id)?.kind ?? null,
    isLinked: (id) => entries.some((entry) => entry.id === id && entry.kind === "linked"),
    linkOfRoom(room) {
      const openedId = openedIdOfRoom(room)
      if (openedId !== null) return entries.some((entry) => entry.id === openedId && entry.kind === "opened") ? openedId : null
      return entries.some((entry) => entry.id === room && entry.kind === "linked") ? room : null
    },
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    destroy() {
      destroyed = true
      unsubscribeBridge()
      listeners.clear()
    },
  }
}
