import type { Ctx } from "@milkdown/kit/ctx"
import { inlineCodeSchema, linkSchema } from "@milkdown/kit/preset/commonmark"
import type { Node as ProseNode } from "@milkdown/kit/prose/model"
import { Plugin, PluginKey, TextSelection, type EditorState, type Transaction } from "@milkdown/kit/prose/state"
import { Decoration, DecorationSet, type EditorView } from "@milkdown/kit/prose/view"
import { $prose } from "@milkdown/kit/utils"
import { ySyncPluginKey } from "y-prosemirror"
import { isOpenLinkClick } from "../links/link-open"
import { isMacPlatform, moveActiveIndex } from "../palette/palette-logic"
import { matchingTags, type TagSummary } from "./tag-index"
import { findTags, tagPrefixAt, type TextRange } from "./tag-rule"

// Unit 28A, O3: the tags in the editor.
// - Each tag shows as a chip. The chip is a decoration, not a node, so the
//   text and the Markdown stay plain `#tag` text (`./tag-rule.ts`).
// - Cmd+click (Ctrl+click) on a chip shows the documents with the tag, the
//   same rule as a link (`links/link-open.ts`). A plain click edits the
//   text. The "Open" button of `links/link-open-plugin.ts` shows "Show" at
//   a tag at the caret, for a touch screen.
// - Typing "#" and a letter offers the known tags, like the "[[" picker.
//   Arrow keys move, Enter or Tab puts the tag in, Escape closes.

export interface TagHost {
  // The tags of the index, the most used first.
  tags(): readonly TagSummary[]
  // Shows the documents with the tag `key` (`main.ts`, the palette).
  showTag(key: string): void
}

// One tag in the editor, for the chip and the "Show" button.
export interface EditorTag {
  from: number
  to: number
  key: string
  label: string
}

// The character that stands for an inline node that is not text (a hard
// break, an image), so the places in the block text match the document.
const OBJECT_CHARACTER = "\ufffc"

export const tagDecorationsKey = new PluginKey<DecorationSet>("xTagChips")
export const tagSuggestKey = new PluginKey<TagSuggestState | null>("xTagSuggest")

// The tags of one text block that starts at `pos`. No tag in inline code
// or in the text of a link. The caller skips a code block.
export function tagsOfBlock(block: ProseNode, pos: number, skipMark: (name: string) => boolean): EditorTag[] {
  let text = ""
  const skip: TextRange[] = []
  block.forEach((child) => {
    const value = child.isText ? (child.text ?? "") : OBJECT_CHARACTER.repeat(child.nodeSize)
    if (child.marks.some((mark) => skipMark(mark.type.name))) skip.push({ index: text.length, length: value.length })
    text += value
  })
  const start = pos + 1
  return findTags(text, skip).map((tag) => ({ from: start + tag.index, to: start + tag.index + tag.length, key: tag.key, label: tag.label }))
}

function blockDecorations(block: ProseNode, pos: number, skipMark: (name: string) => boolean, isMac: boolean): Decoration[] {
  const hint = `${isMac ? "Cmd" : "Ctrl"}+click to show the documents with this tag`
  return tagsOfBlock(block, pos, skipMark).map((tag) =>
    Decoration.inline(tag.from, tag.to, { class: "x-tag", "data-tag": tag.key, title: hint }, { key: tag.key, label: tag.label }),
  )
}

function allDecorations(doc: ProseNode, skipMark: (name: string) => boolean, isMac: boolean): DecorationSet {
  const decorations: Decoration[] = []
  doc.descendants((node, pos) => {
    if (!node.isTextblock) return true
    if (!node.type.spec.code) decorations.push(...blockDecorations(node, pos, skipMark, isMac))
    return false
  })
  return DecorationSet.create(doc, decorations)
}

