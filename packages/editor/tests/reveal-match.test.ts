import { describe, expect, it } from "vitest"
import { REVEAL_MAX_FRAMES, revealWhenReady } from "../src/search/reveal-match"

// Unit 27B: Enter on a text match of quick open opened the document, but did
// not select the word when the document held a list. The cause: the list
// item view of Crepe (`@milkdown/components`, `list-item-block/view.ts`)
// keeps the selection of the moment it mounts, and puts it back one
// animation frame later. That frame ran after the reveal, so the selection
// went back to the start of the document. These tests run the reveal with a
// fake frame clock and a fake list item view.

function frameClock() {
  const queue: Array<() => void> = []
  return {
    nextFrame: (callback: () => void) => queue.push(callback),
    // Runs one frame: the callbacks that were waiting when it started.
    runFrame: () => {
      for (const callback of queue.splice(0, queue.length)) callback()
    },
    pending: () => queue.length,
  }
}

describe("revealWhenReady", () => {
  it("keeps the match selected when a list item view puts back the old selection one frame after its mount", () => {
    const clock = frameClock()
    let selection = "start"
    // The list item mounted before the reveal, with the selection at the
    // start, and asked for its frame.
    clock.nextFrame(() => {
      selection = "start"
    })
    revealWhenReady({
      find: () => "match",
      select: (match) => {
        selection = match
      },
      nextFrame: clock.nextFrame,
      isGone: () => false,
    })
    for (let frame = 0; frame < 3; frame += 1) clock.runFrame()
    expect(selection).toBe("match")
  })

  it("waits for the text, selects the match of the newest document, and stops after the frame limit", () => {
    const clock = frameClock()
    let text = ""
    const selected: string[] = []
    revealWhenReady({
      find: () => (text.includes("word") ? `word@${text.indexOf("word")}` : null),
      select: (match) => selected.push(match),
      nextFrame: clock.nextFrame,
      isGone: () => false,
    })
    clock.runFrame()
    text = "a word"
    for (let frame = 0; frame < 3; frame += 1) clock.runFrame()
    expect(selected).toEqual(["word@2"])

    const never = frameClock()
    let finds = 0
    revealWhenReady({ find: () => (finds++, null), select: () => selected.push("no"), nextFrame: never.nextFrame, isGone: () => false })
    for (let frame = 0; frame < REVEAL_MAX_FRAMES + 5; frame += 1) never.runFrame()
    expect(finds).toBe(REVEAL_MAX_FRAMES)
    expect(never.pending()).toBe(0)
  })

  it("selects nothing after the session closed", () => {
    const clock = frameClock()
    let gone = false
    const selected: string[] = []
    revealWhenReady({ find: () => "match", select: (match) => selected.push(match), nextFrame: clock.nextFrame, isGone: () => gone })
    gone = true
    clock.runFrame()
    expect(selected).toEqual([])
  })
})
