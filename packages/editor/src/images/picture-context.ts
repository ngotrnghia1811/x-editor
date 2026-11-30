import { readHubUrl } from "@x-editor/sync"
import { httpOriginFromHubUrl } from "../workspace/hub-http"
import { getHostImagesBridge, type HostImagesBridge } from "./host-images-bridge"
import { IMAGES_FOLDER } from "./image-logic"
import {
  PICTURE_SCHEME_BASE,
  pickShownKey,
  pictureKeyToUrlPath,
  resolvePictureCandidates,
  resolvePictureSrc,
  withInkKeys,
  type ShownPicture,
} from "./picture-path"

// Unit 35C (Q-A 19.5): what the page knows about the pictures that its open
// documents show from any folder of the sync folder.
//
// The page keeps five things here:
// - The paths that the open documents show. The desktop app gets them, so it
//   keeps the files and the hub copies the same. The web app and the iPad
//   watch the hub list for them.
// - The folder of each document, because a picture path is relative to the
//   folder of the .md file.
// - A version for each picture. The address of a picture holds the version, so
//   a changed file gets a new address and the page loads the new bytes.
// - Unit 35D (Q-A 21.2, 22.2): which keys have a file. A document in a group
//   has two keys for one path: the key next to the .md file, and the key from
//   the top of the sync folder. The view shows the first key that has a file.
//   The desktop app answers the keys that have a file, and then sends a change
//   for each file that appears or goes. The web app and the iPad read the hub
//   list.
// - Unit 38K (Q-A 41.4): each `.png` key has an ink copy key, `<name> (ink).png`.
//   The view shows the copy when it has a file. The version of the address
//   holds the version of both files.
// - The views that wait for a change.
//
// Everything that touches the world comes in through `PictureContextDeps`, so
// `tests/picture-context.test.ts` runs it with fakes and fake timers.

export type PictureBridge = Pick<HostImagesBridge, "setPictureReferences" | "documentFolder" | "onPictureChanged">

export interface PictureContextDeps {
  // The desktop bridge, or undefined in the web app and on the iPad.
  bridge: () => PictureBridge | undefined
  // The `http:` origin of the hub, for the web app and the iPad.
  hubOrigin: () => string | null
  // The folder of a document by its group name, for the web app and the iPad.
  // Null when the document is not known yet.
  folderOfDocument: (documentId: string) => string | null
  // The hub list of pictures, for the web app and the iPad.
  fetchList: (origin: string) => Promise<unknown>
}

// WHY 100 ms: a document of 30 pictures draws them in one pass. One message to
// the desktop app is enough.
const SYNC_DELAY_MS = 100
const POLL_MS = 5_000
const FOLDER_POLL_MS = 5_000
const PENDING_RECHECK_MS = 300
const TOKEN_LENGTH = 12

// A transparent 1 x 1 picture. The page shows it while the folder of the
// document is not known, so it asks for no wrong path.
export const PENDING_PICTURE_URL = "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7"

// The address of a path that must show nothing: the desktop app answers a
// short text, and the hub answers 404.
const REFUSED_PATH = "refused"

export class PictureContext {
  // Document id -> picture path in the text -> how many views show it.
  private readonly tracked = new Map<string, Map<string, number>>()
  // The folder of each document on the desktop. A missing entry is not asked
  // yet. Null is "asked, and the app does not know".
  private readonly folders = new Map<string, string | null>()
  private readonly asking = new Set<string>()
  private readonly tokens = new Map<string, string>()
  // Key -> a file exists for it. A missing entry is not known yet.
  private readonly presence = new Map<string, boolean>()
  private readonly listeners = new Set<() => void>()
  private lastSent: string | null = null
  private lastKeys: string[] = []
  private syncTimer: ReturnType<typeof setTimeout> | null = null
  private pollTimer: ReturnType<typeof setInterval> | null = null
  private folderTimer: ReturnType<typeof setInterval> | null = null
  private polling = false
  // The web app: the folder that each tracked document had at the last look.
  private readonly webFolders = new Map<string, string | null>()
  private pendingTimer: ReturnType<typeof setTimeout> | null = null
  private unsubscribeBridge: (() => void) | null = null
  private subscribedBridge: PictureBridge | null = null

  constructor(private readonly deps: PictureContextDeps) {}

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  private notify(): void {
    for (const listener of [...this.listeners]) listener()
  }

