// Unit 38H (Q-A 36.2, 36.3): the app makes the format guide document by
// itself, and it keeps the text of the guide up to date while the user does
// not edit it. These are the pure rules, so a plain Node test can check them.
// The wiring is in `main.ts` (`keepFormatGuide`).

// The switch for an automated start. Playwright and other drivers set
// `navigator.webdriver`. Under that flag the app seeds no guide, so the
// check scripts (which count the rows of the sidebar and the files of the
// sync folder) see the same documents as before unit 38H.
// - "on" in this localStorage key seeds the guide under automation too. The
//   rows of unit 38H set it.
// - "off" seeds no guide, even in a normal start.
// WHY a key and not an environment variable: the page cannot read the
// environment of the Electron main process.
export const GUIDE_SEED_SWITCH_KEY = "x-editor.guide-seed"

export interface GuideSeedSwitch {
  // `navigator.webdriver === true`.
  readonly automated: boolean
  // The value of `GUIDE_SEED_SWITCH_KEY`, or null.
  readonly override: string | null
}

export function guideSeedAllowed(input: GuideSeedSwitch): boolean {
  if (input.override === "on") return true
  if (input.override === "off") return false
  return !input.automated
}

// A short hash of a text. WHY not `crypto.subtle`: the page also runs on a
// plain `http://` address of the LAN hub, where `crypto.subtle` is missing.
// Two 32-bit mixes of the code units (the cyrb53 idea), written as 14 hex
// digits. It names a version of a text. It is no secret.
export function hashText(text: string): string {
  let h1 = 0xdeadbeef
  let h2 = 0x41c6ce57
  for (let index = 0; index < text.length; index++) {
    const code = text.charCodeAt(index)
    h1 = Math.imul(h1 ^ code, 2654435761)
    h2 = Math.imul(h2 ^ code, 1597334677)
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909)
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909)
  const high = (h2 >>> 0) & 0x1fffff
  return `${high.toString(16).padStart(6, "0")}${(h1 >>> 0).toString(16).padStart(8, "0")}`
}

// The Yjs client id of the seed of one text version. WHY a fixed id: two
// machines that seed the same version at the same moment, or one machine
// that seeds it twice after a crash, then write the same Yjs structs
// (`client`, `clock`). Yjs keeps one copy of a struct that it already holds,
// so the text never doubles. A client id is an unsigned 32-bit number, and 0
// stays free.
export function guideClientId(textHash: string): number {
  let value = 0
  for (let index = 0; index < textHash.length; index++) value = (Math.imul(value, 31) + textHash.charCodeAt(index)) >>> 0
  return value === 0 ? 1 : value
}

export type GuideSeedDecision =
  // The index has not synced with the hub. Seed nothing yet.
  | "wait"
  // Nothing to do: the guide exists and was seen, or the user deleted it.
  | "none"
  // Make the guide document and record the flag, in one transaction.
  | "seed"
  // A guide exists with no flag (a copy of unit 38F, or from another
  // machine). Record the flag only. Never change the text.
  | "adopt"

export interface GuideSeedInput {
  // The index connection is "synced" (the hub answered, step 2 of the Yjs
  // sync arrived).
  readonly synced: boolean
  // `findFormatGuide` found a guide in the synced index.
  readonly found: boolean
  // The flag `seeded` of the index is set.
  readonly seeded: boolean
}

// WHY the flag: a document that the user deleted is gone from the index. With
// no flag, "no guide in the index" would mean "never made", and the guide
// would come back after each delete. The flag lives in the synced index, so
// every machine knows that a machine made the guide once.
export function decideGuideSeed(input: GuideSeedInput): GuideSeedDecision {
  if (!input.synced) return "wait"
  if (input.found) return input.seeded ? "none" : "adopt"
  return input.seeded ? "none" : "seed"
}

export type GuideUpdateDecision =
  // The document already holds this version.
  | "current"
  // The user did not edit it. Replace the text with one Yjs diff.
  | "replace"
  // The user edited it, or its state is not known. Keep it. Record the
  // version so the check runs once for each version.
  | "leave"

export interface GuideUpdateInput {
  // Hash of the bundled text of this build.
  readonly bundledHash: string
  // Hash of the bundled text that the document got last (the index flag).
  readonly textHash: string | null
  // Hash of the Export Markdown of the document right after that.
  readonly exportHash: string | null
  // Hash of the Export Markdown of the document now.
  readonly currentExportHash: string
}

// WHY the hash of the export and not a flag of the editor: the user can edit
// the guide on any machine. The text of the document is the proof. A build
// with a new serializer reads the same document as "edited", so the rule
// fails on the safe side. It never overwrites a text that it cannot match.
export function decideGuideUpdate(input: GuideUpdateInput): GuideUpdateDecision {
  if (input.textHash === input.bundledHash) return "current"
  if (input.textHash === null || input.exportHash === null) return "leave"
  return input.currentExportHash === input.exportHash ? "replace" : "leave"
}

// The machine with the claim in the index is the machine that updates. Each
// machine writes its token, the sync picks one value for every machine, and
// a machine goes on only when the value is its own token.
export function ownsClaim(claimToken: string | null, token: string): boolean {
  return claimToken === token
}
