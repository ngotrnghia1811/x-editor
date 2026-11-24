import { Plugin, PluginKey } from "@milkdown/kit/prose/state"
import type { EditorView } from "@milkdown/kit/prose/view"
import { $prose } from "@milkdown/kit/utils"

// Unit 24A, W1 phase 1: a browser check pasted an image file into the
// editor, and Crepe 7.22.1 inserted an image with a `blob:` link
// (`URL.createObjectURL`, the default `onUpload` of its image components).
// A `blob:` link points at memory of one page on one machine. The link
// syncs to the other machines, but the image does not, and the link breaks
// on the next reload. The editor refuses an image file and shows this
// message. Unit 26B: the message points to the Files table, which uploads
// a file to Google Drive and inserts it with a link that syncs.
export const IMAGE_REFUSED_MESSAGE =
  "The editor did not add the pasted image because it cannot sync, so drag the image file onto the Files table and insert it there."

// The parts of a `DataTransfer` that the rule reads. A plain object in the
// tests, a real `DataTransfer` in the page.
export interface TransferLike {
  readonly files: ArrayLike<{ readonly type: string }>
  getData(format: string): string
}

// `true` when a paste holds an image file that Crepe turns into a `blob:`
// link. WHY the HTML rule: a copied image of a web page arrives as
// HTML with the web address of the image, plus the image file. Crepe then
// inserts the HTML, with that web address, and never makes a `blob:` link
// (`enableHtmlFileUploader` is off in `@milkdown/plugin-upload`). That
// image syncs, so it stays allowed.
export function isRefusedImageTransfer(transfer: TransferLike | null | undefined): boolean {
  if (!transfer) return false
  let hasImageFile = false
  for (let index = 0; index < transfer.files.length; index += 1) {
    if (transfer.files[index]?.type.startsWith("image/")) hasImageFile = true
  }
  if (!hasImageFile) return false
  return transfer.getData("text/html").trim().length === 0
}

export const imageRefusalPluginKey = new PluginKey("xImageRefusal")

// WHY `handleDOMEvents.paste` and not `handlePaste`: ProseMirror runs every
// `handleDOMEvents` handler before its own paste code, so this rule runs
// before the upload plugin of Crepe, whatever the plugin order.
//
// WHY no drop rule: the same browser check dropped an image file, and no
// image appeared. The Markdown import of `file-transfer-controls.ts` takes
// every file drop on the editor first, and it refuses a file that is not a
// Markdown file with its own message. Crepe never sees the drop.
//
// Unit 35A: in the desktop app a pasted image file is not refused. The
// paste goes to `onPasteImages`, which adds it to the images folder.
export function imageRefusalPlugin(onRefused: () => void, onPasteImages?: (files: File[], view: EditorView) => void) {
  return $prose(
    () =>
      new Plugin({
        key: imageRefusalPluginKey,
        props: {
          handleDOMEvents: {
            paste(view, event) {
              if (!isRefusedImageTransfer(event.clipboardData)) return false
              event.preventDefault()
              if (onPasteImages) {
                const files = Array.from(event.clipboardData?.files ?? []).filter((file) => file.type.startsWith("image/"))
                onPasteImages(files, view)
                return true
              }
              onRefused()
              return true
            },
          },
        },
      }),
  )
}

// The `onUpload` of the image components of Crepe: the "Upload file"
// button of an image block and of an inline image. An empty text tells the
// component to add no link.
export function refuseImageUpload(onRefused: () => void): (file: File) => Promise<string> {
  return () => {
    onRefused()
    return Promise.resolve("")
  }
}
