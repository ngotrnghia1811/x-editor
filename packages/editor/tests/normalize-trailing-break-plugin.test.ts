import { describe, expect, it } from "vitest"
import {
  normalizeTrailingBreakPlugins,
  stripTrailingParagraphBreakPlugin,
} from "../src/markdown/normalize-trailing-break-plugin"

// Defect C: `stripTrailingParagraphBreak` already had full behavioural
// coverage through the standalone pipeline
// (`markdown-idempotency.test.ts`, "strips a trailing hard break instead
// of writing a literal backslash"). What that suite never covered is
// whether Milkdown's OWN internal remark instance ever runs the same
// fix, because `pipeline.ts` and Milkdown's editor used to run two
// separate remark instances with two different plugin lists.
//
// This project's Vitest config runs in a Node environment with no DOM
// (`vite.config.ts`, `environment: "node"`), and Crepe's constructor
// requires a real `HTMLElement` root, so a full Milkdown `Ctx` cannot
// spin up here to run the wired plugin end to end. `normalize-trailing-
// break-plugin.ts` imports its transform from the same
// `normalize-trailing-break.ts` module `pipeline.ts` already imports, so
// this test proves the one thing a Node test can add on top of that
// existing coverage: the wiring module exports a non-empty Milkdown
// plugin list, under the same id `create-editor.ts` registers. The real
// end-to-end proof, typing a hard break in a live browser and reading
// the exported file, is a required manual verification step run
// separately, not a Vitest test.
describe("normalizeTrailingBreakPlugins wiring", () => {
  it("registers under the stripTrailingParagraphBreak id", () => {
    expect(stripTrailingParagraphBreakPlugin.id).toBe("stripTrailingParagraphBreak")
  })

  it("flattens to a non-empty Milkdown plugin list for create-editor.ts to register", () => {
    expect(normalizeTrailingBreakPlugins.length).toBeGreaterThan(0)
  })
})
