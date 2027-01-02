import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { EventAuthoringCard } from "../src/components/EventAuthoringCard.jsx";
import { clearDeviceParityState } from "../src/lib/deviceParity.js";
import { t } from "../src/lib/i18n.js";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { GroupTimeZonesProvider, normalizeGroupTimeZones } from "../src/lib/groupTimeZones.js";
import { declaredFor, mountStylesheets } from "./helpers/appStylesheet.js";
import { openPastEvents } from "./helpers/openPastEvents.js";

const active = {
  id: "member-meeting", title: "Member meeting", startsAt: "2026-08-14T16:00:00Z",
  startsLabel: "Aug 14, noon", location: "Union hall", summary: "Updates",
  checkInCode: "SG-MEET", isPublic: false, isPublicAcrossAgencies: false,
  chapterName: "Harborview Care United", rsvpCount: 2, checkinCount: 1,
};
const cancelled = {
  ...active, id: "cancelled-meeting", title: "Cancelled meeting", cancelledAt: "2026-08-12T12:00:00Z",
  cancelledReason: "Weather", isPublic: true,
};

function setup(overrides = {}, lang = "en", events = [active, cancelled]) {
  const api = {
    createEvent: vi.fn().mockResolvedValue({ created: true }),
    updateEvent: vi.fn().mockResolvedValue({ updated: true }),
    cancelEvent: vi.fn().mockResolvedValue({ changed: true }),
    restoreEvent: vi.fn().mockResolvedValue({ changed: true }),
    deleteEvent: vi.fn().mockResolvedValue({ deleted: true }),
    ...overrides,
  };
  const onNotice = vi.fn();
  const reload = vi.fn();
  render(
    <LanguageProvider lang={lang}>
      <EventAuthoringCard events={events} api={api} onNotice={onNotice} reload={reload} chapterName="Harborview Care United" />
    </LanguageProvider>,
  );
  openPastEvents();
  return { api, onNotice, reload };
}

afterEach(() => clearDeviceParityState());

describe("event check-in lockout notice", () => {
  // Staff see "N check-in lockouts in the last 24 h"
  // on the event; an event without lockouts shows nothing.
  it("shows the 24-hour lockout count only on events that have one", () => {
    render(
      <LanguageProvider lang="en">
        <EventAuthoringCard
          events={[{ ...active, checkinLockouts24h: 3 }, { ...cancelled, checkinLockouts24h: 0 }]}
          api={{}} onNotice={vi.fn()} reload={vi.fn()} chapterName="Harborview Care United"
        />
      </LanguageProvider>,
    );
    openPastEvents();
    expect(screen.getByRole("status")).toHaveTextContent("3 check-in lockouts in the last 24 h");
    expect(screen.getAllByRole("status")).toHaveLength(1);
    expect(t("es", "admin.checkinLockouts", { count: 3 })).toBe("3 bloqueos de registro en las últimas 24 h");
  });
});

