import {
  normalizePageSetup,
  PAGE_SETUP_CLASSES,
  PAGE_SETUP_PROPERTIES,
  PAGE_SETUP_STORAGE_KEY,
  pageSetupStyle,
  parseStoredPageSetup,
  serializePageSetup,
  type PageSetup,
} from "./page-setup-logic"

// Unit 28C: the one "Page setup" of this machine, for all documents, in
// `localStorage` (`x-editor.page-setup`). `main.ts` creates it once. The
// Page setup section of Settings and the palette read and change it.
export interface PageSetupSetting {
  get(): PageSetup
  set(setup: PageSetup): void
  reset(): void
  subscribe(listener: (setup: PageSetup) => void): () => void
}

// The parts of `localStorage` and of `<html>` that this module uses, so
// `tests/page-setup-logic.test.ts` can pass plain objects.
export interface PageSetupOptions {
  storage: () => Pick<Storage, "getItem" | "setItem" | "removeItem">
  root: {
    classList: { toggle(name: string, force: boolean): unknown }
    style: { setProperty(name: string, value: string): void; removeProperty(name: string): unknown }
  }
}

function readStored(options: PageSetupOptions): PageSetup {
  try {
    return parseStoredPageSetup(options.storage().getItem(PAGE_SETUP_STORAGE_KEY))
  } catch {
    return {}
  }
}

function writeStored(options: PageSetupOptions, setup: PageSetup): void {
  try {
    const text = serializePageSetup(setup)
    if (text === null) options.storage().removeItem(PAGE_SETUP_STORAGE_KEY)
    else options.storage().setItem(PAGE_SETUP_STORAGE_KEY, text)
  } catch {
    // Blocked storage keeps the setup for this page only.
  }
}

function apply(options: PageSetupOptions, setup: PageSetup): void {
  const style = pageSetupStyle(setup)
  for (const name of PAGE_SETUP_PROPERTIES) {
    const value = style.properties[name]
    if (value === undefined) options.root.style.removeProperty(name)
    else options.root.style.setProperty(name, value)
  }
  for (const name of PAGE_SETUP_CLASSES) options.root.classList.toggle(name, style.classes.includes(name))
}

export function createPageSetupSetting(options: PageSetupOptions = { storage: () => window.localStorage, root: document.documentElement }): PageSetupSetting {
  const listeners = new Set<(setup: PageSetup) => void>()
  let setup = readStored(options)
  apply(options, setup)

  function change(next: PageSetup): void {
    const normal = normalizePageSetup(next)
    if (JSON.stringify(normal) === JSON.stringify(setup)) return
    setup = normal
    apply(options, setup)
    writeStored(options, setup)
    for (const listener of listeners) listener(setup)
  }

  return {
    get: () => ({ ...setup }),
    set: change,
    reset: () => change({}),
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
  }
}
