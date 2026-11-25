import { createHash } from "node:crypto"
import { realpath, stat, readFile } from "node:fs/promises"
import path from "node:path"
import { fileURLToPath } from "node:url"

// Unit 28D, D3: a Markdown file that the operating system asks the app to
// open: a double-click or "Open With" in Finder (macOS) or in the file
// manager (Ubuntu). The main process reads the file. Unit 35B: the Opened
// service (`./opened-link/opened-service.ts`) lists it in the Opened section
// of this Mac, and the page gets the id of that entry. Before unit 35B the
// page imported the text as a new synced document.
//
// Rules of this module:
// - Only a path that the operating system gave is read: the command line
//   of the first start, the command line of a second start, or the
//   `open-file` event of macOS. The page never sends a path.
// - Only a file with the extension .md or .markdown is read, at most
//   `MAX_OPENED_FILE_BYTES`, and only valid UTF-8 text. These are the rules
//   of the Import button (`packages/editor/src/file-transfer/import-content.ts`).
// - `resolveOpenedFile` gives the real path, the text, a hash of the bytes,
//   and a key of the path. The key is a hash. The service uses the key to
//   find a file that is open already, so a second open never makes a
//   duplicate. The path itself never leaves the main process.
//
// No Electron import, so `tests/opened-file.test.ts` runs under plain Node.

// The same limit as the Import button: 2 MB.
export const MAX_OPENED_FILE_BYTES = 2 * 1024 * 1024

const MARKDOWN_EXTENSIONS = [".md", ".markdown"] as const

export interface OpenedFile {
  // The base name of the file, for example "notes.md".
  name: string
  text: string
  // The SHA-256 of the bytes of the file, in hex.
  contentHash: string
  // A SHA-256 of the real path, in hex. Not the path.
  pathKey: string
}

// What the page gets for one file: the file, or the reason that the app did
// not open it.
export type OpenedFileMessage = { ok: true; file: OpenedFile } | { ok: false; name: string; message: string }

export function isMarkdownFileName(fileName: string): boolean {
  const lower = fileName.toLowerCase()
  return MARKDOWN_EXTENSIONS.some((extension) => lower.endsWith(extension))
}

// The file paths in a command line. `argv[0]` is the program. A flag starts
// with "-" (Chromium flags, and `-psn_...` of an old macOS launch). The
// unpacked app (`electron .` of `pnpm verify-desktop`) has the app folder
// "." in its command line, which has no extension, so it stays out. A
// `file://` address (the `%U` field code of an older desktop entry) becomes
// its path. A relative path is relative to `workingDirectory`.
//
// WHY every argument with an extension, and not only .md: a file manager
// can pass a file of another type ("Open With" on any file). Such a path
// reaches `readOpenedFile`, which refuses it with a message to the user.
export function filePathsFromArgv(argv: readonly string[], workingDirectory: string): string[] {
  const paths: string[] = []
  for (const raw of argv.slice(1)) {
    if (raw.length === 0 || raw.startsWith("-")) continue
    let candidate = raw
    if (raw.startsWith("file://")) {
      try {
        candidate = fileURLToPath(raw)
      } catch {
        continue
      }
    }
    if (path.extname(candidate) === "") continue
    paths.push(path.resolve(workingDirectory, candidate))
  }
  return paths
}

export interface OpenedFileFs {
  stat: (filePath: string) => Promise<{ isFile(): boolean; size: number }>
  realpath: (filePath: string) => Promise<string>
  readFile: (filePath: string) => Promise<Uint8Array>
}

export const NODE_OPENED_FILE_FS: OpenedFileFs = { stat, realpath, readFile }

export function hashHex(value: Uint8Array | string): string {
  return createHash("sha256").update(value).digest("hex")
}

// The key of a path. WHY a prefix: the key is not the plain hash of the
// path, so a page cannot test a guessed path against it with one hash.
export function pathKeyOf(realPath: string): string {
  return hashHex(`x-editor opened file:${realPath}`)
}

