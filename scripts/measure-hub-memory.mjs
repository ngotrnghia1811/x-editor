#!/usr/bin/env node
// Unit 25A: measures the memory of a hub process before and after one
// replication pass pulls every document from it.
//
// The steps:
// 1. Write the room files of many documents of mixed size into a new
//    temporary data folder. The text sits in the `prosemirror` XML fragment,
//    typed in short pieces, the form that the live editor makes.
// 2. Start the hub (`packages/hub/src/server.ts`, `startHub`) in a child
//    process with `--expose-gc`, on a free loopback port (never 17017),
//    with Drive off. The child does not announce itself on the LAN.
// 3. Read the memory of the hub after a full garbage collection: at start,
//    right after the pass, and again after a wait.
// 4. Pull every document once, one at a time, the way the replication queue
//    of the editor does (`packages/sync/src/replicate-room.ts`): send an
//    empty state vector, read the answer, close the socket.
//
// Usage: node scripts/measure-hub-memory.mjs [--docs 240] [--settle-ms 20000] [--seed 25]
// Prints a table and one `MEASURE_RESULT {json}` line. The temporary folder
// and the child process go at the end.
import { spawn } from "node:child_process"
import { mkdtemp, readdir, rm, stat, writeFile } from "node:fs/promises"
import { createRequire } from "node:module"
import net from "node:net"
import os from "node:os"
import path from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const HUB_DIR = path.resolve(__dirname, "../packages/hub")
const hubRequire = createRequire(path.join(HUB_DIR, "package.json"))
const load = (name) => import(pathToFileURL(hubRequire.resolve(name)).href)
const [Y, wsModule, encoding, decoding, syncProtocol] = await Promise.all([
  load("yjs"),
  load("ws"),
  load("lib0/encoding"),
  load("lib0/decoding"),
  load("y-protocols/sync"),
])
const WebSocket = wsModule.default ?? wsModule.WebSocket

const FORBIDDEN_PORT = 17017
const MESSAGE_SYNC = 0
const PULL_TIMEOUT_MS = 15_000

function parseArgs(argv) {
  const args = { docs: 240, settleMs: 20_000, seed: 25 }
  for (let index = 0; index < argv.length; index += 2) {
    const value = Number.parseInt(argv[index + 1] ?? "", 10)
    if (!Number.isInteger(value) || value < 0) throw new Error(`${argv[index]} needs a whole number`)
    if (argv[index] === "--docs") args.docs = value
    else if (argv[index] === "--settle-ms") args.settleMs = value
    else if (argv[index] === "--seed") args.seed = value
    else throw new Error(`Unknown option "${argv[index]}"`)
  }
  return args
}

// A small seeded random source, so two runs write the same documents.
function createRandom(seed) {
  let state = seed >>> 0 || 1
  return () => {
    state ^= state << 13
    state ^= state >>> 17
    state ^= state << 5
    return (state >>> 0) / 4294967296
  }
}

const WORDS = "the quick brown fox jumps over a lazy dog while notes sync between three machines on one network every day".split(" ")

// The size classes of the documents: most are short notes, some are long.
const SIZE_CLASSES = [
  { name: "small", share: 0.6, minChars: 500, maxChars: 5_000 },
  { name: "medium", share: 0.3, minChars: 20_000, maxChars: 80_000 },
  { name: "large", share: 0.1, minChars: 200_000, maxChars: 400_000 },
]

function sizeClassOf(index, total) {
  let limit = 0
  for (const sizeClass of SIZE_CLASSES) {
    limit += sizeClass.share * total
    if (index < limit) return sizeClass
  }
  return SIZE_CLASSES[SIZE_CLASSES.length - 1]
}

