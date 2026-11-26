// Unit 37D: the KaTeX style of an exported page.
//
// `katex.min.css` names each font three times (`woff2`, `woff`, `ttf`) as
// `url(fonts/<name>.<ext>)`. An exported page can hold one file only (the
// browser and the iPad) or sits next to a folder of pictures (the desktop),
// so a font file next to the page would be missing or lost. This rule keeps
// only the `woff2` file of each face, as a `data:` address, so the page shows
// every formula when it opens alone. All modern browsers read `woff2`.

// One `src:` value of a `@font-face` rule of KaTeX: the `woff2` source,
// then the optional `woff` and `ttf` sources.
const FONT_SOURCE = /src:url\(fonts\/(KaTeX_[A-Za-z0-9-]+)\.woff2\) format\("woff2"\)(?:,url\(fonts\/[A-Za-z0-9_-]+\.(?:woff|ttf)\) format\("[a-z]+"\))*/g

// The CSS text with each face of `fonts` swapped for its data address. A face
// that `fonts` does not hold keeps its original sources.
export function inlineKatexFonts(css: string, fonts: Readonly<Record<string, string>>): string {
  return css.replace(FONT_SOURCE, (whole, name: string) => {
    const uri = fonts[name]
    return uri === undefined ? whole : `src:url(${uri}) format("woff2")`
  })
}
