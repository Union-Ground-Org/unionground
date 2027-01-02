import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { expectOneWriteFromOneTick } from "./helpers/busyWriteFocus.js";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PulseExplorer } from "../src/features/pulse/ui/PulseExplorer.jsx";
import { PulseWeeklyHistory } from "../src/features/pulse/ui/PulseWeeklyHistory.jsx";
import { PulseChartStudio } from "../src/features/pulse/ui/PulseSavedCharts.jsx";
import { PulseChart } from "../src/features/pulse/ui/PulseChart.jsx";
import { createPreviewPulseApi } from "../src/features/pulse/pulsePreview.js";
import { createPulseApi } from "../src/features/pulse/pulseApi.js";
import { pulseCopy } from "../src/features/pulse/pulseCopy.js";
import { t as translate } from "../src/lib/i18n.js";
import { PulseView } from "../src/views/PulseView.jsx";
import { AnalyticsCoreDesk } from "../src/features/analytics/ui/AnalyticsCoreDesk.jsx";
import { createPreviewAnalyticsSnapshot, createPreviewAnalyticsViewer } from "../src/features/analytics/index.js";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { IDENTITY_WORKSPACE_THEME, WorkspaceThemeContext } from "../src/lib/workspaceTheme.js";
import { showAnalyticsView } from "./helpers/analyticsView.js";

const copyFor = (lang = "en") => pulseCopy((key, vars) => translate(lang, key, vars));
const NOW = () => new Date("2026-11-02T17:40:00Z");
const ID = "0f6b4c1e-2a3d-4e5f-8a9b-0c1d2e3f4a5b";

afterEach(() => vi.restoreAllMocks());

function previewApi() {
  return createPreviewPulseApi({ now: NOW });
}

async function renderExplorer(props = {}) {
  const { lang = "en", labelOverrides, ...rest } = props;
  const api = rest.api || previewApi();
  render(<LanguageProvider lang={lang} labelOverrides={labelOverrides}><PulseExplorer api={api} hat="member" now={NOW} organizationName="Tamarack Valley Human Services" {...rest} /></LanguageProvider>);
  await screen.findByRole("list", { name: lang === "es" ? "Pulso" : "Pulse" });
  // The list renders before its cards load; the update line appears only once
  // every card has answered, so wait for it rather than for the list.
  await screen.findByText(lang === "es" ? / · Actualizado / : / · Updated /);
  await waitFor(() => expect(screen.queryAllByText(copyFor(lang).cardLoading)).toHaveLength(0));
  return api;
}

