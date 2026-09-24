import { commandsCtx } from "@milkdown/kit/core"
import { insertHrCommand } from "@milkdown/kit/preset/commonmark"
import { insertTableCommand } from "@milkdown/kit/preset/gfm"
import { $useKeymap } from "@milkdown/kit/utils"
import { insertImageWithForm, toggleOrInsertLink } from "./link-image-actions"
import {
  INSERT_HR_SHORTCUT,
  INSERT_IMAGE_SHORTCUT,
  INSERT_TABLE_SHORTCUT,
  TOGGLE_LINK_SHORTCUT,
} from "./shortcuts"

// `@milkdown/preset-commonmark` and `@milkdown/preset-gfm` ship no keymap
// for link, image, horizontal rule, or table. Section 5.3 requires every
// toolbar button to carry a working shortcut, so this module adds the four
// that are missing. `./shortcuts.ts` holds the keys and the reason each
// was chosen.
export const extraShortcutsKeymap = $useKeymap("xEditorExtraKeymap", {
  ToggleLink: {
    shortcuts: TOGGLE_LINK_SHORTCUT,
    command: (ctx) => () => {
      toggleOrInsertLink(ctx)
      return true
    },
  },
  InsertImage: {
    shortcuts: INSERT_IMAGE_SHORTCUT,
    command: (ctx) => () => {
      insertImageWithForm(ctx)
      return true
    },
  },
  InsertHr: {
    shortcuts: INSERT_HR_SHORTCUT,
    command: (ctx) => () => {
      const commands = ctx.get(commandsCtx)
      return commands.call(insertHrCommand.key)
    },
  },
  InsertTable: {
    shortcuts: INSERT_TABLE_SHORTCUT,
    command: () => () => insertTableCommand.run({}),
  },
})

export const extraShortcutsPlugins = [extraShortcutsKeymap].flat()
