import { describe, expect, it } from "vitest"
import type { StorageLike } from "@x-editor/sync"
import { createImageVisibility, IMAGE_VISIBILITY_STORAGE_KEY, imageVisibilityKey, parseImageVisibility } from "../src/images/image-visibility"

function memoryStorage(initial: Record<string, string> = {}): StorageLike & { data: Record<string, string> } {
  const data = { ...initial }
  return {
    data,
    getItem: (key) => data[key] ?? null,
    setItem: (key, value) => {
      data[key] = value
    },
    removeItem: (key) => {
      delete data[key]
    },
  }
}

// Unit 35A (Q-A 16.4, "Both, on this Mac only"): the state of this machine.
describe("image visibility", () => {
  it("shows every image at the start", () => {
    const store = createImageVisibility(memoryStorage())
    expect(store.showAll()).toBe(true)
    expect(store.isHidden("doc1", "images/a.png")).toBe(false)
  })

  it("hides one image of one document and shows it again", () => {
    const store = createImageVisibility(memoryStorage())
    store.setHidden("doc1", "images/a.png", true)
    expect(store.isHidden("doc1", "images/a.png")).toBe(true)
    expect(store.isHidden("doc2", "images/a.png")).toBe(false)
    expect(store.isHidden("doc1", "images/b.png")).toBe(false)
    store.setHidden("doc1", "images/a.png", false)
    expect(store.isHidden("doc1", "images/a.png")).toBe(false)
  })

  it("hides all images with Show images off, and shows one with a click on its line", () => {
    const store = createImageVisibility(memoryStorage())
    store.setShowAll(false)
    expect(store.isHidden("doc1", "images/a.png")).toBe(true)
    store.setHidden("doc1", "images/a.png", false)
    expect(store.isHidden("doc1", "images/a.png")).toBe(false)
    expect(store.isHidden("doc1", "images/b.png")).toBe(true)
  })

  it("resets the single choices when the switch flips, so the switch means what it says", () => {
    const store = createImageVisibility(memoryStorage())
    store.setHidden("doc1", "images/a.png", true)
    store.setShowAll(false)
    store.setShowAll(true)
    expect(store.isHidden("doc1", "images/a.png")).toBe(false)
  })

  it("keeps the state after a reload, and keeps it in storage only", () => {
    const storage = memoryStorage()
    const first = createImageVisibility(storage)
    first.setHidden("doc1", "images/a.png", true)
    const second = createImageVisibility(storage)
    expect(second.isHidden("doc1", "images/a.png")).toBe(true)
    expect(Object.keys(storage.data)).toEqual([IMAGE_VISIBILITY_STORAGE_KEY])
  })

  it("tells each listener of a change, and stops after the unsubscribe", () => {
    const store = createImageVisibility(memoryStorage())
    let count = 0
    const stop = store.subscribe(() => {
      count += 1
    })
    store.setHidden("doc1", "images/a.png", true)
    store.setShowAll(false)
    stop()
    store.setShowAll(true)
    expect(count).toBe(2)
  })

  it("reads a broken value as the default and survives a storage that throws", () => {
    expect(parseImageVisibility("{broken")).toEqual({ showAll: true, hidden: [], shown: [] })
    expect(parseImageVisibility('{"showAll":false,"hidden":[1,"a"],"shown":"x"}')).toEqual({ showAll: false, hidden: ["a"], shown: [] })
    const throwing: StorageLike = {
      getItem: () => null,
      setItem: () => {
        throw new Error("full")
      },
      removeItem: () => undefined,
    }
    const store = createImageVisibility(throwing)
    store.setHidden("doc1", "images/a.png", true)
    expect(store.isHidden("doc1", "images/a.png")).toBe(true)
  })

  it("keys a choice by the document and the path", () => {
    expect(imageVisibilityKey("doc1", "images/a.png")).toBe("doc1|images/a.png")
  })
})
