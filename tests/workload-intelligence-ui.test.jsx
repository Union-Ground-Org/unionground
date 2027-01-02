import { readFileSync } from "node:fs";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { mutationFailureNotice } from "../src/App.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { setWorkloadReminderPreferences } from "../src/lib/memberApi.js";
import { t } from "../src/lib/i18n.js";
import { workloadReminderSaveFailureText } from "../src/lib/i18n/workloadReminderSave.js";
import { WorkloadView } from "../src/views/WorkloadView.jsx";
import { WORKLOAD_CATEGORY_KEYS } from "../src/lib/workloadCategories.js";
import { WorkspaceThemeContext } from "../src/lib/workspaceTheme.js";
import { GroupTimeZonesProvider, timeZoneChoices, zonePlaceLabel } from "../src/lib/groupTimeZones.js";

const workload = {
  entries: [{ id: "w1", receipt: "a3f81c92", counts: { priority: 7 }, dateLabel: "Aug 11" }],
  stats: {
    enoughData: true,
    period: "2026-Q2",
    submittersBand: "25-49",
    categories: [{ key: "priority", avg: 10, median: 9, p90: 18 }],
    tiles: {},
  },
  reminders: {
    available: true,
    enabled: false,
    cadence: "weekly",
    weekday: 1,
    localHour: 9,
    timezone: "America/New_York",
    nextDueAt: null,
    lastSentAt: null,
  },
};

const RELEASED_ZONES = { zones: { released: true, personTimeZone: "Asia/Tokyo", organization: { timeZone: "America/Chicago" }, chapters: [], units: [] } };

function renderView({ lang = "en", data = workload, onSaveReminder = vi.fn(), theme = "union-ground", groupTimeZones = null } = {}) {
  return render(
    <LanguageProvider lang={lang}>
      <WorkspaceThemeContext.Provider value={theme}>
        <GroupTimeZonesProvider value={groupTimeZones}>
          <WorkloadView data={{ workload: data }} onLogWork={vi.fn()} onSaveReminder={onSaveReminder} />
        </GroupTimeZonesProvider>
      </WorkspaceThemeContext.Provider>
    </LanguageProvider>,
  );
}

function appReminderSave({ client, lang, toast }) {
  const source = readFileSync("src/App.jsx", "utf8");
  const start = source.indexOf("  async function handleSaveWorkloadReminder(");
  const end = source.indexOf("\n  // TASKS MINT NO POINTS", start);
  const translate = (key, vars) => t(lang, key, vars);
  const mutate = async (_resources, write, _success, _queueable, _demoApply, _onRefreshFailed, failureNoticeKey) => {
    try { return await write(); }
    catch (error) { toast(mutationFailureNotice(translate, error, failureNoticeKey)); throw error; }
  };
  // eslint-disable-next-line no-new-func -- the test runs the real handler cut from the source
  const create = new Function("memberOperation", "mutate", "memberMutationResources", "setWorkloadReminderPreferences",
    "sessionDataClient", "tr", "lang", "workloadReminderSaveFailureText", `${source.slice(start, end)}\nreturn handleSaveWorkloadReminder;`);
  return create({ run: (work) => work() }, mutate, () => [], setWorkloadReminderPreferences, client, translate, lang, workloadReminderSaveFailureText);
}

