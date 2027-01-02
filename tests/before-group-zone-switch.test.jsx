// REQ-UNIONGROUND-TIME-ZONES-PER-GROUP-20261122 (#9446): what the review of
// #16905 left to do before group zones are released. The reader's clock is
// their lowest group's in the chapter they have open, never the chapter's
// before; and a clock that is read late still counts. While group zones are
// held every one of these reads Eastern.
import { readFileSync } from "node:fs";
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ActionToast, formSubmittedNotice, shownNotice, useActionNotice } from "../src/App.jsx";
import { t as translate } from "../src/lib/i18n.js";
import { homeViewerTimeZone } from "../src/lib/homeFeed.js";
import { decideGroupClock, EMPTY_GROUP_CLOCK, groupClockScopeKey, viewGroupClock } from "../src/lib/groupClockDecision.js";
import { GroupTimeZonesProvider, normalizeGroupTimeZones, viewerTimeZone } from "../src/lib/groupTimeZones.js";
import { formatGroupMoment } from "../src/lib/i18n/zonedDates.js";
import { formatReaderMoment } from "../src/lib/i18n/readerMoment.js";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { UnitSettingsPanel } from "../src/features/chapterAccess/UnitSettingsPanel.jsx";
import { WorkspacePages } from "../src/components/WorkspacePages.jsx";
import { VpView } from "../src/views/VpView.jsx";

const lifecycleApi = vi.hoisted(() => ({ loadChapterLifecycleAdmin: vi.fn() }));
vi.mock("../src/lib/chapterLifecycleApi.js", async (importOriginal) => ({ ...(await importOriginal()), loadChapterLifecycleAdmin: lifecycleApi.loadChapterLifecycleAdmin }));
const { PresidentHandshakeDocuments } = await import("../src/components/PresidentHandshakeDocuments.jsx");

const NEW_YORK = "America/New_York";
const UNIT = "America/Los_Angeles"; // the reader's unit in the open chapter
const GROUP = "Asia/Kathmandu"; // the group below it, their lowest
const OPEN = "America/Chicago"; // the open chapter
const OTHER = "Asia/Tokyo"; // another chapter of theirs
const ORGANIZATION = "Europe/Berlin";
const answer = (fields = {}) => normalizeGroupTimeZones({
  released: true, organization: { timeZone: ORGANIZATION }, units: [{ unitId: "u", chapterId: "open", timeZone: UNIT }],
  chapters: [{ chapterId: "open", timeZone: OPEN }, { chapterId: "other", timeZone: OTHER }], ...fields,
});
const HERE = { personTimeZone: GROUP, memberClock: { chapterId: "open", timeZone: UNIT } };
const AT = "2027-07-02T04:30:00Z";
const LANGUAGES = ["en", "es"];

// The store, driven as the shell drives it.
function store() {
  let state = EMPTY_GROUP_CLOCK;
  const send = (event) => { state = decideGroupClock(state, event); return api; };
  const scopeKey = groupClockScopeKey({ sessionKey: 1, userId: "member", organizationId: "org" });
  const api = {
    open: (chapterId) => send({ type: "select", scopeKey, chapterId, active: true }),
    read: (zones) => send({ type: "readOk", readSeq: state.read.readSeq, zones }),
    fail: () => send({ type: "readFail", readSeq: state.read.readSeq }),
    save: (chapterId = "other") => send({ type: "saveStart", touched: { chapterId } }),
    focus: () => send({ type: "focus" }),
    get reading() { return state.read !== null; },
    saved: (zones) => send({ type: "saveOk", writeSeq: state.sending, zones }),
    get value() { return viewGroupClock(state); },
    get zones() { return viewGroupClock(state).zones; },
  };
  return api;
}
const shell = (lang, value, children) => <LanguageProvider lang={lang}><GroupTimeZonesProvider value={value}>{children}</GroupTimeZonesProvider></LanguageProvider>;
const show = (lang, value, children) => render(shell(lang, value, children));
const plain = (text) => text.replaceAll("\u00a0", " ").replaceAll("\u202f", " ");
const HELD = { ready: true, zones: { released: false } };
const UNREAD = store().open("open").value;
const FAILED = store().open("open").fail().value;
const RELEASED = store().open("open").read(answer(HERE)).value;
const CLOCKS = LANGUAGES.flatMap((lang) => [[lang, "held", HELD, NEW_YORK], [lang, "not read", null, NEW_YORK], [lang, "released", RELEASED, GROUP]]);

afterEach(() => { cleanup(); vi.useRealTimers(); window.history.replaceState({}, "", "/"); });

