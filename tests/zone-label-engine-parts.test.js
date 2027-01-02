// @vitest-environment node
// zoneLabel when the JavaScript engine does not write a zone's offset (#9446 A8; ledger 895).
//
// iOS Hermes answers a bare "GMT" as the short zone name of a zone that has no
// English abbreviation (Berlin, Tokyo, Lord Howe, Chatham), where Node and
// Android Hermes write "GMT+1", "GMT+9", "GMT+10:30", "GMT+12:45". An engine
// may also give no zone part at all. Both would put a wrong or missing zone
// beside a shown moment (standards 2.5; docs/contracts/time-zones-per-group.md).
//
// The engine is simulated by wrapping the module's own dateTimeFormatCore so
// that ONLY the zone-name part changes:
//   node    : untouched (Node, and Android Hermes, which matched it exactly);
//   ios     : a "GMT±h[:mm]" zone-name part becomes a bare "GMT", as captured
//             on the iPhone 17 simulator (iOS 27.0, Hermes bytecode 98);
//   missing : no zone-name part at all.
// Expected labels come from the untouched engine's numeric offset
// ("shortOffset"), never from the module under test.
import { describe, expect, it, vi } from "vitest";

let ENGINE = "node";
vi.mock("../src/lib/i18n/format.js", async (importOriginal) => {
  const original = await importOriginal();
  const wrap = (made, options) => {
    if (!options || options.timeZoneName !== "short") return made;
    return new Proxy(made, {
      get(target, prop) {
        if (prop === "formatToParts") {
          return (date) => {
            const parts = target.formatToParts(date);
            if (ENGINE === "ios") return parts.map((part) => (part.type === "timeZoneName" && /^GMT[+-]/u.test(part.value) ? { ...part, value: "GMT" } : part));
            if (ENGINE === "missing") return parts.filter((part) => part.type !== "timeZoneName");
            return parts;
          };
        }
        const value = Reflect.get(target, prop);
        return typeof value === "function" ? value.bind(target) : value;
      },
    });
  };
  return { ...original, dateTimeFormatCore: (locale, options) => wrap(original.dateTimeFormatCore(locale, options), options) };
});

const { formatZoneInstant, zoneLabel } = await import("../src/lib/zoneTime.js");

const enginePart = (zone, at, timeZoneName) =>
  new Intl.DateTimeFormat("en", { timeZone: zone, timeZoneName }).formatToParts(new Date(at)).find((part) => part.type === "timeZoneName")?.value ?? null;
const ZERO = /^(?:GMT|UTC|GMT\+0)$/u;

// The 30 labels iOS Hermes wrote as a bare "GMT" in the offline probe (16 clock
// times either side of a change, 14 event midnights), with the real offset.
const CAPTURED_BARE_GMT = [
  ["Europe/Berlin", "2026-03-29T00:00:00.000Z", "GMT+1"],
  ["Europe/Berlin", "2026-03-29T03:00:00.000Z", "GMT+2"],
  ["Europe/Berlin", "2026-10-25T00:00:00.000Z", "GMT+2"],
  ["Europe/Berlin", "2026-10-25T03:00:00.000Z", "GMT+1"],
  ["Australia/Sydney", "2026-10-03T15:00:00.000Z", "GMT+10"],
  ["Australia/Sydney", "2026-10-03T18:00:00.000Z", "GMT+11"],
  ["Australia/Sydney", "2026-04-04T15:00:00.000Z", "GMT+11"],
  ["Australia/Sydney", "2026-04-04T18:00:00.000Z", "GMT+10"],
  ["Australia/Lord_Howe", "2026-10-03T14:15:00.000Z", "GMT+10:30"],
  ["Australia/Lord_Howe", "2026-10-03T17:15:00.000Z", "GMT+11"],
  ["Australia/Lord_Howe", "2026-04-04T13:45:00.000Z", "GMT+11"],
  ["Australia/Lord_Howe", "2026-04-04T16:45:00.000Z", "GMT+10:30"],
  ["Pacific/Chatham", "2026-09-26T12:45:00.000Z", "GMT+12:45"],
  ["Pacific/Chatham", "2026-09-26T15:45:00.000Z", "GMT+13:45"],
  ["Pacific/Chatham", "2026-04-04T12:45:00.000Z", "GMT+13:45"],
  ["Pacific/Chatham", "2026-04-04T15:45:00.000Z", "GMT+12:45"],
  ["Europe/Berlin", "2026-06-30T22:00:00.000Z", "GMT+2"],
  ["Europe/Berlin", "2026-12-12T23:00:00.000Z", "GMT+1"],
  ["Asia/Kolkata", "2026-06-30T18:30:00.000Z", "GMT+5:30"],
  ["Asia/Kolkata", "2026-12-12T18:30:00.000Z", "GMT+5:30"],
  ["Asia/Kathmandu", "2026-06-30T18:15:00.000Z", "GMT+5:45"],
  ["Asia/Kathmandu", "2026-12-12T18:15:00.000Z", "GMT+5:45"],
  ["Asia/Tokyo", "2026-06-30T15:00:00.000Z", "GMT+9"],
  ["Asia/Tokyo", "2026-12-12T15:00:00.000Z", "GMT+9"],
  ["Australia/Sydney", "2026-06-30T14:00:00.000Z", "GMT+10"],
  ["Australia/Sydney", "2026-12-12T13:00:00.000Z", "GMT+11"],
  ["Australia/Lord_Howe", "2026-06-30T13:30:00.000Z", "GMT+10:30"],
  ["Australia/Lord_Howe", "2026-12-12T13:00:00.000Z", "GMT+11"],
  ["Pacific/Chatham", "2026-06-30T11:15:00.000Z", "GMT+12:45"],
  ["Pacific/Chatham", "2026-12-12T10:15:00.000Z", "GMT+13:45"],
];

