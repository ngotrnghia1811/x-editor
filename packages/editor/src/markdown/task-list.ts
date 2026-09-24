import { commandsCtx } from "@milkdown/kit/core"
import { bulletListSchema, listItemSchema } from "@milkdown/kit/preset/commonmark"
import { findParentNode } from "@milkdown/kit/prose"
import { wrapIn } from "@milkdown/kit/prose/commands"
import { $command, $useKeymap } from "@milkdown/kit/utils"
import { TOGGLE_TASK_LIST_SHORTCUT } from "../editor/shortcuts"

// `@milkdown/preset-gfm` only ships an input rule for `[ ] `/`[x] ` typed at
// the start of a line. It ships no command, so the toolbar's task list
// button needs one. A task item is a `list_item` node with its `checked`
// attribute set to `true` or `false` instead of `null`, so toggling means:
// inside a list item already, flip `checked` between a boolean and `null`.
// Outside any list, wrap in a bullet list first, then mark the new list
// item as unchecked, inside the same transaction as the wrap.
export const toggleTaskListCommand = $command("ToggleTaskList", (ctx) => () => (state, dispatch) => {
  const listItemType = listItemSchema.type(ctx)
  const found = findParentNode((node) => node.type === listItemType)(state.selection)

  if (found) {
    const nextChecked = found.node.attrs.checked == null ? false : null
    dispatch?.(state.tr.setNodeMarkup(found.pos, undefined, { ...found.node.attrs, checked: nextChecked }))
    return true
  }

  if (!dispatch) return false

  const bulletListType = bulletListSchema.type(ctx)
  return wrapIn(bulletListType)(state, (tr) => {
    const nextSelection = state.apply(tr).selection
    const wrappedItem = findParentNode((node) => node.type === listItemType)(nextSelection)
    if (wrappedItem) {
      tr.setNodeMarkup(wrappedItem.pos, undefined, { ...wrappedItem.node.attrs, checked: false })
    }
    dispatch(tr)
  })
})

// `../editor/shortcuts.ts` holds the key and the reason it was chosen.
export const taskListKeymap = $useKeymap("taskListKeymap", {
  ToggleTaskList: {
    shortcuts: TOGGLE_TASK_LIST_SHORTCUT,
    command: (ctx) => {
      const commands = ctx.get(commandsCtx)
      return () => commands.call(toggleTaskListCommand.key)
    },
  },
})

export const taskListPlugins = [toggleTaskListCommand, taskListKeymap].flat()
