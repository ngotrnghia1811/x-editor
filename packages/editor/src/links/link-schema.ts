import { linkSchema, sanitizeLinkHref } from "@milkdown/kit/preset/commonmark"
import { documentIdFromHref } from "./document-link"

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
// WHY `extendSchema`: Crepe already uses the commonmark preset. The new
// plugin has the same id, "link", so it replaces the mark in its place in
// the schema (`@milkdown/utils`, `upsertById`), and every command that
// reads `linkSchema.type(ctx)` finds it.
export const documentLinkSchema = linkSchema.extendSchema((previous) => (ctx) => {
  const base = previous(ctx)
  return {
    ...base,
    toDOM: (mark, inline) => {
      const id = documentIdFromHref(mark.attrs["href"])
      if (id === null) return base.toDOM ? base.toDOM(mark, inline) : ["a", { href: sanitizeLinkHref(mark.attrs["href"]) }]
      return [
        "a",
        {
          ...(mark.attrs["title"] ? { title: mark.attrs["title"] as string } : {}),
          href: mark.attrs["href"] as string,
          class: "x-doc-link",
          "data-x-doc-id": id,
        },
      ]
    },
  }
})
