import { useState } from "react";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { StewardAppointmentsPanel } from "../src/components/StewardAppointmentsPanel.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { localeFor, t } from "../src/lib/i18n.js";
import { MemberApiError } from "../src/lib/memberApi.js";
import { loadCalendarOAuthStatus, startCalendarOAuth } from "../src/lib/calendarOAuthClient.js";
import { expectHeldWriteFocus } from "./helpers/busyWriteFocus.js";

// A SpokenMessage that says something now (#17086).
const SPOKEN = (_text, node) => node.matches('[aria-live="polite"][aria-atomic="true"]:not(:empty)');

const stateWrites = vi.hoisted(() => ({ active: false, calls: [] }));
vi.mock("react", async (importOriginal) => {
  const react = await importOriginal();
  return {
    ...react,
    useState(initial) {
      const [value, setValue] = react.useState(initial);
      const trackedSetValue = react.useCallback((next) => {
        if (stateWrites.active) stateWrites.calls.push(next);
        return setValue(next);
      }, [setValue]);
      return [value, trackedSetValue];
    },
  };
});

// One future booking (cancel is the only offered action) and one that already
// ended (outcome marking unlocks). An ended row in `upcoming` is the REAL
// contract, not a fixture convenience: get_steward_appointments keeps every
// still-confirmed row there — including ended-but-unmarked ones — precisely so
// the desk's completed/no-show buttons are reachable (sol-review HIGH; the
// first cut filtered ended rows into `recent`, where no action existed).
// Far-flung years keep the now() partition stable for a decade of CI.
const desk = {
  schedule: { timezone: "America/New_York", minNoticeMinutes: 240, bufferBeforeMinutes: 10, bufferAfterMinutes: 10, maxPerDay: 6, accepting: true },
  windows: [{ id: "w1", weekday: 2, startMinute: 540, endMinute: 720 }],
  blackouts: [{ id: "b1", startDate: "2036-08-24", endDate: "2036-08-28" }],
  connections: [],
  upcoming: [
    { id: "sa-1", memberName: "Jordan Mills", type: "grievance_followup", durationMinutes: 30, startsAt: "2036-08-06T13:30:00Z", endsAt: "2036-08-06T14:00:00Z", status: "confirmed", reasonCategory: "discipline", routedVia: "steward" },
    { id: "sa-2", memberName: "Ava Ramos", type: "office_hours", durationMinutes: 20, startsAt: "2020-01-06T15:00:00Z", endsAt: "2020-01-06T15:20:00Z", status: "confirmed", reasonCategory: "scheduling", routedVia: "chapter" },
  ],
  recent: [
    { id: "sa-3", memberName: "Jordan Bell", type: "office_hours", durationMinutes: 30, startsAt: "2026-07-18T16:00:00Z", status: "no_show" },
  ],
  stats: { noShows30d: 1, completed30d: 4 },
};

function fakeApi(overrides = {}) {
  return {
    loadAppointments: vi.fn().mockResolvedValue(JSON.parse(JSON.stringify(desk))),
    markOutcome: vi.fn().mockResolvedValue({}),
    cancelAppointment: vi.fn().mockResolvedValue({}),
    slots: vi.fn().mockResolvedValue({ slots: [{ startsAt: "2036-08-20T14:00:00Z" }] }),
    rescheduleAppointment: vi.fn().mockResolvedValue({}),
    setSchedule: vi.fn().mockResolvedValue({}),
    setWindows: vi.fn().mockResolvedValue({}),
    addBlackout: vi.fn().mockResolvedValue({}),
    archiveBlackout: vi.fn().mockResolvedValue({}),
    requestConnection: vi.fn().mockResolvedValue({}),
    removeConnection: vi.fn().mockResolvedValue({}),
    ...overrides,
  };
}

function NoticeHarness({ api }) {
  const [notice, setNotice] = useState("");
  return (
    <>
      <StewardAppointmentsPanel api={api} onNotice={setNotice} />
      {notice && <p data-testid="notice" role="alert">{notice}</p>}
    </>
  );
}