  // The address that an `img` element loads for a picture path, or null when
  // the path is no picture path of this unit (a web address, or a dropped
  // image of unit 35A, which `imageDisplayUrl` handles).
  display(src: string, documentId: string | null): string | null {
    const folder = this.folderFor(documentId)
    const target = resolvePictureCandidates(src, folder ?? "")
    if (target === null || target.kind === "images") return null
    if (folder === null) return PENDING_PICTURE_URL
    const bridge = this.bridge()
    const origin = bridge ? null : this.deps.hubOrigin()
    if (!bridge && origin === null) return src
    // WHY the pending picture: the first key is not known yet, so a wrong
    // picture must not flash. The answer comes in a moment.
    // Unit 38K: the ink copy of the picture shows in place of the original when
    // it exists. The text of the document stays as it is.
    const shown = target.kind === "picture" ? pickShownKey(target.keys, (candidate) => this.presence.get(candidate)) : null
    if (target.kind === "picture" && shown === null) return PENDING_PICTURE_URL
    const path = shown === null ? REFUSED_PATH : pictureKeyToUrlPath(shown.key)
    const token = shown === null ? "" : this.tokenOf(shown)
    const query = token === "" ? "" : `?v=${encodeURIComponent(token)}`
    return `${bridge ? PICTURE_SCHEME_BASE : `${origin}/pictures/`}${path}${query}`
  }

  // The version in the address of a picture. For an ink copy it holds the
  // version of the original and of the copy, so a change of either file gives
  // a new address (Q-A 41.4). An empty part means that the version is not
  // known yet.
  private tokenOf(shown: ShownPicture): string {
    const own = this.tokens.get(shown.key) ?? ""
    if (shown.key === shown.original) return own
    const original = this.tokens.get(shown.original) ?? ""
    return original === "" && own === "" ? "" : `${original}_${own}`
  }

  // Unit 36B: the key of the file that a picture path means now, for the menu
  // of an image (copy, show, replace, crop). `images/<name>` of unit 35A is the
  // key `images/<name>`. A path with two keys (unit 35D) gives the key that has
  // a file, else the first key. Unit 38K: the key of the ink copy when the
  // picture shows it, so the menu acts on the picture that the user sees.
  // Null for a web address and a refused path.
  keyFor(src: string, documentId: string | null): string | null {
    const target = resolvePictureCandidates(src, this.folderFor(documentId) ?? "")
    if (target === null || target.kind === "refused") return null
    if (target.kind === "images") return `${IMAGES_FOLDER}/${target.name}`
    return pickShownKey(target.keys, (candidate) => this.presence.get(candidate))?.key ?? target.keys[0] ?? null
  }

  // A view shows this path now. The call gives the release for the view. The
  // paths of all views go to the desktop app, or into the list that the web
  // app watches.
  track(documentId: string | null, src: string): () => void {
    const probe = resolvePictureSrc(src, "")
    if (probe === null || probe.kind === "images") return () => undefined
    const id = documentId ?? ""
    let sources = this.tracked.get(id)
    if (!sources) {
      sources = new Map()
      this.tracked.set(id, sources)
    }
    sources.set(src, (sources.get(src) ?? 0) + 1)
    this.askFolder(id)
    this.checkWebFolders()
    this.scheduleSync()
    this.startFolderPoll()
    let released = false
    return () => {
      if (released) return
      released = true
      const current = this.tracked.get(id)
      const count = (current?.get(src) ?? 0) - 1
      if (count > 0) current?.set(src, count)
      else current?.delete(src)
      if (current && current.size === 0) {
        this.tracked.delete(id)
        this.webFolders.delete(id)
      }
      this.scheduleSync()
    }
  }

  private bridge(): PictureBridge | undefined {
    const bridge = this.deps.bridge()
    if (bridge !== undefined && this.subscribedBridge !== bridge) {
      this.unsubscribeBridge?.()
      this.subscribedBridge = bridge
      this.unsubscribeBridge = bridge.onPictureChanged((change) => this.onChange(change))
    }
    return bridge
  }

  private onChange(change: unknown): void {
    const record = change as { key?: unknown; version?: unknown } | null
    if (typeof record?.key !== "string" || typeof record.version !== "string") return
    this.tokens.set(record.key, record.version)
    // The version is "" for a file that is gone.
    this.presence.set(record.key, record.version !== "")
    this.notify()
  }

