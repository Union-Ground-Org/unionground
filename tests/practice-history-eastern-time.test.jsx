import { render } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { LearningPeriodProvider, PracticeHistoryLine } from "../src/features/learningPeriod/LearningPeriod.jsx";
import { GroupTimeZonesProvider, normalizeGroupTimeZones } from "../src/lib/groupTimeZones.js";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";

describe.each(["America/Los_Angeles", "Asia/Tokyo"])("practice history with browser zone %s", zone => {
  it.each(["en", "es"])("renders the same labelled Eastern time in winter and summer while group zones are held in %s", lang => {
    const NativeDateTimeFormat = Intl.DateTimeFormat;
    const spy = vi.spyOn(Intl, "DateTimeFormat").mockImplementation(function(locale, options) {
      return new NativeDateTimeFormat(locale, { timeZone: zone, ...options });
    });
    try {
      expect(new Intl.DateTimeFormat().resolvedOptions().timeZone).toBe(zone);
      for (const [createdAt, label] of [["2026-01-15T15:31:00Z", "EST"], ["2026-07-15T14:31:00Z", "EDT"]]) {
        const view = render(<LanguageProvider lang={lang}><ul><PracticeHistoryLine entry={{ id: "tamarack-practice", actionKind: "task_create", createdAt }} status="kept" entries={[]} /></ul></LanguageProvider>);
        const time = view.container.querySelector("time");
        expect(time.textContent).toMatch(new RegExp(`10:31.* ${label}$`, "u"));
        expect(time.dateTime).toBe(new Date(createdAt).toISOString());
        view.unmount();
      }
    } finally { spy.mockRestore(); }
  });
});

it.each([null, "not-a-date"])("does not publish an invalid machine timestamp for %s", createdAt => {
  const view = render(<LanguageProvider lang="en"><ul><PracticeHistoryLine entry={{ id: "tamarack-invalid", actionKind: "task_create", createdAt }} status="kept" entries={[]} /></ul></LanguageProvider>);
  expect(view.container.querySelector("time")).not.toHaveAttribute("datetime");
});

// #9530: once group zones are released an entry shows on the viewer's chapter
// clock, never Eastern and never the device's.
it.each(["en", "es"])("shows practice entries on the viewer's chapter clock once group zones are released (%s)", (lang) => {
  vi.stubEnv("TZ", "Asia/Tokyo");
  const zones = normalizeGroupTimeZones({ released: true, organization: { timeZone: "America/New_York" },
    chapters: [{ chapterId: "tamarack", timeZone: "America/Denver" }] });
  const view = render(<LanguageProvider lang={lang}><GroupTimeZonesProvider value={{ zones, ready: true }}>
    <LearningPeriodProvider value={{}} viewerChapterId="tamarack"><ul>
      <PracticeHistoryLine entry={{ id: "tamarack-practice", actionKind: "task_create", createdAt: "2026-07-15T14:31:00Z" }} status="kept" entries={[]} />
    </ul></LearningPeriodProvider>
  </GroupTimeZonesProvider></LanguageProvider>);
  const time = view.container.querySelector("time");
  expect(time).toHaveTextContent(lang === "es" ? /15 jul 2026, 8:31 a\. m\. MDT/u : /Jul 15, 2026, 8:31 AM MDT/u);
  expect(time.dateTime).toBe("2026-07-15T14:31:00.000Z");
  vi.unstubAllEnvs();
});

// The practice line follows the organization's date order and clock, as the
// period end notice beside it and the other #9530 group-clock screens do, on
// the held Eastern clock inside the provider as well as outside it.
it.each([["outside the provider", false], ["inside a held provider", true]])("keeps the organization's day-first, 24-hour preference over a month-first locale %s", (_label, provided) => {
  const line = <ul><PracticeHistoryLine entry={{ id: "tamarack-practice", actionKind: "task_create", createdAt: "2026-01-15T15:31:00Z" }} status="kept" entries={[]} /></ul>;
  const view = render(<LanguageProvider lang="en" regionalFormats={{ country: "US", dateOrder: "DMY", clock: "h23" }}>
    {provided ? <GroupTimeZonesProvider value={{ zones: normalizeGroupTimeZones(null), ready: true }}>
      <LearningPeriodProvider value={{}} viewerChapterId="tamarack">{line}</LearningPeriodProvider>
    </GroupTimeZonesProvider> : line}
  </LanguageProvider>);
  expect(view.container.querySelector("time")).toHaveTextContent(/^15 Jan 2026, 10:31 EST$/u);
});
