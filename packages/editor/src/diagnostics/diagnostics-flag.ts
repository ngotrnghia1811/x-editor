// Round 18, part 2.7: `main.ts` reads this flag at startup, and it loads
// `diagnostics-panel.ts` with a dynamic `import()` only when the flag is
// on. WHY the flag lives in its own file: a static import of the flag from
// `diagnostics-panel.ts` puts the whole panel back into the entry chunk.
export function isDiagnosticsRequested(): boolean {
  return hasDiagnosticsFlag(window.location.href)
}

export function hasDiagnosticsFlag(href: string): boolean {
  return new URL(href).searchParams.get("diagnostics") === "1"
}

// Round 22: the diagnostics link in the connection popover. Returns `href`
// with the flag on or off. Every other part of the address, for example
// the `?room=` value, stays.
export function withDiagnosticsFlag(href: string, on: boolean): string {
  const url = new URL(href)
  if (on) url.searchParams.set("diagnostics", "1")
  else url.searchParams.delete("diagnostics")
  return url.toString()
}
