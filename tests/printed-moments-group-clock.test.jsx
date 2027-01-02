// REQ-UG-TIME-ZONES-PER-GROUP-20261122 (#9446): a moment on a screen is
// printed on the reader's own group clock; an item of a group on another clock
// carries that group's time too, and an administration screen of the
// organization prints the organization's. While group zones are held, and with
// no zones read, every one of them reads Eastern as before.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { parse } from "@babel/parser";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { formSubmittedNotice } from "../src/App.jsx";
import { AdministrativeEvidencePanel } from "../src/components/AdministrativeEvidencePanel.jsx";
import { CaseHistoryTimeline } from "../src/components/CaseHistoryTimeline.jsx";
import { CaseStewardEmails } from "../src/components/CaseStewardEmails.jsx";
import { ChannelPollCard } from "../src/components/ChannelPollCard.jsx";
import { NotificationsDialog } from "../src/components/Dialogs.jsx";
import { preparedAnnouncementUsedText } from "../src/components/preparedAnnouncementText.js";
import { AccessHistory } from "../src/features/accessHistory/ui/AccessHistory.jsx";
import { VotingOrganizationSurveys } from "../src/features/engagement/VotingOrganizationSurveys.jsx";
import { PulseWeeklyHistory } from "../src/features/pulse/ui/PulseWeeklyHistory.jsx";
import { MentionSearchPanel } from "../src/features/messaging/ChannelControls.jsx";
import { formatEasternTimestamp, formatGroupTimestamp } from "../src/lib/easternTimestamp.js";
import { renderFormFilingPdf } from "../src/lib/formFilingPdf.js";
import { GroupTimeZonesProvider, itemTimeZone, viewerTimeZone } from "../src/lib/groupTimeZones.js";
import { formatGroupMoment } from "../src/lib/i18n/zonedDates.js";
import { formatReaderMoment } from "../src/lib/i18n/readerMoment.js";
import { t as translate } from "../src/lib/i18n.js";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { TEN_ZONES, ZONE_MIDNIGHTS } from "./helpers/tenZoneGrid.js";

const NEW_YORK = "America/New_York";
const READER = "America/Los_Angeles"; // the chapter the reader has open
const PERSON = "Asia/Tokyo"; // the reader's own group, as the server names it
const GROUP = "Europe/Berlin"; // the chapter an item belongs to
const ORGANIZATION = "Asia/Kolkata";
const RELEASED = {
  ready: true,
  zones: {
    released: true, organization: { timeZone: ORGANIZATION }, units: [], personTimeZone: PERSON,
    chapters: [{ chapterId: "open", timeZone: READER }, { chapterId: "berlin", timeZone: GROUP }],
  },
};
const HELD = { zones: { released: false }, ready: true };
// 12:30 AM on July 2 in New York, July 1 in Los Angeles, midday in Tokyo.
const AT = "2027-07-02T04:30:00Z";
const LANGUAGES = ["en", "es"];
// [language, the shell's clock, the person's, the open chapter's, the organization's, the item's group's]
const CLOCKS = LANGUAGES.flatMap((lang) => [
  [lang, "held", HELD, NEW_YORK, NEW_YORK, NEW_YORK, null],
  [lang, "not read", null, NEW_YORK, NEW_YORK, NEW_YORK, null],
  [lang, "released", RELEASED, PERSON, READER, ORGANIZATION, GROUP],
]);
const show = (lang, clock, children) => render(<LanguageProvider lang={lang}>
  <GroupTimeZonesProvider value={clock}>{children}</GroupTimeZonesProvider>
</LanguageProvider>);
const text = () => document.body.textContent.replaceAll("\u00a0", " ");
const says = (moment) => moment.replaceAll("\u00a0", " ").replaceAll("\u202f", " ");
const page = () => text().replaceAll("\u202f", " ");
// Every zone the fixture knows, so a screen that prints the wrong one is named.
const others = (lang, zones) => [NEW_YORK, READER, PERSON, GROUP, ORGANIZATION].filter((zone) => !zones.includes(zone)).map((zone) => says(formatGroupMoment(AT, lang, zone)));

