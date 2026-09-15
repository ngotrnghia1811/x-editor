import type { Ctx } from "@milkdown/kit/ctx"
import { insertImageCommand, isMarkSelectedCommand, linkSchema, toggleLinkCommand } from "@milkdown/kit/preset/commonmark"

// Shared by the toolbar Link button and the `Mod-k` keymap, so both sites
// prompt for a URL the same way instead of drifting apart over time.
export function toggleOrInsertLink(ctx: Ctx): void {
  const active = isMarkSelectedCommand.run(linkSchema.type(ctx))
  if (active) {
    toggleLinkCommand.run()
    return
  }
  const href = window.prompt("Link URL")
  if (href) {
    toggleLinkCommand.run({ href })
  }
}

// Shared by the toolbar Image button and the `Mod-Alt-m` keymap.
export function insertImageWithPrompt(): void {
  const src = window.prompt("Image URL")
  if (!src) return
  const alt = window.prompt("Image alt text (optional)") ?? ""
  insertImageCommand.run({ src, alt })
}
