import { render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { GroupTimeZonesProvider } from "../src/lib/groupTimeZones.js";
import { EventsView } from "../src/views/EventsView.jsx";
import { TodayView } from "../src/views/TodayView.jsx";
import { fallbackData } from "./fixtures/retired-pre-bot/src/data/fallback.js";

const zones = {
  released: true, organization: { timeZone: "Europe/Berlin" }, units: [],
  chapters: [{ chapterId: "coast", timeZone: "America/Los_Angeles" }],
  memberClock: { chapterId: "coast", timeZone: "Asia/Tokyo" },
};
const member = { ...fallbackData.member, chapterId: "coast" };
const moment = "2026-08-31T15:00:00Z"; // Sep 1 midnight in Tokyo; Aug 31, 8 AM in Los Angeles.
const event = { id: "m", chapterId: "coast", title: "Monthly meeting", location: "Hall", startsAt: moment, checkInOffered: true };
afterEach(() => vi.useRealTimers());

for (const lang of ["en", "es"]) {
  const show = (node) => render(<LanguageProvider lang={lang}><GroupTimeZonesProvider value={{ zones }}>{node}</GroupTimeZonesProvider></LanguageProvider>);
  const local = lang === "en" ? /Sep 1.*12:00.*GMT\+9/ : /1 sept?.*12:00.*GMT\+9/;

  it(`shows the viewer's and host's dates for a meeting and check-in in ${lang}`, () => {
    vi.useFakeTimers({ toFake: ["Date"], now: Date.parse("2026-08-28T12:00Z") });
    const { container } = show(<EventsView data={{ member, events: [event, { ...event, id: "m2" }] }} onRequestCheckinCode={vi.fn()} />);
    expect(container.querySelector(".mevents-hero__when")).toHaveTextContent(local);
    expect(container.querySelector(".mevents-hero__when")).toHaveTextContent(/8:00.*PDT/);
    expect(container.querySelector(".mevents-date__day")).toHaveTextContent(/^1$/);
    expect(screen.getAllByText(/10:00.*GMT\+9.*6:00.*PDT/).length).toBeGreaterThan(0);
  });

  it(`dates a Home briefing by the reader's day in ${lang}`, () => {
    vi.useFakeTimers({ toFake: ["Date"], now: Date.parse("2026-08-31T16:00Z") });
    const broadcasts = [{ id: "briefing", title: "News", body: "Update", publishedAt: moment }];
    const { container } = show(<TodayView desktop data={{ ...fallbackData, member, broadcasts }} onPlanAction={vi.fn()} />);
    expect(container.querySelector(".home-feed small")).toHaveTextContent(local);
  });
}

it.each(["en", "es"])("does not invent a host clock for an event outside the known chapters in %s", (lang) => {
  vi.useFakeTimers({ toFake: ["Date"], now: Date.parse("2026-08-28T12:00Z") });
  const outside = { ...event, chapterId: "away", isPublicAcrossAgencies: true };
  const { container } = render(<LanguageProvider lang={lang}><GroupTimeZonesProvider value={{ zones }}>
    <EventsView data={{ member, events: [outside] }} onRequestCheckinCode={vi.fn()} />
  </GroupTimeZonesProvider></LanguageProvider>);
  expect(container.querySelector(".mevents-hero__when")).toHaveTextContent(/12:00.*GMT\+9/);
  expect(screen.getAllByText(/10:00.*GMT\+9/).length).toBeGreaterThan(0);
  expect(container.textContent).not.toMatch(/EDT|PDT|GMT\+2/);
});
