import { createServer, type IncomingMessage, type Server as HttpServer, type ServerResponse } from "node:http"
import WebSocket, { WebSocketServer } from "ws"
import * as encoding from "lib0/encoding"
import * as decoding from "lib0/decoding"
import * as syncProtocol from "y-protocols/sync"
import * as awarenessProtocol from "y-protocols/awareness"
import * as Y from "yjs"
import { createDriveTierRuntime, type DriveTierCredentials, type DriveTierRuntime } from "./drive/drive-tier-runtime"
import { describeError } from "./error-message"
import { readAllowedOrigins } from "./hub-config"
import { isAllowedOrigin } from "./origin-policy"
import { createRoomPersistence, deleteRoomFile, type RoomPersistence } from "./persistence"
import { validateRoomName } from "./room-name"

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
  // Test-only seam, mirroring `hub-config.ts`'s `readHubPort(env = ...)`
  // override pattern: when present, this exact runtime is used instead
  // of building one from `drive` through a real Google OAuth client.
  // Lets a test prove the Drive-delete-on-room-delete policy over a
  // real HTTP call, backed by `InMemoryDriveApi`, with no real Google
  // account involved. `index.ts`, the one production caller, never sets
  // this and always goes through `drive` above.
  driveTierForTests?: DriveTierRuntime | null
  // Extra origins this hub serves, on top of the fixed rules in
  // `origin-policy.ts`. When this is omitted, `startHub` reads
  // `X_EDITOR_ALLOWED_ORIGINS` itself. WHY there: the CLI hub (`index.ts`)
  // and the Electron in-process hub (`packages/desktop`) both call
  // `startHub`, so both apply one policy with no second place to forget.
  // A test passes `[]` to stay independent of the environment.
  allowedOrigins?: readonly string[]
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