describe("the reader's clock", () => {
  it("is their lowest group's in the open chapter, on every screen that asks", () => {
    const { zones } = store().open("open").read(answer(HERE));
    for (const zone of [viewerTimeZone(zones), viewerTimeZone(zones, "open"), homeViewerTimeZone(zones, "open")]) expect(zone).toBe(GROUP);
    expect(viewerTimeZone(zones, "other")).toBe(OTHER);
    // A server that names no person zone keeps the unit's.
    const older = store().open("open").read(answer({ memberClock: HERE.memberClock })).zones;
    expect([viewerTimeZone(older), viewerTimeZone(older, "open")]).toEqual([UNIT, UNIT]);
  });

  it("is never the chapter's before, while the next one is unread or cannot be read", () => {
    const clock = store().open("open").read(answer(HERE)).open("other");
    expect(clock.zones.personTimeZone).toBeUndefined();
    expect([viewerTimeZone(clock.zones), viewerTimeZone(clock.zones, "other")]).toEqual([OTHER, OTHER]);
    clock.fail();
    expect(clock.value.readFailed).toBe(true);
    expect(viewerTimeZone(clock.zones)).toBe(OTHER);
    // Back again: the member clock read here earlier still holds, also when this read fails.
    clock.open("open").fail();
    expect([viewerTimeZone(clock.zones), viewerTimeZone(clock.zones, "open")]).toEqual([GROUP, GROUP]);
  });

  it("does not come back with a save answered before the new chapter was read", () => {
    const clock = store().open("open").read(answer(HERE)).save().open("other").saved(answer({ personTimeZone: GROUP }));
    expect(viewerTimeZone(clock.zones)).toBe(OTHER);
    // The same answer after the new chapter was read, or could not be read: the
    // table is the save's, the person's clock is not.
    for (const settle of [(clock) => clock.read(answer({ personTimeZone: OTHER })), (clock) => clock.fail()]) {
      const late = settle(store().open("open").read(answer(HERE)).save().open("other"));
      late.saved(answer({ personTimeZone: GROUP, organization: { timeZone: "Africa/Cairo" } }));
      expect(viewerTimeZone(late.zones)).toBe(OTHER);
      expect(late.zones.organization.timeZone).toBe("Africa/Cairo");
    }
    // A save elsewhere leaves the open chapter's reader where they were.
    expect(viewerTimeZone(store().open("open").read(answer(HERE)).save().saved(answer({ personTimeZone: OTHER })).zones)).toBe(GROUP);
  });

  it("is read again when a save could have changed it", () => {
    const clock = store().open("open").read(answer(HERE)).save("open").saved(answer({ personTimeZone: GROUP }));
    expect(clock.zones.personTimeZone).toBeUndefined();
    clock.read(answer({ ...HERE, personTimeZone: "Pacific/Chatham" }));
    expect(viewerTimeZone(clock.zones)).toBe("Pacific/Chatham");
  });

  it("follows a change made in another tab once the window is back, and asks nothing while held", () => {
    const clock = store().open("open").read(answer(HERE)).focus();
    expect(clock.value.ready).toBe(true); // a form stays usable while it reads
    clock.read(answer({ ...HERE, organization: { timeZone: "Pacific/Pago_Pago" } }));
    expect(clock.zones.organization.timeZone).toBe("Pacific/Pago_Pago");
    const held = store().open("open").read(normalizeGroupTimeZones({ released: false })).focus();
    expect(held.reading).toBe(false);
    expect(store().open("open").fail().focus().reading).toBe(true); // a failed read is tried again, as before
  });

  it("stays New York's and adds nothing while group zones are held", () => {
    const clock = store().open("open").read(normalizeGroupTimeZones({ released: false }));
    expect(clock.zones).toEqual({ released: false });
    for (const chapter of [null, "open", "other"]) expect(viewerTimeZone(clock.zones, chapter)).toBe(NEW_YORK);
    expect(clock.open("other").fail().zones).toEqual({ released: false });
  });
});

