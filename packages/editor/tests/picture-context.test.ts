import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { PENDING_PICTURE_URL, PictureContext, type PictureBridge } from "../src/images/picture-context"

// Unit 35C (Q-A 19.5): what the page knows about the pictures that its open
// documents show. Fake timers, a fake desktop bridge, and a fake hub list.

// Unit 35D: the app answers a set-references call with the keys that have a
// file on this Mac. `present` null means every key has a file, except an ink
// copy (unit 38K: a picture has no ink copy until a test says so). `answer` can
// replace the whole answer, for example with a rejection or with `true`.
interface FakeBridge extends PictureBridge {
  sent: string[][]
  folders: Map<string, string | null>
  emit: (change: unknown) => void
  questions: string[]
  present: Set<string> | null
  answer: ((keys: string[]) => Promise<unknown>) | null
}

function fakeBridge(): FakeBridge {
  let listener: (change: unknown) => void = () => undefined
  const bridge: FakeBridge = {
    sent: [],
    folders: new Map(),
    questions: [],
    present: null,
    answer: null,
    emit: (change) => listener(change),
    setPictureReferences: (keys) => {
      bridge.sent.push([...keys])
      if (bridge.answer !== null) return bridge.answer(keys)
      return Promise.resolve(
        bridge.present === null ? keys.filter((key) => !key.endsWith(" (ink).png")) : keys.filter((key) => bridge.present?.has(key) === true),
      )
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
    context.track("doc-work", "fig.png")
    await settle()
    expect(context.display("../blog-figures/fig (ink).png", "doc-work")).toBe("x-editor-image://picture/blog-figures/fig%20(ink).png")
    // Both paths of fig.png have a file, so the path next to the document wins.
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
    // Unit 38K: each png key brings its ink copy key.
    expect(bridge.sent).toEqual([["blog-figures/a (ink).png", "blog-figures/a.png", "blog-figures/b (ink).png", "blog-figures/b.png"]])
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
    expect(bridge.sent).toEqual([["blog-figures/a (ink).png", "blog-figures/a.png"]])
    second()
    await settle()
    expect(bridge.sent).toEqual([["blog-figures/a (ink).png", "blog-figures/a.png"], []])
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
    // The paths go to the app again with the new folder, both candidates.
    expect(bridge.sent[bridge.sent.length - 1]).toEqual(["Work/fig (ink).png", "Work/fig.png", "fig (ink).png", "fig.png"])
  })

  // Unit 35D (Q-A 22.2): the root fallback.
  describe("root fallback", () => {
    const TOP = "blog-figures/f.png"
    const NEAR = "Work/blog-figures/f.png"
    const NEAR_URL = "x-editor-image://picture/Work/blog-figures/f.png"
    const TOP_URL = "x-editor-image://picture/blog-figures/f.png"

    it("sends both paths of a picture in a group folder, the one next to the document first", async () => {
      context.track("doc-work", TOP)
      await settle()
      expect(bridge.sent).toEqual([["Work/blog-figures/f (ink).png", NEAR, "blog-figures/f (ink).png", TOP]])
    })

    it("sends one path for a document at the top and for a path that goes up from the group", async () => {
      context.track("doc-top", TOP)
      context.track("doc-work", "../blog-figures/g.png")
      await settle()
      expect(bridge.sent).toEqual([["blog-figures/f (ink).png", "blog-figures/f.png", "blog-figures/g (ink).png", "blog-figures/g.png"]])
    })

    it("shows a blank picture until the app tells which file exists", async () => {
      bridge.present = new Set([TOP])
      expect(context.display(TOP, "doc-work")).toBe(PENDING_PICTURE_URL)
      context.track("doc-work", TOP)
      await settle(10)
      // The folder is known, the answer of the app is not.
      expect(context.display(TOP, "doc-work")).toBe(PENDING_PICTURE_URL)
      await settle()
      expect(context.display(TOP, "doc-work")).toBe(TOP_URL)
    })

    it("shows the top file when only the top file exists", async () => {
      bridge.present = new Set([TOP])
      context.track("doc-work", TOP)
      await settle()
      expect(context.display(TOP, "doc-work")).toBe(TOP_URL)
    })

    it("shows the file next to the document when both files exist", async () => {
      bridge.present = new Set([TOP, NEAR])
      context.track("doc-work", TOP)
      await settle()
      expect(context.display(TOP, "doc-work")).toBe(NEAR_URL)
    })

    it("shows the path next to the document when no file exists, so the placeholder names it", async () => {
      bridge.present = new Set()
      context.track("doc-work", TOP)
      await settle()
      expect(context.display(TOP, "doc-work")).toBe(NEAR_URL)
    })

    // Unit 36B (Q-A 24.6): the key of the file that the image menu acts on.
    it("gives the key of the file that shows, for the image menu", async () => {
      bridge.present = new Set([TOP])
      context.track("doc-work", TOP)
      await settle()
      expect(context.keyFor(TOP, "doc-work")).toBe(TOP)
    })

    it("gives the key next to the document when both files exist, and when none exists", async () => {
      bridge.present = new Set([TOP, NEAR])
      context.track("doc-work", TOP)
      await settle()
      expect(context.keyFor(TOP, "doc-work")).toBe(NEAR)
      bridge.present = new Set()
      context.track("doc-work", "blog-figures/h.png")
      await settle()
      expect(context.keyFor("blog-figures/h.png", "doc-work")).toBe("Work/blog-figures/h.png")
    })

    it("gives null for a web address, a refused path, and a path with no key", () => {
      expect(context.keyFor("https://example.com/a.png", "doc-top")).toBeNull()
      expect(context.keyFor("../../a.png", "doc-top")).toBeNull()
      expect(context.keyFor("notes.pdf", "doc-top")).toBeNull()
    })

    it("gives the images key for a dropped image", () => {
      expect(context.keyFor("images/photo.png", "doc-top")).toBe("images/photo.png")
      expect(context.keyFor("images/photo%20one%20%28crop%29.png", "doc-top")).toBe("images/photo one (crop).png")
    })

    it("gives the file next to the document the win when it appears later", async () => {
      bridge.present = new Set([TOP])
      context.track("doc-work", TOP)
      await settle()
      const views = vi.fn()
      context.subscribe(views)
      expect(context.display(TOP, "doc-work")).toBe(TOP_URL)
      bridge.emit({ key: NEAR, version: "10-1732450000123" })
      expect(views).toHaveBeenCalledTimes(1)
      expect(context.display(TOP, "doc-work")).toBe(`${NEAR_URL}?v=10-1732450000123`)
      // The file goes away again, the top file shows again.
      bridge.emit({ key: NEAR, version: "" })
      expect(context.display(TOP, "doc-work")).toBe(TOP_URL)
    })

    it("shows the path next to the document when the app answers with something else or fails", async () => {
      bridge.answer = () => Promise.resolve(true)
      context.track("doc-work", TOP)
      await settle()
      expect(context.display(TOP, "doc-work")).toBe(NEAR_URL)
      bridge.answer = () => Promise.reject(new Error("closed"))
      bridge.folders.set("doc-work2", "Work")
      context.track("doc-work2", "blog-figures/h.png")
      await settle()
      expect(context.display("blog-figures/h.png", "doc-work2")).toBe("x-editor-image://picture/Work/blog-figures/h.png")
    })

    it("ignores the answer for a path that no view shows any more", async () => {
      let finish: (value: unknown) => void = () => undefined
      bridge.answer = () => new Promise((resolve) => { finish = resolve })
      const release = context.track("doc-work", TOP)
      await settle()
      release()
      await settle()
      finish([TOP])
      await settle()
      bridge.answer = null
      context.track("doc-work", TOP)
      bridge.present = new Set([TOP])
      expect(context.display(TOP, "doc-work")).toBe(PENDING_PICTURE_URL)
    })

    it("moves a picture from the top to a group, and back, with no new text", async () => {
      bridge.present = new Set([TOP])
      context.track("doc-top", TOP)
      await settle()
      expect(context.display(TOP, "doc-top")).toBe(TOP_URL)
      bridge.folders.set("doc-top", "Work")
      await settle(5_100)
      expect(context.display(TOP, "doc-top")).toBe(TOP_URL)
      bridge.folders.set("doc-top", "")
      await settle(5_100)
      expect(context.display(TOP, "doc-top")).toBe(TOP_URL)
      expect(bridge.sent[bridge.sent.length - 1]).toEqual(["blog-figures/f (ink).png", TOP])
    })

    it("never lets a path that goes above the sync folder fall back", async () => {
      context.track("doc-work", "../../f.png")
      context.track("doc-top", "../f.png")
      await settle()
      expect(bridge.sent).toEqual([])
      expect(context.display("../../f.png", "doc-work")).toBe("x-editor-image://picture/refused")
    })
  })

  // Unit 38K (Q-A 19.5, 19.6, 41.4): the ink copy of x-pdf shows in place of
  // the original. The text of the document never changes.
  describe("ink copy", () => {
    const ORIGINAL = "blog-figures/fig.png"
    const INK = "blog-figures/fig (ink).png"
    const ORIGINAL_URL = "x-editor-image://picture/blog-figures/fig.png"
    const INK_URL = "x-editor-image://picture/blog-figures/fig%20(ink).png"

    it("asks the app for the copy of each png and for no copy of another type", async () => {
      context.track("doc-top", ORIGINAL)
      context.track("doc-top", "blog-figures/photo.jpg")
      context.track("doc-top", INK)
      await settle()
      expect(bridge.sent).toEqual([[INK, ORIGINAL, "blog-figures/photo.jpg"]])
    })

    it("shows the original while no copy exists", async () => {
      bridge.present = new Set([ORIGINAL])
      context.track("doc-top", ORIGINAL)
      await settle()
      expect(context.display(ORIGINAL, "doc-top")).toBe(ORIGINAL_URL)
      expect(context.keyFor(ORIGINAL, "doc-top")).toBe(ORIGINAL)
    })

    it("shows the copy when it exists, with the path of the document as it was", async () => {
      bridge.present = new Set([ORIGINAL, INK])
      context.track("doc-top", ORIGINAL)
      await settle()
      expect(context.display(ORIGINAL, "doc-top")).toBe(INK_URL)
      expect(context.keyFor(ORIGINAL, "doc-top")).toBe(INK)
    })

    it("shows the copy even when the original is gone", async () => {
      bridge.present = new Set([INK])
      context.track("doc-top", ORIGINAL)
      await settle()
      expect(context.display(ORIGINAL, "doc-top")).toBe(INK_URL)
    })

    it("shows the original while the app has not told about the copy yet", async () => {
      let finish: (value: unknown) => void = () => undefined
      bridge.answer = () => new Promise((resolve) => { finish = resolve })
      context.track("doc-top", ORIGINAL)
      await settle()
      expect(context.display(ORIGINAL, "doc-top")).toBe(ORIGINAL_URL)
      const views = vi.fn()
      context.subscribe(views)
      finish([ORIGINAL, INK])
      await settle()
      expect(views).toHaveBeenCalled()
      expect(context.display(ORIGINAL, "doc-top")).toBe(INK_URL)
    })

    it("switches to the copy when it appears, and back to the original when it goes", async () => {
      bridge.present = new Set([ORIGINAL])
      context.track("doc-top", ORIGINAL)
      await settle()
      const views = vi.fn()
      context.subscribe(views)
      bridge.emit({ key: INK, version: "30-1732450000123" })
      expect(views).toHaveBeenCalledTimes(1)
      // No original version yet: the part before the "_" is empty.
      expect(context.display(ORIGINAL, "doc-top")).toBe(`${INK_URL}?v=_30-1732450000123`)
      bridge.emit({ key: INK, version: "" })
      expect(context.display(ORIGINAL, "doc-top")).toBe(ORIGINAL_URL)
    })

    it("gives a new address when the copy changes and when the original changes (Q-A 41.4)", async () => {
      bridge.present = new Set([ORIGINAL, INK])
      context.track("doc-top", ORIGINAL)
      await settle()
      bridge.emit({ key: ORIGINAL, version: "10-1000" })
      bridge.emit({ key: INK, version: "20-2000" })
      const first = context.display(ORIGINAL, "doc-top")
      expect(first).toBe(`${INK_URL}?v=10-1000_20-2000`)
      bridge.emit({ key: INK, version: "21-3000" })
      const afterCopy = context.display(ORIGINAL, "doc-top")
      expect(afterCopy).toBe(`${INK_URL}?v=10-1000_21-3000`)
      bridge.emit({ key: ORIGINAL, version: "11-4000" })
      const afterOriginal = context.display(ORIGINAL, "doc-top")
      expect(afterOriginal).toBe(`${INK_URL}?v=11-4000_21-3000`)
      expect(new Set([first, afterCopy, afterOriginal]).size).toBe(3)
    })

    it("shows a path that names the copy as itself, with no second copy", async () => {
      bridge.present = new Set([INK])
      context.track("doc-top", INK)
      await settle()
      expect(bridge.sent).toEqual([[INK]])
      expect(context.display(INK, "doc-top")).toBe(INK_URL)
      expect(context.keyFor(INK, "doc-top")).toBe(INK)
      bridge.emit({ key: INK, version: "5-6" })
      expect(context.display(INK, "doc-top")).toBe(`${INK_URL}?v=5-6`)
    })

    it("shows the copy next to the document in a group", async () => {
      bridge.present = new Set(["Work/blog-figures/fig.png", "Work/blog-figures/fig (ink).png", "blog-figures/fig.png"])
      context.track("doc-work", ORIGINAL)
      await settle()
      expect(context.display(ORIGINAL, "doc-work")).toBe("x-editor-image://picture/Work/blog-figures/fig%20(ink).png")
    })

    it("shows the copy of the top picture for a document in a group (root fallback)", async () => {
      bridge.present = new Set([ORIGINAL, INK])
      context.track("doc-work", ORIGINAL)
      await settle()
      expect(context.display(ORIGINAL, "doc-work")).toBe(INK_URL)
    })

    it("does not let the copy of the top picture win over a picture next to the document", async () => {
      bridge.present = new Set(["Work/blog-figures/fig.png", ORIGINAL, INK])
      context.track("doc-work", ORIGINAL)
      await settle()
      expect(context.display(ORIGINAL, "doc-work")).toBe("x-editor-image://picture/Work/blog-figures/fig.png")
    })

    it("forgets the copy of a picture that no view shows", async () => {
      bridge.present = new Set([ORIGINAL, INK])
      const release = context.track("doc-top", ORIGINAL)
      await settle()
      bridge.emit({ key: INK, version: "1-1" })
      expect(context.display(ORIGINAL, "doc-top")).toContain("?v=")
      release()
      await settle()
      context.track("doc-top", ORIGINAL)
      expect(context.display(ORIGINAL, "doc-top")).toBe(ORIGINAL_URL)
    })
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

  it("loads a picture of a folder from the hub by its path inside the sync folder", async () => {
    list = { pictures: [{ path: "Work/fig.png", sha256: "a".repeat(64), bytes: 10 }] }
    context.track("doc-work", "fig.png")
    await vi.advanceTimersByTimeAsync(150)
    expect(context.display("blog-figures/fig (ink).png", "doc-top")).toBe("https://hub.local:17018/pictures/blog-figures/fig%20(ink).png")
    expect(context.display("../blog-figures/fig.png", "doc-work")).toBe("https://hub.local:17018/pictures/blog-figures/fig.png")
    expect(context.display("fig.png", "doc-work")).toBe(`https://hub.local:17018/pictures/Work/fig.png?v=${"a".repeat(12)}`)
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
    list = { pictures: [{ path: "Work/fig.png", sha256: "a".repeat(64), bytes: 10 }] }
    expect(context.display("fig.png", "doc-late")).toBe(PENDING_PICTURE_URL)
    context.track("doc-late", "fig.png")
    const views = vi.fn()
    context.subscribe(views)
    folders.set("doc-late", "Work")
    await vi.advanceTimersByTimeAsync(400)
    expect(views).toHaveBeenCalled()
    expect(context.display("fig.png", "doc-late")).toBe(`https://hub.local:17018/pictures/Work/fig.png?v=${"a".repeat(12)}`)
  })

  // Unit 35D (Q-A 22.2): the root fallback. The hub list tells which file exists.
  describe("root fallback", () => {
    const TOP = "blog-figures/f.png"
    const NEAR = "Work/blog-figures/f.png"
    const hub = "https://hub.local:17018/pictures/"
    const entry = (path: string, letter: string) => ({ path, sha256: letter.repeat(64), bytes: 10 })

    it("shows the top file of the hub for a document in a group, within one poll", async () => {
      list = { pictures: [entry(TOP, "a")] }
      expect(context.display(TOP, "doc-work")).toBe(PENDING_PICTURE_URL)
      context.track("doc-work", TOP)
      const views = vi.fn()
      context.subscribe(views)
      await vi.advanceTimersByTimeAsync(150)
      expect(views).toHaveBeenCalledTimes(1)
      expect(context.display(TOP, "doc-work")).toBe(`${hub}blog-figures/f.png?v=${"a".repeat(12)}`)
    })

    it("gives the file next to the document the win when the hub has both", async () => {
      list = { pictures: [entry(TOP, "a"), entry(NEAR, "b")] }
      context.track("doc-work", TOP)
      await vi.advanceTimersByTimeAsync(150)
      expect(context.display(TOP, "doc-work")).toBe(`${hub}Work/blog-figures/f.png?v=${"b".repeat(12)}`)
    })

    it("gives the file next to the document the win when it appears later", async () => {
      list = { pictures: [entry(TOP, "a")] }
      context.track("doc-work", TOP)
      await vi.advanceTimersByTimeAsync(150)
      const views = vi.fn()
      context.subscribe(views)
      list = { pictures: [entry(TOP, "a"), entry(NEAR, "b")] }
      await vi.advanceTimersByTimeAsync(5_100)
      expect(views).toHaveBeenCalledTimes(1)
      expect(context.display(TOP, "doc-work")).toBe(`${hub}Work/blog-figures/f.png?v=${"b".repeat(12)}`)
      // The file next to the document goes away, the top file shows again.
      list = { pictures: [entry(TOP, "a")] }
      await vi.advanceTimersByTimeAsync(5_100)
      expect(context.display(TOP, "doc-work")).toBe(`${hub}blog-figures/f.png?v=${"a".repeat(12)}`)
    })

    it("shows the path next to the document when the hub has neither file", async () => {
      context.track("doc-work", TOP)
      await vi.advanceTimersByTimeAsync(150)
      expect(context.display(TOP, "doc-work")).toBe(`${hub}Work/blog-figures/f.png`)
    })

    it("shows the path next to the document when the hub list fails", async () => {
      const failing = new PictureContext({
        bridge: () => undefined,
        hubOrigin: () => origin,
        folderOfDocument: (id) => folders.get(id) ?? null,
        fetchList: () => Promise.reject(new Error("offline")),
      })
      failing.track("doc-work", TOP)
      await vi.advanceTimersByTimeAsync(150)
      expect(failing.display(TOP, "doc-work")).toBe(`${hub}Work/blog-figures/f.png`)
      failing.dispose()
    })

    it("follows a document that moves from a group to the top, with the same picture", async () => {
      list = { pictures: [entry(TOP, "a")] }
      context.track("doc-work", TOP)
      await vi.advanceTimersByTimeAsync(150)
      expect(context.display(TOP, "doc-work")).toContain("/pictures/blog-figures/f.png")
      folders.set("doc-work", "")
      await vi.advanceTimersByTimeAsync(400)
      expect(context.display(TOP, "doc-work")).toBe(`${hub}blog-figures/f.png?v=${"a".repeat(12)}`)
    })

    it("keeps a path that goes above the sync folder refused", async () => {
      context.track("doc-work", "../../f.png")
      await vi.advanceTimersByTimeAsync(150)
      expect(context.display("../../f.png", "doc-work")).toBe(`${hub}refused`)
    })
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

  // Unit 38K (Q-A 41.4): the ink copy shows in place of the original. The hub
  // list tells which files exist, and the poll of 5 s finds a new copy.
  describe("ink copy", () => {
    const hub = "https://hub.local:17018/pictures/"
    const ORIGINAL = "blog-figures/fig.png"
    const INK = "blog-figures/fig (ink).png"
    const entry = (path: string, letter: string) => ({ path, sha256: letter.repeat(64), bytes: 10 })
    const short = (letter: string) => letter.repeat(12)

    it("shows the copy from the hub, with a version of both files", async () => {
      list = { pictures: [entry(ORIGINAL, "a"), entry(INK, "b")] }
      context.track("doc-top", ORIGINAL)
      await vi.advanceTimersByTimeAsync(150)
      expect(context.display(ORIGINAL, "doc-top")).toBe(`${hub}blog-figures/fig%20(ink).png?v=${short("a")}_${short("b")}`)
      expect(context.keyFor(ORIGINAL, "doc-top")).toBe(INK)
    })

    it("shows the original when the hub has no copy", async () => {
      list = { pictures: [entry(ORIGINAL, "a")] }
      context.track("doc-top", ORIGINAL)
      await vi.advanceTimersByTimeAsync(150)
      expect(context.display(ORIGINAL, "doc-top")).toBe(`${hub}blog-figures/fig.png?v=${short("a")}`)
    })

    it("finds a new copy within one poll, then a changed copy, then no copy", async () => {
      list = { pictures: [entry(ORIGINAL, "a")] }
      context.track("doc-top", ORIGINAL)
      await vi.advanceTimersByTimeAsync(150)
      const views = vi.fn()
      context.subscribe(views)
      list = { pictures: [entry(ORIGINAL, "a"), entry(INK, "b")] }
      await vi.advanceTimersByTimeAsync(5_100)
      expect(views).toHaveBeenCalledTimes(1)
      const first = context.display(ORIGINAL, "doc-top")
      expect(first).toBe(`${hub}blog-figures/fig%20(ink).png?v=${short("a")}_${short("b")}`)
      // The copy changes: a new address.
      list = { pictures: [entry(ORIGINAL, "a"), entry(INK, "c")] }
      await vi.advanceTimersByTimeAsync(5_100)
      const second = context.display(ORIGINAL, "doc-top")
      expect(second).toBe(`${hub}blog-figures/fig%20(ink).png?v=${short("a")}_${short("c")}`)
      // The original changes: a new address too.
      list = { pictures: [entry(ORIGINAL, "d"), entry(INK, "c")] }
      await vi.advanceTimersByTimeAsync(5_100)
      const third = context.display(ORIGINAL, "doc-top")
      expect(third).toBe(`${hub}blog-figures/fig%20(ink).png?v=${short("d")}_${short("c")}`)
      expect(new Set([first, second, third]).size).toBe(3)
      // The copy goes: the original shows again.
      list = { pictures: [entry(ORIGINAL, "d")] }
      await vi.advanceTimersByTimeAsync(5_100)
      expect(context.display(ORIGINAL, "doc-top")).toBe(`${hub}blog-figures/fig.png?v=${short("d")}`)
    })

    it("shows the copy of a picture that has no original on the hub", async () => {
      list = { pictures: [entry(INK, "b")] }
      context.track("doc-top", ORIGINAL)
      await vi.advanceTimersByTimeAsync(150)
      expect(context.display(ORIGINAL, "doc-top")).toBe(`${hub}blog-figures/fig%20(ink).png?v=_${short("b")}`)
    })

    it("shows a path that names the copy as itself", async () => {
      list = { pictures: [entry(INK, "b")] }
      context.track("doc-top", INK)
      await vi.advanceTimersByTimeAsync(150)
      expect(context.display(INK, "doc-top")).toBe(`${hub}blog-figures/fig%20(ink).png?v=${short("b")}`)
    })

    it("shows the copy next to a document in a group, and the copy of the top picture as a fallback", async () => {
      list = { pictures: [entry("Work/blog-figures/fig.png", "a"), entry("Work/blog-figures/fig (ink).png", "b")] }
      context.track("doc-work", ORIGINAL)
      await vi.advanceTimersByTimeAsync(150)
      expect(context.display(ORIGINAL, "doc-work")).toBe(`${hub}Work/blog-figures/fig%20(ink).png?v=${short("a")}_${short("b")}`)
      list = { pictures: [entry(ORIGINAL, "a"), entry(INK, "b")] }
      await vi.advanceTimersByTimeAsync(5_100)
      expect(context.display(ORIGINAL, "doc-work")).toBe(`${hub}blog-figures/fig%20(ink).png?v=${short("a")}_${short("b")}`)
    })

    it("shows the original when the hub list fails", async () => {
      const failing = new PictureContext({
        bridge: () => undefined,
        hubOrigin: () => origin,
        folderOfDocument: () => "",
        fetchList: () => Promise.reject(new Error("offline")),
      })
      failing.track("doc-top", ORIGINAL)
      await vi.advanceTimersByTimeAsync(6_000)
      expect(failing.display(ORIGINAL, "doc-top")).toBe(`${hub}blog-figures/fig.png`)
      failing.dispose()
    })
  })
})
