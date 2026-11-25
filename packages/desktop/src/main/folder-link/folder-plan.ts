// Unit 34C-1: the names and the places of the files in the linked folder.
// No `fs` and no `electron` here, so `tests/folder-plan.test.ts` checks each
// rule under plain Node. `./folder-link-service.ts` reads the disk and gives
// the facts to these functions.
//
// The rules (Q-A 9.5 "Keep all"):
// - A document with no group sits at the top of the folder. Each custom
//   group is one subfolder with the name of the group. No deeper folders.
// - The file name is the title and ".md". A character that a file name
//   cannot hold becomes "-".
// - A second document with the same name in the same folder gets " 2", then
//   " 3". The order is `createdAt`, then the id, so the same documents give
//   the same names on every run and on every machine.

// One document of the synced index, as the page sends it. The shape must
// match `packages/editor/src/folder-link/host-folder-bridge.ts`.
export interface LayoutDocument {
  id: string
  title: string
  // The id of the custom group, or null. An id that names no group of the
  // layout counts as no group, the rule of `effectiveGroupId` in the editor.
  groupId: string | null
  createdAt: number
}

export interface LayoutGroup {
  id: string
  name: string
  // The place of the group in the sidebar, smallest first.
  order: number
}

export interface FolderLayout {
  documents: LayoutDocument[]
  groups: LayoutGroup[]
}

// The place of each group folder and of each file, relative to the linked
// folder, with "/" between the parts.
export interface FolderPlan {
  groups: Map<string, string>
  documents: Map<string, string>
}

// Who holds a relative path now. `"free"`: nothing is there. `"foreign"`: a
// file or a folder that this machine did not write, so it belongs to the
// user and is never replaced. `{ owner }`: a file or a folder of the hidden
// list. `fixed: true` means that it cannot move away now, for example a file
// that another app changed.
export type PathHolder = "free" | "foreign" | { owner: string; fixed: boolean }

export const MARKDOWN_EXTENSION = ".md"
export const UNTITLED_FILE_BASE = "Untitled"
export const UNNAMED_GROUP_FOLDER = "Group"

// WHY a limit: macOS and Linux take 255 bytes for one name. 120 characters
// of 4 bytes each, " 999" and ".md" stay under it.
export const MAX_NAME_LENGTH = 120

