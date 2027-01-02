import { readFileSync } from "node:fs";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ConnectedRecordActions } from "../src/features/connectedWorkflows/ConnectedRecordActions.jsx";
import { EventsView } from "../src/views/EventsView.jsx";
import { pageKpis } from "../src/alt/AltPageKpis.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { GroupTimeZonesProvider, normalizeGroupTimeZones } from "../src/lib/groupTimeZones.js";
import { expectHeldWriteFocus, expectOneWriteFromOneTick } from "./helpers/busyWriteFocus.js";

// A SpokenMessage that says something now (#17086).
const SPOKEN = (_text, node) => node.matches('[aria-live="polite"][aria-atomic="true"]:not(:empty)');

const data = {
  member: { initials: "PR" },
  events: [
    { id: "evt-1", title: "Chapter meeting", startsAt: "2026-07-30T18:00:00Z", dateLabel: "Thu, Jul 30", timeLabel: "6:00 PM", location: "Boston office hall", summary: "Bargaining update.", chapterName: "Harborview Care United", isPublic: false, isPublicAcrossAgencies: false, rsvpStatus: null, checkedIn: false, checkInOffered: true },
    { id: "evt-2", title: "Caseload rally", startsAt: "2026-08-11T16:00:00Z", dateLabel: "Tue, Aug 11", timeLabel: "12:00 PM", location: "State House", summary: "Bring your shirt.", chapterName: "Harborview Care United", isPublic: true, isPublicAcrossAgencies: true, rsvpStatus: "going", checkedIn: false, checkInOffered: true },
  ],
  // Deliberately NON-seed point values (the live tables pay 40/50): the button
  // labels below pin +45/+55, so a hardcoded figure sneaking back into the
  // copy fails here instead of passing by coincidence.
  rewardsCatalog: {
    rules: [
      { actionKind: "rsvp", label: "RSVP to a meeting", points: 45, weeklyCap: null },
      { actionKind: "checkin", label: "Check in at an meeting", points: 55, weeklyCap: null },
    ],
  },
};

// #12882: the meeting in
// the Next up card has no list row. A test of a meeting's own list row puts
// this earlier, day-long meeting (no check-in) in Next up, so "Chapter
// meeting" keeps its row.
const opener = { ...data.events[0], id: "evt-0", title: "Stewards' huddle", startsAt: "2026-07-29T12:00:00Z", endsAt: "2026-07-31T02:00:00Z", dateLabel: "Wed, Jul 29", timeLabel: "8:00 AM", summary: "", checkInOffered: false };
const withOpener = (events) => [opener, ...events];

// One hour before "Chapter meeting" starts: inside the 2-hours-before to
// 4-hours-after window in which the server issues and accepts check-in codes.
const IN_CHECKIN_WINDOW = new Date("2026-07-30T17:00:00Z");
const readInactiveCalendarFeed = async () => false;

