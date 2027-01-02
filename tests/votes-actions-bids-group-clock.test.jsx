// REQ-UG-TIME-ZONES-PER-GROUP-20261122 (#9446): bid rounds, the
// confirmation for publishing poll results, archived vote drafts and the
// alternate Campaign page print a moment on the clock of the chapter or
// organization it belongs to, with the reader's own time before it when the two
// differ. While group zones are held, and with no zones read, each one reads
// Eastern as before.
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { stripDays } from "../src/alt/takepart/CampaignPage.jsx";
import { WorkspacePages } from "../src/components/WorkspacePages.jsx";
import { ArchivedCampaignDrafts } from "../src/features/elections/ArchivedCampaignDrafts.jsx";
import { BidRoundNoticeCard, MySeniorityCard } from "../src/features/seniority/MySeniorityCard.jsx";
import { BidDeadlines, SeniorityPanel } from "../src/features/seniority/SeniorityPanel.jsx";
import { ORGANIZATION_INTELLIGENCE_PREVIEW_ORGANIZATION as ORGANIZATION } from "../src/features/organizationIntelligence/preview.js";
import { GroupTimeZonesProvider } from "../src/lib/groupTimeZones.js";
import { formatReaderMoment } from "../src/lib/i18n/readerMoment.js";
import { formatGroupMoment } from "../src/lib/i18n/zonedDates.js";
import { t } from "../src/lib/i18n.js";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { CampaignsView } from "../src/views/CampaignsView.jsx";
import { CollectiveActionsView } from "../src/views/CollectiveActionsView.jsx";

const NEW_YORK = "America/New_York";
const LOS_ANGELES = "America/Los_Angeles";
const BERLIN = "Europe/Berlin";
const RELEASED = {
  zones: {
    released: true, organization: { timeZone: BERLIN }, units: [], personTimeZone: "Asia/Tokyo",
    chapters: [{ chapterId: "west", timeZone: LOS_ANGELES }],
  },
  ready: true,
};
const HELD = { zones: { released: false }, ready: true };
// [language, the shell's clock, the chapter's zone, the organization's zone]
const CLOCKS = ["en", "es"].flatMap((lang) => [
  [lang, "held", HELD, NEW_YORK, NEW_YORK],
  [lang, "not read", null, NEW_YORK, NEW_YORK],
  [lang, "released", RELEASED, LOS_ANGELES, BERLIN],
]);
// Both daylight changes of 2027 in the United States, and one moment whose day
// differs between New York and Los Angeles.
const OPENS = "2027-03-14T10:30:00Z";
const CLOSES = "2027-11-07T17:00:00Z";
const LATE = "2027-07-02T04:30:00Z";

// What a reader of this shell reads: their own clock (Tokyo once released), then the group's.
const both = (value, lang, clock, zone) => formatReaderMoment(value, lang, clock === RELEASED ? "Asia/Tokyo" : NEW_YORK, zone);
const bidWindow = (lang, clock, zone) => [...new Set([clock === RELEASED ? "Asia/Tokyo" : NEW_YORK, zone])]
  .map((on) => t(lang, "seniority.bidWindow", { opens: formatGroupMoment(OPENS, lang, on), closes: formatGroupMoment(CLOSES, lang, on) })).join(" · ");
const show = (lang, clock, children) => render(<LanguageProvider lang={lang}>
  <GroupTimeZonesProvider value={clock}>{children}</GroupTimeZonesProvider>
</LanguageProvider>);
afterEach(() => { cleanup(); vi.useRealTimers(); });

it("reads the fixture moments as the clocks on the wall read them", () => {
  expect(both(CLOSES, "en", RELEASED, LOS_ANGELES)).toBe("Nov 8, 2027, 2:00 AM GMT+9 · Nov 7, 2027, 9:00 AM PST");
  expect(formatGroupMoment(CLOSES, "en", LOS_ANGELES)).toBe("Nov 7, 2027, 9:00 AM PST");
  expect(formatGroupMoment(CLOSES, "en", NEW_YORK)).toBe("Nov 7, 2027, 12:00 PM EST");
  expect(formatGroupMoment(OPENS, "en", LOS_ANGELES)).toBe("Mar 14, 2027, 3:30 AM PDT");
  expect(formatGroupMoment(LATE, "en", LOS_ANGELES)).toBe("Jul 1, 2027, 9:30 PM PDT");
  expect(formatGroupMoment(LATE, "en", NEW_YORK)).toBe("Jul 2, 2027, 12:30 AM EDT");
});

