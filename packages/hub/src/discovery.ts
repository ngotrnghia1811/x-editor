import dgram from "node:dgram"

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

// Sends the hub id, the WebSocket port, and the LAN addresses only. No
// document content ever travels over this socket.
export function startAnnouncing(payload: AnnouncePayload): Announcer {
  const socket = dgram.createSocket("udp4")
  const message = Buffer.from(JSON.stringify({ app: "x-editor", ...payload }))
  let bound = false

  socket.on("error", (error: Error) => {
    console.error("[hub] UDP announce socket error", error)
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
