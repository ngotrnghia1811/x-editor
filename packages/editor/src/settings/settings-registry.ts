// Unit 26A: the sections of the Settings dialog. Each section is one small
// module that `main.ts` registers. The dialog lists the sections in the
// order of registration. Unit 26B adds "File storage" with one more
// `register` call.
//
// This module holds no DOM code, so `tests/settings-registry.test.ts` runs
// it under plain Node.

export interface SettingsSection<Content = HTMLElement> {
  // A short, stable name, for example "hub". `open("hub")` shows this
  // section, and the dialog uses it in element ids.
  readonly id: string
  // The name in the list of sections and the heading of the section.
  readonly label: string
  // Builds the content of the section. The dialog calls it once, when the
  // dialog is built.
  render(): Content
  // Runs each time the section shows, for example to read a value again.
  onShow?(): void
}

export interface SettingsRegistry<Content = HTMLElement> {
  // Throws for an id that is empty, not in the form of `SECTION_ID_PATTERN`,
  // or registered already, because two sections with one id cannot both
  // open.
  register(section: SettingsSection<Content>): void
  sections(): readonly SettingsSection<Content>[]
  has(id: string): boolean
  // The id of the section to show: `requested` when it names a section,
  // else `fallback` when it names one, else the first section. Null when no
  // section exists.
  resolve(requested: string | undefined, fallback?: string | null): string | null
}

// Lower-case words with hyphens, so an id is safe in an element id.
export const SECTION_ID_PATTERN = /^[a-z][a-z0-9-]*$/

export function createSettingsRegistry<Content = HTMLElement>(): SettingsRegistry<Content> {
  const list: SettingsSection<Content>[] = []

  function has(id: string): boolean {
    return list.some((section) => section.id === id)
  }

  return {
    register(section): void {
      if (!SECTION_ID_PATTERN.test(section.id)) throw new Error(`The settings section id "${section.id}" must be lower-case words with hyphens.`)
      if (has(section.id)) throw new Error(`The settings section "${section.id}" is registered already.`)
      if (section.label.trim().length === 0) throw new Error(`The settings section "${section.id}" has no label.`)
      list.push(section)
    },
    sections: () => [...list],
    has,
    resolve(requested, fallback = null): string | null {
      if (requested !== undefined && has(requested)) return requested
      if (fallback !== null && has(fallback)) return fallback
      return list[0]?.id ?? null
    },
  }
}
