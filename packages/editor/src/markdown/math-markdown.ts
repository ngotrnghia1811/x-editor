import type { Ctx } from "@milkdown/kit/ctx"
import { remarkStringifyOptionsCtx } from "@milkdown/kit/core"
import { codeBlockSchema } from "@milkdown/kit/preset/commonmark"
import { Plugin, PluginKey } from "@milkdown/kit/prose/state"
import { $prose, $remark } from "@milkdown/kit/utils"
import { inlineMathAllowed, inlineMathMarkdown, isMathBlockLanguage, splitAtMathDollars, typedDollarStaysText, type MicromarkCode } from "./math-logic"

// Unit 37C: the Markdown of the math (Crepe's Latex feature, `$x^2$` and
// `$$ ... $$`). The rules are in `math-logic.ts`. This file connects them
// to `remark-math` and to the serializer.
//
// `remark-math`, `micromark-extension-math`, and `mdast-util-math` are
// dependencies of Crepe, and no package of the editor names them. So the
// code here imports none of them. The remark plugin below changes the
// extensions that `remark-math` already put into the processor.

type Dict = Record<string, unknown>
const isDict = (value: unknown): value is Dict => typeof value === "object" && value !== null

type MicromarkState = (code: MicromarkCode) => MicromarkState | undefined
interface MicromarkEffects {
  consume: (code: MicromarkCode) => void
}
interface MathTextConstruct extends Dict {
  name?: unknown
  tokenize: (this: unknown, effects: MicromarkEffects, ok: MicromarkState, nok: MicromarkState) => MicromarkState
}

const DOLLAR_CODE = 36
const GUARDED = "xEditorMathGuard"

// The tokenizer of `remark-math` for an inline math, with one more check
// when it finds the closing sign: the rules of Pandoc (`math-logic.ts`). A
// refused math returns `nok`, and micromark reads the `$` as plain text.
function guardMathText(construct: MathTextConstruct): MathTextConstruct {
  return {
    ...construct,
    [GUARDED]: true,
    tokenize(effects, ok, nok) {
      const consumed: MicromarkCode[] = []
      const watched: MicromarkEffects = {
        ...effects,
        consume(code) {
          consumed.push(code)
          effects.consume(code)
        },
      }
      const checkedOk: MicromarkState = (code) => (inlineMathAllowed(consumed, code) ? ok(code) : nok(code))
      return construct.tokenize.call(this, watched, checkedOk, nok)
    },
  }
}

function isMathTextConstruct(value: unknown): value is MathTextConstruct {
  return isDict(value) && value["name"] === "mathText" && typeof value["tokenize"] === "function" && value[GUARDED] !== true
}

function guardMicromarkExtensions(extensions: unknown): void {
  if (!Array.isArray(extensions)) return
  for (const extension of extensions) {
    if (!isDict(extension) || !isDict(extension["text"])) continue
    const text = extension["text"]
    const current = text[String(DOLLAR_CODE)]
    if (Array.isArray(current)) text[String(DOLLAR_CODE)] = current.map((entry) => (isMathTextConstruct(entry) ? guardMathText(entry) : entry))
    else if (isMathTextConstruct(current)) text[String(DOLLAR_CODE)] = guardMathText(current)
  }
}

// `mdast-util-math` makes the serializer write `\$` for each `$` of a
// plain text. The text handler below writes a backslash only where the
// text would read as a math, so this entry goes.
function dropDollarEscape(extensions: unknown): void {
  if (!Array.isArray(extensions)) return
  for (const extension of extensions) {
    if (!isDict(extension) || !Array.isArray(extension["unsafe"])) continue
    extension["unsafe"] = extension["unsafe"].filter((entry) => !(isDict(entry) && entry["character"] === "$" && entry["inConstruct"] === "phrasing"))
  }
}

