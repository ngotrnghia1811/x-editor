// Unit 38F (Q-A 34.5): the format guide is a Markdown file in the repository
// (`docs/x-editor-format-guide.md`). The palette command "Open the format
// guide" makes one document from it. These are the pure rules of that
// command, so a plain Node test can check them.
//
// WHY a fixed id: the guide has a link to itself (the example of a document
// link). The link needs the id of the document before the document exists.
// The id is also how the command finds the document again on every machine,
// because the id syncs in the index. A rename of the title does not break it.
export const FORMAT_GUIDE_ID = "x-editor-format-guide"
export const FORMAT_GUIDE_TITLE = "x-editor format guide"

export interface GuideCandidate {
  readonly id: string
  readonly title: string
}

// The id of the guide document in `list`, or null when no machine made it.
// The id wins. A document with the same title that the user made on his own
// counts too, so the command never makes a second guide beside it.
export function findFormatGuide(list: readonly GuideCandidate[]): string | null {
  const byId = list.find((document) => document.id === FORMAT_GUIDE_ID)
  if (byId) return byId.id
  const byTitle = list.find((document) => document.title === FORMAT_GUIDE_TITLE)
  return byTitle ? byTitle.id : null
}
