// REQ-UNIONGROUND-TIME-ZONES-PER-GROUP-20261122 (#9446, comment 8260414079).
// Another tab switches the person to another chapter, and this tab asks
// again. The answer is for that one: its groups arrive here, its clock does not.
// Civic has a chapter picker of its own; its times read on the person's own
// clock in the chapter chosen there. Every answer is given as the server sends
// it since 20261221067345 and, where it says so, as the server before it did.
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { StewardAppointmentsPanel } from "../src/components/StewardAppointmentsPanel.jsx";
import { PersonalReminders } from "../src/features/personalReminders/PersonalReminders.jsx";
import { GroupTimeZonesProvider, normalizeGroupTimeZones, readGroupTimeZones, useGroupTimeZones, useGroupTimeZonesState, usePersonTimeZone, useViewerTimeZone, viewerTimeZone, zonePlaceLabel } from "../src/lib/groupTimeZones.js";
import { decideGroupClock, EMPTY_GROUP_CLOCK, groupClockScopeKey, viewGroupClock } from "../src/lib/groupClockDecision.js";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { announceChapterSetupChanged } from "../src/lib/onboardingGuide.js";
import { t as translate } from "../src/lib/i18n.js";
import { SettingsView } from "../src/views/SettingsView.jsx";

const MINE = "America/Los_Angeles"; // the reader's group in chapter a
const CHICAGO = "America/Chicago"; // chapter a
const AUCKLAND = "Pacific/Auckland"; // the reader's group in chapter b
const TOKYO = "Asia/Tokyo"; // chapter b
const BERLIN = "Europe/Berlin";
const AT = "2027-01-15T04:30:00Z";
const LANGUAGES = ["en", "es"];

// What get_group_time_zones answers while the person is on `chapter` there.
function answer(chapter, { server = "new", unitClock = true, b = TOKYO, clocks = { a: MINE, b: AUCKLAND } } = {}) {
  return {
    released: true,
    personTimeZone: clocks[chapter] ?? BERLIN,
    ...(server === "new" ? {
      personChapterId: chapter,
      personClocks: Object.entries(clocks).map(([chapterId, timeZone]) => ({ chapterId, timeZone })),
    } : {}),
    organization: { timeZone: BERLIN, confirmed: true, confirmedAt: AT, canChange: false },
    chapters: [{ chapterId: "a", name: "A", ownTimeZone: CHICAGO, timeZone: CHICAGO, canChange: false },
      { chapterId: "b", name: "B", ownTimeZone: b, timeZone: b, canChange: false }],
    units: [],
    ...(unitClock && chapter ? { memberClock: { chapterId: chapter, timeZone: clocks[chapter] } } : {}),
  };
}

// The shell's own hook over a server whose answer the test sets.
function server(first) {
  const api = { zones: first, reads: 0, save: vi.fn(async () => ({ data: { id: "saved" }, error: null })) };
  api.rpc = vi.fn(async (name, args) => {
    if (name === "save_personal_reminder") return api.save(args);
    if (name !== "get_group_time_zones") return { data: { items: [] }, error: null };
    api.reads += 1;
    return api.zones ? { data: api.zones, error: null } : { data: null, error: { message: "read failed" } };
  });
  return api;
}
let seen = null;
function Probe() {
  seen = { clock: useGroupTimeZones(), own: usePersonTimeZone(), named: useViewerTimeZone("a"), other: useViewerTimeZone("b") };
  return null;
}
function Tab({ api, chapterId = "a", lang = "en", children }) {
  const value = useGroupTimeZonesState({ reader: api, writer: api, userId: "member", organizationId: "org", chapterId, sessionKey: 1 });
  return <LanguageProvider lang={lang}><GroupTimeZonesProvider value={value}><Probe />{children}</GroupTimeZonesProvider></LanguageProvider>;
}
const ASKS = {
  "the window comes back": () => act(async () => { window.dispatchEvent(new Event("focus")); }),
  "the organization's setup changed": () => act(async () => { announceChapterSetupChanged(window); }),
};
async function open(api, props) {
  const view = render(<Tab api={api} {...props} />);
  await waitFor(() => expect(seen.clock.ready).toBe(true));
  return view;
}

beforeEach(() => { seen = null; });
afterEach(() => { cleanup(); vi.useRealTimers(); });