  // The desktop app answered the keys that have a file, for the list that
  // this page sent. A key of that list that the answer does not name has no
  // file. An answer that is no list (or no answer) leaves a key that is not
  // known as it was shown before this unit: with no file.
  private onPresent(sent: readonly string[], answer: unknown): void {
    const present = Array.isArray(answer) ? new Set(answer.filter((entry): entry is string => typeof entry === "string")) : null
    let changed = false
    for (const key of sent) {
      // A key that no view shows now has no entry any more.
      if (!this.lastKeys.includes(key)) continue
      const value = present === null ? (this.presence.get(key) ?? false) : present.has(key)
      if (this.presence.get(key) !== value) {
        this.presence.set(key, value)
        changed = true
      }
    }
    if (changed) this.notify()
  }

  // The folder of a document: a text, or null while it is not known.
  private folderFor(documentId: string | null): string | null {
    if (documentId === null || documentId === "") return ""
    if (this.bridge() === undefined) return this.deps.folderOfDocument(documentId)
    if (!this.folders.has(documentId)) {
      this.askFolder(documentId)
      return null
    }
    // WHY "" for an answer of null: the app has no linked folder, or no
    // place for the document yet. The top is the safe guess, and the app
    // answers a short text for a picture that it cannot find.
    return this.folders.get(documentId) ?? ""
  }

  private askFolder(documentId: string): void {
    const bridge = this.bridge()
    if (documentId === "" || bridge === undefined || this.asking.has(documentId)) return
    this.asking.add(documentId)
    void bridge
      .documentFolder(documentId)
      .then((value) => {
        const folder = typeof value === "string" ? value : null
        const known = this.folders.has(documentId)
        const changed = !known || this.folders.get(documentId) !== folder
        this.folders.set(documentId, folder)
        if (changed) {
          this.notify()
          this.scheduleSync()
        }
      })
      .catch(() => {
        if (!this.folders.has(documentId)) this.folders.set(documentId, null)
      })
      .finally(() => {
        this.asking.delete(documentId)
      })
  }

  // The folder of a document changes when the user moves it to a group.
  private startFolderPoll(): void {
    if (this.folderTimer !== null || this.bridge() === undefined) return
    this.folderTimer = setInterval(() => {
      for (const id of this.tracked.keys()) this.askFolder(id)
    }, FOLDER_POLL_MS)
  }

  // The picture paths that the views show now, from the folder of each
  // document, without a repeat. A document in a group gives two keys for one
  // path (unit 35D). Both go to the desktop app and into the hub list check,
  // so a file at the top gets its hub copy, and a file next to the .md file
  // wins as soon as it exists. Unit 38K: each `.png` key brings its ink copy
  // (`withInkKeys`), so the page learns when the copy appears or goes.
  private currentKeys(): string[] {
    const keys = new Set<string>()
    for (const [id, sources] of this.tracked) {
      const folder = this.folderFor(id === "" ? null : id)
      if (folder === null) continue
      for (const src of sources.keys()) {
        const target = resolvePictureCandidates(src, folder)
        if (target?.kind === "picture") for (const key of withInkKeys(target.keys)) keys.add(key)
      }
    }
    return [...keys].sort()
  }

  private scheduleSync(): void {
    if (this.syncTimer !== null) return
    this.syncTimer = setTimeout(() => {
      this.syncTimer = null
      this.syncNow()
    }, SYNC_DELAY_MS)
  }

  private syncNow(): void {
    const keys = this.currentKeys()
    const joined = keys.join("\n")
    // A picture that no view shows loses its version. A view that shows it
    // again then loads the file as it is.
    for (const key of this.lastKeys) {
      if (!keys.includes(key)) {
        this.tokens.delete(key)
        this.presence.delete(key)
      }
    }
    this.lastKeys = keys
    const bridge = this.bridge()
    if (bridge) {
      if (joined !== (this.lastSent ?? "")) {
        this.lastSent = joined
        void Promise.resolve(bridge.setPictureReferences(keys))
          .then((answer) => this.onPresent(keys, answer))
          .catch(() => this.onPresent(keys, null))
      }
      return
    }
    this.syncPoll(this.tracked.size > 0)
    if (keys.length > 0) void this.pollOnce()
  }

  // The web app and the iPad have no bridge. While a view shows a picture
  // path, they read the list of the hub, and they look again for the folder
  // of each document. A changed file gets a new version.
  private syncPoll(needed: boolean): void {
    if (needed && this.pollTimer === null) {
      this.pollTimer = setInterval(() => {
        this.checkWebFolders()
        void this.pollOnce()
      }, POLL_MS)
    } else if (!needed && this.pollTimer !== null) {
      clearInterval(this.pollTimer)
      this.pollTimer = null
    }
  }

