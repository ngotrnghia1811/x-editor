import { describe, expect, it } from "vitest"
import { BLOCK_HANDLE_SELECTOR, removeOrphanBlockHandles } from "../src/editor/orphan-block-handle"

// A stand-in for the `.milkdown` element: it records the selector it gets
// and which handles were removed. The live handle holds Crepe's two
// buttons. The handle of a destroyed plugin view holds none.
function fakeRoot(childCounts: number[]) {
  const handles = childCounts.map((childElementCount) => ({
    childElementCount,
    removed: false,
    remove() {
      this.removed = true
    },
  }))
  const selectors: string[] = []
  return {
    handles,
    selectors,
    querySelectorAll(selector: string) {
      selectors.push(selector)
      return handles
    },
  }
}

describe("removeOrphanBlockHandles", () => {
  it("removes the empty handle of the destroyed view and keeps the live one", () => {
    const root = fakeRoot([0, 2])
    expect(removeOrphanBlockHandles(root)).toBe(1)
    expect(root.handles.map((handle) => handle.removed)).toEqual([true, false])
    expect(root.selectors).toEqual([BLOCK_HANDLE_SELECTOR])
  })

  it("removes nothing when the only handle is the live one", () => {
    const root = fakeRoot([2])
    expect(removeOrphanBlockHandles(root)).toBe(0)
    expect(root.handles[0]?.removed).toBe(false)
  })

  it("searches for the class that Crepe gives the handle", () => {
    expect(BLOCK_HANDLE_SELECTOR).toBe(".milkdown-block-handle")
  })
})