// The characters that a file name on macOS, Linux, or a shared disk cannot
// hold, and the control characters.
// eslint-disable-next-line no-control-regex
const BAD_NAME_CHARACTERS = /[/\\:*?"<>|\u0000-\u001f\u007f]/g

// The name of one file or folder from a title. `fallback` is the name for a
// title with no usable character.
export function cleanName(title: string, fallback: string): string {
  let name = title.normalize("NFC").replace(BAD_NAME_CHARACTERS, "-").trim()
  // WHY: Finder and the file manager hide a name that starts with a dot, and
  // step 34C-2 leaves hidden files alone.
  name = name.replace(/^\.+/, "-")
  if (name === "") return fallback
  const characters = Array.from(name)
  if (characters.length > MAX_NAME_LENGTH) name = characters.slice(0, MAX_NAME_LENGTH).join("").trimEnd()
  return name === "" ? fallback : name
}

export function fileBaseName(title: string): string {
  return cleanName(title, UNTITLED_FILE_BASE)
}

// Unit 35A (Q-A 14.4): the folder of the dropped images. It is the app's own
// folder, never a group. A group with this name gets the next free name
// ("images 2"). The hub keeps the same name in `IMAGES_FOLDER_NAME`, and
// `tests/image-folder-rule.test.ts` checks that the two stay equal.
export const RESERVED_IMAGES_FOLDER = "images"

export function groupFolderName(name: string): string {
  return cleanName(name, UNNAMED_GROUP_FOLDER)
}

// The name with its number: "Notes", "Notes 2", "Notes 3".
export function numberedName(base: string, number: number): string {
  return number <= 1 ? base : `${base} ${number}`
}

// WHY lower case: the default disk of macOS (APFS) and most shared disks
// treat "Notes.md" and "notes.md" as one file.
export function pathKey(relativePath: string): string {
  return relativePath.normalize("NFC").toLowerCase()
}

export function joinRelative(folder: string, name: string): string {
  return folder === "" ? name : `${folder}/${name}`
}

// True when `holder` lets `owner` take the path. A path of another entry of
// the hidden list is free when that entry can move away, because the plan
// moves it in the same pass.
function usable(holder: PathHolder, owner: string): boolean {
  if (holder === "free") return true
  if (holder === "foreign") return false
  return holder.owner === owner || !holder.fixed
}

function byOrderThenId(a: LayoutGroup, b: LayoutGroup): number {
  return a.order - b.order || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
}

function byCreatedThenId(a: LayoutDocument, b: LayoutDocument): number {
  return a.createdAt - b.createdAt || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
}

// The first numbered name that is not taken in this pass and that `holderOf`
// lets `owner` use.
function pickName(base: string, extension: string, folder: string, owner: string, taken: Set<string>, holderOf: (relativePath: string) => PathHolder): string {
  for (let number = 1; ; number += 1) {
    const candidate = joinRelative(folder, `${numberedName(base, number)}${extension}`)
    const key = pathKey(candidate)
    if (taken.has(key)) continue
    if (!usable(holderOf(candidate), owner)) continue
    taken.add(key)
    return candidate
  }
}

// The place of every group folder and every file. `holderOf` tells who holds
// a path on the disk now.
export function planFolder(layout: FolderLayout, holderOf: (relativePath: string) => PathHolder): FolderPlan {
  const groups = new Map<string, string>()
  // The images folder holds the top name "images" before any group takes it.
  const takenTop = new Set<string>([pathKey(RESERVED_IMAGES_FOLDER)])
  for (const group of [...layout.groups].sort(byOrderThenId)) {
    groups.set(group.id, pickName(groupFolderName(group.name), "", "", `group:${group.id}`, takenTop, holderOf))
  }
  // A file at the top and a folder share one set of names, because "Notes"
  // and "Notes.md" differ, but a folder "Notes.md" would hide the file.
  const takenByFolder = new Map<string, Set<string>>([["", takenTop]])
  const documents = new Map<string, string>()
  for (const document of [...layout.documents].sort(byCreatedThenId)) {
    const folder = (document.groupId !== null ? groups.get(document.groupId) : undefined) ?? ""
    let taken = takenByFolder.get(folder)
    if (!taken) {
      taken = new Set<string>()
      takenByFolder.set(folder, taken)
    }
    documents.set(document.id, pickName(fileBaseName(document.title), MARKDOWN_EXTENSION, folder, document.id, taken, holderOf))
  }
  return { groups, documents }
}

// Unit 34G: a folder on the disk that becomes the folder of a group of the
// layout with no record. `fromRecord` names the record of a group that left
// the layout, for example a group that joined another group on a second Mac.
export interface GroupFolderAdoption {
  groupId: string
  path: string
  fromRecord?: string
}

// Unit 34G (Q-A 20.2): a folder whose name equals a group joins that group.
// Each group of the layout with no record takes the folder of its name when
// that folder is on the disk and no record of the layout holds it. WHY: the
// plan then gives the group that folder, and never "Notes 2" next to the
// folder "Notes" of the user. No file moves and no folder gets a new name.
// The first group in plan order wins, the group that gets the name without
// " 2". `skip` holds path keys that a job of the page holds now.
export function adoptGroupFolders(groups: readonly LayoutGroup[], records: readonly { id: string; path: string }[], folders: readonly string[], skip: ReadonlySet<string> = new Set()): GroupFolderAdoption[] {
  const inLayout = new Set(groups.map((group) => group.id))
  const recorded = new Set<string>()
  const held = new Set<string>()
  const stale = new Map<string, string>()
  for (const record of records) {
    const key = pathKey(record.path)
    if (inLayout.has(record.id)) {
      recorded.add(record.id)
      held.add(key)
    } else if (!stale.has(key)) {
      stale.set(key, record.id)
    }
  }
  const free = new Map<string, string>()
  for (const folder of folders) {
    const key = pathKey(folder)
    if (!held.has(key) && !skip.has(key) && !free.has(key) && isSafeRelativePath(folder) && !folder.includes("/")) free.set(key, folder)
  }
  const adoptions: GroupFolderAdoption[] = []
  for (const group of [...groups].sort(byOrderThenId)) {
    if (recorded.has(group.id)) continue
    const key = pathKey(groupFolderName(group.name))
    const folder = free.get(key)
    if (folder === undefined) continue
    free.delete(key)
    const fromRecord = stale.get(key)
    adoptions.push({ groupId: group.id, path: folder, ...(fromRecord !== undefined ? { fromRecord } : {}) })
  }
  return adoptions
}

// The folder part of a relative path, "" for the top.
export function parentOf(relativePath: string): string {
  const index = relativePath.lastIndexOf("/")
  return index < 0 ? "" : relativePath.slice(0, index)
}

// True for a relative path with only plain parts: no "..", no ".", no empty
// part, and at most one folder. WHY: a broken hidden list must never make
// the app write outside the linked folder.
export function isSafeRelativePath(relativePath: string): boolean {
  if (relativePath === "" || relativePath.startsWith("/") || relativePath.includes("\\")) return false
  const parts = relativePath.split("/")
  if (parts.length > 2) return false
  return parts.every((part) => part !== "" && part !== "." && part !== ".." && !part.includes("\u0000"))
}
