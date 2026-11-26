// Unit 38A: the text of the one square heading button. The value is the
// option value of the "Paragraph style" item: "0" for a paragraph, "1" to "6"
// for a heading level. Any other value shows the paragraph mark.
export const PARAGRAPH_MARK = "\u00B6"

export function headingButtonText(value: string): string {
  const level = Number(value)
  if (!Number.isInteger(level) || level < 1 || level > 6) return PARAGRAPH_MARK
  return `H${level}`
}
