import { describe, expect, it, vi } from "vitest"
import type { EditorView } from "@milkdown/kit/prose/view"
import type { HostImagesBridge } from "../src/images/host-images-bridge"
import {
  DOCUMENT_CLOSED_MESSAGE,
  INSERT_FAILED_MESSAGE,
  NO_FILE_MESSAGE,
  NO_PATH_MESSAGE,
  collectDroppedPieces,
  handleDroppedFiles,
} from "../src/images/image-drop"
import { IMAGE_MAX_BYTES, IMAGE_TOO_LARGE_TEXT } from "../src/images/image-logic"

// Unit 35A fix: every drop or paste that cannot add a file gives one message
// for that file, and adds nothing. These tests run the rule under Node with a
// fake bridge, so they need no editor and no Electron.

const NO_FOLDER = "Link a sync folder in Settings before you drop or paste images."

interface FakeFile {
  name: string
  type: string
  size: number
  arrayBuffer: () => Promise<ArrayBuffer>
}

function fakeFile(name: string, type: string, size = 8): FakeFile {
  return { name, type, size, arrayBuffer: async () => new ArrayBuffer(size) }
}

function fakeBridge(overrides: Partial<HostImagesBridge> = {}): HostImagesBridge {
  return {
    importImage: vi.fn(async (name: string) => ({ ok: true, name, src: `images/${name}` })),
    useHub: vi.fn(async () => ({ ok: true })),
    syncNow: vi.fn(async () => ({ ok: true })),
    setShown: vi.fn(async () => ({ ok: true })),
    onToggleShown: () => () => undefined,
    pathForFile: vi.fn(() => ""),
    openFile: vi.fn(async () => ({ ok: true })),
    setPictureReferences: vi.fn(async () => true),
    documentFolder: vi.fn(async () => ""),
    onPictureChanged: () => () => undefined,
    ...overrides,
  }
}

function asFiles(files: readonly FakeFile[]): File[] {
  return files as unknown as File[]
}

