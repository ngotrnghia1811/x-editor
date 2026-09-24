import dgram from "node:dgram"
import { describeError } from "@x-editor/hub"
import { HubDiscoveryCache, type HubDiscoveryCacheOptions } from "./discovery-cache"
import { parseAnnouncePacket, type DiscoveredHub } from "./discovery-packet"

// Matches `packages/hub/src/discovery.ts`'s `BROADCAST_PORT`. A browser
// has no UDP API, so this listener exists only in the Electron main
// process, never in `packages/editor`.
const LISTEN_PORT = 21027

export interface HubDiscoveryListener {
  list(): DiscoveredHub[]
  stop(): void
}

// Binds a UDP socket that only ever RECEIVES the hub's existing broadcast
// (`packages/hub/src/discovery.ts`'s `startAnnouncing`, already shipping,
// already sending). This file adds no new behavior to the hub side, only
// a first listener for what it already sends.
export function startHubDiscoveryListener(options: HubDiscoveryCacheOptions = {}): HubDiscoveryListener {
  const cache = new HubDiscoveryCache(options)
  const socket = dgram.createSocket({ type: "udp4", reuseAddr: true })

  socket.on("error", (error: Error) => {
    console.error(`[desktop] UDP discovery socket error: ${describeError(error)}`)
  })

  socket.on("message", (message) => {
    const hub = parseAnnouncePacket(message)
    if (hub) cache.upsert(hub)
  })

  socket.bind(LISTEN_PORT)

  return {
    list(): DiscoveredHub[] {
      return cache.list()
    },
    stop(): void {
      cache.dispose()
      socket.close()
    },
  }
}
