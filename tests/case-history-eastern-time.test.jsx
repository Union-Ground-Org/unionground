import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { CaseHistoryTimeline } from "../src/components/CaseHistoryTimeline.jsx";
import { CasesView } from "../src/views/CasesView.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { formatHistoryValue } from "../src/lib/caseHistoryValue.js";
import { t } from "../src/lib/i18n.js";

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); });
const winter = "2026-01-15T17:05:00Z";
const summer = "2026-07-15T17:05:00Z";

it.each(["America/Los_Angeles", "Asia/Tokyo"].flatMap((zone) => ["en", "es"].map((lang) => [zone, lang])))(
  "labels case history fields, events and fallback notes with the shared group clock in %s / %s", async (zone, lang) => {
    vi.stubEnv("TZ", zone);
    const NativeDateTimeFormat = Intl.DateTimeFormat;
    vi.spyOn(Intl, "DateTimeFormat").mockImplementation(function(locale, options) {
      return new NativeDateTimeFormat(locale, { timeZone: zone, ...options });
    });
    expect(new Intl.DateTimeFormat().resolvedOptions().timeZone).toBe(zone);
    const expected = lang === "es" ? "15 ene 2026, 12:05 p. m. EST" : "Jan 15, 2026, 12:05 PM EST";
    const summerExpected = lang === "es" ? "15 jul 2026, 1:05 p. m. EDT" : "Jul 15, 2026, 1:05 PM EDT";
    const format = (value, key) => formatHistoryValue(value, { key, lang, t: (name, vars) => t(lang, name, vars) });
    for (const key of ["deadline", "due_at", "created_at", "decided_at", "custom_at"]) {
      expect(format(winter, key)).toBe(expected);
      expect(format(summer, key)).toBe(summerExpected);
    }
    expect(format(winter, "summary")).toBe(winter);
    expect(format("Keep the worker's words verbatim", "summary")).toBe("Keep the worker's words verbatim");
    expect(format("not-a-date", "due_at")).toBe("not-a-date");
    expect(format("2026-01-15", "deadline")).not.toMatch(/ET|EST|EDT/);
    const rows = [
      { event_id: "field", kind: "fields", at: winter, details: { table: "member_cases", changes: { deadline: { old: winter, new: summer } } } },
      { event_id: "note", kind: "note", at: summer, details: { body: "Tamarack history note" } },
      { event_id: "invalid", kind: "note", at: "invalid", details: { body: "Undated history note" } },
    ];
    render(<LanguageProvider lang={lang}><CaseHistoryTimeline caseId="tamarack-case" api={{ loadCaseHistory: vi.fn().mockResolvedValue({ rows, nextBefore: null }) }} /></LanguageProvider>);
    await screen.findByText("Tamarack history note");
    const stamps = [...document.querySelectorAll(".case-history__event-head time")];
    expect(stamps[0]).toHaveTextContent(expected);
    expect(stamps[1]).toHaveTextContent(summerExpected);
    expect(stamps[0]).toHaveAttribute("datetime", "2026-01-15T17:05:00.000Z");
    expect(stamps[2]).not.toHaveAttribute("datetime");
    expect(document.querySelector(".case-history__changes")).toHaveTextContent(expected);
    expect(document.querySelector(".case-history__changes")).toHaveTextContent(summerExpected);
    cleanup();
    const item = { id: "tamarack-case", reference: "TAM-1", title: "Tamarack schedule issue", type: "Scheduling", status: "active", step: "Intake", deadlineValue: null, files: [],
      updates: [winter, summer, null].map((created_at, id) => ({ id: `note-${id}`, body: `Tamarack fallback ${id}`, created_at })) };
    render(<LanguageProvider lang={lang}><CasesView data={{ cases: [item] }} focus={{ caseId: item.id }} /></LanguageProvider>);
    const dialog = await screen.findByRole("dialog", { name: item.title });
    expect(within(dialog).getByText("Tamarack fallback 0").closest("article").querySelector("time")).toHaveTextContent(expected);
    expect(within(dialog).getByText("Tamarack fallback 1").closest("article").querySelector("time")).toHaveTextContent(summerExpected);
    expect(within(dialog).getByText("Tamarack fallback 2").closest("article").querySelector("time")).not.toHaveAttribute("datetime");
  },
);

// #9530: a member's own case history reads on the clock My cases passes; staff
// desks pass none and keep the default group clock above.
it.each([
  ["en", "Jan 15, 2026, 9:05 AM PST", "Jan 15, 2026, 12:05 PM EST"],
  ["es", "15 ene 2026, 9:05 a. m. PST", "15 ene 2026, 12:05 p. m. EST"],
])("labels %s case history on the clock it is given, and on the default clock without one", async (lang, given, fallback) => {
  const rows = [{ event_id: "note", kind: "note", at: winter, details: { body: "Zoned history note" } }];
  const api = { loadCaseHistory: vi.fn().mockResolvedValue({ rows, nextBefore: null }) };
  render(<LanguageProvider lang={lang}><CaseHistoryTimeline caseId="zoned-case" api={api} timeZone="America/Los_Angeles" /></LanguageProvider>);
  await screen.findByText("Zoned history note");
  expect(document.querySelector(".case-history__event-head time")).toHaveTextContent(given);
  cleanup();
  render(<LanguageProvider lang={lang}><CaseHistoryTimeline caseId="zoned-case" api={api} /></LanguageProvider>);
  await screen.findByText("Zoned history note");
  expect(document.querySelector(".case-history__event-head time")).toHaveTextContent(fallback);
});
