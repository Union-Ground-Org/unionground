import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TodayView, greetingKeyForHour } from "../src/views/TodayView.jsx";
import AltNowPage from "../src/alt/AltNowPage.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { GroupTimeZonesProvider, normalizeGroupTimeZones } from "../src/lib/groupTimeZones.js";
import { fallbackData } from "./fixtures/retired-pre-bot/src/data/fallback.js";

// UX-UG-PHONE-HOME-GREETS-AFTERNOON-AT-EVERY-HOUR-20260920. The phone Home
// heading used to render today.greetingAfternoon unconditionally, so a member
// opening the app at 08:00 or 21:00 was told "Good afternoon" / "Buenas
// tardes". The boundaries the fix commits to are stated in TodayView and
// pinned here: before noon = morning, 12:00–17:59 = afternoon, 18:00 on =
// evening, read from the member's OWN clock.
const CASES = [
  { hour: 8, en: "Good morning, Darnell", es: "Buenos días, Darnell" },
  { hour: 14, en: "Good afternoon, Darnell", es: "Buenas tardes, Darnell" },
  { hour: 21, en: "Good evening, Darnell", es: "Buenas noches, Darnell" },
];

// Local-time construction on purpose: getHours() then reads 08/14/21 under any
// TZ the suite runs in (the record asks for UTC, Asia/Tokyo and
// Pacific/Auckland), so this file never depends on the runner's zone.
const at = (hour) => new Date(2026, 5, 16, hour, 30, 0);

function renderPhoneHome(lang) {
  render(
    <LanguageProvider lang={lang}>
      <TodayView data={fallbackData} />
    </LanguageProvider>,
  );
}

beforeEach(() => {
  // Only Date is faked: TodayView's effects still run on real timers.
  vi.useFakeTimers({ toFake: ["Date"] });
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("phone Home greeting follows the worker's clock", () => {
  for (const { hour, en, es } of CASES) {
    for (const [lang, expected] of [["en", en], ["es", es]]) {
      it(`greets ${expected} at ${String(hour).padStart(2, "0")}:30 in ${lang}`, () => {
        vi.setSystemTime(at(hour));
        renderPhoneHome(lang);
        expect(screen.getByRole("heading", { level: 1, name: new RegExp(expected) })).toBeInTheDocument();
        // and no other time of day leaked onto the first screen
        const others = CASES
          .flatMap((entry) => [entry.en, entry.es])
          .filter((greeting) => greeting !== expected);
        for (const greeting of others) {
          expect(screen.queryByRole("heading", { name: new RegExp(greeting) })).toBeNull();
        }
      });
    }
  }

  it("keeps the 👋 and the date line beside the greeting", () => {
    vi.setSystemTime(at(8));
    renderPhoneHome("en");
    const heading = screen.getByRole("heading", { level: 1, name: /Good morning, Darnell/ });
    expect(heading.textContent).toContain("👋");
    expect(document.querySelector(".home-date").textContent).toContain("June 16");
  });
});

describe("Fern Home date", () => {
  it("keeps the device day just after midnight in the classic shell", () => {
    vi.setSystemTime(at(0));
    render(<LanguageProvider lang="en"><TodayView data={fallbackData} fern /></LanguageProvider>);
    const heading = screen.getByRole("heading", { level: 1, name: "Good morning, Darnell" });
    expect(heading.closest("header")).toHaveTextContent("Tuesday, June 16");
  });

  it("uses the released group time zone for classic Home date and greeting", () => {
    const chapterId = fallbackData.member.chapterId;
    const zones = normalizeGroupTimeZones({
      released: true,
      organization: { timeZone: "America/New_York" },
      chapters: [{ chapterId, timeZone: "America/Los_Angeles" }],
    });
    // 2026-06-16T06:30:00Z is Monday, June 15 at 11:30 PM PDT (evening).
    vi.setSystemTime(new Date("2026-06-16T06:30:00Z"));
    render(<LanguageProvider lang="en"><GroupTimeZonesProvider value={{ zones }}>
      <TodayView data={fallbackData} fern />
    </GroupTimeZonesProvider></LanguageProvider>);
    const heading = screen.getByRole("heading", { level: 1, name: "Good evening, Darnell" });
    expect(heading.closest("header")).toHaveTextContent("Monday, June 15");
  });

  it.each([
    ["the selected campaign's day", "2026-06-16T06:30:00Z", "America/Los_Angeles", null],
    ["the worker's unit day over the selected campaign's day", "2026-06-16T06:30:00Z", "America/Denver", "America/Los_Angeles"],
    ["the held Eastern day before group zones load", "2026-06-16T03:30:00Z", null, null],
  ])("shows %s in the alternate shell", (_label, now, chapterZone, unitZone) => {
    const chapterId = fallbackData.member.chapterId;
    const zones = chapterZone ? normalizeGroupTimeZones({
      released: true,
      organization: { timeZone: "America/New_York" },
      chapters: [{ chapterId, timeZone: chapterZone }],
      memberClock: unitZone ? { chapterId, timeZone: unitZone } : undefined,
    }) : null;
    vi.setSystemTime(new Date(now));
    render(<LanguageProvider lang="en"><GroupTimeZonesProvider value={{ zones }}>
      <AltNowPage data={fallbackData} fern />
    </GroupTimeZonesProvider></LanguageProvider>);

    const heading = screen.getByRole("heading", { level: 1, name: "Welcome back, Darnell" });
    expect(heading.closest("header")).toHaveTextContent("Monday, June 15");
  });
});

describe("greetingKeyForHour boundaries", () => {
  it("splits the day at noon and at 18:00", () => {
    expect([0, 5, 11].map(greetingKeyForHour)).toEqual([
      "today.greetingMorning", "today.greetingMorning", "today.greetingMorning",
    ]);
    expect([12, 17].map(greetingKeyForHour)).toEqual([
      "today.greetingAfternoon", "today.greetingAfternoon",
    ]);
    expect([18, 23].map(greetingKeyForHour)).toEqual([
      "today.greetingEvening", "today.greetingEvening",
    ]);
  });
});