describe.each(["en", "es"])("saving a workload reminder schedule in %s", (lang) => {
  const en = "We couldn’t confirm that the reminder schedule was saved. Reload and check the schedule before trying again.";
  const es = "No pudimos confirmar que se guardara la programación. Recarga y compruébala antes de volver a intentarlo.";
  it.each([
    [0, "", "Failed to fetch", en, es],
    [0, null, "Request interrupted", en, es],
    [429, "", "Too Many Requests", en, es],
    [503, "PGRST000", "Database unavailable", en, es],
    [403, "42501", "authentication required", "Verify your sign-in before saving the reminder schedule.", "Verifica tu inicio de sesión antes de guardar la programación de recordatorios."],
    [400, "22023", "invalid workload reminder schedule", "The schedule wasn’t saved. Check the frequency, day, time and time zone.", "No se guardó la programación. Revisa la frecuencia, el día, la hora y la zona horaria."],
    [400, "22023", "could not calculate workload reminder", "The next reminder time couldn’t be calculated. The schedule wasn’t saved.", "No se pudo calcular la hora del próximo recordatorio. No se guardó la programación."],
    [400, "22023", "other invalid input", en, es],
  ])("keeps the edited schedule and uses the same notice for HTTP %s", async (status, code, message, english, spanish) => {
    const rpc = code === null
      ? vi.fn().mockRejectedValue(new TypeError(message))
      : vi.fn().mockResolvedValue({ status, error: { code, message }, data: null });
    const toast = vi.fn();
    renderView({ lang, onSaveReminder: appReminderSave({ client: { rpc }, lang, toast }) });
    fireEvent.click(screen.getByRole("button", { name: t(lang, "workload.tab.reminders") }));
    const cadence = screen.getByLabelText(t(lang, "workload.remindersCadence"));
    fireEvent.change(cadence, { target: { value: "biweekly" } });
    fireEvent.click(screen.getByRole("button", { name: t(lang, "workload.remindersSave") }));
    const expected = lang === "es" ? spanish : english;
    expect(await screen.findByRole("alert")).toHaveTextContent(expected);
    expect(toast).toHaveBeenCalledExactlyOnceWith(expected);
    expect(cadence).toHaveValue("biweekly");
    expect(rpc).toHaveBeenCalledExactlyOnceWith("set_workload_reminder_preferences", expect.objectContaining({ p_cadence: "biweekly" }));
  });
});

