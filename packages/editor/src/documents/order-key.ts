// Unit 38B: the order keys of the Custom sort of the sidebar (Q-A 31.7). Pure
// code, so `tests/order-key.test.ts` runs it under Node.
//
// A key is a short string of base-62 digits. It stands for a fraction between
// 0 and 1. Plain string order is the key order, so a sort needs no parsing.
//
// WHY a key between two neighbours and not an index: two machines that move
// two rows at the same time write one plain value each. A move writes one key,
// so no row is lost or shown twice, and no other row changes. A list of ids in
// one Y.Array loses rows on a merge.
// WHY strings and not numbers: a number runs out of room after about 50 moves
// to one place. A string gets one digit longer and never runs out.
//
// The code follows x-pdf `packages/editor/src/library/order-key.ts` and
// `level-order.ts`, which follow the "fractional indexing" of Rocicorp (public
// domain). A key never ends in "0", so there is always room before it.

const DIGITS = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz"
const ZERO = "0"
// WHY a limit: a key from another machine or a later build can hold anything.
export const MAX_ORDER_KEY_LENGTH = 64
// A key over this length starts a new series of short keys (`placeKeys`).
const REKEY_LENGTH = 24

export function isOrderKey(value: unknown): value is string {
  if (typeof value !== "string" || value === "" || value.length > MAX_ORDER_KEY_LENGTH || value.endsWith(ZERO)) return false
  for (const char of value) if (!DIGITS.includes(char)) return false
  return true
}

// A key that sorts after `a` and before `b`. `a` is "" for "at the start",
// `b` is null for "at the end". `a` must sort before `b`.
function midpoint(a: string, b: string | null): string {
  if (b !== null) {
    // Skip the digits that both keys share. A missing digit of `a` counts as 0.
    let shared = 0
    while ((a[shared] ?? ZERO) === b[shared]) shared++
    if (shared > 0) return b.slice(0, shared) + midpoint(a.slice(shared), b.slice(shared))
  }
  const low = a === "" ? 0 : DIGITS.indexOf(a[0] as string)
  const high = b === null ? DIGITS.length : DIGITS.indexOf(b[0] as string)
  if (high - low > 1) return DIGITS[Math.round((low + high) / 2)] as string
  // The first digits are next to each other.
  if (b !== null && b.length > 1) return b.slice(0, 1)
  // `b` is null or one digit. Keep the low digit and find room after the rest of `a`.
  return (DIGITS[low] as string) + midpoint(a.slice(1), null)
}

// A key between `before` and `after`. Null for "at the start" or "at the end".
export function keyBetween(before: string | null, after: string | null): string {
  if (before !== null && after !== null && before >= after) throw new Error(`The key "${before}" does not sort before "${after}".`)
  return midpoint(before ?? "", after)
}

// `count` keys in rising order between `before` and `after`, spread evenly.
// WHY a split in the middle: the keys stay short, about log2(count) digits.
export function keySeries(count: number, before: string | null = null, after: string | null = null): string[] {
  if (count <= 0) return []
  const middle = keyBetween(before, after)
  const left = Math.floor((count - 1) / 2)
  return [...keySeries(left, before, middle), middle, ...keySeries(count - 1 - left, middle, after)]
}

export interface OrderedRow {
  id: string
  // The key of the row in this section, or null.
  key: string | null
}

// True when every row has a key and the keys rise one by one. Only then can a
// move write one key between two neighbours.
function keysRise(rows: readonly OrderedRow[]): boolean {
  let last: string | null = null
  for (const row of rows) {
    if (row.key === null || (last !== null && row.key <= last)) return false
    last = row.key
  }
  return true
}

// The keys to write when `movingId` goes before the row `beforeId` of one
// section (at the end when `beforeId` is null or not in the section). `shown`
// is the section in the order that the sidebar shows now, in any sort kind.
// The row `movingId` can be absent from `shown`, for a row from another
// section. The answer maps a row id to its new key, and always holds
// `movingId`.
//
// - Keys that rise in the shown order: one key between the two neighbours.
//   One write.
// - No keys yet, a row with no key, keys that do not rise (another sort kind
//   shows), or a key that grew too long: a new key for every row, in the
//   shown order with the moved row at its new place. WHY: a drop must keep
//   the order that you saw for every row that did not move (x-pdf Q-A 2:17.3).
export function placeKeys(shown: readonly OrderedRow[], movingId: string, beforeId: string | null): Map<string, string> {
  const others = shown.filter((row) => row.id !== movingId)
  const at = beforeId === null ? -1 : others.findIndex((row) => row.id === beforeId)
  const index = at < 0 ? others.length : at
  const keys = new Map<string, string>()
  if (keysRise(others)) {
    const key = keyBetween(others[index - 1]?.key ?? null, others[index]?.key ?? null)
    if (key.length <= REKEY_LENGTH) {
      keys.set(movingId, key)
      return keys
    }
  }
  const moving = shown.find((row) => row.id === movingId) ?? { id: movingId, key: null }
  const sequence = [...others.slice(0, index), moving, ...others.slice(index)]
  const series = keySeries(sequence.length)
  sequence.forEach((row, position) => {
    const key = series[position] as string
    if (row.id === movingId || row.key !== key) keys.set(row.id, key)
  })
  return keys
}
