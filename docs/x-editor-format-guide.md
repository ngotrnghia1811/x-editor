# x-editor format guide

This file shows the Markdown forms that x-editor reads and writes. Each feature has the text to write and then the same text as x-editor shows it. Read this file before you write an x-editor file.

## Rules for agents

* Copy the text from each "Write this:" block. x-editor writes the same bytes back.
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
* Write math as `$x^2$` or as a `$$` block. Do not write a fence with the language `LaTeX`.
* Do not write `<br>`, a backslash at the end of a line, hex colors, or sizes in px or em.
* Do not write a span with two properties, an upper case color name, or a size outside 8pt to 72pt.
* Do not put columns in a list, in a quote or in another column.
* Do not write one column or more than four columns.
* Do not write a column width below 10% or above 90%.
* x-editor keeps any other HTML as raw HTML. It does not style it.

## Document theme

Put the theme in a frontmatter block at the top of the file. Use one blank line after the closing line. Other keys stay as written.

Write this:

```markdown
---
theme: nord
title: Meeting notes
---

The first paragraph starts after one blank line.
```

The 15 theme names are default, serif-large, mono-compact, high-contrast-dark, warm-reading, technical-wide, compact-dense, generous-legible, solarized-light, solarized-dark, nord, gruvbox-dark, high-contrast, sepia-paper and master.

## Headings

Use one to six `#` characters and one space.

Write this:

```markdown
# Heading 1

## Heading 2

### Heading 3

#### Heading 4

##### Heading 5

###### Heading 6
```

It shows this:

# Heading 1

## Heading 2

### Heading 3

#### Heading 4

##### Heading 5

###### Heading 6

## Text styles

Write this:

```markdown
**Bold**, *italic*, ~~strike~~, `inline code` and ==highlight== in one line.
```

It shows this:

**Bold**, *italic*, ~~strike~~, `inline code` and ==highlight== in one line.

## Text size

Use a span with a `font-size` in whole points from 8pt to 72pt. Plain text has no span.

Write this:

```markdown
<span style="font-size: 8pt">8pt</span> <span style="font-size: 14pt">14pt</span> <span style="font-size: 24pt">24pt</span> <span style="font-size: 72pt">72pt</span>
```

It shows this:

<span style="font-size: 8pt">8pt</span> <span style="font-size: 14pt">14pt</span> <span style="font-size: 24pt">24pt</span> <span style="font-size: 72pt">72pt</span>

## Text color

Use a span with a `color` and one of the nine names.

Write this:

```markdown
<span style="color: gray">gray</span> <span style="color: brown">brown</span> <span style="color: orange">orange</span> <span style="color: yellow">yellow</span> <span style="color: green">green</span> <span style="color: blue">blue</span> <span style="color: purple">purple</span> <span style="color: pink">pink</span> <span style="color: red">red</span>
```

It shows this:

<span style="color: gray">gray</span> <span style="color: brown">brown</span> <span style="color: orange">orange</span> <span style="color: yellow">yellow</span> <span style="color: green">green</span> <span style="color: blue">blue</span> <span style="color: purple">purple</span> <span style="color: pink">pink</span> <span style="color: red">red</span>

## Background color

Use a span with a `background-color` and one of the nine names.

Write this:

```markdown
<span style="background-color: gray">gray</span> <span style="background-color: brown">brown</span> <span style="background-color: orange">orange</span> <span style="background-color: yellow">yellow</span> <span style="background-color: green">green</span> <span style="background-color: blue">blue</span> <span style="background-color: purple">purple</span> <span style="background-color: pink">pink</span> <span style="background-color: red">red</span>
```

It shows this:

<span style="background-color: gray">gray</span> <span style="background-color: brown">brown</span> <span style="background-color: orange">orange</span> <span style="background-color: yellow">yellow</span> <span style="background-color: green">green</span> <span style="background-color: blue">blue</span> <span style="background-color: purple">purple</span> <span style="background-color: pink">pink</span> <span style="background-color: red">red</span>

## Size, color and background together

Put the size span outside, the text color span in the middle and the background span inside.

Write this:

```markdown
<span style="font-size: 14pt"><span style="color: red"><span style="background-color: yellow">Red text on yellow at 14pt</span></span></span>
```

It shows this:

<span style="font-size: 14pt"><span style="color: red"><span style="background-color: yellow">Red text on yellow at 14pt</span></span></span>

## Marker for open work

Mark an open item with a pink background span. Write the owner in brackets and the source in a code span.

Write this:

```markdown
<span style="background-color: pink">TODO:</span> Authors and affiliations. Pending (owner). (source: author line of `main.tex`, a placeholder today)
```

It shows this:

<span style="background-color: pink">TODO:</span> Authors and affiliations. Pending (owner). (source: author line of `main.tex`, a placeholder today)

## Links

Write this:

```markdown
[x-editor on GitHub](https://github.com/example/x-editor "Project page")
```

It shows this:

