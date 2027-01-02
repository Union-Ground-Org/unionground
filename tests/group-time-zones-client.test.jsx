// REQ-UNIONGROUND-TIME-ZONES-PER-GROUP-20261122 (#9446), part 3b: the apps
// read each group's zone once through get_group_time_zones, set one through
// set_group_time_zone, ask an admin to confirm the organization's zone, and
// draw nothing while the switch is held.
import { act, fireEvent, render, renderHook, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import {
  CURRENT_ZONE_NAMES, currentZoneName, GroupTimeZonesProvider, HELD_GROUP_TIME_ZONES, groupTimeZoneFailure, loadGroupTimeZones, needsZoneConfirmation,
  normalizeGroupTimeZones, setGroupTimeZone, timeZoneChoices, useGroupTimeZonesState, zoneForGroup,
} from "../src/lib/groupTimeZones.js";
import { GroupTimeZonesCard } from "../src/features/orgSetup/GroupTimeZonesCard.jsx";
import { LocalProfileCard } from "../src/features/orgSetup/ChapterUnitsCard.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { groupTimeZonesCatalogue } from "../src/lib/i18n/groupTimeZones.js";
import { announceChapterSetupChanged } from "../src/lib/onboardingGuide.js";
import { isTimeZone, UNSET_GROUP_TIME_ZONE } from "../src/lib/zoneTime.js";

const UNIT = "6a1f2c43-1d2e-4c5b-9a8f-0b1c2d3e4f50";
const PAYLOAD = {
  released: true,
  organization: { timeZone: "America/Chicago", confirmed: true, confirmedAt: "2026-11-25T15:00:00Z", canChange: true },
  chapters: [
    { chapterId: "fleet", name: "Fleet Maintenance", ownTimeZone: "Pacific/Honolulu", timeZone: "Pacific/Honolulu", canChange: true },
    { chapterId: "ops", name: "Operations", ownTimeZone: null, timeZone: "America/Chicago", canChange: false },
  ],
  units: [
    { unitId: UNIT, chapterId: "fleet", name: "Garage 4", ownTimeZone: null, timeZone: "Pacific/Honolulu" },
    { unitId: "stray", chapterId: "elsewhere", name: "Stray", ownTimeZone: "Asia/Tokyo", timeZone: "Asia/Tokyo" },
  ],
};

function inEnglish(node, value) {
  return render(<LanguageProvider lang="en"><GroupTimeZonesProvider value={value}>{node}</GroupTimeZonesProvider></LanguageProvider>);
}

describe("group time zones read", () => {
  it("treats every answer but a released payload with an organization zone as held", () => {
    for (const answer of [null, undefined, "x", {}, { released: false }, { released: true }, { released: true, organization: { timeZone: " " } }]) {
      expect(normalizeGroupTimeZones(answer)).toBe(HELD_GROUP_TIME_ZONES);
    }
  });

  it("keeps the released payload and drops units outside a listed campaign", () => {
    const zones = normalizeGroupTimeZones(PAYLOAD);
    expect(zones.organization).toEqual(PAYLOAD.organization);
    expect(zones.chapters.map((chapter) => chapter.chapterId)).toEqual(["fleet", "ops"]);
    expect(zones.units.map((unit) => unit.unitId)).toEqual([UNIT]);
  });

  it("answers a unit's zone, then its campaign's, then the organization's, and New York's while held", () => {
    const zones = normalizeGroupTimeZones(PAYLOAD);
    expect(zoneForGroup(zones, { unitId: UNIT })).toBe("Pacific/Honolulu");
    expect(zoneForGroup(zones, { chapterId: "ops" })).toBe("America/Chicago");
    expect(zoneForGroup(zones, { chapterId: "missing" })).toBe("America/Chicago");
    expect(zoneForGroup(zones, {})).toBe("America/Chicago");
    expect(zoneForGroup(HELD_GROUP_TIME_ZONES, { chapterId: "fleet" })).toBe(UNSET_GROUP_TIME_ZONE);
    expect(zoneForGroup(null)).toBe(UNSET_GROUP_TIME_ZONE);
  });

  it("asks only an admin of an unconfirmed organization to confirm", () => {
    const zones = normalizeGroupTimeZones(PAYLOAD);
    expect(needsZoneConfirmation(zones)).toBe(false);
    expect(needsZoneConfirmation(normalizeGroupTimeZones({ ...PAYLOAD, organization: { ...PAYLOAD.organization, confirmed: false } }))).toBe(true);
    expect(needsZoneConfirmation(normalizeGroupTimeZones({ ...PAYLOAD, organization: { ...PAYLOAD.organization, confirmed: false, canChange: false } }))).toBe(false);
    expect(needsZoneConfirmation(HELD_GROUP_TIME_ZONES)).toBe(false);
  });

  it("reads once through get_group_time_zones and answers held on any failure", async () => {
    const rpc = vi.fn().mockResolvedValue({ data: PAYLOAD, error: null });
    expect((await loadGroupTimeZones({ rpc })).released).toBe(true);
    expect(rpc).toHaveBeenCalledWith("get_group_time_zones", {});
    expect(await loadGroupTimeZones({ rpc: vi.fn().mockResolvedValue({ data: null, error: { code: "42501" } }) })).toBe(HELD_GROUP_TIME_ZONES);
    expect(await loadGroupTimeZones({ rpc: vi.fn().mockRejectedValue(new Error("offline")) })).toBe(HELD_GROUP_TIME_ZONES);
    expect(await loadGroupTimeZones(null)).toBe(HELD_GROUP_TIME_ZONES);
  });

  it("sets through set_group_time_zone, clears with an empty zone and keeps the refusal's code", async () => {
    const rpc = vi.fn().mockResolvedValue({ data: PAYLOAD, error: null });
    await setGroupTimeZone({ rpc }, { chapterId: "fleet", timeZone: " " });
    expect(rpc).toHaveBeenLastCalledWith("set_group_time_zone", { p_chapter_id: "fleet", p_unit_id: null, p_time_zone: null });
    await setGroupTimeZone({ rpc }, { timeZone: "Europe/Berlin" });
    expect(rpc).toHaveBeenLastCalledWith("set_group_time_zone", { p_chapter_id: null, p_unit_id: null, p_time_zone: "Europe/Berlin" });
    const refused = setGroupTimeZone({ rpc: vi.fn().mockResolvedValue({ data: null, error: { code: "22023", message: "time zone must be a region" } }) }, { timeZone: "EST" });
    await expect(refused).rejects.toMatchObject({ code: "22023" });
    expect(groupTimeZoneFailure({ code: "22023" })).toBe("unknownZone");
    expect(groupTimeZoneFailure({ code: "42501" })).toBe("notAllowed");
    expect(groupTimeZoneFailure(new Error("x"))).toBe("failed");
  });

  it("offers the full world list, sorted", () => {
    const choices = timeZoneChoices();
    expect(choices.length).toBeGreaterThan(300);
    expect(choices).toContain("Asia/Kathmandu");
    expect(choices).toContain("Australia/Lord_Howe");
    expect(choices).toEqual([...choices].sort());
    expect(choices).not.toContain("Asia/Calcutta");
    expect(choices.filter((zone) => Object.hasOwn(CURRENT_ZONE_NAMES, zone))).toEqual([]);
    for (const zone of Object.values(CURRENT_ZONE_NAMES)) expect(isTimeZone(zone), zone).toBe(true);
    expect(currentZoneName("Asia/Katmandu")).toBe("Asia/Kathmandu");
    expect(currentZoneName("Europe/Berlin")).toBe("Europe/Berlin");
    expect(currentZoneName(" ")).toBeNull();
  });
});

describe("the shell's group time zones", () => {
  it("loads newly created chapters and units after chapter setup changes", async () => {
    const newChapter = { chapterId: "maintenance", name: "Maintenance", timeZone: "America/Chicago", canChange: true };
    const newUnit = { chapterId: "maintenance", unitId: "garage5", name: "Garage 5", timeZone: "America/Chicago" };
    const rpc = vi.fn()
      .mockResolvedValueOnce({ data: PAYLOAD, error: null })
      .mockResolvedValueOnce({ data: { ...PAYLOAD, chapters: [...PAYLOAD.chapters, newChapter], units: [...PAYLOAD.units, newUnit] }, error: null });
    function ShellZones() {
      const value = useGroupTimeZonesState({ reader: client, writer: client, userId: "admin", organizationId: "org" });
      return <GroupTimeZonesProvider value={value}><GroupTimeZonesCard /></GroupTimeZonesProvider>;
    }
    const client = { rpc };
    render(<LanguageProvider lang="en"><ShellZones /></LanguageProvider>);
    await screen.findByLabelText("Time zone for Garage 4");
    expect(screen.queryByLabelText("Time zone for Garage 5")).toBeNull();

    announceChapterSetupChanged(window);
    expect(await screen.findByLabelText("Time zone for Maintenance")).toBeTruthy();
    expect(screen.getByLabelText("Time zone for Garage 5")).toBeTruthy();
    expect(rpc.mock.calls).toEqual([["get_group_time_zones", {}], ["get_group_time_zones", {}]]);
  });

  // #9530, rule S1 of the group clock's last round: one save at a time per
  // store, so this browser's commit order is its send order. The second save
  // is sent only after the first is answered, and the most recent one stays.
  it("sends a second zone save only after the first is answered, and keeps the most recent", async () => {
    const first = Promise.withResolvers();
    const second = Promise.withResolvers();
    const reader = { rpc: vi.fn().mockResolvedValue({ data: PAYLOAD, error: null }) };
    const writer = { rpc: vi.fn().mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise) };
    const { result } = renderHook(() => useGroupTimeZonesState({ reader, writer, userId: "admin", organizationId: "org" }));
    await waitFor(() => expect(result.current.zones.released).toBe(true));

    let firstSave;
    let secondSave;
    await act(async () => {
      firstSave = result.current.update({ chapterId: "fleet", timeZone: "America/Los_Angeles" });
      secondSave = result.current.update({ chapterId: "fleet", unitId: UNIT, timeZone: "Asia/Tokyo" });
    });
    expect(writer.rpc).toHaveBeenCalledTimes(1);
    expect(result.current.ready).toBe(false);
    const unit = { ...PAYLOAD.units[0], ownTimeZone: "Asia/Tokyo", timeZone: "Asia/Tokyo" };
    await act(async () => {
      first.resolve({ data: PAYLOAD, error: null });
      await firstSave;
    });
    expect(writer.rpc).toHaveBeenCalledTimes(2);
    await act(async () => {
      second.resolve({ data: { ...PAYLOAD, units: [unit] }, error: null });
      await secondSave;
    });
    expect(result.current.zones.units).toEqual([unit]);
  });
});