// WHY no "empty name defaults to 'default'" fallback: the editor never
// opens a socket for an empty room name. When `?room=` is empty,
// `packages/editor/src/main.ts` (`resolveInitialRoom`) opens the newest
// document or creates a new one, so a request that reaches this hub with a
// genuinely empty room name did not come from the editor. Section 2.5 of the brief requires the hub to reject an empty name
// outright, so this function returns whatever the URL actually named,
// empty string included, and lets `validateRoomName` (`./room-name.ts`)
// make that call.
function roomNameFromUrl(url: string | undefined): string {
  const pathname = (url ?? "/").split("?")[0] ?? "/"
  return decodeURIComponent(pathname.replace(/^\//, ""))
}

function pathnameOf(url: string | undefined): string {
  return (url ?? "/").split("?")[0] ?? "/"
}

// Deletes every Drive object a room ever created, once the room's local
// file is already gone. Exported, not only called from `handleDeleteRoom`
// below, so `delete-room-drive-cleanup.test.ts` can prove this exact
// policy against `InMemoryDriveApi`, with no real Google account and no
// dependency on `startHub`'s own closures. `driveTier` is `null` on every
// hub with Drive off, which is the default, so that case returns with no
// log line and no Drive call at all.
export async function cleanupDriveForRoom(driveTier: DriveTierRuntime | null, room: string): Promise<void> {
  if (!driveTier) return
  try {
    const result = await driveTier.makeRoomStore(room).deleteRoom()
    const failedNote = result.failedIds.length > 0 ? `, ${result.failedIds.length} file(s) could not be deleted` : ""
    console.log(`[hub] drive cleanup for room "${room}": deleted ${result.deletedFileNames.length} file(s)${failedNote}`)
  } catch (error) {
    // WHY this never rethrows: by the time this runs, `handleDeleteRoom`
    // has already removed the room's local file, so the document IS gone
    // locally regardless of what happens here. Failing the HTTP response
    // at this point would tell the caller the delete failed when it did
    // not. ADR Decision 4 makes the same call for a Drive write: a Drive
    // failure never blocks local editing. This applies that same rule to
    // deletion, the caller's local delete always runs first and always
    // succeeds on its own, and a Drive failure here only ever gets logged.
    // `describeError`, never the raw object: see `error-message.ts`.
    console.error(`[hub] drive cleanup failed for room "${room}": ${describeError(error)}`)
  }
}

// Logs one line for each refused request, so an operator who serves the
// editor from a new address can see why it cannot connect and which
// variable fixes it. `JSON.stringify` quotes the header value, so a control
// character inside a hostile header cannot start a false second log line.
function logRefusedOrigin(request: string, origin: string | undefined): void {
  console.warn(
    `[hub] refused ${request} from origin ${JSON.stringify(origin)}. ` +
      "Add the origin to X_EDITOR_ALLOWED_ORIGINS to allow it."
  )
}

export async function startHub(options: HubOptions): Promise<Hub> {
  const host = options.host ?? "0.0.0.0"
  const rooms = new Map<string, Room>()
  const allowedOrigins = options.allowedOrigins ?? readAllowedOrigins()

  // WHY this runs once per process, not once per room: every room shares
  // the same Google account and the same OAuth token, so there is exactly
  // one Drive tier to bootstrap regardless of how many rooms this hub ever
  // opens. `createDriveTierRuntime` never throws. A Drive that cannot
  // start leaves this `null`, and every room falls back to local-only
  // storage, per Part 4.4 of the brief.
  const driveTier: DriveTierRuntime | null =
    options.driveTierForTests !== undefined
      ? options.driveTierForTests
      : options.drive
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

  const DELETE_ROOM_PATH = /^\/rooms\/([^/]+)$/

  // Section 2.5 of the brief: "Add a small HTTP endpoint or a control
  // message. Choose one and explain your choice." This hub already runs
  // one plain HTTP server underneath the WebSocket upgrade (`httpServer`
  // below), so a `DELETE /rooms/:name` request costs no new port and no
  // new listener, only one more route on a server that already exists. A
  // control message would need a new entry in the `MESSAGE_SYNC` /
  // `MESSAGE_AWARENESS` wire protocol that `y-websocket`'s own client does
  // not know how to send, so the editor's `SyncClient` would need a raw
  // socket escape hatch just for this one action. An HTTP call needs
  // nothing from `SyncClient` at all: `workspace/hub-http.ts` builds the
  // URL from the same hub address already configured for the WebSocket.
  async function handleDeleteRoom(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const match = DELETE_ROOM_PATH.exec(pathnameOf(request.url))
    if (!match) {
      response.writeHead(404, { "content-type": "text/plain" })
      response.end("Not found\n")
      return
    }

    const roomName = decodeURIComponent(match[1] ?? "")
    const validation = validateRoomName(roomName)
    if (!validation.valid) {
      response.writeHead(400, { "content-type": "text/plain" })
      response.end(`Rejected room name: ${validation.reason ?? "invalid"}\n`)
      return
    }

    // A room already open in this process must stop writing to disk and
    // disconnect its sockets BEFORE the file is removed. Otherwise a
    // pending debounced `scheduleSave` timer (`persistence.ts`) would
    // recreate the very file this request is about to delete, and a
    // connected client would keep editing a room whose file just vanished
    // underneath it with no signal that anything changed.
    const room = rooms.get(roomName)
    if (room) {
      room.persistence.dispose()
      for (const connection of room.connections) {
        connection.socket.close(4400, "Room deleted")
      }
      rooms.delete(roomName)
    }

    await deleteRoomFile(options.dataDir, roomName)

    // Runs AFTER the local delete above, and its own errors never reach
    // this response. See `cleanupDriveForRoom`'s own WHY comment for the
    // full reasoning: the document is already gone locally by this line,
    // so a Drive-side failure here must never turn into a failed
    // response for a delete that, from the user's point of view, worked.
    await cleanupDriveForRoom(driveTier, roomName)

    response.writeHead(204)
    response.end()
  }

  const httpServer: HttpServer = createServer((req, res) => {
    // WHY CORS headers exist at all: the editor page and the hub are two
    // different origins (the Vite dev server on one port, this hub on
    // another), and `DELETE` is not a CORS "simple method". A browser
    // therefore sends an `OPTIONS` preflight before the real
    // `DELETE /rooms/:name` request (`workspace/hub-http.ts`), and it
    // blocks that preflight when the response carries no
    // `Access-Control-Allow-Origin` header. Node's own `fetch` does not
    // enforce CORS, so only a real browser check catches a missing header.
    //
    // WHY the header echoes the request origin instead of `*` (audit
    // Major 1): `*` let every web page in the user's browser delete a
    // room. The hub now names only an origin that `origin-policy.ts`
    // allows, and it refuses a `DELETE` or `OPTIONS` from any other origin
    // with 403 before any handler runs. A request with no `Origin` header
    // comes from a non-browser client, which ignores CORS headers, so the
    // hub sets none for it.
    const origin = req.headers.origin
    const originAllowed = isAllowedOrigin(origin, allowedOrigins)
    // WHY `vary: origin`: the CORS headers of a response now depend on the
    // request origin. This header stops a cache from serving a response
    // built for one origin to a request from another origin.
    res.setHeader("vary", "origin")
    if (origin !== undefined && originAllowed) {
      res.setHeader("access-control-allow-origin", origin)
      res.setHeader("access-control-allow-methods", "GET, DELETE, OPTIONS")
      res.setHeader("access-control-allow-headers", "content-type")
    }

    if (!originAllowed && (req.method === "DELETE" || req.method === "OPTIONS")) {
      logRefusedOrigin(`an HTTP ${req.method} request`, origin)
      res.writeHead(403, { "content-type": "text/plain" })
      res.end("Forbidden origin\n")
      return
    }

    if (req.method === "OPTIONS") {
      res.writeHead(204)
      res.end()
      return
    }
    if (req.method === "DELETE") {
      void handleDeleteRoom(req, res)
      return
    }
    res.writeHead(200, { "content-type": "text/plain" })
    res.end("x-editor hub\n")
  })

  const wss = new WebSocketServer({
    server: httpServer,
    // Audit Major 1: refuse a WebSocket from a disallowed origin with HTTP
    // 403, before the upgrade completes. WHY `verifyClient` and not a
    // hand-written `upgrade` listener: the installed `ws@8.21.3` source
    // (`lib/websocket-server.js`, `handleUpgrade`) calls the two-argument
    // form of `verifyClient` before `completeUpgrade`, and passes the
    // status code to `abortHandshake`, which writes the HTTP response and
    // destroys the socket. A hand-written listener needs `noServer: true`,
    // and that mode removes the `error` re-emit that the `EADDRINUSE`
    // handling below depends on. The one-argument form always answers 401,
    // so this code uses the two-argument form to answer 403.
    verifyClient: (info, callback) => {
      // `@types/ws` types `origin` as `string`, but `ws` reads the raw
      // header, which is `undefined` when a client sends none.
      const origin: string | undefined = info.origin
      if (isAllowedOrigin(origin, allowedOrigins)) {
        callback(true)
        return
      }
      logRefusedOrigin("a WebSocket upgrade", origin)
      callback(false, 403, "Forbidden origin")
    },
  })

  // WHY this listener exists, and why it is attached to `wss`, not to
  // `httpServer`: `ws`'s own `WebSocketServer`, constructed with
  // `{ server: httpServer }`, attaches its own `error` listener directly
  // onto `httpServer` and re-emits that event on itself
  // (`ws/lib/websocket-server.js`'s `addListeners` call in its
  // constructor, read from the installed `ws@8.21.3` source). An
  // `EventEmitter`'s default behavior for an unhandled `error` event is
  // to throw, so `wss`'s re-emitted copy crashes the process with a raw
  // stack trace even when `httpServer` itself has its own listener. This
  // is exactly the bare `Error: listen EADDRINUSE` trace a user saw when
  // a five-day-old stale hub still held the port (Part 2 of the brief).
  // A permanent listener, not a `.once`, because a startup failure is not
  // the only time this can fire, and this file already logs a
  // per-connection socket error the same way instead of letting it crash
  // the hub (see `socket.on("error", ...)` below).
  let startupSettled = false
  wss.on("error", (error: Error) => {
    if (startupSettled) {
      console.error(`[hub] websocket server error: ${describeError(error)}`)
    }
  })

  wss.on("connection", (socket: WebSocket, request) => {
    const roomName = roomNameFromUrl(request.url)

    const validation = validateRoomName(roomName)
    if (!validation.valid) {
      // Close before any room is created and before a single message is
      // read, so a rejected name never reaches `persistence.ts`'s
      // `roomFilePath`. Code 4400 sits inside the 4400-4499 range
      // `WebsocketProvider`'s own `defaultShouldReconnect` treats as
      // permanent (`y-websocket/src/y-websocket.js`, referenced in the
      // `MESSAGE_SYNC` comment above), so the client stops retrying and
      // surfaces an "error" connection state instead of hammering a room
      // name the hub will never accept.
      socket.close(4400, `Rejected room name: ${validation.reason ?? "invalid"}`)
      return
    }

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
        console.error(`[hub] socket error in room "${roomName}": ${describeError(error)}`)
      })
    })
  })

  // Listening on `wss`, not on `httpServer` directly, is what actually
  // catches a bind failure such as `EADDRINUSE`: see the `wss.on("error",
  // ...)` comment above for why `httpServer`'s own `error` event is not
  // enough by itself. Converting it into a rejected promise lets the
  // caller (`index.ts`'s `main`) catch `EADDRINUSE` specifically and
  // print a message naming the port and the process holding it, instead
  // of a bare stack trace.
  await new Promise<void>((resolve, reject) => {
    const handleStartupError = (error: Error): void => {
      startupSettled = true
      reject(error)
    }
    wss.once("error", handleStartupError)
    httpServer.listen(options.port ?? 0, host, () => {
      wss.off("error", handleStartupError)
      startupSettled = true
      resolve()
    })
  })

  const address = httpServer.address()
  const port = typeof address === "object" && address !== null ? address.port : (options.port ?? 0)

  return {
    port,
    host,
    async close(): Promise<void> {
      // Order matters (Part 1.3 of the brief): stop accepting new work
      // first, then flush, then release handles. These two calls only
      // REGISTER the close intent, they do not wait for it, so no new
      // connection or room can start from this line on, before a single
      // byte of the flush below has run.
      const wssClosed = new Promise<void>((resolve, reject) => {
        wss.close((error) => (error ? reject(error) : resolve()))
      })
      const httpClosed = new Promise<void>((resolve, reject) => {
        httpServer.close((error) => (error ? reject(error) : resolve()))
      })

      for (const room of rooms.values()) {
        await room.persistence.flush(room.doc)
      }

      // Release handles. `socket.close()` performs a graceful WebSocket
      // handshake that waits for the peer to send its own close frame
      // back, and an unresponsive peer gets up to `ws`'s own 30 second
      // `CLOSE_TIMEOUT` (installed at
      // `ws/lib/constants.js`, read directly, not assumed) before the
      // library forces the socket shut on its own. A laptop that went to
      // sleep mid-session, one WiFi drop away on any of the 3 machines
      // this hub serves, never sends that frame, so `wss.close()` above
      // (which waits for every tracked client to finish closing) and
      // `httpServer.close()` right behind it both stall on exactly this,
      // which is the confirmed cause of Part 1's incident: a real repro
      // with one unresponsive client held the process alive for 30.08s,
      // matching that constant exactly. Every room already flushed
      // above, so no data depends on a graceful handshake finishing.
      // `terminate()` drops the TCP socket immediately, with no round
      // trip to a peer that may never answer.
      for (const room of rooms.values()) {
        for (const connection of room.connections) {
          connection.socket.terminate()
        }
      }
      // Covers a socket `wss` never tracked at all, for example an idle
      // HTTP keep-alive connection that made one plain request (the
      // `DELETE /rooms/:name` caller, or a CORS preflight) and never
      // upgraded to WebSocket. `httpServer.close()` on its own waits for
      // a connection like that to end on its own timing, with no bound.
      httpServer.closeAllConnections()

      await Promise.all([wssClosed, httpClosed])
    },
  }
}