describe("events view", () => {
  it.each([true, false])("draws the package sign-in icon when check-in is offered: %s", (checkInOffered) => {
    const { container } = render(<LanguageProvider lang="en"><EventsView
      data={{ ...data, events: [{ ...data.events[0], checkInOffered }] }} onCheckin={vi.fn()}
    /></LanguageProvider>);
    const tile = container.querySelector(".mevents-icontile--checkin");
    expect(tile).not.toBeNull();
    expect(tile).toHaveAttribute("aria-hidden", "true");
    expect(tile.querySelector('[data-rail-icon="signin"]')).not.toBeNull();
    expect(tile.textContent).toBe("");
  });
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"], now: IN_CHECKIN_WINDOW });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it.each([
    ["en", /Aug 31.+10:30.*PDT/, /8:30.*PDT/],
    ["es", /31 ago.+10:30.*PDT/, /8:30.*PDT/],
  ])("shows the chapter’s date, clock and early check-in time in %s", (lang, starts, opens) => {
    const zones = normalizeGroupTimeZones({
      released: true,
      organization: { timeZone: "Europe/Berlin" },
      chapters: [{ chapterId: "west", timeZone: "America/Los_Angeles" }],
    });
    const event = {
      ...data.events[0], chapterId: "west", title: "West chapter meeting",
      startsAt: "2026-09-01T05:30:00Z", endsAt: "2026-09-01T06:00:00Z",
    };
    const { container } = render(<LanguageProvider lang={lang}><GroupTimeZonesProvider value={{ zones }}>
      <EventsView data={{ ...data, events: [event, { ...event, id: "west-later", title: "West chapter follow-up" }] }} onRequestCheckinCode={vi.fn()} />
    </GroupTimeZonesProvider></LanguageProvider>);
    expect(container.querySelector(".mevents-hero__when")).toHaveTextContent(starts);
    expect(container.querySelector(".mevents-date__day")).toHaveTextContent(/^31$/);
    expect(screen.getAllByText(opens).length).toBeGreaterThan(0);
  });

  it.each([
    ["en", "Past meetings and attendance", "Actions", "Remind me…", "Open discussion"],
    ["es", "Reuniones anteriores y asistencia", "Acciones", "Recordarme…", "Abrir conversación"],
  ])("shows the past event year and limits reminders to current events in %s", async (lang, history, actions, remind, discussion) => {
    const past = { ...data.events[0], id: "past", title: "Chapter briefing", startsAt: "2025-12-30T22:00:00Z", endsAt: "2025-12-30T23:00:00Z", isPast: true };
    const upcoming = data.events[0];
    const api = { context: vi.fn(async () => ({ available: true, canRemind: true, discussionHref: "/m/events" })) };
    render(<LanguageProvider lang={lang}><EventsView data={{ ...data, events: [past, upcoming] }} renderConnectedActions={(event) => (
      <ConnectedRecordActions reference={{ kind: "event", id: event.id }} eventSchedule={event} api={api} />
    )} /></LanguageProvider>);

    fireEvent.click(screen.getByRole("button", { name: history }));
    const pastRow = within(screen.getByText(past.title).closest("article"));
    expect(pastRow.getByText(/2025/)).toBeInTheDocument();
    fireEvent.click(pastRow.getByRole("button", { name: actions }));
    expect(await pastRow.findByRole("button", { name: discussion })).toBeInTheDocument();
    expect(pastRow.queryByRole("button", { name: remind })).toBeNull();
    // The Next up meeting has no list row (#12882): its actions follow its card.
    const nextRow = within(document.querySelector(".mevents-nextup-extra"));
    fireEvent.click(nextRow.getByRole("button", { name: actions }));
    expect(await nextRow.findByRole("button", { name: remind })).toBeInTheDocument();
  });

  it('orders local days with dated items last and promotes only meetings', () => {
    const meeting = { ...data.events[0], id: 'late', title: 'Late Oct 12 meeting', startsAt: '2026-10-12T20:30:00', eventKind: 'meeting' };
    const deadline = { ...data.events[0], id: 'deadline', title: 'Oct 13 deadline', startsAt: null, eventKind: 'deadline', eventDate: '2026-10-13' };
    const sameDay = { ...deadline, id: 'same-day', title: 'Oct 12 deadline', eventDate: '2026-10-12' };
    render(<EventsView data={{ ...data, events: [deadline, sameDay, meeting] }} onRsvp={vi.fn()} onCheckIn={vi.fn()} />);
    expect(within(screen.getByRole('region', { name: 'Next meeting' })).getByRole('heading', { name: meeting.title })).toBeInTheDocument();
    const titles = Array.from(screen.getByRole('region', { name: 'Upcoming meetings' }).querySelectorAll('.mevents-row__title')).map((node) => node.textContent);
    // The promoted meeting is not repeated in the list (#12882).
    expect(titles).toEqual([sameDay.title, deadline.title]);
  });

  it.each([true, false])("hides code-free check-in even with window enforcement %s", (checkinWindowEnforced) => {
    const onCheckIn = vi.fn();
    const onRequestCheckinCode = vi.fn();
    render(<EventsView data={{ ...data, events: [{ ...data.events[0], checkInOffered: false }] }} onRsvp={vi.fn()} onCheckIn={onCheckIn} onRequestCheckinCode={onRequestCheckinCode} checkinWindowEnforced={checkinWindowEnforced} />);
    expect(screen.getAllByText("No check-in")).toHaveLength(1);
    expect(screen.queryByRole("button", { name: "Check in" })).toBeNull();
    expect(screen.queryByRole("button", { name: "My check-in code" })).toBeNull();
    expect(screen.getAllByRole("button", { name: "Add to calendar" }).length).toBeGreaterThan(0);
    expect(screen.getByRole("button", { name: "RSVP: Chapter meeting" })).toBeInTheDocument();
    expect(onCheckIn).not.toHaveBeenCalled();
    expect(onRequestCheckinCode).not.toHaveBeenCalled();
  });

  it("retires open forms and minted codes when check-in is removed", async () => {
    const onRequestCheckinCode = vi.fn().mockResolvedValue({ token: "ABC1234", expiresAt: new Date(Date.now() + 90000).toISOString(), ttlSeconds: 90 });
    const props = { onRsvp: vi.fn(), onCheckIn: vi.fn(), onRequestCheckinCode };
    const view = render(<EventsView data={data} {...props} />);
    fireEvent.click(screen.getByRole("button", { name: "Check in" }));
    expect(await screen.findByLabelText("Meeting check-in code")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "My check-in code" }));
    expect(await screen.findByText("ABC1234")).toBeInTheDocument();
    view.rerender(<EventsView data={{ ...data, events: [{ ...data.events[0], checkInOffered: false }] }} {...props} />);
    expect(screen.queryByLabelText("Meeting check-in code")).toBeNull();
    expect(screen.queryByText("ABC1234")).toBeNull();
    expect(screen.queryByRole("button", { name: "My check-in code" })).toBeNull();
    expect(onRequestCheckinCode).toHaveBeenCalledTimes(1);
  });

  // #12704: beside the calendar, which names its own month,
  // the header no longer names the next meeting's month as well.
  it("names the next meeting's month in the header only when no calendar is drawn", () => {
    const calendar = () => <div data-testid="calendar">December 2026</div>;
    const { container, rerender } = render(<LanguageProvider lang="en"><EventsView data={data} onRequestCheckinCode={vi.fn()} /></LanguageProvider>);
    expect(container.querySelector(".mevents-sub")).toHaveTextContent(/^July 2026 · Campaign meetings$/);
    rerender(<LanguageProvider lang="en"><EventsView data={data} onRequestCheckinCode={vi.fn()} renderCalendar={calendar} /></LanguageProvider>);
    expect(screen.getByTestId("calendar")).toBeInTheDocument();
    expect(container.querySelector(".mevents-sub")).toHaveTextContent(/^Campaign meetings$/);
  });

  it("renders the next-up hero and the event list", () => {
    render(<EventsView data={data} onRsvp={vi.fn()} onCheckIn={vi.fn()} />);
    expect(screen.getByRole("heading", { name: "Meetings" })).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "Upcoming meetings" })).toBeInTheDocument();
    // The soonest meeting is promoted to the NEXT UP hero and is not (#12882) repeated in the list.
    const hero = screen.getByRole("region", { name: "Next meeting" });
    expect(within(hero).getByText("NEXT UP")).toBeInTheDocument();
    expect(within(hero).getByRole("heading", { name: "Chapter meeting" })).toBeInTheDocument();
    expect(screen.getAllByText("Chapter meeting")).toHaveLength(1);
    expect(within(screen.getByRole("region", { name: "Upcoming meetings" })).queryByText("Chapter meeting")).toBeNull();
    expect(within(screen.getByRole("region", { name: "Upcoming meetings" })).getByText("Caseload rally")).toBeInTheDocument();
    // The RSVP'd event surfaces in the Your RSVPs card with its date.
    expect(screen.getByText("Your RSVPs")).toBeInTheDocument();
    expect(screen.getByText("Caseload rally · Tue, Aug 11")).toBeInTheDocument();
    expect(screen.getAllByText("Harborview Care United campaign").length).toBeGreaterThan(0);
    // Every meeting here belongs to its own campaign, whatever flag it carries.
    expect(screen.queryByText("Whole organization")).toBeNull();
  });

  // The list says where the next meeting went, in both languages.
  it.each([
    ["en", "Upcoming meetings", "The next meeting is shown above.", "The next meeting is shown in Next up."],
    ["es", "Próximas reuniones", "La próxima reunión se muestra arriba.", "La próxima reunión se muestra en Próximo."],
  ])("says under the list where the next meeting is (%s)", (lang, listName, note, beside) => {
    const { rerender } = render(<LanguageProvider lang={lang}><EventsView data={data} onRsvp={vi.fn()} onCheckIn={vi.fn()} /></LanguageProvider>);
    // Both sentences are in the page; the stylesheet shows the one true at the width (above below 900px, beside from 900px).
    expect(within(screen.getByRole("region", { name: listName })).getByText(note)).toHaveClass("mevents-list-note__above");
    expect(within(screen.getByRole("region", { name: listName })).getByText(beside)).toHaveClass("mevents-list-note__beside");
    // jsdom has no layout: the switch is pinned at the same 900px breakpoint as the .mevents-body grid.
    const css = readFileSync("src/views/eventsRowActions.css", "utf8");
    expect(css).toMatch(/\.mevents-list-note__beside \{ display: none; \}\n@media \(min-width: 900px\) \{\n {2}\.mevents-list-note__above \{ display: none; \}\n {2}\.mevents-list-note__beside \{ display: inline; \}/u);
    expect(readFileSync("src/styles.css", "utf8")).toMatch(/@media \(min-width: 900px\) \{[^}]*\}\n {2}\.mevents-body \{ display: grid;/u);
    // With no meeting in Next up there is nothing to point to.
    rerender(<LanguageProvider lang={lang}><EventsView data={{ ...data, events: [] }} onRsvp={vi.fn()} onCheckIn={vi.fn()} /></LanguageProvider>);
    expect(screen.queryByText(note)).toBeNull();
  });


  it.each([
    ["en", "Next meeting", "Each date has its own RSVP.", "RSVP"],
    ["es", "Próximas reuniones", "Cada fecha tiene su propia confirmación de asistencia.", "Confirmar"],
  ])("explains when an RSVP covers a single date of a series (%s)", async (lang, heroName, scope, rsvpLabel) => {
    const first = { ...data.events[0], eventKind: "meeting", seriesId: "chapter-meeting-series" };
    const second = { ...first, id: "evt-next-month", startsAt: "2026-08-30T18:00:00Z" };
    const cancelled = { ...first, id: "evt-cancelled-date", startsAt: "2026-09-30T18:00:00Z", cancelledAt: "2026-07-20T18:00:00Z" };
    const onRsvp = vi.fn().mockResolvedValue();
    render(<LanguageProvider lang={lang}><EventsView data={{ ...data, events: [first, second, cancelled, data.events[1]] }} onRsvp={onRsvp} onCheckIn={vi.fn()} /></LanguageProvider>);

    const row = (id) => within(document.querySelector(`[data-automation-source-id="${id}"]`));
    expect(within(screen.getByRole("region", { name: heroName })).getByText(scope)).toBeVisible();
    expect(row(first.id).getByText(scope)).toBeVisible();
    expect(row(second.id).getByText(scope)).toBeVisible();
    expect(row(cancelled.id).queryByText(scope)).not.toBeInTheDocument();
    expect(row(data.events[1].id).queryByText(scope)).not.toBeInTheDocument();

    fireEvent.click(row(second.id).getByRole("button", { name: `${rsvpLabel}: ${second.title}` }));
    await waitFor(() => expect(onRsvp).toHaveBeenCalledExactlyOnceWith(second.id, "going"));
  });

  it.each([
    ["en", "Your RSVPs", "Under way", "Ended", "Started"],
    ["es", "Tus confirmaciones", "En curso", "Finalizada", "Iniciada"],
  ])("labels the RSVP summary timing (%s)", (lang, summary, underWay, ended, started) => {
    const events = [
      { title: "Coverage briefing", timingStatus: "underWay" },
      { title: "Relief meeting", timingStatus: "ended" },
      { title: "Shift update", timingStatus: "started" },
      { title: "Calendar deadline", eventDate: "2026-07-30", timingStatus: "started" },
    ].map((event, index) => ({ ...data.events[0], id: `rsvp-${index}`, rsvpStatus: "going", ...event }));
    render(<LanguageProvider lang={lang}><EventsView data={{ ...data, events }} onRsvp={vi.fn()} onCheckIn={vi.fn()} /></LanguageProvider>);
    const rows = within(screen.getByText(summary).closest(".mevents-card")).getAllByRole("listitem");
    expect(rows).toHaveLength(4);
    for (const [row, status] of [[rows[0], underWay], [rows[1], ended], [rows[2], started]]) {
      expect(row).toHaveTextContent(`· ${status}`);
    }
    expect(rows[3]).toHaveTextContent("Calendar deadline");
    expect(rows[3]).not.toHaveTextContent(started);
  });


  it("uses the timing state from the read that grouped the meeting", () => {
    vi.setSystemTime(new Date("2026-11-26T00:29:00Z"));
    const event = { ...data.events[0], startsAt: "2026-11-25T22:30:00Z", endsAt: "2026-11-26T01:30:00Z", isPast: false, timingStatus: "underWay" };
    // A meeting in the same state takes Next up (#12882), so this one keeps its row.
    const first = { ...event, id: "evt-1a", title: "Chapter meeting, main room", startsAt: "2026-11-25T22:00:00Z" };
    const { rerender } = render(<EventsView data={{ ...data, events: [first, event] }} onRsvp={vi.fn()} onCheckIn={vi.fn()} />);
    const meta = () => screen.getByText(event.title).closest("article").querySelector(".mevents-row__meta");
    expect(meta()).toHaveTextContent("· Under way · Boston office hall");
    rerender(<EventsView data={{ ...data, events: [first, { ...event, timingStatus: null }] }} onRsvp={vi.fn()} onCheckIn={vi.fn()} />);
    expect(meta()).not.toHaveTextContent(/Under way|Ended|Started/);
  });

  it.each([
    ["en", "Upcoming meetings", "Recently ended meetings", "Ended", "Details — Chapter meeting", "Check in"],
    ["es", "Próximas reuniones", "Reuniones recién terminadas", "Finalizada", "Detalles — Chapter meeting", "Registrarse"],
  ])("moves a meeting out of Upcoming at its end without removing check-in (%s)", async (lang, upcoming, ended, status, details, checkin) => {
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"], now: new Date("2026-07-30T18:29:00Z") });
    const event = { ...data.events[0], endsAt: "2026-07-30T18:30:00Z", isPast: false, timingStatus: "underWay" };
    const snapshot = { ...data, events: [event, data.events[1]] };
    const { container } = render(<LanguageProvider lang={lang}><EventsView data={snapshot} onRsvp={vi.fn()} onCheckIn={vi.fn()} /></LanguageProvider>);
    expect(within(container.querySelector(".mevents-hero")).getByText(event.title)).toBeVisible();
    await act(async () => vi.advanceTimersByTime(60_000));
    const upcomingList = within(screen.getByRole("region", { name: upcoming }));
    expect(upcomingList.queryByText(event.title)).toBeNull();
    expect(container.querySelector(".mevents-hero")).not.toHaveTextContent(event.title);
    // The Next up meeting has no list row (#12882), so the list and the card together hold the upcoming count.
    expect(upcomingList.queryAllByRole("article").length + container.querySelectorAll(".mevents-hero").length)
      .toBe(pageKpis("events", snapshot).find(({ key }) => key === "upcoming").value);
    const endedList = within(screen.getByRole("region", { name: ended }));
    expect(endedList.getByText(event.title)).toBeVisible();
    expect(endedList.getByText(new RegExp(status))).toBeVisible();
    fireEvent.click(endedList.getByRole("button", { name: details }));
    expect(endedList.getByRole("button", { name: checkin })).toBeEnabled();
  });

  it.each(["list row", "next event card"])("keeps a typed check-in and focus across the meeting end (%s)", async (surface) => {
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"], now: new Date("2026-07-30T18:29:00Z") });
    const event = { ...data.events[0], endsAt: "2026-07-30T18:30:00Z", isPast: false, timingStatus: "underWay" };
    const onCheckIn = vi.fn().mockResolvedValue({});
    const events = [event, data.events[1]];
    const { container } = render(<EventsView data={{ ...data, events: surface === "list row" ? withOpener(events) : events }} onRsvp={vi.fn()} onCheckIn={onCheckIn} />);
    const details = surface === "list row" ? screen.getByRole("button", { name: "Details — Chapter meeting" }) : null;
    if (details) fireEvent.click(details);
    const scope = within(details ? details.closest("article") : container.querySelector(".mevents-aside"));
    fireEvent.click(scope.getByRole("button", { name: "Check in" }));
    const input = scope.getByRole("textbox", { name: "Meeting check-in code" });
    act(() => input.focus());
    fireEvent.change(input, { target: { value: "SG-CHAP" } });

    await act(async () => vi.advanceTimersByTime(60_000));

    expect(input).toHaveFocus();
    expect(input).toHaveValue("SG-CHAP");
    expect(scope.getByRole("textbox", { name: "Meeting check-in code" })).toBe(input);
    fireEvent.change(input, { target: { value: "SG-CHAPTER" } });
    await act(async () => fireEvent.submit(input.closest("form")));
    expect(onCheckIn).toHaveBeenCalledWith(event.id, "SG-CHAPTER");
    expect(within(screen.getByRole("region", { name: "Recently ended meetings" })).getByText(event.title)).toBeVisible();
  });

  it.each(["list row", "next event card"])("moves a meeting at its end if its check-in form was only opened (%s)", async (surface) => {
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"], now: new Date("2026-07-30T18:29:00Z") });
    const event = { ...data.events[0], endsAt: "2026-07-30T18:30:00Z", isPast: false };
    const { container } = render(<EventsView data={{ ...data, events: surface === "list row" ? withOpener([event]) : [event] }} onRsvp={vi.fn()} onCheckIn={vi.fn()} />);
    const details = surface === "list row" ? screen.getByRole("button", { name: "Details — Chapter meeting" }) : null;
    if (details) fireEvent.click(details);
    const scope = within(details ? details.closest("article") : container.querySelector(".mevents-aside"));
    fireEvent.click(scope.getByRole("button", { name: "Check in" }));
    expect(scope.getByRole("textbox", { name: "Meeting check-in code" })).toHaveValue("");

    await act(async () => vi.advanceTimersByTime(60_000));

    expect(within(screen.getByRole("region", { name: "Upcoming meetings" })).queryByText(event.title)).toBeNull();
    expect(within(screen.getByRole("region", { name: "Recently ended meetings" })).getByText(event.title)).toBeVisible();
  });

  it("moves a blurred check-in to Recently ended while keeping its typed code", async () => {
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"], now: new Date("2026-07-30T18:29:00Z") });
    const event = { ...data.events[0], endsAt: "2026-07-30T18:30:00Z", isPast: false };
    render(<EventsView data={{ ...data, events: withOpener([event]) }} onRsvp={vi.fn()} onCheckIn={vi.fn()} />);
    const details = screen.getByRole("button", { name: "Details — Chapter meeting" });
    fireEvent.click(details);
    const row = within(details.closest("article"));
    fireEvent.click(row.getByRole("button", { name: "Check in" }));
    const input = row.getByRole("textbox", { name: "Meeting check-in code" });
    act(() => input.focus());
    fireEvent.change(input, { target: { value: "SG-CHAP" } });

    await act(async () => vi.advanceTimersByTime(60_000));
    expect(input).toHaveFocus();
    act(() => input.blur());

    const ended = within(screen.getByRole("region", { name: "Recently ended meetings" }));
    expect(ended.getByText(event.title)).toBeVisible();
    fireEvent.click(ended.getByRole("button", { name: "Details — Chapter meeting" }));
    fireEvent.click(ended.getByRole("button", { name: "Check in" }));
    expect(ended.getByRole("textbox", { name: "Meeting check-in code" })).toHaveValue("SG-CHAP");
  });

  it("omits timing status on a cancelled card and in attendance history", () => {
    const event = { ...data.events[0], timingStatus: "ended" };
    render(<EventsView data={{ ...data, events: [
      { ...event, cancelledAt: "2026-07-30T16:00:00Z" },
      { ...event, id: "past", isPast: true },
    ] }} onRsvp={vi.fn()} onCheckIn={vi.fn()} />);
    const metas = [...document.querySelectorAll(".mevents-row__meta")];
    expect(metas).toHaveLength(2);
    for (const meta of metas) expect(meta).not.toHaveTextContent(/Under way|Ended|Started/);
  });

  it("renders the next event's location and summary as separate paragraphs", () => {
    // BUG-UNIONGROUND-EVENT-LOCATION-AND-SUMMARY-READ-AS-ONE-STRING-20261006:
    // one paragraph split by a <br> read as "Boston office hallBargaining update."
    render(<EventsView data={data} onRsvp={vi.fn()} onCheckIn={vi.fn()} />);
    const hero = screen.getByRole("region", { name: "Next meeting" });
    const location = within(hero).getByText("Boston office hall");
    const summary = within(hero).getByText("Bargaining update.");
    expect(location.tagName).toBe("P");
    expect(summary.tagName).toBe("P");
    expect(location).not.toBe(summary);
  });

  it("omits an empty location or summary paragraph from the next-event hero", () => {
    const noSummary = { ...data, events: [{ ...data.events[0], summary: "" }, data.events[1]] };
    render(<EventsView data={noSummary} onRsvp={vi.fn()} onCheckIn={vi.fn()} />);
    const hero = screen.getByRole("region", { name: "Next meeting" });
    expect(hero.querySelectorAll("p.mevents-hero__body")).toHaveLength(1);
    expect(within(hero).getByText("Boston office hall").tagName).toBe("P");
  });

  it("keeps authorized regional events in the full directory", () => {
    const regional = {
      ...data,
      events: [
        ...data.events,
        { id: "evt-regional", title: "Neighbor chapter training", startsAt: "2026-08-12T16:00:00Z", dateLabel: "Wed, Aug 12", timeLabel: "12:00 PM", location: "Regional hall", summary: "Open regional training.", chapterName: "Neighbor campaign", isPublic: true, isPublicAcrossAgencies: false, rsvpStatus: null, checkedIn: false },
      ],
    };
    render(<EventsView data={regional} onRsvp={vi.fn()} onCheckIn={vi.fn()} />);
    expect(screen.getAllByText("Neighbor chapter training").length).toBeGreaterThan(0);
  });

  it("RSVPs to the next event as going", () => {
    const onRsvp = vi.fn();
    render(<EventsView data={data} onRsvp={onRsvp} onCheckIn={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: "RSVP: Chapter meeting" }));
    expect(onRsvp).toHaveBeenCalledWith("evt-1", "going");
  });

  // Regression (N06): the RSVP button had no busy state at all, so on a slow
  // link a tap gave zero feedback until the whole mutate -> refresh cycle
  // finished and an impatient second tap fired a duplicate rsvp_to_event.
  it("disables the RSVP button while the write is in flight", async () => {
    let settle;
    const onRsvp = vi.fn(() => new Promise((resolve) => { settle = resolve; }));
    render(<EventsView data={data} onRsvp={onRsvp} onCheckIn={vi.fn()} />);
    const rsvp = screen.getByRole("button", { name: "RSVP: Chapter meeting" });
    fireEvent.click(rsvp);
    // Pending, not natively disabled (record 8435): it keeps focus and refuses.
    await waitFor(() => expect(rsvp).toHaveAttribute("aria-disabled", "true"));
    // A second tap while pending must not reach the RPC.
    fireEvent.click(rsvp);
    expect(onRsvp).toHaveBeenCalledTimes(1);
    settle({});
    await waitFor(() => expect(rsvp).not.toHaveAttribute("aria-disabled"));
  });

  // Regression (WL-21): App's mutate() toasts the failure and then re-throws.
  // Wired straight to onClick that rejection had nowhere to go and surfaced as
  // an unhandled promise rejection — which makes the team's "zero console
  // errors" browser gate impossible to assert honestly.
  it("settles a rejected RSVP instead of leaking an unhandled rejection", async () => {
    const unhandled = [];
    const onUnhandled = (event) => { unhandled.push(event); event.preventDefault(); };
    window.addEventListener("unhandledrejection", onUnhandled);
    try {
      const onRsvp = vi.fn().mockRejectedValue(new Error("network down"));
      render(<EventsView data={data} onRsvp={onRsvp} onCheckIn={vi.fn()} />);
      const rsvp = screen.getByRole("button", { name: "RSVP: Chapter meeting" });
      fireEvent.click(rsvp);
      await waitFor(() => expect(rsvp).not.toBeDisabled());
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(unhandled).toHaveLength(0);
    } finally {
      window.removeEventListener("unhandledrejection", onUnhandled);
    }
  });

  it("reveals the check-in form and submits the entered code", async () => {
    const onCheckIn = vi.fn().mockResolvedValue({});
    render(<EventsView data={data} onRsvp={vi.fn()} onCheckIn={onCheckIn} />);
    fireEvent.click(screen.getAllByRole("button", { name: "Check in" })[0]);
    const input = await screen.findByLabelText("Meeting check-in code");
    fireEvent.change(input, { target: { value: "SG-CHAPTER" } });
    fireEvent.click(within(input.closest("form")).getByRole("button", { name: "Check in" }));
    await waitFor(() => expect(onCheckIn).toHaveBeenCalledWith("evt-1", "SG-CHAPTER"));
  });

  it.each(["next meeting", "list row", "moved away", "response before refresh"])("keeps a focus target after check-in (%s)", async (surface) => {
    let finish;
    const onCheckIn = vi.fn(() => new Promise((resolve) => { finish = resolve; }));
    const props = { onRsvp: vi.fn(), onCheckIn };
    const listRow = surface === "list row";
    const events = (rows) => listRow ? withOpener(rows) : rows;
    const { container, rerender } = render(<EventsView data={{ ...data, events: events(data.events) }} {...props} />);
    const details = listRow ? screen.getByRole("button", { name: "Details — Chapter meeting" }) : null;
    if (details) fireEvent.click(details);
    const scope = details ? details.closest("article") : container.querySelector(".mevents-aside");
    fireEvent.click(within(scope).getByRole("button", { name: "Check in" }));
    const code = within(scope).getByRole("textbox", { name: "Meeting check-in code" });
    fireEvent.change(code, { target: { value: "SG-CHAPTER" } });
    const submit = code.closest("form").querySelector("button");
    submit.focus();
    fireEvent.submit(code.closest("form"));
    expect(onCheckIn).toHaveBeenCalledWith("evt-1", "SG-CHAPTER");
    const snapshot = screen.getByRole("button", { name: "Download upcoming-meetings snapshot" });
    if (surface === "moved away") snapshot.focus();
    if (surface === "response before refresh") await act(async () => { finish({ awardedPoints: 55 }); });
    else rerender(<EventsView data={{ ...data, events: events([{ ...data.events[0], checkedIn: true }, data.events[1]]) }} {...props} />);
    expect(submit).not.toBeInTheDocument();
    const expected = surface === "list row" ? details : surface === "moved away" ? snapshot
      : screen.getByRole("heading", { name: "Chapter meeting" });
    expect(expected).toHaveFocus();
    if (surface !== "response before refresh") await act(async () => { finish({ awardedPoints: 55 }); });
    expect(expected).toHaveFocus();
  });

  it("shows an empty state when there are no meetings", () => {
    render(<EventsView data={{ member: { initials: "PR" }, events: [] }} onRsvp={vi.fn()} onCheckIn={vi.fn()} />);
    expect(screen.getByText("No upcoming meetings right now — new campaign meetings will appear here.")).toBeInTheDocument();
  });

  it("shows past events as non-actionable attendance history", () => {
    const historyData = {
      ...data,
      events: [
        { id: "past-attended", title: "Spring meeting", startsAt: "2026-04-10T18:00:00Z", dateLabel: "Fri, Apr 10", timeLabel: "2:00 PM", location: "Union hall", isPast: true, checkedIn: true },
        { id: "past-unrecorded", title: "Winter training", startsAt: "2026-01-10T18:00:00Z", dateLabel: "Sat, Jan 10", timeLabel: "1:00 PM", location: "Online", isPast: true, checkedIn: false },
      ],
    };
    render(<EventsView data={historyData} onRsvp={vi.fn()} onCheckIn={vi.fn()} onRequestCheckinCode={vi.fn()} />);
    const history = screen.getByRole("region", { name: "Past meetings and attendance" });
    expect(within(history).getByText("Spring meeting")).toBeInTheDocument();
    expect(within(history).getByText("Attended")).toBeInTheDocument();
    expect(within(history).getByText("No check-in recorded")).toBeInTheDocument();
    expect(within(history).queryByRole("button")).not.toBeInTheDocument();
  });

  it("puts the attendance history behind a disclosure the single-column layout can collapse", () => {
    // The single-column (phone/tablet) layout runs under the shell's fixed
    // home orb, so the archive opens on demand there: CSS hides the toggle and
    // shows the history once the two-column layout has room. The control lives
    // OUTSIDE the history region so the region itself stays free of controls.
    const historyData = {
      ...data,
      events: [{ id: "past-attended", title: "Spring meeting", startsAt: "2026-04-10T18:00:00Z", dateLabel: "Fri, Apr 10", timeLabel: "2:00 PM", location: "Union hall", isPast: true, checkedIn: true }],
    };
    const { container } = render(<EventsView data={historyData} onRsvp={vi.fn()} onCheckIn={vi.fn()} onRequestCheckinCode={vi.fn()} />);
    const toggle = screen.getByRole("button", { name: /Past meetings and attendance/ });
    const history = screen.getByRole("region", { name: "Past meetings and attendance" });
    expect(toggle.getAttribute("aria-controls")).toBe(history.id);
    expect(history.contains(toggle)).toBe(false);
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(container.querySelector(".mevents-historywrap--open")).toBeNull();
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    expect(container.querySelector(".mevents-historywrap--open")).not.toBeNull();
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "false");
  });

  it("mints and renders the signed check-in code with a live countdown", async () => {
    const onRequestCheckinCode = vi.fn().mockResolvedValue({
      token: "ABC1234",
      expiresAt: new Date(Date.now() + 90000).toISOString(),
      ttlSeconds: 90,
    });
    render(<EventsView data={data} onRsvp={vi.fn()} onCheckIn={vi.fn()} onRequestCheckinCode={onRequestCheckinCode} />);
    fireEvent.click(screen.getAllByRole("button", { name: "My check-in code" })[0]);
    expect(await screen.findByText("ABC1234")).toBeInTheDocument();
    expect(onRequestCheckinCode).toHaveBeenCalledWith("evt-1");
    expect(screen.getByText(/Expires in \d+s/)).toBeInTheDocument();
    expect(screen.getByText("Show this code to the committee member at the door.")).toBeInTheDocument();
    expect(screen.getByRole("img", { name: "QR code for this check-in code" })).toBeInTheDocument();
  });

  it("does not re-mint the live code when the parent re-renders with a fresh callback identity", async () => {
    const first = vi.fn().mockResolvedValue({ token: "ABC1234", expiresAt: new Date(Date.now() + 90000).toISOString(), ttlSeconds: 90 });
    const { rerender } = render(<EventsView data={data} onRsvp={vi.fn()} onCheckIn={vi.fn()} onRequestCheckinCode={first} />);
    fireEvent.click(screen.getAllByRole("button", { name: "My check-in code" })[0]);
    expect(await screen.findByText("ABC1234")).toBeInTheDocument();
    // App rebuilds its handlers on every render (a toast dismissing is
    // enough); the live code must survive that — every server mint deletes
    // the previous token, which would invalidate the code mid-scan.
    const second = vi.fn().mockResolvedValue({ token: "DEF5678", expiresAt: new Date(Date.now() + 90000).toISOString(), ttlSeconds: 90 });
    rerender(<EventsView data={data} onRsvp={vi.fn()} onCheckIn={vi.fn()} onRequestCheckinCode={second} />);
    expect(screen.getByText("ABC1234")).toBeInTheDocument();
    expect(second).not.toHaveBeenCalled();
    expect(first).toHaveBeenCalledTimes(1);
  });

  // Regression (BUG-UG-EVENTS-DOUBLE-CHECKIN-CODE-MINT-20260920): every
  // server mint DELETES the previous unconsumed token for the event, so the
  // live code belongs to the event, not to one tile. The soonest meeting used
  // to show a tile in both the aside and its list row; since December 10, 2026 (#12882) it has no list row, and the shared
  // store still keeps a tile that is closed and opened again from minting a
  // second code.
  const myCode = () => screen.getByRole("button", { name: "My check-in code" });

  it("reuses the live code when the tile is closed and opened again instead of minting twice", async () => {
    const onRequestCheckinCode = vi.fn()
      .mockResolvedValueOnce({ token: "ABC1234", expiresAt: new Date(Date.now() + 90000).toISOString(), ttlSeconds: 90 })
      .mockResolvedValue({ token: "DEF5678", expiresAt: new Date(Date.now() + 90000).toISOString(), ttlSeconds: 90 });
    render(<EventsView data={data} onRsvp={vi.fn()} onCheckIn={vi.fn()} onRequestCheckinCode={onRequestCheckinCode} />);
    fireEvent.click(myCode());
    expect(await screen.findByText("ABC1234")).toBeInTheDocument();
    fireEvent.click(myCode());
    expect(screen.queryByText("ABC1234")).not.toBeInTheDocument();
    fireEvent.click(myCode());
    expect(screen.getAllByText("ABC1234")).toHaveLength(1);
    expect(onRequestCheckinCode).toHaveBeenCalledTimes(1);
    expect(screen.queryByText("DEF5678")).not.toBeInTheDocument();
  });

  it("does not double-mint when the tile is opened again before the first mint resolves", async () => {
    let settle;
    const onRequestCheckinCode = vi.fn(() => new Promise((resolve) => { settle = resolve; }));
    render(<EventsView data={data} onRsvp={vi.fn()} onCheckIn={vi.fn()} onRequestCheckinCode={onRequestCheckinCode} />);
    // The tile starts the mint, is closed while the call is in flight, and opened again.
    fireEvent.click(myCode());
    fireEvent.click(myCode());
    fireEvent.click(myCode());
    expect(onRequestCheckinCode).toHaveBeenCalledTimes(1);
    settle({ token: "ABC1234", expiresAt: new Date(Date.now() + 90000).toISOString(), ttlSeconds: 90 });
    expect(await screen.findAllByText("ABC1234")).toHaveLength(1);
    expect(onRequestCheckinCode).toHaveBeenCalledTimes(1);
  });

  it("re-mints once from 'Get a new code' and shows the new code", async () => {
    const onRequestCheckinCode = vi.fn()
      .mockResolvedValueOnce({ token: "ABC1234", expiresAt: new Date(Date.now() + 1000).toISOString(), ttlSeconds: 1 })
      .mockResolvedValue({ token: "DEF5678", expiresAt: new Date(Date.now() + 90000).toISOString(), ttlSeconds: 90 });
    render(<EventsView data={data} onRsvp={vi.fn()} onCheckIn={vi.fn()} onRequestCheckinCode={onRequestCheckinCode} />);
    fireEvent.click(myCode());
    expect(await screen.findByText("ABC1234")).toBeInTheDocument();
    // The one-second token runs out: the tile falls to the expired state.
    expect(await screen.findByText("Code expired")).toBeInTheDocument();
    const renewButtons = screen.getAllByRole("button", { name: "Get a new code" });
    expect(renewButtons).toHaveLength(1);
    fireEvent.click(renewButtons[0]);
    await waitFor(() => expect(screen.getByText("DEF5678")).toBeInTheDocument());
    expect(screen.queryByText("ABC1234")).not.toBeInTheDocument();
    expect(onRequestCheckinCode).toHaveBeenCalledTimes(2);
  });

  // Regression (A11Y-UG-CHECKIN-CODE-TILE-ANNOUNCES-EVERY-SECOND-20260920):
  // wrapping the QR, token, instructions, and per-second countdown in
  // role=status made every tick a new atomic live-region mutation. The region
  // must exist before the mint resolves, announce ready once (with the token)
  // and expiry once, and leave the visible countdown outside that region.
  it("announces the check-in code once when it is ready and once when it expires, not on countdown ticks", async () => {
    vi.useFakeTimers({ now: IN_CHECKIN_WINDOW });
    try {
      let settle;
      const minted = new Promise((resolve) => { settle = resolve; });
      const onRequestCheckinCode = vi.fn(() => minted);
      render(<EventsView data={data} onRsvp={vi.fn()} onCheckIn={vi.fn()} onRequestCheckinCode={onRequestCheckinCode} />);
      fireEvent.click(screen.getAllByRole("button", { name: "My check-in code" })[0]);
      const tile = document.querySelector(".mevents-code-tile");
      expect(tile).not.toBeNull();
      const live = tile.querySelector('[aria-live="polite"][aria-atomic="true"]');
      expect(live).toHaveClass("visually-hidden");
      expect(live.textContent).toBe("");

      await act(async () => {
        settle({
          token: "ABC1234",
          expiresAt: new Date(Date.now() + 10_000).toISOString(),
          ttlSeconds: 10,
        });
        await minted;
      });

      expect(screen.getByText("ABC1234")).toBeInTheDocument();
      const readyText = live.textContent;
      expect(readyText).toContain("ABC1234");
      expect(readyText).toBe("Check-in code ABC1234 is ready.");
      const countdown = screen.getByText(/Expires in \d+s/);
      expect(live.contains(countdown)).toBe(false);
      const countdownBefore = countdown.textContent;

      await act(async () => {
        vi.advanceTimersByTime(5_000);
      });
      const countdownAfter = screen.getByText(/Expires in \d+s/).textContent;
      expect(countdownAfter).not.toBe(countdownBefore);
      expect(live.textContent).toBe(readyText);
      expect(live.contains(screen.getByText(/Expires in \d+s/))).toBe(false);

      await act(async () => {
        vi.advanceTimersByTime(5_000);
      });
      const expiredText = live.textContent;
      expect(expiredText).toBe("The check-in code has expired.");
      expect(expiredText).not.toBe(readyText);
      expect(screen.getByText("Code expired")).toBeInTheDocument();
      expect(live.contains(screen.getByText("Code expired"))).toBe(false);

      await act(async () => {
        vi.advanceTimersByTime(3_000);
      });
      expect(live.textContent).toBe(expiredText);
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps the honor-code check-in path alongside the signed one", () => {
    render(<EventsView data={data} onRsvp={vi.fn()} onCheckIn={vi.fn()} onRequestCheckinCode={vi.fn()} />);
    // Both affordances coexist per event: the on-site code form and the
    // member's own signed code — retiring either is a regression.
    expect(screen.getAllByRole("button", { name: "Check in" }).length).toBeGreaterThan(0);
    expect(screen.getAllByRole("button", { name: "My check-in code" }).length).toBeGreaterThan(0);
  });

  it("distinguishes the upcoming-events snapshot from the live RSVP feed", async () => {
    const rotate = vi.fn().mockResolvedValue({ token: "live-token" });
    const revoke = vi.fn().mockResolvedValue({ revoked: true });
    render(<EventsView data={data} onRsvp={vi.fn()} onCheckIn={vi.fn()} loadCalendarFeedStatus={readInactiveCalendarFeed} onCalendarRotate={rotate} onCalendarRevoke={revoke} />);
    // Presence only — jsdom has no createObjectURL. The hero always carries
    // one for the next event…
    expect(screen.getAllByRole("button", { name: "Add to calendar" })).toHaveLength(1);
    // …and every list row keeps its own behind the disclosure panel (the
    // next event has no list row: #12882).
    const listed = data.events.slice(1);
    for (const event of listed) {
      fireEvent.click(screen.getByRole("button", { name: `Details — ${event.title}` }));
    }
    expect(screen.getAllByRole("button", { name: "Add to calendar" })).toHaveLength(1 + listed.length);
    // The snapshot and subscription are separate, truthfully labelled paths.
    expect(screen.getByRole("button", { name: "Download upcoming-meetings snapshot" })).toBeInTheDocument();
    fireEvent.click(await screen.findByRole("button", { name: "Get live calendar link" }));
    const feedInput = await screen.findByDisplayValue(`${window.location.origin}/api/calendar?token=live-token`);
    expect(feedInput).toBeInTheDocument();
    expect(rotate).toHaveBeenCalledTimes(1);
    // The one-time link is read-only and auto-selects on focus so a member
    // can copy it in a single keystroke instead of hand-selecting the text.
    const selectSpy = vi.spyOn(feedInput, "select");
    fireEvent.focus(feedInput);
    expect(selectSpy).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "Turn off calendar link" }));
    expect(await screen.findByRole("button", { name: "Get live calendar link" })).toBeInTheDocument();
    expect(revoke).toHaveBeenCalledTimes(1);
    // Revoking clears the once-shown link — it does not linger as stale UI.
    expect(screen.queryByDisplayValue(`${window.location.origin}/api/calendar?token=live-token`)).not.toBeInTheDocument();
  });

  it.each([false, true])("only focuses the new calendar link if the worker stays on its action (moved: %s)", async (moveFocus) => {
    let finish;
    const rotate = vi.fn(() => new Promise((resolve) => { finish = resolve; }));
    render(<EventsView data={data} onRsvp={vi.fn()} onCheckIn={vi.fn()} loadCalendarFeedStatus={readInactiveCalendarFeed} onCalendarRotate={rotate} />);
    const create = await screen.findByRole("button", { name: "Get live calendar link" });
    const snapshot = screen.getByRole("button", { name: "Download upcoming-meetings snapshot" });
    create.focus();
    fireEvent.click(create);
    if (moveFocus) snapshot.focus();
    await act(async () => { finish({ token: "live-token" }); });
    const link = await screen.findByDisplayValue(`${window.location.origin}/api/calendar?token=live-token`);
    expect(moveFocus ? snapshot : link).toHaveFocus();
    expect(screen.getAllByText(SPOKEN).some((node) => node.textContent.includes("Live calendar link created"))).toBe(true);
  });

  it("keeps the calendar subscription copy in the responsive calendar grid", async () => {
    render(<EventsView data={data} onRsvp={vi.fn()} onCheckIn={vi.fn()} loadCalendarFeedStatus={readInactiveCalendarFeed} onCalendarRotate={vi.fn()} />);
    await screen.findByRole("button", { name: "Get live calendar link" });
    const title = screen.getByText("Campaign meetings calendar");
    const card = title.closest(".mevents-card");
    const row = card?.querySelector(".mevents-card__row");

    expect(card).toHaveClass("mevents-calendar-card");
    expect(row?.querySelector(".mevents-cardtext")).toContainElement(title);
    expect(row?.querySelector(".mevents-calendar-actions")).toBeInTheDocument();
  });

  it("keeps the snapshot-only path when no live calendar feed is wired", () => {
    render(<EventsView data={data} onRsvp={vi.fn()} onCheckIn={vi.fn()} />);
    // Callers that have not wired the feed endpoints (or lack the feature)
    // must not see the share warning or the mint/revoke affordances at all.
    expect(screen.queryByText(/Anyone with this link can see the meetings/)).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Get live calendar link" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Turn off calendar link" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Download upcoming-meetings snapshot" })).toBeInTheDocument();
  });

  it("leaves the mint button usable and reveals no link when rotate fails", async () => {
    const rotate = vi.fn().mockRejectedValue(new Error("network down"));
    render(<EventsView data={data} onRsvp={vi.fn()} onCheckIn={vi.fn()} loadCalendarFeedStatus={readInactiveCalendarFeed} onCalendarRotate={rotate} onCalendarRevoke={vi.fn()} />);
    const mintButton = await screen.findByRole("button", { name: "Get live calendar link" });
    fireEvent.click(mintButton);
    await waitFor(() => expect(mintButton).not.toBeDisabled());
    expect(rotate).toHaveBeenCalledTimes(1);
    // A failed mint must not fabricate a feed link for the member to copy.
    expect(screen.queryByLabelText("Live RSVP calendar link")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Get live calendar link" })).toBeInTheDocument();
  });

  // Regression (SOL-20260813-08): the bearer-link warning rendered after the
  // mint button with no programmatic association, so a screen reader
  // announced neither the risk nor — once the mint button unmounted on
  // success — anything at all. The warning must be reachable from the
  // button, and a successful mint must move focus to the revealed one-time
  // link and announce it via a polite live region.
  it("associates the bearer-link warning with the mint button via aria-describedby", async () => {
    const rotate = vi.fn().mockResolvedValue({ token: "live-token" });
    render(<EventsView data={data} onRsvp={vi.fn()} onCheckIn={vi.fn()} loadCalendarFeedStatus={readInactiveCalendarFeed} onCalendarRotate={rotate} />);
    const mintButton = await screen.findByRole("button", { name: "Get live calendar link" });
    const describedById = mintButton.getAttribute("aria-describedby");
    expect(describedById).toBeTruthy();
    const warning = document.getElementById(describedById);
    expect(warning).toHaveTextContent(
      "Anyone with this link can see the meetings you RSVP'd to. Don't share it — you can turn it off or get a new one here anytime.",
    );
  });

  it("moves focus to the revealed link input and announces the mint via a live region", async () => {
    const rotate = vi.fn().mockResolvedValue({ token: "live-token" });
    render(<EventsView data={data} onRsvp={vi.fn()} onCheckIn={vi.fn()} loadCalendarFeedStatus={readInactiveCalendarFeed} onCalendarRotate={rotate} />);
    const mint = await screen.findByRole("button", { name: "Get live calendar link" });
    mint.focus();
    fireEvent.click(mint);
    const link = await screen.findByDisplayValue(`${window.location.origin}/api/calendar?token=live-token`);
    await waitFor(() => expect(link).toHaveFocus());
    const announcement = screen.getByText("Live calendar link created. Copy it now — it won't be shown again.");
    expect(announcement.closest('[aria-live="polite"]')).toHaveAttribute("aria-atomic", "true");
  });

  it("announces revocation through the same live region", async () => {
    const rotate = vi.fn().mockResolvedValue({ token: "live-token" });
    const revoke = vi.fn().mockResolvedValue({ revoked: true });
    render(<EventsView data={data} onRsvp={vi.fn()} onCheckIn={vi.fn()} loadCalendarFeedStatus={readInactiveCalendarFeed} onCalendarRotate={rotate} onCalendarRevoke={revoke} />);
    fireEvent.click(await screen.findByRole("button", { name: "Get live calendar link" }));
    await screen.findByRole("button", { name: "Turn off calendar link" });
    fireEvent.click(screen.getByRole("button", { name: "Turn off calendar link" }));
    await screen.findByRole("button", { name: "Get live calendar link" });
    const announcement = screen.getByText("Live calendar link turned off.");
    expect(announcement.closest('[aria-live="polite"]')).toHaveAttribute("aria-atomic", "true");
  });

  // Regression (BUG-UG-WEB-MEMBER-EVENT-PROJECTION-OMITS-CANCELLATION-
  // COLUMNS): the member event projection omitted cancelled_at/cancelled_reason,
  // so a cancelled upcoming event rendered exactly like a live one — badge-less,
  // with RSVP/check-in controls that the server guards then refused.
  const cancelledFirstData = {
    ...data,
    events: [
      { id: "evt-0", title: "Storm-cancelled forum", startsAt: "2026-07-25T18:00:00Z", dateLabel: "Sat, Jul 25", timeLabel: "6:00 PM", location: "Boston office hall", summary: "Parking lot update.", chapterName: "Harborview Care United", isPublic: false, isPublicAcrossAgencies: false, rsvpStatus: "going", checkedIn: false, cancelledAt: "2026-07-24T12:00:00Z", cancelledReason: "Weather" },
      ...data.events,
    ],
  };

  it("marks a cancelled event with a badge and reason and removes its action controls", () => {
    render(<EventsView data={cancelledFirstData} onRsvp={vi.fn()} onCheckIn={vi.fn()} onRequestCheckinCode={vi.fn()} />);
    expect(screen.getByText("Cancelled")).toBeInTheDocument();
    expect(screen.getByText("Reason: Weather")).toBeInTheDocument();
    const row = screen.getByText("Storm-cancelled forum").closest("article");
    expect(row).not.toBeNull();
    // The row offers no RSVP, check-in, or signed-code control for a cancelled
    // event — those writes fail server-side, so a live button is a false promise.
    expect(within(row).queryByRole("button", { name: /^RSVP(?::|$)/ })).toBeNull();
    fireEvent.click(within(row).getByRole("button", { name: "Details — Storm-cancelled forum" }));
    expect(within(row).queryByRole("button", { name: "Check in" })).toBeNull();
    expect(within(row).queryByRole("button", { name: "My check-in code" })).toBeNull();
  });

  it("never promotes a cancelled event to the next-event hero with an active RSVP", () => {
    render(<EventsView data={cancelledFirstData} onRsvp={vi.fn()} onCheckIn={vi.fn()} onRequestCheckinCode={vi.fn()} />);
    const hero = screen.getByRole("region", { name: "Next meeting" });
    // The soonest NON-cancelled event takes the hero…
    expect(within(hero).getByRole("heading", { name: "Chapter meeting" })).toBeInTheDocument();
    expect(within(hero).queryByText("Storm-cancelled forum")).toBeNull();
    // …with its RSVP still live, while the cancelled event appears only in the list.
    expect(within(hero).getByRole("button", { name: "RSVP: Chapter meeting" })).toBeInTheDocument();
    expect(screen.getAllByText("Storm-cancelled forum")).toHaveLength(1);
  });

  it("keeps cancelled dates discoverable without counting them in Upcoming", () => {
    render(<EventsView data={cancelledFirstData} onRsvp={vi.fn()} onCheckIn={vi.fn()} />);
    const upcoming = screen.getByRole("region", { name: "Upcoming meetings" });
    const cancelled = screen.getByRole("region", { name: "Cancelled upcoming meetings" });
    expect(within(cancelled).getByText("Storm-cancelled forum")).toBeVisible();
    expect(within(upcoming).queryByText("Storm-cancelled forum")).toBeNull();
    // The Next up meeting has no list row (#12882): the list and the card hold the count.
    expect(within(upcoming).queryAllByRole("article").length + document.querySelectorAll(".mevents-hero").length).toBe(
      pageKpis("events", cancelledFirstData).find(({ key }) => key === "upcoming").value,
    );
  });

  it("excludes a cancelled event from Your RSVPs even when a going RSVP remains", () => {
    render(<EventsView data={cancelledFirstData} onRsvp={vi.fn()} onCheckIn={vi.fn()} onRequestCheckinCode={vi.fn()} />);
    // cancel_member_event retains status='going'; the live Caseload rally stays
    // in the card, the cancelled forum must not appear with a green check.
    expect(screen.getByText("Your RSVPs")).toBeInTheDocument();
    expect(screen.getByText("Caseload rally · Tue, Aug 11")).toBeInTheDocument();
    expect(screen.queryByText("Storm-cancelled forum · Sat, Jul 25")).toBeNull();
    expect(screen.getAllByText("Storm-cancelled forum")).toHaveLength(1);
  });

  it("renders no hero or check-in card at all when every upcoming event is cancelled", () => {
    const allCancelled = {
      ...data,
      events: data.events.map((event) => ({ ...event, cancelledAt: "2026-07-20T12:00:00Z", cancelledReason: "Venue lost" })),
    };
    render(<EventsView data={allCancelled} onRsvp={vi.fn()} onCheckIn={vi.fn()} onRequestCheckinCode={vi.fn()} />);
    expect(screen.queryByRole("region", { name: "Next meeting" })).toBeNull();
    expect(screen.queryByText("At the meeting? Check in")).toBeNull();
    expect(screen.getAllByText("Cancelled").length).toBe(data.events.length);
  });

  // BUG-UNIONGROUND-WEB-CHECKIN-CODE-OFFERED-BEFORE-WINDOW-20261003: the code
  // and check-in controls were offered days ahead, and pressing them earned the
  // server's "only available around the event start time" refusal.
  it("offers check-in only from 2 hours before to 4 hours after the start, and says when it opens", () => {
    const onRequestCheckinCode = vi.fn();
    vi.setSystemTime(new Date("2026-07-28T12:00:00Z"));
    const { unmount } = render(<EventsView data={data} onRsvp={vi.fn()} onCheckIn={vi.fn()} onRequestCheckinCode={onRequestCheckinCode} />);
    expect(screen.queryByRole("button", { name: "My check-in code" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Check in" })).toBeNull();
    expect(screen.getByText(/^Check-in opens .*, 2 hours before the start\.$/)).toBeVisible();
    unmount();

    // Two hours before the start the window is open.
    vi.setSystemTime(new Date("2026-07-30T16:00:00Z"));
    const second = render(<EventsView data={data} onRsvp={vi.fn()} onCheckIn={vi.fn()} onRequestCheckinCode={onRequestCheckinCode} />);
    expect(screen.getAllByRole("button", { name: "My check-in code" }).length).toBeGreaterThan(0);
    expect(screen.getAllByRole("button", { name: "Check in" }).length).toBeGreaterThan(0);
    second.unmount();

    // More than 4 hours after the start it has closed.
    vi.setSystemTime(new Date("2026-07-30T22:01:00Z"));
    render(<EventsView data={data} onRsvp={vi.fn()} onCheckIn={vi.fn()} onRequestCheckinCode={onRequestCheckinCode} />);
    expect(screen.queryByRole("button", { name: "My check-in code" })).toBeNull();
    expect(screen.getByText("Check-in for this meeting has closed.")).toBeVisible();
    expect(onRequestCheckinCode).not.toHaveBeenCalled();
  });

  it.each([
    ["en", "America/Los_Angeles", "Check-in opens Jul 30, 2026, 9:00 AM PDT, 2 hours before the start."],
    ["es", "America/Los_Angeles", "El registro abre el 30 jul 2026, 9:00 a. m. PDT, 2 horas antes del inicio."],
    ["en", undefined, "Check-in opens Jul 30, 2026, 12:00 PM EDT, 2 hours before the start."],
    ["es", undefined, "El registro abre el 30 jul 2026, 12:00 p. m. EDT, 2 horas antes del inicio."],
  ])("labels the opening time on the check-in card and event details (%s, %s)", (lang, timeZone, note) => {
    vi.setSystemTime(new Date("2026-07-28T12:00:00Z"));
    const view = (events) => <LanguageProvider lang={lang}><EventsView data={{ ...data, events }} onRsvp={vi.fn()} onCheckIn={vi.fn()} /></LanguageProvider>;
    const card = render(view([{ ...data.events[0], timeZone }]));
    expect(screen.getByText(note)).toBeVisible();
    card.unmount();
    // A listed meeting (an earlier one is Next up, #12882) says it in its details.
    render(view(withOpener([{ ...data.events[0], timeZone }])));
    expect(screen.queryByText(note)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: lang === "es" ? "Detalles — Chapter meeting" : "Details — Chapter meeting" }));
    expect(screen.getAllByText(note)).toHaveLength(1);
  });

  it("opens and closes check-in on screen as the window boundaries pass, without a remount", async () => {
    vi.useRealTimers();
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
    vi.setSystemTime(new Date("2026-07-30T15:59:00Z"));
    render(<EventsView data={data} onRsvp={vi.fn()} onCheckIn={vi.fn()} onRequestCheckinCode={vi.fn()} />);
    expect(screen.queryByRole("button", { name: "My check-in code" })).toBeNull();
    // 16:00Z is two hours before Chapter meeting starts.
    await act(async () => { await vi.advanceTimersByTimeAsync(61_000); });
    expect(screen.getAllByRole("button", { name: "My check-in code" }).length).toBeGreaterThan(0);
    // Four hours after the start it closes again.
    await act(async () => { await vi.advanceTimersByTimeAsync(6 * 60 * 60 * 1000); });
    expect(screen.queryByRole("button", { name: "My check-in code" })).toBeNull();
    expect(screen.getByText("Check-in for this meeting has closed.")).toBeVisible();
  });

  it("leaves check-in available in the demo, whose events sit days ahead", () => {
    vi.setSystemTime(new Date("2026-07-20T12:00:00Z"));
    render(<EventsView data={data} onRsvp={vi.fn()} onCheckIn={vi.fn()} onRequestCheckinCode={vi.fn()} checkinWindowEnforced={false} />);
    expect(screen.getAllByRole("button", { name: "My check-in code" }).length).toBeGreaterThan(0);
    expect(screen.getAllByRole("button", { name: "Check in" }).length).toBeGreaterThan(0);
    expect(screen.queryByText(/^Check-in opens/)).toBeNull();
  });

  it.each([
    ["2026-11-26T01:00:00Z", "en", "Under way", "Upcoming meetings", "Next meeting"],
    [null, "en", "Started", "Upcoming meetings", "Next meeting"],
    ["2026-11-26T01:00:00Z", "es", "En curso", "Próximas reuniones", "Próxima reunión"],
    [null, "es", "Iniciada", "Próximas reuniones", "Próxima reunión"],
  ])("shows the member event status for end %s (%s)", (endsAt, lang, status, listName, heroName) => {
    vi.setSystemTime(new Date("2026-11-26T00:29:00Z"));
    const event = { ...data.events[0], startsAt: "2026-11-25T22:30:00Z", endsAt, isPast: false };
    const listed = { ...event, id: "evt-1b", title: "Campaign meeting, overflow room" };
    render(<LanguageProvider lang={lang}><EventsView data={{ ...data, events: [event, listed] }} onRsvp={vi.fn()} onCheckIn={vi.fn()} /></LanguageProvider>);
    expect(screen.getByRole("region", { name: listName }).querySelector(".mevents-row__meta"))
      .toHaveTextContent(`· ${status} · Boston office hall`);
    expect(screen.getByRole("region", { name: heroName }).querySelector(".mevents-hero__when"))
      .toHaveTextContent(`· ${status}`);
  });

  it.each([
    ["en", "Upcoming meetings", "Next meeting", "RSVP", "RSVP", "Going ✓"],
    ["es", "Próximas reuniones", "Próxima reunión", "Confirmar", "Confirmar", "Asistiré ✓"],
  ])("names the event in each RSVP control (%s)", (lang, listName, heroName, rsvp, points, going) => {
    const second = { ...data.events[1], rsvpStatus: null };
    const third = { ...data.events[1], id: "evt-3", title: "Safety meeting" };
    render(<LanguageProvider lang={lang}><EventsView data={{ ...data, events: [data.events[0], second, third] }} onRsvp={vi.fn()} onCheckIn={vi.fn()} /></LanguageProvider>);
    const list = within(screen.getByRole("region", { name: listName }));
    const hero = within(screen.getByRole("region", { name: heroName }));
    expect(list.queryByRole("button", { name: `${rsvp}: Chapter meeting` })).toBeNull();
    expect(list.getByRole("button", { name: `${rsvp}: Caseload rally` })).toHaveTextContent(rsvp);
    expect(list.getByRole("button", { name: `${going}: Safety meeting`, pressed: true })).toBeVisible();
    expect(hero.getByRole("button", { name: `${points}: Chapter meeting` })).toHaveTextContent(points);
  });
});


