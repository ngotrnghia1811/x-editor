import type { Ctx, MilkdownPlugin } from "@milkdown/kit/ctx"
import { remarkStringifyOptionsCtx } from "@milkdown/kit/core"
import { paragraphSchema } from "@milkdown/kit/preset/commonmark"
import { $nodeSchema, $remark } from "@milkdown/kit/utils"
import { TOGGLE_BLOCK_NAME, TOGGLE_TITLE_NAME } from "../folding/fold-logic"
import { TOGGLE_MDAST_TYPE, toggleHandler, wrapToggles, type MdNode } from "./toggle-markdown"
import { TOGGLE_BLOCK_SPEC, TOGGLE_TITLE_SPEC } from "./toggle-spec"

// Unit 28C: the toggle block, a title line and a body that holds any
// blocks. The user asked for it with the folds ("Add a Toggle block too").
// The open state is a view state of this machine, like a fold
// (`folding/fold-plugin.ts`), so the node has no attribute for it, and the
// Yjs document and the Markdown never hold it. Unit 29A: a toggle is closed
// unless this machine stored it as open, so a new toggle, a pasted or
// imported `<details>`, and a toggle from another machine start closed.
//
export const toggleTitleSchema = $nodeSchema(TOGGLE_TITLE_NAME, () => ({
  ...TOGGLE_TITLE_SPEC,
  // The block reads and writes the title (below), so the title has no
  // Markdown of its own.
  parseMarkdown: { match: () => false, runner: () => undefined },
  toMarkdown: { match: () => false, runner: () => undefined },
}))

export const toggleBlockSchema = $nodeSchema(TOGGLE_BLOCK_NAME, (ctx) => ({
  ...TOGGLE_BLOCK_SPEC,
  parseMarkdown: {
    match: (node) => node.type === TOGGLE_MDAST_TYPE,
    runner: (state, node, type) => {
      const toggle = node as unknown as MdNode
      state.openNode(type, { color: toggle.color ?? null })
      state.openNode(toggleTitleSchema.type(ctx), { level: toggle.level ?? 0 })
      if (toggle.title) state.addText(toggle.title)
      state.closeNode()
      const children = (toggle.children ?? []) as unknown as Parameters<typeof state.next>[0]
      if ((toggle.children ?? []).length > 0) state.next(children)
      else state.addNode(paragraphSchema.type(ctx))
      state.closeNode()
    },
  },
  toMarkdown: {
    match: (node) => node.type.name === TOGGLE_BLOCK_NAME,
    runner: (state, node) => {
      const titleLevel = node.firstChild?.attrs["level"]
      state.openNode(TOGGLE_MDAST_TYPE, undefined, {
        title: node.firstChild?.textContent ?? "",
        color: node.attrs["color"] ?? undefined,
        // Unit 38J: absent for a plain title, so the node has the same shape as before.
        level: Number(titleLevel ?? 0) > 0 ? titleLevel : undefined,
      })
      node.forEach((child, _offset, index) => {
        if (index > 0) state.next(child)
      })
      state.closeNode()
    },
  },
}))

// The parse: `<details><summary>` … `</details>` becomes one `xToggle`
// node (`toggle-markdown.ts`).
export const remarkTogglePlugin = $remark("remarkXEditorToggle", () => () => (tree) => {
  wrapToggles(tree as unknown as MdNode)
})

// The Markdown of the toggle block for every serializer of the page:
// Export, the Markdown source, its Copy button, and the plain text of a
// copy out of the editor. `editor/create-editor.ts` runs it in a `config`
// step, before the serializer exists, the same way as the tag rule.
export function addToggleStringifyHandler(ctx: Ctx): void {
  ctx.update(remarkStringifyOptionsCtx, (previous) => ({
    ...previous,
    handlers: { ...previous.handlers, [TOGGLE_MDAST_TYPE]: toggleHandler as never },
  }))
}

export const toggleSchemaPlugins: MilkdownPlugin[] = [toggleTitleSchema, toggleBlockSchema, remarkTogglePlugin].flat()
