import { describe, expect, it } from "vitest"
import { isOrderKey, keyBetween, keySeries, MAX_ORDER_KEY_LENGTH, placeKeys, type OrderedRow } from "../src/documents/order-key"

// Unit 38B: the order keys of the Custom sort (Q-A 31.7).

function rows(entries: Array<[string, string | null]>): OrderedRow[] {
  return entries.map(([id, key]) => ({ id, key }))
}

// The order that the keys give: keyed rows by key, as `sortRows` does.
function orderAfter(shown: OrderedRow[], keys: Map<string, string>): string[] {
  return shown
    .map((row) => ({ id: row.id, key: keys.get(row.id) ?? row.key }))
    .concat([...keys.keys()].filter((id) => !shown.some((row) => row.id === id)).map((id) => ({ id, key: keys.get(id) ?? null })))
    .sort((a, b) => ((a.key ?? "~") < (b.key ?? "~") ? -1 : 1))
    .map((row) => row.id)
}

describe("order keys (Unit 38B)", () => {
  it("makes a key between two keys, before the first, and after the last", () => {
    const middle = keyBetween(null, null)
    const before = keyBetween(null, middle)
    const after = keyBetween(middle, null)
    const inside = keyBetween(before, middle)
    expect(before < middle).toBe(true)
    expect(after > middle).toBe(true)
    expect(before < inside && inside < middle).toBe(true)
    for (const key of [middle, before, after, inside]) expect(isOrderKey(key)).toBe(true)
  })

  it("finds room between two neighbour keys again and again", () => {
    let low = keyBetween(null, null)
    const high = keyBetween(low, null)
    for (let step = 0; step < 200; step++) {
      const key = keyBetween(low, high)
      expect(low < key && key < high).toBe(true)
      expect(isOrderKey(key)).toBe(true)
      low = key
    }
  })

  it("refuses keys in the wrong order", () => {
    expect(() => keyBetween("V", "A")).toThrow()
    expect(() => keyBetween("V", "V")).toThrow()
  })

  it("makes a rising series of short keys", () => {
    const series = keySeries(50)
    expect(series).toHaveLength(50)
    for (let index = 1; index < series.length; index++) expect((series[index - 1] as string) < (series[index] as string)).toBe(true)
    expect(Math.max(...series.map((key) => key.length))).toBeLessThanOrEqual(3)
  })

  it("accepts only base-62 keys of a limited length that do not end in 0", () => {
    expect(isOrderKey("V")).toBe(true)
    expect(isOrderKey("aZ9")).toBe(true)
    expect(isOrderKey("")).toBe(false)
    expect(isOrderKey("V0")).toBe(false)
    expect(isOrderKey("a-b")).toBe(false)
    expect(isOrderKey(3)).toBe(false)
    expect(isOrderKey("V".repeat(MAX_ORDER_KEY_LENGTH + 1))).toBe(false)
  })

  it("writes one key when the shown keys rise", () => {
    const shown = rows([["a", "A"], ["b", "M"], ["c", "Z"]])
    const keys = placeKeys(shown, "c", "b")
    expect([...keys.keys()]).toEqual(["c"])
    expect(orderAfter(shown, keys)).toEqual(["a", "c", "b"])
  })

  it("places a row before the first row and after the last row with one key", () => {
    const shown = rows([["a", "A"], ["b", "M"], ["c", "Z"]])
    expect(orderAfter(shown, placeKeys(shown, "c", "a"))).toEqual(["c", "a", "b"])
    expect(orderAfter(shown, placeKeys(shown, "a", null))).toEqual(["b", "c", "a"])
  })

  it("keys every row in the shown order when a row has no key", () => {
    const shown = rows([["a", "A"], ["b", null], ["c", null]])
    const keys = placeKeys(shown, "a", null)
    expect(keys.has("b") && keys.has("c") && keys.has("a")).toBe(true)
    expect(orderAfter(shown, keys)).toEqual(["b", "c", "a"])
  })

  it("keeps the shown order of the other rows when another sort kind shows", () => {
    // Keys that do not rise in the shown order: the sidebar shows Name, and the
    // Custom keys of an earlier drag hold another order.
    const shown = rows([["a", "Z"], ["b", "A"], ["c", "M"]])
    const keys = placeKeys(shown, "c", "a")
    expect(orderAfter(shown, keys)).toEqual(["c", "a", "b"])
  })

  it("places a row from another section that is not in the shown list", () => {
    const shown = rows([["a", "A"], ["b", "M"]])
    const keys = placeKeys(shown, "x", "b")
    expect([...keys.keys()]).toEqual(["x"])
    expect(orderAfter(shown, keys)).toEqual(["a", "x", "b"])
  })

  it("places a row into an empty section", () => {
    const keys = placeKeys([], "x", null)
    expect(isOrderKey(keys.get("x"))).toBe(true)
  })
})
