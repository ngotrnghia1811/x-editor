import type { DocumentSummary } from "../documents/document-index"
import type { MenuItemSpec } from "./row-menu-logic"

// Unit 38B: the sort of the rows inside each section of the sidebar (Q-A
// 31.7, like the sort button of x-pdf). No DOM code, so
// `tests/list-sort.test.ts` checks each rule under plain Node.
//
// - The sort orders the rows of one section. It never orders the sections:
//   the order of the groups, of Pinned, and of Ungrouped is the section order
//   (`documents/section-order.ts`).
// - The kind is a view of one screen, so it lives in `localStorage` of this
//   machine, like the folds (`x-editor.collapsed-sections`).
// - The Custom order is synced: a key for each document and section
//   (`documents/order-key.ts`).

export type SortKind = "name" | "changed" | "created" | "custom"

export const SORT_KINDS: readonly SortKind[] = ["name", "changed", "created", "custom"]

export const SORT_LABELS: Readonly<Record<SortKind, string>> = {
  name: "Name",
  changed: "Date changed",
  created: "Date created",
  custom: "Custom",
}

export interface SortChoice {
  kind: SortKind
  // Reverse order. Always false for Custom: a reversed Custom order is not the
  // order that you placed.
  reverse: boolean
}

// The order before Unit 38B: the newest change first.
export const DEFAULT_SORT: SortChoice = { kind: "changed", reverse: false }

export const SORT_STORAGE_KEY = "x-editor.list-sort"

export const SORT_CUSTOM_MESSAGE = "Sort: Custom"

function isSortKind(value: unknown): value is SortKind {
  return typeof value === "string" && (SORT_KINDS as readonly string[]).includes(value)
}

// WHY a check of each value: the stored text can come from another build.
export function parseSortChoice(raw: string | null): SortChoice {
  if (raw === null) return DEFAULT_SORT
  try {
    const value: unknown = JSON.parse(raw)
    if (typeof value !== "object" || value === null) return DEFAULT_SORT
    const kind = (value as { kind?: unknown }).kind
    const reverse = (value as { reverse?: unknown }).reverse
    if (!isSortKind(kind)) return DEFAULT_SORT
    return { kind, reverse: kind !== "custom" && reverse === true }
  } catch {
    return DEFAULT_SORT
  }
}

export function serializeSortChoice(choice: SortChoice): string {
  return JSON.stringify({ kind: choice.kind, reverse: choice.kind !== "custom" && choice.reverse })
}

// The label of the sort button, for example "Sort: Name, reversed".
export function sortButtonLabel(choice: SortChoice): string {
  return `Sort: ${SORT_LABELS[choice.kind]}${choice.kind !== "custom" && choice.reverse ? ", reversed" : ""}`
}

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" })

function byId(a: DocumentSummary, b: DocumentSummary): number {
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0
}

function byName(a: DocumentSummary, b: DocumentSummary): number {
  return collator.compare(a.title, b.title) || byId(a, b)
}

// The rows of the section `sectionKey` in the order of `choice`. A new list,
// the input stays as it is.
// - Name: A to Z. Date changed and Date created: the newest first. Reverse
//   turns each of them around. The id breaks a tie, so every machine shows
//   the same order.
// - Custom: the rows with a key of this section by key, then the rows with no
//   key by name (Q-A 31.7). WHY by name: a new document has no key, and the
//   same rule as an x-pdf level with no key gives a stable place.
export function sortRows(rows: readonly DocumentSummary[], choice: SortChoice, sectionKey: string): DocumentSummary[] {
  const sorted = [...rows]
  if (choice.kind === "custom") {
    const keyOf = (row: DocumentSummary): string | undefined => row.orderKeys?.[sectionKey]
    return sorted.sort((a, b) => {
      const ka = keyOf(a)
      const kb = keyOf(b)
      if (ka !== undefined && kb !== undefined) return ka < kb ? -1 : ka > kb ? 1 : byId(a, b)
      if (ka !== undefined) return -1
      if (kb !== undefined) return 1
      return byName(a, b)
    })
  }
  const sign = choice.reverse ? -1 : 1
  if (choice.kind === "name") return sorted.sort((a, b) => sign * byName(a, b))
  const field = choice.kind === "changed" ? "updatedAt" : "createdAt"
  return sorted.sort((a, b) => sign * (b[field] - a[field] || byId(a, b)))
}

export type SortMenuAction = `kind:${SortKind}` | "reverse"

// The items of the sort menu: the four kinds, the kind of now checked, then
// Reverse order, checked when on and off in Custom.
export function sortMenuItems(choice: SortChoice): MenuItemSpec<SortMenuAction>[] {
  return [
    ...SORT_KINDS.map((kind): MenuItemSpec<SortMenuAction> => ({ action: `kind:${kind}`, label: SORT_LABELS[kind], checked: choice.kind === kind })),
    { action: "reverse", label: "Reverse order", checked: choice.kind !== "custom" && choice.reverse, disabled: choice.kind === "custom" },
  ]
}

// The choice after a pick in the sort menu. A new kind keeps Reverse, except
// for Custom.
export function applySortAction(choice: SortChoice, action: SortMenuAction): SortChoice {
  if (action === "reverse") return choice.kind === "custom" ? choice : { ...choice, reverse: !choice.reverse }
  const kind = action.slice("kind:".length)
  if (!isSortKind(kind)) return choice
  return { kind, reverse: kind !== "custom" && choice.reverse }
}