afterEach(() => { cleanup(); vi.useRealTimers(); });

function printsOnly(lang, zones) {
  const shown = page();
  for (const zone of zones) expect(shown).toContain(says(formatGroupMoment(AT, lang, zone)));
  for (const wrong of others(lang, zones)) expect(shown).not.toContain(wrong);
}

it("reads the fixture moment as the clocks on the wall read it", () => {
  expect(formatGroupMoment(AT, "en", NEW_YORK)).toBe("Jul 2, 2027, 12:30 AM EDT");
  expect(formatGroupMoment(AT, "en", READER)).toBe("Jul 1, 2027, 9:30 PM PDT");
  expect(formatReaderMoment(AT, "en", READER, NEW_YORK)).toBe("Jul 1, 2027, 9:30 PM PDT · Jul 2, 2027, 12:30 AM EDT");
  expect(formatReaderMoment(AT, "en", READER, null)).toBe("Jul 1, 2027, 9:30 PM PDT");
  expect(formatReaderMoment(null, "en", READER, GROUP)).toBe("");
});

describe("whose clock", () => {
  it("is the open chapter's, else the person's own group's, and New York's while held", () => {
    expect(viewerTimeZone(RELEASED.zones, "open")).toBe(READER);
    expect(viewerTimeZone(RELEASED.zones)).toBe(PERSON);
    // The server's unit-aware answer for the reader's own chapter wins over the chapter's.
    expect(viewerTimeZone({ ...RELEASED.zones, memberClock: { chapterId: "open", timeZone: "Asia/Kathmandu" } }, "open")).toBe("Asia/Kathmandu");
    expect(viewerTimeZone({ ...RELEASED.zones, memberClock: { chapterId: "open", timeZone: "Asia/Kathmandu" } }, "berlin")).toBe(GROUP);
    for (const zones of [undefined, null, HELD.zones, { ...RELEASED.zones, released: false }]) {
      expect(viewerTimeZone(zones, "open")).toBe(NEW_YORK);
      expect(viewerTimeZone(zones)).toBe(NEW_YORK);
      expect(itemTimeZone(zones, { chapterId: "berlin", timeZone: GROUP })).toBeNull();
    }
  });

  it("names an item's own stored zone first, then its chapter's, then the organization's, and none for an unknown group", () => {
    expect(itemTimeZone(RELEASED.zones, { chapterId: "berlin", timeZone: "Asia/Tokyo" })).toBe("Asia/Tokyo");
    expect(itemTimeZone(RELEASED.zones, { chapterId: "berlin" })).toBe(GROUP);
    expect(itemTimeZone(RELEASED.zones, { chapterId: null })).toBe(ORGANIZATION);
    expect(itemTimeZone(RELEASED.zones, { title: "no group named" })).toBeNull();
    expect(itemTimeZone(RELEASED.zones, null)).toBeNull();
  });

  // The ten zones of the release grid: an item read by a member elsewhere
  // keeps its group's day on both sides of that group's midnight.
  it.each(LANGUAGES)("shows both clocks on both sides of every midnight of the grid (%s)", (lang) => {
    for (const { zone, before, at } of ZONE_MIDNIGHTS) for (const moment of [before, at]) for (const viewer of Object.keys(TEN_ZONES)) {
      const own = formatGroupMoment(moment, lang, viewer), group = formatGroupMoment(moment, lang, zone);
      expect(formatReaderMoment(moment, lang, viewer, zone), `${viewer} reads ${zone}`).toBe(own === group ? own : `${own} · ${group}`);
    }
  });
});

