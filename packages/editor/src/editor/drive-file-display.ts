import { Plugin, PluginKey } from "@milkdown/kit/prose/state"
import { $prose } from "@milkdown/kit/utils"
import { driveIdFromViewUrl, driveImageDisplayUrl } from "../files/drive-links"

// Unit 26B: how a file of the Files table shows in a document.
//
// - An image: the Markdown keeps the Drive view address. The image
//   components of Crepe ask `proxyDomURL` for the address to show. In the
//   desktop app that is `x-editor-file://drive/<id>`, which the main
//   process serves with the token of the machine
//   (`packages/desktop/src/main/drive-files/drive-file-scheme.ts`). In a
//   browser it is a small picture with one sentence that names the
//   desktop app, because a browser page has no token.
// - Any other file: a link, which `files/files.css` draws as a chip. A
//   click opens the Drive page in the system browser (`window.open`, which
//   the desktop app hands to the system browser, `create-window.ts`).

export const BROWSER_IMAGE_TEXT = "Open the x-editor desktop app to see this image."

function escapeXml(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
}

// A data address of a small grey picture with one line of text.
export function placeholderImageUrl(text: string): string {
  const width = Math.max(240, Math.min(640, text.length * 7 + 32))
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="48" viewBox="0 0 ${width} 48">` +
    `<rect x="0.5" y="0.5" width="${width - 1}" height="47" rx="6" fill="#f2f2f2" stroke="#8a8a8a"/>` +
    `<text x="16" y="29" font-family="-apple-system, Segoe UI, Helvetica, Arial, sans-serif" font-size="13" fill="#333333">${escapeXml(text)}</text>` +
    "</svg>"
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`
}

// The `proxyDomURL` of the image components. Any address that is not a
// Drive view address stays as it is. Unit 26C-1: a client with its own
// image address (the iPad web app, through the hub) gives that address.
export function driveImageProxy(client: () => { imageUrl?(driveId: string): string } | undefined): (url: string) => string {
  return (url) => {
    const id = driveIdFromViewUrl(url)
    if (id === null) return url
    const current = client()
    if (!current) return placeholderImageUrl(BROWSER_IMAGE_TEXT)
    return current.imageUrl ? current.imageUrl(id) : driveImageDisplayUrl(id)
  }
}

export const driveChipClickPluginKey = new PluginKey("xDriveChipClick")

// A plain click on a file chip opens the Drive page. WHY `window.open`:
// the desktop app hands it to the system browser, and a browser opens a
// new tab. WHY no other link: a click on a normal link places the caret,
// the way it did before this unit.
export function driveChipClickPlugin(open: (url: string) => void = (url) => void window.open(url, "_blank", "noopener,noreferrer")) {
  return $prose(
    () =>
      new Plugin({
        key: driveChipClickPluginKey,
        props: {
          handleDOMEvents: {
            click(_view, event) {
              if (event.button !== 0 || event.altKey || event.shiftKey) return false
              const target = event.target instanceof Element ? event.target.closest("a[href]") : null
              const href = target?.getAttribute("href") ?? ""
              if (driveIdFromViewUrl(href) === null) return false
              event.preventDefault()
              open(href)
              return true
            },
          },
        },
      }),
  )
}
