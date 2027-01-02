// #9446: a saved region must stay selected even when it isn't one of the
// ten choices offered before release. The grid includes both kinds of zone.
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { StewardAppointmentsPanel } from "../src/components/StewardAppointmentsPanel.jsx";
import { BOOKING_TIME_ZONES } from "../src/lib/appointmentDetailsApi.js";
import { GroupTimeZonesProvider, HELD_GROUP_TIME_ZONES, timeZoneChoices, zonePlaceLabel } from "../src/lib/groupTimeZones.js";
import { t } from "../src/lib/i18n.js";
import { KeptDraftsProvider, useKeeper } from "../src/lib/keptDrafts.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { SettingsView } from "../src/views/SettingsView.jsx";
import { WorkloadView } from "../src/views/WorkloadView.jsx";
import { TEN_ZONES } from "./helpers/tenZoneGrid.js";

const grid = Object.keys(TEN_ZONES);
const world = timeZoneChoices();
const held = BOOKING_TIME_ZONES.map(([zone]) => zone);
const releasedZones = {
  released: true, personTimeZone: "America/Chicago", organization: { timeZone: "America/Chicago" },
  chapters: [], units: [],
};

const appointments = (timezone) => ({
  schedule: { timezone, accepting: true, minNoticeMinutes: 240, bufferBeforeMinutes: 10, bufferAfterMinutes: 10, maxPerDay: 6 },
  windows: [{ id: "window", weekday: 3, startMinute: 960, endMinute: 1020 }],
});

const pickers = [
  {
    name: "quiet hours",
    view: (lang, zone) => <SettingsView lang={lang} data={{ member: { initials: "AB", quietHoursTimezone: zone }, roles: [] }} onFocusSettings={vi.fn()} />,
  },
  {
    name: "workload reminders",
    view: (_, zone) => <WorkloadView data={{ workload: { reminders: { timezone: zone } } }} onSaveReminder={vi.fn()} />,
    open: "workload.tab.reminders",
  },
  {
    name: "appointment availability",
    view: (_, zone) => <StewardAppointmentsPanel api={{ loadAppointments: async () => appointments(zone) }} />,
    open: "appt.editAvailability",
  },
];

it("covers the ten held choices and every grid zone in the world list", () => {
  expect(new Set(held).size).toBe(10);
  expect(world).toEqual(expect.arrayContaining(grid));
});

describe.each(pickers)("$name", ({ view, open }) => {
  it.each(["en", "es"])("retains the current choice when the group list loads in an open form (%s)", async (lang) => {
    const zone = "Asia/Kathmandu";
    const child = view(lang, zone);
    const shown = (zones, ready) => (
      <LanguageProvider lang={lang}>
        <GroupTimeZonesProvider value={{ ready, zones }}>{child}</GroupTimeZonesProvider>
      </LanguageProvider>
    );
    const { rerender } = render(shown(HELD_GROUP_TIME_ZONES, false));
    if (open) fireEvent.click(await screen.findByRole("button", { name: t(lang, open) }));
    const picker = () => screen.getByLabelText(lang === "es" ? "Zona horaria" : "Time zone");
    expect(picker()).toHaveValue(zone);
    rerender(shown(releasedZones, true));
    if (picker().name === "timezone") expect.soft(new FormData(picker().form).get("timezone")).toBe(zone);
    expect(picker()).toHaveValue(zone);
  });

  it.each(["en", "es"].flatMap((lang) => grid.map((zone) => [lang, zone])))(
    "keeps the saved zone selected on both lists (%s, %s)", async (lang, zone) => {
      for (const zones of [HELD_GROUP_TIME_ZONES, releasedZones]) {
        const { unmount } = render(
          <LanguageProvider lang={lang}>
            <GroupTimeZonesProvider value={{ ready: true, zones }}>{view(lang, zone)}</GroupTimeZonesProvider>
          </LanguageProvider>,
        );
        if (open) fireEvent.click(await screen.findByRole("button", { name: t(lang, open) }));
        const picker = screen.getByLabelText(lang === "es" ? "Zona horaria" : "Time zone");
        // Quiet hours also offers the empty "use my group's zone" choice.
        const values = Array.from(picker.options, (option) => option.value).filter(Boolean);
        const listed = BOOKING_TIME_ZONES.find(([value]) => value === zone);
        const expected = zones.released ? world : listed ? held : [zone, ...held];
        expect(values).toEqual(expected);
        expect(picker).toHaveValue(zone);
        expect(picker.selectedOptions[0].textContent).toBe(!zones.released && listed ? t(lang, listed[1]) : zonePlaceLabel(zone, lang));
        unmount();
      }
    },
  );
});

