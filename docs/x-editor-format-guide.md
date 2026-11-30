# x-editor format guide

This file shows how to write each form in x-editor. Each line says what to do and then shows the markup. In Source mode you see the markup. In Editor mode you see the result.

## Text

To change the text size: <span style="font-size: 8pt">small text</span>

To change the text color: <span style="color: yellow">yellow text</span>

To change the background color: <span style="background-color: pink">pink background</span>

To change size, color and background together: <span style="font-size: 14pt"><span style="color: red"><span style="background-color: yellow">red text on yellow at 14pt</span></span></span>

To mark open work: <span style="background-color: pink">TODO:</span> Authors and affiliations. Pending (owner). (source: author line of `main.tex`, a placeholder today)

To write bold text: **bold text**

To write italic text: *italic text*

To strike text: ~~struck text~~

To write inline code: `code`

To highlight text: ==highlighted text==

To add a tag: #format-guide #project/alpha

## Lists and blocks

To write a heading: start a line with `##` and a space, then the text. Use one to six `#` marks.

To write a bullet list:

* Bullet one
  * Nested bullet
* Bullet two

To write a numbered list:

1. First step
2. Second step

To write a task list:

* [ ] Open task
* [x] Done task

To write a quote:

> A quote on one line.

To write a code block:

```ts
const total = 1 + 2
```

To write a table:

| Name  | Count |  Note |
| :---- | ----: | :---: |
| Apple |     3 | fresh |
| Pear  |    12 |  ripe |

To write a horizontal rule:

***

To write a toggle:

<details>
<summary>Toggle title</summary>

The body of the toggle.

</details>

To write a toggle with a color:

<details style="background-color: blue">
<summary>Blue toggle</summary>

The body of the blue toggle.

</details>

To write a toggle with a heading:

<details>
<summary><h2>Toggle heading</h2></summary>

The body of the heading toggle.

</details>

## Columns

To write two columns side by side:

<!-- columns -->

Left column text.

<!-- column -->

Right column text.

<!-- /columns -->

To write two columns with widths:

<!-- columns 60% -->

Wide column text.

<!-- column 40% -->

Narrow column text.

<!-- /columns -->

To copy the markers of the columns as raw text:

```markdown
<!-- columns 60% -->

Wide column text.

<!-- column 40% -->

Narrow column text.

<!-- /columns -->
```

## Pictures and links

To add a link: [x-editor on GitHub](https://github.com/example/x-editor "Project page")

To link to another document: type `[[` and pick a title. It saves as `[Title](x-editor://doc/<id>)`

To add a picture:

![Blue box](data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAADAAAAAYCAIAAAAzn+mLAAAALElEQVR42u3OAQkAAAgDsCexonltYw3BwQIs1XNKhISEhISEhISEhISEfoUWCaNLW56syssAAAAASUVORK5CYII= "A blue box")

To add a picture with a width and an alignment:

<img src="data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAADAAAAAYCAIAAAAzn+mLAAAALElEQVR42u3OAQkAAAgDsCexonltYw3BwQIs1XNKhISEhISEhISEhISEfoUWCaNLW56syssAAAAASUVORK5CYII=" alt="Blue box" width="300" title="A blue box" align="center">

To link a picture: [![a fig](blog-figures/fig.png)](https://example.com)

## Math

To add inline math: $E = mc^2$

To write a dollar amount as text: The ticket costs $5 and the book costs $10.

To write a block of math:

$$
\int_0^1 x^2 \, dx = \frac{1}{3}
$$

## Document

To set the theme of the document:

```markdown
---
theme: nord
title: Meeting notes
---

The first paragraph starts after one blank line.
```

To pick a theme name: use default, serif-large, mono-compact, high-contrast-dark, warm-reading, technical-wide, compact-dense, generous-legible, solarized-light, solarized-dark, nord, gruvbox-dark, high-contrast, sepia-paper or master.

## Rules for agents

* Copy the markup of each "To" line. x-editor writes the same bytes back.
* Write each paragraph on one line. Do not wrap lines.
* Put one blank line between blocks.
* Use `*` for bullets, `1.` for ordered items and `* [ ]` for tasks.
* Indent a nested bullet with two spaces.
* Write a rule as `***` and pad table cells so the bars line up.
* x-editor reads `-` and `---` too, but it saves them as `*` and `***`.
* Use `**bold**`, `*italic*`, `~~strike~~` and `==highlight==`.
* Write color and size as a `<span style="...">` tag with one property.
* Nest the spans in this order: size, then text color, then background color.
* Use whole point sizes from 8pt to 72pt.
* Use these color names in lower case: gray, brown, orange, yellow, green, blue, purple, pink, red.
* Write the front matter block at the top of the file, then one blank line. Other keys stay as written.
* Write math as `$x^2$` or as a `$$` block. Do not write a fence with the language `LaTeX`.
* Start a formula and end it with no space. If a digit follows the closing dollar sign, use double dollar signs.
* Write a tag as `#` and a letter, then letters, digits, `-`, `_` or `/`.
* Write an image with a width or an alignment as an `<img>` tag. Use the attributes in this order: `src`, `alt`, `width`, `title`, `align`.
* Write the width in pixels. Write the alignment as left, center or right.
* Use two to four columns. Put a blank line before and after each marker.
* Write a column width from 10% to 90% on every column. The widths add up to 100%.
* Do not put columns in a list, in a quote or in another column.
* Do not write `<br>`, a backslash at the end of a line, hex colors, or sizes in px or em.
* Do not write a span with two properties, an upper case color name, or a size outside 8pt to 72pt.
* x-editor keeps any other HTML as raw HTML. It does not style it.
