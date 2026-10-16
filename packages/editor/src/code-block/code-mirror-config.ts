import { languages } from "@codemirror/language-data"
import { Prec } from "@codemirror/state"
import { keymap } from "@codemirror/view"
import type { CodeMirrorFeatureConfig } from "@milkdown/crepe/feature/code-mirror"
import { runYjsRedo, runYjsUndo } from "../collab/yjs-undo-bridge"
import { indentGuidesExtension } from "../indent-guides/indent-guides"
import { remeasureExtension } from "./code-mirror-remeasure"

// WHY: this is the undo-hazard fix the sync round requires. Crepe's own
// CodeMirror node view
// (node_modules/@milkdown/components/src/code-block/view/node-view.ts,
// method `codeMirrorKeymap()`) hard-codes Mod-z to `undo` and Mod-y /
// Shift-Mod-z to `redo` from `@milkdown/prose/history`, which wraps
// `prosemirror-history`. That binding is internal to the node view. It is
// not one of `CodeMirrorFeatureConfig`'s fields, so no option here can
// replace it directly.
//
// Now that the outer document is a Yjs `Y.Doc` (see `../collab/setup-collab.ts`),
// `prosemirror-history`'s stack tracks only local transactions and does not
// know a remote edit ever happened. Pressing undo inside a code block with
// the old binding could erase another user's change, the exact hazard
// this round must close.
//
// The fix injects a second CodeMirror keymap through `extensions`, the one
// field this config does expose, and wraps it in `Prec.highest` so
// CodeMirror checks it before the node view's own `cmKeymap.of(...)`
// (CodeMirror tries keymaps in precedence order and stops at the first
// binding that returns `true`, and the node view's own keymap would
// otherwise win because it is added earlier in that view's extension
// list). `runYjsUndo`/`runYjsRedo` (`../collab/yjs-undo-bridge.ts`) call
// the outer ProseMirror view's Yjs undo manager, wired up once collab
// connects. Every other code-block shortcut (arrow keys, Backspace,
// Mod-Enter) is untouched, because this keymap only binds these three keys
// and CodeMirror falls through to the next keymap for everything else.
const yjsAwareUndoRedoKeymap = Prec.highest(
  keymap.of([
    { key: "Mod-z", run: () => runYjsUndo() },
    { key: "Shift-Mod-z", run: () => runYjsRedo() },
    { key: "Mod-y", run: () => runYjsRedo() },
  ])
)

// `languages` from `@codemirror/language-data` gives the code block real
// Lezer grammars, so the language picker in the block header lists real
// languages and typed code gets real syntax highlighting.
export const codeMirrorFeatureConfig: CodeMirrorFeatureConfig = {
  languages,
  // Unit 28C: the indent guides of the page, at every step of spaces.
  // Unit 32C: `remeasureExtension` lets the app make the code block measure
  // its lines again after a change of the theme, a font, or the line height.
  extensions: [yjsAwareUndoRedoKeymap, indentGuidesExtension(), remeasureExtension()],
}
