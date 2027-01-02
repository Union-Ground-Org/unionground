// #9446: the server fixes an estimated unfair labor practice date on the clock
// its flag had when it was made, and the list of cases waiting for a Steward
// is not told that clock. The case's own clock can be another one, so no day
// count is right for every row. The list names the date as an estimate and
// stops there: no count, no urgency, no other read, the server's order.
import { act, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { listUnassignedChapterCases } from "../src/features/caseIntake/api.js";
import { StewardCaseIntake } from "../src/features/caseIntake/StewardCaseIntake.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";

const row = (id, more = {}) => ({ id, reference: `GR-${id}`, caseType: "Pay", step: "Intake", deadline: null, ulpDeadline: "2027-01-31", memberName: "Maya Lin", ...more });
const WORDS = {
  en: { date: "Estimated ULP filing date: Jan 31, 2027", take: "Take this issue" },
  es: { date: "Fecha estimada para presentar el cargo: 31 ene 2027", take: "Tomar este asunto" },
};
const COUNT = /days? left|due today|check whether|quedan? \d|vence hoy|verifica si/i;
const items = () => [...document.querySelectorAll(".detail-record__list > li")];
const client = (rows) => ({ rpc: vi.fn(async () => ({ data: rows, error: null })), from: vi.fn() });
const open = async (lang, db) => {
  const api = { openCaseForMember: vi.fn(), searchCaseMembers: vi.fn(), claimCase: vi.fn(), listUnassignedCases: () => listUnassignedChapterCases(db) };
  render(<LanguageProvider lang={lang} shutOffAndLegalThreatEnabled><StewardCaseIntake api={api} /></LanguageProvider>);
  await act(async () => { await vi.advanceTimersByTimeAsync(0); });
};

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

describe.each(["en", "es"])("the waiting list's filing date (%s)", (lang) => {
  const words = WORDS[lang];

  // Each instant is a second before January 31, 2027 begins on that clock.
  it.each([
    [undefined, "2027-01-31T04:59:59Z"], ["America/New_York", "2027-01-31T04:59:59Z"],
    ["America/Puerto_Rico", "2027-01-31T03:59:59Z"], ["Asia/Tokyo", "2027-01-30T14:59:59Z"],
    ["America/Los_Angeles", "2027-01-31T07:59:59Z"], ["Pacific/Honolulu", "2027-01-31T09:59:59Z"],
  ])("is named as an estimate without a count, before, on and after the day (%s)", async (timeZone, before) => {
    vi.setSystemTime(Date.parse(before));
    await open(lang, client([row("1", { timeZone })]));
    const shown = items()[0].textContent;
    expect(shown).toContain(words.date);
    expect(shown).not.toMatch(COUNT);
    for (const wait of [1000, 86_400_000]) {
      await act(async () => { await vi.advanceTimersByTimeAsync(wait); });
      expect(items()[0].textContent).toBe(shown);
    }
    // No urgent look, and no tag that cannot wrap on a phone.
    expect(items()[0].querySelector(".cwk-chip")).toBeNull();
  });

  // 11:30 PM Eastern on January 30: January 31 has begun in Puerto Rico, where
  // the flag was made, and the case itself was put on Eastern time afterwards.
  it("counts nothing for a flag made on another clock than the case's, and does not ask for the case's", async () => {
    vi.setSystemTime(Date.parse("2027-01-31T04:30:00Z"));
    const db = client([row("1")]);
    db.from.mockImplementation(() => ({ select: () => ({ in: async () => ({ data: [{ id: "1", time_zone: "America/New_York" }], error: null }) }) }));
    await open(lang, db);
    expect(items()[0].textContent).toContain(words.date);
    expect(items()[0].textContent).not.toMatch(COUNT);
    expect(db.from).not.toHaveBeenCalled();
    expect(db.rpc).toHaveBeenCalledExactlyOnceWith("list_unassigned_chapter_cases");
  });

  it("keeps the server's order and the rest of each row", async () => {
    vi.setSystemTime(Date.parse("2027-01-30T17:00:00Z"));
    await open(lang, client([row("2", { ulpDeadline: "2027-03-02" }), row("1"), row("3", { ulpDeadline: null })]));
    expect(items().map((item) => item.querySelector("strong").textContent.slice(0, 4))).toEqual(["GR-2", "GR-1", "GR-3"]);
    for (const item of items()) expect(item.querySelector("small").textContent).toContain("Maya Lin");
    expect(screen.getAllByRole("button", { name: words.take })).toHaveLength(3);
    expect(items()[2].textContent).not.toContain(words.date.split(":")[0]);
  });
});
