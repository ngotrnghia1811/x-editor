import type { Ctx } from "@milkdown/kit/ctx"
import type { OutlineEntry } from "../outline/outline-logic"
import type { OutlinePanel } from "../outline/outline-panel"
import type { ThemeDisplay } from "../theme-picker/theme-picker-logic"
import type { ThemeName } from "../themes"

// Unit 38C: the parts of the page that exist once, not once per pane: the
// theme of the page and the outline in the sidebar. A document session
// talks to a gate. The gate forwards to the page part only while its pane
// is the active pane, and it keeps the last state of its own pane. When the
// pane becomes active, `activate()` replays that state. WHY: a session of a
// pane that is not active must not repaint the page or the outline of the
// active pane.

export interface GatedThemeDisplay extends ThemeDisplay {
  // The pane became active: the page shows the theme of this pane.
  activate(): void
}

export function createGatedThemeDisplay(page: ThemeDisplay, isActive: () => boolean): GatedThemeDisplay {
  let committed: ThemeName = page.committed()
  return {
    setCommitted(theme) {
      committed = theme
      if (isActive()) page.setCommitted(theme)
    },
    setPreview(theme) {
      if (isActive()) page.setPreview(theme)
    },
    committed: () => (isActive() ? page.committed() : committed),
    displayed: () => (isActive() ? page.displayed() : committed),
    activate() {
      // `main.ts` closes the theme picker before a pane changes, so no
      // preview of the old pane is left. No `setPreview(null)` here: it
      // would paint the old theme for one frame.
      page.setCommitted(committed)
    },
  }
}

export interface GatedOutline extends OutlinePanel {
  // The pane became active: the outline shows the headings of this pane.
  activate(): void
  // The pane stops being the active pane: the page outline lets it go.
  deactivate(): void
}

export function createGatedOutline(page: OutlinePanel, isActive: () => boolean): GatedOutline {
  let attached: Ctx | null = null
  let handler: ((entry: OutlineEntry, index: number) => boolean) | null = null
  return {
    element: page.element,
    attach(ctx) {
      attached = ctx
      if (isActive()) page.attach(ctx)
    },
    refresh() {
      if (isActive()) page.refresh()
    },
    detach() {
      attached = null
      if (isActive()) page.detach()
    },
    entries: () => (isActive() ? page.entries() : []),
    jumpTo(entry) {
      if (isActive()) page.jumpTo(entry)
    },
    setJumpHandler(next) {
      handler = next
      if (isActive()) page.setJumpHandler(next)
    },
    toggleCollapsed() {
      page.toggleCollapsed()
    },
    activate() {
      if (attached) page.attach(attached)
      else page.detach()
      page.setJumpHandler(handler)
    },
    deactivate() {
      page.setJumpHandler(null)
    },
  }
}
