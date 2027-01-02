// #14588: the events desk check-in view and station on a tablet.
// The view leads with the count, lists the
// expected names, keeps a refused code, offers a retry for an unsaved one and
// names the original time and zone for a repeat. The station shows only the
// camera window and a code field, a first-name card for 3 seconds, and asks
// Stay or Leave before it returns to the view.
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { EventCheckinDesk, STATION_RESULT_MS, checkinTimeText, eventCheckinOpen, firstName, scanFailure } from "../src/components/EventCheckinDesk.jsx";
import { EventsDeskView } from "../src/views/EventsDeskView.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { WorkspaceThemeContext } from "../src/lib/workspaceTheme.js";

const NOW = Date.parse("2026-12-18T18:00:00Z");
const event = {
  id: "evt-1",
  title: "Winter general meeting",
  startsAt: "2026-12-18T18:30:00Z",
  startsLabel: "Fri, Dec 18 · 10:30 AM PST",
  location: "Hall B",
  checkInCode: "DOOR123",
  chapterId: "ch-1",
  rsvpCount: 3,
  checkinCount: 2,
  cancelledAt: null,
};

function makeApi(overrides = {}) {
  return {
    loadCheckinExpected: vi.fn().mockResolvedValue([
      { memberName: "Marisol Vega", checkedInAt: "2026-12-18T17:52:00Z" },
      { memberName: "Dev Patel", checkedInAt: null },
      { memberName: "Ana Ruiz", checkedInAt: null },
    ]),
    scan: vi.fn().mockResolvedValue({
      memberName: "Dev Patel", checkedIn: true, alreadyCheckedIn: false,
      checkedInAt: "2026-12-18T18:01:00Z", timeZone: "America/Los_Angeles", timeZoneLabel: "PST",
    }),
    ...overrides,
  };
}

function renderDesk(api = makeApi(), props = {}) {
  const onBack = vi.fn();
  const onRefresh = vi.fn();
  const view = render(<LanguageProvider><EventCheckinDesk event={event} api={api} onBack={onBack} onRefresh={onRefresh} {...props} /></LanguageProvider>);
  return { ...view, api, onBack, onRefresh };
}

function typeCode(value) {
  const input = screen.getByPlaceholderText("7-character code");
  fireEvent.change(input, { target: { value } });
  return input;
}