describe("bid rounds", () => {
  const bid = { id: "b1", name: "Ana Senior", choice: "Post 1", award: "Post 1", seniorityDate: "2008-01-15", awardReason: null, postedAward: "Post 2", correctedAt: LATE, passedOver: 0 };
  const posted = { id: "w1", subject: "Night posts", opensAt: OPENS, closesAt: CLOSES, status: "awarded", postedAt: LATE, bidCount: 1, bids: [bid] };
  const staffApi = new Proxy({
    listBids: async () => ({ windows: [posted], nextOffset: null }),
    deadlines: async () => ({ windows: [{ ...posted, status: "open" }] }),
  }, { get: (target, name) => target[name] ?? (async () => ({ windows: [], entries: [], members: [], rows: [], nextOffset: null, nextCursor: null })) });

  it.each(CLOCKS)("shows a chapter's staff its rounds on the chapter's clock (%s, %s)", async (lang, _, clock, chapterZone) => {
    show(lang, clock, <SeniorityPanel api={staffApi} chapterId="west" now={Date.parse(CLOSES) + 1000} />);
    const round = (await screen.findByRole("heading", { name: "Night posts" })).closest("article");
    const at = (value) => both(value, lang, clock, chapterZone);
    expect(round).toHaveTextContent(bidWindow(lang, clock, chapterZone));
    expect(round).toHaveTextContent(t(lang, "seniority.bidPostedAt", { when: at(LATE) }));
    expect(round).toHaveTextContent(t(lang, "seniority.awardCorrected", { when: at(LATE), posted: "Post 2" }));
  });

  it.each(CLOCKS)("names the next bid deadline on the chapter's clock (%s, %s)", async (lang, _, clock, chapterZone) => {
    const api = { deadlines: async () => [{ ...posted, status: "open" }] };
    show(lang, clock, <BidDeadlines api={api} chapterId="west" now={Date.parse(CLOSES) - 86_400_000} />);
    expect(await screen.findByText(t(lang, "seniority.deadlineLine", { subject: "Night posts", when: both(CLOSES, lang, clock, chapterZone) }))).toBeVisible();
  });

  const memberRound = {
    ...posted, bidsVisible: true,
    bids: [{ key: "b1", isMe: false, name: "Ana Senior", place: 1, tied: false, choice: "Post 1", award: "Post 1", awardReason: null, postedAward: "Post 2", correctedAt: LATE, passedOver: 0 }],
    mine: { choice: "Post 1", place: 2, tied: false, award: "Post 3", awardReason: null, postedAward: "Post 4", correctedAt: OPENS, choiceWentTo: [] },
  };
  const memberApi = {
    mine: async () => ({ entries: [], bids: [], chapters: [{ chapterId: "west", chapterName: "West" }] }),
    chapterList: async () => ({ chapterId: "west", chapterName: "West", nameStyle: "full", total: 0, me: null, items: [], nextCursor: null }),
    chapterBids: async () => ({ nameStyle: "full", resultsShown: "after_close", nextOffset: null, windows: [memberRound] }),
    chapterBidNotice: async () => ({ chapterId: "west", nameStyle: "full", windows: [memberRound] }),
  };
  it.each(CLOCKS.flatMap((row) => [["list", ...row], ["notice", ...row]]))("shows a member the round on the chapter's clock (%s, %s, %s)", async (page, lang, _, clock, chapterZone) => {
    const now = Date.parse(CLOSES) + 1000;
    show(lang, clock, <WorkspacePages view="settings" hat="member" navigate={vi.fn()} menu={false} explainer={false}>
      {page === "list" ? <MySeniorityCard api={memberApi} now={now} /> : <BidRoundNoticeCard api={memberApi} noticeId="n" now={now} />}
    </WorkspacePages>);
    const round = (await screen.findByRole("heading", { name: "Night posts" })).closest("article");
    const at = (value) => both(value, lang, clock, chapterZone);
    expect(round).toHaveTextContent(t(lang, "seniority.boardRoundPosted", { when: at(LATE) }));
    expect(round).toHaveTextContent(bidWindow(lang, clock, chapterZone));
    expect(round).toHaveTextContent(t(lang, "seniority.boardCorrected", { when: at(LATE), posted: "Post 2" }));
    expect(round).toHaveTextContent(t(lang, "seniority.boardCorrected", { when: at(OPENS), posted: "Post 4" }));
  });

  it.each([
    ["boardRoundOpens", Date.parse(OPENS) - 1000, OPENS],
    ["boardRoundOpen", Date.parse(OPENS) + 1000, CLOSES],
    ["boardRoundClosed", Date.parse(CLOSES) + 1000, CLOSES],
  ])("says %s on the chapter's clock", async (key, now, moment) => {
    const api = { chapterBidNotice: async () => ({ chapterId: "west", nameStyle: "full", windows: [{ ...memberRound, status: "open", postedAt: null, mine: null, bids: [] }] }) };
    show("en", RELEASED, <WorkspacePages view="settings" hat="member" navigate={vi.fn()} menu={false} explainer={false}>
      <BidRoundNoticeCard api={api} noticeId="n" now={now} />
    </WorkspacePages>);
    const round = (await screen.findByRole("heading", { name: "Night posts" })).closest("article");
    expect(round).toHaveTextContent(t("en", `seniority.${key}`, { when: both(moment, "en", RELEASED, LOS_ANGELES) }));
  });
});