describe.each(Object.entries(ASKS))("a campaign switched in another tab, when %s", (_when, ask) => {
  it.each([
    ["the new server, with a unit clock", {}, 1],
    ["the new server, without one", { unitClock: false }, 1],
    ["the server before it", { server: "old" }, 2],
  ])("leaves this tab's clock alone and takes the other chapter's zones (%s)", async (_server, shape, reads) => {
    const api = server(answer("a", shape));
    await open(api);
    expect([seen.own, seen.clock.zones.chapters[1].timeZone]).toEqual([MINE, TOKYO]);
    const before = api.reads;
    api.zones = answer("b", { ...shape, b: "Asia/Seoul" });
    await ask();
    expect([seen.own, seen.named]).toEqual([MINE, MINE]);
    expect(seen.clock.zones.chapters[1].timeZone).toBe("Asia/Seoul");
    expect(seen.clock).toMatchObject({ ready: true, readFailed: false });
    // Asked once more only where the answer does not hold this chapter's clock.
    expect(api.reads - before).toBe(reads);
  });

  it("follows a change of the person's own group here, though the answer names the other campaign", async () => {
    const api = server(answer("a"));
    await open(api);
    api.zones = answer("b", { clocks: { a: "America/Denver", b: AUCKLAND } });
    await ask();
    expect([seen.own, seen.named]).toEqual(["America/Denver", "America/Denver"]);
  });

  it("asks nothing and shows Eastern while group zones are held", async () => {
    const api = server({ released: false });
    await open(api);
    const before = api.reads;
    await ask();
    if (_when === "the window comes back") expect(api.reads).toBe(before);
    expect([seen.own, seen.named, seen.other]).toEqual(Array(3).fill("America/New_York"));
  });
});

describe("the first answer of a tab names another campaign", () => {
  it.each([["the new server", { clocks: { b: AUCKLAND } }], ["the server before it", { server: "old" }]])("shows this campaign's own clock, never the other's, and asks once more (%s)", async (_server, shape) => {
    const api = server(answer("b", shape));
    await open(api);
    expect([seen.own, seen.named]).toEqual([CHICAGO, CHICAGO]);
    expect(api.reads).toBe(2); // not in a circle
    expect(seen.clock).toMatchObject({ ready: true, readFailed: false });
  });

  it("takes the answer for this campaign when the second one has it", async () => {
    const api = server(null);
    const answers = [answer("b", { server: "old" }), answer("a", { server: "old" })];
    api.rpc.mockImplementation(async () => ({ data: answers.shift(), error: null }));
    await open(api);
    await waitFor(() => expect([seen.own, seen.named]).toEqual([MINE, MINE]));
    expect(answers).toEqual([]);
  });

  it("keeps the good answer when the second read fails", async () => {
    const api = server(null);
    const answers = [{ data: answer("b", { server: "old" }), error: null }, { data: null, error: { message: "read failed" } }];
    api.rpc.mockImplementation(async () => answers.shift());
    await open(api);
    await waitFor(() => expect(answers).toEqual([]));
    expect(seen.clock).toMatchObject({ ready: true, readFailed: false });
    expect([seen.own, seen.clock.zones.chapters[1].timeZone]).toEqual([CHICAGO, TOKYO]);
  });
});

// The second question is overtaken by a save of the organization's zone: the
// read that replaces it owes a full answer, so its failure is told.
it("tells a failed read after a save, though it took the place of the second question", () => {
  let state = EMPTY_GROUP_CLOCK;
  const send = (event) => { state = decideGroupClock(state, event); };
  const theirs = normalizeGroupTimeZones(answer("b", { server: "old" }));
  send({ type: "select", scopeKey: groupClockScopeKey({ userId: "member", organizationId: "org" }), chapterId: "a", active: true });
  send({ type: "readOk", readSeq: state.read.readSeq, zones: theirs });
  const second = state.read.readSeq;
  send({ type: "saveStart", touched: {} });
  send({ type: "saveOk", writeSeq: state.sending, zones: theirs });
  send({ type: "readFail", readSeq: second });
  expect(viewGroupClock(state).readFailed).toBe(false);
  send({ type: "readFail", readSeq: state.read.readSeq });
  expect([state.read, viewGroupClock(state).readFailed]).toEqual([null, true]);
});

it("uses the clock listed for a campaign opened here before that chapter's own read answers", async () => {
  const api = server(answer("a"));
  const view = await open(api);
  api.zones = null;
  view.rerender(<Tab api={api} chapterId="b" />);
  await waitFor(() => expect(seen.clock.readFailed).toBe(true));
  expect([seen.own, seen.other]).toEqual([AUCKLAND, AUCKLAND]);
});

it("reads both answers, makes up no field and refuses an unreadable campaign", async () => {
  const read = (data) => readGroupTimeZones({ rpc: async () => ({ data, error: null }) });
  const old = (await read(answer("a", { server: "old" }))).zones;
  expect(Object.keys(old)).not.toContain("personChapterId");
  expect(Object.keys(old)).not.toContain("personClocks");
  expect(viewerTimeZone(old, "b")).toBe(TOKYO);
  // No active chapter in this organization: null and an empty list.
  const none = await read({ ...answer(null, { clocks: {} }) });
  expect(none).toMatchObject({ readFailed: false, zones: { personChapterId: null, personClocks: [] } });
  for (const personChapterId of ["", 7, {}]) expect((await read({ ...answer("a"), personChapterId })).readFailed).toBe(true);
  // A row nobody can read, or of a chapter the answer does not list, is no clock.
  const rows = [null, { chapterId: "b" }, { chapterId: "elsewhere", timeZone: AUCKLAND }, { chapterId: "a", timeZone: MINE }];
  expect(normalizeGroupTimeZones({ ...answer("a"), personClocks: rows }).personClocks).toEqual([{ chapterId: "a", timeZone: MINE }]);
});

