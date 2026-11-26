import { commandsCtx, editorViewCtx } from "@milkdown/kit/core"
import type { Ctx } from "@milkdown/kit/ctx"
import { insertImageCommand, isMarkSelectedCommand, linkSchema, toggleLinkCommand } from "@milkdown/kit/preset/commonmark"
import { readImageFormValues, readLinkFormValues } from "./inline-edit-logic"
import { openInlineForm } from "./inline-form"

// Shared by the toolbar Link button, the `Mod-k` keymap, and the command
// palette (through the toolbar item), so every path asks for a URL the
// same way. Round 20, C1 item 1: an inline form replaces `window.prompt`,
// because the Electron renderer does not support `window.prompt`.
//
// WHY `ctx.get(commandsCtx).call` and not `toggleLinkCommand.run`: `run`
// calls the editor that Milkdown created last. The form stays open while
// the user types, and the command must reach the editor that opened it.
// Unit 38C: a split view holds up to four editors, so the checks above use
// the same call.
export function toggleOrInsertLink(ctx: Ctx): void {
  const active = ctx.get(commandsCtx).call(isMarkSelectedCommand.key, linkSchema.type(ctx))
  if (active) {
    ctx.get(commandsCtx).call(toggleLinkCommand.key)
    return
  }
  openInlineForm({
    view: ctx.get(editorViewCtx),
    title: "Insert link",
    fields: [{ name: "url", label: "Link URL", placeholder: "https://example.com", required: true }],
    submitLabel: "Add link",
    onSubmit: (values) => {
      const link = readLinkFormValues(values)
      if (link) ctx.get(commandsCtx).call(toggleLinkCommand.key, link)
    },
  })
}

// Shared by the toolbar Image button, the `Mod-Alt-m` keymap, and the
// command palette. One form holds the image URL and the optional alt text.
export function insertImageWithForm(ctx: Ctx): void {
  openInlineForm({
    view: ctx.get(editorViewCtx),
    title: "Insert image",
    fields: [
      { name: "src", label: "Image URL", placeholder: "https://example.com/picture.png", required: true },
      { name: "alt", label: "Alt text (optional)", placeholder: "Describe the image", required: false },
    ],
    submitLabel: "Insert image",
    onSubmit: (values) => {
      const image = readImageFormValues(values)
      if (image) ctx.get(commandsCtx).call(insertImageCommand.key, image)
    },
  })
}
