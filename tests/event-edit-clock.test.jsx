import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { EventAuthoringCard } from "../src/components/EventAuthoringCard.jsx";
import { GroupTimeZonesProvider } from "../src/lib/groupTimeZones.js";
import { KeptDraftsProvider, useKeeper } from "../src/lib/keptDrafts.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { t } from "../src/lib/i18n.js";
import { createAdminEvent, updateAdminEvent } from "../src/lib/memberApi.js";

afterEach(cleanup);

const west = "America/Los_Angeles";
const east = "America/New_York";
const winter = { startsAt: "2027-01-20T17:00:20Z", endsAt: "2027-01-20T18:00:20Z" };
const fold = { startsAt: "2027-11-07T05:45:20Z", endsAt: "2027-11-07T06:15:45Z" };

function Desk({ api, lang, zone, meeting, away }) {
  const keeper = useKeeper("operator:chapter");
  const clock = { ready: true, zones: zone ? { released: true, organization: { timeZone: "Asia/Tokyo" },
    chapters: [{ chapterId: "a", timeZone: zone }] } : { released: false } };
  const row = { id: "monthly", title: "Meeting", location: "Hall", summary: "Agenda", version: 2, ...meeting };
  return <LanguageProvider lang={lang}><GroupTimeZonesProvider value={clock}>
    <KeptDraftsProvider keeper={keeper}>{!away && <EventAuthoringCard chapterId="a" events={[row]} api={api} onNotice={vi.fn()} reload={vi.fn()} />}</KeptDraftsProvider>
  </GroupTimeZonesProvider></LanguageProvider>;
}

const form = () => document.querySelector(".event-authoring-form");
const input = key => form().elements.namedItem(key);
const type = (key, value) => fireEvent.change(input(key), { target: { value } });
const save = () => fireEvent.submit(form());
const kind = value => fireEvent.change(form().querySelector("select"), { target: { value } });

