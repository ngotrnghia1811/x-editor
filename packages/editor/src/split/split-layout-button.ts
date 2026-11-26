import { formatShortcut, isMacPlatform } from "../palette/palette-logic"
import { CYCLE_SPLIT_LAYOUT_SHORTCUT } from "../editor/shortcuts"
import type { ChoiceMenu } from "../toolbar/choice-menu"
import { SPLIT_LAYOUT_ENTRY_ID } from "../toolbar/toolbar-layout"
import { SPLIT_LAYOUTS, SPLIT_LAYOUT_GLYPHS, SPLIT_LAYOUT_LABELS, type SplitLayout } from "./split-logic"

// Unit 38C: the layout button of the toolbar. One small square, like the
// other tools. It shows the glyph of the layout of now and opens a menu of
// the four layouts (Q-A 32.3 a). Each pane has its own button in its own
// toolbar, and all of them act on the one layout of the page.
export interface SplitLayoutButtonOptions {
  menu: ChoiceMenu
  layout: () => SplitLayout
  setLayout: (layout: SplitLayout) => void
}

export interface SplitLayoutButton {
  readonly element: HTMLButtonElement
  // Draws the glyph and the name of the layout of now.
  refresh(): void
}

export function createSplitLayoutButton(options: SplitLayoutButtonOptions): SplitLayoutButton {
  const button = document.createElement("button")
  button.type = "button"
  button.className = "x-toolbar-button x-split-layout"
  button.dataset["toolbarId"] = SPLIT_LAYOUT_ENTRY_ID
  button.setAttribute("aria-haspopup", "menu")
  button.setAttribute("aria-expanded", "false")

  const shortcut = formatShortcut(CYCLE_SPLIT_LAYOUT_SHORTCUT, isMacPlatform(navigator.platform))

  function refresh(): void {
    const layout = options.layout()
    button.textContent = SPLIT_LAYOUT_GLYPHS[layout]
    button.setAttribute("aria-label", `Split view: ${SPLIT_LAYOUT_LABELS[layout]}`)
    button.title = `Split view: ${SPLIT_LAYOUT_LABELS[layout]} (next layout: ${shortcut})`
  }

  button.addEventListener("click", () => {
    options.menu.toggle(button, {
      label: "Split view",
      options: SPLIT_LAYOUTS.map((value) => ({ value, label: SPLIT_LAYOUT_LABELS[value] })),
      current: options.layout(),
      onPick: (value) => options.setLayout(value as SplitLayout),
    })
  })

  refresh()
  return { element: button, refresh }
}
