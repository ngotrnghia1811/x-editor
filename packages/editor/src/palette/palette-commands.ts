import type { Snippet } from "../search/document-search"
import type { ToolbarContext, ToolbarItem } from "../toolbar/toolbar-items"

// One row of the command palette or of quick open. `shortcut` uses the raw
// "Mod-b" form. `command-palette.ts` formats it for this machine.
export interface PaletteItem {
  id: string
  label: string
  shortcut?: string
  detail?: string
  // Unit 24C, O1: the text around a match in the document text. Quick open
  // shows it on a second line of the row.
  snippet?: Snippet
  // Unit 27A: the group of the row in the one list of `Mod-p`
  // ("Commands", "Documents", or "Text matches").
  group?: string
  run: () => void
}

// Round 19, I1: turns the toolbar's own item list (`buildToolbarItems()`)
// into palette commands, so the palette offers exactly what the toolbar
// offers, with the same labels and shortcuts, and no second list to keep
// in step by hand.
// - A button becomes one command. A button the toolbar shows as disabled
//   right now, for example Undo with nothing to undo, is left out.
// - A dropdown becomes one command per option, for example
//   "Paragraph style: Heading 2" and "Document theme: Warm reading".
// `afterRun` runs after each command, the same way a toolbar click
// refreshes the toolbar after it runs.
//
// Only type imports above, so `tests/palette-commands.test.ts` runs this
// with plain item objects and no Milkdown editor.
export function commandsFromToolbarItems(
  items: readonly ToolbarItem[],
  context: ToolbarContext,
  afterRun: () => void
): PaletteItem[] {
  const commands: PaletteItem[] = []
  for (const item of items) {
    if (item.kind === "separator") continue
    if (item.kind === "button") {
      if (item.isDisabled?.(context) ?? false) continue
      commands.push({
        id: `toolbar:${item.id}`,
        label: item.label,
        shortcut: item.shortcut,
        run: () => {
          item.run(context)
          afterRun()
        },
      })
      continue
    }
    // Unit 28B: a disabled list, for example the paragraph style in Source
    // mode, gives no commands.
    if (item.isDisabled?.(context) ?? false) continue
    for (const option of item.options) {
      commands.push({
        id: `toolbar:${item.id}:${option.value}`,
        label: `${item.label}: ${option.label}`,
        run: () => {
          item.setValue(context, option.value)
          afterRun()
        },
      })
    }
  }
  return commands
}
