import type { Node as ProseNode, NodeType } from "@milkdown/kit/prose/model"
import type { EditorView } from "@milkdown/kit/prose/view"
import { fileLinkHref, fileNameOfPath } from "./file-link"
import { FILE_LINK_DESKTOP_ONLY } from "./file-link"
import { getHostImagesBridge, readImportAnswer, readOpenAnswer, type HostImagesBridge } from "./host-images-bridge"
import { IMAGE_MAX_BYTES, IMAGE_TOO_LARGE_TEXT, isImageFile } from "./image-logic"

// Unit 35A (Q-A 14.4, 14.5, 14.6): a file that a person drops on the editor
// or pastes, in the desktop app.
// - An image file goes to the images folder of the sync folder and becomes
//   `![name](images/name.png)` (`packages/desktop/src/main/images/`).
// - Any other file becomes a link to the file where it is,
//   `[report.pdf](/full/path/report.pdf)`, with the file name as the text.
//   x-editor copies nothing. The person edits the text like any link text.
// A file that fails gives a message and inserts nothing for that file.
// Every way that a drop or a paste can end with nothing added has one
// message. The page shows it in the app alert (unit 35A fix).

export const NO_PATH_MESSAGE = "x-editor cannot read the path of this file, so it added no link."
// The drop lists "Files", but the list has no file.
export const NO_FILE_MESSAGE = "x-editor found no file in this drop. Nothing was inserted."
// The person opened another document while x-editor read the file.
export const DOCUMENT_CLOSED_MESSAGE = "The document closed before x-editor could add the dropped file. Nothing was inserted."
export const INSERT_FAILED_MESSAGE = "x-editor could not add the dropped file to this document. Nothing was inserted."

export interface DropPoint {
  x: number
  y: number
}

// The text of an image: the file name without its extension.
export function imageAltOf(name: string): string {
  const dot = name.lastIndexOf(".")
  return dot > 0 ? name.slice(0, dot) : name
}

// One new inline piece for the document.
export type Piece = { kind: "image"; src: string; alt: string } | { kind: "link"; href: string; text: string }

function nodesOf(view: EditorView, pieces: readonly Piece[]): ProseNode[] {
  const { schema } = view.state
  const image = schema.nodes["image"] as NodeType | undefined
  const link = schema.marks["link"]
  const nodes: ProseNode[] = []
  for (const piece of pieces) {
    if (piece.kind === "image") {
      if (image) nodes.push(image.create({ src: piece.src, alt: piece.alt, title: "", width: null }))
    } else if (link) {
      nodes.push(schema.text(piece.text, [link.create({ href: piece.href })]))
      // A plain space after the link, so the next typed text is not in it.
      nodes.push(schema.text(" "))
    }
  }
  return nodes
}

// Puts the pieces at `pos`, or after the block when `pos` is not in text.
function insertPieces(view: EditorView, pos: number, pieces: readonly Piece[]): void {
  const nodes = nodesOf(view, pieces)
  if (nodes.length === 0) return
  const { state } = view
  const size = state.doc.content.size
  const at = Math.max(0, Math.min(pos, size))
  const $pos = state.doc.resolve(at)
  const transaction = state.tr
  if ($pos.parent.inlineContent && !$pos.parent.type.spec.code) {
    transaction.insert(at, nodes)
  } else {
    const paragraph = state.schema.nodes["paragraph"]
    if (!paragraph) return
    transaction.insert($pos.depth > 0 ? $pos.after() : at, paragraph.create(null, nodes))
  }
  view.dispatch(transaction.scrollIntoView())
}

// Reads the files in order. Each file gives one piece or one message. No
// DOM and no editor here, so `tests/image-drop.test.ts` runs it under Node.
export async function collectDroppedPieces(
  files: readonly Pick<File, "name" | "type" | "size" | "arrayBuffer">[],
  notify: (message: string) => void,
  bridge: HostImagesBridge,
  pathOf: (file: Pick<File, "name" | "type" | "size" | "arrayBuffer">) => string = (file) => bridge.pathForFile(file as File),
): Promise<Piece[]> {
  const pieces: Piece[] = []
  for (const file of files) {
    if (isImageFile(file)) {
      if (file.size > IMAGE_MAX_BYTES) {
        notify(IMAGE_TOO_LARGE_TEXT)
        continue
      }
      let answer
      try {
        answer = readImportAnswer(await bridge.importImage(file.name, await file.arrayBuffer()))
      } catch {
        answer = readImportAnswer(null)
      }
      if (answer.ok) pieces.push({ kind: "image", src: answer.src, alt: imageAltOf(answer.name) })
      else notify(answer.message)
      continue
    }
    const path = pathOf(file)
    const href = path === "" ? null : fileLinkHref(path)
    if (href === null) {
      notify(NO_PATH_MESSAGE)
      continue
    }
    pieces.push({ kind: "link", href, text: file.name !== "" ? file.name : fileNameOfPath(path) })
  }
  return pieces
}

// The pieces go into the document together, so one undo step takes them out.
export async function handleDroppedFiles(
  view: EditorView,
  files: readonly File[],
  pos: number,
  notify: (message: string) => void,
  bridge: HostImagesBridge | undefined = getHostImagesBridge(),
): Promise<void> {
  if (!bridge) return
  if (files.length === 0) {
    notify(NO_FILE_MESSAGE)
    return
  }
  const pieces = await collectDroppedPieces(files, notify, bridge)
  if (pieces.length === 0) return
  // WHY a message: x-editor already saved a dropped image in the images
  // folder, so a silent stop would leave the person with no sign.
  if (view.isDestroyed) {
    notify(DOCUMENT_CLOSED_MESSAGE)
    return
  }
  try {
    insertPieces(view, pos, pieces)
  } catch {
    notify(INSERT_FAILED_MESSAGE)
  }
}

// The text position under a point, or the end of the selection.
export function dropPosition(view: EditorView, point: DropPoint | null): number {
  const hit = point ? view.posAtCoords({ left: point.x, top: point.y }) : null
  return hit ? hit.pos : view.state.selection.to
}

// Cmd+click (Ctrl+click) on a link to a dropped file. The desktop app opens
// the file in its default app after the checks of the main process. The web
// app and the iPad show a message, because the path is a path of another
// machine.
export async function openLinkedFile(path: string, notify: (message: string) => void, bridge: HostImagesBridge | undefined = getHostImagesBridge()): Promise<void> {
  if (!bridge) {
    notify(FILE_LINK_DESKTOP_ONLY)
    return
  }
  let answer
  try {
    answer = readOpenAnswer(await bridge.openFile(path))
  } catch {
    answer = readOpenAnswer(null)
  }
  if (!answer.ok) notify(answer.message)
}