describe("zoneLabel when the engine gives a bare GMT or no zone part (#9446 A8)", () => {
  it("the captured bare-GMT labels read the zone's real offset (ios, missing)", () => {
    for (const engine of ["ios", "missing"]) {
      ENGINE = engine;
      for (const [zone, at, want] of CAPTURED_BARE_GMT) {
        expect(enginePart(zone, at, "shortOffset"), `${zone} ${at} engine offset`).toBe(want);
        expect(zoneLabel(at, zone), `${engine} ${zone} ${at}`).toBe(want);
      }
    }
  });

  it("every zone the engine knows reads the engine's own name, or its offset when no name can be recovered", () => {
    const instants = ["2026-01-15T12:00:00Z", "2026-07-15T12:00:00Z", "1990-07-15T12:00:00Z"];
    const differ = [];
    for (const engine of ["node", "ios", "missing"]) {
      ENGINE = engine;
      for (const zone of Intl.supportedValuesOf("timeZone")) {
        for (const at of instants) {
          const want = enginePart(zone, at, engine === "missing" ? "shortOffset" : "short");
          const got = zoneLabel(at, zone);
          // At a true zero every spelling means the same offset: GMT, GMT+0 or UTC.
          if (got !== want && !(ZERO.test(String(want)) && ZERO.test(String(got)))) differ.push(`${engine} ${zone} ${at}: want ${want} got ${got}`);
        }
      }
    }
    expect(differ).toEqual([]);
  });

  it("true zero, negative and non-hour offsets, on both sides of a change (ios)", () => {
    ENGINE = "ios";
    expect(zoneLabel("2026-01-15T12:00:00Z", "UTC")).toBe("UTC");
    expect(zoneLabel("2026-01-15T12:00:00Z", "Europe/London")).toBe("GMT");
    expect(zoneLabel("2026-07-15T12:00:00Z", "Europe/London")).toBe("GMT+1");
    expect(zoneLabel("2026-01-15T12:00:00Z", "Africa/Abidjan")).toBe("GMT");
    expect(zoneLabel("2026-01-15T12:00:00Z", "Etc/GMT+5")).toBe("GMT-5");
    expect(zoneLabel("2026-01-15T12:00:00Z", "Pacific/Marquesas")).toBe("GMT-9:30");
    expect(zoneLabel("2026-01-15T12:00:00Z", "Australia/Eucla")).toBe("GMT+8:45");
    expect(zoneLabel("2026-04-04T14:59:59Z", "Australia/Lord_Howe")).toBe("GMT+11");
    expect(zoneLabel("2026-04-04T15:00:00Z", "Australia/Lord_Howe")).toBe("GMT+10:30");
    expect(zoneLabel("2026-09-26T13:59:59Z", "Pacific/Chatham")).toBe("GMT+12:45");
    expect(zoneLabel("2026-09-26T14:00:00Z", "Pacific/Chatham")).toBe("GMT+13:45");
  });

  it("a zone with an English name keeps it; with no zone part New York reads its offset", () => {
    for (const engine of ["node", "ios", "missing"]) {
      ENGINE = engine;
      const named = engine !== "missing";
      expect([engine, zoneLabel("2026-01-15T12:00:00Z", "America/New_York"), zoneLabel("2026-07-15T12:00:00Z", "America/New_York")])
        .toEqual([engine, named ? "EST" : "GMT-5", named ? "EDT" : "GMT-4"]);
      expect(zoneLabel("2026-01-15T12:00:00Z", "America/Los_Angeles")).toBe(named ? "PST" : "GMT-8");
    }
  });

  it("formatZoneInstant ends with the real offset in English and Spanish, never a bare GMT or the word null", () => {
    for (const engine of ["ios", "missing"]) {
      ENGINE = engine;
      for (const lang of ["en", "es"]) {
        const text = formatZoneInstant("2026-12-12T10:30:00Z", lang, "Pacific/Chatham");
        expect(text, `${engine} ${lang}`).toMatch(/ GMT\+13:45$/u);
        expect(text).not.toMatch(/ null$| GMT$/u);
      }
    }
  });

  it("an unreadable instant stays null and an unknown zone still refuses", () => {
    ENGINE = "ios";
    expect(zoneLabel("not a date", "Europe/Berlin")).toBeNull();
    expect(zoneLabel(null, "Europe/Berlin")).toBeNull();
    expect(() => zoneLabel("2026-01-15T12:00:00Z", "Mars/Olympus")).toThrow(RangeError);
  });
});