function Drafts({ scope = "steward", children }) {
  return <KeptDraftsProvider keeper={useKeeper(scope)}>{children}</KeptDraftsProvider>;
}

describe.each(["en", "es"])("availability while group zones load (%s)", (lang) => {
  const label = t(lang, "appt.timezoneLabel");
  const show = (api, chapterId, ready, zones = ready ? releasedZones : HELD_GROUP_TIME_ZONES) => (
    <LanguageProvider lang={lang}>
      <GroupTimeZonesProvider value={{ ready, zones }}>
        <StewardAppointmentsPanel api={api} chapterId={chapterId} />
      </GroupTimeZonesProvider>
    </LanguageProvider>
  );
  async function edit() {
    fireEvent.click(await screen.findByRole("button", { name: t(lang, "appt.editAvailability") }));
    fireEvent.change(screen.getByLabelText(label), { target: { value: "America/Phoenix" } });
  }

  it("submits the edit made before the world list arrived", async () => {
    const api = { loadAppointments: async () => appointments("Asia/Kathmandu"), setSchedule: vi.fn(), setWindows: vi.fn() };
    const { rerender } = render(show(api, "a", false));
    await edit();
    rerender(show(api, "a", true));
    const picker = screen.getByLabelText(label);
    expect(picker).toHaveValue("America/Phoenix");
    expect(new FormData(picker.form).get("timezone")).toBe("America/Phoenix");
    fireEvent.click(screen.getByRole("button", { name: t(lang, "appt.saveAvailability") }));
    await waitFor(() => expect(api.setSchedule).toHaveBeenCalledWith(expect.objectContaining({ timezone: "America/Phoenix" })));
  });

  it("keeps the draft restored after a menu visit when the list arrives", async () => {
    const api = { loadAppointments: async () => appointments("Asia/Kathmandu") };
    const { rerender } = render(<Drafts>{show(api, "a", false)}</Drafts>);
    await edit();
    rerender(<Drafts />);
    rerender(<Drafts>{show(api, "a", false)}</Drafts>);
    fireEvent.click(await screen.findByRole("button", { name: t(lang, "appt.editAvailability") }));
    expect(screen.getByLabelText(label)).toHaveValue("America/Phoenix");
    rerender(<Drafts>{show(api, "a", true)}</Drafts>);
    expect(screen.getByLabelText(label)).toHaveValue("America/Phoenix");
  });

  it.each(held)("submits the restored zone for new hours when a late read answers held (%s)", async (zone) => {
    const api = { loadAppointments: async () => ({ schedule: null, windows: [] }), setSchedule: vi.fn(), setWindows: vi.fn() };
    const desk = (ready) => <Drafts>{show(api, "a", ready, HELD_GROUP_TIME_ZONES)}</Drafts>;
    const open = async () => fireEvent.click(await screen.findByRole("button", { name: t(lang, "appt.setAvailability") }));
    const { rerender } = render(desk(false));
    await open();
    expect(screen.getByLabelText(label)).toHaveValue("");
    fireEvent.change(screen.getByLabelText(label), { target: { value: zone } });
    rerender(<Drafts />);
    rerender(desk(false));
    await open();
    expect(screen.getByLabelText(label)).toHaveValue(zone);
    rerender(desk(true));
    const picker = screen.getByLabelText(label);
    expect(picker).toHaveValue(zone);
    expect(new FormData(picker.form).get("timezone")).toBe(zone);
    fireEvent.click(screen.getByRole("button", { name: t(lang, "appt.saveAvailability") }));
    await waitFor(() => expect(api.setSchedule).toHaveBeenCalledOnce());
    expect(api.setSchedule).toHaveBeenCalledWith(expect.objectContaining({ timezone: zone }));
  });

  it.each(["API", "chapter", "account"])("drops the prior selection on a change of %s", async (change) => {
    const next = Promise.withResolvers();
    const api = { loadAppointments: vi.fn().mockResolvedValueOnce(appointments("Asia/Kathmandu")).mockReturnValue(next.promise) };
    const original = show(api, "a", false);
    const { rerender } = render(change === "account" ? <Drafts>{original}</Drafts> : original);
    await edit();
    if (change === "account") rerender(<Drafts scope="other">{show(api, "a", true)}</Drafts>);
    if (change === "chapter") rerender(show(api, "b", true));
    if (change === "API") rerender(show({ loadAppointments: () => next.promise }, "a", true));
    expect(screen.queryByLabelText(label)).toBeNull();
    await act(async () => next.resolve(appointments("Europe/Berlin")));
    const picker = await screen.findByLabelText(label);
    expect(picker).toHaveValue("Europe/Berlin");
    expect(new FormData(picker.form).get("timezone")).toBe("Europe/Berlin");
  });
});
