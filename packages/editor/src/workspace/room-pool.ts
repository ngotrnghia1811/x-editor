// Unit 38C: one live connection for each room, shared by the panes that show
// it. WHY one: a second `SyncClient` on the same room would open a second
// IndexedDB copy and a second WebSocket for the same text. The two copies
// would converge by Yjs, but each open of the document would send its own
// first update, and the unsent list, the deleted-room guard, and the folder
// writer would see two writers for one room. One client means one `Y.Doc`,
// so the editors of two panes edit the same live text and cannot double it.
export interface PooledClient {
  destroy(): Promise<void>
}

export interface RoomLease<C extends PooledClient> {
  readonly client: C
  // Gives the client back. The last release destroys the client. A second
  // call does nothing, so a session cannot release twice by mistake.
  release(): Promise<void>
}

export interface RoomPool<C extends PooledClient> {
  acquire(room: string): Promise<RoomLease<C>>
  // How many leases hold `room` now.
  holders(room: string): number
  // The rooms that have a live client.
  rooms(): string[]
}

interface Entry<C extends PooledClient> {
  client: C
  leases: number
}

export function createRoomPool<C extends PooledClient>(
  create: (room: string) => C,
  onError: (error: unknown) => void = (error) => console.error(error),
): RoomPool<C> {
  const entries = new Map<string, Entry<C>>()
  // A room whose last lease went away, and whose client is closing. A new
  // acquire of the same room waits for it, because the old client holds the
  // IndexedDB database and the WebSocket until it is closed.
  const closing = new Map<string, Promise<void>>()

  async function acquire(room: string): Promise<RoomLease<C>> {
    for (;;) {
      const pending = closing.get(room)
      if (pending === undefined) break
      await pending
    }
    let entry = entries.get(room)
    if (entry === undefined) {
      entry = { client: create(room), leases: 0 }
      entries.set(room, entry)
    }
    entry.leases += 1
    const held = entry
    let released = false
    return {
      client: held.client,
      release(): Promise<void> {
        if (released) return closing.get(room) ?? Promise.resolve()
        released = true
        held.leases -= 1
        if (held.leases > 0) return Promise.resolve()
        if (entries.get(room) === held) entries.delete(room)
        const done = held.client
          .destroy()
          .catch(onError)
          .finally(() => {
            if (closing.get(room) === done) closing.delete(room)
          })
        closing.set(room, done)
        return done
      },
    }
  }

  return {
    acquire,
    holders: (room) => entries.get(room)?.leases ?? 0,
    rooms: () => [...entries.keys()],
  }
}