// The attacher of the remark plugin. It must run after `remark-math`, which
// Crepe adds with its Latex feature when `Crepe` is made. The plugin is used
// later than that, so it runs later.
export function mathDollarRules(this: { data: () => unknown }): void {
  const data = this.data()
  if (!isDict(data)) return
  guardMicromarkExtensions(data["micromarkExtensions"])
  dropDollarEscape(data["toMarkdownExtensions"])
}

export const remarkMathDollarRulesPlugin = $remark("remarkXEditorMathDollar", () => mathDollarRules)

// The handlers of the serializer, in the form of `mdast-util-to-markdown`.
type TextHandler = (node: { value: string }, parent: unknown, state: unknown, info: { before?: string; after?: string }) => string
interface MdastNode extends Dict {
  type?: unknown
  value?: unknown
}

// A text writes `\$` only for the `$` that would read as a math.
export function mathTextHandler(inner: TextHandler): TextHandler {
  return (node, parent, state, info) => {
    const pieces = splitAtMathDollars(node.value)
    if (!pieces) return inner(node, parent, state, info)
    return pieces
      .map((piece, index) => {
        const last = index === pieces.length - 1
        // The next character is `$`, so the writer of Milkdown doubles a backslash that ends a piece.
        const written = piece === "" ? "" : inner({ ...node, value: piece }, parent, state, { ...info, before: index === 0 ? info.before ?? "" : "$", after: last ? info.after ?? "" : "$" })
        return last ? written : `${written}\\$`
      })
      .join("")
  }
}

export function mathInlineHandler(node: MdastNode, parent: unknown): string {
  const value = typeof node.value === "string" ? node.value : ""
  const siblings = isDict(parent) && Array.isArray(parent["children"]) ? (parent["children"] as unknown[]) : []
  const next = siblings[siblings.indexOf(node) + 1]
  const followedByDigit = isDict(next) && next["type"] === "text" && typeof next["value"] === "string" && /^\d/.test(next["value"])
  return inlineMathMarkdown(value, followedByDigit)
}

export function addMathStringifyHandlers(ctx: Ctx): void {
  ctx.update(remarkStringifyOptionsCtx, (previous) => {
    const text = previous.handlers?.["text"] as TextHandler | undefined
    return {
      ...previous,
      handlers: {
        ...previous.handlers,
        ...(text ? { text: mathTextHandler(text) as never } : {}),
        // `never` fits the handler type of `mdast-util-math`, once its types load (unit 37D).
        inlineMath: mathInlineHandler as never,
      },
    }
  })
}

// Crepe makes a math from `$text$` when the closing `$` is typed. A `$`
// that closes a text like "costs $5 and " stays a plain character. The
// plugin sits before the input rules of Milkdown, so it sees the key first.
export const mathTypingPlugin = $prose(
  () =>
    new Plugin({
      key: new PluginKey("xEditorMathTyping"),
      props: {
        handleTextInput(view, from, to, text) {
          if (text !== "$") return false
          const { state } = view
          const $from = state.doc.resolve(from)
          if (!state.selection.empty || !$from.parent.inlineContent || $from.parent.type.spec.code) return false
          const before = $from.parent.textBetween(0, $from.parentOffset, undefined, "\ufffc")
          if (!typedDollarStaysText(before)) return false
          view.dispatch(state.tr.insertText("$", from, to))
          return true
        },
      },
    }),
)

// Unit 37C: only the language `LaTeX` writes `$$`. See `isMathBlockLanguage`.
export const mathBlockFenceSchema = codeBlockSchema.extendSchema((previous) => (ctx) => {
  const base = previous(ctx)
  return {
    ...base,
    toMarkdown: {
      match: base.toMarkdown.match,
      runner: (state, node) => {
        if (isMathBlockLanguage(node.attrs["language"])) {
          state.addNode("math", undefined, node.content.firstChild?.text ?? "")
          return
        }
        base.toMarkdown.runner(state, node)
      },
    },
  }
})

export const mathMarkdownPlugins = [remarkMathDollarRulesPlugin, mathBlockFenceSchema, mathTypingPlugin].flat()