// The ranges of the new document that `tr` changed.
function changedRanges(tr: Transaction): Array<[number, number]> {
  const ranges: Array<[number, number]> = []
  tr.mapping.maps.forEach((map, index) => {
    const rest = tr.mapping.slice(index + 1)
    map.forEach((_oldStart, _oldEnd, newStart, newEnd) => {
      ranges.push([rest.map(newStart, -1), rest.map(newEnd, 1)])
    })
  })
  return ranges
}

function updateDecorations(tr: Transaction, set: DecorationSet, skipMark: (name: string) => boolean, isMac: boolean): DecorationSet {
  const ranges = changedRanges(tr)
  // WHY a full pass for a large change: a paste of a whole document or a
  // version restore changes most blocks anyway.
  if (ranges.length > 40) return allDecorations(tr.doc, skipMark, isMac)
  let next = set.map(tr.mapping, tr.doc)
  const seen = new Set<number>()
  const size = tr.doc.content.size
  for (const [from, to] of ranges) {
    tr.doc.nodesBetween(Math.max(0, from - 1), Math.min(size, to + 1), (node, pos) => {
      if (!node.isTextblock) return true
      if (seen.has(pos)) return false
      seen.add(pos)
      next = next.remove(next.find(pos, pos + node.nodeSize))
      if (!node.type.spec.code) next = next.add(tr.doc, blockDecorations(node, pos, skipMark, isMac))
      return false
    })
  }
  return next
}

// The tag at `pos`, from the chips of the state, or null.
export function tagAt(state: EditorState, pos: number): EditorTag | null {
  const set = tagDecorationsKey.getState(state)
  const found = set?.find(pos, pos, (spec) => typeof spec["key"] === "string")[0]
  if (!found) return null
  return { from: found.from, to: found.to, key: found.spec["key"] as string, label: found.spec["label"] as string }
}

// The tag at the caret, for the "Show" button and the palette command.
export function tagAtCursor(state: EditorState): EditorTag | null {
  return state.selection.empty ? tagAt(state, state.selection.head) : null
}

function chipPlugin(ctx: Ctx, host: TagHost | null): Plugin {
  const isMac = isMacPlatform(navigator.platform)
  const skippedMarks = new Set([inlineCodeSchema.type(ctx).name, linkSchema.type(ctx).name])
  const skipMark = (name: string): boolean => skippedMarks.has(name)
  const chipOf = (view: EditorView, event: Event): HTMLElement | null => {
    const chip = event.target instanceof Element ? event.target.closest<HTMLElement>(".x-tag") : null
    return chip && view.dom.contains(chip) ? chip : null
  }
  return new Plugin<DecorationSet>({
    key: tagDecorationsKey,
    state: {
      init: (_config, state) => allDecorations(state.doc, skipMark, isMac),
      apply: (tr, set) => (tr.docChanged ? updateDecorations(tr, set, skipMark, isMac) : set),
    },
    props: {
      decorations: (state) => tagDecorationsKey.getState(state),
      handleDOMEvents: {
        // WHY: on a press with Cmd (Ctrl), ProseMirror selects the whole
        // block. The press that shows a tag changes nothing in the editor.
        mousedown(view, event) {
          if (!host || !isOpenLinkClick(event, isMac) || !chipOf(view, event)) return false
          event.preventDefault()
          return true
        },
        click(view, event) {
          const chip = chipOf(view, event)
          if (!host || !chip || !isOpenLinkClick(event, isMac)) return false
          event.preventDefault()
          const key = chip.dataset["tag"]
          if (key) host.showTag(key)
          return true
        },
      },
    },
  })
}

// The open list of the autocomplete: the place of the "#" and the typed
// name after it.
export interface TagSuggestState {
  from: number
  query: string
}

type SuggestMeta = { type: "close" }

// The most rows in the list of the autocomplete.
export const MAX_SUGGEST_ROWS = 8

let suggestCount = 0

