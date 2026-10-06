import * as Y from "yjs"
import { extractPlainText, PROSEMIRROR_FRAGMENT_NAME } from "../search/plain-text"

// Unit 27B, S4: the text of a hub version, and the restore of its body into
// the open document. No DOM code, so `tests/version-body.test.ts` runs it
// under plain Node with two real `Y.Doc` objects.

// The origin of the restore transaction. WHY a name of its own: the editor
// binding (`ySyncPlugin`) then takes the change as a change from outside and
// draws it (`collab/foreign-change.ts`), and the local undo stack
// (`Y.UndoManager`) leaves it out. The user undoes a restore with the
// version that the hub saved just before it.
export const VERSION_RESTORE_ORIGIN = "x-editor-version-restore"

// The plain text of a version, the same text as the search reads. Null when
// the state does not parse.
export function versionText(state: Uint8Array): string | null {
  const doc = new Y.Doc()
  try {
    Y.applyUpdate(doc, state)
    return extractPlainText(doc)
  } catch {
    return null
  } finally {
    doc.destroy()
  }
}

// Puts the body of a version into `doc` as ONE Yjs transaction: the blocks
// of the body now go, and copies of the blocks of the version come in. A
// transaction gives one update, so every machine gets the restore as one
// normal synced edit, and never sees a document with no body.
//
// Only the body changes. The `meta` map (the theme and the other front
// matter) stays, and the title stays in the document index. A title that
// the user did not type follows the first heading of the body, as after
// any edit.
//
// WHY copies and not the old items: an item of Yjs belongs to one document
// and one client. `clone()` makes new items with the same content, and this
// machine writes them as its own edit. Throws when the state does not parse,
// before `doc` changes.
export function replaceBodyWithVersion(doc: Y.Doc, state: Uint8Array, origin: unknown = VERSION_RESTORE_ORIGIN): void {
  const source = new Y.Doc()
  try {
    Y.applyUpdate(source, state)
    // A hook holds no text, and the editor binding (`y-prosemirror`) never
    // writes one.
    const copies = source
      .getXmlFragment(PROSEMIRROR_FRAGMENT_NAME)
      .toArray()
      .filter((node): node is Y.XmlElement | Y.XmlText => !(node instanceof Y.XmlHook))
      .map((node) => node.clone())
    const body = doc.getXmlFragment(PROSEMIRROR_FRAGMENT_NAME)
    doc.transact(() => {
      body.delete(0, body.length)
      body.insert(0, copies)
    }, origin)
  } finally {
    source.destroy()
  }
}
