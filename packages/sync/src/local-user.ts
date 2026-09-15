import { defaultStorage, type StorageLike } from "./storage"

export interface LocalUser {
  name: string
  color: string
}

const NAME_STORAGE_KEY = "x-editor.user-name"
const COLOR_STORAGE_KEY = "x-editor.user-color"

const ADJECTIVES = ["Quiet", "Swift", "Amber", "Cedar", "Coral", "Lunar", "Misty", "Rapid", "Solar", "Vivid"]
const ANIMALS = ["Otter", "Falcon", "Heron", "Lynx", "Marten", "Osprey", "Puffin", "Sparrow", "Vole", "Wren"]

// `y-prosemirror`'s cursor plugin only accepts a 6-digit hex color
// (`node_modules/y-prosemirror/src/plugins/cursor-plugin.js`, `rxValidColor
// = /^#[0-9a-fA-F]{6}$/`). A curated palette guarantees a valid, readable
// color on every pick, with no color-space math to get wrong.
const COLOR_PALETTE = [
  "#e53935",
  "#8e24aa",
  "#3949ab",
  "#039be5",
  "#00897b",
  "#43a047",
  "#fb8c00",
  "#6d4c41",
  "#d81b60",
  "#1e88e5",
]

function randomFrom<T>(list: readonly T[]): T {
  const index = Math.floor(Math.random() * list.length)
  // `list` is a non-empty literal array defined above, so this index is
  // always in range. The non-null assertion documents that guarantee.
  return list[index] as T
}

function randomName(): string {
  return `${randomFrom(ADJECTIVES)} ${randomFrom(ANIMALS)}`
}

function randomColor(): string {
  return randomFrom(COLOR_PALETTE)
}

// Reads the local user identity from storage, or generates and persists a
// new one on first use. The identity stays stable across reloads, so a
// remote peer sees the same name and color for the same machine.
export function getOrCreateLocalUser(storage: StorageLike | null = defaultStorage()): LocalUser {
  const storedName = storage?.getItem(NAME_STORAGE_KEY) ?? null
  const storedColor = storage?.getItem(COLOR_STORAGE_KEY) ?? null

  const name = storedName ?? randomName()
  const color = storedColor && /^#[0-9a-fA-F]{6}$/.test(storedColor) ? storedColor : randomColor()

  if (storedName === null) storage?.setItem(NAME_STORAGE_KEY, name)
  if (storedColor === null || storedColor !== color) storage?.setItem(COLOR_STORAGE_KEY, color)

  return { name, color }
}
