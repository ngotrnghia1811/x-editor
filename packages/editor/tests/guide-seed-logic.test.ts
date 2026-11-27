import { describe, expect, it } from "vitest"
import {
  GUIDE_SEED_SWITCH_KEY,
  decideGuideSeed,
  decideGuideUpdate,
  guideClientId,
  guideSeedAllowed,
  hashText,
  ownsClaim,
} from "../src/guide/guide-seed-logic"

// Unit 38H (Q-A 36.2, 36.3): the pure rules of the guide that the app makes
// by itself. Each rule has a test that fails when the rule is gone.

describe("the switch for an automated start", () => {
  it("uses one named localStorage key", () => {
    expect(GUIDE_SEED_SWITCH_KEY).toBe("x-editor.guide-seed")
  })

  it("seeds in a normal start and not under automation", () => {
    expect(guideSeedAllowed({ automated: false, override: null })).toBe(true)
    expect(guideSeedAllowed({ automated: true, override: null })).toBe(false)
  })

  it("lets the key turn the seed on under automation and off in a normal start", () => {
    expect(guideSeedAllowed({ automated: true, override: "on" })).toBe(true)
    expect(guideSeedAllowed({ automated: false, override: "off" })).toBe(false)
    expect(guideSeedAllowed({ automated: true, override: "off" })).toBe(false)
  })

  it("ignores any other value of the key", () => {
    expect(guideSeedAllowed({ automated: false, override: "yes" })).toBe(true)
    expect(guideSeedAllowed({ automated: true, override: "yes" })).toBe(false)
    expect(guideSeedAllowed({ automated: true, override: "" })).toBe(false)
  })
})

describe("the hash of a text", () => {
  it("gives the same 14 hex digits for the same text", () => {
    expect(hashText("a guide")).toBe(hashText("a guide"))
    expect(hashText("a guide")).toMatch(/^[0-9a-f]{14}$/)
    expect(hashText("")).toMatch(/^[0-9a-f]{14}$/)
  })

  it("gives fixed vectors, which `scripts/verify-groups-browser.mjs` repeats for its own copy of the hash", () => {
    // WHY: the browser row writes the hash of a text into the index from
    // Node, so its copy must give the same digits as this module.
    expect(hashText("abc")).toBe("11f9f91ac18c8d")
    expect(hashText("x-editor format guide")).toBe("0166256e6273f1")
    expect(guideClientId(hashText("abc"))).toBe(198086555)
  })

  it("changes with one letter, one space or the order of two letters", () => {
    const base = hashText("To write bold text: **bold text**")
    expect(hashText("To write bold text: **bold texT**")).not.toBe(base)
    expect(hashText("To write bold text: **bold text** ")).not.toBe(base)
    expect(hashText("ab")).not.toBe(hashText("ba"))
  })

  it("gives no repeat for 2000 different short texts", () => {
    const seen = new Set<string>()
    for (let index = 0; index < 2000; index += 1) seen.add(hashText(`line ${index}`))
    expect(seen.size).toBe(2000)
  })
})

describe("the Yjs client id of a seed", () => {
  it("is the same for the same hash on every machine", () => {
    expect(guideClientId("0123456789abcd")).toBe(guideClientId("0123456789abcd"))
  })

  it("is another number for another hash", () => {
    expect(guideClientId(hashText("one"))).not.toBe(guideClientId(hashText("two")))
  })

  it("is an unsigned 32-bit number and never 0", () => {
    for (const text of ["", "a", "b", "the guide", "x".repeat(500)]) {
      const id = guideClientId(hashText(text))
      expect(Number.isInteger(id)).toBe(true)
      expect(id).toBeGreaterThan(0)
      expect(id).toBeLessThanOrEqual(0xffffffff)
    }
    expect(guideClientId("")).toBe(1)
  })
})

describe("the seed decision", () => {
  it("waits while the index has not synced, whatever else is true", () => {
    for (const found of [false, true]) {
      for (const seeded of [false, true]) {
        expect(decideGuideSeed({ synced: false, found, seeded }), `found ${found} seeded ${seeded}`).toBe("wait")
      }
    }
  })

  it("seeds when the index synced and has no guide and no flag", () => {
    expect(decideGuideSeed({ synced: true, found: false, seeded: false })).toBe("seed")
  })

  it("never seeds again when the flag is set and the guide is gone (the user deleted it)", () => {
    expect(decideGuideSeed({ synced: true, found: false, seeded: true })).toBe("none")
  })

  it("does nothing when the guide exists and the flag is set", () => {
    expect(decideGuideSeed({ synced: true, found: true, seeded: true })).toBe("none")
  })

  it("adopts a guide that has no flag, so a second machine seeds nothing", () => {
    expect(decideGuideSeed({ synced: true, found: true, seeded: false })).toBe("adopt")
  })
})

describe("the update decision", () => {
  const bundledHash = hashText("the new text")
  const oldHash = hashText("the old text")
  const exportHash = hashText("the old export")

  it("is current when the document got this text already", () => {
    expect(decideGuideUpdate({ bundledHash, textHash: bundledHash, exportHash, currentExportHash: hashText("edited") })).toBe("current")
    expect(decideGuideUpdate({ bundledHash, textHash: bundledHash, exportHash: null, currentExportHash: exportHash })).toBe("current")
  })

  it("replaces the text when the export is the export of the last seed", () => {
    expect(decideGuideUpdate({ bundledHash, textHash: oldHash, exportHash, currentExportHash: exportHash })).toBe("replace")
  })

  it("leaves the text when the user edited it", () => {
    expect(decideGuideUpdate({ bundledHash, textHash: oldHash, exportHash, currentExportHash: hashText("edited") })).toBe("leave")
  })

  it("leaves the text when the state is not known", () => {
    expect(decideGuideUpdate({ bundledHash, textHash: null, exportHash: null, currentExportHash: exportHash })).toBe("leave")
    expect(decideGuideUpdate({ bundledHash, textHash: oldHash, exportHash: null, currentExportHash: exportHash })).toBe("leave")
    expect(decideGuideUpdate({ bundledHash, textHash: null, exportHash, currentExportHash: exportHash })).toBe("leave")
  })
})

describe("the claim", () => {
  it("is owned by the machine whose token the index holds", () => {
    expect(ownsClaim("token-a", "token-a")).toBe(true)
    expect(ownsClaim("token-b", "token-a")).toBe(false)
    expect(ownsClaim(null, "token-a")).toBe(false)
  })
})
