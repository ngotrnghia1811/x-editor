// Unit 38F (Q-A 34.5): the text of `docs/x-editor-format-guide.md`, bundled
// at build time. WHY `?raw` from the docs folder: the file in the repository is
// the one copy that agents read, and the app makes its document from the same
// bytes. A second copy in `src` would drift. `tests/format-guide.test.ts`
// proves that every example in the file is true.
import guideMarkdown from "../../../../docs/x-editor-format-guide.md?raw"

export const FORMAT_GUIDE_MARKDOWN: string = guideMarkdown