describe("Time zones card", () => {
  it("draws nothing while held, in the fixture demo, or without a provider", () => {
    const { container, rerender } = inEnglish(<GroupTimeZonesCard />, { zones: HELD_GROUP_TIME_ZONES, update: vi.fn() });
    expect(container.querySelector("#admin-time-zones")).toBeNull();
    rerender(<LanguageProvider lang="en"><GroupTimeZonesProvider value={null}><GroupTimeZonesCard /></GroupTimeZonesProvider></LanguageProvider>);
    expect(container.querySelector("#admin-time-zones")).toBeNull();
  });

  it("asks an admin to confirm an unconfirmed organization zone and sets it", async () => {
    const update = vi.fn().mockResolvedValue(undefined);
    const onNotice = vi.fn();
    const zones = normalizeGroupTimeZones({ ...PAYLOAD, organization: { ...PAYLOAD.organization, timeZone: "America/New_York", confirmed: false } });
    inEnglish(<GroupTimeZonesCard onNotice={onNotice} />, { zones, update });
    const form = screen.getByRole("heading", { name: "Confirm your organization's time zone" }).closest("form");
    const picker = within(form).getByLabelText("Time zone for Organization");
    fireEvent.change(picker, { target: { value: "Asia/Kolkata" } });
    fireEvent.click(within(form).getByRole("button", { name: "Confirm time zone" }));
    await waitFor(() => expect(update).toHaveBeenCalledWith({ timeZone: "Asia/Kolkata" }));
    expect(onNotice).toHaveBeenCalledWith("Time zone saved.");
  });

  it("offers only region names and defaults confirmation to the stored zone when the device reports UTC", async () => {
    const listedZones = vi.spyOn(Intl, "supportedValuesOf").mockReturnValue([
      "UTC", "Etc/GMT", "Etc/GMT+12", "Etc/GMT-14", "Etc/UTC", "SystemV/EST5",
      "America/Chicago", "America/Argentina/Buenos_Aires", "Asia/Calcutta",
    ]);
    const deviceZone = vi.spyOn(Intl.DateTimeFormat.prototype, "resolvedOptions")
      .mockReturnValue({ ...Intl.DateTimeFormat().resolvedOptions(), timeZone: "UTC" });
    try {
      const update = vi.fn().mockResolvedValue(undefined);
      const zones = normalizeGroupTimeZones({ ...PAYLOAD, organization: { ...PAYLOAD.organization, confirmed: false } });
      inEnglish(<GroupTimeZonesCard />, { zones, update });
      const form = screen.getByRole("heading", { name: "Confirm your organization's time zone" }).closest("form");
      const picker = within(form).getByLabelText("Time zone for Organization");
      expect([...picker.options].map((option) => option.value)).toEqual([
        "America/Argentina/Buenos_Aires", "America/Chicago", "Asia/Kolkata",
      ]);
      expect(picker.value).toBe("America/Chicago");
      expect(form).toHaveTextContent("Choose the zone your organization works in.");
      fireEvent.click(within(form).getByRole("button", { name: "Confirm time zone" }));
      await waitFor(() => expect(update).toHaveBeenCalledWith({ timeZone: "America/Chicago" }));
    } finally {
      listedZones.mockRestore();
      deviceZone.mockRestore();
    }
  });

  it("lets a campaign go back to the organization's zone and shows Save only after a change", async () => {
    const update = vi.fn().mockResolvedValue(undefined);
    inEnglish(<GroupTimeZonesCard />, { zones: normalizeGroupTimeZones(PAYLOAD), update });
    const fleet = document.querySelector('[data-zone-row="chapter:fleet"]');
    expect(within(fleet).queryByRole("button", { name: "Save" })).toBeNull();
    const picker = within(fleet).getByLabelText("Time zone for Fleet Maintenance");
    expect(picker.value).toBe("Pacific/Honolulu");
    fireEvent.change(picker, { target: { value: "" } });
    fireEvent.click(within(fleet).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(update).toHaveBeenCalledWith({ chapterId: "fleet", timeZone: null }));
    const garage = document.querySelector(`[data-zone-row="unit:${UNIT}"]`);
    expect(within(garage).getByRole("option", { name: "Same as the campaign (Pacific/Honolulu)" })).toBeTruthy();
  });

  it("shows a campaign the caller cannot manage without a control, and says who can", () => {
    inEnglish(<GroupTimeZonesCard />, { zones: normalizeGroupTimeZones(PAYLOAD), update: vi.fn() });
    const ops = document.querySelector('[data-zone-row="chapter:ops"]');
    expect(within(ops).queryByRole("combobox")).toBeNull();
    expect(ops.textContent).toContain("Same as the organization (America/Chicago)");
    expect(screen.getByText("Only an organization Admin or this campaign's managers can change this.")).toBeTruthy();
  });

  it("names the server's refusal of an unknown zone and keeps the choice", async () => {
    const update = vi.fn().mockRejectedValue(Object.assign(new Error("no"), { code: "22023" }));
    inEnglish(<GroupTimeZonesCard />, { zones: normalizeGroupTimeZones(PAYLOAD), update });
    const row = document.querySelector('[data-zone-row="organization"]');
    const picker = within(row).getByLabelText("Time zone for Organization");
    fireEvent.change(picker, { target: { value: "Europe/Berlin" } });
    fireEvent.click(within(row).getByRole("button", { name: "Save" }));
    expect(await within(row).findByRole("alert")).toHaveTextContent("The server does not know that time zone.");
    expect(picker.value).toBe("Europe/Berlin");
  });
});

