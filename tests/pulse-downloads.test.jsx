import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PulseChartStudio } from "../src/features/pulse/ui/PulseSavedCharts.jsx";
import { createPreviewPulseApi } from "../src/features/pulse/pulsePreview.js";
import { createPulseApi } from "../src/features/pulse/pulseApi.js";
import { canPresent } from "../src/features/pulse/pulsePresentation.js";

afterEach(() => vi.restoreAllMocks());

describe("saved chart downloads", () => {
  it("asks for export permission on this chart and rechecks the higher of both privacy floors", async () => {
    const [chart] = await createPreviewPulseApi().list("admin");
    const rpc = vi.fn();
    const api = createPulseApi({ rpc });
    for (const [floor, value, allowed] of [[10, 24, false], [30, 25, false], [30, 30, true], [25, 0, true]]) {
      rpc.mockResolvedValueOnce({ data: { ...chart, figures: {
        ...chart.figures, privacyFloor: floor, rows: [{ label: "2026-11", value }],
      } } });
      expect(canPresent(await api.readForExport("admin", chart.id))).toBe(allowed);
    }
    expect(rpc).toHaveBeenCalledWith("read_pulse_chart", { p_id: chart.id, p_hat: "admin", p_export: true });
    rpc.mockResolvedValueOnce({ data: { ...chart, figures: { ...chart.figures, person: true } } });
    await expect(api.readForExport("admin", chart.id)).rejects.toThrow();
  });

  it("offers only a complete handout for a long chart, and no files for personal or locked charts", async () => {
    const api = createPreviewPulseApi();
    const [chart, mine] = await api.list("admin");
    api.list = async () => [
      { ...chart, figures: { ...chart.figures, rows: Array(30).fill(chart.figures.rows[0]) } },
      mine, { ...chart, id: "locked", figures: { ...chart.figures, locked: true } },
      { ...chart, id: "private", scope: "personal" },
    ];
    render(<PulseChartStudio api={api} hat="admin" />);
    expect(await screen.findByText(/PDF includes every row/)).toBeVisible();
    expect(screen.getAllByRole("button", { name: /^PDF handout/ })).toHaveLength(1);
    expect(screen.queryByRole("button", { name: /^PNG slide/ })).toBeNull();
  });

  it("refuses changed, withdrawn or no longer owned snapshots and permits a fresh retry", async () => {
    const api = createPreviewPulseApi();
    const [chart] = await api.list("admin");
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    api.readForExport = vi.fn()
      .mockResolvedValueOnce({ ...chart, figures: { ...chart.figures, rows: chart.figures.rows.slice(1) } })
      .mockResolvedValueOnce({ ...chart, owned: false })
      .mockRejectedValueOnce(new Error("revoked"))
      .mockResolvedValueOnce(chart);
    render(<PulseChartStudio api={api} hat="admin" />);
    const button = await screen.findByRole("button", { name: /^PDF handout/ });
    for (const reason of [/chart changed/, /couldn’t verify/, /couldn’t verify/]) {
      fireEvent.click(button);
      expect(await screen.findByText(reason)).toBeVisible();
      expect(click).not.toHaveBeenCalled();
    }
    fireEvent.click(button);
    await waitFor(() => expect(click).toHaveBeenCalledOnce());
    expect(click.mock.instances[0].download).toMatch(/^pulse-campaign-sign-ups-.*\.pdf$/);
  });

  // #14480: a live list adds the owner's notes and goal; the download read
  // never carries them, and that alone is not a changed chart.
  it.each(["live", "preview"])("downloads a %s chart without comparing private annotations", async (mode) => {
    const api = createPreviewPulseApi();
    const [chart, ...rest] = await api.list("admin");
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    const listed = { ...chart, notes: [{ month: chart.figures.rows.at(-1).label, text: "Private", shared: false, revision: 1 }], goal: 12 };
    api.list = async () => [listed, ...rest];
    api.readForExport = vi.fn()
      .mockResolvedValueOnce({ ...chart, title: "Renamed" })
      .mockResolvedValueOnce(mode === "preview" ? { ...chart, goal: 12 } : chart);
    render(<PulseChartStudio api={api} hat="admin" />);
    const button = await screen.findByRole("button", { name: /^PDF handout/ });
    fireEvent.click(button);
    expect(await screen.findByText(/chart changed/)).toBeVisible();
    expect(click).not.toHaveBeenCalled();
    fireEvent.click(button);
    await waitFor(() => expect(click).toHaveBeenCalledOnce());
    expect(api.readForExport).toHaveBeenCalledTimes(2);
  });

  it("shares a lock between formats and drops a late download after leaving the studio", async () => {
    const api = createPreviewPulseApi();
    const [chart] = await api.list("admin");
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    let finish;
    api.readForExport = vi.fn(() => new Promise((resolve) => { finish = resolve; }));
    const view = render(<PulseChartStudio api={api} hat="admin" />);
    const pdf = await screen.findByRole("button", { name: /^PDF handout/ });
    fireEvent.click(pdf);
    fireEvent.click(screen.getByRole("button", { name: /^PNG slide/ }));
    expect(api.readForExport).toHaveBeenCalledOnce();
    view.unmount();
    await act(async () => finish(chart));
    expect(click).not.toHaveBeenCalled();
  });
});