describe('event types and ranges', () => {
  beforeEach(() => vi.useFakeTimers({ toFake: ['Date'], now: IN_CHECKIN_WINDOW }));
  afterEach(() => vi.useRealTimers());

  it('names a deadline without a clock or attendance controls', () => {
    render(<EventsView data={{ ...data, events: [{ ...data.events[0], eventKind: 'deadline', eventDate: '2026-11-01', startsAt: null, checkInOffered: false }] }} onRsvp={vi.fn()} onCheckIn={vi.fn()} />);
    expect(screen.getAllByText(/Deadline/).length).toBeGreaterThan(0);
    expect(screen.queryByRole('button', { name: /^RSVP/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /^Check in/ })).toBeNull();
    expect(screen.queryByText(/6:00 PM/)).toBeNull();
  });
  it('shows both start and end on the next event and list row', () => {
    const ranged = { ...data.events[0], endsAt: '2026-07-30T20:00:00Z' };
    render(<EventsView data={{ ...data, events: [ranged, { ...ranged, id: 'evt-1b', title: 'Chapter meeting, overflow room' }] }} onRsvp={vi.fn()} onCheckIn={vi.fn()} />);
    const ranges = screen.getAllByText(/ – /);
    expect(ranges.length).toBeGreaterThanOrEqual(2);
  });
});

