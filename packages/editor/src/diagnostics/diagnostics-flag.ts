// Round 18, part 2.7: `main.ts` reads this flag at startup, and it loads
// `diagnostics-panel.ts` with a dynamic `import()` only when the flag is
// on. WHY the flag lives in its own file: a static import of the flag from
// `diagnostics-panel.ts` puts the whole panel back into the entry chunk.
export function isDiagnosticsRequested(): boolean {
  return new URLSearchParams(window.location.search).get("diagnostics") === "1"
}