describe.each(CLOCKS)("printed moments (%s, zones %s)", (lang, _state, clock, person, open, organization, group) => {
  const t = (key, values) => translate(lang, key, values);
  const withGroup = (viewer) => (group ? [viewer, group] : [viewer]);

  it("prints notifications on the open chapter's clock", () => {
    show(lang, clock, <NotificationsDialog notifications={[{ id: "n", kind: "broadcast", title: "Notice", body: "", created_at: AT }]} chapterId="open" onClose={() => {}} onReadAll={() => {}} />);
    printsOnly(lang, [open]);
  });

  it("prints Steward emails, the access history and a mention on the person's clock", async () => {
    show(lang, clock, <>
      <CaseStewardEmails caseId="c" api={{ loadCaseStewardEmails: async () => [{ id: "e", subject: "Hours", from: "a@example.org", text: "Text", receivedAt: AT }] }} />
      <MentionSearchPanel t={t} lang={lang} onOpenPost={() => {}} api={{ searchMentions: async () => [{ postId: "p", threadTitle: "Thread", reason: "mention", authorName: "Ana", spaceName: "All", spaceNameEs: "", createdAt: AT, body: "Body", bodyEs: "" }] }} />
    </>);
    await screen.findByText("Hours"); await screen.findByText("Thread");
    printsOnly(lang, [person]);
    cleanup();
    show(lang, clock, <AccessHistory lang={lang} presentation={{ state: "ready", events: [{ id: "a", label: "Opened", occurredAt: AT }] }} />);
    printsOnly(lang, [person]);
  });

  it("prints when a channel poll closes, a case event and a recorded time inside it on the person's clock", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2027-07-01T12:00:00Z") }); // the poll is still open
    show(lang, clock, <ChannelPollCard poll={{ pollId: "p", question: "When?", closesAt: AT, options: [{ id: "o", label: "Now", votes: 0 }], total: 0, mine: null }} onVote={() => {}} />);
    printsOnly(lang, [person]);
    cleanup();
    show(lang, clock, <CaseHistoryTimeline caseId="c" api={{ loadCaseHistory: async () => ({ rows: [{ event_id: "h", kind: "fields", at: AT, details: { table: "member_cases", op: "UPDATE", changes: { resolved_at: { old: null, new: AT } } } }], nextBefore: null }) }} />);
    await screen.findByText(t("caseHistory.kind.fields"));
    printsOnly(lang, [person]);
  });

  it("prints an organization survey's close on the reader's clock and on its own group's", () => {
    show(lang, clock, <VotingOrganizationSurveys surveys={[{ id: "s", title: "Survey", closesAt: AT, chapterId: "berlin", questionCount: 1 }]} />);
    printsOnly(lang, withGroup(person));
  });

  it("prints a survey that names no group on the reader's clock alone", () => {
    show(lang, clock, <VotingOrganizationSurveys surveys={[{ id: "s", title: "Survey", closesAt: AT, questionCount: 1 }]} />);
    printsOnly(lang, [person]);
  });

  it("prints the organization's record of administrative actions on the organization's clock", async () => {
    const history = [{ id: "h", actionKey: "request_access", targetKind: "member", createdAt: AT, actorLabel: "Ana", note: "" }];
    show(lang, clock, <AdministrativeEvidencePanel api={{ loadAdministrativeEvidence: async () => ({ fieldNoteBlocks: [], packets: [], actions: [], history }) }} />);
    fireEvent.click(await screen.findByRole("button", { name: lang === "es" ? /acciones/i : /Action Lab/ }));
    await waitFor(() => printsOnly(lang, [organization]));
  });

  it("takes the caller's clock in the sentences built outside a screen", () => {
    const [sent] = formSubmittedNotice(t, { stewardCanRead: false, submittedAt: AT }, lang, open);
    expect(sent).toContain(formatGroupMoment(AT, lang, open));
    expect(preparedAnnouncementUsedText(t, lang, { state: "published", resolvedAt: AT }, open)).toContain(formatGroupMoment(AT, lang, open));
  });
});

