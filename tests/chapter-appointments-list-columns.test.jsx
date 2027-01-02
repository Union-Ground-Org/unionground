import { readFileSync } from "node:fs";
import { render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ChapterAppointmentsPanel } from "../src/components/ChapterAppointmentsPanel.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";

// UX-UNIONGROUND-AUDIT-WEB-LONG-LISTS-NO-PAGING-20261207 (#12795, areas admin,
// advisor and coordinator appointments; findings U02-146, U02-148, U02-151,
// U02-153, U10-33, U10-36, U10-39, U07-179, U07-181, U07-183). The three pages
// share this panel. Member, type, time and status sat inline and zig-zagged,
// and upcoming and long-past appointments looked the same. They are fixed
// columns now, under a heading where each group starts. Measured in the T3
// preview (admin, /m/admin/appointments, 1280 px): every row's columns start at
// 357, 510, 650 and 878 px, upcoming and past alike; at 320 px each row stacks
// to one column with no page-level horizontal scroll.

const row = (id, memberName, startsAt, status) => ({
  id, memberName, appointmentType: "office_hours", durationMinutes: 30, startsAt,
  endsAt: new Date(Date.parse(startsAt) + 30 * 60_000).toISOString(), status,
  stewardId: "steward-1", stewardName: "Maria Santos",
});

afterEach(() => { vi.useRealTimers(); });

describe("the chapter appointments list", () => {
  for (const [lang, upcoming, past] of [["en", "Upcoming", "Past"], ["es", "Próximas", "Pasadas"]]) {
    it(`heads the upcoming and the past appointments, in list order (${lang})`, async () => {
      vi.useFakeTimers({ toFake: ["Date"] });
      vi.setSystemTime(new Date("2026-08-15T12:00:00Z"));
      const api = { loadChapterAppointments: vi.fn().mockResolvedValue({
        rows: [row("a", "Darnell Foster", "2026-08-20T14:00:00Z", "confirmed"), row("b", "Renata Cole", "2026-08-18T14:00:00Z", "confirmed"), row("c", "Jordan Lee", "2026-08-10T14:00:00Z", "completed")],
        nextCursor: null, total: 3,
      }) };
      render(<LanguageProvider lang={lang}><ChapterAppointmentsPanel api={api} onNotice={vi.fn()} /></LanguageProvider>);
      const list = (await screen.findAllByRole("article"))[0].closest("ul");
      const headings = within(list).getAllByRole("heading", { level: 3 }).map((heading) => heading.textContent);
      expect(headings).toEqual([upcoming, past]);
      // Each heading sits right before its group's first row.
      const items = [...list.children].map((item) => item.querySelector("h3")?.textContent ?? item.querySelector("article")?.getAttribute("aria-label"));
      expect(items).toEqual([upcoming, "Darnell Foster", "Renata Cole", past, "Jordan Lee"]);
    });
  }

  it("lays each row's member, type, time and status in fixed columns, one per line on a narrow screen", () => {
    const sheet = readFileSync("src/components/ChapterAppointmentsPanel.css", "utf8");
    expect(sheet).toContain(".chapter-appts .chapter-appts__summary { display: grid; grid-template-columns: minmax(0, 1.1fr) minmax(0, 1fr) minmax(0, 1.7fr) minmax(0, 0.8fr); }");
    expect(sheet).toContain(".chapter-appts .chapter-appts__row-actions { min-width: 12.25rem; justify-content: flex-end; }");
    expect(sheet).toMatch(/@media \(max-width: 40rem\) \{ \.chapter-appts \.chapter-appts__summary \{ grid-template-columns: minmax\(0, 1fr\); \}/u);
  });
});
