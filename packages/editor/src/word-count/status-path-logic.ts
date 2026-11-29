import { cleanFileNameOf, groupFolderNameOf } from "../images/picture-path"

// Unit 38J (Q-A 38.2): the path of the open document, shown at the left of the
// status line after the word count. These rules are pure. The bar and the
// source (`status-path-source.ts`) only call them.

// The file name of a document with no usable title, as the desktop app writes
// it (`UNTITLED_FILE_BASE` in `folder-plan.ts`).
const UNTITLED_FILE_BASE = "Untitled"

// The desktop app keeps this folder name for the dropped images. A group with
// this name gets "images 2" (`RESERVED_IMAGES_FOLDER` in `folder-plan.ts`).
const RESERVED_IMAGES_FOLDER = "images"

// WHY the relative path: the web app and the iPad have no sync folder, but
// they know the title and the group name. They build the path that the
// desktop app would write below the sync folder. They cannot know a number
// that the desktop adds after a name clash ("Notes 2.md"), so the iPad path
// can differ from the disk in that one case.
export function relativeStatusPath(title: string, groupName: string | null): string {
  const file = `${cleanFileNameOf(title, UNTITLED_FILE_BASE)}.md`
  if (groupName === null) return file
  let folder = groupFolderNameOf(groupName)
  if (folder.toLowerCase() === RESERVED_IMAGES_FOLDER) folder = `${folder} 2`
  return `${folder}/${file}`
}

export interface StatusPathInput {
  // True in the desktop app, where the main process knows the real path.
  onDesktop: boolean
  // The answer of the main process: an absolute path, or null.
  hostPath: string | null
  // The title in the index, or null when the document is not in the index.
  title: string | null
  // The name of the group, or null for a document with no group.
  groupName: string | null
}

// The text of the path for the status line, or null when nothing is known.
// The desktop shows the real path only. A browser tab and the iPad show the
// relative path from the title and the group.
export function resolveStatusPath(input: StatusPathInput): string | null {
  if (input.onDesktop) return input.hostPath !== null && input.hostPath !== "" ? input.hostPath : null
  if (input.title === null) return null
  return relativeStatusPath(input.title, input.groupName)
}

export interface StatusPathParts {
  // Everything before the last slash. It can shrink to "..." in a narrow bar.
  head: string
  // The last slash and the file name. It never shrinks before the head is gone.
  tail: string
}

// The middle ellipsis rule: the start of the path and the file name stay, the
// middle goes first. The view gives `head` a CSS `text-overflow: ellipsis` and
// `tail` no shrink, so the bar needs no measure of text.
export function splitStatusPath(path: string): StatusPathParts {
  const slash = path.lastIndexOf("/")
  if (slash <= 0) return { head: "", tail: path }
  return { head: path.slice(0, slash), tail: path.slice(slash) }
}

// The text that the click copies and the hover title shows.
export function copiedMessage(copied: boolean): string {
  return copied ? "Path copied" : "The path was not copied"
}
