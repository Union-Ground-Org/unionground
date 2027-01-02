import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { catalogue, t } from "../src/lib/i18n.js";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { IDENTITY_WORKSPACE_THEME, WorkspaceThemeContext } from "../src/lib/workspaceTheme.js";
import { NumbersView } from "../src/views/NumbersView.jsx";
import { WORKLOAD_CATEGORY_KEYS } from "../src/lib/workloadCategories.js";
import { WorkloadView } from "../src/views/WorkloadView.jsx";
import { defaultWorkloadDefinition } from "../src/lib/workloadConfiguration.js";
const DATA = {
  member: { initials: "DF" },
  metrics: {
    casesHandled: 4,
    tasksDone: 3,
    openCases: 1,
    resolvedCases: 3,
    caseTypes: [{ label: "Discipline", value: 2 }, { label: "Pay", value: 1 }],
    weeks: [0, 0, 1, 0, 1, 0, 0, 0, 1, 0, 0, 1],
  },
};

function renderNumbers() {
  render(<LanguageProvider lang="en"><NumbersView data={DATA} /></LanguageProvider>);
}

function renderEditable(props = {}) {
  const data = { ...DATA, reportPreferences: { order: ["actions", "cases"], hidden: [], custom: [] } };
  render(<LanguageProvider lang="en"><NumbersView data={data} {...props} /></LanguageProvider>);
}

const EMPTY_WEEK = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]
  .map((label) => ({ label, active: false }));
const FIRST_DAY = {
  member: { id: "new-member" },
  metrics: { tasksDone: 0, openCases: 0, resolvedCases: 0, casesHandled: 0, caseTypes: [] },
  rewards: { weekStreak: 0, totalPoints: 0, actionsYtd: 0 },
  weekly: { done: 0, goal: 5 },
  weekDays: EMPTY_WEEK,
  rights: { lessonRecords: [{ label: "PIP / Accuracy Notice", steps: ["Read"], completedSteps: [] }] },
};

const receiptText = (code) => new RegExp(`^(?:Receipt|Recibo) #${code}$`, "u");

