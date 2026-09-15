import "fake-indexeddb/auto"
import { randomUUID } from "node:crypto"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { createSyncClient, type SyncClient } from "@x-editor/sync"
import * as Y from "yjs"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { startHub, type Hub } from "../src/server"
import { waitFor, waitForState, wsPolyfill } from "./test-helpers"

const INDEX_ROOM_NAME = "__index"

// Part 4, test 4: "Index syncs through a real hub. Start a real hub.
// Connect two clients to __index. Create a document on one. Assert the
// other client sees it."
//
// This test builds the same `documents` map shape
// `packages/editor/src/documents/document-index.ts` builds (a nested
// `Y.Map` per document id, with `id`/`title`/`createdAt`/`updatedAt`
// fields), using only `@x-editor/sync`, already a devDependency here.
// `@x-editor/hub` must not depend on `@x-editor/editor`: the hub is
// Node-only server code, the editor is browser client code, and a
// dependency the other way around would invert that layering.
// `packages/editor/tests/document-index.test.ts` proves the CRUD API
// itself is correct, against a bare `Y.Doc` with no network. This test
// proves the reserved `__index` room actually carries that shape of data
// through a real hub, over a real socket.
describe("the document index room syncs through a real hub", () => {
  let dataDir: string
  let hub: Hub
  let clientA: SyncClient | undefined
  let clientB: SyncClient | undefined

  beforeEach(async () => {
    dataDir = await mkdtemp(path.join(tmpdir(), "x-editor-hub-index-room-"))
    hub = await startHub({ host: "127.0.0.1", port: 0, dataDir })
  })

  afterEach(async () => {
    await clientA?.destroy()
    await clientB?.destroy()
    clientA = undefined
    clientB = undefined
    await hub.close()
    await rm(dataDir, { recursive: true, force: true })
  })

  it("delivers a document created on one client's index to another client's index", async () => {
    const url = `ws://127.0.0.1:${hub.port}`

    const a = createSyncClient({ room: INDEX_ROOM_NAME, initialHubUrl: url, webSocketPolyfill: wsPolyfill })
    const b = createSyncClient({ room: INDEX_ROOM_NAME, initialHubUrl: url, webSocketPolyfill: wsPolyfill })
    clientA = a
    clientB = b

    await waitForState(a.connectionState, "synced")
    await waitForState(b.connectionState, "synced")

    const documentsA = a.doc.getMap<Y.Map<unknown>>("documents")
    const documentsB = b.doc.getMap<Y.Map<unknown>>("documents")

    const documentId = randomUUID()
    const entry = new Y.Map<unknown>()
    entry.set("id", documentId)
    entry.set("title", "Created on client A")
    entry.set("titleIsExplicit", true)
    entry.set("createdAt", Date.now())
    entry.set("updatedAt", Date.now())
    documentsA.set(documentId, entry)

    await waitFor(() => documentsB.has(documentId))

    const seenOnB = documentsB.get(documentId)
    expect(seenOnB?.get("title")).toBe("Created on client A")
    expect(seenOnB?.get("titleIsExplicit")).toBe(true)
  })
})
