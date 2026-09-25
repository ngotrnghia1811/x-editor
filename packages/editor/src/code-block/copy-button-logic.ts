// Round 22 (Unit 22D), the Copy button of a code block: the parts with no
// DOM code, so `tests/copy-button-logic.test.ts` runs them under plain
// Node. `copy-button-enhancer.ts` applies them.

// The accessible name of the button. The visible text is shorter.
export const COPY_BUTTON_NAME = "Copy code"
export const COPY_BUTTON_TEXT = "Copy"

// How long the result stays on the button before it reads "Copy" again.
export const COPY_FEEDBACK_MS = 1500

export interface CopyFeedback {
  // The visible text of the button while the result shows.
  readonly text: string
  // The text for the polite live region.
  readonly announcement: string
  // The class that colours the button.
  readonly className: "is-copied" | "is-failed"
}

export function copyFeedback(succeeded: boolean): CopyFeedback {
  if (succeeded) return { text: "Copied", announcement: "Copied", className: "is-copied" }
  return {
    text: "Copy failed",
    announcement: "Copy failed. Select the code and copy it with the keyboard.",
    className: "is-failed",
  }
}

// The raw code of one block, from the first place that has it:
// - the CodeMirror document, which holds every line, also the lines that
//   CodeMirror does not draw because they are off screen,
// - Crepe's plain placeholder, which holds the whole code while the block
//   has no CodeMirror editor.
// Neither place holds a line number or the language name.
export function pickCodeText(fromEditor: string | null, fromPlaceholder: string | null): string {
  return fromEditor ?? fromPlaceholder ?? ""
}