  // The folder of a document in the web app comes from the group name. It is
  // not known until the document list is loaded, and it changes when the user
  // moves the document. A change gives the views a new address.
  private checkWebFolders(): void {
    if (this.bridge() !== undefined) return
    let changed = false
    let pending = false
    for (const id of this.tracked.keys()) {
      const folder = id === "" ? "" : this.deps.folderOfDocument(id)
      if (folder === null) pending = true
      // The first look is the base. A view that draws now already used it.
      const known = this.webFolders.has(id)
      if (this.webFolders.get(id) !== folder) {
        this.webFolders.set(id, folder)
        if (known) changed = true
      }
    }
    if (changed) {
      this.notify()
      this.scheduleSync()
    }
    if (pending && this.pendingTimer === null) {
      // WHY a short wait: the document list loads in a moment after the page
      // starts, and a picture must not wait for the next slow poll.
      this.pendingTimer = setTimeout(() => {
        this.pendingTimer = null
        this.checkWebFolders()
      }, PENDING_RECHECK_MS)
    }
  }

  async pollOnce(): Promise<void> {
    if (this.polling) return
    const origin = this.deps.hubOrigin()
    if (origin === null || this.lastKeys.length === 0) return
    this.polling = true
    try {
      const body = (await this.deps.fetchList(origin)) as { pictures?: unknown } | null
      if (!body || !Array.isArray(body.pictures)) {
        this.markUnknownAbsent()
        return
      }
      const hashes = new Map<string, string>()
      for (const item of body.pictures as unknown[]) {
        const record = item as { path?: unknown; sha256?: unknown } | null
        if (typeof record?.path === "string" && typeof record.sha256 === "string") hashes.set(record.path, record.sha256)
      }
      let changed = false
      for (const key of this.lastKeys) {
        const hash = hashes.get(key)
        // The hub list tells which keys have a file (unit 35D).
        const present = hash !== undefined
        if (this.presence.get(key) !== present) {
          this.presence.set(key, present)
          changed = true
        }
        if (hash === undefined) continue
        const token = hash.slice(0, TOKEN_LENGTH)
        if (this.tokens.get(key) !== token) {
          this.tokens.set(key, token)
          changed = true
        }
      }
      if (changed) this.notify()
    } catch {
      // The hub is not reachable now. The next poll tries again. A key that
      // is not known stays with no file, as before unit 35D.
      this.markUnknownAbsent()
    } finally {
      this.polling = false
    }
  }

  // The hub list is not available. A key that is not known yet gets "no
  // file", so a view shows the key next to the .md file and does not wait for
  // ever. The next good list corrects it.
  private markUnknownAbsent(): void {
    let changed = false
    for (const key of this.lastKeys) {
      if (this.presence.has(key)) continue
      this.presence.set(key, false)
      changed = true
    }
    if (changed) this.notify()
  }

  // For a test and for a page that closes.
  dispose(): void {
    if (this.syncTimer !== null) clearTimeout(this.syncTimer)
    if (this.pollTimer !== null) clearInterval(this.pollTimer)
    if (this.folderTimer !== null) clearInterval(this.folderTimer)
    if (this.pendingTimer !== null) clearTimeout(this.pendingTimer)
    this.syncTimer = null
    this.pollTimer = null
    this.folderTimer = null
    this.pendingTimer = null
    this.unsubscribeBridge?.()
    this.unsubscribeBridge = null
    this.subscribedBridge = null
    this.listeners.clear()
  }
}

// ---- The one context of the page ----------------------------------------

let configuredFolderOfDocument: (documentId: string) => string | null = () => null
let instance: PictureContext | null = null

// `src/main.ts` gives the folder of a document for the web app and the iPad.
export function configurePictureContext(options: { folderOfDocument: (documentId: string) => string | null }): void {
  configuredFolderOfDocument = options.folderOfDocument
}

async function fetchHubList(origin: string): Promise<unknown> {
  const response = await fetch(`${origin}/pictures`, { cache: "no-store" })
  return response.ok ? response.json() : null
}

export function getPictureContext(): PictureContext {
  if (instance === null) {
    instance = new PictureContext({
      bridge: () => getHostImagesBridge(),
      hubOrigin: () => {
        const url = readHubUrl()
        return url === null ? null : httpOriginFromHubUrl(url)
      },
      folderOfDocument: (documentId) => configuredFolderOfDocument(documentId),
      fetchList: fetchHubList,
    })
  }
  return instance
}