describe.each(CLOCKS)("the open chapter's screens (%s, zones %s)", (lang, _state, clock, reader) => {
  const prints = (node, value = AT, zones = [reader]) => {
    const shown = plain(node.textContent);
    for (const zone of zones) expect(shown).toContain(plain(formatGroupMoment(value, lang, zone)));
    if (reader !== NEW_YORK) for (const wrong of [NEW_YORK, UNIT, OTHER, ORGANIZATION]) expect(shown).not.toContain(plain(formatGroupMoment(value, lang, wrong)));
  };

  it("date the President's handshakes and the unit settings for their reader", async () => {
    lifecycleApi.loadChapterLifecycleAdmin.mockResolvedValue({
      chapterId: "open", chapterName: "Open", memberships: [{ chapterId: "open", name: "Open", selected: true }], binding: null, connections: [],
      handshakes: [{ id: "h", title: "Library", status: "active", data_scope: "docs_only" }], documents: [], sharedDocuments: [], latestHealth: null,
      events: [{ id: "e", handshake_id: "h", transition: "document_shared", to_status: "active", created_at: AT }],
    });
    show(lang, clock, <PresidentHandshakeDocuments client={{ rpc: vi.fn(), from: vi.fn() }} share={vi.fn()} />);
    await screen.findByText((_text, node) => node.matches?.("small.xus-meta") && plain(node.textContent).includes(plain(formatGroupMoment(AT, lang, reader))));
    prints(document.querySelector("#vp-handshake-documents"));
    cleanup();
    const workspace = { actorId: "lead", chapterId: "open", units: [], unitCount: 0, nextUnitOffset: null, unitId: null, unitName: null, canSetChapter: true, allowed: {}, chapterOverrides: {},
      organizationDefaults: { workload: [], forms: [], templates: [], capabilities: {} }, defaults: { workload: [], forms: [], templates: [], capabilities: {} },
      effective: {}, overrides: {}, chapterVersion: 1, unitVersion: 0, formChoices: [], templateChoices: [], audit: [{ id: "a", unit_name: "North", created_at: AT }] };
    show(lang, clock, <UnitSettingsPanel api={{ loadEditor: async () => workspace }} chapterId="open" />);
    prints((await screen.findByText(/North ·/)).closest("li"));
  });

  it("show the chapter's time beside the reader's on the President's agenda", async () => {
    window.history.replaceState({}, "", "/m/vp/events");
    const overview = { priorities: [], upcomingEvents: [{ id: "e", title: "Rally", startsAt: AT, location: "Hall", summary: "" }] };
    show(lang, clock, <WorkspacePages view="vp" hat="vp" location="/m/vp/events" navigate={vi.fn()}>
      <VpView data={{ member: { initials: "TM", chapterId: "open" }, organizationSurveys: [] }} api={{ loadDesk: async () => ({ overview, roster: [] }) }} />
    </WorkspacePages>);
    const card = (await screen.findByText("Rally")).closest("article");
    expect(plain(card.textContent)).toContain(plain(formatReaderMoment(AT, lang, reader, reader === NEW_YORK ? null : OPEN)));
  });
});

describe("the receipt of a form nobody is assigned to read", () => {
  // The shell's own pieces, wired as the shell wires them.
  function Shell({ clock, chapterId, sent, lang }) {
    const { notice, noticeAction, noticeOptions, noticeId, setNotice } = useActionNotice();
    const t = (key, values) => translate(lang, key, values);
    sent.current = (result) => setNotice(...formSubmittedNotice(t, result, lang, viewerTimeZone(clock?.zones, chapterId)));
    return <ActionToast {...noticeOptions} notice={shownNotice(notice, noticeOptions, { t, lang, clock, chapterId })} noticeId={noticeId} action={noticeAction} onDismiss={() => {}} />;
  }
  const RESULT = { status: "submitted", stewardCanRead: false, submittedAt: AT };
  const says = (lang, zone) => expect(plain(document.body.textContent)).toContain(plain(formatGroupMoment(AT, lang, zone)));

  it.each(LANGUAGES)("reads the clock known when it is drawn, before or after the answer (%s)", (lang) => {
    const sent = { current: null };
    const shellAt = (clock, chapterId = "open") => <LanguageProvider lang={lang}><Shell {...{ clock, chapterId, sent, lang }} /></LanguageProvider>;
    const view = render(shellAt(UNREAD));
    act(() => sent.current(RESULT));
    // Not read, then a read that failed: the receipt is there, says the time is still to come, and names none.
    for (const clock of [UNREAD, FAILED]) {
      view.rerender(shellAt(clock));
      expect(document.body).toHaveTextContent(translate(lang, "toast.formSubmittedNoStewardTimePending"));
      expect(document.body.textContent).not.toMatch(/\d{1,2}:\d{2}/);
    }
    view.rerender(shellAt(RELEASED));
    says(lang, GROUP);
    expect(plain(document.body.textContent)).not.toContain(plain(formatGroupMoment(AT, lang, NEW_YORK)));
    view.rerender(shellAt(RELEASED, "other"));
    says(lang, OTHER); // the chapter now open
    // The clock first, then the answer; and settled held zones.
    for (const [clock, zone] of [[RELEASED, GROUP], [HELD, NEW_YORK], [null, NEW_YORK]]) {
      view.rerender(shellAt(clock));
      act(() => sent.current(RESULT));
      says(lang, zone);
    }
  });

  it("is what the shell draws, not a sentence made when the form was sent", () => {
    expect(readFileSync("src/App.jsx", "utf8")).toMatch(/notice: shownNotice\(notice, noticeOptions, \{ t: tr, lang, clock: groupTimeZones, chapterId: data\?\.member\?\.chapterId \}\)/);
  });
});
