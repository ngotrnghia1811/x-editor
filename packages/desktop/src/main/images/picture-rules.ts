import { isPictureKey } from "@x-editor/hub"

// Unit 35C (Q-A 19.5): the pure rules of the picture sync between this Mac,
// its sync folder, and the hub. No file here touches the disk, the network
// or `electron`, so `tests/picture-rules.test.ts` runs every rule.
//
// A picture is a file of the sync folder that an open document shows by its
// relative path, for example `blog-figures/fig.png`. The same path is the key
// of the hub copy.

// The most picture paths that one page asks for. WHY a cap: a hostile page
// must not make the main process watch thousands of files. WHY 800: a document
// in a group asks for two paths for one picture (unit 35D), the one next to
// the .md file and the one from the top of the sync folder. Unit 38K adds the
// ink copy path of each png path (`<name> (ink).png`), so a png picture in a
// group asks for four paths. The cap counts every path, so it doubled from 400:
// the same number of pictures fits as before, and an ink copy path never
// pushes out the path of a real picture.
export const MAX_PICTURE_REFERENCES = 800

// A picture path list from the page, or null when the list is not valid.
// A repeated path counts once.
export function readPictureReferences(value: unknown): string[] | null {
  if (!Array.isArray(value) || value.length > MAX_PICTURE_REFERENCES) return null
  const keys: string[] = []
  const seen = new Set<string>()
  for (const item of value as unknown[]) {
    if (typeof item !== "string" || !isPictureKey(item)) return null
    if (seen.has(item)) continue
    seen.add(item)
    keys.push(item)
  }
  return keys
}

// The facts of one picture. Each hash is the SHA-256 of the bytes, or null
// when the file does not exist there.
// - `record` is the last hash that this Mac and the hub both had. Null when
//   this Mac never synced the picture.
// - `local` is the file of this Mac.
// - `hub` is the copy on the hub.
export interface PictureFacts {
  record: string | null
  local: string | null
  hub: string | null
}

// - none: the picture is missing on both sides.
// - same: both sides hold the same bytes.
// - send: this Mac changed the file, or the hub has none. Put it on the hub.
// - fetch: the hub has it, and this Mac has no file or an unchanged old one.
// - conflict: both sides changed, or this Mac holds a file that it never
//   synced and that differs from the hub. Touch neither side.
export type PictureAction = "none" | "same" | "send" | "fetch" | "conflict"

// WHY a record and not the file time: another app (x-pdf, a drawing tool, the
// Finder) may write or touch the file at any time. The record is the one
// thing that tells "I changed this file" from "the hub changed". A file that
// differs from its record AND from the hub is never overwritten: the user
// decides (Q-A 19.5).
export function decidePicture(facts: PictureFacts): PictureAction {
  const { record, local, hub } = facts
  if (local === null && hub === null) return "none"
  if (local === hub) return "same"
  if (hub === null) return "send"
  if (local === null) return "fetch"
  // Both exist and differ.
  if (record === hub) return "send"
  if (record === local) return "fetch"
  return "conflict"
}

// The version of a file: its size and its time. A changed file gets another
// version, so the page loads the new bytes. An empty text means no file.
export function pictureVersion(facts: { size: number; mtimeMs: number } | null): string {
  if (facts === null) return ""
  return `${facts.size}-${Math.floor(facts.mtimeMs)}`
}

// WHY two passes: a tool may still write the file. A send waits until the
// size and the time stayed the same for two passes in a row, so a half
// written file never goes to the hub.
export function isStable(previous: string | undefined, current: string): boolean {
  return previous !== undefined && previous === current && current !== ""
}

// The line of Settings, Folder for a picture that this Mac keeps as it is.
export const PICTURE_CONFLICT_REASON = "Differs from the hub copy. x-editor changed neither."
