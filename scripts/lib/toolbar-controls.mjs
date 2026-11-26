// Unit 38A: helpers for the browser checks. The toolbar has no Document theme
// list, no theme picker button, and no native Paragraph style list now
// (Q-A 31.2, 31.3). These helpers reach the same features the way a person
// does: the palette for the document theme, and the heading button with its
// menu for the paragraph style.

const MOD = process.platform === "darwin" ? "Meta" : "Control"

export const THEME_LABELS = {
  default: "Default",
  "serif-large": "Serif large",
  "mono-compact": "Mono compact",
  "high-contrast-dark": "High contrast dark",
  "warm-reading": "Warm reading",
  "technical-wide": "Technical wide",
  "compact-dense": "Compact dense",
  "generous-legible": "Generous legible",
  "solarized-light": "Solarized light",
  "solarized-dark": "Solarized dark",
  nord: "Nord",
  "gruvbox-dark": "Gruvbox dark",
  "high-contrast": "High contrast",
  "sepia-paper": "Sepia paper",
  master: "Master",
}

export const HEADING_BUTTON = '.x-toolbar > .x-toolbar-button[data-toolbar-id="heading"]'

// Runs one palette command by its exact label.
export async function runPaletteCommand(page, label) {
  await page.keyboard.press(`${MOD}+Shift+p`)
  await page.locator(".x-palette-backdrop:not([hidden])").waitFor({ timeout: 5000 })
  await page.locator(".x-palette-input").fill(`>${label}`)
  const row = page.locator(".x-palette-option").filter({ has: page.locator(".x-palette-option-label", { hasText: new RegExp(`^${label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`) }) })
  await row.first().waitFor({ timeout: 5000 })
  await row.first().click()
  await page.locator(".x-palette-backdrop:not([hidden])").waitFor({ state: "detached", timeout: 5000 }).catch(() => {})
}

// The command list of the palette for a query, as labels.
export async function paletteLabels(page, query) {
  await page.keyboard.press(`${MOD}+Shift+p`)
  await page.locator(".x-palette-backdrop:not([hidden])").waitFor({ timeout: 5000 })
  await page.locator(".x-palette-input").fill(`>${query}`)
  await page.waitForTimeout(150)
  const labels = await page.locator(".x-palette-option .x-palette-option-label").allTextContents()
  await page.keyboard.press("Escape")
  return labels
}

// The theme names that the palette lists as "Document theme: <label>", in
// the order of the app. It replaces the options of the old toolbar list.
export async function listDocumentThemes(page) {
  const labels = await paletteLabels(page, "Document theme:")
  const byLabel = new Map(Object.entries(THEME_LABELS).map(([name, label]) => [label, name]))
  return labels.filter((label) => label.startsWith("Document theme: ")).map((label) => byLabel.get(label.slice("Document theme: ".length)) ?? label)
}

// Sets the theme of the open document, as the old Document theme list did.
// The command is "Document theme: <label>" in the palette.
export async function setDocumentTheme(page, name) {
  const label = THEME_LABELS[name]
  if (label === undefined) throw new Error(`Unknown theme: ${name}`)
  await runPaletteCommand(page, `Document theme: ${label}`)
}

// The theme of the open document. `<html data-x-theme>` holds it. The Color
// theme of Page setup is another attribute (`data-x-colors`).
export async function documentThemeOf(page) {
  return page.evaluate(() => document.documentElement.dataset.xTheme ?? null)
}

// Opens the heading menu and picks one value: "0" for Paragraph, "1" to "6".
export async function setHeading(page, value) {
  await page.locator(HEADING_BUTTON).click()
  const item = page.locator(`.x-choice-menu:not([hidden]) .x-choice-menu-item[data-value="${value}"]`)
  await item.waitFor({ timeout: 5000 })
  await item.click()
  await page.locator(".x-choice-menu:not([hidden])").waitFor({ state: "detached", timeout: 5000 }).catch(() => {})
}

// The text that the heading button shows: a pilcrow or H1 to H6.
export async function headingButtonText(page) {
  return (await page.locator(HEADING_BUTTON).textContent())?.trim() ?? ""
}