describe("votes", () => {
  const poll = (scope) => ({
    id: `poll-${scope}`, kind: "pulse", state: "closed", scope, chapterId: scope === "chapter" ? "west" : null,
    titleEn: "Shift poll", titleEs: "Encuesta de turnos", descriptionEn: "Shift preferences.", descriptionEs: "Preferencias de turno.",
    options: [{ labelEn: "Yes", labelEs: "Sí" }, { labelEn: "No", labelEs: "No" }], closesAt: "2026-11-01T17:00:00Z", quorumTarget: null,
  });
  it.each(CLOCKS.flatMap((row) => [["chapter", ...row], ["union", ...row]]))("confirms a %s poll's results on the clock its card shows (%s, %s)", async (scope, lang, _, clock, chapterZone, organizationZone) => {
    const campaign = poll(scope);
    const rpc = vi.fn(async () => ({ data: { resultsPublished: false, options: [{ optionId: "yes", label: "Yes", labelEs: "Sí", votes: 18 }] }, error: null }));
    const api = { load: async () => ({ campaigns: [campaign], canManageUnion: true, chapterId: "west" }) };
    show(lang, clock, <WorkspacePages view="campaigns" location={window.location.href} hat="vp" menu={false}>
      <CampaignsView api={api} engagementClient={{ rpc }} />
    </WorkspacePages>);
    const title = lang === "es" ? campaign.titleEs : campaign.titleEn;
    fireEvent.click(await screen.findByRole("button", { name: t(lang, "campaigns.viewResultsNamed", { title }) }));
    const card = screen.getByRole("heading", { name: title }).closest("article"); // before the dialog hides the page behind it
    fireEvent.click(await screen.findByRole("button", { name: t(lang, "campaigns.publishPulseResults") }));
    const closes = formatGroupMoment(campaign.closesAt, lang, scope === "chapter" ? chapterZone : organizationZone);
    expect(screen.getByRole("dialog")).toHaveTextContent(closes);
    expect(card).toHaveTextContent(both(campaign.closesAt, lang, clock, scope === "chapter" ? chapterZone : organizationZone));
    expect(rpc).not.toHaveBeenCalledWith("publish_campaign_pulse_results", expect.anything());
  });
});

