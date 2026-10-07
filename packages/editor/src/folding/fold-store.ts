import { FOLD_STORAGE_PREFIX, parseStoredFolds, serializeFolds, type StoredFolds } from "./fold-logic"
import type { FoldHost } from "./fold-plugin"

// Unit 28C: the folds of one document on this machine, in `localStorage`
// under `x-editor.folds.<document id>` (`fold-logic.ts` holds the key
// rule and the format). The user chose folds per machine. Blocked storage
// only means no stored fold, the same rule as the line numbers.
export function createFoldStore(
  room: string,
  storage: () => Pick<Storage, "getItem" | "setItem" | "removeItem"> = () => window.localStorage,
  onChange?: () => void,
): FoldHost {
  const name = `${FOLD_STORAGE_PREFIX}${room}`
  return {
    load(): StoredFolds {
      try {
        return parseStoredFolds(storage().getItem(name))
      } catch {
        return { keys: [], legacyClosedToggles: null }
      }
    },
    save(keys: readonly string[]): void {
      try {
        const text = serializeFolds(keys)
        if (text === null) storage().removeItem(name)
        else storage().setItem(name, text)
      } catch {
        // See above.
      }
    },
    ...(onChange ? { onChange } : {}),
  }
}
