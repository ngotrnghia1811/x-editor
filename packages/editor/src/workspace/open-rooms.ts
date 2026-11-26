// Unit 38C: the rooms that the panes own now. It replaces the one `Set` of
// the single document session (unit 24C, S1).
//
// A pane claims a room when a mount starts and keeps the old claim until its
// old session is gone. The replication queue and the folder merge read `has`,
// so no second connection opens for a room that a pane owns. WHY a claim per
// owner: two panes can show one room, and one pane that leaves must not free
// the room for the other pane.

export interface OpenRooms {
  claim(owner: number, room: string): void
  release(owner: number, room: string): void
  releaseAll(owner: number): void
  has(room: string): boolean
  rooms(): string[]
}

export function createOpenRooms(): OpenRooms {
  const claims = new Map<number, Set<string>>()

  return {
    claim(owner, room) {
      const held = claims.get(owner) ?? new Set<string>()
      held.add(room)
      claims.set(owner, held)
    },
    release(owner, room) {
      const held = claims.get(owner)
      if (!held) return
      held.delete(room)
      if (held.size === 0) claims.delete(owner)
    },
    releaseAll(owner) {
      claims.delete(owner)
    },
    has(room) {
      for (const held of claims.values()) if (held.has(room)) return true
      return false
    },
    rooms() {
      const all = new Set<string>()
      for (const held of claims.values()) for (const room of held) all.add(room)
      return [...all]
    },
  }
}