describe("archived vote drafts", () => {
  it.each(["en", "es"].flatMap((lang) => [[lang, "held", HELD, NEW_YORK], [lang, "not read", null, NEW_YORK], [lang, "released", RELEASED, "Asia/Tokyo"]]))("say when they were archived on the reader's clock (%s, %s)", async (lang, _, clock, zone) => {
    const item = { kind: "pulse", id: "p1", titleEn: "Shift poll", titleEs: "Encuesta de turnos", archivedAt: LATE, optionCount: 2 };
    show(lang, clock, <ArchivedCampaignDrafts api={{ listArchived: async () => ({ items: [item], more: false }), restore: vi.fn() }} onRestored={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: t(lang, "campaigns.archived.show") }));
    expect(await screen.findByText(t(lang, "campaigns.archived.meta", { date: formatGroupMoment(LATE, lang, zone), count: 2 }))).toBeVisible();
  });
});

describe("the alternate Campaign page", () => {
  const action = (id, extra) => ({
    id, kind: "petition", status: "published", title: id, summary: `${id} summary.`, targetCount: 10, participantCount: 3,
    viewerParticipation: null, viewerCanEdit: false, viewerCanJoin: true, startsAt: null, endsAt: null, ...extra,
  });

  it.each(CLOCKS)("prints each action's opening on its own group's clock (%s, %s)", async (lang, _, clock, chapterZone, organizationZone) => {
    // Six days ahead, so both actions are still to open and both are on the strip.
    const startsAt = new Date(Math.ceil(Date.now() / 86_400_000) * 86_400_000 + 5 * 86_400_000 + 4.5 * 3_600_000).toISOString();
    const actions = [action("Chapter petition", { chapterId: "west", startsAt }), action("Union petition", { chapterId: null, startsAt })];
    const client = { rpc: vi.fn(async (name) => name === "get_collective_actions"
      ? { data: { organizationId: ORGANIZATION, generatedAt: new Date().toISOString(), actions, nextOffset: null }, error: null }
      : { data: name === "get_my_chapter_memberships" ? [{ selected: true, organizationId: ORGANIZATION, organizationRoles: [], chapterRoles: [] }] : null, error: null }) };
    const actor = { userId: "m1", organizationId: ORGANIZATION, selectedHat: "member", organizationRoles: [], membershipStatus: "active", organizationStatus: "active", mfaSatisfied: true, accountRestricted: false };
    show(lang, clock, <CollectiveActionsView alt onOpenHome={vi.fn()} actor={actor} client={client} lang={lang} />);
    const cards = [["Chapter petition", chapterZone], ["Union petition", organizationZone]];
    for (const [title, zone] of cards) {
      const card = (await screen.findByRole("heading", { name: title })).closest("article");
      expect(card).toHaveTextContent(both(startsAt, lang, clock, zone));
      expect(within(card).queryByRole("checkbox")).toBeNull(); // Join is a checkbox, and is not offered yet
    }
  });

  it("puts an action on its own group's day, and today on the reader's", () => {
    const zoneOf = (item) => (item.chapterId ? LOS_ANGELES : BERLIN);
    const actions = [
      action("chapter", { chapterId: "west", startsAt: LATE, endsAt: LATE }),
      action("union", { startsAt: LATE, endsAt: LATE }),
    ];
    const opens = (days) => Object.fromEntries(days.flatMap((day) => day.opens.map((item) => [item.id, day.date.toISOString().slice(0, 10)])));
    const days = stripDays(actions, new Date("2027-07-01T18:00:00Z"), "Asia/Tokyo", zoneOf);
    expect(days[7].date.toISOString().slice(0, 10)).toBe("2027-07-02"); // 3 AM on July 2 in Tokyo
    expect(opens(days)).toEqual({ chapter: "2027-07-01", union: "2027-07-02" });
    // Held, or with no zones: every action and today on New York's day, as before.
    const held = stripDays(actions, new Date("2027-07-01T18:00:00Z"));
    expect(held[7].date.toISOString().slice(0, 10)).toBe("2027-07-01");
    expect(opens(held)).toEqual({ chapter: "2027-07-02", union: "2027-07-02" });
  });
});
