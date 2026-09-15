import { languages } from "@codemirror/language-data"
import type { CodeMirrorFeatureConfig } from "@milkdown/crepe/feature/code-mirror"

// WHY: Crepe's own CodeMirror node view
// (node_modules/@milkdown/components/src/code-block/view/node-view.ts) binds
// Mod-z to `undo` and Mod-y / Shift-Mod-z to `redo` from
// `@milkdown/prose/history`, which wraps `prosemirror-history`. That is
// correct while this round has no Yjs. A later round that adds Yjs must
// replace those two bindings with the Yjs undo manager, because
// `prosemirror-history` and Yjs keep separate, incompatible undo stacks.
//
// `languages` from `@codemirror/language-data` gives the code block real
// Lezer grammars, so the language picker in the block header lists real
// languages and typed code gets real syntax highlighting.
export const codeMirrorFeatureConfig: CodeMirrorFeatureConfig = {
  languages,
}
