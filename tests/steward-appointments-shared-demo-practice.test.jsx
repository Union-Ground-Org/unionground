import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { StewardAppointmentsPanel } from "../src/components/StewardAppointmentsPanel.jsx";
import { caseDeskPracticeWrites } from "../src/lib/caseDeskApi.js";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { t } from "../src/lib/i18n.js";

// #14636 follow-up (#14756): a shared demo
// persona's steward desk is closed by default, so its appointment and
// availability changes are refused. Each refusal now says the demo's practice
// sentence, where it used to say the change failed or that the session was not
// an authorized steward. Nothing is sent.

const desk = {
  schedule: { timezone: "America/New_York", minNoticeMinutes: 240, bufferBeforeMinutes: 10, bufferAfterMinutes: 10, maxPerDay: 6, accepting: true },
  windows: [{ id: "w1", weekday: 2, startMinute: 540, endMinute: 720 }],
  blackouts: [{ id: "b1", startDate: "2036-08-24", endDate: "2036-08-28" }],
  connections: [],
  upcoming: [
    { id: "sa-1", memberName: "Jordan Mills", type: "grievance_followup", durationMinutes: 30, startsAt: "2036-08-06T13:30:00Z", endsAt: "2036-08-06T14:00:00Z", status: "confirmed", reasonCategory: "discipline", routedVia: "steward" },
    { id: "sa-2", memberName: "Ava Ramos", type: "office_hours", durationMinutes: 20, startsAt: "2020-01-06T15:00:00Z", endsAt: "2020-01-06T15:20:00Z", status: "confirmed", reasonCategory: "scheduling", routedVia: "chapter" },
  ],
  recent: [],
  stats: { noShows30d: 0, completed30d: 0 },
};
const WRITES = ["markOutcome", "cancelAppointment", "rescheduleAppointment", "setSchedule", "setWindows", "addBlackout", "archiveBlackout", "requestConnection", "removeConnection", "setNote", "startOAuth"];

// The live routines, wrapped as the App wraps a shared persona's steward desk.
function sharedApi() {
  const live = {
    loadAppointments: vi.fn(async () => JSON.parse(JSON.stringify(desk))),
    slots: vi.fn(async () => ({ slots: [{ startsAt: "2036-08-20T14:00:00Z" }] })),
    loadNotes: vi.fn(async () => new Map([["sa-1", "Discussed overtime list"]])),
    loadOAuthStatus: vi.fn(async () => ({ ok: true, providers: {} })),
    ...Object.fromEntries(WRITES.map((name) => [name, vi.fn(async () => ({}))])),
  };
  return { live, api: caseDeskPracticeWrites(live) };
}
const practice = (lang) => t(lang, "rpcError.sharedDemoPracticeOnly");
const renderPanel = (api, lang = "en", onNotice = vi.fn()) => {
  render(<LanguageProvider lang={lang}><StewardAppointmentsPanel api={api} onNotice={onNotice} /></LanguageProvider>);
  return onNotice;
};
const openAvailability = async (lang = "en") => {
  fireEvent.click(await screen.findByRole("button", { name: t(lang, "appt.editAvailability") }));
  return within(screen.getByRole("dialog"));
};
const sentNothing = (live) => { for (const name of WRITES) expect(live[name], name).not.toHaveBeenCalled(); };

afterEach(() => cleanup());

describe("a shared demo persona's appointment desk", () => {
  it.each(["en", "es"])("says an availability save is practice in %s, not that the session is unauthorized", async (lang) => {
    const { live, api } = sharedApi();
    renderPanel(api, lang);
    const dialog = await openAvailability(lang);
    fireEvent.click(dialog.getByRole("button", { name: t(lang, "appt.saveAvailability") }));
    expect(await dialog.findByRole("alert")).toHaveTextContent(practice(lang));
    expect(dialog.queryByText(t(lang, "appt.availabilityDenied"))).toBeNull();
    sentNothing(live);
  });

  it.each(["en", "es"])("says adding and archiving blocked dates is practice in %s", async (lang) => {
    const { live, api } = sharedApi();
    renderPanel(api, lang);
    const dialog = await openAvailability(lang);
    fireEvent.change(dialog.getByLabelText(t(lang, "appt.blackoutStart")), { target: { value: "2036-09-01" } });
    fireEvent.change(dialog.getByLabelText(t(lang, "appt.blackoutEnd")), { target: { value: "2036-09-04" } });
    fireEvent.click(dialog.getByRole("button", { name: t(lang, "appt.addBlackout") }));
    expect(await dialog.findByRole("alert")).toHaveTextContent(practice(lang));
    fireEvent.click(dialog.getByText(t(lang, "appt.archiveBlackout")).closest("button"));
    await waitFor(() => expect(dialog.getByRole("alert")).toHaveTextContent(practice(lang)));
    sentNothing(live);
  });

  it("says a calendar connection request is practice", async () => {
    const { live, api } = sharedApi();
    renderPanel(api);
    const dialog = await openAvailability();
    fireEvent.click((await dialog.findAllByRole("button", { name: "Request" }))[0]);
    expect(await dialog.findByText(practice("en"))).toBeInTheDocument();
    sentNothing(live);
  });

  it("says a row action and a new proposed time are practice", async () => {
    const { live, api } = sharedApi();
    renderPanel(api);
    fireEvent.click(await screen.findByRole("button", { name: "No-show" }));
    // The row's own failure line, beside its buttons.
    expect(await screen.findByText(practice("en"))).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Propose new time" }));
    const dialog = within(screen.getByRole("dialog"));
    fireEvent.click(await dialog.findByRole("button", { name: /Aug/ }));
    fireEvent.click(dialog.getByRole("button", { name: "Confirm new time" }));
    expect(await dialog.findByText(practice("en"))).toBeInTheDocument();
    sentNothing(live);
  });

  it.each(["en", "es"])("says a booking's private note is practice in %s and keeps what was typed", async (lang) => {
    const { live, api } = sharedApi();
    renderPanel(api, lang);
    fireEvent.click(await screen.findByRole("button", { name: t(lang, "appt.noteToggleNamed", { action: t(lang, "appt.noteAdd"), name: "Jordan Mills" }) }));
    const box = await screen.findByLabelText(t(lang, "appt.noteLabel"));
    await waitFor(() => expect(box).toHaveValue("Discussed overtime list"));
    fireEvent.change(box, { target: { value: "Filed the grievance" } });
    fireEvent.click(screen.getByRole("button", { name: t(lang, "appt.noteSave") }));
    expect(await screen.findByText(practice(lang))).toBeInTheDocument();
    expect(box).toHaveValue("Filed the grievance");
    sentNothing(live);
  });
});
