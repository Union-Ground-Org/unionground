import { fireEvent, render, screen, within } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import AltCalendar from "../src/alt/AltCalendar.jsx";
import { recordItems } from "../src/alt/recordIndex.js";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";

const events = [
  { id: "timed", title: "Building meeting", startsAt: "2026-03-17T02:00:00Z", timeZone: "America/Los_Angeles", rsvpStatus: "going" },
  { id: "cancelled", title: "Cancelled meeting", startsAt: "2026-03-16T18:00:00Z", cancelledAt: "2026-03-15T18:00:00Z" },
  { id: "civil", title: "A follow-up", eventKind: "deadline", eventDate: "2026-03-17", startsAt: "2026-03-16T18:00:00Z" },
];
const data = { events, broadcasts: [{ id: "notice", title: "Campaign update", publishedAt: "2026-03-16T16:00:00Z" }] };
const now = new Date("2026-03-16T18:00:00Z");
const items = recordItems(data, { eventCalendar: true });

it("selects real days in the group's calendar and opens the same authorized record", () => {
  const open = vi.fn();
  render(<AltCalendar fern items={items} now={now} onOpenItem={open} />);
  const month = screen.getByRole("group", { name: "March 2026" });
  expect(within(month).getAllByRole("button")[0]).toHaveAccessibleName(/Monday, February 23, 2026/);
  const today = within(month).getByRole("button", { name: /Cancelled meeting.*March 16.*today.*3/i });
  expect(today).toHaveAttribute("aria-current", "date");
  expect(today).toHaveAttribute("aria-pressed", "true");
  const agenda = within(screen.getByRole("region", { name: /March 16/ }));
  expect(agenda.getByRole("button", { name: /Meeting.*Building meeting.*PDT.*Going/ })).toBeVisible();
  expect(agenda.getByRole("button", { name: /Cancelled meeting.*Cancelled/ })).toBeVisible();
  expect(agenda.queryByText("A follow-up")).not.toBeInTheDocument();
  fireEvent.click(agenda.getByRole("button", { name: /Cancelled meeting/ }));
  expect(open).toHaveBeenCalledWith(expect.objectContaining({ source: events[1] }));

  fireEvent.keyDown(today, { key: "ArrowRight" });
  const tomorrow = within(month).getByRole("button", { name: /March 17.*1/ });
  expect(tomorrow).toHaveFocus();
  expect(tomorrow).toHaveAttribute("aria-pressed", "true");
  const dateOnly = within(screen.getByRole("region", { name: /March 17/ })).getByRole("button", { name: /A follow-up/ });
  expect(dateOnly.querySelector("time")).toBeNull();
  fireEvent.click(dateOnly);
  expect(open).toHaveBeenLastCalledWith(expect.objectContaining({ source: events[2] }));
});

it("starts on a linked event, preserves calendar controls, and shows a real empty day", () => {
  const { container } = render(<AltCalendar fern items={items} now={now} selectedEventId="civil" onOpenItem={vi.fn()} />);
  expect(screen.getByRole("region", { name: /March 17/ })).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Next month" }));
  expect(screen.getByRole("group", { name: "April 2026" })).toBeVisible();
  expect(screen.getByText("Nothing on your record for this day.")).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Today" }));
  expect(screen.getByRole("region", { name: /March 16/ })).toBeVisible();
  expect(container.querySelector(".ug-cal-side")).toBeVisible();
  expect(container.querySelector(".ug-cal-legend button")).toBeVisible();
});

it("uses the organization's weekday and clock in the Fern grid and agenda", () => {
  const formats = { country: "GB", dateOrder: "DMY", clock: "h23", weekStart: 7, weekendDays: [6, 7] };
  const { container } = render(
    <LanguageProvider lang="en" regionalFormats={formats}>
      <AltCalendar fern items={items} now={now} onOpenItem={vi.fn()} />
    </LanguageProvider>,
  );

  const month = screen.getByRole("group", { name: "March 2026" });
  expect(container.querySelector(".fern-calendar__weekday")).toHaveTextContent("Sun");
  expect(within(month).getAllByRole("button")[0]).toHaveAccessibleName(/Sunday, 1 March 2026/);
  const agenda = within(screen.getByRole("region", { name: /16 March/ }));
  const meeting = agenda.getByRole("button", { name: /Building meeting.*19:00/ });
  expect(meeting).toHaveClass("fern-calendar__entry");
});

it("preserves the Union green calendar and its existing record scope", () => {
  const { container } = render(<AltCalendar items={recordItems(data)} now={now} onOpenItem={vi.fn()} />);
  expect(container.querySelector(".fern-calendar")).toBeNull();
  expect(screen.getByRole("button", { name: /Updates: Campaign update/ })).toBeVisible();
  expect(screen.queryByRole("button", { name: /Cancelled meeting/ })).not.toBeInTheDocument();
});

it("capitalizes only the first letter of the Spanish Fern month heading", () => {
  render(
    <LanguageProvider lang="es">
      <AltCalendar fern items={[]} now={new Date("2026-12-01T18:00:00Z")} />
    </LanguageProvider>,
  );
  expect(screen.getByRole("heading", { level: 2, name: "Diciembre de 2026" })).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Mes siguiente" }));
  expect(screen.getByRole("heading", { level: 2, name: "Enero de 2027" })).toBeVisible();
});
