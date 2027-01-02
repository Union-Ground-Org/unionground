// REQ-UG-TIME-ZONES-PER-GROUP-20261122 (#9446): the day of a President
// review and of a verified two-step app is printed with the screen, on its
// clock, not written while the data loads, when no zone is known yet.
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { WorkspacePages } from "../src/components/WorkspacePages.jsx";
import { caseListOpenerName } from "./helpers/case-list-opener.js";
import { GroupTimeZonesProvider } from "../src/lib/groupTimeZones.js";
import { formatReaderDay } from "../src/lib/i18n/readerMoment.js";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { AdminView } from "../src/views/AdminView.jsx";
import { CoordinatorView } from "../src/views/CoordinatorView.jsx";
import { StewardCaseDialog } from "../src/views/StewardView.jsx";
import { VpView } from "../src/views/VpView.jsx";
import { fallbackData } from "./fixtures/retired-pre-bot/src/data/fallback.js";

// 11:30 PM on July 1 in New York, 8:30 PM on July 1 in Los Angeles, and already
// July 2 in Tokyo.
const AT = "2027-07-02T03:30:00Z";
const released = (zone) => ({
  ready: true,
  zones: { released: true, organization: { timeZone: zone }, units: [], personTimeZone: zone, chapters: [{ chapterId: "open", timeZone: zone }] },
});
const HELD = { ready: true, zones: { released: false } };
const FIRST = { en: "Jul 1", es: "1 jul" };
const SECOND = { en: "Jul 2", es: "2 jul" };
const CASES = ["en", "es"].flatMap((lang) => [
  [lang, "released in Tokyo", released("Asia/Tokyo"), SECOND[lang], FIRST[lang]],
  [lang, "released in Los Angeles", released("America/Los_Angeles"), FIRST[lang], SECOND[lang]],
]);
const tree = (lang, clock, children) => <LanguageProvider lang={lang}>
  <GroupTimeZonesProvider value={clock}>{children}</GroupTimeZonesProvider>
</LanguageProvider>;
const copy = (value) => JSON.parse(JSON.stringify(value));

beforeEach(() => { window.history.replaceState({}, "", "/"); });
afterEach(() => { cleanup(); window.history.replaceState({}, "", "/"); });

describe.each(CASES)("the day on the screen's clock (%s, %s)", (lang, _state, clock, day, wrong) => {
  it("stands beside a President review on the coordinator's case, also when the zone arrives after the desk", async () => {
    const desk = copy(fallbackData.coordinatorDesk);
    desk.cases = [{ ...desk.cases[0], review: { reviewerName: "Taylor Morgan", reviewedAt: AT } }];
    const page = (value) => tree(lang, value, <CoordinatorView data={{ member: { initials: "JP", chapterId: "open" } }}
      api={{ loadDesk: vi.fn().mockResolvedValue(desk) }} />);
    const view = render(page(null));
    await screen.findByRole("button", { name: caseListOpenerName(desk.cases[0]) });
    fireEvent.click(view.container.querySelector(".gq-row__btn"));
    await waitFor(() => expect(view.container.querySelector(".gq-review-note")).not.toBeNull());
    view.rerender(page(clock));
    const note = view.container.querySelector(".gq-review-note");
    expect(note).toHaveTextContent(new RegExp(`Taylor Morgan · ${day}$`, "u"));
    expect(note).not.toHaveTextContent(wrong);
  });

  it("stands beside a President review in the Steward's case window", async () => {
    const item = { id: "c", chapterId: "open", reference: "GR-1", title: "Case", memberName: "Member", status: "active", step: "step_1", caseType: "Pay", articles: "", updates: [], review: { reviewerName: "Taylor Morgan", reviewedAt: AT } };
    render(tree(lang, clock, <StewardCaseDialog item={item} api={{}} onNotice={vi.fn()} onClose={vi.fn()} />));
    const note = (await screen.findByText(/Taylor Morgan/u));
    expect(note).toHaveTextContent(new RegExp(`Taylor Morgan · ${day}$`, "u"));
    expect(note).not.toHaveTextContent(wrong);
  });

  it("stands beside the President's own review of a case", async () => {
    window.history.replaceState({}, "", "/m/vp/attention");
    const overview = { activeGrievances: 1, attention: [{ id: "c", reference: "GR-1", step: "Step 1", deadline: "2027-08-01" }], priorities: [], upcomingEvents: [] };
    const reviews = [{ caseId: "c", caseReference: "GR-1", reviewerName: "Taylor Morgan", reviewedAt: AT }];
    const { container } = render(tree(lang, clock, <WorkspacePages view="vp" hat="vp" location="/m/vp/attention" navigate={vi.fn()}>
      <VpView data={{ member: { id: "p", initials: "TM", chapterId: "open" }, organizationSurveys: [] }} api={{ loadDesk: async () => ({ overview, reviews, roster: [] }) }} />
    </WorkspacePages>));
    await waitFor(() => expect(container.querySelector('[data-attention-case="c"]')).not.toBeNull());
    const row = container.querySelector('[data-attention-case="c"]');
    expect(row).toHaveTextContent(formatReaderDay(AT, lang, clock.zones, clock.zones.personTimeZone, { year: "numeric", month: "short", day: "numeric" }));
    expect(row).not.toHaveTextContent(wrong);
  });

  it("stands beside a verified two-step app on the organization's clock", async () => {
    const desk = copy(fallbackData.adminDesk);
    desk.mfa.staff = [{ userId: "s", fullName: "Kai Brooks", initials: "KB", roles: ["steward"], totpVerified: true, verifiedAt: AT, otherFactors: 0 }];
    const { container } = render(tree(lang, clock, <AdminView data={{ member: { initials: "AR", organizationRoles: ["admin"] } }} api={{ loadDesk: vi.fn().mockResolvedValue(desk) }} onNotice={vi.fn()} />));
    await waitFor(() => expect(container.querySelector('[data-status="verified"]')).not.toBeNull());
    const chip = container.querySelector('[data-status="verified"]');
    expect(chip).toHaveTextContent(new RegExp(`· ${day}$`, "u"));
    expect(chip).not.toHaveTextContent(wrong);
  });
});

it.each([["en", "Jul 2", "Jul 2, 2027"], ["es", "2 jul", "2 jul 2027"]])("keeps the browser's day while zones are held, and with none read (%s)", (lang, short, long) => {
  // Midday UTC is the same day in every browser this runs in.
  const noon = "2027-07-02T12:00:00Z";
  for (const zones of [HELD.zones, null, undefined]) {
    expect(formatReaderDay(noon, lang, zones, "Pacific/Kiritimati")).toBe(short);
    expect(formatReaderDay(noon, lang, zones, "Pacific/Kiritimati", { year: "numeric", month: "short", day: "numeric" })).toBe(long);
  }
  expect(formatReaderDay(null, lang, HELD.zones, "Asia/Tokyo")).toBe("");
  expect(formatReaderDay("not a time", lang, HELD.zones, "Asia/Tokyo")).toBe("");
});
