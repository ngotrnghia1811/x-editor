import { commandsCtx } from "@milkdown/kit/core"
import { insertHrCommand } from "@milkdown/kit/preset/commonmark"
import { insertTableCommand } from "@milkdown/kit/preset/gfm"
import { $useKeymap } from "@milkdown/kit/utils"
import { insertImageWithPrompt, toggleOrInsertLink } from "./link-image-actions"

// `@milkdown/preset-commonmark` and `@milkdown/preset-gfm` ship no keymap
// for link, image, horizontal rule, or table. Section 5.3 requires every
// toolbar button to carry a working shortcut, so this module adds the four
// that are missing. `Mod-k` for link follows the convention most editors
// use. The other three extend the `Mod-Alt-<letter>` family Milkdown already
// uses for strikethrough, code block, and the two list types.
export const extraShortcutsKeymap = $useKeymap("xEditorExtraKeymap", {
  ToggleLink: {
    shortcuts: "Mod-k",
    command: (ctx) => () => {
      toggleOrInsertLink(ctx)
      return true
    },
  },
  InsertImage: {
    shortcuts: "Mod-Alt-m",
    command: () => () => {
      insertImageWithPrompt()
      return true
    },
  },
  InsertHr: {
    shortcuts: "Mod-Alt-r",
    command: (ctx) => () => {
      const commands = ctx.get(commandsCtx)
      return commands.call(insertHrCommand.key)
    },
  },
  InsertTable: {
    shortcuts: "Mod-Alt-t",
    command: () => () => insertTableCommand.run({}),
  },
})

export const extraShortcutsPlugins = [extraShortcutsKeymap].flat()