describe("workload intelligence worker UI", () => {
  it.each(["en", "es"])("shows only the dated adjusted band without personal comparisons in %s", (lang) => {
    const adjusted = { comparable: false, submittersBand: "25-49", timeZone: "Europe/Berlin",
      startsAt: "2027-01-01T05:00Z", endsAt: "2027-03-31T22:00Z" };
    renderView({ lang, data: { ...workload, stats: { ...workload.stats, comparable: false, enoughData: false, adjusted } } });
    fireEvent.click(screen.getByRole("button", { name: t(lang, "workload.tab.stats") }));
    const label = screen.getByText(/25-49/).textContent;
    expect(label).toContain(lang === "es" ? "Período ajustado" : "Adjusted period");
    expect(label).toMatch(/6:00.*2027/);
    expect(screen.queryByText(t(lang, "workload.youVsChapter"))).toBeNull();
    expect(document.querySelector(".mwl-statsgrid")).toBeNull();
  });

  it("displays the latest submission once and omits unavailable figures in Fern", () => {
    const stats = {
      ...workload.stats,
      categories: [{ key: "priority", avg: 0 }, { key: "pending" }],
      tiles: { pctFullTime: 0 },
    };
    renderView({ theme: "union-ground", data: { ...workload, stats } });
    expect(screen.getByText("Last submitted").closest("dl")).toHaveClass("fern-workload-figure");
    expect(screen.getAllByText("Last submitted")).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: "Stats" }));
    expect(screen.queryByText("Last submitted")).toBeNull();
    expect(screen.getByText("0 / — / —")).toBeInTheDocument();
    expect(screen.getByText("0%")).toBeInTheDocument();
    expect(document.querySelectorAll(".mwl-tile")).toHaveLength(1);
    const [bar, ...rest] = document.querySelectorAll(".mwl-bar");
    expect(rest).toHaveLength(0);
    expect(bar.querySelector(".mwl-bar__fill")).toHaveStyle({ width: "0%" });
  });

  it("keeps the count band and figures out of Fern while collective stats are withheld", () => {
    renderView({ theme: "union-ground", data: { ...workload, stats: { ...workload.stats, enoughData: false } } });
    fireEvent.click(screen.getByRole("button", { name: "Stats" }));
    expect(screen.getByText(t("en", "workload.notEnough"))).toBeInTheDocument();
    expect(screen.queryByText(/25-49/)).toBeNull();
    expect(document.querySelector(".mwl-statsgrid")).toBeNull();
  });

  it("restores four tabs and labels average, median, and p90 without an exact count", () => {
    renderView();
    expect(screen.getByRole("button", { name: "Reminders" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Stats" }));
    expect(screen.getByText("Average · Median · 90th percentile")).toBeInTheDocument();
    expect(screen.getByText("10 / 9 / 18")).toBeInTheDocument();
    expect(screen.queryByText(/25 contributors/i)).toBeNull();
  });

  it("names the distribution figures with text a generic span cannot carry", () => {
    renderView();
    fireEvent.click(screen.getByRole("button", { name: "Stats" }));
    const value = document.querySelector(".mwl-bar__val");
    expect(value).not.toHaveAttribute("aria-label");
    expect(screen.getByText("10 / 9 / 18")).toHaveAttribute("aria-hidden", "true");
    expect(screen.getByText("Average 10, median 9, 90th percentile 18")).toBeInTheDocument();
  });

  it("leaves out a category the server withheld instead of drawing it as zero (#7180)", () => {
    renderView();
    fireEvent.click(screen.getByRole("button", { name: "Stats" }));
    expect(document.querySelectorAll(".mwl-bar")).toHaveLength(1);
    expect(screen.queryByText("0 / 0 / 0")).toBeNull();
  });

  it("compares a complete personal entry only with averages the server published (#7180)", () => {
    const counts = Object.fromEntries(WORKLOAD_CATEGORY_KEYS.map((key) => [key, 9]));
    renderView({ data: { ...workload, entries: [{ id: "w2", receipt: "b4e9a2d1", counts, dateLabel: "Aug 12" }] } });
    fireEvent.click(screen.getByRole("button", { name: "Stats" }));
    const rows = [...document.querySelectorAll(".mwl-cmprow")];
    expect(rows).toHaveLength(1);
    expect(rows[0]).toHaveTextContent("Priority");
    expect(rows[0]).toHaveTextContent("you 9 · campaign 10");
  });

  it("starts reminders off, saves a closed schedule, and reports the server next due time", async () => {
    const onSaveReminder = vi.fn().mockResolvedValue({
      ...workload.reminders,
      enabled: true,
      nextDueAt: "2026-08-17T13:00:00Z",
    });
    renderView({ onSaveReminder });
    fireEvent.click(screen.getByRole("button", { name: "Reminders" }));
    expect(screen.getByText("Reminders are off")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Enable workplace log reminders" }));
    fireEvent.change(screen.getByLabelText("Cadence"), { target: { value: "biweekly" } });
    fireEvent.click(screen.getByRole("button", { name: "Save reminder schedule" }));
    await waitFor(() => expect(onSaveReminder).toHaveBeenCalledWith({
      enabled: true,
      cadence: "biweekly",
      weekday: 1,
      localHour: 9,
      timezone: "America/New_York",
    }));
    expect(await screen.findByText("Schedule saved")).toBeInTheDocument();
    expect(screen.getByText(/Aug 17, 2026/)).toBeInTheDocument();
  });

  // UX-UG-DEVELOPER-AND-MACHINE-TEXT-SHOWN-TO-PEOPLE-20261122 (B-18): the
  // zone list read "America/Indiana/Indianapolis" and the hours "00:00 … 23:00".
  it("names reminder zones as places, hours as clock times, and the next reminder with its zone", () => {
    renderView({ groupTimeZones: RELEASED_ZONES, data: { ...workload, reminders: { ...workload.reminders, enabled: true, localHour: 17, timezone: "America/Chicago", nextDueAt: "2026-11-24T23:00:00Z" } } });
    fireEvent.click(screen.getByRole("button", { name: "Reminders" }));
    const zone = screen.getByLabelText("Time zone");
    expect(zone.selectedOptions[0].textContent).toBe(zonePlaceLabel("America/Chicago", "en"));
    expect(zone.selectedOptions[0].textContent).toMatch(/^Chicago — /u);
    expect([...zone.options].map((option) => option.textContent)).not.toContain("America/Chicago");
    // #9446 part 5: every zone in the world, not ten.
    expect([...zone.options].map((option) => option.value)).toEqual(timeZoneChoices());
    const hour = screen.getByLabelText("Local time");
    expect(hour.selectedOptions[0].textContent).toBe("5:00 PM");
    expect(hour.options[0].textContent).toBe("12:00 AM");
    expect(screen.getByText("Next reminder: Nov 24, 2026, 5:00 PM CST")).toBeInTheDocument();
  });

  it("writes the reminder zones and hours in Spanish", () => {
    renderView({ lang: "es", groupTimeZones: RELEASED_ZONES, data: { ...workload, reminders: { ...workload.reminders, localHour: 17, timezone: "America/Chicago" } } });
    fireEvent.click(screen.getByRole("button", { name: "Recordatorios" }));
    const selects = [...document.querySelectorAll(".mwl-reminder__grid select")];
    const zone = selects.find((node) => node.value === "America/Chicago");
    const hour = selects.find((node) => node.value === "17");
    expect(zone.selectedOptions[0].textContent).toBe(zonePlaceLabel("America/Chicago", "es"));
    expect(zone.selectedOptions[0].textContent).not.toBe(zonePlaceLabel("America/Chicago", "en"));
    expect(hour.selectedOptions[0].textContent).toBe("5:00 p. m.");
  });

  // #9446 part 5: a reminder with no zone saved is on the person's own zone
  // (their group's), and a saved zone the list lacks stays selectable.
  it("puts a reminder with no zone on the person's own zone and keeps a saved zone", async () => {
    const onSaveReminder = vi.fn().mockResolvedValue({});
    const { unmount } = render(
      <GroupTimeZonesProvider value={RELEASED_ZONES}>
        <LanguageProvider lang="en">
          <WorkloadView data={{ workload: { ...workload, reminders: { ...workload.reminders, timezone: null } } }} onSaveReminder={onSaveReminder} />
        </LanguageProvider>
      </GroupTimeZonesProvider>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Reminders" }));
    expect(screen.getByLabelText("Time zone")).toHaveValue("Asia/Tokyo");
    fireEvent.click(screen.getByRole("button", { name: "Save reminder schedule" }));
    await waitFor(() => expect(onSaveReminder).toHaveBeenCalledWith(expect.objectContaining({ timezone: "Asia/Tokyo" })));
    unmount();

    renderView({ groupTimeZones: RELEASED_ZONES, data: { ...workload, reminders: { ...workload.reminders, timezone: "America/Indianapolis" } } });
    fireEvent.click(screen.getByRole("button", { name: "Reminders" }));
    const zone = screen.getByLabelText("Time zone");
    expect(zone).toHaveValue("America/Indianapolis");
    expect(zone.options[0]).toHaveValue("America/Indianapolis");
  });

  // Ledger 1146: while group clocks are held, a zone saved while they
  // were released stays shown and selected, and a save keeps it.
  it("keeps a saved zone that is not on the held list selected", async () => {
    const onSaveReminder = vi.fn().mockResolvedValue({ ok: true });
    renderView({ onSaveReminder, groupTimeZones: { zones: { released: false } }, data: { ...workload, reminders: { ...workload.reminders, timezone: "Asia/Kolkata" } } });
    fireEvent.click(screen.getByRole("button", { name: "Reminders" }));
    const zone = screen.getByLabelText("Time zone");
    expect(zone).toHaveValue("Asia/Kolkata");
    expect(zone.selectedOptions[0].textContent).toBe(zonePlaceLabel("Asia/Kolkata", "en"));
    fireEvent.click(screen.getByRole("button", { name: "Save reminder schedule" }));
    await waitFor(() => expect(onSaveReminder).toHaveBeenCalledWith(expect.objectContaining({ timezone: "Asia/Kolkata" })));
  });

  // Ledger 1158: picking another zone while held keeps the saved off-list zone
  // listed, so it can be picked back.
  it("keeps a saved off-list zone listed after another zone is picked while held", async () => {
    const onSaveReminder = vi.fn().mockResolvedValue({ ok: true });
    renderView({ onSaveReminder, groupTimeZones: { zones: { released: false } }, data: { ...workload, reminders: { ...workload.reminders, timezone: "Asia/Kolkata" } } });
    fireEvent.click(screen.getByRole("button", { name: "Reminders" }));
    const zone = screen.getByLabelText("Time zone");
    fireEvent.change(zone, { target: { value: "America/Chicago" } });
    expect(zone).toHaveValue("America/Chicago");
    expect([...zone.options].map((option) => option.value)).toContain("Asia/Kolkata");
    fireEvent.change(zone, { target: { value: "Asia/Kolkata" } });
    expect(zone).toHaveValue("Asia/Kolkata");
    fireEvent.click(screen.getByRole("button", { name: "Save reminder schedule" }));
    await waitFor(() => expect(onSaveReminder).toHaveBeenCalledWith(expect.objectContaining({ timezone: "Asia/Kolkata" })));
  });

  // Ledger 1161: a reminder saved with the typed zone left blank is sent on
  // the person's own zone, and that zone (not the blank) is what is kept on
  // the held list afterwards.
  it("remembers the zone sent when a blank zone was typed", async () => {
    const enumerate = vi.spyOn(Intl, "supportedValuesOf").mockReturnValue([]);
    try {
      const onSaveReminder = vi.fn().mockResolvedValue({});
      const view = renderView({ onSaveReminder, groupTimeZones: RELEASED_ZONES, data: { ...workload, reminders: { ...workload.reminders, timezone: "America/Chicago" } } });
      fireEvent.click(screen.getByRole("button", { name: "Reminders" }));
      fireEvent.change(screen.getByLabelText("Time zone"), { target: { value: " " } });
      fireEvent.click(screen.getByRole("button", { name: "Save reminder schedule" }));
      await waitFor(() => expect(onSaveReminder).toHaveBeenCalledWith(expect.objectContaining({ timezone: "Asia/Tokyo" })));
      await screen.findByText("Schedule saved");
      view.rerender(
        <LanguageProvider lang="en">
          <WorkspaceThemeContext.Provider value="union-ground">
            <GroupTimeZonesProvider value={{ zones: { released: false } }}>
              <WorkloadView data={{ workload: { ...workload, reminders: { ...workload.reminders, timezone: "America/Chicago" } } }} onLogWork={vi.fn()} onSaveReminder={onSaveReminder} />
            </GroupTimeZonesProvider>
          </WorkspaceThemeContext.Provider>
        </LanguageProvider>,
      );
      expect([...screen.getByLabelText("Time zone").options].map((option) => option.value)).toContain("Asia/Tokyo");
    } finally {
      enumerate.mockRestore();
    }
  });

  it("owns an explicit read-error state and bilingual controls", () => {
    renderView({ lang: "es", data: { ...workload, reminders: { available: false, reason: "read_error" } } });
    fireEvent.click(screen.getByRole("button", { name: "Recordatorios" }));
    expect(screen.getByText("No se pudo cargar la programación de recordatorios.")).toBeInTheDocument();
  });

  it.each([null, "not-a-date"])("renders a placeholder when nextDueAt is %s", (nextDueAt) => {
    const { unmount } = renderView({
      data: {
        ...workload,
        reminders: { ...workload.reminders, enabled: true, nextDueAt },
      },
    });
    fireEvent.click(screen.getByRole("button", { name: "Reminders" }));
    expect(screen.getByText("Next reminder time is not available yet")).toBeInTheDocument();
    unmount();
  });

  it("starts the History CSV with a UTF-8 byte order mark so Excel keeps accented notes readable", async () => {
    const entry = { id: "w2", receipt: "b7c40e15", counts: { ...Object.fromEntries(WORKLOAD_CATEGORY_KEYS.map(key => [key, 0])), priority: 3 }, dateLabel: "Aug 12", note: "Revisión de citación" };
    renderView({ data: { ...workload, entries: [entry] } });
    fireEvent.click(screen.getByRole("button", { name: "History" }));
    let blob = null;
    const url = { createObjectURL: vi.fn((value) => { blob = value; return "blob:workload-log"; }), revokeObjectURL: vi.fn() };
    vi.stubGlobal("URL", Object.assign(Object.create(URL), url));
    try {
      fireEvent.click(screen.getByRole("button", { name: "Download CSV" }));
    } finally { vi.unstubAllGlobals(); }
    expect(url.createObjectURL).toHaveBeenCalledOnce();
    const bytes = new Uint8Array(await blob.arrayBuffer());
    expect([bytes[0], bytes[1], bytes[2]]).toEqual([0xef, 0xbb, 0xbf]);
    // The mark is the only addition: the payload after it is the same file.
    // Decode the remaining bytes directly — Blob.text() swallows the mark.
    const lines = new TextDecoder().decode(bytes.subarray(3)).split("\r\n");
    expect(lines[0]).toBe("date,receipt,priority,pending,unread_docs,todos,referrals,ce_activities,assistance_requests,aged_cases,meta,note,worked_on,hours_worked");
    expect(lines[1]).toBe("Aug 12,b7c40e15,3,0,0,0,0,0,0,0,,Revisión de citación,,");
    expect(lines).toHaveLength(2);
  });

  it.each([
    ["Cadence", "biweekly"],
    ["Day", "3"],
    ["Local time", "17"],
    ["Time zone", "America/Chicago"],
  ])("retires the saved status when %s is edited after a save", async (label, value) => {
    const onSaveReminder = vi.fn().mockResolvedValue({ ...workload.reminders, enabled: true });
    const { unmount } = renderView({ onSaveReminder });
    fireEvent.click(screen.getByRole("button", { name: "Reminders" }));
    fireEvent.click(screen.getByRole("button", { name: "Save reminder schedule" }));
    expect(await screen.findByText("Schedule saved")).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText(label), { target: { value } });

    expect(screen.queryByText("Schedule saved")).toBeNull();
    unmount();
  });

  it("retires the save-failure alert when the schedule is edited again", async () => {
    const onSaveReminder = vi.fn().mockRejectedValue(new Error("offline"));
    renderView({ onSaveReminder });
    fireEvent.click(screen.getByRole("button", { name: "Reminders" }));
    fireEvent.click(screen.getByRole("button", { name: "Save reminder schedule" }));
    expect(await screen.findByRole("alert")).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("Cadence"), { target: { value: "monthly" } });

    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("surfaces an unconfirmed save without claiming success", async () => {
    const onSaveReminder = vi.fn().mockRejectedValue(new Error("offline"));
    renderView({ onSaveReminder });
    fireEvent.click(screen.getByRole("button", { name: "Reminders" }));
    fireEvent.click(screen.getByRole("button", { name: "Save reminder schedule" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("We couldn’t confirm that the reminder schedule was saved.");
    expect(screen.queryByText("Schedule saved")).toBeNull();
  });

  // UX-UG-WORKLOAD-STATS-TILES-LOCALE-NUMBER-FORMAT-20260920. The tiles used
  // to interpolate their number into an English "%"/"h" literal. A fractional
  // avgOtHours is the value that tells the two locales apart — get_workload_stats
  // rounds it to one decimal — so the case is driven by 1.5, and the whole-ten
  // percentages are pinned so this repair does not move them either way.
  describe.each([
    { lang: "en", statsTab: "Stats", overtime: "1.5h" },
    { lang: "es", statsTab: "Estadísticas", overtime: "1,5 h" },
  ])("Stats summary tiles in $lang", ({ lang, statsTab, overtime }) => {
    const data = {
      ...workload,
      stats: { ...workload.stats, tiles: { pctFullTime: 60, pctPartTime: 40, avgOtHours: 1.5 } },
    };

    it("formats the overtime average for the locale and keeps the percentages put", () => {
      renderView({ lang, data });
      fireEvent.click(screen.getByRole("button", { name: statsTab }));
      expect(screen.getByText(overtime)).toBeInTheDocument();
      expect(screen.getByText("60%")).toBeInTheDocument();
      expect(screen.getByText("40%")).toBeInTheDocument();
    });
  });
});
