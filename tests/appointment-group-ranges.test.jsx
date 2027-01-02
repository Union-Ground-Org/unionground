// #9446 W3: appointment rows use the open chapter's reader clock; a unit
// reader also sees the owning chapter's clock when it differs.
import { render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { GroupTimeZonesProvider } from "../src/lib/groupTimeZones.js";
import { ChapterAppointmentsPanel } from "../src/components/ChapterAppointmentsPanel.jsx";
import { StewardAppointmentsPanel } from "../src/components/StewardAppointmentsPanel.jsx";

const appointment = { id: "appointment-k", memberName: "Alex Example", stewardName: "Pat Example", appointmentType: "office_hours",
  type: "office_hours", durationMinutes: 30, startsAt: "2026-12-11T17:00:00Z", endsAt: "2026-12-11T17:30:00Z", status: "confirmed" };
const api = {
  loadChapterAppointments: vi.fn().mockResolvedValue({ rows: [appointment], nextCursor: null, total: 1 }),
  loadAppointments: vi.fn().mockResolvedValue({ schedule: { accepting: true }, windows: [], upcoming: [appointment], recent: [], stats: {} }),
};

function wrap(node, lang, zones) {
  return <LanguageProvider lang={lang}><GroupTimeZonesProvider value={{ zones }}>{node}</GroupTimeZonesProvider></LanguageProvider>;
}
const zones = (chapterZone, readerZone = chapterZone) => ({ released: true, organization: { timeZone: "America/New_York" }, units: [],
  chapters: [{ chapterId: "chapter-k", timeZone: chapterZone }, { chapterId: "other", timeZone: "Europe/Berlin" }],
  memberClock: { chapterId: "chapter-k", timeZone: readerZone } });

beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(new Date("2026-12-10T12:00:00Z")); });
afterEach(() => { vi.useRealTimers(); });

describe.each([["chapter", ChapterAppointmentsPanel], ["steward", StewardAppointmentsPanel]])("%s appointment ranges", (_name, Panel) => {
  it.each(["en", "es"])("shows the reader's Pacific clock in %s", async (lang) => {
    render(wrap(<Panel chapterId="chapter-k" api={api} onNotice={vi.fn()} />, lang, zones("America/Los_Angeles")));
    const line = await screen.findByText(/9:00.*PST/);
    expect(line).toHaveTextContent(/9:30/);
    expect(line).not.toHaveTextContent(/EST/);
  });

  it("shows both the unit reader's clock and the item's chapter clock", async () => {
    render(wrap(<Panel chapterId="chapter-k" api={api} onNotice={vi.fn()} />, "en", zones("America/New_York", "Pacific/Honolulu")));
    expect(await screen.findByText(/7:00.*HST.*12:00.*EST/)).toBeVisible();
  });

  it("changes to an opened chapter instead of retaining the home chapter's clock", async () => {
    const page = render(wrap(<Panel chapterId="chapter-k" api={api} onNotice={vi.fn()} />, "en", zones("America/Los_Angeles")));
    await screen.findByText(/9:00.*PST/);
    page.rerender(wrap(<Panel chapterId="other" api={api} onNotice={vi.fn()} />, "en", zones("America/Los_Angeles")));
    // The earlier chapter's rows go at once; the new chapter's come with its own read (#9446).
    expect(screen.queryByText(/9:00.*PST/)).not.toBeInTheDocument();
    expect(await screen.findByText(/6:00.*GMT\+1/)).toBeVisible();
    expect(screen.queryByText(/9:00.*PST/)).not.toBeInTheDocument();
  });

  it("keeps the starting Eastern clock while the group-zone switch is held", async () => {
    render(wrap(<Panel chapterId="chapter-k" api={api} onNotice={vi.fn()} />, "en", { released: false }));
    expect(await screen.findByText(/12:00.*EST/)).toBeVisible();
  });
});
