// #9530 (alternate member shell slice): the
// alternate shell printed four dates in the device's zone, not the reader's
// group clock: the "Your record" marquee day, the Home timeline's axis and
// day labels, the chapter record timeline's tip, axis and last-record date,
// and the history feed's broadcast fallback. A record or announcement at
// 11:30 PM Eastern on Nov 19 is Nov 20 on a UTC device; on an Eastern group's
// clock it stays Nov 19, in English and in Spanish.
// #12326 added the cases below: an axis mark and the
// records drawn at it name the same day; two records from different group
// days never share one day control; a date-only event keeps its own date;
// the chapter page reads the reader's configured zone; and a missing or
// unknown zone keeps exactly what Main showed (the device's day).
// The workers run on UTC (vite.config.mjs), and assigning TZ does not move the
// local clock inside a --pool=threads worker (the CI pool), so the device is
// UTC here except where deviceClock() below stands in for another zone.
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { GroupTimeZonesProvider } from "../src/lib/groupTimeZones.js";
import { homeViewerTimeZone } from "../src/lib/homeFeed.js";
import { AltShellContext } from "../src/alt/altShellContext.js";
import { catalogue, localeFor } from "../src/lib/i18n.js";
import AltMarquee from "../src/alt/AltMarquee.jsx";
import AltTimeline from "../src/alt/AltTimeline.jsx";
import AltNowPage from "../src/alt/AltNowPage.jsx";
import AltChapterPage from "../src/alt/record/AltChapterPage.jsx";
import { formatDay, formatShortDay, readerDayZone } from "../src/alt/format.js";
import { recordItems } from "../src/alt/recordIndex.js";

const LATE = "2026-11-20T04:30:00Z"; // 11:30 PM Eastern on Nov 19; Nov 20 on a UTC device
const NOW = new Date("2026-11-25T17:00:00Z");
const inLang = (node, lang) => <LanguageProvider lang={lang}>{node}</LanguageProvider>;
// A civil date as the page should name it, in the test's language.
const civil = (day, lang, options) => new Date(`${day}T00:00:00Z`).toLocaleDateString(localeFor(lang), { ...options, timeZone: "UTC" });
const SHORT = { month: "short", day: "numeric" };
const DAY_NAME = { month: "long", day: "numeric" };
const LONG = { month: "long", day: "numeric", year: "numeric" };
// The group zones as the server delivers them once released.
const released = ({ organization = "America/New_York", chapters = [], memberClock = null } = {}) => ({
  released: true, memberClock, units: [],
  chapters: chapters.map(([chapterId, timeZone]) => ({ chapterId, timeZone })),
  organization: { timeZone: organization, confirmed: true, canChange: false },
});
const firstAxisLabel = (container) => container.querySelector(".ug-ax span").textContent;

// A device clock in another zone for the Home timeline's day arithmetic: the
// local getters, the local-fields constructor and toLocaleDateString's
// default zone read `zone`. Dates the test makes after installing it are
// device dates, as the page's own are.
function deviceClock(zone) {
  const Native = Date;
  const fields = new Intl.DateTimeFormat("en-US", { timeZone: zone, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", second: "numeric" });
  const wall = (ms) => {
    const part = Object.fromEntries(fields.formatToParts(new Native(ms)).map(({ type, value }) => [type, Number(value)]));
    return Native.UTC(part.year, part.month - 1, part.day, part.hour, part.minute, part.second);
  };
  const local = (date) => new Native(wall(date.getTime()));
  class DeviceDate extends Native {
    constructor(...args) {
      if (args.length < 2) { super(...args); return; }
      const target = Native.UTC(...args);
      let ms = target;
      for (let round = 0; round < 3; round += 1) ms += target - wall(ms);
      super(ms);
    }
    getFullYear() { return local(this).getUTCFullYear(); }
    getMonth() { return local(this).getUTCMonth(); }
    getDate() { return local(this).getUTCDate(); }
    getHours() { return local(this).getUTCHours(); }
    toLocaleDateString(locale, options) { return super.toLocaleDateString(locale, { timeZone: zone, ...options }); }
  }
  vi.stubGlobal("Date", DeviceDate);
}

afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.useRealTimers(); });

