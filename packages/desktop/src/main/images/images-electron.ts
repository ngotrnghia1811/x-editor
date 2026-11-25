import { realpath, stat } from "node:fs/promises"
import { app, Menu, protocol, shell, type BrowserWindow } from "electron"
import { describeError, IMAGE_BYTE_LIMIT, imageMimeOf } from "@x-editor/hub"
import {
  IPC_FILE_LINK_OPEN,
  IPC_IMAGES_IMPORT,
  IPC_IMAGES_SET_SHOWN,
  IPC_IMAGES_SYNC_NOW,
  IPC_IMAGES_USE_HUB,
  IPC_PICTURES_CHANGED,
  IPC_PICTURES_DOCUMENT_FOLDER,
  IPC_PICTURES_SET_REFERENCES,
} from "../../shared/ipc-channels"
import { SHOW_IMAGES_MENU_ITEM_ID } from "../app-menu"
import { placeholderSvg, schemeResponseHeaders } from "../drive-files/drive-file-scheme"
import { isDocumentId } from "../folder-link/folder-link-messages"
import type { FolderLink } from "../folder-link/folder-link-electron"
import { handleTrusted } from "../trusted-ipc"
import {
  FILE_NOT_ON_MACHINE_MESSAGE,
  openRefusalFromDisk,
  openRefusalFromText,
} from "./file-link-rules"
import { hubImagesOrigin } from "./hub-images"
import { ImageSync, IMAGE_TOO_LARGE_MESSAGE, type ImportAnswer } from "./image-sync"
import { IMAGE_SCHEME, imageNameFromSchemeUrl, isPictureSchemeUrl, pictureKeyFromSchemeUrl } from "./image-scheme"
import { LocalImages } from "./local-images"
import { readPicture } from "./picture-files"
import { readPictureReferences } from "./picture-rules"
import { PictureSync } from "./picture-sync"
import { PictureRecords, pictureRecordsPath } from "./picture-store"

// Unit 35A (Q-A 14.4, 14.5, 16.4): the Electron side of the dropped images
// and of the links to dropped files. The rules sit in `./image-sync.ts`,
// `./local-images.ts`, `./hub-images.ts`, and `./file-link-rules.ts`, which
// run under plain Node in the unit tests.
//
// The page can ask for these things, each through a trusted channel (the top
// frame of the main window on the app page only). Unit 35C adds the two
// `pictures:` channels at the end of the list:
// - `images:import`: the name and the bytes of a dropped image. The main
//   process picks the final name, writes the file, and sends the hub copy.
// - `images:use-hub`: the address of the hub. The main process syncs the
//   images with it now and every 10 seconds.
// - `images:sync-now`: one pass of that sync, for a test and for a page
//   that just opened a document.
// - `images:set-shown`: the state of the View menu item "Show images".
// - `file-link:open`: a path of a link, opened in the default app after the
//   checks of `./file-link-rules.ts`.
// - `pictures:set-references`: the paths of the pictures that the open
//   documents show from the folders of the sync folder. `./picture-sync.ts`
//   keeps them in step with the hub and tells the page when a file changes
//   (`pictures:changed`).
// - `pictures:document-folder`: the folder of the .md file of a document,
//   so the page can resolve a relative picture path.
//
// The test switch: `X_EDITOR_TEST_OPEN_STUB=1` makes "open in the default
// app" record the path in `globalThis.__xEditorOpenedPaths` and open
// nothing, so a check never starts a real app.

const REFUSED = "The images answer the x-editor page only."
const POLL_MS = 10_000
const PICTURE_LOCAL_POLL_MS = 1_000
const PICTURE_HUB_POLL_MS = 5_000
const MAX_NAME_LENGTH = 512
const OPEN_STUB = process.env["X_EDITOR_TEST_OPEN_STUB"] === "1"

interface TestHooks {
  __xEditorOpenedPaths?: string[]
}

