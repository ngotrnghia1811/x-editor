import {
  CODE_FONT_CLASS,
  DEFAULT_THEME_CHOICE,
  isDefaultThemeChoice,
  normalizeThemeChoice,
  parseStoredThemeChoice,
  sameThemeChoice,
  serializeThemeChoice,
  THEME_CHOICE_PROPERTIES,
  THEME_CHOICE_STORAGE_KEY,
  themeChoiceStyle,
  type ThemeChoice,
} from "./theme-choice-logic"

// Unit 30C: the Color theme, the Text font, and the Code font of this
// machine, for all documents, in `localStorage` (`x-editor.theme-choice`).
// `main.ts` creates it once, before the first document opens. The fonts
// go on `<html>` as `--x-font-family` and `--x-font-family-code`, the way
// the font size of Page setup goes there, so an inline value wins over the
// `[data-x-theme]` rule of the document. The colours go on `<html>` as
// `data-x-colors`, which the colour rule of each theme in `style.css`
// reads. Every rule that reads these values follows: the text, the title,
// the code blocks, the line numbers, the Markdown source, the history,
// and the print.
export interface ThemeChoiceSetting {
  get(): ThemeChoice
  set(choice: ThemeChoice): void
  reset(): void
  isDefault(): boolean
  subscribe(listener: (choice: ThemeChoice) => void): () => void
}

// The parts of `localStorage` and of `<html>` that this module uses, so
// `tests/theme-choice-logic.test.ts` can pass plain objects.
export interface ThemeChoiceOptions {
  storage: () => Pick<Storage, "getItem" | "setItem" | "removeItem">
  root: {
    classList: { toggle(name: string, force: boolean): unknown }
    dataset: Record<string, string | undefined>
    style: { setProperty(name: string, value: string): void; removeProperty(name: string): unknown }
  }
}

function apply(options: ThemeChoiceOptions, choice: ThemeChoice): void {
  const style = themeChoiceStyle(choice)
  for (const name of THEME_CHOICE_PROPERTIES) {
    const value = style.properties[name]
    if (value === undefined) options.root.style.removeProperty(name)
    else options.root.style.setProperty(name, value)
  }
  options.root.classList.toggle(CODE_FONT_CLASS, style.classes.includes(CODE_FONT_CLASS))
  if (style.colors === null) delete options.root.dataset["xColors"]
  else options.root.dataset["xColors"] = style.colors
}

export function createThemeChoiceSetting(options: ThemeChoiceOptions = { storage: () => window.localStorage, root: document.documentElement }): ThemeChoiceSetting {
  const listeners = new Set<(choice: ThemeChoice) => void>()
  let choice = DEFAULT_THEME_CHOICE
  try {
    choice = parseStoredThemeChoice(options.storage().getItem(THEME_CHOICE_STORAGE_KEY))
  } catch {
    // Blocked storage only means the defaults.
  }
  apply(options, choice)

  function change(next: ThemeChoice): void {
    const normal = normalizeThemeChoice(next)
    if (sameThemeChoice(normal, choice)) return
    choice = normal
    apply(options, choice)
    try {
      const text = serializeThemeChoice(choice)
      if (text === null) options.storage().removeItem(THEME_CHOICE_STORAGE_KEY)
      else options.storage().setItem(THEME_CHOICE_STORAGE_KEY, text)
    } catch {
      // Blocked storage keeps the choice for this page only.
    }
    for (const listener of listeners) listener(choice)
  }

  return {
    get: () => choice,
    set: change,
    reset: () => change(DEFAULT_THEME_CHOICE),
    isDefault: () => isDefaultThemeChoice(choice),
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
  }
}
