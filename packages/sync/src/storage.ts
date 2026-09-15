// A minimal key-value contract that matches the parts of the browser
// `Storage` interface this package needs. Production code reads
// `window.localStorage` through `defaultStorage()`. Tests inject a small
// in-memory object instead, so this package never needs `jsdom` or a
// browser to run its own test suite.
export interface StorageLike {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
  removeItem(key: string): void
}

// A minimal shape for the one global this function reads. Naming it here,
// instead of reaching for the DOM library's ambient `Window` type, keeps
// this package's own compilation independent of any consumer's `lib`
// setting. `packages/hub`'s tests import `@x-editor/sync` for type
// checking, and its `tsconfig.json` excludes `"DOM"` on purpose, because
// hub code itself must never run in a browser.
interface GlobalWithWindow {
  window?: {
    localStorage?: StorageLike
  }
}

// Read `window.localStorage` lazily, at call time, not at import time.
// The sync package can load in a Node test runner where `window` does not
// exist, and a function call is easy to guard, but a module-level constant
// would throw on import before any test gets a chance to inject storage.
export function defaultStorage(): StorageLike | null {
  const globalWindow = (globalThis as GlobalWithWindow).window
  if (!globalWindow?.localStorage) return null
  return globalWindow.localStorage
}
