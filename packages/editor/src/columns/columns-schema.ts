import type { Ctx, MilkdownPlugin } from "@milkdown/kit/ctx"
import { remarkStringifyOptionsCtx } from "@milkdown/kit/core"
import { paragraphSchema } from "@milkdown/kit/preset/commonmark"
import { $nodeSchema, $remark } from "@milkdown/kit/utils"
import type { MdNode } from "../toggle/toggle-markdown"
import { COLUMN_NODE_NAME, COLUMNS_NODE_NAME } from "./columns-logic"
import { COLUMN_MDAST_TYPE, COLUMNS_MDAST_TYPE, columnsHandler, wrapColumns, type ColumnMdNode } from "./columns-markdown"
import { COLUMN_BLOCK_SPEC, COLUMNS_BLOCK_SPEC } from "./columns-spec"

// Unit 36A: the column layout, a row of 2 to 4 columns that each hold any
// blocks. The user asked for it like Notion (Q-A 23.4, 24.1).

export const columnsBlockSchema = $nodeSchema(COLUMNS_NODE_NAME, () => ({
  ...COLUMNS_BLOCK_SPEC,
  parseMarkdown: {
    match: (node) => node.type === COLUMNS_MDAST_TYPE,
    runner: (state, node, type) => {
      state.openNode(type)
      state.next((node.children ?? []) as unknown as Parameters<typeof state.next>[0])
      state.closeNode()
    },
  },
  toMarkdown: {
    match: (node) => node.type.name === COLUMNS_NODE_NAME,
    runner: (state, node) => {
      state.openNode(COLUMNS_MDAST_TYPE)
      state.next(node.content)
      state.closeNode()
    },
  },
}))

export const columnBlockSchema = $nodeSchema(COLUMN_NODE_NAME, (ctx) => ({
  ...COLUMN_BLOCK_SPEC,
  parseMarkdown: {
    match: (node) => node.type === COLUMN_MDAST_TYPE,
    runner: (state, node, type) => {
      const column = node as unknown as ColumnMdNode
      state.openNode(type, { width: column.width ?? null })
      const children = (column.children ?? []) as unknown as Parameters<typeof state.next>[0]
      // The schema asks for one block, so an empty column gets one empty
      // paragraph, which writes no Markdown.
      if ((column.children ?? []).length > 0) state.next(children)
      else state.addNode(paragraphSchema.type(ctx))
      state.closeNode()
    },
  },
  toMarkdown: {
    match: (node) => node.type.name === COLUMN_NODE_NAME,
    runner: (state, node) => {
      const width = node.attrs["width"]
      state.openNode(COLUMN_MDAST_TYPE, undefined, typeof width === "number" ? { width } : undefined)
      state.next(node.content)
      state.closeNode()
    },
  },
}))

// The parse: the comment markers become one `xColumns` node
// (`columns-markdown.ts`).
export const remarkColumnsPlugin = $remark("remarkXEditorColumns", () => () => (tree) => {
  wrapColumns(tree as unknown as MdNode)
})

// The Markdown of the layout for every serializer of the page: Export, the
// Markdown source, its Copy button, and the plain text of a copy out of the
// editor. `editor/create-editor.ts` runs it in a `config` step, before the
// serializer exists, the same way as the toggle rule.
export function addColumnsStringifyHandler(ctx: Ctx): void {
  ctx.update(remarkStringifyOptionsCtx, (previous) => ({
    ...previous,
    handlers: { ...previous.handlers, [COLUMNS_MDAST_TYPE]: columnsHandler as never },
  }))
}

export const columnsSchemaPlugins: MilkdownPlugin[] = [columnsBlockSchema, columnBlockSchema, remarkColumnsPlugin].flat()
