// The five states the brief requires. `offline` means no hub address is
// configured, or the client disconnected on purpose. `connecting` covers
// both the first attempt and every automatic retry. `connected` is a live
// socket that has not finished its first sync exchange yet. `synced` is
// the steady, good state. `error` is a permanent close (see
// `create-sync-client.ts` for the close-code policy) that stops automatic
// retries until the user acts.
export type ConnectionState = "offline" | "connecting" | "connected" | "synced" | "error"

export interface ConnectionStateStore {
  getState(): ConnectionState
  subscribe(listener: (state: ConnectionState) => void): () => void
}

export interface MutableConnectionStateStore extends ConnectionStateStore {
  setState(next: ConnectionState): void
}

export function createConnectionStateStore(initial: ConnectionState = "offline"): MutableConnectionStateStore {
  let state = initial
  const listeners = new Set<(state: ConnectionState) => void>()

  function getState(): ConnectionState {
    return state
  }

  function setState(next: ConnectionState): void {
    if (next === state) return
    state = next
    for (const listener of listeners) listener(state)
  }

  function subscribe(listener: (state: ConnectionState) => void): () => void {
    listeners.add(listener)
    return () => {
      listeners.delete(listener)
    }
  }

  return { getState, setState, subscribe }
}

// Round 22: resolves `true` when `store` reaches `wanted`, or `false` after
// `timeoutMs`. The undo of a delete uses it to wait, for a limited time,
// until the hub has a room's state.
export function waitForConnectionState(store: ConnectionStateStore, wanted: ConnectionState, timeoutMs: number): Promise<boolean> {
  if (store.getState() === wanted) return Promise.resolve(true)
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      unsubscribe()
      resolve(false)
    }, timeoutMs)
    const unsubscribe = store.subscribe((state) => {
      if (state !== wanted) return
      clearTimeout(timer)
      unsubscribe()
      resolve(true)
    })
  })
}
