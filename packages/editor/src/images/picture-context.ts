import { readHubUrl } from "@x-editor/sync"
import { httpOriginFromHubUrl } from "../workspace/hub-http"
import { getHostImagesBridge, type HostImagesBridge } from "./host-images-bridge"
import { PICTURE_SCHEME_BASE, pictureKeyToUrlPath, resolvePictureSrc } from "./picture-path"

// Unit 35C (Q-A 19.5): what the page knows about the pictures that its open
// documents show from any folder of the sync folder.
//
// The page keeps four things here:
// - The paths that the open documents show. The desktop app gets them, so it
//   keeps the files and the hub copies the same. The web app and the iPad
//   watch the hub list for them.
// - The folder of each document, because a picture path is relative to the
//   folder of the .md file.
// - A version for each picture. The address of a picture holds the version, so
//   a changed file gets a new address and the page loads the new bytes.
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
    const target = resolvePictureSrc(src, folder ?? "")
    if (target === null || target.kind === "images") return null
    if (folder === null) return PENDING_PICTURE_URL
    const bridge = this.bridge()
    const origin = bridge ? null : this.deps.hubOrigin()
    if (!bridge && origin === null) return src
    const path = target.kind === "picture" ? pictureKeyToUrlPath(target.key) : REFUSED_PATH
    const token = target.kind === "picture" ? this.tokens.get(target.key) : undefined
    const query = token === undefined || token === "" ? "" : `?v=${encodeURIComponent(token)}`
    return `${bridge ? PICTURE_SCHEME_BASE : `${origin}/pictures/`}${path}${query}`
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
    this.notify()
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
  // document, without a repeat.
  private currentKeys(): string[] {
    const keys = new Set<string>()
    for (const [id, sources] of this.tracked) {
      const folder = this.folderFor(id === "" ? null : id)
      if (folder === null) continue
      for (const src of sources.keys()) {
        const target = resolvePictureSrc(src, folder)
        if (target?.kind === "picture") keys.add(target.key)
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
      if (!keys.includes(key)) this.tokens.delete(key)
    }
    this.lastKeys = keys
    const bridge = this.bridge()
    if (bridge) {
      if (joined !== (this.lastSent ?? "")) {
        this.lastSent = joined
        void Promise.resolve(bridge.setPictureReferences(keys)).catch(() => undefined)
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
      if (!body || !Array.isArray(body.pictures)) return
      const hashes = new Map<string, string>()
      for (const item of body.pictures as unknown[]) {
        const record = item as { path?: unknown; sha256?: unknown } | null
        if (typeof record?.path === "string" && typeof record.sha256 === "string") hashes.set(record.path, record.sha256)
      }
      let changed = false
      for (const key of this.lastKeys) {
        const hash = hashes.get(key)
        if (hash === undefined) continue
        const token = hash.slice(0, TOKEN_LENGTH)
        if (this.tokens.get(key) !== token) {
          this.tokens.set(key, token)
          changed = true
        }
      }
      if (changed) this.notify()
    } catch {
      // The hub is not reachable now. The next poll tries again.
    } finally {
      this.polling = false
    }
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