// The lines that end in "ET" keep it on New York's clock, and name the zone on
// another one; a filed form's PDF takes the zone its answer names.
describe("the lines that said ET", () => {
  it("keep New York's words and name another zone", () => {
    for (const lang of LANGUAGES) for (const zone of [undefined, null, NEW_YORK]) for (const options of [{}, { weekday: "short" }]) {
      expect(formatGroupTimestamp(AT, lang, zone, options)).toEqual(formatEasternTimestamp(AT, lang, options));
    }
    expect(formatGroupTimestamp(AT, "en", NEW_YORK).text).toBe("Jul 2, 2027, 12:30 AM ET");
    expect(formatGroupTimestamp(AT, "en", READER)).toEqual({ dateTime: "2027-07-02T04:30:00.000Z", text: "Jul 1, 2027, 9:30 PM PDT" });
    expect(formatGroupTimestamp("", "en", READER)).toBeNull();
  });

  it("print a filed form's approval on the zone the answer names", () => {
    const payload = { form: { id: "f", template_key: "k", template_version: 1, status: "approved", answers: {} }, template: { label_en: "Form", label_es: "Formulario", field_schema: { steps: [] } }, filer: {}, attachments: [], cosigners: [], approval: { approvedAt: AT } };
    const pdf = (timeZone) => Buffer.from(renderFormFilingPdf({ ...payload, timeZone }, "en")).toString("latin1");
    expect(pdf(undefined)).toContain("Jul 2, 2027, 12:30 AM ET");
    expect(pdf(READER)).toContain("Jul 1, 2027, 9:30 PM PDT");
  });
});

it.each(CLOCKS)("names the Eastern week of the meeting history only to a reader on New York's clock (%s, zones %s)", async (lang, _state, clock, person) => {
  const read = async () => ({ locked: false, weeks: ["2027-06-28"], canLoadOlder: false, series: [{ level: "chapter", measure: "meeting_checkins", points: [{ week: "2027-06-28", recorded: true, value: 4 }] }] });
  show(lang, clock, <PulseWeeklyHistory read={read} hat="member" />);
  await screen.findByText(translate(lang, person === NEW_YORK ? "pulse.history.countedFrom" : "pulse.history.countedFrom.group"));
  expect(/Eastern|hora del Este/.test(page())).toBe(person === NEW_YORK);
});

// A new screen that prints a moment has to name a clock. The two left out: the
// fixture demo, which has no groups, and the chart helper the phones share.
const bareMoments = (source) => {
  let bare = 0;
  const walk = (node) => {
    if (Array.isArray(node)) return node.forEach(walk);
    if (!node || typeof node.type !== "string") return undefined;
    if (node.type === "CallExpression" && [node.callee.name, node.callee.property?.name].includes("formatGroupMoment") && node.arguments.length < 3) bare += 1;
    return Object.values(node).forEach(walk);
  };
  walk(parse(source, { sourceType: "module", plugins: ["jsx"] }).program);
  return bare;
};

it("counts the arguments a call really has", () => {
  expect(["formatGroupMoment(at, lang)", "formatGroupMoment(at, lang,)", "formatGroupMoment (at, lang)", "dates.formatGroupMoment(at, lang)"].map(bareMoments)).toEqual([1, 1, 1, 1]);
  expect(["formatGroupMoment(at, lang, zone)", "formatGroupMoment(f(a, b), lang, zone, formats)", "// formatGroupMoment(at, lang)"].map(bareMoments)).toEqual([0, 0, 0]);
});

it("leaves no printed moment in src without a clock", () => {
  const files = readdirSync("src", { recursive: true }).filter((file) => /\.(js|jsx)$/.test(file) && !/\.test\./.test(file));
  const bare = [];
  for (const file of files) {
    const source = readFileSync(join("src", file), "utf8");
    if (source.includes("formatGroupMoment")) for (let left = bareMoments(source); left > 0; left -= 1) bare.push(file.replaceAll("\\", "/"));
  }
  expect(files.length).toBeGreaterThan(500);
  expect(bare.sort()).toEqual(["App.jsx", "components/FreeCosmetics.jsx", "features/pulse/pulseCharts.js"]);
});
