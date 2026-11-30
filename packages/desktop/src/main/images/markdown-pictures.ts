import { IMAGES_FOLDER_NAME, imageExtensionOf, inkKeyOf, isPictureKey } from "@x-editor/hub"
import { MAX_PICTURE_REFERENCES } from "./picture-rules"

// Unit 35E (Q-A 28.4, 29.2): the picture paths of one Markdown text, as keys.
// The main process reads each .md file of the sync folder with this rule, also
// a file that no window shows, so the hub holds every picture that a document
// names. No file here touches the disk, the network or `electron`, so
// `tests/markdown-pictures.test.ts` runs every rule.
//
// WHY a second copy of the path rule: the main process cannot import the
// editor package. `pictureKeysOfSrc` is the key part of `resolvePictureCandidates`
// in `packages/editor/src/images/picture-path.ts` (units 35C and 35D). The tests
// carry the same vectors as `packages/editor/tests/picture-path.test.ts`. A
// change of one rule must change both. The key rule itself is not copied: it is
// `isPictureKey` of the hub.
//
// Unit 38K (Q-A 19.5, 19.6, 41.4): the ink copy of a picture is
// `<name> (ink).png` next to `<name>.png`. The text never names it, so the
// reader adds it for each `.png` key (`pictureKeysWithInk`). The rule is
// `inkKeyOf` of the hub. It has three copies that must change together: the
// hub, `inkKeyOf` in `packages/editor/src/images/picture-path.ts`, and this
// use. The tests of the three carry the same table of names.
//
// The text can come from any app, so every scan has a length bound and a work
// budget of 8 characters for each character of the text. A hostile file with
// thousands of broken tags then costs a linear time, and a normal file never
// reaches the budget.

// An `<img>` tag, an alt text, a destination and a title longer than this stay
// unread. A destination of 512 characters can grow to about 1,600 when each
// character is written as %XX.
const MAX_TAG_LENGTH = 4_000
const MAX_ALT_LENGTH = 4_000
const MAX_DESTINATION_LENGTH = 2_000
const MAX_TITLE_LENGTH = 4_000

interface Budget {
  left: number
}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" }

