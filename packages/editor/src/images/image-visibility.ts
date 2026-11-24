import type { StorageLike } from "@x-editor/sync"

// Unit 35A (Q-A 16.4, "Both, on this Mac only"): which images show on this
// machine. The state is a value of this machine in `localStorage`. It never
// syncs, and the text of the document does not change, so Typora, Obsidian,
// and GitHub still show every image.
//
// The rules:
// - "Show images" is on at the start. Off hides every image.
// - A click on "Hide image" hides one image. A click on its hidden line shows
//   it again.
// - A flip of "Show images" resets the single choices, so the switch always
//   means what it says: on shows all images, off hides all images.
// - A single choice is keyed by the document id and the path of the image,
//   so the same file in two documents has two states.

export const IMAGE_VISIBILITY_STORAGE_KEY = "x-editor.images-visibility"
const MAX_ENTRIES = 2000

export interface ImageVisibilityState {
  showAll: boolean
  // The images that a person hid (while `showAll` is on).
  hidden: string[]
  // The images that a person showed (while `showAll` is off).
  shown: string[]
}

export function imageVisibilityKey(documentId: string, src: string): string {
  return `${documentId}|${src}`
}

// A broken value gives the default state.
export function parseImageVisibility(raw: string | null): ImageVisibilityState {
  const fallback: ImageVisibilityState = { showAll: true, hidden: [], shown: [] }
  if (raw === null) return fallback
  try {
    const value = JSON.parse(raw) as Partial<ImageVisibilityState> | null
    if (typeof value !== "object" || value === null) return fallback
    const list = (input: unknown): string[] => (Array.isArray(input) ? input.filter((item): item is string => typeof item === "string").slice(-MAX_ENTRIES) : [])
    return { showAll: value.showAll !== false, hidden: list(value.hidden), shown: list(value.shown) }
  } catch {
    return fallback
  }
}

export interface ImageVisibility {
  showAll(): boolean
  setShowAll(value: boolean): void
  isHidden(documentId: string, src: string): boolean
  // `true` hides the image, `false` shows it.
  setHidden(documentId: string, src: string, hidden: boolean): void
  subscribe(listener: () => void): () => void
}

function pushUnique(list: string[], key: string): string[] {
  return [...list.filter((item) => item !== key), key].slice(-MAX_ENTRIES)
}

export function createImageVisibility(storage: StorageLike | null): ImageVisibility {
  let state = parseImageVisibility(storage?.getItem(IMAGE_VISIBILITY_STORAGE_KEY) ?? null)
  const listeners = new Set<() => void>()

  function commit(next: ImageVisibilityState): void {
    state = next
    try {
      storage?.setItem(IMAGE_VISIBILITY_STORAGE_KEY, JSON.stringify(state))
    } catch {
      // A full or blocked storage: the state lasts for this page.
    }
    for (const listener of listeners) listener()
  }

  return {
    showAll: () => state.showAll,
    setShowAll(value) {
      if (value === state.showAll && state.hidden.length === 0 && state.shown.length === 0) return
      commit({ showAll: value, hidden: [], shown: [] })
    },
    isHidden(documentId, src) {
      const key = imageVisibilityKey(documentId, src)
      return state.showAll ? state.hidden.includes(key) : !state.shown.includes(key)
    },
    setHidden(documentId, src, hidden) {
      const key = imageVisibilityKey(documentId, src)
      if (state.showAll) {
        commit({ ...state, hidden: hidden ? pushUnique(state.hidden, key) : state.hidden.filter((item) => item !== key) })
      } else {
        commit({ ...state, shown: hidden ? state.shown.filter((item) => item !== key) : pushUnique(state.shown, key) })
      }
    },
    subscribe(listener) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
  }
}

let pageVisibility: ImageVisibility | null = null

// The one store of the page.
export function getImageVisibility(): ImageVisibility {
  if (pageVisibility === null) {
    let storage: StorageLike | null = null
    try {
      storage = typeof window === "undefined" ? null : window.localStorage
    } catch {
      storage = null
    }
    pageVisibility = createImageVisibility(storage)
  }
  return pageVisibility
}
