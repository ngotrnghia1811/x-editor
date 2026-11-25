// Unit 35B: the drag of a row of the Opened section into a group (Q-A 14.7,
// "Drag keeps the link"). The row becomes a normal synced document in that
// group. The document keeps the two-way link to the original file. Only this
// Mac writes the file. Other machines get a normal document.
//
// The order of the steps keeps the file and the text safe when one step
// fails:
// 1. The open edit goes to the file first, so the file holds the last text.
// 2. The state of the local room goes into a NEW room with a new id. The old
//    room stays as it is.
// 3. The main process moves the link to the new id. It writes nothing.
//    From here the document exists on this Mac.
// 4. The document enters the index, in the group that the user chose.
// 5. The new document opens, and the old local room is cleared.
// A failure before step 3 leaves the row of the Opened section untouched.
// Every effect is a dependency, so `tests/opened-convert.test.ts` checks the
// order under plain Node.

export type ConvertTarget = { kind: "group"; groupId: string } | { kind: "ungrouped" }

export interface RoomCopy {
  // The whole Yjs state of the local room.
  state: Uint8Array
  // The Export Markdown text of the room now.
  text: string
}

export interface ConvertDependencies {
  // The name of the row, or null when the main process does not list it.
  nameOf(openedId: string): string | null
  hasGroup(groupId: string): boolean
  newId(): string
  // Sends the edit that waits for the open row to the file.
  flushOpen(openedId: string): Promise<void>
  // The state and the text of the room of the row. Null when the room cannot
  // be read.
  readRoom(openedId: string): Promise<RoomCopy | null>
  // Writes the state into the local copy of a new room and sends it to the
  // hub, as the undo of a delete does.
  seedRoom(documentId: string, state: Uint8Array): Promise<void>
  // Moves the link of the file to the new id. False when the main process
  // refuses.
  moveLink(openedId: string, documentId: string, text: string): Promise<boolean>
  // Removes a new room that no entry uses, after a refused link.
  discardRoom(documentId: string): Promise<void>
  addToIndex(documentId: string, title: string, groupId: string | null): void
  // Opens the new document. Closes the open row when it is the one.
  openDocument(documentId: string): Promise<void>
  // Clears the local copy of the old room. Never rejects.
  clearOldRoom(openedId: string): Promise<void>
  titleOfFile(name: string): string
  log(message: string): void
}

export type ConvertResult = { ok: true; documentId: string } | { ok: false; message: string }

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

export const CONVERT_REFUSED = "x-editor did not link the file to the document. The row stays in the Opened section."

export async function convertOpenedEntry(openedId: string, target: ConvertTarget, deps: ConvertDependencies): Promise<ConvertResult> {
  const name = deps.nameOf(openedId)
  if (name === null) return { ok: false, message: "x-editor does not list this file any more." }
  if (target.kind === "group" && !deps.hasGroup(target.groupId)) return { ok: false, message: "The group is not in x-editor any more." }
  const groupId = target.kind === "group" ? target.groupId : null

  let copy: RoomCopy | null
  let documentId: string
  try {
    await deps.flushOpen(openedId)
    copy = await deps.readRoom(openedId)
    if (copy === null) return { ok: false, message: "x-editor could not read the text of the row. The row stays in the Opened section." }
    documentId = deps.newId()
    await deps.seedRoom(documentId, copy.state)
  } catch (error) {
    deps.log(`[x-editor] opened files: the drag did not start: ${describe(error)}`)
    return { ok: false, message: `x-editor could not make the document. The row stays in the Opened section. ${describe(error)}` }
  }

  let moved = false
  try {
    moved = await deps.moveLink(openedId, documentId, copy.text)
  } catch (error) {
    deps.log(`[x-editor] opened files: the link did not move: ${describe(error)}`)
  }
  if (!moved) {
    await deps.discardRoom(documentId).catch((error: unknown) => deps.log(`[x-editor] opened files: the new room did not clear: ${describe(error)}`))
    return { ok: false, message: CONVERT_REFUSED }
  }

  // The link belongs to the new id now. A failure below keeps the text on
  // this Mac, so the message says what is left to do.
  try {
    deps.addToIndex(documentId, deps.titleOfFile(name), groupId)
    await deps.openDocument(documentId)
  } catch (error) {
    deps.log(`[x-editor] opened files: the document did not open: ${describe(error)}`)
    return { ok: false, message: `x-editor made the document, but it did not open. ${describe(error)}` }
  }
  await deps.clearOldRoom(openedId)
  return { ok: true, documentId }
}
