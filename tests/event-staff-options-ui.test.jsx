// REQ-UG-EVENTS-RSVP-CHECK-IN-AND-VISIBILITY-20261030 (findings 32,
// 40, 55, 56 and 102 of the October 29-30 role-play run): required marks, the
// time zone and past-date warning, a generated and labelled door code with a
// door display, staff-only drafts, and the RSVP switch.
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import {
  EMPTY_EVENT,
  EventAuthoringCard,
  draftFieldsFromForm,
  formFromDraft,
  generateCheckInCode,
} from "../src/components/EventAuthoringCard.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { t } from "../src/lib/i18n.js";
import { expectHeldWriteFocus } from "./helpers/busyWriteFocus.js";
import { openPastEvents } from "./helpers/openPastEvents.js";
import { eventScheduleInPast, eventTimeZoneLabel, eventModelLabels } from "../src/lib/eventModel.js";

const CODE = /^SG-[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{6}$/;

function localInput(ms) {
  const d = new Date(ms);
  const pad = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function staffApi(overrides = {}) {
  return {
    createEvent: vi.fn().mockResolvedValue({ id: "general-meeting", created: true }),
    updateEvent: vi.fn().mockResolvedValue({ updated: true }),
    setEventRsvpOpen: vi.fn().mockResolvedValue({ updated: true }),
    listEventDrafts: vi.fn().mockResolvedValue([]),
    saveEventDraft: vi.fn().mockResolvedValue({ id: "draft-1" }),
    listArchivedEventDrafts: vi.fn().mockResolvedValue({ rows: [], nextCursor: null }),
    restoreEventDraft: vi.fn(async (id) => ({ id, restored: true })),
    archiveEventDraft: vi.fn(async (id) => ({ id, archived: true })),
    ...overrides,
  };
}

function renderCard({ api = staffApi(), events = [], lang = "en" } = {}) {
  const onNotice = vi.fn();
  const reload = vi.fn();
  const view = render(
    <LanguageProvider lang={lang}>
      <EventAuthoringCard events={events} api={api} onNotice={onNotice} reload={reload} chapterName="Harrow Bay" />
    </LanguageProvider>,
  );
  openPastEvents();
  return { api, onNotice, reload, view };
}

function fillMeeting(startsAt = localInput(Date.now() + 3 * 86400000)) {
  for (const [label, value] of [
    ["Web name", "general-meeting"], ["Title", "General meeting"],
    ["Starts", startsAt], ["Location", "Union hall"], ["Summary", "Monthly meeting"],
  ]) fireEvent.change(screen.getByLabelText(label), { target: { value } });
}

it.each([
  ["en", "Choose a campaign before saving this meeting."],
  ["es", "Elige una campaña antes de guardar esta reunión."],
])("explains a missing staff chapter and keeps the event draft (%s)", async (lang, message) => {
  const api = staffApi({ createEvent: vi.fn().mockRejectedValue({ code: "42501", message: "Create meeting: staff chapter required" }) });
  const { onNotice } = renderCard({ api, lang });
  const label = (key) => t(lang, `admin.${key}`);
  fireEvent.click(screen.getByRole("button", { name: label("newEvent") }));
  for (const [field, value] of [["fieldTitle", "General meeting"], ["fieldStarts", localInput(Date.now() + 3 * 86400000)], ["fieldLocation", "Meeting room"], ["fieldSummary", "Monthly meeting"]]) {
    fireEvent.change(screen.getByLabelText(label(field)), { target: { value } });
  }
  const title = screen.getByLabelText(label("fieldTitle"));
  fireEvent.submit(title.closest("form"));
  expect(await within(title.closest("form")).findByRole("alert")).toHaveTextContent(message);
  expect(api.createEvent).toHaveBeenCalledOnce();
  expect(title).toHaveValue("General meeting");
  expect(onNotice).not.toHaveBeenCalled();
});

const savedMeeting = {
  id: "general-meeting", title: "General meeting", startsAt: new Date(Date.now() + 86400000).toISOString(),
  startsLabel: "Sat, Oct 31 · 6:00 PM", location: "Union hall", summary: "Monthly meeting",
  checkInCode: "SG-DOOR42", rsvpCount: 7, checkinCount: 2, rsvpOpen: true,
};

describe("event form marks, time zone and past dates", () => {
  it("marks every required field before any save and says what the mark means", () => {
    renderCard();
    fireEvent.click(screen.getByRole("button", { name: "New meeting" }));
    expect(screen.getByText("Fields marked * are required.")).toBeInTheDocument();
    for (const label of ["Web name", "Title", "Starts", "Location", "Summary", "Monthly dates (including the first)"]) {
      const input = screen.getByLabelText(label);
      expect(input).toBeRequired();
      expect(input.closest("label")).toHaveClass("xus-field--required");
    }
    expect(screen.getByLabelText("Ends (optional)").closest("label")).not.toHaveClass("xus-field--required");
    expect(screen.getByLabelText("Check-in code (SG-…)").closest("label")).not.toHaveClass("xus-field--required");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("shows the chapter time zone the times are entered in", () => {
    renderCard();
    fireEvent.click(screen.getByRole("button", { name: "New meeting" }));
    expect(screen.getByText(/^Times are in America\/New_York/u)).toBeInTheDocument();
  });

  it("warns before saving a start that has already passed, and still lets it save", async () => {
    const { api } = renderCard();
    fireEvent.click(screen.getByRole("button", { name: "New meeting" }));
    fillMeeting(localInput(Date.now() + 2 * 86400000));
    expect(screen.queryByText(/This date has already passed/)).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Starts"), { target: { value: localInput(Date.now() - 2 * 86400000) } });
    expect(screen.getByRole("status")).toHaveTextContent("This date has already passed. Check it before you save: workers will see the meeting as past.");
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(api.createEvent).toHaveBeenCalledOnce());
  });

  it("warns for a calendar date before today", () => {
    renderCard();
    fireEvent.click(screen.getByRole("button", { name: "New meeting" }));
    fireEvent.change(screen.getByLabelText("Meeting type"), { target: { value: "deadline" } });
    fireEvent.change(screen.getByLabelText("Date"), { target: { value: "2020-01-02" } });
    expect(screen.getByText(/This date has already passed/)).toBeInTheDocument();
  });


  it("uses Spanish for the marks, zone and warning", () => {
    renderCard({ lang: "es" });
    fireEvent.click(screen.getByRole("button", { name: "Nueva reunión" }));
    expect(screen.getByText("Los campos marcados con * son obligatorios.")).toBeInTheDocument();
    expect(screen.getByText(/^Las horas están en /)).toBeInTheDocument();
  });

  it("does not warn when an edit leaves a past schedule alone", () => {
    renderCard({ events: [{ ...savedMeeting, startsAt: "2020-01-02T15:00:00Z" }] });
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    expect(screen.queryByText(/This date has already passed/)).not.toBeInTheDocument();
  });
});

describe("door check-in code", () => {
  it("fills a new meeting with a readable code and can make another", () => {
    renderCard();
    fireEvent.click(screen.getByRole("button", { name: "New meeting" }));
    const code = screen.getByLabelText("Check-in code (SG-…)");
    expect(code.value).toMatch(CODE);
    expect(code).toHaveAccessibleDescription(/One was made for you/);
    const first = code.value;
    let next = first;
    for (let attempt = 0; attempt < 5 && next === first; attempt += 1) {
      fireEvent.click(screen.getByRole("button", { name: "Make a new code" }));
      next = screen.getByLabelText("Check-in code (SG-…)").value;
    }
    expect(next).toMatch(CODE);
    expect(next).not.toBe(first);
  });

  it("sends the generated code with the new meeting", async () => {
    const { api } = renderCard();
    fireEvent.click(screen.getByRole("button", { name: "New meeting" }));
    const code = screen.getByLabelText("Check-in code (SG-…)").value;
    fillMeeting();
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(api.createEvent).toHaveBeenCalledWith(expect.objectContaining({ checkInCode: code })));
  });

  it("generates only from the unambiguous alphabet", () => {
    expect(generateCheckInCode((bytes) => bytes.fill(0))).toBe("SG-AAAAAA");
    expect(generateCheckInCode((bytes) => bytes.fill(31))).toBe("SG-999999");
    expect(generateCheckInCode((bytes) => bytes.fill(32))).toBe("SG-AAAAAA");
  });

  it("isolates the door display and restores the opener without showing member data", async () => {
    renderCard({ events: [savedMeeting] });
    fireEvent.click(screen.getByLabelText("Meeting tools for General meeting"));
    const line = screen.getByText("Door check-in code").closest("p");
    expect(within(line).getByText("SG-DOOR42")).toBeInTheDocument();
    const open = within(line).getByRole("button", { name: "Show door display" });
    fireEvent.click(open);
    const door = screen.getByRole("dialog", { name: "Door display for General meeting" });
    expect(door).toHaveAttribute("aria-modal", "true");
    expect(open.closest("[inert]")).toHaveAttribute("aria-hidden", "true");
    expect(within(door).getByText("SG-DOOR42")).toBeInTheDocument();
    expect(within(door).getByText("General meeting")).toBeInTheDocument();
    expect(within(door).getByText("Open Meetings in Union Ground and enter this code to check in.")).toBeInTheDocument();
    expect(door).not.toHaveTextContent("going");
    expect(door).not.toHaveTextContent("checked in");
    const close = within(door).getByRole("button", { name: "Close door display" });
    expect(close).toHaveFocus();
    fireEvent.keyDown(document, { key: "Tab" });
    expect(close).toHaveFocus();
    fireEvent.click(close);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(open.closest("[inert]")).toBeNull();
    await waitFor(() => expect(open).toHaveFocus());
  });

  it("closes the door display with Escape and offers none for a cancelled or code-less meeting", () => {
    renderCard({ events: [savedMeeting, { ...savedMeeting, id: "old", title: "Old", cancelledAt: "2026-10-01T00:00:00Z" }, { ...savedMeeting, id: "deadline", title: "Deadline", checkInCode: null }] });
    fireEvent.click(screen.getByLabelText("Meeting tools for General meeting"));
    expect(screen.getAllByRole("button", { name: "Show door display" })).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: "Show door display" }));
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("puts the zone on the listed time", () => {
    renderCard({ events: [savedMeeting] });
    expect(screen.getByText(`${eventModelLabels(savedMeeting).startsLabel} · Union hall`)).toBeInTheDocument();
  });
});

describe("RSVP switch", () => {
  it("is on by default and leaves RSVPs alone when kept on", async () => {
    const { api } = renderCard();
    fireEvent.click(screen.getByRole("button", { name: "New meeting" }));
    expect(screen.getByRole("checkbox", { name: "Collect RSVPs" })).toBeChecked();
    fillMeeting();
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(api.createEvent).toHaveBeenCalledWith(expect.objectContaining({ rsvpOpen: true })));
    expect(api.setEventRsvpOpen).not.toHaveBeenCalled();
  });

  it("creates the event with RSVPs off in the same request when unticked", async () => {
    // #6610: a separate switch call left the new event open
    // for RSVPs until it ran.
    const { api, onNotice } = renderCard();
    fireEvent.click(screen.getByRole("button", { name: "New meeting" }));
    fillMeeting();
    fireEvent.click(screen.getByRole("checkbox", { name: "Collect RSVPs" }));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(api.createEvent).toHaveBeenCalledWith(expect.objectContaining({ id: "general-meeting", rsvpOpen: false })));
    expect(api.setEventRsvpOpen).not.toHaveBeenCalled();
    expect(onNotice).toHaveBeenCalledWith("Meeting created");
  });

  it("never asks to close RSVPs on a deadline", async () => {
    const { api } = renderCard();
    fireEvent.click(screen.getByRole("button", { name: "New meeting" }));
    fillMeeting();
    fireEvent.click(screen.getByRole("checkbox", { name: "Collect RSVPs" }));
    fireEvent.change(screen.getByLabelText("Meeting type"), { target: { value: "deadline" } });
    fireEvent.change(screen.getByLabelText("Date"), { target: { value: localInput(Date.now() + 86400000).slice(0, 10) } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(api.createEvent).toHaveBeenCalledWith(expect.objectContaining({ eventKind: "deadline", rsvpOpen: true })));
  });

  // #7029: the switch sends the version the field
  // update left, so an undo landing between the two requests refuses it.
  it("saves a changed switch on edit after the field update, at the version that update left", async () => {
    const { api, onNotice } = renderCard({ events: [savedMeeting], api: staffApi({ updateEvent: vi.fn().mockResolvedValue({ updated: false, version: 4 }) }) });
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    const box = screen.getByRole("checkbox", { name: "Collect RSVPs" });
    expect(box).toBeChecked();
    fireEvent.click(box);
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(api.setEventRsvpOpen).toHaveBeenCalledWith("general-meeting", false, 4));
    expect(api.updateEvent.mock.invocationCallOrder[0]).toBeLessThan(api.setEventRsvpOpen.mock.invocationCallOrder[0]);
    expect(onNotice).toHaveBeenCalledWith("Meeting updated");
  });

  it.each([
    ["en", "Edit", "Title", "Save", "Collect RSVPs",
      "Union Ground is busy right now, so that did not finish. Try again in a moment."],
    ["es", "Editar", "Título", "Guardar", "Recibir confirmaciones de asistencia",
      "Union Ground está ocupado en este momento, así que eso no terminó. Inténtalo de nuevo en un momento."],
  ])("shows a refused edit beside Save and keeps the form for retry in %s",
    async (lang, editLabel, titleLabel, saveLabel, rsvpLabel, failure) => {
      const api = staffApi();
      api.updateEvent.mockRejectedValueOnce({ code: "57014", message: "statement timeout" });
      const { onNotice, reload } = renderCard({ api, events: [savedMeeting], lang });
      fireEvent.click(screen.getByRole("button", { name: editLabel }));
      const title = screen.getByLabelText(titleLabel);
      fireEvent.change(title, { target: { value: "Steward huddle" } });
      const rsvp = screen.getByRole("checkbox", { name: rsvpLabel });
      fireEvent.click(rsvp);
      const save = screen.getByRole("button", { name: saveLabel });
      fireEvent.click(save);

      const alert = await within(save.closest("form")).findByRole("alert");
      expect(alert).toHaveTextContent(failure);
      expect(save.parentElement.nextElementSibling).toBe(alert);
      expect(title).toHaveValue("Steward huddle");
      expect(rsvp).not.toBeChecked();
      expect(api.setEventRsvpOpen).not.toHaveBeenCalled();
      expect(onNotice).not.toHaveBeenCalled();
      expect(reload).not.toHaveBeenCalled();
    });

  it.each([
    ["en", "Edit", "Title", "Save", "Collect RSVPs",
      "The meeting details are saved. We couldn't confirm whether the meeting is collecting RSVPs.",
      "Somebody changed this first. Reload the list and try again."],
    ["es", "Editar", "Título", "Guardar", "Recibir confirmaciones de asistencia",
      "Los detalles de la reunión están guardados. No se pudo confirmar si la reunión recibe confirmaciones de asistencia.",
      "Alguien lo cambió antes. Vuelve a cargar la lista e inténtalo de nuevo."],
  ])("distinguishes saved details from a refused RSVP change in %s",
    async (lang, editLabel, titleLabel, saveLabel, rsvpLabel, context, reason) => {
      const api = staffApi({ updateEvent: vi.fn().mockResolvedValue({ updated: true, version: 6 }) });
      api.setEventRsvpOpen.mockRejectedValueOnce({ code: "PT409" });
      const { onNotice, reload } = renderCard({ api, events: [{ ...savedMeeting, version: 5 }], lang });
      fireEvent.click(screen.getByRole("button", { name: editLabel }));
      const title = screen.getByLabelText(titleLabel);
      fireEvent.change(title, { target: { value: "Steward huddle" } });
      const rsvp = screen.getByRole("checkbox", { name: rsvpLabel });
      fireEvent.click(rsvp);
      const save = screen.getByRole("button", { name: saveLabel });
      fireEvent.click(save);

      const alert = await within(save.closest("form")).findByRole("alert");
      expect(alert).toHaveTextContent(`${context} ${reason}`);
      expect(save.parentElement.nextElementSibling).toBe(alert);
      expect(title).toHaveValue("Steward huddle");
      expect(rsvp).not.toBeChecked();
      expect(api.setEventRsvpOpen).toHaveBeenCalledExactlyOnceWith("general-meeting", false, 6);
      expect(onNotice).not.toHaveBeenCalled();
      expect(reload).not.toHaveBeenCalled();
    });

  // #7029: the field update bumps the event's version, so a
  // retry after the switch fails sends the new version, not the opened one.
  it("retries a partial save with the version the field update left", async () => {
    const api = staffApi({
      updateEvent: vi.fn().mockResolvedValueOnce({ updated: true, version: 6 }).mockResolvedValue({ updated: false, version: 6 }),
      setEventRsvpOpen: vi.fn().mockRejectedValueOnce(new Error("down")).mockResolvedValue({ updated: true }),
    });
    const { onNotice, reload } = renderCard({ events: [{ ...savedMeeting, version: 5 }], api });
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "Collect RSVPs" }));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Check the RSVP setting before saving again.");
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(api.setEventRsvpOpen).toHaveBeenCalledTimes(2));
    expect(api.updateEvent.mock.calls.map(([, fields]) => fields.expectedVersion)).toEqual([5, 6]);
    expect(api.setEventRsvpOpen.mock.calls.map(([, , version]) => version)).toEqual([6, 6]);
    await waitFor(() => expect(onNotice).toHaveBeenCalledExactlyOnceWith("Meeting updated"));
    expect(reload).toHaveBeenCalledOnce();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Save" })).not.toBeInTheDocument();
  });

  it("shows staff the closed state instead of a count, and hides the switch without the function", () => {
    renderCard({ events: [{ ...savedMeeting, rsvpOpen: false }], api: { createEvent: vi.fn(), updateEvent: vi.fn() } });
    expect(screen.getByText("Not collecting RSVPs · 2 checked in")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    expect(screen.queryByRole("checkbox", { name: "Collect RSVPs" })).not.toBeInTheDocument();
  });

  it("shows the going count when RSVPs are collected", () => {
    renderCard({ events: [savedMeeting] });
    expect(screen.getByText("7 going · 2 checked in")).toBeInTheDocument();
  });
});