// Unit 35B: the same answer with the real path of the file. WHY a second
// type: the Opened service (`./opened-link/opened-service.ts`) keeps the real
// path in the main process. The page never gets it.
export type ResolvedFileMessage = { ok: true; file: OpenedFile; realPath: string } | { ok: false; name: string; message: string }

// Reads one file that the operating system gave. Never throws.
export async function readOpenedFile(filePath: string, fs: OpenedFileFs = NODE_OPENED_FILE_FS): Promise<OpenedFileMessage> {
  const resolved = await resolveOpenedFile(filePath, fs)
  return resolved.ok ? { ok: true, file: resolved.file } : resolved
}

// Reads one file that the operating system gave, and keeps its real path.
// Never throws.
export async function resolveOpenedFile(filePath: string, fs: OpenedFileFs = NODE_OPENED_FILE_FS): Promise<ResolvedFileMessage> {
  const name = path.basename(filePath)
  if (!path.isAbsolute(filePath)) return { ok: false, name, message: `x-editor did not open "${name}", because the path is not complete.` }
  if (!isMarkdownFileName(name)) {
    return { ok: false, name, message: `x-editor did not open "${name}". It opens only Markdown files, with the extension .md or .markdown.` }
  }
  let size: number
  let realPath: string
  try {
    const facts = await fs.stat(filePath)
    if (!facts.isFile()) return { ok: false, name, message: `x-editor did not open "${name}", because it is not a file.` }
    size = facts.size
    realPath = await fs.realpath(filePath)
  } catch {
    return { ok: false, name, message: `x-editor did not open "${name}", because it cannot read the file.` }
  }
  if (size > MAX_OPENED_FILE_BYTES) {
    return { ok: false, name, message: `The file "${name}" is ${(size / (1024 * 1024)).toFixed(2)} MB. The import limit is ${MAX_OPENED_FILE_BYTES / (1024 * 1024)} MB.` }
  }
  let bytes: Uint8Array
  try {
    bytes = await fs.readFile(realPath)
  } catch {
    return { ok: false, name, message: `x-editor did not open "${name}", because it cannot read the file.` }
  }
  // The size can change between the two calls.
  if (bytes.byteLength > MAX_OPENED_FILE_BYTES) {
    return { ok: false, name, message: `The file "${name}" is ${(bytes.byteLength / (1024 * 1024)).toFixed(2)} MB. The import limit is ${MAX_OPENED_FILE_BYTES / (1024 * 1024)} MB.` }
  }
  let text: string
  try {
    // `fatal: true`, the same as the Import button: a byte sequence that is
    // not UTF-8 stops the import, so a binary file never becomes a document.
    text = new TextDecoder("utf-8", { fatal: true }).decode(bytes)
  } catch {
    return { ok: false, name, message: `The file "${name}" is not valid UTF-8 text. x-editor cannot import a binary file.` }
  }
  return { ok: true, file: { name, text, contentHash: hashHex(bytes), pathKey: pathKeyOf(realPath) }, realPath }
}

// Holds the messages that arrive before the page can take them: a file of the
// first start arrives before the page loads. `ready(target)` marks the page
// that listens now and sends what waits. A new page (a reload) must call
// `ready` again, and `reset` forgets the page that went away. Unit 35B: the
// message type is a parameter, because the page gets an Opened entry now
// and not the text of the file.
export class OpenedFileQueue<Message = OpenedFileMessage> {
  #pending: Message[] = []
  #send: ((message: Message) => boolean) | null = null

  // `send` answers false when the page is gone. The message then waits.
  ready(send: (message: Message) => boolean): void {
    this.#send = send
    this.#flush()
  }

  reset(): void {
    this.#send = null
  }

  push(message: Message): void {
    this.#pending.push(message)
    this.#flush()
  }

  pendingCount(): number {
    return this.#pending.length
  }

  #flush(): void {
    while (this.#send !== null && this.#pending.length > 0) {
      const next = this.#pending[0] as Message
      if (!this.#send(next)) {
        this.#send = null
        return
      }
      this.#pending.shift()
    }
  }
}
