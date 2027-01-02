import { fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AppointmentsView } from "../src/views/AppointmentsView.jsx";
import { ChapterAppointmentsPanel } from "../src/components/ChapterAppointmentsPanel.jsx";
import { StewardAppointmentsPanel } from "../src/components/StewardAppointmentsPanel.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { buildIcsCalendar } from "../src/lib/ics.js";

const winter = {
  id: "winter", memberName: "Renata Cole", stewardName: "Sam Okafor", stewardId: "sam",
  type: "contract_questions", appointmentType: "contract_questions", durationMinutes: 45,
  startsAt: "2026-11-16T18:00:00Z", endsAt: "2026-11-16T18:45:00Z", status: "confirmed",
  dateLabel: "Wrong cached day", timeLabel: "3:00 AM", endTimeLabel: "3:45 AM",
};
const summer = { ...winter, id: "summer", startsAt: "2026-07-15T17:00:00Z", endsAt: "2026-07-15T17:30:00Z", status: "completed", durationMinutes: 30 };
const legacy = { ...summer, id: "legacy", startsAt: "2026-07-14T17:00:00Z", endsAt: null, memberName: "Taylor Morgan" };
const wrap = (node, lang) => <LanguageProvider lang={lang}>{node}</LanguageProvider>;
afterEach(() => vi.useRealTimers());

