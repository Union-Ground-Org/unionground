// REQ-UG-TIME-ZONES-PER-GROUP-20261122 (#9446): the test grid that has
// to pass before group zones are released. Each part of the record adds its
// rows here: ten zones, both daylight changes of each, the last second before
// a midnight and its first instant, in English and Spanish. The helper holds
// the midnights, written by hand.
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GroupInstantInput } from "../src/components/GroupTimeInput.jsx";
import { calendarDaysUntil } from "../src/features/memberHome/whatMattersNow.js";
import { parseRemindCommand } from "../src/features/messaging/remindCommand.js";
import { zonedDateTimeInputValue } from "../src/lib/localDateTime.js";
import { zoneDay, zoneMidnight } from "../src/lib/zoneTime.js";
import { TEN_ZONES, ZONE_MIDNIGHTS } from "./helpers/tenZoneGrid.js";
import "./helpers/learningRotationGrid.jsx";

beforeEach(() => { vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout", "setInterval", "clearInterval"] }); });
afterEach(() => { cleanup(); vi.useRealTimers(); });

it("covers the ten zones, each with four midnights the zone module agrees on", () => {
  expect(Object.keys(TEN_ZONES)).toHaveLength(10);
  expect(ZONE_MIDNIGHTS).toHaveLength(40);
  for (const { zone, day, before, at } of ZONE_MIDNIGHTS) {
    expect(zoneMidnight(day, zone)).toEqual(at);
    expect(zoneDay(at, zone)).toBe(day);
    expect(zoneDay(before, zone) < day).toBe(true);
  }
});

describe("member filing dates", () => {
  // A deadline is counted in UTC then, and the page does not fail.
  it("count in UTC for a zone the browser does not know", () => {
    expect(calendarDaysUntil("2027-07-02", new Date("2027-07-02T00:00:00Z"), "Mars/Olympus")).toBe(0);
  });
});

describe("typed times on the website", () => {
  it("send the instant the group's clock names, and read it back, at each midnight", () => {
    for (const { zone, day, at } of ZONE_MIDNIGHTS) {
      const onChange = vi.fn();
      const view = render(<GroupInstantInput aria-label="when" value="" zone={zone} onChange={onChange} />);
      fireEvent.change(screen.getByLabelText("when"), { target: { value: `${day}T00:00` } });
      expect(onChange, `${zone} ${day}`).toHaveBeenLastCalledWith(at.toISOString());
      view.rerender(<GroupInstantInput aria-label="when" value={at.toISOString()} zone={zone} onChange={onChange} />);
      expect(screen.getByLabelText("when")).toHaveValue(`${day}T00:00`);
      view.unmount();
    }
  });

  it("read /remind's tomorrow from the group's day, a second before and at midnight", () => {
    for (const { zone, day, before, at } of ZONE_MIDNIGHTS) {
      const tomorrow = (now) => parseRemindCommand("/remind here tomorrow 12pm vote", now, zone).remindAt;
      expect(zoneDay(tomorrow(before), zone), `${zone} ${day}`).toBe(day);
      expect(tomorrow(at) - tomorrow(before) >= 23 * 3_600_000).toBe(true);
      expect(zonedDateTimeInputValue(tomorrow(at), zone).slice(11)).toBe("12:00");
    }
  });
});
