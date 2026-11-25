import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { PENDING_PICTURE_URL, PictureContext, type PictureBridge } from "../src/images/picture-context"

// Unit 35C (Q-A 19.5): what the page knows about the pictures that its open
// documents show. Fake timers, a fake desktop bridge, and a fake hub list.

interface FakeBridge extends PictureBridge {
  sent: string[][]
  folders: Map<string, string | null>
  emit: (change: unknown) => void
  questions: string[]
}

function fakeBridge(): FakeBridge {
  let listener: (change: unknown) => void = () => undefined
  const bridge: FakeBridge = {
    sent: [],
    folders: new Map(),
    questions: [],
    emit: (change) => listener(change),
    setPictureReferences: (keys) => {
      bridge.sent.push([...keys])
      return Promise.resolve(true)
    },
    documentFolder: (id) => {
      bridge.questions.push(id)
      return Promise.resolve(bridge.folders.has(id) ? bridge.folders.get(id) : null)
    },
    onPictureChanged: (callback) => {
      listener = callback
      return () => {
        listener = () => undefined
      }
    },
  }
  return bridge
}

describe("PictureContext on the desktop app", () => {
  let bridge: FakeBridge
  let context: PictureContext

  beforeEach(() => {
    vi.useFakeTimers()
    bridge = fakeBridge()
    bridge.folders.set("doc-top", "")
    bridge.folders.set("doc-work", "Work")
    context = new PictureContext({
      bridge: () => bridge,
      hubOrigin: () => null,
      folderOfDocument: () => null,
      fetchList: () => Promise.resolve(null),
    })
  })

  afterEach(() => {
    context.dispose()
    vi.useRealTimers()
  })

  async function settle(ms = 150): Promise<void> {
    await vi.advanceTimersByTimeAsync(ms)
  }

  it("gives null for a path that is no picture path of this unit", () => {
    expect(context.display("https://example.com/a.png", "doc-top")).toBe(null)
    expect(context.display("images/photo.png", "doc-top")).toBe(null)
    expect(context.display("notes.pdf", "doc-top")).toBe(null)
  })

  it("shows a blank picture while the folder of the document is not known, then the address", async () => {
    expect(context.display("blog-figures/fig.png", "doc-top")).toBe(PENDING_PICTURE_URL)
    await settle(10)
    expect(bridge.questions).toEqual(["doc-top"])
    expect(context.display("blog-figures/fig.png", "doc-top")).toBe("x-editor-image://picture/blog-figures/fig.png")
  })

  it("resolves a path against the group folder that the desktop app gave", async () => {
    context.display("../blog-figures/fig (ink).png", "doc-work")
    await settle(10)
    expect(context.display("../blog-figures/fig (ink).png", "doc-work")).toBe("x-editor-image://picture/blog-figures/fig%20(ink).png")
    expect(context.display("fig.png", "doc-work")).toBe("x-editor-image://picture/Work/fig.png")
  })

  it("treats a document that the app does not know as a file at the top", async () => {
    context.display("a/fig.png", "doc-unknown")
    await settle(10)
    expect(context.display("a/fig.png", "doc-unknown")).toBe("x-editor-image://picture/a/fig.png")
  })

  it("gives a refused path an address that shows nothing, and tracks it not", async () => {
    context.display("../../fig.png", "doc-top")
    await settle(10)
    expect(context.display("../../fig.png", "doc-top")).toBe("x-editor-image://picture/refused")
    expect(context.display("/etc/fig.png", "doc-top")).toBe("x-editor-image://picture/refused")
    context.track("doc-top", "../../fig.png")
    await settle()
    expect(bridge.sent).toEqual([])
  })

  it("sends the union of the shown paths once, after a short wait", async () => {
    const releaseA = context.track("doc-top", "blog-figures/a.png")
    const releaseB = context.track("doc-work", "../blog-figures/b.png")
    const releaseSame = context.track("doc-work", "../blog-figures/a.png")
    await settle(60)
    expect(bridge.sent).toEqual([])
    await settle(100)
    expect(bridge.sent).toEqual([["blog-figures/a.png", "blog-figures/b.png"]])
    releaseA()
    releaseB()
    releaseSame()
    await settle()
    expect(bridge.sent[bridge.sent.length - 1]).toEqual([])
  })

  it("counts two views of one path and keeps the path until both are released", async () => {
    const first = context.track("doc-top", "blog-figures/a.png")
    const second = context.track("doc-top", "blog-figures/a.png")
    await settle()
    first()
    first()
    await settle()
    expect(bridge.sent).toEqual([["blog-figures/a.png"]])
    second()
    await settle()
    expect(bridge.sent).toEqual([["blog-figures/a.png"], []])
  })

  it("sends nothing for a path that is not a picture path and for an image of unit 35A", async () => {
    context.track("doc-top", "https://example.com/a.png")
    context.track("doc-top", "images/photo.png")
    await settle()
    expect(bridge.sent).toEqual([])
  })

  it("gives a changed file a new address, and tells the views", async () => {
    context.track("doc-top", "blog-figures/fig.png")
    await settle()
    const views = vi.fn()
    context.subscribe(views)
    const before = context.display("blog-figures/fig.png", "doc-top")
    expect(before).toBe("x-editor-image://picture/blog-figures/fig.png")
    bridge.emit({ key: "blog-figures/fig.png", version: "120-1732450000123" })
    expect(views).toHaveBeenCalledTimes(1)
    const after = context.display("blog-figures/fig.png", "doc-top")
    expect(after).toBe("x-editor-image://picture/blog-figures/fig.png?v=120-1732450000123")
    expect(after).not.toBe(before)
    bridge.emit({ key: "blog-figures/fig.png", version: "121-1732450002000" })
    expect(context.display("blog-figures/fig.png", "doc-top")).toBe("x-editor-image://picture/blog-figures/fig.png?v=121-1732450002000")
  })

  it("ignores a message that is not a change", async () => {
    context.track("doc-top", "blog-figures/fig.png")
    await settle()
    const views = vi.fn()
    context.subscribe(views)
    bridge.emit(null)
    bridge.emit({ key: 5, version: "1" })
    bridge.emit({ key: "a.png" })
    expect(views).not.toHaveBeenCalled()
  })

  it("forgets the version of a picture that no view shows", async () => {
    const release = context.track("doc-top", "blog-figures/fig.png")
    await settle()
    bridge.emit({ key: "blog-figures/fig.png", version: "1-2" })
    expect(context.display("blog-figures/fig.png", "doc-top")).toContain("?v=1-2")
    release()
    await settle()
    expect(context.display("blog-figures/fig.png", "doc-top")).toBe("x-editor-image://picture/blog-figures/fig.png")
  })

  it("asks for the folder again and gives the views a new address when the document moves", async () => {
    context.track("doc-top", "fig.png")
    await settle()
    expect(context.display("fig.png", "doc-top")).toBe("x-editor-image://picture/fig.png")
    const views = vi.fn()
    context.subscribe(views)
    bridge.folders.set("doc-top", "Work")
    await settle(5_100)
    expect(views).toHaveBeenCalled()
    expect(context.display("fig.png", "doc-top")).toBe("x-editor-image://picture/Work/fig.png")
    // The paths go to the app again with the new folder.
    expect(bridge.sent[bridge.sent.length - 1]).toEqual(["Work/fig.png"])
  })
})

