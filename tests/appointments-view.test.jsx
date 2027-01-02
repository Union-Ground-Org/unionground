import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { AppointmentsView } from "../src/views/AppointmentsView.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { downloadEventIcs } from "../src/lib/ics.js";
import { t } from "../src/lib/i18n.js";
import { getAppointmentSlots } from "../src/lib/memberApi.js";
import { normalizeGroupTimeZones, GroupTimeZonesProvider } from "../src/lib/groupTimeZones.js";
import { WorkspaceThemeContext, IDENTITY_WORKSPACE_THEME } from "../src/lib/workspaceTheme.js";
import { expectHeldWriteFocus, expectOneWriteFromOneTick } from "./helpers/busyWriteFocus.js";

// jsdom has no createObjectURL, so the download itself is out of scope here —
// this suite pins what the VIEW hands to the ICS builder, not the file write.
vi.mock("../src/lib/ics.js", () => ({ downloadEventIcs: vi.fn() }));

// Fixture rows in get_my_appointments' shape + the loader's labels. One live
// booking (far future so the "upcoming" partition is stable), one settled.
const data = {
  member: { initials: "PR" },
  appointments: [
    { id: "appt-1", place: "Union Hall · Room 204", stewardId: "st-1", stewardName: "Sam Okafor", type: "contract_questions", durationMinutes: 30, startsAt: "2036-08-12T14:00:00Z", endsAt: "2036-08-12T14:30:00Z", status: "confirmed", reasonCategory: "pay", routedVia: "steward", dateLabel: "Wed, Aug 12", timeLabel: "10:00 AM", endTimeLabel: "10:30 AM" },
    { id: "appt-2", stewardId: "st-2", stewardName: "Priya Chandran", type: "onboarding", durationMinutes: 20, startsAt: "2026-07-14T15:00:00Z", endsAt: "2026-07-14T15:20:00Z", status: "completed", reasonCategory: "general", routedVia: "chapter", dateLabel: "Tue, Jul 14", timeLabel: "11:00 AM", endTimeLabel: "11:20 AM" },
  ],
};

// A single deterministic slot: assertions bind to the ISO instant handed back
// to onBook, never to a rendered time label, so the suite is timezone-proof.
const SLOT = "2036-08-20T14:00:00Z";

function fakeApi(overrides = {}) {
  return {
    stewards: vi.fn().mockResolvedValue([{ id: "st-1", name: "Sam Okafor" }, { id: "st-2", name: "Priya Chandran" }]),
    slots: vi.fn().mockResolvedValue({ slots: [{ startsAt: SLOT, stewardCount: 2 }] }),
    ...overrides,
  };
}