beforeEach(() => {
  vi.stubGlobal("BarcodeDetector", undefined);
  Object.defineProperty(navigator, "mediaDevices", { configurable: true, value: undefined });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("check-in helpers", () => {
  it("opens check-in only inside the server's window for an event with a code", () => {
    expect(eventCheckinOpen(event, NOW)).toBe(true);
    expect(eventCheckinOpen(event, Date.parse("2026-12-18T16:29:00Z"))).toBe(false);
    expect(eventCheckinOpen(event, Date.parse("2026-12-18T22:31:00Z"))).toBe(false);
    expect(eventCheckinOpen({ ...event, checkInCode: "" }, NOW)).toBe(false);
    expect(eventCheckinOpen({ ...event, cancelledAt: "2026-12-18T12:00:00Z" }, NOW)).toBe(false);
  });

  it("writes an earlier check-in in the event's zone with its label, never Eastern by default", () => {
    expect(checkinTimeText("2026-12-18T17:52:00Z", "en", "America/Los_Angeles", "PST")).toBe("9:52 AM PST");
    expect(checkinTimeText("2026-12-18T17:52:00Z", "en", "America/Chicago")).toBe("11:52 AM CST");
    expect(checkinTimeText(null, "en", "America/Chicago")).toBeNull();
  });

  it("takes the first name and sorts refusals from unsaved writes", () => {
    expect(firstName("  Marisol  Vega ")).toBe("Marisol");
    expect(scanFailure({ code: "22023", details: "scan_code_used" })).toEqual({ kind: "refused", key: "rpcError.scan_code_used" });
    expect(scanFailure({ code: "42501", details: "scan_not_steward" }).kind).toBe("refused");
    expect(scanFailure(new TypeError("Failed to fetch"))).toEqual({ kind: "unsaved", key: "eventCheckin.notSaved" });
    // A timeout or a busy service may already have written the check-in.
    for (const code of ["57014", "55P03", "PGRST202", "42883", "PGRST002"]) {
      expect(scanFailure({ code })).toEqual({ kind: "unconfirmed", key: "eventCheckin.unconfirmed" });
    }
    expect(scanFailure(Object.assign(new Error("signal timed out"), { name: "TimeoutError" })).kind).toBe("unconfirmed");
  });
});

describe("check-in view", () => {
  it("leads with the count against expected, lists names with times and searches the list", async () => {
    renderDesk();
    expect(await screen.findByText("Marisol Vega")).toBeInTheDocument();
    const count = screen.getByText("checked in, of 3 expected").closest(".event-checkin__count");
    expect(within(count).getByText("2")).toBeInTheDocument();
    expect(within(count).getByText("Walk-ins: 1")).toBeInTheDocument();
    expect(screen.getAllByText("Not checked in yet")).toHaveLength(2);
    fireEvent.change(screen.getByRole("searchbox", { name: "Search the expected list" }), { target: { value: "ana" } });
    expect(screen.getByText("Ana Ruiz")).toBeInTheDocument();
    expect(screen.queryByText("Dev Patel")).not.toBeInTheDocument();
    fireEvent.change(screen.getByRole("searchbox", { name: "Search the expected list" }), { target: { value: "zz" } });
    expect(screen.getByText("No name on the expected list matches that search.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Start station" })).toHaveClass("cwk-btn--gold");
  });

  it("checks a typed code in, clears it and refreshes the list and the count", async () => {
    const { api, onRefresh } = renderDesk();
    await screen.findByText("Marisol Vega");
    const input = typeCode("abc-1234");
    expect(input).toHaveValue("ABC1234");
    fireEvent.click(screen.getByRole("button", { name: "Check in" }));
    expect(await screen.findByText("Dev Patel is checked in.")).toBeInTheDocument();
    expect(api.scan).toHaveBeenCalledWith("evt-1", "ABC1234");
    expect(input).toHaveValue("");
    expect(onRefresh).toHaveBeenCalled();
    await waitFor(() => expect(api.loadCheckinExpected).toHaveBeenCalledTimes(2));
  });

  it("says a repeat is already checked in with the original time in the event's zone", async () => {
    const api = makeApi({ scan: vi.fn().mockResolvedValue({ memberName: "Marisol Vega", alreadyCheckedIn: true, checkedInAt: "2026-12-18T17:52:00Z", timeZone: "America/Los_Angeles", timeZoneLabel: "PST" }) });
    renderDesk(api);
    typeCode("ABC1234");
    fireEvent.click(screen.getByRole("button", { name: "Check in" }));
    expect(await screen.findByText("Marisol Vega is already checked in, since 9:52 AM PST.")).toBeInTheDocument();
  });

  it("shows a refusal beside the scan area and keeps the code", async () => {
    const api = makeApi({ scan: vi.fn().mockRejectedValue(Object.assign(new Error("Scan: used"), { code: "22023", details: "scan_code_used" })) });
    renderDesk(api);
    const input = typeCode("ABC1234");
    fireEvent.click(screen.getByRole("button", { name: "Check in" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("That code has already been used.");
    expect(input).toHaveValue("ABC1234");
    expect(screen.queryByRole("button", { name: "Try again" })).not.toBeInTheDocument();
  });

  it("omits an unavailable time from Spanish receipts, including the station", async () => {
    const api = makeApi({ scan: vi.fn().mockResolvedValue({ memberName: "Dev Patel", alreadyCheckedIn: true }) });
    render(<LanguageProvider lang="es"><EventCheckinDesk event={event} api={api} onBack={vi.fn()} /></LanguageProvider>);
    const submit = () => {
      fireEvent.change(screen.getByRole("textbox"), { target: { value: "ABC1234" } });
      fireEvent.click(screen.getByRole("button", { name: "Registrar" }));
    };
    submit();
    expect(await screen.findByText("Dev Patel ya estaba registrado.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Iniciar estación" }));
    submit();
    expect(await screen.findByText("Dev Ya registrado.")).toHaveAttribute("aria-live", "polite");
  });

  it("says an unsaved check-in was not saved and retries the same code", async () => {
    const scan = vi.fn()
      .mockRejectedValueOnce(new TypeError("Failed to fetch"))
      .mockResolvedValue({ memberName: "Ana Ruiz", alreadyCheckedIn: false, checkedInAt: "2026-12-18T18:02:00Z", timeZone: "America/Los_Angeles", timeZoneLabel: "PST" });
    renderDesk(makeApi({ scan }));
    await screen.findByText("Marisol Vega");
    const input = typeCode("ABC1234");
    fireEvent.click(screen.getByRole("button", { name: "Check in" }));
    expect(await screen.findByText("The check-in was not saved. Check the connection, then try again.")).toBeInTheDocument();
    expect(input).toHaveValue("ABC1234");
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("Ana Ruiz is checked in.")).toBeInTheDocument();
    expect(scan.mock.calls).toEqual([["evt-1", "ABC1234"], ["evt-1", "ABC1234"]]);
  });

  it("offers no blind retry when a busy service may already have saved the check-in, and reads the list again", async () => {
    const api = makeApi({ scan: vi.fn().mockRejectedValue(Object.assign(new Error("Scan: canceling statement due to statement timeout"), { code: "57014" })) });
    renderDesk(api);
    await screen.findByText("Marisol Vega");
    const input = typeCode("ABC1234");
    fireEvent.click(screen.getByRole("button", { name: "Check in" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("may or may not have been saved");
    expect(screen.queryByRole("button", { name: "Try again" })).not.toBeInTheDocument();
    expect(input).toHaveValue("ABC1234");
    await waitFor(() => expect(api.loadCheckinExpected).toHaveBeenCalledTimes(2));
    expect(api.scan).toHaveBeenCalledTimes(1);
  });

  it("names a list read that failed and reads it again", async () => {
    const loadCheckinExpected = vi.fn().mockRejectedValueOnce(Object.assign(new Error("denied"), { code: "42501" })).mockResolvedValue([]);
    renderDesk(makeApi({ loadCheckinExpected }));
    expect(screen.queryByText(/Walk-ins:/)).not.toBeInTheDocument();
    expect(await screen.findByText("The expected list could not be loaded.")).toBeInTheDocument();
    expect(screen.queryByText(/Walk-ins:/)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("No one has said they are going yet.")).toBeInTheDocument();
    expect(screen.getByText("Walk-ins: 2")).toBeInTheDocument();
  });

  it("explains walk-ins and puts the cursor in the code field", async () => {
    renderDesk();
    fireEvent.click(screen.getByRole("button", { name: "Add a walk-in" }));
    expect(screen.getByText(/A walk-in checks in with their own code/)).toBeInTheDocument();
    expect(screen.getByPlaceholderText("7-character code")).toHaveFocus();
  });

  it("withholds walk-ins when a refreshed count can be ahead of the list", async () => {
    const { api } = renderDesk();
    await screen.findByText("Walk-ins: 1");
    let finish;
    api.loadCheckinExpected.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
    typeCode("ABC1234");
    fireEvent.click(screen.getByRole("button", { name: "Check in" }));
    await screen.findByText("Dev Patel is checked in.");
    expect(screen.queryByText(/Walk-ins:/)).not.toBeInTheDocument();
    expect(screen.getByText("Marisol Vega")).toBeInTheDocument();
    await act(async () => finish([]));
    expect(screen.getByText("Walk-ins: 2")).toBeInTheDocument();
  });
});

describe("check-in station", () => {
  it("isolates the station and returns keyboard focus through both layers", async () => {
    const { container } = renderDesk();
    await screen.findByText("Marisol Vega");
    const outside = document.createElement("button");
    container.append(outside);
    fireEvent.click(screen.getByRole("button", { name: "Start station" }));
    const station = screen.getByRole("dialog", { name: event.title });
    expect(outside.closest("[inert]")).not.toBeNull();
    const leave = within(station).getByRole("button", { name: "Leave" });
    const field = within(station).getByRole("textbox", { name: "Your code" });
    fireEvent.keyDown(document.activeElement, { key: "Tab", shiftKey: true });
    expect(leave).toHaveFocus();
    fireEvent.keyDown(leave, { key: "Tab" });
    expect(field).toHaveFocus();
    const palette = vi.fn();
    window.addEventListener("keydown", palette, { once: true });
    try {
      fireEvent.keyDown(field, { key: "k", ctrlKey: true });
      expect(palette).not.toHaveBeenCalled();
    } finally {
      window.removeEventListener("keydown", palette);
    }
    fireEvent.click(leave);
    expect(field.closest("[inert]")).not.toBeNull();
    fireEvent.keyDown(document.activeElement, { key: "Escape" });
    expect(leave).toHaveFocus();
    fireEvent.click(leave);
    fireEvent.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Leave" }));
    expect(screen.getByRole("button", { name: "Start station" })).toHaveFocus();
    expect(outside.closest("[inert]")).toBeNull();
  });

  it("announces only the first name and result, and defers roster reads until exit", async () => {
    const { api } = renderDesk();
    await screen.findByText("Marisol Vega");
    vi.useFakeTimers();
    fireEvent.click(screen.getByRole("button", { name: "Start station" }));
    const status = [...document.querySelectorAll('[aria-live="polite"][aria-atomic="true"]')].find((node) => node.textContent === "");
    typeCode("ABC1234");
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Check in" })); });
    expect(status).toHaveTextContent("Dev Checked in");
    expect(status).not.toHaveTextContent("Patel");
    expect(screen.getByRole("button", { name: /Dev Checked in.*Clear this message/ })).toBeInTheDocument();
    act(() => { vi.advanceTimersByTime(30_000); });
    expect(status).toBeEmptyDOMElement();
    api.scan.mockResolvedValue({ memberName: "Ana Ruiz", alreadyCheckedIn: true });
    typeCode("ABC1235");
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Check in" })); });
    expect(status).toHaveTextContent("Ana Already checked in");
    expect(api.loadCheckinExpected).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "Leave" }));
    await act(async () => { fireEvent.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Leave" })); });
    expect(api.loadCheckinExpected).toHaveBeenCalledTimes(2);
  });

  it("shows only the camera window and the code field, with no names, list or count", async () => {
    renderDesk();
    await screen.findByText("Marisol Vega");
    fireEvent.click(screen.getByRole("button", { name: "Start station" }));
    const station = screen.getByTestId("event-checkin-station");
    expect(within(station).getByRole("heading", { name: "Winter general meeting" })).toHaveFocus();
    expect(screen.queryByText("Marisol Vega")).not.toBeInTheDocument();
    expect(screen.queryByText(/checked in, of/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Walk-ins/)).not.toBeInTheDocument();
    expect(screen.queryByRole("searchbox")).not.toBeInTheDocument();
    expect(within(station).getByPlaceholderText("7-character code")).toBeInTheDocument();
  });

  it("fills the camera window with the first name for 3 seconds, and a tap clears it", async () => {
    renderDesk();
    fireEvent.click(screen.getByRole("button", { name: "Start station" }));
    typeCode("ABC1234");
    fireEvent.click(screen.getByRole("button", { name: "Check in" }));
    const card = await screen.findByRole("button", { name: /Clear this message/ });
    expect(card).toHaveTextContent("Dev");
    expect(card).toHaveTextContent("Checked in");
    expect(card).not.toHaveTextContent("Patel");
    card.focus();
    fireEvent.click(card);
    expect(screen.getByRole("heading", { name: event.title })).toHaveFocus();
    expect(screen.queryByRole("button", { name: /Clear this message/ })).not.toBeInTheDocument();

    vi.useFakeTimers();
    typeCode("ABC1235");
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Check in" })); });
    expect(screen.getByRole("button", { name: /Clear this message/ })).toBeInTheDocument();
    act(() => { vi.advanceTimersByTime(STATION_RESULT_MS - 1); });
    expect(screen.getByRole("button", { name: /Clear this message/ })).toBeInTheDocument();
    act(() => { vi.advanceTimersByTime(1); });
    expect(screen.queryByRole("button", { name: /Clear this message/ })).not.toBeInTheDocument();
  });

  it("asks Stay or Leave, and Leave returns to the check-in view", async () => {
    renderDesk();
    fireEvent.click(screen.getByRole("button", { name: "Start station" }));
    fireEvent.click(screen.getByRole("button", { name: "Leave" }));
    const dialog = screen.getByRole("alertdialog", { name: "Leave the station?" });
    expect(within(dialog).getByRole("button", { name: "Stay" })).toHaveFocus();
    fireEvent.click(within(dialog).getByRole("button", { name: "Stay" }));
    expect(screen.getByRole("button", { name: "Leave" })).toHaveFocus();
    expect(screen.getByTestId("event-checkin-station")).toBeInTheDocument();
    fireEvent.keyDown(window, { key: "Escape" });
    const question = screen.getByRole("alertdialog");
    // Tab stays inside the question, both ways.
    fireEvent.keyDown(question, { key: "Tab" });
    expect(within(question).getByRole("button", { name: "Leave" })).toHaveFocus();
    fireEvent.keyDown(question, { key: "Tab" });
    expect(within(question).getByRole("button", { name: "Stay" })).toHaveFocus();
    fireEvent.keyDown(question, { key: "Tab", shiftKey: true });
    expect(within(question).getByRole("button", { name: "Leave" })).toHaveFocus();
    fireEvent.click(within(question).getByRole("button", { name: "Leave" }));
    expect(await screen.findByTestId("event-checkin-view")).toBeInTheDocument();
    expect(screen.queryByTestId("event-checkin-station")).not.toBeInTheDocument();
  });
});

describe("events desk entry", () => {
  function deskApi(extra = {}) {
    const start = new Date(Date.now() + 30 * 60 * 1000).toISOString();
    return {
      loadDesk: vi.fn().mockResolvedValue({ events: [{ ...event, startsAt: start, version: 1 }] }),
      listEventDrafts: vi.fn().mockResolvedValue([]),
      ...makeApi(),
      ...extra,
    };
  }

  it("opens the check-in view from the event's row for the check-in roles", async () => {
    render(<LanguageProvider><EventsDeskView api={deskApi()} onNotice={() => {}} canCheckIn chapterId="ch-1" /></LanguageProvider>);
    fireEvent.click(await screen.findByRole("button", { name: "Check in: Winter general meeting" }));
    expect(await screen.findByTestId("event-checkin-view")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Check-in: Winter general meeting" })).toHaveFocus();
    fireEvent.click(screen.getByRole("button", { name: "Back to meetings" }));
    expect(await screen.findByRole("button", { name: "Check in: Winter general meeting" })).toHaveFocus();
  });

  it("reloads the events desk after a check-in from its view, so the row's count is current", async () => {
    const api = deskApi();
    render(<LanguageProvider><EventsDeskView api={api} onNotice={() => {}} canCheckIn chapterId="ch-1" /></LanguageProvider>);
    fireEvent.click(await screen.findByRole("button", { name: "Check in: Winter general meeting" }));
    await screen.findByText("Marisol Vega");
    const loadsBefore = api.loadDesk.mock.calls.length;
    typeCode("ABC1234");
    fireEvent.click(screen.getByRole("button", { name: "Check in" }));
    expect(await screen.findByText("Dev Patel is checked in.")).toBeInTheDocument();
    await waitFor(() => expect(api.loadDesk.mock.calls.length).toBeGreaterThan(loadsBefore));
  });

  it("shows the closed window after a refresh and restores focus even when the row action expires", async () => {
    const api = deskApi();
    render(<LanguageProvider><EventsDeskView api={api} onNotice={vi.fn()} canCheckIn /></LanguageProvider>);
    fireEvent.click(await screen.findByRole("button", { name: "Check in: Winter general meeting" }));
    api.loadDesk.mockResolvedValue({ events: [{ ...event, cancelledAt: event.startsAt }] });
    typeCode("ABC1234");
    fireEvent.click(screen.getByRole("button", { name: "Check in" }));
    expect(await screen.findByText("Check-in for this meeting has closed.")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Back to meetings" }));
    expect(document.activeElement).toContainElement(screen.getByRole("heading", { level: 1 }));
    expect(document.body).not.toHaveFocus();
  });

  it("returns to the desk when the event disappears and fences it on a campaign change", async () => {
    const api = deskApi();
    const desk = (chapterTransition) => (
      <LanguageProvider>
        <WorkspaceThemeContext.Provider value={null}>
          <EventsDeskView api={api} onNotice={vi.fn()} canCheckIn chapterTransition={chapterTransition} />
        </WorkspaceThemeContext.Provider>
      </LanguageProvider>
    );
    const view = render(desk(null));
    fireEvent.click(await screen.findByRole("button", { name: "Check in: Winter general meeting" }));
    api.loadDesk.mockResolvedValue({});
    typeCode("ABC1234");
    fireEvent.click(screen.getByRole("button", { name: "Check in" }));
    expect(await screen.findByRole("heading", { level: 1 })).toHaveTextContent("Meetings desk");
    expect(screen.queryByTestId("event-checkin-view")).not.toBeInTheDocument();
    view.rerender(desk("loading"));
    expect(screen.getByRole("status")).toHaveTextContent("Loading meetings");
  });

  it("offers no Check in to a staff hat without a check-in role", async () => {
    render(<LanguageProvider><EventsDeskView api={deskApi()} onNotice={() => {}} chapterId="ch-1" /></LanguageProvider>);
    expect(await screen.findByText("Winter general meeting")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Check in/ })).not.toBeInTheDocument();
  });
});
