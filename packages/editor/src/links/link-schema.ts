import { linkSchema, sanitizeLinkHref } from "@milkdown/kit/preset/commonmark"
import { isMacPlatform } from "../palette/palette-logic"
import { documentIdFromHref } from "./document-link"
import { isOpenLinkHint, openLinkHint } from "./link-open"

// Unit 27C, W3: the link mark of Milkdown, with one change in how it draws.
// The Markdown parser, the serializer, and the Yjs binding keep any address
// as it is. Only `toDOM` runs `sanitizeLinkHref`, which knows http, https,
// mailto, tel, and ftp. It drew a document link as `<a href="">`, so a
// click could not find the document, and a copy into another document lost
// the address. This keeps the sanitizer for every address, except a
// document link of the exact form `x-editor://doc/<id>` with a valid id
// (`./document-link.ts`). Such a link gets the class `x-doc-link` and the
// id in `data-x-doc-id`, for the style and the click.
//
// Unit 28A: a link with no title of its own shows the hint "Cmd+click to
// open" ("Ctrl+click to open" on another system) as its tooltip, because a
// plain click edits the link text (`./link-open.ts`). The parse of a copied
// link drops that hint, so a paste never stores it as the title.
//
// WHY `extendSchema`: Crepe already uses the commonmark preset. The new
// plugin has the same id, "link", so it replaces the mark in its place in
// the schema (`@milkdown/utils`, `upsertById`), and every command that
// reads `linkSchema.type(ctx)` finds it.
export const documentLinkSchema = linkSchema.extendSchema((previous) => (ctx) => {
  const base = previous(ctx)
  return {
    ...base,
    parseDOM: [
      {
        tag: "a[href]",
        getAttrs: (dom) => {
          if (!(dom instanceof HTMLElement)) return false
          const title = dom.getAttribute("title")
          return { href: dom.getAttribute("href"), title: title !== null && isOpenLinkHint(title) ? null : title }
        },
      },
    ],
    toDOM: (mark, inline) => {
      const ownTitle = mark.attrs["title"] as string | null
      const title = ownTitle ? ownTitle : openLinkHint(isMacPlatform(navigator.platform))
      const id = documentIdFromHref(mark.attrs["href"])
      if (id === null) {
        if (!base.toDOM) return ["a", { href: sanitizeLinkHref(mark.attrs["href"]), title }]
        const spec = base.toDOM(mark, inline)
        if (Array.isArray(spec) && typeof spec[1] === "object" && spec[1] !== null && !Array.isArray(spec[1])) {
          const [tag, attrs, ...rest] = spec as unknown as readonly [string, Record<string, unknown>, ...unknown[]]
          return [tag, { ...attrs, title }, ...rest]
        }
        return spec
      }
      return [
        "a",
        {
          title,
          href: mark.attrs["href"] as string,
          class: "x-doc-link",
          "data-x-doc-id": id,
        },
      ]
    },
  }
})
