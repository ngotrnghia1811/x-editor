import { diffSequences, mergeThreeWay, splitLines } from "../view-mode/text-merge"

// Unit 34C-2: the merge of an outside edit of a file (Q-A 9.3, 12.6 b). It
// is the merge of Source mode (`../view-mode/text-merge.ts`):
// - `base` is the text that this machine wrote to the file last, or took
//   from it.
// - The file is the typed side. The document is the document side.
// - Two changes of the same part keep both texts: the document version
//   first, then the file version. No text is lost.

// The lines that two texts have in common, in order. WHY: a file of Unit
// 34C-1 has no base yet. With these lines as the base, every part that
// differs counts as a change of both sides, so the merge keeps both texts
// there, and a part that only one side has stays.
export function commonBase(first: string, second: string): string {
  const a = splitLines(first)
  const b = splitLines(second)
  const common: string[] = []
  let index = 0
  for (const hunk of diffSequences(a, b)) {
    common.push(...a.slice(index, hunk.aStart))
    index = hunk.aEnd
  }
  common.push(...a.slice(index))
  return common.join("")
}

export function mergeFileIntoDocument(base: string | null, fileText: string, documentText: string): { text: string; conflicts: number } {
  return mergeThreeWay(base ?? commonBase(fileText, documentText), fileText, documentText)
}