describe("website Pulse explorer", () => {

  it("requests a full-period breakdown only on demand, keeping filters and ignoring a late result", async () => {
    const api = await renderExplorer({ hat: "admin" });
    const read = vi.spyOn(api, "preview");
    fireEvent.click(screen.getByRole("button", { name: "Open details · Meeting check-ins" }));
    const detail = within(document.querySelector(".pulse-detail"));
    const meetings = detail.getByRole("button", { name: /^By meeting · 12 months/ });
    expect(read).not.toHaveBeenCalled();
    let finish;
    read.mockReturnValueOnce(new Promise((resolve) => { finish = resolve; }));
    fireEvent.click(meetings);
    await waitFor(() => expect(read).toHaveBeenCalledTimes(1));
    fireEvent.click(detail.getByRole("button", { name: /^By unit/ }));
    expect(await detail.findByText(copyFor().withheld(25))).toBeVisible();
    await act(async () => finish({ floor: 25, rows: [{ label: "Old meeting", value: 100 }] }));
    expect(screen.queryByText("Old meeting")).toBeNull();
    fireEvent.click(meetings);
    expect(await detail.findByRole("table", { name: /Full period: Dec 2025 through Nov 2026 so far/ })).toBeVisible();
    expect(detail.getByRole("row", { name: "Membership meeting 38" })).toBeVisible();
    fireEvent.change(screen.getByLabelText("Unit"), { target: { value: (await api.options("admin")).units[0].id } });
    await waitFor(() => expect(screen.queryByText("Membership meeting")).toBeNull());
    expect(detail.queryByRole("button", { name: /^By unit ·/ })).toBeNull();
    expect(screen.getByRole("button", { name: "By unit · 6 months · Campaign sign-ups" })).toBeVisible();
  });

  it("retains a meeting filter across a failed read and pages only after checking every row", async () => {
    const api = await renderExplorer({ hat: "admin" });
    const unitID = (await api.options("admin")).units[0].id;
    fireEvent.change(screen.getByLabelText("Level"), { target: { value: "local" } });
    fireEvent.change(screen.getByLabelText("Unit"), { target: { value: unitID } });
    await waitFor(() => expect(screen.queryAllByText(copyFor().cardLoading)).toHaveLength(0));
    fireEvent.click(screen.getByRole("button", { name: "Open details · Meeting check-ins" }));
    const detail = within(document.querySelector(".pulse-detail"));
    const read = vi.spyOn(api, "preview").mockRejectedValueOnce(new Error("offline"));
    const open = detail.getByRole("button", { name: /^By meeting/ });
    fireEvent.click(open);
    const retry = await detail.findByRole("button", { name: copyFor().retry });
    const rows = Array.from({ length: 9 }, (_, i) => ({ label: "Meeting " + i, value: i ? 50 : 0 }));
    read.mockResolvedValueOnce({ rows, floor: 25 });
    fireEvent.click(retry);
    expect(await detail.findByRole("row", { name: "Meeting 0 0" })).toBeVisible();
    expect(read).toHaveBeenLastCalledWith("admin", expect.objectContaining({
      level: "local", unitID, breakdown: "meeting", measure: "meeting_turnout", period: "12m",
    }));
    expect(detail.queryByText("Meeting 8")).toBeNull();
    fireEvent.click(detail.getByText("Next rows"));
    expect(detail.getByText("Meeting 8")).toBeVisible();
    const next = detail.getByText("Next rows");
    expect(next).toHaveAccessibleDescription("Last page · 9–9 of 9");
    fireEvent.click(next);
    expect(detail.getByText("Meeting 8")).toBeVisible();
    fireEvent.click(detail.getByText("Previous rows"));
    expect(detail.getByText("Meeting 0")).toBeVisible();
    fireEvent.click(open);
    read.mockResolvedValueOnce({ floor: 25, rows: [...rows, { label: "Small", value: 9 }] });
    fireEvent.click(open);
    expect(await detail.findByText(copyFor().unavailable)).toBeVisible();
    expect(detail.queryByRole("table")).toBeNull();
  });

  it("discards late options after a role change and clears the linked selection", async () => {
    const api = previewApi();
    const view = (hat) => <LanguageProvider lang="en"><PulseExplorer api={api} hat={hat} now={NOW} /></LanguageProvider>;
    const { rerender } = render(view("admin"));
    fireEvent.keyDown(await screen.findByRole("slider", { name: "Explore values · Campaign action sign-ups" }), { key: "Home" });
    expect(screen.getByRole("button", { name: "Clear chart filter" })).toBeVisible();
    let finish;
    vi.spyOn(api, "options").mockReturnValueOnce(new Promise((resolve) => { finish = resolve; }));
    rerender(view("advisor"));
    rerender(view("member"));
    await screen.findByRole("slider", { name: "Explore values · Campaign action sign-ups" });
    await act(async () => finish({ measures: ["visible_cases"], levels: ["chapter", "local"], units: [] }));
    expect(screen.queryByRole("button", { name: "Clear chart filter" })).toBeNull();
    expect(screen.queryByLabelText("Level")).toBeNull();
    expect(screen.getByRole("slider", { name: "Explore values · Campaign action sign-ups" })).toHaveAttribute("aria-valuenow", "12");
  });

  it("links only compatible released counts, preserves zeroes and clears without refetching", async () => {
    const api = await renderExplorer();
    const read = vi.spyOn(api, "preview");
    const point = (name) => screen.getByRole("slider", { name: "Explore values · " + name });
    const signups = point("Campaign action sign-ups");
    const attendance = point("Meeting check-ins");
    const personal = point("Your action sign-ups");
    fireEvent.keyDown(signups, { key: "ArrowLeft" });
    expect(signups).toHaveAttribute("aria-valuetext", expect.stringContaining("Oct 2026: 142"));
    expect(attendance).toHaveAttribute("aria-valuetext", expect.stringContaining("Oct 2026: 0"));
    expect(personal).toHaveAttribute("aria-valuenow", "12");
    expect(point("Campaign sign-ups")).toHaveAttribute("aria-valuenow", "5");
    expect(screen.getByText("Matching charts: Oct 2026")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Clear chart filter" }));
    expect(attendance).toHaveAttribute("aria-valuenow", "12");
    expect(read).not.toHaveBeenCalled();
    fireEvent.keyDown(attendance, { key: "Home" });
    fireEvent.change(screen.getByLabelText("Period"), { target: { value: "3m" } });
    expect(screen.queryByText(/Matching charts:/)).toBeNull();
  });

  it("explains the builder recommendation and waits for a deliberate change", async () => {
    await renderExplorer();
    fireEvent.click(screen.getByRole("button", { name: /Build a chart/ }));
    const form = screen.getByLabelText("Chart form");
    const apply = await screen.findByRole("button", { name: "Use line chart" });
    expect(form).toHaveValue("bars");
    fireEvent.click(apply);
    expect(form).toHaveValue("line");
    fireEvent.change(form, { target: { value: "meter" } });
    await screen.findByRole("button", { name: "Use line chart" });
    expect(form).toHaveValue("meter");
  });

  it("compares complete periods, then lines up another measure without mixing scales", async () => {
    const api = await renderExplorer();
    fireEvent.click(screen.getByRole("button", { name: "Open details · Campaign action sign-ups" }));
    fireEvent.click(screen.getByRole("button", { name: "Compare months · Campaign action sign-ups" }));
    expect(screen.getByText("Oct 2026: 142 (+24 vs. Jul 2026: 118)")).toBeVisible();
    fireEvent.change(screen.getByLabelText("From month"), { target: { value: "0" } });
    expect(screen.getByText(copyFor().rangeShort)).toBeVisible();
    fireEvent.change(screen.getByLabelText("Through month"), { target: { value: "1" } });
    const read = vi.spyOn(api, "preview");
    fireEvent.change(screen.getByLabelText("Compare with"), { target: { value: "meeting_turnout" } });
    expect(await screen.findByText("Jan 2026 · Campaign action sign-ups: 104 · Meeting check-ins: 0")).toBeVisible();
    expect(read).toHaveBeenCalledWith("member", expect.objectContaining({ period: "12m", measure: "meeting_turnout" }));
    fireEvent.click(screen.getByRole("button", { name: "Dec 2025 · Campaign action sign-ups: 96 · Meeting check-ins: 31" }));
    expect(screen.getByText("Dec 2025 · Campaign action sign-ups: 96 · Meeting check-ins: 31")).toBeVisible();
  });

  it("never pairs mismatched months or a protected series, and drops the comparison on filter change", async () => {
    const api = await renderExplorer();
    fireEvent.click(screen.getByRole("button", { name: "Open details · Meeting check-ins" }));
    const open = screen.getByRole("button", { name: "Compare months · Meeting check-ins" });
    fireEvent.click(open);
    const read = vi.spyOn(api, "preview");
    read.mockResolvedValueOnce({ floor: 25, rows: [{ label: "2025-12", value: 9876 }] });
    const select = screen.getByLabelText("Compare with");
    fireEvent.change(select, { target: { value: "published_actions" } });
    expect(await screen.findByText(copyFor().rangeMismatch)).toBeVisible();
    fireEvent.change(select, { target: { value: "" } });
    read.mockResolvedValueOnce({ withheld: true, floor: 25, rows: [{ label: "2025-12", value: 9876 }] });
    fireEvent.change(select, { target: { value: "published_actions" } });
    expect(await screen.findByText(copyFor().withheld(25))).toBeVisible();
    expect(screen.queryByText(/9876/)).toBeNull();
    fireEvent.change(screen.getByLabelText("Period"), { target: { value: "6m" } });
    await waitFor(() => expect(screen.queryByLabelText("Compare with")).toBeNull());
  });

  it("retries an unverified weekly response and leaves no rows after the survey gate locks", async () => {
    const read = vi.fn().mockResolvedValueOnce({ locked: false }).mockResolvedValueOnce({
      locked: true, weeks: [], series: [],
    });
    render(<LanguageProvider lang="en"><PulseWeeklyHistory read={read} hat="member" /></LanguageProvider>);
    expect(screen.getByRole("region", { name: "Meeting check-ins by week" })).toHaveAttribute("aria-busy", "true");
    fireEvent.click(await screen.findByRole("button", { name: "Try again" }));
    expect(await screen.findByText("Complete the quarterly survey to see aggregate figures.")).toBeVisible();
    expect(read.mock.calls).toEqual([["member", 12], ["member", 12]]);
    expect(screen.queryByRole("table")).toBeNull();
  });

  it("shows no weekly sentence when there is no table", async () => {
    const read = vi.fn().mockResolvedValue({ locked: false, weeks: [], series: [] });
    render(<LanguageProvider lang="en"><PulseWeeklyHistory read={read} hat="member" /></LanguageProvider>);
    expect(await screen.findByText("No recorded figures in this period.")).toBeVisible();
    expect(screen.queryByText(/stored once when each Eastern week ends/u)).toBeNull();
  });

  it.each([
    ["en", "Updated Dec 31, 2026, 6:30 PM EST"],
    ["es", "Actualizado 31 dic 2026, 6:30 p. m. EST"],
  ])("shows the full update date and group zone in %s", async (lang, stamp) => {
    await renderExplorer({ lang, now: () => new Date("2026-12-31T23:30:45Z") });
    expect(screen.getByText(/^Tamarack Valley Human Services · /)).toHaveTextContent(stamp);
  });

  it("lists the member's cards, filters by period and category, and labels the preview", async () => {
    await renderExplorer();
    // #9981: the heading is named as the rail names it; the organization is in
    // the line below it, with the hat and the update time.
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Pulse");
    expect(screen.getByText(/^Tamarack Valley Human Services · /)).toHaveClass("pulse-note");
    expect(screen.getByText(/PREVIEW · fixture data for Tamarack Valley Human Services/)).toBeInTheDocument();
    expect(screen.getByText("Tamarack Valley Human Services · Worker · Updated Nov 2, 2026, 12:40 PM EST")).toBeInTheDocument();
    const cards = within(screen.getByRole("list", { name: "Pulse" })).getAllByRole("listitem");
    expect(cards.map((card) => within(card).getByRole("heading").textContent)).toEqual(["Your action sign-ups", "Campaign action sign-ups", "Meeting check-ins"]);
    expect(screen.queryByLabelText("Unit")).toBeNull();
    expect(screen.queryByLabelText("Level")).toBeNull();
    expect(screen.getByText("Privacy floor 25 · a small group is withheld as a whole")).toBeInTheDocument();
    expect(within(cards[1]).getByText("148")).toBeInTheDocument();
    expect(within(cards[1]).getByRole("img").getAttribute("aria-label")).toBe("Bar chart of Campaign action sign-ups: 12 values, latest Nov 2026 148");

    fireEvent.change(screen.getByLabelText("Period"), { target: { value: "3m" } });
    await waitFor(() => expect(within(screen.getByRole("list", { name: "Pulse" })).getAllByRole("img")[1].getAttribute("aria-label")).toMatch(/3 values/));

    fireEvent.click(screen.getByRole("button", { name: "Meetings" }));
    expect(within(screen.getByRole("list", { name: "Pulse" })).getAllByRole("listitem")).toHaveLength(1);
    expect(screen.getByRole("button", { name: "Meetings" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.queryByRole("button", { name: "Issue work" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "All" }));
    expect(within(screen.getByRole("list", { name: "Pulse" })).getAllByRole("listitem")).toHaveLength(3);
  });

  it("opens a card's table view and downloads a CSV of the cleared rows", async () => {
    const created = [];
    globalThis.URL.createObjectURL = vi.fn((blob) => { created.push(blob); return "blob:pulse"; });
    globalThis.URL.revokeObjectURL = vi.fn();
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    await renderExplorer();
    fireEvent.click(screen.getByRole("button", { name: "Open details · Campaign action sign-ups" }));
    const detail = screen.getByRole("region", { name: "Campaign action sign-ups" });
    expect(within(detail).getByText(/Recorded sign-ups to published collective actions/)).toBeInTheDocument();
    expect(document.activeElement).toBe(within(detail).getByRole("heading", { level: 2 }));
    fireEvent.click(within(detail).getByRole("button", { name: "Table view" }));
    const table = within(detail).getByRole("table");
    expect(within(table).getAllByRole("row")).toHaveLength(13);
    expect(within(table).getByRole("rowheader", { name: "Nov 2026" })).toBeInTheDocument();
    fireEvent.click(within(detail).getByRole("button", { name: "Chart view" }));
    fireEvent.click(within(detail).getByRole("button", { name: "Download CSV" }));
    expect(within(detail).getByText("CSV downloaded.")).toBeInTheDocument();
    expect(click).toHaveBeenCalledTimes(1);
    const body = await created[0].text();
    expect(body.split("\r\n")[0]).toBe("Period or group,Count");
    expect(body).toContain("2026-11,148");

    fireEvent.click(within(detail).getByRole("button", { name: "Close details" }));
    expect(screen.queryByRole("region", { name: "Campaign action sign-ups" })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Open details · Your action sign-ups" }));
    expect(screen.getByText("Your own figures. Unit and level filters do not apply.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Close details · Your action sign-ups" }));
  });

  it.each([
    ["en", "success"],
    ["es", "success"],
    ["en", "failure"],
    ["es", "failure"],
  ])("keeps the open 12-month meeting detail loading in %s until %s", async (lang, outcome) => {
    const copy = copyFor(lang);
    const api = previewApi();
    const preview = api.preview;
    const pending = Promise.withResolvers();
    const request = vi.spyOn(api, "preview").mockImplementation(async (hat, spec) => {
      if (spec.measure === "meeting_turnout" && spec.level === "local") await pending.promise;
      return preview(hat, spec);
    });
    await renderExplorer({ api, hat: "coordinator", lang });
    const level = screen.getByLabelText(copy.level);
    const measure = copy.measures.meeting_turnout;
    expect(level).toHaveValue("chapter");
    expect(screen.getByLabelText(copy.period)).toHaveValue("12m");
    fireEvent.click(screen.getByRole("button", { name: `${copy.open} · ${measure}` }));
    const detail = within(screen.getByRole("region", { name: measure }));
    fireEvent.click(detail.getByRole("button", { name: copy.tableView }));
    expect(detail.getAllByRole("row")).toHaveLength(13);

    fireEvent.change(level, { target: { value: "local" } });
    expect(request).toHaveBeenCalledWith("coordinator", expect.objectContaining({
      measure: "meeting_turnout", level: "local", period: "12m",
    }));
    expect(detail.queryByText(copy.unavailable)).toBeNull();
    expect(detail.getByRole("status")).toHaveTextContent(copy.cardLoading);
    expect(detail.queryByText(copy.noDownload)).toBeNull();
    expect(detail.queryByRole("table")).toBeNull();
    expect(detail.queryByRole("button", { name: copy.download })).toBeNull();
    const actionCard = screen.getByRole("heading", { name: copy.measures.published_actions }).closest("li");
    expect(await within(actionCard).findByRole("img")).toBeVisible();
    expect(detail.getByRole("status")).toHaveTextContent(copy.cardLoading);

    await act(async () => {
      if (outcome === "failure") pending.reject(new Error("Request failed"));
      else pending.resolve();
    });
    expect(detail.queryByText(copy.cardLoading)).toBeNull();
    if (outcome === "failure") {
      expect(detail.getByRole("status")).toHaveTextContent(copy.unavailable);
      expect(detail.getByText(copy.noDownload)).toBeVisible();
    } else {
      expect(detail.getAllByRole("row")).toHaveLength(13);
      expect(detail.getByRole("cell", { name: "138" })).toBeVisible();
      expect(detail.getByRole("button", { name: copy.download })).toBeVisible();
    }
  });

  it("ignores a slow Pulse card from a superseded filter", async () => {
    const api = previewApi();
    const preview = api.preview;
    const olderMeeting = Promise.withResolvers();
    vi.spyOn(api, "preview").mockImplementation(async (hat, spec) => {
      if (spec.measure === "meeting_turnout" && spec.level === "local" && spec.period === "12m") {
        await olderMeeting.promise;
      }
      return preview(hat, spec);
    });
    await renderExplorer({ api, hat: "admin" });
    fireEvent.change(screen.getByLabelText("Level"), { target: { value: "local" } });
    fireEvent.change(screen.getByLabelText("Period"), { target: { value: "3m" } });

    const meeting = within(screen.getByRole("heading", { name: "Meeting check-ins" }).closest("li"));
    expect(await meeting.findByRole("img")).toHaveAttribute("aria-label", expect.stringContaining("3 values"));
    await act(async () => olderMeeting.resolve());
    expect(meeting.getByRole("img")).toHaveAttribute("aria-label", expect.stringContaining("3 values"));
  });

  it("reports a failed download without offering a file", async () => {
    globalThis.URL.createObjectURL = undefined;
    await renderExplorer();
    fireEvent.click(screen.getByRole("button", { name: "Open details · Meeting check-ins" }));
    fireEvent.click(screen.getByRole("button", { name: "Download CSV" }));
    expect(screen.getByText("The CSV could not be downloaded.")).toBeInTheDocument();
  });

  it("gives an admin unit and level filters and withholds the small unit as a whole", async () => {
    await renderExplorer({ hat: "admin" });
    expect(screen.getByText(/^Tamarack Valley Human Services · Admin · Updated/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Issue work" })).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Level"), { target: { value: "local" } });
    await waitFor(() => expect(screen.getAllByText("444").length).toBeGreaterThan(0));
    fireEvent.change(screen.getByLabelText("Unit"), { target: { value: "7a1c0b52-0d5e-4c1f-9a51-3f0c2d6b1a03" } });
    await waitFor(() => expect(screen.getAllByText("Withheld as a whole: a group is below the floor of 25 people.")).toHaveLength(3));
    // The person's own card ignores the unit filter.
    const cards = within(screen.getByRole("list", { name: "Pulse" })).getAllByRole("listitem");
    expect(within(cards[0]).getByRole("img")).toBeInTheDocument();
    fireEvent.click(within(cards[1]).getByRole("button", { name: /Open details/ }));
    expect(screen.getByText("No download: these figures are withheld or could not be verified.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Download CSV" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Table view" }));
    expect(screen.queryByRole("table")).toBeNull();
  });


  it("says when Pulse or a card cannot be verified, and retries", async () => {
    const api = previewApi();
    const options = vi.spyOn(api, "options").mockRejectedValueOnce(new Error("denied"));
    vi.spyOn(api, "preview").mockImplementation(async (hat, spec) => {
      if (spec.measure === "meeting_turnout") throw new Error("timeout");
      if (spec.measure === "published_actions") return { locked: true, rows: [], withheld: false, unavailable: false, floor: 10, person: false, countedFrom: "" };
      return { rows: [], withheld: false, locked: false, unavailable: false, floor: 10, person: true, countedFrom: "x" };
    });
    render(<PulseExplorer api={api} hat="member" now={NOW} />);
    expect(await screen.findByText(/Pulse could not be verified for your current role/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await screen.findByRole("list", { name: "Pulse" });
    await waitFor(() => expect(screen.getByText("These figures could not be verified. Refresh to try again.")).toBeInTheDocument());
    expect(screen.getByText("Complete the quarterly survey to see aggregate figures.")).toBeInTheDocument();
    expect(screen.getByText("No recorded figures in this period.")).toBeInTheDocument();
    expect(options).toHaveBeenCalledTimes(2);
  });
});

describe("website Pulse saved charts and builder", () => {
  it("can create a retryable chart on a supported browser without crypto.randomUUID", async () => {
    const rpc = vi.fn().mockResolvedValue({ data: ID, error: null });
    const precedent = previewApi();
    vi.stubGlobal("crypto", { getRandomValues: crypto.getRandomValues.bind(crypto) });
    try {
      await renderExplorer({ api: { ...precedent, save: createPulseApi({ rpc }).save } });
      const saved = within(screen.getByRole("region", { name: "Your charts" }));
      fireEvent.click(saved.getByRole("button", { name: "+ Build a chart" }));
      const editor = within(saved.getByRole("form", { name: "Chart builder" }));
      fireEvent.change(editor.getByLabelText("Chart title"), { target: { value: "Chart from an older browser" } });
      fireEvent.click(editor.getByRole("button", { name: "Save chart" }));
      expect(await saved.findByText("Chart saved.")).toBeVisible();
      expect(rpc).toHaveBeenCalledExactlyOnceWith("save_pulse_chart", expect.objectContaining({
        p_create_key: expect.stringMatching(/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/),
      }));
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("retries a lost web create reply without inserting a second chart, and allows a deliberate second chart", async () => {
    const precedent = previewApi();
    const rows = [];
    const receipts = new Map();
    const rpc = vi.fn(async (_name, args) => {
      const prior = receipts.get(args.p_create_key);
      if (prior) return { data: prior, error: null };
      const row = { id: crypto.randomUUID(), title: args.p_title, spec: args.p_spec, scope: args.p_scope,
        owned: true, figures: await precedent.preview(args.p_hat, args.p_spec) };
      rows.push(row);
      if (args.p_create_key) receipts.set(args.p_create_key, row.id);
      if (rows.length === 1) throw new TypeError("Failed to fetch");
      return { data: row.id, error: null };
    });
    await renderExplorer({ api: { ...precedent, list: async () => [...rows], save: createPulseApi({ rpc }).save } });
    const saved = within(screen.getByRole("region", { name: "Your charts" }));
    const open = () => {
      fireEvent.click(saved.getByRole("button", { name: "+ Build a chart" }));
      const editor = within(saved.getByRole("form", { name: "Chart builder" }));
      fireEvent.change(editor.getByLabelText("Chart title"), { target: { value: "My retryable chart" } });
      return editor.getByRole("button", { name: "Save chart" });
    };
    const save = open();
    fireEvent.click(save);
    expect(await saved.findByText(/could not confirm this was saved/)).toBeVisible();
    expect(rows).toHaveLength(1);
    fireEvent.click(save);
    expect(await saved.findByText("Chart saved.")).toBeVisible();
    expect(rows).toHaveLength(1);
    expect(await saved.findAllByRole("heading", { name: "My retryable chart" })).toHaveLength(1);
    const first = rpc.mock.calls[0][1];
    expect(first.p_create_key).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(rpc).toHaveBeenNthCalledWith(2, "save_pulse_chart", first);

    fireEvent.click(open());
    await waitFor(() => expect(saved.getAllByRole("heading", { name: "My retryable chart" })).toHaveLength(2));
    expect(rows).toHaveLength(2);
    expect(rpc.mock.calls[2][1].p_create_key).not.toBe(first.p_create_key);
  });

  it.each([
    ["en", "Close editor", "Resume chart save", false],
    ["es", "Cerrar editor", "Continuar guardando la gráfica", true],
  ])("lets a %s web visitor close, check saved charts and resume the same save", async (lang, close, resume, timeout) => {
    const precedent = previewApi();
    let row;
    const list = vi.fn(async () => row ? [row] : []);
    const rpc = vi.fn(async (_name, args) => {
      row = { id: ID, title: args.p_title, spec: args.p_spec, scope: args.p_scope,
        owned: true, figures: await precedent.preview(args.p_hat, args.p_spec) };
      if (rpc.mock.calls.length === 1 && timeout) throw new DOMException("Request timed out", "TimeoutError");
      return rpc.mock.calls.length === 1
        ? { data: null, error: { message: "Bad Gateway" }, status: 502 }
        : { data: ID, error: null };
    });
    const copy = copyFor(lang);
    await renderExplorer({ lang, api: { ...precedent, list, save: createPulseApi({ rpc }).save } });
    const saved = within(screen.getByRole("region", { name: copy.yourCharts }));
    fireEvent.click(saved.getByRole("button", { name: `+ ${copy.build}` }));
    const editor = within(saved.getByRole("form", { name: copy.builder }));
    fireEvent.change(editor.getByLabelText(copy.chartTitle), { target: { value: "Turnout on a retry" } });
    fireEvent.change(editor.getByLabelText(copy.measure), { target: { value: "meeting_turnout" } });
    fireEvent.click(editor.getByRole("button", { name: copy.save }));
    fireEvent.click(await editor.findByRole("button", { name: close }));
    expect(saved.queryByRole("form")).toBeNull();
    expect(await saved.findByRole("heading", { name: "Turnout on a retry" })).toBeVisible();
    expect(list).toHaveBeenCalledTimes(2);
    expect(saved.queryByRole("button", { name: `+ ${copy.build}` })).toBeNull();

    fireEvent.click(saved.getByRole("button", { name: resume }));
    const reopened = within(saved.getByRole("form", { name: copy.builder }));
    expect(reopened.getByLabelText(copy.chartTitle)).toHaveValue("Turnout on a retry");
    expect(reopened.getByLabelText(copy.measure)).toHaveValue("meeting_turnout");
    fireEvent.click(reopened.getByRole("button", { name: copy.save }));
    expect(await saved.findByText(copy.saved)).toBeVisible();
    expect(rpc).toHaveBeenCalledTimes(2);
    expect(rpc.mock.calls[1]).toEqual(rpc.mock.calls[0]);
    expect(await saved.findByRole("button", { name: `+ ${copy.build}` })).toBeVisible();
  });

  it.each([
    ["en", "22023", "chart create key expired", "This save can no longer be retried. Close the editor to check your saved charts."],
    ["es", "42501", "chart unavailable", "Ya no puedes reintentar este guardado. Cierra el editor para revisar tus gráficas guardadas."],
    ["en", "22023", "chart create key already used for another draft", "Your original settings were already saved. Close the editor and open the saved chart to make changes."],
    ["es", "22023", "chart create key already used for another draft", "La configuración original ya está guardada. Cierra el editor y abre la gráfica guardada para hacer cambios."],
  ])("lets a %s web visitor leave a terminal chart replay (%s: %s) and start a new chart", async (lang, code, message, notice) => {
    const precedent = previewApi();
    let rows = [];
    const list = vi.fn(async () => [...rows]);
    const rpc = vi.fn(async (_name, args) => {
      if (rpc.mock.calls.length === 2) {
        if (code === "42501") rows = [];
        return { data: null, error: { code, message } };
      }
      const row = { id: crypto.randomUUID(), title: args.p_title, spec: args.p_spec, scope: args.p_scope,
        owned: true, figures: await precedent.preview(args.p_hat, args.p_spec) };
      rows.push(row);
      if (rpc.mock.calls.length === 1) throw new TypeError("Failed to fetch");
      return { data: row.id, error: null };
    });
    const copy = copyFor(lang);
    await renderExplorer({ lang, api: { ...precedent, list, save: createPulseApi({ rpc }).save } });
    const saved = within(screen.getByRole("region", { name: copy.yourCharts }));
    const open = () => {
      fireEvent.click(saved.getByRole("button", { name: `+ ${copy.build}` }));
      return within(saved.getByRole("form", { name: copy.builder }));
    };
    const editor = open();
    fireEvent.change(editor.getByLabelText(copy.chartTitle), { target: { value: "Original chart" } });
    const save = editor.getByRole("button", { name: copy.save });
    fireEvent.click(save);
    const close = lang === "es" ? "Cerrar editor" : "Close editor";
    await editor.findByRole("button", { name: close });
    if (message.includes("another draft")) {
      fireEvent.change(editor.getByLabelText(copy.chartTitle), { target: { value: "Revised chart" } });
    }
    fireEvent.click(save);
    // #9468: the terminal answer is announced once in a polite line, then sits
    // beside Save as its reason and is announced again on each press.
    await waitFor(() => expect(editor.getAllByText(notice).some((node) => node.getAttribute("aria-live") === "polite")).toBe(true));
    expect(save).toHaveAttribute("aria-disabled", "true");
    expect(save).toHaveAccessibleDescription(notice);
    expect(editor.getAllByText(notice).filter((node) => !node.classList.contains("sr-only"))).toHaveLength(1);
    expect(editor.getByLabelText(copy.chartTitle)).toBeDisabled();
    fireEvent.click(save);
    expect(editor.getByRole("alert")).toHaveTextContent(notice);
    fireEvent.submit(saved.getByRole("form", { name: copy.builder }));
    expect(rpc).toHaveBeenCalledTimes(2);
    const first = rpc.mock.calls[0][1];
    expect(rpc.mock.calls[1][1].p_create_key).toBe(first.p_create_key);

    fireEvent.click(editor.getByRole("button", { name: close }));
    expect(saved.queryByRole("form")).toBeNull();
    await waitFor(() => expect(list).toHaveBeenCalledTimes(2));
    if (code === "42501") expect(saved.queryByRole("heading", { name: "Original chart" })).toBeNull();
    else expect(await saved.findByRole("heading", { name: "Original chart" })).toBeVisible();
    const newEditor = open();
    fireEvent.change(newEditor.getByLabelText(copy.chartTitle), { target: { value: "Deliberate new chart" } });
    fireEvent.click(newEditor.getByRole("button", { name: copy.save }));
    expect(await saved.findByRole("heading", { name: "Deliberate new chart" })).toBeVisible();
    expect(rpc.mock.calls[2][1].p_create_key).not.toBe(first.p_create_key);
  });

  it.each([
    ["en", "Your charts", "No saved Pulse charts to show yet.", "Charts you make in My reports do not appear here."],
    ["es", "Tus gráficas", "Todavía no hay gráficas guardadas de Pulso para mostrar.", "Las gráficas que creas en Mis informes no aparecen aquí."],
  ])("names the empty Pulse chart list and keeps My reports separate in %s", async (lang, title, empty, separation) => {
    await renderExplorer({ lang, api: { ...previewApi(), list: vi.fn().mockResolvedValue([]) } });
    const charts = within(screen.getByRole("region", { name: title }));
    expect(await charts.findByText(empty)).toBeVisible();
    expect(charts.getByText((text) => text.endsWith(separation))).toBeVisible();
  });

  it("waits for a verified chart list before offering a new chart after a terminal replay", async () => {
    const precedent = previewApi();
    const list = vi.fn().mockResolvedValueOnce([]);
    let failRefresh;
    list.mockImplementationOnce(() => new Promise((_resolve, reject) => { failRefresh = reject; }));
    list.mockResolvedValue([]);
    const rpc = vi.fn()
      .mockRejectedValueOnce(new TypeError("Failed to fetch"))
      .mockResolvedValueOnce({ error: { code: "22023", message: "chart create key expired" } });
    await renderExplorer({ api: { ...precedent, list, save: createPulseApi({ rpc }).save } });
    const saved = within(screen.getByRole("region", { name: "Your charts" }));
    fireEvent.click(saved.getByRole("button", { name: "+ Build a chart" }));
    const editor = within(saved.getByRole("form", { name: "Chart builder" }));
    fireEvent.change(editor.getByLabelText("Chart title"), { target: { value: "Chart to verify" } });
    const save = editor.getByRole("button", { name: "Save chart" });
    fireEvent.click(save);
    const close = await editor.findByRole("button", { name: "Close editor" });
    fireEvent.click(save);
    await editor.findAllByText(/no longer be retried/);
    fireEvent.click(close);
    expect(saved.queryByRole("button", { name: "+ Build a chart" })).toBeNull();
    const refresh = saved.getByRole("button", { name: "Refresh saved charts" });
    expect(refresh).toHaveAttribute("aria-busy", "true");
    await act(async () => failRefresh(new Error("Bad Gateway")));
    expect(saved.queryByRole("button", { name: "+ Build a chart" })).toBeNull();
    expect(refresh).not.toHaveAttribute("aria-busy");
    fireEvent.click(refresh);
    expect(await saved.findByRole("button", { name: "+ Build a chart" })).toBeVisible();
    expect(list).toHaveBeenCalledTimes(3);
    expect(rpc).toHaveBeenCalledTimes(2);
  });

  it.each([
    ["en", ["Discipline", "Scheduling", "Telework", "Safety", "Pay", "Other"]],
    ["es", ["Disciplina", "Horarios", "Teletrabajo", "Seguridad", "Salario", "Otro"]],
  ])("localizes the %s case-type options and saves the canonical value", async (lang, labels) => {
    const rpc = vi.fn().mockResolvedValue({ data: null, error: null });
    const api = { ...previewApi(), save: createPulseApi({ rpc }).save };
    const copy = copyFor(lang);
    render(<LanguageProvider lang={lang}><PulseChartStudio api={api} hat="steward" /></LanguageProvider>);
    fireEvent.click(await screen.findByRole("button", { name: `+ ${copy.build}` }));
    const builder = within(screen.getByRole("form", { name: copy.builder }));
    fireEvent.change(builder.getByLabelText(copy.measure), { target: { value: "visible_cases" } });
    const caseType = builder.getByLabelText(copy.caseType);
    const options = within(caseType).getAllByRole("option");
    expect(options.map((option) => option.textContent)).toEqual([copy.anyCaseType, ...labels]);
    expect(options.map((option) => option.value)).toEqual(["", "Discipline", "Scheduling", "Telework", "Safety", "Pay", "Other"]);

    fireEvent.change(caseType, { target: { value: "Pay" } });
    fireEvent.change(builder.getByLabelText(copy.chartTitle), { target: { value: "Pay cases" } });
    fireEvent.click(builder.getByRole("button", { name: copy.save }));
    await waitFor(() => expect(rpc).toHaveBeenCalledWith("save_pulse_chart", expect.objectContaining({
      p_spec: expect.objectContaining({ caseType: "Pay" }),
    })));
  });

  it("builds a chart with a live preview, saves it, edits it, removes it and undoes", async () => {
    const api = await renderExplorer();
    const saved = screen.getByRole("region", { name: "Your charts" });
    const list = within(saved).getByRole("list", { name: "Your charts" });
    expect(within(list).getAllByRole("listitem")).toHaveLength(2);
    expect(within(list).getAllByRole("listitem")[0]).toHaveTextContent("★ Pinned: Campaign sign-ups");

    fireEvent.click(within(saved).getByRole("button", { name: "+ Build a chart" }));
    const builder = within(saved).getByRole("form", { name: "Chart builder" });
    expect(within(builder).getByLabelText("Who can see it")).toHaveValue("personal");
    expect(within(within(builder).getByLabelText("Who can see it")).getAllByRole("option")).toHaveLength(1);
    fireEvent.click(within(builder).getByRole("button", { name: "Save chart" }));
    expect(within(builder).getByText("Give the chart a title.")).toBeInTheDocument();

    fireEvent.change(within(builder).getByLabelText("Chart title"), { target: { value: "Turnout by meeting" } });
    fireEvent.change(within(builder).getByLabelText("Measure"), { target: { value: "meeting_turnout" } });
    fireEvent.change(within(builder).getByLabelText("Breakdown"), { target: { value: "meeting" } });
    fireEvent.change(within(builder).getByLabelText("Chart form"), { target: { value: "line" } });
    fireEvent.change(within(builder).getByLabelText("Who can see it"), { target: { value: "chapter" } });
    fireEvent.click(within(builder).getByLabelText("Pin to the top of Pulse"));
    await waitFor(() => expect(within(builder).getByRole("img").getAttribute("aria-label")).toBe("Line chart of Turnout by meeting: 8 values, latest Contract town hall 46"));
    const save = vi.spyOn(api, "save");
    fireEvent.click(within(builder).getByRole("button", { name: "Save chart" }));
    await waitFor(() => expect(within(saved).getByText("Chart saved.")).toBeInTheDocument());
    expect(save).toHaveBeenCalledWith("member", expect.objectContaining({ title: "Turnout by meeting", scope: "chapter", pinned: true,
      spec: { version: 1, measure: "meeting_turnout", breakdown: "meeting", period: "12m", form: "line" } }));
    await waitFor(() => expect(within(saved).getAllByRole("listitem")).toHaveLength(3));

    fireEvent.click(within(saved).getByRole("button", { name: "Edit My sign-ups" }));
    const editor = within(saved).getByRole("form", { name: "Chart builder" });
    expect(within(editor).getByLabelText("Chart title")).toHaveValue("My sign-ups");
    fireEvent.change(within(editor).getByLabelText("Chart form"), { target: { value: "table" } });
    await waitFor(() => expect(within(editor).getByRole("table")).toBeInTheDocument());
    fireEvent.click(within(editor).getByRole("button", { name: "Cancel" }));
    expect(within(saved).queryByRole("form")).toBeNull();

    fireEvent.click(within(saved).getByRole("button", { name: "Archive My sign-ups" }));
    await waitFor(() => expect(within(saved).getByText("Archived “My sign-ups”. You can restore it from Archived charts.")).toBeInTheDocument());
    expect(within(saved).queryByText("My sign-ups")).toBeNull();
    fireEvent.click(within(saved).getByRole("button", { name: "Undo" }));
    await waitFor(() => expect(within(saved).getByText("Chart restored.")).toBeInTheDocument());
    expect(within(saved).getByRole("heading", { name: "My sign-ups" })).toBeInTheDocument();
  });

  it.each([
    ["en", "Archive", "Archived charts", "Restore", "Chart restored."],
    ["es", "Archivar", "Gráficas archivadas", "Restaurar", "Gráfica restaurada."],
  ])("restores a saved chart from the persistent archive in %s after reopening the screen", async (lang, archive, archived, restore, restored) => {
    const api = previewApi();
    const panel = () => <LanguageProvider lang={lang}><PulseChartStudio api={api} hat="member" /></LanguageProvider>;
    const first = render(panel());
    fireEvent.click(await screen.findByRole("button", { name: `${archive} My sign-ups` }));
    await waitFor(() => expect(screen.queryByRole("heading", { name: "My sign-ups" })).toBeNull());
    first.unmount();

    render(panel());
    fireEvent.click(await screen.findByRole("button", { name: archived }));
    const archivePanel = await screen.findByRole("region", { name: archived });
    expect(within(archivePanel).queryByRole("img")).toBeNull();
    fireEvent.click(await within(archivePanel).findByRole("button", { name: `${restore} My sign-ups` }));
    expect(await screen.findByText(restored)).toBeVisible();
    expect(await screen.findByRole("heading", { name: "My sign-ups" })).toBeVisible();
    expect(within(archivePanel).queryByRole("button", { name: `${restore} My sign-ups` })).toBeNull();
  });

  it("keeps a repeat Undo press from replacing a successful chart restore with an error", async () => {
    const api = previewApi();
    const restore = api.restore;
    let finish;
    const pending = new Promise((resolve) => { finish = resolve; });
    const writes = vi.spyOn(api, "restore").mockImplementationOnce(async (...args) => {
      await pending;
      return restore(...args);
    }).mockRejectedValueOnce(new Error("already restored"));
    render(<LanguageProvider lang="en"><PulseChartStudio api={api} hat="member" /></LanguageProvider>);
    fireEvent.click(await screen.findByRole("button", { name: "Archive My sign-ups" }));
    const undo = await screen.findByRole("button", { name: "Undo" });
    act(() => { fireEvent.click(undo); fireEvent.click(undo); });
    expect(writes).toHaveBeenCalledTimes(1);
    expect(undo).toHaveAttribute("aria-busy", "true");
    await act(async () => finish());
    expect(await screen.findByText("Chart restored.")).toBeVisible();
    expect(screen.getByRole("heading", { name: "My sign-ups" })).toBeVisible();
  });

  it("conceals the archive and ignores its pending read when the selected chapter changes", async () => {
    let reply;
    const listArchived = vi.fn(() => new Promise((resolve) => { reply = resolve; }));
    const api = { ...previewApi(), listArchived };
    const page = (scope) => <PulseExplorer api={api} hat="member" historyScope={scope} now={NOW} />;
    const { rerender } = render(page("chapter-a"));
    fireEvent.click(await screen.findByRole("button", { name: "Archived charts" }));
    expect(listArchived).toHaveBeenCalledOnce();
    rerender(page("chapter-b"));
    expect(await screen.findByRole("button", { name: "Archived charts" })).toHaveAttribute("aria-expanded", "false");
    await act(async () => reply([{ id: ID, title: "Earlier chapter chart", archivedAt: "2026-11-02T17:40:00Z" }]));
    expect(screen.queryByText("Earlier chapter chart")).not.toBeInTheDocument();
  });

  it("reports save, remove, undo and list failures, and keeps an unavailable chart removable", async () => {
    const api = previewApi();
    vi.spyOn(api, "list").mockResolvedValueOnce([
      { id: ID, title: "Old staff chart", scope: "personal", spec: null, pinned: false, home: false, owned: true, figures: { unavailable: true, rows: [] } },
    ]).mockRejectedValueOnce(new Error("offline"));
    vi.spyOn(api, "archive").mockRejectedValueOnce(new Error("denied")).mockResolvedValueOnce();
    vi.spyOn(api, "restore").mockRejectedValueOnce(new Error("offline"));
    vi.spyOn(api, "save").mockRejectedValueOnce(new Error("denied"));
    render(<PulseChartStudio api={api} hat="steward" onOpenPulse={vi.fn()} />);
    expect(await screen.findByText("This chart is unavailable for your current role. You can still archive it.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Edit/ })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Archive Old staff chart" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("We could not confirm this chart was archived. Refresh the page to check.");
    fireEvent.click(screen.getByRole("button", { name: "Archive Old staff chart" }));
    expect(await screen.findByText("These figures could not be verified. Refresh to try again.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    expect(await screen.findByText("We could not confirm the chart was restored. Refresh the page to check.")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "+ Build a chart" }));
    const builder = screen.getByRole("form", { name: "Chart builder" });
    expect(within(within(builder).getByLabelText("Who can see it")).getAllByRole("option")).toHaveLength(1);
    fireEvent.change(within(builder).getByLabelText("Measure"), { target: { value: "visible_cases" } });
    expect(within(within(builder).getByLabelText("Who can see it")).getAllByRole("option")).toHaveLength(3);
    fireEvent.change(within(builder).getByLabelText("Issue type"), { target: { value: "Pay" } });
    fireEvent.change(within(builder).getByLabelText("Chart title"), { target: { value: "Pay cases" } });
    fireEvent.click(within(builder).getByRole("button", { name: "Save chart" }));
    expect(await within(builder).findByText(/couldn’t confirm that your chart was saved/)).toBeInTheDocument();
  });

  it.each([
    ["en", "chart unavailable or undo expired", "This chart is no longer available to archive. Refresh the page to update your charts."],
    ["es", "chart unavailable or undo expired", "Esta gráfica ya no se puede archivar. Actualiza la página para ver tus gráficas."],
    ["en", "authentication required", "Sign in and complete the second verification step to continue."],
  ])("announces the %s Remove refusal (%s) on the affected chart", async (lang, message, help) => {
    const rpc = vi.fn().mockResolvedValue({ data: null, error: { code: "42501", message } });
    const api = { ...previewApi(), archive: createPulseApi({ rpc }).archive };
    const copy = copyFor(lang);
    render(<LanguageProvider lang={lang}><PulseChartStudio api={api} hat="member" /></LanguageProvider>);
    const button = await screen.findByRole("button", { name: `${copy.remove} My sign-ups` });
    const card = within(button.closest("li"));
    fireEvent.click(button);
    const alert = await card.findByRole("alert");
    expect(alert).toHaveTextContent(help);
    expect(screen.getAllByRole("alert")).toEqual([alert]);
    expect(screen.queryByText(message)).not.toBeInTheDocument();
    expect(card.queryByRole("button", { name: copy.undo })).not.toBeInTheDocument();
    expect(rpc).toHaveBeenCalledExactlyOnceWith("archive_pulse_chart", { p_id: expect.any(String) });
  });

  it("ignores a Remove refusal after the chart workspace changes", async () => {
    let refuse;
    const error = new Promise((resolve) => { refuse = resolve; });
    const api = { ...previewApi(), archive: createPulseApi({ rpc: () => error }).archive };
    const view = (current) => <LanguageProvider><PulseChartStudio api={current} hat="member" /></LanguageProvider>;
    const { rerender } = render(view(api));
    fireEvent.click(await screen.findByRole("button", { name: "Archive My sign-ups" }));
    rerender(view(previewApi()));
    await screen.findByRole("button", { name: "Archive My sign-ups" });
    await act(async () => refuse({ data: null, error: { code: "42501", message: "chart unavailable or undo expired" } }));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.queryByText("The chart could not be archived.")).not.toBeInTheDocument();
  });

  it.each([
    ["en", "22023", "chart limit reached", "The chart was not restored. You already have 30 saved charts in this campaign."],
    ["es", "22023", "chart limit reached", "No se restauró la gráfica. Ya tienes 30 gráficas guardadas en esta campaña."],
    ["en", "42501", "chart unavailable", "This chart cannot be restored with your current access."],
    ["es", "42501", "chart unavailable", "No puedes restaurar esta gráfica con tus permisos actuales."],
    ["en", "42501", "authentication required", "Sign in and complete the second verification step to continue."],
  ])("announces the %s Undo refusal (%s · %s) in Your charts", async (lang, code, message, help) => {
    const rpc = vi.fn().mockResolvedValueOnce({ data: null, error: null })
      .mockResolvedValueOnce({ data: null, error: { code, message } });
    const live = createPulseApi({ rpc });
    const api = { ...previewApi(), archive: live.archive, restore: live.restore };
    const copy = copyFor(lang);
    render(<LanguageProvider lang={lang}><PulseChartStudio api={api} hat="member" /></LanguageProvider>);
    const saved = within(await screen.findByRole("region", { name: copy.yourCharts }));
    fireEvent.click(await saved.findByRole("button", { name: `${copy.remove} My sign-ups` }));
    fireEvent.click(await saved.findByRole("button", { name: copy.undo }));
    expect(await saved.findByText(help)).toHaveAttribute("aria-live", "polite");
    expect(saved.queryByText(message)).not.toBeInTheDocument();
    expect(saved.queryByText(copy.undone)).not.toBeInTheDocument();
    expect(rpc).toHaveBeenLastCalledWith("restore_pulse_chart", { p_id: expect.any(String), p_hat: "member" });
    expect(rpc).toHaveBeenCalledTimes(2);
  });

  it.each([
    ["en", { code: "22023", message: "chart limit reached" }, "You already have 30 saved charts in this campaign. Archive one before adding another."],
    ["es", { code: "22023", message: "chart limit reached" }, "Ya tienes 30 gráficas guardadas en esta campaña. Archiva una antes de agregar otra."],
    ["en", { code: "23514", message: 'new row violates check constraint "pulse_saved_charts_title_check"' }, "Use a title of 1 to 100 characters without <, > or hidden characters."],
    ["es", { code: "42501", message: "chart unavailable" }, "No se pudo guardar la gráfica."],
    ["en", { code: "", message: "TypeError: Failed to fetch" }, "The connection dropped, so we could not confirm this was saved. Check whether it went through before you try again."],
  ])("shows the %s chart save refusal from the live adapter beside Save", async (lang, error, message) => {
    const rpc = vi.fn().mockResolvedValue({ data: null, error });
    const api = { ...previewApi(), save: createPulseApi({ rpc }).save };
    const copy = copyFor(lang);
    render(<LanguageProvider lang={lang}><PulseChartStudio api={api} hat="member" /></LanguageProvider>);
    fireEvent.click(await screen.findByRole("button", { name: `+ ${copy.build}` }));
    const builder = within(screen.getByRole("form", { name: copy.builder }));
    const title = builder.getByLabelText(copy.chartTitle);
    fireEvent.change(title, { target: { value: "My draft chart" } });
    fireEvent.click(builder.getByRole("button", { name: copy.save }));
    const notice = await builder.findByText(message);
    expect(notice).toHaveAttribute("aria-live", "polite");
    expect(title).toHaveValue("My draft chart");
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(builder.queryByText(error.message)).not.toBeInTheDocument();
  });

  it.each([
    ["en", "Your role can’t save a chart for the whole organization. Choose My campaign under Level."],
    ["es", "Tu rol no te permite guardar una gráfica para toda la organización. Elige Mi campaña en Nivel."],
  ])("explains a whole-local chart save refusal in %s", async (lang, message) => {
    const rpc = vi.fn().mockResolvedValue({ data: null, error: { code: "42501", message: "local chart unavailable" } });
    const api = { ...previewApi(), save: createPulseApi({ rpc }).save };
    const copy = copyFor(lang);
    render(<LanguageProvider lang={lang}><PulseChartStudio api={api} hat="admin" /></LanguageProvider>);
    fireEvent.click(await screen.findByRole("button", { name: `+ ${copy.build}` }));
    const builder = within(screen.getByRole("form", { name: copy.builder }));
    const title = builder.getByLabelText(copy.chartTitle);
    fireEvent.change(title, { target: { value: "Action totals" } });
    fireEvent.change(builder.getByLabelText(copy.measure), { target: { value: "published_actions" } });
    const level = builder.getByLabelText(copy.level);
    fireEvent.change(level, { target: { value: "local" } });
    fireEvent.click(builder.getByRole("button", { name: copy.save }));

    expect(await builder.findByText(message)).toHaveAttribute("aria-live", "polite");
    expect(title).toHaveValue("Action totals");
    expect(level).toHaveValue("local");
    expect(rpc).toHaveBeenCalledExactlyOnceWith("save_pulse_chart", expect.objectContaining({
      p_hat: "admin", p_spec: expect.objectContaining({ level: "local" }),
    }));
  });

  it("says a saved chart became unavailable while editing it", async () => {
    const error = { code: "42501", message: "chart unavailable" };
    const rpc = vi.fn().mockResolvedValue({ data: null, error });
    const api = { ...previewApi(), save: createPulseApi({ rpc }).save };
    const copy = copyFor("es");
    render(<LanguageProvider lang="es"><PulseChartStudio api={api} hat="member" /></LanguageProvider>);
    fireEvent.click(await screen.findByRole("button", { name: `${copy.edit} My sign-ups` }));
    const builder = within(screen.getByRole("form", { name: copy.builder }));
    const title = builder.getByLabelText(copy.chartTitle);
    fireEvent.change(title, { target: { value: "Mis inscripciones" } });
    fireEvent.click(builder.getByRole("button", { name: copy.save }));
    expect(await builder.findByText("Esta gráfica ya no está disponible para editar.")).toHaveAttribute("aria-live", "polite");
    expect(title).toHaveValue("Mis inscripciones");
    expect(rpc).toHaveBeenCalledWith("save_pulse_chart", expect.objectContaining({ p_id: expect.any(String) }));
  });

  it("offers an admin the unit breakdown, unit narrowing and the local level", async () => {
    const api = previewApi();
    render(<PulseChartStudio api={api} hat="admin" />);
    fireEvent.click(await screen.findByRole("button", { name: "+ Build a chart" }));
    const builder = screen.getByRole("form", { name: "Chart builder" });
    expect(within(builder).queryByLabelText("Unit")).toBeNull();
    fireEvent.change(within(builder).getByLabelText("Measure"), { target: { value: "published_actions" } });
    fireEvent.change(within(builder).getByLabelText("Level"), { target: { value: "local" } });
    fireEvent.change(within(builder).getByLabelText("Unit"), { target: { value: "7a1c0b52-0d5e-4c1f-9a51-3f0c2d6b1a01" } });
    fireEvent.change(within(builder).getByLabelText("Breakdown"), { target: { value: "unit" } });
    await waitFor(() => expect(within(builder).getByText("Withheld as a whole: a group is below the floor of 25 people.")).toBeInTheDocument());
  });

  it("says the studio is unavailable when the role cannot be verified", async () => {
    const api = previewApi();
    vi.spyOn(api, "options").mockRejectedValue(new Error("denied"));
    render(<LanguageProvider lang="es"><PulseChartStudio api={api} hat="vp" /></LanguageProvider>);
    expect(await screen.findByText("No se pudo verificar Pulso para tu rol actual.")).toBeInTheDocument();
  });

  it.each(["en", "es"])("uses the chosen form and keeps every approved value readable (%s)", (lang) => {
    const copy = copyFor(lang);
    const rows = [{ label: "North", value: 30 }, { label: "South", value: 0 }, { label: "West", value: 60 }];
    const chart = (form, extra = {}) => (
      <PulseChart figures={{ rows, ...extra }} spec={{ measure: "meeting_turnout", breakdown: "unit", form }}
        title="Check-ins" copy={copy} lang={lang} />
    );
    const { container, rerender } = render(chart("bars"));
    expect(container.querySelectorAll("rect")).toHaveLength(3);
    rerender(chart("stack"));
    expect(screen.getByRole("figure", { name: copy.chartLabel(copy.forms.stack, "Check-ins", 3) })).toBeVisible();
    expect(Array.from(container.querySelectorAll(".pulse-chart__stack > span"), (segment) => segment.style.flexGrow)).toEqual(["30", "60"]);
    const zero = screen.getByRole("button", { name: "South: 0" });
    expect(zero.closest("dt").nextElementSibling).toHaveTextContent("0");
    fireEvent.click(zero);
    expect(screen.getByRole("slider")).toHaveAttribute("aria-valuetext", "South: 0");
    rerender(chart("meter"));
    expect(Array.from(container.querySelectorAll(".arrive-meter"), (bar) => bar.style.width)).toEqual(["50%", "0%", "100%"]);
    rerender(chart("meter", { rows: [{ label: "South", value: 0 }] }));
    expect(container.querySelector(".arrive-meter").style.width).toBe("0%");
    for (const form of ["meter", "stack"]) {
      rerender(chart(form, { withheld: true, floor: 25 }));
      expect(screen.queryByRole("figure")).toBeNull();
      expect(container).toHaveTextContent(copy.withheld(25));
      expect(container).not.toHaveTextContent("North");
    }
  });

  it.each(["en", "es"])("breaks the check-in line at an omitted month and keeps the released zero (%s)", (lang) => {
    const rows = [{ label: "2026-11", value: 62 }, { label: "2027-01", value: 0 }];
    const chart = (figures) => <PulseChart figures={{ finishedWeeks: true, floor: 25, ...figures }}
      spec={{ measure: "meeting_turnout", form: "line", breakdown: "month", period: "3m" }}
      title="Check-ins" copy={copyFor(lang)} lang={lang} />;
    const { rerender } = render(chart({ rows }));
    const plot = screen.getByRole("img");
    expect(plot.querySelector("polyline")).toBeNull();
    const slider = screen.getByRole("slider");
    expect(slider).toHaveAttribute("aria-valuemax", "2");
    expect(slider.getAttribute("aria-valuetext")).toMatch(/2027.*: 0$/);
    fireEvent.keyDown(slider, { key: "ArrowLeft" });
    expect(slider.getAttribute("aria-valuetext")).toMatch(/2026: 62$/);
    const dots = plot.querySelectorAll("line.arrive-line");
    expect(dots).toHaveLength(2);
    for (const dot of dots) {
      expect(dot.getAttribute("x1")).toBe(dot.getAttribute("x2"));
      expect(dot.getAttribute("y1")).toBe(dot.getAttribute("y2"));
    }
    expect(dots[1].getAttribute("y1")).toBe(plot.getAttribute("viewBox").split(" ").at(-1));
    rerender(chart({ rows: [rows[0], { label: "2026-12", value: 50 }, rows[1]] }));
    expect(plot.querySelector("polyline").getAttribute("points").split(" ")).toHaveLength(3);
    rerender(chart({ rows, withheld: true }));
    expect(screen.queryByRole("img")).toBeNull();
    expect(screen.queryByRole("slider")).toBeNull();
  });

  it.each(["en", "es"])("inspects a month in place and never compares a gap, an incomplete month or a hidden row (%s)", (lang) => {
    const copy = copyFor(lang);
    const rows = ["2025-12", "2026-01", "2026-03", "2026-04"].map((label, i) => ({ label, value: [40, 0, 60, 32][i] }));
    const chart = (figures) => <PulseChart figures={figures} spec={{ form: "line", breakdown: "month" }} title="A" copy={copy} lang={lang} />;
    const { rerender } = render(chart({ rows }));
    const slider = screen.getByRole("slider", { name: copy.inspect("A") });
    expect(slider).toHaveAttribute("aria-valuetext", expect.stringContaining(lang === "en" ? "so far: 32" : "hasta ahora: 32"));
    fireEvent.keyDown(slider, { key: "ArrowLeft" });
    expect(slider.getAttribute("aria-valuetext")).toMatch(/2026: 60$/);
    fireEvent.click(screen.getByRole("button", { name: copy.previousPoint("A") }));
    expect(slider.getAttribute("aria-valuetext")).toMatch(/2026: 0 \(-40 .*2025\)/);
    fireEvent.keyDown(slider, { key: "Home" });
    expect(slider).toHaveAttribute("aria-valuenow", "1");
    rerender(chart({ rows, withheld: true, floor: 25 }));
    expect(screen.queryByRole("slider")).toBeNull();
    expect(screen.queryByText(/2025: 40/)).toBeNull();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("clears the inspector before a changed builder scope answers", async () => {
    const api = previewApi();
    render(<LanguageProvider lang="en"><PulseChartStudio api={api} hat="admin" /></LanguageProvider>);
    fireEvent.click(await screen.findByRole("button", { name: "+ Build a chart" }));
    const editor = within(screen.getByRole("form"));
    fireEvent.change(editor.getByLabelText("Measure"), { target: { value: "published_actions" } });
    expect(await editor.findByRole("slider")).toHaveAttribute("aria-valuetext", expect.stringContaining("148"));
    let release;
    vi.spyOn(api, "preview").mockReturnValueOnce(new Promise((resolve) => { release = resolve; }));
    fireEvent.change(editor.getByLabelText("Level"), { target: { value: "local" } });
    expect(editor.queryByRole("slider")).toBeNull();
    expect(editor.queryByText(/148/)).toBeNull();
    await act(async () => release({ withheld: true, floor: 25, rows: [] }));
    expect(editor.getByText(copyFor().withheld(25))).toBeInTheDocument();
    api.preview.mockRejectedValueOnce(new Error("offline"));
    fireEvent.change(editor.getByLabelText("Level"), { target: { value: "chapter" } });
    fireEvent.click(await editor.findByRole("button", { name: copyFor().retry }));
    expect(await editor.findByRole("slider")).toHaveAttribute("aria-valuetext", expect.stringContaining("148"));
    expect(editor.getByLabelText("Measure")).toHaveValue("published_actions");
  });

  it("draws nothing it cannot verify", () => {
    const copy = copyFor("en");
    const { container } = render(<PulseChart figures={null} spec={null} title="x" copy={copy} lang="en" />);
    expect(container).toHaveTextContent(copy.unavailable);
  });
});

describe("website Pulse wiring", () => {
  it("drops the prior chapter’s inspector while the same client loads the next chapter", async () => {
    const api = previewApi();
    const view = (chapter) => <LanguageProvider lang="en"><PulseView api={api} historyScope={chapter} /></LanguageProvider>;
    const { rerender } = render(view("north"));
    const name = "Explore values · Campaign action sign-ups";
    fireEvent.keyDown(await screen.findByRole("slider", { name }), { key: "Home" });
    let finish;
    vi.spyOn(api, "options").mockReturnValueOnce(new Promise((resolve) => { finish = resolve; }));
    rerender(view("south"));
    expect(screen.queryByRole("slider")).toBeNull();
    await act(async () => finish({ measures: ["my_actions"], levels: ["chapter"], units: [] }));
    await screen.findByRole("slider", { name: "Explore values · Your action sign-ups" });
    expect(screen.queryByRole("slider", { name })).toBeNull();
  });

  it("renders the preview fixture through PulseView and refuses a live page with no client", async () => {
    const { unmount } = render(<LanguageProvider lang="en"><PulseView preview hat="advisor" /></LanguageProvider>);
    expect((await screen.findByRole("heading", { level: 1 })).textContent).toBe("Pulse");
    expect(screen.getByText(/^Tamarack Valley Human Services · /)).toHaveClass("pulse-note");
    unmount();
    render(<LanguageProvider lang="en"><PulseView hat="root" /></LanguageProvider>);
    expect(await screen.findByText(/Pulse could not be verified for your current role/)).toBeInTheDocument();
    expect(screen.queryByText(/PREVIEW/)).toBeNull();
  });

  it("replaces the desk's Charts studio with the Pulse builder and links to the explorer", async () => {
    const viewer = createPreviewAnalyticsViewer({ selectedHat: "coordinator", roles: ["coordinator"] });
    const onOpenPulse = vi.fn();
    render(<LanguageProvider lang="en"><AnalyticsCoreDesk
      snapshot={createPreviewAnalyticsSnapshot()}
      viewer={viewer}
      pulseApi={previewApi()}
      onOpenPulse={onOpenPulse}
    /></LanguageProvider>);
    showAnalyticsView("Charts studio");
    expect(await screen.findByRole("heading", { name: "Your charts" })).toBeInTheDocument();
    expect(screen.queryByRole("textbox", { name: "Layout name" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Open Pulse" }));
    expect(onOpenPulse).toHaveBeenCalledTimes(1);
  });

});

// Record 8435, slice 7: saving a chart keeps Save focused under pending, saves
// once from one tick, and holds Cancel until the save answers.
describe("saving a chart while it runs (record 8435)", () => {
  async function builderReady() {
    const api = await renderExplorer();
    const saved = screen.getByRole("region", { name: "Your charts" });
    fireEvent.click(within(saved).getByRole("button", { name: "+ Build a chart" }));
    const builder = within(saved).getByRole("form", { name: "Chart builder" });
    fireEvent.change(within(builder).getByLabelText("Chart title"), { target: { value: "Turnout by meeting" } });
    const save = vi.spyOn(api, "save");
    return { save, builder, button: within(builder).getByRole("button", { name: "Save chart" }) };
  }

  it("saves one chart when Save chart is activated twice in one tick", async () => {
    const { save, button } = await builderReady();
    await expectOneWriteFromOneTick(save, [() => fireEvent.click(button), () => fireEvent.click(button)]);
  });

  it("keeps Save chart focused and Cancel pending while the chart is saved", async () => {
    const { save, builder, button } = await builderReady();
    const original = save.getMockImplementation();
    let release;
    save.mockImplementation((...args) => new Promise((resolve) => { release = () => resolve(original?.(...args)); }));
    button.focus();
    fireEvent.click(button);
    try {
      await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
      expect(button).toHaveFocus();
      expect(button).toHaveAttribute("aria-disabled", "true");
      const cancel = within(builder).getByRole("button", { name: "Cancel" });
      expect(cancel).toHaveAttribute("aria-disabled", "true");
      fireEvent.click(cancel);
      expect(screen.getByRole("form", { name: "Chart builder" })).toBeInTheDocument();
    } finally {
      await act(async () => { release(); });
    }
  });
});

// Record 8435, slice 7: a chart save that answers after another chart's
// editor opened still refreshes the list, and closes only its own editor.
describe("a chart save answering after another editor opened (record 8435)", () => {
  it("refreshes the list and leaves the other chart's editor open", async () => {
    const api = await renderExplorer();
    const saved = screen.getByRole("region", { name: "Your charts" });
    fireEvent.click(within(saved).getByRole("button", { name: "+ Build a chart" }));
    const builder = within(saved).getByRole("form", { name: "Chart builder" });
    fireEvent.change(within(builder).getByLabelText("Chart title"), { target: { value: "Turnout by meeting" } });
    const original = api.save.bind(api);
    let release;
    vi.spyOn(api, "save").mockImplementation((...args) => new Promise((resolve) => { release = () => resolve(original(...args)); }));
    const list = vi.spyOn(api, "list");
    fireEvent.click(within(builder).getByRole("button", { name: "Save chart" }));
    await waitFor(() => expect(api.save).toHaveBeenCalledTimes(1));
    fireEvent.click(within(saved).getByRole("button", { name: "Edit My sign-ups" }));
    expect(within(saved).getByLabelText("Chart title")).toHaveValue("My sign-ups");
    const reads = list.mock.calls.length;
    await act(async () => { release(); });
    await waitFor(() => expect(list.mock.calls.length).toBe(reads + 1));
    expect(within(saved).getByRole("form", { name: "Chart builder" })).toBeInTheDocument();
    expect(within(saved).getByLabelText("Chart title")).toHaveValue("My sign-ups");
  });
});

describe("a chart save answering after the hat changed (record 8435)", () => {
  it("does not reload the list for the earlier hat", async () => {
    const api = previewApi();
    const explorer = (hat) => <LanguageProvider lang="en"><PulseExplorer api={api} hat={hat} now={NOW} organizationName="Tamarack Valley Human Services" /></LanguageProvider>;
    const view = render(explorer("member"));
    const saved = await screen.findByRole("region", { name: "Your charts" });
    fireEvent.click(await within(saved).findByRole("button", { name: "+ Build a chart" }));
    const builder = within(saved).getByRole("form", { name: "Chart builder" });
    fireEvent.change(within(builder).getByLabelText("Chart title"), { target: { value: "Turnout by meeting" } });
    const original = api.save.bind(api);
    let release;
    vi.spyOn(api, "save").mockImplementation((...args) => new Promise((resolve) => { release = () => resolve(original(...args)); }));
    const list = vi.spyOn(api, "list");
    fireEvent.click(within(builder).getByRole("button", { name: "Save chart" }));
    await waitFor(() => expect(api.save).toHaveBeenCalledTimes(1));
    view.rerender(explorer("steward"));
    await waitFor(() => expect(list).toHaveBeenCalledWith("steward"));
    const memberReads = () => list.mock.calls.filter(([hat]) => hat === "member").length;
    const before = memberReads();
    await act(async () => { release(); });
    expect(memberReads()).toBe(before);
  });

  it("names the page Pulse in Spanish too, with the organization in the line below", async () => {
    render(<LanguageProvider lang="es"><PulseView preview hat="member" /></LanguageProvider>);
    const heading = await screen.findByRole("heading", { level: 1 });
    expect(heading.textContent).toBe(translate("es", "nav.pulse"));
    expect(screen.getByText(/^Tamarack Valley Human Services · /)).toHaveClass("pulse-note");
  });
});