// Types `chars` characters into paragraphs of about 400 characters, in
// pieces of 20 to 60 characters, so the document holds many Yjs items.
function buildDocument(random, chars) {
  const doc = new Y.Doc()
  const fragment = doc.getXmlFragment("prosemirror")
  let written = 0
  while (written < chars) {
    const paragraph = new Y.XmlElement("paragraph")
    const text = new Y.XmlText()
    paragraph.insert(0, [text])
    fragment.insert(fragment.length, [paragraph])
    const paragraphLength = Math.min(chars - written, 300 + Math.floor(random() * 200))
    let inParagraph = 0
    while (inParagraph < paragraphLength) {
      let piece = ""
      const pieceLength = 20 + Math.floor(random() * 40)
      while (piece.length < pieceLength) piece += `${WORDS[Math.floor(random() * WORDS.length)]} `
      piece = piece.slice(0, Math.min(pieceLength, paragraphLength - inParagraph))
      text.insert(text.length, piece)
      inParagraph += piece.length
    }
    written += paragraphLength
  }
  const update = Y.encodeStateAsUpdate(doc)
  doc.destroy()
  return update
}

function freePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer()
    server.unref()
    server.on("error", reject)
    server.listen(0, "127.0.0.1", () => {
      const address = server.address()
      const port = typeof address === "object" && address !== null ? address.port : null
      server.close(() => (port && port !== FORBIDDEN_PORT ? resolve(port) : reject(new Error("no free port"))))
    })
  })
}

// The hub child. It answers each "mem" message with its memory after two
// full garbage collections.
const CHILD_CODE = `
const { startHub } = await import("./src/server.ts")
const hub = await startHub({ host: "127.0.0.1", port: Number(process.env.MEASURE_PORT), dataDir: process.env.MEASURE_DATA_DIR, allowedOrigins: [] })
process.on("message", (message) => {
  if (message === "mem") {
    globalThis.gc()
    globalThis.gc()
    // \`loadedRooms\` exists from Unit 25A on. An older hub reports null.
    process.send({ memory: process.memoryUsage(), rooms: typeof hub.loadedRooms === "function" ? hub.loadedRooms().length : null })
  } else if (message === "stop") {
    void hub.close().then(() => process.exit(0))
  }
})
process.send({ ready: hub.port })
`

function startChild(port, dataDir) {
  const child = spawn(process.execPath, ["--expose-gc", "--import", "tsx", "--input-type=module", "-e", CHILD_CODE], {
    cwd: HUB_DIR,
    env: { ...process.env, MEASURE_PORT: String(port), MEASURE_DATA_DIR: dataDir, X_EDITOR_DRIVE: "0" },
    stdio: ["ignore", "inherit", "inherit", "ipc"],
  })
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("the hub child did not start within 30 s")), 30_000)
    child.once("exit", (code) => reject(new Error(`the hub child exited with code ${code}`)))
    child.on("message", (message) => {
      if (message && typeof message === "object" && "ready" in message) {
        clearTimeout(timer)
        resolve(child)
      }
    })
  })
}

function readMemory(child) {
  return new Promise((resolve) => {
    const onMessage = (message) => {
      if (!message || typeof message !== "object" || !("memory" in message)) return
      child.off("message", onMessage)
      resolve({ ...message.memory, rooms: message.rooms })
    }
    child.on("message", onMessage)
    child.send("mem")
  })
}

// One pull, the same messages as `pullFromHub` of `packages/sync`.
function pull(hubUrl, room) {
  return new Promise((resolve, reject) => {
    const doc = new Y.Doc()
    const socket = new WebSocket(`${hubUrl}/${room}`)
    socket.binaryType = "arraybuffer"
    const timer = setTimeout(() => finish(new Error(`no answer for ${room}`)), PULL_TIMEOUT_MS)
    let done = false
    function finish(error) {
      if (done) return
      done = true
      clearTimeout(timer)
      socket.close()
      doc.destroy()
      if (error) reject(error)
      else resolve()
    }
    socket.on("open", () => {
      const encoder = encoding.createEncoder()
      encoding.writeVarUint(encoder, MESSAGE_SYNC)
      syncProtocol.writeSyncStep1(encoder, doc)
      socket.send(encoding.toUint8Array(encoder))
    })
    socket.on("message", (data) => {
      const decoder = decoding.createDecoder(new Uint8Array(data))
      if (decoding.readVarUint(decoder) !== MESSAGE_SYNC) return
      if (decoding.readVarUint(decoder) !== syncProtocol.messageYjsSyncStep2) return
      syncProtocol.readSyncStep2(decoder, doc, "measure")
      finish(null)
    })
    socket.on("error", (error) => finish(error))
    socket.on("close", () => finish(new Error(`the hub closed ${room} before its answer`)))
  })
}