describe.each(LANGUAGES)("nothing typed is lost when the clock is read again (%s)", (lang) => {
  it.each(["new", "old"])("a personal reminder keeps its words and can still be saved, on the home clock the server repeats it on (%s server)", async (kind) => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2027-01-01T14:30:00Z") });
    const api = server(answer("a", { server: kind }));
    await open(api, { lang, children: <PersonalReminders client={api} clockActive /> });
    const title = screen.getByLabelText(translate(lang, "personalReminders.what"));
    const note = screen.getByLabelText(translate(lang, "personalReminders.note"));
    const when = screen.getByLabelText(/^(When|Cuándo)/);
    fireEvent.change(title, { target: { value: "Call Ana" } });
    fireEvent.change(note, { target: { value: "About the schedule" } });
    fireEvent.change(when, { target: { value: "2027-03-15T09:00" } });
    api.zones = answer("b", { server: kind });
    await ASKS["the window comes back"]();
    const kept = () => expect([title.value, note.value, when.value]).toEqual(["Call Ana", "About the schedule", "2027-03-15T09:00"]);
    kept();
    expect(seen.own).toBe(MINE);
    const add = screen.getByRole("button", { name: translate(lang, "personalReminders.add") });
    fireEvent.click(add); // the clock under the field changed: looked at again first
    expect(screen.getByRole("alert")).toHaveTextContent(lang === "en" ? "time zone changed" : "Cambió la zona horaria");
    kept();
    expect(api.save).not.toHaveBeenCalled();
    fireEvent.click(add);
    await waitFor(() => expect(api.save).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      p_title: "Call Ana", p_note: "About the schedule", p_remind_at: "2027-03-14T20:00:00.000Z", p_time_zone: AUCKLAND,
    })));
  });
});

// Both send "your group's zone" empty, and the server then saves the clock of
// the chapter open there. The name beside the choice has to be that one.
describe.each(LANGUAGES.flatMap((lang) => [[lang, "new"], [lang, "old"]]))("a form that leaves the zone to the server names the one it will save (%s, %s server)", (lang, kind) => {
  const named = (field) => field.options[field.selectedIndex].textContent;
  const switched = async (api) => { api.zones = answer("b", { server: kind }); await ASKS["the window comes back"](); };

  it("booking hours with no saved zone", async () => {
    const api = server(answer("a", { server: kind }));
    const desk = { schedule: null, windows: [{ id: "w", weekday: 3, startMinute: 960, endMinute: 1020 }], blackouts: [], connections: [], upcoming: [], recent: [], stats: { noShows30d: 0, completed30d: 0 } };
    const hours = { loadAppointments: vi.fn(async () => desk), setSchedule: vi.fn(async () => ({})), setWindows: vi.fn(async () => ({})),
      loadScheduleDetails: vi.fn(async () => ({})), setScheduleDetails: vi.fn(async () => ({})), loadNotes: vi.fn(async () => new Map()) };
    await open(api, { lang, children: <StewardAppointmentsPanel api={hours} onNotice={vi.fn()} /> });
    fireEvent.click(await screen.findByRole("button", { name: translate(lang, "appt.editAvailability") }));
    const field = await screen.findByLabelText(translate(lang, "appt.timezoneLabel"));
    expect(named(field)).toBe(translate(lang, "appt.timezoneYourGroupNamed", { zone: zonePlaceLabel(MINE, lang) }));
    await switched(api);
    expect(named(field)).toBe(translate(lang, "appt.timezoneYourGroupNamed", { zone: zonePlaceLabel(AUCKLAND, lang) }));
    fireEvent.click(screen.getByRole("button", { name: translate(lang, "appt.saveAvailability") }));
    await waitFor(() => expect(hours.setSchedule).toHaveBeenCalledWith(expect.objectContaining({ timezone: null })));
  });

  it("quiet hours with no zone chosen, and the typed time stays", async () => {
    const api = server(answer("a", { server: kind }));
    const save = vi.fn(async () => null);
    const member = { initials: "MV", dndEnabled: false, quietHoursStart: "22:00", quietHoursEnd: "06:00", quietHoursTimezone: null, urgentNotificationsEnabled: true };
    await open(api, { lang, children: <SettingsView data={{ member, roles: [] }} lang={lang} onLanguage={vi.fn()} onFocusSettings={save} /> });
    const field = screen.getByRole("combobox", { name: translate(lang, "settings.timezone") });
    const start = screen.getByLabelText(translate(lang, "settings.quietStart"));
    expect(named(field)).toBe(translate(lang, "settings.timezoneYourGroup", { zone: zonePlaceLabel(MINE, lang) }));
    fireEvent.change(start, { target: { value: "23:15" } });
    await switched(api);
    expect(named(field)).toBe(translate(lang, "settings.timezoneYourGroup", { zone: zonePlaceLabel(AUCKLAND, lang) }));
    fireEvent.click(screen.getByRole("button", { name: translate(lang, "settings.saveQuiet") }));
    await waitFor(() => expect(save).toHaveBeenCalledWith(expect.objectContaining({ quietHoursStart: "23:15", quietHoursTimezone: null })));
  });
});
