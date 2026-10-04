// Unit 24C: "another client" for the offline copy and search checks
// (`scripts/verify-desktop.mjs`, `scripts/verify-offline-browser.mjs`). It
// writes documents to a hub the way a second machine does: the text into the
// document room, then an entry into the `__index` room. It uses the Yjs
// packages of `packages/hub` and a raw socket with the `y-websocket` wire
// numbers, so it needs no browser and no IndexedDB.
import { createRequire } from "node:module"
import path from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const hubRequire = createRequire(path.resolve(__dirname, "../../packages/hub/package.json"))
const load = (name) => import(pathToFileURL(hubRequire.resolve(name)).href)

const [Y, wsModule, encoding, decoding, syncProtocol] = await Promise.all([
  load("yjs"),
  load("ws"),
  load("lib0/encoding"),
  load("lib0/decoding"),
  load("y-protocols/sync"),
])
const WebSocket = wsModule.default ?? wsModule.WebSocket

const MESSAGE_SYNC = 0
const INDEX_ROOM = "__index"
const TIMEOUT_MS = 10000

// Opens `room`, loads its whole state from the hub, runs `edit` on it, and
// sends the change back. Resolves after the socket closed.
export async function editRoom(hubUrl, room, edit) {
  const doc = new Y.Doc()
  const socket = new WebSocket(`${hubUrl}/${room}`)
  socket.binaryType = "arraybuffer"
  try {
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`no sync answer for room "${room}" within ${TIMEOUT_MS} ms`)), TIMEOUT_MS)
      socket.on("error", reject)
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
        syncProtocol.readSyncStep2(decoder, doc, "hub")
        clearTimeout(timer)
        resolve()
      })
    })
    const before = Y.encodeStateVector(doc)
    doc.transact(() => edit(doc, Y))
    const encoder = encoding.createEncoder()
    encoding.writeVarUint(encoder, MESSAGE_SYNC)
    syncProtocol.writeUpdate(encoder, Y.encodeStateAsUpdate(doc, before))
    await new Promise((resolve, reject) => socket.send(encoding.toUint8Array(encoder), (error) => (error ? reject(error) : resolve())))
  } finally {
    await new Promise((resolve) => {
      if (socket.readyState === WebSocket.CLOSED) resolve()
      else {
        socket.once("close", resolve)
        socket.close()
      }
    })
    doc.destroy()
  }
}

// Writes paragraphs in the form of the live editor: the `prosemirror` XML
// fragment of `@milkdown/plugin-collab`, one `paragraph` element each.
function writeParagraphs(doc, paragraphs) {
  const fragment = doc.getXmlFragment("prosemirror")
  fragment.insert(
    fragment.length,
    paragraphs.map((text) => {
      const element = new Y.XmlElement("paragraph")
      element.insert(0, [new Y.XmlText(text)])
      return element
    }),
  )
}

// Creates documents on the hub as another machine: first the text of each
// document, then all index entries in one change.
export async function createRemoteDocuments(hubUrl, documents) {
  for (const document of documents) {
    await editRoom(hubUrl, document.id, (doc) => writeParagraphs(doc, document.paragraphs))
  }
  await editRoom(hubUrl, INDEX_ROOM, (doc) => {
    const map = doc.getMap("documents")
    for (const document of documents) {
      const entry = new Y.Map()
      const now = document.updatedAt ?? Date.now()
      entry.set("id", document.id)
      entry.set("title", document.title)
      entry.set("titleIsExplicit", true)
      entry.set("createdAt", now)
      entry.set("updatedAt", now)
      map.set(document.id, entry)
    }
  })
}

// Deletes a document as another machine: the index entry first, then the
// hub room, in the order of the editor (`workspace/delete-undo.ts`).
export async function deleteRemoteDocument(hubUrl, id, title) {
  await editRoom(hubUrl, INDEX_ROOM, (doc) => doc.getMap("documents").delete(id))
  const response = await fetch(`${hubUrl.replace(/^ws/, "http")}/rooms/${encodeURIComponent(id)}`, {
    method: "DELETE",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ title }),
  })
  if (response.status !== 204) throw new Error(`the hub answered ${response.status} to the delete of "${id}"`)
}

// Unit 26B: adds rows to the Files table as another machine: one entry each
// in the `files` map of the `__files` room. Each row needs `id`, `driveId`,
// `name`, `size`, `mimeType`, `uploadedAt`, and `machine`. `folderId` sets
// the synced id of the Drive folder.
export async function addRemoteFileRows(hubUrl, rows, { folderId } = {}) {
  await editRoom(hubUrl, "__files", (doc) => {
    if (folderId) doc.getMap("meta").set("folderId", folderId)
    const map = doc.getMap("files")
    for (const row of rows) {
      const entry = new Y.Map()
      if (row.driveId) entry.set("driveId", row.driveId)
      entry.set("name", row.name)
      entry.set("size", row.size)
      entry.set("mimeType", row.mimeType)
      entry.set("uploadedAt", row.uploadedAt)
      // Unit 26B-fix: the time of the last progress of an uploading row.
      if (row.updatedAt) entry.set("updatedAt", row.updatedAt)
      entry.set("machine", row.machine)
      entry.set("state", row.state ?? "ready")
      map.set(row.id, entry)
    }
  })
}

// Unit 26B: the rows of the Files table and the folder id, as the hub has
// them.
export async function readRemoteFileRows(hubUrl) {
  let rows = []
  let folderId = null
  await editRoom(hubUrl, "__files", (doc) => {
    rows = [...doc.getMap("files").entries()].map(([id, entry]) => ({ id, ...entry.toJSON() }))
    folderId = doc.getMap("meta").get("folderId") ?? null
  })
  return { rows, folderId }
}