// Record 8435: RSVP, the live calendar link and check-in keep focus while their
// write runs, and a second activation in the same tick sends nothing more.
describe("event writes while one runs", () => {
  // Only the Date is faked, inside the check-in window, as in "events view".
  beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"], now: IN_CHECKIN_WINDOW }); });
  afterEach(() => { vi.useRealTimers(); });

  it("keeps RSVP focused while the RSVP is saved, and saves it once", async () => {
    const onRsvp = vi.fn(async () => ({}));
    render(<EventsView data={data} onRsvp={onRsvp} onCheckIn={vi.fn()} />);
    await expectHeldWriteFocus(onRsvp, screen.getByRole("button", { name: "RSVP: Chapter meeting" }));
    expect(onRsvp).toHaveBeenCalledTimes(1);
  });

  it("saves one RSVP when it is activated twice in one tick", async () => {
    const onRsvp = vi.fn(async () => ({}));
    render(<EventsView data={data} onRsvp={onRsvp} onCheckIn={vi.fn()} />);
    const rsvp = screen.getByRole("button", { name: "RSVP: Chapter meeting" });
    await expectOneWriteFromOneTick(onRsvp, [() => fireEvent.click(rsvp), () => fireEvent.click(rsvp)]);
  });

  it("keeps Get live calendar link focused while the link is made, and makes one in one tick", async () => {
    const rotate = vi.fn(async () => ({ token: "live-token" }));
    render(<EventsView data={data} onRsvp={vi.fn()} onCheckIn={vi.fn()} loadCalendarFeedStatus={readInactiveCalendarFeed} onCalendarRotate={rotate} onCalendarRevoke={vi.fn().mockResolvedValue({ revoked: true })} />);
    const mint = await screen.findByRole("button", { name: "Get live calendar link" });
    await expectOneWriteFromOneTick(rotate, [() => fireEvent.click(mint), () => fireEvent.click(mint)]);
    fireEvent.click(await screen.findByRole("button", { name: "Turn off calendar link" }));
    const again = await screen.findByRole("button", { name: "Get live calendar link" });
    await waitFor(() => expect(again).not.toHaveAttribute("aria-disabled"));
    await expectHeldWriteFocus(rotate, again);
    expect(rotate).toHaveBeenCalledTimes(2);
  });

  it("turns the calendar link off once when Turn off is activated twice in one tick", async () => {
    const revoke = vi.fn(async () => ({ revoked: true }));
    render(<EventsView data={data} onRsvp={vi.fn()} onCheckIn={vi.fn()} loadCalendarFeedStatus={readInactiveCalendarFeed} onCalendarRotate={vi.fn(async () => ({ token: "live-token" }))} onCalendarRevoke={revoke} />);
    fireEvent.click(await screen.findByRole("button", { name: "Get live calendar link" }));
    const off = await screen.findByRole("button", { name: "Turn off calendar link" });
    await waitFor(() => expect(off).not.toHaveAttribute("aria-disabled"));
    await expectOneWriteFromOneTick(revoke, [() => fireEvent.click(off), () => fireEvent.click(off)]);
  });

  it("keeps the check-in submit focused while the code is checked, and checks in once", async () => {
    const onCheckIn = vi.fn(async () => ({}));
    render(<EventsView data={data} onRsvp={vi.fn()} onCheckIn={onCheckIn} />);
    await expectHeldWriteFocus(onCheckIn, await openCheckIn());
    expect(onCheckIn).toHaveBeenCalledExactlyOnceWith("evt-1", "SG-CHAPTER");
  });

  const openCheckIn = async () => {
    fireEvent.click(screen.getAllByRole("button", { name: "Check in" })[0]);
    fireEvent.change(await screen.findByLabelText("Meeting check-in code"), { target: { value: "SG-CHAPTER" } });
    return screen.getByLabelText("Meeting check-in code").closest("form").querySelector("button");
  };

  it("checks in once when the check-in submit is activated twice in one tick", async () => {
    const onCheckIn = vi.fn(async () => ({}));
    render(<EventsView data={data} onRsvp={vi.fn()} onCheckIn={onCheckIn} />);
    const submit = await openCheckIn();
    await expectOneWriteFromOneTick(onCheckIn, [() => fireEvent.click(submit), () => fireEvent.click(submit)]);
  });
});

