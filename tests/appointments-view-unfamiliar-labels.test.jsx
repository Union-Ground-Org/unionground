import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { AppointmentsView } from "../src/views/AppointmentsView.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { IDENTITY_WORKSPACE_THEME, WorkspaceThemeContext } from "../src/lib/workspaceTheme.js";
import { downloadEventIcs } from "../src/lib/ics.js";

vi.mock("../src/lib/ics.js", () => ({ downloadEventIcs: vi.fn() }));

// #9529: an appointment with an unfamiliar stored type or status printed its
// translation key (appt.type.…, appt.status.…) in the lists and the calendar
// file title. Known values keep their names.
const appointments = [
  { id: "upcoming-unknown", place: "Tamarack Hall", stewardId: "st-1", stewardName: "Sam Okafor", type: "walkthrough_visit", durationMinutes: 30, startsAt: "2036-08-12T14:00:00Z", endsAt: "2036-08-12T14:30:00Z", status: "confirmed", reasonCategory: "general" },
  { id: "past-unknown", stewardId: "st-2", stewardName: "Priya Chandran", type: "onboarding", durationMinutes: 20, startsAt: "2026-07-14T15:00:00Z", endsAt: "2026-07-14T15:20:00Z", status: "rescheduled_by_staff", reasonCategory: "general" },
];

function api() {
  return {
    stewards: vi.fn().mockResolvedValue([]),
    slots: vi.fn().mockResolvedValue({ slots: [] }),
  };
}

describe("appointments with unfamiliar stored values (#9529)", () => {
  it.each([
    ["en", "One-on-one type unavailable", "One-on-one status unavailable", "Onboarding", "Add to calendar"],
    ["es", "Tipo de reunión individual no disponible", "Estado de la reunión individual no disponible", "Orientación", "Añadir al calendario"],
  ])("names them in words (%s)", (lang, typeUnavailable, statusUnavailable, knownType, addToCalendar) => {
    const { container } = render(
      <LanguageProvider lang={lang}>
        <WorkspaceThemeContext.Provider value={IDENTITY_WORKSPACE_THEME}>
          <AppointmentsView data={{ member: { initials: "PR" }, appointments }} api={api()} />
        </WorkspaceThemeContext.Provider>
      </LanguageProvider>,
    );
    const upcoming = container.querySelector('[data-automation-source-id="upcoming-unknown"]');
    expect(within(upcoming).getByText(typeUnavailable)).toBeInTheDocument();
    const past = container.querySelector('[data-automation-source-id="past-unknown"]');
    expect(within(past).getByText(knownType)).toBeInTheDocument();
    expect(within(past).getByText(statusUnavailable)).toBeInTheDocument();
    fireEvent.click(within(upcoming).getByRole("button", { name: addToCalendar }));
    expect(downloadEventIcs).toHaveBeenLastCalledWith(expect.objectContaining({ title: typeUnavailable }));
    expect(container.textContent).not.toMatch(/appt\.|walkthrough_visit|rescheduled_by_staff/);
    expect(screen.queryByText(/appt\./)).toBeNull();
  });
});
