import { describe, expect, it } from "vitest"
import { SPLIT_STORAGE_KEY, defaultSplitState, type SplitState } from "../src/split/split-logic"
import { readSplitState, writeSplitState, type SplitPrefsStorage } from "../src/split/split-prefs"

// Unit 38C: the saved state of the split view (`x-editor.split-layout`).

function fakeStorage(initial: Record<string, string> = {}): SplitPrefsStorage & { data: Record<string, string> } {
  const data = { ...initial }
  return {
    data,
    getItem: (key) => data[key] ?? null,
    setItem: (key, value) => {
      data[key] = value
    },
  }
}

const sample: SplitState = {
  layout: "1x2",
  col: 0.35,
  row: 0.5,
  panes: [
    { room: "doc-a", mode: "editor" },
    { room: "doc-b", mode: "web" },
  ],
  active: 1,
}

describe("the saved split state", () => {
  it("is Single with an empty pane when nothing is saved", () => {
    expect(readSplitState("side", fakeStorage())).toEqual(defaultSplitState("side"))
  })

  it("writes under the key x-editor.split-layout and reads the same state", () => {
    const storage = fakeStorage()
    writeSplitState(sample, storage)
    expect(Object.keys(storage.data)).toEqual([SPLIT_STORAGE_KEY])
    expect(SPLIT_STORAGE_KEY).toBe("x-editor.split-layout")
    expect(readSplitState("editor", storage)).toEqual(sample)
  })

  it("falls back to the default for a damaged value", () => {
    expect(readSplitState("editor", fakeStorage({ [SPLIT_STORAGE_KEY]: "{broken" }))).toEqual(defaultSplitState("editor"))
  })

  it("survives a storage that throws", () => {
    const blocked: SplitPrefsStorage = {
      getItem: () => {
        throw new Error("blocked")
      },
      setItem: () => {
        throw new Error("full")
      },
    }
    expect(readSplitState("editor", blocked)).toEqual(defaultSplitState("editor"))
    expect(() => writeSplitState(sample, blocked)).not.toThrow()
  })

  it("works with no storage", () => {
    expect(readSplitState("web", null)).toEqual(defaultSplitState("web"))
    expect(() => writeSplitState(sample, null)).not.toThrow()
  })
})
