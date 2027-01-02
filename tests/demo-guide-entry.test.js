import { describe, expect, it, vi } from "vitest";
import { guidePracticeHref, readGuidePractice, staffGuidePracticeHref } from "../src/lib/demoGuideEntry.js";
import { STAFF_GUIDE_STEP_IDS } from "../src/features/onboardingGuideEngine/staffGuides.js";

vi.mock("../src/lib/trustedBackends.js", async () => (await import("./helpers/fictional-provider.js")).trustedBackendsModule());
vi.mock("../src/lib/emailLinkHosts.js", async () => (await import("./helpers/fictional-provider.js")).emailLinkHostsModule());

describe("Member guide practice handoff", () => {
  const origin = "https://unionground.invalid";
  const entry = "/m/rights?practice=member-rights";
  const english = `${entry}&lang=en`;

  it.each([
    ["rights", "en", "/m/rights", "rights"], ["rights", "es", "/m/rights", "rights"],
    ["events", "en", "/m/events", "events"], ["events", "es", "/m/events", "events"],
    ["messages", "en", "/m/messages", "messages"], ["messages", "es", "/m/messages", "messages"],
    ["home", "en", "/m", "today"], ["home", "es", "/m", "today"],
  ])("uses a fixed canonical URL and no context fields (%s/%s)", (feature, locale, route, view) => {
    const path = `${route}?practice=member-${feature}&lang=${locale}`;
    const href = guidePracticeHref(feature, locale);
    expect(href).toBe(origin + path);
    expect(readGuidePractice(new URL(href))).toEqual({ feature, locale, path, view });
  });

  it("drops arbitrary launcher inputs and supports the app's own navigation riders", () => {
    expect(guidePracticeHref("rights", "es&chapter=private")).toBe(origin + english);
    expect(guidePracticeHref("messages", "es")).toBe(origin + "/m/messages?practice=member-messages&lang=es");
    expect(guidePracticeHref("constructor", "es")).toBeNull();
    expect(readGuidePractice(new URL(`${origin}${english}&demo=1&shell=alt`))).toEqual({ feature: "rights", locale: "en", path: english, view: "rights" });
  });

  it.each(["en", "es"])("gives every staff feature a fixed exercise link (%s)", (locale) => {
    for (const staffStepId of STAFF_GUIDE_STEP_IDS) {
      const path = `/m?practice=staff-${staffStepId}&lang=${locale}`;
      expect(staffGuidePracticeHref(staffStepId, locale)).toBe(origin + path);
      expect(readGuidePractice(new URL(origin + path))).toEqual({ staffStepId, locale, path, view: "today", exercise: true });
    }
    expect(staffGuidePracticeHref("steward.people", locale)).toBeNull();
    expect(readGuidePractice(new URL(`${origin}/m?practice=staff-admin.people&lang=${locale}&hat=admin`))).toBeNull();
    expect(readGuidePractice(new URL(`${origin}/m?practice=staff-admin.people&lang=${locale}#private`))).toBeNull();
    expect(readGuidePractice(new URL(`https://app.unionground.test/m?practice=staff-admin.people&lang=${locale}`))).toBeNull();
  });

  it.each([
    "https://app.unionground.test",
    "https://www.unionground.invalid",
    "https://demo.unionground.org",
    "http://unionground.invalid",
    "https://unionground.invalid:8080",
    "https://unionground.invalid.example.com",
    "http://localhost:5173",
  ])("ignores a practice request on %s", (other) => {
    expect(readGuidePractice(new URL(other + english))).toBeNull();
  });

  it.each([
    "/m?practice=member-rights&lang=en",
    "/m/rights",
    "/m/events",
    "/m/events?practice=member-rights&lang=en",
    "/m/rights?practice=member-home&lang=en",
    "/m?practice=member-events&lang=es",
    "/m?practice=member-home&lang=es&chapter=private",
    "/m/rights?practice=member-events&lang=es",
    "/m/events?practice=member-events&lang=es&event=private",
    "/m/rights?practice=staff-rights&lang=en",
    "/m/rights?practice=member-rights",
    "/m/rights?practice=member-rights&lang=fr",
    `${english}&lang=es`,
    `${english}&practice=member-rights`,
    `${english}&organization=private`,
    `${english}&demo=0`,
    `${english}&demo=1&demo=1`,
    `${english}&shell=desk`,
    `${english}&shell=alt&shell=classic`,
  ])("ignores an invalid or unrelated request (%s)", (path) => {
    expect(readGuidePractice(new URL(origin + path))).toBeNull();
  });
});