describe.each(["en", "es"])("chapter event schedule (%s)", lang => {
  const press = key => fireEvent.click(screen.getByText(t(lang, key), { selector: "button" }));
  function setup(meeting, zone, extras = {}) {
    const api = { updateEvent: vi.fn(async () => ({ updated: true })), ...extras };
    const page = (current, away = false) => <Desk lang={lang} meeting={meeting} api={api} zone={current} away={away} />;
    const view = render(page(zone));
    return { api, change: (current, away) => view.rerender(page(current, away)) };
  }

  it.each([
    ["date_only", "2027-01-20T09:00"],
    ["deadline", "2027-03-14T02:30"],
  ])("keeps hidden times only in the open editor when saving a %s draft", async (eventKind, start) => {
    let drafts = [];
    const { api, change } = setup(winter, west, {
      listEventDrafts: async () => drafts,
      saveEventDraft: vi.fn(async (_id, fields) => {
        drafts = [{ id: "saved", fields }];
        return drafts[0];
      }),
      archiveEventDraft: vi.fn(async () => ({ id: "saved", archived: true })),
      createEvent: vi.fn(async () => ({ id: "rally" })),
    });
    press("admin.newEvent");
    type("title", "Rally");
    type("location", "Hall");
    type("summary", "Agenda");
    type("startsAt", start);
    type("endsAt", "2027-03-14T11:30");
    change(east);
    kind(eventKind);
    type("eventDate", "2027-01-20");
    kind("meeting");
    expect(input("startsAt")).toHaveValue(start);
    expect(input("endsAt")).toHaveValue("2027-03-14T11:30");
    save();
    expect(api.createEvent).not.toHaveBeenCalled();
    kind(eventKind);
    await act(async () => { press("admin.saveDraft"); });
    expect(drafts[0].fields).toMatchObject({ eventKind, eventDate: "2027-01-20" });
    expect(drafts[0].fields).not.toHaveProperty("startsAt");
    expect(drafts[0].fields).not.toHaveProperty("endsAt");
    press("admin.publishDraft");
    expect(input("eventDate")).toHaveValue("2027-01-20");
    kind("meeting");
    expect(input("startsAt")).toHaveValue("");
    expect(input("endsAt")).toHaveValue("");
    save();
    type("startsAt", "2027-03-14T02:30");
    save();
    expect(api.createEvent).not.toHaveBeenCalled();
    type("startsAt", "2027-03-14T03:30");
    await act(async () => { save(); });
    expect(api.createEvent).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      startsAt: "2027-03-14T07:30:00.000Z", endsAt: null, eventDate: null,
    }));
  });

  it.each(["date_only", "meeting"])("never treats an old %s draft's bare times as device instants", async eventKind => {
    const fields = { eventKind, eventDate: "2027-01-20", id: "rally", title: "Rally", location: "Hall",
      summary: "Agenda", startsAt: "2027-01-20T09:00", endsAt: "2027-01-20T10:00" };
    const { api } = setup(winter, east, {
      listEventDrafts: async () => [{ id: "saved", fields }], archiveEventDraft: vi.fn(),
      createEvent: vi.fn(), saveEventDraft: vi.fn(),
    });
    fireEvent.click(await screen.findByText(t(lang, "admin.publishDraft"), { selector: "button" }));
    if (eventKind !== "meeting") kind("meeting");
    expect(input("startsAt")).toHaveValue(eventKind === "meeting" ? fields.startsAt : "");
    expect(input("endsAt")).toHaveValue(eventKind === "meeting" ? fields.endsAt : "");
    save();
    expect(api.createEvent).not.toHaveBeenCalled();
  });

  it("reprojects untouched endpoints and rejects an end before the actual start", async () => {
    const { api, change } = setup(winter, west);
    press("admin.editEvent");
    expect(input("startsAt")).toHaveValue("2027-01-20T09:00");
    change(east);
    expect(input("startsAt")).toHaveValue("2027-01-20T12:00");
    expect(input("endsAt")).toHaveValue("2027-01-20T13:00");
    type("endsAt", "2027-01-20T12:00");
    save();
    expect(api.updateEvent).not.toHaveBeenCalled();
    type("endsAt", "2027-01-20T11:00");
    save();
    expect(api.updateEvent).not.toHaveBeenCalled();
    expect(input("endsAt")).toHaveAttribute("aria-invalid", "true");
    type("endsAt", "2027-01-20T13:30");
    save();
    await waitFor(() => expect(api.updateEvent).toHaveBeenCalledWith("monthly", expect.objectContaining({
      startsAt: null, schedule: expect.objectContaining({ startsAt: winter.startsAt, endsAt: "2027-01-20T18:30:00.000Z" }),
    })));
  });

  it.each([null, east])("preserves both occurrences and seconds on a title-only edit (%s)", async zone => {
    const { api } = setup(fold, zone);
    press("admin.editEvent");
    type("title", "New meeting title");
    save();
    await waitFor(() => expect(api.updateEvent).toHaveBeenCalledWith("monthly", expect.objectContaining({ startsAt: null, schedule: null })));
  });

  it("labels the first and second occurrences and only resolves the changed end", async () => {
    const { api } = setup(fold, east);
    press("admin.editEvent");
    expect(form()).toHaveTextContent(/EDT.*EST/);
    type("endsAt", "2027-11-07T01:10");
    save();
    await waitFor(() => expect(api.updateEvent).toHaveBeenCalledWith("monthly", expect.objectContaining({
      schedule: expect.objectContaining({ startsAt: fold.startsAt, endsAt: "2027-11-07T06:10:00.000Z" }),
    })));
  });

  it.each([false, true])("requires review of a typed end across a clock change (menu restore: %s)", async away => {
    const { api, change } = setup(winter, west);
    press("admin.editEvent");
    type("endsAt", "2027-01-20T15:00");
    if (away) change(west, true);
    change(east);
    expect(input("endsAt")).toHaveValue("2027-01-20T15:00");
    save();
    expect(api.updateEvent).not.toHaveBeenCalled();
    expect(form()).toHaveTextContent(lang === "en" ? /enter the time again/ : /vuelve a ingresar la hora/);
    expect(input("startsAt")).toHaveValue("2027-01-20T12:00");
    type("endsAt", "2027-03-14T02:30");
    save();
    expect(api.updateEvent).not.toHaveBeenCalled();
    type("endsAt", "2027-01-20T15:30");
    save();
    await waitFor(() => expect(api.updateEvent).toHaveBeenCalledWith("monthly", expect.objectContaining({
      schedule: expect.objectContaining({ startsAt: winter.startsAt, endsAt: "2027-01-20T20:30:00.000Z" }),
    })));
  });

  it.each(["create", "edit"])("sends a newer repeated-hour start after a delayed %s on another clock", async mode => {
    let finish;
    const pending = new Promise(resolve => { finish = resolve; });
    const client = { rpc: vi.fn().mockReturnValueOnce(pending).mockResolvedValue({ data: { updated: true } }) };
    const { change } = setup({ startsAt: "2027-11-07T04:00:00Z" }, west, {
      createEvent: fields => createAdminEvent(client, fields),
      updateEvent: (id, fields) => updateAdminEvent(client, id, fields),
    });
    press(mode === "create" ? "admin.newEvent" : "admin.editEvent");
    type("title", "New rally");
    type("location", "Hall");
    type("summary", "Agenda");
    type("startsAt", "2027-11-06T22:30");
    save();
    expect(client.rpc).toHaveBeenCalledWith(mode === "create" ? "create_member_event" : "update_member_event", expect.objectContaining({
      p_starts_at: "2027-11-07T05:30:00.000Z",
    }));
    change(east);
    type("startsAt", "2027-11-07T01:30");
    await act(async () => { finish({ data: { id: "new-rally", version: 3, updated: true } }); });
    expect(input("startsAt")).toHaveValue("2027-11-07T01:30");
    await act(async () => { save(); });
    expect(client.rpc).toHaveBeenCalledTimes(2);
    expect(client.rpc).toHaveBeenLastCalledWith("update_member_event", expect.objectContaining({
      p_id: mode === "create" ? "new-rally" : "monthly", p_expected_version: 3, p_starts_at: "2027-11-07T06:30:00.000Z",
    }));
  });

  it("sends a newer repeated-hour end without rounding the untouched start", async () => {
    let finish;
    const pending = new Promise(resolve => { finish = resolve; });
    const client = { rpc: vi.fn().mockReturnValueOnce(pending).mockResolvedValue({ data: { updated: true } }) };
    const startsAt = "2027-11-07T04:00:37Z";
    const { change } = setup({ startsAt, endsAt: "2027-11-07T05:00:00Z" }, west, {
      updateEvent: (id, fields) => updateAdminEvent(client, id, fields),
    });
    press("admin.editEvent");
    type("endsAt", "2027-11-06T22:30");
    save();
    expect(client.rpc).toHaveBeenCalledWith("update_member_event_model", expect.objectContaining({
      p_schedule: expect.objectContaining({ startsAt, endsAt: "2027-11-07T05:30:00.000Z" }),
    }));
    change(east);
    type("endsAt", "2027-11-07T01:30");
    await act(async () => { finish({ data: { version: 3, updated: true } }); });
    await act(async () => { save(); });
    expect(client.rpc).toHaveBeenCalledTimes(2);
    expect(client.rpc).toHaveBeenLastCalledWith("update_member_event_model", expect.objectContaining({
      p_starts_at: null, p_expected_version: 3,
      p_schedule: expect.objectContaining({ startsAt, endsAt: "2027-11-07T06:30:00.000Z" }),
    }));
  });

  it("keeps newer words in the top editor when the clock changes during create", async () => {
    let finish;
    const pending = new Promise(resolve => { finish = resolve; });
    const { api, change } = setup(winter, west, { createEvent: vi.fn(() => pending) });
    press("admin.newEvent");
    type("title", "New rally");
    type("startsAt", "2027-01-20T09:00");
    type("endsAt", "2027-01-20T10:00");
    type("location", "Hall");
    type("summary", "Agenda");
    save();
    expect(api.createEvent).toHaveBeenCalledOnce();
    type("endsAt", "2027-01-20T14:00");
    change(east);
    await act(async () => { finish({ id: "rally", version: 1 }); });
    expect(input("endsAt")).toHaveValue("2027-01-20T14:00");
    save();
    expect(api.updateEvent).not.toHaveBeenCalled();
    expect(input("startsAt")).toHaveValue("2027-01-20T12:00");
    type("endsAt", "2027-01-20T14:30");
    save();
    await waitFor(() => expect(api.updateEvent).toHaveBeenCalledWith("rally", expect.objectContaining({
      startsAt: null, schedule: expect.objectContaining({ startsAt: "2027-01-20T17:00:00.000Z", endsAt: "2027-01-20T19:30:00.000Z" }),
    })));
  });

  it("keeps a new start that equals the old wall text but denotes a different instant", async () => {
    const { api, change } = setup(winter, west);
    press("admin.editEvent");
    change(east);
    type("startsAt", "2027-01-20T09:00");
    change(east, true);
    change(east);
    expect(input("startsAt")).toHaveValue("2027-01-20T09:00");
    save();
    await waitFor(() => expect(api.updateEvent).toHaveBeenCalledWith("monthly", expect.objectContaining({
      schedule: expect.objectContaining({ startsAt: "2027-01-20T14:00:00.000Z", endsAt: winter.endsAt }),
    })));
  });

  it("retains exact staff draft instants and refuses to store an invalid or unreviewed new end", async () => {
    const draft = { id: "saved", fields: { ...fold, title: "Rally", id: "rally", location: "Hall", summary: "Agenda" } };
    const { api, change } = setup(winter, east, {
      listEventDrafts: async () => [draft], archiveEventDraft: vi.fn(),
      createEvent: vi.fn(), saveEventDraft: vi.fn(async () => ({ id: "saved" })),
    });
    fireEvent.click(await screen.findByText(t(lang, "admin.publishDraft"), { selector: "button" }));
    expect(input("startsAt")).toHaveValue("2027-11-07T01:45");
    type("endsAt", "2027-11-07T01:20");
    change(west);
    expect(input("startsAt")).toHaveValue("2027-11-06T22:45");
    expect(input("endsAt")).toHaveValue("2027-11-07T01:20");
    press("admin.saveDraft");
    save();
    expect(api.createEvent).not.toHaveBeenCalled();
    expect(api.saveEventDraft).not.toHaveBeenCalled();
    type("endsAt", "2027-11-06T22:45");
    press("admin.saveDraft");
    expect(api.saveEventDraft).not.toHaveBeenCalled();
    type("endsAt", "2028-03-12T02:15");
    press("admin.saveDraft");
    expect(api.saveEventDraft).not.toHaveBeenCalled();
    type("endsAt", "2027-11-06T23:15");
    press("admin.saveDraft");
    await waitFor(() => expect(api.saveEventDraft).toHaveBeenCalledWith("saved", expect.objectContaining(fold)));
  });
});
