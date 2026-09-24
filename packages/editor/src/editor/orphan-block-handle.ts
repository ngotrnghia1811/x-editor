// Crepe's block handle (the add and drag buttons left of a block) is one
// `.milkdown-block-handle` element per ProseMirror plugin view. The
// element reaches the page one animation frame late:
// `BlockProvider.update()` in `@milkdown/plugin-block` 7.22.1 schedules
// `#init`, and `#init` appends the element. `destroy()` does not cancel
// that frame.
//
// `setupCollab` connects the collab service right after `createEditor`.
// The connect reconfigures the plugins, so ProseMirror destroys the first
// plugin views and builds new ones in the same task. The destroyed handle
// view unmounts its Vue app, which empties the element. Then the pending
// frame appends that empty element anyway. The result is a second,
// empty, invisible `.milkdown-block-handle` next to the real one.
//
// WHY removal is safe: the empty element belongs to a destroyed view. No
// code holds it, it has no buttons, and it never shows. The live handle
// keeps its two buttons, so the child count tells the two apart.
export const BLOCK_HANDLE_SELECTOR = ".milkdown-block-handle"

interface BlockHandleElement {
  readonly childElementCount: number
  remove(): void
}

interface BlockHandleRoot {
  querySelectorAll(selector: string): ArrayLike<BlockHandleElement>
}

// Removes every empty block handle under `root`. Returns the number removed.
export function removeOrphanBlockHandles(root: BlockHandleRoot): number {
  const orphans = Array.from(root.querySelectorAll(BLOCK_HANDLE_SELECTOR)).filter((handle) => handle.childElementCount === 0)
  for (const orphan of orphans) orphan.remove()
  return orphans.length
}
