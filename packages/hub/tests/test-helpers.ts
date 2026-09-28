import * as decoding from "lib0/decoding"
import * as encoding from "lib0/encoding"
import WS from "ws"
import * as syncProtocol from "y-protocols/sync"
import * as Y from "yjs"
import type { ConnectionState, ConnectionStateStore } from "@x-editor/sync"

// The message type of a Yjs sync message, the same value as `server.ts`.
const MESSAGE_SYNC = 0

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

// Reads the state that the hub itself holds for one room: a plain `ws`
// socket sends sync step 1 of an empty document, and the sync step 2
// answer of the hub goes into a new `Y.Doc`. WHY no `createSyncClient`
// here: that client also reads the IndexedDB copy of the room, and its
// `y-websocket` provider also takes updates from a `BroadcastChannel`, which
// Node has, from any other client of the same room in this process. Either
// path can give the text with no help from the hub, so a test of what the
// hub stores must not use them.
export function readRoomFromHub(hubUrl: string, room: string, timeoutMs = 5000): Promise<Y.Doc> {
  return new Promise((resolve, reject) => {
    const doc = new Y.Doc()
    const socket = new WS(`${hubUrl}/${encodeURIComponent(room)}`)
    socket.binaryType = "arraybuffer"
    const timer = setTimeout(() => {
      socket.terminate()
      reject(new Error(`Timed out after ${timeoutMs}ms waiting for the hub state of room "${room}"`))
    }, timeoutMs)
    socket.on("open", () => {
      const encoder = encoding.createEncoder()
      encoding.writeVarUint(encoder, MESSAGE_SYNC)
      syncProtocol.writeSyncStep1(encoder, doc)
      socket.send(encoding.toUint8Array(encoder))
    })
    socket.on("message", (data: ArrayBuffer) => {
      const decoder = decoding.createDecoder(new Uint8Array(data))
      if (decoding.readVarUint(decoder) !== MESSAGE_SYNC) return
      const reply = encoding.createEncoder()
      const type = syncProtocol.readSyncMessage(decoder, reply, doc, null)
      if (type !== syncProtocol.messageYjsSyncStep2) return
      clearTimeout(timer)
      socket.close()
      resolve(doc)
    })
    socket.on("error", (error) => {
      clearTimeout(timer)
      reject(error)
    })
  })
}
