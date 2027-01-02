// UX-UG-AUDIT-WEB-STATUSES-LOOK-ALIKE-20261207 (#12826): one status
// chip, a word on its soft colour (ok, due, danger, info); red only for late
// or wrong; ended states (cancelled, declined) stay neutral.
import { readFileSync } from "node:fs";
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { Chip } from "../src/components/Chip.jsx";
import { appointmentTone, statusTone } from "../src/lib/statusTone.js";

describe("status chip tones", () => {
  it("maps each status word to one tone, whatever its spelling", () => {
    expect(["accepted", "Delivered", "fulfilled", "completed"].map(statusTone)).toEqual(["ok", "ok", "ok", "ok"]);
    expect(["pending", "submitted", "Awaiting review", "not-set-up"].map(statusTone)).toEqual(["due", "due", "due", "due"]);
    expect(["failed", "delivery_failed", "expired", "overdue"].map(statusTone)).toEqual(["danger", "danger", "danger", "danger"]);
    expect(["reviewing", "in progress", "acknowledged", "accepting"].map(statusTone)).toEqual(["info", "info", "info", "info"]);
    expect(["cancelled", "declined", "denied", "revoked", "", null, "made_up"].map(statusTone)).toEqual(Array(7).fill("neutral"));
  });

  it("tones an appointment by its status and whether its time has passed (U02-214)", () => {
    const now = Date.parse("2026-12-09T12:00:00Z");
    expect(appointmentTone("confirmed", "2026-12-10T12:00:00Z", now)).toBe("info");
    expect(appointmentTone("confirmed", "2026-08-12T12:00:00Z", now)).toBe("neutral");
    expect(appointmentTone("completed", "2026-08-12T12:00:00Z", now)).toBe("ok");
    expect(appointmentTone("no_show", "2026-08-12T12:00:00Z", now)).toBe("due");
    expect(appointmentTone("cancelled", "2026-12-10T12:00:00Z", now)).toBe("neutral");
    expect(appointmentTone("constructor", "2026-12-10T12:00:00Z", now)).toBe("neutral");
  });

  it("renders the tone and the compact row size, and passes data attributes through", () => {
    render(<><Chip tone="due" size="compact" className="xus-chip" data-status="pending">Pending</Chip><Chip>Member</Chip></>);
    const pending = screen.getByText("Pending");
    expect(pending).toHaveClass("sg-chip", "sg-chip--due", "sg-chip--compact", "xus-chip");
    expect(pending).toHaveAttribute("data-status", "pending");
    expect(screen.getByText("Member")).toHaveClass("sg-chip--neutral");
    expect(screen.getByText("Member")).not.toHaveClass("sg-chip--compact");
  });

  it("styles every tone in the chip's own sheet, never the full sheet", () => {
    const sheet = readFileSync("src/components/chip.css", "utf8");
    for (const tone of ["ok", "due", "danger", "info", "compact"]) expect(sheet).toMatch(new RegExp(`\\.sg-chip\\.sg-chip--${tone}\\{`, "u"));
    expect(readFileSync("src/styles.css", "utf8")).not.toMatch(/\.sg-chip--(?:due|info|compact)\b/u);
  });
});
