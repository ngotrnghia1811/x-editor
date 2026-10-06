// Unit 24C, O1: quick open selects the first match of the typed text after
// it opened a document for a text match. Unit 27B moves the steps here, with
// the frame clock passed in, so `tests/reveal-match.test.ts` runs them under
// plain Node.

// How many frames the reveal waits for the document text. WHY a wait:
// `y-prosemirror` draws the text of a new session one timer after the bind,
// so the first frame can still show an empty document.
export const REVEAL_MAX_FRAMES = 30

export interface RevealSteps<M> {
  // The first match in the document now, or null.
  find(): M | null
  // Selects the match, scrolls to it, and focuses the editor.
  select(match: M): void
  // Runs `callback` on the next animation frame.
  nextFrame(callback: () => void): void
  // True when the session closed.
  isGone(): boolean
}

// Unit 27B fix: the selection comes one frame after the text shows, not in
// the same frame. WHY: the list item view of Crepe
// (`@milkdown/components/src/list-item-block/view.ts`) keeps the selection
// of the moment it mounts, and puts it back in a `requestAnimationFrame`.
// In a document with a list, that frame ran after the reveal and moved the
// selection back to the start of the document. A frame that the reveal asks
// for after the mount runs after the frame of the list item. The match is
// found again in that frame, so an edit in between cannot shift it.
export function revealWhenReady<M>(steps: RevealSteps<M>, maxFrames: number = REVEAL_MAX_FRAMES): void {
  let frames = 0
  const attempt = (): void => {
    if (steps.isGone()) return
    if (steps.find()) {
      steps.nextFrame(() => {
        if (steps.isGone()) return
        const match = steps.find()
        if (match) steps.select(match)
      })
      return
    }
    frames += 1
    if (frames < maxFrames) steps.nextFrame(attempt)
  }
  attempt()
}