describe("event authoring lifecycle", () => {
  it.each(["en", "es"])("matches event and draft previews to the chapter clock in %s", async (lang) => {
    const zones = normalizeGroupTimeZones({ released: true, organization: { timeZone: "America/New_York" },
      chapters: [{ chapterId: "west", timeZone: "America/Los_Angeles" }] });
    const startsAt = "2036-11-19T06:30:00Z";
    const api = {
      listEventDrafts: vi.fn().mockResolvedValue([
        { id: "stored-draft", fields: { title: "Scheduled draft", startsAt } },
        { id: "wall-draft", fields: { title: "Chapter wall time", startsAt: "2036-11-18T22:30" } },
        { id: "unscheduled-draft", fields: { title: "Skipped hour", startsAt: "2026-03-08T02:30" } },
      ]),
      saveEventDraft: vi.fn(), archiveEventDraft: vi.fn(),
    };
    const { container } = render(<LanguageProvider lang={lang}><GroupTimeZonesProvider value={{ zones, ready: true }}>
      <EventAuthoringCard events={[{ ...active, startsAt, chapterId: "west" }]} chapterId="west" api={api} onNotice={vi.fn()} reload={vi.fn()} />
    </GroupTimeZonesProvider></LanguageProvider>);
    await screen.findByText("Scheduled draft");
    for (const id of [active.id, "stored-draft", "wall-draft"]) {
      const row = container.querySelector(`[data-automation-source-id="${id}"]`);
      expect(row).toHaveTextContent(/10:30.*PST/);
      expect(row).toHaveTextContent(lang === "en" ? /Nov 18/ : /18 nov/);
    }
    expect(container.querySelector('[data-automation-source-id="unscheduled-draft"]')).toHaveTextContent(t(lang, "admin.eventDraftUnscheduled"));
    fireEvent.click(screen.getByRole("button", { name: t(lang, "admin.showDoorDisplay") }));
    expect(screen.getByRole("dialog").querySelector(".xus-door-display__when")).toHaveTextContent(/10:30.*PST/);
  });

  it.each(["success", "refusal"])("ignores a retired editor's late %s without clearing the new draft", async outcome => {
    let finish;
    const pending = new Promise((resolve, reject) => { finish = outcome === "success" ? resolve : reject; });
    const onNotice = vi.fn();
    const reload = vi.fn();
    const api = { createEvent: vi.fn(() => pending) };
    const editor = key => <LanguageProvider lang="en">
      <EventAuthoringCard key={key} events={[]} api={api} onNotice={onNotice} reload={reload} />
    </LanguageProvider>;
    const { rerender } = render(editor("a"));
    fireEvent.click(screen.getByRole("button", { name: "New meeting" }));
    fireEvent.change(screen.getByLabelText("Web name"), { target: { value: "original-event" } });
    fireEvent.change(screen.getByLabelText("Title"), { target: { value: "Original meeting" } });
    fireEvent.change(screen.getByLabelText("Starts"), { target: { value: "2026-10-20T12:30" } });
    fireEvent.change(screen.getByLabelText("Location"), { target: { value: "Hall" } });
    fireEvent.change(screen.getByLabelText("Summary"), { target: { value: "Original event agenda" } });
    fireEvent.change(screen.getByLabelText("Check-in code (SG-…)"), { target: { value: "SG-ORIGINAL" } });
    fireEvent.submit(screen.getByRole("button", { name: "Save" }).closest("form"));
    expect(api.createEvent).toHaveBeenCalledTimes(1);
    rerender(editor("b"));
    if (!screen.queryByLabelText("Title")) fireEvent.click(screen.getByRole("button", { name: "New meeting" }));
    fireEvent.change(screen.getByLabelText("Title"), { target: { value: "New chapter draft" } });
    await act(async () => { finish(outcome === "success" ? { created: true } : new Error("refused")); });
    expect(screen.getByLabelText("Title")).toHaveValue("New chapter draft");
    expect(onNotice).not.toHaveBeenCalled();
    expect(reload).not.toHaveBeenCalled();
  });

  it("creates, edits, cancels, restores, and deletes through the narrow API", async () => {
    const { api, reload } = setup();

    const activeRow = document.querySelector('[data-automation-source-id="member-meeting"]');
    const eventMenu = activeRow.querySelector("details");
    expect(eventMenu).toHaveClass("xus-action-menu");
    expect(eventMenu.querySelector(":scope > .xus-btnrow")).toBeInTheDocument();
    expect(eventMenu).not.toHaveAttribute("open");
    fireEvent.click(eventMenu.querySelector("summary"));
    expect(eventMenu).toHaveAttribute("open");
    expect(within(activeRow).getByRole("button", { name: "Delete meeting" })).toHaveClass("xus-btn--danger");

    fireEvent.click(screen.getByRole("button", { name: "New meeting" }));
    fireEvent.change(screen.getByLabelText("Web name"), { target: { value: "new-event" } });
    fireEvent.change(screen.getByLabelText("Title"), { target: { value: "New meeting" } });
    fireEvent.change(screen.getByLabelText("Starts"), { target: { value: "2026-08-20T12:30" } });
    fireEvent.change(screen.getByLabelText("Location"), { target: { value: "Hall" } });
    fireEvent.change(screen.getByLabelText("Summary"), { target: { value: "Agenda" } });
    fireEvent.change(screen.getByLabelText("Check-in code (SG-…)"), { target: { value: "SG-NEW" } });
    fireEvent.click(screen.getByLabelText("Share with every campaign in this agency"));
    fireEvent.click(screen.getByLabelText("Share with the whole organization"));
    fireEvent.click(screen.getByRole("button", { name: "Yes, share with the whole organization" }));
    fireEvent.submit(screen.getByRole("button", { name: "Save" }).closest("form"));
    await waitFor(() => expect(api.createEvent).toHaveBeenCalledWith(expect.objectContaining({
      id: "new-event", isPublic: true, isPublicAcrossAgencies: true,
      startsAt: "2026-08-20T16:30:00.000Z",
    })));

    fireEvent.click(screen.getAllByRole("button", { name: "Edit" })[0]);
    expect(eventMenu).not.toHaveAttribute("open");
    fireEvent.change(screen.getByLabelText("Location"), { target: { value: " New hall " } });
    fireEvent.submit(screen.getByRole("button", { name: "Save" }).closest("form"));
    await waitFor(() => expect(api.updateEvent).toHaveBeenCalledWith("member-meeting", expect.objectContaining({
      location: "New hall", startsAt: null, isPublic: null, isPublicAcrossAgencies: null,
    })));

    fireEvent.click(eventMenu.querySelector("summary"));
    expect(eventMenu).toHaveAttribute("open");
    fireEvent.click(screen.getAllByRole("button", { name: "Cancel meeting" })[0]);
    expect(eventMenu).not.toHaveAttribute("open");
    expect(screen.queryByText("Only this date will be cancelled.")).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Why is it cancelled? (optional)"), { target: { value: "Storm" } });
    fireEvent.click(screen.getByRole("button", { name: "Cancel this meeting" }));
    await waitFor(() => expect(api.cancelEvent).toHaveBeenCalledWith("member-meeting", "Storm"));

    const cancelledMenu = document.querySelector('[data-automation-source-id="cancelled-meeting"] details');
    fireEvent.click(cancelledMenu.querySelector("summary"));
    fireEvent.click(await within(cancelledMenu).findByRole("button", { name: "Restore meeting" }));
    await waitFor(() => expect(api.restoreEvent).toHaveBeenCalledWith("cancelled-meeting"));
    await waitFor(() => expect(cancelledMenu).not.toHaveAttribute("open"));

    fireEvent.click(eventMenu.querySelector("summary"));
    fireEvent.click(within(activeRow).getByRole("button", { name: "Delete meeting" }));
    expect(eventMenu).not.toHaveAttribute("open");
    expect(screen.getByRole("button", { name: "Yes, delete it" })).toHaveClass("xus-btn--danger");
    fireEvent.click(screen.getByRole("button", { name: "Yes, delete it" }));
    await waitFor(() => expect(api.deleteEvent).toHaveBeenCalledWith("member-meeting"));
    expect(reload).toHaveBeenCalledTimes(5);
  });

  it.each([
    ["en", "Manage meeting", "Cancel meeting", "Only this date will be cancelled.", "Cancel this meeting"],
    ["es", "Administrar reunión", "Cancelar reunión", "Solo se cancelará esta fecha.", "Cancelar esta reunión"],
  ])("explains the cancellation scope of a recurring meeting in %s", async (lang, manage, cancel, scope, confirm) => {
    const first = { ...active, seriesId: "monthly-members" };
    const second = { ...first, id: "second-member-meeting", startsAt: "2026-09-14T16:00:00Z", startsLabel: "Sep 14, noon" };
    const { api } = setup({}, lang, [first, second]);
    const row = within(document.querySelector('[data-automation-source-id="second-member-meeting"]'));

    fireEvent.click(row.getByText(manage));
    fireEvent.click(row.getByRole("button", { name: cancel }));
    expect(row.getByText(scope)).toBeVisible();
    expect(api.cancelEvent).not.toHaveBeenCalled();

    const confirmButton = row.getByRole("button", { name: confirm });
    expect(confirmButton).toHaveAccessibleDescription(scope);
    fireEvent.click(confirmButton);
    await waitFor(() => expect(api.cancelEvent).toHaveBeenCalledExactlyOnceWith(second.id, ""));
  });

  it.each(["en", "es"])("shows a failed cancellation beside its confirmation in %s", async (lang) => {
    const cancellationError = new DOMException("Request timed out", "TimeoutError");
    const { api, onNotice, reload } = setup({ cancelEvent: vi.fn().mockRejectedValue(cancellationError) }, lang);
    const label = (key) => t(lang, `admin.${key}`);
    fireEvent.click(screen.getByRole("button", { name: label("cancelEvent") }));
    const reason = screen.getByRole("textbox", { name: label("eventCancelReason") });
    const editor = within(reason.closest(".xus-cardbody"));
    const confirm = editor.getByRole("button", { name: label("eventCancelSubmit") });
    fireEvent.change(reason, { target: { value: "Storm" } });
    fireEvent.click(confirm);

    const alert = await editor.findByRole("alert");
    expect(alert).toHaveTextContent(t(lang, "error.requestTimedOut"));
    expect(alert.previousElementSibling).toContainElement(confirm);
    expect(reason).toHaveValue("Storm");
    expect(api.cancelEvent).toHaveBeenCalledExactlyOnceWith(active.id, "Storm");
    expect(onNotice).not.toHaveBeenCalled();
    expect(reload).not.toHaveBeenCalled();
  });

  it.each(["en", "es"])("names an invalid cancellation reason in %s", async (lang) => {
    const cancellationError = Object.assign(new Error("invalid cancellation reason"), { code: "22023" });
    const { api } = setup({ cancelEvent: vi.fn().mockRejectedValue(cancellationError) }, lang);
    const label = (key) => t(lang, `admin.${key}`);
    fireEvent.click(screen.getByRole("button", { name: label("cancelEvent") }));
    const reason = screen.getByRole("textbox", { name: label("eventCancelReason") });
    fireEvent.change(reason, { target: { value: "Storm" } });
    fireEvent.click(screen.getByRole("button", { name: label("eventCancelSubmit") }));
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(t(lang, "admin.eventCancelReasonInvalid"));
    expect(alert).not.toHaveTextContent("invalid cancellation reason");
  });

  it.each(["en", "es"])("shows a confirmed cancellation on its event row in %s", async (lang) => {
    const { api, onNotice, reload } = setup({}, lang);
    const label = (key) => t(lang, `admin.${key}`);
    const row = document.querySelector('[data-automation-source-id="member-meeting"]');
    fireEvent.click(within(row).getByRole("button", { name: label("cancelEvent") }));
    const reason = within(row).getByRole("textbox", { name: label("eventCancelReason") });
    fireEvent.change(reason, { target: { value: "Storm" } });
    fireEvent.click(within(row).getByRole("button", { name: label("eventCancelSubmit") }));

    const receipt = await within(row).findByText(label("eventCancelled"));
    // The rest of a very large chapter may still have to hear of it (#16097).
    expect(receipt).not.toHaveTextContent(/has been told|ya se avisó/);
    expect(receipt).toHaveAttribute("aria-live", "polite");
    expect(screen.getAllByText(label("eventCancelled"))).toHaveLength(1);
    expect(reason).not.toBeInTheDocument();
    expect(api.cancelEvent).toHaveBeenCalledExactlyOnceWith(active.id, "Storm");
    expect(onNotice).not.toHaveBeenCalled();
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it.each([true, false])("reports a successful cancellation once when past events are hidden (editor dismissed: %s)", async (dismiss) => {
    const pending = Promise.withResolvers();
    const { api, onNotice, reload } = setup({ cancelEvent: vi.fn().mockReturnValue(pending.promise) });
    const row = document.querySelector('[data-automation-source-id="member-meeting"]');
    fireEvent.click(within(row).getByRole("button", { name: "Cancel meeting" }));
    fireEvent.click(within(row).getByRole("button", { name: "Cancel this meeting" }));
    if (dismiss) fireEvent.click(screen.getByRole("button", { name: "Keep it" }));
    fireEvent.click(screen.getByRole("button", { name: "Hide past meetings" }));
    expect(row.isConnected).toBe(!dismiss);

    await act(async () => pending.resolve({ changed: true }));

    expect(api.cancelEvent).toHaveBeenCalledExactlyOnceWith(active.id, "");
    expect(row).not.toBeInTheDocument();
    expect(onNotice).toHaveBeenCalledExactlyOnceWith(t("en", "admin.eventCancelled"));
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("reports a failed cancellation once after the person dismisses the editor", async () => {
    const pending = Promise.withResolvers();
    const { api, onNotice, reload } = setup({ cancelEvent: vi.fn().mockReturnValue(pending.promise) });
    fireEvent.click(screen.getByRole("button", { name: "Cancel meeting" }));
    const reason = screen.getByRole("textbox", { name: "Why is it cancelled? (optional)" });
    fireEvent.change(reason, { target: { value: "Storm" } });
    fireEvent.click(screen.getByRole("button", { name: "Cancel this meeting" }));
    expect(api.cancelEvent).toHaveBeenCalledExactlyOnceWith(active.id, "Storm");
    fireEvent.click(screen.getByRole("button", { name: "Keep it" }));
    expect(reason).not.toBeInTheDocument();

    await act(async () => { pending.reject(new DOMException("Request timed out", "TimeoutError")); });

    expect(onNotice).toHaveBeenCalledExactlyOnceWith(t("en", "error.requestTimedOut"));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(reload).not.toHaveBeenCalled();
  });

  it.each([
    ["en", "event_has_attendance", /check-ins/],
    ["es", "event_has_attendance", /registros de entrada/],
    // #16097: a very large chapter is still hearing of the cancellation.
    ["en", "event_people_being_told", /People are still being told that this meeting was cancelled\. Try again in a few minutes\./],
    ["es", "event_people_being_told", /Todavía se está avisando a las personas de que esta reunión se canceló\. Inténtalo de nuevo en unos minutos\./],
  ])("shows a refused deletion beside its confirmation in %s (%s)", async (lang, token, sentence) => {
    const { api, onNotice, reload } = setup({
      deleteEvent: vi.fn().mockRejectedValue({ code: "22023", details: token }),
    }, lang);
    const label = (key) => t(lang, `admin.${key}`);
    const row = document.querySelector('[data-automation-source-id="member-meeting"]');
    fireEvent.click(row.querySelector(".xus-action-menu summary"));
    fireEvent.click(within(row).getByRole("button", { name: label("deleteEvent") }));
    const confirm = within(row).getByRole("button", { name: label("eventDeleteSubmit") });

    fireEvent.click(confirm);

    const alert = await within(row).findByRole("alert");
    expect(alert).toHaveTextContent(sentence);
    expect(alert).not.toHaveTextContent(/rpcError|event_/);
    expect(alert.previousElementSibling).toContainElement(confirm);
    expect(api.deleteEvent).toHaveBeenCalledExactlyOnceWith(active.id);
    expect(onNotice).not.toHaveBeenCalled();
    expect(reload).not.toHaveBeenCalled();
  });

  it.each(["en", "es"])("shows a confirmed restore on its event row in %s", async (lang) => {
    const { api, onNotice, reload } = setup({}, lang);
    const row = document.querySelector('[data-automation-source-id="cancelled-meeting"]');
    const menu = row.querySelector(".xus-action-menu");
    fireEvent.click(menu.querySelector("summary"));
    fireEvent.click(await within(menu).findByRole("button", { name: t(lang, "admin.restoreEvent") }));

    const message = t(lang, "admin.eventRestored");
    const receipt = await within(row).findByText(message);
    expect(receipt).toHaveAttribute("aria-live", "polite");
    expect(within(menu).queryByText(message)).not.toBeInTheDocument();
    expect(screen.getAllByText(message)).toHaveLength(1);
    expect(onNotice).not.toHaveBeenCalled();
    expect(api.restoreEvent).toHaveBeenCalledExactlyOnceWith(cancelled.id);
    expect(reload).toHaveBeenCalledTimes(1);
    expect(menu).not.toHaveAttribute("open");
  });

  it("reports a successful restore once if the event row was left while it was in flight", async () => {
    const pending = Promise.withResolvers();
    const { api, onNotice, reload } = setup({ restoreEvent: vi.fn().mockReturnValue(pending.promise) });
    const row = document.querySelector('[data-automation-source-id="cancelled-meeting"]');
    const menu = row.querySelector(".xus-action-menu");
    fireEvent.click(menu.querySelector("summary"));
    fireEvent.click(await within(menu).findByRole("button", { name: "Restore meeting" }));
    expect(api.restoreEvent).toHaveBeenCalledExactlyOnceWith(cancelled.id);
    fireEvent.click(screen.getByRole("button", { name: "Hide past meetings" }));
    expect(row).not.toBeInTheDocument();

    await act(async () => pending.resolve({ changed: true }));
    expect(onNotice).toHaveBeenCalledExactlyOnceWith("Meeting restored.");
    expect(reload).toHaveBeenCalledTimes(1);
    expect(screen.queryByText("Meeting restored.")).not.toBeInTheDocument();
  });

  it.each(["en", "es"])("shows a failed restore beside the Restore meeting button in %s", async (lang) => {
    const { api, onNotice, reload } = setup({
      restoreEvent: vi.fn().mockRejectedValue(new DOMException("Request timed out", "TimeoutError")),
    }, lang);
    const row = document.querySelector('[data-automation-source-id="cancelled-meeting"]');
    const menu = row.querySelector(".xus-action-menu");
    fireEvent.click(menu.querySelector("summary"));
    const restore = await within(menu).findByRole("button", { name: t(lang, "admin.restoreEvent") });

    fireEvent.click(restore);

    const alert = await within(menu).findByRole("alert");
    expect(alert).toHaveTextContent(t(lang, "error.requestTimedOut"));
    expect(restore.nextElementSibling).toBe(alert);
    expect(menu).toHaveAttribute("open");
    expect(api.restoreEvent).toHaveBeenCalledExactlyOnceWith(cancelled.id);
    expect(onNotice).not.toHaveBeenCalled();
    expect(reload).not.toHaveBeenCalled();
  });

  it("reports a refused deletion once after the person closes its confirmation", async () => {
    const pending = Promise.withResolvers();
    const { api, onNotice, reload } = setup({ deleteEvent: vi.fn().mockReturnValue(pending.promise) });
    const row = document.querySelector('[data-automation-source-id="member-meeting"]');
    fireEvent.click(row.querySelector(".xus-action-menu summary"));
    fireEvent.click(within(row).getByRole("button", { name: "Delete meeting" }));
    const confirm = within(row).getByRole("button", { name: "Yes, delete it" });
    fireEvent.click(confirm);
    expect(api.deleteEvent).toHaveBeenCalledExactlyOnceWith(active.id);
    fireEvent.click(within(row).getByRole("button", { name: "Keep it" }));
    expect(confirm).not.toBeInTheDocument();

    await act(async () => { pending.reject({ code: "22023", details: "event_has_attendance" }); });

    expect(onNotice).toHaveBeenCalledExactlyOnceWith(t("en", "rpcError.event_has_attendance"));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(reload).not.toHaveBeenCalled();
  });

  it("reports a failed restore once after the person closes and reopens the menu", async () => {
    const pending = Promise.withResolvers();
    const { api, onNotice, reload } = setup({ restoreEvent: vi.fn().mockReturnValue(pending.promise) });
    const row = document.querySelector('[data-automation-source-id="cancelled-meeting"]');
    const menu = row.querySelector(".xus-action-menu");
    const summary = menu.querySelector("summary");
    fireEvent.click(summary);
    const restore = await within(menu).findByRole("button", { name: "Restore meeting" });
    fireEvent.click(restore);
    expect(api.restoreEvent).toHaveBeenCalledExactlyOnceWith(cancelled.id);
    if (menu.open) fireEvent.click(summary);
    fireEvent(menu, new Event("toggle"));
    fireEvent.click(summary);
    fireEvent(menu, new Event("toggle"));

    await act(async () => { pending.reject(new DOMException("Request timed out", "TimeoutError")); });

    expect(onNotice).toHaveBeenCalledExactlyOnceWith(t("en", "error.requestTimedOut"));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(reload).not.toHaveBeenCalled();
  });

  it("reports translated failures and supports no-change lifecycle results", async () => {
    const onNotice = vi.fn();
    const api = {
      createEvent: vi.fn(), updateEvent: vi.fn(),
      cancelEvent: vi.fn().mockResolvedValue({ changed: false }),
      restoreEvent: vi.fn().mockResolvedValue({ changed: false }),
      deleteEvent: vi.fn().mockRejectedValue({ details: "event_has_attendance" }),
    };
    render(
      <LanguageProvider lang="en">
        <EventAuthoringCard events={[active, cancelled]} api={api} onNotice={onNotice} reload={vi.fn()} />
      </LanguageProvider>,
    );
    openPastEvents();
    fireEvent.click(screen.getAllByRole("button", { name: "Cancel meeting" })[0]);
    fireEvent.click(screen.getByRole("button", { name: "Cancel this meeting" }));
    const activeRow = document.querySelector('[data-automation-source-id="member-meeting"]');
    const cancelReceipt = await within(activeRow).findByText("Nothing changed.");
    expect(cancelReceipt).toHaveAttribute("aria-live", "polite");
    const cancelledMenu = document.querySelector('[data-automation-source-id="cancelled-meeting"] .xus-action-menu');
    fireEvent.click(cancelledMenu.querySelector("summary"));
    fireEvent.click(await within(cancelledMenu).findByRole("button", { name: "Restore meeting" }));
    const restoreReceipt = await within(cancelledMenu.closest("[data-automation-source-id]")).findByText("Nothing changed.");
    expect(restoreReceipt).toHaveAttribute("aria-live", "polite");
    expect(onNotice).not.toHaveBeenCalled();
    fireEvent.click(screen.getAllByRole("button", { name: "Delete meeting" })[0]);
    fireEvent.click(screen.getByRole("button", { name: "Yes, delete it" }));
    const attendanceGuidance = t("en", "rpcError.event_has_attendance");
    expect(await screen.findByRole("alert")).toHaveTextContent(attendanceGuidance);
    expect(attendanceGuidance).not.toBe("rpcError.event_has_attendance");
    expect(onNotice).not.toHaveBeenCalled();
  });

  it("suppresses the empty copy while loading and restores it after", () => {
    const emptyGuidance = "No campaign meetings yet. To add one, choose New meeting.";
    const { rerender } = render(
      <LanguageProvider lang="en">
        <EventAuthoringCard events={[]} api={{}} onNotice={vi.fn()} reload={vi.fn()} emptyKey="eventsDesk.empty" loading />
      </LanguageProvider>,
    );
    expect(screen.getByRole("status")).toHaveTextContent("Loading meetings");
    expect(screen.queryByText(emptyGuidance)).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "New meeting" })).toBeInTheDocument();
    rerender(
      <LanguageProvider lang="en">
        <EventAuthoringCard events={[]} api={{}} onNotice={vi.fn()} reload={vi.fn()} emptyKey="eventsDesk.empty" loading={false} />
      </LanguageProvider>,
    );
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
    expect(screen.getByText(emptyGuidance)).toBeInTheDocument();
  });
});

// BUG-UG-WEB-EVENTS-MANAGE-BUTTON-FAR-FROM-TITLE-20261002 (the
// owner's September example 1): the event text block grew to fill the row
// (.xus-emain flex 1 1 220px) and the row spread its children apart, so
// "Manage meeting" sat at the far edge of the card on /m/events-desk and
// /m/admin/events. The text block now takes only the width its lines need,
// capped, and the action follows it.
describe("event row action placement", () => {
  it("puts Manage meeting right after the event's text block in the same row group", () => {
    const unmountStyles = mountStylesheets();
    try {
      setup();
      for (const summary of screen.getAllByText("Manage meeting")) {
        const menu = summary.closest("details");
        const row = menu.parentElement;
        expect(row).toHaveClass("xus-etop", "xus-etop--event");
        const main = menu.previousElementSibling;
        expect(main).toHaveClass("xus-emain");
        expect(main.querySelector(".xus-etitle")).not.toBeNull();
        expect(row.children).toHaveLength(2);
        // The row no longer spreads its children to the two edges...
        expect(getComputedStyle(row).justifyContent).not.toBe("space-between");
        // ...and the text block does not grow to push the action away.
        expect(getComputedStyle(main).flexGrow).toBe("0");
        // jsdom 31 resolves the declared 30rem against the default 16px root.
        expect(getComputedStyle(main).maxWidth).toBe("480px");
      }
      expect(declaredFor(".xus-etop")).not.toMatch(/space-between/);
    } finally {
      unmountStyles();
    }
  });
});
