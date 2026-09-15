import WS from "ws"
import type { ConnectionState, ConnectionStateStore } from "@x-editor/sync"

// `y-websocket`'s `WebsocketProvider` defaults `WebSocketPolyfill` to the
// browser global `WebSocket`, which does not exist under plain Node. `ws`'s
// own `WebSocket` class implements enough of the browser API (`onopen`,
// `onmessage`, `onclose`, `onerror`, `binaryType`, `readyState`, `OPEN`) to
// stand in for it, exactly as the brief suggests. This file is not itself
// a test (its name does not match `*.test.ts`), so Vitest never runs it
// directly.
export const wsPolyfill = WS as unknown as typeof WebSocket

export function waitForState(
  store: ConnectionStateStore,
  target: ConnectionState,
  timeoutMs = 5000
): Promise<void> {
  return new Promise((resolve, reject) => {
    if (store.getState() === target) {
      resolve()
      return
    }
    let unsubscribe: () => void = () => {}
    const timer = setTimeout(() => {
      unsubscribe()
      reject(
        new Error(
          `Timed out after ${timeoutMs}ms waiting for connection state "${target}". Last state was "${store.getState()}".`
        )
      )
    }, timeoutMs)
    unsubscribe = store.subscribe((next) => {
      if (next !== target) return
      clearTimeout(timer)
      unsubscribe()
      resolve()
    })
  })
}

export function waitFor(predicate: () => boolean, timeoutMs = 5000, intervalMs = 20): Promise<void> {
  return new Promise((resolve, reject) => {
    const start = Date.now()
    const check = (): void => {
      if (predicate()) {
        resolve()
        return
      }
      if (Date.now() - start > timeoutMs) {
        reject(new Error("Timed out waiting for condition"))
        return
      }
      setTimeout(check, intervalMs)
    }
    check()
  })
}
