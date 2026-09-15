import { createServer, type Server as HttpServer } from "node:http"
import WebSocket, { WebSocketServer } from "ws"
import * as encoding from "lib0/encoding"
import * as decoding from "lib0/decoding"
import * as syncProtocol from "y-protocols/sync"
import * as awarenessProtocol from "y-protocols/awareness"
import * as Y from "yjs"
import { createDriveTierRuntime, type DriveTierCredentials, type DriveTierRuntime } from "./drive/drive-tier-runtime"
import { createRoomPersistence, type RoomPersistence } from "./persistence"

// Wire framing matches `y-websocket`'s client exactly
// (`node_modules/y-websocket/src/y-websocket.js`, `messageSync` /
// `messageAwareness` / `messageQueryAwareness`). Reusing the same numbers
// is what lets an unmodified `WebsocketProvider` talk to this hand-rolled
// server. `y-websocket` 3.1.0 ships no server entry point of its own (its
// `package.json` `files` list is `["dist/*", "src/*"]`, no `bin/`), and
// `@y/websocket-server` depends on `yjs@^14.0.0-7`, the still-unreleased
// major version ADR Decision 2 explicitly defers. Neither is usable this
// round, so this file is the brief's named fallback: `ws` plus
// `y-protocols`.
const MESSAGE_SYNC = 0
const MESSAGE_AWARENESS = 1
const MESSAGE_QUERY_AWARENESS = 3

interface HubConnection {
  socket: WebSocket
  room: string
  controlledClientIds: Set<number>
}

interface Room {
  doc: Y.Doc
  awareness: awarenessProtocol.Awareness
  connections: Set<HubConnection>
  persistence: RoomPersistence
}

export interface HubOptions {
  host?: string
  port?: number
  dataDir: string
  // Present only when `X_EDITOR_DRIVE=1` and both Google credential env
  // vars are set (Part 4.4 of the brief). `null` or omitted keeps the hub
  // on local file storage only, which is the default.
  drive?: DriveTierCredentials | null
}

export interface Hub {
  readonly port: number
  readonly host: string
  close(): Promise<void>
}

function sendRaw(socket: WebSocket, buffer: Uint8Array): void {
  if (socket.readyState === WebSocket.OPEN) {
    socket.send(buffer)
  }
}

function toUint8Array(data: WebSocket.RawData): Uint8Array {
  if (Buffer.isBuffer(data)) return new Uint8Array(data.buffer, data.byteOffset, data.byteLength)
  if (Array.isArray(data)) return new Uint8Array(Buffer.concat(data))
  return new Uint8Array(data)
}

