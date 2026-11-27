// Unit 38E: the steps of the palette command "Repair escaped math", with no
// DOM and no Yjs. `main.ts` gives the two document steps, and the tests give
// fakes (`tests/math-repair-flow.test.ts`).
//
// WHY two phases: the user decided (Q-A 34.2) that the command first shows
// how many runs it found in all documents, and repairs only after a click on
// **Repair**. The scan changes nothing. The repair reads each document again,
// because a document can change between the two steps, so it never trusts the
// count of the scan.

export interface MathDocumentRef {
  readonly id: string
  readonly title: string
}

export interface DocumentMathRuns extends MathDocumentRef {
  readonly runs: number
}

export interface MathScan {
  // Only the documents with at least one run, in the order of the list.
  readonly documents: readonly DocumentMathRuns[]
  readonly runs: number
  // The documents that the scan could not read: the hub closed the room, or
  // the read failed. Their text stays as it is.
  readonly skipped: number
  readonly cancelled: boolean
}

export interface MathRepairResult {
  readonly documents: number
  readonly runs: number
  readonly skipped: number
}

export interface MathRepairSteps {
  listDocuments(): readonly MathDocumentRef[]
  // The number of runs of one document, with no change. Null when the
  // document cannot be read now.
  countDocument(id: string): Promise<number | null>
  // Repairs one document in one transaction and gives the number of runs that
  // it repaired. Null when the document cannot be written now.
  repairDocument(id: string): Promise<number | null>
}

export interface MathScanOptions {
  // True stops the scan before the next document.
  readonly isCancelled?: () => boolean
  readonly onProgress?: (done: number, total: number) => void
  readonly onError?: (id: string, error: unknown) => void
}

export async function scanEscapedMath(steps: MathRepairSteps, options: MathScanOptions = {}): Promise<MathScan> {
  const listed = steps.listDocuments()
  const documents: DocumentMathRuns[] = []
  let runs = 0
  let skipped = 0
  let cancelled = false
  for (const [index, ref] of listed.entries()) {
    if (options.isCancelled?.() === true) {
      cancelled = true
      break
    }
    options.onProgress?.(index, listed.length)
    try {
      const count = await steps.countDocument(ref.id)
      if (count === null) skipped += 1
      else if (count > 0) {
        documents.push({ ...ref, runs: count })
        runs += count
      }
    } catch (error) {
      // WHY a count and no stop: one document that does not read must not
      // hide the math of all the others.
      skipped += 1
      options.onError?.(ref.id, error)
    }
  }
  options.onProgress?.(listed.length, listed.length)
  return { documents, runs, skipped, cancelled }
}

export async function repairEscapedMathDocuments(steps: MathRepairSteps, scan: MathScan, options: MathScanOptions = {}): Promise<MathRepairResult> {
  let documents = 0
  let runs = 0
  let skipped = 0
  for (const [index, ref] of scan.documents.entries()) {
    options.onProgress?.(index, scan.documents.length)
    try {
      const repaired = await steps.repairDocument(ref.id)
      if (repaired === null) skipped += 1
      else if (repaired > 0) {
        documents += 1
        runs += repaired
      }
    } catch (error) {
      skipped += 1
      options.onError?.(ref.id, error)
    }
  }
  options.onProgress?.(scan.documents.length, scan.documents.length)
  return { documents, runs, skipped }
}
