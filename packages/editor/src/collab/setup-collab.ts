import type { Crepe } from "@milkdown/crepe"
import { editorViewCtx } from "@milkdown/kit/core"
import { historyProviderConfig, historyProviderPlugin } from "@milkdown/kit/plugin/history"
import { collabServiceCtx } from "@milkdown/plugin-collab"
import { redo as yRedo, undo as yUndo } from "y-prosemirror"
import type { SyncClient } from "@x-editor/sync"
import { setYjsUndoRedoBridge } from "./yjs-undo-bridge"

// WHY: this function closes the undo hazard section 2.4 of the brief
// requires this round to fix. It removes only the `prosemirror-history`
// STATE plugin, not its keymap, and a real two-tab browser check (not a
// typecheck, not a unit test) is what proved a full removal was wrong.
//
// `@milkdown/crepe`'s builder always calls `.use(history)`
// (node_modules/@milkdown/crepe/src/core/builder.ts), which installs four
// pieces: a config, the `prosemirror-history` state plugin
// (`historyProviderPlugin`), a keymap binding Mod-z / Mod-y / Shift-Mod-z
// to `commands.call(undoCommand.key)` (`historyKeymap`), and the
// `undoCommand`/`redoCommand` Milkdown commands that keymap calls.
//
// The first attempt at this fix called `editor.remove(history)`, removing
// all four. That throws `MilkdownError: Context "Undo" not found` on every
// Mod-z, caught only by opening two real tabs and pressing it: Milkdown
// builds ONE shared ProseMirror keymap plugin ONCE, during
// `editor.create()` (node_modules/@milkdown/core/src/internal-plugin/editor-state.ts,
// `createKeymap(km.build())`), by baking in every shortcut registered up
// to that point. Removing `historyKeymap` later unregisters it from
// `KeymapManager`'s own bookkeeping, but the already-built keymap plugin
// keeps its frozen Mod-z binding forever, because nothing rebuilds it
// short of recreating the whole editor. Removing `undoCommand` at the same
// time then makes that frozen binding call a command that no longer
// exists, which throws.
//
// The fix instead removes only `historyProviderConfig` and
// `historyProviderPlugin`, the `$prose`-based state plugin
// (node_modules/@milkdown/utils/src/composable/$prose.ts confirms `$prose`
// plugins DO retract their contributed Plugin from `prosePluginsCtx` on
// removal, unlike the shared keymap). `historyKeymap` stays registered,
// frozen and harmless: `prosemirror-history`'s own `undo`/`redo`
// (node_modules/prosemirror-history/src/history.ts) read
// `historyKey.getState(state)` first and return `false` when that state is
// gone, which is exactly the case once `historyProviderPlugin` is removed.
// A command returning `false` makes ProseMirror fall through to the next
// plugin's `handleKeyDown`, which is `CollabService`'s own keymap,
// appended after this one, binding the same three keys to `y-prosemirror`'s
// `undo`/`redo`. `depth: 0` cannot substitute for removing the plugin
// either way: `prosemirror-history`'s source reads `config.depth || 100`,
// so a depth of 0 is falsy and silently becomes 100.
//
// `Y.UndoManager` tracks only the local client's own transactions, so a
// remote peer's edit is never in the local undo stack to begin with, and
// undo can no longer erase it.
//
// The main editor keymap is covered by `CollabService` itself. The nested
// CodeMirror instance inside a fenced code block is a separate editor with
// its own keymap and needs its own fix: see
// `../code-block/code-mirror-config.ts`.
export async function setupCollab(crepe: Crepe, client: SyncClient): Promise<void> {
  await crepe.editor.remove([historyProviderConfig, historyProviderPlugin])

  crepe.editor.action((ctx) => {
    const collabService = ctx.get(collabServiceCtx)
    collabService.bindDoc(client.doc).setAwareness(client.awareness).connect()

    const view = ctx.get(editorViewCtx)
    // `y-prosemirror`'s plain `undo`/`redo` (not `undoCommand`/`redoCommand`)
    // take only `state`: they call `undoManager.undo()` directly, and the
    // bound view repaints through `ySyncPlugin`'s own Yjs observer, not
    // through a returned transaction, so there is no `dispatch` to pass.
    setYjsUndoRedoBridge({
      undo: () => yUndo(view.state),
      redo: () => yRedo(view.state),
    })
  })
}