function roomNameFromUrl(url: string | undefined): string {
  const pathname = (url ?? "/").split("?")[0] ?? "/"
  const name = decodeURIComponent(pathname.replace(/^\//, ""))
  return name.length > 0 ? name : "default"
}

export async function startHub(options: HubOptions): Promise<Hub> {
  const host = options.host ?? "0.0.0.0"
  const rooms = new Map<string, Room>()

  // WHY this runs once per process, not once per room: every room shares
  // the same Google account and the same OAuth token, so there is exactly
  // one Drive tier to bootstrap regardless of how many rooms this hub ever
  // opens. `createDriveTierRuntime` never throws. A Drive that cannot
  // start leaves this `null`, and every room falls back to local-only
  // storage, per Part 4.4 of the brief.
  const driveTier: DriveTierRuntime | null = options.drive
    ? await createDriveTierRuntime(options.drive, options.dataDir)
    : null

  function broadcastUpdate(room: Room, update: Uint8Array, origin: unknown): void {
    const encoder = encoding.createEncoder()
    encoding.writeVarUint(encoder, MESSAGE_SYNC)
    syncProtocol.writeUpdate(encoder, update)
    const buffer = encoding.toUint8Array(encoder)
    for (const connection of room.connections) {
      if (connection === origin) continue
      sendRaw(connection.socket, buffer)
    }
  }

  function broadcastAwareness(room: Room, clientIds: number[], origin: unknown): void {
    if (clientIds.length === 0) return
    const encoder = encoding.createEncoder()
    encoding.writeVarUint(encoder, MESSAGE_AWARENESS)
    encoding.writeVarUint8Array(encoder, awarenessProtocol.encodeAwarenessUpdate(room.awareness, clientIds))
    const buffer = encoding.toUint8Array(encoder)
    for (const connection of room.connections) {
      if (connection === origin) continue
      sendRaw(connection.socket, buffer)
    }
  }

  async function getOrCreateRoom(name: string): Promise<Room> {
    const existing = rooms.get(name)
    if (existing) return existing

    const doc = new Y.Doc()
    const awareness = new awarenessProtocol.Awareness(doc)
    // `new Awareness(doc)` seeds an empty (non-null) local state for its
    // own `doc.clientID` in its constructor. The hub is not a user and
    // must not appear as a phantom connected peer, so that seeded state is
    // cleared immediately, before any real client can observe it.
    awareness.setLocalState(null)

    const persistence = createRoomPersistence(options.dataDir, name, driveTier)
    await persistence.load(doc)

    const room: Room = { doc, awareness, connections: new Set(), persistence }
    rooms.set(name, room)

    doc.on("update", (update: Uint8Array, origin: unknown) => {
      broadcastUpdate(room, update, origin)
      room.persistence.scheduleSave(room.doc)
    })

    awareness.on(
      "update",
      (
        { added, updated, removed }: { added: number[]; updated: number[]; removed: number[] },
        origin: unknown
      ) => {
        broadcastAwareness(room, added.concat(updated).concat(removed), origin)
      }
    )

    return room
  }

  const httpServer: HttpServer = createServer((_req, res) => {
    res.writeHead(200, { "content-type": "text/plain" })
    res.end("x-editor hub\n")
  })

  const wss = new WebSocketServer({ server: httpServer })

  wss.on("connection", (socket: WebSocket, request) => {
    const roomName = roomNameFromUrl(request.url)

    // WHY: `getOrCreateRoom` performs real disk I/O the first time a
    // persisted room loads in this process, which is exactly what happens
    // right after a hub restart. The socket can already be emitting
    // `message` events while that `await` is in flight, and a listener
    // attached only once the promise resolves would miss them, silently
    // dropping the client's opening sync step 1. This buffers raw frames
    // until the room is ready, then replays them in order. A hub restart
    // test caught this race the first time this file was written.
    const bufferedMessages: WebSocket.RawData[] = []
    let roomReady = false
    let closedBeforeReady = false
    const bufferListener = (data: WebSocket.RawData): void => {
      if (!roomReady) bufferedMessages.push(data)
    }
    socket.on("message", bufferListener)
    socket.once("close", () => {
      if (!roomReady) closedBeforeReady = true
    })

    void getOrCreateRoom(roomName).then((room) => {
      socket.off("message", bufferListener)
      roomReady = true
      if (closedBeforeReady) return

      const connection: HubConnection = { socket, room: roomName, controlledClientIds: new Set() }
      room.connections.add(connection)

      const trackAwareness = (
        { added, updated }: { added: number[]; updated: number[]; removed: number[] },
        origin: unknown
      ): void => {
        if (origin !== connection) return
        for (const id of added.concat(updated)) connection.controlledClientIds.add(id)
      }
      room.awareness.on("update", trackAwareness)

      // Server-initiated half of the handshake: send our state vector so
      // the client's reply (sync step 2) carries exactly what we are
      // missing. `WebsocketProvider` sends its own sync step 1 on open
      // regardless (`node_modules/y-websocket/src/y-websocket.js`,
      // `websocket.onopen`), so both directions converge either way. This
      // hub also pushes step 1 first so a client that briefly appears
      // before ever sending anything (there is none today, but nothing
      // here depends on client-side timing) still receives the room.
      const syncEncoder = encoding.createEncoder()
      encoding.writeVarUint(syncEncoder, MESSAGE_SYNC)
      syncProtocol.writeSyncStep1(syncEncoder, room.doc)
      sendRaw(socket, encoding.toUint8Array(syncEncoder))

      if (room.awareness.getStates().size > 0) {
        const awarenessEncoder = encoding.createEncoder()
        encoding.writeVarUint(awarenessEncoder, MESSAGE_AWARENESS)
        encoding.writeVarUint8Array(
          awarenessEncoder,
          awarenessProtocol.encodeAwarenessUpdate(room.awareness, Array.from(room.awareness.getStates().keys()))
        )
        sendRaw(socket, encoding.toUint8Array(awarenessEncoder))
      }

      function handleMessage(data: WebSocket.RawData): void {
        const decoder = decoding.createDecoder(toUint8Array(data))
        const messageType = decoding.readVarUint(decoder)
        switch (messageType) {
          case MESSAGE_SYNC: {
            const encoder = encoding.createEncoder()
            encoding.writeVarUint(encoder, MESSAGE_SYNC)
            syncProtocol.readSyncMessage(decoder, encoder, room.doc, connection)
            if (encoding.length(encoder) > 1) {
              sendRaw(socket, encoding.toUint8Array(encoder))
            }
            break
          }
          case MESSAGE_AWARENESS: {
            awarenessProtocol.applyAwarenessUpdate(room.awareness, decoding.readVarUint8Array(decoder), connection)
            break
          }
          case MESSAGE_QUERY_AWARENESS: {
            const encoder = encoding.createEncoder()
            encoding.writeVarUint(encoder, MESSAGE_AWARENESS)
            encoding.writeVarUint8Array(
              encoder,
              awarenessProtocol.encodeAwarenessUpdate(room.awareness, Array.from(room.awareness.getStates().keys()))
            )
            sendRaw(socket, encoding.toUint8Array(encoder))
            break
          }
          default:
            console.error(`[hub] unknown message type ${messageType} in room "${roomName}"`)
        }
      }

      socket.on("message", handleMessage)
      for (const data of bufferedMessages) handleMessage(data)

      socket.on("close", () => {
        room.connections.delete(connection)
        room.awareness.off("update", trackAwareness)
        awarenessProtocol.removeAwarenessStates(room.awareness, Array.from(connection.controlledClientIds), connection)
      })

      socket.on("error", (error: Error) => {
        console.error(`[hub] socket error in room "${roomName}"`, error)
      })
    })
  })

  await new Promise<void>((resolve) => {
    httpServer.listen(options.port ?? 0, host, resolve)
  })

  const address = httpServer.address()
  const port = typeof address === "object" && address !== null ? address.port : (options.port ?? 0)

  return {
    port,
    host,
    async close(): Promise<void> {
      for (const room of rooms.values()) {
        await room.persistence.flush(room.doc)
        for (const connection of room.connections) {
          connection.socket.close()
        }
      }
      await new Promise<void>((resolve, reject) => {
        wss.close((error) => (error ? reject(error) : resolve()))
      })
      await new Promise<void>((resolve, reject) => {
        httpServer.close((error) => (error ? reject(error) : resolve()))
      })
    },
  }
}