describe("steward appointments panel", () => {
  it("keeps the accepting control in the dedicated switch wrapper", async () => {
    render(<StewardAppointmentsPanel api={fakeApi()} onNotice={vi.fn()} />);
    fireEvent.click(await screen.findByRole("button", { name: "Availability" }));
    const accepting = await screen.findByRole("checkbox", { name: "Workers can book time with me" });
    expect(accepting.closest("label")).toHaveClass("mappt-toggle");
  });

  it("renders the desk with outcome actions only on ended appointments", async () => {
    render(<StewardAppointmentsPanel api={fakeApi()} onNotice={vi.fn()} />);
    await waitFor(() => expect(screen.getByText("Jordan Mills")).toBeInTheDocument());
    // The 30-day tally makes no-show tracking a visible number, not a hidden flag.
    expect(screen.getByText(/4 completed · 1 no-shows/)).toBeInTheDocument();
    // Future booking: cancel only. Ended booking: completed/no-show only.
    expect(screen.getAllByRole("button", { name: "Cancel" })).toHaveLength(1);
    expect(screen.getAllByRole("button", { name: "Completed" })).toHaveLength(1);
    expect(screen.getByRole("button", { name: "No-show" })).toBeInTheDocument();
    // The recent record carries its outcome chip.
    expect(screen.getByText("Jordan Bell")).toBeInTheDocument();
  });

  // BUG-UG-STEWARD-APPOINTMENTS-FUTURE-CANCELLATIONS-UNDER-RECENT-20261125
  // (demo walk row 81): get_steward_appointments puts every cancelled booking
  // in `recent`, newest start first, so a cancellation dated ahead led the
  // list under "Recent". It now sits under its own heading, above the history.
  it.each([
    ["en", "Cancelled upcoming one-on-ones", "Recent", "Cancelled"],
    ["es", "Reuniones individuales próximas canceladas", "Recientes", "Cancelada"],
  ])("lists cancellations dated ahead apart from recent history (%s)", async (lang, aheadTitle, recentTitle, cancelledChip) => {
    const withCancellations = {
      ...desk,
      recent: [
        { id: "sa-10", memberName: "Rosa Lindqvist", type: "contract_questions", durationMinutes: 30, startsAt: "2036-09-03T15:00:00Z", endsAt: "2036-09-03T15:30:00Z", status: "cancelled", place: "Union hall, room 2" },
        { id: "sa-11", memberName: "Tomas Ekberg", type: "office_hours", durationMinutes: 30, startsAt: "2036-08-27T15:00:00Z", endsAt: "2036-08-27T15:30:00Z", status: "cancelled" },
        { id: "sa-12", memberName: "Priya Nandakumar", type: "office_hours", durationMinutes: 30, startsAt: "2020-03-02T15:00:00Z", endsAt: "2020-03-02T15:30:00Z", status: "cancelled" },
        { id: "sa-3", memberName: "Jordan Bell", type: "office_hours", durationMinutes: 30, startsAt: "2020-02-18T16:00:00Z", status: "no_show" },
      ],
    };
    const api = fakeApi({ loadAppointments: vi.fn().mockResolvedValue(withCancellations) });
    const view = render(<LanguageProvider lang={lang}><StewardAppointmentsPanel api={api} onNotice={vi.fn()} /></LanguageProvider>);
    await screen.findByText("Rosa Lindqvist");
    const heads = [...view.container.querySelectorAll(".mappt-recent-head")].map((node) => node.textContent);
    expect(heads).toEqual([aheadTitle, recentTitle]);
    // Reading order: the heading for cancellations ahead, its two rows, then
    // "Recent" with the past cancellation and the no-show.
    const order = [aheadTitle, "Rosa Lindqvist", "Tomas Ekberg", recentTitle, "Priya Nandakumar", "Jordan Bell"]
      .map((text) => screen.getByText(text));
    for (let index = 1; index < order.length; index++) {
      expect(order[index - 1].compareDocumentPosition(order[index]) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    }
    expect(within(screen.getByText("Rosa Lindqvist").closest(".cwk-row")).getByText(cancelledChip)).toBeInTheDocument();
    expect(screen.getByText("Union hall, room 2")).toBeInTheDocument();
  });

  it("keeps the single Recent heading when nothing cancelled is dated ahead", async () => {
    const view = render(<StewardAppointmentsPanel api={fakeApi()} onNotice={vi.fn()} />);
    await screen.findByText("Jordan Bell");
    expect([...view.container.querySelectorAll(".mappt-recent-head")].map((node) => node.textContent)).toEqual(["Recent"]);
  });

  it.each(["en", "es"])("shows a failed cancellation beside the booking's Cancel button in %s", async (lang) => {
    const api = fakeApi({ cancelAppointment: vi.fn().mockRejectedValue(new Error("Cancellation refused")) });
    const onNotice = vi.fn();
    render(<LanguageProvider lang={lang}><StewardAppointmentsPanel api={api} onNotice={onNotice} /></LanguageProvider>);
    const booking = (await screen.findByText("Jordan Mills")).closest(".cwk-row");
    const otherBooking = screen.getByText("Ava Ramos").closest(".cwk-row");
    const cancel = within(booking).getByRole("button", { name: t(lang, "appt.cancel") });
    const initialReads = api.loadAppointments.mock.calls.length;

    fireEvent.click(cancel);

    const alert = await within(booking).findByRole("alert");
    expect(alert).toHaveTextContent(t(lang, "steward.actionFailed"));
    expect(alert.previousElementSibling).toContainElement(cancel);
    expect(within(otherBooking).queryByRole("alert")).not.toBeInTheDocument();
    expect(api.cancelAppointment).toHaveBeenCalledExactlyOnceWith("sa-1");
    expect(api.loadAppointments).toHaveBeenCalledTimes(initialReads);
    expect(onNotice).not.toHaveBeenCalled();
  });

  it("reports a failed cancellation once if the appointments desk closes while saving", async () => {
    const pending = Promise.withResolvers();
    const api = fakeApi({ cancelAppointment: vi.fn().mockReturnValue(pending.promise) });
    const onNotice = vi.fn();
    const { rerender } = render(<StewardAppointmentsPanel api={api} onNotice={onNotice} />);
    const booking = (await screen.findByText("Jordan Mills")).closest(".cwk-row");
    fireEvent.click(within(booking).getByRole("button", { name: "Cancel" }));
    expect(api.cancelAppointment).toHaveBeenCalledExactlyOnceWith("sa-1");

    rerender(<p>Steward dashboard</p>);
    expect(booking).not.toBeInTheDocument();
    await act(async () => { pending.reject(new Error("Cancellation refused")); });

    expect(onNotice).toHaveBeenCalledExactlyOnceWith(t("en", "steward.actionFailed"));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("reports a refused outcome once if the appointment row goes away", async () => {
    const pending = Promise.withResolvers();
    const api = fakeApi({ markOutcome: vi.fn().mockReturnValue(pending.promise) });
    const onNotice = vi.fn();
    const { rerender } = render(<StewardAppointmentsPanel api={api} onNotice={onNotice} />);
    fireEvent.click(await screen.findByRole("button", { name: "Completed" }));

    rerender(<p>Steward dashboard</p>);
    await act(async () => { pending.reject(new Error("Outcome refused")); });

    expect(api.markOutcome).toHaveBeenCalledExactlyOnceWith("sa-2", "completed");
    expect(onNotice).toHaveBeenCalledExactlyOnceWith(t("en", "steward.actionFailed"));
  });

  it("marks an ended appointment as a no-show", async () => {
    const api = fakeApi();
    const onNotice = vi.fn();
    render(<StewardAppointmentsPanel api={api} onNotice={onNotice} />);
    await waitFor(() => expect(screen.getByRole("button", { name: "No-show" })).toBeInTheDocument());
    fireEvent.click(screen.getByRole("button", { name: "No-show" }));
    await waitFor(() => expect(api.markOutcome).toHaveBeenCalledWith("sa-2", "no_show"));
    await waitFor(() => expect(onNotice).toHaveBeenCalledWith("Marked as no-show"));
  });

  it.each(["en", "es"])("confirms a new appointment time in the proposal dialog (%s)", async (lang) => {
    const refresh = Promise.withResolvers();
    const write = Promise.withResolvers();
    const api = fakeApi({
      loadAppointments: vi.fn().mockResolvedValueOnce(desk).mockReturnValueOnce(refresh.promise),
      rescheduleAppointment: vi.fn().mockReturnValue(write.promise),
    });
    const onNotice = vi.fn();
    render(<LanguageProvider lang={lang}><StewardAppointmentsPanel api={api} onNotice={onNotice} /></LanguageProvider>);
    const opener = await screen.findByRole("button", { name: t(lang, "appt.proposeTime") });
    opener.focus();
    fireEvent.click(opener);
    const dialog = screen.getByRole("dialog");
    await waitFor(() => expect(api.slots).toHaveBeenCalledWith(expect.objectContaining({
      type: "grievance_followup", duration: 30,
    })));
    fireEvent.click(await within(dialog).findByRole("button", { name: /aug|ago/i }));
    const submit = within(dialog).getByRole("button", { name: t(lang, "appt.rescheduleConfirm") });
    submit.focus();
    fireEvent.click(submit);
    expect(api.rescheduleAppointment).toHaveBeenCalledExactlyOnceWith("sa-1", "2036-08-20T14:00:00Z");
    expect(submit).toHaveFocus();
    const replacement = { ...desk.upcoming[0], id: "replacement", startsAt: "2036-08-20T14:00:00Z", endsAt: "2036-08-20T14:30:00Z" };
    await act(async () => { write.resolve({ id: replacement.id }); });

    const receipt = t(lang, "appt.proposedTime");
    expect(within(dialog).getByText(SPOKEN)).toHaveTextContent(receipt);
    expect(submit).toHaveAccessibleName(t(lang, "dialogs.close"));
    expect(submit).toHaveAccessibleDescription(receipt);
    expect(submit).toHaveFocus();
    expect(onNotice).not.toHaveBeenCalled();

    const finishRefresh = async () => {
      await act(async () => { refresh.resolve({ ...desk, upcoming: [replacement, desk.upcoming[1]] }); });
      expect(opener).not.toBeInTheDocument();
    };
    if (lang === "es") await finishRefresh();
    fireEvent.click(submit);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(api.rescheduleAppointment).toHaveBeenCalledTimes(1);
    const appointmentDesk = screen.getByRole("region", { name: t(lang, "appt.deskTitle") });
    expect(appointmentDesk).toHaveFocus();
    if (lang === "en") await finishRefresh();
    expect(appointmentDesk).toHaveFocus();
  });

  it("uses the page notice if a proposal succeeds after the dialog was dismissed", async () => {
    const pending = Promise.withResolvers();
    const api = fakeApi({ rescheduleAppointment: vi.fn().mockReturnValue(pending.promise) });
    const onNotice = vi.fn();
    render(<StewardAppointmentsPanel api={api} onNotice={onNotice} />);
    const opener = await screen.findByRole("button", { name: "Propose new time" });
    opener.focus();
    fireEvent.click(opener);
    const dialog = screen.getByRole("dialog");
    fireEvent.click(await within(dialog).findByRole("button", { name: /Aug/ }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Confirm new time" }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Keep it" }));

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(opener).toHaveFocus();
    await act(async () => { pending.resolve({ id: "replacement" }); });
    expect(onNotice).toHaveBeenCalledExactlyOnceWith("New time proposed");
    expect(api.loadAppointments).toHaveBeenCalledTimes(2);
  });

  it("keeps a refused proposal open with the selected time ready to retry", async () => {
    const api = fakeApi({ rescheduleAppointment: vi.fn().mockRejectedValue(new Error("Slot already taken")) });
    const onNotice = vi.fn();
    render(<StewardAppointmentsPanel api={api} onNotice={onNotice} />);
    fireEvent.click(await screen.findByRole("button", { name: "Propose new time" }));
    const dialog = screen.getByRole("dialog");
    const slot = await within(dialog).findByRole("button", { name: /Aug/ });
    fireEvent.click(slot);
    fireEvent.click(within(dialog).getByRole("button", { name: "Confirm new time" }));

    expect(await within(dialog).findByRole("alert")).toHaveTextContent("Couldn't propose the new time.");
    expect(within(dialog).queryByText("New time proposed")).not.toBeInTheDocument();
    expect(slot).toHaveAttribute("aria-pressed", "true");
    expect(within(dialog).getByRole("button", { name: "Confirm new time" })).toBeEnabled();
    expect(onNotice).not.toHaveBeenCalled();
  });

  it("saves availability: settings then the whole weekly window set", async () => {
    const api = fakeApi();
    render(<StewardAppointmentsPanel api={api} onNotice={vi.fn()} />);
    await waitFor(() => expect(screen.getByRole("button", { name: "Availability" })).toBeInTheDocument());
    fireEvent.click(screen.getByRole("button", { name: "Availability" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Save availability" })).toBeInTheDocument());
    fireEvent.click(screen.getByRole("button", { name: "Save availability" }));
    await waitFor(() => expect(api.setSchedule).toHaveBeenCalled());
    expect(api.setSchedule.mock.calls[0][0]).toMatchObject({ timezone: "America/New_York", accepting: true });
    // The editor submits the full replace-all window list, minutes-since-midnight.
    expect(api.setWindows).toHaveBeenCalledWith([{ weekday: 2, startMinute: 540, endMinute: 720 }]);
  });

  it.each([
    ["en", "Availability", "Save availability", "Availability saved"],
    ["es", "Disponibilidad", "Guardar disponibilidad", "Disponibilidad guardada"],
  ])("confirms a saved schedule beside the availability control (%s)", async (lang, openerName, saveName, receipt) => {
    const api = fakeApi();
    const onNotice = vi.fn();
    const { rerender } = render(<LanguageProvider lang={lang}><StewardAppointmentsPanel api={api} onNotice={onNotice} /></LanguageProvider>);
    const opener = await screen.findByRole("button", { name: openerName });
    fireEvent.click(opener);
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: saveName }));

    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(within(opener.parentElement).getByText(SPOKEN)).toHaveTextContent(receipt);
    expect(opener).toHaveFocus();
    expect(opener).toHaveAccessibleDescription(receipt);
    expect(onNotice).not.toHaveBeenCalled();

    const otherApi = fakeApi();
    rerender(<LanguageProvider lang={lang}><StewardAppointmentsPanel api={otherApi} onNotice={onNotice} /></LanguageProvider>);
    await waitFor(() => expect(otherApi.loadAppointments).toHaveBeenCalled());
    expect(screen.queryByText(receipt)).not.toBeInTheDocument();
  });

  it("rejects overlapping weekly hours before changing the saved settings", async () => {
    const api = fakeApi();
    render(<StewardAppointmentsPanel api={api} onNotice={vi.fn()} />);
    fireEvent.click(await screen.findByRole("button", { name: "Availability" }));
    fireEvent.click(within(screen.getByRole("group", { name: "Tuesday" })).getByRole("button", { name: "Add hours" }));
    fireEvent.click(screen.getByRole("button", { name: "Save availability" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Hours on the same day must not overlap.");
    expect(api.setSchedule).not.toHaveBeenCalled();
    expect(api.setWindows).not.toHaveBeenCalled();
  });

  it("submits edited hours and their actual weekday after removing a different day's hours", async () => {
    const api = fakeApi();
    render(<StewardAppointmentsPanel api={api} onNotice={vi.fn()} />);
    fireEvent.click(await screen.findByRole("button", { name: "Availability" }));
    const tuesday = within(screen.getByRole("group", { name: "Tuesday" }));
    fireEvent.click(tuesday.getByRole("button", { name: "Remove window" }));
    const thursday = within(screen.getByRole("group", { name: "Thursday" }));
    fireEvent.click(thursday.getByRole("button", { name: "Add hours" }));
    fireEvent.change(thursday.getByLabelText("Start"), { target: { value: "13:00" } });
    fireEvent.change(thursday.getByLabelText("End"), { target: { value: "14:00" } });
    fireEvent.click(screen.getByRole("checkbox", { name: "Workers can book time with me" }));
    fireEvent.click(screen.getByRole("button", { name: "Save availability" }));
    await waitFor(() => expect(api.setWindows).toHaveBeenCalledWith([{ weekday: 4, startMinute: 780, endMinute: 840 }]));
    expect(api.setSchedule).toHaveBeenCalledWith(expect.objectContaining({ accepting: false }));
  });

  it("validates a newly overlapping end-time edit before either write", async () => {
    const api = fakeApi();
    render(<StewardAppointmentsPanel api={api} onNotice={vi.fn()} />);
    fireEvent.click(await screen.findByRole("button", { name: "Availability" }));
    const tuesday = within(screen.getByRole("group", { name: "Tuesday" }));
    fireEvent.click(tuesday.getByRole("button", { name: "Add hours" }));
    fireEvent.change(tuesday.getAllByLabelText("Start")[1], { target: { value: "13:00" } });
    fireEvent.change(tuesday.getAllByLabelText("End")[1], { target: { value: "14:00" } });
    fireEvent.change(tuesday.getAllByLabelText("End")[0], { target: { value: "13:30" } });
    fireEvent.click(screen.getByRole("button", { name: "Save availability" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Hours on the same day must not overlap.");
    expect(api.setSchedule).not.toHaveBeenCalled();
    expect(api.setWindows).not.toHaveBeenCalled();
  });

  it("reports a partial save when settings succeed but the hours are refused", async () => {
    const api = fakeApi({ setWindows: vi.fn().mockRejectedValue(new MemberApiError("Availability", { code: "42501", message: "private backend detail" })) });
    const onNotice = vi.fn();
    render(<StewardAppointmentsPanel api={api} onNotice={onNotice} />);
    fireEvent.click(await screen.findByRole("button", { name: "Availability" }));
    fireEvent.click(screen.getByRole("button", { name: "Save availability" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Settings saved, but weekly hours could not be confirmed.");
    // Focus moves in a passive effect after the alert commits; await it.
    await waitFor(() => expect(screen.getByRole("alert")).toHaveFocus());
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(screen.queryByText(/private backend detail/)).not.toBeInTheDocument();
    expect(onNotice).not.toHaveBeenCalled();
  });

  // The schedule write committed, so the desk must
  // reload to it before the partial outcome, or a later reopen resends the old
  // schedule over the commit. The sheet stays open with the hour edits.
  it("reloads the desk to the committed schedule after a partial save", async () => {
    const api = fakeApi({ setWindows: vi.fn().mockRejectedValue(new MemberApiError("Availability", { code: "42501", message: "private backend detail" })) });
    render(<StewardAppointmentsPanel api={api} onNotice={vi.fn()} />);
    fireEvent.click(await screen.findByRole("button", { name: "Availability" }));
    await waitFor(() => expect(api.loadAppointments).toHaveBeenCalledTimes(1));
    api.loadAppointments.mockResolvedValueOnce({ ...JSON.parse(JSON.stringify(desk)), schedule: { ...desk.schedule, accepting: false } });
    fireEvent.click(screen.getByRole("button", { name: "Save availability" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Settings saved, but weekly hours could not be confirmed.");
    expect(api.loadAppointments).toHaveBeenCalledTimes(2);
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });

  // When the refresh after a partial save also fails,
  // the committed schedule still lands on the desk, so closing and reopening
  // the editor cannot resubmit the previous schedule over it.
  it("keeps the committed schedule on the desk when the refresh after a partial save fails", async () => {
    const api = fakeApi({ setWindows: vi.fn().mockRejectedValue(new MemberApiError("Availability", { code: "42501", message: "denied" })) });
    render(<StewardAppointmentsPanel api={api} onNotice={vi.fn()} />);
    expect(await screen.findByText("Taking bookings")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Availability" }));
    await waitFor(() => expect(api.loadAppointments).toHaveBeenCalledTimes(1));
    api.loadAppointments.mockRejectedValueOnce(new Error("offline"));
    fireEvent.click(screen.getByRole("checkbox", { name: "Workers can book time with me" }));
    fireEvent.click(screen.getByRole("button", { name: "Save availability" }));
    await waitFor(() => expect(screen.getByRole("dialog")).toHaveTextContent("Settings saved, but weekly hours could not be confirmed."));
    expect(api.loadAppointments).toHaveBeenCalledTimes(2);
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Close" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(screen.getByText("Paused")).toBeInTheDocument();
    fireEvent.click(await screen.findByRole("button", { name: "Availability" }));
    expect(await screen.findByRole("checkbox", { name: "Workers can book time with me" })).not.toBeChecked();
  });

  // REQ-UG-STALE-OR-CONTRADICTORY-STATE-AFTER-SAVE-20261030: the
  // empty desk stopped saying "set weekly hours" only after a reload.
  it("stops asking for weekly hours as soon as they are saved, even when the refresh fails", async () => {
    const empty = { ...JSON.parse(JSON.stringify(desk)), windows: [], upcoming: [] };
    const api = fakeApi({ loadAppointments: vi.fn().mockResolvedValueOnce(empty).mockRejectedValue(new Error("offline")) });
    render(<StewardAppointmentsPanel api={api} onNotice={vi.fn()} />);
    expect(await screen.findByText("Nothing booked. Workers see your open times as soon as you set weekly hours.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Set availability" }));
    const thursday = within(screen.getByRole("group", { name: "Thursday" }));
    fireEvent.click(thursday.getByRole("button", { name: "Add hours" }));
    fireEvent.change(thursday.getByLabelText("Start"), { target: { value: "13:00" } });
    fireEvent.change(thursday.getByLabelText("End"), { target: { value: "14:00" } });
    fireEvent.click(screen.getByRole("button", { name: "Save availability" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(api.loadAppointments).toHaveBeenCalledTimes(2);
    expect(screen.getByText("Nothing booked yet. Workers can book your open weekly hours.")).toBeInTheDocument();
    expect(screen.queryByText(/as soon as you set weekly hours/)).toBeNull();
    const opener = screen.getByRole("button", { name: "Availability" });
    expect(within(opener.parentElement).getByText(SPOKEN)).toHaveTextContent("Availability saved");
    expect(opener).toHaveFocus();
  });

  it("says the hours are set but bookings are paused when the steward is not accepting", async () => {
    const paused = { ...JSON.parse(JSON.stringify(desk)), upcoming: [], schedule: { ...desk.schedule, accepting: false } };
    render(<StewardAppointmentsPanel api={fakeApi({ loadAppointments: vi.fn().mockResolvedValue(paused) })} onNotice={vi.fn()} />);
    expect(await screen.findByText("Nothing booked. Your weekly hours are set, but you are not taking bookings right now.")).toBeInTheDocument();
  });

  it("does not reload the desk when nothing was saved", async () => {
    const api = fakeApi({ setSchedule: vi.fn().mockRejectedValue(new MemberApiError("Availability", { code: "42501", message: "denied" })) });
    render(<StewardAppointmentsPanel api={api} onNotice={vi.fn()} />);
    fireEvent.click(await screen.findByRole("button", { name: "Availability" }));
    await waitFor(() => expect(api.loadAppointments).toHaveBeenCalledTimes(1));
    fireEvent.click(screen.getByRole("button", { name: "Save availability" }));
    expect(await screen.findByRole("alert")).toBeInTheDocument();
    expect(api.loadAppointments).toHaveBeenCalledTimes(1);
  });

  it("keeps a cleared start empty and refuses it before changing settings", async () => {
    const api = fakeApi();
    render(<StewardAppointmentsPanel api={api} onNotice={vi.fn()} />);
    fireEvent.click(await screen.findByRole("button", { name: "Availability" }));
    const start = screen.getByLabelText("Start");
    fireEvent.change(start, { target: { value: "" } });
    expect(start).toHaveValue("");
    fireEvent.click(screen.getByRole("button", { name: "Save availability" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("each at least 20 minutes long");
    expect(api.setSchedule).not.toHaveBeenCalled();
  });

  it("does not attempt weekly hours after the server denies settings authorization", async () => {
    const api = fakeApi({ setSchedule: vi.fn().mockRejectedValue(new MemberApiError("Availability", { code: "42501", message: "private backend detail" })) });
    render(<StewardAppointmentsPanel api={api} onNotice={vi.fn()} />);
    fireEvent.click(await screen.findByRole("button", { name: "Availability" }));
    fireEvent.click(screen.getByRole("button", { name: "Save availability" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Your current session cannot change availability.");
    expect(api.setWindows).not.toHaveBeenCalled();
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });

  it("bounds a hung appointment read and ignores a late result", async () => {
    vi.useFakeTimers();
    let resolve;
    const api = fakeApi({ loadAppointments: vi.fn(() => new Promise((done) => { resolve = done; })) });
    try {
      render(<StewardAppointmentsPanel api={api} onNotice={vi.fn()} />);
      await act(async () => { await vi.advanceTimersByTimeAsync(10_000); });
      expect(screen.getByRole("alert")).toHaveTextContent("Couldn't load your one-on-ones.");
      expect(screen.queryByText("Loading your schedule…")).not.toBeInTheDocument();
      await act(async () => { resolve(desk); });
      expect(screen.queryByRole("button", { name: "Availability" })).not.toBeInTheDocument();
    } finally { vi.useRealTimers(); }
  });

  it.each([
    ["en", "Your campaign has set up Google Calendar. When you connect, we can check when your meetings start and end without seeing titles, attendees, or locations.",
      "Your campaign needs to set up Microsoft Outlook before you can connect it. You can still send a request. Until you connect, this calendar won’t affect the times workers can book."],
    ["es", "Tu campaña ya configuró Google Calendar. Al conectarlo, podemos consultar cuándo empiezan y terminan tus reuniones sin ver sus títulos, asistentes ni ubicaciones.",
      "Tu campaña necesita configurar Microsoft Outlook antes de que puedas conectarlo. Aún puedes enviar una solicitud. Hasta que lo conectes, este calendario no cambiará los horarios que los trabajadores pueden reservar."],
  ])("explains calendar setup and what is imported in %s", async (lang, configured, unavailable) => {
    const api = fakeApi({ loadOAuthStatus: vi.fn().mockResolvedValue({
      ok: true, providers: { google: { configured: true }, microsoft: { configured: false } },
    }) });
    render(<LanguageProvider lang={lang}><StewardAppointmentsPanel api={api} onNotice={vi.fn()} /></LanguageProvider>);
    fireEvent.click(await screen.findByRole("button", { name: t(lang, "appt.editAvailability") }));
    await screen.findByText("Microsoft Outlook");
    const googleRow = screen.getByText("Google Calendar").closest(".mappt-windowrow");
    const microsoftRow = screen.getByText("Microsoft Outlook").closest(".mappt-windowrow");
    expect(await within(googleRow).findByText(configured)).toBeInTheDocument();
    expect(within(microsoftRow).getByText(unavailable)).toBeInTheDocument();
  });

  it("requests a free-busy connection and reports its honest pending state", async () => {
    const api = fakeApi({ loadOAuthStatus: vi.fn().mockResolvedValue({ ok: true, providers: {} }) });
    api.loadAppointments
      .mockResolvedValueOnce(JSON.parse(JSON.stringify(desk)))
      .mockResolvedValue({
        ...desk,
        connections: [{ provider: "google", status: "pending" }],
      });
    render(<StewardAppointmentsPanel api={api} onNotice={vi.fn()} />);
    await waitFor(() => expect(screen.getByRole("button", { name: "Availability" })).toBeInTheDocument());
    fireEvent.click(screen.getByRole("button", { name: "Availability" }));
    const googleRow = (await screen.findByText("Google Calendar")).closest(".mappt-windowrow");
    expect(await within(googleRow).findByText(/You can still send a request/)).toBeInTheDocument();
    const requestButtons = screen.getAllByRole("button", { name: "Request" });
    fireEvent.click(requestButtons[0]);
    await waitFor(() => expect(api.requestConnection).toHaveBeenCalledWith("google"));
    expect(await screen.findByText("Requested")).toBeInTheDocument();
  });

  it("describes Request only after the provider note is rendered", async () => {
    let finish;
    const pending = new Promise((resolve) => { finish = resolve; });
    const loadOAuthStatus = vi.fn().mockReturnValueOnce(pending).mockResolvedValue({
      ok: true, providers: { google: { configured: false } },
    });
    render(<StewardAppointmentsPanel api={fakeApi({ loadOAuthStatus })} onNotice={vi.fn()} />);
    fireEvent.click(await screen.findByRole("button", { name: "Availability" }));
    const googleRow = screen.getByText("Google Calendar").closest(".mappt-windowrow");
    const request = within(googleRow).getByRole("button", { name: "Request" });
    expect(request).not.toHaveAttribute("aria-describedby");

    await act(async () => { finish({ ok: false }); });
    const failure = await screen.findByText("Calendar provider status couldn’t be loaded.");
    expect(request).not.toHaveAttribute("aria-describedby");
    fireEvent.click(within(failure.parentElement).getByRole("button", { name: "Try again" }));

    const note = await within(googleRow).findByText(/Your campaign needs to set up Google Calendar/);
    expect(request).toHaveAttribute("aria-describedby", note.id);
    expect(request).toHaveAccessibleDescription(note.textContent);
  });

  it("distinguishes failed calendar reads from unregistered providers and pending imports", async () => {
    const loadImportStatus = vi.fn().mockRejectedValueOnce(new Error("offline")).mockResolvedValue([]);
    const loadOAuthStatus = vi.fn().mockResolvedValueOnce({ ok: false }).mockResolvedValue({
      ok: true, providers: { google: { configured: true }, microsoft: { configured: false } },
    });
    const api = fakeApi({
      loadAppointments: vi.fn().mockResolvedValue({ ...desk, connections: [{ provider: "google", status: "active" }] }),
      loadImportStatus, loadOAuthStatus,
    });
    render(<StewardAppointmentsPanel api={api} onNotice={vi.fn()} />);
    fireEvent.click(await screen.findByRole("button", { name: "Availability" }));
    const providerAlert = await screen.findByText("Calendar provider status couldn’t be loaded.");
    const importAlert = await screen.findByText("Calendar import status couldn’t be loaded.");
    expect(providerAlert).toHaveAttribute("role", "alert");
    expect(importAlert).toHaveAttribute("role", "alert");
    expect(screen.queryByText(/Your campaign needs to set up/)).not.toBeInTheDocument();
    expect(screen.queryByText("Waiting for the first scheduled import")).not.toBeInTheDocument();
    for (const alert of [providerAlert, importAlert]) {
      fireEvent.click(within(alert.parentElement).getByRole("button", { name: "Try again" }));
    }
    expect(await screen.findByText(/Your campaign has set up Google Calendar/)).toBeInTheDocument();
    expect(await screen.findByText("Waiting for the first scheduled import")).toBeInTheDocument();
  });

  it("shows the last opaque event reconciliation for an active provider", async () => {
    const connectedDesk = {
      ...desk,
      connections: [{ provider: "google", status: "active" }],
    };
    const api = fakeApi({
      loadAppointments: vi.fn().mockResolvedValue(connectedDesk),
      loadImportStatus: vi.fn().mockResolvedValue([{
        provider: "google",
        status: "active",
        eventCount: 3,
        lastImportedAt: "2026-08-30T14:30:00Z",
      }]),
    });
    render(<StewardAppointmentsPanel api={api} onNotice={vi.fn()} />);
    fireEvent.click(await screen.findByRole("button", { name: "Availability" }));
    await waitFor(() => expect(api.loadImportStatus).toHaveBeenCalledOnce());
    expect(await screen.findByText(/3 events reconciled/i)).toBeInTheDocument();
    expect(screen.getByText(/event titles, attendees, and locations are never imported/i)).toBeInTheDocument();
  });

  it("shows a failed event reconciliation with its retry time instead of stale success", async () => {
    const connectedDesk = {
      ...desk,
      connections: [{ provider: "google", status: "active" }],
    };
    const api = fakeApi({
      loadAppointments: vi.fn().mockResolvedValue(connectedDesk),
      loadImportStatus: vi.fn().mockResolvedValue([{
        provider: "google",
        status: "active",
        importStatus: "error",
        eventCount: 3,
        lastImportedAt: "2026-08-29T14:30:00Z",
        lastImportErrorAt: "2026-08-30T14:30:00Z",
      }]),
    });
    render(<StewardAppointmentsPanel api={api} onNotice={vi.fn()} />);
    fireEvent.click(await screen.findByRole("button", { name: "Availability" }));
    expect(await screen.findByText(/event reconciliation failed/i)).toBeInTheDocument();
    expect(screen.getByText(/availability is current; the next scheduled sync will retry/i)).toBeInTheDocument();
    expect(screen.queryByText(/3 events reconciled/i)).not.toBeInTheDocument();
  });

  it("offers direct re-consent for an active legacy Google grant without removing it first", async () => {
    const connectedDesk = {
      ...desk,
      connections: [{ provider: "google", status: "active" }],
    };
    const assignOAuthUrl = vi.fn();
    const api = fakeApi({
      loadAppointments: vi.fn().mockResolvedValue(connectedDesk),
      loadOAuthStatus: vi.fn().mockResolvedValue({
        ok: true,
        providers: { google: { configured: true }, microsoft: { configured: false } },
      }),
      loadImportStatus: vi.fn().mockResolvedValue([{
        provider: "google",
        status: "active",
        importStatus: "pending",
        scopeUpgradeRequired: true,
      }]),
      startOAuth: vi.fn().mockResolvedValue({
        ok: true,
        authorizationUrl: "https://accounts.google.com/o/oauth2/v2/auth?client_id=chapter",
      }),
      assignOAuthUrl,
    });

    render(<StewardAppointmentsPanel api={api} onNotice={vi.fn()} />);
    fireEvent.click(await screen.findByRole("button", { name: "Availability" }));

    expect(await screen.findByText(/needs updated Google Calendar permission/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Reconnect" }));

    await waitFor(() => expect(api.startOAuth).toHaveBeenCalledWith("google"));
    expect(api.requestConnection).not.toHaveBeenCalled();
    expect(api.removeConnection).not.toHaveBeenCalled();
    expect(assignOAuthUrl).toHaveBeenCalledWith("https://accounts.google.com/o/oauth2/v2/auth?client_id=chapter");
  });

  it("offers another try when Reconnect meets an outage instead of saying the provider app is unregistered", async () => {
    const api = fakeApi({
      loadAppointments: vi.fn().mockResolvedValue({ ...desk, connections: [{ provider: "google", status: "pending" }] }),
      loadOAuthStatus: vi.fn().mockResolvedValue({ ok: true, providers: { google: { configured: true }, microsoft: { configured: false } } }),
      startOAuth: vi.fn().mockResolvedValue({ ok: false, error: "calendar_unavailable" }),
      assignOAuthUrl: vi.fn(),
    });
    render(<StewardAppointmentsPanel api={api} onNotice={vi.fn()} />);
    fireEvent.click(await screen.findByRole("button", { name: "Availability" }));
    fireEvent.click(await screen.findByRole("button", { name: "Reconnect" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Calendar authorization could not start. Try again");
    expect(screen.getByRole("button", { name: "Reconnect" })).toBeEnabled();
    expect(api.assignOAuthUrl).not.toHaveBeenCalled();
  });

  it("starts OAuth after Request only when a provider app is registered", async () => {
    const assignOAuthUrl = vi.fn();
    const api = fakeApi({
      loadOAuthStatus: vi.fn().mockResolvedValue({
        ok: true,
        providers: { google: { configured: true }, microsoft: { configured: false } },
      }),
      startOAuth: vi.fn().mockResolvedValue({
        ok: true,
        authorizationUrl: "https://accounts.google.com/o/oauth2/v2/auth?client_id=chapter",
      }),
      assignOAuthUrl,
    });
    render(<StewardAppointmentsPanel api={api} onNotice={vi.fn()} />);
    fireEvent.click(await screen.findByRole("button", { name: "Availability" }));
    await waitFor(() => expect(screen.getByText(/Your campaign has set up Google Calendar/i)).toBeInTheDocument());
    fireEvent.click(screen.getAllByRole("button", { name: "Request" })[0]);
    await waitFor(() => expect(api.requestConnection).toHaveBeenCalledWith("google"));
    await waitFor(() => expect(api.startOAuth).toHaveBeenCalledWith("google"));
    expect(assignOAuthUrl).toHaveBeenCalledWith("https://accounts.google.com/o/oauth2/v2/auth?client_id=chapter");
  });

  it("waits for an in-flight provider status before deciding whether Request starts OAuth", async () => {
    let resolveOAuthStatus;
    const pendingOAuthStatus = new Promise((resolve) => { resolveOAuthStatus = resolve; });
    const assignOAuthUrl = vi.fn();
    const api = fakeApi({
      loadOAuthStatus: vi.fn(() => pendingOAuthStatus),
      startOAuth: vi.fn().mockResolvedValue({
        ok: true,
        authorizationUrl: "https://accounts.google.com/o/oauth2/v2/auth?client_id=chapter",
      }),
      assignOAuthUrl,
    });
    render(<StewardAppointmentsPanel api={api} onNotice={vi.fn()} />);
    fireEvent.click(await screen.findByRole("button", { name: "Availability" }));

    fireEvent.click(screen.getAllByRole("button", { name: "Request" })[0]);
    expect(api.startOAuth).not.toHaveBeenCalled();

    resolveOAuthStatus({
      ok: true,
      providers: { google: { configured: true }, microsoft: { configured: false } },
    });

    await waitFor(() => expect(api.requestConnection).toHaveBeenCalledWith("google"));
    await waitFor(() => expect(api.startOAuth).toHaveBeenCalledWith("google"));
    expect(assignOAuthUrl).toHaveBeenCalledWith("https://accounts.google.com/o/oauth2/v2/auth?client_id=chapter");
  });

  it("records a pending ask and releases the editor when provider status never settles", async () => {
    vi.useFakeTimers();
    try {
      const api = fakeApi({
        loadAppointments: vi.fn()
          .mockResolvedValueOnce(JSON.parse(JSON.stringify(desk)))
          .mockResolvedValue({
            ...desk,
            connections: [{ provider: "google", status: "pending" }],
          }),
        loadOAuthStatus: vi.fn(() => new Promise(() => {})),
        startOAuth: vi.fn(),
      });
      render(<StewardAppointmentsPanel api={api} onNotice={vi.fn()} />);
      await act(() => vi.advanceTimersByTimeAsync(0));
      fireEvent.click(screen.getByRole("button", { name: "Availability" }));
      await act(() => vi.advanceTimersByTimeAsync(0));

      const googleRow = screen.getByText("Google Calendar").closest(".mappt-windowrow");
      fireEvent.click(within(googleRow).getByRole("button", { name: "Request" }));
      await act(() => vi.advanceTimersByTimeAsync(0));

      expect(api.requestConnection).toHaveBeenCalledWith("google");
      expect(api.loadOAuthStatus).toHaveBeenCalledTimes(1);
      expect(within(googleRow).getByRole("button", { name: "Request" })).toHaveAttribute("aria-disabled", "true");

      await act(() => vi.advanceTimersByTimeAsync(5_001));

      const pendingRow = screen.getByText("Requested").closest(".mappt-windowrow");
      expect(within(pendingRow).getByRole("button", { name: "Remove" })).toBeEnabled();
      expect(screen.getByRole("button", { name: "Save availability" })).toBeEnabled();
      expect(api.startOAuth).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it("surfaces a configured OAuth start failure without reporting request success", async () => {
    const api = fakeApi({
      loadAppointments: vi.fn()
        .mockResolvedValueOnce(JSON.parse(JSON.stringify(desk)))
        .mockResolvedValue({
          ...desk,
          connections: [{ provider: "google", status: "pending" }],
        }),
      loadOAuthStatus: vi.fn().mockResolvedValue({
        ok: true,
        providers: { google: { configured: true }, microsoft: { configured: false } },
      }),
      startOAuth: vi.fn().mockResolvedValue({ ok: false, error: "unauthorized" }),
    });
    render(<NoticeHarness api={api} />);
    fireEvent.click(await screen.findByRole("button", { name: "Availability" }));
    await waitFor(() => expect(screen.getByText(/Your campaign has set up Google Calendar/i)).toBeInTheDocument());
    fireEvent.click(screen.getAllByRole("button", { name: "Request" })[0]);

    // The sheet stays open, so the outcome lives inside the Dialog, not in the
    // app toast the backdrop hides and useModalIsolation makes inert.
    const failure = await within(screen.getByRole("dialog")).findByRole("alert");
    expect(failure).toHaveTextContent("Calendar authorization could not start");
    expect(screen.queryByTestId("notice")).not.toBeInTheDocument();
    expect(api.requestConnection).toHaveBeenCalledWith("google");
    expect(api.startOAuth).toHaveBeenCalledWith("google");
    await waitFor(() => expect(api.loadAppointments).toHaveBeenCalledTimes(2));
    expect(await screen.findByText("Requested")).toBeInTheDocument();
    expect(screen.queryByText("Calendar sync requested")).not.toBeInTheDocument();
  });

  it.each(["Request", "Reconnect"])("routes an actual %s timeout to the authorization failure and releases the editor", async (action) => {
    vi.useFakeTimers();
    try {
      const auth = { auth: { getSession: async () => ({ data: { session: { access_token: "controlled-token" } } }) } };
      const fetcher = vi.fn(() => new Promise(() => {}));
      const pendingDesk = { ...desk, connections: [{ provider: "google", status: "pending" }] };
      const api = fakeApi({
        loadAppointments: vi.fn().mockResolvedValueOnce(action === "Request" ? desk : pendingDesk).mockResolvedValue(pendingDesk),
        loadOAuthStatus: vi.fn().mockResolvedValue({ ok: true, providers: { google: { configured: true } } }),
        startOAuth: vi.fn((provider) => startCalendarOAuth(auth, provider, fetcher)),
        assignOAuthUrl: vi.fn(),
      });
      render(<NoticeHarness api={api} />);
      await act(() => vi.advanceTimersByTimeAsync(0));
      fireEvent.click(screen.getByRole("button", { name: "Availability" }));
      await act(() => vi.advanceTimersByTimeAsync(0));
      const row = screen.getByText("Google Calendar").closest(".mappt-windowrow");
      fireEvent.click(within(row).getByRole("button", { name: action }));
      await act(() => vi.advanceTimersByTimeAsync(10_000));

      expect(within(screen.getByRole("dialog")).getByRole("alert")).toHaveTextContent("Calendar authorization could not start");
      expect(screen.getByRole("button", { name: "Save availability" })).toBeEnabled();
      expect(api.assignOAuthUrl).not.toHaveBeenCalled();
      expect(fetcher.mock.calls[0][1].signal.aborted).toBe(true);
      if (action === "Request") {
        expect(api.loadAppointments).toHaveBeenCalledTimes(2);
        expect(screen.getByText("Requested")).toBeInTheDocument();
      }
    } finally { vi.useRealTimers(); }
  });

  it("refreshes a shared status that expires during Request's existing five-second wait", async () => {
    vi.useFakeTimers();
    try {
      const auth = { auth: { getSession: async () => ({ data: { session: { access_token: "controlled-token" } } }) } };
      const configured = { ok: true, providers: { google: { configured: true } } };
      const fetcher = vi.fn().mockImplementationOnce(() => new Promise(() => {}))
        .mockResolvedValue({ ok: true, json: async () => configured });
      const api = fakeApi({
        loadOAuthStatus: vi.fn(() => loadCalendarOAuthStatus(auth, fetcher)),
        startOAuth: vi.fn().mockResolvedValue({ ok: true, authorizationUrl: "https://accounts.google.com/o/oauth2/v2/auth?client_id=chapter" }),
        assignOAuthUrl: vi.fn(),
      });
      render(<NoticeHarness api={api} />);
      await act(() => vi.advanceTimersByTimeAsync(0));
      fireEvent.click(screen.getByRole("button", { name: "Availability" }));
      await act(() => vi.advanceTimersByTimeAsync(7_000));
      const row = screen.getByText("Google Calendar").closest(".mappt-windowrow");
      fireEvent.click(within(row).getByRole("button", { name: "Request" }));
      await act(() => vi.advanceTimersByTimeAsync(3_000));

      expect(api.loadOAuthStatus).toHaveBeenCalledTimes(2);
      expect(api.startOAuth).toHaveBeenCalledWith("google");
      expect(api.assignOAuthUrl).toHaveBeenCalledOnce();
      expect(screen.getByRole("button", { name: "Save availability" })).toBeEnabled();
    } finally { vi.useRealTimers(); }
  });

  it("keeps provider configuration that resolves while Request is committing", async () => {
    vi.useFakeTimers();
    try {
      const auth = { auth: { getSession: async () => ({ data: { session: { access_token: "controlled-token" } } }) } };
      const configured = { ok: true, providers: { google: { configured: true } } };
      let resolveStatus;
      let commitRequest;
      const fetcher = vi.fn().mockImplementationOnce(() => new Promise((resolve) => { resolveStatus = resolve; }))
        .mockImplementation(() => new Promise(() => {}));
      const pendingDesk = { ...desk, connections: [{ provider: "google", status: "pending" }] };
      const api = fakeApi({
        loadAppointments: vi.fn().mockResolvedValueOnce(desk).mockResolvedValue(pendingDesk),
        requestConnection: vi.fn(() => new Promise((resolve) => { commitRequest = resolve; })),
        loadOAuthStatus: vi.fn(() => loadCalendarOAuthStatus(auth, fetcher)),
        startOAuth: vi.fn().mockResolvedValue({ ok: false, error: "activation_unset", provider: "google" }),
        assignOAuthUrl: vi.fn(),
      });
      render(<NoticeHarness api={api} />);
      await act(() => vi.advanceTimersByTimeAsync(0));
      fireEvent.click(screen.getByRole("button", { name: "Availability" }));
      await act(() => vi.advanceTimersByTimeAsync(400));
      fireEvent.click(within(screen.getByText("Google Calendar").closest(".mappt-windowrow")).getByRole("button", { name: "Request" }));
      await act(async () => {
        await vi.advanceTimersByTimeAsync(600);
        resolveStatus({ ok: true, json: async () => configured });
      });
      expect(screen.getByText(/Your campaign has set up Google Calendar/i)).toBeInTheDocument();
      await act(async () => {
        await vi.advanceTimersByTimeAsync(500);
        commitRequest({});
      });
      await act(() => vi.advanceTimersByTimeAsync(5_000));
      const row = screen.getByText("Google Calendar").closest(".mappt-windowrow");
      expect(within(row).getByRole("button", { name: "Reconnect" })).toBeEnabled();
      await act(() => vi.advanceTimersByTimeAsync(10_000));
      expect(within(row).getByRole("button", { name: "Reconnect" })).toBeEnabled();
      expect(screen.getByText(/Your campaign has set up Google Calendar/i)).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Save availability" })).toBeEnabled();
      expect(api.requestConnection).toHaveBeenCalledOnce();
      expect(api.loadOAuthStatus).toHaveBeenCalledOnce();
      expect(api.startOAuth).toHaveBeenCalledWith("google");
      expect(api.assignOAuthUrl).not.toHaveBeenCalled();
    } finally { vi.useRealTimers(); }
  });

  it("publishes a refreshed status after Request's wait so its pending row can reconnect", async () => {
    vi.useFakeTimers();
    try {
      const auth = { auth: { getSession: async () => ({ data: { session: { access_token: "controlled-token" } } }) } };
      const configured = { ok: true, providers: { google: { configured: true } } };
      let resolveRefresh;
      const fetcher = vi.fn().mockImplementationOnce(() => new Promise(() => {}))
        .mockImplementationOnce(() => new Promise((resolve) => { resolveRefresh = resolve; }));
      const pendingDesk = { ...desk, connections: [{ provider: "google", status: "pending" }] };
      const api = fakeApi({
        loadAppointments: vi.fn().mockResolvedValueOnce(desk).mockResolvedValue(pendingDesk),
        loadOAuthStatus: vi.fn(() => loadCalendarOAuthStatus(auth, fetcher)),
        startOAuth: vi.fn().mockResolvedValue({ ok: true, authorizationUrl: "https://accounts.google.com/o/oauth2/v2/auth?client_id=chapter" }),
        assignOAuthUrl: vi.fn(),
      });
      render(<NoticeHarness api={api} />);
      await act(() => vi.advanceTimersByTimeAsync(0));
      fireEvent.click(screen.getByRole("button", { name: "Availability" }));
      await act(() => vi.advanceTimersByTimeAsync(7_000));
      fireEvent.click(within(screen.getByText("Google Calendar").closest(".mappt-windowrow")).getByRole("button", { name: "Request" }));
      await act(() => vi.advanceTimersByTimeAsync(5_000));
      expect(api.loadOAuthStatus).toHaveBeenCalledTimes(2);
      expect(screen.getByText("Requested")).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Save availability" })).toBeEnabled();
      expect(api.startOAuth).not.toHaveBeenCalled();

      await act(async () => {
        await vi.advanceTimersByTimeAsync(1_000);
        resolveRefresh({ ok: true, json: async () => configured });
      });
      const pendingRow = screen.getByText("Google Calendar").closest(".mappt-windowrow");
      expect(within(pendingRow).getByRole("button", { name: "Reconnect" })).toBeEnabled();
      expect(screen.getByText(/Your campaign has set up Google Calendar/i)).toBeInTheDocument();
      fireEvent.click(within(pendingRow).getByRole("button", { name: "Reconnect" }));
      await act(() => vi.advanceTimersByTimeAsync(0));
      expect(api.requestConnection).toHaveBeenCalledOnce();
      expect(api.startOAuth).toHaveBeenCalledOnce();
      expect(api.assignOAuthUrl).toHaveBeenCalledOnce();
    } finally { vi.useRealTimers(); }
  });

  it.each(["resolve", "reject"])("ignores an old API's status after replacement when it later %s settles", async (settlement) => {
    let resolveOld;
    let rejectOld;
    const oldStatus = new Promise((resolve, reject) => { resolveOld = resolve; rejectOld = reject; });
    const pendingDesk = { ...desk, connections: [{ provider: "google", status: "pending" }] };
    const oldApi = fakeApi({
      loadAppointments: vi.fn().mockResolvedValue(pendingDesk),
      loadOAuthStatus: vi.fn(() => oldStatus),
    });
    const nextApi = fakeApi({
      loadAppointments: vi.fn().mockResolvedValue(pendingDesk),
      loadOAuthStatus: vi.fn().mockResolvedValue({ ok: true, providers: { google: { configured: true } } }),
      startOAuth: vi.fn(),
    });
    const { rerender } = render(<NoticeHarness api={oldApi} />);
    fireEvent.click(await screen.findByRole("button", { name: "Availability" }));
    await waitFor(() => expect(oldApi.loadOAuthStatus).toHaveBeenCalledOnce());
    rerender(<NoticeHarness api={nextApi} />);
    await screen.findByText(/Your campaign has set up Google Calendar/i);
    await act(async () => {
      if (settlement === "resolve") resolveOld({ ok: true, providers: { google: { configured: false } } });
      else rejectOld(new Error("old status unavailable"));
    });
    expect(screen.getByText(/Your campaign has set up Google Calendar/i)).toBeInTheDocument();
    const row = screen.getByText("Google Calendar").closest(".mappt-windowrow");
    expect(within(row).getByRole("button", { name: "Reconnect" })).toBeEnabled();
  });

  it("does not start authorization when a pending Request commits after the editor unmounts", async () => {
    let commit;
    const api = fakeApi({
      requestConnection: vi.fn(() => new Promise((resolve) => { commit = resolve; })),
      loadOAuthStatus: vi.fn().mockImplementationOnce(() => new Promise(() => {}))
        .mockResolvedValue({ ok: true, providers: { google: { configured: true } } }),
      startOAuth: vi.fn().mockResolvedValue({ ok: true, authorizationUrl: "https://accounts.google.com/o/oauth2/v2/auth?client_id=chapter" }),
      assignOAuthUrl: vi.fn(),
    });
    const { unmount } = render(<NoticeHarness api={api} />);
    fireEvent.click(await screen.findByRole("button", { name: "Availability" }));
    await waitFor(() => expect(api.loadOAuthStatus).toHaveBeenCalledOnce());
    fireEvent.click(within(screen.getByText("Google Calendar").closest(".mappt-windowrow")).getByRole("button", { name: "Request" }));
    expect(api.requestConnection).toHaveBeenCalledOnce();
    unmount();
    await act(async () => commit({}));
    expect(api.loadOAuthStatus).toHaveBeenCalledOnce();
    expect(api.startOAuth).not.toHaveBeenCalled();
    expect(api.assignOAuthUrl).not.toHaveBeenCalled();
  });

  it.each(["initial read", "timeout refresh"])("retains the pending ask and recovers after a rejected %s during Request", async (failure) => {
    vi.useFakeTimers();
    try {
      const auth = { auth: { getSession: async () => ({ data: { session: { access_token: "controlled-token" } } }) } };
      const configured = { ok: true, providers: { google: { configured: true } } };
      const fetcher = vi.fn().mockImplementationOnce(() => new Promise((_resolve, reject) => {
        if (failure === "initial read") setTimeout(() => reject(new Error("status unavailable")), 8_000);
      }));
      if (failure === "timeout refresh") fetcher.mockRejectedValueOnce(new Error("refresh unavailable"));
      fetcher.mockResolvedValue({ ok: true, json: async () => configured });
      const pendingDesk = { ...desk, connections: [{ provider: "google", status: "pending" }] };
      const api = fakeApi({
        loadAppointments: vi.fn().mockResolvedValueOnce(desk).mockResolvedValue(pendingDesk),
        loadOAuthStatus: vi.fn(() => loadCalendarOAuthStatus(auth, fetcher)),
        startOAuth: vi.fn().mockResolvedValue({ ok: true, authorizationUrl: "https://accounts.google.com/o/oauth2/v2/auth?client_id=chapter" }),
        assignOAuthUrl: vi.fn(),
      });
      render(<NoticeHarness api={api} />);
      await act(() => vi.advanceTimersByTimeAsync(0));
      fireEvent.click(screen.getByRole("button", { name: "Availability" }));
      await act(() => vi.advanceTimersByTimeAsync(7_000));
      const row = screen.getByText("Google Calendar").closest(".mappt-windowrow");
      fireEvent.click(within(row).getByRole("button", { name: "Request" }));
      await act(() => vi.advanceTimersByTimeAsync(4_000));

      expect(api.requestConnection).toHaveBeenCalledOnce();
      expect(api.loadAppointments).toHaveBeenCalledTimes(2);
      expect(api.loadOAuthStatus).toHaveBeenCalledTimes(failure === "initial read" ? 1 : 2);
      expect(screen.getByText("Requested")).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Save availability" })).toBeEnabled();
      expect(api.startOAuth).not.toHaveBeenCalled();
      expect(api.assignOAuthUrl).not.toHaveBeenCalled();

      // A rejected lookup cannot poison the next editor visit. The registered
      // pending connection becomes reconnectable without requesting it again.
      fireEvent.click(screen.getByRole("button", { name: "Close" }));
      await act(() => vi.advanceTimersByTimeAsync(500));
      fireEvent.click(screen.getByRole("button", { name: "Availability" }));
      await act(() => vi.advanceTimersByTimeAsync(0));
      const pendingRow = screen.getByText("Google Calendar").closest(".mappt-windowrow");
      fireEvent.click(within(pendingRow).getByRole("button", { name: "Reconnect" }));
      await act(() => vi.advanceTimersByTimeAsync(0));
      expect(api.requestConnection).toHaveBeenCalledOnce();
      expect(api.startOAuth).toHaveBeenCalledWith("google");
      expect(api.assignOAuthUrl).toHaveBeenCalledOnce();
    } finally { vi.useRealTimers(); }
  });

  it("keeps the pending outcome when a configured provider's OAuth start resolves activation_unset", async () => {
    const api = fakeApi({
      loadAppointments: vi.fn()
        .mockResolvedValueOnce(JSON.parse(JSON.stringify(desk)))
        .mockResolvedValue({
          ...desk,
          connections: [{ provider: "google", status: "pending" }],
        }),
      loadOAuthStatus: vi.fn().mockResolvedValue({
        ok: true,
        providers: { google: { configured: true }, microsoft: { configured: false } },
      }),
      startOAuth: vi.fn().mockResolvedValue({ ok: false, error: "activation_unset", provider: "google" }),
      assignOAuthUrl: vi.fn(),
    });
    render(<NoticeHarness api={api} />);
    fireEvent.click(await screen.findByRole("button", { name: "Availability" }));
    await waitFor(() => expect(screen.getByText(/Your campaign has set up Google Calendar/i)).toBeInTheDocument());
    fireEvent.click(screen.getAllByRole("button", { name: "Request" })[0]);

    const confirmation = await within(screen.getByRole("dialog")).findByRole("status");
    expect(confirmation).toHaveTextContent("Calendar sync requested");
    expect(confirmation).not.toHaveTextContent("Calendar authorization could not start");
    expect(screen.queryByTestId("notice")).not.toBeInTheDocument();
    expect(api.requestConnection).toHaveBeenCalledWith("google");
    expect(api.startOAuth).toHaveBeenCalledWith("google");
    expect(api.assignOAuthUrl).not.toHaveBeenCalled();
    await waitFor(() => expect(api.loadAppointments).toHaveBeenCalledTimes(2));
    expect(await screen.findByText("Requested")).toBeInTheDocument();
  });

  it("publishes a status resolved at click time so a pending row offers Reconnect after a rejected mount read", async () => {
    const api = fakeApi({
      loadAppointments: vi.fn()
        .mockResolvedValueOnce(JSON.parse(JSON.stringify(desk)))
        .mockResolvedValue({
          ...desk,
          connections: [{ provider: "google", status: "pending" }],
        }),
      loadOAuthStatus: vi.fn()
        .mockRejectedValueOnce(new Error("status unavailable"))
        .mockResolvedValue({
          ok: true,
          providers: { google: { configured: true }, microsoft: { configured: false } },
        }),
      startOAuth: vi.fn().mockResolvedValue({ ok: false, error: "unauthorized" }),
      assignOAuthUrl: vi.fn(),
    });
    render(<NoticeHarness api={api} />);
    fireEvent.click(await screen.findByRole("button", { name: "Availability" }));
    await waitFor(() => expect(api.loadOAuthStatus).toHaveBeenCalledTimes(1));
    fireEvent.click(screen.getAllByRole("button", { name: "Request" })[0]);

    const pendingRow = (await screen.findByText("Requested")).closest(".mappt-windowrow");
    // The click-time read learned the provider is registered; the render must agree.
    expect(within(pendingRow).getByRole("button", { name: "Reconnect" })).toBeEnabled();
    expect(screen.getByText(/Your campaign has set up Google Calendar/i)).toBeInTheDocument();
    expect(api.loadOAuthStatus).toHaveBeenCalledTimes(2);
    expect(api.startOAuth).toHaveBeenCalledTimes(1);
  });

  it("retries OAuth in place from a pending configured-provider row", async () => {
    const assignOAuthUrl = vi.fn();
    const api = fakeApi({
      loadAppointments: vi.fn()
        .mockResolvedValueOnce(JSON.parse(JSON.stringify(desk)))
        .mockResolvedValue({
          ...desk,
          connections: [{ provider: "google", status: "pending" }],
        }),
      loadOAuthStatus: vi.fn().mockResolvedValue({
        ok: true,
        providers: { google: { configured: true }, microsoft: { configured: false } },
      }),
      startOAuth: vi.fn()
        .mockResolvedValueOnce({ ok: false, error: "unauthorized" })
        .mockResolvedValue({
          ok: true,
          authorizationUrl: "https://accounts.google.com/o/oauth2/v2/auth?client_id=chapter",
        }),
      assignOAuthUrl,
    });
    render(<NoticeHarness api={api} />);
    fireEvent.click(await screen.findByRole("button", { name: "Availability" }));
    await waitFor(() => expect(screen.getByText(/Your campaign has set up Google Calendar/i)).toBeInTheDocument());
    fireEvent.click(screen.getAllByRole("button", { name: "Request" })[0]);

    const pendingRow = (await screen.findByText("Requested")).closest(".mappt-windowrow");
    fireEvent.click(within(pendingRow).getByRole("button", { name: "Reconnect" }));

    await waitFor(() => expect(api.startOAuth).toHaveBeenCalledTimes(2));
    expect(api.startOAuth).toHaveBeenLastCalledWith("google");
    expect(api.requestConnection).toHaveBeenCalledTimes(1);
    expect(api.requestConnection).toHaveBeenCalledWith("google");
    expect(assignOAuthUrl).toHaveBeenCalledWith("https://accounts.google.com/o/oauth2/v2/auth?client_id=chapter");
  });

  describe("the authorization URL must be https on a known calendar provider host", () => {
    const configuredGoogle = {
      ok: true,
      providers: { google: { configured: true }, microsoft: { configured: false } },
    };
    const refusedUrls = [
      "https://evil.example/o/oauth2/v2/auth?client_id=chapter",
      "http://accounts.google.com/o/oauth2/v2/auth?client_id=chapter",
      "https://accounts.google.com.evil.example/o/oauth2/v2/auth",
      "javascript:alert(1)",
      "/o/oauth2/v2/auth",
    ];

    it.each(refusedUrls)("Request refuses %s and reports the start failure", async (authorizationUrl) => {
      const assignOAuthUrl = vi.fn();
      const api = fakeApi({
        loadOAuthStatus: vi.fn().mockResolvedValue(configuredGoogle),
        startOAuth: vi.fn().mockResolvedValue({ ok: true, authorizationUrl }),
        assignOAuthUrl,
      });
      render(<NoticeHarness api={api} />);
      fireEvent.click(await screen.findByRole("button", { name: "Availability" }));
      await waitFor(() => expect(screen.getByText(/Your campaign has set up Google Calendar/i)).toBeInTheDocument());
      fireEvent.click(screen.getAllByRole("button", { name: "Request" })[0]);

      const failure = await within(screen.getByRole("dialog")).findByRole("alert");
      expect(failure).toHaveTextContent("Calendar authorization could not start");
      expect(api.startOAuth).toHaveBeenCalledWith("google");
      expect(assignOAuthUrl).not.toHaveBeenCalled();
    });

    it.each(refusedUrls)("Reconnect refuses %s and reports reconnection unavailable", async (authorizationUrl) => {
      const assignOAuthUrl = vi.fn();
      const api = fakeApi({
        loadAppointments: vi.fn().mockResolvedValue({
          ...desk,
          connections: [{ provider: "google", status: "pending" }],
        }),
        loadOAuthStatus: vi.fn().mockResolvedValue(configuredGoogle),
        startOAuth: vi.fn().mockResolvedValue({ ok: true, authorizationUrl }),
        assignOAuthUrl,
      });
      render(<NoticeHarness api={api} />);
      fireEvent.click(await screen.findByRole("button", { name: "Availability" }));
      const pendingRow = (await screen.findByText("Requested")).closest(".mappt-windowrow");
      fireEvent.click(await within(pendingRow).findByRole("button", { name: "Reconnect" }));

      const failure = await within(screen.getByRole("dialog")).findByRole("alert");
      expect(failure).toHaveTextContent("Calendar reconnection is unavailable");
      expect(api.startOAuth).toHaveBeenCalledWith("google");
      expect(assignOAuthUrl).not.toHaveBeenCalled();
    });

    it("Request still navigates to the Microsoft authorization host", async () => {
      const assignOAuthUrl = vi.fn();
      const url = "https://login.microsoftonline.com/common/oauth2/v2.0/authorize?client_id=chapter";
      const api = fakeApi({
        loadOAuthStatus: vi.fn().mockResolvedValue({
          ok: true,
          providers: { google: { configured: false }, microsoft: { configured: true } },
        }),
        startOAuth: vi.fn().mockResolvedValue({ ok: true, authorizationUrl: url }),
        assignOAuthUrl,
      });
      render(<NoticeHarness api={api} />);
      fireEvent.click(await screen.findByRole("button", { name: "Availability" }));
      await waitFor(() => expect(screen.getByText(/Your campaign has set up Microsoft Outlook/i)).toBeInTheDocument());
      fireEvent.click(screen.getAllByRole("button", { name: "Request" })[1]);

      await waitFor(() => expect(api.startOAuth).toHaveBeenCalledWith("microsoft"));
      expect(assignOAuthUrl).toHaveBeenCalledWith(url);
    });
  });

  it("reports each provider independently while keeping an unset Request available", async () => {
    const api = fakeApi({
      loadOAuthStatus: vi.fn().mockResolvedValue({
        ok: true,
        providers: { google: { configured: true }, microsoft: { configured: false } },
      }),
      startOAuth: vi.fn().mockResolvedValue({ ok: false, error: "activation_unset", provider: "microsoft" }),
    });
    const onNotice = vi.fn();
    render(<StewardAppointmentsPanel api={api} onNotice={onNotice} />);
    fireEvent.click(await screen.findByRole("button", { name: "Availability" }));

    const googleRow = (await screen.findByText("Google Calendar")).closest(".mappt-windowrow");
    const microsoftRow = screen.getByText("Microsoft Outlook").closest(".mappt-windowrow");
    expect(googleRow).toHaveTextContent("Your campaign has set up Google Calendar");
    expect(microsoftRow).toHaveTextContent("Your campaign needs to set up Microsoft Outlook");
    expect(within(microsoftRow).getByRole("button", { name: "Request" })).toBeEnabled();

    fireEvent.click(within(microsoftRow).getByRole("button", { name: "Request" }));
    await waitFor(() => expect(api.requestConnection).toHaveBeenCalledWith("microsoft"));
    expect(api.startOAuth).not.toHaveBeenCalled();
    const confirmation = await within(screen.getByRole("dialog")).findByRole("status");
    expect(confirmation).toHaveTextContent("Calendar sync requested");
    expect(onNotice).not.toHaveBeenCalled();
  });

  it("re-partitions a row into outcome marking when it ends while the panel is open", async () => {
    // sol: the now() partition used to be frozen at render, so a
    // meeting that ended on screen kept offering Cancel until a reload.
    vi.useFakeTimers();
    try {
      const liveDesk = {
        ...desk,
        upcoming: [{
          id: "sa-7", memberName: "Noor Haddad", type: "office_hours", durationMinutes: 20,
          startsAt: new Date(Date.now() - 1_200_000).toISOString(),
          endsAt: new Date(Date.now() + 30_000).toISOString(),
          status: "confirmed", reasonCategory: "general", routedVia: "steward",
        }],
        recent: [],
      };
      const api = fakeApi({ loadAppointments: vi.fn().mockResolvedValue(liveDesk) });
      render(<StewardAppointmentsPanel api={api} onNotice={vi.fn()} />);
      await act(() => vi.advanceTimersByTimeAsync(0));
      expect(screen.getByRole("button", { name: "Cancel" })).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Completed" })).not.toBeInTheDocument();
      // One tick later the meeting has ended: cancel gives way to outcomes.
      await act(() => vi.advanceTimersByTimeAsync(61_000));
      expect(screen.getByRole("button", { name: "Completed" })).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Cancel" })).not.toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

  // BUG-UG-STEWARD-APPOINTMENTS-STALE-RELOAD-20260920: run() keys busy
  // state per appointment, so two row outcomes can each call reload() at once.
  // Without a generation/unmount guard the last settle wins, including a
  // superseded read that puts a just-closed booking back on the upcoming desk.
  describe("reload generation guard", () => {
    function deferredDeskApi(overrides = {}) {
      const pending = [];
      const api = fakeApi({
        loadAppointments: vi.fn(() => new Promise((resolve, reject) => {
          pending.push({ resolve, reject });
        })),
        ...overrides,
      });
      return { api, pending };
    }

    const closedDesk = {
      ...desk,
      upcoming: [],
      upcomingTotal: 0,
      recent: [
        { id: "sa-1", memberName: "Jordan Mills", type: "grievance_followup", durationMinutes: 30, startsAt: "2036-08-06T13:30:00Z", status: "cancelled" },
        { id: "sa-2", memberName: "Ava Ramos", type: "office_hours", durationMinutes: 20, startsAt: "2020-01-06T15:00:00Z", status: "completed" },
        desk.recent[0],
      ],
      stats: { noShows30d: 1, completed30d: 5 },
    };

    async function settleInitialDesk(pending) {
      await act(async () => {
        pending[0].resolve(JSON.parse(JSON.stringify(desk)));
      });
      await screen.findByText("Jordan Mills");
    }

    async function startOverlappingOutcomeReloads(api, pending) {
      fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
      fireEvent.click(screen.getByRole("button", { name: "Completed" }));
      await waitFor(() => expect(api.loadAppointments).toHaveBeenCalledTimes(3));
      expect(pending).toHaveLength(3);
    }

    it("keeps the newest desk when overlapping outcome reloads settle out of order", async () => {
      const { api, pending } = deferredDeskApi();
      render(<StewardAppointmentsPanel api={api} onNotice={vi.fn()} />);
      await settleInitialDesk(pending);
      await startOverlappingOutcomeReloads(api, pending);

      await act(async () => { pending[2].resolve(closedDesk); });
      await act(async () => { pending[1].resolve(JSON.parse(JSON.stringify(desk))); });

      expect(screen.queryByRole("button", { name: "Cancel" })).not.toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Completed" })).not.toBeInTheDocument();
      expect(screen.getByText(/Nothing booked/)).toBeInTheDocument();
    });

    it("does not show a superseded read's failure over a newer successful read", async () => {
      const { api, pending } = deferredDeskApi();
      render(<StewardAppointmentsPanel api={api} onNotice={vi.fn()} />);
      await settleInitialDesk(pending);
      await startOverlappingOutcomeReloads(api, pending);

      await act(async () => { pending[2].resolve(closedDesk); });
      await act(async () => { pending[1].reject(new Error("stale desk load failed")); });

      expect(screen.queryByText("stale desk load failed")).not.toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Try again" })).not.toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Cancel" })).not.toBeInTheDocument();
      expect(screen.getByText(/Nothing booked/)).toBeInTheDocument();
    });

    it.each(["resolve", "reject"])("does not attempt state writes after unmount when a read %s settles", async outcome => {
      const { api, pending } = deferredDeskApi();
      const { unmount } = render(<StewardAppointmentsPanel api={api} onNotice={vi.fn()} />);
      expect(api.loadAppointments).toHaveBeenCalledTimes(1);
      unmount();
      // Record attempted writes even though React discards them after unmount.
      // Every setter still forwards to the real runtime.
      stateWrites.calls = [];
      stateWrites.active = true;
      try {
        await act(async () => {
          if (outcome === "resolve") pending[0].resolve(JSON.parse(JSON.stringify(desk)));
          else pending[0].reject(new Error("late appointments failure"));
        });
        expect(stateWrites.calls).toEqual([]);
      } finally {
        stateWrites.active = false;
      }
    });

    it("ignores the previous API's pending result after the API changes", async () => {
      const previous = deferredDeskApi();
      const current = deferredDeskApi();
      const { rerender } = render(<StewardAppointmentsPanel api={previous.api} onNotice={vi.fn()} />);
      rerender(<StewardAppointmentsPanel api={current.api} onNotice={vi.fn()} />);
      await act(async () => { current.pending[0].resolve(closedDesk); });
      await act(async () => { previous.pending[0].resolve(JSON.parse(JSON.stringify(desk))); });
      expect(screen.getByText(/Nothing booked/)).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Cancel" })).not.toBeInTheDocument();
    });
  });

  // The two lists page server-side. The desk payload carries
  // page one plus cursor and TRUE total; loadAppointmentsPage walks the rest.
  describe("paged lists", () => {
    const pagedDesk = {
      ...desk,
      // The last page-one row in ASCENDING walk order is the future booking
      // sa-1, not the array's tail — the cursor is a keyset position.
      upcomingCursor: { startsAt: "2036-08-06T13:30:00Z", id: "sa-1" },
      upcomingTotal: 5,
      recentTotal: 1,
    };

    it("keeps the same early rows and count when both readers agree", async () => {
      vi.useFakeTimers();
      try {
        const pendingDesk = Promise.withResolvers();
        const api = fakeApi({
          loadAppointments: vi.fn().mockReturnValue(pendingDesk.promise),
          loadAppointmentsPage: vi.fn().mockResolvedValue({ rows: pagedDesk.upcoming, total: 5 }),
        });
        render(<StewardAppointmentsPanel api={api} onNotice={vi.fn()} />);
        const loading = screen.getByRole("status");
        expect(loading).toHaveTextContent("Loading your schedule…");
        await act(async () => { await vi.advanceTimersByTimeAsync(500); });

        const bookingNames = () => screen.getAllByText(/^(Jordan Mills|Ava Ramos)$/).map((row) => row.textContent);
        const rows = bookingNames();
        expect(rows).toEqual(["Jordan Mills", "Ava Ramos"]);
        expect(screen.getByText("5 upcoming")).toBeInTheDocument();
        expect(screen.getByRole("status")).toBe(loading);
        expect(loading).toHaveTextContent("Loading your schedule…");
        expect(screen.queryByRole("button", { name: "Availability" })).not.toBeInTheDocument();
        expect(screen.queryByRole("button", { name: "Cancel" })).not.toBeInTheDocument();
        expect(api.loadAppointmentsPage).toHaveBeenCalledExactlyOnceWith({ scope: "upcoming", cursor: null });

        await act(async () => { pendingDesk.resolve(pagedDesk); });
        expect(bookingNames()).toEqual(rows);
        expect(screen.getByText("5 upcoming")).toBeInTheDocument();
        expect(screen.queryByText("Loading your schedule…")).not.toBeInTheDocument();
        expect(screen.getByRole("button", { name: "Availability" })).toBeInTheDocument();
        expect(screen.getByRole("button", { name: "Load more" })).toBeInTheDocument();
        expect(api.loadAppointments).toHaveBeenCalledTimes(1);
      } finally {
        vi.useRealTimers();
      }
    });

    function mismatchedReads(early, grouped) {
      const firstDesk = Promise.withResolvers();
      const refresh = Promise.withResolvers();
      const api = fakeApi({
        loadAppointments: vi.fn().mockReturnValueOnce(firstDesk.promise).mockReturnValueOnce(refresh.promise),
        loadAppointmentsPage: vi.fn().mockResolvedValue({ rows: early.upcoming, total: early.upcomingTotal }),
      });
      return { api, refresh, showGrouped: () => act(async () => { firstDesk.resolve(grouped); }) };
    }

    const twoBookings = { ...desk, upcomingTotal: 2 };
    const oneBooking = { ...desk, upcoming: [desk.upcoming[1]], upcomingTotal: 1 };
    const differentBookings = {
      ...twoBookings,
      upcoming: [{ ...desk.upcoming[0], id: "sa-4", memberName: "Marisol Vega" }, desk.upcoming[1]],
    };

    it.each([
      ["confirmed", twoBookings, oneBooking, true],
      ["cancelled", oneBooking, twoBookings, false],
      ["replaced with the total unchanged", differentBookings, twoBookings, false],
    ])("quietly reconciles a booking %s between snapshots", async (_, early, grouped, visibleEarly) => {
      vi.useFakeTimers();
      try {
        const { api, refresh, showGrouped } = mismatchedReads(early, grouped);
        render(<StewardAppointmentsPanel api={api} onNotice={vi.fn()} />);
        await act(async () => { await vi.advanceTimersByTimeAsync(500); });
        expect(Boolean(screen.queryByText("Jordan Mills"))).toBe(visibleEarly);
        expect(screen.getByText(`${early.upcomingTotal} upcoming`)).toBeInTheDocument();
        expect(api.loadAppointments).toHaveBeenCalledTimes(1);

        await showGrouped();
        expect(Boolean(screen.queryByText("Jordan Mills"))).toBe(!visibleEarly);
        expect(screen.getByText(`${grouped.upcomingTotal} upcoming`)).toBeInTheDocument();
        expect(screen.getByRole("button", { name: "Availability" })).toBeInTheDocument();
        expect(screen.queryByText("Loading your schedule…")).not.toBeInTheDocument();
        expect(screen.queryByRole("alert")).not.toBeInTheDocument();
        expect(api.loadAppointments).toHaveBeenCalledTimes(2);

        await act(async () => { refresh.resolve(early); });
        expect(Boolean(screen.queryByText("Jordan Mills"))).toBe(visibleEarly);
        expect(screen.getByText(`${early.upcomingTotal} upcoming`)).toBeInTheDocument();
        expect(api.loadAppointments).toHaveBeenCalledTimes(2);
      } finally {
        vi.useRealTimers();
      }
    });

    it("refreshes when only the total differs and keeps the grouped desk if the refresh fails", async () => {
      vi.useFakeTimers();
      try {
        const { api, refresh, showGrouped } = mismatchedReads({ ...pagedDesk, upcomingTotal: 6 }, pagedDesk);
        render(<StewardAppointmentsPanel api={api} onNotice={vi.fn()} />);
        await act(async () => { await vi.advanceTimersByTimeAsync(500); });
        expect(screen.getByText("6 upcoming")).toBeInTheDocument();
        await showGrouped();
        expect(api.loadAppointments).toHaveBeenCalledTimes(2);
        await act(async () => { refresh.reject(new Error("Quiet refresh failed")); });
        expect(screen.getByText("5 upcoming")).toBeInTheDocument();
        expect(screen.getByText("Jordan Mills")).toBeInTheDocument();
        expect(screen.queryByRole("alert")).not.toBeInTheDocument();
        expect(screen.queryByRole("button", { name: "Try again" })).not.toBeInTheDocument();
        expect(api.loadAppointments).toHaveBeenCalledTimes(2);
      } finally {
        vi.useRealTimers();
      }
    });

    it("keeps the grouped desk visible when the early page omits rows", async () => {
      vi.useFakeTimers();
      try {
        const pendingDesk = Promise.withResolvers();
        const api = fakeApi({
          loadAppointments: vi.fn().mockResolvedValue(pagedDesk).mockReturnValueOnce(pendingDesk.promise),
          loadAppointmentsPage: vi.fn().mockResolvedValue({ total: pagedDesk.upcomingTotal }),
        });
        render(<StewardAppointmentsPanel api={api} onNotice={vi.fn()} />);
        await act(async () => { await vi.advanceTimersByTimeAsync(500); });
        expect(api.loadAppointmentsPage).toHaveBeenCalledTimes(1);
        await act(async () => { pendingDesk.resolve(pagedDesk); });
        expect(screen.getByText("Jordan Mills")).toBeInTheDocument();
        expect(screen.getByRole("button", { name: "Availability" })).toBeInTheDocument();
        expect(screen.queryByRole("alert")).not.toBeInTheDocument();
      } finally {
        vi.useRealTimers();
      }
    });

    it.each(["unmount", "API change"])("discards a quiet refresh after %s", async (change) => {
      vi.useFakeTimers();
      try {
        const { api, refresh, showGrouped } = mismatchedReads(twoBookings, oneBooking);
        const { rerender, unmount } = render(<StewardAppointmentsPanel api={api} onNotice={vi.fn()} />);
        await act(async () => { await vi.advanceTimersByTimeAsync(500); });
        await showGrouped();
        expect(api.loadAppointments).toHaveBeenCalledTimes(2);
        if (change === "unmount") unmount();
        else {
          const replacement = fakeApi({ loadAppointments: vi.fn().mockResolvedValue(oneBooking) });
          await act(async () => { rerender(<StewardAppointmentsPanel api={replacement} onNotice={vi.fn()} />); });
        }
        stateWrites.calls = [];
        stateWrites.active = true;
        await act(async () => { refresh.resolve(twoBookings); });
        expect(stateWrites.calls).toEqual([]);
      } finally {
        stateWrites.active = false;
        vi.useRealTimers();
      }
    });

    it("does not start another early read when the effect restarts before grouped success", async () => {
      vi.useFakeTimers();
      try {
        const priorDesk = Promise.withResolvers();
        const nextDesk = Promise.withResolvers();
        const earlyPage = Promise.withResolvers();
        const api = fakeApi({
          loadAppointments: vi.fn().mockReturnValueOnce(priorDesk.promise).mockReturnValueOnce(nextDesk.promise),
          loadAppointmentsPage: vi.fn().mockReturnValue(earlyPage.promise),
        });
        const view = (lang) => <LanguageProvider lang={lang}><StewardAppointmentsPanel api={api} onNotice={vi.fn()} /></LanguageProvider>;
        const { rerender } = render(view("en"));
        await act(async () => { await vi.advanceTimersByTimeAsync(500); });
        expect(api.loadAppointmentsPage).toHaveBeenCalledTimes(1);
        rerender(view("es"));
        await act(async () => { await vi.advanceTimersByTimeAsync(500); });
        expect(api.loadAppointments).toHaveBeenCalledTimes(2);
        expect(api.loadAppointmentsPage).toHaveBeenCalledTimes(1);
        await act(async () => {
          nextDesk.resolve(oneBooking);
          priorDesk.resolve(twoBookings);
          earlyPage.resolve({ rows: twoBookings.upcoming, total: 2 });
        });
        expect(screen.getByText("Ava Ramos")).toBeInTheDocument();
        expect(screen.queryByText("Jordan Mills")).not.toBeInTheDocument();
      } finally {
        vi.useRealTimers();
      }
    });

    it("adopts a grouped success while the early page is still in flight", async () => {
      vi.useFakeTimers();
      try {
        const pendingDesk = Promise.withResolvers();
        const pendingPage = Promise.withResolvers();
        const api = fakeApi({
          loadAppointments: vi.fn().mockReturnValue(pendingDesk.promise),
          loadAppointmentsPage: vi.fn().mockReturnValue(pendingPage.promise),
        });
        render(<StewardAppointmentsPanel api={api} onNotice={vi.fn()} />);
        await act(async () => { await vi.advanceTimersByTimeAsync(500); });
        expect(api.loadAppointmentsPage).toHaveBeenCalledTimes(1);
        await act(async () => { pendingDesk.resolve(pagedDesk); });
        expect(screen.getByRole("button", { name: "Availability" })).toBeInTheDocument();
        stateWrites.calls = [];
        stateWrites.active = true;
        await act(async () => { pendingPage.resolve({ rows: [], total: 0 }); });
        expect(stateWrites.calls).toEqual([]);
        expect(screen.getByText("Jordan Mills")).toBeInTheDocument();
        expect(screen.getByText("5 upcoming")).toBeInTheDocument();
        expect(api.loadAppointments).toHaveBeenCalledTimes(1);
      } finally {
        stateWrites.active = false;
        vi.useRealTimers();
      }
    });

    it("skips the extra first-page read when the desk is quick", async () => {
      vi.useFakeTimers();
      try {
        const api = fakeApi({ loadAppointmentsPage: vi.fn() });
        render(<StewardAppointmentsPanel api={api} onNotice={vi.fn()} />);
        await act(async () => { await vi.advanceTimersByTimeAsync(500); });
        expect(screen.getByText("Jordan Mills")).toBeInTheDocument();
        expect(api.loadAppointmentsPage).not.toHaveBeenCalled();
      } finally {
        vi.useRealTimers();
      }
    });

    it("does not restore an early booking when the full read has already failed", async () => {
      vi.useFakeTimers();
      try {
        let rejectDesk;
        let resolvePage;
        const api = fakeApi({
          loadAppointments: vi.fn(() => new Promise((_, reject) => { rejectDesk = reject; })),
          loadAppointmentsPage: vi.fn(() => new Promise((resolve) => { resolvePage = resolve; })),
        });
        render(<StewardAppointmentsPanel api={api} onNotice={vi.fn()} />);
        await act(async () => { await vi.advanceTimersByTimeAsync(500); });
        await act(async () => { rejectDesk(new Error("Desk read failed")); });
        await act(async () => { resolvePage({ rows: [desk.upcoming[0]], total: 1 }); });

        expect(screen.queryByText("Jordan Mills")).not.toBeInTheDocument();
        expect(screen.getByRole("alert")).toHaveTextContent("Couldn't load your one-on-ones.");
        expect(screen.getByRole("button", { name: "Try again" })).toBeInTheDocument();
      } finally {
        vi.useRealTimers();
      }
    });

    it("discloses the slice, walks the keyset, and appends — never replaces", async () => {
      const api = fakeApi({
        loadAppointments: vi.fn().mockResolvedValue(JSON.parse(JSON.stringify(pagedDesk))),
        loadAppointmentsPage: vi.fn().mockResolvedValue({
          rows: [{ id: "sa-9", memberName: "Marisol Vega", type: "contract_questions", durationMinutes: 45, startsAt: "2036-08-11T17:00:00Z", endsAt: "2036-08-11T17:45:00Z", status: "confirmed", reasonCategory: "pay", routedVia: "chapter" }],
          nextCursor: null,
          total: 5,
        }),
      });
      render(<StewardAppointmentsPanel api={api} onNotice={vi.fn()} />);
      const loadMore = await screen.findByRole("button", { name: "Load more" });
      // The header count and the pager line report the TRUE windowed total,
      // not the loaded slice.
      expect(screen.getByText("5 upcoming")).toBeInTheDocument();
      expect(screen.getByText(/Showing 2 of 5/)).toBeInTheDocument();
      fireEvent.click(loadMore);
      await waitFor(() => expect(screen.getByText("Marisol Vega")).toBeInTheDocument());
      expect(api.loadAppointmentsPage).toHaveBeenCalledWith({
        scope: "upcoming",
        cursor: { startsAt: "2036-08-06T13:30:00Z", id: "sa-1" },
      });
      // Appended: page one is still on screen alongside the new row.
      expect(screen.getByText("Jordan Mills")).toBeInTheDocument();
      expect(screen.getByText("Ava Ramos")).toBeInTheDocument();
      // The walk is spent (nextCursor null, 3 of 5 loaded — the refresh
      // disclosure takes over from the Load more button).
      await waitFor(() => expect(screen.queryByRole("button", { name: "Load more" })).not.toBeInTheDocument());
    });

    it("an api double without the pager method degrades to the seeded page", async () => {
      // The pre-paging fixture: no totals, no cursors, no loadAppointmentsPage.
      render(<StewardAppointmentsPanel api={fakeApi()} onNotice={vi.fn()} />);
      await waitFor(() => expect(screen.getByText("Jordan Mills")).toBeInTheDocument());
      expect(screen.queryByRole("button", { name: "Load more" })).not.toBeInTheDocument();
      expect(screen.queryByText(/Showing/)).not.toBeInTheDocument();
    });
  });
  // BUG-UG-STEWARD-APPOINTMENTS-RAW-BACKEND-ERROR-AS-PAGE-COPY-20260920:
  // the desk's own loader painted MemberApiError.message — "One-on-ones desk:
  // <PostgREST text>" — as page copy, so `err.message || t(...)` never reached
  // the catalogue line. Same repair useDesk.js took for the shared staff planes.
  describe("backend failure text never becomes page copy", () => {
    const deskError = () => new MemberApiError("One-on-ones desk", {
      message: "permission denied for table member_appointments",
    });

    function renderIn(lang, api, onNotice = vi.fn()) {
      return render(
        <LanguageProvider lang={lang}>
          <StewardAppointmentsPanel api={api} onNotice={onNotice} />
        </LanguageProvider>,
      );
    }

    function assertNoBackendText(text) {
      expect(text).not.toMatch(/permission denied/);
      expect(text).not.toMatch(/One-on-ones desk:/);
      expect(text).not.toMatch(/One-on-ones outcome:/);
      expect(text).not.toMatch(/One-on-ones schedule:/);
      expect(text).not.toMatch(/Appointment slots:/);
    }

    it.each([
      ["en", "Couldn't load your one-on-ones."],
      ["es", "No se pudieron cargar tus reuniones individuales."],
    ])("shows the %s catalogue line when the desk load fails", async (lang, expected) => {
      const api = fakeApi({ loadAppointments: vi.fn().mockRejectedValue(deskError()) });
      const { container } = renderIn(lang, api);
      const alert = await waitFor(() => {
        const found = container.querySelector(".cwk-alert");
        expect(found).not.toBeNull();
        return found;
      });
      expect(within(alert).getByText(expected)).toBeInTheDocument();
      assertNoBackendText(alert.textContent);
    });

    it.each([
      ["en", "Completed", "completed", "That committee action could not be saved."],
      ["es", "No asistió", "no_show", "No se pudo guardar esa acción del comité."],
    ])("keeps a refused %s appointment outcome beside that booking", async (lang, name, outcome, expected) => {
      const onNotice = vi.fn();
      const retry = Promise.withResolvers();
      const api = fakeApi({
        markOutcome: vi.fn().mockRejectedValueOnce(new MemberApiError("One-on-ones outcome", {
          message: "permission denied for table member_appointments",
        })).mockReturnValueOnce(retry.promise),
      });
      renderIn(lang, api, onNotice);
      const booking = (await screen.findByText("Ava Ramos")).closest(".cwk-row");
      const otherBooking = screen.getByText("Jordan Mills").closest(".cwk-row");
      const action = within(booking).getByRole("button", { name });
      fireEvent.click(action);

      const alert = await within(booking).findByRole("alert");
      expect(alert).toHaveTextContent(expected);
      expect(alert.previousElementSibling).toContainElement(action);
      expect(within(otherBooking).queryByRole("alert")).not.toBeInTheDocument();
      expect(api.markOutcome).toHaveBeenCalledExactlyOnceWith("sa-2", outcome);
      expect(onNotice).not.toHaveBeenCalled();
      assertNoBackendText(alert.textContent);

      fireEvent.click(action);
      expect(within(booking).queryByRole("alert")).not.toBeInTheDocument();
      await act(async () => { retry.resolve({}); });
      expect(api.markOutcome).toHaveBeenCalledTimes(2);
    });

    it.each([
      ["en", "Couldn't save availability."],
      ["es", "No se pudo guardar la disponibilidad."],
    ])("shows the %s catalogue line inside the sheet when the availability save fails", async (lang, expected) => {
      const onNotice = vi.fn();
      const api = fakeApi({
        setSchedule: vi.fn().mockRejectedValue(new MemberApiError("One-on-ones schedule", {
          message: "permission denied for table steward_availability",
        })),
      });
      renderIn(lang, api, onNotice);
      fireEvent.click(await screen.findByRole("button", { name: lang === "es" ? "Disponibilidad" : "Availability" }));
      const dialog = screen.getByRole("dialog");
      fireEvent.click(await screen.findByRole("button", { name: lang === "es" ? "Guardar disponibilidad" : "Save availability" }));
      const alert = await within(dialog).findByRole("alert");
      expect(alert).toHaveTextContent(expected);
      assertNoBackendText(alert.textContent);
      expect(onNotice).not.toHaveBeenCalled();
    });

    it.each([
      ["en", "Couldn't load open times."],
      ["es", "No se pudieron cargar los horarios."],
    ])("shows the %s catalogue line when the reschedule slot load fails", async (lang, expected) => {
      const api = fakeApi({
        slots: vi.fn().mockRejectedValue(new MemberApiError("Appointment slots", {
          message: "permission denied for function get_appointment_slots",
        })),
      });
      renderIn(lang, api);
      fireEvent.click(await screen.findByRole("button", { name: lang === "es" ? "Proponer otro horario" : "Propose new time" }));
      const alert = await screen.findByRole("alert");
      expect(alert).toHaveTextContent(expected);
      assertNoBackendText(alert.textContent);
    });
  });

  // UX-UG-STEWARD-APPOINTMENTS-DESK-LOADING-COPY-UNDER-ERROR-20260920: a
  // failed first load never clears the null desk, so the header note kept
  // saying the schedule was loading directly above the failure card, and the
  // card announced through a polite region mounted already populated — the
  // shape a screen reader skips. Same repair the events desk took in
  // BUG-UG-WEB-EVENTS-DESK-SHOWS-EMPTY-STATE-WHILE-LOADING-20260914.
  describe("a failed first load replaces the loading copy with an announced failure", () => {
    it("stops claiming the schedule is loading and exposes the card as an alert", async () => {
      const api = fakeApi({
        loadAppointments: vi.fn().mockRejectedValue(new MemberApiError("One-on-ones desk", {
          message: "permission denied for table member_appointments",
        })),
      });
      render(<StewardAppointmentsPanel api={api} onNotice={vi.fn()} />);
      const alert = await screen.findByRole("alert");
      expect(alert).toHaveTextContent("Couldn't load your one-on-ones.");
      expect(alert).toHaveClass("cwk-alert");
      expect(screen.queryByText("Loading your schedule…")).not.toBeInTheDocument();
    });

    it("keeps Try again reachable and restores the header note once the desk loads", async () => {
      const api = fakeApi({
        loadAppointments: vi.fn()
          .mockRejectedValueOnce(new MemberApiError("One-on-ones desk", { message: "permission denied" }))
          .mockResolvedValue(JSON.parse(JSON.stringify(desk))),
      });
      render(<StewardAppointmentsPanel api={api} onNotice={vi.fn()} />);
      fireEvent.click(await screen.findByRole("button", { name: "Try again" }));
      await waitFor(() => expect(screen.getByText(/4 completed · 1 no-shows/)).toBeInTheDocument());
      expect(screen.queryByRole("alert")).not.toBeInTheDocument();
      expect(screen.queryByText("Loading your schedule…")).not.toBeInTheDocument();
    });

    it("still shows the loading copy while a first load is genuinely in flight", async () => {
      const api = fakeApi({ loadAppointments: vi.fn().mockImplementation(() => new Promise(() => {})) });
      render(<StewardAppointmentsPanel api={api} onNotice={vi.fn()} />);
      expect(await screen.findByText("Loading your schedule…")).toBeInTheDocument();
      expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    });
  });

  // UX-UG-AVAILABILITY-EDITOR-OUTCOMES-UNDER-MODAL-BACKDROP-20260920: the
  // editor sent every outcome to the app toast, a sibling of the modal tree at
  // z-index 70 that the z-index 90 backdrop dims and useModalIsolation marks
  // inert and aria-hidden. Outcomes that leave the sheet open must render
  // inside the Dialog; only the save that closes it may use the toast.
  describe("availability outcomes that keep the sheet open render inside it", () => {
    async function openEditor(api, onNotice) {
      render(<StewardAppointmentsPanel api={api} onNotice={onNotice} />);
      fireEvent.click(await screen.findByRole("button", { name: "Availability" }));
      return screen.getByRole("dialog");
    }

    it("reports a save failure as an in-dialog alert and never through the toast", async () => {
      const onNotice = vi.fn();
      const api = fakeApi({
        setSchedule: vi.fn().mockRejectedValue(new Error("permission denied for table steward_availability")),
      });
      const dialog = await openEditor(api, onNotice);
      fireEvent.click(screen.getByRole("button", { name: "Save availability" }));

      const alert = await within(dialog).findByRole("alert");
      expect(alert).toHaveTextContent("Couldn't save availability.");
      expect(alert.textContent).not.toMatch(/permission denied/);
      expect(onNotice).not.toHaveBeenCalled();
      expect(screen.getByRole("dialog")).toBeInTheDocument();
    });

    it.each([
      ["en", "Availability", "Block dates", "First blocked day", "Last blocked day", "Choose the first blocked day.", "Choose the last blocked day.", "The last blocked day must be on or after the first."],
      ["es", "Disponibilidad", "Bloquear fechas", "Primer día bloqueado", "Último día bloqueado", "Elige el primer día bloqueado.", "Elige el último día bloqueado.", "El último día bloqueado debe ser el mismo día que el primero o posterior."],
    ])("explains what blocks adding blackout dates (%s)", async (lang, availability, submit, firstLabel, lastLabel, needsFirst, needsLast, needsOrder) => {
      const api = fakeApi();
      render(<LanguageProvider lang={lang}><StewardAppointmentsPanel api={api} /></LanguageProvider>);
      fireEvent.click(await screen.findByRole("button", { name: availability }));
      const dialog = within(screen.getByRole("dialog"));
      const add = dialog.getByRole("button", { name: submit });
      function expectBlocked(reason) {
        expect(add).toBeEnabled();
        expect(add).toHaveAttribute("aria-disabled", "true");
        expect(add).toHaveAccessibleDescription(reason);
        expect(fireEvent.keyDown(add, { key: "Enter" })).toBe(false);
        expect(dialog.getByRole("alert")).toHaveTextContent(reason);
        expect(api.addBlackout).not.toHaveBeenCalled();
        expect(api.setSchedule).not.toHaveBeenCalled();
      }
      expectBlocked(needsFirst);
      fireEvent.change(dialog.getByLabelText(firstLabel), { target: { value: "2036-09-04" } });
      expectBlocked(needsLast);
      fireEvent.change(dialog.getByLabelText(lastLabel), { target: { value: "2036-09-01" } });
      expectBlocked(needsOrder);
      fireEvent.change(dialog.getByLabelText(lastLabel), { target: { value: "2036-09-04" } });
      fireEvent.click(add);
      await waitFor(() => expect(api.addBlackout).toHaveBeenCalledExactlyOnceWith("2036-09-04", "2036-09-04"));
    });

    it.each(["en", "es"])("shows blackout add results beside Block dates in %s", async (lang) => {
      const onNotice = vi.fn();
      const api = fakeApi({ addBlackout: vi.fn()
        .mockRejectedValueOnce(new Error("blackout refused"))
        .mockResolvedValue({}) });
      render(<LanguageProvider lang={lang}><StewardAppointmentsPanel api={api} onNotice={onNotice} /></LanguageProvider>);
      fireEvent.click(await screen.findByRole("button", { name: t(lang, "appt.editAvailability") }));
      const dialog = within(screen.getByRole("dialog"));
      const add = dialog.getByRole("button", { name: t(lang, "appt.addBlackout") });
      const first = dialog.getByLabelText(t(lang, "appt.blackoutStart"));
      const last = dialog.getByLabelText(t(lang, "appt.blackoutEnd"));
      fireEvent.change(first, { target: { value: "2036-09-01" } });
      fireEvent.change(last, { target: { value: "2036-09-04" } });
      fireEvent.click(add);

      const alert = await dialog.findByRole("alert");
      expect(alert).toHaveTextContent(t(lang, "appt.availabilitySaveFailed"));
      expect(alert.previousElementSibling).toContainElement(add);
      // The alert commits before the panel's focus effect runs.
      await waitFor(() => expect(alert).toHaveFocus());
      expect(first).toHaveValue("2036-09-01");
      expect(last).toHaveValue("2036-09-04");

      fireEvent.click(add);
      const status = await dialog.findByRole("status");
      expect(status).toHaveTextContent(t(lang, "appt.blackoutAdded"));
      expect(status.previousElementSibling).toContainElement(add);
      expect(dialog.queryByRole("alert")).not.toBeInTheDocument();
      expect(first).toHaveValue("");
      expect(last).toHaveValue("");
      expect(api.addBlackout.mock.calls).toEqual([["2036-09-01", "2036-09-04"], ["2036-09-01", "2036-09-04"]]);
      expect(onNotice).not.toHaveBeenCalled();
      expect(screen.getByRole("dialog")).toBeInTheDocument();
    });

    it("reports a blackout archiving failure as an in-dialog alert in catalogue copy", async () => {
      const onNotice = vi.fn();
      const api = fakeApi({
        archiveBlackout: vi.fn().mockRejectedValue(new Error("permission denied for table steward_blackouts")),
      });
      const dialog = await openEditor(api, onNotice);
      fireEvent.click(within(dialog).getByRole("button", { name: "Archive blocked dates Aug 24, 2036 – Aug 28, 2036" }));

      const alert = await within(dialog).findByRole("alert");
      expect(alert).toHaveTextContent("The dates could not be archived.");
      expect(alert.textContent).not.toMatch(/permission denied/);
      expect(onNotice).not.toHaveBeenCalled();
    });

    it("clears a stale outcome when the next action starts", async () => {
      const onNotice = vi.fn();
      const api = fakeApi({
        archiveBlackout: vi.fn().mockRejectedValue(new Error("permission denied for table steward_blackouts")),
      });
      const dialog = await openEditor(api, onNotice);
      fireEvent.click(within(dialog).getByRole("button", { name: "Archive blocked dates Aug 24, 2036 – Aug 28, 2036" }));
      expect(await within(dialog).findByRole("alert")).toHaveTextContent("The dates could not be archived.");

      fireEvent.change(within(dialog).getByLabelText("First blocked day"), { target: { value: "2036-09-01" } });
      fireEvent.change(within(dialog).getByLabelText("Last blocked day"), { target: { value: "2036-09-04" } });
      fireEvent.click(within(dialog).getByRole("button", { name: "Block dates" }));

      const status = await within(screen.getByRole("dialog")).findByRole("status");
      expect(status).toHaveTextContent("Dates blocked");
      expect(within(screen.getByRole("dialog")).queryByRole("alert")).not.toBeInTheDocument();
    });

    it("clears the previous availability receipt when the editor opens again", async () => {
      const api = fakeApi();
      await openEditor(api, vi.fn());
      fireEvent.click(screen.getByRole("button", { name: "Save availability" }));
      await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());

      const opener = screen.getByRole("button", { name: "Availability" });
      expect(opener).toHaveAccessibleDescription("Availability saved");
      fireEvent.click(opener);
      expect(screen.getByRole("dialog")).toBeInTheDocument();
      expect(screen.queryByText("Availability saved")).not.toBeInTheDocument();
    });
  });
});

// A11Y-UG-AVAILABILITY-EDITOR-WEEKDAY-AND-BLACKOUT-NAMES-20260920. Seven
// weekday blocks used to share four accessible names — "Add hours", "Start",
// "End", "Remove window" — with the day itself a decorative span, and blackout
// rows painted the Postgres wire date in both languages with a bare action label.
describe("availability editor weekday groups and blackout names", () => {
  function openEditor(lang) {
    render(
      <LanguageProvider lang={lang}>
        <StewardAppointmentsPanel api={fakeApi()} onNotice={vi.fn()} />
      </LanguageProvider>,
    );
    return screen.findByRole("button", { name: lang === "es" ? "Disponibilidad" : "Availability" });
  }

  it.each([
    ["en", "Availability", /^Archive blocked dates /, "Archived blocked dates", /^Restore blocked dates /],
    ["es", "Disponibilidad", /^Archivar los días bloqueados /, "Días bloqueados archivados", /^Restaurar los días bloqueados /],
  ])("archives and restores a blocked date range without leaving Availability (%s)", async (lang, availability, archive, archiveList, restore) => {
    const row = desk.blackouts[0];
    let archived = false;
    const api = fakeApi({
      loadAppointments: vi.fn(async () => ({ ...desk, blackouts: archived ? [] : [row] })),
      archiveBlackout: vi.fn(async () => { archived = true; }),
      loadArchivedBlackouts: vi.fn(async () => ({ items: archived ? [row] : [], next: null })),
      restoreBlackout: vi.fn(async () => { archived = false; }),
    });
    render(<LanguageProvider lang={lang}><StewardAppointmentsPanel api={api} onNotice={vi.fn()} /></LanguageProvider>);
    fireEvent.click(await screen.findByRole("button", { name: availability }));
    fireEvent.click(await screen.findByRole("button", { name: archive }));
    await waitFor(() => expect(screen.queryByRole("button", { name: archive })).toBeNull());
    expect(api.archiveBlackout).toHaveBeenCalledExactlyOnceWith("b1");
    fireEvent.click(screen.getByRole("button", { name: archiveList }));
    fireEvent.click(await screen.findByRole("button", { name: restore }));
    expect(await screen.findByRole("button", { name: archive })).toBeVisible();
    expect(api.restoreBlackout).toHaveBeenCalledExactlyOnceWith("b1");
  });

  // #13894: a restore that saved but whose desk could not be
  // read again must not claim success or empty the archive, or the range
  // vanishes from both lists while the read error sits behind the editor.
  it("says when a restore saved but the desk could not be read again, and keeps the archive as it was", async () => {
    const row = desk.blackouts[0];
    let archived = true;
    let deskFails = false;
    const api = fakeApi({
      loadAppointments: vi.fn(async () => {
        if (deskFails) throw new Error("network unavailable");
        return { ...desk, blackouts: archived ? [] : [row] };
      }),
      loadArchivedBlackouts: vi.fn(async () => ({ items: archived ? [row] : [], next: null })),
      restoreBlackout: vi.fn(async () => { archived = false; deskFails = true; }),
    });
    render(<StewardAppointmentsPanel api={api} onNotice={vi.fn()} />);
    fireEvent.click(await screen.findByRole("button", { name: "Availability" }));
    fireEvent.click(screen.getByRole("button", { name: "Archived blocked dates" }));
    const restore = await screen.findByRole("button", { name: /^Restore blocked dates / });
    const archiveReads = api.loadArchivedBlackouts.mock.calls.length;
    fireEvent.click(restore);
    await waitFor(() => expect(api.restoreBlackout).toHaveBeenCalledExactlyOnceWith("b1"));
    expect(await screen.findByText(t("en", "appt.blackoutChangeNotShown"))).toBeVisible();
    expect(screen.queryByText(t("en", "appt.blackoutRestored"))).toBeNull();
    expect(api.loadArchivedBlackouts.mock.calls.length).toBe(archiveReads);
    expect(screen.getByRole("button", { name: /^Restore blocked dates / })).toBeVisible();
    // #13894: reopening Availability does not read the desk, so the
    // warning offers a Try again that does; once it answers, the archive is
    // read again and the restore is confirmed.
    const deskReads = api.loadAppointments.mock.calls.length;
    deskFails = false;
    fireEvent.click(screen.getByRole("button", { name: t("en", "appt.blackoutChangeRetry") }));
    expect(await screen.findByText(t("en", "appt.blackoutRestored"))).toBeVisible();
    expect(api.loadAppointments.mock.calls.length).toBeGreaterThan(deskReads);
    await waitFor(() => expect(api.loadArchivedBlackouts.mock.calls.length).toBeGreaterThan(archiveReads));
    await waitFor(() => expect(screen.queryByRole("button", { name: /^Restore blocked dates / })).toBeNull());
    expect(screen.getByRole("button", { name: /^Archive blocked dates / })).toBeVisible();
  });

  // #14000: while Try again reads the desk, the button says so and
  // is announced busy, stays focusable, and a second press starts nothing.
  it("marks Try again busy while it reads the desk again", async () => {
    const row = desk.blackouts[0];
    let archived = true;
    let deskFails = false;
    let releaseDesk = null;
    const api = fakeApi({
      loadAppointments: vi.fn(async () => {
        if (releaseDesk === false) return new Promise((resolve) => { releaseDesk = () => resolve({ ...desk, blackouts: [row] }); });
        if (deskFails) throw new Error("network unavailable");
        return { ...desk, blackouts: archived ? [] : [row] };
      }),
      loadArchivedBlackouts: vi.fn(async () => ({ items: archived ? [row] : [], next: null })),
      restoreBlackout: vi.fn(async () => { archived = false; deskFails = true; }),
    });
    render(<StewardAppointmentsPanel api={api} onNotice={vi.fn()} />);
    fireEvent.click(await screen.findByRole("button", { name: "Availability" }));
    fireEvent.click(screen.getByRole("button", { name: "Archived blocked dates" }));
    fireEvent.click(await screen.findByRole("button", { name: /^Restore blocked dates / }));
    expect(await screen.findByText(t("en", "appt.blackoutChangeNotShown"))).toBeVisible();
    const retry = screen.getByRole("button", { name: t("en", "appt.blackoutChangeRetry") });
    expect(retry).not.toHaveAttribute("aria-busy");
    const deskReads = api.loadAppointments.mock.calls.length;
    releaseDesk = false;
    fireEvent.click(retry);
    const pending = await screen.findByRole("button", { name: t("en", "appt.blackoutChangeRetrying") });
    expect(pending).toHaveAttribute("aria-busy", "true");
    expect(pending).toHaveAttribute("aria-disabled", "true");
    expect(pending).not.toBeDisabled();
    pending.focus();
    expect(pending).toHaveFocus();
    fireEvent.click(pending);
    expect(api.loadAppointments.mock.calls.length).toBe(deskReads + 1);
    expect(t("es", "appt.blackoutChangeRetrying")).toBe("Leyendo tus días bloqueados…");
    await waitFor(() => expect(typeof releaseDesk).toBe("function"));
    await act(async () => { releaseDesk(); });
    expect(await screen.findByText(t("en", "appt.blackoutRestored"))).toBeVisible();
    expect(screen.queryByRole("button", { name: t("en", "appt.blackoutChangeRetrying") })).toBeNull();
    expect(api.loadAppointments.mock.calls.length).toBe(deskReads + 1);
  });

  it("retries a failed archive read, walks pages, and keeps a refused restore available", async () => {
    const cursor = { id: "b1", archivedAt: "2036-06-01T00:00:00Z" };
    const first = { ...desk.blackouts[0] };
    const second = { id: "b2", startDate: "2036-09-01", endDate: "2036-09-02" };
    const api = fakeApi({
      loadArchivedBlackouts: vi.fn(async (before) => before ? { items: [second], next: null } : { items: [first], next: cursor })
        .mockRejectedValueOnce(new Error("network unavailable")),
      restoreBlackout: vi.fn().mockRejectedValue(new MemberApiError("Blackout restore", { code: "23P01", message: "booking conflict" })),
    });
    render(<StewardAppointmentsPanel api={api} onNotice={vi.fn()} />);
    fireEvent.click(await screen.findByRole("button", { name: "Availability" }));
    fireEvent.click(screen.getByRole("button", { name: "Archived blocked dates" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Archived dates could not load.");
    fireEvent.click(screen.getByRole("button", { name: "Try loading again" }));
    fireEvent.click(await screen.findByRole("button", { name: "Next" }));
    const restore = await screen.findByRole("button", { name: "Restore blocked dates Sep 1, 2036 – Sep 2, 2036" });
    fireEvent.click(restore);
    expect(await screen.findByRole("alert")).toHaveTextContent("An existing one-on-one falls within these dates.");
    expect(restore).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Previous" }));
    expect(await screen.findByRole("button", { name: "Restore blocked dates Aug 24, 2036 – Aug 28, 2036" })).toBeVisible();
    expect(api.loadArchivedBlackouts.mock.calls).toEqual([[null], [null], [cursor], [null]]);
    expect(api.restoreBlackout).toHaveBeenCalledExactlyOnceWith("b2");
  });

  it("puts each weekday's controls in a group named by that weekday", async () => {
    fireEvent.click(await openEditor("en"));

    // The fixture's single window is on weekday 2, so Tuesday owns the time
    // controls and Monday owns none: the group boundary is what tells a
    // screen reader which day a repeated name belongs to.
    const tuesday = await screen.findByRole("group", { name: "Tuesday" });
    expect(within(tuesday).getByRole("button", { name: "Add hours" })).toBeInTheDocument();
    expect(within(tuesday).getByLabelText("Start")).toHaveValue("09:00");
    expect(within(tuesday).getByLabelText("End")).toHaveValue("12:00");
    expect(within(tuesday).getByRole("button", { name: "Remove window" })).toBeInTheDocument();

    const monday = screen.getByRole("group", { name: "Monday" });
    expect(within(monday).getByRole("button", { name: "Add hours" })).toBeInTheDocument();
    expect(within(monday).queryByLabelText("Start")).toBeNull();
    expect(monday).toHaveTextContent("Not bookable");

    for (const day of ["Sunday", "Wednesday", "Thursday", "Friday", "Saturday"]) {
      expect(screen.getByRole("group", { name: day })).toBeInTheDocument();
    }
  });

  it("names the weekday groups in Spanish", async () => {
    fireEvent.click(await openEditor("es"));

    const martes = await screen.findByRole("group", { name: "martes" });
    expect(within(martes).getByRole("button", { name: "Añadir horas" })).toBeInTheDocument();
    expect(within(martes).getByLabelText("Inicio")).toHaveValue("09:00");
    expect(screen.getByRole("group", { name: "lunes" })).toHaveTextContent("No reservable");
  });

  it("renders a blackout range through the date formatter and names its Archive button", async () => {
    const api = fakeApi();
    render(<StewardAppointmentsPanel api={api} onNotice={vi.fn()} />);
    fireEvent.click(await screen.findByRole("button", { name: "Availability" }));

    const range = "Aug 24, 2036 – Aug 28, 2036";
    expect(await screen.findByText(range)).toBeInTheDocument();
    expect(screen.queryByText(/2036-08-24/)).toBeNull();

    const remove = screen.getByRole("button", { name: `Archive blocked dates ${range}` });
    fireEvent.click(remove);
    await waitFor(() => expect(api.archiveBlackout).toHaveBeenCalledWith("b1"));
  });

  it("renders the blackout range in Spanish", async () => {
    fireEvent.click(await openEditor("es"));
    await screen.findByRole("group", { name: "martes" });

    const day = (value) => new Intl.DateTimeFormat(localeFor("es"), {
      year: "numeric", month: "short", day: "numeric", timeZone: "UTC",
    }).format(new Date(value));
    const range = `${day("2036-08-24T00:00:00Z")} – ${day("2036-08-28T00:00:00Z")}`;

    expect(range).not.toMatch(/\d{4}-\d{2}-\d{2}/);
    expect(screen.getByText(range)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: `Archivar los días bloqueados ${range}` })).toBeInTheDocument();
  });

  // A Postgres `date` has no instant in it. Formatted in the viewer's zone,
  // UTC midnight slides a day back for every viewer west of Greenwich, so the
  // label is pinned to UTC on both ends. process.env.TZ does not reach a
  // --pool=threads worker, so each viewer zone is stubbed as the formatter's
  // default instead.
  it.each(["UTC", "America/Los_Angeles", "Pacific/Kiritimati"])(
    "keeps the blackout range on its own calendar days in %s",
    async (timeZone) => {
      const RealDateTimeFormat = Intl.DateTimeFormat;
      const stub = vi.spyOn(Intl, "DateTimeFormat").mockImplementation(function ZonedDateTimeFormat(locale, options = {}) {
        return new RealDateTimeFormat(locale, { timeZone, ...options });
      });
      try {
        render(<StewardAppointmentsPanel api={fakeApi()} onNotice={vi.fn()} />);
        fireEvent.click(await screen.findByRole("button", { name: "Availability" }));
        expect(await screen.findByText("Aug 24, 2036 – Aug 28, 2036")).toBeInTheDocument();
      } finally {
        stub.mockRestore();
      }
    },
  );
});

describe("appointment outcomes keep focus while they are saved (record 8435)", () => {
  it("keeps Completed focused while the outcome is saved, and saves it once", async () => {
    const api = fakeApi({ markOutcome: vi.fn(async () => ({})) });
    render(<StewardAppointmentsPanel api={api} onNotice={vi.fn()} />);
    await expectHeldWriteFocus(api.markOutcome, await screen.findByRole("button", { name: "Completed" }));
    expect(api.markOutcome).toHaveBeenCalledTimes(1);
  });
});