// The text of an attribute or a link destination: the character references of
// HTML and the backslash escapes of Markdown. Anything else stays as it is.
export function unescapeMarkdownText(raw: string): string {
  let out = ""
  let index = 0
  while (index < raw.length) {
    const char = raw[index] ?? ""
    if (char === "\\" && /[!-/:-@[-`{-~]/.test(raw[index + 1] ?? "")) {
      out += raw[index + 1] ?? ""
      index += 2
      continue
    }
    if (char === "&") {
      const match = /^&(?:#(\d{1,7})|#[xX]([0-9a-fA-F]{1,6})|([a-zA-Z]+));/.exec(raw.slice(index, index + 12))
      if (match !== null) {
        const decoded = referenceText(match)
        if (decoded !== null) {
          out += decoded
          index += match[0].length
          continue
        }
      }
    }
    out += char
    index += 1
  }
  return out
}

function referenceText(match: RegExpExecArray): string | null {
  if (match[1] !== undefined || match[2] !== undefined) {
    const code = match[1] !== undefined ? Number.parseInt(match[1], 10) : Number.parseInt(match[2] ?? "", 16)
    if (!Number.isInteger(code) || code <= 0 || code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff)) return null
    return String.fromCodePoint(code)
  }
  return ENTITIES[match[3] ?? ""] ?? null
}

function decodePart(part: string): string {
  try {
    return decodeURIComponent(part)
  } catch {
    return part
  }
}

// The 35A form `images/<name>`: a dropped image. `ImageSync` moves it, so the
// picture sync never takes it.
function droppedImageName(src: string): string | null {
  const prefix = `${IMAGES_FOLDER_NAME}/`
  if (!src.startsWith(prefix)) return null
  const encoded = src.slice(prefix.length)
  if (encoded === "" || encoded.includes("/") || encoded.includes("\\")) return null
  let name: string
  try {
    name = decodeURIComponent(encoded)
  } catch {
    return null
  }
  if (name === "" || name.startsWith(".") || name.includes("/") || name.includes("\\") || name.includes("..")) return null
  return imageExtensionOf(name) !== null ? name : null
}

// The key of a path from one folder, or null for a path that is no local
// picture path or that must show nothing. See `resolvePictureSrc` in the editor.
function keyOfSrc(src: string, folder: string): string | null {
  if (droppedImageName(src) !== null) return null
  if (src === "" || src.startsWith("#") || src.startsWith("//") || /^[a-z][a-z0-9+.-]*:/i.test(src)) return null
  // A query or a fragment is no part of a file name in a local path.
  const path = src.split(/[?#]/)[0] ?? ""
  const raw = path.split("/")
  if (imageExtensionOf(decodePart(raw[raw.length - 1] ?? "")) === null) return null
  if (path.startsWith("/") || path.includes("\\")) return null
  const parts: string[] = folder === "" ? [] : folder.split("/")
  for (const rawPart of raw) {
    const part = decodePart(rawPart)
    // WHY: an encoded slash or backslash must not make a folder part.
    if (part.includes("/") || part.includes("\\")) return null
    if (part === "" || part === ".") continue
    if (part === "..") {
      // A ".." above the sync folder leaves it.
      if (parts.length === 0) return null
      parts.pop()
      continue
    }
    parts.push(part)
  }
  const key = parts.join("/")
  if (droppedImageName(key) !== null) return null
  return isPictureKey(key) ? key : null
}

// The keys that a path can mean, as unit 35D reads them: the key from the
// folder of the .md file first, then the same path from the top of the sync
// folder (only for a document in a group folder). No key when the first key
// is refused, so a path with ".." above the top never gets a second key.
// `folder` is the folder of the .md file, relative to the sync folder, "" for
// a file at the top.
export function pictureKeysOfSrc(src: string, folder: string): string[] {
  const first = keyOfSrc(src, folder)
  if (first === null) return []
  const keys = [first]
  if (folder !== "") {
    const top = keyOfSrc(src, "")
    if (top !== null && top !== first) keys.push(top)
  }
  return keys
}

// Fenced code blocks give empty lines. A fence starts with 3 or more backticks
// or tildes and ends with a line of the same character, at least as long.
// An open fence runs to the end of the text, as in CommonMark.
function maskFences(text: string): string {
  if (!text.includes("```") && !text.includes("~~~")) return text
  const lines = text.split("\n")
  let fence: { char: string; length: number } | null = null
  for (let index = 0; index < lines.length; index++) {
    const line = lines[index] ?? ""
    if (fence === null) {
      const open = /^[ \t>]*(`{3,}|~{3,})/.exec(line)
      const marks = open?.[1]
      if (open === null || marks === undefined) continue
      // A backtick fence has no backtick in its info text: that is a code span.
      if (marks[0] === "`" && line.slice(open[0].length).includes("`")) continue
      fence = { char: marks[0] ?? "`", length: marks.length }
      lines[index] = ""
      continue
    }
    const close = /^[ \t>]*(`{3,}|~{3,})[ \t\r]*$/.exec(line)
    const marks = close?.[1]
    lines[index] = ""
    if (marks !== undefined && marks[0] === fence.char && marks.length >= fence.length) fence = null
  }
  return lines.join("\n")
}

// Code spans give spaces. A span starts with a run of backticks and ends with
// the next run of the same length. WHY it stops at a blank line: a code span
// lives in one paragraph, so a lone backtick must not hide the rest of the
// document.
function maskCodeSpans(text: string): string {
  if (!text.includes("`")) return text
  const blankLines: number[] = []
  const blank = /\n[ \t\r]*\n/g
  for (let match = blank.exec(text); match !== null; match = blank.exec(text)) {
    blankLines.push(match.index)
    blank.lastIndex = match.index + 1
  }
  let nextBlank = 0
  // WHY a list of runs: the closing run of a span is the next run of the same
  // length. One list for each length, with a cursor, gives it in a time that
  // grows with the number of runs and not with the length of the text.
  const byLength = new Map<number, number[]>()
  const cursor = new Map<number, number>()
  const ticks = /`+/g
  for (let match = ticks.exec(text); match !== null; match = ticks.exec(text)) {
    const list = byLength.get(match[0].length)
    if (list === undefined) byLength.set(match[0].length, [match.index])
    else list.push(match.index)
  }
  const pieces: string[] = []
  let copied = 0
  let index = 0
  while (index < text.length) {
    const char = text[index]
    if (char === "\\") {
      index += 2
      continue
    }
    if (char !== "`") {
      index += 1
      continue
    }
    let run = 1
    while (text[index + run] === "`") run += 1
    while (nextBlank < blankLines.length && (blankLines[nextBlank] ?? 0) < index) nextBlank += 1
    const limit = nextBlank < blankLines.length ? (blankLines[nextBlank] ?? text.length) : text.length
    const list = byLength.get(run) ?? []
    let position = cursor.get(run) ?? 0
    while (position < list.length && (list[position] ?? 0) < index + run) position += 1
    cursor.set(run, position)
    const close = list[position]
    if (close === undefined || close >= limit) {
      index += run
      continue
    }
    pieces.push(text.slice(copied, index), " ".repeat(close + run - index))
    copied = close + run
    index = copied
  }
  pieces.push(text.slice(copied))
  return pieces.join("")
}

// The end of an alt text: the `]` that matches the `[` before `start`.
// Nested brackets and escaped brackets are allowed.
function altEnd(text: string, start: number, budget: Budget): number {
  let depth = 0
  const stop = Math.min(text.length, start + MAX_ALT_LENGTH)
  let found = -1
  let index = start
  for (; index < stop; index++) {
    const char = text[index]
    if (char === "\\") {
      index += 1
    } else if (char === "[") {
      depth += 1
    } else if (char === "]") {
      if (depth === 0) {
        found = index
        break
      }
      depth -= 1
    }
  }
  budget.left -= index - start + 1
  return found
}

function skipSpace(text: string, from: number): number {
  let index = from
  while (index < text.length && /[ \t\r\n]/.test(text[index] ?? "")) index += 1
  return index
}

// The destination of an inline image after `(`: `path`, `path "title"`,
// `<path with spaces>`, `<path> 'title'`. Returns the text and the index after
// the closing `)`. For a text that is no inline image, `src` is null and `end`
// is the index where the read stopped, so the caller can count the work.
function parseDestination(text: string, from: number): { src: string | null; end: number } {
  let index = skipSpace(text, from)
  let raw = ""
  if (text[index] === "<") {
    const stop = Math.min(text.length, index + 1 + MAX_DESTINATION_LENGTH)
    let at = index + 1
    for (; at < stop; at++) {
      const char = text[at]
      if (char === "\\") {
        at += 1
        continue
      }
      if (char === "\n" || char === "<") return { src: null, end: at }
      if (char === ">") break
    }
    if (text[at] !== ">") return { src: null, end: at }
    raw = text.slice(index + 1, at)
    index = at + 1
  } else {
    const stop = Math.min(text.length, index + MAX_DESTINATION_LENGTH)
    let depth = 0
    let at = index
    for (; at < stop; at++) {
      const char = text[at] ?? ""
      if (char === "\\") {
        at += 1
        continue
      }
      if (/[ \t\r\n]/.test(char) || char.charCodeAt(0) < 0x20) break
      if (char === "(") depth += 1
      else if (char === ")") {
        if (depth === 0) break
        depth -= 1
      }
    }
    if (at >= stop && stop < text.length) return { src: null, end: at }
    raw = text.slice(index, at)
    index = at
  }
  const afterDestination = index
  index = skipSpace(text, index)
  const opener = text[index]
  if (index > afterDestination && (opener === '"' || opener === "'" || opener === "(")) {
    const closer = opener === "(" ? ")" : opener
    const stop = Math.min(text.length, index + 1 + MAX_TITLE_LENGTH)
    let at = index + 1
    for (; at < stop; at++) {
      const char = text[at]
      if (char === "\\") {
        at += 1
        continue
      }
      if (char === closer) break
    }
    if (text[at] !== closer) return { src: null, end: at }
    index = skipSpace(text, at + 1)
  }
  if (text[index] !== ")") return { src: null, end: index }
  return { src: unescapeMarkdownText(raw), end: index + 1 }
}

// The paths of `![alt](path)` images, also inside `[![alt](path)](link)`.
function markdownImageSources(text: string, add: (src: string) => boolean, budget: Budget): void {
  let from = 0
  while (budget.left > 0) {
    const at = text.indexOf("![", from)
    if (at === -1) return
    from = at + 2
    if (at > 0 && text[at - 1] === "\\") continue
    const end = altEnd(text, at + 2, budget)
    if (end === -1 || text[end + 1] !== "(") continue
    const parsed = parseDestination(text, end + 2)
    budget.left -= parsed.end - end
    if (parsed.src === null) continue
    if (add(parsed.src)) return
    from = parsed.end
  }
}

// The `src` of each `<img>` tag. The read is lenient: any order of
// attributes, double or single quotes, and no width needed. The editor shows
// only its own form as a picture, but another app shows any `<img>` tag, and a
// picture that a file names must reach the hub.
function htmlImageSources(text: string, add: (src: string) => boolean, budget: Budget): void {
  const start = /<img(?=[\s/>])/gi
  for (let match = start.exec(text); match !== null && budget.left > 0; match = start.exec(text)) {
    const bodyStart = match.index + match[0].length
    const stop = Math.min(text.length, bodyStart + MAX_TAG_LENGTH)
    let at = bodyStart
    let quote = ""
    for (; at < stop; at++) {
      const char = text[at] ?? ""
      // A tag of the Markdown text never crosses a blank line.
      if (char === "\n" && /^[ \t\r]*\n/.test(text.slice(at + 1, at + 40))) break
      if (quote !== "") {
        if (char === quote) quote = ""
      } else if (char === '"' || char === "'") {
        quote = char
      } else if (char === ">") {
        break
      }
    }
    budget.left -= at - match.index + 1
    if (at >= stop || text[at] !== ">") continue
    const attributes = text.slice(bodyStart, at)
    const attribute = /([^\s"'<>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g
    for (let found = attribute.exec(attributes); found !== null; found = attribute.exec(attributes)) {
      if ((found[1] ?? "").toLowerCase() !== "src") continue
      const value = found[2] ?? found[3] ?? found[4]
      if (value !== undefined && add(unescapeMarkdownText(value))) return
      break
    }
    start.lastIndex = at + 1
  }
}

// Each key, then its ink copy key. A key with no copy (not a png, a copy
// already, or a copy that is no safe key) stays alone. No key twice.
export function pictureKeysWithInk(keys: readonly string[]): string[] {
  const all: string[] = []
  const seen = new Set<string>()
  for (const key of keys) {
    for (const next of [key, inkKeyOf(key)]) {
      if (next === null || seen.has(next)) continue
      seen.add(next)
      all.push(next)
    }
  }
  return all
}

// The picture keys that a Markdown text names, in this order: the images
// `![alt](path)`, then the `<img>` tags. Each key shows once. A fenced code
// block and a code span give no key. A web address, a `data:` address, a `#`
// link, a path with no image extension, a dropped image of 35A (`images/<name>`)
// and a refused path give no key. `limit` stops the list (a hostile file).
export function pictureKeysOfMarkdown(text: string, folder: string, limit: number = MAX_PICTURE_REFERENCES): string[] {
  const body = maskCodeSpans(maskFences(text))
  const keys: string[] = []
  const seen = new Set<string>()
  // True when the list is full.
  const add = (src: string): boolean => {
    for (const key of pictureKeysOfSrc(src, folder)) {
      if (seen.has(key)) continue
      if (keys.length >= limit) return true
      seen.add(key)
      keys.push(key)
    }
    return keys.length >= limit
  }
  const budget: Budget = { left: 8 * body.length + 10_000 }
  markdownImageSources(body, add, budget)
  if (keys.length < limit) htmlImageSources(body, add, budget)
  return keys
}