describe("staff-only drafts", () => {
  // #9985: a restored draft brings its own web name, so editing its title
  // does not replace it.
  it("keeps a restored draft's own web name when its title changes", async () => {
    const startsAt = new Date(Date.now() + 5 * 86400000).toISOString();
    const draft = { id: "draft-9", fields: { id: "harrow-bay-huddle", title: "Steward huddle", startsAt, location: "Back room", summary: "Plan" }, updatedAt: "2026-10-30T20:00:00Z" };
    const api = staffApi({ listEventDrafts: vi.fn().mockResolvedValue([draft]) });
    renderCard({ api });
    const section = (await screen.findByText("Staff-only drafts")).closest(".xus-event-drafts");
    fireEvent.click(within(section).getByRole("button", { name: "Review and publish" }));
    expect(screen.getByLabelText("Web name")).toHaveValue("harrow-bay-huddle");
    fireEvent.change(screen.getByLabelText("Title"), { target: { value: "Steward huddle, evening" } });
    expect(screen.getByLabelText("Web name")).toHaveValue("harrow-bay-huddle");
  });

  it("saves the form as a staff-only draft without publishing it", async () => {
    const { api, onNotice } = renderCard();
    await waitFor(() => expect(api.listEventDrafts).toHaveBeenCalledOnce());
    fireEvent.click(screen.getByRole("button", { name: "New meeting" }));
    fireEvent.change(screen.getByLabelText("Title"), { target: { value: "Steward huddle" } });
    const startsAt = "2028-07-20T18:00";
    fireEvent.change(screen.getByLabelText("Starts"), { target: { value: startsAt } });
    fireEvent.click(screen.getByRole("button", { name: "Save as staff-only draft" }));
    await waitFor(() => expect(api.saveEventDraft).toHaveBeenCalledOnce());
    const [draftId, fields] = api.saveEventDraft.mock.calls[0];
    expect(draftId).toBeNull();
    expect(fields).toMatchObject({ title: "Steward huddle", startsAt: "2028-07-20T22:00:00.000Z", rsvpOpen: true, eventKind: "meeting" });
    expect(fields.checkInCode).toMatch(CODE);
    // #9985: the web name follows the title, so the draft keeps it.
    expect(fields).toHaveProperty("id", "steward-huddle");
    expect(api.createEvent).not.toHaveBeenCalled();
    expect(onNotice).toHaveBeenCalledWith("Draft saved. Only staff can see it until you publish it.");
    await waitFor(() => expect(api.listEventDrafts).toHaveBeenCalledTimes(2));
  });

  it("asks for a title before saving a draft", () => {
    const { api, onNotice } = renderCard();
    fireEvent.click(screen.getByRole("button", { name: "New meeting" }));
    const save = screen.getByRole("button", { name: "Save as staff-only draft" });
    fireEvent.click(save);
    expect(within(save.closest("form")).getByRole("alert")).toHaveTextContent("Give the draft a title first.");
    expect(onNotice).not.toHaveBeenCalled();
    expect(api.saveEventDraft).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText("Title"), { target: { value: "Steward huddle" } });
    expect(screen.queryByText("Give the draft a title first.")).not.toBeInTheDocument();
  });

  it.each([
    ["en", "New meeting", "Title", "Save as staff-only draft", "Save",
      "Union Ground is busy right now, so that did not finish. Try again in a moment.",
      "Draft saved. Only staff can see it until you publish it."],
    ["es", "Nueva reunión", "Título", "Guardar como borrador solo para el personal", "Guardar",
      "Union Ground está ocupado en este momento, así que eso no terminó. Inténtalo de nuevo en un momento.",
      "Borrador guardado. Solo el personal puede verlo hasta que lo publiques."],
  ])("shows a refused draft save beside the action and keeps the draft for retry in %s",
    async (lang, newEvent, titleLabel, saveLabel, submitLabel, failure, success) => {
      const api = staffApi();
      api.saveEventDraft.mockRejectedValueOnce({ code: "57014", message: "statement timeout" });
      const { onNotice, reload } = renderCard({ api, lang });
      fireEvent.click(screen.getByRole("button", { name: newEvent }));
      const title = screen.getByLabelText(titleLabel);
      fireEvent.change(title, { target: { value: "Steward huddle" } });
      const save = screen.getByRole("button", { name: saveLabel });
      fireEvent.click(save);

      const alert = await within(save.closest("form")).findByRole("alert");
      expect(alert).toHaveTextContent(failure);
      expect(save.parentElement.nextElementSibling).toBe(alert);
      expect(title).toHaveValue("Steward huddle");
      expect(onNotice).not.toHaveBeenCalled();
      expect(reload).not.toHaveBeenCalled();

      fireEvent.click(screen.getByRole("button", { name: submitLabel, exact: true }));
      expect(screen.queryByText(failure)).not.toBeInTheDocument();

      fireEvent.click(save);
      await waitFor(() => expect(onNotice).toHaveBeenCalledExactlyOnceWith(success));
      expect(api.saveEventDraft).toHaveBeenCalledTimes(2);
      expect(api.createEvent).not.toHaveBeenCalled();
      expect(screen.queryByRole("alert")).not.toBeInTheDocument();
      expect(screen.queryByLabelText(titleLabel)).not.toBeInTheDocument();
    });

  it("lists drafts, publishes one through the ordinary create and then archives it", async () => {
    const startsAt = "2028-07-20T22:00:00.000Z";
    const draft = { id: "draft-7", fields: { title: "Steward huddle", startsAt, location: "Back room", summary: "Plan", checkInCode: "SG-HUDDLE", rsvpOpen: false, isPublic: true }, updatedAt: "2026-10-30T20:00:00Z" };
    const api = staffApi({ listEventDrafts: vi.fn().mockResolvedValue([draft]) });
    const { onNotice } = renderCard({ api });
    const section = (await screen.findByText("Staff-only drafts")).closest(".xus-event-drafts");
    expect(within(section).getByText("Workers cannot see these. Review one and publish it to share it.")).toBeInTheDocument();
    expect(within(section).getByText("Steward huddle")).toBeInTheDocument();
    expect(within(section).getByText("Draft")).toBeInTheDocument();
    fireEvent.click(within(section).getByRole("button", { name: "Review and publish" }));
    expect(screen.getByLabelText("Title")).toHaveValue("Steward huddle");
    expect(screen.getByLabelText("Starts")).toHaveValue("2028-07-20T18:00");
    expect(screen.getByLabelText("Check-in code (SG-…)")).toHaveValue("SG-HUDDLE");
    expect(screen.getByRole("checkbox", { name: "Collect RSVPs" })).not.toBeChecked();
    fireEvent.change(screen.getByLabelText("Web name"), { target: { value: "steward-huddle" } });
    fireEvent.click(screen.getByRole("button", { name: "Publish" }));
    await waitFor(() => expect(api.archiveEventDraft).toHaveBeenCalledWith("draft-7"));
    expect(api.createEvent).toHaveBeenCalledWith(expect.objectContaining({ id: "steward-huddle", title: "Steward huddle", isPublic: true, checkInCode: "SG-HUDDLE", rsvpOpen: false }));
    expect(api.setEventRsvpOpen).not.toHaveBeenCalled();
    expect(onNotice).toHaveBeenCalledWith("Meeting created");
    await waitFor(() => expect(api.listEventDrafts).toHaveBeenCalledTimes(2));
  });

  it.each([
    ["en", "The meeting was published, but we could not confirm that the draft was archived."],
    ["es", "La reunión se publicó, pero no pudimos confirmar que se archivó el borrador."],
  ])("explains unconfirmed draft archive after publication (%s)", async (lang, notice) => {
    const draft = { id: "draft-9", fields: { title: "Huddle", startsAt: new Date(Date.now() + 86400000).toISOString(), location: "Room", summary: "Plan" } };
    const api = staffApi({ listEventDrafts: vi.fn().mockResolvedValue([draft]), archiveEventDraft: vi.fn().mockRejectedValue(new Error("archive refused")) });
    const { onNotice } = renderCard({ api, lang });
    fireEvent.click(await screen.findByRole("button", { name: t(lang, "admin.publishDraft") }));
    fireEvent.change(screen.getByLabelText(t(lang, "admin.fieldId")), { target: { value: "huddle" } });
    const publish = screen.getByRole("button", { name: t(lang, "admin.publishEvent") });
    fireEvent.click(publish);
    await waitFor(() => expect(onNotice).toHaveBeenCalledWith(notice));
    expect(onNotice).toHaveBeenCalledWith(t(lang, "admin.eventCreated"));
    expect(onNotice).not.toHaveBeenCalledWith("archive refused");
    expect(publish).not.toBeInTheDocument();
  });

  it("lists a draft with an unreadable date as unscheduled and keeps its controls", async () => {
    // #6610: a bad saved value threw while formatting.
    const api = staffApi({ listEventDrafts: vi.fn().mockResolvedValue([
      { id: "bad-start", fields: { title: "Bad start", startsAt: "TBD", endsAt: "later" } },
      { id: "bad-date", fields: { title: "Bad date", eventKind: "deadline", eventDate: "2026-13-45" } },
    ]) });
    renderCard({ api });
    const section = (await screen.findByText("Staff-only drafts")).closest(".xus-event-drafts");
    expect(within(section).getAllByText("No date yet")).toHaveLength(2);
    expect(within(section).getAllByRole("button", { name: "Archive draft" })).toHaveLength(2);
    fireEvent.click(within(section).getAllByRole("button", { name: "Review and publish" })[0]);
    expect(screen.getByLabelText("Starts")).toHaveValue("");
  });

  it("uses the current chapter clock for a reopened draft, ignoring its legacy zone hint", async () => {
    const api = staffApi({ listEventDrafts: vi.fn().mockResolvedValue([{ id: "z", fields: { title: "Zoned", timezone: "Pacific/Kiritimati" } }]) });
    renderCard({ api });
    fireEvent.click(await screen.findByRole("button", { name: "Review and publish" }));
    expect(screen.getByText(/^Times are in America\/New_York/u)).toBeInTheDocument();
    expect(screen.queryByText(/Kiritimati/)).not.toBeInTheDocument();
  });

  it("re-saves an opened draft in place and archives a draft from the list", async () => {
    const draft = { id: "draft-8", fields: { title: "Unscheduled", eventKind: "deadline" } };
    const api = staffApi({ listEventDrafts: vi.fn().mockResolvedValue([draft]) });
    const { onNotice } = renderCard({ api });
    const section = (await screen.findByText("Staff-only drafts")).closest(".xus-event-drafts");
    expect(within(section).getByText("No date yet")).toBeInTheDocument();
    fireEvent.click(within(section).getByRole("button", { name: "Review and publish" }));
    fireEvent.click(screen.getByRole("button", { name: "Save as staff-only draft" }));
    await waitFor(() => expect(api.saveEventDraft).toHaveBeenCalledWith("draft-8", expect.objectContaining({ title: "Unscheduled", eventKind: "deadline" })));
    await act(async () => {});
    vi.spyOn(window, "confirm").mockReturnValueOnce(true);
    fireEvent.click(within(screen.getByText("Staff-only drafts").closest(".xus-event-drafts")).getByRole("button", { name: "Archive draft" }));
    await waitFor(() => expect(api.archiveEventDraft).toHaveBeenCalledWith("draft-8"));
    expect(onNotice).toHaveBeenCalledWith("Draft archived.");
  });

  it("keeps a draft when archive is cancelled and restores it without publishing", async () => {
    const draft = { id: "draft-8", fields: { title: "Huddle draft" } };
    const archivedAt = "2026-12-01T15:25:00Z";
    let archived = false;
    const api = staffApi({
      listEventDrafts: vi.fn(async () => archived ? [] : [draft]),
      listArchivedEventDrafts: vi.fn(async () => ({
        rows: archived ? [{ id: draft.id, title: draft.fields.title, archivedAt }] : [], nextCursor: null,
      })),
      archiveEventDraft: vi.fn(async (id) => { archived = true; return { id, archived: true }; }),
      restoreEventDraft: vi.fn(async (id) => { archived = false; return { id, restored: true }; }),
    });
    const { onNotice } = renderCard({ api });
    const archive = await screen.findByRole("button", { name: "Archive draft" });
    archive.focus();
    vi.spyOn(window, "confirm").mockReturnValueOnce(false).mockReturnValueOnce(true);
    fireEvent.click(archive);
    expect(api.archiveEventDraft).not.toHaveBeenCalled();
    fireEvent.click(archive);
    await waitFor(() => expect(archive).not.toBeInTheDocument());
    const toggle = screen.getByRole("button", { name: "Archived drafts" });
    expect(toggle).toHaveFocus();
    fireEvent.click(toggle);
    const restore = await screen.findByRole("button", { name: "Restore draft" });
    restore.focus();
    fireEvent.click(restore);
    expect(await screen.findByRole("button", { name: "Review and publish" })).toBeInTheDocument();
    expect(restore).not.toBeInTheDocument();
    expect(toggle).toHaveFocus();
    expect(onNotice).toHaveBeenCalledWith("Draft restored. No meeting was published.");
    expect(api.createEvent).not.toHaveBeenCalled();
  });

  it("keeps archived drafts visible when loading older drafts fails and retries that page", async () => {
    const cursor = { id: "first", archivedAt: "2026-12-02T15:00:00Z" };
    const api = staffApi({
      listArchivedEventDrafts: vi.fn()
        .mockResolvedValueOnce({ rows: [{ ...cursor, title: "December forum" }], nextCursor: cursor })
        .mockResolvedValueOnce({ rows: null })
        .mockResolvedValueOnce({ rows: [{ id: "older", title: "November forum" }], nextCursor: null }),
    });
    renderCard({ api });
    fireEvent.click(screen.getByRole("button", { name: "Archived drafts" }));
    expect(await screen.findByText("December forum")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Load older drafts" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("We could not load archived drafts");
    expect(screen.getByText("December forum")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByText("November forum")).toBeInTheDocument();
    expect(api.listArchivedEventDrafts.mock.calls).toEqual([[null], [cursor], [cursor]]);
    expect(screen.getByText("December forum")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Load older drafts" })).not.toBeInTheDocument();
  });

  it("keeps a draft archived when the server does not confirm restore", async () => {
    const api = staffApi({
      listArchivedEventDrafts: vi.fn().mockResolvedValue({ rows: [{ id: "draft-8", title: "Huddle draft" }] }),
      restoreEventDraft: vi.fn().mockResolvedValue({ id: "draft-8", restored: false }),
    });
    const { onNotice, reload } = renderCard({ api });
    fireEvent.click(screen.getByRole("button", { name: "Archived drafts" }));
    fireEvent.click(await screen.findByRole("button", { name: "Restore draft" }));
    await waitFor(() => expect(onNotice).toHaveBeenCalledWith("We could not confirm the draft changed. Reload the list before trying again."));
    expect(screen.getByText("Huddle draft")).toBeInTheDocument();
    expect(reload).not.toHaveBeenCalled();
    expect(api.createEvent).not.toHaveBeenCalled();
  });

  it.each([
    ["en", "Archive draft", "Union Ground is busy right now, so that did not finish. Try again in a moment.", "Draft archived."],
    ["es", "Archivar borrador", "Union Ground está ocupado en este momento, así que eso no terminó. Inténtalo de nuevo en un momento.", "Borrador archivado."],
  ])("shows a refused draft archive beside the pressed action in %s", async (lang, archiveLabel, failure, success) => {
    const draft = { id: "draft-8", fields: { title: "Huddle draft" } };
    const other = { id: "draft-9", fields: { title: "Other draft" } };
    const api = staffApi({
      listEventDrafts: vi.fn().mockResolvedValueOnce([other, draft]).mockResolvedValue([other]),
      archiveEventDraft: vi.fn().mockRejectedValueOnce({ code: "57014", message: "statement timeout" }).mockResolvedValue({ id: draft.id, archived: true }),
    });
    const { onNotice, reload } = renderCard({ api, lang });
    const row = (await screen.findByText(draft.fields.title)).closest("li");
    const remove = within(row).getByRole("button", { name: archiveLabel });
    vi.spyOn(window, "confirm").mockReturnValueOnce(true);
    fireEvent.click(remove);

    const alert = await within(row).findByRole("alert");
    expect(alert).toHaveTextContent(failure);
    expect(remove.parentElement.nextElementSibling).toBe(alert);
    expect(screen.getAllByText(failure)).toHaveLength(1);
    expect(within(screen.getByText(other.fields.title).closest("li")).queryByRole("alert")).not.toBeInTheDocument();
    expect(api.archiveEventDraft).toHaveBeenCalledExactlyOnceWith(draft.id);
    expect(onNotice).not.toHaveBeenCalled();
    expect(reload).not.toHaveBeenCalled();

    vi.spyOn(window, "confirm").mockReturnValueOnce(true);
    fireEvent.click(remove);
    await waitFor(() => expect(row).not.toBeInTheDocument());
    expect(onNotice).toHaveBeenCalledExactlyOnceWith(success);
    expect(api.archiveEventDraft).toHaveBeenCalledTimes(2);
  });

  it("uses the desk notice if a draft row disappears before the archive is refused", async () => {
    const pending = Promise.withResolvers();
    const draft = { id: "draft-8", fields: { title: "Huddle draft" } };
    const api = staffApi({
      listEventDrafts: vi.fn().mockResolvedValue([draft]),
      archiveEventDraft: vi.fn().mockReturnValue(pending.promise),
    });
    const { onNotice, reload, view } = renderCard({ api });
    const remove = await screen.findByRole("button", { name: "Archive draft" });
    vi.spyOn(window, "confirm").mockReturnValueOnce(true);
    fireEvent.click(remove);
    expect(api.archiveEventDraft).toHaveBeenCalledExactlyOnceWith(draft.id);

    view.rerender(<LanguageProvider lang="en">
      <EventAuthoringCard events={[]} api={staffApi()} onNotice={onNotice} reload={reload} chapterName="Harrow Bay" />
    </LanguageProvider>);
    await waitFor(() => expect(remove).not.toBeInTheDocument());
    await act(async () => { pending.reject({ code: "57014", message: "statement timeout" }); });

    expect(onNotice).toHaveBeenCalledExactlyOnceWith("Union Ground is busy right now, so that did not finish. Try again in a moment.");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("keeps listing events when the drafts read fails, and offers no draft button without the functions", async () => {
    const api = staffApi({ listEventDrafts: vi.fn().mockRejectedValue(new Error("missing")) });
    const { view } = renderCard({ api, events: [savedMeeting] });
    await waitFor(() => expect(api.listEventDrafts).toHaveBeenCalled());
    expect(screen.getByText("General meeting")).toBeInTheDocument();
    expect(screen.queryByText("Staff-only drafts")).not.toBeInTheDocument();
    view.unmount();
    renderCard({ api: { createEvent: vi.fn(), updateEvent: vi.fn() } });
    fireEvent.click(screen.getByRole("button", { name: "New meeting" }));
    expect(screen.queryByRole("button", { name: "Save as staff-only draft" })).not.toBeInTheDocument();
  });

  it("round-trips the form through draft fields", () => {
    const form = { ...EMPTY_EVENT, id: "x-meeting", title: "T", startsAt: "2026-11-05T18:30", location: "", rsvpOpen: false, isPublicAcrossAgencies: true, isPublic: true, occurrences: "2" };
    const fields = draftFieldsFromForm(form);
    expect(fields).not.toHaveProperty("location");
    expect(fields).not.toHaveProperty("timezone");
    const back = formFromDraft({ id: "d", fields });
    expect(back).toMatchObject({ draftId: "d", id: "x-meeting", title: "T", startsAt: "2026-11-05T18:30", rsvpOpen: false, isPublic: true, isPublicAcrossAgencies: true, occurrences: "2", location: "" });
    expect(formFromDraft({ id: "e", fields: null })).toMatchObject({ draftId: "e", title: "", rsvpOpen: true });
    expect(formFromDraft({ id: "f", fields: { isPublicAcrossAgencies: true } }).isPublic).toBe(true);
  });
});

describe("event schedule helpers", () => {
  it("tells a past schedule from a future one", () => {
    const now = Date.parse("2026-10-30T16:00:00");
    expect(eventScheduleInPast({ startsAt: "2026-10-30T15:59" }, now)).toBe(true);
    expect(eventScheduleInPast({ startsAt: "2026-10-30T16:01" }, now)).toBe(false);
    expect(eventScheduleInPast({ startsAt: "" }, now)).toBe(false);
    expect(eventScheduleInPast({ eventKind: "deadline", eventDate: "2026-10-29" }, now)).toBe(true);
    expect(eventScheduleInPast({ eventKind: "date_only", eventDate: "2026-10-30" }, now)).toBe(false);
    expect(eventScheduleInPast({ eventKind: "deadline", eventDate: "" }, now)).toBe(false);
  });

  it("names the short zone, or nothing for an invalid time", () => {
    expect(eventTimeZoneLabel("2026-07-01T12:00:00Z", "en", "America/New_York")).toBe("EDT");
    expect(eventTimeZoneLabel("2026-12-01T12:00:00Z", "en", "America/Chicago")).toBe("CST");
    expect(eventTimeZoneLabel("not a date")).toBe("");
  });
});

describe("event saves keep focus while they run (record 8435)", () => {
  it("keeps Save focused while the event is created, and creates it once", async () => {
    const { api } = renderCard();
    fireEvent.click(screen.getByRole("button", { name: "New meeting" }));
    fillMeeting();
    await expectHeldWriteFocus(api.createEvent, screen.getByRole("button", { name: "Save" }));
    expect(api.createEvent).toHaveBeenCalledTimes(1);
  });
});
