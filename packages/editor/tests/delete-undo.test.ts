import { describe, expect, it } from "vitest"
import type { DocumentSummary } from "../src/documents/document-index"
import { createDeleteUndo, type DeleteUndoDependencies } from "../src/workspace/delete-undo"

function summary(id: string, title: string): DocumentSummary {
  return { id, title, titleIsExplicit: true, createdAt: 1, updatedAt: 2, pinned: false }
}

// A fake world: an index map, one open document, and a log of every step.
function createWorld(openId: string | null) {
  const index = new Map<string, DocumentSummary>([
    ["a", summary("a", "Alpha")],
    ["b", summary("b", "Beta")],
  ])
  const log: string[] = []
  const seeded = new Map<string, Uint8Array>()
  let open = openId
  let captureResolve: ((state: Uint8Array) => void) | null = null
  let nextId = 0
  const deps: DeleteUndoDependencies = {
    snapshot: (id) => index.get(id) ?? null,
    openRoom: () => open,
    encodeOpenState: () => {
      log.push(`encode ${open}`)
      return new Uint8Array([1, 2, 3])
    },
    captureState: (id) => {
      log.push(`capture ${id}`)
      return new Promise((resolve) => {
        captureResolve = resolve
      })
    },
    switchAway: async (id) => {
      log.push(`switch away from ${id}`)
      open = [...index.keys()].find((key) => key !== id) ?? null
    },
    removeEntry: (id) => {
      log.push(`remove ${id}`)
      index.delete(id)
    },
    deleteOnHub: (id, snapshot) => log.push(`hub delete ${id} (${snapshot.title})`),
    newId: () => `restored-${++nextId}`,
    seedState: async (id, state) => {
      log.push(`seed ${id}`)
      seeded.set(id, state)
    },
    restoreEntry: (snapshot, id) => {
      log.push(`restore ${id}`)
      index.set(id, { ...snapshot, id })
    },
    runExclusive: (task) => task(),
    onDeleted: (snapshot) => log.push(`deleted ${snapshot.title}`),
  }
  return {
    deps,
    index,
    log,
    seeded,
    resolveCapture: (state: Uint8Array) => captureResolve?.(state),
  }
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0))

describe("createDeleteUndo", () => {
  it("removes a closed document at once, and deletes it on the hub only after its state is saved", async () => {
    const world = createWorld("b")
    const controller = createDeleteUndo(world.deps)
    await controller.deleteDocument("a")
    expect(world.index.has("a")).toBe(false)
    expect(world.log).toEqual(["capture a", "remove a", "deleted Alpha"])

    world.resolveCapture(new Uint8Array([9]))
    await flush()
    // Unit 24B: the hub delete gets the title for the hub trash.
    expect(world.log.at(-1)).toBe("hub delete a (Alpha)")
  })

  it("saves the state of the open document before it switches away", async () => {
    const world = createWorld("a")
    const controller = createDeleteUndo(world.deps)
    await controller.deleteDocument("a")
    await flush()
    expect(world.log).toEqual(["encode a", "switch away from a", "remove a", "deleted Alpha", "hub delete a (Alpha)"])
  })

  it("restores the title, the times, and the state under a new id, state first", async () => {
    const world = createWorld("a")
    const controller = createDeleteUndo(world.deps)
    await controller.deleteDocument("a")
    const restored = await controller.undo()
    expect(restored).toEqual({ id: "restored-1", wasOpen: true })
    expect(world.index.get("restored-1")).toEqual({ ...summary("a", "Alpha"), id: "restored-1" })
    expect(world.seeded.get("restored-1")).toEqual(new Uint8Array([1, 2, 3]))
    expect(world.log.indexOf("seed restored-1")).toBeLessThan(world.log.indexOf("restore restored-1"))
    expect(controller.hasPending()).toBe(false)
  })

  it("waits for the state of a closed document before the undo restores it", async () => {
    const world = createWorld("b")
    const controller = createDeleteUndo(world.deps)
    await controller.deleteDocument("a")
    const undo = controller.undo()
    await flush()
    expect(world.index.has("restored-1")).toBe(false)
    world.resolveCapture(new Uint8Array([7]))
    expect(await undo).toEqual({ id: "restored-1", wasOpen: false })
    expect(world.seeded.get("restored-1")).toEqual(new Uint8Array([7]))
  })

  it("undoes only the newest delete when a second delete replaces the first", async () => {
    const world = createWorld(null)
    const controller = createDeleteUndo(world.deps)
    await controller.deleteDocument("a")
    world.resolveCapture(new Uint8Array([1]))
    await controller.deleteDocument("b")
    world.resolveCapture(new Uint8Array([2]))
    const restored = await controller.undo()
    expect(world.index.get(restored?.id ?? "")?.title).toBe("Beta")
    expect(await controller.undo()).toBeNull()
    expect([...world.index.values()].map((entry) => entry.title)).toEqual(["Beta"])
  })

  it("does nothing after discard, and ignores an id that is not in the index", async () => {
    const world = createWorld(null)
    const controller = createDeleteUndo(world.deps)
    await controller.deleteDocument("missing")
    expect(world.log).toEqual([])
    await controller.deleteDocument("a")
    controller.discard()
    expect(await controller.undo()).toBeNull()
  })
})
