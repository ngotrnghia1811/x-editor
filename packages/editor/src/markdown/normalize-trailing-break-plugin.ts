import type { MilkdownPlugin } from "@milkdown/kit/ctx"
import type { RemarkPluginRaw } from "@milkdown/kit/transformer"
import { $remark } from "@milkdown/kit/utils"
import { stripTrailingParagraphBreak } from "./normalize-trailing-break"

// Wraps the same `stripTrailingParagraphBreak` unified plugin the
// standalone `pipeline.ts` processor already runs, so Milkdown's own
// internal remark instance strips a trailing hard break too. Without
// this, only the standalone pipeline ever saw the fix. Milkdown's live
// editor, which is what `export-content.ts` actually serialises from
// through `getMarkdown()`, kept writing the literal backslash
// `remark-parse` reads back as a character on the very next import.
//
// The cast matches the one `highlight-mark.ts` applies to
// `remark-highlight-mark`: `$remark` wants a plugin typed to take exactly
// one `options` argument, `RemarkPluginRaw<undefined>`, and
// `stripTrailingParagraphBreak` is declared with zero arguments instead,
// because it never needed options for the standalone pipeline. The cast
// does not change what runs at either call site, only the type `$remark`
// sees.
// Exported directly, not only as the flattened array below, because
// `.flat()` spreads this tuple's own elements into the outer array and
// drops the `id` property attached to the tuple object itself.
// `normalize-trailing-break-plugin.test.ts` checks `.id` against this
// export, since a flattened element carries no such property to check.
export const stripTrailingParagraphBreakPlugin = $remark(
  "stripTrailingParagraphBreak",
  () => stripTrailingParagraphBreak as RemarkPluginRaw<undefined>,
)

export const normalizeTrailingBreakPlugins: MilkdownPlugin[] = [stripTrailingParagraphBreakPlugin].flat()
