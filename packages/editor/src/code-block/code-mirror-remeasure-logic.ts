// Unit 32C: the rules of `code-mirror-remeasure.ts`. No DOM code here, so
// `tests/code-mirror-remeasure.test.ts` runs them under plain Node.

// The attributes of `<html>` that change how a line of CodeMirror looks:
// - `style` holds the properties of Page setup, the Text font, and the Code
//   font (`--x-font-size`, `--x-line-height`, `--x-font-family-code`, and
//   the others),
// - `data-x-theme` and `data-x-colors` select the theme and the Color theme,
// - `class` holds the switches of Page setup.
export const STYLE_ATTRIBUTES: readonly string[] = ["style", "data-x-theme", "data-x-colors", "class"]

// True when a change of the attribute `name` of `<html>` can change the
// height of a line, so CodeMirror must measure its lines again.
export function isStyleAttribute(name: string | null): boolean {
  return name !== null && STYLE_ATTRIBUTES.includes(name)
}
