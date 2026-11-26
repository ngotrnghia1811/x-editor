import { commandsCtx } from "@milkdown/kit/core"
import { insertHrCommand } from "@milkdown/kit/preset/commonmark"
import { insertTableCommand } from "@milkdown/kit/preset/gfm"
import { $useKeymap } from "@milkdown/kit/utils"
import { insertImageWithForm, toggleOrInsertLink } from "./link-image-actions"
import { liftQuoteLineBackward } from "./quote-backspace"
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
    // Unit 38C: `run` would reach the editor that Milkdown created last.
    command: (ctx) => () => ctx.get(commandsCtx).call(insertTableCommand.key, {}),
  },
  // Unit 28A: Backspace at the start of a quote line lifts the line out of
  // the quote (`./quote-backspace.ts`). WHY priority 60: the Backspace of
  // Milkdown has the default priority 50, and this command must run first.
  LiftQuoteLine: {
    shortcuts: "Backspace",
    priority: 60,
    command: () => liftQuoteLineBackward,
  },
})

export const extraShortcutsPlugins = [extraShortcutsKeymap].flat()
