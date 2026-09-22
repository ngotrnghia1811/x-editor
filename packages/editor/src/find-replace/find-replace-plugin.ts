import type { Node as PMNode } from "@milkdown/kit/prose/model"
import { Plugin, PluginKey } from "@milkdown/kit/prose/state"
import { $prose } from "@milkdown/kit/utils"
import { Decoration, DecorationSet } from "@milkdown/kit/prose/view"
import { findMatches, type FindMatch } from "./find-logic"

export interface FindReplaceState {
  open: boolean
  query: string
  caseSensitive: boolean
  wholeWord: boolean
  matches: FindMatch[]
  activeIndex: number
}

export type FindReplaceMeta =
  | { type: "open" }
  | { type: "close" }
  | { type: "search"; query: string; caseSensitive: boolean; wholeWord: boolean }
  | { type: "setActiveIndex"; index: number }

export const findReplacePluginKey = new PluginKey<FindReplaceState>("xFindReplace")

const INITIAL_STATE: FindReplaceState = {
  open: false,
  query: "",
  caseSensitive: false,
  wholeWord: false,
  matches: [],
  activeIndex: 0,
}

function recomputeMatches(doc: PMNode, state: FindReplaceState): FindReplaceState {
  if (state.query.length === 0) return { ...state, matches: [], activeIndex: 0 }
  const matches = findMatches(doc, state.query, { caseSensitive: state.caseSensitive, wholeWord: state.wholeWord })
  const activeIndex = matches.length === 0 ? 0 : Math.min(state.activeIndex, matches.length - 1)
  return { ...state, matches, activeIndex }
}

// WHY a ProseMirror DECORATION, not a document mark: a search highlight
// must never enter the Yjs document, because the document syncs to
// every other machine over the hub and exports to Markdown, and ADR
// Decision 5 forbids a new mark that would appear in that export. A
// decoration is client-side presentation state this plugin computes on
// its own; `ySyncPlugin` never observes it and never relays it anywhere.
function buildDecorations(doc: PMNode, state: FindReplaceState): DecorationSet {
  if (state.matches.length === 0) return DecorationSet.empty
  const decorations = state.matches.map((match, index) =>
    Decoration.inline(match.from, match.to, {
      class: index === state.activeIndex ? "x-find-match x-find-match-active" : "x-find-match",
    }),
  )
  return DecorationSet.create(doc, decorations)
}

// The panel (`find-replace-panel.ts`) never touches the document
// directly for search or navigation: it only ever dispatches a
// transaction carrying one of the `FindReplaceMeta` shapes above, and
// this plugin is the one place that turns that intent into match state
// and decorations. Replacing text is the one exception: `insertText`
// against the real transaction goes through the normal ProseMirror
// pipeline below this plugin, so the CRDT (`ySyncPlugin`) and the undo
// manager both see it exactly like a typed edit, per section 2.1 of the
// brief.
export const findReplacePlugin = $prose(
  () =>
    new Plugin<FindReplaceState>({
      key: findReplacePluginKey,
      state: {
        init: () => INITIAL_STATE,
        apply(tr, pluginState) {
          const meta = tr.getMeta(findReplacePluginKey) as FindReplaceMeta | undefined
          if (meta?.type === "open") return { ...pluginState, open: true }
          if (meta?.type === "close") return { ...pluginState, open: false, query: "", matches: [], activeIndex: 0 }
          if (meta?.type === "search") {
            return recomputeMatches(tr.doc, {
              ...pluginState,
              query: meta.query,
              caseSensitive: meta.caseSensitive,
              wholeWord: meta.wholeWord,
            })
          }
          if (meta?.type === "setActiveIndex") return { ...pluginState, activeIndex: meta.index }
          if (tr.docChanged) {
            // A remote peer's edit, a local replace-all, or plain typing
            // all land here: the query and the two toggles stay exactly
            // what they were, but the match list and the decorations
            // must reflect the new document, or a match already replaced
            // or deleted would still show a highlight over text that no
            // longer matches.
            return recomputeMatches(tr.doc, pluginState)
          }
          return pluginState
        },
      },
      props: {
        decorations(state) {
          const pluginState = findReplacePluginKey.getState(state)
          if (!pluginState) return null
          return buildDecorations(state.doc, pluginState)
        },
      },
    }),
)