const mb = (bytes) => `${(bytes / 1024 / 1024).toFixed(1)} MiB`
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

async function main() {
  const args = parseArgs(process.argv.slice(2))
  const random = createRandom(args.seed)
  const dataDir = await mkdtemp(path.join(os.tmpdir(), "x-editor-hub-memory-"))
  let child = null
  try {
    const rooms = []
    let textChars = 0
    const counts = { small: 0, medium: 0, large: 0 }
    for (let index = 0; index < args.docs; index += 1) {
      const sizeClass = sizeClassOf(index, args.docs)
      const chars = sizeClass.minChars + Math.floor(random() * (sizeClass.maxChars - sizeClass.minChars))
      const room = `measure-${String(index).padStart(4, "0")}`
      await writeFile(path.join(dataDir, `${encodeURIComponent(room)}.ybin`), buildDocument(random, chars))
      rooms.push(room)
      textChars += chars
      counts[sizeClass.name] += 1
    }
    let fileBytes = 0
    for (const name of await readdir(dataDir)) fileBytes += (await stat(path.join(dataDir, name))).size
    console.log(`Documents: ${args.docs} (small ${counts.small}, medium ${counts.medium}, large ${counts.large}), text ${(textChars / 1_000_000).toFixed(1)} M characters, room files ${mb(fileBytes)} in ${dataDir}`)

    const port = await freePort()
    child = await startChild(port, dataDir)
    const hubUrl = `ws://127.0.0.1:${port}`
    console.log(`Hub child pid ${child.pid} on ${hubUrl} (X_EDITOR_DRIVE=0)`)
    const atStart = await readMemory(child)

    const passStarted = Date.now()
    for (const room of rooms) await pull(hubUrl, room)
    const passMs = Date.now() - passStarted
    const afterPass = await readMemory(child)
    await sleep(args.settleMs)
    const afterSettle = await readMemory(child)

    const rows = [
      ["at start", atStart],
      ["right after the pass", afterPass],
      [`${args.settleMs} ms after the pass`, afterSettle],
    ]
    console.log(`Pass: ${rooms.length} pulls, one at a time, in ${passMs} ms`)
    console.log("| Moment | RSS | Heap used | Heap total | External + array buffers | Rooms in memory |")
    console.log("|---|---|---|---|---|---|")
    for (const [label, memory] of rows) {
      console.log(`| ${label} | ${mb(memory.rss)} | ${mb(memory.heapUsed)} | ${mb(memory.heapTotal)} | ${mb(memory.external + memory.arrayBuffers)} | ${memory.rooms ?? "not reported"} |`)
    }
    const result = {
      docs: args.docs,
      counts,
      textChars,
      fileBytes,
      passMs,
      settleMs: args.settleMs,
      atStart,
      afterPass,
      afterSettle,
    }
    console.log(`MEASURE_RESULT ${JSON.stringify(result)}`)
  } finally {
    if (child && child.exitCode === null) {
      const exited = new Promise((resolve) => child.once("exit", resolve))
      child.send("stop")
      await Promise.race([exited, sleep(10_000)])
      if (child.exitCode === null) child.kill("SIGTERM")
    }
    await rm(dataDir, { recursive: true, force: true })
  }
}

main().catch((error) => {
  console.error(`measure-hub-memory failed: ${error instanceof Error ? error.stack : String(error)}`)
  process.exitCode = 1
})
