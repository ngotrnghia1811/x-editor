import { describe, expect, it } from "vitest"
import { dailyNoteTitle, fillPlaceholders, findDailyTemplate, listTemplates, localDateKey, localTimeText, placeholderValues, titleFromTemplate } from "../src/documents/daily-note"
import type { DocumentSummary } from "../src/documents/document-index"

// Unit 27D, W2: the title of the daily note and the placeholder values use
// the local date and time of the machine.

function summary(id: string, title: string, extra: Partial<DocumentSummary> = {}): DocumentSummary {
  return { id, title, titleIsExplicit: true, createdAt: 0, updatedAt: 0, pinned: false, ...extra }
}

describe("daily note title (Unit 27D)", () => {
  it("writes the local date and the English weekday, the format that the user chose", () => {
    expect(dailyNoteTitle(new Date(2026, 9, 5, 8, 0))).toBe("2026-10-05 Monday")
    expect(dailyNoteTitle(new Date(2026, 9, 11, 23, 59))).toBe("2026-10-11 Sunday")
    expect(dailyNoteTitle(new Date(2027, 0, 2, 0, 0))).toBe("2027-01-02 Saturday")
  })

  it("uses the local day at the edges of the day, not the UTC day", () => {
    expect(localDateKey(new Date(2026, 9, 5, 0, 0, 1))).toBe("2026-10-05")
    expect(localDateKey(new Date(2026, 9, 5, 23, 59, 59))).toBe("2026-10-05")
  })

  it("writes the time with 24 hours and two digits", () => {
    expect(localTimeText(new Date(2026, 9, 5, 7, 3))).toBe("07:03")
    expect(localTimeText(new Date(2026, 9, 5, 19, 45))).toBe("19:45")
  })
})

describe("placeholders (Unit 27D)", () => {
  it("fills each placeholder, and leaves an unknown one or a spaced one as it is", () => {
    const values = placeholderValues(new Date(2026, 9, 5, 14, 5), "Plan")
    expect(fillPlaceholders("{{date}} {{time}} {{title}} {{date}}", values)).toBe("2026-10-05 14:05 Plan 2026-10-05")
    expect(fillPlaceholders("{{name}} {{ date }} {{DATE}}", values)).toBe("{{name}} {{ date }} {{DATE}}")
  })

  it("names a new document from a template: the date after the title, or the filled title", () => {
    const day = new Date(2026, 9, 5, 9, 15)
    expect(titleFromTemplate("Meeting notes", day)).toBe("Meeting notes 2026-10-05")
    expect(titleFromTemplate("Standup {{date}} {{time}}", day)).toBe("Standup 2026-10-05 09:15")
    expect(titleFromTemplate("{{title}}", day)).toBe("2026-10-05")
  })
})

describe("templates in the list (Unit 27D)", () => {
  it("lists the templates in list order, and finds the oldest template named Daily, with no case", () => {
    const list = [
      summary("n", "Note"),
      summary("d2", "daily ", { template: true, createdAt: 20 }),
      summary("m", "Meeting", { template: true, createdAt: 5 }),
      summary("d1", "Daily", { template: true, createdAt: 10 }),
      summary("x", "Daily"),
    ]
    expect(listTemplates(list).map((entry) => entry.id)).toEqual(["d2", "m", "d1"])
    expect(findDailyTemplate(list)?.id).toBe("d1")
    expect(findDailyTemplate([summary("x", "Daily")])).toBeNull()
  })
})
