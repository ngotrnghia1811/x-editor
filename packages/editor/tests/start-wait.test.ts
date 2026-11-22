import { createConnectionStateStore, type ConnectionState } from "@x-editor/sync"
import { afterEach, describe, expect, it, vi } from "vitest"
import * as Y from "yjs"
import { createDocumentEntry, DOCUMENTS_MAP_NAME, listDocuments, type DocumentsMap } from "../src/documents/document-index"
import { resolveStartRoom, shouldWaitForHubAtStart, START_HUB_WAIT_MS } from "../src/workspace/start-wait"

// Unit 34A, P12 gap 1: an empty list with a hub address waits up to 3 s for
// the index of the hub before the page makes a first document. The list
// comes from a real `documents` map and the state from a real connection
// store, so the test covers the rule with no page.
function emptyDocuments(): DocumentsMap {
  return new Y.Doc().getMap(DOCUMENTS_MAP_NAME)
}

const HUB = "ws://192.0.2.10:17017"

describe("shouldWaitForHubAtStart (Unit 34A)", () => {
  const empty = listDocuments(emptyDocuments())
  const full = (() => {
    const documents = emptyDocuments()
    createDocumentEntry(documents, { title: "Held" })
    return listDocuments(documents)
  })()

  it("waits for an empty list with a hub address while the connection is connecting or connected", () => {
    expect(shouldWaitForHubAtStart(empty, HUB, "connecting")).toBe(true)
    expect(shouldWaitForHubAtStart(empty, HUB, "connected")).toBe(true)
  })

  it("does not wait when the index is already in step, offline, or in error", () => {
    const states: ConnectionState[] = ["synced", "offline", "error"]
    for (const state of states) expect(shouldWaitForHubAtStart(empty, HUB, state)).toBe(false)
  })

  it("does not wait with no hub address, which is the desktop at first start", () => {
    for (const state of ["connecting", "connected", "synced", "offline", "error"] as const) {
      expect(shouldWaitForHubAtStart(empty, null, state)).toBe(false)
    }
  })

  it("does not wait when the list has a document", () => {
    expect(shouldWaitForHubAtStart(full, HUB, "connecting")).toBe(false)
  })
})

describe("resolveStartRoom (Unit 34A)", () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  function setup(options: { hub: string | null; state: ConnectionState; urlRoom?: string | null }) {
    const documents = emptyDocuments()
    const connection = createConnectionStateStore(options.state)
    const created: string[] = []
    const createDocument = vi.fn(() => {
      const id = createDocumentEntry(documents, { title: "Untitled" })
      created.push(id)
      return id
    })
    const start = (waitMs?: number) =>
      resolveStartRoom({
        urlRoom: options.urlRoom ?? null,
        list: () => listDocuments(documents),
        hubUrl: () => options.hub,
        connection,
        createDocument,
        ...(waitMs === undefined ? {} : { waitMs }),
      })
    return { documents, connection, createDocument, created, start }
  }

  it("uses 3000 ms as the wait", () => {
    expect(START_HUB_WAIT_MS).toBe(3000)
  })

  it("opens the newest document of a list that has one, with no wait and no new document", async () => {
    const { documents, connection, createDocument, start } = setup({ hub: HUB, state: "connecting" })
    const id = createDocumentEntry(documents, { title: "Held" })
    await expect(start()).resolves.toBe(id)
    expect(createDocument).not.toHaveBeenCalled()
    expect(connection.getState()).toBe("connecting")
  })

  it("opens the room of the address with no wait, even with an empty list", async () => {
    const { createDocument, start } = setup({ hub: HUB, state: "connecting", urlRoom: "room-from-the-address" })
    await expect(start()).resolves.toBe("room-from-the-address")
    expect(createDocument).not.toHaveBeenCalled()
  })

  it("opens the document that the hub list brings and makes no Untitled document", async () => {
    const { documents, connection, createDocument, start } = setup({ hub: HUB, state: "connecting" })
    const result = start()
    // The hub list arrives, then the connection reaches "synced".
    const id = createDocumentEntry(documents, { title: "From the hub" })
    connection.setState("connected")
    connection.setState("synced")
    await expect(result).resolves.toBe(id)
    expect(createDocument).not.toHaveBeenCalled()
    expect(listDocuments(documents)).toHaveLength(1)
  })

  it("makes one new document when the hub is in step and its list is empty", async () => {
    const { connection, createDocument, created, start } = setup({ hub: HUB, state: "connecting" })
    const result = start()
    connection.setState("synced")
    const id = await result
    expect(id).toBe(created[0])
    expect(createDocument).toHaveBeenCalledTimes(1)
  })

  it("holds the start for 3000 ms at most when the hub is silent, then makes a document", async () => {
    vi.useFakeTimers()
    const { createDocument, created, start } = setup({ hub: HUB, state: "connecting" })
    let settled = false
    const result = start().then((id) => {
      settled = true
      return id
    })
    await vi.advanceTimersByTimeAsync(2999)
    expect(settled).toBe(false)
    expect(createDocument).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    const id = await result
    expect(id).toBe(created[0])
    expect(createDocument).toHaveBeenCalledTimes(1)
  })

  it("makes a document at once when no hub address is set", async () => {
    vi.useFakeTimers()
    const { createDocument, created, start } = setup({ hub: null, state: "offline" })
    const id = await start()
    expect(id).toBe(created[0])
    expect(createDocument).toHaveBeenCalledTimes(1)
  })

  it("makes a document at once when the index is already in step with an empty list", async () => {
    vi.useFakeTimers()
    const { createDocument, created, start } = setup({ hub: HUB, state: "synced" })
    const id = await start()
    expect(id).toBe(created[0])
    expect(createDocument).toHaveBeenCalledTimes(1)
  })

  it("makes a document at once when the connection is in error", async () => {
    vi.useFakeTimers()
    const { createDocument, start } = setup({ hub: HUB, state: "error" })
    await start()
    expect(createDocument).toHaveBeenCalledTimes(1)
  })

  it("takes the wait from the option", async () => {
    vi.useFakeTimers()
    const { createDocument, start } = setup({ hub: HUB, state: "connected" })
    const result = start(500)
    await vi.advanceTimersByTimeAsync(499)
    expect(createDocument).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    await result
    expect(createDocument).toHaveBeenCalledTimes(1)
  })
})