[x-editor on GitHub](https://github.com/example/x-editor "Project page")

## Links to other documents

Use the address `x-editor://doc/` and the id of the document. Type `[[` in the editor to pick a document and get the id.

Write this:

```markdown
[x-editor format guide](x-editor://doc/x-editor-format-guide)
```

It shows this:

[x-editor format guide](x-editor://doc/x-editor-format-guide)

## Lists

Write this:

```markdown
* Bullet one
  * Nested bullet
* Bullet two

1. First step
2. Second step

* [ ] Open task
* [x] Done task
```

It shows this:

* Bullet one
  * Nested bullet
* Bullet two

1. First step
2. Second step

* [ ] Open task
* [x] Done task

## Quote

Write this:

```markdown
> A quote on one line.
```

It shows this:

> A quote on one line.

## Code block

Use a fence of three backticks. Write the language after the opening fence.

Write this:

````markdown
```ts
const total = 1 + 2
```
````

It shows this:

```ts
const total = 1 + 2
```

## Table

Use a header row, a separator row and body rows. A colon in the separator sets the alignment.

Write this:

```markdown
| Name  | Count |  Note |
| :---- | ----: | :---: |
| Apple |     3 | fresh |
| Pear  |    12 |  ripe |
```

It shows this:

| Name  | Count |  Note |
| :---- | ----: | :---: |
| Apple |     3 | fresh |
| Pear  |    12 |  ripe |

## Horizontal rule

Write this:

```markdown
***
```

It shows this:

***

## Toggle

A toggle folds its body. Write the `<details>` line, the `<summary>` line, a blank line, the body, a blank line and `</details>`.

Write this:

```markdown
<details>
<summary>Toggle title</summary>

The body of the toggle.

</details>
```

It shows this:

<details>
<summary>Toggle title</summary>

The body of the toggle.

</details>

## Colored toggle

Add one `background-color` to the `<details>` tag.

Write this:

```markdown
<details style="background-color: blue">
<summary>Blue toggle</summary>

The body of the blue toggle.

</details>
```

It shows this:

<details style="background-color: blue">
<summary>Blue toggle</summary>

The body of the blue toggle.

</details>

## Columns

Use two to four columns. Put a blank line before and after each marker. Write no width for equal columns.

Write this:

```markdown
<!-- columns -->

Left column text.

<!-- column -->

Right column text.

<!-- /columns -->
```

It shows this:

<!-- columns -->

Left column text.

<!-- column -->

Right column text.

<!-- /columns -->

## Columns with widths

Write a width from 10% to 90% on every column. The widths of all columns add up to 100%.

Write this:

```markdown
<!-- columns 60% -->

## Wide column

Text in the wide column.

<!-- column 40% -->

## Narrow column

Text in the narrow column.

<!-- /columns -->
```

It shows this:

<!-- columns 60% -->

## Wide column

Text in the wide column.

<!-- column 40% -->

## Narrow column

Text in the narrow column.

<!-- /columns -->

## Images

Write the picture as `![alt text](address "caption")`. The address can be a file in the images folder or a data address.

Write this:

```markdown
![Blue box](data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAADAAAAAYCAIAAAAzn+mLAAAALElEQVR42u3OAQkAAAgDsCexonltYw3BwQIs1XNKhISEhISEhISEhISEfoUWCaNLW56syssAAAAASUVORK5CYII= "A blue box")
```

It shows this:

![Blue box](data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAADAAAAAYCAIAAAAzn+mLAAAALElEQVR42u3OAQkAAAgDsCexonltYw3BwQIs1XNKhISEhISEhISEhISEfoUWCaNLW56syssAAAAASUVORK5CYII= "A blue box")

## Image with width and alignment

Use an `<img>` tag when the picture has a width or an alignment. Write the attributes in this order: `src`, `alt`, `width`, `title`, `align`. The width is in pixels. The alignment is left, center or right.

Write this:

```markdown
<img src="data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAADAAAAAYCAIAAAAzn+mLAAAALElEQVR42u3OAQkAAAgDsCexonltYw3BwQIs1XNKhISEhISEhISEhISEfoUWCaNLW56syssAAAAASUVORK5CYII=" alt="Blue box" width="300" title="A blue box" align="center">
```

It shows this:

<img src="data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAADAAAAAYCAIAAAAzn+mLAAAALElEQVR42u3OAQkAAAgDsCexonltYw3BwQIs1XNKhISEhISEhISEhISEfoUWCaNLW56syssAAAAASUVORK5CYII=" alt="Blue box" width="300" title="A blue box" align="center">

## Inline math

Write a formula between single dollar signs. The formula cannot start or end with a space. A closing dollar sign cannot be followed by a digit. If a digit follows the formula, use double dollar signs around it.

Write this:

```markdown
The area is $x^2 + y^2$ for each point.
```

It shows this:

The area is $x^2 + y^2$ for each point.

## Money stays text

Write two dollar amounts in one line. x-editor keeps them as text.

Write this:

```markdown
The ticket costs $5 and the book costs $10.
```

It shows this:

The ticket costs $5 and the book costs $10.

## Block math

Write the `$$` marks on their own lines. Write the formula between them.

Write this:

```markdown
$$
\int_0^1 x^2 \, dx = \frac{1}{3}
$$
```

It shows this:

$$
\int_0^1 x^2 \, dx = \frac{1}{3}
$$

## Tags

Write `#` and a letter, then letters, digits, `-`, `_` or `/`. A tag in a code span stays text.

Write this:

```markdown
#format-guide #project/alpha
```

It shows this:

#format-guide #project/alpha