// The tag that the user types at the caret, or null.
function typedTagAt(state: EditorState, skipMark: (name: string) => boolean): TagSuggestState | null {
  const { selection } = state
  if (!selection.empty) return null
  const $head = selection.$head
  if (!$head.parent.isTextblock || $head.parent.type.spec.code) return null
  if ($head.marks().some((mark) => skipMark(mark.type.name))) return null
  const start = $head.start()
  const before = state.doc.textBetween(start, $head.pos, undefined, OBJECT_CHARACTER)
  const prefix = tagPrefixAt(before)
  return prefix ? { from: start + prefix.index, query: prefix.query } : null
}

function suggestPlugin(ctx: Ctx, host: TagHost): Plugin {
  const skippedMarks = new Set([inlineCodeSchema.type(ctx).name, linkSchema.type(ctx).name])
  const skipMark = (name: string): boolean => skippedMarks.has(name)
  const listId = `x-tag-suggest-${(suggestCount += 1)}`
  let rows: TagSummary[] = []
  let activeIndex = 0
  let lastQuery: string | null = null
  let currentView: EditorView | null = null

  const element = document.createElement("div")
  element.className = "x-tag-suggest"
  element.hidden = true
  const list = document.createElement("ul")
  list.className = "x-tag-suggest-list"
  list.id = listId
  list.setAttribute("role", "listbox")
  list.setAttribute("aria-label", "Known tags")
  element.append(list)
  element.addEventListener("mousedown", (event) => event.preventDefault())

  const optionId = (index: number): string => `${listId}-option-${index}`

  function hide(view: EditorView | null): void {
    element.hidden = true
    rows = []
    lastQuery = null
    if (view) {
      view.dom.removeAttribute("aria-activedescendant")
      view.dom.removeAttribute("aria-controls")
      view.dom.removeAttribute("aria-expanded")
    }
  }

  function insert(view: EditorView, tag: TagSummary): void {
    const open = tagSuggestKey.getState(view.state)
    if (!open) return
    const head = view.state.selection.head
    const text = `#${tag.label}`
    const tr = view.state.tr.insertText(text, open.from, head)
    const end = open.from + text.length
    const next = tr.doc.resolve(end).nodeAfter?.text?.charAt(0)
    const addSpace = next === undefined || !/\s/u.test(next)
    if (addSpace) tr.insertText(" ", end)
    tr.setSelection(TextSelection.create(tr.doc, end + (addSpace ? 1 : 0)))
    tr.setMeta(tagSuggestKey, { type: "close" } satisfies SuggestMeta)
    view.dispatch(tr.scrollIntoView())
    view.focus()
  }

  function paint(view: EditorView): void {
    const options = [...list.querySelectorAll<HTMLElement>("[role='option']")]
    options.forEach((option, index) => {
      const active = index === activeIndex
      option.classList.toggle("is-active", active)
      option.setAttribute("aria-selected", String(active))
      if (active) option.scrollIntoView({ block: "nearest" })
    })
    if (rows.length > 0) view.dom.setAttribute("aria-activedescendant", optionId(activeIndex))
  }

  function position(view: EditorView, from: number): void {
    const coords = view.coordsAtPos(from)
    element.style.left = `${Math.max(8, Math.min(coords.left, window.innerWidth - element.offsetWidth - 8))}px`
    const below = coords.bottom + 4
    const fits = below + element.offsetHeight <= window.innerHeight - 8
    element.style.top = `${fits ? below : Math.max(8, coords.top - element.offsetHeight - 4)}px`
  }

  function render(view: EditorView): void {
    const open = tagSuggestKey.getState(view.state)
    if (!open || !view.hasFocus()) {
      if (!element.hidden) hide(view)
      return
    }
    if (open.query !== lastQuery) activeIndex = 0
    lastQuery = open.query
    rows = matchingTags(host.tags(), open.query).slice(0, MAX_SUGGEST_ROWS)
    if (rows.length === 0) {
      if (!element.hidden) hide(view)
      return
    }
    activeIndex = Math.min(activeIndex, rows.length - 1)
    list.replaceChildren(
      ...rows.map((row, index) => {
        const option = document.createElement("li")
        option.className = "x-tag-suggest-option"
        option.id = optionId(index)
        option.setAttribute("role", "option")
        const name = document.createElement("span")
        name.className = "x-tag-suggest-name"
        name.textContent = `#${row.label}`
        const count = document.createElement("span")
        count.className = "x-tag-suggest-count"
        count.textContent = String(row.count)
        count.setAttribute("aria-label", `${row.count} ${row.count === 1 ? "document" : "documents"}`)
        option.append(name, count)
        option.addEventListener("mousemove", () => {
          if (activeIndex === index) return
          activeIndex = index
          paint(view)
        })
        option.addEventListener("click", () => insert(view, row))
        return option
      }),
    )
    element.hidden = false
    view.dom.setAttribute("aria-controls", listId)
    view.dom.setAttribute("aria-expanded", "true")
    paint(view)
    position(view, open.from)
  }

  return new Plugin<TagSuggestState | null>({
    key: tagSuggestKey,
    state: {
      init: () => null,
      apply(tr, value, _oldState, newState) {
        const meta = tr.getMeta(tagSuggestKey) as SuggestMeta | undefined
        if (meta?.type === "close") return null
        const typed = typedTagAt(newState, skipMark)
        if (!typed) return null
        // An open list follows the caret while it stays in the same tag.
        if (value && typed.from === tr.mapping.map(value.from, 1)) return typed
        // The list opens for a tag that this user types, not for a change
        // from another machine, and not for a move of the caret.
        const sync = tr.getMeta(ySyncPluginKey) as { isChangeOrigin?: boolean } | undefined
        if (!tr.docChanged || sync?.isChangeOrigin) return null
        return typed
      },
    },
    props: {
      handleDOMEvents: {
        blur(view) {
          if (!element.hidden) hide(view)
          return false
        },
      },
      handleKeyDown(view, event) {
        const open = tagSuggestKey.getState(view.state)
        if (!open || element.hidden || event.isComposing || rows.length === 0) return false
        if (event.key === "ArrowDown" || event.key === "ArrowUp") {
          activeIndex = moveActiveIndex(activeIndex, event.key === "ArrowDown" ? 1 : -1, rows.length)
          paint(view)
          return true
        }
        if ((event.key === "Enter" || event.key === "Tab") && !event.shiftKey && !event.altKey && !event.metaKey && !event.ctrlKey) {
          const row = rows[activeIndex]
          if (!row) return false
          insert(view, row)
          return true
        }
        if (event.key === "Escape") {
          view.dispatch(view.state.tr.setMeta(tagSuggestKey, { type: "close" } satisfies SuggestMeta))
          // WHY: the find panel closes on an Escape that reaches `window`.
          event.stopPropagation()
          return true
        }
        return false
      },
    },
    view(editorView) {
      currentView = editorView
      document.body.appendChild(element)
      const onScroll = (): void => {
        const open = currentView ? tagSuggestKey.getState(currentView.state) : null
        if (currentView && open && !element.hidden) position(currentView, open.from)
      }
      window.addEventListener("scroll", onScroll, true)
      window.addEventListener("resize", onScroll)
      return {
        update: (view) => render(view),
        destroy: () => {
          hide(currentView)
          currentView = null
          window.removeEventListener("scroll", onScroll, true)
          window.removeEventListener("resize", onScroll)
          element.remove()
        },
      }
    },
  })
}

// The plugins of the tags, for `editor.use`. With no host, the chips still
// show, and nothing else happens.
export function tagPlugins(host: TagHost | null) {
  return [$prose((ctx) => chipPlugin(ctx, host)), ...(host ? [$prose((ctx) => suggestPlugin(ctx, host))] : [])]
}
