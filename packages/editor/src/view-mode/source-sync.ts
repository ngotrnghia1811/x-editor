import { droppedWords, mergeThreeWay, textChanges, wordsOf, type TextChange } from "./text-merge"

// Unit 28B: the two-way link between the editable Markdown source and the
// document. No DOM and no editor here, so `tests/source-sync.test.ts` runs
// it under plain Node with fake timers and two Y.Docs.
//
// The rule, in four parts:
// 1. `base` is the document Markdown that the source text agrees with. The
//    source is "dirty" while the user typed text that is not in the
//    document yet, that is, while the source text differs from `base`.
// 2. Document to source (`follow`): after a local edit in the editor or a
//    remote edit, the source gets the new document Markdown. A clean
//    source takes it as it is. A dirty source takes the three-way merge of
//    `base`, the typed text, and the new document Markdown, so both texts
//    stay. Only the changed characters change, so the caret and the scroll
//    stay.
// 3. Source to document (`apply`): after a pause in the typing, the source
//    text goes into the document. The host parses it and replaces only the
//    changed blocks (`block-apply.ts`).
// 4. Standard form: after the apply, the source gets the Markdown of the
//    document where it differs, for example "+ item" becomes "* item".
//    This runs only after a pause, never while the user types. Markdown
//    that the document has no place for, for example a link reference
//    definition, stays in the source with a notice, and the document
//    leaves it out.

// The wait after the last typed key before the source goes into the
// document. WHY 600 ms: a fast typist makes about 8 key presses a second,
// and a short stop inside a word is under half a second. The document then
// follows within about one second of the last key.
export const SOURCE_APPLY_PAUSE_MS = 600

// The wait after a document change before the source follows. The same
// reason as the 200 ms of the old read-only pane: a run of typing in the
// editor becomes one serialization.
export const SOURCE_FOLLOW_DELAY_MS = 150

export type SourceWriteOrigin = "document" | "rewrite"

export interface SourceSyncHost {
  // The stored-form Markdown of the document now (with its frontmatter).
  readDocument(): string
  // Puts `markdown` into the document as one edit, and returns the
  // stored-form Markdown of the document after it. Throws when the text
  // does not parse. The document must not change then.
  applySource(markdown: string): string
  readSource(): string
  // Changes the source text with these edits. They are not typing, so the
  // source undo history must leave them out.
  writeSource(changes: readonly TextChange[], origin: SourceWriteOrigin): void
  // True while an input method composes text in the source. No write and
  // no apply happens then.
  isComposing(): boolean
  // The words of the typed text that the document did not keep. The source
  // keeps that text.
  onDropped?(words: readonly string[]): void
  // The source text did not parse. The document stayed as it was.
  onApplyFailed?(error: unknown): void
  // Both sides changed the same text. The source keeps both versions.
  onConflict?(count: number): void
  // The time of one parse and apply, in milliseconds.
  onApplied?(milliseconds: number): void
}

export interface SourceSyncOptions {
  pauseMs?: number
  followMs?: number
  now?: () => number
}

export interface SourceSync {
  // Turns the link on (Source or Side by side) or off (Editor). On: the
  // source gets the document Markdown now. Off: a pending apply runs first.
  setActive(active: boolean): void
  isActive(): boolean
  // The user typed in the source.
  noteSourceEdit(): void
  // The document changed: a local edit in the editor, a remote edit, or a
  // change of the theme or the frontmatter.
  noteDocumentChange(): void
  // Runs a pending apply now, for example before an export, a copy, a
  // version restore, a document switch, or a page close.
  flush(): void
  // True while typed text waits for the apply.
  isDirty(): boolean
  destroy(): void
}

export function createSourceSync(host: SourceSyncHost, options: SourceSyncOptions = {}): SourceSync {
  const pauseMs = options.pauseMs ?? SOURCE_APPLY_PAUSE_MS
  const followMs = options.followMs ?? SOURCE_FOLLOW_DELAY_MS
  const now = options.now ?? (() => Date.now())
  let active = false
  let base = ""
  let applyTimer: ReturnType<typeof setTimeout> | undefined
  let followTimer: ReturnType<typeof setTimeout> | undefined

  function cancelApply(): void {
    if (applyTimer === undefined) return
    clearTimeout(applyTimer)
    applyTimer = undefined
  }

  function cancelFollow(): void {
    if (followTimer === undefined) return
    clearTimeout(followTimer)
    followTimer = undefined
  }

  function write(next: string, origin: SourceWriteOrigin): void {
    const changes = textChanges(host.readSource(), next)
    if (changes.length > 0) host.writeSource(changes, origin)
  }

  // Part 2 of the rule.
  function follow(): void {
    cancelFollow()
    if (!active) return
    const theirs = host.readDocument()
    if (theirs === base) return
    const ours = host.readSource()
    if (ours === base) {
      write(theirs, "document")
    } else {
      const merged = mergeThreeWay(base, ours, theirs)
      if (merged.conflicts > 0) host.onConflict?.(merged.conflicts)
      write(merged.text, "document")
    }
    base = theirs
  }

  // Parts 3 and 4 of the rule.
  function apply(): void {
    cancelApply()
    if (!active) return
    // The document changes that wait for `follow` go into the source
    // first, so the apply never writes over them.
    follow()
    const source = host.readSource()
    if (source === base) return
    const started = now()
    let kept: string
    try {
      kept = host.applySource(source)
    } catch (error) {
      host.onApplyFailed?.(error)
      return
    }
    host.onApplied?.(now() - started)
    base = kept
    const dropped = droppedWords(source, kept, Number.POSITIVE_INFINITY)
    const changes = textChanges(source, kept)
    if (dropped.length === 0) {
      if (changes.length > 0) host.writeSource(changes, "rewrite")
      return
    }
    // Markdown that the document has no place for: the standard form
    // leaves out the edits that remove it, so the text stays in the source
    // where the user can see it, fix it, or copy it. The source then stays
    // dirty, and each pause tells the user again.
    host.onDropped?.(dropped.slice(0, 5))
    const droppedSet = new Set(dropped)
    const rewrites = changes.filter((change) => !wordsOf(source.slice(change.from, change.to)).some((word) => droppedSet.has(word)))
    if (rewrites.length > 0) host.writeSource(rewrites, "rewrite")
  }

  function scheduleApply(): void {
    cancelApply()
    applyTimer = setTimeout(() => {
      applyTimer = undefined
      // An input method still composes: wait for one more pause.
      if (host.isComposing()) scheduleApply()
      else apply()
    }, pauseMs)
  }

  return {
    setActive(next: boolean): void {
      if (next === active) return
      if (!next) {
        apply()
        cancelFollow()
        active = false
        return
      }
      active = true
      base = host.readDocument()
      write(base, "document")
    },

    isActive: () => active,

    noteSourceEdit(): void {
      if (!active) return
      scheduleApply()
    },

    noteDocumentChange(): void {
      if (!active || followTimer !== undefined) return
      followTimer = setTimeout(() => {
        followTimer = undefined
        if (host.isComposing()) {
          // The same wait as the apply: an input method owns the text.
          followTimer = setTimeout(follow, followMs)
          return
        }
        follow()
      }, followMs)
    },

    flush(): void {
      if (!active) return
      if (applyTimer !== undefined) apply()
      else follow()
    },

    isDirty: () => active && host.readSource() !== base,

    destroy(): void {
      cancelApply()
      cancelFollow()
      active = false
    },
  }
}
