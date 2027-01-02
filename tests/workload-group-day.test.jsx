import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { GroupTimeZonesProvider } from "../src/lib/groupTimeZones.js";
import { clearDeviceParityState } from "../src/lib/deviceParity.js";
import { t } from "../src/lib/i18n.js";
import { WorkloadView, workedDetails, futureWorkedOn } from "../src/views/WorkloadView.jsx";
import { WorkloadConfiguredEntry } from "../src/components/WorkloadConfiguredEntry.jsx";
import { defaultWorkloadDefinition, workloadValueProblems } from "../src/lib/workloadConfiguration.js";

const definition = { ...defaultWorkloadDefinition(), fields: defaultWorkloadDefinition().fields.filter(field => field.key === "workedOn") };
const configuration = { organizationId: "org-a", version: 1, definition };
// The released read's normalized shape (normalizeGroupTimeZones): the view also
// reads the reader's chapter clock (#9446), which falls back to the organization.
const clock = (zone, ready = true) => ({ zones: { released: true, personTimeZone: zone, organization: { timeZone: zone }, chapters: [], units: [] }, ready });

beforeEach(() => { clearDeviceParityState(); vi.useFakeTimers({ toFake: ["Date"] }); });
afterEach(() => { cleanup(); vi.useRealTimers(); });

function content(kind, onSave, zone, lang = "en", ready = true) {
  return <GroupTimeZonesProvider value={clock(zone, ready)}><LanguageProvider lang={lang}>
    {kind === "legacy" ? <WorkloadView data={{ workload: { entries: [], stats: { enoughData: false } } }} onLogWork={onSave} />
      : <WorkloadConfiguredEntry configuration={configuration} onSave={onSave} />}
  </LanguageProvider></GroupTimeZonesProvider>;
}
const mount = (...args) => render(content(...args));

describe("workload Day worked follows the server-delivered group clock", () => {
  it("validates the same day on opposite sides of midnight with the same clock as the server", () => {
    const now = new Date("2026-11-18T06:30:00Z");
    expect(workedDetails("2026-11-18", "2", now, "Pacific/Kiritimati")).toMatchObject({ workedOn: "2026-11-18" });
    expect(workedDetails("2026-11-18", "2", now, "America/Los_Angeles")).not.toHaveProperty("workedOn");
    expect(futureWorkedOn("2026-11-18", now, "America/Los_Angeles")).toBe(true);
    expect(workloadValueProblems(definition, { workedOn: "2026-11-18" }, "logged", false, { now, timeZone: "America/Los_Angeles" }).fields)
      .toEqual([{ key: "workedOn", rule: "futureDate" }]);
  });

  for (const kind of ["legacy", "configured"]) {
    it.each(["en", "es"])(`${kind} accepts the group's today ahead of the browser, in %s`, async (lang) => {
      vi.setSystemTime(new Date("2026-11-17T12:30:00Z"));
      const save = vi.fn(async () => ({}));
      mount(kind, save, "Pacific/Kiritimati", lang);
      const input = screen.getByLabelText(t(lang, "workload.workedOn"));
      expect(input).toHaveAttribute("max", "2026-11-18");
      fireEvent.change(input, { target: { value: "2026-11-18" } });
      fireEvent.click(screen.getByRole("button", { name: t(lang, "workload.submitCta") }));
      await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
      expect(save.mock.calls[0][0][kind === "legacy" ? "subDetails" : "values"]).toMatchObject({ workedOn: "2026-11-18" });
    });

    it(`${kind} refuses a day still in the group's future and keeps the entered date`, async () => {
      vi.setSystemTime(new Date("2026-11-18T06:30:00Z"));
      const save = vi.fn(async () => ({}));
      mount(kind, save, "America/Los_Angeles");
      const input = screen.getByLabelText(t("en", "workload.workedOn"));
      expect(input).toHaveAttribute("max", "2026-11-17");
      fireEvent.change(input, { target: { value: "2026-11-18" } });
      const button = screen.getByRole("button", { name: t("en", "workload.submitCta") });
      fireEvent.click(button);
      // The browser refuses a date past max before a configured form submits.
      // Its submit handler must also enforce the rule for a dispatched event.
      if (kind === "configured") {
        expect(input.validity.rangeOverflow).toBe(true);
        fireEvent.submit(button.closest("form"));
      }
      await waitFor(() => expect(screen.getByRole("alert")).toBeTruthy());
      expect(input).toHaveValue("2026-11-18");
      expect(save).not.toHaveBeenCalled();
    });

    it.each(["en", "es"])(`${kind} waits for the group clock before sending and keeps its draft, in %s`, async (lang) => {
      const save = vi.fn(async () => ({}));
      const view = mount(kind, save, "Pacific/Kiritimati", lang, false);
      const input = screen.getByLabelText(t(lang, "workload.workedOn"));
      fireEvent.change(input, { target: { value: "2026-11-17" } });
      const button = screen.getByRole("button", { name: t(lang, "workload.submitCta") });
      expect(button).toHaveAttribute("aria-disabled", "true");
      expect(button).toHaveAccessibleDescription(lang === "en" ? "Your group's time zone is not available yet." : "La zona horaria de tu grupo todavía no está disponible.");
      fireEvent.click(button);
      if (kind === "configured") fireEvent.submit(button.closest("form"));
      expect(save).not.toHaveBeenCalled();
      expect(input).toHaveValue("2026-11-17");
      view.rerender(content(kind, save, "Pacific/Kiritimati", lang, true));
      expect(input).toHaveValue("2026-11-17");
      fireEvent.click(button);
      await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
      expect(save.mock.calls[0][0][kind === "legacy" ? "subDetails" : "values"]).toMatchObject({ workedOn: "2026-11-17" });
    });

    it(`${kind} advances the date maximum at the group's midnight without a reload`, () => {
      vi.useRealTimers(); vi.useFakeTimers();
      vi.setSystemTime(new Date("2026-11-17T09:59:59Z"));
      mount(kind, vi.fn(), "Pacific/Kiritimati");
      expect(screen.getByLabelText(t("en", "workload.workedOn"))).toHaveAttribute("max", "2026-11-17");
      act(() => { vi.advanceTimersByTime(1000); });
      expect(screen.getByLabelText(t("en", "workload.workedOn"))).toHaveAttribute("max", "2026-11-18");
    });
  }
});