describe.each(["en", "es"])("the alternate shell's days on the group clock (%s)", (lang) => {
  const nov19 = civil("2026-11-19", lang, SHORT);
  const nov20 = civil("2026-11-20", lang, SHORT);

  it("names the record marquee's day on the group clock", () => {
    const items = [{ id: "u1", type: "update", title: "Contract update", at: LATE }];
    const { container } = render(inLang(<AltMarquee items={items} timeZone="America/New_York" />, lang));
    expect(container.textContent).toContain(nov19);
    expect(container.textContent).not.toContain(nov20);
  });

  it("names the Home timeline's day labels on the group clock", () => {
    const items = [{ id: "u1", type: "update", title: "Contract update", at: new Date(LATE) }];
    render(inLang(<AltTimeline items={items} now={NOW} width={1400} timeZone="America/New_York" />, lang));
    const tick = screen.getByRole("button", { name: new RegExp(`^${nov19}, .*Contract update$`) });
    expect(tick).toHaveTextContent(nov19);
  });

  // The first axis mark and a record on that group day name one date,
  // and the record sits at that mark, on a device ahead of and behind Eastern.
  it.each([
    ["Asia/Tokyo", "2026-08-28T13:30:00Z"], // 9:30 AM Eastern on Aug 28, Aug 28 in Tokyo
    ["UTC", "2026-08-29T00:00:00Z"], // 8 PM Eastern on Aug 28, Aug 29 in UTC
  ])("labels the Home timeline's first mark with the day of the record drawn there (%s device)", (device, at) => {
    if (device !== "UTC") deviceClock(device);
    const items = [{ id: "u1", type: "update", title: "First day notice", at: new Date(at) }];
    const { container } = render(inLang(<AltTimeline items={items} now={new Date("2026-11-25T14:00:00Z")} width={1400} timeZone="America/New_York" />, lang));
    const day = civil("2026-08-28", lang, SHORT);
    expect(firstAxisLabel(container)).toBe(day);
    expect(screen.getByRole("button", { name: new RegExp(`^${day}, .*First day notice$`) })).toBeInTheDocument();
    expect(parseFloat(container.querySelector(".ug-tl-marks .ug-tick").style.left)).toBe(0.6); // the first day slot
  });

  // Two records on one device day but different Eastern days are two
  // day controls, each with its own Eastern date.
  it("keeps records of different group days apart when they share a device day", () => {
    const items = [
      { id: "u1", type: "update", title: "Late night notice", at: new Date(LATE) },
      { id: "u2", type: "update", title: "Morning notice", at: new Date("2026-11-20T14:30:00Z") }, // 9:30 AM Eastern on Nov 20
    ];
    const { container } = render(inLang(<AltTimeline items={items} now={NOW} width={1400} timeZone="America/New_York" />, lang));
    expect(screen.getByRole("button", { name: new RegExp(`^${nov19}, .*Late night notice$`) })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: new RegExp(`^${nov20}, .*Morning notice$`) })).toBeInTheDocument();
    expect(container.querySelectorAll(".ug-tl-marks .ug-tick")).toHaveLength(2);
  });

  // With no zone, or one this engine does not know, the axis is
  // Main's: in a 30-day view anchored March 30 on a New York device, the
  // window starts across the spring-forward change and Main names Feb 28.
  it.each([[undefined], ["Bad/Zone"]])("keeps Main's axis with no usable zone across a clock change (zone %s)", (zone) => {
    deviceClock("America/New_York");
    expect(new Date(2026, 2, 30).toISOString()).toBe("2026-03-30T04:00:00.000Z");
    const { container } = render(inLang(<AltTimeline items={[]} now={new Date("2026-03-30T16:00:00Z")} width={700} timeZone={zone} />, lang));
    expect(firstAxisLabel(container)).toBe(civil("2026-02-28", lang, SHORT));
  });

  // A date-only deadline keeps its stored date in the marquee and on
  // the timeline, though its synthetic instant (device noon) is the next day
  // on a group clock fourteen hours ahead.
  it("names a date-only event by its own date", () => {
    const items = recordItems({ events: [{ id: "e1", title: "Dues deadline", eventKind: "deadline", eventDate: "2026-11-20" }] });
    expect(items[0].calendarDate).toBe("2026-11-20");
    const zone = "Pacific/Kiritimati";
    const marquee = render(inLang(<AltMarquee items={items} timeZone={zone} />, lang));
    expect(marquee.container.textContent).toContain(nov20);
    expect(marquee.container.textContent).not.toContain(civil("2026-11-21", lang, SHORT));
    marquee.unmount();
    render(inLang(<AltTimeline items={items} now={NOW} width={1400} timeZone={zone} />, lang));
    expect(screen.getByRole("button", { name: new RegExp(`^${nov20}, .*Dues deadline$`) })).toBeInTheDocument();
  });

  // An unknown zone never throws and gives the device's day, as Main.
  it("gives the device's day for an unknown zone, in the formatters and the marquee", () => {
    expect(formatShortDay(LATE, lang, "Bad/Zone")).toBe(formatShortDay(LATE, lang));
    expect(formatDay(LATE, lang, { year: true, timeZone: "Bad/Zone" })).toBe(civil("2026-11-20", lang, LONG));
    const items = [{ id: "u1", type: "update", title: "Contract update", at: new Date(LATE) }];
    const { container } = render(inLang(<AltMarquee items={items} timeZone="Bad/Zone" />, lang));
    expect(container.textContent).toContain(nov20);
  });

  describe("the chapter record timeline", () => {
    const data = {
      member: { id: "user-1", chapterId: "ch-1", chapterName: "Riverside Chapter", chapterMemberships: [{ chapterId: "ch-1", name: "Riverside Chapter" }] },
      events: [], chapterStewards: [], conversations: [], broadcasts: [],
    };
    const mount = (zones, occurredAt = LATE) => {
      const product = { spaces: [], documents: [], records: [{ id: "rec-1", title: "Vote to file", record_type: "decision", occurred_at: occurredAt }] };
      const page = <AltChapterPage data={data} product={product} now={NOW} />;
      return render(inLang(zones === undefined ? page : <GroupTimeZonesProvider value={{ zones }}>{page}</GroupTimeZonesProvider>, lang));
    };
    const tip = (container) => container.querySelector("[data-tip]").getAttribute("data-tip");

    it("names the tip and last record on the group clock", () => {
      const { container } = mount(released());
      expect(container.textContent).toContain(civil("2026-11-19", lang, LONG));
      expect(tip(container).startsWith(`${civil("2026-11-19", lang, DAY_NAME)}:`)).toBe(true);
    });

    // A Tokyo chapter follows Tokyo, as Home does, in the tip, the last
    // record and the axis. 4 PM UTC on Nov 19 is Nov 19 in Eastern and on the
    // device, and Nov 20 in Tokyo; Tokyo's Nov 26 less 89 days is Aug 29.
    it.each([
      ["the chapter's configured zone", released({ chapters: [["ch-1", "Asia/Tokyo"]] })],
      ["the reader's own clock for this chapter", released({ memberClock: { chapterId: "ch-1", timeZone: "Asia/Tokyo" } })],
    ])("follows %s, not Eastern", (_label, zones) => {
      const { container } = mount(zones, "2026-11-19T16:00:00Z");
      expect(container.textContent).toContain(civil("2026-11-20", lang, LONG));
      expect(tip(container).startsWith(`${civil("2026-11-20", lang, DAY_NAME)}:`)).toBe(true);
      expect(firstAxisLabel(container)).toBe(civil("2026-08-29", lang, SHORT));
    });

    // Before the zones arrive, or for an unknown zone, Main's device day
    // (UTC: Nov 20) and Main's axis (UTC's Nov 25 less 89 days).
    it.each([["no zones", undefined], ["an unknown zone", released({ organization: "Bad/Zone" })]])("keeps the device's day with %s", (_label, zones) => {
      const { container } = mount(zones);
      expect(container.textContent).toContain(civil("2026-11-20", lang, LONG));
      expect(tip(container).startsWith(`${civil("2026-11-20", lang, DAY_NAME)}:`)).toBe(true);
      expect(firstAxisLabel(container)).toBe(civil("2026-08-28", lang, SHORT));
    });
  });

  describe("the history feed's broadcast day", () => {
    const data = {
      member: { id: "m1", fullName: "Alex Member", chapterId: "one", chapterName: "Chapter One" },
      events: [], planItems: [], tasks: [], notifications: [], conversations: [], cases: [],
      broadcasts: [
        { id: "b-new", sender: "Chapter office", title: "Newer update", publishedAt: "2026-11-25T15:00:00Z" },
        { id: "b-late", sender: "Chapter office", title: "Late night notice", publishedAt: LATE },
      ],
      metrics: { openCases: 0 }, rights: { lessons: [] },
      rewards: { totalPoints: 0, tierNumber: 1, tierName: "Starter", actionsYtd: 0 },
      rewardsCatalog: { tiers: [] }, weekly: { done: 0, goal: 5 },
    };
    const feedRow = (zones) => {
      vi.useFakeTimers({ toFake: ["Date"] });
      vi.setSystemTime(NOW);
      render(inLang(<GroupTimeZonesProvider value={{ zones }}><AltShellContext.Provider value={{}}>
        <AltNowPage data={data} chapters={[{ id: "one", name: "Chapter One" }]} selectedChapterId="one" />
      </AltShellContext.Provider></GroupTimeZonesProvider>, lang));
      const feed = screen.getByRole("region", { name: catalogue[lang]["today.feedTitle"] });
      return within(feed).getByText("Late night notice").parentElement;
    };

    it("names it on the group clock", () => {
      expect(feedRow(released())).toHaveTextContent(civil("2026-11-19", lang, LONG));
    });

    // Before the zones arrive Main showed the device's day, not the
    // Eastern stand-in's Nov 19.
    it("keeps the device's day before the zones arrive", () => {
      const row = feedRow(null);
      expect(row).toHaveTextContent(civil("2026-11-20", lang, LONG));
      expect(row).not.toHaveTextContent(civil("2026-11-19", lang, LONG));
    });

    // An unknown group zone is the device's day, not the UTC stand-in
    // that the clock line uses (on a Honolulu device that stand-in turned
    // Nov 19 into Nov 20; here the device is UTC, so the zone is checked too).
    it("keeps the device's day for an unknown group zone", () => {
      const zones = released({ organization: "Bad/Zone" });
      expect(homeViewerTimeZone(zones, "one")).toBe("UTC");
      expect(readerDayZone(zones, "one")).toBeNull();
      expect(feedRow(zones)).toHaveTextContent(civil("2026-11-20", lang, LONG));
    });
  });
});

describe("the reader's day zone", () => {
  it("resolves the reader's clock, then the chapter, then the organization, and only a usable zone", () => {
    expect(readerDayZone(null, "one")).toBeNull();
    expect(readerDayZone({ ...released(), released: false }, "one")).toBeNull();
    expect(readerDayZone(released(), "one")).toBe("America/New_York");
    expect(readerDayZone(released({ chapters: [["one", "Asia/Tokyo"]] }), "one")).toBe("Asia/Tokyo");
    expect(readerDayZone(released({ chapters: [["one", "Asia/Tokyo"]], memberClock: { chapterId: "one", timeZone: "Pacific/Honolulu" } }), "one")).toBe("Pacific/Honolulu");
    expect(readerDayZone(released({ memberClock: { chapterId: "two", timeZone: "Pacific/Honolulu" } }), "one")).toBe("America/New_York");
    expect(readerDayZone(released({ organization: "Bad/Zone" }), "one")).toBeNull();
  });
});
