import dgram from "node:dgram"
import { describeError } from "./error-message"

// Syncthing-style LAN announcement, per ADR Decision 3 and section 2.1.5 of
// the brief. A browser cannot listen for this (there is no browser UDP
// API), so nothing in this repository consumes it yet. It exists for a
// later desktop-shell round that can bind a UDP socket outside a browser.
const BROADCAST_PORT = 21027
const BROADCAST_ADDRESS = "255.255.255.255"
const ANNOUNCE_INTERVAL_MS = 30000

export interface AnnouncePayload {
  hubId: string
  wsPort: number
  addresses: string[]
}

export interface Announcer {
  stop(): void
}

// The one wire-format constant both sides must agree on. A listener
// checks this field before it trusts the rest of a packet, because
// nothing about a shared LAN broadcast address guarantees only this
// project's own hubs ever send to port 21027.
export const ANNOUNCE_APP_ID = "x-editor"

// Exported so a listener's own test can build a real packet through this
// exact function, the same one `startAnnouncing` below uses, instead of
// a hand-rolled duplicate that could silently drift from the real wire
// format.
export function encodeAnnouncePayload(payload: AnnouncePayload): Buffer {
  return Buffer.from(JSON.stringify({ app: ANNOUNCE_APP_ID, ...payload }))
}

// Sends the hub id, the WebSocket port, and the LAN addresses only. No
// document content ever travels over this socket.
export function startAnnouncing(payload: AnnouncePayload): Announcer {
  const socket = dgram.createSocket("udp4")
  const message = encodeAnnouncePayload(payload)
  let bound = false

  socket.on("error", (error: Error) => {
    console.error(`[hub] UDP announce socket error: ${describeError(error)}`)
  })

  socket.bind(() => {
    socket.setBroadcast(true)
    bound = true
  })

  function send(): void {
    if (!bound) return
    socket.send(message, BROADCAST_PORT, BROADCAST_ADDRESS)
  }

  const interval = setInterval(send, ANNOUNCE_INTERVAL_MS)
  // The first announcement does not wait a full interval. `bind()`'s
  // callback runs on the next tick in Node, so 50ms is enough slack for it
  // to have set `bound = true` before this fires.
  const initialSend = setTimeout(send, 50)

  return {
    stop(): void {
      clearInterval(interval)
      clearTimeout(initialSend)
      socket.close()
    },
  }
}
