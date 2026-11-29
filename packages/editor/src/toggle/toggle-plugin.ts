import { editorViewCtx } from "@milkdown/kit/core"
import type { Ctx, MilkdownPlugin } from "@milkdown/kit/ctx"
import { InputRule } from "@milkdown/kit/prose/inputrules"
import { chainCommands } from "@milkdown/kit/prose/commands"
import type { Command } from "@milkdown/kit/prose/state"
import { $inputRule, $useKeymap } from "@milkdown/kit/utils"
import { NEST_BLOCK_SHORTCUT, UNNEST_BLOCK_SHORTCUT } from "../editor/shortcuts"
import { ownUndoStep } from "../collab/undo-boundary"
import { linkPickerKey } from "../links/document-links-plugin"
import { exitToggleBody, indentBlocks, outdentBlocks, outdentEmptyLine } from "./nest-commands"
import { insertToggle, setToggleTitleLevel, toggleTitleBackspace, toggleTitleEnter, toggleTitleShiftEnter, typedToggle } from "./toggle-commands"
import { toggleDropPlugin } from "./toggle-drop"
import { toggleSchemaPlugins } from "./toggle-schema"

// Unit 28C: the keys and the typed rule of the toggle block.

// Unit 30B: Tab and Shift+Tab act as before while the link picker is open
// (`links/document-links-plugin.ts`). The picker reads Enter and the arrows
// only, so Tab adds four spaces there, as before this unit.
const unlessPicker = (command: Command): Command => (state, dispatch) => (linkPickerKey.getState(state) ? false : command(state, dispatch))

// WHY priority 60: Enter, Shift-Enter, Backspace, Tab, and Shift-Tab of
// Milkdown have the default priority 50, and these rules must run first.
// The Enter, Shift-Enter, and Backspace rules return false outside their
// case, so the keys work as before everywhere else. `editor/shortcuts.ts`
// holds the reasons of Tab and Shift-Tab. WHY one entry for each key with
// `chainCommands`: `$useKeymap` keeps one command for each key of one
// keymap, so a second entry with the same key replaces the first. Unit 30C:
// `ownUndoStep` gives each move an undo step of its own
// (`collab/undo-boundary.ts`).
//
// Unit 38J: Mod-Alt-0 to Mod-Alt-6 are the keys of Milkdown for a paragraph
// and the 6 headings. In a toggle title they set the heading level of the
// title (`setToggleTitleLevel`). Everywhere else the command returns false,
// so the keys of Milkdown run as before. Mod is Cmd on a Mac and Ctrl on
// Ubuntu.
const titleLevelKeymap = (level: number) => ({
  shortcuts: `Mod-Alt-${level}`,
  priority: 60,
  command: () => ownUndoStep(setToggleTitleLevel(level)),
})

export const toggleKeymap = $useKeymap("xEditorToggleKeymap", {
  ToggleTitleParagraph: titleLevelKeymap(0),
  ToggleTitleHeading1: titleLevelKeymap(1),
  ToggleTitleHeading2: titleLevelKeymap(2),
  ToggleTitleHeading3: titleLevelKeymap(3),
  ToggleTitleHeading4: titleLevelKeymap(4),
  ToggleTitleHeading5: titleLevelKeymap(5),
  ToggleTitleHeading6: titleLevelKeymap(6),
  ToggleEnter: {
    shortcuts: "Enter",
    priority: 60,
    command: () => ownUndoStep(chainCommands(toggleTitleEnter, exitToggleBody)),
  },
  ToggleBackspace: {
    shortcuts: "Backspace",
    priority: 60,
    command: () => ownUndoStep(chainCommands(toggleTitleBackspace, outdentEmptyLine)),
  },
  // Unit 33A: no `ownUndoStep`, because the command never changes the
  // document. It returns false outside a toggle title, so the hard break of
  // Milkdown (priority 50) runs there as before.
  ToggleShiftEnter: {
    shortcuts: "Shift-Enter",
    priority: 60,
    command: () => chainCommands(toggleTitleShiftEnter),
  },
  NestBlock: {
    shortcuts: NEST_BLOCK_SHORTCUT,
    priority: 60,
    command: () => ownUndoStep(unlessPicker(indentBlocks)),
  },
  UnnestBlock: {
    shortcuts: UNNEST_BLOCK_SHORTCUT,
    priority: 60,
    command: () => ownUndoStep(unlessPicker(outdentBlocks)),
  },
})

// The typed rule: ">> " at the start of an empty paragraph makes a toggle
// block. WHY ">> ": "> " makes a quote (Milkdown), and the quote rule needs
// one ">" only, so ">> " does not clash with it. The text after the caret
// becomes the title.
export const TOGGLE_INPUT_PATTERN = /^>>\s$/

export const toggleInputRule = $inputRule(() => new InputRule(TOGGLE_INPUT_PATTERN, (state, _match, start, end) => typedToggle(state, start, end)))

// The slash menu items and the palette command call this. Unit 38J: a
// `level` of 1 to 3 makes the slash items "Toggle heading 1" to 3.
export function insertToggleBlock(ctx: Ctx, level = 0): boolean {
  const view = ctx.get(editorViewCtx)
  const done = insertToggle(view.state, (tr) => view.dispatch(tr), level)
  if (done) view.focus()
  return done
}

// The icon of the slash menu item: a triangle that points right and three
// lines, in the 24 px box of the Crepe icons.
export const TOGGLE_MENU_ICON = `
  <svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24">
    <path d="M4 6.5 9 10 4 13.5Z" />
    <path d="M11 9h9v2h-9zM11 14h9v2h-9zM11 18h6v2h-6z" />
  </svg>
`

export const togglePlugins: MilkdownPlugin[] = [...toggleSchemaPlugins, toggleKeymap, toggleInputRule, toggleDropPlugin].flat()