describe("Local profile's old time zone field", () => {
  const profile = { officeAddress: null, phone: null, officeHours: null, employer: null, contractStartsOn: null, contractEndsOn: null, boardSchedule: null, timeZone: "America/Denver", units: [], canEdit: true };

  // #9507: nothing reads it, so it is gone whether or not the switch is held.
  it.each([["held", HELD_GROUP_TIME_ZONES], ["released", normalizeGroupTimeZones(PAYLOAD)]])(
    "is not shown while the switch is %s, its value saved back unchanged", async (_state, zones) => {
      const saveLocalProfile = vi.fn().mockResolvedValue(profile);
      const api = { loadLocalProfile: vi.fn().mockResolvedValue(profile), saveLocalProfile };
      inEnglish(<LocalProfileCard api={api} />, { zones, update: vi.fn() });
      await screen.findByText("Office address");
      expect(screen.queryByText("Time zone")).toBeNull();
      fireEvent.click(screen.getByRole("button", { name: "Save campaign profile" }));
      await waitFor(() => expect(saveLocalProfile).toHaveBeenCalledWith(expect.objectContaining({ timeZone: "America/Denver" })));
    },
  );
});

describe("group time zone strings", () => {
  it("has every key in English and Spanish, each non-empty", () => {
    const en = Object.keys(groupTimeZonesCatalogue.en).sort();
    expect(Object.keys(groupTimeZonesCatalogue.es).sort()).toEqual(en);
    for (const key of en) {
      expect(groupTimeZonesCatalogue.en[key].trim(), key).not.toBe("");
      expect(groupTimeZonesCatalogue.es[key].trim(), key).not.toBe("");
      expect(groupTimeZonesCatalogue.es[key], key).not.toBe(groupTimeZonesCatalogue.en[key]);
    }
  });
});
