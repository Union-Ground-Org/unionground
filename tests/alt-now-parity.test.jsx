import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import AltNowPage from "../src/alt/AltNowPage.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { GroupTimeZonesProvider, normalizeGroupTimeZones } from "../src/lib/groupTimeZones.js";
import { catalogue } from "../src/lib/i18n.js";
import { AltShellContext } from "../src/alt/altShellContext.js";

const NOW = new Date("2026-10-16T12:00:00-04:00");
const chapters = [{ id: "one", name: "Chapter One" }, { id: "two", name: "Chapter Two" }];
const ballot = (id, rest = {}) => ({ id, kind: "ballot", title: `Ballot ${id}`, ...rest });
function snapshot(overrides = {}) {
  return {
    member: { id: "m1", fullName: "Alex Member", chapterId: "one", chapterName: "Chapter One" },
    events: [], planItems: [], broadcasts: [], tasks: [], notifications: [], conversations: [], cases: [],
    metrics: { openCases: 0 }, rights: { lessons: [] },
    rewards: { totalPoints: 1200, tierNumber: 2, tierName: "Builder", actionsYtd: 42 },
    rewardsCatalog: { tiers: [] }, weekly: { done: 3, goal: 5 },
    ...overrides,
  };
}
function open(data, props = {}, shell = {}, lang = "en", zones = null) {
  return render(<LanguageProvider lang={lang}><GroupTimeZonesProvider value={{ zones }}><AltShellContext.Provider value={shell}>
    <AltNowPage data={data} chapters={chapters} selectedChapterId="one" {...props} />
  </AltShellContext.Provider></GroupTimeZonesProvider></LanguageProvider>);
}
beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(NOW); });
afterEach(() => { cleanup(); vi.useRealTimers(); });