describe("numbers view", () => {
  it.each([
    ["en", false, "Participation report card", "Your participation report card could not be loaded.", "Try again"],
    ["es", true, "Reporte de participación", "No se pudo cargar tu reporte de participación.", "Intentar de nuevo"],
  ])("retries a failed report without calling it empty (%s)", async (lang, alt, title, error, retry) => {
    let finish;
    const onRetryReport = vi.fn(() => new Promise((resolve) => { finish = resolve; }));
    const view = (unavailable, reportCard = null) => <LanguageProvider lang={lang}><NumbersView alt={alt} data={{ ...FIRST_DAY, reportCardUnavailable: unavailable, reportCard }} onRetryReport={onRetryReport} /></LanguageProvider>;
    const { rerender } = render(view(true));
    const report = within(screen.getByRole("region", { name: title }));
    expect(report.getByRole("alert")).toHaveTextContent(error);
    expect(report.queryByText(/(?:Your report card appears|Tu reporte aparecerá)/u)).toBeNull();
    const button = report.getByRole("button", { name: retry });
    fireEvent.click(button);
    expect(onRetryReport).toHaveBeenCalledTimes(1);
    expect(button).toBeDisabled();
    await act(async () => { finish(); });
    expect(button).toBeEnabled();
    expect(report.getByRole("alert")).toBeVisible();
    onRetryReport.mockRejectedValueOnce(new Error("still unavailable"));
    await act(async () => { fireEvent.click(button); });
    expect(onRetryReport).toHaveBeenCalledTimes(2);
    expect(button).toBeEnabled();
    expect(report.getByRole("alert")).toBeVisible();
    rerender(view(false, { overall: 70, participation: 60 }));
    expect(report.queryByRole("alert")).toBeNull();
    expect(report.getByText("70")).toBeVisible();
    rerender(view(false));
    expect(report.getByText(/(?:Your report card appears|Tu reporte aparecerá)/u)).toBeVisible();
  });

  it.each([false, true])("uses the six ordered chart series and one workload colour (alt=%s)", (alt) => {
    const data = { ...DATA, metrics: { ...DATA.metrics, caseTypes: ["A", "B", "C", "D", "E", "F"].map((label) => ({ label, value: 2 })) }, workload: { entries: [{ counts: workloadCounts(1), dateLabel: "One" }, { counts: workloadCounts(2), dateLabel: "Two" }] } };
    render(<LanguageProvider lang="en"><NumbersView alt={alt} data={data} /></LanguageProvider>);
    const cases = screen.getByText("My issues", { exact: true }).closest("article");
    const bars = [...cases.querySelectorAll(alt ? ".ug-ta-hbar-track i" : ".reports-row__track > span")];
    expect(bars.map((bar) => bar.style.background)).toEqual([1, 2, 3].map((n) => `var(--chart-series-${n})`).concat([4, 5, 6].map((n) => `var(--sg-theme-chart-${n})`)));
    const workload = screen.getByText("Logged workplace conditions").closest("article");
    const marks = [...workload.querySelectorAll(alt ? "rect.arrive-y" : ".reports-spark > span")];
    expect(marks).toHaveLength(2);
    expect(marks.map((bar) => alt ? bar.getAttribute("fill") : bar.style.background)).toEqual(["var(--chart-series-1)", "var(--chart-series-1)"]);
  });

  it.each([false, true])("shows loaded report figures and leaves out missing values in Fern (alt=%s)", (alt) => {
    const { container } = render(
      <LanguageProvider lang="es">
        <WorkspaceThemeContext.Provider value={IDENTITY_WORKSPACE_THEME}>
          <NumbersView alt={alt} data={{ member: {}, metrics: { openCases: 0, tasksDone: 7 } }} />
        </WorkspaceThemeContext.Provider>
      </LanguageProvider>,
    );
    expect([...container.querySelectorAll(".fern-numbers-figures dt")].map((label) => [
      label.textContent, label.nextElementSibling.textContent,
    ])).toEqual([["Asuntos abiertos", "0"], ["Acciones realizadas", "7"]]);
  });

  it.each([
    ["en", false, 6, "Learning progress", "This card lists up to 5 guides. The percentage is based on steps across all guides in this report."],
    ["es", true, 6, "Progreso de aprendizaje", "Esta tarjeta muestra hasta 5 guías. El porcentaje se calcula con los pasos de todas las guías de este informe."],
    ["en", true, 1, "Learning progress", "This card lists up to 5 guides. The percentage is based on steps across all guides in this report."],
    ["es", false, 1, "Progreso de aprendizaje", "Esta tarjeta muestra hasta 5 guías. El porcentaje se calcula con los pasos de todas las guías de este informe."],
  ])("explains the guide preview limit and preserves the full learning percentage (%s, alt=%s, %i guides)", (lang, alt, count, title, note) => {
    const lessonRecords = Array.from({ length: count }, (_, index) => ({
      label: `Guide ${index + 1}`,
      steps: ["Read"],
      completedSteps: index === count - 1 ? ["Read"] : [],
    }));
    render(<LanguageProvider lang={lang}><NumbersView alt={alt} data={{ ...DATA, rights: { lessonRecords } }} /></LanguageProvider>);
    const card = within(screen.getByText(title, { exact: true }).closest("article"));
    const disclosure = card.getByRole("status");
    expect(disclosure).toHaveTextContent(note);
    expect(card.getByText(count === 6 ? "17%" : "100%")).toBeVisible();
    const guideRows = card.getAllByText(/^Guide \d+$/).filter((row) => !row.closest("[hidden]"));
    expect(guideRows.map((row) => row.textContent)).toEqual(count === 6
      ? ["Guide 1", "Guide 2", "Guide 3", "Guide 4", "Guide 5"] : ["Guide 1"]);
    expect(disclosure.compareDocumentPosition(guideRows[0]) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it.each([
    { lang: "en", alt: false, exportLabel: "Export reports", empty: "There are no reports to export yet." },
    { lang: "es", alt: true, exportLabel: "Exportar informes", empty: "Todavía no hay informes para exportar." },
  ])("explains why there is no export for a new member ($lang, alternate shell: $alt)", ({ lang, alt, exportLabel, empty }) => {
    render(<LanguageProvider lang={lang}><NumbersView alt={alt} data={FIRST_DAY} /></LanguageProvider>);
    expect(screen.queryByRole("button", { name: exportLabel })).not.toBeInTheDocument();
    expect(screen.getByText(empty)).toBeVisible();
  });

  it("shows a new member when the participation report begins", () => {
    render(<LanguageProvider lang="en"><NumbersView data={FIRST_DAY} /></LanguageProvider>);
    expect(screen.getByText("Your report card appears after your first recorded activity, such as voting or signing up for a campaign event.")).toBeVisible();
  });

  it("shows seven empty tracks for a week without activity and fills only an active day", () => {
    const show = (weekDays) => <LanguageProvider lang="en"><NumbersView data={{ ...FIRST_DAY, weekDays }} /></LanguageProvider>;
    const { rerender } = render(show(EMPTY_WEEK));
    const tracks = screen.getAllByTitle(/ · —$/u);
    expect(tracks).toHaveLength(7);
    expect(tracks.every((track) => track.style.background === "none" && track.style.boxShadow.includes("--border"))).toBe(true);

    rerender(show(EMPTY_WEEK.map((day) => ({ ...day, active: day.label === "Mon" }))));
    expect(screen.getByTitle("Mon · ✓").style.background).toBe("var(--gold)");
    expect(screen.getByTitle("Tue · —").style.background).toBe("none");
  });

  it.each([1, 2])("localizes the Spanish case breakdown and %s open cases", (openCases) => {
    const types = ["Discipline", "Scheduling", "Telework", "Safety", "Pay", "Other", "Tamarack custom"];
    render(<LanguageProvider lang="es"><NumbersView data={{ ...DATA, metrics: { ...DATA.metrics, openCases, caseTypes: types.map(label => ({ label, value: 1 })) } }} /></LanguageProvider>);
    expect(screen.getByText(`${openCases} ${openCases === 1 ? "abierto" : "abiertos"}`)).toBeInTheDocument();
    ["Disciplina", "Horarios", "Teletrabajo", "Seguridad", "Salario", "Otro", "Tamarack custom"].forEach(label => expect(screen.getByText(label)).toBeInTheDocument());
  });

  it.each([
    ["en", false, "Logged workplace conditions", "36.5"],
    ["es", false, "Condiciones registradas en el centro de trabajo", "36,5"],
    ["es", true, "Condiciones registradas en el centro de trabajo", "36,5"],
  ])("shows the workload average in %s (alt=%s)", (lang, alt, title, average) => {
    const entries = [36, 37].map((count, index) => ({
      id: `workload-${index}`,
      counts: { ...workloadCounts(0), [WORKLOAD_CATEGORY_KEYS[0]]: count },
    }));
    render(<LanguageProvider lang={lang}><NumbersView alt={alt} data={{ workload: { entries } }} /></LanguageProvider>);
    const card = screen.getByText(title, { exact: true }).closest("article");
    expect(within(card).getByText(average)).toBeVisible();
  });

  it.each([
    ["en", false, "Participation report card", "History", "Sun, Nov 22",
      "Days since your last recorded participation", "Workload submissions are counted separately."],
    ["es", true, "Reporte de participación", "Historial", "dom, 22 nov",
      "Días desde tu última participación registrada", "Tus registros de carga se cuentan por separado."],
  ])("distinguishes report-card participation recency from the latest workload submission (%s)", (lang, alt, title, history, dateLabel, signalLabel, note) => {
    const data = {
      ...FIRST_DAY,
      reportCard: {
        overall: 70,
        participation: 60,
        profileReadiness: 100,
        followThrough: 50,
        signals: [
          { label: "Protected activities (180 days)", value: 6 },
          { label: "Days since last activity", value: 13 },
        ],
      },
      workload: { entries: [{
        id: "newest-workload",
        createdAt: "2026-11-22T17:00:00Z",
        dateLabel,
        receipt: "latest-workload",
        counts: workloadCounts(1),
      }] },
    };
    render(<LanguageProvider lang={lang}>
      <NumbersView alt={alt} data={data} />
      <WorkloadView data={data} />
    </LanguageProvider>);

    fireEvent.click(screen.getByRole("button", { name: history, exact: true }));
    expect(screen.getByText(receiptText("latest-workload")).closest("article")).toHaveTextContent(dateLabel);
    const report = within(screen.getByRole("region", { name: title }));
    expect(report.getByText(signalLabel + ":")).toHaveTextContent("13");
    expect(report.getByText(lang === "es" ? "Actividades protegidas (180 días):" : "Protected activities (180 days):")).toHaveTextContent("6");
    expect(report.getByText((text) => text.includes(note))).toBeVisible();
  });

  it("excludes unknown original measurements from workload totals, counts, series and exports", () => {
    const onExport = vi.fn();
    const entries = [{ counts: workloadCounts(null), dateLabel: 'Unknown' }, { counts: { ...workloadCounts(7), custom: 900 }, dateLabel: 'Measured' }];
    render(<LanguageProvider lang="en"><NumbersView data={{ workload: { entries } }} onExport={onExport} /></LanguageProvider>);
    const card = screen.getByText('Logged workplace conditions').closest('.reports-card');
    expect(card.querySelector('.reports-card__big strong')).toHaveTextContent('56');
    expect(card.querySelectorAll('.reports-spark > *')).toHaveLength(1);
    expect(card.textContent).toContain('1 log');
    fireEvent.click(screen.getByRole('button', { name: 'Export reports' }));
    expect(onExport).toHaveBeenCalledWith([expect.objectContaining({ key: 'hours', value: '56' })]);
  });

  it.each([
    ["en", false, "Logged workplace conditions", "History", "1 log",
      "This report uses 1 of the 2 submissions shown in Workload history. It needs a count for every standard workload field.",
      "Latest submission in Workload history"],
    ["es", true, "Condiciones registradas en el centro de trabajo", "Historial", "1 registro",
      "Este informe usa 1 de los 2 registros que aparecen en tu historial de carga de trabajo. Necesita un recuento para cada campo estándar de carga de trabajo.",
      "Último registro en el historial de carga de trabajo"],
  ])("explains why the latest Workload history date may be newer than the chart in %s", (lang, alt, title, history, measured, scope, latestLabel) => {
    const entries = [{
      id: "newer-configured", receipt: "newer-configured", counts: workloadCounts(null),
      configurationSnapshot: { version: 1, definition: defaultWorkloadDefinition() },
      values: { pending: 4 }, status: "logged",
      createdAt: "2026-11-24T06:30:00Z", timeZone: "America/Los_Angeles", dateLabel: "Nov 24 in another zone",
    }, {
      id: "older-measured", receipt: "older-measured", counts: workloadCounts(7),
      createdAt: "2026-11-22T17:00:00Z", timeZone: "America/Los_Angeles",
    }];
    const data = { workload: { entries } };
    render(<LanguageProvider lang={lang}>
      <NumbersView alt={alt} data={data} />
      <WorkloadView data={data} />
    </LanguageProvider>);
    fireEvent.click(screen.getByRole("button", { name: history, exact: true }));
    const localDay = new Intl.DateTimeFormat(lang, { weekday: "short", month: "short", day: "numeric", year: "numeric", timeZone: "UTC" })
      .format(new Date("2026-11-23T12:00:00Z"));
    expect(screen.getByText(receiptText("newer-configured")).closest("article")).toHaveTextContent(localDay);
    expect(screen.getByText(receiptText("older-measured"))).toBeVisible();
    const report = within(screen.getByText(title).closest("article"));
    expect(report.getByText(scope + " " + latestLabel + ": " + localDay + ".")).toBeVisible();
    expect(report.getByText(measured)).toBeVisible();
  });

  it("keeps the submission scope on a custom workload chart when the latest log is already charted", () => {
    const entries = [
      { counts: workloadCounts(7), createdAt: "2026-11-24T17:00:00Z", timeZone: "America/Los_Angeles" },
      { counts: workloadCounts(null), createdAt: "2026-11-22T17:00:00Z", timeZone: "America/Los_Angeles" },
    ];
    const custom = [{ id: "custom-workload", metric: "hours", kind: "spark", range: "recent" }];
    const data = { workload: { entries }, reportPreferences: { order: [], hidden: [], custom } };
    render(<LanguageProvider lang="en"><NumbersView data={data} /></LanguageProvider>);
    const customCard = screen.getByText("Custom chart for My reports. It does not appear in Pulse.").closest("article");
    const scope = "This report uses 1 of the 2 submissions shown in Workload history. It needs a count for every standard workload field.";
    expect(within(customCard).getByText(scope)).toBeVisible();
    expect(screen.getAllByText(scope)).toHaveLength(2);
    expect(screen.queryByText(/Latest submission in Workload history/)).not.toBeInTheDocument();
  });
  const workloadCounts = value => Object.fromEntries(WORKLOAD_CATEGORY_KEYS.map(key => [key, value]));
  it.each([null, undefined, '7', NaN, Infinity])("omits workload reports without complete finite counts (%s)", value => {
    render(<LanguageProvider lang="en"><NumbersView data={{ workload: { entries: [{ counts: { ...workloadCounts(7), priority: value } }] } }} /></LanguageProvider>);
    expect(screen.queryByText('Logged workplace conditions')).toBeNull();
  });

  it.each([
    ["en", false, "History", "Logged workplace conditions",
      "The workload chart needs a count for every standard workload field. You can see your entries in Workload history."],
    ["es", true, "Historial", "Condiciones registradas en el centro de trabajo",
      "La gráfica de carga de trabajo necesita un recuento para cada campo estándar. Puedes ver tus registros en el historial de carga de trabajo."],
  ])("explains why an existing Workload history entry does not appear in a chart (%s)", (lang, alt, historyTab, title, note) => {
    const entries = [{
      id: "configured-only", receipt: "configured-only", counts: workloadCounts(null),
      createdAt: "2026-11-24T17:00:00Z", configurationSnapshot: { version: 1, definition: defaultWorkloadDefinition() },
      values: { priority: 4 }, status: "logged",
    }];
    const data = { ...FIRST_DAY, workload: { entries }, reportPreferences: { hidden: [] } };
    const { rerender } = render(<LanguageProvider lang={lang}>
      <NumbersView data={data} alt={alt} />
      <WorkloadView data={data} />
    </LanguageProvider>);

    fireEvent.click(screen.getByRole("button", { name: historyTab, exact: true }));
    expect(screen.getByText(receiptText("configured-only"))).toBeVisible();
    expect(screen.queryByText(title)).not.toBeInTheDocument();
    expect(screen.getByText(note).closest('[role="status"]')).toBeVisible();

    rerender(<LanguageProvider lang={lang}>
      <NumbersView data={{ ...data, reportPreferences: { hidden: ["hours"] } }} alt={alt} />
      <WorkloadView data={data} />
    </LanguageProvider>);
    expect(screen.queryByText(note)).not.toBeInTheDocument();
  });

  const weeklyLogs = count => Array.from({ length: count }, (_, index) => ({
    counts: workloadCounts(index + 1),
    createdAt: new Date(Date.UTC(2026, 10, 22, 17) - index * 7 * 86_400_000).toISOString(),
  }));

  it.each([
    ["en", false, "History", /^13 submissions /u, "13 logs",
      "The chart shows the 8 most recent logs included in the average."],
    ["es", true, "Historial", /^13 envíos /u, "13 registros",
      "La gráfica muestra los 8 registros más recientes incluidos en el promedio."],
  ])("explains the shorter workload chart while History and the average use all logs (%s)", (lang, alt, historyTab, historyCount, reportCount, note) => {
    const entries = weeklyLogs(13).map((entry, index) => ({ ...entry, id: `log-${index}`, receipt: `log-${index}` }));
    const custom = [
      { id: "workload-chart", metric: "hours", kind: "spark", range: "recent" },
      { id: "workload-stat", metric: "hours", kind: "stat", range: "recent" },
    ];
    const data = { workload: { entries }, reportPreferences: { custom } };
    render(<LanguageProvider lang={lang}>
      <NumbersView data={data} alt={alt} />
      <WorkloadView data={data} />
    </LanguageProvider>);

    fireEvent.click(screen.getByRole("button", { name: historyTab, exact: true }));
    expect(screen.getByText(historyCount)).toBeVisible();
    const reports = screen.getAllByText(reportCount).map((label) => label.closest("article"));
    expect(reports).toHaveLength(3);
    reports.forEach((report) => expect(within(report).getByText("56", { selector: alt ? "b" : "strong" })).toBeVisible());
    expect(screen.getAllByText(note)).toHaveLength(2);
  });

  it("keeps a complete zero-count measurement", () => {
    const onExport = vi.fn();
    render(<LanguageProvider lang="en"><NumbersView onExport={onExport} data={{ workload: { entries: [{ counts: workloadCounts(0), dateLabel: 'Measured zero' }] } }} /></LanguageProvider>);
    expect(screen.getByText('Logged workplace conditions').closest('.reports-card').querySelector('.reports-card__big strong')).toHaveTextContent('0');
    fireEvent.click(screen.getByRole("button", { name: "Export reports" }));
    expect(onExport).toHaveBeenCalledExactlyOnceWith([expect.objectContaining({ key: "hours", value: "0" })]);
  });
  it("renders the real metrics from the member's own counts", () => {
    renderNumbers();
    expect(screen.getByRole("heading", { name: "My reports" })).toBeInTheDocument();
    // The cases card: open/resolved/handled figures straight from metrics,
    // with the by-type breakdown bars valued at the real counts.
    expect(screen.getByText("My issues")).toBeInTheDocument();
    expect(screen.getByText("1 open")).toBeInTheDocument();
    expect(screen.getByText("3 resolved")).toBeInTheDocument();
    expect(screen.getByText("4 handled all time")).toBeInTheDocument();
    const discipline = screen.getByText("Discipline").closest(".reports-row");
    expect(discipline.querySelector(".reports-row__val").textContent).toBe("2");
    // The actions card: tasksDone under the honest 7-day tag — this payload
    // carries no YTD figure, so none may be shown.
    const actions = screen.getByText("Actions completed").closest(".reports-card");
    expect(actions.querySelector(".reports-card__big strong").textContent).toBe("3");
    expect(actions.textContent).toContain("7 days");
  });

  it.each([
    ["recent", { tasksDone: 3 }, "3", "7 days", "From your activity log"],
    ["recent", {}, "12", "YTD", "From your points history"],
    ["ytd", { tasksDone: 3 }, "12", "YTD", "From your points history"],
  ])("labels the actual source on a saved actions chart (%s, %j)", (range, metrics, count, window, source) => {
    const data = {
      ...DATA,
      metrics,
      rewards: { totalPoints: 80, tierNumber: 1, actionsYtd: 12 },
      reportPreferences: { order: [], hidden: [], custom: [{ id: "action-scope", metric: "actions", kind: "stat", range }] },
    };
    render(<LanguageProvider lang="en"><NumbersView data={data} /></LanguageProvider>);
    const custom = screen.getByText(/Custom chart for My reports/).closest("article");
    expect(within(custom).getByText(count)).toBeVisible();
    expect(custom).toHaveTextContent(window);
    expect(within(custom).getByText(source)).toBeVisible();
  });

  it("uses a real button for each report-card drill-in", () => {
    renderNumbers();
    const actions = screen.getByText("Actions completed").closest(".reports-card");

    expect(actions).not.toHaveAttribute("role");
    fireEvent.click(screen.getByRole("button", { name: "Actions completed" }));
    expect(screen.getByRole("button", { name: /All reports/ })).toBeInTheDocument();
  });

  // The removed chart was six bars drawn from the literal array [0,0,1,1,1,1],
  // scaled by the bar's own index, under a "Cases handled by month" label and
  // inches away from real counts. The rebuilt reports grid keeps the same
  // guarantee structurally: a card only materializes when its backing data
  // exists, and a spark series only renders from a real per-period series.
  // This payload backs exactly two cards and carries no series at all.
  it("renders no fabricated data series against the reports grid", () => {
    renderNumbers();
    expect(document.querySelectorAll(".reports-card")).toHaveLength(2);
    for (const title of ["Points earned", "Weekly goal", "Action streak", "Voting record", "Logged workplace conditions", "Learning progress"]) {
      expect(screen.queryByText(title)).not.toBeInTheDocument();
    }
    // No time-series bars anywhere: drawing one here would require inventing
    // the series (the old month chart stays gone in any spelling).
    expect(document.querySelector(".reports-spark")).toBeNull();
    expect(document.querySelector(".month-bars")).toBeNull();
    expect(document.querySelector(".month-labels")).toBeNull();
    for (const month of ["Feb", "Mar", "Apr", "May", "Jun", "Jul"]) {
      expect(screen.queryByText(month)).not.toBeInTheDocument();
    }
    // Every breakdown value on screen is one of the member's real counts.
    const vals = [...document.querySelectorAll(".reports-row__val")].map((el) => el.textContent);
    expect(vals).toEqual(["2", "1"]);
  });

  it("reorders accessibly and persists the member-owned layout", async () => {
    const onSavePreferences = vi.fn().mockResolvedValue({});
    renderEditable({ onSavePreferences });
    fireEvent.click(screen.getByRole("button", { name: /Customize/ }));
    fireEvent.click(screen.getByRole("button", { name: "Move My issues up" }));
    await waitFor(() => expect(onSavePreferences).toHaveBeenCalledWith(expect.objectContaining({ order: ["cases", "actions"] })));
  });

  // BUG-UG-WEB-MY-REPORTS-ORDER-NOT-KEPT-20261003: the layout was read
  // into state only on first mount, so a newer saved layout never showed.
  it("shows a newer saved order when the preferences change, and after a remount", () => {
    const titles = () => [...document.querySelectorAll(".reports-card")].map((card) => (card.textContent.includes("Actions completed") ? "Actions completed" : card.textContent.includes("My issues") ? "My issues" : "")).filter(Boolean);
    const view = (order) => <LanguageProvider lang="en"><NumbersView data={{ ...DATA, member: { id: "member-1", initials: "DF" }, reportPreferences: { order, hidden: [], custom: [] } }} /></LanguageProvider>;
    const { rerender, unmount } = render(view(["actions", "cases"]));
    const before = titles();
    expect(before.indexOf("Actions completed")).toBeLessThan(before.indexOf("My issues"));
    rerender(view(["cases", "actions"]));
    const after = titles();
    expect(after.indexOf("My issues")).toBeLessThan(after.indexOf("Actions completed"));
    unmount();
    render(view(["cases", "actions"]));
    const remounted = titles();
    expect(remounted.indexOf("My issues")).toBeLessThan(remounted.indexOf("Actions completed"));
  });

  it("keeps edits made while an older save is still in flight when that save's echo arrives", async () => {
    const order = () => [...document.querySelectorAll(".reports-card")].map((card) => (card.textContent.includes("Actions completed") ? "actions" : card.textContent.includes("My issues") ? "cases" : "")).filter(Boolean);
    const pending = [];
    function Harness() {
      const [prefs, setPrefs] = useState({ order: ["actions", "cases"], hidden: [], custom: [] });
      // Like the App: a successful save writes the saved layout back into data.
      const onSavePreferences = (config) => new Promise((resolve) => { pending.push(() => { setPrefs(config); resolve(config); }); });
      return <LanguageProvider lang="en"><NumbersView data={{ ...DATA, member: { id: "member-1", initials: "DF" }, reportPreferences: prefs }} onSavePreferences={onSavePreferences} /></LanguageProvider>;
    }
    render(<Harness />);
    fireEvent.click(screen.getByRole("button", { name: /Customize/ }));
    fireEvent.click(screen.getByRole("button", { name: "Move My issues up" }));
    expect(order()).toEqual(["cases", "actions"]);
    // A second edit while the first save is still in flight.
    fireEvent.click(screen.getByRole("button", { name: "Move My issues down" }));
    expect(order()).toEqual(["actions", "cases"]);
    await waitFor(() => expect(pending).toHaveLength(1));
    // The first save completes and its (older) layout comes back as data.
    await act(async () => { pending[0](); });
    expect(order()).toEqual(["actions", "cases"]);
    await waitFor(() => expect(pending).toHaveLength(2));
    await act(async () => { pending[1](); });
    expect(order()).toEqual(["actions", "cases"]);
  });

  it("never adopts another member's fallback report layout on a shared browser", () => {
    window.localStorage.clear();
    const memberA = { ...DATA, member: { ...DATA.member, id: "member-a" } };
    const memberB = { ...DATA, member: { ...DATA.member, id: "member-b" } };
    const first = render(<LanguageProvider lang="en"><NumbersView data={memberA} /></LanguageProvider>);

    fireEvent.click(screen.getByRole("button", { name: /Customize/ }));
    const cases = screen.getByText("My issues").closest(".reports-card");
    fireEvent.click(cases.querySelector('[aria-label="Hide this card"]'));
    first.unmount();

    render(<LanguageProvider lang="en"><NumbersView data={memberB} /></LanguageProvider>);
    expect(screen.getByText("My issues")).toBeVisible();
  });

  it("does not persist report state under a shared null member key", () => {
    window.localStorage.clear();
    renderNumbers();
    expect(window.localStorage.getItem("null")).toBeNull();
  });

  it("does not overwrite server report preferences when their read soft-fails", async () => {
    window.localStorage.clear();
    const onSavePreferences = vi.fn().mockResolvedValue({});
    const deviceCustom = [{ id: "device-custom", metric: "actions", kind: "stat", range: "recent" }];
    window.localStorage.setItem("sg:member:member-c:reports:custom", JSON.stringify(deviceCustom));
    render(
      <LanguageProvider lang="en">
        <NumbersView
          data={{
            ...DATA,
            member: { ...DATA.member, id: "member-c" },
            reportPreferences: null,
            reportPreferencesUnavailable: true,
          }}
          onSavePreferences={onSavePreferences}
        />
      </LanguageProvider>,
    );

    fireEvent.click(screen.getByRole("button", { name: /Customize/ }));
    const cases = screen.getByText("My issues").closest(".reports-card");
    fireEvent.click(cases.querySelector('[aria-label="Hide this card"]'));

    expect(await screen.findByRole("alert")).toHaveTextContent(t("en", "reports.saveFailed"));
    expect(onSavePreferences).not.toHaveBeenCalled();
    expect(onSavePreferences).not.toHaveBeenCalledWith(expect.objectContaining({ order: [], custom: deviceCustom }));
  });

  it.each([
    ["en", "Reload this page and make your changes again if needed."],
    ["es", "Recarga esta página y vuelve a hacer los cambios si es necesario."],
  ])("explains an unconfirmed layout save in %s", async (lang, nextStep) => {
    const detail = "save_my_report_preferences failed with code PGRST202";
    const onSavePreferences = vi.fn().mockRejectedValue(new Error(detail));
    const reportPreferences = { order: ["actions", "cases"], hidden: [], custom: [] };
    render(
      <LanguageProvider lang={lang}>
        <NumbersView data={{ ...DATA, reportPreferences }} onSavePreferences={onSavePreferences} />
      </LanguageProvider>,
    );
    fireEvent.click(screen.getByRole("button", { name: `⚙ ${t(lang, "reports.customize")}` }));
    fireEvent.click(screen.getByRole("button", { name: t(lang, "reports.moveUp", { title: t(lang, "reports.casesTitle") }) }));

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(nextStep);
    expect(alert).not.toHaveTextContent(detail);
  });

  it("serializes rapid layout saves so an older request cannot land last", async () => {
    let releaseFirst;
    const first = new Promise((resolve) => { releaseFirst = resolve; });
    const onSavePreferences = vi.fn()
      .mockImplementationOnce(() => first)
      .mockResolvedValue({});
    renderEditable({ onSavePreferences });
    fireEvent.click(screen.getByRole("button", { name: /Customize/ }));
    fireEvent.click(screen.getByRole("button", { name: "Move My issues up" }));
    await waitFor(() => expect(onSavePreferences).toHaveBeenCalledTimes(1));
    fireEvent.click(screen.getByRole("button", { name: "Move Actions completed up" }));
    expect(onSavePreferences).toHaveBeenCalledTimes(1);
    releaseFirst({});
    await waitFor(() => expect(onSavePreferences).toHaveBeenCalledTimes(2));
  });

  it("hides and restores a custom chart without deleting its definition", async () => {
    const custom = [{ id: "c-one", metric: "actions", kind: "stat", range: "recent" }];
    const onSavePreferences = vi.fn().mockResolvedValue({});
    render(<LanguageProvider lang="en"><NumbersView data={{ ...DATA, reportPreferences: { order: ["c-one"], hidden: [], custom } }} onSavePreferences={onSavePreferences} /></LanguageProvider>);
    fireEvent.click(screen.getByRole("button", { name: /Customize/ }));
    const scope = "Custom chart for My reports. It does not appear in Pulse.";
    const customCard = screen.getByText(scope).closest(".reports-card");
    fireEvent.click(customCard.querySelector('[aria-label="Hide this card"]'));
    expect(screen.queryByText(scope)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /Restore Actions completed/ }));
    expect(screen.getByText(scope)).toBeInTheDocument();
    await waitFor(() => expect(onSavePreferences).toHaveBeenCalledTimes(2));
    expect(onSavePreferences).toHaveBeenLastCalledWith(expect.objectContaining({ custom }));
  });

  // SEC-UG-NUMBERSVIEW-CSV-FORMULA-GUARD-DIVERGENCE-20260920. The reports
  // download carried its own formula guard anchored at the first character,
  // while the casework and analytics exports neutralize a payload that hides
  // behind leading whitespace. Spreadsheet programs trim that whitespace before
  // they decide a cell is a formula, so this export now uses the same shared
  // escape instead of a weaker private copy.
  it("neutralizes a formula payload that hides behind leading whitespace in the downloaded file", async () => {
    const blobs = [];
    vi.spyOn(document, "createElement").mockImplementation((tag) => {
      const node = Document.prototype.createElement.call(document, tag);
      if (tag === "a") node.click = () => {};
      return node;
    });
    vi.stubGlobal("URL", { ...URL, createObjectURL: (blob) => { blobs.push(blob); return "blob:x"; }, revokeObjectURL: () => {} });
    // The actions card's value is the server's year-to-date count, the one
    // remaining report value that comes straight from a loaded field.
    const data = { ...DATA, rewards: { actionsYtd: " =1+1" }, reportPreferences: { order: ["actions"], hidden: [], custom: [] } };
    render(<LanguageProvider lang="en"><NumbersView data={data} /></LanguageProvider>);

    fireEvent.click(screen.getByRole("button", { name: "Export reports" }));

    expect(blobs).toHaveLength(1);
    const csv = await blobs[0].text();
    const valueCell = csv.split("\r\n")[1].split(",")[3];
    expect(valueCell).toBe("' =1+1");
    // A cell with no formula trigger is written as-is.
    expect(csv.split("\r\n")[0]).toBe("key,title,period,value,detail");
    expect(csv.split("\r\n")[1].split(",")[0]).toBe("actions");
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("exports visible reports in their current order", () => {
    const onExport = vi.fn();
    renderEditable({ onExport });
    fireEvent.click(screen.getByRole("button", { name: "Export reports" }));
    expect(onExport).toHaveBeenCalledWith([
      expect.objectContaining({ key: "actions", title: "Actions completed" }),
      expect.objectContaining({ key: "cases", title: "My issues" }),
    ]);
  });
  it("names the seven-day activity log in the card and its detail", () => {
    renderNumbers();
    const actions = screen.getByText("Actions completed").closest(".reports-card");
    expect(within(actions).getByText("From your activity log")).toBeVisible();
    expect(actions.querySelector(".reports-card__big span")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Actions completed" }));
    expect(screen.getByText("From your activity log")).toBeVisible();
    expect(document.querySelector(".reports-detail__big span")).toBeNull();
    expect(document.querySelector(".is-down")).toBeNull();

    const styles = readFileSync(resolve(process.cwd(), "src/styles.css"), "utf8");
    expect(styles).not.toMatch(/\.reports-(?:card|detail)__big[^{]*\.is-down/);
  });

  it("tests a delta against no glyph its own card builders can never emit", () => {
    const source = readFileSync(resolve(process.cwd(), "src/views/NumbersView.jsx"), "utf8");
    const symbolsOf = (text) => text.match(/\p{S}/gu) ?? [];

    // Everything a delta producer in this module can put on screen: the string
    // and template literals written on the `delta:` line itself, plus every
    // language of each catalogue key that line passes through t().
    const producers = [...source.matchAll(/^\s*delta: (.*),$/gm)].map(([, expression]) => expression);
    // Seven builders remain once the points and streak cards were removed
    // (Union Ground has no points economy): weekly, votes, actions, cases,
    // workload, learning, and the custom-card forwarder.
    expect(producers.length).toBeGreaterThanOrEqual(7);
    const produced = new Set();
    for (const expression of producers) {
      for (const [, , literal] of expression.matchAll(/(["'`])((?:\\.|(?!\1).)*)\1/g)) {
        for (const glyph of symbolsOf(literal)) produced.add(glyph);
      }
      for (const [, key] of expression.matchAll(/\bt\(\s*"([^"]+)"/g)) {
        for (const lang of Object.keys(catalogue)) {
          for (const glyph of symbolsOf(catalogue[lang]?.[key] ?? "")) produced.add(glyph);
        }
      }
    }

    // Everything the views compare a delta against. A custom card forwards a
    // base card's delta untouched, so the producer set above is the whole set.
    const compared = [];
    const comparisons = [
      /\.delta\s*\??\.\s*(?:startsWith|endsWith|includes|indexOf|lastIndexOf|search|match)\(\s*(["'`])((?:\\.|(?!\1).)*)\1/g,
      /\.delta(?:\s*\??\.\s*charAt\(\s*\d+\s*\)|\s*\[\s*\d+\s*\])?\s*[=!]==?\s*(["'`])((?:\\.|(?!\1).)*)\1/g,
      /(["'`])((?:\\.|(?!\1).)*)\1\s*[=!]==?\s*\w+\.delta\b/g,
      /\/((?:\\.|[^/\n])+)\/[a-z]*\s*\.test\(\s*\w+\.delta\b/g,
    ];
    for (const comparison of comparisons) {
      for (const match of source.matchAll(comparison)) compared.push(match[2] ?? match[1]);
    }
    const unproducible = [...new Set(compared.flatMap(symbolsOf))].filter((glyph) => !produced.has(glyph));
    expect(unproducible).toEqual([]);
  });
});

// A11Y-UG-LEARN-BACK-CHEVRON-ACCESSIBLE-NAME-20260920: the report-detail
// back control carried its chevron as a text node inside the button, so the
// accessible name was "‹ All reports" instead of the destination alone.
describe("report detail back control", () => {
  it("names the back control with the destination alone", () => {
    renderNumbers();
    fireEvent.click(screen.getByRole("button", { name: "Actions completed" }));
    const back = document.querySelector(".reports-detail__back");

    expect(back).toHaveAccessibleName("All reports");
    expect(screen.getByRole("button", { name: "All reports" })).toBe(back);
    // The chevron still shows, hidden from the accessibility tree.
    expect(back.textContent).toContain("\u2039");
    expect(back.querySelector("[aria-hidden='true']").textContent).toContain("\u2039");
  });
});

// PERF-UG-WEB-SHELL-AND-PER-LANGUAGE-BUNDLES-20261011: the report card
// keeps its own label table, so it must follow the language the shell actually
// loaded (LanguageProvider's lang), not the member's saved language. A Spanish
// member whose Spanish chunk failed sees an English shell; the card stays
// English with it.
describe("member report card language", () => {
  const spanishMember = { ...DATA, member: { id: "member-es", initials: "AR", language: "es" } };

  it("stays English inside an English shell when the member's Spanish chunk failed", () => {
    render(<LanguageProvider lang="en"><NumbersView data={spanishMember} /></LanguageProvider>);
    expect(screen.getByRole("heading", { name: "My reports" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Participation report card" })).toBeInTheDocument();
    expect(screen.queryByText("Reporte de participación")).not.toBeInTheDocument();
  });

  it("is Spanish when the shell has Spanish loaded", () => {
    render(<LanguageProvider lang="es"><NumbersView data={spanishMember} /></LanguageProvider>);
    expect(screen.getByRole("heading", { name: catalogue.es["reports.title"] })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Reporte de participación" })).toBeInTheDocument();
    expect(screen.queryByText("Participation report card")).not.toBeInTheDocument();
  });
});

// Union Ground sets no weekly action goal: participation is voluntary and
// never scored, so the loader and the demo carry `goal: null`. That must drop
// the goal card rather than render a "3/0" goal nobody set.
describe("numbers view without a weekly goal", () => {
  it("renders no weekly-goal card when the goal is null", () => {
    const data = {
      ...DATA,
      weekly: { done: 3, goal: null, streakDays: 0 },
      weekDays: [{ label: "M", active: true }, { label: "T", active: false }],
    };
    render(<LanguageProvider lang="en"><NumbersView data={data} /></LanguageProvider>);
    expect(screen.queryByText("Weekly goal")).not.toBeInTheDocument();
    expect(screen.queryByText("3/0")).not.toBeInTheDocument();
  });
});

// Union Ground has no points economy: no Points or streak card, and no
// points metric in the build-a-chart composer, even when a rewards summary
// with points, tiers, and a streak is loaded.
describe("numbers view without points", () => {
  const withRewards = {
    ...DATA,
    rewards: { totalPoints: 640, tierNumber: 2, tierName: "Builder", weekStreak: 4, pointsToGo: 60, nextTierName: "Anchor", actionsYtd: 12 },
    rewardsCatalog: { tiers: [{ tier: 2, minPoints: 500, name: "Builder" }, { tier: 3, minPoints: 700, name: "Anchor" }] },
  };

  it("renders no Points or streak card and keeps the real actions figure", () => {
    render(<LanguageProvider lang="en"><NumbersView data={withRewards} /></LanguageProvider>);
    expect(screen.queryByText("Points earned")).not.toBeInTheDocument();
    expect(screen.queryByText("Action streak")).not.toBeInTheDocument();
    expect(screen.queryByText("640")).not.toBeInTheDocument();
    expect(screen.queryByText(/to go/)).not.toBeInTheDocument();
    const actions = screen.getByText("Actions completed").closest(".reports-card");
    expect(actions.querySelector(".reports-card__big strong").textContent).toBe("12");
  });

  it("exports no points row", () => {
    const onExport = vi.fn();
    render(<LanguageProvider lang="en"><NumbersView data={withRewards} onExport={onExport} /></LanguageProvider>);
    fireEvent.click(screen.getByRole("button", { name: "Export reports" }));
    const keys = onExport.mock.calls[0][0].map((row) => row.key);
    expect(keys).toContain("actions");
    expect(keys).not.toContain("pts");
    expect(keys).not.toContain("streak");
  });

  it("keeps no points card, streak card, or points chart metric in the module", () => {
    const source = readFileSync(resolve(process.cwd(), "src/views/NumbersView.jsx"), "utf8");
    expect(source).not.toMatch(/key: "pts"/);
    expect(source).not.toMatch(/key: "streak"/);
    expect(source).not.toContain("reports.mPoints");
    expect(source).not.toContain("reports.pointsTitle");
  });
});