describe("PictureContext in the web app and on the iPad", () => {
  let origin: string | null
  let folders: Map<string, string | null>
  let list: unknown
  let context: PictureContext

  beforeEach(() => {
    vi.useFakeTimers()
    origin = "https://hub.local:17018"
    folders = new Map([["doc-top", ""], ["doc-work", "Work"]])
    list = { pictures: [] }
    context = new PictureContext({
      bridge: () => undefined,
      hubOrigin: () => origin,
      folderOfDocument: (id) => folders.get(id) ?? null,
      fetchList: () => Promise.resolve(list),
    })
  })

  afterEach(() => {
    context.dispose()
    vi.useRealTimers()
  })

  it("loads a picture of a folder from the hub by its path inside the sync folder", () => {
    expect(context.display("blog-figures/fig (ink).png", "doc-top")).toBe("https://hub.local:17018/pictures/blog-figures/fig%20(ink).png")
    expect(context.display("../blog-figures/fig.png", "doc-work")).toBe("https://hub.local:17018/pictures/blog-figures/fig.png")
    expect(context.display("fig.png", "doc-work")).toBe("https://hub.local:17018/pictures/Work/fig.png")
  })

  it("gives a refused path an address that the hub answers with 404", () => {
    expect(context.display("../../fig.png", "doc-top")).toBe("https://hub.local:17018/pictures/refused")
  })

  it("leaves the path as it is when no hub is known", () => {
    origin = null
    expect(context.display("blog-figures/fig.png", "doc-top")).toBe("blog-figures/fig.png")
  })

  it("keeps the unit 35A path and a web address out of the picture rule", () => {
    expect(context.display("images/photo.png", "doc-top")).toBe(null)
    expect(context.display("https://example.com/a.png", "doc-top")).toBe(null)
  })

  it("shows a blank picture until the document list knows the folder, then gives the new address", async () => {
    folders.delete("doc-late")
    expect(context.display("fig.png", "doc-late")).toBe(PENDING_PICTURE_URL)
    context.track("doc-late", "fig.png")
    const views = vi.fn()
    context.subscribe(views)
    folders.set("doc-late", "Work")
    await vi.advanceTimersByTimeAsync(400)
    expect(views).toHaveBeenCalled()
    expect(context.display("fig.png", "doc-late")).toBe("https://hub.local:17018/pictures/Work/fig.png")
  })

  it("gives a changed hub copy a new address through the list", async () => {
    context.track("doc-top", "blog-figures/fig.png")
    list = { pictures: [{ path: "blog-figures/fig.png", sha256: "a".repeat(64), bytes: 10 }] }
    const views = vi.fn()
    context.subscribe(views)
    await vi.advanceTimersByTimeAsync(150)
    expect(views).toHaveBeenCalledTimes(1)
    expect(context.display("blog-figures/fig.png", "doc-top")).toBe(`https://hub.local:17018/pictures/blog-figures/fig.png?v=${"a".repeat(12)}`)
    // The same list again changes nothing.
    await vi.advanceTimersByTimeAsync(5_100)
    expect(views).toHaveBeenCalledTimes(1)
    list = { pictures: [{ path: "blog-figures/fig.png", sha256: "b".repeat(64), bytes: 11 }] }
    await vi.advanceTimersByTimeAsync(5_100)
    expect(views).toHaveBeenCalledTimes(2)
    expect(context.display("blog-figures/fig.png", "doc-top")).toContain(`?v=${"b".repeat(12)}`)
  })

  it("does not read the hub list when no view shows a picture path", async () => {
    const fetchList = vi.fn(() => Promise.resolve({ pictures: [] }))
    const quiet = new PictureContext({ bridge: () => undefined, hubOrigin: () => origin, folderOfDocument: () => "", fetchList })
    quiet.track("doc-top", "https://example.com/a.png")
    await vi.advanceTimersByTimeAsync(6_000)
    expect(fetchList).not.toHaveBeenCalled()
    quiet.dispose()
  })

  it("keeps working when the hub list fails", async () => {
    const failing = new PictureContext({
      bridge: () => undefined,
      hubOrigin: () => origin,
      folderOfDocument: () => "",
      fetchList: () => Promise.reject(new Error("offline")),
    })
    failing.track("doc-top", "a/fig.png")
    await vi.advanceTimersByTimeAsync(6_000)
    expect(failing.display("a/fig.png", "doc-top")).toBe("https://hub.local:17018/pictures/a/fig.png")
    failing.dispose()
  })
})