describe("alternate Now parity", () => {
  it.each([
    ["en", "7:17 PM PST", "Jan 5, 2026, 12:15 PM GMT+5:45", "Jan 4, 2026, 10:30 PM PST"],
    ["es", "7:17 p. m. PST", "5 ene 2026, 12:15 p. m. GMT+5:45", "4 ene 2026, 10:30 p. m. PST"],
  ])("labels the Now clock and both kinds of Take part deadline in %s", (lang, nowClock, itemClock, chapterClock) => {
    const now = "2026-01-05T03:17:43Z";
    const closesAt = "2026-01-05T06:30:00Z";
    const zones = normalizeGroupTimeZones({
      released: true, organization: { timeZone: "America/New_York" },
      chapters: [
        { chapterId: "one", timeZone: "America/Los_Angeles" },
        { chapterId: "two", timeZone: "Asia/Kathmandu" },
      ],
    });
    vi.setSystemTime(new Date(now));
    open(snapshot({ planItems: [
      { id: "survey-own", kind: "pulse", title: "Shift survey", languageSource: { closesAt }, chapterId: "two", meta: "Legacy close date" },
      { id: "survey-campaign", kind: "pulse", title: "Schedule survey", closesAt, chapterId: "one" },
      ballot("open", { closesAt, chapterId: "one" }),
      ballot("untimed"),
    ] }), { fern: true }, {}, lang, zones);

    const copy = catalogue[lang];
    const nowPanel = screen.getByRole("region", { name: copy["altShell.now"] });
    const takePart = screen.getByRole("region", { name: `${copy["altShell.takePartLead"]} ${copy["altShell.takePartAccent"]}` });
    expect(within(nowPanel).getByText(nowClock)).toHaveAttribute("datetime", new Date(now).toISOString());
    const otherChapter = within(takePart).getByRole("button", { name: /Shift survey/u });
    const actionTime = within(otherChapter).getByText(`${chapterClock} · ${itemClock}`);
    expect(actionTime).toHaveAttribute("datetime", new Date(closesAt).toISOString());
    expect(otherChapter).not.toHaveTextContent("Legacy close date");
    const ownChapter = within(takePart).getByRole("button", { name: /Schedule survey/u });
    expect(within(ownChapter).getByText(chapterClock)).toHaveAttribute("datetime", new Date(closesAt).toISOString());
    expect(within(takePart).getByRole("button", { name: /Ballot open/u })).toHaveAccessibleDescription(expect.stringContaining(chapterClock));
    expect(within(takePart).getByRole("button", { name: /Ballot untimed/u })).not.toHaveAccessibleDescription();
  });

  it.each([
    ["one", "8:17 PM MST", "Jan 4, 2026, 11:30 PM MST"],
    ["two", "9:02 AM GMT+5:45", "Jan 5, 2026, 12:15 PM GMT+5:45"],
  ])("only applies the worker's unit clock when its campaign is selected (%s)", (selectedChapterId, nowLabel, localDeadline) => {
    const now = "2026-01-05T03:17:43Z";
    const closesAt = "2026-01-05T06:30:00Z";
    const zones = normalizeGroupTimeZones({
      released: true,
      organization: { timeZone: "America/New_York" },
      chapters: [
        { chapterId: "one", timeZone: "America/Los_Angeles" },
        { chapterId: "two", timeZone: "Asia/Kathmandu" },
      ],
      memberClock: { chapterId: "one", timeZone: "America/Denver" },
    });
    vi.setSystemTime(new Date(now));
    open(snapshot({ planItems: [ballot("open", { closesAt, chapterId: "one" })] }), { fern: true, selectedChapterId }, {}, "en", zones);
    expect(within(screen.getByRole("region", { name: "Now" })).getByText(nowLabel)).toHaveAttribute("datetime", new Date(now).toISOString());
    const takePart = screen.getByRole("region", { name: `${catalogue.en["altShell.takePartLead"]} ${catalogue.en["altShell.takePartAccent"]}` });
    expect(within(takePart).getByRole("button", { name: /Ballot open/u })).toHaveAccessibleDescription(
      `${localDeadline} · Jan 4, 2026, 10:30 PM PST`,
    );
  });

  it("shows the unread workload reminder in the reader's language", () => {
    const reminder = {
      id: "reminder", kind: "workload", workload_event: "reminder", title: "Recordatorio de carga de trabajo",
      body: "Programaste este recordatorio para registrar tu carga de trabajo. Abre Registro de carga para añadir una entrada.",
    };
    open(snapshot({ notifications: [reminder] }));
    expect(screen.getByText("You scheduled this reminder to log your workload. Open Workplace log to add an entry.")).toBeVisible();
    expect(screen.queryByText(reminder.body)).not.toBeInTheDocument();
  });

  it.each([
    ["en", "Latest update", "Dec 31, 2026, 6:30 PM EST"],
    ["es", "Última novedad", "31 dic 2026, 6:30 p. m. EST"],
  ])("labels the latest announcement's group time in %s", (lang, label, stamp) => {
    vi.setSystemTime(new Date("2027-01-01T00:15:00Z"));
    const broadcast = { id: "b1", sender: "Campaign office", title: "Winter update", publishedAt: "2026-12-31T23:30:45Z" };
    const onOpenBroadcast = vi.fn();
    open(snapshot({ broadcasts: [broadcast] }), { onOpenBroadcast }, {}, lang);
    const tile = screen.getByRole("button", { name: new RegExp(`^${label}: Winter update,`) });
    expect.soft(tile).toHaveTextContent(stamp);
    expect(tile).toHaveAccessibleDescription(`Campaign office · ${stamp}`);
    fireEvent.click(tile);
    expect(onOpenBroadcast).toHaveBeenCalledWith(broadcast);
  });

  it.each(["en", "es"])("skips an ended event in the campaign-card next preview (%s)", (lang) => {
    const events = [
      { id: "finished", chapterId: "one", title: "Finished briefing", startsAt: "2026-10-16T14:00:00Z", endsAt: "2026-10-16T15:00:00Z", timingStatus: "ended" },
      { id: "upcoming", chapterId: "one", title: "Later meeting", startsAt: "2026-10-16T18:00:00Z" },
    ];
    open(snapshot({ events }), {}, {}, lang);
    const preview = document.querySelector(".ug-ch-card .ug-ch-note");
    expect(preview).toHaveTextContent("Later meeting");
    expect(preview).not.toHaveTextContent("Finished briefing");
    expect(screen.queryByRole("heading", { name: "Finished briefing" })).toBeNull();
  });

  it.each([
    ["en", "nothing scheduled", "Nothing is scheduled yet."],
    ["es", "nada programado", "Aún no hay nada programado."],
  ])("uses the existing no-meeting copy when the only campaign event has ended (%s)", (lang, heading, line) => {
    const events = [
      { id: "finished", chapterId: "one", title: "Finished briefing", startsAt: "2026-10-16T14:00:00Z", endsAt: "2026-10-16T15:00:00Z" },
    ];
    open(snapshot({ events }), {}, {}, lang);
    const preview = document.querySelector(".ug-ch-card .ug-ch-note");
    expect(preview.querySelector("b")).toHaveTextContent(heading);
    expect(preview).toHaveTextContent(line);
    expect(preview).not.toHaveTextContent("Finished briefing");
  });

  it.each([
    ["en", "2026-10-16T17:00:00Z", "Under way", "Today"],
    ["es", "2026-10-16T17:00:00Z", "En curso", "Hoy"],
    ["en", "2026-10-16T15:00:00Z", "Ended", "Today"],
    ["es", "2026-10-16T15:00:00Z", "Finalizada", "Hoy"],
    ["en", null, "Started", "Today"],
    ["es", null, "Iniciada", "Hoy"],
  ])("names the meeting and its status in the compact Now row (%s, %s)", (lang, endsAt, status, today) => {
    const events = [
      { id: "briefing", chapterId: "one", title: "Shift briefing", startsAt: "2026-10-16T14:00:00Z", endsAt },
      { id: "later", chapterId: "one", title: "Later meeting", startsAt: "2026-10-16T18:00:00Z" },
    ];
    open(snapshot({ events }), {}, {}, lang);
    const row = screen.getByRole("button", { name: /^Chapter One:/ });
    expect(row.querySelector(".ug-val b")).toHaveTextContent(today);
    expect(row.querySelector(".ug-val span").textContent).toBe(`Shift briefing · ${status}`);
    expect(row).toHaveAccessibleName(`Chapter One: Shift briefing, ${status}`);
  });

  it.each(["en", "es"])("keeps the exact compact Now lines when there is no timing label (%s)", (lang) => {
    const localNow = new Date(2026, 9, 16, 16);
    vi.setSystemTime(localNow);
    const startAt = (day, hour) => new Date(2026, 9, day, hour).toISOString();
    const title = "Chapter schedule";
    const english = lang === "en";
    const next = english ? "Next meeting" : "Próxima reunión";
    const today = english ? "Today" : "Hoy";
    const nothing = english ? "nothing scheduled" : "nada programado";
    const cases = [
      [null, "—", nothing, nothing],
      [{ startsAt: startAt(16, 18) }, today, title, `${next} ${english ? "in 2 hours" : "en 2 horas"}`],
      [{ startsAt: startAt(17, 16) }, "1", english ? "day" : "día", `${next} ${english ? "Tomorrow" : "Mañana"}`],
      [{ startsAt: startAt(19, 16) }, "3", english ? "days" : "días", `${next} ${english ? "in 3 days" : "en 3 días"}`],
      [{ startsAt: localNow.toISOString() }, today, title, `${next} ${english ? "just now" : "ahora mismo"}`],
      [{ startsAt: startAt(16, 14), timingStatus: null }, today, title, `${next} ${english ? "2 hours ago" : "hace 2 horas"}`],
      [{ eventDate: "2026-10-16" }, today, title, `${next} ${english ? "4 hours ago" : "hace 4 horas"}`],
    ];
    for (const [event, big, small, spoken] of cases) {
      const events = event ? [{ id: "schedule", chapterId: "one", title, ...event }] : [];
      const { unmount } = open(snapshot({ events }), {}, {}, lang);
      const row = screen.getByRole("button", { name: /^Chapter One:/ });
      const other = screen.getByRole("button", { name: /^Chapter Two:/ });
      expect(row.querySelector(".ug-val b").textContent).toBe(big);
      expect(row.querySelector(".ug-val span").textContent).toBe(small);
      expect(row).toHaveAccessibleName(`Chapter One: ${spoken}`);
      expect(other).toHaveAccessibleName(english ? "Chapter Two: Open the campaign to see its meetings" : "Chapter Two: Abre la campaña para ver sus reuniones");
      unmount();
    }
  });

  it.each([
    ["en", "2 hours ago", "in 2 hours"],
    ["es", "hace 2 horas", "en 2 horas"],
  ])("keeps relative timing for Coming up cards and leaves ended meetings out (%s)", (lang, ago, ahead) => {
    const startsAt = "2026-10-16T14:00:00Z";
    const events = [
      { id: "relief", title: "Relief meeting", startsAt, endsAt: "2026-10-16T15:00:00Z", timingStatus: "ended" },
      { id: "briefing", title: "Shift briefing", startsAt, endsAt: "2026-10-16T17:00:00Z" },
      { id: "handover", title: "Handover meeting", startsAt },
      { id: "future", title: "Future meeting", startsAt: "2026-10-16T18:00:00Z" },
      { id: "deadline", title: "Calendar deadline", eventDate: "2026-10-16" },
    ];
    open(snapshot({ events }), {}, {}, lang);
    const meta = (title) => screen.getByRole("heading", { name: title }).closest(".ug-ev").querySelector(".ug-ev-meta");
    expect(screen.queryByRole("heading", { name: "Relief meeting" })).toBeNull();
    expect(meta("Shift briefing").querySelector("b")).toHaveTextContent(ago);
    expect(meta("Handover meeting").querySelector("b")).toHaveTextContent(ago);
    expect(meta("Future meeting").querySelector("b")).toHaveTextContent(ahead);
    expect(meta("Calendar deadline").querySelector("b")).toBeVisible();
  });

  it.each([
    ["en", "Under way", "Started"],
    ["es", "En curso", "Iniciada"],
  ])("labels started meetings in campaign-card previews (%s)", (lang, underWay, started) => {
    const startsAt = "2026-10-16T14:00:00Z";
    const events = [
      { id: "one-briefing", chapterId: "one", title: "Shift briefing", startsAt, endsAt: "2026-10-16T17:00:00Z", timingStatus: "underWay" },
      { id: "two-handover", chapterId: "two", title: "Handover meeting", isPublicAcrossAgencies: true, startsAt },
    ];
    open(snapshot({ events }), {}, {}, lang);
    const chapterCards = within(document.querySelector(".ug-ch-grid"));
    const preview = (title) => chapterCards.getByText(new RegExp(`^${title} ·`)).closest(".ug-ch-note");
    expect(preview("Shift briefing")).toHaveTextContent(`· ${underWay}`);
    expect(preview("Handover meeting")).toHaveTextContent(`· ${started}`);
  });

  it.each([
    ["en", "Under way", "Started"],
    ["es", "En curso", "Iniciada"],
  ])("labels started meetings in alternate Home Coming up (%s)", (lang, underWay, started) => {
    const startsAt = "2026-10-16T14:00:00Z";
    const events = [
      { id: "briefing", title: "Shift briefing", startsAt, endsAt: "2026-10-16T17:00:00Z", timingStatus: "underWay" },
      { id: "relief", title: "Relief meeting", startsAt, endsAt: "2026-10-16T15:00:00Z" },
      { id: "handover", title: "Handover meeting", startsAt },
      { id: "deadline", title: "Calendar deadline", eventDate: "2026-10-16", timingStatus: "started" },
      { id: "cancelled", title: "Cancelled briefing", startsAt, cancelledAt: startsAt },
    ];
    open(snapshot({ events }), {}, {}, lang);
    const card = (title) => screen.getByRole("heading", { name: title }).closest(".ug-ev");
    expect(card("Shift briefing")).toHaveTextContent(`· ${underWay}`);
    expect(screen.queryByRole("heading", { name: "Relief meeting" })).toBeNull();
    expect(card("Handover meeting")).toHaveTextContent(`· ${started}`);
    expect(card("Calendar deadline")).not.toHaveTextContent(started);
    expect(screen.queryByRole("heading", { name: "Cancelled briefing" })).toBeNull();
  });

  it("opens Past votes from the calendar, timeline and record strip for a closed ballot", () => {
    const onNavigate = vi.fn(), onPlanAction = vi.fn();
    const closed = ballot("Closed fixture", { closed: true, closesAt: NOW.toISOString() });
    const openBallot = ballot("Open fixture", { closesAt: "2026-10-17T12:00:00-04:00" });
    open(snapshot({ planItems: [closed, openBallot] }), { onNavigate, onPlanAction });
    for (const surface of [".ug-day-panel", ".ug-tl", ".ug-marquee"]) {
      fireEvent.click(within(document.querySelector(surface)).getByRole("button", { name: /Closed fixture/ }));
    }
    expect(onNavigate.mock.calls.map(([view, path]) => [view, path])).toEqual([
      ["voting", "/m/voting/past"], ["voting", "/m/voting/past"], ["voting", "/m/voting/past"],
    ]);
    expect(onPlanAction).not.toHaveBeenCalled();
    fireEvent.click(within(document.querySelector(".ug-marquee")).getByRole("button", { name: /Open fixture/ }));
    expect(onPlanAction).toHaveBeenCalledExactlyOnceWith(openBallot);
    expect(onNavigate).toHaveBeenCalledTimes(3);
  });

  it.each([
    ["en", "Calendar", "No dated meetings to download"],
    ["es", "Calendario", "No hay reuniones con fecha para descargar"],
  ])("explains the unavailable Calendar download in %s", (lang, calendar, reason) => {
    const { container } = open(snapshot({ events: [{ id: "undated", title: "Undated fixture" }] }), {}, {}, lang);
    expect(screen.getByText(reason, { selector: ".ug-chan span" }).closest(".ug-chan")).toHaveTextContent(calendar);
    const status = within(container.querySelector(".ug-channels")).getByRole("status");
    expect(status).not.toHaveAccessibleName();
    expect(status.textContent).toBe(reason);
    expect(screen.queryByRole("button", { name: new RegExp(`^${calendar}.*${lang === "en" ? "Download" : "Descargar"}`) })).not.toBeInTheDocument();
    expect(screen.getByText("Undated fixture")).toBeInTheDocument();
  });

  it("updates the same Calendar status region as dated events disappear and return", () => {
    const scheduled = snapshot({ events: [{ id: "scheduled", title: "Dated fixture", startsAt: "2026-10-17T12:00:00-04:00" }] });
    const page = (data) => <LanguageProvider lang="en"><AltNowPage data={data} /></LanguageProvider>;
    const view = render(page(scheduled));
    const calendarStatus = () => within(view.container.querySelector(".ug-channels")).getByRole("status");
    const status = calendarStatus();
    expect(status).toBeEmptyDOMElement();
    expect(screen.getByRole("button", { name: /^Calendar.*Download/ })).toBeEnabled();

    view.rerender(page(snapshot()));
    expect(calendarStatus()).toBe(status);
    expect(status.textContent).toBe("No dated meetings to download");

    view.rerender(page(scheduled));
    expect(calendarStatus()).toBe(status);
    expect(status).toBeEmptyDOMElement();
  });

  it("uses actual future instants and does not copy a campaign's event onto other campaigns", () => {
    open(snapshot({ events: [
      { id: "stale", chapterId: "one", title: "Expired meeting", startsAt: "2026-09-06T14:00:00-04:00", isPast: false },
      { id: "next", chapterId: "one", title: "Next meeting", startsAt: "2026-10-25T14:00:00-04:00" },
      { id: "legacy", title: "Unscoped meeting", startsAt: "2026-10-20T14:00:00-04:00" },
    ] }));
    const panel = document.querySelector(".ug-now-list");
    expect(panel).not.toHaveTextContent("Today");
    expect(within(panel).getByRole("button", { name: /^Chapter Two:/ })).toHaveTextContent("—");
    expect(document.querySelector(".ug-band-grey")).not.toHaveTextContent("Expired meeting");
  });

  it("gives every ballot a direct action, including receipts beyond the card cap", () => {
    const planItems = Array.from({ length: 9 }, (_, n) => ballot(String(n)));
    planItems.push(ballot("receipt", { receiptCode: "R-9" }));
    const onPlanAction = vi.fn();
    open(snapshot({ planItems }), { onPlanAction, onNavigate: vi.fn() });
    fireEvent.click(screen.getByRole("button", { name: "Vote: Ballot 8", exact: true }));
    expect(onPlanAction).toHaveBeenLastCalledWith(planItems[8]);
    fireEvent.click(screen.getByRole("button", { name: "Voted: Ballot receipt", exact: true }));
    expect(onPlanAction).toHaveBeenLastCalledWith(planItems[9]);
    fireEvent.click(screen.getByRole("button", { name: "Cast vote", exact: true }));
    expect(onPlanAction).toHaveBeenLastCalledWith(planItems[0]);
    fireEvent.click(screen.getByRole("button", { name: "Read summary", exact: true }));
    expect(onPlanAction).toHaveBeenLastCalledWith(planItems[0]);
  });

  it.each(["en", "es"])("shows a voted receipt without the stale Cast vote label (%s)", (lang) => {
    const copy = catalogue[lang];
    const voted = ballot("voted", { action: copy["today.castVote"], receiptCode: "SG-FIXTURE" });
    const available = ballot("available");
    const onPlanAction = vi.fn();
    open(snapshot({ planItems: [voted, available] }), { onPlanAction }, {}, lang);
    const row = screen.getByRole("button", { name: `${copy["data.voted"]}: ${voted.title}` });
    expect(row).not.toHaveTextContent(voted.action);
    fireEvent.click(row);
    expect(onPlanAction).toHaveBeenLastCalledWith(voted);
    fireEvent.click(screen.getByRole("button", { name: copy["today.castVote"], exact: true }));
    expect(onPlanAction).toHaveBeenLastCalledWith(available);
  });

  it.each(["en", "es"])("keeps the closed ballot receipt card, leaves the ballot out of the action list and links to Past votes (%s)", (lang) => {
    const copy = catalogue[lang];
    const closed = ballot("closed", { action: copy["data.closed"], closed: true, receiptCode: "SG-CLOSED", closesAt: NOW.toISOString() });
    const available = ballot("available");
    const onNavigate = vi.fn();
    open(snapshot({ planItems: [closed, available] }), { onNavigate }, {}, lang);
    const section = screen.getByRole("region", { name: `${copy["altShell.takePartLead"]} ${copy["altShell.takePartAccent"]}` });
    const actions = within(section).getByRole("group", { name: copy["altShell.ballotList"] });
    expect(within(actions).getByText(available.title)).toBeVisible();
    expect(actions).not.toHaveTextContent(closed.title);
    const receiptCard = within(section).getByRole("heading", { name: closed.title }).parentElement;
    expect(within(receiptCard).getByText(copy["altShell.receipt"].replace("{code}", closed.receiptCode))).toBeVisible();
    expect(within(receiptCard).getByRole("link", { name: copy["altShell.verify"] })).toHaveAttribute("href", "/verify");
    fireEvent.click(within(section).getByRole("button", { name: copy["voting.pastTitle"] }));
    expect(onNavigate).toHaveBeenLastCalledWith("voting", "/m/voting/past", "");
  });

  it.each([
    ["en", "Take part", "This activity is closed."],
    ["es", "Toma parte", "Esta actividad está cerrada."],
  ])("explains a closed Take part card in %s", (lang, section, reason) => {
    const closed = { id: "closed-form", kind: "form", title: "Shift preference form", closed: true };
    const available = { id: "open-form", kind: "form", title: "Training interest form", closed: false };
    const onPlanAction = vi.fn();
    open(snapshot({ planItems: [closed, available] }), { onPlanAction }, {}, lang);

    const cards = within(screen.getByRole("region", { name: section }));
    const blocked = cards.getByRole("button", { name: /Shift preference form/u });
    expect(blocked).toBeDisabled();
    expect(within(blocked).getByText(reason)).toBeVisible();
    expect(blocked).toHaveAccessibleDescription(reason);
    fireEvent.click(blocked);
    expect(onPlanAction).not.toHaveBeenCalled();

    const enabled = cards.getByRole("button", { name: /Training interest form/u });
    expect(enabled).not.toHaveAccessibleDescription();
    fireEvent.click(enabled);
    expect(onPlanAction).toHaveBeenCalledWith(available);
  });

  it("omits closed pulses after Take part expands and can still open a live pulse", () => {
    const active = { id: "active", kind: "pulse", title: "Open consultation", action: "Answer" };
    const answered = { id: "answered", kind: "pulse", title: "Answered open consultation", closed: false, selectedOption: "fixture" };
    const tasks = Array.from({ length: 6 }, (_, index) => ({ id: `task-${index}`, kind: "task", title: `Open task ${index}` }));
    const finished = [
      { id: "old", kind: "pulse", title: "Old consultation", closed: true, selectedOption: "fixture" },
      { id: "recent", kind: "pulse", title: "Recent consultation", closed: true },
    ];
    const onPlanAction = vi.fn();
    open(snapshot({ planItems: [active, ...tasks, answered, ...finished] }), { onPlanAction });
    const section = within(screen.getByRole("region", { name: "Take part" }));
    fireEvent.click(section.getByRole("button", { name: /^Show all/ }));
    for (const item of finished) expect(section.queryByText(item.title)).not.toBeInTheDocument();
    const answeredCard = section.getByRole("button", { name: /Answered open consultation/ });
    expect(answeredCard).toBeEnabled();
    expect(answeredCard).toHaveTextContent("Your answer is in");
    fireEvent.click(section.getByRole("button", { name: /Open consultation/ }));
    expect(onPlanAction).toHaveBeenCalledExactlyOnceWith(active);
  });

  it("opens the selected event and keeps attendance and named briefing history", () => {
    const event = { id: "upcoming", chapterId: "one", title: "Next meeting", startsAt: "2026-10-25T14:00:00-04:00" };
    const held = { id: "attended", title: "Summer meeting", startsAt: "2026-07-30T14:00:00-04:00", isPast: true, checkedIn: true };
    const broadcast = { id: "briefing", title: "Member briefing 1", publishedAt: "2026-10-01T12:00:00-04:00" };
    const onOpenEvents = vi.fn(), onOpenBroadcast = vi.fn();
    open(snapshot({ events: [event, held], broadcasts: [broadcast] }), { onOpenEvents, onOpenBroadcast });
    const openEvent = screen.getByRole("button", { name: "Open meeting: Next meeting" });
    // The visible words are inside the accessible name (label in name).
    expect(openEvent).toHaveTextContent(/^Open meeting$/);
    fireEvent.click(openEvent);
    expect(onOpenEvents).toHaveBeenLastCalledWith(event);
    expect(screen.getByRole("button", { name: /Summer meeting.*Attended/ })).toBeEnabled();
    fireEvent.click(within(screen.getByRole("region", { name: "Campaign activity" })).getByRole("button", { name: /Member briefing 1/ }));
    expect(onOpenBroadcast).toHaveBeenLastCalledWith(broadcast);
  });

  it.each(["en", "es"])("shows the reader and host clocks in past event history (%s)", (lang) => {
    const zones = normalizeGroupTimeZones({ released: true, organization: { timeZone: "America/New_York" },
      chapters: [{ chapterId: "one", timeZone: "America/Denver" }, { chapterId: "two", timeZone: "Asia/Kathmandu" }] });
    const meeting = { id: "held", title: "Archived meeting", chapterId: "two", isPublicAcrossAgencies: true,
      startsAt: "2025-11-19T06:30:00Z", isPast: true, checkedIn: true };
    const deadline = { id: "day", title: "Archived deadline", chapterId: "one", eventDate: "2025-11-19", eventKind: "deadline", isPast: true };
    const onOpenEvents = vi.fn();
    open(snapshot({ events: [meeting, deadline] }), { onOpenEvents }, {}, lang, zones);
    const history = within(screen.getByRole("region", { name: catalogue[lang]["today.feedTitle"] }));
    const row = history.getByRole("button", { name: /Archived meeting/u });
    expect(row).toHaveTextContent(/2025.*11:30.*MST.*2025.*12:15.*GMT\+5:45/u);
    const day = history.getByRole("button", { name: /Archived deadline/u });
    expect(day).toHaveTextContent(lang === "es" ? /19 nov 2025/u : /Nov 19, 2025/u);
    expect(day).not.toHaveTextContent(/MST|PST|EST|GMT/u);
    fireEvent.click(row);
    expect(onOpenEvents).toHaveBeenCalledExactlyOnceWith(meeting);
  });

  it("names the contact, greets the worker, shows actual stats and opens the existing directory", () => {
    const steward = { id: "s1", name: "Sam Steward", contact: { email: "sam@example.org" } };
    const onContactSteward = vi.fn(), openMenu = vi.fn();
    open(snapshot({ chapterStewards: [steward] }), { onContactSteward }, { openMenu });
    expect(screen.getByText(/Alex Member/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Contact Sam Steward", exact: true }));
    expect(onContactSteward).toHaveBeenCalledWith(steward);
    expect(screen.getByRole("link", { name: "Email Sam Steward" })).toHaveAttribute("href", "mailto:sam@example.org");
    expect(screen.getByText("Actions YTD")).toBeInTheDocument();
    expect(screen.getByText("Goal actions · last 7 days")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "All features", exact: true }));
    expect(openMenu).toHaveBeenCalledOnce();
  });

  it("omits closed action rows and hides contacts and case previews for a restricted session", () => {
    const onPlanAction = vi.fn();
    open(snapshot({ planItems: [ballot("closed", { closed: true })], chapterStewards: [{ id: "s1", name: "Secret Steward" }], cases: [{ id: "c", status: "active", title: "Private issue" }] }), { sessionRestricted: true, onPlanAction });
    expect(screen.queryByRole("button", { name: "Vote: Ballot closed", exact: true })).not.toBeInTheDocument();
    expect(screen.queryByText("Secret Steward")).toBeNull();
    expect(screen.queryByText("Private issue")).toBeNull();
  });

  it("keeps today's date-only item and a meeting still running on the calendar, as eventIsPast does", () => {
    vi.setSystemTime(new Date("2026-10-16T15:00:00-04:00"));
    open(snapshot({ events: [
      { id: "deadline", chapterId: "one", title: "Dues deadline", eventKind: "deadline", eventDate: "2026-10-16", startsAt: null },
      { id: "huddle", chapterId: "one", title: "Lunch huddle", startsAt: "2026-10-16T14:00:00-04:00", endsAt: "2026-10-16T16:00:00-04:00" },
    ] }), { onOpenEvents: vi.fn() });
    expect(screen.getByRole("button", { name: /^Open meeting: Dues deadline/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^Open meeting: Lunch huddle/ })).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Campaign activity" })).toBeNull();
  });

  it("prints a second open ballot receipt that the card does not show on its row", () => {
    open(snapshot({ planItems: [ballot("first", { receiptCode: "R-1" }), ballot("held", { receiptCode: "K7TQ2MRX" })] }), { onPlanAction: vi.fn() });
    const row = screen.getByRole("button", { name: "Voted: Ballot held", exact: true });
    expect(row).toBeEnabled();
    expect(row).toHaveTextContent("Receipt K7TQ2MRX");
    expect(screen.getAllByText("Receipt R-1")).toHaveLength(1);
  });

  // BUG-UG-HOME-FIND-MY-STEWARD-CARD-NAMES-PAUSED-STEWARD-20261103 (#6971).
  it("names no steward when nobody could receive a steward message, and sends Talk to steward to Messages", () => {
    const onContactSteward = vi.fn(), onOpenMessages = vi.fn();
    open(snapshot({ chapterStewards: [{ id: "s1", name: "Sam Steward", contact: { email: "sam@example.org" } }] }), { stewardMessageAvailable: false, onContactSteward, onOpenMessages });
    expect(screen.queryByText("Sam Steward")).toBeNull();
    expect(screen.queryByRole("link", { name: "Email Sam Steward" })).toBeNull();
    expect(screen.getByText("No committee member in your campaign can receive messages right now. To reach someone now, contact your campaign's officers, such as the campaign chair or Admin.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Talk to your committee member" }));
    expect(onContactSteward).not.toHaveBeenCalled();
    expect(onOpenMessages).toHaveBeenCalledOnce();
  });

  it("labels the steward phone link with the visible words its name carries", () => {
    open(snapshot({ chapterStewards: [{ id: "s1", name: "Sam Steward", contact: { phone: "+15035550100" } }] }));
    const call = screen.getByRole("link", { name: "Call Sam Steward" });
    expect(call).toHaveAttribute("href", "tel:+15035550100");
    expect(call).toHaveTextContent(/^Call$/);
  });

  it("retains plan filters and offers every upcoming event beyond the initial six", () => {
    const events = Array.from({ length: 8 }, (_, n) => ({ id: `event-${n}`, title: `Meeting ${n}`, startsAt: `2026-10-${20 + n}T14:00:00-04:00` }));
    open(snapshot({ events, planItems: [ballot("one"), { id: "lesson", kind: "lesson", title: "Read rights" }] }), { onOpenEvents: vi.fn() });
    expect(screen.getAllByRole("button", { name: /^Open meeting:/ })).toHaveLength(6);
    fireEvent.click(screen.getByRole("button", { name: "Show all 8" }));
    expect(screen.getAllByRole("button", { name: /^Open meeting:/ })).toHaveLength(8);
    fireEvent.click(screen.getByRole("button", { name: "Lesson 1", exact: true }));
    expect(screen.queryByRole("button", { name: "Vote: Ballot one", exact: true })).toBeNull();
  });

  it.each([
    ["en", null, "There’s no campaign yet. Create a campaign before assigning a committee member."],
    ["es", "one", "Todavía no se ha asignado a nadie como miembro del comité. En Admin, abre Roles, unidades y comités para asignar a alguien."],
  ])("gives an admin the right empty-roster guidance (%s, chapter %s)", (lang, chapterId, guidance) => {
    const data = snapshot({ roles: ["admin"], chapterStewards: [] });
    data.member.chapterId = chapterId;
    open(data, chapterId ? {} : { chapters: [], selectedChapterId: null }, {}, lang);
    expect(screen.getByText(guidance)).toBeInTheDocument();
  });
});

// REQ-UG-MEMBER-REFERRAL-ATTRIBUTION-20261110 (#8152):
// the alternate Home shows the members-recruited count only when the server
// returned it, as classic Home does.
describe("alternate Now members recruited", () => {
  it("shows the backed recruited count beside actions this year", () => {
    open(snapshot({ rewards: { totalPoints: 1200, tierNumber: 2, tierName: "Builder", actionsYtd: 42, recruitedYtd: 4 } }));
    const stats = document.querySelector(".ug-now-stats");
    const row = within(stats).getByText("Recruited YTD").closest("div");
    expect(row).toHaveTextContent("Recruited YTD4");
  });

  it("shows no recruited count without a server value", () => {
    open(snapshot());
    expect(screen.queryByText("Recruited YTD")).toBeNull();
  });
});