describe("appointment clocks use raw Eastern instants", () => {
  it.each(["en", "es"])("shows one date and zone for each same-day staff booking in %s", async (lang) => {
    const overnightUtc = { ...summer, id: "overnight-utc", startsAt: "2026-07-15T23:45:00Z", endsAt: "2026-07-16T00:15:00Z" };
    render(wrap(<ChapterAppointmentsPanel api={{ loadChapterAppointments: async () => ({ rows: [winter, summer, overnightUtc], total: 3 }) }} />, lang));
    const rows = await screen.findAllByRole("article");
    const periods = lang === "es" ? /p\.\s*m\./ : /PM/;
    expect(rows[0]).toHaveTextContent(lang === "es" ? /lun.*16 (?:de )?nov.*2026/ : /Mon.*Nov 16.*2026/);
    expect(rows[1]).toHaveTextContent(lang === "es" ? /mié.*15 (?:de )?jul/ : /Wed.*Jul 15/);
    for (const [row, hours, zone] of [
      [rows[0], /1:00\s*–\s*1:45/, /\bEST\b/g],
      [rows[1], /1:00\s*–\s*1:30/, /\bEDT\b/g],
      [rows[2], /7:45\s*–\s*8:15/, /\bEDT\b/g],
    ]) {
      const time = within(row).getByText(hours);
      expect(time).toHaveTextContent(periods);
      expect(time.textContent.match(/2026/g)).toHaveLength(1);
      expect(time.textContent.match(zone)).toHaveLength(1);
    }
    expect(rows[0]).toHaveTextContent("45 min");
    expect(rows[1]).toHaveTextContent("30 min");
    expect(document.body.textContent).not.toMatch(/your local|tu hora local|PST|GMT\+9/);
  });

  it("retains each date at Eastern midnight and each period at noon", async () => {
    const overnight = { ...winter, id: "overnight", startsAt: "2026-11-29T04:45:00Z", endsAt: "2026-11-29T05:15:00Z" };
    const midday = { ...winter, id: "midday", startsAt: "2026-11-28T16:45:00Z", endsAt: "2026-11-28T17:15:00Z" };
    render(wrap(<ChapterAppointmentsPanel api={{ loadChapterAppointments: async () => ({ rows: [overnight, midday], total: 2 }) }} />, "en"));
    const [overnightRow, middayRow] = await screen.findAllByRole("article");
    expect(overnightRow).toHaveTextContent(/Nov 28.*11:45 PM EST.*Nov 29.*12:15 AM EST/);
    expect(middayRow).toHaveTextContent(/11:45 AM\s*–\s*12:15 PM EST/);
    expect(middayRow.textContent.match(/2026/g)).toHaveLength(1);
  });

  it("distinguishes two occurrences of the same clock time when the clocks turn back", async () => {
    const fallback = { ...winter, id: "fallback", startsAt: "2026-11-01T05:15:00Z", endsAt: "2026-11-01T06:15:00Z" };
    render(wrap(<ChapterAppointmentsPanel api={{ loadChapterAppointments: async () => ({ rows: [fallback], total: 1 }) }} />, "en"));
    const row = await screen.findByRole("article");
    expect(row).toHaveTextContent(/1:15 AM EDT\s*–\s*1:15 AM EST/);
    expect(row.textContent.match(/2026/g)).toHaveLength(1);
  });

  it.each(["en", "es"])("keeps the same range text without Intl formatRange (%s)", async (lang) => {
    const noon = { ...winter, id: "noon", startsAt: "2026-11-16T16:45:00Z", endsAt: "2026-11-16T17:15:00Z" };
    const api = { loadChapterAppointments: async () => ({ rows: [winter, noon], total: 2 }) };
    async function bookingRanges() {
      const view = render(wrap(<ChapterAppointmentsPanel api={api} />, lang));
      const [afternoon, midday] = await screen.findAllByRole("article");
      const ranges = [within(afternoon).getByText(/1:00/).textContent, within(midday).getByText(/11:45/).textContent];
      view.unmount();
      return ranges;
    }
    const expected = await bookingRanges();
    const prototype = Intl.DateTimeFormat.prototype;
    const descriptor = Object.getOwnPropertyDescriptor(prototype, "formatRange");
    Reflect.deleteProperty(prototype, "formatRange");
    try {
      expect(await bookingRanges()).toEqual(expected);
    } finally {
      Object.defineProperty(prototype, "formatRange", descriptor);
    }
  });

  it.each(["en", "es"])("shows one date and zone on Steward booking rows in %s", async (lang) => {
    render(wrap(<StewardAppointmentsPanel api={{ loadAppointments: async () => ({ upcoming: [winter], recent: [summer, legacy], windows: [{ weekday: 1, startMinute: 540, endMinute: 600 }], schedule: { accepting: true }, stats: {} }) }} />, lang));
    await screen.findByText("Taylor Morgan");
    const labels = [...document.querySelectorAll(".cwk-time")].map(x => x.textContent);
    expect(labels[0]).toMatch(/1:00\s*–\s*1:45.*EST$/);
    expect(labels[1]).toMatch(/1:00\s*–\s*1:30.*EDT$/);
    for (const label of labels.slice(0, 2)) {
      expect(label.match(/2026/g)).toHaveLength(1);
      expect(label.match(/\bE[SD]T\b/g)).toHaveLength(1);
    }
    expect(labels[0]).toMatch(lang === "es" ? /lun.*16 nov/ : /Mon.*Nov 16/);
    expect(labels[0]).toMatch(lang === "es" ? /p\.\s*m\./ : /PM/);
    expect(labels[2]).toMatch(/2026.*1:00.*EDT$/);
    expect(labels[2]).not.toContain("–");
  });

  it.each(["en", "es"])("shows one date and zone on Member booking rows in %s", (lang) => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(new Date("2026-11-09T17:00:00Z"));
    render(wrap(<AppointmentsView data={{ appointments: [winter, summer, legacy] }} api={{ slots: async () => ({ slots: [] }) }} onCancel={vi.fn()} onBook={vi.fn()} onReschedule={vi.fn()} />, lang));
    const upcoming = document.querySelector(".mappt-row:not(.mappt-row--past)");
    const past = document.querySelector(".mappt-row--past");
    const upcomingRange = within(upcoming).getByText(/1:00\s*–\s*1:45.*EST/);
    const pastRange = within(past).getByText(/1:00\s*–\s*1:30.*EDT/);
    for (const range of [upcomingRange, pastRange]) {
      expect(range.textContent.match(/2026/g)).toHaveLength(1);
      expect(range.textContent.match(/\bE[SD]T\b/g)).toHaveLength(1);
    }
    expect(upcoming).toHaveTextContent(lang === "es" ? /lun.*16 nov/ : /Mon.*Nov 16/);
    expect(past).toHaveTextContent(lang === "es" ? /mié.*15 jul/ : /Wed.*Jul 15/);
    const legacyRow = document.querySelector('[data-automation-source-id="legacy"]');
    const legacyRange = within(legacyRow).getByText(/2026.*1:00.*EDT/);
    expect(legacyRange).not.toHaveTextContent("–");
    expect(document.body.textContent).not.toMatch(/Wrong cached|your local|tu hora local/);
    fireEvent.click(within(upcoming).getByRole("button", { name: lang === "es" ? "Reprogramar" : "Reschedule" }));
    expect(screen.getByRole("dialog")).toHaveTextContent(lang === "es" ? "16 nov 2026, 1:00 p. m. EST" : "Nov 16, 2026, 1:00 PM EST");
  });

  it.each(["en", "es"])("keeps the Member diary and reschedule summary on the group's day (%s)", async (lang) => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(new Date("2026-11-28T18:00:00Z"));
    const pacific = { ...winter, timeZone: "America/Los_Angeles", startsAt: "2026-11-29T04:45:00Z", endsAt: "2026-11-29T05:15:00Z" };
    const past = { ...pacific, id: "past", status: "completed" };
    const cancelled = { ...pacific, id: "cancelled", status: "cancelled" };
    const later = { ...pacific, id: "later", startsAt: "2026-11-29T05:15:00Z", endsAt: "2026-11-29T05:45:00Z" };
    const api = { slots: async () => ({ slots: [{ startsAt: later.startsAt }] }) };
    const { container } = render(wrap(<AppointmentsView data={{ appointments: [pacific, past, cancelled, later] }} api={api} onCancel={vi.fn()} onBook={vi.fn()} onReschedule={vi.fn()} />, lang));
    const upcoming = container.querySelector(".mappt-row:not(.mappt-row--past)");
    expect(upcoming.querySelector(".mappt-datebox__day")).toHaveTextContent(/^28$/);
    const day = lang === "es" ? /sáb.*28 nov/ : /Sat.*Nov 28/;
    expect(container.querySelector('[data-automation-source-id="later"] .mappt-datebox__day')).toHaveTextContent(/^28$/);
    for (const row of container.querySelectorAll('.mappt-row:not([data-automation-source-id="later"])')) {
      const time = within(row).getByText(/8:45\s*–\s*9:15/);
      expect(time).toHaveTextContent(day);
      expect(time.textContent.match(/2026/g)).toHaveLength(1);
      expect(time.textContent.match(/\bPST\b/g)).toHaveLength(1);
    }
    expect(container).not.toHaveTextContent(/\(ET\)/);
    fireEvent.click(within(upcoming).getByRole("button", { name: lang === "es" ? "Reprogramar" : "Reschedule" }));
    expect(screen.getByRole("dialog")).toHaveTextContent(lang === "es" ? "28 nov 2026, 8:45 p. m. PST" : "Nov 28, 2026, 8:45 PM PST");
    expect(await within(screen.getByRole("dialog")).findByRole("button", { name: /9:15.*PST/ })).toBeVisible();
  });

  it("keeps calendar-export instants and durations unchanged", () => {
    const calendar = buildIcsCalendar([winter, summer]);
    expect(calendar).toContain("DTSTART:20261116T180000Z");
    expect(calendar).toContain("DTEND:20261116T184500Z");
    expect(calendar).toContain("DTSTART:20260715T170000Z");
    expect(calendar).toContain("DTEND:20260715T173000Z");
  });
});
