#!/usr/bin/env node
// Plain JS, not TypeScript, because `sigterm-shutdown.test.ts` spawns this
// as its OWN process with plain `node`, never through `tsx` or a bundler.
// It is not a `.test.ts` file, so Vitest never picks it up on its own.
//
// Connects one real WebSocket client to a hub and then goes idle. The test
// that spawns this file sends it SIGSTOP right after it prints
// CLIENT_CONNECTED, freezing it mid-session with no close frame and no TCP
// FIN ever sent, the same shape at the wire level as a laptop going to
// sleep while connected. That exact condition is the confirmed cause of
// the shutdown hang this test file's companion test guards against.
import WS from "ws"

const port = process.argv[2]
const room = process.argv[3] ?? "zombie-room"
const socket = new WS(`ws://127.0.0.1:${port}/${room}`)

socket.on("open", () => {
  console.log("CLIENT_CONNECTED")
})
socket.on("error", (error) => {
  console.log("CLIENT_ERROR", String(error))
})