describe("appointments view", () => {
  it.each([
    ["en", "7:00 AM PDT", null],
    ["es", "7:00 a. m. PDT", null],
    ["en", "07:00 PDT", { country: "US", dateOrder: "MDY", clock: "h23" }],
  ])("shows the same chapter clock in the booking picker and review (%s, %s)", async (lang, clock, regionalFormats) => {
    const zones = normalizeGroupTimeZones({
      released: true,
      organization: { timeZone: "America/New_York" },
      chapters: [{ chapterId: "pacific", timeZone: "America/Los_Angeles" }],
    });
    render(<LanguageProvider lang={lang} regionalFormats={regionalFormats}>
      <GroupTimeZonesProvider value={{ zones }}>
        <AppointmentsView data={{ ...data, member: { chapterId: "pacific" } }} api={fakeApi()} onBook={vi.fn()} />
      </GroupTimeZonesProvider>
    </LanguageProvider>);
    fireEvent.click(screen.getByRole("button", { name: t(lang, "appt.request") }));
    fireEvent.click(screen.getByRole("button", {
      name: (label) => label.startsWith(t(lang, "appt.type.contract_questions")),
    }));
    await screen.findByRole("button", { name: "Sam Okafor" });
    fireEvent.click(screen.getByRole("button", { name: t(lang, "appt.next") }));
    fireEvent.click(await screen.findByRole("button", { name: clock }));
    fireEvent.click(screen.getByRole("button", { name: t(lang, "appt.next") }));
    expect(screen.getByText(new RegExp(`${clock.replaceAll(".", "\\.")} ·`))).toBeVisible();
  });
  it("puts bookings ending now, earlier today, and past cancelled bookings in the Fern history", () => {
    const now = "2036-08-12T14:30:00Z";
    const clock = vi.spyOn(Date, "now").mockReturnValue(Date.parse(now));
    const base = data.appointments[0];
    const appointments = [
      { ...base, id: "ends-now", endsAt: now },
      { ...base, id: "earlier-today", startsAt: "2036-08-12T10:00:00Z", endsAt: "2036-08-12T10:30:00Z" },
      { ...base, id: "past-cancelled", status: "cancelled", startsAt: "2036-08-11T10:00:00Z", endsAt: "2036-08-11T10:30:00Z" },
      { ...base, id: "still-upcoming", startsAt: "2036-08-12T15:00:00Z", endsAt: "2036-08-12T15:30:00Z" },
    ];
    try {
      const { container } = render(
        <LanguageProvider lang="en">
          <WorkspaceThemeContext.Provider value={IDENTITY_WORKSPACE_THEME}>
            <AppointmentsView data={{ ...data, appointments }} api={fakeApi()} />
          </WorkspaceThemeContext.Provider>
        </LanguageProvider>,
      );
      expect([...container.querySelectorAll(".fern-appointments-figures dt")].map((label) => [
        label.textContent, label.nextElementSibling.textContent,
      ])).toEqual([[t("en", "appt.upcomingTitle"), "1"], [t("en", "appt.pastTitle"), "3"]]);
    } finally {
      clock.mockRestore();
    }
  });
  it("counts each loaded appointment group in Fern and omits figures for an empty list", () => {
    const appointments = [
      ...data.appointments,
      { ...data.appointments[0], id: "cancelled-future", status: "cancelled" },
    ];
    const view = (rows) => (
      <LanguageProvider lang="es">
        <WorkspaceThemeContext.Provider value={IDENTITY_WORKSPACE_THEME}>
          <AppointmentsView data={{ ...data, appointments: rows }} api={fakeApi()} />
        </WorkspaceThemeContext.Provider>
      </LanguageProvider>
    );
    const { container, rerender } = render(view(appointments));
    expect([...container.querySelectorAll(".fern-appointments-figures dt")].map((label) => [
      label.textContent, label.nextElementSibling.textContent,
    ])).toEqual([
      [t("es", "appt.upcomingTitle"), "1"],
      [t("es", "appt.cancelledTitle"), "1"],
      [t("es", "appt.pastTitle"), "1"],
    ]);
    expect(screen.getAllByRole("button", { name: t("es", "appt.reschedule") })).toHaveLength(1);
    rerender(view([]));
    expect(container.querySelector(".fern-appointments-figures")).toBeNull();
    expect(screen.getByText(t("es", "appt.upcomingEmpty"))).toBeVisible();
  });

  it.each([
    ["en", "relation private.appointment_availability cannot be read", "Couldn't load open times."],
    ["es", "TypeError: Failed to fetch", "No se pudieron cargar los horarios. Revisa tu conexión."],
  ])("explains and retries a failed lookup of open appointment times (%s)", async (lang, raw, message) => {
    const slots = vi.fn().mockRejectedValueOnce(new Error(raw)).mockResolvedValueOnce({ slots: [{ startsAt: SLOT }] });
    const onReschedule = vi.fn();
    const { container } = render(<LanguageProvider lang={lang}>
      <AppointmentsView data={data} api={fakeApi({ slots })} onBook={vi.fn()} onCancel={vi.fn()} onReschedule={onReschedule} />
    </LanguageProvider>);
    fireEvent.click(screen.getByRole("button", { name: t(lang, "appt.reschedule") }));
    expect(await screen.findByRole("alert")).toHaveTextContent(message);
    expect(screen.queryByText(raw)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: t(lang, "app.tryAgain") }));
    await waitFor(() => expect(container.querySelector(".mappt-times button")).toBeInTheDocument());
    expect(slots).toHaveBeenCalledTimes(2);
    expect(slots.mock.calls[1]).toEqual(slots.mock.calls[0]);
    expect(onReschedule).not.toHaveBeenCalled();
  });

  it.each(["en", "es"])("keeps a slot lookup retry available after an expired sign-in (%s)", async (lang) => {
    const rpc = vi.fn()
      .mockResolvedValueOnce({ data: null, error: { code: "42501", message: "authentication required" } })
      .mockResolvedValueOnce({ data: { slots: [{ startsAt: SLOT }] }, error: null });
    const slots = (input) => getAppointmentSlots({ rpc }, input);
    const onReschedule = vi.fn();
    const { container } = render(<LanguageProvider lang={lang}>
      <AppointmentsView data={data} api={fakeApi({ slots })} onBook={vi.fn()} onCancel={vi.fn()} onReschedule={onReschedule} />
    </LanguageProvider>);
    fireEvent.click(screen.getByRole("button", { name: t(lang, "appt.reschedule") }));
    expect(await screen.findByRole("alert")).toHaveTextContent(t(lang, "rpcError.authenticationRequired"));
    fireEvent.click(screen.getByRole("button", { name: t(lang, "app.tryAgain") }));
    await waitFor(() => expect(container.querySelector(".mappt-times button")).toBeInTheDocument());
    expect(rpc).toHaveBeenCalledTimes(2);
    expect(rpc.mock.calls[1]).toEqual(rpc.mock.calls[0]);
    expect(onReschedule).not.toHaveBeenCalled();
  });

  it.each([
    ["en", "You need a campaign to see open one-on-one times."],
    ["es", "Necesitas una campaña para ver los horarios disponibles."],
  ])("names the chapter requirement and does not offer a futile slot retry (%s)", async (lang, notice) => {
    const rpc = vi.fn().mockResolvedValue({ data: null, error: { code: "22023", message: "member chapter required" } });
    const slots = (input) => getAppointmentSlots({ rpc }, input);
    const onReschedule = vi.fn();
    render(<LanguageProvider lang={lang}>
      <AppointmentsView data={data} api={fakeApi({ slots })} onBook={vi.fn()} onCancel={vi.fn()} onReschedule={onReschedule} />
    </LanguageProvider>);
    fireEvent.click(screen.getByRole("button", { name: t(lang, "appt.reschedule") }));
    expect(await screen.findByRole("alert")).toHaveTextContent(notice);
    expect(screen.queryByText(/member chapter required/i)).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: t(lang, "app.tryAgain") })).not.toBeInTheDocument();
    expect(rpc).toHaveBeenCalledOnce();
    expect(onReschedule).not.toHaveBeenCalled();
  });

  it("formats appointment chrome in Spanish when that locale is active", () => {
    render(
      <LanguageProvider lang="es">
        <AppointmentsView data={data} api={fakeApi()} onBook={vi.fn()} onCancel={vi.fn()} onReschedule={vi.fn()} />
      </LanguageProvider>,
    );
    expect(screen.getByRole("heading", { name: "Reuniones individuales" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Pedir una reunión individual" })).toBeInTheDocument();
  });

  it("renders the upcoming booking and the past record", () => {
    render(<AppointmentsView data={data} api={fakeApi()} onBook={vi.fn()} onCancel={vi.fn()} onReschedule={vi.fn()} />);
    expect(screen.getByRole("heading", { name: "One-on-ones" })).toBeInTheDocument();
    expect(screen.getByText("Workplace policy questions")).toBeInTheDocument();
    expect(screen.queryByText("Contract questions")).not.toBeInTheDocument();
    expect(screen.getByText(/with Sam Okafor/)).toBeInTheDocument();
    // The settled row lands in Past with its outcome chip.
    expect(screen.getByText("Onboarding")).toBeInTheDocument();
    expect(screen.getByText("Completed")).toBeInTheDocument();
  });

  it("books through the wizard: type, duration, steward, slot, reason", async () => {
    const api = fakeApi();
    const onBook = vi.fn().mockResolvedValue({ id: "new" });
    const { container } = render(<AppointmentsView data={data} api={api} onBook={onBook} onCancel={vi.fn()} onReschedule={vi.fn()} />);

    fireEvent.click(screen.getByRole("button", { name: "Request a one-on-one" }));
    await waitFor(() => expect(screen.getByRole("button", { name: /Office hours/ })).toBeInTheDocument());
    fireEvent.click(screen.getByRole("button", { name: /Issue follow-up/ }));
    fireEvent.click(screen.getByRole("button", { name: "45 min" }));
    fireEvent.click(screen.getByRole("button", { name: "Sam Okafor" }));
    fireEvent.click(screen.getByRole("button", { name: "Next" }));

    // The slot request carries exactly what was picked.
    await waitFor(() => expect(api.slots).toHaveBeenCalled());
    expect(api.slots.mock.calls[0][0]).toMatchObject({ type: "grievance_followup", duration: 45, stewardId: "st-1" });

    // One day chip, one time chip — pick both, then confirm with a category.
    await waitFor(() => expect(container.querySelector(".mappt-times button")).toBeTruthy());
    fireEvent.click(container.querySelector(".mappt-days button"));
    fireEvent.click(container.querySelector(".mappt-times button"));
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    fireEvent.change(screen.getByLabelText(/Reason \(category only\)/), { target: { value: "discipline" } });
    fireEvent.change(screen.getByLabelText(/Location, room, or meeting link/), { target: { value: "  Union Hall · Room 204  " } });
    fireEvent.click(screen.getByRole("button", { name: "Confirm booking" }));

    await waitFor(() => expect(onBook).toHaveBeenCalledWith({
      type: "grievance_followup",
      duration: 45,
      startsAt: SLOT,
      place: "Union Hall · Room 204",
      stewardId: "st-1",
      reason: "discipline",
    }));
  });

  it("cancels only after the inline confirm tap", async () => {
    const onCancel = vi.fn().mockResolvedValue({});
    render(<AppointmentsView data={data} api={fakeApi()} onBook={vi.fn()} onCancel={onCancel} onReschedule={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    // First tap arms the confirm; nothing has been cancelled yet.
    expect(onCancel).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Confirm cancel" }));
    await waitFor(() => expect(onCancel).toHaveBeenCalledWith("appt-1"));
  });

  it("reschedules against the SAME steward's slots", async () => {
    const api = fakeApi();
    const onReschedule = vi.fn().mockResolvedValue({});
    const { container } = render(<AppointmentsView data={data} api={api} onBook={vi.fn()} onCancel={vi.fn()} onReschedule={onReschedule} />);
    fireEvent.click(screen.getByRole("button", { name: "Reschedule" }));
    // The picker must ask for the booked steward, type and length — a
    // steward change on reschedule is refused server-side, so the UI must not
    // offer other stewards' slots.
    await waitFor(() => expect(api.slots).toHaveBeenCalled());
    expect(api.slots.mock.calls[0][0]).toMatchObject({ type: "contract_questions", duration: 30, stewardId: "st-1" });
    await waitFor(() => expect(container.querySelector(".mappt-times button")).toBeTruthy());
    fireEvent.click(container.querySelector(".mappt-times button"));
    fireEvent.click(screen.getByRole("button", { name: "Confirm new time" }));
    await waitFor(() => expect(onReschedule).toHaveBeenCalledWith("appt-1", SLOT));
  });

  it("flags a missing place honestly and carries the recorded place into the ICS download", async () => {
    // appt-1 has a place; this second upcoming row deliberately has none —
    // a real gap the loader can hand back (e.g. a legacy booking made before
    // the place field existed).
    const mixed = {
      member: { initials: "PR" },
      appointments: [
        data.appointments[0],
        {
          id: "appt-3", stewardId: "st-2", stewardName: "Priya Chandran", type: "onboarding",
          durationMinutes: 20, startsAt: "2036-09-01T15:00:00Z", endsAt: "2036-09-01T15:20:00Z",
          status: "confirmed", reasonCategory: "general", routedVia: "chapter",
          dateLabel: "Tue, Sep 1", timeLabel: "11:00 AM", endTimeLabel: "11:20 AM",
        },
      ],
    };
    render(<AppointmentsView data={mixed} api={fakeApi()} onBook={vi.fn()} onCancel={vi.fn()} onReschedule={vi.fn()} />);

    // The row with no place says so instead of rendering a blank line.
    expect(screen.getByText("Place not recorded")).toBeInTheDocument();
    expect(screen.getByText("Union Hall · Room 204")).toBeInTheDocument();

    const downloadButtons = screen.getAllByRole("button", { name: "Add to calendar" });
    expect(downloadButtons).toHaveLength(2);
    fireEvent.click(downloadButtons[0]);
    fireEvent.click(downloadButtons[1]);

    // Each download carries that row's OWN place — never the other row's,
    // and never a placeholder string — as the ICS event location.
    expect(downloadEventIcs).toHaveBeenCalledWith(expect.objectContaining({ id: "appt-1", location: "Union Hall · Room 204" }));
    expect(downloadEventIcs).toHaveBeenCalledWith(expect.objectContaining({ id: "appt-3", location: "" }));
  });

  it("shows the honest empty state when no slots exist", async () => {
    const api = fakeApi({ slots: vi.fn().mockResolvedValue({ slots: [] }) });
    render(<AppointmentsView data={data} api={api} onBook={vi.fn()} onCancel={vi.fn()} onReschedule={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: "Request a one-on-one" }));
    await waitFor(() => expect(screen.getByRole("button", { name: /Office hours/ })).toBeInTheDocument());
    fireEvent.click(screen.getByRole("button", { name: /Office hours/ }));
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    await waitFor(() => expect(screen.getByText(/No open times in the next two weeks/)).toBeInTheDocument());
  });

  // BUG-UNIONGROUND-APPOINTMENTS-CANCELLED-FUTURE-BOOKINGS-LISTED-AS-PAST-20261124
  // (#9886, tooling ledger 877): a cancelled booking whose time has not come
  // was listed under Past. Past keeps everything it listed before except a
  // cancelled booking whose END time is still ahead; that one, even while its
  // slot is in progress, is under its own Cancelled section.
  it.each([
    ["en", "Upcoming", "Cancelled", "Past", "Workplace policy questions", "Office hours", "Onboarding"],
    ["es", "Próximas", "Canceladas", "Anteriores", "Preguntas sobre políticas del trabajo", "Horas de oficina", "Orientación"],
  ])("lists a cancelled future booking under Cancelled, not Past (%s)", (lang, upcomingName, cancelledName, pastName, confirmedType, cancelledType, pastType) => {
    const cancelledFuture = { id: "appt-3", place: "Union Hall · Room 101", stewardId: "st-2", stewardName: "Priya Chandran", type: "office_hours",
      durationMinutes: 30, startsAt: "2036-09-01T14:00:00Z", endsAt: "2036-09-01T14:30:00Z", status: "cancelled", reasonCategory: "general" };
    render(
      <LanguageProvider lang={lang}>
        <AppointmentsView data={{ ...data, appointments: [...data.appointments, cancelledFuture] }} api={fakeApi()} onBook={vi.fn()} onCancel={vi.fn()} onReschedule={vi.fn()} />
      </LanguageProvider>,
    );
    const upcoming = screen.getByRole("region", { name: upcomingName });
    const cancelled = screen.getByRole("region", { name: cancelledName });
    const past = screen.getByRole("region", { name: pastName });
    expect(upcoming).toHaveTextContent(confirmedType);
    expect(upcoming).not.toHaveTextContent(cancelledType);
    expect(cancelled).toHaveTextContent(cancelledType);
    expect(cancelled).not.toHaveTextContent(pastType);
    expect(past).toHaveTextContent(pastType);
    expect(past).not.toHaveTextContent(cancelledType);
  });

  it.each([
    ["en", "Past", "Cancelled", "Office hours"],
    ["es", "Anteriores", "Canceladas", "Horas de oficina"],
  ])("keeps a cancelled booking whose end time has passed under Past, not Cancelled (%s)", (lang, pastName, cancelledName, cancelledType) => {
    const cancelledEnded = { id: "appt-4", place: "Union Hall · Room 101", stewardId: "st-2", stewardName: "Priya Chandran", type: "office_hours",
      durationMinutes: 30, startsAt: "2026-06-02T14:00:00Z", endsAt: "2026-06-02T14:30:00Z", status: "cancelled", reasonCategory: "general" };
    render(
      <LanguageProvider lang={lang}>
        <AppointmentsView data={{ ...data, appointments: [...data.appointments, cancelledEnded] }} api={fakeApi()} onBook={vi.fn()} onCancel={vi.fn()} onReschedule={vi.fn()} />
      </LanguageProvider>,
    );
    expect(screen.getByRole("region", { name: pastName })).toHaveTextContent(cancelledType);
    expect(screen.queryByRole("region", { name: cancelledName })).toBeNull();
  });

  it("shows no Cancelled section when no future booking was cancelled", () => {
    render(<AppointmentsView data={data} api={fakeApi()} onBook={vi.fn()} onCancel={vi.fn()} onReschedule={vi.fn()} />);
    expect(screen.queryByRole("region", { name: "Cancelled" })).toBeNull();
    expect(screen.getByRole("region", { name: "Past" })).toHaveTextContent("Onboarding");
  });

  it.each([
    ["en", "6:30 PM EST", "Dec 31, 2026, 6:30 PM EST", "Aug 12, 2036, 10:00 AM EDT"],
    ["es", "6:30 p. m. EST", "31 dic 2026, 6:30 p. m. EST", "12 ago 2036, 10:00 a. m. EDT"],
  ])("labels the slot, booking review and current appointment in %s", async (lang, time, review, current) => {
    const api = fakeApi({ slots: vi.fn().mockResolvedValue({ slots: [{ startsAt: "2026-12-31T23:30:45Z" }] }) });
    const { container } = render(<LanguageProvider lang={lang}>
      <AppointmentsView data={data} api={api} onBook={vi.fn()} onCancel={vi.fn()} onReschedule={vi.fn()} />
    </LanguageProvider>);
    const button = (key) => screen.getByRole("button", { name: t(lang, key) });
    fireEvent.click(button("appt.reschedule"));
    expect.soft(screen.getByRole("dialog")).toHaveTextContent(current);
    fireEvent.click(button("appt.keep"));

    fireEvent.click(button("appt.request"));
    fireEvent.click(await screen.findByRole("button", { name: new RegExp(t(lang, "appt.type.contract_questions")) }));
    await waitFor(() => expect(button("appt.next")).toBeEnabled());
    fireEvent.click(button("appt.next"));
    const slot = await waitFor(() => {
      const found = container.querySelector(".mappt-times button");
      expect(found).toBeInTheDocument();
      return found;
    });
    expect.soft(slot).toHaveTextContent(time);
    fireEvent.click(slot);
    fireEvent.click(button("appt.next"));
    expect(container.querySelector(".mappt-review")).toHaveTextContent(review);
  });
});

describe("appointment writes while one runs", () => {
const view = (props) => render(<AppointmentsView data={data} api={fakeApi()} onBook={vi.fn()} onCancel={vi.fn()} onReschedule={vi.fn()} {...props} />);
const confirmCancel = () => {
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    return screen.getByRole("button", { name: "Confirm cancel" });
  };
  it("keeps Confirm cancel focused while it cancels, and cancels once", async () => {
    const onCancel = vi.fn(async () => ({}));
    view({ onCancel });
    await expectHeldWriteFocus(onCancel, confirmCancel());
    expect(onCancel).toHaveBeenCalledExactlyOnceWith("appt-1");
  });

  it("cancels once when Confirm cancel is activated twice in one tick", async () => {
    const onCancel = vi.fn(async () => ({}));
    view({ onCancel });
    const confirm = confirmCancel();
    await expectOneWriteFromOneTick(onCancel, [() => fireEvent.click(confirm), () => fireEvent.click(confirm)]);
  });

const toBooking = async (container) => {
    fireEvent.click(screen.getByRole("button", { name: "Request a one-on-one" }));
    await waitFor(() => expect(screen.getByRole("button", { name: /Office hours/ })).toBeInTheDocument());
    fireEvent.click(screen.getByRole("button", { name: /Issue follow-up/ }));
    fireEvent.click(screen.getByRole("button", { name: "45 min" }));
    fireEvent.click(screen.getByRole("button", { name: "Sam Okafor" }));
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    await waitFor(() => expect(container.querySelector(".mappt-times button")).toBeTruthy());
    fireEvent.click(container.querySelector(".mappt-days button"));
    fireEvent.click(container.querySelector(".mappt-times button"));
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    fireEvent.change(screen.getByLabelText(/Reason \(category only\)/), { target: { value: "discipline" } });
    fireEvent.change(screen.getByLabelText(/Location, room, or meeting link/), { target: { value: "Union Hall" } });
    return screen.getByRole("button", { name: "Confirm booking" });
  };
  // #16388: practice in the shared demo is no taken time.
  it("keeps every choice when a shared demo visitor's booking was practice, and goes back for a taken time", async () => {
    const practice = Object.assign(new Error("Practice only"), { code: "42501", hint: "shared-demo-practice-only" });
    const onBook = vi.fn().mockRejectedValueOnce(practice).mockRejectedValueOnce(Object.assign(new Error("slot unavailable"), { code: "22023" }));
    const { container } = view({ onBook });
    fireEvent.click(await toBooking(container));
    await waitFor(() => expect(screen.getByRole("button", { name: "Confirm booking" })).toBeEnabled());
    expect(onBook).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "Confirm booking" }));
    await waitFor(() => expect(screen.queryByRole("button", { name: "Confirm booking" })).toBeNull());
    expect(onBook).toHaveBeenCalledTimes(2);
    expect(onBook.mock.calls[1]).toEqual(onBook.mock.calls[0]);
  });

  it("keeps Confirm booking focused while it books, and books once", async () => {
    const onBook = vi.fn(async () => ({ id: "new" }));
    const { container } = view({ onBook });
    await expectHeldWriteFocus(onBook, await toBooking(container));
    expect(onBook).toHaveBeenCalledTimes(1);
  });

  it("books once when Confirm booking is activated twice in one tick", async () => {
    const onBook = vi.fn(async () => ({ id: "new" }));
    const { container } = view({ onBook });
    const confirm = await toBooking(container);
    await expectOneWriteFromOneTick(onBook, [() => fireEvent.click(confirm), () => fireEvent.click(confirm)]);
  });

const toReschedule = async (container) => {
    fireEvent.click(screen.getByRole("button", { name: "Reschedule" }));
    await waitFor(() => expect(container.querySelector(".mappt-times button")).toBeTruthy());
    fireEvent.click(container.querySelector(".mappt-times button"));
    return screen.getByRole("button", { name: "Confirm new time" });
  };
  it("keeps Confirm new time focused while it reschedules, and reschedules once", async () => {
    const onReschedule = vi.fn(async () => ({}));
    const { container } = view({ onReschedule });
    await expectHeldWriteFocus(onReschedule, await toReschedule(container));
    expect(onReschedule).toHaveBeenCalledExactlyOnceWith("appt-1", SLOT);
  });

  it("reschedules once when Confirm new time is activated twice in one tick", async () => {
    const onReschedule = vi.fn(async () => ({}));
    const { container } = view({ onReschedule });
    const confirm = await toReschedule(container);
    await expectOneWriteFromOneTick(onReschedule, [() => fireEvent.click(confirm), () => fireEvent.click(confirm)]);
  });
});