describe("collectDroppedPieces", () => {
  it("adds an image piece, with the file name without its extension as the text", async () => {
    const notify = vi.fn()
    const pieces = await collectDroppedPieces([fakeFile("photo.png", "image/png")], notify, fakeBridge())
    expect(pieces).toEqual([{ kind: "image", src: "images/photo.png", alt: "photo" }])
    expect(notify).not.toHaveBeenCalled()
  })

  it("needs no path for an image: a file that a page made has bytes and no path", async () => {
    const notify = vi.fn()
    const pathOf = vi.fn(() => {
      throw new Error("the path of an image is never read")
    })
    const pieces = await collectDroppedPieces([fakeFile("from-page.png", "image/png")], notify, fakeBridge(), pathOf)
    expect(pieces).toHaveLength(1)
    expect(pathOf).not.toHaveBeenCalled()
  })

  it("shows the message of the desktop app when no folder is linked, and adds nothing", async () => {
    const notify = vi.fn()
    const bridge = fakeBridge({ importImage: vi.fn(async () => ({ ok: false, message: NO_FOLDER })) })
    const pieces = await collectDroppedPieces([fakeFile("photo.png", "image/png")], notify, bridge)
    expect(pieces).toEqual([])
    expect(notify.mock.calls).toEqual([[NO_FOLDER]])
  })

  it("shows one message when the import throws or answers nothing", async () => {
    const notify = vi.fn()
    const thrown = fakeBridge({ importImage: vi.fn(async () => Promise.reject(new Error("ipc"))) })
    const empty = fakeBridge({ importImage: vi.fn(async () => null) })
    expect(await collectDroppedPieces([fakeFile("a.png", "image/png")], notify, thrown)).toEqual([])
    expect(await collectDroppedPieces([fakeFile("b.png", "image/png")], notify, empty)).toEqual([])
    expect(notify.mock.calls).toEqual([["x-editor could not add the image."], ["x-editor could not add the image."]])
  })

  it("refuses an image over 20 MB with its message, before it reads the bytes", async () => {
    const notify = vi.fn()
    const bridge = fakeBridge()
    const big = fakeFile("big.png", "image/png", IMAGE_MAX_BYTES + 1)
    const arrayBuffer = vi.spyOn(big, "arrayBuffer")
    expect(await collectDroppedPieces([big], notify, bridge)).toEqual([])
    expect(notify.mock.calls).toEqual([[IMAGE_TOO_LARGE_TEXT]])
    expect(arrayBuffer).not.toHaveBeenCalled()
    expect(bridge.importImage).not.toHaveBeenCalled()
  })

  it("makes a link for a file that is not an image, and a message for one with no path", async () => {
    const notify = vi.fn()
    const bridge = fakeBridge({ pathForFile: vi.fn((file: File) => (file.name === "report.pdf" ? "/Users/me/Downloads/report.pdf" : "")) })
    const pieces = await collectDroppedPieces([fakeFile("report.pdf", "application/pdf"), fakeFile("from-web.pdf", "application/pdf")], notify, bridge)
    expect(pieces).toEqual([{ kind: "link", href: "/Users/me/Downloads/report.pdf", text: "report.pdf" }])
    expect(notify.mock.calls).toEqual([[NO_PATH_MESSAGE]])
  })

  it("gives one message for each file that fails, and keeps the files that work", async () => {
    const notify = vi.fn()
    const bridge = fakeBridge({
      importImage: vi.fn(async (name: string) => (name === "ok.png" ? { ok: true, name, src: `images/${name}` } : { ok: false, message: NO_FOLDER })),
    })
    const files = [fakeFile("bad-1.png", "image/png"), fakeFile("ok.png", "image/png"), fakeFile("bad-2.png", "image/png"), fakeFile("x.pdf", "application/pdf")]
    const pieces = await collectDroppedPieces(files, notify, bridge)
    expect(pieces).toEqual([{ kind: "image", src: "images/ok.png", alt: "ok" }])
    expect(notify.mock.calls).toEqual([[NO_FOLDER], [NO_FOLDER], [NO_PATH_MESSAGE]])
  })
})

describe("handleDroppedFiles", () => {
  const closedView = { isDestroyed: true } as unknown as EditorView
  const openView = { isDestroyed: false } as unknown as EditorView

  it("shows a message for a drop that lists no file", async () => {
    const notify = vi.fn()
    await handleDroppedFiles(openView, [], 0, notify, fakeBridge())
    expect(notify.mock.calls).toEqual([[NO_FILE_MESSAGE]])
  })

  it("does nothing in the web app, where there is no bridge", async () => {
    const notify = vi.fn()
    await handleDroppedFiles(openView, asFiles([fakeFile("a.png", "image/png")]), 0, notify, undefined)
    expect(notify).not.toHaveBeenCalled()
  })

  it("shows the message of the failure and no second message when every file fails", async () => {
    const notify = vi.fn()
    const bridge = fakeBridge({ importImage: vi.fn(async () => ({ ok: false, message: NO_FOLDER })) })
    await handleDroppedFiles(closedView, asFiles([fakeFile("a.png", "image/png")]), 0, notify, bridge)
    expect(notify.mock.calls).toEqual([[NO_FOLDER]])
  })

  it("shows a message when the document closed after the image was saved", async () => {
    const notify = vi.fn()
    await handleDroppedFiles(closedView, asFiles([fakeFile("a.png", "image/png")]), 0, notify, fakeBridge())
    expect(notify.mock.calls).toEqual([[DOCUMENT_CLOSED_MESSAGE]])
  })

  it("shows a message when the insert throws", async () => {
    const notify = vi.fn()
    const brokenView = {
      isDestroyed: false,
      get state(): never {
        throw new Error("no state")
      },
    } as unknown as EditorView
    await handleDroppedFiles(brokenView, asFiles([fakeFile("a.png", "image/png")]), 0, notify, fakeBridge())
    expect(notify.mock.calls).toEqual([[INSERT_FAILED_MESSAGE]])
  })
})