function toBuffer(value: unknown): Buffer | null {
  if (value instanceof ArrayBuffer) return Buffer.from(value)
  if (ArrayBuffer.isView(value)) return Buffer.from(value.buffer, value.byteOffset, value.byteLength)
  return null
}

export interface ImagesHandle {
  // The sync pass, for a test.
  syncNow(): Promise<unknown>
}

export type PictureFolderHost = Pick<FolderLink, "documentFolder" | "setExtraSkipped" | "refreshStatus">

export function startImages(getWindow: () => BrowserWindow | null, rootOf: () => string | null, folder: PictureFolderHost): ImagesHandle {
  const local = new LocalImages(rootOf)
  const sync = new ImageSync(local, (message) => console.warn(`[desktop] ${message}`))
  // Unit 35C: the pictures of the open documents, from any folder of the
  // sync folder. See `./picture-sync.ts`.
  const pictures = new PictureSync({
    rootOf,
    records: new PictureRecords(pictureRecordsPath(app.getPath("userData"))),
    onVersion: (key, version) => {
      const window = getWindow()
      if (window && !window.isDestroyed()) window.webContents.send(IPC_PICTURES_CHANGED, { key, version })
    },
    onSkipsChanged: () => folder.refreshStatus(),
    log: (message) => console.warn(`[desktop] ${message}`),
  })
  folder.setExtraSkipped(() => pictures.skips())

  async function pictureAnswer(key: string): Promise<Response> {
    const root = rootOf()
    if (root === null) return svgAnswer("Link a sync folder in Settings to show this picture.")
    let read = await readPicture(root, key)
    // WHY: another Mac made the picture, and the sync pass has not copied it
    // yet. One read from the hub closes the gap.
    if (read.kind === "missing" && (await pictures.fetchMissing(key))) read = await readPicture(root, key)
    if (read.kind === "ok") {
      return new Response(new Uint8Array(read.file.bytes), { status: 200, headers: schemeResponseHeaders(imageMimeOf(key) ?? read.file.type) })
    }
    if (read.kind === "too-large") return svgAnswer(`The picture ${key} is larger than 20 MB.`)
    if (read.kind === "not-image") return svgAnswer(`The file ${key} is not a picture that x-editor can show.`)
    return svgAnswer(`The picture ${key} is not on this Mac.`)
  }

  protocol.handle(IMAGE_SCHEME, async (request) => {
    if (isPictureSchemeUrl(request.url)) {
      const key = pictureKeyFromSchemeUrl(request.url)
      return key === null ? svgAnswer("This picture path is not valid.") : pictureAnswer(key)
    }
    const name = imageNameFromSchemeUrl(request.url)
    if (name === null) return svgAnswer("This image address is not valid.")
    let image = await local.read(name)
    // WHY: another Mac made the image, and the sync pass has not copied it
    // yet. One read from the hub closes the gap.
    if (image === null && (await sync.fetchOne(name))) image = await local.read(name)
    if (image === null) return svgAnswer(`The image ${name} is not on this Mac.`)
    return new Response(new Uint8Array(image.bytes), { status: 200, headers: schemeResponseHeaders(imageMimeOf(name) ?? image.type) })
  })

  handleTrusted(IPC_IMAGES_IMPORT, getWindow, REFUSED, async (_event, rawName: unknown, rawBytes: unknown): Promise<ImportAnswer> => {
    const bytes = toBuffer(rawBytes)
    if (typeof rawName !== "string" || rawName.length > MAX_NAME_LENGTH || bytes === null) {
      return { ok: false, message: "x-editor could not read the dropped image." }
    }
    if (bytes.length > IMAGE_BYTE_LIMIT) return { ok: false, message: IMAGE_TOO_LARGE_MESSAGE }
    return sync.importBytes(rawName, bytes)
  })

  handleTrusted(IPC_IMAGES_USE_HUB, getWindow, REFUSED, (_event, hubUrl: unknown): void => {
    const origin = hubUrl === null ? null : hubImagesOrigin(hubUrl)
    sync.setHubOrigin(origin)
    pictures.setHubOrigin(origin)
    void sync.reconcile().catch(logPassFailure)
    void pictures.hubPass().catch(logPassFailure)
  })

  // Unit 35C: the page sends the paths of the pictures that it shows. The
  // answer comes after one pass over them.
  // Unit 35D: the answer is the list of the paths that have a file on this
  // Mac, or null for a list that is not valid. The page shows the first path
  // that has a file.
  handleTrusted(IPC_PICTURES_SET_REFERENCES, getWindow, REFUSED, async (_event, keys: unknown): Promise<string[] | null> => {
    const read = readPictureReferences(keys)
    if (read === null) return null
    return pictures.setReferences(read)
  })

  // Unit 35C: where the .md file of a document sits. The page resolves a
  // picture path from that folder.
  handleTrusted(IPC_PICTURES_DOCUMENT_FOLDER, getWindow, REFUSED, (_event, documentId: unknown): string | null => {
    return isDocumentId(documentId) ? folder.documentFolder(documentId) : null
  })

  handleTrusted(IPC_IMAGES_SYNC_NOW, getWindow, REFUSED, (): Promise<unknown> => sync.reconcile())

  handleTrusted(IPC_IMAGES_SET_SHOWN, getWindow, REFUSED, (_event, shown: unknown): void => {
    const item = Menu.getApplicationMenu()?.getMenuItemById(SHOW_IMAGES_MENU_ITEM_ID)
    if (item && typeof shown === "boolean") item.checked = shown
  })

  handleTrusted(IPC_FILE_LINK_OPEN, getWindow, REFUSED, async (_event, filePath: unknown): Promise<{ ok: true } | { ok: false; message: string }> => {
    const fromText = openRefusalFromText(filePath)
    if (fromText !== null || typeof filePath !== "string") return { ok: false, message: fromText ?? "" }
    let realPath: string
    try {
      realPath = await realpath(filePath)
    } catch {
      return { ok: false, message: FILE_NOT_ON_MACHINE_MESSAGE }
    }
    let facts
    try {
      const info = await stat(realPath)
      facts = { isFile: info.isFile(), isDirectory: info.isDirectory(), mode: info.mode }
    } catch {
      return { ok: false, message: FILE_NOT_ON_MACHINE_MESSAGE }
    }
    // WHY the real path again: a link named "a.pdf" can point at a program.
    const fromDisk = openRefusalFromDisk(realPath, facts)
    if (fromDisk !== null) return { ok: false, message: fromDisk }
    if (OPEN_STUB) {
      const hooks = globalThis as TestHooks
      hooks.__xEditorOpenedPaths = [...(hooks.__xEditorOpenedPaths ?? []), realPath]
      return { ok: true }
    }
    const failure = await shell.openPath(realPath)
    return failure === "" ? { ok: true } : { ok: false, message: "x-editor could not open this file." }
  })

  const timer = setInterval(() => {
    void sync.reconcile().catch(logPassFailure)
  }, POLL_MS)
  timer.unref()
  // Unit 35C: a pass over the local files each second, so a changed picture
  // shows within about 2 seconds, and a pass with the hub list every 5.
  const localTimer = setInterval(() => {
    void pictures.localPass().catch(logPassFailure)
  }, PICTURE_LOCAL_POLL_MS)
  const hubTimer = setInterval(() => {
    void pictures.hubPass().catch(logPassFailure)
  }, PICTURE_HUB_POLL_MS)
  localTimer.unref()
  hubTimer.unref()
  app.once("will-quit", () => {
    clearInterval(timer)
    clearInterval(localTimer)
    clearInterval(hubTimer)
  })
  return { syncNow: () => sync.reconcile() }
}

function logPassFailure(error: unknown): void {
  console.warn(`[desktop] an image sync pass failed: ${describeError(error)}`)
}

function svgAnswer(text: string): Response {
  return new Response(placeholderSvg(text), { status: 200, headers: schemeResponseHeaders("image/svg+xml") })
}
